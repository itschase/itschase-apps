import { DatabaseSync } from "node:sqlite";
import { createSampleTable, putSample, getSamplePage, expireSamples, nextSampleExpiry, SAMPLE_RETENTION_MS, type SampleSql } from "../blocktok/server/samples";
import test from "node:test";
import { migratedPolicy, registerVerifiedTestBuild } from "../blocktok/shared/config";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../server";
import { createCmsStore } from "../server/cmsStore";
import { DiscordBotService } from "../server/discordBot";
import { createWorkerBridge } from "../blocktok/server/workerBridge";
import { isSafeUrl, parseInlineRichText, validateSlug } from "../shared/cmsTypes";

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]).toString("base64");

async function startTestServer(deps: Parameters<typeof createApp>[0] = {}) {
  const app = createApp(deps);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
  };
}

function extractCookie(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    if (header.startsWith(`${name}=`)) {
      return header.split(";")[0];
    }
  }
  return null;
}

test("production seed contains only the almost-empty homepage with no test pages", async () => {
  const store = createCmsStore();
  const pages = store.listPages(true);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].slug, "/");
  assert.equal(pages[0].draftBlocks.length, 0);
  const publicSite = store.getPublicSite();
  assert.equal(publicSite.nav.length, 0);
  assert.equal(publicSite.home.blocks.length, 0);
});

