import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { accounts, checkGame, forgetLeaderboard, isAccountPath, refuseResult } from "../accounts.mjs";
import { careerRanks } from "../analytics.mjs";
import worker from "../worker.js";

const { mergeGames } = globalThis.VCTRules;
const origin = "https://vctdle.org";
const puzzles = [5, 4, 3, 2, 1].map(id => ({ id, date: "2026-12-0" + id, player: { id: String(100 + id), name: "pro" + id } }));
const win = (id, misses = 0) => ({ guesses: [...Array(misses).fill(null), { key: "vlr:" + (100 + id), name: "pro" + id }], finished: "Solved" });
const wrong = n => ({ guesses: Array(n).fill({ key: "vlr:1", name: "other" }) });
const browser = letter => letter.repeat(24);

function fixture(t, extra = {}) {
  forgetLeaderboard(); // the last test's
  const sql = new DatabaseSync(":memory:");
  for (const file of ["results.sql", "schedule.sql", "accounts.sql"]) sql.exec(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
  const statement = (query, args = []) => ({
    bind: (...values) => statement(query, values),
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    run: async () => ({ meta: sql.prepare(query).run(...args) }),
    now: () => ({ results: sql.prepare(query).all(...args) }),
  });
  const db = {
    prepare: query => statement(query),
    batch: async list => {
      sql.exec("BEGIN");
      try { const answers = list.map(item => item.now()); sql.exec("COMMIT"); return answers; }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
  const env = { RESULTS: db, SCHEDULE: { firstDay: "2026-12-01", puzzles }, DISCORD_CLIENT_ID: "d-id", DISCORD_CLIENT_SECRET: "d-secret",
    GOOGLE_CLIENT_ID: "g-id", GOOGLE_CLIENT_SECRET: "g-secret", ...extra };
  const calls = [], usernames = {}; // usernames on Discord, by id
  // The code stands for the user who agreed.
  t.mock.method(globalThis, "fetch", async (url, { body, headers } = {}) => {
    calls.push({ url: String(url), body, headers });
    if (String(url).endsWith("/token")) return Response.json({ access_token: body.get("code") });
    const id = headers.Authorization.slice(7);
    if (id === "broken") return new Response("", { status: 500 });
    return Response.json(String(url).includes("discord") ? { id, username: usernames[id], global_name: "secretname", email: "x@example.test" } : { sub: id, name: "secretname" });
  });
  return { sql, env, calls, usernames };
}

// Radiant needs 5 finishes on release day, and the leaderboard only lists Radiant players.
const onReleaseDay = (sql, player = "%") => sql.prepare("UPDATE results SET finished = '2026-12-0' || puzzle || ' 18:00:00' WHERE player LIKE ?").run(player);

// A browser that keeps cookies
function visitor(env) {
  const jar = new Map();
  const send = async (path, options = {}) => {
    const response = await accounts(new Request(origin + path, { ...options, headers: {
      Cookie: [...jar].map(pair => pair.join("=")).join("; "), ...options.headers } }), env);
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/Max-Age=0/.test(line)) jar.delete(name); else jar.set(name, value);
    }
    return response;
  };
  const post = (path, body, headers = { Origin: origin }) => send(path, { method: "POST", body: JSON.stringify(body), headers });
  const signIn = async (provider, user, query = "") => {
    const start = await send(`/api/auth/${provider}${query}`);
    const state = new URL(start.headers.get("Location")).searchParams.get("state");
    return (await send(`/api/auth/${provider}/callback?code=${user}&state=${state}`)).headers.get("Location");
  };
  return { jar, send, post, signIn, sync: async body => (await post("/api/account/sync", body)).json(), me: async () => (await send("/api/account")).json() };
}

test("accounts stay hidden until a provider has both its secrets", async t => {
  const { env } = fixture(t, { DISCORD_CLIENT_SECRET: undefined, GOOGLE_CLIENT_ID: undefined });
  const { me, send } = visitor(env);
  assert.deepEqual(await me(), { providers: [], signedIn: false });
  for (const path of ["/api/auth/discord", "/api/leaderboard", "/api/account/sync"]) assert.equal((await send(path)).status, 404);
  env.DISCORD_CLIENT_SECRET = "x";
  assert.deepEqual((await me()).providers, ["discord"]);
  assert.equal((await send("/api/auth/google")).status, 404);
});

test("signing in uses state and PKCE, doesn't keep the display name or email, and works again later", async t => {
  const { env, sql, calls } = fixture(t);
  const a = visitor(env);
  const start = await a.send("/api/auth/discord?puzzle=3");
  const to = new URL(start.headers.get("Location"));
  assert.equal(to.origin + to.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(to.searchParams.get("scope"), "identify");
  assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(to.searchParams.get("redirect_uri"), origin + "/api/auth/discord/callback");
  assert.match(start.headers.get("Set-Cookie"), /^__Host-.*HttpOnly; Secure; SameSite=Lax$/);
  const end = await a.send("/api/auth/discord/callback?code=42&state=" + to.searchParams.get("state"));
  assert.equal(end.headers.get("Location"), "/?account=in#3");
  const sent = calls[0].body;
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(sent.get("code_verifier")))).toString("base64url");
  assert.equal(hash, to.searchParams.get("code_challenge"));
  const { id, ...account } = await a.me();
  assert.deepEqual(account, { providers: ["discord", "google"], signedIn: true, name: null, board: true, removed: false, linked: ["discord"], picture: null, banner: null });

  const token = a.jar.get("__Host-vctdle-session");
  const everything = JSON.stringify(["accounts", "identities", "sessions"].map(table => sql.prepare("SELECT * FROM " + table).all()));
  for (const secret of [token, "secretname", "example.test"]) assert.ok(!everything.includes(secret));
  const b = visitor(env);
  await b.signIn("discord", "42");
  assert.equal((await b.me()).id, id);
  await b.signIn("google", "42"); // the same id at another provider is someone else
  assert.notEqual((await b.me()).id, id);
});

