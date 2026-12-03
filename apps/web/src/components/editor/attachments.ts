import { accountHeaders, checkAccountResponse } from "../../lib/account";

export interface UploadedAttachment {
  url: string;
  name: string;
  size: number;
  contentType: string;
}

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Uploads a file for a note and returns where it is served from. */
export async function uploadAttachment(file: File): Promise<UploadedAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Files can be up to 25 MB.");
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/v1/attachments", {
    method: "POST",
    credentials: "include",
    headers: accountHeaders(),
    body: form,
  });
  checkAccountResponse(res);
  const body = (await res.json().catch(() => null)) as (UploadedAttachment & { error?: string }) | null;
  if (!res.ok || !body?.url) throw new Error(body?.error ?? "Upload failed.");
  return body;
}

export function isImage(contentType: string): boolean {
  return /^image\/(png|jpe?g|gif|webp|avif)$/.test(contentType);
}
