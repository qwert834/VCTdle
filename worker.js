import schedule from "./puzzles.js";

// The first local midnight worldwide is UTC+14. Never use a client-supplied date.
const releases = new Map();
for (const { clip, date } of schedule.PUZZLES) {
  if (!/^clips\/clip-\d+\.mp4$/.test(clip.file)) continue;
  const at = Date.parse(date + "T00:00:00+14:00");
  releases.set(clip.file, Math.min(at, releases.get(clip.file) ?? Infinity));
}

function fail(status, extra = {}) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

function validRange(value) {
  const m = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(value);
  if (!m || !Number.isSafeInteger(+m[1]) || !Number.isSafeInteger(+m[2])) return false;
  if (!m[1]) return +m[2] > 0;
  return !m[2] || +m[1] <= +m[2];
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/clips/")) return env.ASSETS.fetch(request);
    const at = releases.get(path.slice(1));
    if (!Number.isFinite(at) || Date.now() < at) return fail(404);
    if (!["GET", "HEAD"].includes(request.method)) return fail(405, { Allow: "GET, HEAD" });
    if (request.headers.get("Sec-Fetch-Site") === "cross-site") return fail(403);
    const name = path.slice("/clips/".length);
    const range = request.method === "GET" ? request.headers.get("Range") : null;
    if (range !== null && !validRange(range)) return fail(416);
    let clip;
    try {
      clip = request.method === "HEAD" ? await env.CLIPS.head(name)
        : await env.CLIPS.get(name, range ? { range: request.headers } : {});
    } catch {
      const start = range?.match(/^bytes=(\d+)-/)?.[1];
      if (start) {
        try {
          const info = await env.CLIPS.head(name);
          if (!info) return fail(404);
          if (+start >= info.size) return fail(416, { "Content-Range": "bytes */" + info.size });
        } catch { /* The bucket is unavailable. */ }
      }
      return fail(503);
    }
    if (!clip) return fail(404);
    const headers = new Headers({
      "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
      ETag: clip.httpEtag,
    });
    const { offset, length, suffix } = clip.range ?? {};
    const first = suffix !== undefined ? Math.max(0, clip.size - suffix) : offset ?? 0;
    const count = Math.min(length ?? clip.size, clip.size - first);
    const partial = range && clip.range;
    if (partial && count <= 0) return fail(416, { "Content-Range": "bytes */" + clip.size });
    headers.set("Content-Length", String(count));
    if (partial) headers.set("Content-Range", `bytes ${first}-${first + count - 1}/${clip.size}`);
    return new Response(clip.body ?? null, { status: partial ? 206 : 200, headers });
  },
};
