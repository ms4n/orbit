import { AssistantError, type SpeechProvider } from "../types";
import { toAssistantError } from "./openai-chat";

/** OpenAI speech-to-text for finished recordings (POST /v1/audio/transcriptions). */
export class OpenAISpeechProvider implements SpeechProvider {
  readonly id = "openai";

  constructor(
    private apiKey: string,
    readonly model = "gpt-transcribe",
    private baseUrl = "https://api.openai.com/v1"
  ) {}

  async transcribe(audio: Blob, options?: { prompt?: string; keywords?: string[]; signal?: AbortSignal }) {
    const form = new FormData();
    const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : audio.type.includes("wav") ? "wav" : "webm";
    form.append("file", audio, `command.${ext}`);
    form.append("model", this.model);
    if (options?.prompt) form.append("prompt", options.prompt);
    for (const kw of options?.keywords ?? []) {
      const clean = kw.replace(/[<>\r\n]/g, " ").trim();
      if (clean) form.append("keywords[]", clean);
    }

    const res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal: options?.signal,
    });
    if (!res.ok) throw await toAssistantError(res);
    const data = (await res.json()) as { text?: string };
    const text = (data.text ?? "").trim();
    if (!text) throw new AssistantError("Didn't catch that. Try again a little closer to the mic.", 422);
    return text;
  }
}
