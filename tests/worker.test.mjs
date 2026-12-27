import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

// Load the source as a module, because the repository has no package.json.
const source = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const { default: worker } = await import("data:text/javascript," + encodeURIComponent(source));

const bytes = new TextEncoder().encode("0123456789");
const details = { size: bytes.length, httpEtag: '"abc"' };
const env = {
  ASSETS: { fetch: async () => new Response("site") },
  CLIPS: {
    head: async name => name === "clip-001.mp4" ? details : null,
    async get(name, { range } = {}) {
      if (name !== "clip-001.mp4") return null;
      if (!range) return { ...details, body: bytes };
      const [, from, to] = range.get("Range").match(/^bytes=(\d*)-(\d*)$/);
      if (Number(from) >= bytes.length) throw new Error("Range not satisfiable");
      if (!from) return { ...details, range: { suffix: Number(to) }, body: bytes.slice(-Number(to)) };
      const end = to ? Math.min(Number(to), bytes.length - 1) : bytes.length - 1;
      return { ...details, range: { offset: Number(from), length: end - from + 1 }, body: bytes.slice(Number(from), end + 1) };
    },
  },
};
const ask = (path, options) => worker.fetch(new Request("https://example.test" + path, options), env);
const range = value => ask("/clips/clip-001.mp4", { headers: { Range: value } });

test("a whole clip and its details", async () => {
  const response = await ask("/clips/clip-001.mp4");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "video/mp4");
  assert.equal(await response.text(), "0123456789");
  const head = await ask("/clips/clip-001.mp4", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), "10");
});

test("byte ranges for seeking", async () => {
  for (const [asked, sent, text] of [["bytes=0-1", "0-1", "01"], ["bytes=7-", "7-9", "789"], ["bytes=-3", "7-9", "789"]]) {
    const response = await range(asked);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Range"), `bytes ${sent}/10`);
    assert.equal(response.headers.get("Content-Length"), String(text.length));
    assert.equal(await response.text(), text);
  }
  const outside = await range("bytes=50-");
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get("Content-Range"), "bytes */10");
});

test("only clips come from the bucket", async () => {
  assert.equal((await ask("/clips/clip-999.mp4")).status, 404);
  assert.equal((await ask("/clips/clip-001.mp4", { method: "DELETE" })).status, 405);
  assert.equal(await (await ask("/clips/secret.csv")).text(), "site");
  assert.equal(await (await ask("/index.html")).text(), "site");
});

test("unblurred clips are only served once their puzzle is out", async () => {
  const puzzles = [
    { date: "2999-01-01", clip: { file: "clips/clip-003.mp4", reveal: "clips/batch 1/clip-003-unblurred.mp4" } },
    { date: "2020-01-02", clip: { file: "clips/clip-002.mp4" } },
    { date: "2020-01-01", clip: { file: "clips/clip-001.mp4", reveal: "clips/batch 1/clip-001-unblurred.mp4" } },
  ];
  const asked = [];
  const bucket = {
    SCHEDULE: { firstDay: "2020-01-01", puzzles },
    CLIPS: { get: async name => (asked.push(name), { ...details, body: bytes }) },
  };
  const status = async path => (await worker.fetch(new Request("https://example.test" + path), bucket)).status;
  assert.equal(await status("/clips/batch%201/clip-001-unblurred.mp4"), 200);
  assert.equal(await status("/clips/batch%201/clip-003-unblurred.mp4"), 404); // not out yet
  assert.equal(await status("/clips/batch%201/clip-004-unblurred.mp4"), 404); // not scheduled
  assert.equal(await status("/clips/clip-001-unblurred.mp4"), 404);
  assert.deepEqual(asked, ["batch 1/clip-001-unblurred.mp4"]);
});

