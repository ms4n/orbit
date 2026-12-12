import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { AccountDb } from "../src/db/account-db";
import { TaskService } from "../src/services/task-service";

it("separates a project's completed history from active and other projects' tasks", async () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  for (const file of ["0001_init", "0002_p0_p1_features", "0003_multi_account"]) {
    sqlite.exec(readFileSync(new URL(`../../../migrations/${file}.sql`, import.meta.url), "utf-8"));
  }
  sqlite.exec(`
    INSERT INTO projects(id,name,sort_order,created_at,updated_at)
      VALUES ('p1','A','1','1','1'), ('p2','B','2','2','2');
    INSERT INTO tasks(id,title,status,project_id,sort_order,created_at,updated_at)
      VALUES ('t1','A','open','p1','1','1','1'), ('t2','B','completed','p1','2','2','2'),
             ('t3','C','completed','p2','3','3','3');
  `);
  const db = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      stmt.setReturnArrays(true);
      return { bind: (...values: string[]) => ({ raw: () => stmt.all(...values) }) };
    },
  } as unknown as D1Database;
  const service = new TaskService(new AccountDb(db, "owner"));
  expect((await service.listTasks({ projectId: "p1", view: "completed" })).map(t => t.id)).toEqual(["t2"]);
  expect((await service.listTasks({ projectId: "p1" })).map(t => t.id)).toEqual(["t1"]);
  sqlite.close();
});
