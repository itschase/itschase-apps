export const queueFor = (worker: string) =>
  (worker === "everfall-limited-watcher" ? "everfall" : worker) +
  "-build-alerts";
export const events = ["started", "succeeded", "failed", "canceled"] as const;
export type EventName = (typeof events)[number];
export const colors = ["#fee75c", "#57f287", "#ed4245", "#95a5a6"];
export type Field = { name: string; value: string; inline: boolean };
export const standard = {
  name: "Standard",
  username: "{{project.name}} Deployments",
  avatar: "{{project.icon}}",
  content: "",
  title: "{{build.status_emoji}} {{project.name}} · Build {{build.status}}",
  url: "{{build.history_url}}",
  description: "",
  color: "{{build.color}}",
  thumbnail: "",
  image: "",
  author: "",
  authorIcon: "",
  authorUrl: "",
  footer: "Cloudflare Workers",
  footerIcon: "",
  timestamp: true,
  fields: [
    { name: "Branch", value: "{{build.branch}}", inline: true },
    { name: "Commit", value: "{{git.short_commit}}", inline: true },
    { name: "Duration", value: "{{build.duration}}", inline: true },
    { name: "Build ID", value: "{{build.id}}", inline: false },
  ],
};
export type Template = typeof standard;
export type Vars = Record<string, string>;
export type Project = {
  worker: string;
  name: string;
  sender: string;
  icon: string;
  url: string;
  repo: string;
  branch: string;
  history: string;
  enabled: boolean;
  edit: boolean;
  include: string;
  exclude: string;
  template: string;
  vars: Vars;
  routes: Record<EventName, { on: boolean; template: string; hooks: string[] }>;
};
export type StatusStyle = { emoji?: string; label?: string; color?: string };
export type StatusStyles = Partial<Record<EventName, StatusStyle>>;
export type Config = {
  projects: Project[];
  templates: Template[];
  vars: Vars;
  statuses?: StatusStyles;
};
export const defaultEmoji = {
  started: "🟡",
  succeeded: "✅",
  failed: "❌",
  canceled: "⚪",
};
export const discordEmoji = /^<(a?):([a-zA-Z0-9_]{1,32}):(\d{15,22})>$/;
export function validStyle(style: StatusStyle) {
  if (!style || typeof style !== "object" || Array.isArray(style)) return false;
  return Object.entries(style).every(([k, v]) => {
    if (typeof v !== "string") return false;
    if (k === "emoji")
      return (
        !v ||
        discordEmoji.test(v) ||
        (v.length <= 32 &&
          !/[<>\r\n]/.test(v) &&
          /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(v))
      );
    if (k === "color") return !v || /^#[0-9a-f]{6}$/i.test(v);
    return k === "label" && v.length <= 64 && !/[\r\n]/.test(v);
  });
}
export type Hook = {
  destination?: {
    guildId: string;
    channelId: string;
    guild: string;
    channel: string;
    webhookId: string;
    managed: boolean;
  };
  id: string;
  name: string;
  thread: string;
  enabled: boolean;
};
export type Build = {
  worker: string;
  event: EventName;
  id: string;
  branch: string;
  commit: string;
  message: string;
  trigger: string;
  time: string;
  duration: string;
};
export type Delivery = {
  key: string;
  time: number;
  worker: string;
  event: EventName;
  id: string;
  branch: string;
  hook: string;
  status: string;
  attempts: number;
  test: boolean;
  detail: string;
};
export type Snapshot = {
  config: Config;
  revision: number;
  hooks: Hook[];
  history: Delivery[];
  audit: { time: number; action: string }[];
  ready: boolean;
};
export function project(
  worker = "",
  name = "",
  template = "Standard",
): Project {
  const route = () => ({ on: true, template: "", hooks: [] as string[] });
  return {
    worker,
    name,
    template,
    sender: "",
    icon: "",
    url: "",
    repo: "",
    branch: "main",
    history: "",
    enabled: false,
    edit: false,
    include: "",
    exclude: "",
    vars: {},
    routes: {
      started: route(),
      succeeded: route(),
      failed: route(),
      canceled: route(),
    },
  };
}
// The first project's template is the value shown by Shared notification settings.
// Normalize older snapshots and imports without changing destinations or branding.
export function sharedSettings(config: Config) {
  const template = config.projects[0]?.template;
  for (const p of config.projects) {
    p.edit = false;
    p.template = template;
    for (const k of events) p.routes[k].template = "";
  }
  return config;
}

