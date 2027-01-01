import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dashboard, report, savedReport, careerRanks, visitSources, hourlyActivity } from "../analytics.mjs";
import { render } from "../analytics-view.mjs";
import worker from "../worker.js";
import "../rules.js";

const rules = globalThis.VCTRules;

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
  sql.exec(readFileSync(new URL("../schedule.sql",import.meta.url),"utf8"));
  sql.exec(readFileSync(new URL("../accounts.sql",import.meta.url),"utf8"));
  const db = {
    prepare: query => ({ query, first: async () => sql.prepare(query).get() ?? null, all: async () => ({results:sql.prepare(query).all()}),
      bind: (...args) => ({query, args, first: async () => sql.prepare(query).get(...args) ?? null, all: async () => ({results:sql.prepare(query).all(...args)}),
        run: async () => ({meta: sql.prepare(query).run(...args)})}) }),
    batch: queries => queries.map(({query,args=[]})=>({results:sql.prepare(query).all(...args)}))
  };
  return {db, sql};
}

test("career combines daily and archive results and caches qualified scores independently of analytics", async () => {
  const {db,sql} = fixture();
  const dates = Array.from({length:7}, (_, i) => ({id:10+i,date:"2026-12-"+(21+i)}));
  const now = Date.parse("2026-12-26T22:00:00Z");
  sql.exec("INSERT INTO saved_report VALUES (1,1,'private')");
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  for (const {id,date} of dates.slice(0,5)) {
    add.run(id,"fast",2,1,date+" 12:00:00");
    add.run(id,"slow",6,1,date+" 12:00:00");
    add.run(id,"tied",2,1,date+" 13:00:00");
    add.run(id,"defeat",10,0,date+" 14:00:00");
    if (id !== 14) add.run(id,"placing",6,1,date+" 15:00:00");
  }
  add.run(14,"placing",4,1,"2026-12-26 05:00:00"); // midnight Eastern, archive
  add.run(14,"partial",6,1,"2026-12-26 04:59:59");
  add.run(15,"early",1,1,"2026-12-26 04:59:59"); // before release
  const ranks = t => careerRanks(get(),db,dates,t);
  const first = await ranks(now);
  assert.equal(first.headers.get("Cache-Control"),"public, max-age=900");
  const snapshot = await first.json();
  assert.deepEqual(snapshot.means,{10:4,11:4,12:4,13:4,14:4});
  assert.equal(snapshot.bonusPerGame,0.75/6);
  assert.deepEqual(snapshot.groups,[{score:-2.625,players:2},{score:0.975,players:1},{score:1.375,players:1},{score:5.375,players:1}]);
  add.run(14,"late",10,1,"2026-12-25 12:00:00");
  add.run(15,"fast",7,0,"2026-12-26 22:00:01");
  const cached = await ranks(now+899000);
  assert.equal(cached.headers.get("Cache-Control"),"public, max-age=1");
  assert.deepEqual(await cached.json(),snapshot);
  const next = await (await ranks(now+900000)).json();
  assert.equal(next.means[14],5);
  assert.deepEqual(next.groups,[{score:-2.825,players:1},{score:-1.75,players:1},{score:0.775,players:1},{score:1.175,players:1},{score:5.175,players:1}]);
  const midnight = Date.parse("2026-12-27T05:00:00Z");
  assert.equal((await ranks(midnight-1000)).headers.get("Cache-Control"),"public, max-age=0");
  const tomorrow = await (await ranks(midnight)).json();
  assert.deepEqual(tomorrow.means,next.means);
  assert.equal(tomorrow.bonusPerGame,0.75/7);
  assert.deepEqual(tomorrow.groups.slice(0,2),[{score:-2.73571429,players:1},{score:-1.64285714,players:1}]);
  assert.equal(sql.prepare("SELECT report FROM saved_report WHERE id=1").get().report,"private");
  assert.equal((await careerRanks(post({}),db,dates,now)).status,405);
  sql.close();
});

test("five archive games or mixed finishes earn a rank using the same averages and defeat penalty", async () => {
  const {db,sql} = fixture();
  const puzzles = Array.from({length:5}, (_,i)=>({id:i+1,date:"2026-12-"+(18+i)}));
  const now = Date.parse("2026-12-28T17:00:00Z");
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  for (const {id,date} of puzzles) {
    add.run(id,"archive",2,1,"2026-12-27 18:00:00");
    add.run(id,"mixed",6,1,id === 5 ? date+" 18:00:00" : "2026-12-27 18:00:00");
    add.run(id,"loss",10,0,"2026-12-27 18:00:00");
  }
  const data = await (await careerRanks(get(),db,puzzles,now)).json();
  const { top, salt, ...rest } = data;
  assert.equal(top.length,0); // three players leave nobody above eight ninths
  assert.deepEqual(rest, {means:{1:4,2:4,3:4,4:4,5:4},
    bonusPerGame:0.15,released:5,out:[],groups:[{score:-2.75,players:1},{score:1.25,players:1},{score:5.25,players:1}]});
  sql.close();
});

// 60 people who take a few guesses, so a first-guess solve is rare.
function crowd(add, puzzles) {
  for (let n=0;n<60;n++) for (const [i,{id}] of puzzles.entries()) add(id,"regular"+n,3+(n+i)%4,1,`2026-12-25 ${10+n%8}:${String(i).padStart(2,"0")}:00`);
}
const releases = Array.from({length:8}, (_,i)=>({id:i+1,date:"2026-12-"+(17+i)}));
const rankNow = Date.parse("2026-12-28T17:00:00Z");
const standing = async (db, puzzles=releases) => (await careerRanks(get(),db,puzzles,rankNow)).json();
const sixteen = Array.from({length:16}, (_,i)=>({id:i+1,date:"2026-12-"+(10+i)}));
// When someone finished their nth puzzle: the first few on release day, the rest in one sitting
const sitting = (puzzles, daily, seconds) => i => i<daily ? puzzles[i].date+" 18:00:00"
  : new Date(Date.parse("2026-12-26T18:00:00Z")+i*seconds*1000).toISOString().slice(0,19).replace("T"," ");
const tagOf = (id, salt="") => createHash("sha256").update(salt+id).digest("hex").slice(0,16);

test("ranked players counts tied players and excludes banned and unfinished placements", async () => {
  const {db,sql} = fixture();
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  crowd((...row) => add.run(...row), sixteen);
  const at = sitting(sixteen,5,10);
  for (const [i,{id}] of sixteen.entries()) {
    add.run(id,"flagged",1,1,at(i));
    if (i < 4) add.run(id,"placing",2,1,"2026-12-26 12:00:00");
  }
  const data = await savedReport(db,rankNow,sixteen);
  assert.equal(data.rankedPlayers,60);
  assert.match(render(data,[]), /Ranked players<\/h2>\s*<strong>60<\/strong>/);
  assert.match(render(data,[]), /<b>96\.8%<\/b> of 62 unique players are ranked/);
  assert.doesNotMatch(render({...data, rankedPlayers:null},[]), /unique players are ranked/);
  sql.close();
});

