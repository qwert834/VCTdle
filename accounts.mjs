// Optional accounts: signing in with Discord or Google, saved games on every device, and the leaderboard.
// The tables are in accounts.sql. Without a provider's two secrets that provider isn't offered, and without
// any the game hides accounts altogether.
import { connection, dayInNewYork, playedAt, saveResult, PLAYER, PICK } from "./worker.js";
import { careerSnapshot, tagOf } from "./analytics.mjs";
import { offensive } from "./names.mjs";
import "./rules.js";

const { mergeGames, normalize } = globalThis.VCTRules;

// We only ask who someone is, and only keep the id. A new account also starts with the Discord username as its public name.
// Not their email, picture or Google name.
export const PROVIDERS = {
  discord: {
    authorize: "https://discord.com/oauth2/authorize", token: "https://discord.com/api/oauth2/token",
    user: "https://discord.com/api/users/@me", scope: "identify", subject: user => user.id,
    username: user => user.username,
  },
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token",
    user: "https://openidconnect.googleapis.com/v1/userinfo", scope: "openid", subject: user => user.sub,
  },
};
const keysOf = (env, provider) => {
  const name = provider.toUpperCase();
  const id = env[name + "_CLIENT_ID"], secret = env[name + "_CLIENT_SECRET"];
  return id && secret ? { id, secret } : null;
};
const offered = env => Object.keys(PROVIDERS).filter(provider => keysOf(env, provider));