test("the game only gets the puzzles that are out", async t => {
  const puzzles = ["2026-12-24", "2026-12-23", "2026-12-22"].map(date => ({ date, player: { name: "pro of " + date } }));
  const site = { SCHEDULE: { firstDay: "2026-12-22", puzzles }, ASSETS: { fetch: async () => new Response("", { status: 404 }) } };
  const get = (path, options) => worker.fetch(new Request("https://example.test" + path, options), site);
  const dates = async () => {
    const window = {};
    new Function("window", await (await get("/puzzles.js?v=2")).text())(window);
    assert.equal(window.FIRST_DAY, "2026-12-22");
    return window.PUZZLES.map(({ date }) => date);
  };
  t.mock.timers.enable({ apis: ["Date"] });
  // Midnight in New York is 05:00 UTC in winter.
  t.mock.timers.setTime(Date.parse("2026-12-23T04:58:59Z"));
  assert.deepEqual(await dates(), ["2026-12-22"]);
  assert.doesNotMatch(await (await get("/puzzles.js")).text(), /12-2[34]/);
  t.mock.timers.setTime(Date.parse("2026-12-23T04:59:00Z")); // a minute early, for clocks that are fast
  assert.deepEqual(await dates(), ["2026-12-23", "2026-12-22"]);
  t.mock.timers.setTime(Date.parse("2026-12-24T12:00:00Z"));
  assert.deepEqual(await dates(), ["2026-12-24", "2026-12-23", "2026-12-22"]);

  // An old ETag must not get "not modified", and other spellings of the address find nothing.
  const again = await get("/puzzles.js", { headers: { "If-None-Match": '"old"' } });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get("Cache-Control"), "no-cache");
  assert.equal(again.headers.get("Content-Type"), "text/javascript; charset=utf-8");
  assert.equal(await (await get("/puzzles.js", { method: "HEAD" })).text(), "");
  assert.equal((await get("/puzzles.js", { method: "POST" })).status, 405);
  for (const path of ["/puzzles%2Ejs", "//puzzles.js", "/PUZZLES.js", "/schedule.mjs"]) assert.equal((await get(path)).status, 404);
});

test("the build keeps the schedule out of the published files", async () => {
  const build = await readFile(new URL("../build.mjs", import.meta.url), "utf8");
  const [, assets] = build.match(/const assets = \[([^\]]+)\]/);
  assert.doesNotMatch(assets, /puzzles|schedule/);
});

test("one connection can only send so many results", async () => {
  const counts = {}, saved = [];
  const site = {
    SCHEDULE: { firstDay: "2020-01-02", puzzles: [{ id: 12, date: "2020-01-02" }] },
    RESULT_LIMIT: { limit: async ({ key }) => ({ success: (counts[key] = (counts[key] ?? 0) + 1) <= 10 }) },
    RESULTS: { prepare: () => ({ bind: (...values) => values }), batch: async statements => saved.push(statements) },
  };
  const send = async (ip, guesses = 3) => (await worker.fetch(new Request("https://example.test/api/result", {
    method: "POST", headers: { "CF-Connecting-IP": ip },
    body: JSON.stringify({ puzzle: 12, player: "0123456789abcdef" + saved.length, guesses, solved: true }),
  }), site)).status;
  for (let i = 0; i < 10; i++) assert.equal(await send("192.0.2.1"), 200);
  assert.equal(await send("192.0.2.1"), 429);
  assert.equal(saved.length, 10); // nothing is written once it's over the limit
  assert.equal(await send("192.0.2.2"), 200); // others can still send
  assert.equal(await send("192.0.2.3", 0), 400);
  assert.equal(counts["192.0.2.3"], undefined); // a bad result doesn't count

  // Addresses in the same half of IPv6 are one connection, however they are written.
  for (const ip of ["2001:db8:0:5::1", "2001:db8::5:1:2:3:4", "2001:0db8:0000:0005:aaaa:bbbb:cccc:dddd"]) await send(ip);
  assert.equal(counts["2001:db8:0:5"], 3);
  await send("2001:db8::1");
  assert.equal(counts["2001:db8:0:0"], 1);
});

