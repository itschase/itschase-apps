import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { SqlStorage } from "@cloudflare/workers-types";
import { Cleanup, nextDaily } from "../server/githubCleanup";
import { GitHubError, type Actions, type Run } from "../server/githubApp";
import type { Dashboard } from "../shared/github";

const id = 1490406458;
const run = (n: number): Run => ({
  id: n,
  status: "completed",
  created_at: "2020-01-01T00:00:00Z",
  repository: { id },
});
function fixture(overrides: Partial<Actions> = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...args: (string | number)[]) {
      const stmt = db.prepare(query);
      const rows = stmt.all(...args);
      return {
        toArray: () => rows,
        one: () => rows[0],
        rowsWritten: db.prepare("SELECT changes() AS n").get()!.n,
      };
    },
  } as unknown as SqlStorage;
  const removed: number[] = [];
  const api: Actions = {
    configured: true,
    repositories: async () => [{ id: 8, name: "itschase/example" }],
    list: async () => [run(1)],
    get: async (_, n) => run(n),
    remove: async (_, n) => {
      removed.push(n);
    },
    ...overrides,
  };
  let next = 0;
  const open = () =>
    new Cleanup(sql, api, async (t) => {
      next = t;
    });
  const service = open();
  const read = async () =>
    (await service.admin({ action: "read" })) as Dashboard;
  return { service, open, removed, read, next: () => next };
}
test("scans beyond 1,000 before deletion, deduplicates and rechecks activity and age", async () => {
  const f = fixture({
    list: async (_, page) =>
      page < 12
        ? Array.from({ length: 100 }, (_, i) => run((page - 1) * 100 + i + 1))
        : [
            run(1),
            { ...run(1101), status: "queued" },
            { ...run(1102), created_at: new Date().toISOString() },
          ],
    get: async (_, n) => ({
      ...run(n),
      status: n === 1 ? "in_progress" : "completed",
    }),
  });
  const { service, read } = f;
  assert.ok("error" in (await service.admin({ action: "cleanup", id })));
  await service.admin({ action: "check", id });
  assert.ok("error" in (await service.admin({ action: "check", id })));
  for (let i = 0; i < 12; i++) await service.alarm();
  const j = (await read()).jobs[0];
  assert.equal(j.scanned, 1102);
  assert.equal(j.eligible, 1100);
  assert.equal(j.cutoff, j.started - 7 * 86400000);
  assert.equal(j.status, "Completed");
  await service.admin({ action: "cleanup", id });
  for (let i = 0; i < 12; i++) await service.alarm();
  assert.deepEqual(f.removed, []);
  const resumed = f.open();
  await resumed.alarm();
  await resumed.alarm();
  assert.deepEqual(f.removed, [2]);
  assert.equal((await read()).total, 1);
  await resumed.admin({ action: "stop", id });
  await resumed.alarm();
  assert.deepEqual(f.removed, [2]);
});
test("scheduled deletion runs once, checkpoints progress and pauses on retention change", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-12T17:30Z"),
  });
  const { service, read, next, removed } = fixture();
  await service.admin({ action: "check", id });
  await service.alarm();
  await service.admin({
    action: "policy",
    id,
    hour: 3,
    days: 7,
    enabled: true,
  });
  assert.equal(next(), Date.parse("2026-12-13T08:00Z"));
  t.mock.timers.tick(next() - Date.now());
  await service.alarm();
  await service.alarm();
  await service.alarm();
  assert.deepEqual(removed, [1]);
  assert.equal((await read()).jobs.length, 2);
  assert.equal((await read()).jobs[0].type, "scheduled");
  assert.equal(next(), Date.parse("2026-12-14T08:00Z"));
  assert.ok(
    "error" in
      (await service.admin({
        action: "policy",
        id,
        hour: 3,
        days: 1,
        enabled: true,
      })),
  );
  await service.admin({
    action: "policy",
    id,
    hour: 3,
    days: 1,
    enabled: false,
  });
  assert.ok("error" in (await service.admin({ action: "cleanup", id })));
  assert.equal(
    nextDaily(Date.parse("2026-03-08T05:00Z"), 3),
    Date.parse("2026-03-08T07:00Z"),
  );
});
test("installation restricts additions and failures do not count as deletions", async () => {
  const f = fixture({
    list: async (repo) => [{ ...run(5), repository: { id: repo.id } }],
    get: async (repo) => ({ ...run(5), repository: { id: repo.id } }),
    remove: async () => {
      throw new GitHubError(409);
    },
  });
  assert.ok("error" in (await f.service.admin({ action: "add", id: 999 })));
  await f.service.admin({ action: "add", id: 8 });
  await f.service.alarm();
  await f.service.admin({ action: "cleanup", id: 8 });
  await f.service.alarm();
  await f.service.alarm();
  const d = await f.read();
  assert.equal(d.total, 0);
  assert.equal(d.jobs.find((j) => j.type === "cleanup")?.status, "Partial");
});
test("rate limits defer work and mismatched repositories fail closed", async () => {
  const retry = Date.now() + 90000;
  const f = fixture({
    list: async () => {
      throw new GitHubError(429, retry);
    },
  });
  await f.service.admin({ action: "check", id });
  await f.service.alarm();
  assert.ok(f.next() >= retry);
  const g = fixture({
    list: async () => [{ ...run(1), repository: { id: 8 } }],
  });
  await g.service.admin({ action: "check", id });
  await g.service.alarm();
  assert.equal((await g.read()).jobs[0].status, "Failed");
  assert.deepEqual(g.removed, []);
});