test("an account made with Discord starts with the username, which its owner can change or remove", async t => {
  const { env, usernames } = fixture(t);
  const made = async (id, username, provider = "discord") => {
    if (username) usernames[id] = username;
    const who = visitor(env);
    await who.signIn(provider, id);
    return { who, name: (await who.me()).name };
  };
  const { who, name } = await made("1", "tenz_fan.22");
  assert.equal(name, "tenz_fan.22");
  assert.equal((await who.me()).board, true);
  // Signing in again keeps what they chose, whatever Discord says now.
  await who.post("/api/account", { name: "My pick" });
  usernames[1] = "renamed";
  await who.signIn("discord", "1");
  assert.equal((await who.me()).name, "My pick");
  await who.post("/api/account", { name: null });
  await who.signIn("discord", "1");
  assert.equal((await who.me()).name, null);
  assert.equal((await made("2", "__dot.and___line_")).name, "__dot.and___line_");
  assert.equal((await made("3", "abcdefghijklmnopqrs_tuvwxyz")).name, "abcdefghijklmnopqrs_"); // cut to 20
  for (const [id, username] of [["7", "__"], ["8", "vctdle"]]) assert.equal((await made(id, username)).name, username);
  // Without a usable one, they can still sign in and pick a name.
  for (const [id, bad] of [["4", "__sh1t__"], ["5", "f.u.c.k.you"], ["6", "abcdefghijklmnopq_fuck"]]) {
    assert.equal((await made(id, bad)).name, null, bad);
  }
  assert.equal((await made("9", "__dot.and___line_")).name, "__dot.and___line_"); // even if someone else has it
  // Google's name isn't used, and connecting Discord later doesn't add one.
  const google = await made("10", "from_discord", "google");
  assert.equal(google.name, null);
  await google.who.signIn("discord", "10", "?link");
  assert.deepEqual((({ name, linked }) => [name, linked])(await google.who.me()), [null, ["discord", "google"]]);
});

test("forged, cancelled, failed and mixed-up callbacks sign nobody in", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env), b = visitor(env);
  const state = async (who, provider) => new URL((await who.send("/api/auth/" + provider)).headers.get("Location")).searchParams.get("state");
  const theirs = await state(a, "discord");
  await state(b, "discord");
  const outcome = async (who, path) => (await who.send(path)).headers.get("Location");
  assert.equal(await outcome(b, "/api/auth/discord/callback?code=1&state=" + theirs), "/?account=failed");
  assert.equal(await outcome(visitor(env), "/api/auth/discord/callback?code=1&state=" + theirs), "/?account=failed");
  assert.equal(await outcome(a, "/api/auth/google/callback?code=1&state=" + theirs), "/?account=failed");
  assert.equal(await outcome(a, "/api/auth/discord/callback?code=1&state=" + theirs), "/?account=failed"); // the state was used up
  assert.equal(await outcome(a, `/api/auth/discord/callback?error=access_denied&state=${await state(a, "discord")}`), "/?account=cancelled");
  assert.equal(await a.signIn("discord", "broken"), "/?account=failed");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM accounts").get().n, 0);
});

test("a second provider can be connected, but never taken from another account", async t => {
  const { env } = fixture(t);
  const a = visitor(env), b = visitor(env);
  await a.signIn("discord", "1");
  assert.equal(await a.signIn("google", "g1", "?link"), "/?account=linked");
  assert.deepEqual((await a.me()).linked, ["discord", "google"]);
  await b.signIn("google", "g1");
  assert.equal((await b.me()).id, (await a.me()).id);
  const c = visitor(env);
  await c.signIn("discord", "2");
  assert.equal(await c.signIn("google", "g1", "?link"), "/?account=taken");
  assert.equal(await visitor(env).signIn("google", "g9", "?link"), "/?account=failed"); // signed out
});

test("sign-ins started in several tabs can each finish", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env), flow = "__Host-vctdle-signin";
  const start = async (provider, query = "") => new URL((await a.send(`/api/auth/${provider}${query}`)).headers.get("Location")).searchParams.get("state");
  const finish = async (provider, user, state) => (await a.send(`/api/auth/${provider}/callback?code=${user}&state=${state}`)).headers.get("Location");
  const first = await start("discord", "?puzzle=2"), second = await start("google");
  assert.equal(await finish("discord", "1", "forged"), "/?account=failed"); // and doesn't end the others
  assert.equal(await finish("discord", "1", first), "/?account=in#2");
  assert.equal(await finish("discord", "1", first), "/?account=failed"); // each works once
  assert.equal(await finish("google", "g1", second), "/?account=in");
  assert.equal(a.jar.has(flow), false);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
  const oldest = await start("discord");
  for (let i = 0; i < 3; i++) await start("discord");
  assert.equal(a.jar.get(flow).split("~").length, 3); // the cookie can't keep growing
  assert.equal(await finish("discord", "1", oldest), "/?account=failed");
});

test("signing in to another account ends this browser's old session and no other", async t => {
  const { env } = fixture(t);
  const a = visitor(env), phone = visitor(env), copy = visitor(env);
  await a.signIn("discord", "1");
  await phone.signIn("discord", "1");
  copy.jar.set("__Host-vctdle-session", a.jar.get("__Host-vctdle-session"));
  await a.signIn("discord", "2");
  assert.equal((await copy.me()).signedIn, false);
  assert.equal((await phone.me()).signedIn, true);
  assert.equal((await a.me()).signedIn, true);
});

test("a provider connected while the account is being deleted can still sign in", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  const prepare = env.RESULTS.prepare;
  env.RESULTS.prepare = query => {
    if (/INSERT OR IGNORE INTO identities/.test(query)) sql.exec("DELETE FROM identities; DELETE FROM sessions; DELETE FROM accounts");
    return prepare(query);
  };
  assert.equal(await a.signIn("google", "g1", "?link"), "/?account=failed");
  env.RESULTS.prepare = prepare;
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM identities").get().n, 0);
  await a.signIn("google", "g1");
  assert.equal((await a.me()).signedIn, true);
});

test("two tabs that add the same browser to an account at once keep its rank and results", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  const answers = await Promise.all([1, 2, 3].map(() => a.sync({ player: browser("a"), games: [{ puzzle: 1, game: win(1) }] })));
  assert.deepEqual(answers.map(answer => answer.player), Array(3).fill(browser("a")));
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM results").get().n, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM left_out").get().n, 0);
});

test("changes need a session and our own origin, sessions expire, and signing out ends them", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env);
  assert.equal((await a.post("/api/account/sync", {})).status, 401);
  await a.signIn("discord", "1");
  for (const path of ["/api/account", "/api/account/sync", "/api/account/exists", "/api/account/delete", "/api/auth/logout", "/api/auth/logout-all"]) {
    for (const headers of [{}, { Origin: "https://evil.test" }, { Origin: "null" }]) assert.equal((await a.post(path, {}, headers)).status, 403);
    if (path !== "/api/account") assert.equal((await a.send(path)).status, 405);
  }
  const copy = visitor(env);
  copy.jar.set("__Host-vctdle-session", a.jar.get("__Host-vctdle-session"));
  assert.equal((await copy.me()).signedIn, true);
  await a.post("/api/auth/logout", {});
  assert.equal((await copy.me()).signedIn, false);
  await a.signIn("discord", "1");
  sql.exec("UPDATE sessions SET expires = 1");
  assert.equal((await a.me()).signedIn, false);
  await a.signIn("discord", "1");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1); // the expired one is cleaned up
  env.ACCOUNT_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await a.post("/api/account/sync", {})).status, 429);
  assert.equal((await a.send("/api/auth/discord")).headers.get("Location"), "/?account=busy");
});

