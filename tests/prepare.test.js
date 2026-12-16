const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, difference, drafts, slice, youtubeId, entry, parseDrafts } = require("../prepare.js");

test("a pronounced cut splits the compilation and a brief banner gets a padded mask", () => {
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
  const source = { file: "clips/test.mp4", youtube: "RIk9HWTy_9w" };
  assert.deepEqual(entry(selected, source), {
    clip: { ...source, start: 12, end: 22 },
    blurs: [[3, 4, 7, 8, 12, 18]],
    hide: [[18, 22]], tags: []
  });
  assert.equal(masks[1][4], 10);
});

test("only recognized video links produce a YouTube ID", () => {
  assert.equal(youtubeId("https://www.youtube.com/watch?v=RIk9HWTy_9w&t=9"), "RIk9HWTy_9w");
  assert.equal(youtubeId("https://youtu.be/RIk9HWTy_9w"), "RIk9HWTy_9w");
  assert.equal(youtubeId("https://youtube.com/shorts/RIk9HWTy_9w"), "RIk9HWTy_9w");
  assert.equal(youtubeId("https://example.com/watch?v=RIk9HWTy_9w"), "");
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
