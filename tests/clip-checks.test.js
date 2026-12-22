"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { issues, sameSource } = require("../clip-checks.js");

const clip = { file: "clips/Match One.mp4", youtube: "Example_123", start: 10, end: 20 };
const play = {
  id: 4, matchId: "123", map: "Icebox", round: 27, player: { id: "456" },
  clip, blurs: [[0, 0, 99, 8]],
};
const check = (changes, others) => issues({ ...play, ...changes }, others);

test("identity follows the player, match, map and round across different uploads", () => {
  const other = { ...play, clip: { file: "another.mp4", start: 1, end: 4 } };
  assert.match(check({ map: " iceBOX " }, [other]).join(), /already.*#4/);
  for (const changes of [{ player: { id: "789" } }, { matchId: "124" }, { map: "Split" }, { round: 28 }]) {
    assert.deepEqual(check(changes, [other]), []);
  }
});

test("same footage is blocked even before all metadata is entered, but adjacent cuts are allowed", () => {
  assert.equal(sameSource(clip, { file: "Match%20One.mp4" }), true);
  assert.equal(sameSource(clip, { file: "local\\MATCH ONE.MP4?version=2" }), true);
  assert.equal(sameSource(clip, { file: "new.mp4", youtube: clip.youtube }), true);
  assert.equal(sameSource(clip, { youtube: clip.youtube.toLowerCase() }), false);
  assert.equal(sameSource({}, {}), false);
  assert.equal(sameSource(clip, { file: "%xx.mp4" }), false);
  for (const [start, end] of [[9, 11], [10, 20], [12, 16], [19, 21], [9, 21]]) {
    const incomplete = { clip: { file: "match%20one.mp4", start, end } };
    assert.match(issues(incomplete, [play]).join(), /overlaps.*#4/);
  }
  assert.match(check({ player: { id: "789" } }, [play]).join(), /overlaps/);
  for (const [start, end] of [[0, 10], [20, 25]]) {
    assert.deepEqual(check({ round: 28, clip: { youtube: clip.youtube, start, end } }, [play]), []);
  }
});

test("invalid identifiers, sources and cuts are blocked without coercing form values", () => {
  for (const changes of [{ matchId: "0" }, { matchId: "123/abc" }, { map: " " }, { round: 0 },
    { round: 1.5 }, { round: "2" }, { player: { id: "-4" } }, { player: null }, { clip: null }]) {
    assert.ok(check(changes).length, JSON.stringify(changes));
  }
  for (const bad of [{ file: "", youtube: "" }, { file: "test.txt" }, { youtube: "bad" },
    { file: "https://example.com/video.mp4" }, { start: -1 }, { end: 10 }, { start: "5" },
    { start: NaN }, { end: Infinity }]) {
    assert.ok(check({ clip: { ...clip, ...bad } }).length, JSON.stringify(bad));
  }
  assert.deepEqual(check({}), []);
});

test("masks, blackouts and interpolated tags cover the whole cut in source time", () => {
  const partial = {
    blurs: [[2, 2, 8, 4, 17, 25], [2, 2, 8, 4, 3, 12]],
    hide: [[12, 13]],
    tags: [[[13, 1, 1, 8, 4], [17, 80, 50, 8, 4]]],
  };
  assert.deepEqual(check(partial), []);
  assert.deepEqual(check({ blurs: [], tags: [[[8, 0, 0, 5, 5], [25, 95, 95, 5, 5]]] }), []);
  for (const gap of [{ blurs: [] }, { blurs: [[0, 0, 1, 1, 0, 10]] },
    { blurs: [[0, 0, 1, 1, 10, 19.999]] }, { ...partial, hide: [[12, 12.999]] }]) {
    assert.match(check(gap).join(), /unmasked/);
  }
  for (const allBlack of [{ hide: [[12, 21], [9, 12]] }, { blurs: [[0, 0, 100, 100]] },
    { blurs: [[0, 0, 50, 100], [50, 0, 50, 100]] },
    { tags: [[[10, 0, 0, 100, 100], [20, 0, 0, 100, 100]]] }]) {
    assert.match(check(allBlack).join(), /blacked out/);
  }
});

test("only a video marked as censored can go without masks", () => {
  assert.match(check({ blurs: [] }).join(), /unmasked/);
  assert.deepEqual(check({ blurs: [], clip: { ...clip, censored: true } }), []);
});

test("bad rectangles, blackout intervals and tag keyframes cannot hide behind a valid mask", () => {
  for (const box of [null, [1, 2, 3], [0, 0, 0, 10], [-1, 0, 3, 3], [1, 98, 5, 4],
    [0, 0, 1, NaN], [5, 5, 1, 1, 18, 17]]) assert.ok(check({ blurs: [...play.blurs, box] }).length);
  for (const hide of [null, [[5]], [[-1, 2]], [[5, 5]], [[1, Infinity]]]) assert.ok(check({ hide }).length);
  const point = [12, 0, 0, 5, 5];
  for (const tag of [null, [], [point], [point, point], [point, [11, 2, 1, 4, 4]],
    [point, [13, 99, 4, 3, 3]], [point, [14, 2]]]) assert.ok(check({ tags: [tag] }).length);
});

test("every published puzzle has a unique day, ID and play, a roster answer and covered footage", () => {
  const window = {};
  for (const file of ["puzzles.js", "players.js"]) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), { window });
  }
  const { PUZZLES, PLAYERS } = window;
  assert.ok(PUZZLES.length);
  const ids = new Set(), dates = new Set();
  for (const [i, puzzle] of PUZZLES.entries()) {
    const { id, date, player } = puzzle;
    assert.ok(Number.isSafeInteger(id) && id > 0 && !ids.has(id), "Invalid or duplicate puzzle ID " + id);
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(date).toISOString().slice(0, 10), date);
    assert.ok(!dates.has(date), "Duplicate release date " + date);
    ids.add(id);
    dates.add(date);
    assert.deepEqual(issues(puzzle, PUZZLES.slice(0, i)), [], "Check puzzle #" + id);
    assert.match(puzzle.clip.file, /^clips\/(batch \d+\/)?clip-\d+\.mp4$/);
    const answer = PLAYERS.find(p => p.id === player.id);
    assert.ok(answer && (answer.tier1Teams ?? answer.teams).length, "Ineligible player in puzzle #" + id);
  }
});
