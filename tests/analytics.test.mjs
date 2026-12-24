import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dashboard, report, savedReport } from "../analytics.mjs";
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
    prepare: query => ({ query, first: async () => sql.prepare(query).get() ?? null,
      bind: (...args) => ({query, args, run: async () => sql.prepare(query).run(...args)}) }),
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
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2027-03-16T12:00:00Z")});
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
  const now = Date.parse("2027-03-16T12:00:00Z");
  assert.equal((await report(db,now)).totals.total,0);
  sql.exec(`INSERT INTO starts VALUES (1,'alpha','2027-03-14 05:00:00'),(2,'alpha','2027-03-15 04:00:00'),
    (3,'bravo','2027-03-16 03:59:59'),(4,'delta','2027-01-01 01:00:00');
    INSERT INTO results VALUES (1,'alpha',2,1,'2027-03-14 05:01:00'), (3,'charlie',1,1,'2027-03-16 04:00:00'),
    (3,'alpha',7,0,'2027-03-16 05:00:00');`);
  const data = await report(db,now);
  assert.deepEqual({...data.totals},{total:4,monthly:3,weekly:3,totalReturning:1,monthlyReturning:1,weeklyReturning:1});
  assert.deepEqual(data.rows.slice(-3).map(r=>[r.active,r.fresh,r.retained]),[[1,1,1],[2,1,0],[2,1,0]]);
  assert.deepEqual({...data.games.find(g=>g.puzzle===3)},{puzzle:3,started:3,finished:2,won:1,average:1});
  const html = render(data,[{id:3,date:data.today,player:{name:"<name>"}}]);
  assert.match(html,/66.7%/);
  assert.match(html,/Mar 14: Back next day 100\.0% \(1 of 1\)/);
  assert.match(html,/Mar 13: Back next day no new players/);
  assert.doesNotMatch(html,/Mar 1[56]: Back next day/); // not a full day yet
  assert.doesNotMatch(html,/<details class="archive-toggle">/);
  assert.doesNotMatch(html,/alpha|bravo|charlie|<name>/);
  sql.close();
});

test("refreshing within a minute shows the saved report, but never yesterday's", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-24T04:59:00Z");
  const play = player => sql.prepare("INSERT INTO starts VALUES (1,?,'2026-12-23 12:00:00')").run(player);
  play("one");
  const first = await savedReport(db,now);
  assert.equal(first.totals.total,1);
  play("two");
  assert.deepEqual(await savedReport(db,now+59000),JSON.parse(JSON.stringify(first)));
  const next = await savedReport(db,now+60000);
  assert.deepEqual([next.today,next.totals.total],["2026-12-24",2]);
  play("three");
  assert.equal((await savedReport(db,now+119999)).totals.total,2);
  assert.equal((await savedReport(db,now+120000)).totals.total,3);
  await savedReport(db,Date.parse("2026-12-25T04:59:50Z"));
  assert.equal((await savedReport(db,Date.parse("2026-12-25T05:00:05Z"))).today,"2026-12-25");
  sql.close();
});