const SESSION = "__Host-vctdle-session", FLOW = "__Host-vctdle-signin";
const SESSION_AGE = 180 * 24 * 60 * 60, FLOW_AGE = 10 * 60;
const MAX_FLOWS = 3; // sign-ins one browser can have going at once, in different tabs
const MAX_BODY = 1024 * 1024;
const MAX_GUESSES = 1000;
// Each result takes three queries, and a request can only make so many. The rest follow on later visits.
const RESULTS_PER_SYNC = 8;

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const cookie = (name, value, age) => `${name}=${value}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request, name) => (request.headers.get("Cookie") || "").split(";").map(s => s.trim())
  .find(s => s.startsWith(name + "="))?.slice(name.length + 1);
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = (size = 32) => base64url(crypto.getRandomValues(new Uint8Array(size)));
const sha256 = async text => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
const randomPlayer = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
const seconds = () => Math.floor(Date.now() / 1000);

async function allowed(env, key) {
  return !env.ACCOUNT_LIMIT || (await env.ACCOUNT_LIMIT.limit({ key })).success;
}

async function readBody(request) {
  const bytes = new Uint8Array(MAX_BODY);
  let length = 0;
  const reader = request.body?.getReader();
  for (let part; reader && !(part = await reader.read()).done; length += part.value.length) {
    if (length + part.value.length > MAX_BODY) {
      reader.cancel().catch(() => {}); // not awaited: for a cloned request that never ends
      return null;
    }
    bytes.set(part.value, length);
  }
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    return body && typeof body === "object" ? body : null;
  } catch { return null; }
}

async function signedIn(request, db) {
  const token = readCookie(request, SESSION);
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  return db.prepare(`SELECT accounts.* FROM sessions JOIN accounts ON accounts.id = sessions.account
    WHERE sessions.id = ? AND sessions.expires > ?`).bind(await sha256(token), seconds()).first();
}

/* ---------- Signing in ---------- */

// The sign-ins this browser has started, newest first. Each tab has its own, so that they don't end each other's.
const flowsOf = request => (readCookie(request, FLOW) ?? "").split("~").filter(Boolean);
const flowCookie = flows => cookie(FLOW, flows.join("~"), flows.length ? FLOW_AGE : 0);

const back = (outcome, puzzle, cookies = []) => {
  const headers = new Headers({ Location: `/?account=${outcome}${puzzle ? "#" + puzzle : ""}`, "Cache-Control": "no-store" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 302, headers });
};

async function start(request, env, provider) {
  const url = new URL(request.url);
  const { authorize, scope } = PROVIDERS[provider];
  const puzzle = /^\d{1,6}$/.exec(url.searchParams.get("puzzle") ?? "")?.[0] ?? "";
  const mode = url.searchParams.has("link") ? "link" : "in";
  const state = random(), verifier = random();
  const to = new URL(authorize);
  to.search = new URLSearchParams({
    response_type: "code", client_id: keysOf(env, provider).id, scope, state,
    redirect_uri: `${url.origin}/api/auth/${provider}/callback`,
    code_challenge: await sha256(verifier), code_challenge_method: "S256",
  });
  return new Response(null, { status: 302, headers: {
    Location: to.href, "Cache-Control": "no-store",
    // Ties the answer to this browser, so nobody can sign someone else in to their own account.
    "Set-Cookie": flowCookie([[provider, mode, state, verifier, puzzle].join("."), ...flowsOf(request)].slice(0, MAX_FLOWS)),
  } });
}

// Who the provider says this is, and their username if we use it. The access token is used once, here, and never saved.
async function userOf(provider, { id, secret }, code, verifier, redirect) {
  const { token, user, subject, username } = PROVIDERS[provider];
  const signal = AbortSignal.timeout(10_000);
  const granted = await fetch(token, {
    method: "POST", signal, headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect, client_id: id, client_secret: secret,
    }),
  });
  if (!granted.ok) throw new Error(`${provider} token: HTTP ${granted.status}`);
  const { access_token } = await granted.json();
  const found = await fetch(user, { signal, headers: {
    Authorization: "Bearer " + access_token, "User-Agent": "VCTdle (https://vctdle.org, 1.0)",
  } });
  if (!found.ok) throw new Error(`${provider} user: HTTP ${found.status}`);
  const person = await found.json(), value = subject(person);
  if (typeof value !== "string" || !/^[\w-]{1,255}$/.test(value)) throw new Error(`${provider} user: no id`);
  return { subject: value, username: username?.(person) };
}

async function finish(request, env, provider) {
  const url = new URL(request.url), db = env.RESULTS;
  const flows = flowsOf(request), asked = url.searchParams.get("state");
  const flow = flows.find(flow => asked && flow.split(".")[2] === asked);
  if (!flow) return back("failed"); // another tab's sign-in can still finish
  const [from, mode, , verifier, puzzle] = flow.split(".");
  const done = (outcome, cookies = []) => back(outcome, /^\d{1,6}$/.test(puzzle) ? puzzle : "",
    [flowCookie(flows.filter(other => other !== flow)), ...cookies]);
  if (from !== provider) return done("failed");
  if (url.searchParams.get("error") === "access_denied") return done("cancelled");
  const code = url.searchParams.get("code");
  if (!code) return done("failed");
  let subject, username;
  try {
    ({ subject, username } = await userOf(provider, keysOf(env, provider), code, verifier, `${url.origin}/api/auth/${provider}/callback`));
  } catch (error) {
    console.error("Sign-in: " + error.message);
    return done("failed");
  }
  const accountOf = async () => (await db.prepare("SELECT account FROM identities WHERE provider = ? AND subject = ?")
    .bind(provider, subject).first())?.account;
  let account = await accountOf();

  if (mode === "link") {
    const mine = await signedIn(request, db);
    if (!mine) return done("failed");
    if (account && account !== mine.id) return done("taken");
    // The account may have been deleted meanwhile. Connected to nothing, this provider could never sign in again.
    await db.prepare("INSERT OR IGNORE INTO identities (provider, subject, account) SELECT ?, ?, id FROM accounts WHERE id = ?")
      .bind(provider, subject, mine.id).run();
    account = await accountOf();
    return done(account === mine.id ? "linked" : account ? "taken" : "failed");
  }

  if (!account) {
    const id = random(16);
    // If two tabs sign in for the first time at once, the first identity stands and the other account isn't made.
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO identities (provider, subject, account) VALUES (?, ?, ?)").bind(provider, subject, id),
      db.prepare("INSERT INTO accounts (id, player, board) SELECT ?1, ?2, 1 WHERE EXISTS (SELECT 1 FROM identities WHERE account = ?1)")
        .bind(id, randomPlayer()),
      // Stays without a name if someone already has this one.
      db.prepare("UPDATE OR IGNORE accounts SET name = ? WHERE id = ?").bind(nameFrom(username), id),
    ]);
    account = await accountOf();
  }
  const token = random(), old = readCookie(request, SESSION);
  await db.batch([
    // The new cookie replaces this browser's old one, whichever account that was for, so its session ends too.
    db.prepare("DELETE FROM sessions WHERE expires <= ? OR id = ?").bind(seconds(), old ? await sha256(old) : ""),
    db.prepare("INSERT INTO sessions (id, account, expires) VALUES (?, ?, ?)").bind(await sha256(token), account, seconds() + SESSION_AGE),
  ]);
  return done("in", [cookie(SESSION, token, SESSION_AGE)]);
}

async function signOut(request, db) {
  const token = readCookie(request, SESSION);
  if (token) await db.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256(token)).run();
  return json({ signedIn: false }, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
}

// Ends every session of the account, on every device, including the one asking.
async function signOutEverywhere(account, db) {
  await db.prepare("DELETE FROM sessions WHERE account = ?").bind(account.id).run();
  return json({ signedIn: false }, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
}

/* ---------- The account ---------- */

async function describe(account, env) {
  const { results } = await env.RESULTS.prepare("SELECT provider FROM identities WHERE account = ? ORDER BY provider").bind(account.id).all();
  return {
    providers: offered(env), signedIn: true, id: account.id, name: account.name, board: account.board === 1,
    removed: account.board === -1, linked: results.map(row => row.provider),
    picture: account.picture ?? null, banner: account.banner ?? null,
  };
}

const NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N}]|[ ._-](?=[\p{L}\p{N}])){1,18}[\p{L}\p{N}]$/u;
const RESERVED = /vctdle|riot ?games|^admin|^(anonymous|moderator|valorant|isotopichero|mylifeisamovie)$/i;
// Riot as a word of its own, or in front of a job there, so Patriot and Chariot are fine
const RIOT = /(?<!\p{L})r[i1l][o0]t(?!\p{L})|(?<!\p{L})r[i1l][o0]t(?:games|support|staff|employee|admin|mod|dev|official)/iu;
const reserved = name => RESERVED.test(name) || RIOT.test(name.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 "));

// Why a name can't be used, if it can't
const nameProblem = name => !NAME.test(name) ? "Use 3 to 20 letters or numbers. Single spaces, dots, dashes and underscores can go in between."
  : reserved(name) ? "That name is reserved. Pick another one."
  : offensive(name) ? "That name isn't allowed. Pick another one." : null;

// A Discord username made to fit our rules: it can be longer, start or end with a dot or underscore, or have several in
// a row. Null if it still can't be used, and then they pick a name themselves.
function nameFrom(username) {
  if (typeof username !== "string") return null;
  const name = username.normalize("NFKC").replace(/([ ._-])[ ._-]+/g, "$1").replace(/^[ ._-]/, "").slice(0, 20).replace(/[ ._-]$/, "");
  return nameProblem(name) || reserved(username) || offensive(username) ? null : name; // cutting it can't hide a bad word
}

// The agent and map someone picked. The page looks them up in intel.js and ignores any it doesn't know.
const ART = /^[a-z][a-z/ ]{1,19}$/i;

async function update(account, body, env) {
  const { name, board = account.board === 1, picture = account.picture ?? null, banner = account.banner ?? null } = body;
  if ([picture, banner].some(art => art !== null && !(typeof art === "string" && ART.test(art)))) return json({ error: "Bad request" }, 400);
  if (typeof board !== "boolean") return json({ error: "Bad request" }, 400);
  if (board && account.board === -1) return json({ error: "Your name was removed from the leaderboard. Contact us if you think that's a mistake." }, 403);
  let clean = account.name;
  if (name === null) clean = null; // taken away: listed as Anonymous
  else if (name !== undefined) {
    clean = typeof name === "string" ? name.normalize("NFKC").trim() : "";
    const error = nameProblem(clean);
    if (error) return json({ error }, 400);
  }
  try {
    await env.RESULTS.prepare("UPDATE accounts SET name = ?, board = CASE board WHEN -1 THEN -1 ELSE ? END, picture = ?, banner = ? WHERE id = ?")
      .bind(clean, Number(board), picture, banner, account.id).run();
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) return json({ error: "Someone already has that name." }, 409);
    throw error;
  }
  forgetLeaderboard(); // so that they see their own change
  return json(await describe({ ...account, name: clean, picture, banner, board: account.board === -1 ? -1 : Number(board) }, env));
}

// Finished games stay in the totals, like any browser's, but nothing connects them to a person any more. If we removed
// the player from the leaderboard, their results stay off it. player is the id of games that were kept separate in this
// browser. They stay there together with the account's, so their results join the account's first.
async function remove(account, { player }, { RESULTS: db, SCHEDULE }) {
  const id = PLAYER.test(player ?? "") ? await claim(account, player, db, SCHEDULE.puzzles) : account.player;
  await db.batch([
    db.prepare("INSERT OR REPLACE INTO left_out (player, why) SELECT player, 'removed' FROM accounts WHERE id = ? AND board = -1").bind(account.id),
    ...["account_games", "sessions", "identities"].map(table => db.prepare(`DELETE FROM ${table} WHERE account = ?`).bind(account.id)),
    db.prepare("DELETE FROM accounts WHERE id = ?").bind(account.id),
  ]);
  forgetLeaderboard();
  return json({ deleted: true, player: id }, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
}

// Whether the account that a browser's games belong to is still there. If it isn't, the browser has to keep them.
// Only that account's own browsers know its id, which is random.
async function exists({ id }, db) {
  if (typeof id !== "string") return json({ error: "Bad request" }, 400);
  return json({ exists: !!await db.prepare("SELECT 1 AS found FROM accounts WHERE id = ?").bind(id).first() });
}

/* ---------- Saved games ---------- */

const answerKey = ({ player }) => player.id != null ? "vlr:" + player.id : normalize(player.name);

// Rebuilds a game from the browser with only the fields we know. Whether it was solved is worked out here from
// the guesses, never taken from the browser. Returns null for anything that isn't a game.
export function checkGame(game, puzzle) {
  if (!game || !Array.isArray(game.guesses) || game.guesses.length > MAX_GUESSES) return null;
  const guesses = [];
  for (const guess of game.guesses) {
    if (guess === null) { guesses.push(null); continue; }
    if (typeof guess?.key !== "string" || !PICK.test(guess.key) || typeof guess.name !== "string" || guess.name.length > 80) return null;
    guesses.push({ key: guess.key, name: guess.name });
  }
  const key = answerKey(puzzle), name = normalize(puzzle.player.name);
  const at = guesses.findIndex(guess => guess && (guess.key === key || !guess.key.startsWith("vlr:") && normalize(guess.name) === name));
  if (at >= 0 && at < guesses.length - 1) return null; // nobody can guess on after the answer
  const solved = at >= 0;
  if (!solved && (game.finished === "Solved" || game.dailyResult === "won")) return null;
  if (!guesses.length && game.finished !== "Gave up") return null;
  return {
    guesses, ...(solved ? { finished: "Solved" } : game.finished === "Gave up" && { finished: "Gave up" }),
    ...(["won", "lost"].includes(game.dailyResult) && { dailyResult: game.dailyResult }),
  };
}

// A browser's results from before it signed in become the account's. Knowing a browser's random id is the proof
// that it's yours: the standings only show a hash. If both finished a puzzle, the account's own result stands, unless only
// the browser's was on release day. mergeGames() picks the same one, so Career shows the result that counts.
async function claim(account, player, db, puzzles) {
  if (player === account.player) return player;
  const owner = await db.prepare("SELECT id FROM accounts WHERE player = ?").bind(player).first();
  if (owner) return owner.id === account.id ? player : account.player; // another tab may have joined it just now
  const ids = JSON.stringify(puzzles.map(p => p.id));
  // Someone we removed from the leaderboard stays off it when they come back with a new account.
  const stayRemoved = db.prepare(`UPDATE accounts SET board = -1, name = NULL WHERE id = ?
    AND EXISTS (SELECT 1 FROM left_out WHERE player = ? AND why = 'removed')`).bind(account.id, player);
  if (!account.claimed) {
    // A new account simply takes over the browser's id, so its rank carries straight on. One that has been played on
    // keeps its own id, or its results would be left behind, and the browser's are moved to it below. So does one that
    // is signed in somewhere else: that page still sends results under the account's id.
    const played = ["results", "starts"].map(table => `NOT EXISTS (SELECT 1 FROM ${table} WHERE player = accounts.player
      AND puzzle IN (SELECT value FROM json_each(?3)))`).join(" AND ");
    const taken = await db.prepare(`UPDATE OR IGNORE accounts SET player = ?1, claimed = 1 WHERE id = ?2 AND claimed = 0 AND ${played}
      AND (SELECT COUNT(*) FROM sessions WHERE account = ?2) < 2 RETURNING player`)
      .bind(player, account.id, ids).first();
    if (taken) {
      // From here on the account itself says whether this player is left out.
      await db.batch([stayRemoved, db.prepare("DELETE FROM left_out WHERE player = ?").bind(player)]);
      forgetLeaderboard(); // so that their name shows at once
      return taken.player;
    }
    account = await db.prepare("SELECT * FROM accounts WHERE id = ?").bind(account.id).first();
    if (account.player === player) return player;
  }
  const mine = "player = ?2 AND puzzle IN (SELECT value FROM json_each(?3))";
  const both = (await db.prepare(`SELECT puzzle, ours.finished AS ours, theirs.finished AS theirs
    FROM results AS theirs JOIN results AS ours USING (puzzle) WHERE theirs.player = ? AND ours.player = ?`).bind(player, account.player).all()).results;
  const dates = new Map(puzzles.map(p => [p.id, p.date]));
  const onDay = (puzzle, at) => dayInNewYork(Date.parse(at.replace(" ", "T") + "Z")) === dates.get(puzzle);
  const swapped = JSON.stringify(both.filter(row => onDay(row.puzzle, row.theirs) && !onDay(row.puzzle, row.ours)).map(row => row.puzzle));
  const swap = swapped === "[]" ? [] : ["results", "picks"].flatMap(table =>
    [[account.player, "swapping"], [player, account.player], ["swapping", player]].map(([from, to]) =>
      db.prepare(`UPDATE ${table} SET player = ? WHERE player = ? AND puzzle IN (SELECT value FROM json_each(?))`).bind(to, from, swapped)));
  await db.batch([...swap, ...[
    `UPDATE OR IGNORE picks SET player = ?1 WHERE ${mine}
      AND NOT EXISTS (SELECT 1 FROM results WHERE results.puzzle = picks.puzzle AND results.player = ?1)`,
    `UPDATE OR IGNORE results SET player = ?1 WHERE ${mine}`,
    `UPDATE OR IGNORE starts SET player = ?1 WHERE ${mine}`,
    `UPDATE OR IGNORE shares SET player = ?1 WHERE ${mine}`,
  ].map(sql => db.prepare(sql).bind(account.player, player, ids))]);
  // Leaving a browser out of the standings by hand still counts after it joins an account. A ban doesn't follow by itself,
  // because the browser may be someone else's: we get to review the account instead. Being cleared does follow.
  const tag = await tagOf(account.player);
  await db.batch([
    ["INSERT OR IGNORE INTO career_exclusions (player) SELECT ? FROM career_exclusions WHERE player = ?", account.player, player],
    [`INSERT INTO bans (player, tag, banned, lifted) SELECT ?, ?, banned, 1 FROM bans WHERE player = ? AND lifted = 1
      ON CONFLICT (player) DO UPDATE SET lifted = 1`, account.player, tag, player],
    ["INSERT OR IGNORE INTO ban_reviews (player, tag, found) SELECT ?, ?, datetime('now') FROM bans WHERE player = ? AND lifted = 0", account.player, tag, player],
  ].map(([sql, ...values]) => db.prepare(sql).bind(...values)));
  // Results for puzzles that both had finished are still under the browser's id. They stay in the totals, but don't
  // hold a second place.
  await db.batch([stayRemoved, db.prepare("INSERT OR REPLACE INTO left_out (player, why) VALUES (?, 'joined')").bind(player)]);
  forgetLeaderboard();
  return account.player;
}

const readGames = async (account, db) => new Map((await db.prepare("SELECT puzzle, game FROM account_games WHERE account = ?")
  .bind(account.id).all()).results.map(row => [row.puzzle, row.game]));

// Finished games that never reached the results, for example because the browser was offline.
// They count toward the same kind of limit as results the game sends, so a script can't flood the totals this way. The
// rest follow the next time the account syncs. They all get the same time, which tells the standings that it isn't
// when they were played.
async function recordResults(player, games, env, from) {
  const finished = [...games].filter(([, game]) => game.finished && game.guesses.length && game.guesses.length <= 100);
  if (!finished.length) return;
  const { results } = await env.RESULTS.prepare("SELECT puzzle FROM results WHERE player = ? AND puzzle IN (SELECT value FROM json_each(?))")
    .bind(player, JSON.stringify(finished.map(([puzzle]) => puzzle))).all();
  const known = new Set(results.map(row => row.puzzle));
  const now = Date.now();
  for (const [puzzle, game] of finished.filter(([id]) => !known.has(id)).slice(0, RESULTS_PER_SYNC)) {
    const at = playedAt(puzzle, env, now);
    if (!at) continue;
    if (env.RESULT_LIMIT && !(await env.RESULT_LIMIT.limit({ key: "sync " + from })).success) return;
    await saveResult(env.RESULTS, { puzzle, player, guesses: game.guesses.length, solved: game.finished === "Solved",
      picks: game.guesses.filter(Boolean).map(guess => guess.key), at });
  }
}

// Saves the games a browser sends, and answers with what the account has for them. all asks for every game.
async function sync(account, body, env, from) {
  const { games = [], player, all = false } = body, db = env.RESULTS, { puzzles } = env.SCHEDULE;
  if (!Array.isArray(games) || games.length > puzzles.length || player !== undefined && !PLAYER.test(player)) return json({ error: "Bad games" }, 400);
  const id = player ? await claim(account, player, db, puzzles) : account.player;
  const byId = new Map(puzzles.map(p => [p.id, p]));
  let stored, sent;
  // Another device may save the same puzzle between reading and writing. Then its save is still there, this one isn't
  // written, and both are compared again.
  for (let tries = 1; ; tries++) {
    const texts = await readGames(account, db), changed = [];
    stored = new Map([...texts].map(([puzzle, text]) => [puzzle, JSON.parse(text)]));
    sent = new Set();
    for (const entry of games) {
      const puzzle = byId.get(entry?.puzzle);
      const game = puzzle && checkGame(entry.game, puzzle);
      if (!game) continue; // The rest still count. The browser keeps its own copy of this one.
      const before = stored.get(puzzle.id), merged = mergeGames(before, game);
      sent.add(puzzle.id);
      if (merged === before) continue;
      stored.set(puzzle.id, merged);
      changed.push(puzzle.id);
    }
    if (!changed.length) break;
    const { results } = await db.prepare(`INSERT INTO account_games (account, puzzle, game)
      SELECT ?1, json_extract(value, '$.puzzle'), json_extract(value, '$.game') FROM json_each(?2)
      WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?1)
        AND (SELECT game FROM account_games WHERE account = ?1 AND puzzle = json_extract(value, '$.puzzle')) IS json_extract(value, '$.before')
      ON CONFLICT (account, puzzle) DO UPDATE SET game = excluded.game RETURNING puzzle`)
      .bind(account.id, JSON.stringify(changed.map(id => ({ puzzle: id, game: stored.get(id), before: texts.get(id) ?? null })))).all();
    if (results.length === changed.length) break;
    if (tries === 4) throw new Error("Games kept changing, or the account was deleted"); // the browser tries again later
  }
  const answer = [...stored].filter(([puzzle]) => all || sent.has(puzzle));
  await recordResults(id, answer, env, from);
  return json({ player: id, games: answer.map(([puzzle, game]) => ({ puzzle, game })) });
}

// An account's results only come from someone signed in to it, and have to match the puzzle's answer. Returns a
// response to refuse a result, or nothing to let it through. Guests' results are not affected.
export async function refuseResult(request, env) {
  if (request.method !== "POST" || !offered(env).length) return;
  const body = await readBody(request.clone());
  if (!body) return json({ error: "Bad result" }, 400); // also when it's too big to check
  if (typeof body.player !== "string" || !PLAYER.test(body.player)) return; // worker.js answers these
  const owner = await env.RESULTS.prepare("SELECT id FROM accounts WHERE player = ?").bind(body.player).first();
  if (!owner) return;
  if ((await signedIn(request, env.RESULTS))?.id !== owner.id) return json({ error: "Sign in again" }, 403);
  const puzzle = env.SCHEDULE.puzzles.find(p => p.id === body.puzzle);
  if (puzzle && Array.isArray(body.picks) && body.picks.includes(answerKey(puzzle)) !== body.solved) return json({ error: "Bad result" }, 400);
}

/* ---------- The leaderboard ---------- */

const RADIANT = 9;
const BOARD_AGE = 30_000;
// Everyone gets the same list, so each running copy of the Worker keeps it for a while instead of reading the
// database for every visitor. Only finished lists are kept: Workers can't share a request that's still going.
let kept;
export const forgetLeaderboard = () => { kept = undefined; };

// Every Radiant player, 500 at most, in Career's order. Scores refresh with Career, about every 15 minutes, and names within
// BOARD_AGE. Guests and players who hide theirs have no name, picture or banner here: the page calls them Anonymous.
async function standings(env) {
  if (kept && Date.now() < kept.until) return kept;
  let { data } = await careerSnapshot(env.RESULTS, env.SCHEDULE.puzzles, Date.now());
  // If we removed someone since, everyone below moves up now, so that Career gives them the same place as this list.
  const removed = await env.RESULTS.prepare("SELECT 1 AS found FROM accounts WHERE board = -1 AND player IN (SELECT value FROM json_each(?)) LIMIT 1")
    .bind(JSON.stringify(data.radiant.map(([player]) => player))).first();
  if (removed) ({ data } = await careerSnapshot(env.RESULTS, env.SCHEDULE.puzzles, Date.now(), true));
  const { results } = await env.RESULTS.prepare(`SELECT id, player, board, CASE board WHEN 1 THEN name END AS name,
    CASE WHEN board = 1 AND name IS NOT NULL THEN picture END AS picture,
    CASE WHEN board = 1 AND name IS NOT NULL THEN banner END AS banner
    FROM accounts WHERE player IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(data.radiant.map(([player]) => player))).all();
  const owners = new Map(results.map(row => [row.player, row]));
  const listed = data.radiant.map(([player, played]) => ({ played, player, owner: owners.get(player) }))
    .filter(({ owner }) => !(owner?.board < 0)) // removed by us just now
    .map(({ owner, ...row }) => ({ ...row, id: owner?.id ?? null, name: owner?.name ?? null, picture: owner?.picture ?? null, banner: owner?.banner ?? null }));
  const players = listed.map(({ name, picture, banner, played }, i) => ({ name, picture, banner, place: i + 1, level: RADIANT, played }));
  kept = { until: Date.now() + BOARD_AGE, listed, players };
  return kept;
}