test("signing out everywhere ends every session of that account and no other", async t => {
  const { env, sql } = fixture(t);
  const laptop = visitor(env), phone = visitor(env), thief = visitor(env), other = visitor(env);
  assert.equal((await laptop.post("/api/auth/logout-all", {})).status, 401);
  await laptop.signIn("discord", "1");
  await phone.signIn("discord", "1");
  await other.signIn("discord", "2");
  await laptop.sync({ games: [{ puzzle: 1, game: win(1) }] });
  thief.jar.set("__Host-vctdle-session", phone.jar.get("__Host-vctdle-session"));
  await laptop.post("/api/auth/logout", {}); // signing out normally leaves the other devices alone
  assert.equal((await thief.me()).signedIn, true);
  await laptop.signIn("discord", "1");
  env.ACCOUNT_LIMIT = { limit: async () => ({ success: false }) }; // a thief can't block it with too many requests
  assert.equal((await laptop.post("/api/auth/logout-all", {})).status, 200);
  delete env.ACCOUNT_LIMIT;
  assert.equal(laptop.jar.has("__Host-vctdle-session"), false);
  for (const who of [laptop, phone, thief]) assert.equal((await who.me()).signedIn, false);
  assert.equal((await thief.post("/api/account/sync", {})).status, 401);
  assert.equal((await other.me()).signedIn, true);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
  await laptop.signIn("discord", "1"); // the games are still there
  assert.equal((await laptop.sync({ all: true })).games.length, 1);
});

test("games are the same on every device, and the one further along wins", async t => {
  const { env } = fixture(t);
  const pc = visitor(env), phone = visitor(env);
  await pc.signIn("discord", "1");
  const first = await pc.sync({ player: browser("a"), all: true, games: [{ puzzle: 1, game: win(1, 2) }, { puzzle: 2, game: wrong(3) }] });
  assert.equal(first.player, browser("a")); // the new account takes over this browser's id
  await phone.signIn("discord", "1");
  const second = await phone.sync({ player: browser("b"), all: true, games: [{ puzzle: 1, game: wrong(9) }, { puzzle: 2, game: wrong(1) }, { puzzle: 3, game: win(3) }] });
  assert.equal(second.player, browser("a"));
  assert.deepEqual(second.games, [{ puzzle: 1, game: win(1, 2) }, { puzzle: 2, game: wrong(3) }, { puzzle: 3, game: win(3) }]);
  assert.deepEqual((await pc.sync({ games: [{ puzzle: 2, game: win(2, 4) }] })).games, [{ puzzle: 2, game: win(2, 4) }]);
  assert.equal((await phone.sync({ all: true })).games.length, 3);
});

test("games are checked against the answer, and only known fields are kept", async () => {
  const [puzzle] = puzzles.filter(p => p.id === 1);
  assert.equal(checkGame({ ...wrong(1), finished: "Solved" }, puzzle), null);
  assert.equal(checkGame({ ...wrong(1), dailyResult: "won" }, puzzle), null);
  assert.equal(checkGame({ guesses: [...win(1).guesses, null] }, puzzle), null);
  assert.equal(checkGame({ guesses: Array(1001).fill(null) }, puzzle), null);
  assert.equal(checkGame({ guesses: [] }, puzzle), null);
  for (const guess of [undefined, "x", {}, { key: "<b>", name: "x" }, { key: "vlr:1", name: "x".repeat(81) }]) assert.equal(checkGame({ guesses: [guess] }, puzzle), null);
  assert.deepEqual(checkGame({ guesses: win(1).guesses.map(g => ({ ...g, photo: "x" })), dailyResult: "won", evil: 1 }, puzzle), { ...win(1), dailyResult: "won" });
  assert.deepEqual(checkGame({ ...wrong(2), finished: "Missed", dailyResult: "lost" }, puzzle), { ...wrong(2), dailyResult: "lost" });
  assert.deepEqual(checkGame({ guesses: [{ key: "pro1", name: "Pro1" }] }, puzzle).finished, "Solved"); // saves from before player ids
  assert.equal(checkGame({ guesses: [], finished: "Gave up" }, puzzle).finished, "Gave up");
});

test("merging keeps finished games, then release-day ones, then the longer one", () => {
  const daily = { ...win(1, 5), dailyResult: "won" };
  for (const [a, b, kept] of [[undefined, wrong(1), 1], [wrong(1), null, 0], [win(1), wrong(9), 0], [wrong(9), win(1), 1], [win(1), win(1, 3), 0],
    [win(1), daily, 1], [daily, win(1), 0], [wrong(2), wrong(3), 1], [wrong(3), wrong(3), 0]]) assert.equal(mergeGames(a, b), [a, b][kept]);
});

test("a browser's earlier results move to the account once, and the account's own result stands", async t => {
  const { env, sql } = fixture(t);
  const save = (puzzle, player, guesses, pro) => worker.fetch(new Request(origin + "/api/result", { method: "POST",
    body: JSON.stringify({ puzzle, player, guesses, solved: true, picks: [pro] }) }), env);
  await save(1, browser("a"), 2, "vlr:101");
  await save(1, browser("b"), 7, "vlr:101");
  await save(2, browser("b"), 4, "vlr:102");
  await save(2, browser("c"), 5, "vlr:102");
  const totals = () => sql.prepare("SELECT * FROM totals ORDER BY puzzle").all();
  const before = totals();
  const a = visitor(env);
  await a.signIn("discord", "1");
  await a.sync({ player: browser("a") });
  await a.sync({ player: browser("b") });
  const mine = sql.prepare("SELECT puzzle, guesses FROM results WHERE player = ? ORDER BY puzzle").all(browser("a")).map(row => ({ ...row }));
  assert.deepEqual(mine, [{ puzzle: 1, guesses: 2 }, { puzzle: 2, guesses: 4 }]);
  assert.deepEqual(totals(), before);
  // Nobody else can claim an id that belongs to an account.
  const thief = visitor(env);
  await thief.signIn("discord", "2");
  assert.notEqual((await thief.sync({ player: browser("a") })).player, browser("a"));
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM results WHERE player = ?").get(browser("a")).n, 2);
  assert.equal((await thief.post("/api/account/sync", { player: "no" })).status, 400);
});

