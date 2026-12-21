"use strict";
// Run with node --test tests/difficulty.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
require("../difficulty.js");
const { MODEL, rate } = globalThis.VCTDifficulty;
const { VCTDifficulty } = globalThis;
const hardest = MODEL.levels.length;

// Inputs are built from the model, so these tests still hold after its numbers are updated.
const sites = Object.keys(MODEL.clip.platforms);
const networks = Object.keys(MODEL.player.platforms);
const usual = ({ platforms }) => Object.values(platforms).reduce((total, p) => total + p.worth * p.typical, 0);

// A post with ordinary numbers for its platform, times a scale.
function post(platform, scale = 1) {
  const { typical, rates } = MODEL.clip.platforms[platform];
  const counts = Object.entries(rates).map(([signal, perView]) => [signal, Math.round(typical * perView * scale)]);
  return { platform, ...Object.fromEntries(counts) };
}
// Posts and followers in the usual mix that add up to a given audience.
const posts = total => sites.map(name => post(name, total / usual(MODEL.clip)));
const followers = total => Object.fromEntries(networks.map(name =>
  [name, Math.round(MODEL.player.platforms[name].typical * total / usual(MODEL.player))]));
const middle = ({ low, high }) => Math.sqrt(low * high);
const ordinary = { posts: posts(middle(MODEL.clip)), followers: followers(middle(MODEL.player)) };
const fame = (puzzle, changes = {}) => rate({ ...ordinary, ...puzzle, ...changes }).fame;
const near = (a, b, most, message) => assert.ok(Math.abs(a - b) < most, `${message}: ${a} and ${b}`);
// Networks that are enough to rate a player without any other number.
const enough = networks.filter(name => {
  const { worth, typical } = MODEL.player.platforms[name];
  return worth * typical / usual(MODEL.player) >= MODEL.player.enough;
});

const famousClip = posts(MODEL.clip.high * 1.1);
const famousPlayer = followers(MODEL.player.high * 1.1);
const obscureClip = posts(MODEL.clip.low / 2);
const obscurePlayer = followers(MODEL.player.low / 2);

