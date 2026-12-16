"use strict";
// Run with node --test tests/rules.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("../rules.js");
const rules = globalThis.VCTRules;

const players = [
  { id: "1", name: "Mover", aliases: ["Old"], country: "Spain", teams: ["KRÜ Esports", "FNATIC"], regions: ["Americas", "EMEA"], roles: ["Duelist", "Sentinel"] },
  { id: "2", name: "Loyal", country: "Spain", teams: ["FNATIC"], regions: ["EMEA"], roles: ["Duelist"] },
  { id: "3", name: "Other", country: "Japan", teams: ["ZETA DIVISION"], regions: ["Pacific"], roles: [] },
  { id: "4", name: "Loyal", country: "Japan", teams: ["DRX"], regions: ["Pacific"], roles: ["Initiator"] },
];
const states = (guess, answer) => {
  const { players: all, solution } = rules.roster(players, answer);
  return rules.results(all.find(p => p.key === "vlr:" + guess), solution).map(r => r.state).join(" ");
};

test("columns are team, country, region and role, in that order", () => {
  const { players: all, solution } = rules.roster(players, { id: "2", name: "Loyal" });
  assert.deepEqual(rules.results(all[0], solution).map(r => r.label), ["Team", "Country", "Region", "Role"]);
});

test("every team and region counts, and some overlap is a partial match", () => {
  assert.equal(states("1", { id: "2", name: "Loyal" }), "partial hit partial partial");
  assert.equal(states("3", { id: "2", name: "Loyal" }), "miss miss miss miss");
  assert.equal(states("2", { id: "2", name: "Loyal" }), "hit hit hit hit");
});

test("the answer is found by id when two players share a name", () => {
  assert.equal(rules.roster(players, { id: "4", name: "Loyal" }).solution.team, "DRX");
});

test("an answer missing from the list can still be guessed", () => {
  const { players: all, solution } = rules.roster(players, { name: "New", team: "Sentinels", region: "Americas", country: "Canada", role: "Duelist" });
  assert.equal(all.length, 5);
  assert.deepEqual(solution.values.team, ["Sentinels"]);
});

test("each miss unlocks the next clue, and sound comes with the last guess", () => {
  const all = ["intel", "frame", "video"];
  const shown = misses => rules.clues(all, misses, false).join(" ");
  assert.deepEqual([0, 1, 2, 3, 6].map(shown), ["intel", "intel frame", "intel frame video", "intel frame video", "intel frame video"]);
  assert.equal(rules.GUESSES, 7);
  assert.deepEqual([0, 5, 6].map(misses => rules.hasSound(misses, false)), [false, false, true]);
  // A finished game has everything.
  assert.deepEqual(rules.clues(all, 0, true), all);
  assert.equal(rules.hasSound(0, true), true);
  // A puzzle with only a clip starts with it.
  assert.deepEqual(rules.clues(["video"], 0, false), ["video"]);
});

test("every puzzle's agent, map, event and still can be shown", () => {
  globalThis.window = {};
  require("../puzzles.js");
  require("../intel.js");
  const { PUZZLES, INTEL } = globalThis.window;
  delete globalThis.window;
  for (const puzzle of PUZZLES) {
    if (puzzle.agent) assert.ok(INTEL.agents[puzzle.agent], `${puzzle.id}: ${puzzle.agent}`);
    if (puzzle.map) assert.ok(INTEL.maps[puzzle.map], `${puzzle.id}: ${puzzle.map}`);
    if (puzzle.agent || puzzle.map) assert.ok(INTEL.events[puzzle.event], `${puzzle.id}: ${puzzle.event}`);
    if (puzzle.still) assert.ok(fs.existsSync(path.join(__dirname, "..", puzzle.still)), `${puzzle.id}: ${puzzle.still}`);
  }
});

test("the archive has every day back to the first, newest first", () => {
  const released = [{ id: 2, date: "2026-12-15" }, { id: 1, date: "2026-12-14" }];
  const days = rules.calendar(released, "2026-12-16", "2026-08-23");
  assert.equal(days.length, 116);
  assert.equal(days[0].date, "2026-12-16");
  assert.equal(days.at(-1).date, "2026-08-23");
  assert.equal(new Set(days.map(day => day.date)).size, 116);
  assert.deepEqual(days.filter(day => day.puzzle).map(day => [day.date, day.puzzle.id]), [["2026-12-15", 2], ["2026-12-14", 1]]);
  // A puzzle from before the first day still shows, and so does one when there is no first day.
  assert.equal(rules.calendar([{ date: "2026-08-01" }], "2026-12-16", "2026-08-23").at(-1).date, "2026-08-01");
  assert.equal(rules.calendar(released, "2026-12-16").length, 3);
});

test("search ignores accents and finds earlier names", () => {
  assert.equal(rules.normalize(" KRÜ "), "kru");
  assert.deepEqual(rules.names(players[0]), ["mover", "old"]);
});

test("search reads numbers as letters", () => {
  assert.deepEqual(rules.searchNames({ name: "Wo0t" }), ["wo0t", "woot", "woot"]);
  assert.deepEqual(rules.searchNames({ name: "ANGE1" }), ["ange1", "angei", "angel"]);
});
