import { AssistantError, type ChatProvider, type CompleteInput, type ToolLoopInput } from "../types";

type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";

interface ResponsesOutputItem {
  type: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: Array<{ type: string; text?: string }>;
  [key: string]: unknown;
}

/**
 * OpenAI adapter on the Responses API (POST /v1/responses), which is what the
 * GPT-6 models use for tool calling. Stateless: nothing is stored at OpenAI
 * (store: false); prior output items, including encrypted reasoning, are resent.
 */
export class OpenAIChatProvider implements ChatProvider {
  readonly id = "openai";

  constructor(
    private apiKey: string,
    readonly model: string,
    private effort: ReasoningEffort = "low",
    private baseUrl = "https://api.openai.com/v1"
  ) {}

  async runToolLoop({ system, userText, images, tools, execute, maxSteps }: ToolLoopInput) {
    const userContent =
      images && images.length > 0
        ? [
            { type: "input_text", text: userText },
            ...images.map((img) => ({
              type: "input_image",
              image_url: `data:${img.mediaType};base64,${img.dataBase64}`,
            })),
          ]
        : userText;
    const input: unknown[] = [{ role: "user", content: userContent }];
    const toolDefs = tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      strict: false,
    }));

    for (let step = 0; step < maxSteps; step++) {
      const res = await fetch(`${this.baseUrl}/responses`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          instructions: system,
          input,
          tools: toolDefs,
          tool_choice: "auto",
          reasoning: { effort: this.effort },
          max_output_tokens: 4000,
          store: false,
          include: ["reasoning.encrypted_content"],
        }),
      });

      if (!res.ok) throw await toAssistantError(res);
      const data = (await res.json()) as { output?: ResponsesOutputItem[] };
      const output = data.output ?? [];
      const calls = output.filter((item) => item.type === "function_call");

      if (calls.length === 0) {
        const reply = output
          .filter((item) => item.type === "message")
          .flatMap((item) => item.content ?? [])
          .filter((c) => c.type === "output_text" && c.text)
          .map((c) => c.text)
          .join("\n")
          .trim();
        return { reply };
      }

      // Keep every output item (reasoning included) so the next turn has full context.
      input.push(...output);
      for (const call of calls) {
        let args: Record<string, unknown> = {};
        try {
          args = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {};
        } catch {
          input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify({ error: "Arguments were not valid JSON" }) });
          continue;
        }
        const result = await execute({ name: call.name ?? "", args });
        input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result.output) });
      }
    }

    throw new AssistantError("That took too many steps. Try a simpler command.", 422);
  }

  /** One response, no tools; strict JSON Schema output when a schema is given. */
  async complete({ system, userText, jsonSchema, signal }: CompleteInput) {
    const res = await fetch(`${this.baseUrl}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        instructions: system,
        input: [{ role: "user", content: userText }],
        reasoning: { effort: this.effort },
        max_output_tokens: 16000,
        store: false,
        ...(jsonSchema
          ? { text: { format: { type: "json_schema", name: jsonSchema.name, schema: jsonSchema.schema, strict: true } } }
          : {}),
      }),
      signal,
    });
    if (!res.ok) throw await toAssistantError(res);
    const data = (await res.json()) as { output?: ResponsesOutputItem[] };
    return (data.output ?? [])
      .filter((item) => item.type === "message")
      .flatMap((item) => item.content ?? [])
      .filter((c) => c.type === "output_text" && c.text)
      .map((c) => c.text)
      .join("\n")
      .trim();
  }
}

async function toAssistantError(res: Response): Promise<AssistantError> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    // A 401's message quotes part of the key, so it is never logged or returned.
    if (res.status !== 401) detail = body.error?.message ?? "";
  } catch {}
  console.error(`[assistant] OpenAI ${res.status}${detail ? `: ${detail}` : ""}`);
  if (res.status === 401) return new AssistantError("The AI provider rejected the API key.", 502);
  if (res.status === 429) return new AssistantError("The AI provider is rate limiting us. Try again in a moment.", 503);
  return new AssistantError(`AI provider error (${res.status})${detail ? `: ${detail}` : ""}`, 502);
}

export { toAssistantError };
