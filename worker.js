// Serves the clips from the private R2 bucket. Cloudflare serves every other file by itself.
// Phones and seeking need byte ranges, which Cloudflare's own file hosting doesn't support.
export default {
  async fetch(request, env) {
    const name = new URL(request.url).pathname.match(/^\/clips\/(clip-\d+\.mp4)$/)?.[1];
    if (!name) return env.ASSETS.fetch(request);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const ranged = request.method === "GET" && request.headers.has("Range");
    let clip;
    try {
      clip = request.method === "HEAD" ? await env.CLIPS.head(name)
        : await env.CLIPS.get(name, ranged ? { range: request.headers } : {});
    } catch (error) {
      if (!ranged) throw error;
      const { size } = await env.CLIPS.head(name) ?? {};
      return size === undefined ? new Response("Not found", { status: 404 })
        : new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    if (!clip) return new Response("Not found", { status: 404 });

    const headers = new Headers({
      "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600",
      ETag: clip.httpEtag,
    });
    const { offset, length, suffix } = (ranged && clip.range) || {};
    const first = suffix !== undefined ? Math.max(0, clip.size - suffix) : offset ?? 0;
    const count = suffix !== undefined ? clip.size - first : length ?? clip.size - first;
    headers.set("Content-Length", String(count));
    if (ranged) headers.set("Content-Range", `bytes ${first}-${first + count - 1}/${clip.size}`);
    return new Response(clip.body ?? null, { status: ranged ? 206 : 200, headers });
  },
};
