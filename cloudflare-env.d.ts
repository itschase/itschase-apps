declare module "cloudflare:workers" {
  export const env: unknown;
  export class DurableObject {
    constructor(state: import("@cloudflare/workers-types").DurableObjectState, env: unknown);
  }
}
declare module "cloudflare:node" {
  export function httpServerHandler(options: { port: number }): {
    fetch(request: Request, env: unknown, ctx: import("@cloudflare/workers-types").ExecutionContext): Promise<Response>;
  };
}
