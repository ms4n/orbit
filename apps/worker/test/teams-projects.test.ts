/**
 * Teams and multiple projects per report: the 0008 backfill, projectIds and
 * the legacy `project` field, owner-only team management, the team filter,
 * the public board (any public project, never teams or owners), and link
 * cleanup when a project or team is deleted. Needs a real Postgres.
 *
 *   TEST_DATABASE_URL=postgres://... node --import tsx --test test/teams-projects.test.ts
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { Report, ReportTeam } from "@orbit/shared";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";
import { ReportService } from "../src/services/report-service";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "tp-owner@example.com";
const MEMBER = "tp-member@example.com";
const OTHER = "tp-other@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

describe("0008 backfill", { skip }, () => {
  test("every report's project_id becomes its primary project link", async () => {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    const schema = `bf_${Date.now()}`;
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}`);
      // Just enough of 0001's shape for 0008 to run against.
      await client.query(`
        CREATE TABLE report_projects (id text COLLATE "C" PRIMARY KEY, name text NOT NULL);
        CREATE TABLE reports (id text COLLATE "C" PRIMARY KEY, project_id text COLLATE "C" REFERENCES report_projects (id));
        INSERT INTO report_projects VALUES ('p-liwip', 'Liwip'), ('p-other', 'Other');
        INSERT INTO reports VALUES ('r1', 'p-liwip'), ('r2', 'p-liwip'), ('r3', NULL), ('r4', 'p-other');
      `);
      const file = fileURLToPath(new URL("../../../migrations-pg/0008_teams_projects.sql", import.meta.url));
      await client.query(readFileSync(file, "utf8"));
      const { rows } = await client.query<{ report_id: string; project_id: string; position: number }>(
        "SELECT report_id, project_id, position FROM report_project_links ORDER BY report_id"
      );
      assert.deepEqual(rows, [
        { report_id: "r1", project_id: "p-liwip", position: 0 },
        { report_id: "r2", project_id: "p-liwip", position: 0 },
        { report_id: "r4", project_id: "p-other", position: 0 },
      ]);
      // The team tables exist and start empty.
      const teams = await client.query("SELECT count(*)::int AS n FROM report_teams");
      assert.equal(teams.rows[0].n, 0);
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await client.end();
    }
  });
});

describe("teams and multiple projects", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const db = createDb(pool);
  const app = createApp();
  const env: Env = {
    DB: db,
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: `${MEMBER},${OTHER}`,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  };
  const tag = Date.now().toString(36);
  let ownerCookie = "";
  let memberCookie = "";
  let apiToken = "";
  /** name -> id */
  const p = {} as Record<"Alpha" | "Beta" | "Gamma" | "Pub" | "Doomed", string>;

  async function call(
    method: string,
    path: string,
    opts: { body?: unknown; cookie?: string | false; headers?: Record<string, string> } = {}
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
    return { status: res.status, json, text };
  }

  async function createReport(body: Record<string, unknown>, opts: { cookie?: string | false; headers?: Record<string, string> } = {}) {
    const res = await call("POST", "/api/v1/reports", { body: { type: "bug", ...body }, ...opts });
    assert.equal(res.status, 201, res.text);
    return res.json!.report as Report;
  }

  async function patchReport(ref: string | number, body: Record<string, unknown>, opts: { cookie?: string | false; headers?: Record<string, string> } = {}) {
    const res = await call("PATCH", `/api/v1/reports/${ref}`, { body, ...opts });
    assert.equal(res.status, 200, res.text);
    return res.json!.report as Report;
  }

  async function makeProject(name: keyof typeof p, isPublic = false) {
    const res = await call("POST", "/api/v1/reports/projects", { body: { name: `${name} ${tag}`, isPublic } });
    assert.equal(res.status, 201, res.text);
    p[name] = (res.json!.project as { id: string }).id;
    return p[name];
  }

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, env.SESSION_SECRET);
    memberCookie = await signSessionToken({ accounts: [{ email: MEMBER }], active: MEMBER }, env.SESSION_SECRET);
    const tokenRes = await call("POST", "/api/v1/tokens", { body: { name: `tp-token-${tag}`, scopes: "reports:read reports:write" } });
    assert.equal(tokenRes.status, 201, tokenRes.text);
    apiToken = String(tokenRes.json!.plaintext);
    await makeProject("Alpha");
    await makeProject("Beta");
    await makeProject("Gamma");
    await makeProject("Pub", true);
  });

  after(async () => {
    await pool.end();
  });

  test("create with several projects: projectId is always projectIds[0]", async () => {
    const r = await createReport({ title: `multi ${tag}`, projects: [p.Alpha, `beta ${tag}`] });
    assert.deepEqual(r.projectIds, [p.Alpha, p.Beta]);
    assert.equal(r.projectId, p.Alpha);
    assert.deepEqual(r.teamIds, []);

    // `project` with `projects` becomes the primary one.
    const r2 = await createReport({ title: `multi2 ${tag}`, project: p.Beta, projects: [p.Alpha, p.Beta] });
    assert.deepEqual(r2.projectIds, [p.Beta, p.Alpha]);
    assert.equal(r2.projectId, p.Beta);

    // Legacy single project still works.
    const r3 = await createReport({ title: `single ${tag}`, project: `ALPHA ${tag}` });
    assert.deepEqual(r3.projectIds, [p.Alpha]);
    assert.equal(r3.projectId, p.Alpha);

    // reports.project_id is kept in step.
    const { rows } = await pool.query<{ project_id: string }>("SELECT project_id FROM reports WHERE id = $1", [r2.id]);
    assert.equal(rows[0]!.project_id, p.Beta);

    const bad = await call("POST", "/api/v1/reports", { body: { type: "bug", title: "x", projects: ["nope-nope"] } });
    assert.equal(bad.status, 400, bad.text);
  });

  test("update: projects sets the list, legacy project replaces the primary and keeps the rest", async () => {
    const r = await createReport({ title: `upd ${tag}`, projects: [p.Alpha, p.Beta] });

    // Replaces the primary (Alpha), keeps Beta.
    let u = await patchReport(r.id, { project: p.Gamma });
    assert.deepEqual(u.projectIds, [p.Gamma, p.Beta]);
    assert.equal(u.projectId, p.Gamma);

    // Already in the list: moves to first.
    u = await patchReport(r.id, { project: p.Beta });
    assert.deepEqual(u.projectIds, [p.Beta, p.Gamma]);
    assert.equal(u.projectId, p.Beta);

    // Exact list.
    u = await patchReport(r.id, { projects: [p.Alpha, p.Gamma, p.Alpha] });
    assert.deepEqual(u.projectIds, [p.Alpha, p.Gamma]);
    assert.equal(u.projectId, p.Alpha);

    // Something else changing leaves the projects alone.
    u = await patchReport(r.id, { title: `upd renamed ${tag}` });
    assert.deepEqual(u.projectIds, [p.Alpha, p.Gamma]);

    // null alone removes the primary only; the next one becomes primary.
    u = await patchReport(r.id, { project: null });
    assert.deepEqual(u.projectIds, [p.Gamma]);
    assert.equal(u.projectId, p.Gamma);
    u = await patchReport(r.id, { project: null });
    assert.deepEqual(u.projectIds, []);
    assert.equal(u.projectId, null);
    // Nothing left to remove: still none.
    u = await patchReport(r.id, { project: null });
    assert.deepEqual(u.projectIds, []);

    // Legacy project on a report with none.
    u = await patchReport(r.id, { project: p.Beta });
    assert.deepEqual(u.projectIds, [p.Beta]);

    const listed = await call("GET", "/api/v1/reports");
    const fromList = (listed.json!.reports as Report[]).find((x) => x.id === r.id)!;
    assert.deepEqual(fromList.projectIds, [p.Beta]);
    assert.equal(fromList.projectId, p.Beta);
  });

  test("a token adding a public project hides the report; a person's doesn't", async () => {
    const bearer = { Authorization: `Bearer ${apiToken}` };
    const r = await createReport({ title: `tok ${tag}`, project: p.Alpha }, { cookie: false, headers: bearer });
    assert.equal(r.hiddenFromPublic, false);
    // Reordering or keeping existing projects isn't a move.
    let u = await patchReport(r.id, { projects: [p.Alpha, p.Beta] }, { cookie: false, headers: bearer });
    assert.equal(u.hiddenFromPublic, false);
    u = await patchReport(r.id, { projects: [p.Alpha, p.Beta, p.Pub] }, { cookie: false, headers: bearer });
    assert.equal(u.hiddenFromPublic, true);
    assert.deepEqual(u.projectIds, [p.Alpha, p.Beta, p.Pub]);

    const byPerson = await createReport({ title: `person ${tag}`, project: p.Alpha, hiddenFromPublic: false });
    const moved = await patchReport(byPerson.id, { projects: [p.Alpha, p.Pub] });
    assert.equal(moved.hiddenFromPublic, false);
  });

  test("teams: everyone reads, only the owner manages (403 for a member)", async () => {
    const created = await call("POST", "/api/v1/reports/teams", {
      body: { name: `Design ${tag}`, members: [OTHER.toUpperCase(), MEMBER] },
    });
    assert.equal(created.status, 201, created.text);
    const design = created.json!.team as ReportTeam;
    assert.deepEqual(design.members, [MEMBER, OTHER].sort());
    assert.ok(design.color);

    const dup = await call("POST", "/api/v1/reports/teams", { body: { name: `DESIGN ${tag}` } });
    assert.equal(dup.status, 409, dup.text);

    const unknown = await call("POST", "/api/v1/reports/teams", { body: { name: `Nobody ${tag}`, members: ["stranger@example.com"] } });
    assert.equal(unknown.status, 400, unknown.text);

    // A member: 403 for create, edit and delete, even with a bad body.
    for (const [method, path, body] of [
      ["POST", "/api/v1/reports/teams", { name: `Sneaky ${tag}` }],
      ["POST", "/api/v1/reports/teams", {}],
      ["PATCH", `/api/v1/reports/teams/${design.id}`, { name: "Renamed" }],
      ["DELETE", `/api/v1/reports/teams/${design.id}`, undefined],
    ] as const) {
      const res = await call(method, path, { body, cookie: memberCookie });
      assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
    }
    // An API token can't either.
    const tokenTry = await call("POST", "/api/v1/reports/teams", {
      body: { name: `Bot ${tag}` },
      cookie: false,
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    assert.equal(tokenTry.status, 403, tokenTry.text);

    // The member can read them, and they come with the board.
    const list = await call("GET", "/api/v1/reports/teams", { cookie: memberCookie });
    assert.equal(list.status, 200, list.text);
    assert.ok((list.json!.teams as ReportTeam[]).some((t) => t.id === design.id));
    const board = await call("GET", "/api/v1/reports", { cookie: memberCookie });
    assert.ok((board.json!.teams as ReportTeam[]).some((t) => t.id === design.id));

    // The owner edits name, colour and members (exact list).
    const edited = await call("PATCH", `/api/v1/reports/teams/${design.id}`, {
      body: { name: `Design team ${tag}`, color: "#34C759", members: [OTHER] },
    });
    assert.equal(edited.status, 200, edited.text);
    const after = edited.json!.team as ReportTeam;
    assert.equal(after.name, `Design team ${tag}`);
    assert.equal(after.color, "#34C759");
    assert.deepEqual(after.members, [OTHER]);
  });

  test("tagging reports with teams and the team filter", async () => {
    const mk = async (name: string, opts: { members?: string[]; isPublic?: boolean } = {}) => {
      const res = await call("POST", "/api/v1/reports/teams", {
        body: { name: `${name} ${tag}`, members: opts.members ?? [], isPublic: opts.isPublic ?? false },
      });
      assert.equal(res.status, 201, res.text);
      return res.json!.team as ReportTeam;
    };
    const backend = await mk("Backend", { members: [MEMBER] });
    // Public cross-team can be seen & referenced by members; private cross-team cannot.
    const mobile = await mk("Mobile", { isPublic: true });
    const secret = await mk("SecretOps", { isPublic: false });

    // A member can tag reports with their own team or a public team (by id, slug, or name), not a private other team.
    const blocked = await call("POST", "/api/v1/reports", {
      body: { type: "bug", title: `blocked ${tag}`, teams: [secret.name] },
      cookie: memberCookie,
    });
    assert.equal(blocked.status, 400, blocked.text);

    const a = await createReport({ title: `team a ${tag}`, teams: [backend.id, `mobile ${tag}`] }, { cookie: memberCookie });
    assert.deepEqual([...a.teamIds].sort(), [backend.id, mobile.id].sort());
    const b = await createReport({ title: `team b ${tag}` });
    const tagged = await patchReport(b.id, { teams: [`BACKEND ${tag}`] });
    assert.deepEqual(tagged.teamIds, [backend.id]);
    const c = await createReport({ title: `team c ${tag}` });

    const q = `&q=${encodeURIComponent(`team`)}%20${encodeURIComponent(tag)}`;
    const ids = async (filter: string) => {
      const res = await call("GET", `/api/v1/reports?${filter}${q}`);
      assert.equal(res.status, 200, res.text);
      return (res.json!.reports as Report[]).map((r) => r.id).sort();
    };
    assert.deepEqual(await ids(`team=${backend.id}`), [a.id, b.id].sort());
    assert.deepEqual(await ids(`team=${encodeURIComponent(`Mobile ${tag}`)}`), [a.id]);
    assert.deepEqual(await ids(`team=${mobile.slug}`), [a.id]);
    assert.deepEqual(await ids("team=none"), [c.id]);
    const bad = await call("GET", "/api/v1/reports?team=no-such-team-anywhere");
    assert.equal(bad.status, 400, bad.text);

    // [] clears.
    const cleared = await patchReport(b.id, { teams: [] });
    assert.deepEqual(cleared.teamIds, []);
  });

  test("cross-team visibility and team-wise public board (Postgres E2E)", async () => {
    const mkTeam = async (name: string, body: Record<string, unknown>) => {
      const res = await call("POST", "/api/v1/reports/teams", { body: { name: `${name} ${tag}`, ...body } });
      assert.equal(res.status, 201, res.text);
      return res.json!.team as ReportTeam;
    };
    const engPublic = await mkTeam("EngPub", { boardMode: "engineering", isPublic: true, members: [OTHER] });
    const srcPrivate = await mkTeam("SrcPriv", { boardMode: "general", isPublic: false, members: [OTHER] });
    const mktOwn = await mkTeam("MktOwn", { boardMode: "general", isPublic: false, members: [MEMBER] });

    const engPubItem = await createReport({
      type: "bug",
      title: `eng public bug ${tag}`,
      teams: [engPublic.id],
      hiddenFromPublic: false,
    });
    const engHiddenItem = await createReport({
      type: "feature",
      title: `eng hidden draft ${tag}`,
      teams: [engPublic.id],
      hiddenFromPublic: true,
    });
    const srcPrivItem = await createReport({
      type: "task",
      title: `src private work ${tag}`,
      teams: [srcPrivate.id],
      hiddenFromPublic: false,
    });
    const mktOwnItem = await createReport({
      type: "task",
      title: `mkt own work ${tag}`,
      teams: [mktOwn.id],
      hiddenFromPublic: false,
    });

    // Member (in MktOwn): sees own team + EngPub (non-hidden), NEVER EngPub hidden or SrcPriv
    const memberList = await call("GET", `/api/v1/reports?q=${encodeURIComponent(tag)}`, { cookie: memberCookie });
    assert.equal(memberList.status, 200, memberList.text);
    const seenIds = new Set((memberList.json!.reports as Report[]).map((r) => r.id));
    assert.equal(seenIds.has(mktOwnItem.id), true);
    assert.equal(seenIds.has(engPubItem.id), true);
    assert.equal(seenIds.has(engHiddenItem.id), false);
    assert.equal(seenIds.has(srcPrivItem.id), false);

    // Direct GET on private cross-team item returns 404 (no existence leak)
    assert.equal((await call("GET", `/api/v1/reports/${srcPrivItem.number}`, { cookie: memberCookie })).status, 404);
    assert.equal((await call("GET", `/api/v1/reports/${engHiddenItem.number}`, { cookie: memberCookie })).status, 404);

    // Cross-team public item: read + comment allowed, PATCH/DELETE blocked with 403
    assert.equal((await call("GET", `/api/v1/reports/${engPubItem.number}`, { cookie: memberCookie })).status, 200);
    const commentRes = await call("POST", `/api/v1/reports/${engPubItem.number}/comments`, {
      body: { body: "Following up from Marketing" },
      cookie: memberCookie,
    });
    assert.equal(commentRes.status, 201, commentRes.text);
    const editBlocked = await call("PATCH", `/api/v1/reports/${engPubItem.number}`, {
      body: { status: "done" },
      cookie: memberCookie,
    });
    assert.equal(editBlocked.status, 403, editBlocked.text);

    // Super admin (owner): sees and edits everything
    assert.equal((await call("GET", `/api/v1/reports/${srcPrivItem.number}`)).status, 200);
    assert.equal((await call("PATCH", `/api/v1/reports/${srcPrivItem.number}`, { body: { status: "in_progress" } })).status, 200);

    // Public board ?team=<slug>: shows EngPub items & team metadata, hides private teams and member emails
    const pub = await call("GET", `/api/public/reports?team=${engPublic.slug}`, { cookie: false });
    assert.equal(pub.status, 200, pub.text);
    const pubNumbers = (pub.json!.reports as Array<{ number: number }>).map((r) => r.number);
    assert.ok(pubNumbers.includes(engPubItem.number));
    assert.ok(!pubNumbers.includes(engHiddenItem.number));
    assert.ok(!pubNumbers.includes(srcPrivItem.number));
    assert.ok(!pub.text.includes(srcPrivate.name));
    assert.ok(!pub.text.includes(OTHER));
    assert.ok((pub.json!.teams as Array<{ slug: string }>).some((t) => t.slug === engPublic.slug));

    // Public board ?team=<private-slug>: returns 0 items and never leaks the private team
    const pubPriv = await call("GET", `/api/public/reports?team=${srcPrivate.slug}`, { cookie: false });
    assert.equal(pubPriv.status, 200);
    assert.deepEqual(pubPriv.json!.reports, []);
    assert.ok(!pubPriv.text.includes(srcPrivate.name));
  });

  test("public board: shown if any project is public; never teams or owners", async () => {
    const team = await call("POST", "/api/v1/reports/teams", { body: { name: `Secret squad ${tag}` } });
    assert.equal(team.status, 201, team.text);
    const teamName = (team.json!.team as ReportTeam).name;

    // Public project second: still on the board.
    const shown = await createReport({
      title: `public second ${tag}`,
      projects: [p.Alpha, p.Pub],
      teams: [teamName],
      owners: [MEMBER],
      hiddenFromPublic: false,
      body: `![shot](/api/v1/reports/files/11111111-2222-3333-4444-${tag.padStart(12, "0").slice(-12)}/a.png)`,
    });
    const privateOnly = await createReport({ title: `private only ${tag}`, projects: [p.Alpha, p.Beta], hiddenFromPublic: false });
    const hidden = await createReport({ title: `hidden ${tag}`, projects: [p.Pub], hiddenFromPublic: true });

    const res = await call("GET", "/api/public/reports", { cookie: false });
    assert.equal(res.status, 200, res.text);
    const list = res.json!.reports as Array<Record<string, unknown>>;
    const ours = new Set([shown.number, privateOnly.number, hidden.number]);
    const mine = list.filter((r) => ours.has(r.number as number));
    assert.deepEqual(
      mine.map((r) => r.number),
      [shown.number]
    );
    const item = mine[0]!;
    // The public project only: Alpha is private, so its name stays out.
    assert.deepEqual(item.project, { name: `Pub ${tag}`, color: (item.project as { color: string }).color });
    assert.deepEqual((item.projects as Array<{ name: string }>).map((x) => x.name), [`Pub ${tag}`]);
    for (const key of ["teamIds", "teams", "owners", "projectIds", "projectId", "id", "reporter"]) {
      assert.equal(key in item, false, `public report must not carry ${key}`);
    }
    assert.ok(!res.text.includes(teamName), "team names never reach the public board");
    assert.ok(!res.text.includes(`Alpha ${tag}`), "private project names never reach the public board");
    assert.ok(!list.some((r) => r.number === privateOnly.number || r.number === hidden.number));

    // Files: public through any public project.
    const svc = new ReportService(env);
    const fileId = `11111111-2222-3333-4444-${tag.padStart(12, "0").slice(-12)}`;
    assert.equal(await svc.isPublicFile(fileId), true);
    await patchReport(shown.id, { projects: [p.Alpha] });
    assert.equal(await svc.isPublicFile(fileId), false);
  });

  test("similar search with a project matches any linked project", async () => {
    const r = await createReport({
      title: `Zebra crossing animation stutters ${tag}`,
      body: "The zebra crossing animation stutters on low end phones.",
      projects: [p.Gamma, p.Pub],
      hiddenFromPublic: false,
    });
    const svc = new ReportService(env);
    const matches = await svc.findSimilar({ query: `zebra crossing animation stutters ${tag}`, project: `Pub ${tag}` });
    const hit = matches.find((m) => m.report.id === r.id);
    assert.ok(hit, "secondary project matches");
    assert.equal(hit.publicUrl, `${ORIGIN}/r/${r.number}`);
    const none = await svc.findSimilar({ query: `zebra crossing animation stutters ${tag}`, project: `Beta ${tag}` });
    assert.ok(!none.some((m) => m.report.id === r.id));
  });

  test("deleting a project removes its links and recomputes the primary", async () => {
    const doomed = await makeProject("Doomed");
    const r1 = await createReport({ title: `del1 ${tag}`, projects: [doomed, p.Beta, p.Gamma] });
    const r2 = await createReport({ title: `del2 ${tag}`, projects: [doomed] });
    const r3 = await createReport({ title: `del3 ${tag}`, projects: [p.Gamma, doomed] });

    const del = await call("DELETE", `/api/v1/reports/projects/${doomed}`);
    assert.equal(del.status, 204, del.text);

    const get = async (id: string) => (await call("GET", `/api/v1/reports/${id}`)).json!.report as Report;
    const a = await get(r1.id);
    assert.deepEqual(a.projectIds, [p.Beta, p.Gamma]);
    assert.equal(a.projectId, p.Beta);
    const b = await get(r2.id);
    assert.deepEqual(b.projectIds, []);
    assert.equal(b.projectId, null);
    const c = await get(r3.id);
    assert.deepEqual(c.projectIds, [p.Gamma]);
    assert.equal(c.projectId, p.Gamma);

    const { rows } = await pool.query<{ id: string; project_id: string | null }>(
      "SELECT id, project_id FROM reports WHERE id = ANY($1) ORDER BY id",
      [[r1.id, r2.id, r3.id]]
    );
    const col = new Map(rows.map((r) => [r.id, r.project_id]));
    assert.equal(col.get(r1.id), p.Beta);
    assert.equal(col.get(r2.id), null);
    assert.equal(col.get(r3.id), p.Gamma);
    const links = await pool.query("SELECT 1 FROM report_project_links WHERE project_id = $1", [doomed]);
    assert.equal(links.rowCount, 0);
  });

  test("deleting a project waits for a report gaining it, and a report losing the race gets a 400", async () => {
    const svc = new ReportService(env);
    const racing = await makeProject("Doomed");
    const r = await createReport({ title: `race ${tag}`, projects: [p.Beta] });

    // Another writer adds the project and hasn't committed yet: the delete has to wait for it.
    const other = new pg.Client({ connectionString: DATABASE_URL });
    await other.connect();
    try {
      await other.query("BEGIN");
      await other.query("INSERT INTO report_project_links (report_id, project_id, position) VALUES ($1, $2, -1)", [r.id, racing]);
      await other.query("UPDATE reports SET project_id = $2 WHERE id = $1", [r.id, racing]);
      const deleting = svc.deleteProject(racing);
      await new Promise((done) => setTimeout(done, 150));
      await other.query("COMMIT");
      await deleting;
    } finally {
      await other.end();
    }
    const after = (await call("GET", `/api/v1/reports/${r.id}`)).json!.report as Report;
    assert.deepEqual(after.projectIds, [p.Beta]);
    assert.equal(after.projectId, p.Beta);
    const { rows } = await pool.query<{ project_id: string | null }>("SELECT project_id FROM reports WHERE id = $1", [r.id]);
    assert.equal(rows[0]!.project_id, p.Beta);

    // The other way round: a delete in progress, then an update and a create adding the project.
    const doomed2 = await makeProject("Doomed");
    const deleter = new pg.Client({ connectionString: DATABASE_URL });
    await deleter.connect();
    try {
      await deleter.query("BEGIN");
      await deleter.query("SELECT 1 FROM report_projects WHERE id = $1 FOR UPDATE", [doomed2]);
      await deleter.query("DELETE FROM report_projects WHERE id = $1", [doomed2]);
      const updating = svc.update(r.id, { projects: [p.Beta, doomed2] }, { byPerson: true }).then(
        () => null,
        (err: { status?: number; message?: string }) => err
      );
      const creating = svc
        .create({ type: "bug", title: `race create ${tag}`, body: "", status: "new", owners: [], projects: [doomed2] }, {
          actor: OWNER,
          source: "orbit",
          byPerson: true,
        })
        .then(
          () => null,
          (err: { status?: number; message?: string }) => err
        );
      await new Promise((done) => setTimeout(done, 150));
      await deleter.query("COMMIT");
      for (const err of [await updating, await creating]) {
        assert.ok(err, "expected the write to fail");
        assert.equal(err.status, 400);
        assert.match(String(err.message), /no longer exists/);
      }
    } finally {
      await deleter.end();
    }
  });

  test("a team member who left Orbit can stay on the team or be removed, but not be added", async () => {
    const created = await call("POST", "/api/v1/reports/teams", { body: { name: `Leavers ${tag}`, members: [OTHER, MEMBER] } });
    assert.equal(created.status, 201, created.text);
    const team = created.json!.team as ReportTeam;
    // OTHER has left the allowlist.
    const svc = new ReportService({ ...env, ALLOWED_EMAILS: MEMBER });
    const kept = await svc.updateTeam(team.id, { members: [OTHER, MEMBER], name: `Leavers two ${tag}` });
    assert.deepEqual(kept.members, [MEMBER, OTHER].sort());
    const removed = await svc.updateTeam(team.id, { members: [MEMBER] });
    assert.deepEqual(removed.members, [MEMBER]);
    await assert.rejects(svc.updateTeam(team.id, { members: [MEMBER, OTHER] }), (err: { status?: number }) => err.status === 400);
  });

  test("deleting a team removes its links and members", async () => {
    const res = await call("POST", "/api/v1/reports/teams", { body: { name: `Temp ${tag}`, members: [MEMBER] } });
    const temp = res.json!.team as ReportTeam;
    const keep = await call("POST", "/api/v1/reports/teams", { body: { name: `Keep ${tag}` } });
    const kept = keep.json!.team as ReportTeam;
    const r = await createReport({ title: `teamdel ${tag}`, teams: [temp.id, kept.id] });

    const del = await call("DELETE", `/api/v1/reports/teams/${temp.id}`);
    assert.equal(del.status, 204, del.text);
    const after = (await call("GET", `/api/v1/reports/${r.id}`)).json!.report as Report;
    assert.deepEqual(after.teamIds, [kept.id]);
    assert.ok(after.updatedAt > r.updatedAt);
    const members = await pool.query("SELECT 1 FROM report_team_members WHERE team_id = $1", [temp.id]);
    assert.equal(members.rowCount, 0);
    const missing = await call("DELETE", `/api/v1/reports/teams/${temp.id}`);
    assert.equal(missing.status, 404, missing.text);
  });

  test("webhook-style events carry the previous projects and teams", async () => {
    const svc = new ReportService(env);
    const { report } = await svc.create({ type: "bug", title: `ev ${tag}`, body: "", status: "new", owners: [], projects: [p.Alpha] }, {
      actor: OWNER,
      source: "orbit",
      byPerson: true,
    });
    const { events } = await svc.update(report.id, { projects: [p.Beta, p.Alpha] }, { byPerson: true });
    const updated = events.find((e) => e.event === "report.updated");
    assert.ok(updated);
    assert.deepEqual(updated.previous, { projectIds: [p.Alpha], teamIds: [] });
    assert.deepEqual(updated.report.projectIds, [p.Beta, p.Alpha]);
    // Nothing changed: no event.
    const same = await svc.update(report.id, { projects: [p.Beta, p.Alpha] }, { byPerson: true });
    assert.equal(same.events.length, 0);
  });
});
