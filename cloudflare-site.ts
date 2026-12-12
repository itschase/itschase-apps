import { DurableObject, env } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import type { DurableObjectNamespace, DurableObjectState, ExecutionContext } from "@cloudflare/workers-types";
import { createApp } from "./server";
import { createStateClients, DurableSiteState, type StateStorage } from "./server/durableState";
import receiver from "./worker.mjs";
export { BlockTokReportPublisher } from "./runtime.mjs";

interface SiteEnv {
  APPS_SITE_STATE: DurableObjectNamespace;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
export class AppsSiteState extends DurableObject {
  private readonly site: DurableSiteState;
  constructor(ctx: DurableObjectState, bindings: unknown) {
    super(ctx, bindings);
    this.site = new DurableSiteState(ctx.storage as StateStorage);
  }
  cms(...args: Parameters<DurableSiteState["cms"]>) { return this.site.cms(...args); }
  auth(...args: Parameters<DurableSiteState["auth"]>) { return this.site.auth(...args); }
}

const bindings = env as unknown as SiteEnv;
const dependencies = createStateClients(() => bindings.APPS_SITE_STATE.getByName("site-v1") as unknown as import("./server/durableState").SiteStateRemote);
const app = createApp({ ...dependencies, useLocalReceiver: false, blockTokConsoleReadOnly: true });
app.disable("x-powered-by");
app.listen(3000);
const expressHandler = httpServerHandler({ port: 3000 });

function isReceiver(path: string) {
  return path === "/api/blocktok" || path.startsWith("/api/blocktok/")
    || path === "/blocktok/inbox" || path.startsWith("/blocktok/inbox/");
}
function isBackend(path: string) {
  return path === "/api" || path.startsWith("/api/") || path === "/auth" || path.startsWith("/auth/");
}
export default {
  async fetch(request: Request, bindings: SiteEnv, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (isReceiver(path)) {
      // Pass the original request and native bindings through unmodified.
      return receiver.fetch(request, bindings, ctx);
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
