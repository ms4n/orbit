/**
 * Microphone permission: what state it is in, asking for it from a tap, and
 * how to turn it back on once it has been blocked (browsers never re-prompt
 * after a "Don't allow", so the user has to flip it in settings).
 */

export type MicProblem = "ask" | "denied" | "missing" | "busy" | "insecure";

/** The browser's remembered answer, when it will say. */
export async function micPermissionState(): Promise<PermissionState | "unknown"> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state;
  } catch {
    return "unknown";
  }
}

/** Turns a getUserMedia failure into what the user should do about it. */
export async function classifyMicError(err: unknown): Promise<MicProblem> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return "insecure";
  const name = (err as DOMException | undefined)?.name;
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  // NotAllowedError: either blocked for good, or the prompt never got a chance
  // (no tap behind the request, or dismissed). Only "denied" needs settings.
  return (await micPermissionState()) === "denied" ? "denied" : "ask";
}

/**
 * Asks for the mic. Call it straight from a click or tap so the browser shows
 * its prompt. Releases the mic right away: recording opens its own stream.
 */
export async function requestMic(): Promise<MicProblem | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return null;
  } catch (err) {
    const problem = await classifyMicError(err);
    // Asked from a real tap and still refused: treat it as blocked.
    return problem === "ask" ? "denied" : problem;
  }
}

/** Where to turn the mic back on, for the browser this is running in. */
export function micSettingsSteps(): string {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
  if (ios) {
    if (/CriOS/.test(ua)) return "Open iPhone Settings → Chrome → turn on Microphone, then reload Orbit.";
    if (/FxiOS/.test(ua)) return "Open iPhone Settings → Firefox → turn on Microphone, then reload Orbit.";
    if (standalone) return "Open iPhone Settings → Apps → Safari → Microphone → Allow, then reopen Orbit.";
    return "Tap ᴀA in the address bar → Website Settings → Microphone → Allow, then reload.";
  }
  if (/Android/.test(ua)) return "Tap the icon left of the address → Permissions → Microphone → Allow, then reload.";
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua))
    return "Safari → Settings for this website → Microphone → Allow, then reload.";
  return "Click the icon left of the address → Microphone → Allow, then reload.";
}
