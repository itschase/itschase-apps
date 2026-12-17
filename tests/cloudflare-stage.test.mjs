import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("Cloudflare runtime keeps OAuth state, session, published revisions and media across cold starts", async (t) => {
  const origin = "https://apps.test";
  await mkdir(".wrangler", { recursive: true });
  const storage = await mkdtemp(resolve(".wrangler/staging-test-"));
  let seed = "1.2.75:0";
  let discordId = "11111111111111111";
  let created=0;
  const managed={type:1,id:"88888888888888888",channel_id:"77777777777777777",guild_id:"10000000000000001",user:{id:"55555555555555555"},token:"managed_mock_token_123456",name:"itsChase Apps Builds"};
  const posts=[],methods=[];let limited=false;
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const removed=[];
  const exampleRun={id:42,created_at:"2020-01-01T00:00:00Z",repository:{id:1490406458},status:"completed"};
  const start = () => new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath: storage,
    workers: [{
    name: "test-apps-editor",
    modules: true,
    scriptPath: ".wrangler/stage-bundle/cloudflare-site.js",
    compatibilityDate: "2026-12-12",
    compatibilityFlags: ["nodejs_compat"],
    durableObjects: {
      GITHUB_MANAGEMENT:{className:"GitHubManagement",useSQLite:true},
      BUILD_NOTIFICATIONS:{className:"BuildNotifications",useSQLite:true},
      APPS_SITE_STATE: { className: "AppsSiteState", useSQLite: true },
      BLOCKTOK_REPORT_PUBLISHER: { className: "BlockTokReportPublisher", useSQLite: true }
    },
    bindings: {
      CLEANUP_APP_ID:"1122",CLEANUP_INSTALLATION_ID:"1234",
      CLEANUP_PRIVATE_KEY:privateKey.export({format:"pem",type:"pkcs1"}),
      NOTIFIER_KEY:Buffer.alloc(32,1).toString("base64"),NOTIFIER_ACCOUNT:"mock",APP_URL: origin, DISCORD_CLIENT_ID: "10000000000000000", DISCORD_CLIENT_SECRET: "test-only",
      ADMIN_DISCORD_USER_ID: "99999999999999999", BLOCKTOK_AUTO_LOG_BUILDS: seed, DISCORD_BOT_TOKEN:"mock-bot"
    },
    outboundService: async (request) => {
      const url = new URL(request.url);
      if(url.hostname==="api.github.com"&&url.pathname==="/app/installations/1234/access_tokens"){
        const [header,body,sig]=request.headers.get("Authorization").slice(7).split(".");
        assert.ok(verify("RSA-SHA256",Buffer.from(header+"."+body),publicKey,Buffer.from(sig,"base64url")));
        return Response.json({token:"test-install",permissions:{actions:"write"},expires_at:new Date(Date.now()+3600000).toISOString()});
      }
      if(url.hostname==="api.github.com"&&url.pathname.startsWith("/repos/itschase/BlockTok/actions/runs")){
        assert.equal(request.headers.get("Authorization"),"Bearer test-install");
        if(request.method==="DELETE"){removed.push(url.pathname);return new Response(null,{status:204})}
        return Response.json(url.pathname.endsWith("/42")?exampleRun:{workflow_runs:[exampleRun]});
      }
      if(url.hostname==="discord.com"&&url.pathname.startsWith("/api/v10/webhooks/")){
        if(request.method==="GET")return Response.json(managed);
        methods.push(request.method); if(limited){limited=false;return new Response("",{status:429,headers:{"Retry-After":"15"}})}
        posts.push(await request.json());return Response.json({id:"99999999999999999"});
      }
      if (url.hostname === "discord.com" && url.pathname === "/api/oauth2/token") return Response.json({ access_token: "mock-only" });
      if (url.hostname === "discord.com" && request.headers.get("Authorization") === "Bot mock-bot") {
        if (url.pathname==="/api/v10/guilds/"+managed.guild_id+"/channels")return Response.json([{id:managed.channel_id,name:"builds",type:0},{id:"12121212121212121",type:2,name:"voice"}]);
        if (url.pathname==="/api/v10/guilds/"+managed.guild_id)return Response.json({name:"Example Admin Server"});
        if (url.pathname==="/api/v10/channels/"+managed.channel_id+"/webhooks"){
          if(request.method==="POST"){created++;return Response.json(managed)}
          return Response.json(created?[managed]:[]);
        }
        if(url.pathname==="/api/v10/applications/10000000000000000/emojis")return Response.json({items:[{id:"77777777777777777",name:"green",animated:true,user:{id:"private"}},{id:"33333333333333333",name:"gray"}]});
        assert.equal(request.method,"GET");
        if (url.pathname === "/api/v10/users/@me") return Response.json({id:"55555555555555555",username:"test-bot"});
        if (url.pathname === "/api/v10/users/@me/guilds") return Response.json([
          {id:"10000000000000001",name:"Example Admin Server",permissions:"8"},
          {id:"10000000000000002",name:"Example Member Server",permissions:"2048"}
        ]);
      }
      if (url.hostname === "discord.com" && url.pathname === "/api/v10/users/@me") return Response.json({ id: discordId, username: "owner" });
      if (url.hostname === "api.github.com" && url.pathname.endsWith("/releases")) return Response.json([
        { tag_name:"v2.0.0",draft:false,prerelease:false },
        { tag_name:"v2.1.0-preview.3",draft:false,prerelease:true },
        { tag_name:"v3.0.0",draft:true,prerelease:false },
        { tag_name:"v1.2.5-preview.12",draft:false,prerelease:true }
      ]);
      if (url.hostname === "api.github.com" && url.pathname.includes("/releases/")) {
        const tag = url.pathname.endsWith("latest") ? "v2.0.0" : url.pathname.split("/").at(-1);
        if (tag !== "v2.0.0" && tag !== "v2.1.0-preview.3") return new Response(null,{status:404});
        const root = "https://github.com/itschase/BlockTok/releases";
        return Response.json({ tag_name: tag, html_url: root + "/tag/" + tag, draft:false,
          prerelease: tag.includes("-preview."),
          assets: ["BlockTok.dylib","SHA256.txt"].map(name => ({
            name, digest:"sha256:"+"a".repeat(64), state:"uploaded", size:100,
            browser_download_url: root + "/download/" + tag + "/" + name
          }))
        });
      }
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
  assert.equal((await policy.json()).collectLogs, false); // the legacy variable is ignored, even on first start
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
  assert.equal((await call("/api/admin/discord/guilds")).status,401);
  const discordResponse = await call("/api/admin/discord/guilds",{headers:auth});
  assert.equal(discordResponse.status,200);
  const discord = await discordResponse.json();
  assert.equal(discord.error,undefined,discord.error);
  assert.equal(discord.botUser.username,"test-bot");
  assert.deepEqual(discord.guilds.map(g=>[g.name,g.status]),[
    ["Example Admin Server","ready"],["Example Member Server","needs_setup"]
  ]);
  const write = (path, input, method = "POST") => call(path, {
    method, headers: { ...auth, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(input)
  });
  {
  const github="/api/admin/github";
  assert.equal((await call(github)).status,401);
  assert.equal((await call(github,{method:"POST",headers:auth})).status,403);
  const dashboard=await (await call(github,{headers:auth})).json();
  assert.equal(dashboard.configured,true);
  const setup=await call("/github/setup?installation_id=999",{redirect:"manual"});
  assert.equal(setup.status,303);
  assert.equal(setup.headers.get("location"),"/admin/github?tab=settings");
  assert.equal(dashboard.webhook,null);
  const generate=previous=>write(github,{action:"generateWebhook",previous});
  const {secret,webhook}=await (await generate(null)).json();
  assert.match(secret,/^[0-9a-f]{64}$/);
  assert.equal((await generate(null)).status,400);
  const body=JSON.stringify({zen:"test ☀"});
  const signature="sha256="+createHmac("sha256",secret).update(body).digest("hex");
  const ping=(payload,sig)=>call("/api/github/webhook",{method:"POST",body:payload,headers:{"X-Hub-Signature-256":sig,"X-GitHub-Event":"ping"}});
  assert.equal((await ping(body,"")).status,401);
  assert.equal((await ping(body+" ",signature)).status,401);
  assert.equal((await ping(body,signature)).status,204);
  const afterPing=await (await call(github,{headers:auth})).json();
  assert.equal(afterPing.webhook.event,"ping");
  assert.ok(afterPing.webhook.received);
  assert.ok(!JSON.stringify(afterPing).includes(secret));
  assert.deepEqual(afterPing.jobs,[]);
  assert.equal((await generate(webhook.version)).status,200);
  assert.equal((await ping(body,signature)).status,401);
  assert.equal(dashboard.repos.length,2);
  assert.ok(dashboard.repos.every(r=>!r.enabled&&r.days===7));
  assert.equal((await write(github,{action:"cleanup",id:0})).status,400);
  assert.equal((await write(github,{action:"defaults",days:14,hour:3})).status,200);
  for(const action of ["check","cleanup"]){
    assert.equal((await write(github,{action,id:1490406458})).status,200);
    let job;
    for(let i=0;i<30;i++){
      await new Promise(resolve=>setTimeout(resolve,400));
      job=(await (await call(github,{headers:auth})).json()).jobs[0];
      if(job.ended||job.retry)break;
    }
    assert.equal(job.status,"Completed",JSON.stringify(job));
    assert.equal(job.eligible,1);
    assert.equal(job.deleted,action==="check"?0:1);
  }
  assert.deepEqual(removed,["/repos/itschase/BlockTok/actions/runs/42"]);
  const endpoint="/api/admin/build-notifiers";
  assert.equal((await call(endpoint)).status,401);
  const snapshot=async()=> (await call(endpoint,{headers:auth})).json();
  const initial=await snapshot();
  assert.equal(initial.config.projects[0].worker,"apps");
  assert.equal((await call(endpoint,{method:"POST",headers:auth})).status,403);
  const token="synthetic_secret_123456789";
  const hook=await (await write(endpoint,{action:"hook",revision:0,name:"Test",thread:"",enabled:true,url:"https://discord.com/api/webhooks/123456789012345678/"+token})).json();
  assert.equal(JSON.stringify(hook).includes(token),false);
  const apps=hook.config.projects[0];
  for(const route of Object.values(apps.routes))route.hooks=[hook.hooks[0].id];
  for(const project of hook.config.projects){
    project.enabled=true;project.edit=true;
    if(project.worker!=="apps")project.template="Legacy Intendant";
    for(const route of Object.values(project.routes)){
      route.hooks=[hook.hooks[0].id];
      route.template="Compact";
    }
  }
  const emojiResponse=await write(endpoint,{action:"emojis"});
  assert.deepEqual(await emojiResponse.json(),{emojis:["<:gray:33333333333333333>","<a:green:77777777777777777>"]});
  hook.config.statuses={succeeded:{emoji:"<a:green:77777777777777777>",label:"passed",color:"#abcdef"}};
  const saved=await write(endpoint,{action:"save",revision:1,config:hook.config});
  assert.equal(saved.status,200);
  assert.equal((await write(endpoint,{action:"save",revision:1,config:hook.config})).status,400);
  const sent=await (await write(endpoint,{action:"test",revision:2,worker:"apps",event:"succeeded"})).json();
  assert.equal(sent.history[0].status,"Delivered");
  assert.deepEqual(sent.deliveries,[sent.history[0]]);
  assert.match(posts[0].content,/Test only/);
  assert.deepEqual(posts[0].allowed_mentions.parse,[]);
  assert.equal(posts[0].username,"Apps Deployments");
  assert.equal(posts[0].embeds[0].author.name,"Apps · Build passed");
  assert.equal(posts[0].embeds[0].author.icon_url,"https://cdn.discordapp.com/emojis/77777777777777777.webp?size=64&animated=true");
  assert.equal(posts[0].embeds[0].color,0xabcdef);
  const worker=await mf.getWorker();
  const build=async(kind,accountId="mock",buildUuid="fixture-123")=>worker.queue("apps-build-alerts",[{id:crypto.randomUUID(), timestamp:new Date(),attempts:1,body:{
    type:"cf.workersBuilds.worker.build."+kind,source:{type:"workersBuilds.worker",workerName:"apps"},metadata:{accountId},
    payload:{buildUuid,buildTriggerMetadata:{branch:"main",commitHash:"abc12345678"}}
  }}]);
  await build("started","wrong");assert.equal(posts.length,1);
  await build("started");await build("succeeded");await build("succeeded");
  assert.equal(posts.length,3);
  assert.deepEqual(methods,["POST","POST","POST"]);
  assert.equal(posts[2].content,"");
  assert.deepEqual(posts[2].embeds[0].author,posts[0].embeds[0].author);
  assert.equal((await snapshot()).history.length,3);
  limited=true;await build("failed");
  assert.equal((await snapshot()).history.find(x=>x.event==="failed").status,"Retryable");
  await build("failed");
  const failed=(await snapshot()).history.find(x=>x.event==="failed");
  assert.equal(failed.attempts,2);
  const retry=await (await write(endpoint,{action:"retry",revision:2,key:failed.key})).json();
  assert.deepEqual(retry.deliveries.map(d=>[d.key,d.attempts,d.status]),[[failed.key,3,"Delivered"]]);
  for (const kind of ["started","canceled"]) await build(kind,"mock","notifier-test-123");
  assert.deepEqual(methods.slice(-2),["POST","POST"]);
  assert.match(posts.at(-1).content,/Test only/);
  const normalized=(await snapshot()).config;
  for(const project of normalized.projects){
    assert.equal(project.edit,false);
    assert.equal(project.template,"Standard");
    const queue=(project.worker==="everfall-limited-watcher"?"everfall":project.worker)+"-build-alerts";
    for(const kind of ["started","succeeded","failed","canceled"]){
      assert.equal(project.routes[kind].template,"");
      const before=posts.length;
      const sample=await write(endpoint,{action:"test",revision:2,worker:project.worker,event:kind});
      assert.equal(sample.status,200);
      await worker.queue(queue,[{id:crypto.randomUUID(),timestamp:new Date(),attempts:1,body:{
        type:"cf.workersBuilds.worker.build."+kind,source:{type:"workersBuilds.worker",workerName:project.worker},metadata:{accountId:"mock"},
        payload:{buildUuid:"all-statuses",buildTriggerMetadata:{branch:project.branch,commitHash:"abc12345678"}}
      }}]);
      assert.equal(posts.length,before+2);
      for(const post of posts.slice(before)){
        assert.equal(post.username,project.name+" Deployments");
        const embed=post.embeds[0];
        if(kind==="succeeded"){
          assert.equal(embed.author.name,project.name+" · Build passed");
          assert.match(embed.author.icon_url,/77777777777777777/);
        }else assert.ok(embed.title.endsWith(project.name+" · Build "+kind));
      }
    }
  }
  assert.ok(methods.every(m=>m==="POST"));
  const guildId=managed.guild_id,channelId=managed.channel_id;
  const channels=await (await write(endpoint,{action:"channels",guildId})).json();
  assert.deepEqual(channels.channels.map(c=>c.name),["builds"]);
  assert.equal((await write(endpoint,{action:"connect",guildId,channelId:"12121212121212121",revision:2})).status,400);
  const connected=await (await write(endpoint,{action:"connect",guildId,channelId,revision:2})).json();
  assert.ok(connected.selected);
  assert.equal(JSON.stringify(connected).includes(managed.token),false);
  const again=await (await write(endpoint,{action:"connect",guildId,channelId,revision:3})).json();
  assert.equal(again.selected,connected.selected);
  assert.equal(created,1);
  const reveal={action:"reveal",id:again.selected,revision:4};
  assert.equal((await call(endpoint,{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify(reveal)})).status,403);
  const shown=await write(endpoint,reveal);
  assert.equal(shown.headers.get("cache-control"),"no-store");
  assert.equal((await shown.json()).url.endsWith(managed.token),true);
  assert.equal((await write(endpoint,{...reveal,action:"inspect"})).status,200);
  assert.equal(JSON.stringify(await snapshot()).includes(managed.token),false);
  }
  assert.equal((await call("/api/admin/pages", { headers: auth })).status, 200);
  const create = await write("/api/admin/pages", { title: "Stage draft", slug: "/stage-test" });
  assert.equal(create.status, 201);
  const page = (await create.json()).page;
  assert.equal((await call("/api/public/page?slug=/stage-test")).status, 404);
  const bytes = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(133_333,42)]);
  const upload = await write("/api/admin/media", { filename: "test.png", mimeType: "image/png", base64: bytes.toString("base64") });
  assert.equal(upload.status, 201);
  const { asset } = await upload.json();
  {
    const avatar="/api/public/build-avatar/"+asset.id;
    assert.equal((await call(avatar)).status,404);
    const url="/api/admin/build-notifiers";
    const {config,revision}=await (await call(url,{headers:auth})).json();
    config.projects[0].icon=origin+avatar;
    assert.equal((await write(url,{action:"save",revision,config})).status,200);
    assert.equal((await call(avatar)).status,200);
  }
  assert.equal((await call("/api/public/media/" + asset.id)).status, 404);
  await restart();
  assert.equal((await call("/api/admin/pages/" + page.id, { headers: auth })).status, 200);
  const recovered=await (await call("/api/admin/github",{headers:auth})).json();
  assert.ok(recovered.webhook.version);
  assert.equal(recovered.total,1);
  assert.equal(recovered.defaults.days,14);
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
  const config = "/api/admin/blocktok/config";
  const status = async () => (await call("/api/admin/blocktok/status", { headers: auth })).json();
  const policyUrl = (v, p) => "/api/blocktok/v1/policy?version=" + v + "&preview=" + p;
  assert.equal((await call("/api/admin/blocktok/status")).status, 401);
  assert.equal((await call(config, { method:"PUT" })).status,401);
  const old = await status();
  assert.deepEqual(old.catalogIntake, {
    state:"staging_only", acceptingUploads:false, method:"POST", path:"/api/blocktok/v1/manifest/parts"
  });
  assert.equal((await call(old.catalogIntake.path, {method:"POST"})).status,404);
  assert.equal(old.revision,1);
  assert.deepEqual(old.allowlist,[]);
  assert.deepEqual(old.channels,{ stable:"latest",preview:"latest" });
  assert.equal(old.latestVersions.stable.tag_name,"v2.0.0");
  assert.deepEqual(old.releasedBuilds,["2.0.0:0","2.1.0:3"]);
  assert.equal((await (await call(policyUrl("2.0.0",0))).json()).collectLogs,true);
  assert.equal((await (await call(policyUrl("2.0.0",1))).json()).collectLogs,false);
  const stableOff = {expectedRevision:1,pairs:[],channels:{stable:"off",preview:"off"},note:"blocked change"};
  assert.equal((await write(config,stableOff,"PUT")).status,400);
  const checks = "/api/admin/blocktok/checks";
  assert.equal((await call(checks)).status,401);
  assert.equal((await call(checks+"?before=1&before=2",{headers:auth})).status,400);
  assert.equal((await call(checks+"?before=invalid",{headers:auth})).status,400);
  const checksResponse = await call(checks,{headers:auth});
  assert.equal(checksResponse.status,200);
  assert.equal(checksResponse.headers.get("cache-control"),"no-store");
  const pageChecks = await checksResponse.json();
  assert.ok(pageChecks.entries.some(entry => entry.pair==="1.2.75:0"));
  assert.equal(pageChecks.nextBefore,null);
  const olderChecks = await call(checks+"?before=1",{headers:auth});
  assert.deepEqual(await olderChecks.json(),{entries:[],nextBefore:null});
  assert.equal(Object.hasOwn(old,"requestCounts"),false);
  const change = { expectedRevision:1,pairs:["2.0.0:0"],channels:{stable:"latest",preview:"v2.1.0-preview.3"},note:"integration test" };
  const noCsrf=await call(config, { method:"PUT",headers:{ ...auth,"Content-Type":"application/json",Origin:"https://unrelated.test" },body:JSON.stringify(change) });
  assert.equal(noCsrf.status,403);
  const foreign = { ...change,channels:{stable:"https://other-site.test",preview:"off"} };
  assert.equal((await write(config,foreign,"PUT")).status,400);
  const unknown = { ...change,channels:{stable:"latest",preview:"v9.0.0-preview.1"} };
  assert.equal((await write(config,unknown,"PUT")).status,422);
  assert.equal((await write(config,change,"PUT")).status,200);
  assert.equal((await write(config,change,"PUT")).status,409);
  const prev = "/api/blocktok/v1/update/preview";
  assert.equal((await (await call(prev)).json()).preview.tag_name,"v2.1.0-preview.3");
  const stablePolicy = await (await call(policyUrl("2.0.0",0))).json();
  assert.equal(stablePolicy.collectLogs,true);
  assert.equal(stablePolicy.update.tag_name,"v2.0.0");
  assert.equal((await (await call(policyUrl("1.2.75",0))).json()).collectLogs,false);
  const previewPolicy = await (await call(policyUrl("2.1.0",1))).json();
  assert.equal(previewPolicy.update.preview_build,3);
  assert.equal(previewPolicy.collectLogs,false);
  seed = "9.9.9:0"; // legacy worker variable is ignored; stored policy remains authoritative
  await restart();
  const migrated = await status();
  assert.equal(migrated.revision,2);
  assert.deepEqual(migrated.allowlist,["2.0.0:0"]);
  assert.equal(migrated.auditLog[0].beforeChannels.stable,"latest");
  assert.equal(migrated.auditLog[0].afterChannels.stable,"latest");
  assert.equal((await (await call(policyUrl("9.9.9",0))).json()).collectLogs,false);
  assert.equal((await (await call(policyUrl("2.0.0",0))).json()).collectLogs,true);
  const nextPolicy = { expectedRevision:2,pairs:[],denied:["2.0.0:0"],channels:{stable:"latest",preview:"off"},note:"pause preview and explicitly disable newest uploads" };
  assert.equal((await write(config,nextPolicy,"PUT")).status,200);
  assert.equal((await (await call(prev)).json()).preview,null);
  const pinned = await (await call(policyUrl("1.0.0",0))).json();
  assert.equal(pinned.update.tag_name,"v2.0.0");
  assert.equal(pinned.collectLogs,false);
  assert.equal((await (await call(policyUrl("2.0.0",0))).json()).collectLogs,false);
  await restart();
  const saved = await status();
  assert.deepEqual(saved.denied,["2.0.0:0"]);
  const resumeDefault = { expectedRevision:3,pairs:[],denied:[],channels:{stable:"latest",preview:"off"},note:"resume default" };
  assert.equal((await write(config,resumeDefault,"PUT")).status,200);
  assert.equal((await (await call(policyUrl("2.0.0",0))).json()).collectLogs,true);

  assert.equal((await write("/api/auth/logout", {})).status, 200);
  assert.equal((await call("/api/admin/pages", { headers: auth })).status, 401);
});
