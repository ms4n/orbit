import Anthropic from "@anthropic-ai/sdk";
import { AssistantError, type ChatProvider, type CompleteInput, type ToolLoopInput } from "../types";

type Effort = "low" | "medium" | "high";

/**
 * Claude adapter on the Messages API via the official SDK.
 * Set AI_PROVIDER=anthropic and ANTHROPIC_API_KEY to use it.
 */
export class AnthropicChatProvider implements ChatProvider {
  readonly id = "anthropic";
  private client: Anthropic;

  constructor(
    apiKey: string,
    readonly model = "claude-sonnet-5-5",
    private effort: Effort = "low"
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async runToolLoop({ system, userText, images, tools, execute, maxSteps }: ToolLoopInput) {
    const safeText = userText.trim() || "Attached file(s).";
    const userContent: Anthropic.Beta.BetaMessageParam["content"] =
      images && images.length > 0
        ? [
            { type: "text", text: safeText },
            ...images.map((img) => ({
              type: "image" as const,
              source: {
                type: "base64" as const,
                media_type: img.mediaType,
                data: img.dataBase64,
              },
            })),
          ]
        : safeText;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userContent }];
    const toolDefs: Anthropic.Beta.BetaTool[] = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
    }));

    for (let step = 0; step < maxSteps; step++) {
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await this.client.beta.messages.create({
          model: this.model,
          max_tokens: 16000,
          system,
          messages,
          tools: toolDefs,
          tool_choice: { type: "auto" },
          output_config: { effort: this.effort },
          // Re-run on a fallback model if a safety classifier declines.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
      } catch (err) {
        throw toAssistantError(err);
      }

      if (response.stop_reason === "refusal") {
        return { reply: "i can't help with that one" };
      }

      const toolUses = response.content.filter(
        (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use"
      );
      if (toolUses.length === 0) {
        const reply = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { reply };
      }

      // Pass back the full assistant content (thinking blocks included), then all results in one message.
      messages.push({ role: "assistant", content: response.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of toolUses) {
        const result = await execute({ name: use.name, args: (use.input ?? {}) as Record<string, unknown> });
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          content: JSON.stringify(result.output),
          is_error: !result.ok,
        });
      }
      messages.push({ role: "user", content: results });
    }

    throw new AssistantError("That took too many steps. Try a simpler command.", 422);
  }

  /** One message, no tools. The schema goes in the prompt; the caller parses the JSON defensively. */
  async complete({ system, userText, jsonSchema, signal }: CompleteInput) {
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: 16000,
          system: jsonSchema
            ? `${system}\n\nAnswer with one JSON object matching this schema, nothing else:\n${JSON.stringify(jsonSchema.schema)}`
            : system,
          messages: [{ role: "user", content: userText }],
          output_config: { effort: this.effort },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal }
      );
    } catch (err) {
      if (signal?.aborted) throw err;
      throw toAssistantError(err);
    }
    if (response.stop_reason === "refusal") return "";
    return response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
  }
}

function toAssistantError(err: unknown): AssistantError {
  if (err instanceof Anthropic.AuthenticationError) return new AssistantError("The AI provider rejected the API key.", 502);
  if (err instanceof Anthropic.RateLimitError) return new AssistantError("The AI provider is rate limiting us. Try again in a moment.", 503);
  if (err instanceof Anthropic.APIError) {
    console.error(`[assistant] Anthropic ${err.status}: ${err.message}`);
    return new AssistantError(`AI provider error (${err.status ?? "network"})`, 502);
  }
  return new AssistantError("AI provider error", 502);
}