test("adding a browser to an account that has been played on keeps the account's results and their dates", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T17:00:00Z") });
  const { env, sql } = fixture(t);
  const phone = visitor(env), laptop = visitor(env);
  await phone.signIn("discord", "1");
  const { player } = await phone.sync({ all: true }); // a new browser has no id of its own to send
  for (const day of [1, 2, 3]) {
    t.mock.timers.setTime(Date.parse(`2026-12-0${day}T17:00:00Z`));
    await phone.sync({ games: [{ puzzle: day, game: win(day) }] });
  }
  await worker.fetch(new Request(origin + "/api/result", { method: "POST",
    body: JSON.stringify({ puzzle: 1, player: browser("b"), guesses: 9, solved: true, picks: ["vlr:101"] }) }), env);
  t.mock.timers.setTime(Date.parse("2026-12-04T17:00:00Z"));
  await worker.fetch(new Request(origin + "/api/result", { method: "POST",
    body: JSON.stringify({ puzzle: 4, player: browser("b"), guesses: 2, solved: true, picks: ["vlr:104"] }) }), env);
  const totals = () => sql.prepare("SELECT puzzle, players FROM totals ORDER BY puzzle").all().map(row => [row.puzzle, row.players]);
  const before = totals();
  t.mock.timers.setTime(Date.parse("2026-12-05T17:00:00Z"));
  await laptop.signIn("discord", "1");
  assert.equal((await laptop.sync({ all: true, player: browser("b") })).player, player);
  assert.deepEqual(sql.prepare("SELECT puzzle, guesses, date(finished) AS day FROM results WHERE player = ? ORDER BY puzzle").all(player)
    .map(row => [row.puzzle, row.guesses, row.day]), [[1, 1, "2026-12-01"], [2, 1, "2026-12-02"], [3, 1, "2026-12-03"], [4, 2, "2026-12-04"]]);
  assert.deepEqual(totals(), before); // nobody is counted twice
});

test("an account keeps its id when a second device joins while the first is still signed in", async t => {
  const { sql, env } = fixture(t);
  const first = visitor(env), second = visitor(env);
  await first.signIn("discord", "111");
  const { player } = await first.sync({ all: true });
  sql.prepare("INSERT INTO results (puzzle, player, guesses, solved) VALUES (1, ?, 1, 1)").run(browser("g"));
  await second.signIn("discord", "111");
  assert.equal((await second.sync({ all: true, player: browser("g") })).player, player);

  // The first device's page sends its next result under the id it has, and saves the game to the account.
  const request = new Request(origin + "/api/result", { method: "POST", headers: { Cookie: [...first.jar].map(pair => pair.join("=")).join("; ") },
    body: JSON.stringify({ puzzle: 2, player, guesses: 1, solved: true, picks: ["vlr:102"] }) });
  assert.equal(await refuseResult(request, env), undefined);
  assert.equal((await worker.fetch(request, env)).status, 200);
  await first.sync({ games: [{ puzzle: 2, game: win(2) }] });
  assert.deepEqual(sql.prepare("SELECT puzzle, player FROM results ORDER BY puzzle").all().map(row => ({ ...row })),
    [{ puzzle: 1, player }, { puzzle: 2, player }]);
  assert.equal(sql.prepare("SELECT players FROM totals WHERE puzzle = 2").get().players, 1);
});

test("finished games that never reached the results are recorded once", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  const body = { player: browser("a"), games: [{ puzzle: 1, game: win(1, 2) }, { puzzle: 2, game: wrong(2) }, { puzzle: 3, game: { ...wrong(7), finished: "Gave up" } }, { puzzle: 99, game: win(99) }] };
  await a.sync(body);
  await a.sync(body);
  assert.deepEqual(sql.prepare("SELECT puzzle, guesses, solved FROM results ORDER BY puzzle").all().map(row => Object.values(row)), [[1, 3, 1], [3, 7, 0]]);
  assert.deepEqual(sql.prepare("SELECT puzzle, players, solved FROM totals ORDER BY puzzle").all().map(row => Object.values(row)), [[1, 1, 1], [3, 1, 0]]);
});

test("nobody can send results for someone's account, and guests are not affected", async t => {
  const { env } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  await a.sync({ player: browser("a") });
  const refused = async (body, headers = {}) => (await refuseResult(new Request(origin + "/api/result", { method: "POST", body: JSON.stringify(body), headers }), env))?.status;
  const mine = { puzzle: 1, player: browser("a"), guesses: 1, solved: true, picks: ["vlr:101"] };
  const Cookie = "__Host-vctdle-session=" + a.jar.get("__Host-vctdle-session");
  assert.equal(await refused(mine), 403);
  assert.equal(await refused(mine, { Cookie }), undefined);
  assert.equal(await refused({ ...mine, picks: ["vlr:1"] }, { Cookie }), 400);
  assert.equal(await refused({ ...mine, solved: false }, { Cookie }), 400);
  assert.equal(await refused({ ...mine, player: browser("z"), picks: [] }), undefined);
  assert.equal(await refused("nonsense"), 400);
  assert.equal(await refused({ ...mine, more: "x".repeat(1024 * 1024) }), 400); // too big to check whose it is
});

test("public names are checked, can be shared, and moderation sticks", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env), b = visitor(env);
  await a.signIn("discord", "1");
  await b.signIn("discord", "2");
  const set = async (who, body) => (await who.post("/api/account", body)).status;
  for (const name of ["", " ", "   ", "x".repeat(21), "_".repeat(21), "a" + " ".repeat(19) + "b", "a\tb", "<b>hi</b>", "Sh1t", "__sh1t__", "-f-u-c-k-", "a\u200bbc", 5]) assert.equal(await set(a, { name, board: true }), 400, String(name));
  assert.equal(await set(a, { board: true }), 200); // Anonymous can be off before there is a name
  assert.equal(await set(a, { name: "Demo One", board: true }), 200);
  assert.equal(await set(b, { name: "Demo One", board: true }), 200); // someone else has it too
  assert.deepEqual([(await a.me()).name, (await b.me()).name], ["Demo One", "Demo One"]);
  assert.equal(await set(b, { name: "  a   b  c " }), 200);
  assert.equal((await b.me()).name, "a   b  c"); // spaces inside stay, and the ends are trimmed
  for (const name of ["a", "7", "é", "ab", "a_b", "_", ".", "-", "...", "- _ -", "__a..", "_".repeat(20), "x".repeat(20), "admin", "Riot Games", "VCTdle", "Anonymous"]) assert.equal(await set(b, { name, board: false }), 200, name);
  assert.equal(await set(b, { name: "Zoë_2", board: false }), 200);
  assert.equal(await set(b, { name: null, board: true }), 200);
  assert.deepEqual([(await b.me()).name, (await b.me()).board], [null, true]);
  // Removing someone goes by id, as in the README, so that others with the same name stay.
  assert.equal(await set(b, { name: "Demo One", board: true }), 200);
  sql.prepare("UPDATE accounts SET board = -1, name = NULL WHERE id = ?").run((await a.me()).id);
  assert.equal((await a.me()).removed, true);
  assert.deepEqual([(await b.me()).name, (await b.me()).removed], ["Demo One", false]);
  assert.equal(await set(a, { name: "Demo Two", board: true }), 403);
  await set(a, { name: "Demo Two", board: false });
  assert.equal((await a.me()).removed, true);
});

