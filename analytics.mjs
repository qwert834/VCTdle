import { editorData, saveOrder } from "./ordering.mjs";
import { connection, releaseDay } from "./worker.js";
import { render, login } from "./analytics-view.mjs";
import "./rules.js";

const { isRadiant } = globalThis.VCTRules;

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
  if (["lifted","kept"].includes(form.get("action"))) {
    if (!(await validSession(request, key, now))) return new Response("Access denied", { status: 403, headers });
    await decide(env.RESULTS, form.get("ban") ?? "", form.get("action"));
    return new Response(null, { status: 303, headers: { ...headers, Location: "/analytics#appeals" } });
  }
  if (["ban","clear"].includes(form.get("action"))) {
    if (!(await validSession(request, key, now))) return new Response("Access denied", { status: 403, headers });
    await review(env.RESULTS, form.get("player") ?? "", form.get("action"));
    return new Response(null, { status: 303, headers: { ...headers, Location: "/analytics#reviews" } });
  }
  if (!(await env.LOGIN_LIMIT.limit({ key: connection(request) || "unknown" })).success)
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
export function boundary(day) {
  const early = Date.parse(day + "T04:00:00Z");
  return stamp(eastern.format(early) === day ? early : early + 3600000);
}

const firstDay = "2026-12-21";

// Slot 1 holds the private report. Slot 2 caches aggregate career standings.
const RANK_INTERVAL = 15 * 60_000;
const MAX_COMPLETION_BONUS = 0.75;
const SCORING = "placements-9-" + MAX_COMPLETION_BONUS;

// Someone who already knows the answers gets even the hard puzzles on the first guess, seconds apart. A puzzle is
// hard when under a tenth of players solve it first try. All of these must hold, so a good player keeps their
// rank: most of at least five hard puzzles first try, a run too unlikely to be luck, and a short usual gap in
// seconds between at least five finishes.
const SUSPECT = { hard: 0.1, least: 5, share: 0.65, chance: 1 / 5_000, gap: 40 };
function suspicious(games, rates) {
  // An account saves games that were finished earlier, such as offline, together and with the time they arrived. That
  // says nothing about how fast they were played, so finishes in the same second don't count for the gaps.
  const saved = {};
  for (const [, , at] of games) saved[at] = (saved[at] ?? 0) + 1;
  const times = games.map(game => game[2]).filter(at => saved[at] === 1).sort((a, b) => a - b);
  if (times.length < SUSPECT.least) return false;
  const gaps = times.slice(1).map((at, i) => at - times[i]).sort((a, b) => a - b);
  const middle = (gaps[(gaps.length - 1) >> 1] + gaps[gaps.length >> 1]) / 2;
  if (middle > SUSPECT.gap) return false;
  // odds[n] is the chance of n first-guess solves, from how often everyone gets each puzzle first try. Adding the
  // hardest puzzles first and keeping the least likely run means missing easy ones is no cover.
  let odds = [1], solved = 0, least = 1;
  for (const [puzzle, first] of games.sort((a, b) => rates[a[0]] - rates[b[0]])) {
    const rate = rates[puzzle];
    odds = Array.from({ length: odds.length + 1 }, (_, n) => (odds[n] ?? 0) * (1 - rate) + (odds[n - 1] ?? 0) * rate);
    solved += first;
    least = Math.min(least, odds.slice(solved).reduce((sum, chance) => sum + chance, 0));
  }
  return least <= SUSPECT.chance;
}