export function initial(): Config {
  const emote = project("emotedepot", "EmoteDepot");
  emote.repo = "itschase/emotedepot";
  const everfall = project(
    "everfall-limited-watcher",
    "Everfall Limited Watcher",
  );
  everfall.branch = "master";
  everfall.repo = "itschase/everfall-limited-watcher";
  const intendant = project("intendant", "Intendant");
  intendant.repo = "itschase/Intendant";
  const apps = project("apps", "Apps");
  apps.repo = "itschase/itschase-apps";
  apps.branch = "production/apps";
  const legacy = {
    ...standard,
    title: "{{build.status_emoji}} Cloudflare build {{build.status}}",
    footer: "",
    fields: [
      { name: "Project", value: "{{project.name}}", inline: false },
      ...standard.fields.filter((f) => f.name !== "Duration"),
    ],
  };
  return {
    projects: [apps, emote, everfall, intendant],
    templates: [
      standard,
      {
        ...standard,
        name: "Compact",
        fields: [],
        description: "{{build.branch}} · {{git.short_commit}}",
      },
      {
        ...standard,
        name: "Detailed",
        description: "{{git.message}}",
        author: "{{build.environment}}",
      },
      {
        ...standard,
        name: "Production",
        footer: "{{build.environment}} · {{build.branch}}",
      },
      {
        ...standard,
        name: "Failure alert",
        title: standard.title,
        color: colors[2],
        description: "{{git.message}}",
      },
      {
        ...standard,
        name: "Minimal text",
        content: standard.title,
        title: "",
        fields: [],
        footer: "",
        timestamp: false,
      },
      { ...legacy, name: "Legacy EmoteDepot" },
      { ...legacy, name: "Legacy Everfall", username: "Everfall Deployments" },
      {
        ...legacy,
        name: "Legacy Intendant",
        username: "",
        title: standard.title,
        fields: legacy.fields.slice(1),
      },
    ],
    vars: {},
  };
}
export function sample(p: Project, event: EventName): Build {
  return {
    worker: p.worker,
    event,
    id: "sample-12458",
    branch: p.branch,
    commit: "a681e7b155",
    message: "Update dashboard",
    trigger: "push_event",
    time: new Date().toISOString(),
    duration: event === "started" ? "" : "42s",
  };
}
export function variables(
  p: Project,
  b: Build,
  globals: Vars,
  destination = "",
  test = false,
  statuses: StatusStyles = {},
): Vars {
  const style = statuses[b.event];
  const i = events.indexOf(b.event),
    repo = p.repo ? "https://github.com/" + p.repo : "";
  return {
    "project.name": p.name,
    "project.sender": p.sender,
    "project.icon": p.icon,
    "project.worker": p.worker,
    "project.slug": p.worker,
    "project.url": p.url,
    "project.repository": p.repo,
    "project.production_branch": p.branch,
    "build.status": style?.label?.trim() || b.event,
    "build.status_emoji": style?.emoji || defaultEmoji[b.event],
    "build.color": style?.color || colors[i],
    "build.id": b.id,
    "build.id_short": b.id.slice(0, 8),
    "build.branch": b.branch,
    "build.duration": b.duration,
    "build.trigger": b.trigger,
    "build.history_url": p.history,
    "build.environment": b.branch
      ? b.branch === p.branch
        ? "Production"
        : "Preview"
      : "",
    "git.commit": b.commit,
    "git.short_commit": b.commit.slice(0, 7),
    "git.message": b.message,
    "git.branch": b.branch,
    "git.repository_url": repo,
    "git.commit_url": repo && b.commit ? repo + "/commit/" + b.commit : "",
    "git.branch_url":
      repo && b.branch ? repo + "/tree/" + encodeURIComponent(b.branch) : "",
    "notification.timestamp": b.time,
    "notification.destination": destination,
    "notification.test": String(test),
    "notification.event": "build." + b.event,
    ...Object.fromEntries(
      Object.entries({ ...globals, ...p.vars }).map(([k, v]) => [
        "custom." + k,
        v,
      ]),
    ),
  };
}
export function render(t: Template, v: Vars, test = false) {
  const sub = (s: string, max = 2048) =>
    s
      .replace(/{{([\w.-]+)(?:\s*\|\s*default:"([^"]*)")?}}/g, (_, k, d) =>
        Object.hasOwn(v, k) && v[k] ? v[k] : d || "",
      )
      .trim()
      .slice(0, max);
  const link = (s: string) => {
    const url = sub(s);
    return /^https:\/\/[^\s]+$/i.test(url) ? url : undefined;
  };
  const fields = t.fields
    .map((f) => ({
      name: sub(f.name, 256),
      value: sub(f.value, 1024),
      inline: f.inline,
    }))
    .filter((f) => f.name && f.value);
  const title = sub(t.title, 256),
    description = sub(t.description, 4096),
    footer = sub(t.footer),
    author = sub(t.author, 256),
    color = sub(t.color);
  const embed = {
    title: title || undefined,
    description: description || undefined,
    url: link(t.url),
    color: /^#[\da-f]{6}$/i.test(color)
      ? parseInt(color.slice(1), 16)
      : undefined,
    fields,
    author: author
      ? { name: author, url: link(t.authorUrl), icon_url: link(t.authorIcon) }
      : undefined,
    footer: footer ? { text: footer, icon_url: link(t.footerIcon) } : undefined,
    timestamp: t.timestamp ? v["notification.timestamp"] : undefined,
    image: link(t.image) ? { url: link(t.image) } : undefined,
    thumbnail: link(t.thumbnail) ? { url: link(t.thumbnail) } : undefined,
  };
  // A webhook may have a different application owner than the emoji.
  // Use the actual Discord image for the status in the standard heading.
  const token = v["build.status_emoji"];
  const emoji = discordEmoji.exec(token);
  if (emoji && title.includes(token)) {
    const icon =
      "https://cdn.discordapp.com/emojis/" +
      emoji[3] +
      ".webp?size=64" +
      (emoji[1] ? "&animated=true" : "");
    const heading = title.replace(token, "").trim();
    if (!embed.author && heading) {
      embed.author = { name: heading, icon_url: icon, url: embed.url };
      embed.title = undefined;
      embed.url = undefined;
    } else if (!embed.thumbnail) {
      embed.thumbnail = { url: icon };
      embed.title = heading || undefined;
    }
  }
  const content = (
    (test ? "**Test only · No deployment was performed.**\n" : "") +
    sub(t.content)
  ).slice(0, 2000);
  const embeds =
    title ||
    description ||
    fields.length ||
    footer ||
    author ||
    embed.image ||
    embed.thumbnail
      ? [embed]
      : [];
  if (!content && !embeds.length) throw Error("Empty message");
  if (
    title.length +
      description.length +
      footer.length +
      author.length +
      fields.reduce((n, f) => n + f.name.length + f.value.length, 0) >
    6000
  )
    throw Error("Embed exceeds 6,000 characters");
  return {
    username: sub(v["project.sender"] || t.username, 80) || undefined,
    avatar_url: link(t.avatar),
    content,
    embeds,
    allowed_mentions: { parse: [] },
  };
}
export function matches(list: string, branch: string) {
  return list.split(",").some((raw) => {
    const pattern = raw.trim();
    if (!pattern) return false;
    const parts = pattern.split("*");
    if (parts.length === 1) return branch === pattern;
    const first = parts.shift()!,
      last = parts.pop()!;
    if (!branch.startsWith(first) || !branch.endsWith(last)) return false;
    let pos = first.length;
    for (const part of parts) {
      pos = branch.indexOf(part, pos);
      if (pos < 0) return false;
      pos += part.length;
    }
    return pos <= branch.length - last.length;
  });
}