test("reserved slugs, unsafe URLs, and inline rich-text links are strictly validated", () => {
  for (const badSlug of ["/admin", "/admin/pages", "/api", "/api/blocktok", "/auth/callback", "/blocktok/inbox", "/preview", "/assets", "/"]) {
    assert.equal(validateSlug(badSlug, false).valid, false, `Expected ${badSlug} to be rejected`);
  }
  assert.equal(validateSlug("/notes", false).valid, true);
  assert.equal(validateSlug("/", true).valid, true);

  assert.equal(isSafeUrl("javascript:alert(1)"), false);
  assert.equal(isSafeUrl("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isSafeUrl("//evil.example/steal"), false);
  assert.equal(isSafeUrl("https://apps.itschase.workers.dev/notes"), true);
  assert.equal(isSafeUrl("/notes"), true);

  const parsed = parseInlineRichText("Read [doc](javascript:alert(1)) or [ok](https://example.com)");
  assert.equal(parsed.some((s) => s.kind === "link" && s.href.startsWith("javascript:")), false);
  assert.equal(parsed.some((s) => s.kind === "link" && s.href === "https://example.com"), true);
});

test("Discord OAuth enforces ADMIN_DISCORD_USER_ID, single-use state, cookie attributes, and Origin CSRF", async (t) => {
  const prevEnv = { ...process.env };
  t.after(() => {
    process.env = prevEnv;
  });

  process.env["DISCORD_CLIENT_ID"] = "client-123";
  process.env["DISCORD_CLIENT_SECRET"] = "secret-xyz";
  process.env["ADMIN_DISCORD_USER_ID"] = "999000111222";
  delete process.env["APP_URL"];

  let discordUserId = "111111111111"; // Wrong user first
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    if (u.includes("discord.com/api/oauth2/token")) {
      return Response.json({ access_token: "discord-access-token" });
    }
    if (u.includes("discord.com/api/v10/users/@me")) {
      return Response.json({ id: discordUserId, username: "tester", global_name: "Tester", avatar: null });
    }
    return realFetch(url, init);
  });

  let catalogCalls = 0;
  let manifestCalls = 0;
  const diagnosticCalls:string[]=[];
  const processingCalls:boolean[]=[];
  const rawCatalog = '{ "records": [] }';
  const srv = await startTestServer({ store: createCmsStore(), bridge: createWorkerBridge(""),
    blockTokDiagnosticWindow: async (action,id)=>{diagnosticCalls.push(action);return action==="download"?new Response(String(id),{headers:{"Content-Disposition":"attachment"}}):Response.json({pendingReports:0});},
    blockTokCatalogProcessing: async start=>{processingCalls.push(start);return Response.json({status:start?"queued":"idle"},{status:start?202:200});},
    blockTokCatalogManifest: async (query) => {
      manifestCalls++; assert.equal(query,"?month=2026-12&type=shop");
      return Response.json({handles:["fixture_saved"],nextCursor:null},{headers:{"Cache-Control":"private, no-store"}});
    },
    blockTokCatalogInbox: async (query) => {
      catalogCalls++;
      assert.equal(query, "?view=raw");
      return new Response(rawCatalog, {headers:{"Content-Type":"application/json",
        "Content-Disposition":"attachment", "Cache-Control":"private, no-store"}});
    }
  });
  t.after(() => srv.close());

  const catalogRoute = srv.baseUrl + "/api/admin/blocktok/catalog-inbox?view=raw";
  assert.equal((await fetch(catalogRoute)).status,401);
  assert.equal(catalogCalls,0);
  const manifestRoute=srv.baseUrl+"/api/admin/blocktok/catalog-manifest?month=2026-12&type=shop";
  assert.equal((await fetch(manifestRoute)).status,401);
  assert.equal(manifestCalls,0);
  const processingRoute=srv.baseUrl+"/api/admin/blocktok/catalog-processing";
  assert.equal((await fetch(processingRoute)).status,401);
  assert.equal((await fetch(processingRoute,{method:"POST",headers:{Origin:srv.baseUrl}})).status,401);
  assert.deepEqual(processingCalls,[]);

  const diagnosticRoute=srv.baseUrl+"/api/admin/blocktok/diagnostic-window";
  const diagnosticLog=srv.baseUrl+"/api/admin/blocktok/diagnostic-log/fixture";
  assert.equal((await fetch(diagnosticLog)).status,401);
  assert.equal((await fetch(diagnosticRoute,{method:"POST",headers:{Origin:srv.baseUrl}})).status,401);
  assert.deepEqual(diagnosticCalls,[]);

  // Unauthenticated admin access is denied
  assert.equal((await fetch(`${srv.baseUrl}/api/admin/pages`)).status, 401);

  // Start OAuth as wrong Discord user
  const urlRes1 = await fetch(`${srv.baseUrl}/api/auth/url`);
  assert.equal(urlRes1.status, 200);
  const nonceCookie1 = extractCookie(urlRes1.headers.getSetCookie(), "oauth_state_nonce");
  assert.ok(nonceCookie1);
  const authUrl1 = new URL((await urlRes1.json()).url);
  const state1 = authUrl1.searchParams.get("state")!;

  const cbWrong = await fetch(`${srv.baseUrl}/auth/callback?code=abc&state=${state1}`, {
    headers: { Cookie: nonceCookie1 }
  });
  assert.equal(cbWrong.status, 403);
  assert.equal(extractCookie(cbWrong.headers.getSetCookie(), "oauth_session"), null);

  // State replay fails
  const cbReplay = await fetch(`${srv.baseUrl}/auth/callback?code=abc&state=${state1}`, {
    headers: { Cookie: nonceCookie1 }
  });
  assert.equal(cbReplay.status, 400);

  // Sign in as configured ADMIN_DISCORD_USER_ID
  discordUserId = "999000111222";
  const urlRes2 = await fetch(`${srv.baseUrl}/api/auth/url`);
  const nonceCookie2 = extractCookie(urlRes2.headers.getSetCookie(), "oauth_state_nonce")!;
  const state2 = new URL((await urlRes2.json()).url).searchParams.get("state")!;

  const cbOk = await fetch(`${srv.baseUrl}/auth/callback?code=xyz&state=${state2}`, {
    headers: { Cookie: nonceCookie2 }
  });
  assert.equal(cbOk.status, 200);
  const setCookies = cbOk.headers.getSetCookie();
  const sessionRaw = setCookies.find((c) => c.startsWith("oauth_session="))!;
  assert.ok(sessionRaw.includes("HttpOnly"));
  assert.ok(sessionRaw.includes("Secure"));
  assert.ok(sessionRaw.includes("SameSite=None"));
  assert.equal(sessionRaw.includes("Partitioned"), false);

  const sessionCookie = sessionRaw.split(";")[0];

  const inbox = await fetch(catalogRoute, {headers:{Cookie:sessionCookie}});
  assert.equal(inbox.status,200);
  assert.match(inbox.headers.get("cache-control") ?? "",/no-store/);
  assert.equal(inbox.headers.get("content-disposition"),"attachment");
  assert.equal(await inbox.text(),rawCatalog);
  const manifest=await fetch(manifestRoute,{headers:{Cookie:sessionCookie}});
  assert.equal(manifest.status,200);
  assert.match(manifest.headers.get("cache-control")??"",/private, no-store/);
  assert.deepEqual(await manifest.json(),{handles:["fixture_saved"],nextCursor:null});
  assert.equal(manifestCalls,1);
  assert.equal(catalogCalls,1);
  assert.equal((await fetch(srv.baseUrl + "/internal/manifest/inbox",{headers:{Cookie:sessionCookie}})).status,404);
  assert.equal(catalogCalls,1);

  assert.equal((await fetch(processingRoute,{headers:{Cookie:sessionCookie}})).status,200);
  assert.equal((await fetch(processingRoute,{method:"POST",headers:{Cookie:sessionCookie}})).status,403);
  assert.equal((await fetch(processingRoute,{method:"POST",headers:{Cookie:sessionCookie,Origin:"https://other.example"}})).status,403);
  assert.deepEqual(processingCalls,[false]);
  assert.equal((await fetch(processingRoute,{method:"POST",headers:{Cookie:sessionCookie,Origin:srv.baseUrl}})).status,202);
  assert.deepEqual(processingCalls,[false,true]);

  const logResponse=await fetch(diagnosticLog,{headers:{Cookie:sessionCookie}});
  assert.equal(logResponse.status,200);
  assert.equal(logResponse.headers.get("content-disposition"),"attachment");
  assert.equal(await logResponse.text(),"fixture");
  assert.equal((await fetch(diagnosticRoute,{headers:{Cookie:sessionCookie}})).status,200);
  assert.equal((await fetch(diagnosticRoute,{method:"POST",headers:{Cookie:sessionCookie,Origin:"https://example.invalid"}})).status,403);
  assert.equal((await fetch(diagnosticRoute,{method:"POST",headers:{Cookie:sessionCookie,Origin:srv.baseUrl}})).status,200);
  assert.deepEqual(diagnosticCalls,["download","status","post"]);

  // Missing or cross-origin mutations blocked by CSRF Origin check
  const noOriginPost = await fetch(`${srv.baseUrl}/api/admin/pages`, {
    method: "POST",
    headers: { Cookie: sessionCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Blocked", slug: "/blocked" })
  });
  assert.equal(noOriginPost.status, 403);

  const badOriginPost = await fetch(`${srv.baseUrl}/api/admin/pages`, {
    method: "POST",
    headers: { Cookie: sessionCookie, Origin: "https://evil.example", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Blocked", slug: "/blocked" })
  });
  assert.equal(badOriginPost.status, 403);

  // Valid admin request succeeds
  const okList = await fetch(`${srv.baseUrl}/api/admin/pages`, { headers: { Cookie: sessionCookie } });
  assert.equal(okList.status, 200);

  // Logout invalidates session
  const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { Cookie: sessionCookie, Origin: srv.baseUrl }
  });
  assert.equal(logoutRes.status, 200);
  assert.equal((await fetch(`${srv.baseUrl}/api/admin/pages`, { headers: { Cookie: sessionCookie } })).status, 401);
});