// A code for a player that doesn't give away their id. Without a salt it never changes, and it's their ban ID. The public
// standings use a new salt each time, so nobody can follow a player from one to the next, for example after they turn on
// Anonymous. A browser finds itself with the salt and its own id. Matches playerTag() in game.js.
export async function tagOf(player, salt = "") {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + player)));
  return [...hash.subarray(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Best score, then most puzzles finished on release day, then whoever got there first
const inOrder = (a, b) => a.score - b.score || b.daily - a.daily || a.reached - b.reached || (a.player < b.player ? -1 : 1);

// Splits off everyone who shouldn't count in other people's ranks. Someone suspicious is left out, in out, and that is
// worked out again each time, so they can come back. The check never bans anyone by itself: if they would be Radiant
// among the players who count, they are put up for review in Analytics, where we decide. Banned players are never in
// out, which is public: they are only told that they lost Radiant, not that they stopped counting. lifted is 1 for
// someone we cleared or whose ban we took back, who isn't checked again. gone has everyone we removed from the
// leaderboard and every browser that joined an account. They don't count either, and aren't in out.
async function screen(db, rows, rates, released, now, salt, gone) {
  const ranked = [], left = [], caught = [];
  for (const row of rows.sort(inOrder)) {
    if (row.banned || gone.has(row.player)) continue;
    row.radiant = isRadiant(ranked.length, row.played, row.daily, released);
    if (row.excluded) left.push(row);
    else if (!row.lifted && row.games && suspicious(JSON.parse(row.games), rates)) {
      left.push(row);
      if (row.radiant) caught.push(row);
    } else ranked.push(row);
  }
  if (caught.length) {
    const found = await Promise.all(caught.map(async ({ player }) => ({ player, tag: await tagOf(player) })));
    try {
      await db.prepare(`INSERT OR IGNORE INTO ban_reviews (player, tag, found)
        SELECT json_extract(value, '$.player'), json_extract(value, '$.tag'), ? FROM json_each(?)`).bind(stamp(now), JSON.stringify(found)).run();
    } catch (error) { console.error("Ban reviews: " + error.message); } // they are left out either way
  }
  return { ranked, caught: caught.map(row => row.player), out: await Promise.all(left.map(row => tagOf(row.player, salt))) };
}

// Counts per score, and the Radiant players in order. The browser finds itself by its tag.
async function placements(ranked, salt) {
  const groups = [];
  for (const row of ranked) {
    if (groups.at(-1)?.score === row.score) groups.at(-1).players++;
    else groups.push({ score: row.score, players: 1 });
  }
  const top = await Promise.all(ranked.filter(row => row.radiant).map(async ({ score, daily, player }) =>
    [score, daily, await tagOf(player, salt)]));
  return { groups, top };
}

// Players who are never ranked: removed from the leaderboard by us, or a browser whose results moved to an account.
async function unranked(db) {
  try {
    const { results } = await db.prepare("SELECT player FROM accounts WHERE board = -1 UNION SELECT player FROM left_out").all();
    return new Set(results.map(row => row.player));
  } catch (error) {
    if (/no such table/i.test(String(error?.message))) return new Set(); // Career works before accounts.sql has been run
    throw error;
  }
}

// refresh works them out again before they are due.
export async function careerSnapshot(db, puzzles, now, refresh = false) {
  const today = eastern.format(now);
  const saved = await db.prepare("SELECT made, report FROM saved_report WHERE id = 2").first();
  let data = saved && JSON.parse(saved.report);
  let expires = (saved?.made ?? 0) + RANK_INTERVAL;
  if (refresh || data?.scoring !== SCORING || data.today !== today || now >= expires) {
    const dates = puzzles.filter(p => p.date <= today).map(({ id, date }) => ({ id, date }));
    // Use the same denominator for every player, including puzzles with no results yet.
    const bonusPerGame = dates.length ? MAX_COMPLETION_BONUS / dates.length : 0;
    const [distribution] = await db.batch([db.prepare(`WITH plays AS MATERIALIZED (
        SELECT puzzle, player, guesses, solved, unixepoch(finished) AS at, solved = 1 AND guesses = 1 AS first,
          ${easternDay("finished")} = json_extract(value, '$.date') AS daily
        FROM json_each(?1) JOIN results ON puzzle = json_extract(value, '$.id')
        WHERE ${easternDay("finished")} >= json_extract(value, '$.date')
      ), means AS (
        SELECT puzzle, AVG(guesses) FILTER (WHERE solved = 1) AS mean, (SUM(first) + 1.0) / (COUNT(*) + 2) AS rate
        FROM plays GROUP BY puzzle
      )
      SELECT puzzle, mean, rate, NULL AS player, NULL AS score, NULL AS daily, NULL AS reached, NULL AS played, NULL AS games, NULL AS excluded, NULL AS banned, NULL AS lifted FROM means
      UNION ALL
      SELECT NULL, NULL, NULL, player, ROUND(AVG(CASE WHEN solved = 1 THEN guesses - mean
          ELSE MAX(5, COALESCE(guesses - mean, 5)) END) - ?2 * COUNT(*), 8), SUM(daily), MAX(at), COUNT(*),
        CASE WHEN SUM(rate < ?3) >= ?4 AND SUM(first AND rate < ?3) >= ?5 * SUM(rate < ?3) THEN json_group_array(json_array(puzzle, first, at)) END,
        player IN (SELECT player FROM career_exclusions),
        player IN (SELECT player FROM bans WHERE lifted = 0),
        player IN (SELECT player FROM bans WHERE lifted = 1)
      FROM plays JOIN means USING (puzzle)
      GROUP BY player HAVING COUNT(*) >= 5`).bind(JSON.stringify(dates), bonusPerGame,
        SUSPECT.hard, SUSPECT.least, SUSPECT.share)]);
    const means = {}, rates = {};
    for (const row of distribution.results) {
      if (row.puzzle !== null) [means[row.puzzle], rates[row.puzzle]] = [row.mean, row.rate];
    }
    const rows = distribution.results.filter(row => row.puzzle === null);
    const salt = crypto.randomUUID();
    const { ranked, caught, out } = await screen(db, rows, rates, dates.length, now, salt, await unranked(db));
    const { groups, top } = await placements(ranked, salt);
    // For the leaderboard: each player in top, and their puzzles finished. Whose account that is gets looked up when the
    // list is made, so a new name doesn't wait for new standings. This stays on the server: the ids are secret.
    const radiant = ranked.filter(row => row.radiant).map(row => [row.player, row.played]);
    data = { scoring: SCORING, today, salt, means, groups, top, out, bonusPerGame, released: dates.length, radiant, caught };
    expires = now + RANK_INTERVAL;
    await db.prepare("INSERT OR REPLACE INTO saved_report (id, made, report) VALUES (2, ?, ?)").bind(now, JSON.stringify(data)).run();
  }
  return { data, expires };
}

export async function careerRanks(request, db, puzzles, now = Date.now()) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const { data, expires } = await careerSnapshot(db, puzzles, now);
  const ttl = eastern.format(expires) === data.today ? Math.floor((expires - now) / 1000) : 0;
  return Response.json({ salt: data.salt, means: data.means, groups: data.groups, top: data.top, out: data.out, bonusPerGame: data.bonusPerGame, released: data.released }, { headers: {
    "Cache-Control": "public, max-age=" + ttl,
    "Access-Control-Allow-Origin": "*",
  } });
}

const cutoff = boundary(firstDay);
const activity = "SELECT player, started AS at FROM starts WHERE started >= ? UNION ALL SELECT player, finished FROM results WHERE finished >= ?";

// D1 stores UTC. New York switches on the second Sunday of March at 07:00 UTC
// and switches back on the first Sunday of November at 06:00 UTC.
const easternDay = time => `date(${time}, CASE
  WHEN ${time} >= datetime(${time}, 'start of year', '+2 months', '+7 days', 'weekday 0', '+7 hours')
   AND ${time} < datetime(${time}, 'start of year', '+10 months', 'weekday 0', '+6 hours')
  THEN '-4 hours' ELSE '-5 hours' END)`;

export async function report(db, now = Date.now(), puzzles = []) {
  const today = eastern.format(now);
  const days = Array.from({ length: 30 }, (_, i) => stamp(Date.parse(today) + (i - 29) * 86400000).slice(0, 10));
  const [visits, games] = await db.batch([
    // For each day: who was active, who was new, how many of those came back the next day, who was
    // new exactly a week before, and who hasn't been seen since. Reads each start and result once, because D1 bills by the row.
    // Keep UTC hours distinct through the fall clock change. Both charts share the same scan.
    db.prepare(`WITH hours AS MATERIALIZED (
        SELECT DISTINCT player, unixepoch(at) / 3600 AS hour, ${easternDay("at")} AS day FROM (${activity})
      ), counts AS (SELECT day, hour, COUNT(*) AS users FROM hours GROUP BY day, hour),
      hourly AS (SELECT day, json_group_object(hour, users) AS buckets FROM counts GROUP BY day),
      visits AS (SELECT DISTINCT player, day FROM hours),
      seen AS (SELECT day, MIN(day) OVER mine AS first, MAX(day) OVER mine AS last, LEAD(day) OVER (mine ORDER BY day) AS next,
          LAG(day) OVER (mine ORDER BY day) AS previous
        FROM visits WINDOW mine AS (PARTITION BY player)),
      daily AS (SELECT day, COUNT(*) AS active, SUM(day = first) AS fresh,
        COUNT(*) FILTER (WHERE day = first AND next = date(day, '+1 day')) AS retained,
        COUNT(*) FILTER (WHERE first = date(day, '-7 days')) AS weekLater,
        COUNT(*) FILTER (WHERE previous IS NULL OR substr(previous, 1, 7) < substr(day, 1, 7)) AS monthFresh,
        SUM(day = last) AS latest, SUM(day = last AND first < last) AS latestReturning
      FROM seen GROUP BY day)
      SELECT daily.*, buckets FROM daily JOIN hourly USING(day)`).bind(cutoff, cutoff),
    // Puzzle performance covers the full archive, independent of the audience reporting window.
    db.prepare(`WITH games AS (SELECT puzzle,player FROM starts UNION SELECT puzzle,player FROM results)
      SELECT puzzle, COUNT(*) AS started, COUNT(finished) AS finished, COALESCE(SUM(solved),0) AS won,
      AVG(CASE WHEN solved THEN guesses END) AS average
      FROM games LEFT JOIN results USING(puzzle,player) GROUP BY puzzle`)
  ]);
  // Games played: a player counts once for every puzzle, on the day they started it, or finished it if the first guess won.
  // Looking up the start of each result reads far fewer rows than grouping both tables.
  const [{ results: played }] = await db.batch([db.prepare(`WITH games AS (
      SELECT started AS at FROM starts WHERE started >= ?
      UNION ALL SELECT finished FROM results WHERE finished >= ? AND NOT EXISTS (
        SELECT 1 FROM starts WHERE starts.puzzle = results.puzzle AND starts.player = results.player)
    ) SELECT ${easternDay("at")} AS day, COUNT(*) AS games FROM games GROUP BY day`).bind(cutoff, cutoff)]);
  const gamesOn = new Map(played.map(r => [r.day, r.games]));
  const gamesFrom = start => [...gamesOn].reduce((sum, [day, n]) => day >= start ? sum + n : sum, 0);
  const monthly = {};
  for (const { day, monthFresh } of visits.results) monthly[day.slice(0, 7)] = (monthly[day.slice(0, 7)] ?? 0) + monthFresh;
  const months = Object.keys(monthly).sort().map(month => ({ month, players: monthly[month],
    games: [...gamesOn].reduce((sum, [day, n]) => day.startsWith(month) ? sum + n : sum, 0) }));
  const plays = { today: gamesOn.get(today) ?? 0, weekly: gamesFrom(days[23]), monthly: gamesFrom(days[0]), total: gamesFrom("") };
  // Streaks that are still going, by length. As in rules.js, a day counts when its puzzle was solved on that day,
  // and losing today's puzzle ends the streak.
  // Consecutive days minus their row numbers give the same date, which tells the streaks of a player apart.
  const yesterday = stamp(Date.parse(today) - 86400000).slice(0, 10);
  const dates = JSON.stringify(puzzles.filter(p => p.date <= today).map(({ id, date }) => ({ id, date })));
  // A daily start still counts if the player never finishes or finishes later in the archive.
  const [{ results: distribution }] = await db.batch([db.prepare(`WITH schedule AS (
      SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.date') AS day FROM json_each(?)
    ), played AS (
      SELECT player, puzzle FROM schedule JOIN starts ON puzzle = id WHERE ${easternDay("started")} = day
      UNION
      SELECT player, puzzle FROM schedule JOIN results ON puzzle = id WHERE ${easternDay("finished")} = day
    ), per_player AS (SELECT COUNT(*) AS games FROM played GROUP BY player)
    SELECT games, COUNT(*) AS players FROM per_player GROUP BY games ORDER BY games`).bind(dates)]);
  const dailyGames = Array(distribution.at(-1)?.games ?? 0).fill(0);
  for (const { games, players } of distribution) dailyGames[games - 1] = players;
  const [{ results: streaks }] = await db.batch([db.prepare(`WITH dailies AS (
      SELECT DISTINCT player, solved, json_extract(value, '$.date') AS day
      FROM json_each(?) JOIN results ON puzzle = json_extract(value, '$.id')
      WHERE ${easternDay("finished")} = json_extract(value, '$.date')),
    runs AS (SELECT player, day, julianday(day) - ROW_NUMBER() OVER (PARTITION BY player ORDER BY day) AS run FROM dailies WHERE solved = 1),
    streaks AS (SELECT player, COUNT(*) AS length, MAX(day) AS last FROM runs GROUP BY player, run)
    SELECT length, COUNT(*) AS players FROM streaks WHERE last >= ?
      AND player NOT IN (SELECT player FROM dailies WHERE day = ? AND solved = 0) GROUP BY length`).bind(dates, yesterday, today)]);
  // Each on its own, so that the report still works before its table exists
  const optional = async (query, ...values) => {
    try { return (await db.batch([values.length ? db.prepare(query).bind(...values) : db.prepare(query)]))[0].results; }
    catch { return null; } // results.sql hasn't been run since the table was added
  };
  const shares = await optional("SELECT puzzle, COUNT(*) AS shared FROM shares GROUP BY puzzle");
  // One row per active browser, including those that never opened Career.
  const career = (await optional(`WITH tracking AS (SELECT since FROM analytics_since WHERE metric = 'career'),
    players AS (SELECT player FROM starts WHERE started >= (SELECT since FROM tracking)
      UNION SELECT player FROM results WHERE finished >= (SELECT since FROM tracking))
    SELECT (SELECT since FROM tracking) AS since, COUNT(DISTINCT players.player) AS active,
      COUNT(DISTINCT career_visits.player) AS visited, COUNT(*) FILTER (WHERE source = 'header') AS header,
      COUNT(*) FILTER (WHERE source = 'card') AS card, COUNT(*) FILTER (WHERE source = 'result') AS result
    FROM players LEFT JOIN career_visits USING(player)`))?.[0] ?? null;
  // Who opened a shared link, how many of them had never played before, and how many of those then played
  const arrivals = (await optional(`SELECT COUNT(*) AS opened, COUNT(*) FILTER (WHERE first IS NULL OR first >= arrived) AS fresh,
      COUNT(*) FILTER (WHERE first >= arrived) AS played
    FROM arrivals LEFT JOIN (SELECT player, MIN(at) AS first FROM
      (SELECT player, started AS at FROM starts UNION ALL SELECT player, finished FROM results) GROUP BY player) USING (player)`))?.[0] ?? null;
  // Who played Wingman's bullet hell: today, in the last 7 days and ever, and the first day anyone was counted
  const bulletHell = (await optional(`SELECT COUNT(DISTINCT player) AS total, COUNT(DISTINCT player) FILTER (WHERE day >= ?) AS weekly,
      COUNT(DISTINCT player) FILTER (WHERE day = ?) AS today, MIN(day) AS since FROM bullet_hell`, days[23], today))?.[0] ?? null;
  // Accounts that still exist, by the Eastern day they were made
  const accounts = (await optional(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE created >= ?) AS weekly,
      COUNT(*) FILTER (WHERE created >= ?) AS today FROM accounts`, boundary(days[23]), boundary(today)))?.[0] ?? null;
  // Everyone is counted once, on the last day they played.
  const since = (day, column) => visits.results.reduce((sum, row) => row.day >= day ? sum + row[column] : sum, 0);
  const totals = {
    total: since("", "latest"), totalReturning: since("", "latestReturning"),
    monthly: since(days[0], "latest"), monthlyReturning: since(days[0], "latestReturning"),
    weekly: since(days[23], "latest"), weeklyReturning: since(days[23], "latestReturning")
  };
  const rows = days.filter(day => day >= firstDay).map(day => {
    const { active = 0, fresh = 0, retained = 0 } = visits.results.find(row => row.day === day) ?? {};
    // Of the new players of this day, how many played a week later, or null until that day is over
    const later = stamp(Date.parse(day) + 7 * 86400000).slice(0, 10);
    const week = later < today ? visits.results.find(row => row.day === later)?.weekLater ?? 0 : null;
    return { day, active, fresh, retained, week, games: gamesOn.get(day) ?? 0 };
  });
  // New players in each week since the first day, a Monday. The last week is the one still going.
  const weekOf = day => Math.floor((Date.parse(day) - Date.parse(firstDay)) / (7 * 86400000));
  const weeks = Array.from({ length: Math.max(0, weekOf(today) + 1) }, (_, i) => ({
    day: stamp(Date.parse(firstDay) + i * 7 * 86400000).slice(0, 10), fresh: 0
  }));
  for (const { day, fresh } of visits.results) if (weeks[weekOf(day)]) weeks[weekOf(day)].fresh += fresh;
  const hourly = Object.fromEntries(visits.results.map(r => [r.day, JSON.parse(r.buckets)]));
  return { today, firstDay, hourly, asOf: now, totals, plays, months, rows, weeks, dailyGames, games: games.results, shares, streaks, arrivals, bulletHell, career, accounts };
}

export function hourlyActivity({ today, firstDay, hourly, asOf }, selected) {
  const day = selected >= firstDay && selected <= today && /^\d{4}-\d\d-\d\d$/.test(selected)
    && Number.isFinite(Date.parse(selected)) && stamp(Date.parse(selected)).startsWith(selected) ? selected : today;
  const tomorrow = stamp(Date.parse(day) + 86400000).slice(0, 10);
  const midnight = date => Date.parse(boundary(date).replace(" ", "T") + "Z") / 3600000;
  const start = midnight(day), length = midnight(tomorrow) - start;
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric",
    timeZoneName: length === 25 ? "short" : undefined });
  const hours = Array.from({ length }, (_, i) => {
    const hour = start + i, ms = hour * 3600000;
    return { label: clock.format(ms), users: ms > asOf ? null : hourly[day]?.[hour] ?? 0 };
  });
  return { day, hours };
}

// Where visits came from in the last 7 days, from the Cloudflare Web Analytics that index.html already loads.
// A visit is a page view that came from another site or was opened directly. Null when Cloudflare can't be asked.
const VISITS = `query ($account: String!, $host: String!, $since: Time!) { viewer { accounts(filter: {accountTag: $account}) {
  sites: rumPageloadEventsAdaptiveGroups(limit: 1000, filter: {requestHost: $host, datetime_geq: $since}, orderBy: [sum_visits_DESC]) {
    sum { visits } dimensions { name: refererHost } }
  countries: rumPageloadEventsAdaptiveGroups(limit: 300, filter: {requestHost: $host, datetime_geq: $since}, orderBy: [sum_visits_DESC]) {
    sum { visits } dimensions { name: countryName } }
} } }`;
export async function visitSources({ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_ANALYTICS_TOKEN: token }, now = Date.now()) {
  if (!account || !token) return null;
  try {
    const week = stamp(Date.parse(eastern.format(now)) - 6 * 86400000).slice(0, 10);
    const since = boundary(week).replace(" ", "T") + "Z";
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ query: VISITS, variables: { account, host: "vctdle.org", since } })
    });
    const { data, errors } = await response.json();
    if (!response.ok || errors?.length) throw new Error(errors?.[0]?.message ?? "HTTP " + response.status);
    const { sites, countries } = data.viewer.accounts[0];
    const list = groups => groups.map(g => ({ name: g.dimensions.name, visits: g.sum.visits })).filter(g => g.visits);
    return { sites: list(sites), countries: list(countries) };
  } catch (error) {
    console.error("Visit sources: " + error.message);
    return null; // the rest of the dashboard still works
  }
}

// The report counts everyone again, so for a minute refreshing shows the saved copy.
const KEEP = 60_000;
export async function savedReport(db, now = Date.now(), puzzles = [], env = {}) {
  const saved = await db.prepare("SELECT made, report FROM saved_report WHERE id = 1").first();
  if (saved && now >= saved.made && now - saved.made < KEEP) {
    const data = JSON.parse(saved.report);
    if (data.today === eastern.format(now) && data.hourly && data.months) return data;
  }
  const [data, sources, standings] = await Promise.all([
    report(db, now, puzzles), visitSources(env, now), careerSnapshot(db, puzzles, now).catch(() => null)
  ]);
  data.rankedPlayers = standings?.data.groups.reduce((sum, group) => sum + group.players, 0) ?? null;
  data.sources = sources;
  await db.prepare("INSERT OR REPLACE INTO saved_report (id, made, report) VALUES (1, ?, ?)").bind(now, JSON.stringify(data)).run();
  return data;
}

// Everyone who is Radiant in the latest standings, or would be if the check hadn't caught them. Only they can be banned.
async function radiants(db) {
  const saved = await db.prepare("SELECT report FROM saved_report WHERE id = 2").first();
  const { radiant = [], caught = [] } = saved ? JSON.parse(saved.report) : {};
  return JSON.stringify([...radiant.map(([player]) => player), ...caught]);
}

// Decides about someone the check caught at Radiant. Either answer can be changed later. An answered appeal is
// changed under Ban appeals instead.
async function review(db, tag, action) {
  const lifted = Number(action === "clear");
  await db.batch([db.prepare(`INSERT INTO bans (player, tag, banned, lifted) SELECT player, tag, ?1, ?2 FROM ban_reviews
      WHERE tag = ?3 AND (?2 = 1 OR player IN (SELECT value FROM json_each(?4)))
    ON CONFLICT (player) DO UPDATE SET banned = CASE WHEN lifted = 1 AND excluded.lifted = 0 THEN excluded.banned ELSE banned END, lifted = excluded.lifted
      WHERE NOT EXISTS (SELECT 1 FROM ban_appeals WHERE tag = bans.tag AND decision IS NOT NULL)`)
    .bind(stamp(Date.now()), lifted, tag, await radiants(db)),
    // That also answers an appeal that is still waiting.
    db.prepare("UPDATE ban_appeals SET decision = 'lifted' WHERE tag = ? AND decision IS NULL AND ? = 1").bind(tag, lifted)]);
}

// The players the check caught, undecided first, with how they did. Someone who isn't Radiant any more is only listed if
// we decided about them, and radiant says whether they can be banned. Null before the table exists.
async function banReviews(db) {
  try {
    const { results } = await db.prepare(`SELECT ban_reviews.player, ban_reviews.tag, found,
        CASE bans.lifted WHEN 0 THEN 'ban' WHEN 1 THEN 'clear' END AS decision,
        ban_reviews.player IN (SELECT value FROM json_each(?)) AS radiant
      FROM ban_reviews LEFT JOIN bans USING (player) LEFT JOIN ban_appeals ON ban_appeals.tag = bans.tag
      WHERE ban_appeals.decision IS NULL AND EXISTS (SELECT 1 FROM results WHERE results.player = ban_reviews.player)
        AND (radiant OR bans.player IS NOT NULL)
      ORDER BY bans.lifted IS NOT NULL, found DESC LIMIT 200`).bind(await radiants(db)).all();
    return await withResults(db, results);
  } catch { return null; }
}

// Adds how many puzzles each player finished, and their name, in place of their secret id.
async function withResults(db, rows) {
  if (!rows.length) return [];
  const players = JSON.stringify(rows.map(row => row.player));
  const games = (await db.prepare(`SELECT player, COUNT(*) AS finished, SUM(solved = 1 AND guesses = 1) AS first FROM results
    WHERE player IN (SELECT value FROM json_each(?)) GROUP BY player`).bind(players).all()).results;
  let names = [];
  try { names = (await db.prepare("SELECT player, name FROM accounts WHERE player IN (SELECT value FROM json_each(?))").bind(players).all()).results; }
  catch { /* accounts.sql hasn't been run */ }
  return rows.map(({ player, ...row }) => ({ finished: 0, first: 0, ...games.find(g => g.player === player),
    name: names.find(n => n.player === player)?.name ?? null, ...row, player: undefined }));
}

// Answers an appeal. Either answer can be changed later, but only a Radiant player can be banned again.
async function decide(db, tag, decision) {
  if (decision === "kept" && await db.prepare("SELECT 1 AS found FROM bans WHERE tag = ? AND lifted = 1 AND player NOT IN (SELECT value FROM json_each(?))")
    .bind(tag, await radiants(db)).first()) return;
  await db.batch([
    db.prepare("UPDATE bans SET lifted = ? WHERE tag = ? AND EXISTS (SELECT 1 FROM ban_appeals WHERE tag = bans.tag)").bind(Number(decision === "lifted"), tag),
    db.prepare("UPDATE ban_appeals SET decision = ? WHERE tag = ?").bind(decision, tag),
  ]);
}

// Appeals for the dashboard, unanswered first, with how the player did. Null before the table exists.
async function banAppeals(db) {
  try {
    const { results } = await db.prepare(`SELECT tag, message, sent, decision, banned, player,
        player IN (SELECT value FROM json_each(?)) AS radiant FROM ban_appeals JOIN bans USING (tag)
      ORDER BY decision IS NOT NULL, sent DESC LIMIT 200`).bind(await radiants(db)).all();
    return await withResults(db, results);
  } catch { return null; }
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
    if (typeof password !== "string" || !password.trim() || !env.LOGIN_LIMIT)
      return new Response("Analytics unavailable", { status: 503, headers });
    const key = await keyFor(password);
    const now = Math.floor(Date.now() / 1000);
    headers["Content-Type"] = "text/html; charset=utf-8";
    const saving = request.method === "POST" && request.headers.get("Content-Type") === "application/json";
    if (request.method === "POST" && !saving) return await submit(request, env, key, now, headers);
    const denied = () => new Response("Access denied", { status:403, headers });
    if (!(await validSession(request, key, now))) return saving ? denied() : new Response(login(), { headers });
    if (saving && request.headers.get("Origin") !== new URL(request.url).origin) return denied();
    if (saving) {
      if (!(await env.LOGIN_LIMIT.limit({ key:"order:" + (connection(request) || "unknown") })).success)
        return new Response("Try again in a minute", { status:429, headers });
      return await saveOrder(request, env.RESULTS, schedule, "analytics", releaseDay(), boundary);
    }
    schedule = await editorData(env.RESULTS, schedule, releaseDay());
    const data = await savedReport(env.RESULTS, Date.now(), schedule.puzzles, env);
    data.appeals = await banAppeals(env.RESULTS); // not kept with the report, so an answer shows at once
    data.reviews = await banReviews(env.RESULTS);
    data.activity = hourlyActivity(data, new URL(request.url).searchParams.get("day"));
    const nonce = crypto.randomUUID();
    headers["Content-Security-Policy"] += `; script-src 'nonce-${nonce}'; connect-src 'self'`;
    data.activity.nonce = nonce;
    data.editor = schedule.editor;
    const all = [...schedule.puzzles].sort((a,b) => a.date.localeCompare(b.date));
    const puzzles = all.filter(p => p.date <= data.today);
    // Upcoming puzzles keep the archive numbers they will have, after the released ones.
    const upcoming = all.slice(puzzles.length).map((p,i) => ({ ...p, number: puzzles.length + i + 1 }));
    return new Response(render(data, puzzles, upcoming, schedule.photos ?? {}), { headers });
  } catch {
    return new Response("Analytics temporarily unavailable", { status: 503, headers });
  }
}
