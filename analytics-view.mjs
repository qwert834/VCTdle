import { orderStyle, orderTools } from "./order-view.mjs";
import { RANKS } from "./ordering.mjs";
const number = n => n.toLocaleString("en-US");
const rate = (n,d) => d ? (100 * n / d).toFixed(1) + "%" : "—";
// The share of the players who were returning, to go next to their number
const share = (returning,players) => players ? " · " + rate(returning,players) : "";
// Share Result has been counted since this day, so earlier puzzles have finishes without a chance to share.
const SHARES_SINCE = "2026-12-24";
// Estimates made on December 29, 2026 from the first nine days: a steady flow of new players, some returning ones,
// and spikes from posts on Reddit and X. They don't update themselves. Each is [players, games].
const PROJECTIONS = { "2027-01": { low: [3400,19000], expected: [7600,43000], high: [16200,92000] } };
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
const playerPhoto = url => /^icons\/players\/\d+\.png$/.test(url ?? "") ? local(url)
  : /^https:\/\/owcdn\.net\/[\w./-]+$/.test(url ?? "") ? url : "";
const day = d => new Date(d).toLocaleDateString("en-US", {weekday:"short",month:"short",day:"numeric",timeZone:"UTC"});

// The rank icons the game shows (rankIcon in game.js), in the order of the levels in difficulty.js.
const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
function rank(label) {
  const i = RANKS.indexOf(label);
  if (i < 0) return `<span class="rank">${escape(label ?? "Unrated")}</span>`;
  return `<img class="rank" src="${RANK_ICONS}/${Math.min(3*i+5,27)}/largeicon.png" alt="${label}" title="${label}">`;
}

// The player card each upcoming puzzle ends on, with the answer, so it stays behind the password.
function card(p, photos) {
  const pl = p.player ?? {}, clip = p.clip ?? {};
  const photo = playerPhoto(photos[pl.id]), still = local(p.still), video = local(clip.file);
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

// A line graph of some days, or of weeks with a label of their own. Each series is a class name, a title and the value of a day, or null for a gap.
function graph(rows, series, text, unit = "") {
  if (!rows.length) return "";
  const title = r => r.label ?? date(r.day);
  // The top of the graph is a round, even number, so that the line halfway up is one too.
  const peak = Math.max(1, ...rows.flatMap(r => series.map(([,,value]) => value(r) ?? 0)));
  const size = 10 ** Math.floor(Math.log10(peak));
  const top = Math.max(2, [1,2,4,6,8,10].find(n => n * size >= peak) * size);
  // Each column has its points in the middle. CSS shows the values on hover.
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
    const label = title(r) + ": " + series.map(([name,about,value]) => about + " " + text(r,name,value(r))).join(", ");
    return `<div class="day" aria-label="${label}" role="img"${r.tick ? ' tabindex="0"' : ""}>
      ${series.map(([name,,value]) => value(r) === null ? "" : `<i class="${name}" style="bottom:${(100*value(r)/top).toFixed(2)}%"></i>`).join("")}
      <div class="tip${i >= rows.length/2 ? " left" : ""}"><b>${title(r)}</b>${series.map(([name,about,value]) => `<span><i class="${name}"></i>${about}<b>${text(r,name,value(r))}</b></span>`).join("")}</div>
      ${(r.showTick ?? (i % Math.ceil(rows.length/5) === 0)) ? "<small>"+(r.tick ?? date(r.day))+"</small>" : ""}</div>`;
  }).join("");
  const ticks = [top,top/2,0].map(n => `<span class="tick" style="bottom:${100*n/top}%">${number(n)}${unit}</span>`).join("");
  return `<div class="chart">${ticks}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${columns}</div>`;
}

// Sites by the name people know them by. Android apps send their package name (com.reddit.frontpage) as the site.
const SITES = [
  ["Reddit", /(^|\.)reddit(\.|$)/], ["Google", /(^|\.)google\./], ["X (Twitter)", /^t\.co$|(^|\.)(twitter|x)\.com$|^com\.twitter\./],
  ["VLR.gg", /(^|\.)vlr\.gg$/], ["Instagram", /(^|\.)instagram\./], ["Facebook", /(^|\.)facebook\./], ["Discord", /(^|\.)discord(app)?\./],
  ["YouTube", /(^|\.)youtube\.|^youtu\.be$/], ["Bing", /(^|\.)bing\.com$/], ["VCTdle's other addresses", /(^|\.)vctdle\./],
];
const siteName = host => host ? SITES.find(([,pattern]) => pattern.test(host))?.[0] ?? host.replace(/^www\./,"") : "Direct or unknown";
const regions = new Intl.DisplayNames("en", {type:"region"});
const countryName = code => { try { return regions.of(code); } catch { return "Unknown"; } };

