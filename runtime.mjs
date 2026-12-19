import { DurableObject } from "cloudflare:workers";
import { BlockTokDelivery } from "./blocktok/runtime/delivery.mjs";
import { DiagnosticWindows } from "./blocktok/runtime/windows.mjs";
export { default } from "./worker.mjs";

export class BlockTokReportPublisher extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.delivery = new BlockTokDelivery(ctx.storage, env);
    this.windows = new DiagnosticWindows(ctx.storage, env);
  }

  publish(batch) {
    if(!batch.publicMode)return Response.json({error:"diagnostic_window_unavailable"},{status:503,headers:{"Cache-Control":"no-store","Retry-After":"60"}});
    return this.delivery.publish(batch);
  }

  async queuedPublish(batch) {
    const legacy=await this.ctx.storage.get("delivery");
    if (legacy?.pending) {
      if(batch.storedAck||!batch.publicMode)return Response.json({error:"storage_ack_unavailable"},{status:503,headers:{"Cache-Control":"no-store","Retry-After":"60"}});
      return this.delivery.publish(batch);
    }
    const {marker,sequence,digest,rows,report,storedAck,publicMode,version}=batch;
    return this.env.BLOCKTOK_REPORT_PUBLISHER.getByName("diagnostic-windows-v1").acceptWindow({marker,sequence,digest,rows,report,storedAck,publicMode,version,prior:legacy?.receipt});
  }
  acceptWindow(batch) {return this.windows.publish(batch);}
  windowStatus() {return this.windows.status();}
  recoverWindowsOnce() {return this.windows.recoverOnce();}
  flushAllWindows() {return this.windows.flushAll();}
  downloadWindow(id) {return this.windows.log(id);}
  async alarm() {
    if (await this.ctx.storage.get("delivery")) await this.ctx.storage.deleteAll();
    else await this.windows.alarm();
  }
}