test("a picture and banner are saved, shown on the leaderboard and checked", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  await a.sync({ player: browser("a"), games: puzzles.map(p => ({ puzzle: p.id, game: win(p.id) })) });
  onReleaseDay(sql);
  const set = async body => (await a.post("/api/account", body)).status;
  assert.equal(await set({ picture: "KAY/O", banner: "Icebox" }), 200);
  const [unnamed] = (await (await a.send("/api/leaderboard")).json()).players;
  assert.deepEqual([unnamed.name, unnamed.picture, unnamed.banner], [null, null, null]);
  assert.equal(await set({ name: "Painter" }), 200);
  const look = ({ name, board, picture, banner }) => [name, board, picture, banner];
  assert.deepEqual(look(await a.me()), ["Painter", true, "KAY/O", "Icebox"]); // the name and board stay
  const [player] = (await (await a.send("/api/leaderboard")).json()).players;
  assert.deepEqual([player.name, player.picture, player.banner, player.id], ["Painter", "KAY/O", "Icebox", undefined]);
  for (const bad of ["", "<img>", "https://example.test/x.png", "x".repeat(21), 5, {}]) {
    assert.equal(await set({ picture: bad }), 400, String(bad));
    assert.equal(await set({ banner: bad }), 400, String(bad));
  }
  assert.equal(await set({ name: "Painter", board: true }), 200); // saving the name keeps the look
  assert.equal(await set({ banner: null }), 200);
  assert.deepEqual(look(await a.me()), ["Painter", true, "KAY/O", null]);
});

test("the leaderboard follows Career's order and only names players who chose to show it", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const people = [["1", "Slow", 5], ["2", "Fast", 0], ["3", "Shy", 1], ["4", "Middle", 2]];
  const visitors = [];
  for (const [i, [id, name, misses]] of people.entries()) {
    const who = visitor(env);
    await who.signIn("discord", id);
    await who.sync({ player: browser("abcd"[i]), games: puzzles.map(p => ({ puzzle: p.id, game: win(p.id, misses) })) });
    await who.post("/api/account", { name, board: name !== "Shy", picture: "Sage", banner: "Icebox" });
    visitors.push(who);
  }
  onReleaseDay(sql);
  const board = async (who = visitor(env)) => (await who.send("/api/leaderboard")).json();
  const shown = await board();
  assert.ok(shown.players.every(player => !("score" in player)));
  assert.deepEqual(shown.players.map(({ name, place, played }) => [name, place, played]),
    [["Fast", 1, 5], [null, 2, 5], ["Middle", 3, 5], ["Slow", 4, 5]]);
  assert.deepEqual([shown.players[1].picture, shown.players[1].banner, shown.players[0].picture], [null, null, "Sage"]);
  // Only the person asking learns which one is them.
  assert.equal(shown.you, undefined);
  assert.deepEqual([(await board(visitors[2])).you, (await board(visitors[0])).you], [2, 4]);
  assert.ok(!JSON.stringify(shown).includes("Shy") && !/[abcd]{24}/.test(JSON.stringify(shown)));
  // Career's public standings say nothing about accounts.
  const standings = await (await careerRanks(new Request(origin + "/api/career"), env.RESULTS, puzzles)).json();
  assert.equal(standings.top.length, 4);
  assert.doesNotMatch(JSON.stringify(standings), /Fast|Slow|Shy|Middle|Sage|[abcd]{24}/);
  await visitors[1].post("/api/account", { board: false }); // hiding doesn't wait for new standings
  assert.deepEqual((await board()).players.map(p => p.name), [null, null, "Middle", "Slow"]);
  sql.exec("UPDATE accounts SET board = -1, name = NULL WHERE name = 'Slow'"); // removed by us: not listed at all
  t.mock.timers.tick(30_000);
  const after = await board(visitors[0]);
  assert.deepEqual([after.players.map(p => p.name), after.total, after.you], [[null, null, "Middle"], 3, undefined]);
  sql.exec("DROP TABLE accounts");
  sql.exec("DELETE FROM saved_report");
  assert.equal((await careerRanks(new Request(origin + "/api/career"), env.RESULTS, puzzles)).status, 200); // Career works without accounts.sql
});

test("many visitors to the leaderboard cost the database next to nothing", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const keys = [];
  let full = false;
  const { env, sql } = fixture(t, { ACCOUNT_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: !full }; } } });
  // 130 ranked accounts, best first, and many that aren't ranked
  const account = sql.prepare("INSERT INTO accounts (id, player, name, board) VALUES (?, ?, ?, 1)");
  const result = sql.prepare("INSERT INTO results (puzzle, player, guesses, solved, finished) VALUES (?, ?, ?, 1, '2026-12-05 17:00:00')");
  for (let i = 0; i < 1000; i++) {
    const player = "player" + String(i).padStart(18, "0");
    account.run("id" + i, player, "Name " + i);
    if (i < 130) for (const { id } of puzzles) result.run(id, player, Math.min(100, 2 + i));
  }
  onReleaseDay(sql);
  const queries = [], { prepare } = env.RESULTS;
  env.RESULTS.prepare = query => { queries.push(query); return prepare(query); };
  const guest = visitor(env);
  const board = async (who = guest) => (await who.send("/api/leaderboard")).json();

  const first = await board();
  assert.deepEqual([first.players.length, first.total, first.players[0].name, first.players.at(-1).name], [130, 130, "Name 0", "Name 129"]);
  const lookup = queries.find(query => /FROM accounts WHERE player IN/.test(query));
  const plan = sql.prepare("EXPLAIN QUERY PLAN " + lookup).all("[]").map(row => row.detail).join("; ");
  assert.match(plan, /SEARCH accounts USING INDEX/);
  assert.doesNotMatch(plan, /SCAN accounts/); // never every account

  queries.length = 0;
  for (let i = 0; i < 50; i++) assert.deepEqual(await board(), first);
  assert.deepEqual(queries, []);

  // Someone signed in only looks up who they are.
  await guest.signIn("discord", "1");
  const id = (await guest.me()).id;
  queries.length = 0;
  assert.equal((await board()).you, undefined);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /FROM sessions/);

  // A removed account moves everyone below it up a place.
  sql.exec("UPDATE accounts SET board = -1, name = NULL WHERE id = 'id0'");
  sql.prepare("UPDATE sessions SET account = 'id120'").run();
  assert.equal((await board()).you, 121);
  t.mock.timers.tick(29_999);
  assert.equal((await board()).players[0].name, "Name 0");
  t.mock.timers.tick(1);
  const later = await board();
  assert.deepEqual([later.players.length, later.total, later.players[0].name, later.players[119].name, later.you], [129, 129, "Name 1", "Name 120", 120]);
  assert.ok(id && !JSON.stringify(later).includes('"id'));

  // The limit is per connection, and comes before the database.
  full = true;
  forgetLeaderboard();
  queries.length = 0;
  const refused = await visitor(env).send("/api/leaderboard", { headers: { "CF-Connecting-IP": "192.0.2.7" } });
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /Try again in a minute/);
  assert.equal(keys.at(-1), "board 192.0.2.7");
  assert.deepEqual(queries, []);
});

