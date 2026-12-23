import { render, login } from "./analytics-view.mjs";

const cookie = "__Host-vctdle-analytics";
const lifetime = 4 * 60 * 60;
const bytes = new TextEncoder();

async function keyFor(secret) {
  const digest = await crypto.subtle.digest("SHA-256", bytes.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign","verify"]);
}

async function validSession(request, key, now) {
  const value = (request.headers.get("Cookie") || "").split(";").map(s => s.trim())
    .find(s => s.startsWith(cookie + "="))?.slice(cookie.length + 1);
  const match = /^(\d{10})\.([A-Za-z0-9+/]{43}=)$/.exec(value || "");
  if (!match || Number(match[1]) <= now || Number(match[1]) > now + lifetime) return false;
  const signature = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
  return crypto.subtle.verify("HMAC", key, signature, bytes.encode("analytics:" + match[1]));
}

async function submit(request, env, key, now, headers) {
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin ||
      request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded")
    return new Response("Access denied", { status: 403, headers });
  const body = new Uint8Array(4096);
  let length = 0;
  if (request.body) for await (const chunk of request.body) {
    if (length + chunk.length > body.length) return new Response("Form too large", { status: 413, headers });
    body.set(chunk, length);
    length += chunk.length;
  }
  const form = new URLSearchParams(new TextDecoder().decode(body.subarray(0, length)));
  const redirect = (value, age) => new Response(null, { status: 303, headers: {
    ...headers, Location: "/analytics",
    "Set-Cookie": cookie + "=" + value + "; Max-Age=" + age + "; Path=/; HttpOnly; Secure; SameSite=Strict"
  }});
  if (form.get("action") === "logout") return redirect("", 0);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!(await env.LOGIN_LIMIT.limit({ key: ip })).success)
    return new Response(login("Too many attempts. Try again in a minute."), {
      status: 429, headers: { ...headers, "Retry-After": "60" }
    });
  // Compare using the runtime's HMAC verification, without a string comparison.
  const password = form.get("password");
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const proof = await crypto.subtle.sign("HMAC", key, challenge);
  if (!password || !(await crypto.subtle.verify("HMAC", await keyFor(password), proof, challenge)))
    return new Response(login("Incorrect password. Try again."), { status: 401, headers });
  const expires = now + lifetime;
  const signature = await crypto.subtle.sign("HMAC", key, bytes.encode("analytics:" + expires));
  return redirect(expires + "." + btoa(String.fromCharCode(...new Uint8Array(signature))), lifetime);
}

const eastern = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" });
const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// D1 timestamps are UTC. Midnight in New York moves between 04:00 and 05:00 UTC.
function boundary(day) {
  const early = Date.parse(day + "T04:00:00Z");
  return stamp(eastern.format(early) === day ? early : early + 3600000);
}

const firstDay = "2026-12-21";
const cutoff = boundary(firstDay);
const activity = "SELECT player, started AS at FROM starts WHERE started >= ? UNION ALL SELECT player, finished FROM results WHERE finished >= ?";

// D1 stores UTC. New York switches on the second Sunday of March at 07:00 UTC
// and switches back on the first Sunday of November at 06:00 UTC.
const easternDay = time => `date(${time}, CASE
  WHEN ${time} >= datetime(${time}, 'start of year', '+2 months', '+7 days', 'weekday 0', '+7 hours')
   AND ${time} < datetime(${time}, 'start of year', '+10 months', 'weekday 0', '+6 hours')
  THEN '-4 hours' ELSE '-5 hours' END)`;

