export const REPO_STATS = [
  ["stars", "Stars"], ["forks", "Forks"], ["language", "Language"],
  ["issuesAndPulls", "Open issues & PRs"], ["license", "License"],
  ["defaultBranch", "Default branch"], ["lastPush", "Last push"],
  ["totalCommits", "Total commits"], ["commits30Days", "Commits in last 30 days"]
] as const;

export type RepoStat = typeof REPO_STATS[number][0];
export const COMMIT_COUNT_STATS = ["totalCommits", "commits30Days"] as const;
export interface RepositoryProps {
  repository: string;
  title: string;
  body: string;
  linkLabel: string;
  stats: RepoStat[];
  commitLimit: number;
  showCommitMessages: boolean;
  showRelease?: boolean;
  showReleaseDate?: boolean;
  showReleaseAssets?: boolean;
}

export type FeaturedRelease =
  | { state: "none" | "unavailable" }
  | { state: "available"; tag: string; title?: string; publishedAt?: string; assets?: number };

export interface RepositorySnapshot {
  stats: Partial<Record<RepoStat, string | number>>;
  commits: { sha: string; message?: string; date?: string }[] | null;
  release?: FeaturedRelease;
}

export const DEFAULT_REPOSITORY_PROPS: RepositoryProps = {
  repository: "", title: "", body: "", linkLabel: "View on GitHub",
  stats: ["stars", "language"], commitLimit: 3, showCommitMessages: true
};

export function normalizeRepository(value: unknown): string {
  if (typeof value !== "string" || value.length > 300) return "";
  const raw = value.trim().replace(/\/$/, "");
  const pair = raw.replace(/^https:\/\/github\.com\//i, "");
  return /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]{1,100}$/i.test(pair)
    && !/\/(?:\.|\.\.)$/.test(pair) ? pair.toLowerCase() : "";
}

export function sanitizeRepositoryProps(input: unknown): RepositoryProps {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (v: unknown, n: number) => typeof v === "string" ? v.slice(0,n) : "";
  return {
    repository: normalizeRepository(p.repository),
    title: text(p.title, 100),
    body: text(p.body, 3000),
    linkLabel: typeof p.linkLabel === "string" ? text(p.linkLabel,80) : DEFAULT_REPOSITORY_PROPS.linkLabel,
    stats: REPO_STATS.map(([key]) => key).filter((key) => Array.isArray(p.stats) && p.stats.includes(key)),
    commitLimit: Number.isInteger(p.commitLimit) && Number(p.commitLimit) >= 0 && Number(p.commitLimit) <= 5 ? Number(p.commitLimit) : 0,
    showCommitMessages: p.showCommitMessages === true,
    ...(p.showRelease === true ? { showRelease: true, showReleaseDate: p.showReleaseDate === true, showReleaseAssets: p.showReleaseAssets === true } : {})
  };
}
