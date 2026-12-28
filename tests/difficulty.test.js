"use strict";
// Run with node --test tests/difficulty.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
require("../difficulty.js");
const { MODEL } = globalThis.VCTDifficulty;

test("live difficulty uses the nine ranks in game icon order", () => {
  assert.deepEqual(MODEL.levels.map(level => level.label),
    ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal", "Radiant"]);
  assert.equal(VCTDifficulty.fromResults({ players: 20, solved: 20, guesses: 20 }).label, "Iron");
});

test("players' results set the difficulty once enough have finished", () => {
  const { enough } = MODEL.results;
  assert.equal(VCTDifficulty.fromResults({ players: enough - 1, solved: enough - 1, guesses: enough - 1 }), null);
  assert.equal(VCTDifficulty.fromResults(null), null);
  const quick = VCTDifficulty.fromResults({ players: 100, solved: 100, guesses: 120 });
  const slow = VCTDifficulty.fromResults({ players: 100, solved: 80, guesses: 320 });
  const nobody = VCTDifficulty.fromResults({ players: 100, solved: 0, guesses: 0 });
  assert.equal(quick.level, 1);
  assert.ok(slow.level > quick.level && slow.level < nobody.level);
  assert.equal(nobody.level, MODEL.levels.length);
});
