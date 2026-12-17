// Offline browser contract for the guest game. No network, video decoding or real user data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

function start(storage, hash = "") {
  const elements = new Map(), dialogs = [], menus = [], events = {};
  const html = read("index.html");
  function node(tag) {
    return {
      tag, readyState: 0, children: [], dataset: {}, style: {}, classList: { add() {}, toggle() {} },
      append(...children) { this.children.push(...children); },
      prepend(child) { this.children.unshift(child); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, fn) { this[name] = fn; },
      dispatchEvent(e) { this[e.type]?.(e); },
      setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
      getBoundingClientRect() { return { top: 10, bottom: 60 }; },
      closest() { return null; }, showModal() { this.open = true; },
      getContext() { return { clearRect() {} }; },
    };
  }
  for (const [, tag, attrs] of html.matchAll(/<(\w+)\b([^>]*)>/g)) {
    const element = node(tag), id = attrs.match(/\bid="([^"]+)"/)?.[1];
    if (id) elements.set(id, element);
    const opens = attrs.match(/data-opens="([^"]+)"/)?.[1];
    if (opens) {
      element.dataset.opens = opens;
      menus.push(element);
    }
    if (tag === "dialog") dialogs.push(element);
  }
  let clock = new Date(2026, 11, 17, 23, 59, 59).getTime();
  const context = vm.createContext({
    document: {
      getElementById: id => elements.get(id), createElement: node, querySelector: () => ({ offsetHeight: 40 }),
      querySelectorAll: selector => selector === "dialog" ? dialogs : menus,
      addEventListener: (name, fn) => { events[name] = fn; },
    },
    location: { hash, hostname: "example.test", origin: "https://example.test", pathname: "/",
      reload() { events.reloaded = true; } },
    navigator: {}, innerHeight: 600, Event, localStorage: storage,
    addEventListener(name, fn) { events[name] = fn; },
    setTimeout(fn) { events.timer = fn; },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock])); }
      static now() { return clock; }
    },
  });
  context.window = context;
  for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) {
    if (file !== "theme.js") vm.runInContext(read(file), context, { filename: file });
  }
  return {
    get: id => elements.get(id),
    open: id => menus.find(m => m.dataset.opens === id).click(),
    tomorrow: () => { clock += 2000; events.timer(); return events.reloaded; },
    answer: context.PUZZLES.find(p => p.date === "2026-12-17").player.name,
  };
}

test("daily flow, persistence, history and local midnight", () => {
  const records = new Map();
  const storage = { getItem: k => records.get(k) ?? null, setItem: (k,v) => records.set(k,v) };
  const { get, answer, tomorrow } = start(storage);
  assert.equal(get("intel").hidden, false);
  get("skip").click();
  assert.equal(get("frame").hidden, false);
  get("skip").click();
  assert.equal(get("video").hidden, false);
  get("player").value = answer;
  get("player").input();
  get("options").children.find(item => item.children[0].textContent === answer).click();
  get("form").submit({ preventDefault() {} });
  assert.equal(get("reward").open, true);
  const again = start(storage);
  assert.equal(again.get("answer").textContent, answer);
  again.open("stats");
  assert.match(again.get("personal-best").textContent, /3 turns/);
  again.open("archive");
  assert.equal(again.get("calendar").children[1].children.filter(c => c.dataset.state === "won").length, 1);
  assert.equal(tomorrow(), true);
});

test("blocked saves still allow play and show a warning", () => {
  const { get } = start(undefined, "#1");
  get("skip").click();
  assert.equal(get("frame").hidden, false);
  assert.match(get("storage-note").textContent, /temporary|blocked/);
});