// The biggest sources as bars, each with its visits and share of all visits. The rest are added up below them.
function bars(title, list, nameOf, most = 8) {
  const groups = new Map();
  for (const { name, visits } of list) groups.set(nameOf(name), (groups.get(nameOf(name)) ?? 0) + visits);
  const sorted = [...groups].sort((a,b) => b[1] - a[1]);
  const all = sorted.reduce((n,[,visits]) => n + visits,0), rest = sorted.slice(most);
  const row = (name,visits,width) => `<li><span>${escape(name)}</span><b>${number(visits)} · ${rate(visits,all)}</b>${width ? `<i style="width:${width.toFixed(1)}%"></i>` : ""}</li>`;
  return `<div><h3>${title}</h3><ul>${sorted.slice(0,most).map(([name,visits]) => row(name,visits,100*visits/sorted[0][1])).join("")}${
    rest.length ? row(`${rest.length} more`,rest.reduce((n,[,visits]) => n + visits,0)) : ""}</ul></div>`;
}

function dailyGamesChart(counts) {
  if (!counts.length) return "<p>No daily games recorded yet.</p>";
  const total = counts.reduce((sum,n) => sum + n, 0);
  // Space the labels evenly, always showing one and the highest game count.
  const ticks = new Set(Array.from({ length: 6 }, (_,i) => Math.round(i * (counts.length - 1) / 5)));
  const rows = counts.map((players,i) => ({
    label: `${i+1} daily ${i ? "games" : "game"}`, tick: String(i+1), showTick: ticks.has(i), players
  }));
  return `<p>Unique players · <b>${number(total)}</b> all time</p>
    ${graph(rows, [["fresh","Players",r => r.players]], (_,__,n) => number(n) + share(n,total))}
    <div class="axis">Daily games played</div>
    <p>Each player appears once at their exact number of puzzles started or finished on release day (ET). Archive plays are excluded.</p>
    <details><summary>Breakdown by games played</summary><div class="scroll"><table>
    <thead><tr><th>Daily games</th><th>Players</th><th>Share of players</th></tr></thead>
    <tbody>${rows.map(r => `<tr><th scope="row">${r.tick}</th><td>${number(r.players)}</td><td>${rate(r.players,total)}</td></tr>`).join("")}</tbody>
    </table></div></details>`;
}

function hourlyChart({ day, hours, nonce }, firstDay, today) {
  const peak = Math.max(...hours.map(h => h.users ?? 0));
  const rows = hours.map(h => ({ ...h, tick: h.label.replace(/ E[DS]T$/, "") }));
  const count = n => n === null ? "—" : number(n);
  return `<section id="hourly"><div class="line"><h2>Players per hour</h2>
    <form action="/analytics#hourly" method="get"><input aria-label="Activity date" type="date" name="day" min="${firstDay}" max="${today}" value="${day}" required><noscript><button>View day</button></noscript></form></div>
    <script nonce="${nonce}">
      const picker = document.querySelector("#hourly input");
      picker.addEventListener("change", () => {
        if (picker.validity.valid && picker.value !== picker.defaultValue) picker.form.requestSubmit();
      });
    </script>
    <p>Eastern time · Peak <b>${number(peak)}</b>${peak ? " at " + hours.find(h => h.users === peak).label : ""}</p>
    ${graph(rows, [["fresh","Players",h => h.users]], (_,__,n) => count(n))}
    <p>Each player counts once per hour when they start or finish a puzzle.</p>
    <details><summary>Hourly breakdown</summary><table><thead><tr><th>Hour (ET)</th><th>Unique players</th></tr></thead>
    <tbody>${hours.map(h => `<tr><th scope="row">${h.label}</th><td>${count(h.users)}</td></tr>`).join("")}</tbody></table></details></section>`;
}