test("the model's numbers make sense together", () => {
  assert.equal(MODEL.blend.clip + MODEL.blend.player, 1);
  const cuts = MODEL.levels.map(level => level.from);
  assert.deepEqual(cuts, [...cuts].sort((a, b) => b - a));
  assert.equal(cuts.at(-1), 0);
  // The card finds each rank's icon by its place in this list.
  assert.deepEqual(MODEL.levels.map(level => level.label),
    ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal", "Radiant"]);
  for (const part of [MODEL.clip, MODEL.player]) {
    assert.ok(part.low > 0 && part.high > part.low);
    assert.ok(part.fill >= 0 && part.fill < 1);
    assert.ok(Object.values(part.platforms).every(p => p.worth > 0 && p.typical > 0));
  }
  assert.ok(MODEL.player.enough > 0 && MODEL.player.enough <= 1);
  assert.ok(enough.length);
  for (const { rates } of Object.values(MODEL.clip.platforms)) {
    assert.equal(rates.views, 1);
    assert.ok(Object.entries(rates).every(([signal, perView]) => perView > 0 && MODEL.signals[signal] > 0));
  }
});

test("a famous clip of a famous player is Iron, and the opposite is Radiant", () => {
  const easy = rate({ posts: famousClip, followers: famousPlayer });
  assert.deepEqual(easy, { level: 1, label: "Iron", fame: 100, parts: { clip: 100, player: 100 }, coverage: 1 });
  const hard = rate({ posts: obscureClip, followers: obscurePlayer });
  assert.deepEqual(hard, { level: hardest, label: "Radiant", fame: 0, parts: { clip: 0, player: 0 }, coverage: 1 });
});

test("the score is halfway at the middle of the scale", () => {
  const { level, parts } = rate(ordinary);
  assert.equal(level, (hardest + 1) / 2);
  assert.ok(Math.abs(parts.clip - 50) < 0.5 && Math.abs(parts.player - 50) < 0.5);
});

test("a famous clip or a famous player is enough to make a puzzle easier", () => {
  assert.ok(rate({ posts: famousClip, followers: obscurePlayer }).level < hardest);
  assert.ok(rate({ posts: obscureClip, followers: famousPlayer }).level < hardest);
  assert.ok(fame({ posts: famousClip }) > fame(ordinary));
  assert.ok(fame({ followers: famousPlayer }) > fame(ordinary));
  const clipOnly = fame({ posts: famousClip, followers: obscurePlayer });
  const playerOnly = fame({ posts: obscureClip, followers: famousPlayer });
  assert.equal(Math.sign(clipOnly - playerOnly), Math.sign(MODEL.blend.clip - MODEL.blend.player));
});

test("the blend favours the more famous of the two, by as much as lean says", () => {
  const { clip, player, lean } = MODEL.blend;
  for (const puzzle of [{ posts: famousClip }, { followers: famousPlayer }, { posts: obscureClip }, {}]) {
    const { fame: blended, parts } = rate({ ...ordinary, ...puzzle });
    near(blended, (clip * parts.clip ** lean + player * parts.player ** lean) ** (1 / lean), 0.2, "blend");
  }
});

test("signals that disagree are averaged on a log scale, by their weights", () => {
  const { views, likes } = MODEL.signals;
  for (const platform of sites.filter(name => MODEL.clip.platforms[name].rates.likes)) {
    const { typical, rates } = MODEL.clip.platforms[platform];
    const part = post => rate({ posts: [{ platform, ...post }], followers: ordinary.followers }).parts.clip;
    const mixed = part({ views: typical, likes: typical * 100 * rates.likes });
    near(mixed, part({ views: typical * 100 ** (likes / (views + likes)) }), 0.5, platform);
  }
});

test("every level can be reached", () => {
  const levels = new Set();
  for (let step = 0; step <= 1; step += 0.02) {
    const at = ({ low, high }) => low * (high / low) ** step;
    levels.add(rate({ posts: posts(at(MODEL.clip)), followers: followers(at(MODEL.player)) }).level);
  }
  assert.deepEqual([...levels], MODEL.levels.map((_, i) => hardest - i));
});

test("more of any signal never makes a puzzle harder", () => {
  // With every platform, with only one, and with posts of very different sizes.
  const sets = [ordinary.posts, ...sites.map(name => [post(name)]), sites.map((name, i) => post(name, 10 ** (i - 2)))];
  for (const set of sets) set.forEach((changed, i) => {
    for (const signal of Object.keys(MODEL.clip.platforms[changed.platform].rates)) {
      const line = [0, 1, 10, 1e3, 1e5, 1e7, 1e9].map(count =>
        fame({ posts: set.map((p, j) => i === j ? { ...p, [signal]: count } : p) }));
      assert.deepEqual(line, [...line].sort((a, b) => a - b), changed.platform + " " + signal);
      // In the ordinary mix every signal counts. A tiny post next to a huge one can round away.
      if (set === ordinary.posts) assert.ok(line.at(-1) > line[0], changed.platform + " " + signal);
    }
  });
});

test("more followers never make a puzzle harder", () => {
  const starts = [...networks.map(name => [name, ordinary.followers]), ...enough.map(name => [name, {}])];
  for (const [name, start] of starts) {
    const line = [0, 1, 1e3, 1e5, 1e7, 1e9].map(count => fame({ followers: { ...start, [name]: count } }));
    assert.deepEqual(line, [...line].sort((a, b) => a - b), name);
    assert.ok(line.at(-1) > line[0], name);
  }
});

test("a repost adds reach, even a tiny one on a new platform", () => {
  const start = [post("youtube", 3)];
  for (const name of sites) {
    assert.ok(fame({ posts: [...start, { platform: name, views: 5 }] }) >= fame({ posts: start }), name);
    assert.ok(fame({ posts: [...start, post(name, 3)] }) > fame({ posts: start }), name);
  }
  const reposts = Array.from({ length: 20 }, (_, i) => ({ ...post("youtube"), url: "repost" + i }));
  assert.ok(fame({ posts: reposts }) > fame({ posts: reposts.slice(0, 5) }));
});

test("the same link listed twice counts once", () => {
  const original = { ...post("youtube"), url: "https://youtu.be/a" };
  const other = { ...original, url: "https://youtu.be/b" };
  const once = fame({ posts: [original] });
  assert.equal(fame({ posts: [original, { ...original }] }), once);
  // When the copies differ, the larger one counts, whichever comes first.
  const older = { ...post("youtube", 0.1), url: original.url };
  assert.equal(fame({ posts: [original, older] }), once);
  assert.equal(fame({ posts: [older, original] }), once);
  assert.ok(fame({ posts: [original, other] }) > once);
});

test("unknown isn't zero", () => {
  for (const platform of sites) {
    const signals = Object.keys(MODEL.clip.platforms[platform].rates);
    for (const signal of signals.length > 1 ? signals : []) {
      const only = { ...post(platform), [signal]: null };
      const unknown = fame({ posts: [only] });
      assert.ok(unknown > fame({ posts: [{ ...only, [signal]: 0 }] }), platform + " " + signal);
      delete only[signal];
      assert.equal(fame({ posts: [only] }), unknown);
    }
  }
  for (const name of networks) {
    const unknown = fame({ followers: { ...ordinary.followers, [name]: null } });
    assert.ok(unknown > fame({ followers: { ...ordinary.followers, [name]: 0 } }), name);
  }
});

test("leaving out ordinary signals changes nothing", () => {
  for (const platform of sites) {
    const full = post(platform, 10);
    for (const signal of Object.keys(MODEL.clip.platforms[platform].rates)) {
      const only = { platform, [signal]: full[signal] };
      near(fame({ posts: [only] }), fame({ posts: [full] }), 1, platform + " " + signal);
    }
  }
});

test("adding a platform with ordinary numbers barely moves the score", () => {
  // Whichever platform we found first, the rest of an ordinary play should be no surprise.
  for (const scale of [0.3, 1, 5]) for (const first of sites) {
    const before = fame({ posts: [post(first, scale)] });
    for (const name of sites) if (name !== first) {
      near(fame({ posts: [post(first, scale), post(name, scale)] }), before, 3.5, first + " and " + name);
    }
    near(fame({ posts: sites.map(name => post(name, scale)) }), before, 3.5, first + " and the rest");
  }
  for (const name of networks) {
    const before = fame({ followers: { ...ordinary.followers, [name]: null } });
    assert.ok(Math.abs(fame(ordinary) - before) < 3, name);
  }
});

test("coverage grows as numbers are filled in", () => {
  const { coverage: some } = rate({ posts: [{ platform: "youtube", views: 1000 }], followers: { x: 1000 } });
  const { coverage: more } = rate({ posts: [post("youtube")], followers: { x: 1000, twitch: 0 } });
  assert.ok(some > 0 && some < more && more < 1);
  assert.equal(rate(ordinary).coverage, 1);
  assert.equal(rate({ posts: ordinary.posts }).coverage, MODEL.blend.clip);
  assert.equal(rate({ followers: ordinary.followers }).coverage, MODEL.blend.player);
  assert.equal(rate({}).coverage, 0);
});

test("a clip we found no post of gets the hardest level", () => {
  const empty = { level: hardest, label: "Radiant", fame: null, parts: { clip: null, player: null }, coverage: 0 };
  assert.deepEqual(rate({ posts: [], followers: {} }), empty);
  // A link without any numbers is no better, and neither is a famous player.
  for (const posts of [[], [{ platform: "youtube", url: "a", views: null }]]) {
    assert.deepEqual(rate({ posts, followers: famousPlayer }),
      { ...empty, parts: { clip: null, player: 100 }, coverage: MODEL.blend.player });
  }
  // One number from a post is enough for a real rating.
  assert.ok(rate({ posts: [{ platform: "youtube", views: MODEL.clip.high }], followers: famousPlayer }).level < hardest);
});

test("a player we know too little about isn't rated", () => {
  const clipOnly = rate({ posts: ordinary.posts, followers: { x: null } });
  assert.equal(clipOnly.level, null);
  assert.equal(clipOnly.label, "Not rated yet");
  assert.equal(clipOnly.parts.player, null);
  assert.ok(clipOnly.parts.clip > 0);
  for (const name of networks) {
    for (const count of [0, 500, 1e6]) {
      const { level, parts } = rate({ posts: ordinary.posts, followers: { [name]: count } });
      assert.equal(level !== null, enough.includes(name), name);
      assert.equal(parts.player !== null, enough.includes(name), name);
    }
  }
  assert.equal(typeof rate({ posts: [{ platform: "x", likes: 0 }], followers: { x: 0 } }).level, "number");
});

test("junk is treated as unknown", () => {
  for (const junk of [undefined, null, 5, "text", [], {}]) {
    assert.deepEqual(rate(junk), rate({}));
    assert.deepEqual(rate({ posts: junk, followers: junk }), rate({}));
    assert.equal(rate({ posts: [junk], followers: ordinary.followers }).parts.clip, null);
    assert.equal(rate({ posts: ordinary.posts, followers: junk }).level, null);
  }
  const bad = [-1, NaN, Infinity, "1000", true, {}, [5]];
  for (const value of bad) {
    assert.deepEqual(rate({ posts: [{ platform: "youtube", views: value }], followers: { x: value } }), rate({}));
    assert.equal(fame({ posts: [...ordinary.posts, { platform: "youtube", views: value }] }), fame(ordinary));
    assert.equal(fame({ followers: { ...ordinary.followers, x: value } }), fame({ followers: { ...ordinary.followers, x: null } }));
  }
  for (const platform of ["facebook", "__proto__", "constructor", "", null, undefined]) {
    assert.equal(fame({ posts: [...ordinary.posts, { platform, views: 1e9 }] }), fame(ordinary));
  }
  assert.equal(fame({ followers: { ...ordinary.followers, facebook: 1e9 } }), fame(ordinary));
  const huge = sites.flatMap(platform => Array(3).fill({ platform, views: Number.MAX_VALUE }));
  assert.equal(rate({ posts: huge, followers: famousPlayer }).fame, 100);
});

test("rating doesn't change its input", () => {
  const input = { posts: sites.map(name => Object.freeze(post(name))), followers: Object.freeze({ x: 5 }) };
  Object.freeze(input.posts);
  assert.deepEqual(rate(Object.freeze(input)), rate(input));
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