// you is the place on this list of whoever is asking, which only they are told. A guest asks with their browser's
// random id in a header.
async function leaderboard(request, env) {
  if (request.method !== "GET") return json({ error: "Use GET" }, 405);
  if (!await allowed(env, "board " + connection(request))) return json({ error: "Too many requests. Try again in a minute." }, 429);
  const [{ listed, players }, mine] = await Promise.all([standings(env), signedIn(request, env.RESULTS)]);
  const player = request.headers.get("X-VCTdle-Player") ?? "";
  const you = mine?.board < 0 ? 0 : listed.findIndex(row => mine ? row.id === mine.id : !row.id && row.player === player) + 1;
  return json({ total: listed.length, players, ...(you && { you }) });
}

/* ---------- Routes ---------- */

export const isAccountPath = path => path === "/api/leaderboard" || path === "/api/account"
  || path.startsWith("/api/account/") || path.startsWith("/api/auth/");

export async function accounts(request, env) {
  const url = new URL(request.url), path = url.pathname, db = env.RESULTS;
  if (!offered(env).length) return path === "/api/account" && request.method === "GET"
    ? json({ providers: [], signedIn: false }) : json({ error: "Not found" }, 404);
  try {
    if (path === "/api/leaderboard") return await leaderboard(request, env);

    const [, provider, callback] = path.match(/^\/api\/auth\/(discord|google)(\/callback)?$/) ?? [];
    if (provider) {
      if (request.method !== "GET") return json({ error: "Use GET" }, 405);
      if (!keysOf(env, provider)) return json({ error: "Not found" }, 404);
      if (!await allowed(env, "auth " + connection(request))) return back("busy");
      return callback ? await finish(request, env, provider) : await start(request, env, provider);
    }

    if (path === "/api/account" && request.method === "GET") {
      const account = await signedIn(request, db);
      return json(account ? await describe(account, env) : { providers: offered(env), signedIn: false });
    }
    if (!["/api/account", "/api/account/sync", "/api/account/exists", "/api/account/delete", "/api/auth/logout", "/api/auth/logout-all"].includes(path)) return json({ error: "Not found" }, 404);
    if (request.method !== "POST") return json({ error: "Use POST" }, 405);
    // The cookie is SameSite=Lax too, but only our own pages may change anything.
    if (request.headers.get("Origin") !== url.origin) return json({ error: "Access denied" }, 403);
    if (path === "/api/auth/logout") return await signOut(request, db);
    const account = await signedIn(request, db);
    if (!account) return json({ error: "Sign in again" }, 401);
    // Before the limit, so that someone with a stolen session can't use it up to stay signed in
    if (path === "/api/auth/logout-all") return await signOutEverywhere(account, db);
    if (!await allowed(env, "account " + account.id)) return json({ error: "Too many requests. Try again in a minute." }, 429);
    const body = await readBody(request);
    if (!body) return json({ error: "Bad request" }, 400);
    // The page says whose games it shows. Another tab may have signed in to a different account since, and one person's
    // games must not end up with the other's.
    if (body.account !== undefined && body.account !== account.id) return json({ error: "Another account signed in. Reload the page." }, 412);
    if (path === "/api/account/delete") return await remove(account, body, env);
    if (path === "/api/account/exists") return await exists(body, db);
    return path === "/api/account/sync" ? await sync(account, body, env, connection(request)) : await update(account, body, env);
  } catch (error) {
    console.error("Accounts: " + error.message);
    return path.endsWith("/callback") ? back("failed") : json({ error: "Accounts are unavailable. Try again later." }, 503);
  }
}
