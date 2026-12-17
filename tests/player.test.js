"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the real player controls without fetching media or starting YouTube.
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
    };
    if (tag === "video") video = node;
    return node;
  }
  const host = element("div");
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../player.js"), "utf8"),
    { window, document: { createElement: element }, Event, location: { hostname: "example.test" } });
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

test("YouTube is an external link only after a solve, even for censored sources", () => {
  for (const censored of [false, true]) {
    const { player, host } = playerFor({ youtube: "RIk9HWTy_9w", start: 388.5, censored });
    const link = () => host.children[0].children.find(el => el.tag === "a");
    assert.equal(link(), undefined);
    player.setAccess({ solved: false, canUnmute: true });
    assert.equal(link(), undefined);
    player.setAccess({ solved: true, canUnmute: true });
    assert.equal(link().href, "https://www.youtube.com/watch?v=RIk9HWTy_9w&t=388");
    assert.equal(link().rel, "noopener noreferrer");
  }
});

test("invalid video IDs do not create links", () => {
  const { player, host } = playerFor({ youtube: "invalid&other" });
  player.setAccess({ solved: true, canUnmute: true });
  assert.ok(!host.children[0].children.some(el => el.tag === "a"));
});
