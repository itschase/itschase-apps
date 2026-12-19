export async function serveBlacklistCount(request: Request, read: () => Promise<Response>) {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  try {
    const source = await read();
    if (!source.ok) throw new Error("Count unavailable");
    const { count } = await source.json() as { count?: unknown };
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid count");
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-if-error=86400",
      "X-Content-Type-Options": "nosniff",
      ETag: '"blocktok-blacklist-' + count + '"'
    };
    if (request.headers.get("If-None-Match")?.split(",").some(tag => tag.trim().replace(/^W\//, "") === headers.ETag || tag.trim() === "*"))
      return new Response(null, { status: 304, headers });
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ count }) + "\n", { headers });
  } catch {
    return new Response(request.method === "HEAD" ? null : '{"error":"count_unavailable"}', {
      status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
    });
  }
}
