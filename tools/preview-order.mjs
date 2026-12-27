// Local editor exercise only. Save to a fresh in-memory database, never Cloudflare.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { render } from "../analytics-view.mjs";
import { report, hourlyActivity, boundary } from "../analytics.mjs";
import { editorData, saveOrder } from "../ordering.mjs";
import { releaseDay } from "../worker.js";
import base from "../schedule.mjs";

const sql = new DatabaseSync(":memory:");
for (const file of ["results.sql","schedule.sql"]) sql.exec(readFileSync(file,"utf8"));
const db = {
  prepare(query) {
    const stmt = sql.prepare(query);
    return {
      all: () => ({results:stmt.all()}), first: () => stmt.get(),
      bind: (...args) => ({all:()=>({results:stmt.all(...args)}), run:()=>({meta:stmt.run(...args)})})
    };
  },
  batch: statements => statements.map(stmt => stmt.all())
};
const port = Number(process.argv[2] ?? 18132);
const host = "127.0.0.1:" + port;
createServer(async (req,res) => {
  const path = req.url.split("?")[0];
  if (req.headers.host !== host) return res.writeHead(403).end();
  if (/^\/(fonts|stills)\/[a-zA-Z0-9_-]+\.(jpg|woff2)$/.test(path)) {
    try { return res.end(readFileSync("." + path)); } catch { return res.writeHead(404).end(); }
  }
  if (path !== "/analytics") return res.writeHead(404).end();
  if (req.method === "POST") {
    if (req.headers.origin !== "http://" + host || req.headers["content-type"] !== "application/json")
      return res.writeHead(403).end();
    const result = await saveOrder({body:req}, db, base, "preview", releaseDay(), boundary);
    return res.writeHead(result.status,{"Content-Type":"application/json"}).end(await result.text());
  }
  const { puzzles, editor } = await editorData(db,base,releaseDay());
  const data = await report(db,Date.now(),puzzles);
  data.activity = { ...hourlyActivity(data), nonce:crypto.randomUUID() };
  const released = puzzles.filter(p=>p.date<=data.today);
  const upcoming = puzzles.slice(released.length).map((p,i)=>({...p,number:released.length+i+1}));
  const html = render({...data,editor},released,upcoming,base.photos);
  res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});
  res.end(html.replace("PRIVATE ANALYTICS","LOCAL PREVIEW").replace("<h2>Upcoming puzzles</h2>","<h2>Upcoming puzzles · Local preview</h2>"));
}).listen(port,"127.0.0.1",()=>console.log("http://" + host + "/analytics#upcoming"));
