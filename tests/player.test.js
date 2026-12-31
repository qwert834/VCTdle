"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the real player controls without fetching media.
function playerFor(clip, { fixedVolume = false, storage = new Map(), userAgent = "", touch = false, timers = { setTimeout, clearTimeout } } = {}) {
  let video;
  const context = {
    clearRect() {},
    drawImage() {},
  };
  function element(tag) {
    const classes = new Set();
    const classList = {
      add: name => classes.add(name),
      contains: name => classes.has(name),
      toggle(name, on = !classes.has(name)) { classes[on ? "add" : "delete"](name); return on; },
    };
    const node = {
      tag, children: [], isConnected: true, classList, dispatchEvent() {}, attributes: {}, style: { setProperty(name, value) { this[name] = value; } },
      setAttribute(name, value) { this.attributes[name] = value; },
      contains(other) { return this === other || this.children.includes(other); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      querySelector() { return null; },
      insertBefore(child, before) { this.children.splice(this.children.indexOf(before), 0, child); },
      addEventListener(name, fn) { this["on" + name] = fn; },
      removeEventListener(name) { delete this["on" + name]; },
      getContext() { return context; },
      pause() {}, load() {}, removeAttribute() {},
    };
    if (tag === "video") {
      video = node;
      if (fixedVolume) Object.defineProperty(node, "volume", { get: () => 1, set() {} }); // like an iPhone
    }
    // The page keeps a range's value as text and as a number.
    if (tag === "input") Object.defineProperty(node, "valueAsNumber", { get: () => Number(node.value) });
    return node;
  }
  const host = element("div");
  const document = { createElement: element, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../player.js"), "utf8"),
    {
      window, document, Event, ...timers, navigator: { userAgent }, matchMedia: query => ({ matches: query === "(hover: none)" ? touch : true }),
      localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    });
  const player = window.createPlayer(host, { clip });
  return { player, host, video, document };
}

test("Firefox on Android shows the video itself", () => {
  const firefox = "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0";
  const chrome = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
  const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0";
  const shows = (userAgent) => {
    const shown = playerFor({ file: "test.mp4", censored: true }, { userAgent }).host.children[0];
    assert.equal(shown.className, "clip-frame");
    assert.equal(typeof shown.onclick, "function");
    return shown.tag;
  };
  assert.equal(shows(firefox), "video");
  assert.equal(shows(chrome), "canvas");
  assert.equal(shows(desktop), "canvas");
});

test("a tap shows or hides the controls, and a mouse click plays or pauses", () => {
  const open = touch => {
    const { host, video } = playerFor({ file: "test.mp4" }, { touch });
    const [frame, , controls] = host.children;
    let paused = 0;
    controls.children[0].disabled = false; // the clip has loaded
    video.paused = false;
    video.pause = () => { paused++; };
    frame.onclick();
    const bare = host.classList.contains("clip-bare");
    frame.onclick();
    return [bare, host.classList.contains("clip-bare"), paused];
  };
  assert.deepEqual(open(true), [true, false, 0]);
  assert.deepEqual(open(false), [false, false, 2]);
});

test("on a touch screen the controls hide after 3 seconds of playing", () => {
  let waiting;
  const timers = {
    setTimeout(run, ms, ...args) { if (ms === 3000) waiting = () => run(...args); return ms; },
    clearTimeout() { waiting = undefined; },
  };
  const open = touch => {
    waiting = undefined;
    const { host, video } = playerFor({ file: "test.mp4" }, { touch, timers });
    video.requestVideoFrameCallback = () => 0;
    video.cancelVideoFrameCallback = () => {};
    const set = paused => { video.paused = paused; video[paused ? "onpause" : "onplay"](); };
    return { set, controls: host.children[2], bare: () => host.classList.contains("clip-bare") };
  };
  const { set, controls, bare } = open(true);
  set(false);
  waiting();
  assert.equal(bare(), true);
  set(true);
  assert.deepEqual([bare(), waiting], [false, undefined]); // a paused clip keeps them
  set(false);
  controls.onpointerdown();
  assert.equal(waiting, undefined); // and so does a finger on them
  controls.onpointerup();
  waiting();
  assert.equal(bare(), true);

  open(false).set(false);
  assert.equal(waiting, undefined); // a mouse shows them by pointing
});

test("fullscreen keeps the player controls and follows browser exits", async () => {
  const { host, video, document } = playerFor({ file: "test.mp4" });
  const [frame, , controls] = host.children;
  const fullscreen = controls.children.at(-1);
  host.requestFullscreen = async () => {
    document.fullscreenElement = host;
    host.onfullscreenchange();
  };
  document.exitFullscreen = async () => {
    document.fullscreenElement = null;
    host.onfullscreenchange();
  };
  video.currentTime = 5;
  assert.equal(fullscreen.attributes["aria-label"], "Enter fullscreen");
  await fullscreen.onclick();
  assert.equal(document.fullscreenElement, host);
  assert.equal(frame.tag, "canvas");
  assert.equal(fullscreen.attributes["aria-label"], "Exit fullscreen");
  await fullscreen.onclick();
  assert.equal(document.fullscreenElement, null);
  await fullscreen.onclick();
  await document.exitFullscreen(); // browser Escape
  assert.equal(fullscreen.title, "Enter fullscreen");
  assert.equal(video.currentTime, 5);
});

test("denied fullscreen fills the page and Escape restores it", async () => {
  const { host, document } = playerFor({ file: "test.mp4" });
  const fullscreen = host.children[2].children.at(-1);
  const classes = new Set();
  host.classList.toggle = (name, on) => on ? classes.add(name) : classes.delete(name);
  const keys = new EventTarget();
  document.addEventListener = keys.addEventListener.bind(keys);
  document.removeEventListener = keys.removeEventListener.bind(keys);
  host.requestFullscreen = async () => { throw new Error("Blocked"); };
  await fullscreen.onclick();
  assert.ok(classes.has("clip-expanded"));
  keys.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(classes.size, 0);
  assert.equal(fullscreen.title, "Enter fullscreen");
  delete host.requestFullscreen;
  await fullscreen.onclick();
  assert.equal(fullscreen.title, "Exit fullscreen");
  await fullscreen.onclick();
  assert.equal(classes.size, 0);
});

test("playback icons and accessible labels follow playback and seeking", () => {
  const { host, video } = playerFor({ file: "test.mp4" });
  const [, center, controls] = host.children;
  const [toggle, seek] = controls.children;
  Object.assign(video, { paused: true, duration: 10, currentTime: 0,
    requestVideoFrameCallback() { return 1; }, cancelVideoFrameCallback() {} });
  video.onloadedmetadata();
  assert.equal(toggle.attributes["aria-label"], "Play");
  video.paused = false;
  video.onplay();
  assert.equal(toggle.attributes["aria-label"], "Pause");
  video.paused = true;
  video.onpause();
  assert.equal(toggle.attributes["aria-label"], "Play");
  video.onended();
  assert.equal(toggle.attributes["aria-label"], "Replay");
  assert.equal(center.attributes["aria-label"], "Replay");
  assert.equal(seek.style["--at"], 1);
  seek.value = 2;
  seek.oninput();
  assert.equal(toggle.attributes["aria-label"], "Play");
  assert.equal(center.attributes["aria-label"], "Play");
  assert.equal(seek.style["--at"], 0.2);
});

test("optional audio keeps the pre-blurred file until the solve", () => {
  const { player, host, video } = playerFor({ file: "test.mp4", reveal: "clear.mp4", start: 1, end: 10 });
  Object.assign(video, { videoWidth: 160, videoHeight: 90, duration: 11, readyState: 2 });
  video.onloadedmetadata();
  video.onloadeddata();
  const speaker = host.children.at(-1).children[3];
  const [sound] = speaker.children;
  assert.equal(speaker.hidden, true);
  sound.onclick();
  assert.equal(video.muted, true);
  player.setAccess({ solved: false, canUnmute: true });
  assert.equal(speaker.hidden, false);
  assert.equal(video.muted, true);
  sound.onclick();
  assert.equal(video.muted, false);
  player.showNames(true);
  assert.equal(player.canReveal, false);
  assert.equal(video.src, "test.mp4");
  player.setAccess({ solved: true, canUnmute: true });
  assert.equal(player.canReveal, true);
  assert.equal(video.src, "test.mp4");
  player.showNames(true);
  assert.equal(video.src, "clear.mp4");
  player.showNames(false);
  assert.equal(video.src, "test.mp4");
});

test("the automatic replay turns sound on only when the unblurred file loads", async () => {
  const { player, video, host } = playerFor({ file: "test.mp4", reveal: "clear.mp4" });
  host.querySelector = () => null;
  video.readyState = 2;
  player.setAccess({ solved: true });
  player.showNames(true, true);
  assert.equal(video.muted, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(video.src, "clear.mp4");
  assert.equal(video.muted, false);
  video.onerror();
  assert.equal(video.src, "test.mp4");
  assert.equal(video.muted, false);
});

test("the first reveal restores volume and later name toggles preserve manual mute", () => {
  for (const reveal of ["clear.mp4", undefined]) {
    const { player, video, host } = playerFor({ file: "test.mp4", reveal });
    host.querySelector = () => null;
    video.readyState = 0;
    const [sound, level] = host.children.at(-1).children[3].children;
    const [volume] = level.children;
    player.setAccess({ solved: true });
    assert.equal(video.muted, true);
    volume.value = 0.4;
    volume.oninput();
    volume.onchange();
    sound.onclick();
    player.showNames(true);
    assert.equal(video.muted, false);
    assert.equal(video.volume, 0.4);
    assert.equal(sound.attributes["aria-label"], "Mute");
    player.showNames(false);
    assert.equal(video.muted, false);
    assert.equal(sound.attributes["aria-label"], "Mute");
    sound.onclick();
    assert.equal(video.muted, true);
    player.showNames(true);
    assert.equal(video.muted, true);
    assert.equal(sound.attributes["aria-label"], "Unmute");
  }
});

test("the volume slider unlocks with the sound and is remembered", async () => {
  const storage = new Map();
  const open = async options => {
    const view = playerFor({ file: "test.mp4", start: 1, end: 10 }, { storage, ...options });
    await new Promise(done => setTimeout(done, 5));
    const speaker = view.host.children.at(-1).children[3];
    const [sound, level] = speaker.children;
    const [volume] = level.children;
    const says = () => sound.attributes["aria-label"];
    const slide = (value, release = true) => {
      volume.value = value;
      volume.oninput();
      if (release) volume.onchange();
    };
    return { ...view, speaker, sound, level, volume, slide, says };
  };
  const { player, video, document, speaker, sound, level, volume, slide, says } = await open();
  assert.equal(speaker.hidden, true);
  slide(0.5);
  assert.equal(video.muted, true); // still locked
  storage.clear();

  player.setAccess({ solved: false, canUnmute: true });
  assert.deepEqual([speaker.hidden, level.hidden], [false, false]);
  assert.equal(volume.value, 0); // muted until asked
  slide(0.4);
  assert.deepEqual([video.muted, video.volume, says()], [false, 0.4, "Mute"]);
  sound.onclick();
  assert.deepEqual([video.muted, volume.value, says()], [true, 0, "Unmute"]);
  sound.onclick();
  assert.deepEqual([video.muted, volume.value], [false, 0.4]);
  // Dragged down to nothing, it mutes, and Unmute goes back to where the drag began.
  slide(0.05, false);
  slide(0);
  assert.deepEqual([video.muted, says()], [true, "Unmute"]);
  sound.onclick();
  assert.deepEqual([video.muted, video.volume], [false, 0.4]);

  // A tap opens the slider without muting. With the slider up, the next tap mutes.
  const tap = () => { sound.onpointerdown({ pointerType: "touch" }); sound.onclick(); document.activeElement = sound; };
  tap();
  assert.equal(video.muted, false);
  tap();
  assert.equal(video.muted, true);
  document.activeElement = null;
  tap();
  assert.equal(video.muted, false); // opens it and unmutes

  const next = await open();
  assert.deepEqual([next.video.muted, next.video.volume], [true, 0.4]);
  const phone = await open({ fixedVolume: true });
  phone.player.setAccess({ solved: false, canUnmute: true });
  assert.deepEqual([phone.speaker.hidden, phone.level.hidden], [false, true]);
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

test("iPhone keeps locked playback muted, then allows native fullscreen without revealing names", async () => {
  const { player, host, video } = playerFor({ file: "test.mp4", reveal: "clear.mp4", start: 1, end: 10 }, { userAgent: "iPhone", touch: true });
  const [frame, , controls] = host.children;
  const fullscreen = controls.children.at(-1);
  let entries = 0;
  Object.assign(video, {
    readyState: 2, duration: 12, paused: true,
    webkitEnterFullscreen() { entries++; },
    webkitExitFullscreen() { this.onwebkitendfullscreen(); },
  });
  video.onloadedmetadata();
  await fullscreen.onclick();
  assert.equal(entries, 0);
  assert.ok(host.classList.contains("clip-expanded"));
  video.muted = false;
  video.onvolumechange();
  assert.equal(video.muted, true);
  frame.onpointerdown({ isPrimary: true, pointerId: 1, clientX: 100, clientY: 20 });
  frame.onpointerup({ pointerId: 1, clientX: 110, clientY: 140 });
  assert.ok(!host.classList.contains("clip-expanded"));

  player.setAccess({ canUnmute: true });
  await fullscreen.onclick();
  assert.equal(entries, 1);
  assert.equal(video.src, "test.mp4");
  assert.equal(video.muted, true);
  assert.equal(fullscreen.title, "Exit fullscreen");
  video.currentTime = 0;
  video.onseeking();
  assert.equal(video.currentTime, 1);
  video.currentTime = 11;
  video.ontimeupdate();
  assert.equal(video.currentTime, 10);
  video.onwebkitendfullscreen();
  assert.equal(fullscreen.title, "Enter fullscreen");
  await fullscreen.onclick();
  assert.equal(entries, 2);
  video.muted = false;
  player.setAccess({ canUnmute: false });
  assert.equal(video.muted, true);
  assert.equal(fullscreen.title, "Enter fullscreen");
});

test("iPhone fullscreen respects manual mute after a reveal and handles native refusal", async () => {
  const { player, host, video } = playerFor({ file: "test.mp4", reveal: "clear.mp4" }, { userAgent: "iPhone" });
  const controls = host.children.at(-1);
  const fullscreen = controls.children.at(-1);
  let file;
  Object.assign(video, { readyState: 2, duration: 12, paused: true, webkitEnterFullscreen() { file = this.src; } });
  player.setAccess({ solved: true });
  player.showNames(true);
  video.onloadedmetadata();
  assert.equal(video.muted, false);
  controls.children[3].children[0].onclick();
  await fullscreen.onclick();
  assert.equal(file, "clear.mp4");
  assert.equal(video.muted, true);
  video.onwebkitendfullscreen();
  video.webkitEnterFullscreen = () => { throw new Error("Unavailable"); };
  await fullscreen.onclick();
  assert.ok(host.classList.contains("clip-expanded"));
});