export async function report(db, now = Date.now()) {
  const today = eastern.format(now);
  const days = Array.from({ length: 31 }, (_, i) => stamp(Date.parse(today) + (i - 29) * 86400000).slice(0, 10));
  const bounds = days.map(boundary);
  const periods = days.slice(0, 30).map((_, i) => "(" + i + ", ?, ?)").join(",");
  const [totals, trend, games] = await db.batch([
    db.prepare(`WITH people AS (SELECT MIN(at) AS first, MAX(at) AS last FROM (${activity}) GROUP BY player),
      visits AS MATERIALIZED (SELECT last, ${easternDay("first")} < ${easternDay("last")} AS returned FROM people)
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE returned) AS totalReturning,
        COUNT(*) FILTER (WHERE last >= ?) AS monthly,
        COUNT(*) FILTER (WHERE last >= ? AND returned) AS monthlyReturning,
        COUNT(*) FILTER (WHERE last >= ?) AS weekly,
        COUNT(*) FILTER (WHERE last >= ? AND returned) AS weeklyReturning
      FROM visits`).bind(cutoff, cutoff, bounds[0], bounds[0], bounds[23], bounds[23]),
    db.prepare(`WITH days(i,lo,hi) AS (VALUES ${periods}),
      events AS (${activity}),
      firsts AS (SELECT player, MIN(at) AS first FROM events GROUP BY player),
      daily AS (SELECT DISTINCT i, player, first >= lo AS fresh FROM events JOIN firsts USING(player)
        JOIN days ON at >= lo AND at < hi)
      SELECT d.i, COUNT(d.player) AS active, SUM(d.fresh) AS fresh, COUNT(n.player) AS retained
      FROM daily d LEFT JOIN daily n ON n.player = d.player AND n.i = d.i + 1 AND d.fresh
      GROUP BY d.i`).bind(...bounds.slice(0,-1).flatMap((b,i) => [b, bounds[i+1]]), cutoff, cutoff),
    db.prepare(`WITH finishes AS (SELECT * FROM results WHERE finished >= ?),
      games AS (SELECT puzzle,player FROM starts WHERE started >= ? UNION SELECT puzzle,player FROM finishes)
      SELECT puzzle, COUNT(*) AS started, COUNT(finished) AS finished, COALESCE(SUM(solved),0) AS won,
      AVG(CASE WHEN solved THEN guesses END) AS average
      FROM games LEFT JOIN finishes USING(puzzle,player) GROUP BY puzzle`).bind(cutoff, cutoff)
  ]);
  const rows = days.slice(0,30).map(day => ({ day, active: 0, fresh: 0, retained: 0 }));
  for (const row of trend.results) Object.assign(rows[row.i], row);
  return { today, firstDay, totals: totals.results[0], rows: rows.filter(r => r.day >= firstDay), games: games.results };
}

export async function dashboard(request, env, schedule) {
  const headers = {
    "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' https://owcdn.net https://media.valorant-api.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    // no-referrer makes browsers send Origin: null on form POSTs, including sign-out.
    "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff"
  };
  if (new URL(request.url).protocol !== "https:")
    return new Response("Access denied", { status: 403, headers });
  try {
    if (!["GET","POST"].includes(request.method))
      return new Response("Method not allowed", { status: 405, headers: { ...headers, Allow: "GET, POST" } });
    const password = env.ANALYTICS_PASSWORD;
    if (typeof password !== "string" || password.trim().length < 20 || !env.LOGIN_LIMIT)
      return new Response("Analytics unavailable", { status: 503, headers });
    const key = await keyFor(password);
    const now = Math.floor(Date.now() / 1000);
    headers["Content-Type"] = "text/html; charset=utf-8";
    if (request.method === "POST") return await submit(request, env, key, now, headers);
    if (!(await validSession(request, key, now))) return new Response(login(), { headers });
    const data = await report(env.RESULTS);
    const all = [...schedule.puzzles].sort((a,b) => a.date.localeCompare(b.date));
    const puzzles = all.filter(p => p.date <= data.today);
    // Upcoming puzzles keep the archive numbers they will have, after the released ones.
    const upcoming = all.slice(puzzles.length).map((p,i) => ({ ...p, number: puzzles.length + i + 1 }));
    return new Response(render(data, puzzles, upcoming, schedule.photos ?? {}), { headers });
  } catch {
    return new Response("Analytics temporarily unavailable", { status: 503, headers });
  }
}
