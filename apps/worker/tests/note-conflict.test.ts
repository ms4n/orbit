import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { AccountDb } from "../src/db/account-db";
import { TaskService } from "../src/services/task-service";

it("preserves the other device's note if it changes during a versioned save", async () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  try {
    for (const file of ["0001_init", "0002_p0_p1_features", "0003_multi_account"]) {
      sqlite.exec(readFileSync(new URL(`../../../migrations/${file}.sql`, import.meta.url), "utf-8"));
    }
    sqlite.exec(`INSERT INTO tasks(id,title,description,sort_order,created_at,updated_at)
      VALUES ('t','Review','Before','1','1','1')`);
    const db = {
      prepare(sql: string) {
        const stmt = sqlite.prepare(sql);
        stmt.setReturnArrays(true);
        return {
          bind: (...values: string[]) => ({
            raw: () => stmt.all(...values),
            run() {
              // The initial read has already passed. Race this write at the SQL boundary.
              sqlite.exec("UPDATE tasks SET description='Remote', version=2 WHERE id='t'");
              return { meta: stmt.run(...values) };
            },
          }),
        };
      },
    } as unknown as D1Database;
    const service = new TaskService(new AccountDb(db, "owner"));
    await expect(service.updateTask("t", { description: "Local", version: 1 }))
      .rejects.toMatchObject({ status: 409 });
    expect(await service.getTaskById("t")).toMatchObject({ description: "Remote", version: 2 });
  } finally {
    sqlite.close();
  }
});
