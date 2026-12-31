// Serves the clips from the private R2 bucket, the puzzles that are out as /puzzles.js, and players'
// results under /api/. Cloudflare serves every other file by itself.
// Phones and seeking need byte ranges, which Cloudflare's own file hosting doesn't support.
const CLIP = /^\/clips\/((?:batch \d+\/)?clip-\d+(?:-unblurred)?\.mp4)$/;

function clipName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname).match(CLIP) ?? [];
  } catch {
    return []; // a malformed % in the address
  }
}

const dayInNewYork = time => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(time);

// The full schedule has the answers of puzzles that aren't out yet, so it is never published as a file.
// site.mjs hands it over as env.SCHEDULE, and the game only gets the puzzles up to today (Eastern Time).
// Open pages reload at midnight by their own clock, which may be a little fast: hence the minute early.
// Results use the same cutoff so a game finished in that minute is accepted.
const EARLY = 60_000;
export const releaseDay = () => dayInNewYork(Date.now() + EARLY);
function releasedPuzzles(request, { SCHEDULE: { firstDay, puzzles } }) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const today = releaseDay();
  const released = puzzles.filter(({ date }) => date <= today);
  const script = `window.FIRST_DAY = ${JSON.stringify(firstDay)};\nwindow.PUZZLES = ${JSON.stringify(released)};\n`;
  // Browsers must ask again every time, or they would miss the next puzzle.
  return new Response(request.method === "HEAD" ? null : script, {
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

/* ---------- Players' results, for the difficulty on the player card ---------- */

// Each finished game sends how many guesses it took, whether it was solved and which pros it guessed,
// with a random id the browser made up so a game counts once. Nothing else about the player is kept.
const json = (body, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": cache } });

// A guessed pro, as the game names them: "vlr:" and their VLR id, or their name in lower case
export const PICK = /^(vlr:\d{1,9}|[\p{L}\p{N} ._'-]{1,40})$/u;

// When to save that a puzzle was played, in UTC like D1's datetime('now'), or null if it isn't out yet.
// In the minute before its day starts, the time is moved into that day, because Career and streaks go by the date.
export function playedAt(puzzle, { SCHEDULE }) {
  const date = SCHEDULE.puzzles.find(({ id }) => id === puzzle)?.date;
  if (!date || date > releaseDay()) return null;
  const now = Date.now();
  return new Date(date > dayInNewYork(now) ? now + EARLY : now).toISOString().slice(0, 19).replace("T", " ");
}

// Who to count a result against: the IP address, or for IPv6 its first half, because one connection
// has all the addresses that share it. It's only used to count and never saved.
export function connection(request) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  if (!ip.includes(":")) return ip;
  const [start, end] = ip.split("::").map(part => part.split(":").filter(Boolean));
  const groups = end ? [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end] : start;
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":");
}

// A random id the browser made up
export const PLAYER = /^[a-z0-9]{16,40}$/;

// Someone made their first guess or skip ("start"), shared their result ("share"), or opened the
// link in a shared result ("arrival"). Each browser counts once per puzzle, and once ever for arrivals.
const EVENTS = {
  "/api/start": { kind: "start", save: "INSERT OR IGNORE INTO starts (puzzle, player, started) VALUES (?, ?, ?)" },
  "/api/share": { kind: "share", save: "INSERT OR IGNORE INTO shares (puzzle, player, shared) VALUES (?, ?, ?)" },
  "/api/arrival": { kind: "arrival", save: "INSERT OR IGNORE INTO arrivals (puzzle, player, arrived) VALUES (?, ?, ?)" },
};
// Non-puzzle events share validation but have independent rate limits.
async function browserEvent(request, env, kind) {
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Not JSON" }, 400); }
  const { player, source } = body ?? {};
  if (typeof player !== "string" || !PLAYER.test(player)) return json({ error: "Bad player" }, 400);
  if (kind === "play-another" && !["shown", "clicked"].includes(source)) return json({ error: "Bad source" }, 400);
  if (kind === "career" && !["header", "card", "result"].includes(source)) return json({ error: "Bad source" }, 400);
  if (env.RESULT_LIMIT && !(await env.RESULT_LIMIT.limit({ key: kind + " " + connection(request) })).success) {
    return json({ error: "Too many games" }, 429);
  }
  if (kind === "career") {
    await env.RESULTS.prepare("INSERT OR IGNORE INTO career_visits (player, source) VALUES (?, ?)").bind(player, source).run();
  } else if (kind === "play-another") {
    // A click implies the button was shown, even if that request arrives later or fails.
    await env.RESULTS.prepare(`INSERT INTO play_another (player, clicked) VALUES (?, ?)
      ON CONFLICT(player) DO UPDATE SET clicked = 1 WHERE excluded.clicked > play_another.clicked`)
      .bind(player, Number(source === "clicked")).run();
  } else {
    await env.RESULTS.prepare("INSERT OR IGNORE INTO bullet_hell (day, player) VALUES (?, ?)").bind(dayInNewYork(Date.now()), player).run();
  }
  return json({ saved: true });
}

// Whether to tell a browser it was banned from Radiant, with the ban's ID and what became of an appeal. For the first
// two days the answer is the same as for everyone else, so that it doesn't show what gave them away.
const BAN_NOTICE = 2 * 24 * 60 * 60_000;
export const MAX_APPEAL = 1000;
async function banOf(request, env, appealing) {
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Not JSON" }, 400); }
  const { player } = body ?? {};
  if (typeof player !== "string" || !PLAYER.test(player)) return json({ error: "Bad player" }, 400);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (appealing) {
    if (!message || message.length > MAX_APPEAL) return json({ error: `Write a message of up to ${MAX_APPEAL} characters.` }, 400);
    if (env.RESULT_LIMIT && !(await env.RESULT_LIMIT.limit({ key: "appeal " + connection(request) })).success) {
      return json({ error: "Too many tries. Wait a minute and try again." }, 429);
    }
  }
  const since = new Date(Date.now() - BAN_NOTICE).toISOString().slice(0, 19).replace("T", " ");
  const find = () => env.RESULTS.prepare(`SELECT bans.tag, CASE WHEN ban_appeals.tag IS NOT NULL THEN COALESCE(decision, 'sent') END AS appeal
    FROM bans LEFT JOIN ban_appeals USING (tag) WHERE player = ? AND lifted = 0 AND banned <= ?`).bind(player, since).first();
  let row = await find();
  if (appealing) {
    if (!row) return json({ error: "There is no ban to appeal." }, 404);
    // The first message stands.
    await env.RESULTS.prepare("INSERT OR IGNORE INTO ban_appeals (tag, message) VALUES (?, ?)").bind(row.tag, message).run();
    row = await find();
  }
  return json({ ban: row?.tag ?? null, appeal: row?.appeal ?? null });
}

async function event(request, env, { kind, save }) {
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Not JSON" }, 400); }
  const { puzzle, player } = body ?? {};
  if (!Number.isInteger(puzzle) || typeof player !== "string" || !PLAYER.test(player)) return json({ error: `Bad ${kind}` }, 400);
  const at = playedAt(puzzle, env);
  if (!at) return json({ error: "No such puzzle" }, 404);
  // The same limit as for results, counted separately
  if (env.RESULT_LIMIT && !(await env.RESULT_LIMIT.limit({ key: kind + " " + connection(request) })).success) {
    return json({ error: `Too many ${kind}s` }, 429);
  }
  await env.RESULTS.prepare(save).bind(puzzle, player, at).run();
  return json({ saved: true });
}

// Saving a game. The first result from a browser stands, so the first two only run when it has none yet,
// and the three run as one transaction. D1 bills by the row, so each puzzle keeps a running total:
// adding up every result again for every open player card would use up a busy day's allowance.
const SAVE = [
  `INSERT INTO totals (puzzle, players, solved, guesses, picks)
    SELECT ?1, 1, ?4, ?3 * ?4, (SELECT json_group_object(value, 1) FROM json_each(?5))
    WHERE NOT EXISTS (SELECT 1 FROM results WHERE puzzle = ?1 AND player = ?2)
    ON CONFLICT (puzzle) DO UPDATE SET
      players = players + 1, solved = solved + excluded.solved, guesses = guesses + excluded.guesses,
      picks = json_patch(picks, (SELECT json_group_object(value, 1 + COALESCE(json_extract(totals.picks, '$."' || value || '"'), 0))
        FROM json_each(?5)))`,
  // The pros it guessed, each once
  `INSERT OR IGNORE INTO picks (puzzle, player, pro) SELECT ?1, ?2, value FROM json_each(?3)
    WHERE NOT EXISTS (SELECT 1 FROM results WHERE puzzle = ?1 AND player = ?2)`,
  "INSERT OR IGNORE INTO results (puzzle, player, guesses, solved, finished) VALUES (?, ?, ?, ?, ?)",
];

export async function saveResult(db, { puzzle, player, guesses, solved, picks, at }) {
  const game = [puzzle, player, guesses, solved ? 1 : 0];
  const pros = JSON.stringify([...new Set(picks)]);
  const [total, guessed, result] = SAVE.map(sql => db.prepare(sql));
  await db.batch([total.bind(...game, pros), guessed.bind(puzzle, player, pros), result.bind(...game, at)]);
}

async function results(request, env, path) {
  if (!env.RESULTS) return json({ error: "No results here" }, 404);
  if (Object.hasOwn(EVENTS, path)) return event(request, env, EVENTS[path]);
  if (path === "/api/bullet-hell") return browserEvent(request, env, "bullet-hell");
  if (path === "/api/career-visit") return browserEvent(request, env, "career");
  if (path === "/api/play-another") return browserEvent(request, env, "play-another");
  if (path === "/api/ban" || path === "/api/ban/appeal") return banOf(request, env, path === "/api/ban/appeal");
  if (path === "/api/result") {
    if (request.method !== "POST") return json({ error: "Use POST" }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Not JSON" }, 400); }
    const { puzzle, player, guesses, solved, picks = [] } = body ?? {};
    if (!Number.isInteger(puzzle) || typeof player !== "string" || !PLAYER.test(player)
      || !Number.isInteger(guesses) || guesses < 1 || guesses > 100 || typeof solved !== "boolean"
      || !Array.isArray(picks) || picks.length > guesses || !picks.every(pick => typeof pick === "string" && PICK.test(pick))) {
      return json({ error: "Bad result" }, 400);
    }
    const at = playedAt(puzzle, env);
    if (!at) return json({ error: "No such puzzle" }, 404);
    // At most 10 a minute from one connection (wrangler.jsonc), so a script can't flood the totals.
    // The game sends a refused result again after a minute, or when the puzzle is next opened.
    if (env.RESULT_LIMIT && !(await env.RESULT_LIMIT.limit({ key: connection(request) })).success) {
      return json({ error: "Too many results" }, 429);
    }
    await saveResult(env.RESULTS, { puzzle, player, guesses, solved, picks, at });
    return json({ saved: true });
  }
  const id = path.match(/^\/api\/difficulty\/(\d+)$/)?.[1];
  if (!id) return json({ error: "Not found" }, 404);
  if (request.method !== "GET") return json({ error: "Use GET" }, 405);
  const row = await env.RESULTS.prepare("SELECT players, solved, guesses, picks FROM totals WHERE puzzle = ?")
    .bind(Number(id)).first() ?? { players: 0, solved: 0, guesses: 0, picks: "{}" };
  // A few seconds of caching keeps a busy day cheap; the card checks again every 10 seconds.
  const response = json({ players: row.players, solved: row.solved, guesses: row.guesses, picks: JSON.parse(row.picks) }, 200, "public, max-age=5");
  response.headers.set("Access-Control-Allow-Origin", "*"); // public totals; lets the local preview read them
  return response;
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/")) return results(request, env, path);
    if (path === "/puzzles.js") return releasedPuzzles(request, env);
    const [, name] = clipName(request.url);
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
