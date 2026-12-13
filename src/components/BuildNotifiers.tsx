import { useEffect, useState } from "react";
import { Cloud, Plus, ArrowUp, ArrowDown, Copy, Trash2 } from "lucide-react";
import { api, apiJson, type MediaAssetMeta } from "@/lib/api";
import {
  queueFor,
  events,
  project,
  standard,
  variables,
  sample,
  render,
  type Template,
  type Snapshot,
  type EventName,
  type Project,
  type Vars,
  type Hook,
} from "@shared/notifiers";
import "./notifiers.css";

const endpoint = "/api/admin/build-notifiers";
const emptyHook = { name: "", thread: "", id: "", enabled: true, url: "" };
const tabs = [
  "Notifiers",
  "Webhooks",
  "Templates",
  "Variables",
  "History",
  "Settings",
];
function input(
  label: string,
  value: string,
  set: (s: string) => void,
  type = "text",
) {
  return (
    <label>
      {label}
      {type === "area" ? (
        <textarea value={value} onChange={(e) => set(e.target.value)} />
      ) : (
        <input
          type={type}
          autoComplete="off"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </label>
  );
}
function toggle(label: string, value: boolean, set: (b: boolean) => void) {
  return (
    <label className="nb-check">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => set(e.target.checked)}
      />
      {label}
    </label>
  );
}
function select(
  label: string,
  value: string,
  options: string[],
  set: (s: string) => void,
) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o || "Use project template"}
          </option>
        ))}
      </select>
    </label>
  );
}
function Custom({ vars, change }: { vars: Vars; change: (v: Vars) => void }) {
  const [name, set] = useState("");
  return (
    <div className="nb-stack">
      {Object.entries(vars).map(([k, v]) => (
        <div key={k} className="nb-row">
          {input("{{custom." + k + "}}", v, (s) => change({ ...vars, [k]: s }))}
          <button
            aria-label={"Remove " + k}
            onClick={() =>
              change(
                Object.fromEntries(
                  Object.entries(vars).filter(([key]) => key !== k),
                ),
              )
            }
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <div className="nb-row">
        {input("New variable name", name, set)}
        <button
          disabled={
            !/^[a-zA-Z][\w-]{0,48}$/.test(name) || Object.hasOwn(vars, name)
          }
          onClick={() => {
            change({ ...vars, [name]: "" });
            set("");
          }}
        >
          Add variable
        </button>
      </div>
    </div>
  );
}
function Preview({ template, values }: { template: Template; values: Vars }) {
  try {
    const m = render(template, values),
      e = m.embeds[0];
    return (
      <div className="nb-preview">
        <div className="flex items-center gap-2">
          {m.avatar_url ? (
            <img
              alt=""
              referrerPolicy="no-referrer"
              className="size-9 rounded-full object-cover"
              src={m.avatar_url}
            />
          ) : (
            <Cloud size={24} />
          )}
          <strong>{m.username || "Webhook"}</strong>
          <small>APP</small>
        </div>
        {m.content && (
          <div className="mt-2 whitespace-pre-wrap">{m.content}</div>
        )}
        {e && (
          <div
            className="nb-embed"
            style={{
              borderColor:
                "#" + (e.color ?? 0x5865f2).toString(16).padStart(6, "0"),
            }}
          >
            {e.thumbnail && (
              <img
                alt=""
                referrerPolicy="no-referrer"
                className="float-right size-12"
                src={e.thumbnail.url}
              />
            )}
            {e.author && <b>{e.author.name}</b>}
            <div className="font-semibold text-sky-300">{e.title}</div>
            <div className="whitespace-pre-wrap">{e.description}</div>
            <div className="flex flex-wrap gap-3">
              {e.fields.map((f, i) => (
                <div key={i} className={f.inline ? "grow" : "w-full"}>
                  <b>{f.name}</b>
                  <br />
                  {f.value}
                </div>
              ))}
            </div>
            {e.image && (
              <img
                alt=""
                referrerPolicy="no-referrer"
                className="max-h-40"
                src={e.image.url}
              />
            )}
            <p>
              {[
                e.footer?.text,
                e.timestamp && new Date(e.timestamp).toLocaleTimeString(),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        )}
      </div>
    );
  } catch (e) {
    return <p role="alert">{String(e)}</p>;
  }
}
function BotPicker({
  connect,
}: {
  connect: (guildId: string, channelId: string) => void;
}) {
  const [guilds, setGuilds] = useState<{ id: string; name: string }[]>([]),
    [guild, selectGuild] = useState(""),
    [channels, list] = useState<
      { id: string; name: string; category: string }[]
    >([]),
    [channel, chooseChannel] = useState(""),
    [status, note] = useState("Loading Discord servers…");
  useEffect(() => {
    let live = true;
    api
      .getDiscordGuilds()
      .then((r) => {
        if (live) {
          setGuilds(r.guilds);
          note(
            r.error ||
              (!r.guilds.length
                ? "Invite itsChase Apps to a server first."
                : ""),
          );
        }
      })
      .catch(() => live && note("Discord is unavailable."));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!guild) return;
    let live = true;
    note("Loading channels…");
    apiJson<{ channels: typeof channels }>(endpoint, {
      method: "POST",
      body: JSON.stringify({ action: "channels", guildId: guild }),
    })
      .then((r) => {
        if (live) {
          list(r.channels);
          note(
            r.channels.length ? "" : "No text or announcement channels found.",
          );
        }
      })
      .catch((e) => live && note(e.message));
    return () => {
      live = false;
    };
  }, [guild]);
  return (
    <div className="nb-stack">
      <label>
        Discord server
        <select
          value={guild}
          onChange={(e) => {
            selectGuild(e.target.value);
            list([]);
            chooseChannel("");
            note("");
          }}
        >
          <option value="">Select a server</option>
          {guilds.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Channel
        <select
          disabled={!channels.length}
          value={channel}
          onChange={(e) => chooseChannel(e.target.value)}
        >
          <option value="">Select a channel</option>
          {channels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.category ? c.category + " / " : ""}#{c.name}
            </option>
          ))}
        </select>
      </label>
      <p>
        {status ||
          "itsChase Apps will create or reuse its own webhook. The bot needs View Channel and Manage Webhooks."}
      </p>
      <button
        className="nb-primary"
        disabled={!channel}
        onClick={() => connect(guild, channel)}
      >
        Use this channel
      </button>
    </div>
  );
}
function WebhookDetail({
  h,
  revision,
  inspect,
}: {
  h: Hook;
  revision: number;
  inspect: () => void;
}) {
  const [url, reveal] = useState(""),
    [msg, note] = useState("");
  useEffect(() => {
    if (!url) return;
    const timer = setTimeout(() => reveal(""), 60000);
    return () => clearTimeout(timer);
  }, [url]);
  return (
    <div className="nb-stack">
      {h.destination && (
        <p>
          {h.destination.managed ? "Bot managed" : "Connected"} ·{" "}
          {h.destination.guild} / #{h.destination.channel}
        </p>
      )}
      <div className="nb-row">
        <button onClick={inspect}>
          {h.destination ? "Verify channel" : "Identify channel"}
        </button>
        <button
          onClick={async () => {
            note("");
            if (url) {
              reveal("");
              return;
            }
            try {
              const r = await apiJson<{ url: string }>(endpoint, {
                method: "POST",
                body: JSON.stringify({ action: "reveal", revision, id: h.id }),
              });
              reveal(r.url);
            } catch {
              note("Unable to reveal. Refresh and retry.");
            }
          }}
        >
          {url ? "Hide URL" : "Show URL"}
        </button>
        {url && (
          <button
            onClick={() =>
              navigator.clipboard
                .writeText(url)
                .then(() => note("Copied"))
                .catch(() => note("Select the URL to copy it."))
            }
          >
            Copy URL
          </button>
        )}
      </div>
      {url && (
        <input
          aria-label="Saved webhook URL"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {msg && <p>{msg}</p>}
    </div>
  );
}
export function BuildNotifiers() {
  const [data, set] = useState<Snapshot>(),
    [tab, tabTo] = useState(0),
    [idx, pick] = useState(0),
    [edit, open] = useState(false),
    [ti, choose] = useState(0),
    [event, simulate] = useState<EventName>("succeeded"),
    [hook, update] = useState(emptyHook),
    [msg, note] = useState(""),
    [busy, lock] = useState(false),
    [dirty, mark] = useState(false),
    [media, assets] = useState<MediaAssetMeta[]>([]),
    [query, search] = useState(""),
    [filter, find] = useState("");
  async function request(action = "read", extra: object = {}) {
    if (busy) return;
    lock(true);
    note("");
    try {
      const res = await apiJson<Snapshot & { selected?: string }>(
        endpoint,
        action === "read"
          ? {}
          : {
              method: "POST",
              body: JSON.stringify({
                action,
                revision: data?.revision,
                ...extra,
              }),
            },
      );
      if (action === "connect" && res.selected && data) {
        const current = data.config.projects[idx];
        for (const k of events) current.routes[k].hooks = [res.selected];
        set({ ...res, config: data.config });
        mark(true);
        note(
          current.enabled
            ? "Channel assigned. Save changes to apply it."
            : "Channel assigned. Check Enabled to start notifications, then save.",
        );
        return;
      }
      const keepDraft = ["hook", "inspect"].includes(action) && dirty && data;
      set(keepDraft ? { ...res, config: data.config } : res);
      mark(Boolean(keepDraft));
      if (action === "hook") update(emptyHook);
      if (action === "test" || action === "retry") {
        tabTo(4);
        find("");
        note("Check each destination below.");
      } else if (action === "hook")
        note("Webhook saved. Assign it under Notifiers → Configure.");
      else if (action !== "read") note("Saved.");
    } catch (e) {
      note((e as Error).message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void request();
    api
      .listMedia()
      .then((r) => assets(r.assets))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!dirty && !hook.url) return;
    const before = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty, hook.url]);
  if (!data)
    return (
      <div>
        {msg || "Loading notifiers…"}{" "}
        {msg && <button onClick={() => request()}>Retry</button>}
      </div>
    );
  const { config: c, hooks, history } = data,
    p = c.projects[idx] || c.projects[0] || project("apps", "Apps"),
    t = c.templates[ti] || c.templates[0],
    route = p.routes[event];
  const duplicate = c.projects.find(
    (a, i) => i !== idx && a.worker === p.worker && p.worker,
  );
  const names = c.templates.map((t) => t.name),
    active =
      tab === 2
        ? t
        : c.templates.find((t) => t.name === (route.template || p.template)) ||
          t;
  const vals = variables(
    p,
    sample(p, event),
    c.vars,
    hooks.find((h) => route.hooks.includes(h.id))?.name || "Discord",
    true,
  );
  function change() {
    mark(true);
    note("");
    set({ ...data! });
  }
  function patch(o: Partial<Project>) {
    Object.assign(p, o);
    change();
  }
  function add() {
    const next = project("", "", defaults?.template || names[0]);
    if (defaults) {
      next.edit = defaults.edit;
      for (const k of events) next.routes[k].on = defaults.routes[k].on;
    }
    c.projects.push(next);
    pick(c.projects.length - 1);
    open(true);
    tabTo(0);
    change();
  }
  function template(copy: Template) {
    c.templates.push({
      ...structuredClone(copy),
      name: "Custom " + (names.length + 1),
    });
    choose(names.length);
    tabTo(2);
    change();
  }
  const destinations = (a: Project) =>
    hooks.filter((h) => events.some((k) => a.routes[k].hooks.includes(h.id)));
  const labelFor = (h: Hook) =>
    (h.destination
      ? h.destination.guild + " / #" + h.destination.channel
      : h.name) + (h.enabled ? "" : " (paused)");
  const assigned = destinations(p);
  const defaults = c.projects[0];
  function move(i: number, j: number) {
    [t.fields[i], t.fields[j]] = [t.fields[j], t.fields[i]];
    change();
  }
  const actionButtons = (
    <div className="nb-actions">
      <button
        disabled={busy}
        onClick={() => {
          open(false);
          pick(0);
          choose(0);
          request();
        }}
      >
        Discard
      </button>
      <button
        className="nb-primary"
        disabled={busy || !!duplicate}
        onClick={() => request("save", { config: c })}
      >
        Save changes
      </button>
    </div>
  );
  const preview = (
    <aside className="nb-stack">
      <h3>Discord preview</h3>
      {tab === 2 && c.projects.length > 0 && (
        <label>
          Project
          <select value={idx} onChange={(e) => pick(+e.target.value)}>
            {c.projects.map((a, i) => (
              <option key={i} value={i}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {select("Sample event", event, [...events], (s) =>
        simulate(s as EventName),
      )}
      <Preview template={active} values={vals} />
      {tab === 0 && (
        <button
          disabled={dirty || !route.hooks.length}
          onClick={() =>
            confirm(
              "Send a labeled test to each enabled destination for this event?",
            ) && request("test", { worker: p.worker, event })
          }
        >
          Send test · {route.hooks.length} assigned
        </button>
      )}
      <details open={tab === 2}>
        <summary>Insert variables</summary>
        {input("Find a variable", query, search)}
        <p>Click to copy, then paste into any template field.</p>
        <div className="nb-vars">
          {Object.entries(vals)
            .filter(([k]) => k.includes(query.toLowerCase()))
            .map(([k, v]) => (
              <button
                key={k}
                title={v}
                onClick={() =>
                  navigator.clipboard
                    .writeText("{{" + k + "}}")
                    .then(() => note("Copied " + k))
                }
              >
                {k}
                <Copy size={12} />
              </button>
            ))}
        </div>
      </details>
    </aside>
  );
  return (
    <div className="nb">
      <div className="nb-row justify-between">
        <div>
          <h1>Cloudflare Build Notifiers</h1>
          <p>
            {c.projects.filter((x) => x.enabled).length} enabled ·{" "}
            {hooks.length} webhooks ·{" "}
            {
              history.filter((h) =>
                ["Retryable", "Rejected"].includes(h.status),
              ).length
            }{" "}
            recent issues
          </p>
        </div>
        <button className="nb-primary" onClick={() => add()}>
          <Plus size={16} /> Add notifier
        </button>
      </div>
      <nav>
        {tabs.map((label, i) => (
          <button
            key={label}
            aria-pressed={i === tab}
            onClick={() => {
              tabTo(i);
              open(false);
              note("");
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {!data.ready && (
        <p role="alert">
          Delivery needs the Worker encryption key and account binding.
        </p>
      )}
      {(msg || dirty || busy) && (
        <div className="nb-bar nb-row">
          <span role="status">
            {msg || (busy ? "Working…" : "Unsaved changes")}
          </span>
          {dirty && actionButtons}
        </div>
      )}
      <fieldset disabled={busy}>
        {tab === 0 && !edit && (
          <>
            {defaults && (
              <details className="nb-box">
                <summary>
                  Shared notification settings ·{" "}
                  {events.filter((k) => defaults.routes[k].on).length} of 4
                  events
                </summary>
                <div className="nb-stack">
                  <p>
                    These settings apply to every project. Each keeps its own
                    Discord channel, name and profile picture.
                  </p>
                  <div className="nb-pair">
                    {events.map((k) => (
                      <div key={k}>
                        {toggle("Build " + k, defaults.routes[k].on, (on) => {
                          for (const a of c.projects) a.routes[k].on = on;
                          change();
                        })}
                      </div>
                    ))}
                  </div>
                  {toggle(
                    "Update the original message when the build finishes",
                    defaults.edit,
                    (value) => {
                      for (const a of c.projects) a.edit = value;
                      change();
                    },
                  )}
                  {select(
                    "Shared message template",
                    defaults.template,
                    names,
                    (value) => {
                      for (const a of c.projects) {
                        a.template = value;
                        for (const k of events) a.routes[k].template = "";
                      }
                      change();
                    },
                  )}
                </div>
              </details>
            )}
            {c.projects.map((a, i) => {
              const last = history.find((h) => h.worker === a.worker);
              return (
                <div key={i} className="nb-item">
                  {a.icon ? (
                    <img
                      alt=""
                      referrerPolicy="no-referrer"
                      src={a.icon}
                      className="size-10 rounded-full object-cover"
                    />
                  ) : (
                    <Cloud className="text-orange-400" size={24} />
                  )}
                  <div className="grow">
                    <h3>
                      {a.name || "Untitled"}{" "}
                      <small className={a.enabled ? "text-emerald-300" : ""}>
                        {a.enabled ? "Enabled" : "Off"}
                      </small>
                    </h3>
                    <p>
                      {destinations(a).map(labelFor).join(", ") ||
                        "Choose a Discord channel"}
                    </p>
                    <p>
                      {last
                        ? (last.test ? "Test · " : "") +
                          last.status +
                          " · " +
                          new Date(last.time).toLocaleString()
                        : "No deliveries recorded"}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      pick(i);
                      open(true);
                    }}
                  >
                    Configure
                  </button>
                </div>
              );
            })}
          </>
        )}
        {tab === 0 && edit && (
          <div className="nb-grid">
            <section className="nb-stack">
              <div className="nb-row justify-between">
                <button onClick={() => open(false)}>← All notifiers</button>
                {toggle("Enabled", p.enabled, (enabled) => patch({ enabled }))}
              </div>
              <h3>{p.name || "New notifier"}</h3>
              {duplicate && (
                <p role="alert">
                  Worker already configured for {duplicate.name}.
                </p>
              )}
              {(!p.worker || !data.config.projects[idx]?.name) && (
                <p>Enter the project details below before saving.</p>
              )}
              <div className="nb-box nb-stack">
                <h3>Discord destination</h3>
                {assigned.map((h) => (
                  <div key={h.id}>
                    <strong>{labelFor(h)}</strong>
                  </div>
                ))}
                <details
                  key={assigned.map((h) => h.id).join(",")}
                  open={!assigned.length}
                >
                  <summary>
                    {assigned.length ? "Change channel" : "Choose a channel"}
                  </summary>
                  <BotPicker
                    key={idx}
                    connect={(guildId, channelId) => {
                      if (
                        events.some((k) => p.routes[k].hooks.length) &&
                        !confirm(
                          "Change this project's Discord channel? Save changes to confirm.",
                        )
                      )
                        return;
                      request("connect", { guildId, channelId });
                    }}
                  />

                  {hooks
                    .filter(
                      (h) =>
                        !c.projects.some((a) => destinations(a).includes(h)),
                    )
                    .map((h) => (
                      <button
                        key={h.id}
                        onClick={() => {
                          for (const k of events) p.routes[k].hooks = [h.id];
                          change();
                        }}
                      >
                        Use {labelFor(h)}
                      </button>
                    ))}
                  <button onClick={() => tabTo(1)}>Add a webhook URL →</button>
                </details>
              </div>
              {input(
                "Sender name · leave blank to inherit",
                p.sender,
                (sender) => patch({ sender }),
              )}
              {input("Profile picture URL", p.icon, (icon) => patch({ icon }))}
              <label>
                Media library
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value)
                      patch({
                        icon:
                          location.origin +
                          "/api/public/build-avatar/" +
                          e.target.value,
                      });
                  }}
                >
                  <option value="">Select an image</option>
                  {media.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.filename}
                      {a.published ? "" : " · private"}
                    </option>
                  ))}
                </select>
              </label>
              <div className="nb-pair">
                <label className="col-span-full">
                  Upload a profile picture
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 2000000) {
                        note("Choose an image under 2 MB.");
                        return;
                      }
                      lock(true);
                      try {
                        const reader = new FileReader();
                        const base64 = await new Promise<string>(
                          (resolve, reject) => {
                            reader.onload = () =>
                              resolve(String(reader.result).split(",")[1]);
                            reader.onerror = reject;
                            reader.readAsDataURL(file);
                          },
                        );
                        const { asset } = await api.uploadMedia({
                          filename: file.name,
                          mimeType: file.type,
                          base64,
                        });
                        assets([asset, ...media]);
                        patch({
                          icon:
                            location.origin +
                            "/api/public/build-avatar/" +
                            asset.id,
                        });
                      } catch {
                        note("Image upload failed.");
                      } finally {
                        lock(false);
                      }
                    }}
                  />
                  Saving this notifier makes the selected image public, even if
                  the notifier is off.
                </label>
              </div>
              <details open={!p.worker || !p.name || !!duplicate}>
                <summary>Project details and branch filters</summary>
                <div className="nb-stack">
                  <div className="nb-pair">
                    {input("Project name", p.name, (name) => patch({ name }))}
                    {input("Worker name", p.worker, (worker) =>
                      patch({ worker }),
                    )}
                  </div>
                  {duplicate ? (
                    <p role="alert">
                      This Worker already belongs to {duplicate.name}. Open that
                      notifier instead of creating a duplicate.
                    </p>
                  ) : p.worker ? (
                    <p>Queue · {queueFor(p.worker)}</p>
                  ) : (
                    <p>
                      Enter the exact Cloudflare Worker name, such as apps.
                      Existing projects are under All notifiers.
                    </p>
                  )}

                  <div className="nb-pair">
                    {input("Production branch", p.branch, (branch) =>
                      patch({ branch }),
                    )}
                    {input("GitHub owner/repo", p.repo, (repo) =>
                      patch({ repo }),
                    )}
                  </div>
                  {input("Website", p.url, (url) => patch({ url }))}
                  {input("Build history URL · optional", p.history, (history) =>
                    patch({ history }),
                  )}
                  <div className="nb-pair">
                    {input("Include branches", p.include, (include) =>
                      patch({ include }),
                    )}
                    {input("Exclude branches", p.exclude, (exclude) =>
                      patch({ exclude }),
                    )}
                  </div>
                  <p>
                    Separate patterns with commas. Use * as a wildcard. Leave
                    blank for all branches.
                  </p>
                  <h3>Project variables</h3>
                  <Custom
                    key={idx}
                    vars={p.vars}
                    change={(vars) => patch({ vars })}
                  />
                  <button
                    onClick={() => {
                      if (confirm("Remove this notifier from Apps?")) {
                        c.projects.splice(idx, 1);
                        pick(0);
                        open(false);
                        change();
                      }
                    }}
                  >
                    Remove notifier
                  </button>
                </div>
              </details>
            </section>
            {preview}
          </div>
        )}
        {tab === 1 && (
          <div className="nb-grid">
            <section>
              {hooks.map((h) => (
                <div className="nb-item" key={h.id}>
                  <div className="grow">
                    <h3>{h.name}</h3>
                    <WebhookDetail
                      key={data.revision}
                      h={h}
                      revision={data.revision}
                      inspect={() => request("inspect", { id: h.id })}
                    />
                    <p>
                      {h.enabled ? "Enabled" : "Paused"} ·{" "}
                      {
                        c.projects.filter((p) =>
                          events.some((k) => p.routes[k].hooks.includes(h.id)),
                        ).length
                      }{" "}
                      projects
                    </p>
                  </div>
                  <button onClick={() => update({ ...h, url: "" })}>
                    Edit
                  </button>
                  <button
                    disabled={dirty}
                    aria-label="Remove webhook"
                    onClick={() =>
                      confirm(
                        "Remove this saved destination from Apps? The Discord webhook will remain in its channel.",
                      ) && request("remove", { id: h.id })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              {!hooks.length && (
                <p>
                  No webhooks yet. Add a Discord channel webhook, then assign it
                  to one or more events.
                </p>
              )}
            </section>
            <section className="nb-stack">
              <h3>{hook.id ? "Edit" : "New"} webhook</h3>
              <p>
                For automatic setup, open Notifiers → Configure and select a
                Discord server and channel. Use this form for an existing
                webhook URL.
              </p>
              {input("Destination name", hook.name, (name) =>
                update({ ...hook, name }),
              )}
              {input(
                hook.id
                  ? "Replacement URL · leave blank to keep"
                  : "Discord webhook URL",
                hook.url,
                (url) => update({ ...hook, url }),
                "password",
              )}
              {input("Thread ID · optional", hook.thread, (thread) =>
                update({ ...hook, thread }),
              )}
              {toggle("Enabled", hook.enabled, (enabled) =>
                update({ ...hook, enabled }),
              )}
              <p>
                Credentials are encrypted. Use Show URL on a saved destination
                to view or copy it for one minute.
              </p>
              {dirty && <p>Saving a webhook keeps your notifier draft open.</p>}
              <button
                className="nb-primary"
                disabled={!data.ready}
                onClick={() => request("hook", hook)}
              >
                Save webhook
              </button>
              <button onClick={() => update(emptyHook)}>Clear</button>
              {edit && (
                <button onClick={() => tabTo(0)}>
                  Return to {p.name || "notifier"} →
                </button>
              )}
            </section>
          </div>
        )}
        {tab === 2 && (
          <div className="nb-grid">
            <section className="nb-stack">
              <div className="nb-row">
                {select("Template", t.name, names, (n) =>
                  choose(names.indexOf(n)),
                )}
                <button onClick={() => template(t)}>Duplicate</button>
              </div>
              <p>
                Shared by{" "}
                {c.projects
                  .filter(
                    (a) =>
                      a.template === t.name ||
                      events.some((k) => a.routes[k].template === t.name),
                  )
                  .map((a) => a.name)
                  .join(", ") || "no projects"}
              </p>
              {input("Name", t.name, (n) => {
                if (
                  !n.trim() ||
                  names.some((name, i) => i !== ti && name === n)
                )
                  return;
                for (const a of c.projects) {
                  if (a.template === t.name) a.template = n;
                  for (const k of events)
                    if (a.routes[k].template === t.name && t.name)
                      a.routes[k].template = n;
                }
                t.name = n;
                change();
              })}
              {(
                [
                  ["username", "Sender name"],
                  ["avatar", "Avatar URL"],
                  ["content", "Message content"],
                  ["title", "Embed title"],
                  ["url", "Title URL"],
                  ["description", "Description"],
                  ["color", "Color · hex or variable"],
                  ["thumbnail", "Thumbnail URL"],
                  ["image", "Image URL"],
                  ["author", "Author"],
                  ["authorIcon", "Author icon"],
                  ["authorUrl", "Author URL"],
                  ["footer", "Footer"],
                  ["footerIcon", "Footer icon"],
                ] as const
              ).map(([k, label]) => (
                <div key={k}>
                  {input(
                    label,
                    t[k],
                    (s) => {
                      t[k] = s;
                      change();
                    },
                    k === "description" || k === "content" ? "area" : "text",
                  )}
                </div>
              ))}
              {toggle("Timestamp", t.timestamp, (b) => {
                t.timestamp = b;
                change();
              })}
              <h3>Embed fields</h3>
              {t.fields.map((f, i) => (
                <div className="nb-box nb-stack" key={i}>
                  {input("Label", f.name, (s) => {
                    f.name = s;
                    change();
                  })}
                  {input(
                    "Value",
                    f.value,
                    (s) => {
                      f.value = s;
                      change();
                    },
                    "area",
                  )}
                  <div className="nb-row">
                    {toggle("Inline", f.inline, (b) => {
                      f.inline = b;
                      change();
                    })}
                    <button
                      aria-label="Move up"
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      aria-label="Move down"
                      disabled={i === t.fields.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      aria-label="Delete field"
                      onClick={() => {
                        t.fields.splice(i, 1);
                        change();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
              <button
                disabled={t.fields.length >= 25}
                onClick={() => {
                  t.fields.push({ name: "", value: "", inline: true });
                  change();
                }}
              >
                Add field
              </button>
              <button
                onClick={() => {
                  Object.assign(t, structuredClone(standard), { name: t.name });
                  change();
                }}
              >
                Reset to standard design
              </button>
            </section>
            {preview}
          </div>
        )}
        {tab === 3 && (
          <section className="nb-stack">
            <h3>Global variables</h3>
            <p>
              Project values override global values with the same name. Keep
              credentials out of variables.
            </p>
            <Custom
              vars={c.vars}
              change={(vars) => {
                c.vars = vars;
                change();
              }}
            />
            <h3>Available variables</h3>
            {Object.entries(vals).map(([k, v]) => (
              <div key={k} className="nb-row justify-between">
                <code>{"{{" + k + "}}"}</code>
                <p>{v || "Optional"}</p>
              </div>
            ))}
          </section>
        )}
        {tab === 4 && (
          <section className="nb-stack">
            <div className="nb-row">
              {input("Filter recent deliveries", filter, find)}
              <button disabled={dirty} onClick={() => request()}>
                Refresh
              </button>
            </div>
            <p>Latest 100 deliveries · retained for 30 days</p>
            {history
              .filter((h) =>
                JSON.stringify(h).toLowerCase().includes(filter.toLowerCase()),
              )
              .map((h) => (
                <div key={h.key} className="nb-item">
                  <div className="grow">
                    <h3>
                      {h.test ? "Test · " : ""}
                      {h.worker} · {h.event}
                    </h3>
                    <p>
                      {h.branch} ·{" "}
                      {hooks.find((a) => a.id === h.hook)?.name ||
                        "Removed webhook"}{" "}
                      · {new Date(h.time).toLocaleString()}
                    </p>
                    <p>
                      {h.id} · {h.attempts} attempts
                    </p>
                  </div>
                  <div>
                    {h.status}
                    <p>{h.detail}</p>
                  </div>
                  <button
                    disabled={dirty}
                    onClick={() =>
                      confirm("Send this event again with current settings?") &&
                      request("retry", { key: h.key })
                    }
                  >
                    Resend
                  </button>
                </div>
              ))}
            {!history.length && <p>No deliveries recorded yet.</p>}
          </section>
        )}
        {tab === 5 && (
          <section className="nb-stack">
            <h3>Configuration · revision {data.revision}</h3>
            <p>
              Exports include templates, variables and destination IDs. Webhook
              credentials stay encrypted in Apps.
            </p>
            <a
              download="build-notifiers.json"
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(JSON.stringify(c, null, 2))
              }
            >
              Download configuration ↓
            </a>
            <label>
              Import configuration
              <input
                type="file"
                accept=".json"
                disabled={dirty}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (
                    !file ||
                    !confirm(
                      "Replace the current configuration with this file?",
                    )
                  )
                    return;
                  try {
                    await request("save", {
                      config: JSON.parse(await file.text()),
                    });
                    pick(0);
                    choose(0);
                  } catch {
                    note("Invalid JSON");
                  }
                }}
              />
            </label>
            <h3>Configuration history</h3>
            <p>
              Restore the settings immediately before a change. Webhook
              credentials are managed separately.
            </p>
            {data.audit.map((a) => (
              <div className="nb-row justify-between" key={a.time}>
                {a.action}
                <p>{new Date(a.time).toLocaleString()}</p>
                <button
                  disabled={dirty}
                  onClick={() =>
                    confirm("Restore previous configuration?") &&
                    request("restore", { time: a.time })
                  }
                >
                  Restore prior
                </button>
              </div>
            ))}
          </section>
        )}
      </fieldset>
      {dirty && <div className="mt-5">{actionButtons}</div>}
    </div>
  );
}