test("full page lifecycle: private draft -> private media -> preview -> publish r1 -> conflict check -> publish r2 -> restore r1 -> archive", async (t) => {
  const prevEnv = { ...process.env };
  t.after(() => {
    process.env = prevEnv;
  });
  process.env["DISCORD_CLIENT_ID"] = "cid";
  process.env["DISCORD_CLIENT_SECRET"] = "csec";
  process.env["ADMIN_DISCORD_USER_ID"] = "admin-42";
  delete process.env["APP_URL"];

  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    if (u.includes("discord.com/api/oauth2/token")) return Response.json({ access_token: "tok" });
    if (u.includes("discord.com/api/v10/users/@me")) {
      return Response.json({ id: "admin-42", username: "chase", global_name: "Chase", avatar: null });
    }
    return realFetch(url, init);
  });

  const store = createCmsStore();
  const srv = await startTestServer({ store, bridge: createWorkerBridge("") });
  t.after(() => srv.close());

  // Obtain admin session
  const uRes = await fetch(`${srv.baseUrl}/api/auth/url`);
  const nonce = extractCookie(uRes.headers.getSetCookie(), "oauth_state_nonce")!;
  const state = new URL((await uRes.json()).url).searchParams.get("state")!;
  const cb = await fetch(`${srv.baseUrl}/auth/callback?code=ok&state=${state}`, { headers: { Cookie: nonce } });
  const cookie = extractCookie(cb.headers.getSetCookie(), "oauth_session")!;
  const adminHeaders = { Cookie: cookie, Origin: srv.baseUrl, "Content-Type": "application/json" };

  // 1. Create test page as private draft
  const createRes = await fetch(`${srv.baseUrl}/api/admin/pages`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ title: "Review Notes", slug: "/review-notes", showInNav: false })
  });
  assert.equal(createRes.status, 201);
  const { page: created } = await createRes.json();
  assert.equal(created.publishedRevisionId, null);

  // Anonymous browser cannot see draft page
  assert.equal((await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).status, 404);
  assert.equal((await fetch(`${srv.baseUrl}/api/public/site`)).json().then((s) => s.nav.length) instanceof Promise, true);

  // 2. Upload private draft image
  const uploadRes = await fetch(`${srv.baseUrl}/api/admin/media`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ filename: "preview.png", mimeType: "image/png", base64: VALID_PNG_BASE64 })
  });
  assert.equal(uploadRes.status, 201);
  const { asset, previewUrl } = await uploadRes.json();
  // Draft media stays private from anonymous browsers
  assert.equal((await fetch(`${srv.baseUrl}${previewUrl}`)).status, 401);
  assert.equal((await fetch(`${srv.baseUrl}/api/public/media/${asset.id}`)).status, 404);
  // Authenticated admin can preview draft media
  assert.equal((await fetch(`${srv.baseUrl}${previewUrl}`, { headers: { Cookie: cookie } })).status, 200);

  // 3. Save draft r1 (still private!)
  const r1Blocks = [
    {
      id: "h1",
      type: "heading",
      style: { paddingY: "sm", paddingX: "none", marginY: "none", width: "medium", align: "left", background: "transparent" },
      props: { level: 1, text: "Revision One Heading" }
    },
    {
      id: "img1",
      type: "image",
      style: { paddingY: "sm", paddingX: "none", marginY: "none", width: "medium", align: "left", background: "transparent" },
      props: { src: previewUrl, assetId: asset.id, alt: "Draft asset", aspect: "16:9", fit: "cover" }
    }
  ];
  const save1Res = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/draft`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({ blocks: r1Blocks, showInNav: true, navLabel: "Notes", expectedDraftVersion: created.draftVersion })
  });
  assert.equal(save1Res.status, 200);
  const { page: afterSave1 } = await save1Res.json();
  // Still private before publishing
  assert.equal((await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).status, 404);

  // Stale concurrent edit rejected with 409
  const staleRes = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/draft`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({ blocks: [], expectedDraftVersion: created.draftVersion })
  });
  assert.equal(staleRes.status, 409);

  // 4. Publish r1 atomically
  const pub1Res = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/publish`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ note: "Initial publish", expectedDraftVersion: afterSave1.draftVersion })
  });
  assert.equal(pub1Res.status, 200);
  const { page: published1, revision: rev1 } = await pub1Res.json();

  // Anonymous browser now sees published r1 AND published media, and nav contains Notes
  const pubPage1 = await (await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).json();
  assert.equal(pubPage1.blocks[0].props.text, "Revision One Heading");
  assert.equal((await fetch(`${srv.baseUrl}/api/public/media/${asset.id}`)).status, 200);
  const site1 = await (await fetch(`${srv.baseUrl}/api/public/site`)).json();
  assert.deepEqual(site1.nav.map((n: { slug: string }) => n.slug), ["/review-notes"]);

  // 5. Save and publish r2
  const r2Blocks = [
    {
      id: "h1",
      type: "heading",
      style: { paddingY: "sm", paddingX: "none", marginY: "none", width: "medium", align: "left", background: "transparent" },
      props: { level: 1, text: "Revision Two Heading" }
    }
  ];
  const save2Res = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/draft`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({ blocks: r2Blocks, expectedDraftVersion: published1.draftVersion })
  });
  const { page: afterSave2 } = await save2Res.json();
  await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/publish`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ note: "Second publish", expectedDraftVersion: afterSave2.draftVersion })
  });
  const pubPage2 = await (await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).json();
  assert.equal(pubPage2.blocks[0].props.text, "Revision Two Heading");

  // 6. Restore r1 atomically
  const restoreRes = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/restore`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ revisionId: rev1.id, mode: "publish" })
  });
  assert.equal(restoreRes.status, 200);
  const pubRestored = await (await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).json();
  assert.equal(pubRestored.blocks[0].props.text, "Revision One Heading");

  // 7. Archive removes from public routes
  const archiveRes = await fetch(`${srv.baseUrl}/api/admin/pages/${created.id}/archive`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ archived: true })
  });
  assert.equal(archiveRes.status, 200);
  assert.equal((await fetch(`${srv.baseUrl}/api/public/page?slug=/review-notes`)).status, 404);
});

