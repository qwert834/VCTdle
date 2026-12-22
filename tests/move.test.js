const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const source = readFileSync(join(__dirname, "..", "move.js"), "utf8");

const OLD = "https://vctdle.phlee2007.workers.dev", HOME = "https://vctdle.org";

// Opens an address the way a browser would, with what's saved there
function open(address, saved = {}, referrer = "") {
  const url = new URL(address), seen = { stopped: false };
  const localStorage = Object.defineProperties({ ...saved }, {
    getItem: { value(key) { return Object.hasOwn(this, key) ? this[key] : null; } },
    setItem: { value(key, value) { this[key] = value; } },
  });
  const location = {
    origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash,
    replace: to => { seen.to = to; },
  };
  const window = { stop: () => { seen.stopped = true; } };
  const history = { replaceState: (state, title, to) => { seen.shown = to; } };
  new Function("window", "location", "localStorage", "document", "history", source)(window, location, localStorage, { referrer }, history);
  return { ...seen, saved: { ...localStorage } };
}

const games = { "guess-the-pro:player": '"abc"', "guess-the-pro:daily:2026-12-22:126": '{"guesses":[null,{"name":"é#%&"}]}' };

test("the old address hands its games over to vctdle.org", () => {
  const left = open(OLD + "/#4", { ...games, other: "x" });
  assert.equal(left.stopped, true);
  assert.ok(left.to.startsWith(HOME + "/#moved="));
  const arrived = open(left.to, {}, OLD + "/");
  assert.equal(arrived.to, undefined);
  assert.equal(arrived.shown, "/#4");
  assert.deepEqual(arrived.saved, games); // and nothing that isn't the game's
});

test("without saved games it's a plain link to the same page", () => {
  assert.equal(open(OLD + "/").to, HOME + "/");
  assert.equal(open(OLD + "/?a=1#3").to, HOME + "/?a=1#3");
  assert.equal(open("https://www.vctdle.org/#3").to, HOME + "/#3");
});

test("games already on vctdle.org stay", () => {
  const { to } = open(OLD + "/", games);
  const mine = { "guess-the-pro:player": '"mine"' };
  const arrived = open(to, mine, OLD + "/");
  assert.deepEqual(arrived.saved, { ...games, ...mine });
  assert.equal(arrived.shown, "/");
});

test("links from anywhere else can't change what's saved", () => {
  const { to } = open(OLD + "/#4", games);
  for (const referrer of ["", "https://example.com/", "https://vctdle.phlee2007.workers.dev.example.com/"]) {
    const arrived = open(to, {}, referrer);
    assert.deepEqual(arrived.saved, {});
    assert.equal(arrived.shown, "/#4");
  }
  assert.equal(open(HOME + "/#moved=%", {}, OLD + "/").shown, "/");
});

test("vctdle.org and local copies open as usual", () => {
  for (const address of [HOME + "/#4", "http://127.0.0.1:8765/#4"]) {
    assert.deepEqual(open(address, games), { stopped: false, saved: games });
  }
});