test("fast, near-perfect first-guess runs stop counting, with a review at Radiant and never a ban by itself", async () => {
  const run = async (guesses, seconds, daily=5, name="someone") => {
    const {db,sql} = fixture();
    const statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
    const add = (...row) => statement.run(...row), at = sitting(sixteen,daily,seconds);
    crowd(add, sixteen);
    guesses.forEach((g,i) => add(i+1,name,g,1,at(i)));
    const data = await standing(db,sixteen);
    const saved = sql.prepare("SELECT COUNT(*) AS n FROM results WHERE player=?").get(name).n;
    const reviews = sql.prepare("SELECT * FROM ban_reviews").all().map(row => ({...row}));
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM bans").get().n,0);
    sql.close();
    assert.equal(saved,guesses.length); // Nothing is deleted.
    const result = reviews.length ? "review" : data.out.length ? "dot" : "counts";
    assert.equal(data.groups.reduce((sum,g)=>sum+g.players,0),result==="counts" ? 61 : 60);
    assert.deepEqual(data.out,result==="counts" ? [] : [tagOf(name,data.salt)]);
    if (reviews.length) {
      const saves = new Map(guesses.map((g,i)=>[sixteen[i],{finished:"Solved",guesses:Array(g).fill({}),...(i<daily&&{dailyResult:"won"})}]));
      const level = banned => rules.careerRank(saves,{...data,banned},tagOf("someone",data.salt)).level;
      assert.deepEqual([level(false),level(true)],[9,8]);
    }
    assert.deepEqual(reviews,!reviews.length ? [] : [{player:"someone",tag:tagOf("someone"),found:"2026-12-28 17:00:00"}]);
    assert.ok(!JSON.stringify(data).includes(name));
    return result;
  };
  const ones = n => Array(n).fill(1);
  assert.equal(await run(ones(16),10),"review");
  assert.equal(await run([3,...ones(15)],10),"review");    // one slow start does not hide it
  assert.equal(await run(ones(12),10),"review");           // 75% of the puzzles is enough
  assert.equal(await run(ones(11),10,4),"dot");        // not Radiant: too few puzzles and dailies
  assert.equal(await run(ones(11),10),"counts");       // half of the gaps are overnight, so it does not look fast
  assert.equal(await run(ones(16),10,4),"dot");        // not Radiant: four dailies
  assert.equal(await run(ones(16),120),"counts");         // took time to play
  assert.equal(await run([...ones(8),2,3,4,2,3,4,2,3],10),"counts"); // too many misses
  assert.equal(await run(ones(12),0),"counts");            // saved together, so nobody knows how fast they were
});

test("first-guess solves count by how hard the puzzle is", async () => {
  const caught = async guesses => {
    const {db,sql} = fixture();
    const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)"), at = sitting(sixteen,5,5);
    // Everyone gets the first 11 first try. Nobody gets the last 5.
    for (let n=0;n<60;n++) for (const [i,{id}] of sixteen.entries()) add.run(id,"regular"+n,i<11?1:4+n%3,1,`2026-12-25 ${10+n%8}:${10+i}:00`);
    guesses.forEach((g,i) => add.run(i+1,"someone",g,1,at(i)));
    await standing(db,sixteen);
    const {n} = sql.prepare("SELECT COUNT(*) AS n FROM ban_reviews").get();
    sql.close();
    return n===1;
  };
  const easy = Array(11).fill(1);
  assert.equal(await caught([...easy,1,1,1,1,1]),true);
  assert.equal(await caught([2,2,2,2,...easy.slice(4),1,1,1,1,1]),true); // missing easy ones is no cover
  assert.equal(await caught([...easy,1,1,1,3,4]),false); // three of the five hard ones
  assert.equal(await caught([...easy,1,1,1,1]),false);   // four hard puzzles are too few to judge
});

test("a ban lasts, is announced after two days, and can be lifted for good", async t => {
  const {db,sql} = fixture();
  const cheater = "c".repeat(24), statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  crowd((...row) => statement.run(...row), sixteen);
  const at = sitting(sixteen,5,10);
  sixteen.forEach(({id},i) => statement.run(id,cheater,1,1,at(i)));
  const radiant = async now => {
    const {top,salt} = await (await careerRanks(get(),db,sixteen,now)).json();
    return top.some(([,,tag])=>tag===tagOf(cheater,salt));
  };
  const hour = 3600_000;
  t.mock.timers.enable({apis:["Date"],now:rankNow});
  const ask = async (player, method="POST") => worker.fetch(new Request(origin+"/api/ban",
    method==="POST" ? {method,body:JSON.stringify({player})} : {}),{RESULTS:db});
  const ban = async player => (await (await ask(player)).json()).ban;
  assert.equal(await radiant(rankNow),false); // already left out, but nobody is banned until we say so
  const review = async (action, cookie) => dashboard(new Request(origin+"/analytics",{method:"POST",
    body:new URLSearchParams({action,player:tagOf(cheater)}),headers:{origin,...(cookie&&{cookie})}}),{...env,RESULTS:db},{puzzles:[]});
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const page = async () => (await dashboard(get(cookie),{...env,RESULTS:db},{puzzles:[]})).text();
  assert.equal((await review("ban")).status,403);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM bans").get().n,0);
  const html = await page();
  assert.match(html,/<b>1<\/b> to review[\s\S]*16 puzzles finished, 16 on the first guess[\s\S]*Ban from Radiant[\s\S]*Not cheating/);
  assert.ok(!html.includes(cheater));
  const answered = await review("ban",cookie);
  assert.deepEqual([answered.status,answered.headers.get("Location")],[303,"/analytics#reviews"]);
  assert.match(await page(),/<b>0<\/b> to review[\s\S]*Reviewed \(1\)[\s\S]*Banned · Found[\s\S]*Lift ban/);
  assert.equal(await ban(cheater),null);
  t.mock.timers.setTime(rankNow+48*hour-1000);
  assert.equal(await ban(cheater),null);
  t.mock.timers.setTime(rankNow+48*hour);
  assert.equal(await ban(cheater),tagOf(cheater));
  assert.equal(await ban("d".repeat(24)),null);
  assert.equal((await ask("nope")).status,400);
  assert.equal((await ask("","GET")).status,405);
  // It stays when the results stop looking suspicious, and the date doesn't move.
  sql.prepare("UPDATE results SET guesses = 9 WHERE player = ?").run(cheater);
  assert.equal(await radiant(rankNow+hour),false);
  sql.prepare("UPDATE results SET guesses = 1 WHERE player = ?").run(cheater);
  assert.equal(await radiant(rankNow+2*hour),false);
  assert.equal(sql.prepare("SELECT banned FROM bans").get().banned,"2026-12-28 17:00:00");
  // Lifted: Radiant again, and not banned again for the same games
  sql.prepare("INSERT INTO ban_appeals (tag, message) VALUES (?,'please')").run(tagOf(cheater));
  await review("clear",(await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0]); // the first sign-in has run out
  assert.equal(sql.prepare("SELECT decision FROM ban_appeals").get().decision,"lifted"); // answers a waiting appeal too
  assert.equal(await radiant(rankNow+3*hour),true);
  assert.equal(await radiant(rankNow+4*hour),true);
  assert.equal(await ban(cheater),null);
  sql.close();
});