test("DiscordBotService lists joined servers and distinguishes Administrator vs Needs setup (read-only)", async () => {
  const methods: string[] = [];
  const bot = new DiscordBotService({
    getToken: () => "bot-token-mock",
    fetcher: (async (url: string | URL, init?: RequestInit) => {
      methods.push(init?.method || "GET");
      const u = String(url);
      if (u.endsWith("/users/@me")) {
        return Response.json({ id: "bot-1", username: "itschase-bot" });
      }
      return Response.json([
        { id: "100", name: "Alpha Server", permissions: "8", owner: true, icon: null },
        { id: "200", name: "Beta Server", permissions: "2048", owner: false, icon: null }
      ]);
    }) as typeof fetch
  });

  const status = await bot.getStatus();
  assert.deepEqual(methods, ["GET", "GET"]);
  assert.equal(status.configured, true);
  assert.equal(status.guilds.length, 2);
  assert.equal(status.guilds[0].hasAdministrator, true);
  assert.equal(status.guilds[0].status, "ready");
  assert.equal(status.guilds[1].hasAdministrator, false);
  assert.equal(status.guilds[1].status, "needs_setup");
});

test("BlockTok isolated bridge updates allowlist with diff/audit and counts requests without storing report bodies", async () => {
  const bridge = createWorkerBridge("1.2.72:0");
  const resPolicy = await bridge.handleWorkerRequest(
    new Request("https://local.test/api/blocktok/v1/policy?version=1.2.72&preview=0")
  );
  assert.equal(resPolicy.status, 200);
  const policyJson = (await resPolicy.json()) as { collectLogs: boolean };
  assert.equal(policyJson.collectLogs, true);

  const resReport = await bridge.handleWorkerRequest(
    new Request("https://local.test/api/blocktok/v1/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schema: 1, blocktok: "1.2.72", tiktok: "48.1.0", ios: "27.2.1", events: [[5, "live", "stream_cover", 0]] })
    })
  );
  assert.equal(resReport.status, 201);

  const audit = bridge.updateAllowlist(["1.2.72:0", "1.2.75:0"], "admin-42", "Enable 1.2.75 stable");
  assert.deepEqual(audit.added, ["1.2.75:0"]);
  assert.deepEqual(audit.removed, []);

  const snapshot = await bridge.getAdminSnapshot();
  assert.equal(snapshot.requestCounts.policy >= 1, true);
  assert.equal(snapshot.requestCounts.reports, 1);
  assert.equal(JSON.stringify(snapshot).includes("stream_cover"), false);
  assert.equal(snapshot.auditLog.length, 1);
});

