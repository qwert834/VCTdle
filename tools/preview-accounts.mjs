// Try accounts on this computer, without Discord, Google or Cloudflare:
//   node build.mjs && node tools/preview-accounts.mjs
// Signing in shows a page with made-up users. Everything is kept in memory and gone when this stops.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { PROVIDERS } from "../accounts.mjs";
import base from "../schedule.mjs";
import site from "../site.mjs";

const port = Number(process.argv[2] ?? 18133), host = "localhost:" + port, origin = "http://" + host;
const sql = new DatabaseSync(":memory:");
for (const file of ["results.sql", "schedule.sql", "accounts.sql"]) sql.exec(readFileSync(file, "utf8"));
const statement = (query, args = []) => ({
  bind: (...values) => statement(query, values),
  first: async () => sql.prepare(query).get(...args) ?? null,
  all: async () => ({ results: sql.prepare(query).all(...args) }),
  run: async () => ({ meta: sql.prepare(query).run(...args) }),
  now: () => ({ results: sql.prepare(query).all(...args) }),
});
const db = { prepare: query => statement(query), batch: async list => list.map(item => item.now()) };

// Made-up players, so that there are ranks and a leaderboard to look at
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(Date.now());
const released = base.puzzles.filter(p => p.date <= today);
for (let i = 0; i < 40; i++) {
  const player = "demo" + String(i).padStart(20, "0");
  for (const p of released.slice(0, i % 4 ? released.length : 8)) { // every fourth stops short of Radiant
    sql.prepare("INSERT INTO results (puzzle, player, guesses, solved, finished) VALUES (?, ?, ?, 1, ?)").run(p.id, player, 2 + (i * 7 + p.id) % 9, p.date + " 18:00:00");
  }
  if (i % 3 === 0) sql.prepare("INSERT INTO accounts (id, player, claimed, name, board) VALUES (?, ?, 1, ?, ?)").run("demo" + i, player, "Demo player " + i, i % 2);
}
sql.exec("INSERT INTO totals SELECT puzzle, COUNT(*), SUM(solved), SUM(guesses), '{}' FROM results GROUP BY puzzle");

for (const [name, provider] of Object.entries(PROVIDERS)) {
  Object.assign(provider, { authorize: origin + "/pretend/" + name, token: "pretend:token", user: "pretend:user", subject: user => user.id });
}
globalThis.fetch = async (url, { body, headers } = {}) => {
  if (url === "pretend:token") return Response.json({ access_token: body.get("code") });
  if (url === "pretend:user") return Response.json({ id: headers.Authorization.slice(7), username: "pretend_user" + headers.Authorization.slice(7) });
  throw new Error("The preview has no internet access");
};

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".mp4": "video/mp4", ".ico": "image/x-icon" };
const dist = resolve("dist");
const env = {
  RESULTS: db, DISCORD_CLIENT_ID: "preview", DISCORD_CLIENT_SECRET: "preview", GOOGLE_CLIENT_ID: "preview", GOOGLE_CLIENT_SECRET: "preview",
  ASSETS: { fetch: async request => {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const file = resolve(dist, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(dist + sep)) return new Response("", { status: 404 });
    try { return new Response(readFileSync(file), { headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" } }); }
    catch { return new Response("", { status: 404 }); }
  } },
};

createServer(async (req, res) => {
  if (req.headers.host !== host) return res.writeHead(403).end();
  const url = new URL(req.url, origin);
  const pretend = /^\/pretend\/(discord|google)$/.exec(url.pathname)?.[1];
  let response;
  if (pretend) {
    const link = (label, query) => `<p><a href="/api/auth/${pretend}/callback?${query}&state=${encodeURIComponent(url.searchParams.get("state"))}">${label}</a></p>`;
    response = new Response(`<!DOCTYPE html><title>Pretend sign-in</title><h1>Pretend ${pretend}</h1>${link("User one", "code=1")}${link("User two", "code=2")}${link("Cancel", "error=access_denied")}`,
      { headers: { "Content-Type": "text/html" } });
  } else if (url.pathname.startsWith("/clips/")) {
    response = new Response(null, { status: 307, headers: { Location: "https://vctdle.org" + url.pathname } });
  } else {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    response = await site.fetch(new Request(url, { method: req.method, headers: req.headers, ...(chunks.length && { body: Buffer.concat(chunks) }) }), env);
  }
  const headers = Object.fromEntries([...response.headers].filter(([name]) => name !== "set-cookie"));
  res.writeHead(response.status, { ...headers, "Set-Cookie": response.headers.getSetCookie() });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, "127.0.0.1", () => console.log(origin));
