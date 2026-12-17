"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the real player controls without fetching media or starting YouTube.
function playerFor(clip, YT) {
  let video, masked;
  const context = {
    clearRect() {},
    drawImage() { masked = false; },
    fillRect() { masked = true; },
  };
  function element(tag) {
    const node = {
      tag, children: [], isConnected: true, classList: { add() {} }, setAttribute() {}, dispatchEvent() {},
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      getContext() { return context; },
    };
    if (tag === "video") video = node;
    return node;
  }
  const host = element("div");
  const window = { YT };
  vm.runInNewContext(fs.readFileSync(require.resolve("../player.js"), "utf8"),
    { window, document: { createElement: element }, Event, YT, setTimeout: () => 0, clearTimeout() {}, location: { origin: "" } });
  const player = window.createPlayer(host, { clip, blurs: [[5, 5, 10, 10]] });
  return { player, host, video, masked: () => masked };
}

test("optional audio does not remove local masks or reveal names", () => {
  const { player, host, video, masked } = playerFor({ file: "test.mp4", start: 1, end: 10 });
  Object.assign(video, { videoWidth: 160, videoHeight: 90, duration: 11, readyState: 2 });
  video.onloadedmetadata();
  video.onloadeddata();
  const sound = host.children.at(-1).children.at(-1);
  assert.equal(sound.hidden, true);
  sound.onclick();
  assert.equal(video.muted, true);
  player.setAccess({ solved: false, canUnmute: true });
  assert.equal(sound.hidden, false);
  assert.equal(video.muted, true);
  sound.onclick();
  assert.equal(video.muted, false);
  player.showNames(true);
  assert.equal(player.canReveal, false);
  assert.equal(masked(), true);
  player.setAccess({ solved: true, canUnmute: true });
  assert.equal(player.canReveal, true);
  assert.equal(masked(), true);
  player.showNames(true);
  assert.equal(masked(), false);
  player.showNames(false);
  assert.equal(masked(), true);
});

test("YouTube stays unavailable until solving, including after the audio unlock", () => {
  const { player, host } = playerFor({ youtube: "example" });
  const buttons = () => host.children[0].children.filter(el => el.tag === "button").map(el => el.textContent);
  assert.deepEqual(buttons(), ["Use local copy"]);
  player.setAccess({ solved: false, canUnmute: true });
  assert.deepEqual(buttons(), ["Use local copy"]);
  player.setAccess({ solved: true, canUnmute: true });
  assert.deepEqual(buttons(), ["Use local copy", "Load YouTube clip"]);
});

test("a censored YouTube clip plays before solving, without YouTube's controls until sound unlocks", () => {
  const loaded = [];
  const YT = { Player: class {
    constructor(slot, options) { loaded.push(options); }
    destroy() {}
  } };
  const { player } = playerFor({ youtube: "example", start: 0, end: 5, censored: true }, YT);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].playerVars.controls, 0);
  let muted = 0;
  loaded[0].events.onStateChange({ target: { mute() { muted++; } } });
  assert.equal(muted, 1);
  player.setAccess({ solved: false, canUnmute: false });
  assert.equal(loaded.length, 1);
  player.setAccess({ solved: false, canUnmute: true });
  assert.equal(loaded.length, 2);
  assert.equal(loaded[1].playerVars.controls, undefined);
  player.setAccess({ solved: true, canUnmute: true });
  assert.equal(loaded.length, 2);
});
