/**
 * Link previews: the pure helpers always; the shell and image routes against
 * a real Postgres when TEST_DATABASE_URL is set (see passkeys.test.ts).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { injectMeta, reportNumberFor } from "../src/og/meta";
import { findPublicReport, markdownToText, truncate } from "../src/og/public-report";

describe("link preview helpers", () => {
  test("markdown becomes one line of text", () => {
    const md = "## Steps\n\n1. Paste **this** from [Slack](https://x.test) into _quick add_.\n- [x] done\n\n```js\nsecret()\n```\n\n![shot](/a.png)\n> quoted `code` and snake_case_name";
    assert.equal(markdownToText(md), "Steps Paste this from Slack into quick add. done quoted code and snake_case_name");
  });

  test("truncate cuts at a word and adds an ellipsis", () => {
    assert.equal(truncate("short", 160), "short");
    const out = truncate("word ".repeat(60), 160);
    assert.ok(Array.from(out).length <= 160);
    assert.ok(out.endsWith("word…"));
  });

  test("report numbers from share links", () => {
    assert.equal(reportNumberFor("/r/24", {}), 24);
    assert.equal(reportNumberFor("/r/24/", {}), 24);
    assert.equal(reportNumberFor("/board", { type: "bug", n: "24" }), 24);
    assert.equal(reportNumberFor("/board", {}), null);
    assert.equal(reportNumberFor("/r/x", {}), null);
    assert.equal(reportNumberFor("/settings", { n: "24" }), null);
  });

  test("everything injected is escaped, and $ patterns stay literal", () => {
    const html = injectMeta("<html><head><title>Orbit</title></head></html>", {
      title: `#1 <script>alert("x")</script> & $& $1 'q'`,
      description: `"><img src=x>`,
      url: "https://o.test/r/1",
      siteName: "In the Works",
      image: "https://o.test/og/r/1.png",
      imageAlt: "a",
    });
    assert.ok(!html.includes("<script>alert"));
    assert.ok(!html.includes('"><img'));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; $&amp; $1 &#39;q&#39;"));
    assert.equal((html.match(/<title>/g) ?? []).length, 1);
  });
});

describe("link preview routes", { skip: !process.env.TEST_DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  // Its own database: this suite truncates the report tables, which would
  // wipe rows other test files are using while they run in parallel.
  const baseUrl = process.env.TEST_DATABASE_URL ?? "postgres://unused";
  const target = new URL(baseUrl);
  const ogDbName = `${target.pathname.slice(1) || "orbit_test"}_og`;
  target.pathname = `/${ogDbName}`;
  const url = target.toString();
  const pool = createPool(url);
  const db = createDb(pool);
  const staticDir = mkdtempSync(join(tmpdir(), "orbit-og-"));
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><html><head><meta charset=\"UTF-8\" /><title>Orbit</title></head><body></body></html>");
  const app = createApp({ staticDir });
  const env = {
    DB: db,
    APP_URL: "https://orbit.test",
    OWNER_EMAIL: "owner@example.com",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "x".repeat(64),
  } as Env;
  const get = (path: string) => app.request(path, {}, env);
  const now = "2026-12-15T13:58:00.000Z";

  before(async () => {
    const admin = createPool(baseUrl);
    try {
      await admin.query(`CREATE DATABASE "${ogDbName}"`);
    } catch (err) {
      if ((err as { code?: string }).code !== "42P04") throw err; // already exists
    } finally {
      await admin.end();
    }
    await runMigrations(url, undefined, () => {});
    await db.execute(sql`TRUNCATE report_projects, reports, report_pages CASCADE`);
    await db.execute(sql`INSERT INTO report_projects (id, name, color, is_public, sort_order, created_at, updated_at) VALUES
      ('pub', 'Orbit Web', '#007AFF', 1, 'a', ${now}, ${now}), ('priv', 'Secret', '#FF3B30', 0, 'b', ${now}, ${now})`);
    await db.execute(sql`INSERT INTO reports (id, number, type, title, body, status, project_id, sort_order, created_by, created_at, updated_at, status_changed_at, hidden_from_public) VALUES
      ('a', 924, 'bug', ${'Drops <b>"dates"</b> & times for jane@example.com'}, ${"**Paste** a line, mail bob@example.com"}, 'in_progress', 'pub', 'a', 'owner', ${now}, ${now}, ${now}, 0),
      ('b', 925, 'bug', 'Private title', 'private body', 'new', 'priv', 'b', 'owner', ${now}, ${now}, ${now}, 0),
      ('c', 926, 'bug', 'Hidden title', 'hidden body', 'new', 'pub', 'c', 'owner', ${now}, ${now}, ${now}, 1),
      ('d', 927, 'bug', 'Second public', 'second body', 'new', 'priv', 'd', 'owner', ${now}, ${now}, ${now}, 0),
      ('e', 928, 'bug', 'Stale column', 'stale body', 'new', 'pub', 'e', 'owner', ${now}, ${now}, ${now}, 0)`);
    // Projects come from the links (0008): 927's public project is its second one;
    // 928 still says 'pub' in reports.project_id but has no link, so it isn't public.
    await db.execute(sql`INSERT INTO report_project_links (report_id, project_id, position) VALUES
      ('a', 'pub', 0), ('b', 'priv', 0), ('c', 'pub', 0), ('d', 'priv', 0), ('d', 'pub', 1)`);
  });

  after(async () => {
    await db.execute(sql`TRUNCATE report_projects, reports, report_pages CASCADE`);
    await pool.end();
  });

  test("a public report's link gets its title, readme and image", async () => {
    for (const path of ["/r/924", "/board?type=bug&n=924"]) {
      const res = await get(path);
      assert.equal(res.headers.get("Cache-Control"), "no-cache");
      const html = await res.text();
      assert.ok(html.includes(`<meta property="og:title" content="#924 Drops &lt;b&gt;&quot;dates&quot;&lt;/b&gt; &amp; times for [email hidden]" />`), html);
      assert.ok(html.includes(`<meta property="og:description" content="Paste a line, mail [email hidden]" />`));
      assert.ok(html.includes(`<meta property="og:url" content="https://orbit.test/r/924" />`));
      assert.ok(html.includes(`<meta property="og:site_name" content="In the Works" />`));
      assert.ok(/<meta property="og:image" content="https:\/\/orbit\.test\/og\/r\/924\.png\?v=[0-9a-f]{12}" \/>/.test(html));
      assert.ok(html.includes(`<meta name="twitter:card" content="summary_large_image" />`));
      assert.ok(!html.includes("example.com"));
    }
  });

  test("a report is public through any of its projects, shown with its first public one", async () => {
    const card = await findPublicReport(db, 927);
    assert.ok(card);
    assert.deepEqual(card.project, { name: "Orbit Web", color: "#007AFF" });
    const html = await (await get("/r/927")).text();
    assert.ok(html.includes(`<meta property="og:title" content="#927 Second public" />`), html);
    assert.ok(!html.includes("Secret"));
    assert.equal(await findPublicReport(db, 928), null);
  });

  test("private, hidden and missing reports get the generic tags", async () => {
    for (const n of [925, 926, 928, 999]) {
      const html = await (await get(`/r/${n}`)).text();
      assert.ok(html.includes(`<title>In the Works</title>`));
      assert.ok(!/Private|Hidden|Stale|private body|hidden body|stale body/.test(html));
      assert.ok(html.includes(`content="https://orbit.test/og/board.png"`));
    }
    const home = await (await get("/settings")).text();
    assert.ok(home.includes(`<meta property="og:site_name" content="Orbit" />`));
  });

  test("the image is a 1200 x 630 PNG, cached", async () => {
    const first = await get("/og/r/924.png");
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("Content-Type"), "image/png");
    assert.equal(first.headers.get("Cache-Control"), "public, max-age=3600");
    const png = Buffer.from(await first.arrayBuffer());
    assert.deepEqual(png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    const t = performance.now();
    const again = Buffer.from(await (await get("/og/r/924.png")).arrayBuffer());
    assert.ok(performance.now() - t < 50, "second render should come from the cache");
    assert.ok(again.equals(png));
    // Private and missing: the generic image, never a 404 that tells them apart.
    const priv = Buffer.from(await (await get("/og/r/925.png")).arrayBuffer());
    const missing = Buffer.from(await (await get("/og/r/999.png")).arrayBuffer());
    assert.ok(priv.equals(missing));
    assert.equal((await get("/og/r/abc.png")).status, 404);
  });
});