test("audience reporting starts Dec 21 but puzzle performance covers the full archive", async () => {
  const {db,sql} = fixture();
  sql.exec(`INSERT INTO starts VALUES (1,'early','2026-12-21 04:59:59'),(2,'same','2026-12-20 14:00:00'),
    (3,'same','2026-12-21 05:00:00'),(4,'same','2026-12-22 05:00:00');
    INSERT INTO results VALUES (2,'same',1,1,'2026-12-21 04:59:59'),(3,'new',1,1,'2026-12-21 05:00:00');`);
  const data = await report(db,Date.parse("2026-12-22T12:00:00Z"));
  assert.deepEqual({...data.totals},{total:2,monthly:2,weekly:2,totalReturning:1,monthlyReturning:1,weeklyReturning:1});
  assert.deepEqual(data.rows.map(r=>[r.day,r.active,r.fresh,r.retained]),[["2026-12-21",2,2,1],["2026-12-22",1,0,0]]);
  assert.deepEqual(data.games.map(g=>g.puzzle).sort(),[1,2,3,4]);
  assert.deepEqual({...data.games.find(g=>g.puzzle===2)},{puzzle:2,started:1,finished:1,won:1,average:1});
  const html = render(data,[18,19,20,21,22].map(day=>({id:day-18,date:"2026-12-"+day,player:{name:"test"}})));
  assert.deepEqual([...html.matchAll(/href="\/#(\d+)"/g)].map(m=>m[1]),["5","4","3","2","1"]);
  assert.match(html,/<details class="archive-toggle"><summary aria-controls="puzzle-performance">.*Show all 5 puzzles.*Show latest 3 puzzles/);
  assert.match(html,/#1<\/a> test <small>Dec 18<\/small><\/th>\s*<td>0<\/td><td>0<\/td>/);
  sql.close();
});

test("returning counts deduplicate by Eastern day and include earlier visits outside each window", async () => {
  const {db,sql} = fixture();
  sql.exec(`INSERT INTO starts VALUES
    (1,'old','2026-12-22 12:00:00'),(2,'old','2026-12-23 12:00:00'),
    (1,'month','2027-01-01 12:00:00'),(2,'month','2027-03-01 12:00:00'),
    (1,'week','2027-03-13 12:00:00'),(2,'week','2027-03-14 05:00:00'),
    (1,'today','2027-03-16 03:59:59'),(2,'today','2027-03-16 04:00:00'),
    (3,'today','2027-03-16 04:30:00'),(1,'once','2027-03-15 23:55:00');
    INSERT INTO results VALUES (1,'once',1,1,'2027-03-16 00:05:00');`);
  const html = render(await report(db,Date.parse("2027-03-16T12:00:00Z")),[]);
  assert.deepEqual([...html.matchAll(/<span>(\d+) returning · ([\d.]+%)<\/span><\/article>/g)].map(m=>[Number(m[1]),m[2]]),
    [[1,"100.0%"],[2,"66.7%"],[3,"75.0%"],[4,"80.0%"]]);
  sql.close();
});

test("signed-in dashboard shows upcoming puzzles as player cards, numbered after released ones", async t => {
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-22T17:00:00Z")});
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const {db,sql} = fixture();
  const puzzle = (id,date,name,extra={}) => ({id,date,matchId:"701037",round:18,title:"A clutch on Breeze",agent:"Omen",map:"Breeze",
    event:"VCT 2026 China Stage 2",still:"stills/"+id+".jpg",prediction:"Radiant",clip:{file:"clips/batch 2/clip-0"+id+".mp4"},
    player:{id:String(4700+id),name,team:"Wuxi Titan Esports Club"},stats:[["ACS","177"]],summary:name+" won round 18.",...extra});
  const schedule = {puzzles:[puzzle(90,"2026-12-24","<Haodong>"),puzzle(1,"2026-12-21","released"),puzzle(2,"2026-12-23","Less",
    {still:"../secret.jpg",prediction:"<Wood>"})], photos:{"4790":"https://owcdn.net/img/a.png","4702":"https://evil.example/x.png"}};
  const page = await dashboard(get(cookie),{...env,RESULTS:db},schedule);
  assert.match(page.headers.get("Content-Security-Policy"),/img-src 'self' https:\/\/owcdn\.net https:\/\/media\.valorant-api\.com;/);
  const html = await page.text();
  const cards = html.split('<article class="card">').slice(1);
  assert.equal(cards.length,2);
  assert.match(cards[0],/#2 · Wed, Dec 23[\s\S]*Less/);
  assert.match(cards[1],/#3 · Thu, Dec 24[\s\S]*\/27\/largeicon\.png" alt="Radiant"[\s\S]*&lt;Haodong&gt;/);
  assert.match(cards[0],/<span class="rank">&lt;Wood&gt;<\/span>/);
  assert.match(cards[1],/src="https:\/\/owcdn\.net\/img\/a\.png"[^>]* referrerpolicy="strict-origin"/);
  assert.match(cards[1],/src="\/stills\/90\.jpg"/);
  assert.match(cards[1],/href="\/clips\/batch%202\/clip-090\.mp4"/);
  assert.doesNotMatch(html,/evil\.example|secret\.jpg|<Haodong>/);
  assert.doesNotMatch(cards.join(""),/released/);
  assert.match(await (await dashboard(get(),{...env,RESULTS:db},schedule)).text(),/Dashboard password/);
  assert.doesNotMatch(await (await dashboard(get(),{...env,RESULTS:db},schedule)).text(),/Haodong/);
  sql.close();
});