test("version checks page newest-first, deduplicate minutes, and expire at exactly 24 hours", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const sql = {
      exec(query: string, ...params: (string|number)[]) {
        const stmt = db.prepare(query);
        if (query.startsWith("SELECT")) return { toArray: () => stmt.all(...params) };
        stmt.run(...params);
        return { toArray: () => [] };
      }
    } as SampleSql;
    createSampleTable(sql);
    const now = Date.UTC(2026,11,12,20,0,20);
    const cutoff = now - SAMPLE_RETENTION_MS;
    putSample(sql,"1.2.1:0",cutoff);
    putSample(sql,"1.2.2:0",cutoff-60000);
    putSample(sql,"1.2.3:0",cutoff+60000);
    for (let offset=0;offset<28;offset++) putSample(sql,"1.2."+String(10+offset)+":0",now-offset*60000);
    putSample(sql,"9.9.9:0",now+1000);
    putSample(sql,"invalid",now);
    const first = getSamplePage(sql,now);
    assert.equal(first.entries.length,12);
    assert.equal(first.entries[0].pair,"1.2.10:0");
    assert.ok(first.nextBefore);
    // A new sample between pages cannot move or duplicate older rows.
    putSample(sql,"1.3.0:0",now+60000);
    const second = getSamplePage(sql,now+60000,first.nextBefore??undefined);
    assert.equal(second.entries.length,12);
    assert.ok(second.nextBefore);
    assert.ok(second.entries[0].minute<first.entries[11].minute);
    const third = getSamplePage(sql,now,second.nextBefore??undefined);
    assert.equal(third.entries.length,5);
    assert.equal(third.nextBefore,null);
    assert.ok(third.entries.every(row=>row.observedAt>cutoff));
    assert.equal(expireSamples(sql,now),now+60000);
    const remaining = db.prepare("SELECT COUNT(*) AS count FROM blocktok_version_checks WHERE observed_at <= ?").get(cutoff);
    assert.equal(remaining?.count,0);
    assert.equal(nextSampleExpiry(sql),now+60000);
    assert.equal(expireSamples(sql,now+60000+SAMPLE_RETENTION_MS),null);
  } finally { db.close(); }
});

test("automatic test registration is exact, idempotent and preserves owner decisions", () => {
  const base=migratedPolicy("1.3.0:0");
  base.policy.denied=["1.3.4:0"];
  const added=registerVerifiedTestBuild(base,"v1.3.3","1.3.3:0");
  assert.deepEqual(added.policy.allowlist,["1.3.0:0","1.3.3:0"]);
  assert.deepEqual(added.policy.denied,["1.3.4:0"]);
  assert.equal(added.policy.revision,base.policy.revision+1);
  assert.equal(added.auditLog[0].actorId,"blocktok-release-verifier");
  assert.strictEqual(registerVerifiedTestBuild(added,"v1.3.3","1.3.3:0"),added);
  assert.strictEqual(registerVerifiedTestBuild(added,"v1.3.4","1.3.4:0"),added);
  assert.strictEqual(registerVerifiedTestBuild(added,"v1.3.3","1.3.3:1"),added);
  assert.strictEqual(registerVerifiedTestBuild(added,"v1.3.4-preview.1","1.3.4:0"),added);
});
