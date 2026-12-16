/**
 * Per-tab flat report comments (internal + open public), public comment image
 * uploads, and assistant add_report_comment + image attachment support.
 *
 *   TEST_DATABASE_URL=postgres://... node --import tsx --test test/report-comments.test.ts
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";
import { createReportToolExecutor } from "../src/assistant/report-tools";
import { runAssistant } from "../src/assistant/agent";
import { AccountDb } from "../src/db/account-db";
import type { AssistantAction, ChatProvider, ToolLoopInput } from "../src/assistant/types";
import type { FileStore, PutOptions, StoredObject } from "../src/storage";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "comments-owner@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

// Minimal valid 1x1 PNG bytes.
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

class MemoryFiles implements FileStore {
  private map = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async put(key: string, body: Uint8Array, options: PutOptions): Promise<void> {
    this.map.set(key, { bytes: new Uint8Array(body), contentType: options.contentType });
  }
  async get(key: string): Promise<StoredObject | null> {
    const item = this.map.get(key);
    if (!item) return null;
    return {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(item.bytes);
          controller.close();
        },
      }),
      size: item.bytes.byteLength,
      contentType: item.contentType,
      etag: `"${key}"`,
    };
  }
}

describe("report per-tab comments and assistant images", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const db = createDb(pool);
  const files = new MemoryFiles();
  const app = createApp();
  const env: Env = {
    DB: db,
    FILES: files,
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  };
  let ownerCookie = "";
  let publicProjectId = "";

  async function call(
    method: string,
    path: string,
    opts: { body?: unknown; headers?: Record<string, string>; cookie?: string | false } = {}
  ) {
    const headers: Record<string, string> = {};
    if (opts.cookie !== false) {
      headers.Origin = ORIGIN;
      headers.Cookie = `orbit_session=${opts.cookie ?? ownerCookie}`;
    }
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    Object.assign(headers, opts.headers);
    const res = await app.request(
      path,
      { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
      env
    );
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken(
      { accounts: [{ email: OWNER, name: "Sanjay" }], active: OWNER },
      env.SESSION_SECRET
    );
    const proj = await call("POST", "/api/v1/reports/projects", {
      body: { name: `CommentsPub-${Date.now()}`, isPublic: true },
    });
    assert.equal(proj.status, 201);
    publicProjectId = (proj.json as { project: { id: string } }).project.id;
  });

  after(async () => {
    await pool.end();
  });

  test("per-tab comments: create, list, filter, edit, delete, cascade, and counts", async () => {
    const created = await call("POST", "/api/v1/reports", {
      body: { type: "bug", title: "SKU043 variant error", body: "Overview body", project: publicProjectId, hiddenFromPublic: false },
    });
    assert.equal(created.status, 201);
    const report = (created.json as { report: { id: string; number: number } }).report;

    // Add two extra MD tabs: one public, one private.
    const pubTabRes = await call("POST", `/api/v1/reports/${report.id}/pages`, {
      body: { title: "Repro details", body: "Steps here" },
    });
    const pubTabId = (pubTabRes.json as { page: { id: string } }).page.id;
    await call("PATCH", `/api/v1/reports/${report.id}/pages/${pubTabId}`, { body: { isPublic: true } });

    const privTabRes = await call("POST", `/api/v1/reports/${report.id}/pages`, {
      body: { title: "Internal trace", body: "Secret trace" },
    });
    const privTabId = (privTabRes.json as { page: { id: string } }).page.id;

    // Post comments on Overview, public tab, and private tab.
    const c1 = await call("POST", `/api/v1/reports/${report.id}/comments`, { body: { body: "First update on overview" } });
    assert.equal(c1.status, 201);
    const c1Data = (c1.json as { comment: { id: string; pageId: string | null; authorName: string; authorEmail: string } }).comment;
    assert.equal(c1Data.pageId, null);
    assert.equal(c1Data.authorName, "Sanjay");
    assert.equal(c1Data.authorEmail, OWNER);

    const c2 = await call("POST", `/api/v1/reports/${report.id}/comments`, {
      body: { pageId: pubTabId, body: "Reproduced on staging" },
    });
    assert.equal(c2.status, 201);
    assert.equal((c2.json as { comment: { pageId: string } }).comment.pageId, pubTabId);

    const c3 = await call("POST", `/api/v1/reports/${report.id}/comments`, {
      body: { pageId: privTabId, body: "Internal note only" },
    });
    assert.equal(c3.status, 201);

    // Filter by overview vs tab id.
    const ovList = await call("GET", `/api/v1/reports/${report.id}/comments?pageId=overview`);
    assert.equal(ovList.status, 200);
    assert.equal((ovList.json as { comments: unknown[] }).comments.length, 1);

    const tabList = await call("GET", `/api/v1/reports/${report.id}/comments?pageId=${pubTabId}`);
    assert.equal(tabList.status, 200);
    assert.equal((tabList.json as { comments: unknown[] }).comments.length, 1);

    // commentCounts on Report includes all three tabs; PublicReport only includes overview + public tab.
    const full = await call("GET", `/api/v1/reports/${report.id}`);
    const counts = (full.json as { report: { commentCounts?: Record<string, number> } }).report.commentCounts;
    assert.equal(counts?.overview, 1);
    assert.equal(counts?.[pubTabId], 1);
    assert.equal(counts?.[privTabId], 1);

    const pubBoard = await call("GET", "/api/public/reports", { cookie: false });
    const pubReport = (pubBoard.json as { reports: Array<{ number: number; commentCounts?: Record<string, number> }> }).reports.find(
      (r) => r.number === report.number
    );
    assert.ok(pubReport);
    assert.equal(pubReport.commentCounts?.overview, 1);
    assert.equal(pubReport.commentCounts?.[pubTabId], 1);
    assert.equal(pubReport.commentCounts?.[privTabId], undefined);

    // Edit and delete comment.
    const edited = await call("PATCH", `/api/v1/reports/${report.id}/comments/${c1Data.id}`, {
      body: { body: "Edited overview update" },
    });
    assert.equal(edited.status, 200);
    assert.equal((edited.json as { comment: { body: string } }).comment.body, "Edited overview update");

    // Deleting the private tab cascades its comments.
    const delTab = await call("DELETE", `/api/v1/reports/${report.id}/pages/${privTabId}`);
    assert.equal(delTab.status, 204);
    const allAfter = await call("GET", `/api/v1/reports/${report.id}/comments`);
    assert.equal((allAfter.json as { comments: unknown[] }).comments.length, 2);

    const delComment = await call("DELETE", `/api/v1/reports/${report.id}/comments/${c1Data.id}`);
    assert.equal(delComment.status, 204);
    const allAfterDel = await call("GET", `/api/v1/reports/${report.id}/comments`);
    assert.equal((allAfterDel.json as { comments: unknown[] }).comments.length, 1);
  });

  test("open public comments (no auth, no name) + public image paste + private tab isolation", async () => {
    const created = await call("POST", "/api/v1/reports", {
      body: { type: "feature", title: "Public comment test", body: "Details", project: publicProjectId, hiddenFromPublic: false },
    });
    const report = (created.json as { report: { id: string; number: number } }).report;

    const privTab = await call("POST", `/api/v1/reports/${report.id}/pages`, {
      body: { title: "Private tab", body: "Hidden" },
    });
    const privTabId = (privTab.json as { page: { id: string } }).page.id;

    // Anonymous visitor uploads both a screenshot and a CSV file to attach to a public comment.
    const form = new FormData();
    form.append("file", new File([TINY_PNG], "screen.png", { type: "image/png" }));
    const upRes = await app.request(`/api/public/reports/${report.number}/files`, { method: "POST", body: form }, env);
    assert.equal(upRes.status, 201);
    const uploaded = (await upRes.json()) as { url: string; markdown: string };
    assert.ok(uploaded.url.startsWith("/api/v1/reports/files/"));
    const fileId = uploaded.url.split("/")[5]!;

    const csvForm = new FormData();
    csvForm.append("file", new File(["sku,qty\nSKU043,0\n"], "orders.csv", { type: "text/csv" }));
    const csvRes = await app.request(`/api/public/reports/${report.number}/files`, { method: "POST", body: csvForm }, env);
    assert.equal(csvRes.status, 201);
    const uploadedCsv = (await csvRes.json()) as { url: string; markdown: string; contentType: string };
    assert.equal(uploadedCsv.contentType, "text/csv");
    const csvId = uploadedCsv.url.split("/")[5]!;

    // Files are NOT publicly readable before they are referenced by a public comment.
    const beforeRef = await app.request(`/api/public/report-files/${fileId}/screen.png`, { method: "GET" }, env);
    assert.equal(beforeRef.status, 404);

    // Anonymous visitor posts a friction-free comment (no cookie, no name field) containing both files + an email.
    const posted = await call("POST", `/api/public/reports/${report.number}/comments`, {
      cookie: false,
      body: { body: `Seeing this too (contact ops@example.com)\n\n${uploaded.markdown}\n\n${uploadedCsv.markdown}` },
    });
    assert.equal(posted.status, 201);
    const comment = (posted.json as {
      comment: { id: string; authorName: string | null; isTeam: boolean; body: string };
    }).comment;
    assert.equal(comment.authorName, null);
    assert.equal(comment.isTeam, false);
    assert.ok(!comment.body.includes("ops@example.com"), "email should be masked");
    assert.ok(comment.body.includes(`/api/public/report-files/${fileId}/screen.png`), "image URL should rewrite to public path");
    assert.ok(comment.body.includes(`/api/public/report-files/${csvId}/orders.csv`), "CSV URL should rewrite to public path");

    // Now the pasted image IS served inline and the CSV IS served as an attachment download!
    const afterRef = await app.request(`/api/public/report-files/${fileId}/screen.png`, { method: "GET" }, env);
    assert.equal(afterRef.status, 200);
    assert.equal(afterRef.headers.get("Content-Type"), "image/png");

    const csvGet = await app.request(`/api/public/report-files/${csvId}/orders.csv`, { method: "GET" }, env);
    assert.equal(csvGet.status, 200);
    assert.ok(csvGet.headers.get("Content-Disposition")?.startsWith("attachment;"));

    // Public POST or GET targeting a private tab returns 404.
    const privPost = await call("POST", `/api/public/reports/${report.number}/comments`, {
      cookie: false,
      body: { pageId: privTabId, body: "Trying private tab" },
    });
    assert.equal(privPost.status, 404);

    const privGet = await call("GET", `/api/public/reports/${report.number}/comments?pageId=${privTabId}`, {
      cookie: false,
    });
    assert.equal(privGet.status, 404);

    // Deleting the comment revokes public access to the uploaded image immediately.
    const del = await call("DELETE", `/api/v1/reports/${report.id}/comments/${comment.id}`);
    assert.equal(del.status, 204);
    const afterDel = await app.request(`/api/public/report-files/${fileId}/screen.png`, { method: "GET" }, env);
    assert.equal(afterDel.status, 404);
  });

  test("assistant add_report_comment tool and multimodal image handoff", async () => {
    const created = await call("POST", "/api/v1/reports", {
      body: { type: "bug", title: "Assistant comment target", body: "Overview", project: publicProjectId },
    });
    const report = (created.json as { report: { id: string; number: number } }).report;

    // Upload image via /api/v1/reports/files.
    const form = new FormData();
    form.append("file", new File([TINY_PNG], "bug-shot.png", { type: "image/png" }));
    const up = await app.request(
      "/api/v1/reports/files",
      { method: "POST", headers: { Origin: ORIGIN, Cookie: `orbit_session=${ownerCookie}` }, body: form },
      env
    );
    assert.equal(up.status, 201);
    const uploaded = (await up.json()) as { url: string; name: string; contentType: string };

    // Tool executor directly: add_report_comment records action & comment.
    const actions: AssistantAction[] = [];
    const exec = createReportToolExecutor(env, `assistant:${OWNER}`, actions, () => {}, { name: "Sanjay", email: OWNER });
    const res = await exec.execute({
      name: "add_report_comment",
      args: { ref: `#${report.number}`, body: `Confirmed!\n\n![bug](${uploaded.url})` },
    });
    assert.equal(res.ok, true);
    assert.equal(actions[0]?.type, "report_comment_added");

    // Agent runAssistant passes vision images and attachment markdown links into ChatProvider.
    let captured: ToolLoopInput | null = null;
    const fakeChat: ChatProvider = {
      id: "fake",
      model: "fake-vision",
      async runToolLoop(input) {
        captured = input;
        return { reply: "noted" };
      },
    };
    const accountDb = new AccountDb(db, "owner");
    await runAssistant(accountDb, fakeChat, {
      text: "",
      today: "2026-12-16",
      attachments: [uploaded],
      images: [{ mediaType: "image/png", dataBase64: Buffer.from(TINY_PNG).toString("base64") }],
      reports: { env, userEmail: OWNER, userName: "Sanjay", reportId: report.id },
    });
    assert.ok(captured);
    const cap = captured as ToolLoopInput;
    assert.equal(cap.images?.length, 1);
    assert.equal(cap.images?.[0]?.mediaType, "image/png");
    assert.ok(cap.userText.includes(`![${uploaded.name}](${uploaded.url})`));
  });
});
