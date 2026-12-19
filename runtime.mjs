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
    return this.delivery.publish(batch);
  }

  async queuedPublish(batch) {
    const legacy=await this.ctx.storage.get("delivery");
    if (legacy?.pending) {
      if(batch.storedAck)return Response.json({error:"storage_ack_unavailable"},{status:503,headers:{"Cache-Control":"no-store","Retry-After":"60"}});
      return this.delivery.publish(batch);
    }
    const {marker,sequence,digest,rows,report,storedAck}=batch;
    return this.env.BLOCKTOK_REPORT_PUBLISHER.getByName("diagnostic-windows-v1").acceptWindow({marker,sequence,digest,rows,report,storedAck,prior:legacy?.receipt});
  }
  acceptWindow(batch) {return this.windows.publish(batch);}
  windowStatus() {return this.windows.status();}
  async processDueWindows() {await this.windows.alarm();return this.windows.status();}
  flushWindow() {return this.windows.flush();}
  downloadWindow(id) {return this.windows.log(id);}
  async alarm() {
    if (await this.ctx.storage.get("delivery")) await this.ctx.storage.deleteAll();
    else await this.windows.alarm();
  }
}
