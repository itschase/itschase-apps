import { BuildDiscord } from "./buildDiscord";
import {
  validStyle,
  queueFor,
  events,
  standard,
  sample,
  variables,
  render,
  initial,
  matches,
  type Config,
  type Build,
  type Project,
  type Hook,
  type EventName,
  type Delivery,
} from "../shared/notifiers";
import type { SqlStorage } from "@cloudflare/workers-types";
const clean = (x: unknown, n = 128) =>
  typeof x === "string"
    ? x
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .trim()
        .slice(0, n)
    : "";
export function normalize(
  queue: string,
  e: any,
  account: string,
): Build | undefined {
  const worker = e?.source?.workerName,
    p = e?.payload,
    m = p?.buildTriggerMetadata || {};
  const event = events.find(
    (k) => e?.type === "cf.workersBuilds.worker.build." + k,
  );
  if (
    !account ||
    e?.metadata?.accountId !== account ||
    e?.source?.type !== "workersBuilds.worker" ||
    queue !== queueFor(worker) ||
    !event ||
    typeof p?.buildUuid !== "string" ||
    !/^[-\w]{1,100}$/.test(p.buildUuid)
  )
    return;
  const end = Date.parse(p.stoppedAt),
    start = Date.parse(p.runningAt || p.createdAt);
  const time =
    end || start || Date.parse(e.metadata.eventTimestamp) || Date.now();
  return {
    worker,
    event,
    id: p.buildUuid,
    branch: clean(m.branch, 256),
    commit: /^[a-f0-9]{7,64}$/i.test(m.commitHash || "") ? m.commitHash : "",
    message: clean(m.commitMessage, 500),
    trigger: clean(m.buildTriggerSource),
    time: new Date(time).toISOString(),
    duration: end >= start ? Math.round((end - start) / 1000) + "s" : "",
  };
}
export function webhook(url: string) {
  const match =
    typeof url === "string" &&
    url.match(
      /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/(\d{15,22})\/([\w-]{20,200})$/,
    );
  if (!match) throw Error("Invalid Discord webhook");
  return "https://discord.com/api/v10/webhooks/" + match[1] + "/" + match[2];
}
const binary = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
async function crypt(
  secret: string,
  id: string,
  value: string,
  decrypt = false,
) {
  const key = await crypto.subtle.importKey(
    "raw",
    binary(secret),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const bytes = new TextEncoder(),
    iv = decrypt
      ? binary(value.split(".")[0])
      : crypto.getRandomValues(new Uint8Array(12));
  const opts = { name: "AES-GCM", iv, additionalData: bytes.encode(id) };
  if (decrypt)
    return new TextDecoder().decode(
      await crypto.subtle.decrypt(opts, key, binary(value.split(".")[1])),
    );
  return (
    encode(iv) +
    "." +
    encode(
      new Uint8Array(
        await crypto.subtle.encrypt(opts, key, bytes.encode(value)),
      ),
    )
  );
}
function strings(obj: any, keys: string[]) {
  return keys.every((k) => typeof obj[k] === "string" && obj[k].length <= 4096);
}
function validVars(v: any) {
  return (
    v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.keys(v).every(
      (k) =>
        /^[a-zA-Z][\w-]{0,48}$/.test(k) &&
        typeof v[k] === "string" &&
        v[k].length <= 512,
    )
  );
}
export function valid(c: Config, hooks: Hook[]) {
  try {
    if (
      JSON.stringify(c).length > 120000 ||
      (c.statuses !== undefined &&
        (!c.statuses ||
          typeof c.statuses !== "object" ||
          Array.isArray(c.statuses) ||
          Object.entries(c.statuses).some(
            ([key, value]) =>
              !events.includes(key as EventName) || !validStyle(value),
          ))) ||
      !validVars(c.vars) ||
      !c.templates.length ||
      !Array.isArray(c.projects) ||
      !Array.isArray(c.templates)
    )
      return false;
    const names = new Set(c.templates.map((t) => t.name)),
      workers = new Set(c.projects.map((p) => p.worker));
    if (names.size !== c.templates.length || workers.size !== c.projects.length)
      return false;
    for (const t of c.templates) {
      if (
        !strings(
          t,
          Object.keys(standard).filter(
            (k) => !["timestamp", "fields"].includes(k),
          ),
        ) ||
        !t.name.trim() ||
        typeof t.timestamp !== "boolean" ||
        !Array.isArray(t.fields) ||
        t.fields.length > 25 ||
        !t.fields.every(
          (f) => strings(f, ["name", "value"]) && typeof f.inline === "boolean",
        )
      )
        return false;
    }
    for (const p of c.projects) {
      if (
        !strings(p, [
          "worker",
          "name",
          "template",
          "sender",
          "icon",
          "url",
          "repo",
          "branch",
          "history",
          "include",
          "exclude",
        ]) ||
        !p.name.trim() ||
        !/^([a-z0-9][a-z0-9-]{0,62})$/.test(p.worker) ||
        !validVars(p.vars) ||
        typeof p.enabled !== "boolean" ||
        typeof p.edit !== "boolean" ||
        !names.has(p.template)
      )
        return false;
      for (const k of events) {
        const r = p.routes[k];
        if (
          typeof r.on !== "boolean" ||
          typeof r.template !== "string" ||
          (r.template && !names.has(r.template)) ||
          !Array.isArray(r.hooks) ||
          r.hooks.some((id) => !hooks.some((h) => h.id === id)) ||
          new Set(r.hooks).size !== r.hooks.length ||
          (p.enabled && r.on && !r.hooks.length)
        )
          return false;
        if (r.on)
          render(
            c.templates.find((t) => t.name === (r.template || p.template))!,
            variables(p, sample(p, k), c.vars, "", false, c.statuses),
          );
      }
    }
    return true;
  } catch {
    return false;
  }
}
type Stored = Hook & { cipher: string };
type State = { config: Config; hooks: Stored[]; revision: number };
export class NotifierStore {
  constructor(
    private sql: SqlStorage,
    private secret: string,
    private account: string,
    private schedule: (when: number) => Promise<void>,
    private botToken: string,
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, data TEXT)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS log (key TEXT PRIMARY KEY, time INTEGER, data TEXT, build TEXT, message TEXT)",
    );
    sql.exec("CREATE INDEX IF NOT EXISTS log_time ON log(time)");
    sql.exec(
      "CREATE TABLE IF NOT EXISTS changes (time INTEGER, actor TEXT, action TEXT, prior TEXT)",
    );
  }
  state(): State {
    const row = this.sql
      .exec("SELECT data FROM settings WHERE id=1")
      .toArray()[0];
    if (row) return JSON.parse(String(row.data));
    return { config: initial(), hooks: [], revision: 0 };
  }
  snapshot() {
    const s = this.state();
    return {
      ...s,
      hooks: s.hooks.map(({ cipher, ...h }) => h),
      ready: !!this.secret && !!this.account,
      history: this.sql
        .exec("SELECT data FROM log ORDER BY time DESC LIMIT 100")
        .toArray()
        .map((r) => JSON.parse(String(r.data))),
      audit: this.sql
        .exec("SELECT time,action FROM changes ORDER BY time DESC LIMIT 20")
        .toArray(),
    };
  }
  async admin(action: string, input: any, actor: string) {
    const error = (error: string) => ({ error });
    if (action === "read") return this.snapshot();
    if (action === "channels") {
      try {
        return {
          channels: await new BuildDiscord(this.botToken).channels(
            input.guildId,
          ),
        };
      } catch {
        return error("Cannot list channels. Check the bot’s server access.");
      }
    }
    if (action === "avatar")
      return {
        public: this.state().config.projects.some((p) => p.icon === input.url),
      };
    const s = this.state(),
      previous = JSON.stringify(s.config);
    if (input?.revision !== s.revision)
      return error("Settings changed. Reload before saving.");
    if (action === "reveal") {
      const h = s.hooks.find((h) => h.id === input.id);
      if (!h) return error("Unknown destination");
      return { url: webhook(await crypt(this.secret, h.id, h.cipher, true)) };
    }
    if (action === "test" || action === "retry") {
      const deliveries: Delivery[] = [];
      const row =
        action === "retry"
          ? this.sql
              .exec("SELECT * FROM log WHERE key=?", input.key)
              .toArray()[0]
          : null;
      const b: Build = row ? JSON.parse(String(row.build)) : null;
      const p = s.config.projects.find(
        (p) => p.worker === (b?.worker || input.worker),
      );
      if (!p || !this.secret) return error("Missing project or encryption key");
      if (action === "retry") {
        if (!row || !b) return error("Unknown delivery");
        const d: Delivery = JSON.parse(String(row.data));
        if (!p.routes[b.event].hooks.includes(d.hook))
          return error("Destination no longer assigned");
        await this.send(s, p, b, d.test, d.hook, true, deliveries);
      } else {
        if (
          !events.includes(input.event) ||
          !p.routes[input.event as EventName].hooks.some((id) =>
            s.hooks.some((h) => h.id === id && h.enabled),
          )
        )
          return error("Assign an enabled webhook to this event first");
        await this.send(
          s,
          p,
          { ...sample(p, input.event), id: "test-" + crypto.randomUUID() },
          true,
          undefined,
          false,
          deliveries,
        );
      }
      return { ...this.snapshot(), deliveries };
    }
    let selected: string | undefined;
    if (action === "connect" || action === "inspect") {
      const discord = new BuildDiscord(this.botToken);
      try {
        if (action === "inspect") {
          const h = s.hooks.find((h) => h.id === input.id);
          if (!h) return error("Unknown destination");
          h.destination = await discord.inspect(
            webhook(await crypt(this.secret, h.id, h.cipher, true)),
            !!h.destination?.managed,
          );
        } else {
          if (!this.secret) return error("Missing encryption key");
          const result = await discord.provision(
            input.guildId,
            input.channelId,
          );
          const old = s.hooks.find(
            (h) =>
              h.destination?.managed &&
              h.destination.webhookId === result.info.webhookId &&
              !h.thread,
          );
          const id = old?.id || crypto.randomUUID();
          const cipher = await crypt(this.secret, id, webhook(result.url));
          const record = {
            id,
            cipher,
            destination: result.info,
            thread: "",
            enabled: old?.enabled ?? true,
            name:
              old?.name ||
              clean(result.info.guild + " / #" + result.info.channel),
          };
          s.hooks = [...s.hooks.filter((h) => h.id !== id), record];
          selected = id;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        return error(
          /^(The bot needs|Discord rate limited|Discord request failed|Webhook verification failed|Choose a text|Select a channel|Configure the itsChase)/.test(
            msg,
          )
            ? msg
            : "Discord could not verify this destination. Check the bot permissions.",
        );
      }
    } else if (action === "save" || action === "restore") {
      if (action === "restore") {
        const row = this.sql
          .exec("SELECT prior FROM changes WHERE time=?", input.time)
          .toArray()[0];
        if (!row) return error("Revision unavailable");
        input.config = JSON.parse(String(row.prior));
      }
      if (!valid(input.config, s.hooks))
        return error(
          "Check worker names, templates and destinations for enabled events.",
        );
      s.config = input.config;
    } else if (action === "hook") {
      const old = s.hooks.find((h) => h.id === input.id);
      if (
        !this.secret ||
        !clean(input.name) ||
        !/^\d{15,22}$|^$/.test(input.thread) ||
        typeof input.enabled !== "boolean"
      )
        return error("Check the encryption key, name and thread");
      const id = old?.id || crypto.randomUUID();
      let cipher = old?.cipher;
      if (input.url) {
        let url;
        try {
          url = webhook(input.url);
        } catch {
          return error("Enter a Discord webhook URL");
        }
        cipher = await crypt(this.secret, id, url);
      }
      if (!cipher) return error("Webhook URL required");
      s.hooks = [
        ...s.hooks.filter((h) => h.id !== id),
        {
          id,
          cipher,
          name: clean(input.name),
          destination: input.url ? undefined : old?.destination,
          thread: input.thread,
          enabled: input.enabled,
        },
      ];
    } else if (action === "remove") {
      s.hooks = s.hooks.filter((h) => h.id !== input.id);
      if (!valid(s.config, s.hooks))
        return error("Unassign this webhook first");
    } else return error("Unknown operation");
    if (s.revision !== this.state().revision)
      return error("Settings changed. Reload before saving.");
    s.revision++;
    this.sql.exec(
      "INSERT OR REPLACE INTO settings VALUES(1,?)",
      JSON.stringify(s),
    );
    this.sql.exec(
      "INSERT INTO changes VALUES(?,?,?,?)",
      Date.now(),
      actor,
      action + " · revision " + s.revision,
      previous,
    );
    this.sql.exec(
      "DELETE FROM changes WHERE rowid NOT IN (SELECT rowid FROM changes ORDER BY rowid DESC LIMIT 20)",
    );
    return { ...this.snapshot(), selected };
  }
  async receive(queue: string, event: unknown) {
    if (!this.account) throw Error("Account unavailable");
    const b = normalize(queue, event, this.account);
    if (!b) return 0;
    const s = this.state(),
      p = s.config.projects.find((p) => p.worker === b.worker);
    if (
      !p?.enabled ||
      !p.routes[b.event].on ||
      (p.include && !matches(p.include, b.branch)) ||
      matches(p.exclude, b.branch)
    )
      return 0;
    // Keep diagnostic fixtures separate from genuine build IDs and label every post.
    const synthetic = b.id.startsWith("notifier-test-");
    return this.send(s, p, b, synthetic);
  }
  row(key: string) {
    return this.sql.exec("SELECT * FROM log WHERE key=?", key).toArray()[0];
  }
  async expire() {
    this.sql.exec("DELETE FROM log WHERE time<=?", Date.now() - 30 * 86400000);
    const first = this.sql.exec("SELECT min(time) AS t FROM log").one().t;
    if (first) await this.schedule(Number(first) + 30 * 86400000);
  }
  async send(
    s: State,
    p: Project,
    b: Build,
    test: boolean,
    only?: string,
    force = false,
    results?: Delivery[],
  ) {
    const route = p.routes[b.event],
      t = s.config.templates.find(
        (t) => t.name === (route.template || p.template),
      )!;
    let retry = 0;
    for (const h of s.hooks.filter(
      (h) =>
        h.enabled && route.hooks.includes(h.id) && (!only || only === h.id),
    )) {
      const base = [b.worker, b.id, h.id].join(":"),
        key = base + ":" + b.event,
        old = this.row(key);
      const prior: Delivery | undefined = old && JSON.parse(String(old.data));
      if (!force && prior && ["Delivered", "Rejected"].includes(prior.status))
        continue;
      if (prior?.status === "Sending" && Date.now() - prior.time < 30000) {
        retry = 30;
        continue;
      }
      if (
        !force &&
        b.event === "started" &&
        events.slice(1).some((k) => this.row(base + ":" + k))
      )
        continue;
      const d: Delivery = {
        key,
        time: Date.now(),
        worker: p.worker,
        event: b.event,
        id: b.id,
        branch: b.branch,
        hook: h.id,
        status: "Sending",
        attempts: (prior?.attempts || 0) + 1,
        test,
        detail: "",
      };
      const write = (message = "") =>
        this.sql.exec(
          "INSERT OR REPLACE INTO log VALUES(?,?,?,?,?)",
          key,
          d.time,
          JSON.stringify(d),
          JSON.stringify(b),
          message,
        );
      write();
      let message = "";
      try {
        const url = webhook(await crypt(this.secret, h.id, h.cipher, true));
        const data = render(
          t,
          variables(
            {
              ...p,
              history:
                p.history ||
                "https://dash.cloudflare.com/" +
                  this.account +
                  "/workers/services/view/" +
                  p.worker +
                  "/production/deployments",
            },
            b,
            s.config.vars,
            h.name,
            test,
            s.config.statuses,
          ),
          test,
        );
        const target =
          p.edit &&
          (!test || b.id.startsWith("notifier-test-")) &&
          b.event !== "started"
            ? String(this.row(base + ":started")?.message || "")
            : "";
        const post = (id: string) =>
          fetch(
            url +
              (id ? "/messages/" + id : "") +
              "?wait=true" +
              (h.thread ? "&thread_id=" + h.thread : ""),
            {
              method: id ? "PATCH" : "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(data),
              redirect: "manual",
              signal: AbortSignal.timeout(10000),
            },
          );
        let res = await post(target);
        if (target && res.status === 404) res = await post("");
        d.detail = (target && res.ok ? "Update · " : "") + "HTTP " + res.status;
        if (res.ok) {
          d.status = "Delivered";
          const json = (await res.json().catch(() => null)) as {
            id?: string;
          } | null;
          if (json?.id && /^\d+$/.test(json.id)) message = json.id;
        } else if (
          res.status === 429 ||
          res.status >= 500 ||
          res.status === 408
        ) {
          retry = Math.max(
            retry,
            Math.min(
              600,
              Math.max(
                1,
                Math.ceil(Number(res.headers.get("retry-after")) || 30),
              ),
            ),
          );
          d.status = "Retryable";
        } else d.status = "Rejected";
      } catch {
        d.status = "Retryable";
        d.detail = "Delivery unavailable";
        retry = Math.max(retry, 30);
      }
      write(message);
      results?.push(d);
    }
    await this.expire();
    return retry;
  }
}