test("a started game is saved once it's valid", async () => {
  const saved = [], keys = [];
  const site = {
    SCHEDULE: { firstDay: "2020-01-02", puzzles: [{ id: 12, date: "2020-01-02" }, { id: 13, date: "2999-01-01" }] },
    RESULT_LIMIT: { limit: async ({ key }) => ({ success: keys.push(key) <= 2 }) },
    RESULTS: { prepare: sql => ({ bind: (...values) => ({ run: async () => saved.push([sql, ...values]) }) }) },
  };
  const send = async (body, method = "POST") => (await worker.fetch(new Request("https://example.test/api/start", {
    method, headers: { "CF-Connecting-IP": "192.0.2.1" }, ...(method === "POST" && { body: JSON.stringify(body) }),
  }), site)).status;
  const player = "0123456789abcdef01234567";
  assert.equal(await send({ puzzle: 12, player }), 200);
  assert.equal(await send({ puzzle: 12, player: "x" }), 400);
  assert.equal(await send({ puzzle: "12", player }), 400);
  assert.equal(await send(null), 400);
  assert.equal(await send({ puzzle: 13, player }), 404); // not out yet
  assert.equal(await send(undefined, "GET"), 405);
  assert.equal(await send({ puzzle: 12, player }), 200);
  assert.equal(await send({ puzzle: 12, player }), 429);
  assert.equal(saved.length, 2);
  assert.match(saved[0][0], /INSERT OR IGNORE INTO starts/);
  assert.deepEqual(saved[0].slice(1, 3), [12, player]);
  assert.equal(keys[0], "start 192.0.2.1"); // doesn't use up the limit for results
});

test("a shared result is saved like a start, with its own limit", async () => {
  const saved = [], keys = [];
  const site = {
    SCHEDULE: { firstDay: "2020-01-02", puzzles: [{ id: 12, date: "2020-01-02" }, { id: 13, date: "2999-01-01" }] },
    RESULT_LIMIT: { limit: async ({ key }) => ({ success: keys.push(key) <= 1 }) },
    RESULTS: { prepare: sql => ({ bind: (...values) => ({ run: async () => saved.push([sql, ...values]) }) }) },
  };
  const send = async (body, path = "/api/share") => (await worker.fetch(new Request("https://example.test" + path, {
    method: "POST", headers: { "CF-Connecting-IP": "192.0.2.1" }, body: JSON.stringify(body),
  }), site)).status;
  const player = "0123456789abcdef01234567";
  assert.equal(await send({ puzzle: 12, player: "x" }), 400);
  assert.equal(await send({ puzzle: 13, player }), 404); // not out yet
  assert.equal(await send({ puzzle: 12, player }, "/api/constructor"), 404);
  assert.equal(await send({ puzzle: 12, player }), 200);
  assert.equal(await send({ puzzle: 12, player }), 429);
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /INSERT OR IGNORE INTO shares/);
  assert.deepEqual(saved[0].slice(1, 3), [12, player]);
  assert.equal(keys[0], "share 192.0.2.1");
  keys.length = 0;
  assert.equal(await send({ puzzle: 12, player }, "/api/arrival"), 200);
  assert.match(saved[1][0], /INSERT OR IGNORE INTO arrivals/);
  assert.equal(keys[0], "arrival 192.0.2.1");
});

