import { DurableObject } from "cloudflare:workers";
import { BlockTokDelivery } from "./blocktok/runtime/delivery.mjs";
export { default } from "./worker.mjs";

export class BlockTokReportPublisher extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.delivery = new BlockTokDelivery(ctx.storage, env);
  }

  publish(batch) {
    return this.delivery.publish(batch);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
