import { DurableObject, env } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import type { DurableObjectNamespace, DurableObjectState, ExecutionContext } from "@cloudflare/workers-types";
import { createApp } from "./server";
import { serveBlacklistCount } from "./blocktok/server/blacklistCount";
import { createStateClients, DurableSiteState, type StateStorage } from "./server/durableState";
import receiver, { getManagedRelease, listReleasedBuilds } from "./worker.mjs";
import { BUILD_PAIR, CATALOG_INTAKE_STATUS, type Channels, type CatalogIntakeStatus } from "./blocktok/shared/config";
export { BlockTokReportPublisher } from "./runtime.mjs";

import { BuildDiscord } from "./server/buildDiscord";
import { NotifierStore } from "./server/notify";
import type { MessageBatch } from "@cloudflare/workers-types";
export class BuildNotifications extends DurableObject {
  private store: NotifierStore;
  constructor(ctx:DurableObjectState, bindings:SiteEnv){
    super(ctx,bindings);
    this.store=new NotifierStore(ctx.storage.sql,bindings.NOTIFIER_KEY,bindings.NOTIFIER_ACCOUNT,when=>ctx.storage.setAlarm(when),bindings.DISCORD_BOT_TOKEN);
  }
  admin(action:string,body:unknown,actor:string){return this.store.admin(action,body,actor)}
  receive(queue:string,event:unknown){return this.store.receive(queue,event)}
  alarm(){return this.store.expire()}
}
function notifications(env:SiteEnv){return env.BUILD_NOTIFICATIONS.getByName("builds-v1") as unknown as BuildNotifications}
import { deliver } from "./server/githubWebhook";
import { Cleanup } from "./server/githubCleanup";
import { Installation, type Credentials } from "./server/githubApp";

export class GitHubManagement extends DurableObject {
  private service: Cleanup;
  constructor(ctx: DurableObjectState, bindings: SiteEnv) {
    super(ctx,bindings);
    this.service=new Cleanup(ctx.storage.sql,new Installation(bindings),when=>ctx.storage.setAlarm(when));
  }
  admin(input:Parameters<Cleanup["admin"]>[0]) { return this.service.admin(input) }
  webhook(body:ArrayBuffer,signature:string,event:string){return this.service.hook.receive(body,signature,event)}
  alarm() { return this.service.alarm() }
}