test("finished games are saved once and added up per puzzle", async () => {
  const sql = new DatabaseSync(":memory:");
  const setup = await readFile(new URL("../results.sql", import.meta.url), "utf8");
  sql.exec(setup);
  const RESULTS = {
    prepare: query => ({ bind: (...values) => ({
      run: () => sql.prepare(query).run(...values),
      first: async () => sql.prepare(query).get(...values) ?? null,
    }) }),
    async batch(statements) {
      sql.exec("BEGIN");
      try { statements.forEach(statement => statement.run()); sql.exec("COMMIT"); }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  };
  const puzzles = [{ id: 12, date: "2020-01-02" }, { id: 13, date: "2999-01-01" }];
  const site = { SCHEDULE: { firstDay: "2020-01-02", puzzles }, RESULTS };
  const send = body => worker.fetch(new Request("https://example.test/api/result", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), site);
  const player = "0123456789abcdef01234567", other = player.replace("0", "f");
  assert.equal((await send({ puzzle: 12, player, guesses: 3, solved: true, picks: ["vlr:1", "vlr:2", "vlr:3"] })).status, 200);
  assert.equal((await send({ puzzle: 12, player, guesses: 9, solved: false, picks: ["vlr:4"] })).status, 200); // a replay doesn't count
  assert.equal((await send({ puzzle: 12, player: other, guesses: 7, solved: false, picks: ["vlr:1", "vlr:1", "less"] })).status, 200);
  assert.equal((await send({ puzzle: 13, player, guesses: 1, solved: true })).status, 404); // not out yet
  assert.equal((await send({ puzzle: 12, player, guesses: 0, solved: true })).status, 400);
  assert.equal((await send({ puzzle: 12, player: "x", guesses: 2, solved: true })).status, 400);
  assert.equal((await send({ puzzle: 12, player, guesses: 1, solved: true, picks: ["vlr:1", "vlr:2"] })).status, 400); // more pros than guesses
  assert.equal((await send({ puzzle: 12, player, guesses: 2, solved: true, picks: ["<b>"] })).status, 400);
  const totals = async id => (await worker.fetch(new Request("https://example.test/api/difficulty/" + id), site)).json();
  const expected = { players: 2, solved: 1, guesses: 3, picks: { "vlr:1": 2, "vlr:2": 1, "vlr:3": 1, less: 1 } };
  assert.deepEqual(await totals(12), expected);
  assert.deepEqual(await totals(13), { players: 0, solved: 0, guesses: 0, picks: {} });
  // Someone who only skipped, and names with characters that mean something in SQL or JSON
  assert.equal((await send({ puzzle: 12, player: "a".repeat(20), guesses: 1, solved: false })).status, 200);
  assert.equal((await send({ puzzle: 12, player: "b".repeat(20), guesses: 2, solved: true, picks: ["d'or.é", "a.b"] })).status, 200);
  const more = { players: 4, solved: 2, guesses: 5, picks: { ...expected.picks, "d'or.é": 1, "a.b": 1 } };
  assert.deepEqual(await totals(12), more);
  // Adding everything up again gives the same totals.
  sql.exec("UPDATE totals SET players = 99, picks = '{}'");
  sql.exec(setup);
  assert.deepEqual(await totals(12), more);
  // If saving fails halfway, nothing is kept, so the game can send it again.
  sql.exec("CREATE TRIGGER broken BEFORE INSERT ON results BEGIN SELECT RAISE(ABORT, 'broken'); END");
  await assert.rejects(send({ puzzle: 12, player: "c".repeat(20), guesses: 1, solved: true, picks: ["vlr:1"] }));
  assert.deepEqual(await totals(12), more);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM picks WHERE player = ?").get("c".repeat(20)).n, 0);
  assert.equal((await worker.fetch(new Request("https://example.test/api/difficulty/12", { method: "DELETE" }), site)).status, 405);
});

test("a game played in the minute before midnight counts, on the puzzle's own day", async t => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(await readFile(new URL("../results.sql", import.meta.url), "utf8"));
  const RESULTS = {
    prepare: query => ({ bind: (...values) => ({ run: () => sql.prepare(query).run(...values) }) }),
    batch: async statements => statements.forEach(statement => statement.run()),
  };
  const puzzles = [["2026-12-22", 1], ["2026-12-23", 2], ["2026-07-02", 3]]
    .map(([date, id]) => ({ id, date, clip: { reveal: `clips/clip-00${id}-unblurred.mp4` } }));
  const site = { SCHEDULE: { firstDay: "2026-07-02", puzzles }, RESULTS, CLIPS: { get: async () => ({ ...details, body: bytes }) } };
  const send = async (path, puzzle, player) => (await worker.fetch(new Request("https://example.test/api/" + path, {
    method: "POST", body: JSON.stringify({ puzzle, player: player.repeat(16), guesses: 2, solved: true }),
  }), site)).status;
  const clip = async id => (await worker.fetch(new Request(`https://example.test/clips/clip-00${id}-unblurred.mp4`), site)).status;
  const saved = (table, column, player) => sql.prepare(`SELECT ${column} AS at FROM ${table} WHERE player = ?`).get(player.repeat(16))?.at;
  t.mock.timers.enable({ apis: ["Date"] });

  t.mock.timers.setTime(Date.parse("2026-12-23T04:58:59Z")); // over a minute before midnight in New York
  for (const path of ["start", "result", "share", "arrival"]) assert.equal(await send(path, 2, "a"), 404);
  assert.equal(await clip(2), 404);

  t.mock.timers.setTime(Date.parse("2026-12-23T04:59:10Z"));
  for (const path of ["start", "result", "share", "arrival"]) assert.equal(await send(path, 2, "b"), 200);
  assert.equal(await clip(2), 200);
  for (const [table, column] of [["starts", "started"], ["results", "finished"], ["shares", "shared"], ["arrivals", "arrived"]])
    assert.equal(saved(table, column, "b"), "2026-12-23 05:00:10");
  assert.equal(await send("result", 1, "c"), 200); // the day's own puzzle keeps its real time, and so its streak
  assert.equal(saved("results", "finished", "c"), "2026-12-23 04:59:10");

  t.mock.timers.setTime(Date.parse("2026-07-02T03:59:30Z")); // summer time
  assert.equal(await send("result", 3, "d"), 200);
  assert.equal(saved("results", "finished", "d"), "2026-07-02 04:00:30");
  sql.close();
});

