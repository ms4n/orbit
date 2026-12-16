import { test } from "node:test";
import assert from "node:assert/strict";
import { publicReportBody } from "../src/services/report-service";
import { loadConfig } from "../src/config";

const body = "Error here: ![shot.png](/api/v1/reports/files/0b9c1f3e-1111-4222-8333-944455556666/shot.png)";

test("public bodies link files through the app by default", () => {
  assert.match(publicReportBody(body), /\]\(\/api\/public\/report-files\/0b9c1f3e-[^)]+\/shot\.png\)/);
});

test("public bodies use PUBLIC_FILES_ORIGIN when set", () => {
  const out = publicReportBody(body, "https://product-files.liwip.com");
  assert.ok(out.includes("](https://product-files.liwip.com/0b9c1f3e-1111-4222-8333-944455556666/shot.png)"), out);
  assert.ok(!out.includes("/api/"));
});

test("PUBLIC_FILES_ORIGIN must be a bare https origin", () => {
  const base = { DATABASE_URL: "postgres://x", APP_URL: "https://orbit.test", SESSION_SECRET: "s".repeat(40), OWNER_EMAIL: "o@example.com" };
  const load = (v: string) => loadConfig({ ...base, PUBLIC_FILES_ORIGIN: v }, { staticDir: "." }).settings.PUBLIC_FILES_ORIGIN;
  assert.equal(load("https://product-files.liwip.com/"), "https://product-files.liwip.com");
  assert.throws(() => load("http://product-files.liwip.com"));
  assert.throws(() => load("https://product-files.liwip.com/files"));
});
