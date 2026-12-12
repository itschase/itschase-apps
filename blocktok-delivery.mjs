const WEEK_MS = 7 * 86400_000;
const retryHeaders = seconds => ({ "Retry-After": String(seconds) });
const reply = (status, body, retry) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", ...(retry ? retryHeaders(retry) : {}) }
});

function github(env, url, body) {
  return fetch(url, {
    method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(6000),
    headers: {
      Accept: "application/vnd.github+json", "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "BlockTok-Diagnostic-Intake",
      Authorization: "Bearer " + env.GITHUB_ISSUE_CREATE_TOKEN
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

const validId = number => Number.isSafeInteger(number) && number > 0;

function exactPublication(post, body, issue) {
  return post?.body === body && (issue ? !post.pull_request && validId(post.number) : validId(post.id));
}

function githubBackoff(response) {
  const retry = response.headers.get("Retry-After");
  const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry) - Date.now()) / 1000;
  const reset = response.headers.get("X-RateLimit-Remaining") === "0"
    ? Number(response.headers.get("X-RateLimit-Reset")) - Date.now() / 1000 : 0;
  const limited = response.status === 429 || response.status === 403;
  return { status: limited ? 429 : 503, seconds: Math.min(86400,
    Math.ceil(Math.max(limited ? 60 : 30, seconds || 0, reset || 0))) };
}

// One coordinator per manual send or opted-in session. Persist publication
// progress before speaking to GitHub so a lost reply cannot trigger another POST.
export class BlockTokDelivery {
  constructor(storage, env) {
    this.storage = storage;
    this.env = env;
    this.publishing = false;
  }

  async publish(batch) {
    if (this.publishing) return reply(409, { error: "publication_in_progress" }, 5);
    this.publishing = true;
    try {
      return await this.publishInOrder(batch);
    } finally {
      this.publishing = false;
    }
  }

  async publishInOrder({ api, marker, sequence, digest, rows, parts, version, session }) {
    const saved = await this.storage.get("delivery") ?? { issue: 0, sequence: 0 };
    if (sequence === saved.sequence) {
      return saved.digest === digest
        ? reply(200, saved.receipt)
        : reply(409, { error: "batch_changed" });
    }
    if (sequence !== saved.sequence + 1 || (saved.pending && saved.pending.digest !== digest)) {
      return reply(409, { error: "batch_out_of_order" });
    }
    const pending = saved.pending ?? { digest, posted: 0, attemptedAt: 0, retryAt: 0, status: 503 };
    saved.pending = pending;
    if (pending.retryAt > Date.now()) return reply(pending.status, { error: "publication_unconfirmed" },
      Math.ceil((pending.retryAt - Date.now()) / 1000));
    await this.storage.setAlarm(Date.now() + WEEK_MS);
    const retryPublication = async (status, seconds) => {
      pending.retryAt = Date.now() + seconds * 1000;
      pending.status = status;
      await this.storage.put("delivery", saved);
      return reply(status, { error: "publication_unconfirmed" }, seconds);
    };
    for (let part = pending.posted; part < parts.length; part++) {
      const start = "<!-- blocktok-report-v3:" + marker + ":" + sequence + ":" + part + " -->\n";
      const body = start + parts[part];
      const createIssue = !saved.issue;
      const target = createIssue ? api : api + "/" + saved.issue + "/comments";
      if (pending.attemptedAt) {
        // An uncertain write is reconciled by its marker. A miss is not evidence
        // that GitHub failed to write, so never blindly re-post an ambiguous part.
        const since = new Date(pending.attemptedAt - 2000).toISOString();
        let recent, items;
        try {
          recent = await github(this.env, target + "?per_page=100&since=" + encodeURIComponent(since) +
            (createIssue ? "&state=all&sort=created&direction=desc" : ""));
          if (recent.ok) items = await recent.json();
        } catch {
          return await retryPublication(503, 30);
        }
        if (!recent.ok) {
          const backoff = githubBackoff(recent);
          return await retryPublication(backoff.status, backoff.seconds);
        }
        const posted = Array.isArray(items) && items.find(item => exactPublication(item, body, createIssue));
        if (!posted) return await retryPublication(409, 30);
        if (createIssue) saved.issue = posted.number;
      } else {
        if (createIssue && !(await this.env.REPORT_LIMIT.limit({ key: "blocktok-issue-create:global" })).success) {
          return await retryPublication(429, 60);
        }
        pending.attemptedAt = Date.now();
        await this.storage.put("delivery", saved);
        let response;
        try {
          response = await github(this.env, target, createIssue ? {
            title: "BlockTok " + version + (session ? " diagnostic session (" : " diagnostic (") + marker.slice(0, 12) + ")",
            body, labels: ["bug"]
          } : { body });
        } catch {
          return await retryPublication(503, 30);
        }
        if (response.status !== 201) {
          if ([400, 401, 403, 404, 410, 422, 429].includes(response.status)) {
            pending.attemptedAt = 0;
          }
          const backoff = githubBackoff(response);
          return await retryPublication(backoff.status, backoff.seconds);
        }
        let posted;
        try {
          posted = await response.json();
        } catch {
          return await retryPublication(503, 30);
        }
        if (!exactPublication(posted, body, createIssue)) return await retryPublication(503, 30);
        if (createIssue) saved.issue = posted.number;
      }
      pending.posted = part + 1;
      pending.attemptedAt = 0;
      pending.retryAt = 0;
      await this.storage.put("delivery", saved);
    }
    const receipt = { issue: saved.issue, sequence, digest, rows, published: true };
    await this.storage.put("delivery", { issue: saved.issue, sequence, digest, receipt });
    return reply(201, receipt);
  }
}
