import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Load the source as a module, because the repository has no package.json.
const source = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const scheduleURL = new URL("../puzzles.js", import.meta.url).href;
const { default: worker } = await import("data:text/javascript," + encodeURIComponent(
  source.replace('"./puzzles.js"', JSON.stringify(scheduleURL))));
test.before(() => { Date.now = () => Date.parse("2026-12-17T12:00Z"); });

const bytes = new TextEncoder().encode("0123456789");
const details = { size: bytes.length, httpEtag: '"abc"' };
const env = {
  ASSETS: { fetch: async () => new Response("site") },
  CLIPS: {
    head: async name => name === "clip-001.mp4" ? details : null,
    async get(name, { range } = {}) {
      if (name !== "clip-001.mp4") return null;
      if (!range) return { ...details, body: bytes };
      const [, from, to] = range.get("Range").match(/^bytes=(\d*)-(\d*)$/);
      if (Number(from) >= bytes.length) throw new Error("Range not satisfiable");
      if (!from) return { ...details, range: { suffix: Number(to) }, body: bytes.slice(-Number(to)) };
      const end = to ? Math.min(Number(to), bytes.length - 1) : bytes.length - 1;
      return { ...details, range: { offset: Number(from), length: end - from + 1 }, body: bytes.slice(Number(from), end + 1) };
    },
  },
};
const ask = (path, options) => worker.fetch(new Request("https://example.test" + path, options), env);
const range = value => ask("/clips/clip-001.mp4", { headers: { Range: value } });

test("a whole clip and its details", async () => {
  const response = await ask("/clips/clip-001.mp4");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "video/mp4");
  assert.equal(await response.text(), "0123456789");
  const head = await ask("/clips/clip-001.mp4", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), "10");
});

test("byte ranges for seeking", async () => {
  for (const [asked, sent, text] of [["bytes=0-1", "0-1", "01"], ["bytes=7-", "7-9", "789"], ["bytes=-3", "7-9", "789"]]) {
    const response = await range(asked);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Range"), `bytes ${sent}/10`);
    assert.equal(response.headers.get("Content-Length"), String(text.length));
    assert.equal(await response.text(), text);
  }
  const outside = await range("bytes=50-");
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get("Content-Range"), "bytes */10");
});

test("only clips come from the bucket", async () => {
  assert.equal((await ask("/clips/clip-999.mp4")).status, 404);
  assert.equal((await ask("/clips/clip-001.mp4", { method: "DELETE" })).status, 405);
  assert.equal((await ask("/clips/secret.csv")).status, 404);
  assert.equal(await (await ask("/index.html")).text(), "site");
});

test("malformed or multiple ranges fail without sending a whole video", async () => {
  for (const value of ["bytes=-0", "bytes=8-2", "bytes=1-,2-", "bytes=-", "bytes=9007199254740992-"]) {
    assert.equal((await range(value)).status, 416);
  }
  assert.equal(await (await range("bytes=-20")).text(), "0123456789");
});

test("only scheduled clips after first local midnight can reach R2", async () => {
  const locked = path => worker.fetch(new Request("https://example.test" + path), {});
  assert.equal((await locked("/clips/clip-999.mp4")).status, 404);
  const now = Date.now;
  try {
    Date.now = () => Date.parse("2026-12-04T09:59:59Z");
    assert.equal((await locked("/clips/clip-001.mp4?date=2099")).status, 404);
    Date.now = () => Date.parse("2026-12-04T10:00:00Z");
    const response = await ask("/clips/clip-001.mp4");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  } finally { Date.now = now; }
});

test("video requests restrict browser embedding and handle a failed storage binding", async () => {
  const url = "https://example.test/clips/clip-001.mp4";
  const blocked = await worker.fetch(new Request(url, { headers: { "Sec-Fetch-Site": "cross-site" } }), {});
  assert.equal(blocked.status, 403);
  const down = await worker.fetch(new Request(url), { CLIPS: { get() { throw new Error("storage failure"); } } });
  assert.equal(down.status, 503);
  assert.equal(down.headers.get("Cache-Control"), "no-store");
  assert.equal(await down.text(), "");
});
