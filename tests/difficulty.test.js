"use strict";
// Run with node --test tests/difficulty.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
require("../difficulty.js");
const { fromResults } = globalThis.VCTDifficulty;

test("players' results set the difficulty once 20 have finished", () => {
  assert.equal(fromResults(null), null);
  assert.equal(fromResults({ players: 19, solved: 19, guesses: 19 }), null);
  assert.equal(fromResults({ players: 20, solved: 20, guesses: 20 }).label, "Iron");
});

test("more guesses and more people giving up make a puzzle harder, from Iron to Radiant", () => {
  const rank = (solved, average) => {
    const { level, label } = fromResults({ players: 100, solved, guesses: solved * average });
    return [level, label];
  };
  assert.deepEqual(rank(100, 1.2), [1, "Iron"]);
  assert.deepEqual(rank(100, 4.25), [4, "Gold"]);
  assert.deepEqual(rank(80, 4.25), [5, "Platinum"]); // the same guesses, but a fifth gave up
  assert.deepEqual(rank(60, 7), [9, "Radiant"]);
  assert.deepEqual(rank(0, 0), [9, "Radiant"]);
});

test("the average only counts the guesses of those who solved it", () => {
  const { average, solvedShare } = fromResults({ players: 40, solved: 30, guesses: 100 });
  assert.deepEqual([average, solvedShare], [3.3, 0.75]);
});
