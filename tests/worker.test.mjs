import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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

test("unblurred clips stream directly from R2 without a schedule", async () => {
  const key = "batch 1/clip-003-unblurred.mp4";
  const bucket = { CLIPS: {
    get: async (name, options) => name === key ? env.CLIPS.get("clip-001.mp4", options) : null,
    head: async name => name === key ? details : null,
  } };
  const get = options => worker.fetch(new Request("https://example.test/clips/" + key, options), bucket);
  assert.equal((await get()).status, 200);
  assert.equal((await get({ method: "HEAD" })).status, 200);
  assert.equal((await get({ headers: { Range: "bytes=0-1" } })).status, 206);
  assert.equal((await ask("/clips/clip-004-unblurred.mp4")).status, 404);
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

test("the build publishes the game but not the schedule, which only the Worker gets", async t => {
  // Builds a copy, so that it doesn't replace the files of a running preview.
  const copy = await mkdtemp(join(tmpdir(), "vctdle-build-")), root = fileURLToPath(new URL("..", import.meta.url));
  t.after(() => rm(copy, { recursive: true, force: true }));
  const source = (await readFile(join(root, "build.mjs"), "utf8")).match(/"[\w./-]+"/g).map(name => name.slice(1, -1));
  const there = new Set(await readdir(root));
  for (const name of new Set(["build.mjs", "puzzles.js", ...source])) if (there.has(name) && name !== "dist") await cp(join(root, name), join(copy, name), { recursive: true });
  execFileSync(process.execPath, [join(copy, "build.mjs")]);

  const { default: schedule } = await import("data:text/javascript," + encodeURIComponent(await readFile(join(copy, "schedule.mjs"), "utf8")));
  const window = {};
  new Function("window", await readFile(join(root, "puzzles.js"), "utf8"))(window);
  assert.deepEqual(schedule.puzzles.map(p => p.id), window.PUZZLES.map(p => p.id));
  const files = (await readdir(join(copy, "dist"), { recursive: true })).map(name => name.replaceAll("\\", "/"));
  for (const name of ["index.html", "game.js", "account.js", "privacy.html"]) assert.ok(files.includes(name), name);
  // A puzzle's summary gives its answer away, so it can't be in anything visitors can download.
  for (const name of files.filter(name => /\.(js|mjs|html|css|json|sql|md)$/.test(name))) {
    const text = await readFile(join(copy, "dist", name), "utf8");
    for (const { id, summary } of window.PUZZLES) assert.ok(!text.includes(summary), `${name} has puzzle ${id}`);
  }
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

// Sends starts, shares and arrivals to a real database. Allows max of each per connection.
async function eventSite(t, max) {
  const sql = new DatabaseSync(":memory:"), counts = {};
  t.after(() => sql.close());
  sql.exec(await readFile(new URL("../results.sql", import.meta.url), "utf8"));
  const site = {
    SCHEDULE: { firstDay: "2020-01-02", puzzles: [{ id: 12, date: "2020-01-02" }, { id: 13, date: "2999-01-01" }, { id: 14, date: "2020-01-03" }] },
    RESULT_LIMIT: { limit: async ({ key }) => ({ success: (counts[key] = (counts[key] ?? 0) + 1) <= max }) },
    RESULTS: { prepare: query => ({ bind: (...values) => ({ run: async () => sql.prepare(query).run(...values) }) }) },
  };
  return {
    send: async (path, body, method = "POST") => (await worker.fetch(new Request("https://example.test/api/" + path, {
      method, headers: { "CF-Connecting-IP": "192.0.2.1" }, ...(method === "POST" && { body: JSON.stringify(body) }),
    }), site)).status,
    saved: table => sql.prepare(`SELECT puzzle, player FROM ${table} ORDER BY puzzle, player`).all().map(row => [row.puzzle, row.player]),
  };
}
const [someone, other] = ["a".repeat(24), "b".repeat(24)];

test("a started game is saved once per browser and puzzle, and bad ones aren't", async t => {
  const { send, saved } = await eventSite(t, 5);
  for (const [body, status] of [[{ puzzle: 12, player: "x" }, 400], [{ puzzle: "12", player: someone }, 400], [null, 400],
    [{ puzzle: 13, player: someone }, 404]]) assert.equal(await send("start", body), status); // 13 isn't out yet
  assert.equal(await send("start", undefined, "GET"), 405);
  assert.deepEqual(saved("starts"), []);
  for (const [puzzle, player] of [[12, someone], [12, someone], [12, other], [14, someone]]) assert.equal(await send("start", { puzzle, player }), 200);
  assert.deepEqual(saved("starts"), [[12, someone], [12, other], [14, someone]]);
});

test("shares count once per puzzle and arrivals once per browser, each kind with its own limit", async t => {
  const { send, saved } = await eventSite(t, 3);
  assert.equal(await send("share", { puzzle: 12, player: "x" }), 400);
  assert.equal(await send("share", { puzzle: 13, player: someone }), 404); // not out yet
  assert.equal(await send("constructor", { puzzle: 12, player: someone }), 404);
  for (const path of ["share", "arrival"]) {
    for (const puzzle of [12, 12, 14]) assert.equal(await send(path, { puzzle, player: someone }), 200);
    assert.equal(await send(path, { puzzle: 12, player: other }), 429);
  }
  assert.deepEqual(saved("shares"), [[12, someone], [14, someone]]);
  assert.deepEqual(saved("arrivals"), [[12, someone]]); // only the first link they opened
  assert.equal(await send("start", { puzzle: 12, player: someone }), 200);
  assert.deepEqual(saved("starts"), [[12, someone]]);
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
  assert.equal(await clip(2), 200);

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