test("a browser left out of the standings by hand stays out after joining an account", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  sql.prepare("INSERT INTO career_exclusions (player) VALUES (?)").run(browser("b"));
  const who = visitor(env);
  await who.signIn("discord", "1");
  await who.sync({ player: browser("a"), games: puzzles.map(p => ({ puzzle: p.id, game: win(p.id, 1) })) });
  await who.post("/api/account", { name: "Sneaky", board: true });
  onReleaseDay(sql);
  const names = async () => (await (await who.send("/api/leaderboard")).json()).players.map(p => p.name);
  assert.deepEqual(await names(), ["Sneaky"]);
  await who.sync({ player: browser("b") });
  sql.exec("DELETE FROM saved_report");
  forgetLeaderboard();
  assert.deepEqual(await names(), []);
});

test("the leaderboard lists every Radiant player and nobody below or banned", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const result = sql.prepare("INSERT INTO results VALUES (?, ?, ?, 1, ?)");
  const player = i => "p" + String(i).padStart(23, "0");
  for (let i = 0; i < 105; i++) {
    // The best score, 0, only played the archive, and the next one, 1, is banned.
    for (const { id } of puzzles) result.run(id, player(i), 1 + i, i ? `2026-12-0${id} 18:00:00` : "2026-12-06 12:00:00");
    sql.prepare("INSERT INTO accounts (id, player, name, board) VALUES (?, ?, ?, 1)").run("a" + i, player(i), "Player " + i);
  }
  sql.prepare("INSERT INTO bans (player, tag, banned) VALUES (?, 'abc', '2026-12-06 12:00:00')").run(player(1));
  // Total Players has all of them, and whoever started a puzzle without finishing it, once each.
  sql.prepare("INSERT INTO starts VALUES (?, ?, '2026-12-06 12:00:00'), (?, ?, '2026-12-06 12:00:00')").run(1, player(2), 1, player(105));
  const { total, everyone, players } = await (await visitor(env).send("/api/leaderboard")).json();
  assert.equal(everyone, 106);
  assert.deepEqual([total, players.length, players[0].name, players[0].place, players.at(-1).name], [103, 103, "Player 2", 1, "Player 104"]);
});

test("Radiant guests are on the leaderboard as Anonymous, and only they are told which one they are", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const result = sql.prepare("INSERT INTO results VALUES (?, ?, ?, 1, ?)");
  for (const [i, letter] of ["a", "b", "c"].entries()) for (const { id, date } of puzzles) result.run(id, browser(letter), 1 + i, date + " 18:00:00");
  sql.prepare("INSERT INTO accounts (id, player, name, board) VALUES ('x', ?, 'Named', 1)").run(browser("a"));
  const board = async player => (await visitor(env).send("/api/leaderboard", { headers: player ? { "X-VCTdle-Player": player } : {} })).json();
  const shown = await board();
  assert.deepEqual(shown.players.map(p => [p.name, p.place]), [["Named", 1], [null, 2], [null, 3]]);
  assert.deepEqual([shown.you, (await board(browser("c"))).you, (await board("bad")).you], [undefined, 3, undefined]);
  assert.equal((await board(browser("a"))).you, undefined); // an account's place takes signing in
  assert.ok(!/[abc]{24}/.test(JSON.stringify(shown)));
});

test("a banned browser puts the account it joins up for review, and a cleared one clears it", async t => {
  const { env, sql } = fixture(t);
  const add = sql.prepare("INSERT INTO bans (player, tag, banned, lifted) VALUES (?, ?, '2026-12-01 12:00:00', ?)");
  add.run(browser("b"), "abc", 0);
  add.run(browser("c"), "def", 1);
  const banOf = async letter => (await (await worker.fetch(new Request(origin + "/api/ban", { method: "POST", body: JSON.stringify({ player: browser(letter) }) }), env)).json()).ban;
  const who = visitor(env);
  await who.signIn("discord", "1");
  await who.sync({ player: browser("a") });
  await who.sync({ player: browser("b") });
  assert.equal(await banOf("a"), null);
  assert.deepEqual(sql.prepare("SELECT player FROM ban_reviews").all().map(row => row.player), [browser("a")]);
  // Being cleared wins, also over a ban of the account's own.
  add.run(browser("a"), "own", 0);
  assert.equal(await banOf("a"), "own");
  await who.sync({ player: browser("c") });
  assert.equal(await banOf("a"), null);
  assert.deepEqual({ ...sql.prepare("SELECT tag, lifted FROM bans WHERE player = ?").get(browser("a")) }, { tag: "own", lifted: 1 });
  // A new account takes over a banned browser's own id, and its ban with it.
  const other = visitor(env);
  await other.signIn("discord", "2");
  assert.equal((await other.sync({ player: browser("b") })).player, browser("b"));
  assert.equal(await banOf("b"), "abc");
});

test("a page that shows another account's games can't save, change or delete anything", async t => {
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  const { id: first } = await who.me();
  await who.signIn("discord", "2"); // in another tab
  const { id: second } = await who.me();
  for (const [path, body] of [["/api/account/sync", { games: [{ puzzle: 1, game: win(1) }] }], ["/api/account", { name: "Wrong" }], ["/api/account/delete", {}]]) {
    assert.equal((await who.post(path, { account: first, ...body })).status, 412, path);
  }
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM account_games").get().n, 0);
  assert.equal((await who.me()).name, null);
  assert.equal((await who.post("/api/account/sync", { account: second, games: [{ puzzle: 1, game: win(1) }] })).status, 200);
});

