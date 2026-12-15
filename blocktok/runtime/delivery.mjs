const WEEK_MS = 7 * 86400_000;
const COMMENT_RECHECK_SECONDS = 30;
const COMMENT_RECOVERY_GRACE_MS = 120_000;
const MAX_RECONCILE_PAGES = 4;
const PAGE_SIZE = 100;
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
  return typeof post?.body === "string" && post.body.replace(/\r\n/g, "\n") === body &&
    (issue ? !post.pull_request && validId(post.number) : validId(post.id));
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

// Search the same allowlisted GitHub collection, never an arbitrary pagination URL.
async function reconcile(env, target, since, marker, body, isIssue) {
  for (let page = 1; page <= MAX_RECONCILE_PAGES; page++) {
    const list = new URL(target);
    list.searchParams.set("per_page", PAGE_SIZE);
    list.searchParams.set("page", page);
    list.searchParams.set("since", since);
    if (isIssue) {
      list.searchParams.set("state", "all");
      list.searchParams.set("sort", "created");
      list.searchParams.set("direction", "desc");
    }
    const response = await github(env, list.href);
    if (!response.ok) return { backoff: githubBackoff(response) };
    const entries = await response.json();
    if (!Array.isArray(entries) || entries.length > PAGE_SIZE) return { incomplete: true };
    const found = entries.find(entry => exactPublication(entry, body, isIssue));
    if (found) return { found };
    // A matching marker with edited/unexpected content is not proof of absence.
    if (entries.some(entry => typeof entry?.body === "string" && entry.body.startsWith(marker.trimEnd()))) {
      return { conflict: true };
    }
    if (entries.length < PAGE_SIZE && !/rel="next"/.test(response.headers.get("Link") ?? "")) {
      return { absent: true };
    }
  }
  return { incomplete: true };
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
        const since = new Date(pending.attemptedAt - 2000).toISOString();
        let result;
        try {
          result = await reconcile(this.env, target, since, start, body, createIssue);
        } catch {
          pending.absentAt = 0;
          return await retryPublication(503, COMMENT_RECHECK_SECONDS);
        }
        if (result.found) {
          if (createIssue) saved.issue = result.found.number;
        } else {
          if (!result.absent) pending.absentAt = 0;
          if (result.backoff) return await retryPublication(result.backoff.status, result.backoff.seconds);

          const checkedAt = Date.now();
          // Never re-create an issue on an uncertain write. For a comment on a known issue,
          // allow one recovery write only after two complete negative scans separated by
          // backoff and a visibility grace period. Persist the allowance before the POST.
          const recover = !createIssue && result.absent && !pending.recoveryUsed &&
            pending.absentAt > 0 && checkedAt - pending.absentAt >= COMMENT_RECHECK_SECONDS * 1000 &&
            checkedAt - pending.attemptedAt >= COMMENT_RECOVERY_GRACE_MS;
          if (!recover) {
            if (result.absent && !pending.absentAt) pending.absentAt = checkedAt;
            return await retryPublication(409, COMMENT_RECHECK_SECONDS);
          }
          pending.recoveryUsed = true;
          pending.attemptedAt = 0;
          pending.absentAt = 0;
        }
      }
      if (!pending.attemptedAt) {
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
      delete pending.recoveryUsed;
      delete pending.absentAt;
      await this.storage.put("delivery", saved);
    }
    const receipt = { issue: saved.issue, sequence, digest, rows, published: true };
    await this.storage.put("delivery", { issue: saved.issue, sequence, digest, receipt });
    return reply(201, receipt);
  }
}