const moment = utc => new Date(utc.replace(" ","T")+"Z").toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"}) + " ET";
function appealCard({ tag, message, sent, decision, banned, name, finished, first, radiant }) {
  const button = (action,label) => `<button name="action" value="${action}">${label}</button>`;
  return `<li><div class="line"><b>${name ? escape(name) : "No name"}</b><small>${decision ? decision === "lifted" ? "Ban lifted · " : "Ban kept · " : ""}Sent ${moment(sent)}</small></div>
    <blockquote>${escape(message)}</blockquote>
    <small>Banned ${moment(banned)} · ${number(finished)} puzzles finished, ${number(first)} on the first guess · Ban ID ${escape(tag)}</small>
    <form method="post" action="/analytics"><input type="hidden" name="ban" value="${escape(tag)}">${
      decision !== "lifted" ? button("lifted","Lift ban") : ""}${decision !== "kept" && (radiant || !decision) ? button("kept",decision ? "Ban again" : "Keep ban") : ""}</form></li>`;
}
function reviewCard({ tag, found, decision, name, finished, first, radiant }) {
  const button = (action,label) => `<button name="action" value="${action}">${label}</button>`;
  return `<li><div class="line"><b>${name ? escape(name) : "No name"}</b><small>${decision ? decision === "ban" ? "Banned · " : "Cleared · " : ""}Found ${moment(found)}</small></div>
    <small>${number(finished)} puzzles finished, ${number(first)} on the first guess · Ban ID ${escape(tag)}</small>
    <form method="post" action="/analytics"><input type="hidden" name="player" value="${escape(tag)}">${
      decision !== "ban" && radiant ? button("ban","Ban from Radiant") : ""}${decision !== "clear" ? button("clear",decision ? "Lift ban" : "Not cheating") : ""}</form></li>`;
}
function reviewsSection(reviews) {
  const open = reviews?.filter(r => !r.decision) ?? [], done = reviews?.filter(r => r.decision) ?? [];
  const list = rows => `<ul class="appeals">${rows.map(reviewCard).join("")}</ul>`;
  return `<section id="reviews"><div class="line"><h2>Suspicious players</h2>${reviews ? `<div class="key"><span><b>${number(open.length)}</b> to review</span></div>` : ""}</div>
${!reviews ? "<p>Reviews unavailable. Run results.sql to create the table.</p>" : open.length ? list(open) : "<p>Nobody to review.</p>"}
${done.length ? `<details><summary>Reviewed (${number(done.length)})</summary>${list(done)}</details>` : ""}
<p>Players the automatic check caught at Radiant, for solving hard puzzles on the first guess, seconds apart. They don't count in the standings while their results look suspicious. Nobody is banned until you ban them here, and only players who are still Radiant can be. <b>Not cheating</b> lets them back in within about 15 minutes, and they aren't checked again.</p></section>`;
}
function appealsSection(appeals) {
  const open = appeals?.filter(a => !a.decision) ?? [], done = appeals?.filter(a => a.decision) ?? [];
  const list = rows => `<ul class="appeals">${rows.map(appealCard).join("")}</ul>`;
  return `<section id="appeals"><div class="line"><h2>Ban appeals</h2>${appeals ? `<div class="key"><span><b>${number(open.length)}</b> waiting</span></div>` : ""}</div>
${!appeals ? "<p>Ban appeals unavailable. Run results.sql to create the table.</p>" : open.length ? list(open) : "<p>No appeals waiting.</p>"}
${done.length ? `<details><summary>Answered (${number(done.length)})</summary>${list(done)}</details>` : ""}
<p>Messages from players banned from Radiant. A lifted ban lets them back in within about 15 minutes, and the automatic check won't ban them again.</p></section>`;
}

function monthlySection(months, today) {
  const list = [...new Set([...months.map(m => m.month), ...Object.keys(PROJECTIONS)])].sort().reverse();
  const name = month => new Date(month + "-01").toLocaleDateString("en-US", {month:"long",year:"numeric",timeZone:"UTC"});
  const guess = (month,i) => {
    const p = PROJECTIONS[month];
    return p ? `${number(p.expected[i])} <small>${number(p.low[i])} – ${number(p.high[i])}</small>` : "—";
  };
  const rows = list.map(month => {
    const { players = 0, games = 0 } = months.find(m => m.month === month) ?? {};
    const upcoming = month > today.slice(0,7);
    return `<tr><th scope="row">${name(month)}${month === today.slice(0,7) ? " <small>so far</small>" : ""}</th>
      <td>${upcoming ? "—" : number(players)}</td><td>${guess(month,0)}</td><td>${upcoming ? "—" : number(games)}</td><td>${guess(month,1)}</td></tr>`;
  }).join("");
  return `<section id="monthly"><h2>Monthly players</h2><div class="scroll"><table>
    <thead><tr><th>Month</th><th>Unique players</th><th>Projected</th><th>Non-unique players</th><th>Projected</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p>Projections show the expected number, then the low and high cases. They are rough estimates made on Dec 29, 2026 from nine days of data and don't update. The low case has one small spike, the expected case adds an even chance of a big one like Dec 26, and the high case has two of each.</p></section>`;
}