test("results saved with an account's games are limited per connection, and the rest follow later", async t => {
  const keys = [];
  let left = 2;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  // Each result takes a second here, so results that got times of their own would differ.
  const { env, sql } = fixture(t, { RESULT_LIMIT: { limit: async ({ key }) => { keys.push(key); t.mock.timers.tick(1000); return { success: left-- > 0 }; } } });
  const who = visitor(env), count = () => sql.prepare("SELECT COUNT(*) AS n FROM results").get().n;
  await who.signIn("discord", "1");
  const headers = { Origin: origin, "CF-Connecting-IP": "192.0.2.7" };
  const first = await who.post("/api/account/sync", { games: puzzles.map(p => ({ puzzle: p.id, game: win(p.id) })) }, headers);
  assert.equal((await first.json()).games.length, 5); // every game is saved
  assert.deepEqual([count(), new Set(keys)], [2, new Set(["sync 192.0.2.7"])]);
  left = 10;
  await who.post("/api/account/sync", { all: true }, headers);
  assert.equal(count(), 5);
  assert.deepEqual(sql.prepare("SELECT COUNT(*) AS n FROM results GROUP BY finished ORDER BY finished").all().map(row => row.n), [2, 3]); // each batch has one time
});

test("a new name shows on the leaderboard without waiting for new standings", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const result = sql.prepare("INSERT INTO results VALUES (?, ?, ?, 1, ?)");
  for (const [i, letter] of ["a", "b"].entries()) for (const { id, date } of puzzles) result.run(id, browser(letter), 1 + i, date + " 18:00:00");
  const board = async (who = visitor(env)) => (await who.send("/api/leaderboard")).json();
  assert.deepEqual((await board()).players.map(p => p.name), [null, null]);
  const who = visitor(env);
  await who.signIn("discord", "1");
  await who.sync({ player: browser("a") });
  await who.post("/api/account", { name: "Quick", board: true });
  const shown = await board(who);
  assert.deepEqual([shown.players.map(p => p.name), shown.you], [["Quick", null], 1]);
  assert.ok(!/[ab]{24}/.test(JSON.stringify(shown)));
  await who.post("/api/account/delete", {}); // listed as Anonymous from then on
  assert.deepEqual((await board()).players.map(p => p.name), [null, null]);
});

test("deleting an account removes everything that identifies someone and keeps the totals", async t => {
  const { env, sql } = fixture(t);
  const a = visitor(env);
  await a.signIn("discord", "1");
  await a.signIn("google", "g", "?link");
  await a.sync({ player: browser("a"), games: [{ puzzle: 1, game: win(1) }] });
  assert.equal((await a.post("/api/account/delete", {})).status, 200);
  for (const table of ["accounts", "identities", "sessions", "account_games"]) assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  assert.equal(sql.prepare("SELECT players FROM totals").get().players, 1);
  assert.equal((await a.me()).signedIn, false);
});

test("a browser can tell a deleted account from someone else's, and a new account takes over its games and rank", async t => {
  const { env, sql } = fixture(t);
  const phone = visitor(env), laptop = visitor(env), other = visitor(env);
  const exists = async (who, id) => (await who.post("/api/account/exists", { id })).json();
  await phone.signIn("discord", "1");
  const { id } = await phone.me();
  const { player } = await phone.sync({ player: browser("a"), games: [{ puzzle: 1, game: win(1) }] });
  assert.equal((await laptop.post("/api/account/exists", { id })).status, 401);
  await other.signIn("discord", "2");
  assert.deepEqual(await exists(other, id), { exists: true });
  for (const bad of [undefined, 5, {}, null]) assert.equal((await other.post("/api/account/exists", { id: bad })).status, 400);
  await phone.post("/api/account/delete", {});
  await laptop.signIn("discord", "1");
  assert.notEqual((await laptop.me()).id, id);
  assert.deepEqual(await exists(laptop, id), { exists: false });
  const synced = await laptop.sync({ player, games: [{ puzzle: 1, game: win(1) }] });
  assert.deepEqual([synced.player, synced.games.length], [player, 1]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM results").get().n, 1);
});

test("account paths don't swallow the rest of the API", () => {
  for (const path of ["/api/account", "/api/account/sync", "/api/auth/discord", "/api/leaderboard"]) assert.ok(isAccountPath(path));
  for (const path of ["/api/result", "/api/career", "/api/accounts", "/analytics", "/"]) assert.ok(!isAccountPath(path));
});

const play = (who, letter, misses) => who.sync({ ...(letter && { player: browser(letter) }), games: puzzles.map(p => ({ puzzle: p.id, game: win(p.id, misses) })) });
const REMOVE = "UPDATE accounts SET board = -1, name = NULL WHERE name = ?"; // the README uses the id, as names can be shared
const refresh = sql => { sql.exec("DELETE FROM saved_report"); forgetLeaderboard(); };
const boardOf = async who => (await who.send("/api/leaderboard")).json();
const guestResults = (sql, player, guesses) => {
  for (const { id } of puzzles) sql.prepare("INSERT INTO results VALUES (?, ?, ?, 1, '2026-12-06 12:00:00')").run(id, player, guesses);
};

test("a browser that joins an account doesn't hold a second place", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  await play(who, "a", 1);
  await who.post("/api/account", { name: "Only Me", board: true });
  guestResults(sql, browser("b"), 3); // the same puzzles as a guest on another device
  guestResults(sql, browser("c"), 4); // somebody else
  onReleaseDay(sql);
  assert.equal((await boardOf(who)).total, 3);
  await play(who, "b", 1); // Add
  refresh(sql);
  const { total, players, you } = await boardOf(who);
  assert.deepEqual([total, players.map(p => p.name), you], [2, ["Only Me", null], 1]);
  const { groups, out } = await (await careerRanks(new Request(origin + "/api/career"), env.RESULTS, puzzles)).json();
  assert.deepEqual([groups.reduce((sum, group) => sum + group.players, 0), out], [2, []]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM results").get().n, 15); // the totals keep them all

  // If a new account takes that browser's id over, the account is ranked like any other.
  const other = visitor(env);
  await other.signIn("discord", "2");
  assert.equal((await other.sync({ player: browser("b") })).player, browser("b"));
  refresh(sql);
  assert.equal((await boardOf(other)).you, 2);
});

test("removing someone moves everyone below up in Career too", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const [rude, nice] = [visitor(env), visitor(env)];
  await rude.signIn("discord", "1");
  await play(rude, "a", 0);
  await rude.post("/api/account", { name: "Rude", board: true });
  await nice.signIn("discord", "2");
  await play(nice, "b", 1);
  onReleaseDay(sql);
  const career = async () => (await careerRanks(new Request(origin + "/api/career"), env.RESULTS, puzzles)).json();
  assert.deepEqual([(await career()).top.length, (await boardOf(nice)).you], [2, 2]);
  sql.prepare(REMOVE).run("Rude");
  t.mock.timers.tick(30_000); // the leaderboard is made again, and Career doesn't wait for its next refresh
  assert.equal((await boardOf(nice)).you, 1);
  const { top, out } = await career();
  assert.deepEqual([top.length, out, (await boardOf(nice)).you, (await boardOf(rude)).you], [1, [], 1, undefined]);
  // Taking it back
  sql.exec("UPDATE accounts SET board = 1 WHERE board = -1");
  refresh(sql);
  assert.deepEqual([(await career()).top.length, (await boardOf(nice)).you], [2, 2]);
});

