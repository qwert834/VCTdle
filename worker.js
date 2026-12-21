// Serves the clips from the private R2 bucket. Cloudflare serves every other file by itself.
// Phones and seeking need byte ranges, which Cloudflare's own file hosting doesn't support.
const CLIP = /^\/clips\/((?:batch \d+\/)?clip-\d+(-unblurred)?\.mp4)$/;

function clipName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname).match(CLIP) ?? [];
  } catch {
    return []; // a malformed % in the address
  }
}

// An unblurred clip gives the answer away, so it is only served once its puzzle is out (Eastern Time).
async function isReleased(name, request, env) {
  const puzzles = await (await env.ASSETS.fetch(new URL("/puzzles.js", request.url))).text();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const entries = puzzles.matchAll(/\bdate: "(\d{4}-\d\d-\d\d)"(?:(?!\bdate: ")[^])*?\breveal: "clips\/([^"]+)"/g);
  return [...entries].some(([, date, clip]) => clip === name && date <= today);
}

export default {
  async fetch(request, env) {
    const [, name, unblurred] = clipName(request.url);
    if (!name) return env.ASSETS.fetch(request);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    if (unblurred && !await isReleased(name, request, env)) {
      return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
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
