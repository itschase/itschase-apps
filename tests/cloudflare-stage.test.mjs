import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("Cloudflare runtime keeps OAuth state, session, published revisions and media across cold starts", async (t) => {
  const origin = "https://apps.test";
  await mkdir(".wrangler", { recursive: true });
  const storage = await mkdtemp(resolve(".wrangler/staging-test-"));
  let discordId = "11111111111111111";
  const start = () => new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath: storage,
    workers: [{
    name: "test-apps-editor",
    modules: true,
    scriptPath: ".wrangler/stage-bundle/cloudflare-site.js",
    compatibilityDate: "2026-12-12",
    compatibilityFlags: ["nodejs_compat"],
    durableObjects: {
      APPS_SITE_STATE: { className: "AppsSiteState", useSQLite: true },
      BLOCKTOK_REPORT_PUBLISHER: { className: "BlockTokReportPublisher", useSQLite: true }
    },
    bindings: {
      APP_URL: origin, DISCORD_CLIENT_ID: "10000000000000000", DISCORD_CLIENT_SECRET: "test-only",
      ADMIN_DISCORD_USER_ID: "99999999999999999", BLOCKTOK_AUTO_LOG_BUILDS: "1.2.75:0"
    },
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (url.hostname === "discord.com" && url.pathname === "/api/oauth2/token") return Response.json({ access_token: "mock-only" });
      if (url.hostname === "discord.com" && url.pathname === "/api/v10/users/@me") return Response.json({ id: discordId, username: "owner" });
      return new Response("No external calls during stage tests", { status: 502 });
    }
    }]
  }));
  let mf = start();
  t.after(() => mf.dispose());
  async function restart() { await mf.dispose(); mf = start(); }
  const call = (path, init) => mf.dispatchFetch(origin + path, init);
  const cookieOf = (response) => response.headers.getSetCookie()[0]?.split(";")[0];
  async function begin() {
    const res = await call("/api/auth/url");
    assert.equal(res.status, 200);
    const url = new URL((await res.json()).url);
    assert.equal(url.searchParams.get("redirect_uri"), origin + "/auth/callback");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    return { path: "/auth/callback?code=test&state=" + url.searchParams.get("state"), nonce: cookieOf(res) };
  }
  const initial = await call("/api/public/site");
  assert.equal(initial.status, 200);
  assert.deepEqual((await initial.json()).home.blocks, []);
  assert.equal((await call("/api/admin/pages")).status, 401);
  assert.equal((await call("/api/nonexistent")).status, 404);
  const diag = await call("/api/blocktok/v3/diagnostics");
  assert.deepEqual(await diag.json(), { schema: 3, publication: false });
  const policy = await call("/api/blocktok/v1/policy?version=1.2.75&preview=0");
  assert.equal((await policy.json()).collectLogs, true);
  const wrong = await begin();
  assert.equal((await call(wrong.path, { headers: { Cookie: wrong.nonce } })).status, 403);

  discordId = "99999999999999999";
  const pending = await begin();
  await restart();
  const callback = await call(pending.path, { headers: { Cookie: pending.nonce } });
  assert.equal(callback.status, 200);
  const sessionHeader = callback.headers.getSetCookie().find(x => x.startsWith("oauth_session="));
  assert.match(sessionHeader, /HttpOnly/i);
  assert.match(sessionHeader, /Secure/i);
  const cookie = sessionHeader.split(";")[0];
  assert.equal((await call(pending.path, { headers: { Cookie: pending.nonce } })).status, 400);

  const auth = { Cookie: cookie };
  const write = (path, input, method = "POST") => call(path, {
    method, headers: { ...auth, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(input)
  });
  assert.equal((await call("/api/admin/pages", { headers: auth })).status, 200);
  const create = await write("/api/admin/pages", { title: "Stage draft", slug: "/stage-test" });
  assert.equal(create.status, 201);
  const page = (await create.json()).page;
  assert.equal((await call("/api/public/page?slug=/stage-test")).status, 404);
  const bytes = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(133_333,42)]);
  const upload = await write("/api/admin/media", { filename: "test.png", mimeType: "image/png", base64: bytes.toString("base64") });
  assert.equal(upload.status, 201);
  const { asset } = await upload.json();
  assert.equal((await call("/api/public/media/" + asset.id)).status, 404);
  await restart();
  assert.equal((await call("/api/admin/pages/" + page.id, { headers: auth })).status, 200);
  const stored = await call("/api/admin/media/" + asset.id, { headers: auth });
  assert.equal(stored.status, 200);
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
  const endpoint = "/api/admin/pages/" + page.id;
  const one = await write(endpoint + "/publish", { expectedDraftVersion: page.draftVersion });
  assert.equal(one.status, 200);
  const r1 = (await one.json()).revision;
  const stale = await write(endpoint + "/draft", { expectedDraftVersion: -1, title: "stale" }, "PUT");
  assert.equal(stale.status, 409);
  const next = await write(endpoint + "/draft", { expectedDraftVersion: page.draftVersion, title: "Stage changed" }, "PUT");
  assert.equal(next.status, 200);
  const second = (await next.json()).page;
  assert.equal((await write(endpoint + "/publish", { expectedDraftVersion: second.draftVersion })).status, 200);
  assert.equal((await write(endpoint + "/restore", { revisionId: r1.id, mode: "publish", expectedDraftVersion: second.draftVersion })).status, 200);
  await restart();
  assert.equal((await (await call("/api/public/page?slug=/stage-test")).json()).title, "Stage draft");
  assert.equal((await write("/api/auth/logout", {})).status, 200);
  assert.equal((await call("/api/admin/pages", { headers: auth })).status, 401);
});