export function render({ appeals, reviews, editor, today, firstDay, activity, totals, plays, months, rows, weeks = [], dailyGames, games, shares, streaks, arrivals, sources, bulletHell, career, accounts, rankedPlayers }, puzzles, upcoming = [], photos = {}) {
  const current = rows.at(-1) ?? { active: 0, fresh: 0 };
  const complete = rows.slice(0,-2);
  const sum = key => complete.reduce((n,r) => n + r[key],0);
  const movable = editor ? upcoming.filter(p => p.date > editor.locked) : upcoming;
  const canEdit = editor && movable.length > 0;
  const cards = [
    ["Active today", current.active, current.active - current.fresh, plays?.today],
    ["Last 7 days", totals.weekly, totals.weeklyReturning, plays?.weekly],
    ["Last 30 days", totals.monthly, totals.monthlyReturning, plays?.monthly],
    ["Since "+date(firstDay)+", "+firstDay.slice(0,4), totals.total, totals.totalReturning, plays?.total]
  ];
  const series = [["active","Active",r => r.active], ["returning","Returning",r => r.active - r.fresh], ["fresh","New",r => r.fresh]];
  const chart = graph(rows, series, (r,name,value) => number(value) + (name === "returning" ? share(value,r.active) : ""));
  // A day without new players has no retention, so the lines have a gap there. The second one ends a week earlier.
  const kept = [["retained","Next day",r => r.fresh ? 100*r.retained/r.fresh : null],
    ["week","7 days later",r => r.fresh && r.week != null ? 100*r.week/r.fresh : null]];
  const retention = graph(complete, kept, (r,name,value) => value !== null ? `${rate(r[name],r.fresh)} (${number(r[name])} of ${number(r.fresh)})`
    : r.fresh ? "too early" : "no new players", "%");
  const aged = rows.filter(r => r.week != null);
  const total = (list,key) => list.reduce((n,r) => n + r[key],0);
  const overall = { retained: rate(sum("retained"),sum("fresh")), week: rate(total(aged,"week"),total(aged,"fresh")) };
  // The first week tracked had the launch rush, so any week after it would look like a drop. Growth is only shown between later weeks.
  const full = weeks.slice(0,-1).map((w,i) => {
    const before = i > 1 ? weeks[i-1].fresh : 0;
    const change = 100 * (w.fresh - before) / before;
    return { ...w, label: date(w.day) + " – " + date(Date.parse(w.day) + 6*86400000),
      growth: before ? (change > 0 ? "+" : "") + change.toFixed(1) + "%" : "" };
  });
  const lastWeek = full.at(-1);
  const weekly = graph(full.slice(-12), [["fresh","New",r => r.fresh]], (r,name,value) => number(value) + (r.growth && " · " + r.growth));
  const streak = days => streaks ? number(streaks.reduce((n,s) => s.length >= days ? n + s.players : n,0)) : "—";
  const longest = Math.max(0, ...(streaks ?? []).map(s => s.length));
  const boxes = list => `<div class="stats">${list.map(([label,value]) => `<div><small>${label}</small><b>${value}</b></div>`).join("")}</div>`;
  const entries = puzzles.map((p,i) => {
    const g = games.find(row => row.puzzle === p.id) || { started:0, finished:0, won:0 };
    const shared = shares?.find(row => row.puzzle === p.id)?.shared ?? 0;
    return `<tr><th scope="row"><a href="/#${i+1}">#${i+1}</a> ${escape(p.player.name)} <small>${date(p.date)}</small></th>
      <td>${number(g.started)}</td><td>${number(g.finished)}</td><td>${rate(g.finished,g.started)}</td>
      <td>${rate(g.won,g.finished)}</td><td>${g.average?.toFixed(2) ?? "—"}</td>
      <td>${shares ? number(shared) + (p.date >= SHARES_SINCE ? share(shared,g.finished) : "") : "—"}</td></tr>`;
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
h1,.heading{font-size:clamp(32px,5vw,54px);margin:32px 0 18px}strong{display:block;font-size:clamp(28px,4vw,44px);color:white}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}article,section{background:#16212b;padding:clamp(14px,2.4vw,28px)}
article{border-top:3px solid #35434e}article:first-child{border-color:#52e2ca}section{margin-top:18px}
article span{display:block;color:#bbaaff;margin-top:5px;font-size:clamp(14px,1.4vw,17px)}
small,p,article,th,summary{color:#abbac6}p{margin:12px 0 0}small{font-size:13px}summary{cursor:pointer;padding-top:18px}
.chart{display:flex;position:relative;height:220px;margin:28px 0 40px 48px;border-bottom:1px solid #52606a;background:linear-gradient(#31404b 1px,transparent 1px) 0 0/100% 50%}
.active{--line:#f4f7fa}.returning{--line:#9981f4}.fresh{--line:#52e2ca}.retained{--line:#d98324}.week{--line:#4a90e2}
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
#hourly{scroll-margin-top:16px}#hourly form{display:flex;gap:8px;flex-wrap:wrap}
#hourly input,#hourly button{font:inherit;padding:7px 12px;color-scheme:dark;background:#0b1218;color:white;border:1px solid #52606a}
#hourly button{background:#52e2ca;color:#0b1218;border-color:transparent;cursor:pointer}#hourly button:hover{background:#83f1de}
.day:focus .tip{display:block}
#daily-games .axis{text-align:center;color:#abbac6}
#daily-games .chart{margin-top:12px;margin-bottom:30px}
${canEdit ? orderStyle : ""}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:12px;margin-top:16px}
.card{padding:0;border-top-color:#9981f4;color:#abbac6}.card .still{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:#0b1218}
.card .body{padding:14px 16px 16px}.card strong{font-size:28px}.rank{color:#bbaaff;font-weight:bold}img.rank{width:44px;height:44px;object-fit:contain}
.who{display:flex;gap:12px;align-items:center;margin-top:10px}.who img{width:56px;height:56px;object-fit:cover;background:#0b1218}
.who small{display:block}.play{color:#f4f7fa}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:12px}
.stats div{background:#0b1218;padding:6px 8px}.stats b{display:block;color:white;font-weight:normal;font-size:18px}
section>.stats{grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}section>.stats div{padding:12px 14px}section>.stats b{font-size:26px}
.sources{display:grid;grid-template-columns:1fr 1fr;gap:20px 40px;margin-top:18px}h3{font:inherit;color:#abbac6;margin:0}
.sources ul{list-style:none;margin:0;padding:0}.sources li{display:grid;grid-template-columns:1fr auto;gap:4px 12px;margin-top:12px}
.sources span{overflow-wrap:anywhere;min-width:0}.sources li b{color:white;font-weight:normal}.sources i{grid-column:1/-1;height:8px;border-radius:0 4px 4px 0;background:#52e2ca}
@media(max-width:660px){.sources{grid-template-columns:1fr}}
:is(#appeals,#reviews){scroll-margin-top:16px}.appeals{list-style:none;margin:0;padding:0}.appeals li{margin-top:14px;padding:14px 16px;background:#0b1218}
.appeals blockquote{margin:10px 0;white-space:pre-wrap;overflow-wrap:anywhere}.appeals form{display:flex;gap:8px;margin-top:12px}
.appeals button{font:inherit;padding:7px 14px;border:0;background:#293947;color:white;cursor:pointer}.appeals button:hover{background:#425260}
.card nav{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px}
</style>
<main><header><a href="/">VCTdle</a><span>PRIVATE ANALYTICS</span>
<form method="post" action="/analytics"><button name="action" value="logout">Sign out</button></form></header>
<div class="line"><h1>Unique players</h1><small>${today} · Eastern time · <a href="/analytics">Refresh</a></small></div>
<div class="grid">${cards.map(([label,value,returning])=>`<article>${label}<strong>${number(value)}</strong><span>${number(returning)} returning${share(returning,value)}</span></article>`).join("")}</div>
<p>Returning players were active during the period and had played on an earlier Eastern calendar day. The percentage is their share of all players in that period. Each player counts once per card.</p>
${reviews === undefined ? "" : reviewsSection(reviews)}${appeals === undefined ? "" : appealsSection(appeals)}
${plays ? `<h2 class="heading">Non-unique players</h2>
<div class="grid" id="non-unique">${cards.map(([label,,,played])=>`<article>${label}<strong>${number(played)}</strong></article>`).join("")}</div>
<p>A player counts again for every puzzle they start or finish, on the day they first played it.</p>` : ""}
${months ? monthlySection(months, today) : ""}
<section><div class="line"><h2>Daily activity</h2><div class="key"><span>Today</span>${series.map(([name,title,value]) => `<span><i class="${name}"></i> <b>${number(value(current))}</b> ${title.toLowerCase()}${name === "returning" ? share(value(current),current.active) : ""}</span>`).join("")}</div></div>
<p>${rows.length ? date(rows[0].day) + (rows.length > 1 ? " – " + date(today) : "") : "No activity yet"} · Peak ${number(Math.max(0,...rows.map(r=>r.active)))} players</p>
${chart}
<details><summary>Daily breakdown</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Active</th><th>Non-unique</th><th>New</th><th>Returning</th><th>Back next day</th><th>Back 7 days later</th></tr></thead><tbody>
${rows.map((r,i)=>`<tr><th>${date(r.day)}</th><td>${number(r.active)}</td><td>${r.games == null ? "—" : number(r.games)}</td><td>${number(r.fresh)}</td><td>${number(r.active-r.fresh)}${share(r.active-r.fresh,r.active)}</td><td>${i<complete.length?rate(r.retained,r.fresh):"—"}</td><td>${r.week != null ? rate(r.week,r.fresh) : "—"}</td></tr>`).reverse().join("")}
</tbody></table></div></details></section>
${activity ? hourlyChart(activity, firstDay, today) : ""}
<section><div class="line"><h2>Retention</h2><div class="key"><span>Overall</span>${kept.map(([name,title]) => `<span><i class="${name}"></i> <b>${overall[name]}</b> ${title.toLowerCase()}</span>`).join("")}</div></div>
<p>The share of each day's new players who played again the next day, and exactly 7 days later</p>
${retention || "<p>The first day shows up here two days later.</p>"}
<p>${number(sum("retained"))} of ${number(sum("fresh"))} new players returned the next day. Excludes today and yesterday so everyone had a full day to return.${aged.length ? ` ${number(total(aged,"week"))} of ${number(total(aged,"fresh"))} played 7 days later.` : ""} A day's 7-day number shows up 8 days after it.</p></section>
<section><div class="line"><h2>Weekly new players</h2><div class="key">${lastWeek ? `<span>Last full week <b>${number(lastWeek.fresh)}</b>${lastWeek.growth && " · " + lastWeek.growth}</span>` : ""}<span>This week so far <b>${number(weeks.at(-1)?.fresh ?? 0)}</b></span></div></div>
<p>New players in each full week, Monday to Sunday, and the change from the week before</p>
${weekly || "<p>The first week shows up here once it is over.</p>"}
<p>The week of ${date(firstDay)} was the first one tracked and includes the launch rush, so no change is shown against it.</p></section>
${dailyGames ? `<section id="daily-games"><h2>Daily games per player</h2>${dailyGamesChart(dailyGames)}</section>` : ""}
<section><h2>Streaks</h2>
${boxes([["3+ days",streak(3)],["7+ days",streak(7)],["30+ days",streak(30)],["Longest now",streaks ? number(longest) + (longest === 1 ? " day" : " days") : "—"]])}
<p>Players on a streak right now. A streak is solving each day's puzzle on the day it comes out. Longer streaks count in the shorter ones too.</p></section>
<section><div class="line"><h2>Where visits come from</h2>${sources ? `<div class="key"><span>Last 7 days <b>${number(sources.sites.reduce((n,s) => n + s.visits,0))}</b> visits</span></div>` : ""}</div>
${!sources ? "<p>Cloudflare Web Analytics couldn't be read. Try again in a minute. If this stays, check the CLOUDFLARE_ANALYTICS_TOKEN secret.</p>"
  : sources.sites.length ? `<div class="sources">${bars("Site or app",sources.sites,siteName)}${bars("Country",sources.countries,countryName)}</div>` : "<p>No visits yet.</p>"}
<p>From Cloudflare Web Analytics. These are visits, not players: one person can visit many times, and ad blockers hide some. "Direct or unknown" is a typed address, a bookmark, or an app that doesn't say where the link was.</p></section>
<section><h2>Shared links</h2>
${boxes([["Opened a shared link",arrivals ? number(arrivals.opened) : "—"],["Hadn't played before",arrivals ? number(arrivals.fresh) + share(arrivals.fresh,arrivals.opened) : "—"],["Then played",arrivals ? number(arrivals.played) + share(arrivals.played,arrivals.fresh) : "—"]])}
<p>Each browser counts once, since ${date(SHARES_SINCE)}. "Then played" is how many new players sharing has brought in.</p></section>
<section><h2>Ranked players</h2>
<strong>${rankedPlayers == null ? "—" : number(rankedPlayers)}</strong>
${rankedPlayers != null && totals.total ? `<p><b>${rate(rankedPlayers,totals.total)}</b> of ${number(totals.total)} unique players are ranked.</p>` : ""}
<p>Players in the current Career standings with at least five completed puzzles, including archive games. Standings refresh every 15 minutes.</p></section>
<section><h2>Career visits</h2>
${career?.since ? `<p><strong>${rate(career.visited,career.active)}</strong> ${number(career.visited)} of ${number(career.active)} unique players opened Career.</p>
${boxes([["Header medal",number(career.header)],["Player card medal",number(career.card)],["View Career",number(career.result)]])}
<p>Includes browsers that started or finished a puzzle since ${new Date(career.since.replace(" ","T")+"Z").toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"})} ET. Each counts once overall and once per button used.</p>`
: "<p>Career tracking unavailable.</p>"}</section>
<section id="accounts"><h2>Accounts made</h2>
${boxes([["Today",accounts ? number(accounts.today) : "—"],["Last 7 days",accounts ? number(accounts.weekly) : "—"],["Total",accounts ? number(accounts.total) : "—"]])}
<p>People who signed in with Discord or Google for the first time. Deleted accounts aren't counted.</p></section>
<section><h2>Bullet hell players</h2>
${boxes([["Today",bulletHell ? number(bulletHell.today) : "—"],["Last 7 days",bulletHell ? number(bulletHell.weekly) : "—"],["All time",bulletHell ? number(bulletHell.total) : "—"]])}
<p>Browsers that pressed Play in Wingman's bullet hell${bulletHell?.since ? `, counted since ${date(bulletHell.since)}` : ". No one has been counted yet"}. Each counts once per box, however many games it plays.</p></section>
<section class="performance"><h2>Puzzle performance</h2><div class="scroll"><table id="puzzle-performance"><thead><tr><th>Puzzle</th><th>Started</th><th>Finished</th><th>Completion</th><th>Wins / finishes</th><th>Avg turns on wins</th><th>Shared</th></tr></thead>
<tbody>${entries}</tbody></table></div>
${puzzles.length > 3 ? `<details class="archive-toggle"><summary aria-controls="puzzle-performance"><span class="expand">Show all ${puzzles.length} puzzles</span><span class="collapse">Show latest 3 puzzles</span></summary></details>` : ""}
<p>Totals include all recorded plays, including archive plays. Turns include skips. Shared counts players who pressed Share Result, since ${date(SHARES_SINCE)}. The percentage is out of finishes, for puzzles released from that day on.</p></section>
<section id="upcoming"><div class="line"><h2>Upcoming puzzles</h2>
${canEdit ? '<button id="edit-order">Edit order &amp; ranks</button>' : ""}</div>
${editor ? upcoming.filter(p => p.date <= editor.locked).map(p => "<p>Locked for release · " + day(p.date) + " · " + escape(p.player.name) + "</p>").join("") : ""}
${movable.length ? `<div class="cards">${movable.map(p => card(p, photos)).join("")}</div>` : "<p>Nothing else scheduled after today.</p>"}
${canEdit ? orderTools({...editor, ranks:RANKS, iconBase:RANK_ICONS},activity.nonce) : ""}
<p>Answers for puzzles that aren't out yet. Only signed-in visitors see this section.</p></section>
<p>Players are distinct browser IDs with a recorded start or finish. Browsers and devices count separately. Visits without a guess or skip and repeat attempts without a new record are excluded.</p>
</main></html>`;
}