interface SiteEnv extends Credentials {
  BLOCKTOK_CATALOG_PILOT?: { fetch(request: Request | string): Promise<Response> };
  GITHUB_MANAGEMENT: DurableObjectNamespace;
  BUILD_NOTIFICATIONS: DurableObjectNamespace;
  NOTIFIER_KEY:string;
  NOTIFIER_ACCOUNT:string;
  DISCORD_BOT_TOKEN:string;
  DISCORD_CLIENT_ID:string;
  APPS_SITE_STATE: DurableObjectNamespace;
  APP_URL?: string;
  REPORTS?: unknown;
  REPORT_LIMIT?: unknown;
  BLOCKTOK_REPORT_PUBLISHER?: unknown;
  BLOCKTOK_DIAGNOSTIC_WINDOWS?: string;
  GITHUB_ISSUE_CREATE_TOKEN?: string;
  REVIEW_KEY?: string;
  PRIVATE_TICKET_KEY?: string;
  ISSUE_QUEUE_KEY?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
export class AppsSiteState extends DurableObject {
  private readonly site: DurableSiteState;
  constructor(ctx: DurableObjectState, bindings: unknown) {
    super(ctx, bindings);
    this.site = new DurableSiteState(ctx.storage as StateStorage);
  }
  blockTokSamples(before?: number) { return this.site.blockTokSamples(before); }
  recordSample(pair: string) { return this.site.recordSample(pair); }
  alarm() { return this.site.expireBlockTokSamples(); }
  blockTokPolicy(...args: Parameters<DurableSiteState["blockTokPolicy"]>) { return this.site.blockTokPolicy(...args); }
  registerVerifiedBlockTokTest(tag: string, pair: string) { return this.site.registerVerifiedBlockTokTest(tag, pair); }
  cms(...args: Parameters<DurableSiteState["cms"]>) { return this.site.cms(...args); }
  auth(...args: Parameters<DurableSiteState["auth"]>) { return this.site.auth(...args); }
}

const bindings = env as unknown as SiteEnv;
type ManagedRemote = {
  blockTokSamples(before?: number): ReturnType<DurableSiteState["blockTokSamples"]>;
  recordSample(pair: string): Promise<void>;
  registerVerifiedBlockTokTest(tag: string, pair: string): Promise<ReturnType<DurableSiteState["registerVerifiedBlockTokTest"]>>;
  blockTokPolicy(...args: Parameters<DurableSiteState["blockTokPolicy"]>):
    Promise<ReturnType<DurableSiteState["blockTokPolicy"]>>;
};
const state = (env: SiteEnv) => env.APPS_SITE_STATE.getByName("site-v1") as unknown as
  import("./server/durableState").SiteStateRemote & ManagedRemote;
const dependencies = createStateClients(() => state(bindings));
async function getPolicy(bindings: SiteEnv) {
  const result = await state(bindings).blockTokPolicy(undefined);
  if ("error" in result || !result.state) throw new Error("Policy unavailable");
  return result.state;
}
const CATALOG_PARTS = "/api/blocktok/v1/manifest/parts";
function pilotRequest(env: SiteEnv, request: Request) {
  if (!env.BLOCKTOK_CATALOG_PILOT) return null;
  const sanitized = new Request(request);
  // Only Cloudflare's outer connection is trusted, never a client-supplied pilot header.
  sanitized.headers.delete("X-BlockTok-Pilot-Source");
  const source = request.headers.get("CF-Connecting-IP");
  if (source) sanitized.headers.set("X-BlockTok-Pilot-Source", source);
  return env.BLOCKTOK_CATALOG_PILOT.fetch(sanitized);
}
async function catalogStatus(env: SiteEnv): Promise<CatalogIntakeStatus> {
  if (!env.BLOCKTOK_CATALOG_PILOT) return CATALOG_INTAKE_STATUS;
  try {
    const r = await env.BLOCKTOK_CATALOG_PILOT.fetch("https://catalog.internal/internal/manifest/status");
    const s = await r.json() as {state?:string;acceptingUploads?:boolean};
    if (r.ok && (s.state === "owner_pilot" || s.state === "public_release") && s.acceptingUploads === true)
      return {...CATALOG_INTAKE_STATUS,state:s.state,acceptingUploads:true};
    if (r.ok && s.state === "disabled")
      return {...CATALOG_INTAKE_STATUS,state:"disabled"};
  } catch {}
  return {...CATALOG_INTAKE_STATUS,state:"unavailable"};
}
const app = createApp({
  github: input => (bindings.GITHUB_MANAGEMENT.getByName("github-v1") as unknown as GitHubManagement).admin(input),
  notifications:async (...args)=>{
    if(args[0]==="emojis"){
      try{return {emojis:await new BuildDiscord(bindings.DISCORD_BOT_TOKEN).emojis(bindings.DISCORD_CLIENT_ID)}}
      catch{return {error:"Unable to load bot emojis. Paste Discord emoji markup or use a standard emoji."}}
    }
    return notifications(bindings).admin(...args);
  },
  ...dependencies, useLocalReceiver: false,
  blockTokCatalogProcessing: start => {
    const pilot = bindings.BLOCKTOK_CATALOG_PILOT;
    if (!pilot) return Promise.resolve(Response.json({error:"intake_unavailable"},{status:503}));
    return pilot.fetch(new Request("https://catalog.internal/internal/manifest/processing",{method:start?"POST":"GET"}));
  },
  blockTokCatalogInbox: query => {
    const pilot = bindings.BLOCKTOK_CATALOG_PILOT;
    if (!pilot) return Promise.resolve(Response.json({error:"intake_unavailable"},{status:503}));
    return pilot.fetch("https://catalog.internal/internal/manifest/inbox" + query);
  },
  blockTokBlacklistCountRefresh: () => {
    const pilot = bindings.BLOCKTOK_CATALOG_PILOT;
    return pilot ? pilot.fetch(new Request("https://catalog.internal/internal/manifest/blacklist-count",{method:"POST"})) : Promise.resolve(new Response(null,{status:503}));
  },
  blockTokCatalogManifest: query => {
    const pilot = bindings.BLOCKTOK_CATALOG_PILOT;
    if (!pilot) return Promise.resolve(Response.json({error:"manifest_unavailable"},{status:503}));
    return pilot.fetch("https://catalog.internal/internal/manifest/catalog" + query);
  },
  blockTokDiagnosticWindow: async (action, id) => {
    if (bindings.BLOCKTOK_DIAGNOSTIC_WINDOWS!=="1" || !bindings.BLOCKTOK_REPORT_PUBLISHER) return undefined;
    const windows=(bindings.BLOCKTOK_REPORT_PUBLISHER as {getByName(name:string):{windowStatus():Promise<unknown>;flushAllWindows():Promise<unknown>;downloadWindow(id:string):Promise<Response>}}).getByName("diagnostic-windows-v1");
    if(action==="download")return windows.downloadWindow(id!);
    return Response.json(await (action==="post"?windows.flushAllWindows():windows.windowStatus()),{headers:{"Cache-Control":"private, no-store"}});
  },
  managedBlockTok: {
    catalog: () => catalogStatus(bindings),
    get: () => getPolicy(bindings),
    samples: (before) => state(bindings).blockTokSamples(before),
    builds: (request) => listReleasedBuilds(new Request(bindings.APP_URL || request.url)),
    save: async (write, actorId) => {
      const result = await state(bindings).blockTokPolicy(undefined, write, actorId);
      if ("error" in result && result.error) return { error: result.error };
      if (!result.state || !result.auditEntry) throw new Error("Policy not saved");
      return { state: result.state, auditEntry: result.auditEntry };
    },
    resolve: async (request: Request, channels: Channels) => {
      // The public feed and editor use identical cache keys even when the
      // Express adapter sees an internal hostname or non-HTTPS transport.
      request = new Request(bindings.APP_URL || request.url);
      const [stable, preview] = await Promise.all([
        getManagedRelease(request, undefined, channels.stable, "stable", bindings.GITHUB_ISSUE_CREATE_TOKEN),
        getManagedRelease(request, undefined, channels.preview, "preview")
      ]);
      return { stable, preview, checkedAt: new Date().toISOString() };
    },
    bindings: () => ({
      reportsKv: !!bindings.REPORTS, rateLimiter: !!bindings.REPORT_LIMIT,
      durablePublisher: !!bindings.BLOCKTOK_REPORT_PUBLISHER, githubTokenConfigured: !!bindings.GITHUB_ISSUE_CREATE_TOKEN,
      reviewKeyConfigured: !!bindings.REVIEW_KEY, privateTicketKeyConfigured: !!bindings.PRIVATE_TICKET_KEY,
      issueQueueKeyConfigured: !!bindings.ISSUE_QUEUE_KEY
    })
  }
});
app.disable("x-powered-by");
app.listen(3000);
const expressHandler = httpServerHandler({ port: 3000 });

let diagnosticRecoveryStarted = false;
function isReceiver(path: string) {
  return path === "/api/blocktok" || path.startsWith("/api/blocktok/")
    || path === "/blocktok/inbox" || path.startsWith("/blocktok/inbox/");
}
function isBackend(path: string) {
  return path === "/api" || path.startsWith("/api/") || path === "/auth" || path.startsWith("/auth/");
}
export default {
  async queue(batch:MessageBatch,env:SiteEnv){
    for(const message of batch.messages){
      try{
        const delaySeconds=await notifications(env).receive(batch.queue,message.body);
        if(delaySeconds)message.retry({delaySeconds});else message.ack();
      }catch{message.retry({delaySeconds:30})}
    }
  },
  async fetch(request: Request, bindings: SiteEnv, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if(path==="/blocktok/blacklist-count.json") {
      return serveBlacklistCount(request, () => bindings.BLOCKTOK_CATALOG_PILOT?.fetch("https://catalog.internal/internal/manifest/blacklist-count") ?? Promise.resolve(new Response(null,{status:503})));
    }
    if(path==="/api/github/webhook"){
      return deliver(request,async (body,signature,event)=>{
        const service=bindings.GITHUB_MANAGEMENT.getByName("github-v1") as unknown as GitHubManagement;
        return service.webhook(body,signature,event);
      });
    }
    if(path==="/github/setup"){
      return new Response(null,{status:303,headers:{Location:"/admin/github?tab=settings","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
    }
    if (path === CATALOG_PARTS && request.method === "POST") {
      try {
        const forwarded = pilotRequest(bindings,request);
        return forwarded ? await forwarded : Response.json({error:"not_found"},{status:404,headers:{"Cache-Control":"no-store"}});
      } catch {return Response.json({error:"catalog_unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});}
    }
    if (isReceiver(path)) {
      // Manual uploads and readiness do not depend on policy storage. Only routes
      // making an automatic-collection or update decision consult it.
      const needsPolicy =
        (request.method === "GET" && ["/api/blocktok/v1/policy", "/api/blocktok/v1/update/preview"].includes(path))
        || (request.method === "POST" && path === "/api/blocktok/v3/diagnostics"
          && request.headers.get("BlockTok-Report-Visibility") === "public-session-v3")
        || (["POST", "PATCH"].includes(request.method) && path === "/api/blocktok/v1/session");
      if (!needsPolicy) return receiver.fetch(request, bindings, ctx);
      try {
        const policyQuery = path === "/api/blocktok/v1/policy";
        const params = new URL(request.url).searchParams;
        const pair = (params.get("version") ?? "") + ":" + (params.get("preview") ?? "");
        if (policyQuery && ([...params].length !== 2 || params.getAll("version").length !== 1
          || params.getAll("preview").length !== 1 || !BUILD_PAIR.test(pair))) {
          return receiver.fetch(request, bindings, ctx);
        }
        const { policy } = await getPolicy(bindings);
        if (policyQuery) ctx.waitUntil(state(bindings).recordSample(pair).catch(() => {}));
        if (policyQuery && pair==="1.4.0:287" && !diagnosticRecoveryStarted &&
            bindings.BLOCKTOK_DIAGNOSTIC_WINDOWS==="1" && bindings.BLOCKTOK_REPORT_PUBLISHER) {
          diagnosticRecoveryStarted=true;
          const q=(bindings.BLOCKTOK_REPORT_PUBLISHER as {getByName(name:string):{recoverWindowsOnce():Promise<void>}}).getByName("diagnostic-windows-v1");
          ctx.waitUntil(q.recoverWindowsOnce().catch(()=>{diagnosticRecoveryStarted=false;}));
        }
        const result = await receiver.fetch(request, Object.assign(Object.create(bindings), {
          BLOCKTOK_MANAGED_POLICY: policy,
          BLOCKTOK_REGISTER_VERIFIED_TEST: policyQuery
            ? (tag: string, checkedPair: string) => state(bindings).registerVerifiedBlockTokTest(tag, checkedPair)
            : undefined
        }), ctx, policy.channels.preview);
        if (policyQuery && (pair === "1.3.5:286" || pair === "1.4.0:287") && result.ok && bindings.BLOCKTOK_CATALOG_PILOT) {
          try {
            const grant = await pilotRequest(bindings,request);
            if (grant?.ok) {
              const body = await result.clone().json() as Record<string,unknown>;
              const issued = await grant.json() as {manifestPolicy?:unknown};
              if (issued.manifestPolicy)
                return Response.json({...body,manifestPolicy:issued.manifestPolicy},{headers:{"Cache-Control":"no-store"}});
            }
          } catch { /* Diagnostic eligibility and update answers must survive a catalog outage. */ }
        }
        return result;
      } catch {
        return Response.json({ error: "policy_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
      }
    }
    if (isBackend(path)) {
      const res = await expressHandler.fetch(request, bindings, ctx);
      const headers = new Headers(res.headers);
      headers.set("X-Content-Type-Options", "nosniff");
      if (!path.startsWith("/api/public/media/")) headers.set("Cache-Control", "no-store");
      return new Response(res.body, { status: res.status, headers });
    }
    return bindings.ASSETS.fetch(request);
  }
};
