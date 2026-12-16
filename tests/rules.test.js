"use strict";
// Run with node --test tests/rules.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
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

test("search ignores accents and finds earlier names", () => {
  assert.equal(rules.normalize(" KRÜ "), "kru");
  assert.deepEqual(rules.names(players[0]), ["mover", "old"]);
});

test("search reads numbers as letters", () => {
  assert.deepEqual(rules.searchNames({ name: "Wo0t" }), ["wo0t", "woot", "woot"]);
  assert.deepEqual(rules.searchNames({ name: "ANGE1" }), ["ange1", "angei", "angel"]);
});
