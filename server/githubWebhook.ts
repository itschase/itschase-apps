import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SqlStorage } from "@cloudflare/workers-types";

export class GitHubWebhook {
  constructor(private sql: Pick<SqlStorage, "exec">) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS hook(id INTEGER PRIMARY KEY, secret TEXT, version TEXT, received INTEGER, event TEXT)",
    );
  }
  status() {
    return (
      this.sql
        .exec<{ version: string; received: number; event: string }>(
          "SELECT version,received,event FROM hook WHERE id=1",
        )
        .toArray()[0] ?? null
    );
  }
  generate(previous: unknown) {
    if ((this.status()?.version ?? null) !== previous)
      return { error: "Secret changed. Refresh Settings before replacing it." };
    const secret = randomBytes(32).toString("hex");
    this.sql.exec(
      "INSERT OR REPLACE INTO hook VALUES(1,?,?,0,'')",
      secret,
      crypto.randomUUID(),
    );
    return { secret, webhook: this.status() };
  }
  receive(body: ArrayBuffer, signature: string, event: string) {
    const row = this.sql
      .exec<{ secret: string }>("SELECT secret FROM hook WHERE id=1")
      .toArray()[0];
    if (!row || !/^sha256=[a-f0-9]{64}$/.test(signature)) return 401;
    const expected = createHmac("sha256", row.secret)
      .update(new Uint8Array(body))
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")))
      return 401;
    const label = [
      "ping",
      "installation",
      "installation_repositories",
      "installation_target",
    ].includes(event)
      ? event
      : "other";
    this.sql.exec(
      "UPDATE hook SET received=?, event=? WHERE id=1",
      Date.now(),
      label,
    );
    return 204;
  }
}

export async function deliver(
  request: Request,
  verify: (
    body: ArrayBuffer,
    signature: string,
    event: string,
  ) => Promise<number>,
) {
  const reply = (status: number) =>
    new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reply(405);
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return reply(401);
  const limit = 1024 * 1024;
  if (Number(request.headers.get("content-length")) > limit) return reply(413);
  const reader = request.body?.getReader();
  if (!reader) return reply(400);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel();
      return reply(413);
    }
    chunks.push(new Uint8Array(value));
  }
  return reply(
    await verify(
      await new Blob(chunks).arrayBuffer(),
      signature,
      request.headers.get("x-github-event") ?? "",
    ),
  );
}