test("someone removed from the leaderboard can't get back on by deleting their account", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  await play(who, "a", 0);
  await who.post("/api/account", { name: "Rude", board: true });
  onReleaseDay(sql);
  sql.prepare(REMOVE).run("Rude");
  const again = async () => { refresh(sql); return (await boardOf(who)).total; };
  assert.equal(await again(), 0);
  await who.post("/api/account/delete", {});
  assert.equal(await again(), 0); // not as a guest either
  await who.signIn("discord", "1"); // a new account, which takes the browser's id over
  await play(who, "a", 0);
  assert.deepEqual([await again(), (await who.me()).removed], [0, true]);
  assert.equal((await who.post("/api/account", { name: "Rude", board: true })).status, 403);

  // The same when the new account already has results of its own
  await who.post("/api/account/delete", {});
  await who.signIn("discord", "1");
  await play(who, "", 2);
  onReleaseDay(sql);
  assert.equal(await again(), 1);
  await play(who, "a", 0);
  assert.deepEqual([await again(), (await who.me()).removed], [0, true]);

  // Anyone else who deletes their account isn't affected.
  const nice = visitor(env);
  await nice.signIn("discord", "2");
  await play(nice, "d", 1);
  onReleaseDay(sql);
  await nice.post("/api/account/delete", {});
  assert.equal(await again(), 1);
});

test("a save from another device that lands in between isn't overwritten", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  await who.sync({ games: [{ puzzle: 1, game: wrong(1) }] });
  const { id } = sql.prepare("SELECT id FROM accounts").get();
  const prepare = env.RESULTS.prepare;
  let between = () => sql.prepare("UPDATE account_games SET game = ? WHERE account = ?").run(JSON.stringify(win(1)), id);
  env.RESULTS.prepare = query => {
    if (query.startsWith("INSERT INTO account_games")) { between?.(); between = null; }
    return prepare(query);
  };
  const { games } = await who.sync({ games: [{ puzzle: 1, game: wrong(3) }] });
  assert.equal(games[0].game.finished, "Solved");
  assert.equal(JSON.parse(sql.prepare("SELECT game FROM account_games").get().game).finished, "Solved");
  // Nothing is saved for an account that is deleted in between.
  between = () => sql.exec("DELETE FROM account_games; DELETE FROM accounts");
  assert.equal((await who.post("/api/account/sync", { games: [{ puzzle: 2, game: win(2) }] })).status, 503);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM account_games").get().n, 0);
});

test("of two results for one puzzle, the one Career shows counts for rank", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  const { player } = await who.sync({ games: [1, 2].map(id => ({ puzzle: id, game: win(id, 3) })) }); // both late
  const add = (puzzle, guesses, at) => {
    sql.prepare("INSERT INTO results VALUES (?, ?, ?, 1, ?)").run(puzzle, browser("b"), guesses, at);
    sql.prepare("INSERT INTO picks VALUES (?, ?, ?)").run(puzzle, browser("b"), "vlr:" + (900 + puzzle)); // tells their guesses apart
  };
  add(1, 2, "2026-12-01 18:00:00"); // on release day
  add(2, 2, "2026-12-04 18:00:00"); // late too, so the account's stands
  const { games } = await who.sync({ player: browser("b"), all: true, games: [
    { puzzle: 1, game: { ...win(1, 1), dailyResult: "won" } }, { puzzle: 2, game: win(2, 1) }] });
  const counted = Object.fromEntries(sql.prepare("SELECT puzzle, guesses FROM results WHERE player = ?").all(player).map(row => [row.puzzle, row.guesses]));
  assert.deepEqual(counted, { 1: 2, 2: 4 });
  for (const { puzzle, game } of games) assert.equal(game.guesses.length, counted[puzzle]);
  assert.equal(sql.prepare("SELECT finished FROM results WHERE puzzle = 1 AND player = ?").get(player).finished, "2026-12-01 18:00:00");
  // The result that doesn't count stays under the browser's id, and the guesses go with their results.
  const picks = who => sql.prepare("SELECT pro FROM picks WHERE player = ? ORDER BY puzzle").all(who).map(row => row.pro);
  assert.deepEqual([picks(player), picks(browser("b"))], [["vlr:901", "vlr:102"], ["vlr:101", "vlr:902"]]);
  assert.deepEqual(sql.prepare("SELECT puzzle, guesses FROM results WHERE player = ? ORDER BY puzzle").all(browser("b")).map(row => row.guesses), [4, 2]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM results").get().n, 4);
});

test("deleting an account keeps the results of games kept separate under the browser's one id", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T17:00:00Z") });
  const { env, sql } = fixture(t);
  const who = visitor(env);
  await who.signIn("discord", "1");
  const { player } = await who.sync({ games: [{ puzzle: 1, game: win(1) }] });
  for (const id of [2, 3]) sql.prepare("INSERT INTO results VALUES (?, ?, 3, 1, ?)").run(id, browser("g"), `2026-12-0${id} 18:00:00`);
  const answer = await (await who.post("/api/account/delete", { player: browser("g") })).json();
  assert.deepEqual(answer, { deleted: true, player });
  assert.deepEqual(sql.prepare("SELECT puzzle, finished FROM results WHERE player = ? ORDER BY puzzle").all(player).map(row => row.finished.slice(0, 10)),
    ["2026-12-06", "2026-12-02", "2026-12-03"]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM accounts").get().n, 0);
});
