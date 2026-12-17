const test = require("node:test");
const assert = require("node:assert/strict");
require("../rules.js");
require("../saves.js");
const days = ["2026-12-17", "2026-12-16", "2026-12-15"].map((date, id) => ({ date, id }));
const solved = { guesses: [{ key: "vlr:12", name: "Demo" }], dailyResult: "won" };
const fixture = () => {
  const db = new Map();
  const storage = {
    getItem: key => db.get(key) ?? null,
    setItem: (key, value) => db.set(key, value),
    removeItem: key => db.delete(key),
  };
  const notes = [];
  const saves = VCTSaves.create(storage, days, message => notes.push(message));
  return { db, storage, notes, saves };
};

test("daily starts count, archive solves do not repair streaks", () => {
  const daily = VCTRules.takeTurn({ guesses: [] }, null, { key: "a" }, true);
  const archive = VCTRules.takeTurn(daily, { key: "a" }, { key: "a" }, false);
  const stats = games => VCTRules.stats(days, days[0].date, p => games[p.id]);
  assert.deepEqual(stats([daily, solved, solved]), { played: 3, wins: 2, streak: 2, best: 2, spread: { 1: 2 } });
  assert.deepEqual(stats([{}, archive, solved]), { played: 2, wins: 1, streak: 0, best: 1, spread: { 1: 1 } });
});

test("backup restores known saves only and respects intervening writes", () => {
  const { saves, db } = fixture();
  db.set("unrelated", "ignored");
  saves.write(days[0], solved);
  saves.write(days[1], { guesses: [null] });
  const backup = saves.backup();
  saves.reset();
  assert.equal(db.get("unrelated"), "ignored");
  const plan = saves.preview(backup);
  saves.write(days[1], solved);
  assert.equal(saves.merge(plan), 1);
  assert.equal(saves.read(days[1]).dailyResult, "won");
  assert.equal(saves.preview(backup).skipped, 2);
  const data = JSON.parse(backup);
  data.games[0].key = "unrelated";
  assert.throws(() => saves.preview(JSON.stringify(data)));
  assert.throws(() => saves.preview("{}"));
});

test("corruption, quota exhaustion and a failed merge do not break play", () => {
  const { db, saves, storage, notes } = fixture();
  saves.write(days[0], solved);
  saves.write(days[1], solved);
  const backup = saves.backup();
  saves.reset();
  storage.setItem = (key, value) => {
    if (db.size) throw new Error("No space");
    db.set(key, value);
  };
  assert.throws(() => saves.merge(saves.preview(backup)));
  assert.equal(db.size, 0);
  db.set(VCTSaves.key(days[0]), "{");
  assert.deepEqual(saves.read(days[0]), { guesses: [] });
  saves.write(days[1], solved);
  assert.equal(saves.read(days[1]).dailyResult, "won");
  assert.equal(notes.length, 2);
});

test("import removes extra fields, rejects duplicate records and limits work", () => {
  const { saves } = fixture();
  const key = VCTSaves.key(days[0]);
  const item = { key, game: { guesses: [{ key: "vlr:12", name: "Demo", photo: "unused" }], private: true } };
  const plan = games => saves.preview(JSON.stringify({ format: "VCTdle", version: 1, games }));
  assert.throws(() => plan([item, item]));
  assert.throws(() => plan([{ key, game: { guesses: Array(5001).fill(null) } }]));
  assert.throws(() => plan([{ key, game: { guesses: [null], dailyResult: "won" } }]));
  assert.equal(saves.merge(plan([item])), 1);
  assert.deepEqual(saves.read(days[0]), { guesses: [{ key: "vlr:12", name: "Demo" }] });
});