test("someone cleared in a review counts again and isn't checked again, and a missing table leaves everything else working", async t => {
  const {db,sql} = fixture();
  const player = "c".repeat(24), statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  crowd((...row) => statement.run(...row), sixteen);
  const at = sitting(sixteen,5,10);
  sixteen.forEach(({id},i) => statement.run(id,player,1,1,at(i)));
  t.mock.timers.enable({apis:["Date"],now:rankNow});
  const radiant = async now => {
    const {top,salt} = await (await careerRanks(get(),db,sixteen,now)).json();
    return top.some(([,,tag])=>tag===tagOf(player,salt));
  };
  assert.equal(await radiant(rankNow),false);
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const settings = {...env,RESULTS:db}, page = async () => (await dashboard(get(cookie),settings,{puzzles:[]})).text();
  await dashboard(new Request(origin+"/analytics",{method:"POST",body:new URLSearchParams({action:"clear",player:tagOf(player)}),headers:{origin,cookie}}),settings,{puzzles:[]});
  assert.match(await page(),/Reviewed \(1\)[\s\S]*Cleared · Found/);
  assert.equal(await radiant(rankNow+3600_000),true);
  // Below Radiant there is nothing to ban them from: not listed, no button, and the server refuses it too.
  const send = action => dashboard(new Request(origin+"/analytics",{method:"POST",body:new URLSearchParams({action,player:tagOf(player)}),headers:{origin,cookie}}),settings,{puzzles:[]});
  sql.exec("CREATE TEMP TABLE kept AS SELECT * FROM results WHERE player = '"+player+"'");
  sql.prepare("DELETE FROM results WHERE player = ? AND puzzle > ?").run(player,sixteen.map(p=>p.id).sort((a,b)=>a-b)[7]);
  assert.equal(await radiant(rankNow+5000_000),false);
  assert.doesNotMatch(await page(),/Ban from Radiant/);
  await send("ban");
  assert.equal(sql.prepare("SELECT lifted FROM bans").get().lifted,1);
  sql.exec("DELETE FROM bans");
  assert.match(await page(),/<b>0<\/b> to review/);
  await send("ban");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM bans").get().n,0);
  sql.exec("INSERT OR IGNORE INTO results SELECT * FROM kept");
  assert.equal(await radiant(rankNow+6000_000),false);
  assert.match(await page(),/<b>1<\/b> to review[\s\S]*Ban from Radiant/);
  sql.exec("DELETE FROM bans; DROP TABLE ban_reviews");
  t.mock.method(console,"error",()=>{});
  assert.equal(await radiant(rankNow+7200_000),false);
  assert.match(await page(),/Reviews unavailable/);
  sql.close();
});

test("easy puzzles never make a first-guess run suspicious", async () => {
  const {db,sql} = fixture();
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)"), at = sitting(sixteen,5,5);
  // Half of them get all 16 first try, seconds apart. That would be too unlikely to be luck, if the puzzles were hard.
  for (let n=0;n<40;n++) for (const [i,{id}] of sixteen.entries()) add.run(id,"p"+n,n%2?1:2,1,at(i));
  const data = await standing(db,sixteen);
  assert.deepEqual([data.groups.reduce((sum,g)=>sum+g.players,0),data.out],[40,[]]);
  sql.close();
});

test("Radiant ties go to release-day finishes, then to whoever got there first, and nobody shares a number", async () => {
  const {db,sql} = fixture();
  const statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  const add = (...row) => statement.run(...row);
  crowd(add, releases);
  const last = releases.at(-1);
  for (const [name,time] of [["late","2026-12-26 20"],["early","2026-12-26 15"],["loyal","2026-12-26 22"]]) {
    releases.forEach(({id},i) => add(id,name,2,1,i<5||name==="loyal"&&id===last.id ? releases[i].date+" 18:00:00" : `${time}:${10+i*3}:00`));
  }
  const data = await standing(db);
  assert.deepEqual(data.top.slice(0,3).map(row=>row[2]),["loyal","early","late"].map(name=>tagOf(name,data.salt)));
  const saves = daily => new Map(releases.map((p,i)=>[p,{finished:"Solved",guesses:[{},{}],...((i<5||i===7&&daily)&&{dailyResult:"won"})}]));
  const place = (name,daily) => rules.careerRank(saves(daily),data,tagOf(name,data.salt)).placement;
  assert.deepEqual([place("loyal",true),place("early"),place("late")],[1,2,3]);
  assert.equal(place("left out"),4);        // sees where they would be
  assert.equal(place("left out",true),2);
  sql.close();
});

test("only 500 players are Radiant when several tie at the cutoff, in Career as on the leaderboard", async () => {
  // 498 players are ahead, the next four have the same score, and 1,800 are behind, so that missing Radiant means Immortal.
  const check = async (tied, radiant, archivist) => {
    const {db,sql} = fixture();
    const statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
    const plays = ({daily=5,played=8}) => releases.slice(0,played).map((p,i)=>({...p,daily:i<daily}));
    const add = (name,guesses,who,minute) => plays(who).forEach(({id,date,daily},i) =>
      statement.run(id,name,guesses,1,daily ? date+" 18:00:00" : `2026-12-26 20:${10+i*3}:${minute}`));
    sql.exec("BEGIN");
    for (let n=0;n<498;n++) add("ahead"+n,2,{daily:archivist&&!n ? 4 : 5},"00");
    tied.forEach((who,i) => add(who.name,3,who,String(10+i)));
    for (let n=0;n<1800;n++) add("behind"+n,6,{played:5},"00");
    sql.exec("COMMIT");
    const data = await standing(db);
    sql.close();
    const listed = tied.map(({name}) => data.top.findIndex(row=>row[2]===tagOf(name,data.salt))+1);
    assert.deepEqual(listed,radiant);
    const career = tied.map(who => {
      const saves = new Map(plays(who).map(p=>[p,{finished:"Solved",guesses:[{},{},{}],...(p.daily&&{dailyResult:"won"})}]));
      const {level,placement} = rules.careerRank(saves,data,tagOf(who.name,data.salt));
      return [level,placement];
    });
    assert.deepEqual(career,radiant.map(place => place ? [9,place] : [8,undefined]));
  };
  const names = ["a","b","c","d"];
  // All the same, so whoever got there first: 499 and 500 are Radiant, 501 and 502 aren't.
  await check(names.map(name=>({name})),[499,500,0,0]);
  // More puzzles finished on release day goes first, even for someone who got there last.
  await check(names.map((name,i)=>({name,daily:i===3 ? 6 : 5})),[500,0,0,499]);
  // Someone ahead who only played the archive isn't Radiant, but still takes up one of the 500 places.
  await check(names.map(name=>({name})),[498,499,0,0],true);
});

test("Radiant takes a top 500 place, 70% of released puzzles and 5 release-day finishes", async () => {
  const {db,sql} = fixture();
  const statement = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  const add = (...row) => statement.run(...row);
  crowd(add, releases);
  // Of 8 released: 6 are enough and 5 are not. All of these are in the top ninth by score.
  const plays = { ready:[6,5], few:[5,5], archive:[8,4] };
  for (const [name,[played,daily]] of Object.entries(plays)) {
    releases.slice(0,played).forEach(({id,date},i) => add(id,name,2,1,i<daily ? date+" 18:00:00" : `2026-12-26 20:${10+i*3}:00`));
  }
  const data = await standing(db);
  assert.equal(data.released,8);
  assert.deepEqual(data.top.map(row=>row[2]),[tagOf("ready",data.salt)]);
  const rank = name => {
    const [played,daily] = plays[name];
    const saves = new Map(releases.slice(0,played).map((p,i)=>[p,{finished:"Solved",guesses:[{},{}],...(i<daily&&{dailyResult:"won"})}]));
    const {level,placement} = rules.careerRank(saves,data,tagOf(name,data.salt));
    return [level,placement];
  };
  assert.deepEqual([rank("ready"),rank("few"),rank("archive")],[[9,1],[8,undefined],[8,undefined]]);
  assert.deepEqual([rules.isRadiant(499,6,5,8),rules.isRadiant(500,6,5,8)],[true,false]);
  // Someone in the top 500 is Radiant even below the top ninth, and stops at Immortal without the rest.
  const saves = daily => new Map(releases.map((p,i)=>[p,{finished:"Solved",guesses:[{},{}],...(i<daily&&{dailyResult:"won"})}]));
  const wide = ahead => ({means:Object.fromEntries(releases.map(p=>[p.id,2])),released:8,top:[],groups:[{score:-1,players:ahead},{score:1,players:3000-ahead}]});
  assert.deepEqual([[499,5],[500,5],[499,4],[100,4]].map(([ahead,daily])=>rules.careerRank(saves(daily),wide(ahead)).level),[9,8,8,8]);
  sql.close();
});

