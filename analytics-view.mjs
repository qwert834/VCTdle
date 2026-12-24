const number = n => n.toLocaleString("en-US");
const rate = (n,d) => d ? (100 * n / d).toFixed(1) + "%" : "—";
// The share of the players who were returning, to go next to their number
const share = (returning,players) => players ? " · " + rate(returning,players) : "";
const date = day => new Date(day).toLocaleDateString("en-US", {month:"short",day:"numeric",timeZone:"UTC"});
const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

export function login(message = "") {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · VCTdle Analytics</title>
<style>
@font-face{font-family:Anton;src:url(/fonts/Anton-latin.woff2)}
@font-face{font-family:DIN;src:url(/fonts/DINish-Medium.woff2)}
body{margin:0;min-height:100svh;display:grid;place-items:center;background:#0b1218;color:#f4f7fa;font:17px DIN,Arial,sans-serif}
main{width:min(88%,420px)}a{color:white;text-decoration:none;font:30px Anton}
form{background:#16212b;padding:clamp(20px,5vw,32px);margin:16px 0;border-top:3px solid #52e2ca}
h1{font:34px Anton;text-transform:uppercase;margin:0 0 24px}label{color:#c0ccd6}
input,button{display:block;width:100%;box-sizing:border-box;font:inherit;padding:14px;border:1px solid #647580}
input{margin:8px 0 18px;background:#0b1218;color:white}button{background:#52e2ca;color:#0b1218;border:0;font-weight:bold;cursor:pointer}
button:hover{background:#91f5e3}p{color:#ff9eaa}small{color:#abbac6}
</style><main><a href="/">VCTdle</a>
<form method="post" action="/analytics"><h1>Private analytics</h1>
<label>Dashboard password<input type="password" name="password" autocomplete="current-password" required></label>
${message ? '<p role="alert">'+escape(message)+'</p>' : ""}
<button>Sign in</button></form><small>Sessions expire after 4 hours.</small></main></html>`;
}

// A link or image path from puzzles.js, kept to this site's own paths and VLR's image host.
const local = path => /^[\w][\w ./-]*$/.test(path ?? "") && !path.includes("..") ? "/" + encodeURI(path) : "";
const remote = url => /^https:\/\/owcdn\.net\/[\w./-]+$/.test(url ?? "") ? url : "";
const day = d => new Date(d).toLocaleDateString("en-US", {weekday:"short",month:"short",day:"numeric",timeZone:"UTC"});

// The rank icons the game shows (rankIcon in game.js), in the order of the levels in difficulty.js.
const RANKS = ["Iron","Bronze","Silver","Gold","Platinum","Diamond","Ascendant","Immortal","Radiant"];
const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
function rank(label) {
  const i = RANKS.indexOf(label);
  if (i < 0) return `<span class="rank">${escape(label ?? "No prediction")}</span>`;
  return `<img class="rank" src="${RANK_ICONS}/${Math.min(3*i+5,27)}/largeicon.png" alt="${label}" title="${label}">`;
}

// The player card each upcoming puzzle ends on, with the answer, so it stays behind the password.
function card(p, photos) {
  const pl = p.player ?? {}, clip = p.clip ?? {};
  const photo = remote(photos[pl.id]), still = local(p.still), video = local(clip.file);
  const facts = [pl.team, pl.role, pl.country, pl.region].filter(Boolean).map(escape).join(" · ");
  const stats = (p.stats ?? []).map(([label,value]) => `<div><small>${escape(label)}</small><b>${escape(value)}</b></div>`).join("");
  const links = [
    video && `<a href="${video}">Blurred clip</a>`,
    /^\d+$/.test(p.matchId ?? "") && `<a href="https://www.vlr.gg/${p.matchId}">VLR match</a>`,
    /^\d+$/.test(pl.id ?? "") && `<a href="https://www.vlr.gg/player/${pl.id}">VLR player</a>`,
  ].filter(Boolean).join("");
  // VLR's image host refuses images requested without a referrer, which this page's policy leaves out.
  return `<article class="card">
    ${still ? `<img class="still" src="${still}" alt="First frame" loading="lazy">` : ""}
    <div class="body">
      <div class="line"><small>#${p.number} · ${day(p.date)}</small>${rank(p.prediction)}</div>
      <div class="who">${photo ? `<img src="${photo}" alt="" loading="lazy" referrerpolicy="strict-origin">` : ""}<div><strong>${escape(pl.name ?? "?")}</strong><small>${facts}</small></div></div>
      <p class="play">${escape(p.title ?? "")} as ${escape(p.agent ?? "")}<br><small>${escape(p.event ?? "")} · round ${escape(p.round ?? "?")}</small></p>
      ${stats ? `<div class="stats">${stats}</div>` : ""}
      ${p.summary ? `<p>${escape(p.summary)}</p>` : ""}
      ${links ? `<nav>${links}</nav>` : ""}
    </div></article>`;
}

// A line graph of some days. Each series is a class name, a title and the value of a day, or null for a gap.
function graph(rows, series, text, unit = "") {
  if (!rows.length) return "";
  // The top of the graph is a round, even number, so that the line halfway up is one too.
  const peak = Math.max(1, ...rows.flatMap(r => series.map(([,,value]) => value(r) ?? 0)));
  const size = 10 ** Math.floor(Math.log10(peak));
  const top = Math.max(2, [1,2,4,6,8,10].find(n => n * size >= peak) * size);
  // Every day is a column of the same width, with its points in the middle. The page's policy allows no scripts,
  // so the numbers of a day show with CSS when the pointer is over its column.
  const lines = series.map(([name,,value]) => {
    let pen = "M";
    const path = rows.map((r,i) => {
      if (value(r) === null) { pen = "M"; return ""; }
      const point = pen + (100*(i+.5)/rows.length).toFixed(2) + " " + (100-100*value(r)/top).toFixed(2);
      pen = "L";
      return point;
    }).join("");
    return `<path class="${name}" d="${path}"/>`;
  }).join("");
  const columns = rows.map((r,i) => {
    const label = date(r.day) + ": " + series.map(([name,title,value]) => title + " " + text(r,name,value(r))).join(", ");
    return `<div class="day" aria-label="${label}" role="img">
      ${series.map(([name,,value]) => value(r) === null ? "" : `<i class="${name}" style="bottom:${(100*value(r)/top).toFixed(2)}%"></i>`).join("")}
      <div class="tip${i >= rows.length/2 ? " left" : ""}"><b>${date(r.day)}</b>${series.map(([name,title,value]) => `<span><i class="${name}"></i>${title}<b>${text(r,name,value(r))}</b></span>`).join("")}</div>
      ${i % Math.ceil(rows.length/5) === 0 ? "<small>"+date(r.day)+"</small>" : ""}</div>`;
  }).join("");
  const ticks = [top,top/2,0].map(n => `<span class="tick" style="bottom:${100*n/top}%">${number(n)}${unit}</span>`).join("");
  return `<div class="chart">${ticks}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${columns}</div>`;
}

export function render({ today, firstDay, totals, rows, games }, puzzles, upcoming = [], photos = {}) {
  const current = rows.at(-1) ?? { active: 0, fresh: 0 };
  const complete = rows.slice(0,-2);
  const sum = key => complete.reduce((n,r) => n + r[key],0);
  const cards = [
    ["Active today", current.active, current.active - current.fresh],
    ["Last 7 days", totals.weekly, totals.weeklyReturning],
    ["Last 30 days", totals.monthly, totals.monthlyReturning],
    ["Since "+date(firstDay)+", "+firstDay.slice(0,4), totals.total, totals.totalReturning]
  ];
  const series = [["active","Active",r => r.active], ["returning","Returning",r => r.active - r.fresh], ["fresh","New",r => r.fresh]];
  const chart = graph(rows, series, (r,name,value) => number(value) + (name === "returning" ? share(value,r.active) : ""));
  // A day without new players has no retention, so the line has a gap there.
  const retention = graph(complete, [["retained","Back next day",r => r.fresh ? 100*r.retained/r.fresh : null]],
    (r,name,value) => value === null ? "no new players" : `${rate(r.retained,r.fresh)} (${number(r.retained)} of ${number(r.fresh)})`, "%");
  const entries = puzzles.map((p,i) => {
    const g = games.find(row => row.puzzle === p.id) || { started:0, finished:0, won:0 };
    return `<tr><th scope="row"><a href="/#${i+1}">#${i+1}</a> ${escape(p.player.name)} <small>${date(p.date)}</small></th>
      <td>${number(g.started)}</td><td>${number(g.finished)}</td><td>${rate(g.finished,g.started)}</td>
      <td>${rate(g.won,g.finished)}</td><td>${g.average?.toFixed(2) ?? "—"}</td></tr>`;
  }).reverse().join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Player analytics · VCTdle</title>
<style>
@font-face{font-family:Anton;src:url(/fonts/Anton-latin.woff2)}
@font-face{font-family:DIN;src:url(/fonts/DINish-Medium.woff2)}
*{box-sizing:border-box}body{margin:0;background:#0b1218;color:#f4f7fa;font:16px/1.45 DIN,Arial,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1120px,92%);margin:0 auto 64px}header,.line{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header{padding:20px 0;border-bottom:1px solid #36434c}header a{font:26px Anton;color:white}a,b,header span{color:#52e2ca;text-decoration:none}
header span{letter-spacing:2px;font-size:12px}h1,h2,strong{font:normal 24px Anton;text-transform:uppercase;margin:0}
h1{font-size:clamp(32px,5vw,54px);margin:32px 0 18px}strong{display:block;font-size:clamp(28px,4vw,44px);color:white}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}article,section{background:#16212b;padding:clamp(14px,2.4vw,28px)}
article{border-top:3px solid #35434e}article:first-child{border-color:#52e2ca}section{margin-top:18px}
article span{display:block;color:#bbaaff;margin-top:5px;font-size:clamp(14px,1.4vw,17px)}
small,p,article,th,summary{color:#abbac6}p{margin:12px 0 0}small{font-size:13px}summary{cursor:pointer;padding-top:18px}
.chart{display:flex;position:relative;height:220px;margin:28px 0 40px 48px;border-bottom:1px solid #52606a;background:linear-gradient(#31404b 1px,transparent 1px) 0 0/100% 50%}
.active{--line:#f4f7fa}.returning{--line:#9981f4}.fresh{--line:#52e2ca}.retained{--line:#ffb454}
.chart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.chart path{fill:none;stroke:var(--line);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.tick{position:absolute;right:100%;margin-right:10px;transform:translateY(50%);color:#abbac6;font-size:13px}
.day{flex:1;position:relative}.day>small{position:absolute;top:104%;left:50%;transform:translateX(-50%);white-space:nowrap}
.day>i{position:absolute;left:50%;width:8px;height:8px;margin:0 0 -4px -4px;border-radius:50%;background:var(--line);box-shadow:0 0 0 2px #16212b}
.day:hover{background:linear-gradient(#647580,#647580) center/1px 100% no-repeat}
.tip{display:none;position:absolute;z-index:1;top:0;left:calc(50% + 12px);min-width:150px;white-space:nowrap;padding:10px 12px;background:#0b1218;border:1px solid #52606a;pointer-events:none}
.tip.left{left:auto;right:calc(50% + 12px)}.day:hover .tip{display:block}.tip b{color:white;font-weight:normal}
.tip span{display:flex;align-items:center;gap:8px;color:#abbac6;font-size:14px}.tip span b{margin-left:auto;text-align:right}
.tip i,.key i{display:inline-block;flex:none;width:10px;height:10px;border-radius:50%;background:var(--line)}
.key{display:flex;flex-wrap:wrap;gap:4px 16px;color:#abbac6}.key b{color:white;font-weight:normal}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;text-align:right;margin-top:12px}
td,th{padding:12px 9px;border-bottom:1px solid #30404b;font-weight:400}th:first-child{text-align:left}tbody th{color:white}
th small,th a{margin:0 6px}thead{font-size:14px}details{margin-top:6px}
.performance:has(.archive-toggle:not([open])) tbody tr:nth-child(n+4),
.archive-toggle[open] .expand,.archive-toggle:not([open]) .collapse{display:none}
.archive-toggle summary{color:#52e2ca;padding:10px 0;width:fit-content}
.archive-toggle summary:hover{text-decoration:underline}
@media(max-width:660px){.grid{grid-template-columns:1fr 1fr}.chart{height:170px;margin-left:40px}.day>small{font-size:11px}.day>i{width:4px;height:4px;margin:0 0 -2px -2px;box-shadow:none}.tip{width:170px;white-space:normal;transform:translateX(-20%)}.tip.left{transform:translateX(20%)}body{font-size:15px}}
header button{background:#293947;color:white;font:inherit;padding:8px 14px;border:0;cursor:pointer}
header button:hover{background:#425260}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin-top:16px}
.card{padding:0;border-top-color:#9981f4;color:#abbac6}.card .still{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:#0b1218}
.card .body{padding:14px 16px 16px}.card strong{font-size:28px}.rank{color:#bbaaff;font-weight:bold}img.rank{width:44px;height:44px;object-fit:contain}
.who{display:flex;gap:12px;align-items:center;margin-top:10px}.who img{width:56px;height:56px;object-fit:cover;background:#0b1218}
.who small{display:block}.play{color:#f4f7fa}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:12px}
.stats div{background:#0b1218;padding:6px 8px}.stats b{display:block;color:white;font-weight:normal;font-size:18px}
.card nav{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px}
</style>
<main><header><a href="/">VCTdle</a><span>PRIVATE ANALYTICS</span>
<form method="post" action="/analytics"><button name="action" value="logout">Sign out</button></form></header>
<div class="line"><h1>Unique players</h1><small>${today} · Eastern time · <a href="/analytics">Refresh</a></small></div>
<div class="grid">${cards.map(([label,value,returning])=>`<article>${label}<strong>${number(value)}</strong><span>${number(returning)} returning${share(returning,value)}</span></article>`).join("")}</div>
<p>Returning players were active during the period and had played on an earlier Eastern calendar day. The percentage is their share of all players in that period. Each player counts once per card.</p>
<section><div class="line"><h2>Daily activity</h2><div class="key"><span>Today</span>${series.map(([name,title,value]) => `<span><i class="${name}"></i> <b>${number(value(current))}</b> ${title.toLowerCase()}${name === "returning" ? share(value(current),current.active) : ""}</span>`).join("")}</div></div>
<p>${rows.length ? date(rows[0].day) + (rows.length > 1 ? " – " + date(today) : "") : "No activity yet"} · Peak ${number(Math.max(0,...rows.map(r=>r.active)))} players</p>
${chart}
<details><summary>Daily breakdown</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Active</th><th>New</th><th>Returning</th><th>Back next day</th></tr></thead><tbody>
${rows.map((r,i)=>`<tr><th>${date(r.day)}</th><td>${number(r.active)}</td><td>${number(r.fresh)}</td><td>${number(r.active-r.fresh)}${share(r.active-r.fresh,r.active)}</td><td>${i<complete.length?rate(r.retained,r.fresh):"—"}</td></tr>`).reverse().join("")}
</tbody></table></div></details></section>
<section><div class="line"><h2>Next-day retention</h2><div class="key"><span>Overall</span><span><b>${rate(sum("retained"),sum("fresh"))}</b></span></div></div>
<p>The share of each day's new players who came back the next day</p>
${retention || "<p>The first day shows up here two days later.</p>"}
<p>${number(sum("retained"))} of ${number(sum("fresh"))} new players returned the next day. Excludes today and yesterday so everyone had a full day to return.</p></section>
<section class="performance"><h2>Puzzle performance</h2><div class="scroll"><table id="puzzle-performance"><thead><tr><th>Puzzle</th><th>Started</th><th>Finished</th><th>Completion</th><th>Wins / finishes</th><th>Avg turns on wins</th></tr></thead>
<tbody>${entries}</tbody></table></div>
${puzzles.length > 3 ? `<details class="archive-toggle"><summary aria-controls="puzzle-performance"><span class="expand">Show all ${puzzles.length} puzzles</span><span class="collapse">Show latest 3 puzzles</span></summary></details>` : ""}
<p>Totals include all recorded plays, including archive plays. Turns include skips.</p></section>
<section><h2>Upcoming puzzles</h2>${upcoming.length ? `<div class="cards">${upcoming.map(p => card(p, photos)).join("")}</div>` : "<p>Nothing scheduled after today.</p>"}
<p>Answers for puzzles that aren't out yet. Only signed-in visitors see this section.</p></section>
<p>Players are distinct browser IDs with a recorded start or finish. Browsers and devices count separately. Visits without a guess or skip and repeat attempts without a new record are excluded.</p>
</main></html>`;
}
