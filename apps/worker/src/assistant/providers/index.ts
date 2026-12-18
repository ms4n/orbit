import type { Env } from "../../env";
import { AssistantError, type ChatProvider, type SpeechProvider } from "../types";
import { AnthropicChatProvider } from "./anthropic-chat";
import { OpenAIChatProvider } from "./openai-chat";
import { OpenAISpeechProvider } from "./openai-speech";

/**
 * Provider registry. To add a vendor: write an adapter implementing
 * ChatProvider / SpeechProvider and add a case here. Nothing else changes.
 *
 *   AI_PROVIDER   openai (default) | anthropic
 *   AI_MODEL      overrides the provider's default model
 *   AI_EFFORT     reasoning effort, default low (fast, enough for commands)
 *   STT_PROVIDER  openai (default)
 *   STT_MODEL     default gpt-transcribe
 *   LIVE_STT_MODEL  live transcription while speaking, default gpt-live-transcribe
 *                   (used by the /live relay in assistant/live.ts)
 */
export function createChatProvider(env: Env): ChatProvider {
  const provider = (env.AI_PROVIDER ?? "openai").toLowerCase();
  switch (provider) {
    case "openai":
      return new OpenAIChatProvider(
        requireKey(env.OPENAI_API_KEY, "OPENAI_API_KEY"),
        env.AI_MODEL || "gpt-6-luna",
        (env.AI_EFFORT as "low") || "low"
      );
    case "anthropic":
      return new AnthropicChatProvider(
        requireKey(env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY"),
        env.AI_MODEL || "claude-sonnet-5-5",
        (env.AI_EFFORT as "low") || "low"
      );
    default:
      throw new AssistantError(`Unknown AI_PROVIDER "${provider}"`, 500);
  }
}

export function createSpeechProvider(env: Env): SpeechProvider {
  const provider = (env.STT_PROVIDER ?? "openai").toLowerCase();
  switch (provider) {
    case "openai":
      return new OpenAISpeechProvider(requireKey(env.OPENAI_API_KEY, "OPENAI_API_KEY"), env.STT_MODEL || "gpt-transcribe");
    default:
      throw new AssistantError(`Unknown STT_PROVIDER "${provider}"`, 500);
  }
}

function requireKey(value: string | undefined, name: string): string {
  if (!value) throw new AssistantError(`The assistant isn't set up: ${name} is missing on the server.`, 503);
  return value;
}
