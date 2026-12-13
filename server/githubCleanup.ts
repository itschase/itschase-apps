import { GitHubWebhook } from "./githubWebhook";
import type { SqlStorage } from "@cloudflare/workers-types";
import type { Dashboard, Job, Managed, Policy } from "../shared/github";
import { GitHubError, type Actions, type Run } from "./githubApp";

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "2-digit",
  hourCycle: "h23",
});
export function nextDaily(now: number, hour: number) {
  // Walk actual hours so the offset follows daylight saving changes.
  let t = now - (now % 3600000);
  do {
    t += 3600000;
  } while (Number(eastern.format(t)) !== hour);
  return t;
}
export function eligible(run: Run, job: Job) {
  return (
    run.repository?.id === job.repo &&
    Number.isSafeInteger(run.id) &&
    run.status === "completed" &&
    Date.parse(run.created_at) < job.cutoff
  );
}
function valid(p: Policy) {
  return (
    Number.isInteger(p.days) &&
    p.days >= 1 &&
    p.days <= 365 &&
    Number.isInteger(p.hour) &&
    p.hour >= 0 &&
    p.hour <= 23 &&
    p.hour !== 2
  );
}
const initial: Policy = { days: 7, hour: 3, enabled: false };
export class Cleanup {
  readonly hook:GitHubWebhook;
  constructor(
    private db: Pick<SqlStorage, "exec">,
    private github: Actions,
    private wake: (when: number) => Promise<void>,
  ) {
    this.hook=new GitHubWebhook(db);
    db.exec(
      "CREATE TABLE IF NOT EXISTS policies(id INTEGER PRIMARY KEY, data TEXT)",
    );
    db.exec(
      "CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY, started INTEGER, active INTEGER, data TEXT)",
    );
    db.exec(
      "CREATE INDEX IF NOT EXISTS active_jobs ON history(active, started)",
    );
    for (const repo of [
      { id: 1490406458, name: "itschase/BlockTok" },
      { id: 1460423476, name: "itschase/ef-limited" },
    ]) {
      db.exec(
        "INSERT OR IGNORE INTO policies VALUES(?,?)",
        repo.id,
        JSON.stringify({ ...repo, ...initial, checked: false, next: 0 }),
      );
    }
    db.exec(
      "CREATE TABLE IF NOT EXISTS candidates(job TEXT, run INTEGER, target INTEGER, PRIMARY KEY(job,run))",
    );
  }
  private rows<T>(sql: string, ...args: (number | string)[]): T[] {
    return this.db
      .exec(sql, ...args)
      .toArray()
      .map((r) => JSON.parse(String(r.data)));
  }
  private repos() {
    return this.rows<Managed>("SELECT data FROM policies WHERE id>0");
  }
  private defaults() {
    return (
      this.rows<Policy>("SELECT data FROM policies WHERE id=0")[0] ?? initial
    );
  }
  private active() {
    return this.rows<Job>(
      "SELECT data FROM history WHERE active=1 ORDER BY started",
    );
  }
  private savePolicy(id: number, data: Policy) {
    this.db.exec(
      "INSERT OR REPLACE INTO policies VALUES(?,?)",
      id,
      JSON.stringify(data),
    );
  }
  private save(j: Job) {
    this.db.exec(
      "INSERT OR REPLACE INTO history VALUES(?,?,?,?)",
      j.id,
      j.started,
      j.ended ? 0 : 1,
      JSON.stringify(j),
    );
    if (j.ended) this.db.exec("DELETE FROM candidates WHERE job=?", j.id);
  }
  private start(r: Managed, type: Job["type"], now: number) {
    this.save({
      id: crypto.randomUUID(),
      repo: r.id,
      name: r.name,
      type,
      started: now,
      ended: 0,
      cutoff: now - r.days * 86400000,
      page: 1,
      status: "Scanning",
      scanned: 0,
      eligible: 0,
      deleted: 0,
      failed: 0,
      skipped: 0,
      errors: [],
      retry: 0,
    });
  }
  private snapshot(): Dashboard {
    return {
      configured: this.github.configured,
      webhook:this.hook.status(),
      repos: this.repos(),
      defaults: this.defaults(),
      jobs: this.rows<Job>(
        "SELECT data FROM history ORDER BY started DESC,id DESC LIMIT 100",
      ),
      total: Number(
        this.db
          .exec("SELECT sum(json_extract(data,'$.deleted')) AS n FROM history")
          .one().n,
      ),
      daily: this.db
        .exec<{ day: string; count: number }>(
          "SELECT date(started/1000,'unixepoch') AS day,sum(json_extract(data,'$.deleted')) AS count FROM history WHERE started>=? GROUP BY day",
          (Math.floor(Date.now() / 86400000) - 29) * 86400000,
        )
        .toArray(),
    };
  }
  async admin(input: {
    action: string;
    id?: number;
    days?: number;
    hour?: number;
    enabled?: boolean;
    offset?: number;
    previous?:string|null;
  }) {
    const { action, id } = input;
    if(action==="generateWebhook")return this.hook.generate(input.previous);
    if (action === "read") return this.snapshot();
    if (action === "older" && Number.isSafeInteger(input.offset))
      return {
        jobs: this.rows<Job>(
          "SELECT data FROM history ORDER BY started DESC,id DESC LIMIT 100 OFFSET ?",
          input.offset!,
        ),
      };
    if (
      !this.github.configured &&
      (["add", "discover", "cleanup", "check"].includes(action) ||
        (action === "policy" && input.enabled))
    )
      return { error: "Configure GitHub App credentials first." };
    if (action === "discover")
      return { available: await this.github.repositories() };
    if (action === "add") {
      const found = (await this.github.repositories()).find((r) => r.id === id);
      if (!found || this.repos().some((r) => r.id === id))
        return { error: "Choose an available repository." };
      const repo: Managed = {
        ...found,
        ...this.defaults(),
        enabled: false,
        checked: false,
        next: 0,
      };
      this.savePolicy(repo.id, repo);
      this.start(repo, "check", Date.now());
    } else if (action === "defaults" || action === "policy") {
      const p = {
        days: input.days!,
        hour: input.hour!,
        enabled: input.enabled === true,
      };
      if (!valid(p))
        return { error: "Choose 1–365 days and a valid Eastern time." };
      if (action === "defaults") this.savePolicy(0, { ...p, enabled: false });
      else {
        const r = this.repos().find((r) => r.id === id);
        if (!r || this.active().some((j) => j.repo === id))
          return { error: "Stop the current job before editing." };
        if (p.days !== r.days) r.checked = false;
        if (p.enabled && !r.checked)
          return {
            error:
              "Save with automation paused and check this retention period first.",
          };
        Object.assign(r, p, {
          next: p.enabled ? nextDaily(Date.now(), p.hour) : 0,
        });
        this.savePolicy(r.id, r);
      }
    } else if (action === "stop") {
      const j = this.active().find((j) => j.repo === id);
      if (!j) return { error: "Job already finished." };
      j.status = "Stopped";
      j.ended = Date.now();
      this.save(j);
    } else if (action === "check" || action === "cleanup") {
      const selected = this.repos().filter((r) => id === r.id || id === 0);
      if (
        !selected.length ||
        selected.some((r) => this.active().some((j) => j.repo === r.id))
      )
        return { error: "Choose idle repositories." };
      if (action === "cleanup" && selected.some((r) => !r.checked))
        return { error: "Check each repository first." };
      for (const repo of selected) this.start(repo, action, Date.now());
    } else return { error: "Unknown action." };
    await this.schedule();
    return this.snapshot();
  }
  private async schedule() {
    const when = Math.min(
      ...this.repos()
        .filter((r) => r.enabled)
        .map((r) => r.next),
      ...this.active().map((j) => Math.max(j.retry, Date.now() + 1500)),
    );
    if (Number.isFinite(when)) await this.wake(when);
  }
  private live(j: Job) {
    return this.active().some((a) => a.id === j.id);
  }
  async alarm() {
    const now = Date.now();
    for (const r of this.repos()) {
      if (!r.enabled || r.next > now) continue;
      const running = this.active().find((j) => j.repo === r.id);
      if (running?.type === "check") {
        r.next = now + 60000;
        this.savePolicy(r.id, r);
        continue;
      }
      if (!running) this.start(r, "scheduled", now);
      r.next = nextDaily(now, r.hour);
      this.savePolicy(r.id, r);
    }
    const j = this.active()
      .filter((a) => a.retry <= now)
      .sort(
        (a, b) =>
          Number(b.status === "Scanning") - Number(a.status === "Scanning"),
      )[0];
    if (j) {
      // A fresh alarm survives eviction or a failed network call.
      await this.wake(now + 90000);
      try {
        if (this.live(j)) await this.step(j);
      } catch (e) {
        if (this.live(j)) {
          if (
            e instanceof GitHubError &&
            e.retry &&
            now - j.started < 86400000
          ) {
            j.retry = Math.max(now + 60000, e.retry + 1000);
          } else {
            j.failed++;
            j.errors.push(
              e instanceof GitHubError
                ? e.message
                : "Check GitHub App credentials and access.",
            );
            j.status = j.deleted ? "Partial" : "Failed";
            j.ended = Date.now();
          }
          this.save(j);
        }
      }
    }
    await this.schedule();
  }
  private async step(j: Job) {
    const repo = { id: j.repo, name: j.name };
    j.retry = 0;
    if (j.status === "Scanning") {
      const runs = await this.github.list(repo, j.page);
      if (!this.live(j)) return;
      for (const run of runs) {
        if (run.repository?.id !== j.repo) throw Error("Repository mismatch");
        const target = eligible(run, j);
        if (
          this.db.exec(
            "INSERT OR IGNORE INTO candidates VALUES(?,?,?)",
            j.id,
            run.id,
            +target,
          ).rowsWritten
        ) {
          j.scanned++;
          if (target) j.eligible++;
        }
      }
      j.page++;
      if (runs.length === 100) {
        this.save(j);
        return;
      }
      const r = this.repos().find((r) => r.id === j.repo)!;
      r.checked = true;
      this.savePolicy(r.id, r);
      if (j.type !== "check" && j.eligible) {
        j.status = "Deleting";
        this.save(j);
        return;
      }
    } else {
      const row = this.db
        .exec(
          "SELECT run FROM candidates WHERE job=? AND target=1 LIMIT 1",
          j.id,
        )
        .toArray()[0];
      if (row) {
        const id = Number(row.run);
        try {
          const run = await this.github.get(repo, id);
          if (!this.live(j)) return;
          if (run.id === id && eligible(run, j)) {
            await this.github.remove(repo, id);
            j.deleted++;
          } else j.skipped++;
        } catch (e) {
          if (
            !(e instanceof GitHubError) ||
            e.retry ||
            ![404, 409, 422].includes(e.status)
          )
            throw e;
          if (e.status === 404) j.skipped++;
          else {
            j.failed++;
            j.errors.push("Run " + id + " · " + e.message);
          }
        }
        if (!this.live(j)) {
          j.status = "Stopped";
          j.ended = Date.now();
        }
        this.db.exec("DELETE FROM candidates WHERE job=? AND run=?", j.id, id);
        if (j.deleted + j.skipped + j.failed < j.eligible || j.ended) {
          this.save(j);
          return;
        }
      }
    }
    j.status = j.failed ? "Partial" : "Completed";
    j.ended = Date.now();
    this.save(j);
  }
}
