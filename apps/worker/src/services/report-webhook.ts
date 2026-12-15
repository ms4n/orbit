import type { ReportWebhookEvent } from "@orbit/shared";
import type { Env } from "../env";
import { waitUntil } from "../runtime/background";
import { ReportService, type ReportEventDraft } from "./report-service";

const TIMEOUT_MS = 5_000;
const encoder = new TextEncoder();

/** Just the webhook's host, for logs: Slack and Discord style URLs carry their secret in the path. */
function urlForLogs(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "(invalid url)";
  }
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * POSTs each event to the configured webhook, in order, signed with
 * X-Orbit-Signature: "sha256=" + hex HMAC-SHA256 of the exact body. One try
 * each, 5 s timeout; failures are logged and dropped (no retries).
 */
export async function deliverReportEvents(
  env: Pick<Env, "DB" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">,
  drafts: ReportEventDraft[],
  actor: string
): Promise<void> {
  if (drafts.length === 0) return;
  const { webhookUrl, webhookSecret } = await new ReportService(env).getSettings();
  if (!webhookUrl) return;
  if (!webhookSecret) {
    console.warn("[reports] webhook skipped: no secret set");
    return;
  }

  const key = await crypto.subtle.importKey("raw", encoder.encode(webhookSecret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const appUrl = env.APP_URL.replace(/\/+$/, "");

  for (const draft of drafts) {
    const event: ReportWebhookEvent = {
      ...draft,
      actor,
      url: `${appUrl}/?report=${encodeURIComponent(draft.report.id)}`,
      sentAt: new Date().toISOString(),
    };
    const body = JSON.stringify(event);
    const signature = toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Orbit-Webhook",
          "X-Orbit-Event": event.event,
          "X-Orbit-Delivery": crypto.randomUUID(),
          "X-Orbit-Signature": `sha256=${signature}`,
        },
        body,
        // A redirect would resend the signed body somewhere the owner didn't configure.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) console.warn(`[reports] webhook ${event.event} to ${urlForLogs(webhookUrl)} answered ${res.status}`);
      // Free the connection; the answer's body is not used.
      await res.body?.cancel();
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "TimeoutError"
          ? "timed out after 5 s"
          : String(err instanceof Error ? err.message : err).replaceAll(webhookUrl, urlForLogs(webhookUrl));
      console.warn(`[reports] webhook ${event.event} to ${urlForLogs(webhookUrl)} failed: ${reason}`);
    }
  }
}

/** Sends in the background (after the response), so a slow webhook never slows the API. */
export function sendReportEvents(
  env: Parameters<typeof deliverReportEvents>[0],
  drafts: ReportEventDraft[],
  actor: string
): void {
  if (drafts.length === 0) return;
  waitUntil(
    deliverReportEvents(env, drafts, actor).catch((err) => {
      console.warn("[reports] webhook delivery failed", err instanceof Error ? err.message : err);
    }),
    "report webhook"
  );
}
