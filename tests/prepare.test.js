const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, difference, drafts, slice, youtubeId, entry, parseDrafts, excludeUsed, matchNumber, findPlayer, checkpoints } = require("../prepare.js");

test("review jumps flag both sides of changes and stay inside the cut", () => {
  const clip = slice(1, 10, [[0, 0, 100, 100, 3, 5], [0, 0, 10, 10, 5, 10]]);
  assert.deepEqual(checkpoints(clip), [1, 2.96, 3.04, 4.96, 5.04, 9.96]);
});

test("a pronounced cut splits the video and a brief banner gets a padded mask", () => {
  const pixels = new Uint8ClampedArray(320 * 180 * 4);
  const dark = summarize(pixels);
  pixels.fill(225);
  const light = summarize(pixels);
  for (let i = 320 * 20 + 240; i < 320 * 20 + 305; i++) {
    pixels[4 * i + 1] = pixels[4 * i + 2] = 0;
  }
  const banner = summarize(pixels);
  assert.equal(light.banners, false);
  assert.equal(banner.banners, true);
  assert.equal(difference(light, banner), 0);
  const clips = drafts(26, [
    { time: 3, change: 0.9 }, // Too short for an automatic cut.
    { time: 10, change: difference(dark, light) },
    { time: 11, banners: banner.banners }, { time: 11.5, banners: true },
  ]);
  assert.equal(clips.length, 2);
  assert.equal(clips[0].end, 9.75);
  assert.equal(clips[0].end, clips[1].start);
  assert.deepEqual(clips[1].masks.at(-1).slice(-2), [10.5, 12]);
  assert.equal(clips[1].reviewed, false);
});

test("trimmed masks and blackouts retain original video timestamps", () => {
  const masks = [[1, 1, 3, 3, 1, 5], [3, 4, 7, 8, 10, 18], [0, 0, 100, 100, 18, 30]];
  const selected = slice(12, 22, masks);
  const source = { file: "clips/test.mp4", youtube: "example_123" };
  assert.deepEqual(entry(selected, source), {
    clip: { ...source, start: 12, end: 22 },
    blurs: [[3, 4, 7, 8, 12, 18]],
    hide: [[18, 22]], tags: []
  });
  assert.equal(masks[1][4], 10);
});

test("only recognized video links produce a YouTube ID", () => {
  assert.equal(youtubeId("https://www.youtube.com/watch?v=example_123&t=9"), "example_123");
  assert.equal(youtubeId("https://youtu.be/example_123"), "example_123");
  assert.equal(youtubeId("https://youtube.com/shorts/example_123"), "example_123");
  assert.equal(youtubeId("https://example.com/watch?v=example_123"), "");
  assert.equal(youtubeId("https://youtube.com/watch?v=bad"), "");
});

test("draft import restores approved clips and rejects invalid or overlapping ranges", () => {
  const clips = drafts(20, [{ time: 10, change: 1 }]);
  clips[0].reviewed = true;
  const rows = clips.map(c => ({ ...entry(c, { file: "test.mp4" }), reviewed: c.reviewed }));
  assert.deepEqual(parseDrafts(rows, 20), clips);
  assert.throws(() => parseDrafts(rows, 19));
  assert.throws(() => parseDrafts(rows.slice().reverse(), 20));
  assert.throws(() => parseDrafts([{ ...rows[0], blurs: [[95, 1, 10, 2]] }], 20));
});

test("reserved footage may span two cuts or bisect a single highlight", () => {
  const c = { ...slice(0, 20, [[1, 2, 8, 4, 0, 20]]), reviewed: true };
  const untouched = slice(21, 29, []);
  const split = excludeUsed([c, untouched], [{ start: 8, end: 14 }]);
  assert.deepEqual(split.map(p => [p.start, p.end]), [[0, 8], [14, 20], [21, 29]]);
  assert.deepEqual(split[0].masks[0].slice(4), [0, 8]);
  assert.equal(split[1].reviewed, false);
  assert.equal(split[2], untouched);
  assert.ok(c.reviewed);
  const remaining = excludeUsed([c, untouched], [{start: 18, end: 24}]);
  assert.deepEqual(remaining.map(p => [p.start, p.end]), [[0, 18], [24, 29]]);
  // A piece shorter than a second is dropped.
  assert.deepEqual(excludeUsed([c, untouched], [{ start: 0.5, end: 28.5 }]), []);
  assert.deepEqual(excludeUsed([c], [{ start: 1, end: 19 }]).map(p => [p.start, p.end]), [[0, 1], [19, 20]]);
});

test("identify matches and resolve player names without guessing between namesakes", () => {
  assert.equal(matchNumber("https://www.vlr.gg/348462/some-title/?map=1"), "348462");
  assert.equal(matchNumber("vlr.gg/348462"), "348462");
  assert.equal(matchNumber("https://vlr.gg/player/123"), "");
  const people = [{id: "4", name: "Alex", aliases: ["Old"]}, {id: "8", name: "alex"}];
  assert.equal(findPlayer("Alex", people), undefined);
  assert.equal(findPlayer("OLD", people), people[0]);
  assert.equal(findPlayer("8", people), people[1]);
});

test("a draft round trip preserves identity and masks without copying arbitrary properties", () => {
  const info = {matchId: "348462", map: "Icebox", agent: "Jett", round: 30,
    player: {id: "21328", name: "Wo0t"}, event: "VCT 2024 Masters Shanghai"};
  const draft = { ...slice(2, 5, [[1, 3, 5, 6, 2, 5]]), info };
  const row = entry(draft, {file: "demo.mp4"});
  assert.deepEqual(parseDrafts([{...row, id: 100, date: "2030-01-01"}], 10), [draft]);
});
