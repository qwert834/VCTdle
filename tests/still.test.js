const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync(require.resolve("../still.js"), "utf8");
const file = new Blob(["video"]);
const clip = { start: 5, end: 9 };

function decoder(overrides = {}) {
  const log = [];
  const video = {
    videoWidth: 1920, videoHeight: 1080, duration: 10, readyState: 2,
    set src(url) { this.onloadedmetadata(); },
    set currentTime(t) { this.time = t; this.onseeked(); },
    get currentTime() { return this.time || 0; },
    removeAttribute() {}, load() {},
    ...overrides,
  };
  const canvas = {
    getContext() { return this; },
    drawImage(media) { log.push(["draw", media.currentTime, this.width, this.height]); },
    fillRect(...rect) { log.push(rect); },
    toBlob(done, type) { log.push(type); done(new Blob(["encoded"], { type })); },
  };
  const window = {};
  vm.runInNewContext(script, {
    window, Blob, setTimeout, clearTimeout,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: url => log.push(["revoke", url]) },
    document: { createElement: tag => tag === "video" ? video : canvas },
  });
  return { capture: puzzle => window.captureStill(file, { clip, ...puzzle }), log };
}

test("capture composites static, timed and interpolated masks before encoding", async () => {
  const { capture, log } = decoder();
  const blob = await capture({
    blurs: [[0, 0, 10, 10], [25, 25, 10, 10, 5, 7], [80, 80, 10, 10, 2, 5]],
    tags: [[[4, 30, 40, 15, 15], [6, 70, 60, 5, 5]]],
    hide: [[0, 5]],
  });
  assert.equal(blob.type, "image/jpeg");
  assert.deepEqual(log, [
    ["draw", 5, 1280, 720], [0, 0, 129, 73], [320, 180, 129, 73],
    [640, 360, 129, 73], "image/jpeg", ["revoke", "blob:test"],
  ]);
});

test("uncovered, malformed and blacked-out first frames never reach the encoder", async () => {
  const { capture, log } = decoder();
  await assert.rejects(capture({ blurs: [[0, 0, 15, 15, 6, 8]] }), /first frame/);
  await assert.rejects(capture({ tags: [[[7, 20, 20, 5, 5]]] }), /first frame/);
  await assert.rejects(capture({ blurs: [[99, 0, 10, 10]] }), /invalid/);
  await assert.rejects(capture({ blurs: [[0, 0, 20, 20]], hide: [[5, 6]] }), /blackout/);
  assert.deepEqual(log, []);
});

test("wrong aspect ratio and truncated sources are released without exporting", async () => {
  for (const options of [{ videoHeight: 1440 }, { duration: 8 }]) {
    const { capture, log } = decoder(options);
    await assert.rejects(capture({ blurs: [[0, 0, 20, 20]] }), /16:9|whole clip/);
    assert.deepEqual(log, [["revoke", "blob:test"]]);
  }
});