test("forms preserve the same-site Origin and reject opaque origins", async () => {
  const form = await dashboard(get(),env);
  assert.equal(form.headers.get("Referrer-Policy"),"same-origin");
  assert.equal((await dashboard(post({password},"null"),env)).status,403);
  assert.equal((await dashboard(post({action:"logout"},"null"),env)).status,403);
});

test("a single-character analytics password allows sign-in", async () => {
  const settings = {...env, ANALYTICS_PASSWORD:"x"};
  assert.equal((await dashboard(get(),settings)).status,200);
  assert.equal((await dashboard(post({password:"y"}),settings)).status,401);
  const signed = await dashboard(post({password:"x"}),settings);
  assert.equal(signed.status,303);
  const {db,sql} = fixture();
  const page = await dashboard(get(signed.headers.get("Set-Cookie").split(";")[0]),{...settings,RESULTS:db},{puzzles:[]});
  assert.match(await page.text(),/Unique players/);
  sql.close();
});

test("missing settings, bad passwords and throttled requests do not read D1", async () => {
  for (const [req,settings,status] of [
    [get(),{},503], [get(),{...env, ANALYTICS_PASSWORD:""},503],
    [get(),{...env, ANALYTICS_PASSWORD:"   "},503],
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

test("password tries are counted per connection, which for IPv6 is the first half of the address", async () => {
  const keys = [];
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:ffff::9", "2001:db8:1:3::1", "203.0.113.7", ""]) {
    const request = post({ password: "wrong" });
    if (ip) request.headers.set("CF-Connecting-IP", ip);
    await dashboard(request, { ...env, LOGIN_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: true }; } } });
  }
  assert.deepEqual(keys, ["2001:db8:1:2", "2001:db8:1:2", "2001:db8:1:3", "203.0.113.7", "unknown"]);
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
  assert.match(html,/Mar 14: Next day 100\.0% \(1 of 1\), 7 days later too early"/);
  assert.match(html,/Mar 13: Next day no new players/);
  assert.doesNotMatch(html,/Mar 1[56]: Next day/); // not a full day yet
  assert.doesNotMatch(html,/<details class="archive-toggle">/);
  assert.doesNotMatch(html,/alpha|bravo|charlie|<name>/);
  sql.close();
});

test("hourly activity counts distinct players across starts and finishes in each Eastern hour", async () => {
  const {db,sql} = fixture();
  sql.exec(`INSERT INTO starts VALUES (1,'a','2027-11-07 05:00:00'),(2,'a','2027-11-07 05:40:00'),
    (1,'b','2027-11-07 05:59:59'),(1,'c','2027-11-08 05:00:00');
    INSERT INTO results VALUES (1,'a',2,1,'2027-11-07 05:30:00'),(2,'a',3,1,'2027-11-07 06:00:00');`);
  const data = await report(db,Date.parse("2027-11-08T06:20:00Z"));
  const fall = hourlyActivity(data,"2027-11-07");
  assert.equal(fall.hours.length,25);
  assert.deepEqual(fall.hours.slice(0,4).map(h=>h.users),[0,2,1,0]);
  assert.notEqual(fall.hours[1].label,fall.hours[2].label);
  assert.equal(hourlyActivity(data,"2027-03-14").hours.length,23);
  for (const day of [null,"2027-02-30","2026-12-20","2027-11-09"]) {
    const current = hourlyActivity(data,day);
    assert.equal(current.day,data.today);
    assert.deepEqual(current.hours.slice(0,3).map(h=>h.users),[1,0,null]);
  }
  const html = render({...data,activity:fall},[]);
  assert.match(html,/name="day" min="2026-12-21" max="2027-11-08" value="2027-11-07"/);
  assert.match(html,/1 AM EDT: Players 2/);
  assert.match(html,/1 AM EST: Players 1/);
  sql.close();
});

test("the signed dashboard submits a changed valid date without a button click", async t => {
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-24T17:00:00Z")});
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const {db,sql} = fixture();
  const page = await dashboard(get(cookie),{...env,RESULTS:db},{puzzles:[]});
  const html = await page.text();
  const [,nonce,script] = html.match(/<script nonce="([^"]+)">([\s\S]+?)<\/script>/);
  assert.ok(page.headers.get("Content-Security-Policy").includes(`script-src 'nonce-${nonce}'`));
  assert.match(html, /action="\/analytics#hourly" method="get"/);
  let change, submissions = 0;
  const picker = {defaultValue:"2026-12-24",value:"2026-12-24",validity:{valid:true},
    addEventListener(event,fn) { assert.equal(event,"change"); change = fn; },
    form:{requestSubmit() { submissions++; }}};
  runInNewContext(script,{document:{querySelector:() => picker}});
  change();
  picker.value = "";
  picker.validity.valid = false;
  change();
  assert.equal(submissions,0);
  picker.value = "2026-12-23";
  picker.validity.valid = true;
  change();
  assert.equal(submissions,1);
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

test("weekly new players run Monday to Sunday and skip growth against the first week", async () => {
  const {db,sql} = fixture();
  const add = (day,count) => { for (let i = 0; i < count; i++)
    sql.prepare("INSERT INTO starts VALUES (1,?,?)").run(day+"-"+i,day+" 12:00:00"); };
  add("2026-12-21",9); add("2026-12-27",1); add("2026-12-28",4); add("2027-01-04",2); add("2027-01-10",3); add("2027-01-18",7);
  sql.exec("INSERT INTO starts VALUES (2,'2026-12-21-0','2027-01-05 12:00:00')"); // returning, so not new again
  const data = await report(db,Date.parse("2027-01-19T12:00:00Z"));
  assert.deepEqual(data.weeks,[["2026-12-21",10],["2026-12-28",4],["2027-01-04",5],["2027-01-11",0],["2027-01-18",7]]
    .map(([day,fresh])=>({day,fresh})));
  const html = render(data,[]);
  assert.match(html,/aria-label="Dec 21 – Dec 27: New 10"/);
  assert.match(html,/aria-label="Dec 28 – Jan 3: New 4"/);
  assert.match(html,/aria-label="Jan 4 – Jan 10: New 5 · \+25\.0%"/);
  assert.match(html,/Last full week <b>0<\/b> · -100\.0%/);
  assert.match(html,/This week so far <b>7<\/b>/);
  assert.doesNotMatch(html,/Jan 18 – /);
  assert.match(render({...data,weeks:undefined},[]),/The first week shows up here once it is over/); // a copy saved before weeks existed
  sql.close();
});

test("7-day retention counts players back exactly a week later, once that day is over", async () => {
  const {db,sql} = fixture();
  const play = (player,day,puzzle) => sql.prepare("INSERT INTO starts VALUES (?,?,?)").run(puzzle,player,day+" 12:00:00");
  for (const player of ["a","b","c","d"]) play(player,"2026-12-21",1);
  play("a","2026-12-28",2); play("b","2026-12-27",2); play("c","2026-12-29",2); play("d","2026-12-28",2); play("d","2026-12-28",3);
  play("e","2026-12-22",1); play("e","2026-12-29",2);
  const early = await report(db,Date.parse("2026-12-28T17:00:00Z"));
  assert.deepEqual(early.rows.map(r=>r.week),Array(8).fill(null));
  assert.match(render(early,[]),/<b>—<\/b> 7 days later/);
  const data = await report(db,Date.parse("2026-12-29T17:00:00Z"));
  assert.deepEqual(data.rows.slice(0,3).map(r=>r.week),[2,null,null]);
  const html = render(data,[]);
  assert.match(html,/Dec 21: Next day 0\.0% \(0 of 4\), 7 days later 50\.0% \(2 of 4\)/);
  assert.match(html,/<b>50\.0%<\/b> 7 days later/);
  sql.close();
});

test("shares are counted per puzzle, and the report works without their table", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-25T17:00:00Z");
  sql.exec(`INSERT INTO results (puzzle,player,guesses,solved,finished) VALUES (1,'a',1,1,'2026-12-24 12:00:00'),
    (1,'b',1,1,'2026-12-24 12:00:00'),(2,'a',1,1,'2026-12-24 12:00:00');
    INSERT INTO shares (puzzle,player) VALUES (1,'a'),(2,'a');`);
  const puzzles = [{id:2,date:"2026-12-23",player:{name:"old"}},{id:1,date:"2026-12-24",player:{name:"new"}}];
  const last = html => [...html.matchAll(/<td>([^<]*)<\/td><\/tr>/g)].slice(-2).map(m=>m[1]);
  assert.deepEqual(last(render(await report(db,now),puzzles)),["1 · 50.0%","1"]);
  sql.exec("DROP TABLE shares");
  const data = await report(db,now);
  assert.equal(data.shares,null);
  assert.deepEqual(last(render(data,puzzles)),["—","—"]);
  sql.close();
});

test("daily game distribution counts distinct release-day puzzles and fills gaps", async () => {
  const {db,sql} = fixture();
  const puzzles = [21,22,23,24].map(id => ({id,date:"2026-12-"+id}));
  const now = Date.parse("2026-12-24T04:59:59Z");
  assert.deepEqual((await report(db,now,puzzles)).dailyGames,[]);
  sql.exec(`INSERT INTO starts VALUES (21,'a','2026-12-21 05:00:00'),(22,'a','2026-12-22 14:00:00'),
    (23,'b','2026-12-24 04:59:59'),(21,'archive','2026-12-22 05:00:00');
    INSERT INTO results VALUES (21,'a',1,1,'2026-12-21 05:01:00'),(22,'a',2,1,'2026-12-23 05:00:00'),
    (23,'a',6,0,'2026-12-23 12:00:00'),(21,'archive',1,1,'2026-12-23 12:00:00'),
    (22,'c',1,1,'2026-12-22 14:00:00')`);
  const data = await report(db,now,puzzles);
  assert.deepEqual(data.dailyGames,[2,0,1]);
  const html = render(data,[]);
  assert.match(html,/1 daily game: Players 2 · 66.7%/);
  assert.match(html,/2 daily games: Players 0 · 0.0%/);
  assert.match(html,/3 daily games: Players 1 · 33.3%/);
  sql.close();
});

test("streaks need each day's puzzle solved on its day and end after a missed day", async () => {
  const {db,sql} = fixture();
  const puzzles = Array.from({length:12},(_,i)=>({id:50-i,date:"2026-12-"+(13+i)}));
  const win = (player,day,{on=day,solved=1,time="17:00:00"}={}) => sql.prepare("INSERT INTO results VALUES (?,?,3,?,?)")
    .run(63-day,player,solved,`2026-12-${on} ${time}`);
  for (let day = 13; day <= 23; day++) win("eleven",day);
  for (const day of [21,22,23]) win("three",day);
  for (const day of [20,21,22]) win("yesterday",day); // today's puzzle can still be solved
  for (const day of [19,20,21]) win("ended",day);
  for (const day of [18,19,20,22,23]) win("gap",day);
  for (const day of [20,21,22]) win("losttoday",day);
  win("losttoday",23,{solved:0});
  win("lost",21); win("lost",22,{solved:0}); win("lost",23);
  for (const day of [21,22,23]) win("archive",day,{on:23}); // only the 23rd was on its day
  win("late",23,{on:24,time:"04:59:59"}); // still the 23rd in New York
  const data = await report(db,Date.parse("2026-12-24T04:59:59Z"),puzzles);
  assert.deepEqual(data.streaks.map(s=>({...s})),[{length:1,players:3},{length:2,players:1},{length:3,players:2},{length:11,players:1}]);
  const html = render(data,[]);
  assert.match(html,/3\+ days<\/small><b>3<\/b>.*7\+ days<\/small><b>1<\/b>.*30\+ days<\/small><b>0<\/b>.*<b>11 days<\/b>/);
  sql.close();
});

test("shared links count new players who then played, and the report works without their table", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-26T17:00:00Z");
  sql.exec(`INSERT INTO arrivals (player,puzzle,arrived) VALUES ('old',1,'2026-12-25 12:00:00'),('new',1,'2026-12-25 12:00:00'),
    ('left',1,'2026-12-25 12:00:00'),('fast',1,'2026-12-25 12:00:00');
    INSERT INTO starts VALUES (1,'old','2026-12-10 12:00:00'),(2,'old','2026-12-25 13:00:00'),(1,'new','2026-12-25 12:05:00'),
      (1,'direct','2026-12-25 12:05:00');
    INSERT INTO results VALUES (1,'fast',1,1,'2026-12-25 12:00:00');`);
  const data = await report(db,now);
  assert.deepEqual({...data.arrivals},{opened:4,fresh:3,played:2});
  assert.match(render(data,[]),/<b>4<\/b>.*<b>3 · 75\.0%<\/b>.*<b>2 · 66\.7%<\/b>/);
  sql.exec("DROP TABLE arrivals");
  const without = await report(db,now);
  assert.equal(without.arrivals,null);
  assert.match(render(without,[]),/Opened a shared link<\/small><b>—/);
  assert.match(render({...without,streaks:undefined},[]),/3\+ days<\/small><b>—/); // a copy saved before streaks existed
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
  assert.deepEqual([...html.matchAll(/<span>(\d+) returning · ([\d.]+%)<\/span>/g)].map(m=>[Number(m[1]),m[2]]),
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

test("visit sources come from Cloudflare, are grouped by name and cached with the report", async t => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-26T17:00:00Z");
  const settings = {CLOUDFLARE_ACCOUNT_ID:"account",CLOUDFLARE_ANALYTICS_TOKEN:"token"};
  const groups = list => list.map(([name,visits]) => ({sum:{visits},dimensions:{name}}));
  const fetched = t.mock.method(globalThis,"fetch",async () => Response.json({errors:null,data:{viewer:{accounts:[{
    sites:groups([["",50],["www.reddit.com",20],["com.reddit.frontpage",10],["t.co",9],["www.google.com.hk",5],["notreddit.com",3],["<b>.example",3],["vctdle.org",0]]),
    countries:groups([["US",75],["IN",20],["",5]])}]}}}));
  const data = await savedReport(db,now,[],settings);
  const [url,{headers,body}] = fetched.mock.calls[0].arguments;
  assert.equal(url,"https://api.cloudflare.com/client/v4/graphql");
  assert.equal(headers.Authorization,"Bearer token");
  assert.deepEqual(JSON.parse(body).variables,{account:"account",host:"vctdle.org",since:"2026-12-20T05:00:00Z"});
  const html = render(await savedReport(db,now+59000,[],settings),[]);
  assert.equal(fetched.mock.callCount(),1);
  assert.equal(html,render(data,[]));
  assert.match(html,/Last 7 days <b>100<\/b> visits/);
  for (const row of ["Direct or unknown</span><b>50 · 50.0%","Reddit</span><b>30 · 30.0%","X (Twitter)</span><b>9 ·","Google</span><b>5 ·",
    "notreddit.com</span><b>3 ·","&lt;b&gt;.example</span><b>3 ·","United States</span><b>75 · 75.0%","India</span><b>20 ·","Unknown</span><b>5 ·"])
    assert.ok(html.includes("<li><span>"+row),row);
  assert.doesNotMatch(html,/<span>vctdle\.org|<b>\.example/);
  sql.close();
});

test("the dashboard works when visit sources can't be read", async t => {
  t.mock.method(console,"error",() => {});
  const settings = {CLOUDFLARE_ACCOUNT_ID:"account",CLOUDFLARE_ANALYTICS_TOKEN:"token"};
  const fetched = t.mock.method(globalThis,"fetch",async () => { throw new Error("offline"); });
  assert.equal(await visitSources({}),null);
  assert.equal(fetched.mock.callCount(),0);
  assert.equal(await visitSources(settings),null);
  fetched.mock.mockImplementation(async () => Response.json({data:null,errors:[{message:"not authorized"}]}));
  assert.equal(await visitSources(settings),null);
  fetched.mock.mockImplementation(async () => new Response("<html>",{status:502}));
  assert.equal(await visitSources(settings),null);
  const {db,sql} = fixture();
  const data = await savedReport(db,Date.parse("2026-12-26T17:00:00Z"),[],settings);
  assert.match(render(data,[]),/Web Analytics couldn't be read/);
  assert.match(render({...data,sources:undefined},[]),/Web Analytics couldn't be read/); // a copy saved before sources existed
  sql.close();
});

test("Career reach counts each active browser once across all three buttons", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-28T17:00:00Z");
  sql.exec("UPDATE analytics_since SET since='2026-12-27 05:00:00' WHERE metric='career'");
  assert.match(render(await report(db,now),[]), /<strong>—<\/strong> 0 of 0 unique players/);
  sql.exec(`INSERT INTO starts VALUES (1,'a','2026-12-27 05:00:00'),(2,'a','2026-12-28 06:00:00'),
    (1,'c','2026-12-28 05:00:00'),(1,'old','2026-12-27 04:59:59');
    INSERT INTO results VALUES (1,'b',1,1,'2026-12-27 12:00:00');
    INSERT INTO career_visits VALUES ('a','header'),('a','card'),('a','result'),('b','result'),('old','header'),('other','card')`);
  const data = await report(db,now);
  assert.deepEqual({...data.career},{since:"2026-12-27 05:00:00",active:3,visited:2,header:1,card:1,result:2});
  assert.match(render(data,[]), /66.7%<\/strong> 2 of 3 unique players opened Career/);
  sql.exec("DROP TABLE career_visits");
  assert.match(render(await report(db,now),[]), /Career tracking unavailable/);
  sql.close();
});

test("accounts made are counted by Eastern day, and the report works without their table", async () => {
  const {db,sql} = fixture(), now = Date.parse("2026-12-30T22:00:00Z");
  const boxes = data => [...render(data,[]).match(/Accounts made<\/h2>([\s\S]*?)<\/section>/)[1].matchAll(/<small>(.*?)<\/small><b>(.*?)<\/b>/g)].map(m=>m.slice(1).join(" "));
  assert.deepEqual(boxes(await report(db,now)),["Today 0","Last 7 days 0","Total 0"]);
  // Eastern days start at 05:00 UTC in winter, and the last 7 days start on December 24.
  ["2026-12-30 05:00:00","2026-12-30 21:00:00","2026-12-30 04:59:59","2026-12-24 05:00:00","2026-12-24 04:59:59"].forEach((made,i) =>
    sql.prepare("INSERT INTO accounts (id,player,created) VALUES (?,?,?)").run("account"+i,"player"+i,made));
  assert.deepEqual(boxes(await report(db,now)),["Today 2","Last 7 days 4","Total 5"]);
  sql.exec("DELETE FROM accounts WHERE id = 'account0'");
  assert.deepEqual(boxes(await report(db,now)),["Today 1","Last 7 days 3","Total 4"]);
  sql.exec("DROP TABLE accounts");
  assert.deepEqual(boxes(await report(db,now)),["Today —","Last 7 days —","Total —"]);
  sql.close();
});

test("bullet hell players are counted once per period, and the report works without their table", async () => {
  const {db,sql} = fixture();
  const now = Date.parse("2027-01-05T17:00:00Z");
  assert.match(render(await report(db,now),[]),/Bullet hell players<\/h2>\s*<div class="stats"><div><small>Today<\/small><b>0<\/b>[\s\S]*No one has been counted yet/);
  sql.exec(`INSERT INTO bullet_hell VALUES ('2026-12-25','a'),('2026-12-29','b'),('2026-12-30','a'),('2026-12-30','c'),
    ('2027-01-05','a'),('2027-01-05','d')`);
  const data = await report(db,now);
  assert.deepEqual({...data.bulletHell},{total:4,weekly:3,today:2,since:"2026-12-25"});
  assert.equal(data.totals.total,0); // not mixed up with the daily puzzle's players
  assert.match(render(data,[]),/Today<\/small><b>2<\/b>.*Last 7 days<\/small><b>3<\/b>.*All time<\/small><b>4<\/b>[\s\S]*counted since Dec 25/);
  sql.exec("DROP TABLE bullet_hell");
  const without = await report(db,now);
  assert.equal(without.bulletHell,null);
  assert.match(render(without,[]),/Bullet hell players<\/h2>\s*<div class="stats"><div><small>Today<\/small><b>—/);
  sql.close();
});

import { editorData, loadSchedule, saveOrder } from "../ordering.mjs";
import { boundary } from "../analytics.mjs";

const base = { puzzles: ["2020-01-01","2099-02-01","2099-02-02","2099-02-03"]
  .map((date,i) => ({id:i+1, date, player:{name:"Pro "+i}, clip:{reveal:"clips/clip-"+(i+1)+"-unblurred.mp4"}})) };
const change = { revision:0, slots:base.puzzles.slice(1).map(p => p.date), order:[4,2,3] };
const requestOrder = (value, headers={}) => new Request(origin+"/analytics", {
  method:"POST", headers:{"Content-Type":"application/json",origin,...headers},body:JSON.stringify(value)
});
const save = (db,input,locked="2020-01-01") => saveOrder(requestOrder(input),db,base,"test@example.org",locked,boundary);

test("only one concurrent save wins, and new releases preserve saved order and history", async () => {
  const {db} = fixture();
  assert.deepEqual((await loadSchedule(db,base)).puzzles,base.puzzles);
  const responses = await Promise.all([save(db,change),save(db,change)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const more = {puzzles:[...base.puzzles,{id:5,date:"2099-02-04"}]};
  const {puzzles,editor} = await editorData(db,more,"2099-02-01");
  assert.deepEqual(puzzles.map(p=>p.id),[1,4,2,3,5]);
  assert.deepEqual(editor.history.map(h=>h.order),[[2,3,5],[2,3,5]]);
  const previous = (await editorData(db,base,"2020-01-01")).editor.history[1];
  assert.equal((await save(db,{...change,revision:1,order:previous.order})).status,200);
  assert.deepEqual((await loadSchedule(db,base)).puzzles,base.puzzles);
  assert.equal((await editorData(db,base,"2020-01-01")).editor.history.length,3);
});

test("rejects duplicates, missing, foreign and released IDs, changed dates and stale editors", async () => {
  const {db} = fixture();
  for (const order of [[4,4,2],[4,2],[1,2,3],[3,2,77],["4",2,3],[2,3,4]]) {
    assert.equal((await save(db,{...change,order})).status,400);
  }
  assert.equal((await save(db,{...change,slots:change.slots.slice().reverse()})).status,409);
  assert.equal((await save(db,change,"2099-02-01")).status,409);
  // Simulate an old page whose cutoff passes before SQLite commits.
  assert.equal((await saveOrder(requestOrder(change),db,base,"editor","2020-01-01",()=> "2000-01-01 00:00:00")).status,409);
  assert.equal((await loadSchedule(db,base)).revision,0);
});

test("unauthenticated, expired, cross-origin and rate-limited saves cannot write", async t => {
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2027-03-16T12:00:00Z")});
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const {db} = fixture();
  const settings = {...env,RESULTS:db};
  for (const headers of [{},{cookie:"invalid"},{cookie,origin:"https://other.example"},{cookie,origin:"null"}]) {
    assert.equal((await dashboard(requestOrder(change,headers),settings,base)).status,403);
  }
  const blocked = {...settings,LOGIN_LIMIT:{limit:async()=>({success:false})}};
  assert.equal((await dashboard(requestOrder(change,{cookie}),blocked,base)).status,429);
  t.mock.timers.tick(4*3600000);
  assert.equal((await dashboard(requestOrder(change,{cookie}),settings,base)).status,403);
  assert.equal((await loadSchedule(db,base)).revision,0);
});

test("the Eastern cutoff gates reordered puzzles but not their video files", async t => {
  const {db} = fixture();
  assert.equal((await save(db,change)).status,200);
  const SCHEDULE = await loadSchedule(db,base);
  const fetchPath = path => worker.fetch(new Request(origin+path), {SCHEDULE,CLIPS:{get:async()=>({body:"ok",size:2})}});
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2099-02-01T04:58:59Z")});
  assert.doesNotMatch(await (await fetchPath("/puzzles.js")).text(),/Pro 3/);
  assert.equal((await fetchPath("/clips/clip-4-unblurred.mp4")).status,200);
  t.mock.timers.tick(1000);
  const released = await (await fetchPath("/puzzles.js")).text();
  assert.match(released,/Pro 3/);
  assert.doesNotMatch(released,/Pro 1/);
  assert.equal((await fetchPath("/clips/clip-4-unblurred.mp4")).status,200);
  assert.equal((await fetchPath("/clips/clip-2-unblurred.mp4")).status,200);
});

test("the existing analytics session can preview and save a schedule without extra credentials", async () => {
  const {db,sql} = fixture();
  const settings = {...env, RESULTS:db};
  const cookie = (await dashboard(post({password}),settings)).headers.get("Set-Cookie").split(";")[0];
  assert.doesNotMatch(await (await dashboard(get(),settings,base)).text(),/id="edit-order"/);
  const page = await dashboard(get(cookie),settings,base);
  assert.match(await page.text(),/id="edit-order"/);
  assert.equal((await dashboard(requestOrder(change,{cookie}),settings,base)).status,200);
  assert.equal(sql.prepare("SELECT editor FROM schedule_history").get().editor,"analytics");
  assert.equal((await dashboard(requestOrder(change,{cookie}),settings,base)).status,409);
  assert.deepEqual((await loadSchedule(db,base)).puzzles.map(p=>p.id),[1,4,2,3]);
});

test("rank-only changes survive a reorder, a locked release and previewing schedule history", async () => {
  const {db,sql} = fixture();
  sql.prepare("INSERT INTO schedule_history(revision,editor,assignments) VALUES (1,'analytics',?)")
    .run(JSON.stringify(base.puzzles.map(p=>[p.id,p.date])));
  const same = {...change,revision:1,order:[2,3,4],predictions:{4:"Gold"}};
  assert.equal((await save(db,same)).status,200);
  assert.equal((await save(db,{...change,revision:2})).status,200);
  const {puzzles,editor} = await editorData(db,base,"2020-01-01");
  assert.equal(puzzles[1].id,4);
  assert.equal(puzzles[1].prediction,"Gold");
  assert.deepEqual(editor.history.map(h=>h.predictions[4]),["Gold","Gold",null,null]);
  const remaining = {revision:3,slots:change.slots.slice(1),order:[2,3],predictions:{2:"Iron"}};
  assert.equal((await save(db,remaining,change.slots[0])).status,200);
  assert.equal((await loadSchedule(db,base)).puzzles[1].prediction,"Gold");
});

test("only listed ranks are accepted for upcoming IDs", async () => {
  const {db} = fixture();
  for (const predictions of [{1:"Gold"},{77:"Gold"},{2:"gold"},{2:42},{2:""},null,[]]) {
    assert.equal((await save(db,{...change,predictions})).status,400);
  }
  assert.equal((await loadSchedule(db,base)).revision,0);
});

test("legacy null predictions use the initial rank and new saves require a manual rank", async () => {
  const {db} = fixture();
  const schedule = {puzzles:[{...base.puzzles[3],prediction:"Silver"}]};
  const update = (revision,rank) => saveOrder(requestOrder({revision,slots:[change.slots[2]],order:[4],
    predictions:{4:rank}}),db,schedule,"analytics","2020-01-01",boundary);
  await db.prepare("INSERT INTO schedule_history(revision,editor,assignments) VALUES (1,'analytics',?)")
    .bind(JSON.stringify([[4,change.slots[2],null]])).run();
  assert.equal((await loadSchedule(db,schedule)).puzzles[0].prediction,"Silver");
  assert.equal((await update(1,"Radiant")).status,200);
  assert.equal((await loadSchedule(db,schedule)).puzzles[0].prediction,"Radiant");
  assert.equal((await update(2,null)).status,400);
  assert.equal((await loadSchedule(db,schedule)).puzzles[0].prediction,"Radiant");
});

test("manual exclusions survive refresh and leave puzzle results intact", async () => {
  const {db,sql} = fixture();
  const dates = Array.from({length:5},(_,i)=>({id:i,date:"2026-12-"+(21+i)}));
  const now = Date.parse("2026-12-26T22:00:00Z");
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  for (const {id,date} of dates) {
    for (let i=0; i<10; i++) add.run(id,"player"+i,i ? 3 : 1,1,date+" 12:00:00");
  }
  sql.exec("INSERT INTO career_exclusions(player) VALUES ('player0')");
  const ranks = async time => (await careerRanks(get(),db,dates,time)).json();
  for (const time of [now,now+900000]) {
    const data = await ranks(time);
    assert.deepEqual(data.out,[tagOf("player0",data.salt)]);
    assert.equal(data.top.length,9); // everyone else is in the top 500 and played every day
    assert.ok(!data.top.some(([,,tag])=>tag===tagOf("player0",data.salt)));
    assert.equal(data.groups[0].players,9);
    assert.equal(data.means[0],2.8);
  }
  sql.exec("DELETE FROM career_exclusions WHERE player='player0'");
  const back = await ranks(now+1800000);
  assert.equal(back.top[0][2],tagOf("player0",back.salt));
  sql.close();
});

test("a banned player can send one appeal, which analytics shows and answers", async t => {
  const {db,sql} = fixture();
  const now = Date.parse("2026-12-28T17:00:00Z"), cheater = "c".repeat(24);
  t.mock.timers.enable({apis:["Date"],now});
  sql.prepare("INSERT INTO results VALUES (1,?,1,1,'2026-12-25 12:00:00')").run(cheater);
  const insert = sql.prepare("INSERT INTO bans (player, tag, banned) VALUES (?,?,?)");
  insert.run(cheater,"tag1","2026-12-26 12:00:00");
  insert.run("d".repeat(24),"tag2","2026-12-28 12:00:00"); // hasn't been told yet
  const send = (path,body) => worker.fetch(new Request(origin+path,{method:"POST",body:JSON.stringify(body)}),{RESULTS:db});
  const state = async () => (await send("/api/ban",{player:cheater})).json();
  const appeal = (player,message) => send("/api/ban/appeal",{player,message});
  for (const bad of ["","   ",5,undefined,"x".repeat(1001)]) assert.equal((await appeal(cheater,bad)).status,400);
  assert.equal((await appeal("d".repeat(24),"hi")).status,404);
  assert.equal((await appeal("e".repeat(24),"hi")).status,404);
  assert.deepEqual(await state(),{ban:"tag1",appeal:null});
  assert.deepEqual(await (await appeal(cheater," <b>I just watch a lot</b> ")).json(),{ban:"tag1",appeal:"sent"});
  assert.equal((await appeal(cheater,"again")).status,200); // the first message stands
  const settings = {...env,RESULTS:db}, schedule = {puzzles:[]};
  const answer = (action,cookie,from) => dashboard(new Request(origin+"/analytics",{method:"POST",body:new URLSearchParams({action,ban:"tag1"}),
    headers:{origin:from ?? origin,...(cookie && {cookie})}}),settings,schedule);
  const cookie = (await dashboard(post({password}),env)).headers.get("Set-Cookie").split(";")[0];
  const page = async () => (await dashboard(get(cookie),settings,schedule)).text();
  let html = await page();
  assert.match(html,/<b>1<\/b> waiting[\s\S]*&lt;b&gt;I just watch a lot&lt;\/b&gt;[\s\S]*1 puzzles finished, 1 on the first guess · Ban ID tag1/);
  assert.ok(!html.includes(cheater) && !html.includes("again</blockquote>"));
  assert.equal((await answer("lifted")).status,403);
  assert.equal((await answer("lifted",cookie,"https://other.test")).status,403);
  assert.equal((await state()).ban,"tag1");
  const kept = await answer("kept",cookie);
  assert.deepEqual([kept.status,kept.headers.get("Location")],[303,"/analytics#appeals"]);
  assert.deepEqual(await state(),{ban:"tag1",appeal:"kept"});
  await answer("lifted",cookie);
  assert.deepEqual(await state(),{ban:null,appeal:null});
  html = await page();
  assert.match(html,/<b>0<\/b> waiting[\s\S]*Answered \(1\)[\s\S]*Ban lifted/);
  // Only a player who is Radiant can be banned again.
  assert.doesNotMatch(html,/Ban again/);
  await answer("kept",cookie);
  assert.deepEqual(await state(),{ban:null,appeal:null});
  assert.equal(sql.prepare("SELECT decision FROM ban_appeals").get().decision,"lifted");
  sql.prepare("UPDATE saved_report SET report = json_set(report,'$.radiant',json(?)) WHERE id = 2").run(JSON.stringify([[cheater,1]]));
  assert.match(await page(),/Ban lifted[\s\S]*Ban again/);
  await answer("kept",cookie);
  assert.deepEqual(await state(),{ban:"tag1",appeal:"kept"});
  sql.exec("DROP TABLE ban_appeals");
  assert.match(await page(),/Ban appeals unavailable/);
  sql.close();
});

test("games count every puzzle once per player, and months count each player once", async () => {
  const {db,sql} = fixture();
  const start = sql.prepare("INSERT INTO starts VALUES (?,?,?)"), finish = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  start.run(1,"a","2026-12-31 18:00:00");
  finish.run(1,"a",3,1,"2027-01-01 18:00:00"); // finished the next day: one game, active in both months
  finish.run(2,"a",1,1,"2027-01-01 18:05:00");
  finish.run(1,"b",2,1,"2027-01-01 04:59:59"); // still December in New York
  start.run(2,"b","2027-01-02 18:00:00");
  const data = await report(db,Date.parse("2027-01-02T20:00:00Z"));
  assert.deepEqual(data.months,[{month:"2026-12",players:2,games:2},{month:"2027-01",players:2,games:2}]);
  assert.deepEqual(data.plays,{today:1,weekly:4,monthly:4,total:4});
  assert.deepEqual(data.rows.slice(-3).map(r=>[r.active,r.games]),[[2,2],[1,1],[1,1]]);
  const html = render(data,[]);
  assert.match(html,/Non-unique players<\/h2>\s*<div class="grid" id="non-unique"><article>Active today<strong>1<\/strong><\/article><article>Last 7 days<strong>4</);
  assert.match(html,/January 2027 <small>so far<\/small><\/th>\s*<td>2<\/td><td>7,600 <small>3,400 – 16,200<\/small><\/td><td>2<\/td>/);
  assert.match(render({...data,today:"2026-12-31",months:data.months.slice(0,1)},[]),/January 2027<\/th>\s*<td>—<\/td><td>7,600/);
  sql.close();
});

test("the public standings can't be used to follow a player from one refresh to the next", async () => {
  const {db,sql} = fixture();
  const dates = Array.from({length:5},(_,i)=>({id:i,date:"2026-12-"+(21+i)}));
  const now = Date.parse("2026-12-26T22:00:00Z");
  const add = sql.prepare("INSERT INTO results VALUES (?,?,?,?,?)");
  for (const {id,date} of dates) for (let i=0; i<10; i++) add.run(id,"player"+i,1+i,1,date+" 12:00:00");
  sql.exec("INSERT INTO career_exclusions(player) VALUES ('player9')");
  const ranks = async time => (await careerRanks(get(),db,dates,time)).json();
  const [first,same,next] = [await ranks(now),await ranks(now+60_000),await ranks(now+900_000)];
  const codes = ({top,out}) => [...top.map(row=>row[2]),...out];
  assert.deepEqual(codes(same),codes(first)); // kept for 15 minutes
  assert.equal(new Set([...codes(first),...codes(next)]).size,20); // then every code is new
  assert.ok(!JSON.stringify(first).includes(String(Date.parse("2026-12-25T12:00:00Z")/1000))); // nor when anyone finished
  for (const data of [first,next]) assert.equal(data.top.findIndex(row=>row[2]===tagOf("player3",data.salt)),3);
  sql.close();
});
