import { sign } from "node:crypto";
import type { Repository } from "../shared/github";

export interface Credentials {
  CLEANUP_APP_ID?: string;
  CLEANUP_INSTALLATION_ID?: string;
  CLEANUP_PRIVATE_KEY?: string;
}
export type Run = {
  id: number;
  status: string;
  created_at: string;
  repository: { id: number };
};
export interface Actions {
  configured: boolean;
  repositories(): Promise<Repository[]>;
  list(repo: Repository, page: number): Promise<Run[]>;
  get(repo: Repository, id: number): Promise<Run>;
  remove(repo: Repository, id: number): Promise<void>;
}
export class GitHubError extends Error {
  constructor(
    public status: number,
    public retry = 0,
  ) {
    super(
      status ? "GitHub returned HTTP " + status : "GitHub connection failed",
    );
  }
}
const encode = (x: object) =>
  Buffer.from(JSON.stringify(x)).toString("base64url");

export class Installation implements Actions {
  private token = "";
  private expires = 0;
  constructor(private keys: Credentials) {}
  get configured() {
    return !!(
      this.keys.CLEANUP_APP_ID &&
      /^\d+$/.test(this.keys.CLEANUP_INSTALLATION_ID || "") &&
      this.keys.CLEANUP_PRIVATE_KEY
    );
  }
  private async request(path: string, token: string, method = "GET") {
    const response = await fetch("https://api.github.com" + path, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + token,
        "User-Agent": "itschase-apps-cleanup",
        Accept: "application/vnd.github+json",
      },
    }).catch(() => {
      throw new GitHubError(0, Date.now() + 60000);
    });
    if (!response.ok) {
      const h = response.headers;
      const retry =
        h.get("x-ratelimit-remaining") === "0"
          ? Number(h.get("x-ratelimit-reset")) * 1000
          : h.has("retry-after")
            ? Date.now() + Number(h.get("retry-after")) * 1000
            : response.status === 429 || response.status >= 500
              ? Date.now() + 60000
              : 0;
      if (response.status === 401) this.expires = 0;
      await response.body?.cancel();
      throw new GitHubError(response.status, retry);
    }
    if (method === "DELETE") {
      if (response.status !== 204) throw new GitHubError(response.status);
      return;
    }
    return (await response.json()) as any;
  }
  private async api(path: string, method = "GET") {
    if (!this.configured) throw new Error("Missing credentials");
    if (Date.now() >= this.expires) {
      const now = Math.floor(Date.now() / 1000);
      const data =
        encode({ alg: "RS256", typ: "JWT" }) +
        "." +
        encode({
          iss: this.keys.CLEANUP_APP_ID,
          iat: now - 60,
          exp: now + 540,
        });
      const signature = sign(
        "RSA-SHA256",
        Buffer.from(data),
        this.keys.CLEANUP_PRIVATE_KEY!.replace(/\\n/g, "\n"),
      );
      const result = await this.request(
        "/app/installations/" +
          this.keys.CLEANUP_INSTALLATION_ID +
          "/access_tokens",
        data + "." + signature.toString("base64url"),
        "POST",
      );
      if (result.permissions?.actions !== "write" || !result.token)
        throw new GitHubError(403);
      this.token = result.token;
      this.expires = Date.parse(result.expires_at) - 60000;
    }
    return this.request(path, this.token, method);
  }
  async repositories() {
    const repos: Repository[] = [];
    for (let page = 1; ; page++) {
      const { repositories } = await this.api(
        "/installation/repositories?per_page=100&page=" + page,
      );
      for (const r of repositories)
        if (!r.archived && !r.disabled)
          repos.push({ id: r.id, name: r.full_name });
      if (repositories.length < 100) return repos;
    }
  }
  private path(repo: Repository) {
    return "/repos/" + repo.name + "/actions/runs";
  }
  async list(repo: Repository, page: number): Promise<Run[]> {
    // Unfiltered pagination avoids the filtered search cap. Finish this snapshot before deleting.
    return (await this.api(this.path(repo) + "?per_page=100&page=" + page))
      .workflow_runs;
  }
  get(repo: Repository, id: number): Promise<Run> {
    return this.api(this.path(repo) + "/" + id);
  }
  async remove(repo: Repository, id: number) {
    await this.api(this.path(repo) + "/" + id, "DELETE");
  }
}