test("Career visits only store the first open per player and valid source", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(await readFile(new URL("../results.sql", import.meta.url), "utf8"));
  const site = { RESULTS: { prepare: query => ({ bind: (...values) => ({ run: async () => sql.prepare(query).run(...values) }) }) } };
  const send = async (source, player = "a".repeat(16)) => (await worker.fetch(new Request("https://example.test/api/career-visit", {
    method:"POST", body:JSON.stringify({player,source}),
  }), site)).status;
  assert.equal(await send("invalid"),400);
  assert.equal(await send("card","short"),400);
  for (const source of ["card","card","header","result"]) assert.equal(await send(source),200);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM career_visits").get().n,3);
  sql.close();
});

test("Play Another Puzzle counts a browser once even if the click arrives first", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(await readFile(new URL("../results.sql", import.meta.url), "utf8"));
  const site = { RESULTS: { prepare: query => ({ bind: (...values) => ({ run: async () => sql.prepare(query).run(...values) }) }) } };
  const send = async (id, source) => (await worker.fetch(new Request("https://example.test/api/play-another", {
    method:"POST", body:JSON.stringify({player:id.repeat(16),source}),
  }), site)).status;
  assert.equal(await send("x","invalid"),400);
  for (const source of ["shown","shown","clicked","clicked"]) assert.equal(await send("a",source),200);
  await send("b","clicked");
  await send("b","shown");
  await send("c","shown");
  assert.deepEqual(sql.prepare("SELECT clicked FROM play_another ORDER BY player").all().map(r=>r.clicked),[1,1,0]);
  sql.close();
});

test("bullet hell counts each browser once per Eastern day, with its own limit", async t => {
  const sql = new DatabaseSync(":memory:"), keys = [];
  sql.exec(await readFile(new URL("../results.sql", import.meta.url), "utf8"));
  const site = {
    RESULT_LIMIT: { limit: async ({ key }) => ({ success: keys.push(key) <= 4 }) },
    RESULTS: { prepare: query => ({ bind: (...values) => ({ run: async () => sql.prepare(query).run(...values) }) }) },
  };
  const send = async (body, method = "POST") => (await worker.fetch(new Request("https://example.test/api/bullet-hell", {
    method, headers: { "CF-Connecting-IP": "192.0.2.1" }, ...(method === "POST" && { body }),
  }), site)).status;
  const player = letter => JSON.stringify({ player: letter.repeat(16) });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-26T04:59:59Z") });
  assert.equal(await send(undefined, "GET"), 405);
  for (const bad of ["{", "null", "{}", '{"player":"x"}', '{"player":5}']) assert.equal(await send(bad), 400);
  assert.equal(keys.length, 0);
  assert.equal(await send(player("a")), 200);
  assert.equal(await send(player("a")), 200);
  assert.equal(await send(player("b")), 200);
  t.mock.timers.setTime(Date.parse("2026-12-26T05:00:00Z"));
  assert.equal(await send(player("a")), 200);
  assert.equal(await send(player("c")), 429);
  assert.deepEqual(sql.prepare("SELECT day, COUNT(*) AS n FROM bullet_hell GROUP BY day").all().map(row => [row.day, row.n]),
    [["2026-12-25", 2], ["2026-12-26", 1]]);
  assert.equal(keys[0], "bullet-hell 192.0.2.1");
  sql.close();
});
