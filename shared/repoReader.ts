import { normalizeRepository, type RepositoryProps, type RepositorySnapshot, type RepoStat, type FeaturedRelease } from "./featuredRepos";

const FRESH = 10 * 60_000;
const RETRY_DELAY = 2 * 60_000;
const CAP = 96;
const MAX_PENDING = 6;

type Meta = { stats: Partial<Record<RepoStat, number | string>> };
type Commit = { sha: string; message: string; date?: string };
type Value = Meta | Commit[] | FeaturedRelease | null;
const NO_RELEASE: FeaturedRelease = {state:"none"};

/** Uses only public, unauthenticated GitHub data. Never uses the admin or diagnostics credential. */
export function createPublicRepoReader(request: typeof fetch = fetch, now = () => Date.now()) {
  const cache = new Map<string, { value: Value; expires: number }>();
  const pending = new Map<string, Promise<Value>>();
  function load(key: string, read: () => Promise<Value>): Promise<Value> {
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return Promise.resolve(hit.value);
    const inflight = pending.get(key);
    if (inflight) return inflight;
    if (pending.size >= MAX_PENDING) return Promise.resolve(null);
    const job = Promise.resolve().then(read).catch(() => null).then((value) => {
      cache.delete(key);
      cache.set(key, { value, expires: now() + (value === null ? RETRY_DELAY : FRESH) });
      if (cache.size > CAP) cache.delete(cache.keys().next().value!);
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }
  async function json(url: URL, release = false): Promise<unknown> {
    const r = await request(url.toString(), {
      redirect: "error",
      headers: { Accept: "application/vnd.github+json", "User-Agent": "itschase-apps-featured-repos" },
      signal: AbortSignal.timeout(4500)
    });
    if (release && r.status === 404) return NO_RELEASE;
    return r.ok ? await r.json() : null;
  }
  return async function readRepository(props: RepositoryProps): Promise<RepositorySnapshot | null> {
    const name = normalizeRepository(props.repository);
    if (!name) return null;
    const meta = await load("meta:" + name, async () => {
      const r = await json(new URL("https://api.github.com/repos/" + name)) as Record<string, unknown> | null;
      if (!r || r.private !== false || r.visibility !== "public" || normalizeRepository(r.full_name) !== name) return null;
      const stats: Meta["stats"] = {};
      for (const [k, field] of [["stars", "stargazers_count"], ["forks", "forks_count"], ["issuesAndPulls", "open_issues_count"]] as const) {
        const n = r[field];
        if (Number.isSafeInteger(n) && Number(n) >= 0) stats[k] = Number(n);
      }
      for (const [k, field] of [["language", "language"], ["defaultBranch", "default_branch"], ["lastPush", "pushed_at"]] as const) {
        const raw = r[field];
        if (typeof raw === "string" && raw.trim()) stats[k] = raw.slice(0, 160);
      }
      const license = (r.license as {spdx_id?: unknown} | null)?.spdx_id;
      if (typeof license === "string" && license !== "NOASSERTION") stats.license = license.slice(0, 64);
      return { stats };
    }) as Meta | null;
    if (!meta) return null;
    let commits: Commit[] | null = null;
    if (props.commitLimit > 0) {
      const branch = meta.stats.defaultBranch;
      const rows = await load("commits:" + name + ":" + branch, async () => {
        const url = new URL("https://api.github.com/repos/" + name + "/commits");
        url.searchParams.set("per_page", "5");
        if (typeof branch === "string" && branch.length) url.searchParams.set("sha", branch);
        const raw = await json(url);
        if (!Array.isArray(raw)) return null;
        return raw.slice(0, 5).flatMap((entry) => {
          if (typeof entry?.sha !== "string" || !/^[a-f0-9]{40}$/i.test(entry.sha)) return [];
          const message = typeof entry.commit?.message === "string" ? entry.commit.message.split(/[\r\n]/, 1)[0].slice(0, 160) : "";
          const rawDate = entry.commit?.committer?.date;
          const date = typeof rawDate === "string" && Number.isFinite(Date.parse(rawDate)) ? new Date(rawDate).toISOString() : undefined;
          return [{ sha: entry.sha, message, ...(date ? { date } : {}) }];
        });
      }) as Commit[] | null;
      commits = rows?.slice(0, props.commitLimit) ?? null;
    }
    let release: FeaturedRelease | undefined;
    if (props.showRelease) {
      const value = await load("release:" + name, async () => {
        const row = await json(new URL("https://api.github.com/repos/" + name + "/releases/latest"), true);
        if (row === NO_RELEASE) return NO_RELEASE;
        const raw = row as Record<string, unknown> | null;
        if (!raw || raw.draft !== false || raw.prerelease !== false || typeof raw.tag_name !== "string") return null;
        const tag = raw.tag_name.trim().replace(/[\u0000-\u001f\u007f]/g, "");
        if (!tag || tag === "." || tag === ".." || tag.length > 160) return null;
        const title = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0,160) : undefined;
        const publishedAt = typeof raw.published_at === "string" && Number.isFinite(Date.parse(raw.published_at)) ? new Date(raw.published_at).toISOString() : undefined;
        const assets = Array.isArray(raw.assets) ? raw.assets.length : undefined;
        return { state: "available", tag, ...(title ? {title} : {}), ...(publishedAt ? {publishedAt} : {}), ...(assets !== undefined ? {assets} : {}) };
      }) as FeaturedRelease | null;
      release = value?.state === "available"
        ? { state: "available", tag:value.tag, ...(value.title ? {title:value.title} : {}), ...(props.showReleaseDate && value.publishedAt ? {publishedAt:value.publishedAt} : {}), ...(props.showReleaseAssets && value.assets !== undefined ? {assets:value.assets} : {}) }
        : value ?? {state:"unavailable"};
    }
    return {
      ...(release ? {release} : {}),
      stats: Object.fromEntries(props.stats.filter(key => meta.stats[key] !== undefined).map(key => [key, meta.stats[key]])),
      commits: commits?.map(({sha,message,date})=>({sha,...(props.showCommitMessages && message ? {message} : {}),...(date ? {date} : {})})) ?? null
    };
  };
}
