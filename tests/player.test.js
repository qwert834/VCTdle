"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the real player controls without fetching media.
function playerFor(clip) {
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
      pause() {}, load() {}, removeAttribute() {},
    };
    if (tag === "video") video = node;
    return node;
  }
  const host = element("div");
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../player.js"), "utf8"),
    { window, document: { createElement: element }, Event });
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

function checkError({ player, host }) {
  assert.equal(host.children.length, 1);
  const message = host.children[0];
  assert.equal(message.textContent, "Unable to load video.");
  assert.equal(message.children.length, 0);
  player.setAccess({ solved: true, canUnmute: true });
  assert.equal(player.canReveal, false);
  assert.equal(host.children[0], message);
}

test("a failed clip displays only a generic error, even after solving", () => {
  const view = playerFor({ file: "clips/clip-001.mp4", youtube: "credit" });
  view.video.onerror();
  checkError(view);
});

test("missing clips and invalid time ranges use the same error", () => {
  checkError(playerFor({}));
  const view = playerFor({ file: "clips/clip-001.mp4", start: 10 });
  view.video.duration = 5;
  view.video.onloadedmetadata();
  checkError(view);
});
