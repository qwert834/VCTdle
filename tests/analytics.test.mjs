import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dashboard, report } from "../analytics.mjs";
import { render } from "../analytics-view.mjs";

const origin = "https://vctdle.org";
const password = crypto.randomUUID();
const env = { ANALYTICS_PASSWORD: password, LOGIN_LIMIT: { limit: async () => ({success:true}) } };
const get = cookie => new Request(origin + "/analytics", { headers: cookie ? {cookie} : {} });
const post = (fields, from = origin) => new Request(origin + "/analytics", {
  method:"POST", body:new URLSearchParams(fields), headers:{origin:from}
});

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../results.sql",import.meta.url),"utf8"));
  const db = {
    prepare: query => ({ query, bind(...args) { return {query,args}; } }),
    batch: queries => queries.map(({query,args=[]})=>({results:sql.prepare(query).all(...args)}))
  };
  return {db, sql};
}

test("forms preserve the same-site Origin and reject opaque origins", async () => {
  const form = await dashboard(get(),env);
  assert.equal(form.headers.get("Referrer-Policy"),"same-origin");
  assert.equal((await dashboard(post({password},"null"),env)).status,403);
  assert.equal((await dashboard(post({action:"logout"},"null"),env)).status,403);
});

test("missing settings, bad passwords and throttled requests do not read D1", async () => {
  for (const [req,settings,status] of [
    [get(),{},503], [get(),{...env, ANALYTICS_PASSWORD:"short"},503],
    [get(),{...env, LOGIN_LIMIT:null},503], [get(),env,200],
    [post({password:"wrong"}),env,401], [post({password},"https://other.example"),env,403],
    [post({password:"x".repeat(4100)}),env,413],
    [post({password}),{...env, LOGIN_LIMIT:{limit:async()=>({success:false})}},429]
  ]) {
    let queried = false;
    const response = await dashboard(req, {...settings, get RESULTS(){queried=true}});
    assert.equal(queried,false);
    assert.equal(response.status,status);
    assert.match(response.headers.get("Cache-Control"),/no-store/);
    assert.equal(response.headers.get("Set-Cookie"),null);
    assert.ok(!(await response.text()).includes(password));
  }
});

test("signed sessions support expiry, password rotation and sign-out", async t => {
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-03-10T12:00:00Z")});
  const signed = await dashboard(post({password}),env);
  assert.equal(signed.status,303);
  assert.equal(signed.headers.get("Location"),"/analytics");
  const header = signed.headers.get("Set-Cookie");
  assert.ok(header.includes("Max-Age=14400; Path=/; HttpOnly; Secure; SameSite=Strict"));
  assert.ok(!header.includes(password));
  const cookie = header.split(";")[0];
  const {db,sql} = fixture();
  const page = await dashboard(get(cookie),{...env,RESULTS:db},{puzzles:[]});
  assert.equal(page.headers.get("Referrer-Policy"),"same-origin");
  assert.match(await page.text(),/Unique players/);
  sql.close();
  const logout = await dashboard(post({action:"logout"}),env);
  assert.match(logout.headers.get("Set-Cookie"),/Max-Age=0;/);
  const denied = async (value,settings=env) => assert.match(await (await dashboard(get(value),settings)).text(),/Dashboard password/);
  await denied(cookie.replace(/[.](.)/,(_,c)=>c==="a"?".b":".a"));
  await denied(cookie,{...env,ANALYTICS_PASSWORD:crypto.randomUUID()});
  t.mock.timers.tick(14400000);
  await denied(cookie);
});

test("counts browsers once, handles Eastern DST, unfinished games and first-guess wins", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-03-10T12:00:00Z");
  assert.equal((await report(db,now)).totals.total,0);
  sql.exec(`INSERT INTO starts VALUES (1,'alpha','2026-03-08 05:00:00'),(2,'alpha','2026-03-09 04:00:00'),
    (3,'bravo','2026-03-10 03:59:59'),(4,'delta','2025-01-01 01:00:00');
    INSERT INTO results VALUES (1,'alpha',2,1,'2026-03-08 05:01:00'), (3,'charlie',1,1,'2026-03-10 04:00:00'),
    (3,'alpha',7,0,'2026-03-10 05:00:00');`);
  const data = await report(db,now);
  assert.deepEqual({...data.totals},{total:4,monthly:3,weekly:3});
  assert.deepEqual(data.rows.slice(-3).map(r=>[r.active,r.fresh,r.retained]),[[1,1,1],[2,1,0],[2,1,0]]);
  assert.deepEqual({...data.games.find(g=>g.puzzle===3)},{puzzle:3,started:3,finished:2,won:1,average:1});
  const html = render(data,[{id:3,date:data.today,player:{name:"<name>"}}]);
  assert.match(html,/66.7%/);
  assert.doesNotMatch(html,/alpha|bravo|charlie|<name>/);
  sql.close();
});
