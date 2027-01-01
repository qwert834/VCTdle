"use strict";
// Run with node --test tests/rules.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("../rules.js");
const rules = globalThis.VCTRules;

test("the player card counts placements and picks the latest untouched archive puzzle", () => {
  const today = "2026-12-26";
  const saves = new Map([
    [{ date: today }, { guesses: [] }],
    [{ date: "2026-12-25" }, { guesses: [null] }],
    [{ date: "2026-12-24" }, { guesses: [null], finished: "Gave up" }],
    [{ date: "2026-12-23" }, { guesses: [{}], finished: "Solved" }],
    [{ date: "2026-12-22" }, { guesses: [] }],
    [{ date: "2026-12-21" }, { guesses: [] }],
  ]);
  assert.equal(rules.rankedSaves(saves).size, 2);
  const next = rules.nextArchive(saves, today);
  assert.equal(next.date, "2026-12-22");
  saves.get(next).guesses.push(null);
  assert.equal(rules.nextArchive(saves, today).date, "2026-12-21");
  saves.get(rules.nextArchive(saves, today)).finished = "Solved";
  assert.equal(rules.nextArchive(saves, today), undefined);
});

test("giving up keeps the actual difference above the +5 minimum", () => {
  const loss = rules.giveUp({ guesses: Array(7).fill(null) }, true);
  assert.equal(rules.careerScore(loss, 1), 6);
  assert.equal(rules.careerScore(loss, 1.75), 5.25);
  assert.equal(rules.careerScore(loss, 2), 5);
  assert.equal(rules.careerScore(loss, 4), 5);
  assert.equal(rules.careerScore(loss, null), 5);
  assert.equal(rules.careerScore({ ...loss, finished: "Solved" }, 1), 5);
});

test("career puzzle scores use signed guess differences for daily and archive results", () => {
  const win = { dailyResult: "won", guesses: [{}, {}, {}] };
  assert.equal(rules.careerScore(win, 4.25), -1.25);
  assert.equal(rules.careerScore(win, 2.5), 0.5);
  assert.equal(rules.careerScore(win, 3), 0);
  assert.equal(rules.careerScore(win, null), null);
  assert.equal(rules.careerScore({ dailyResult: "lost" }, null), 5);
  assert.equal(rules.careerScore({ finished: "Solved", guesses: [{}] }, 3), -2);
});

test("career requires five finishes and averages daily wins and archive defeats", () => {
  const saves = new Map();
  const means = {};
  for (let id=1; id<=4; id++) {
    means[id] = id + 2;
    saves.set({id},{dailyResult:"won",guesses:Array(id).fill(null)});
  }
  saves.set({id:5},{finished:"Solved",guesses:[{}]});
  saves.set({id:6},{guesses:[]});
  const groups = [{score:5,players:8},{score:-0.6,players:1},{score:-1,players:1}];
  assert.equal(rules.careerRank(new Map(),{means,groups}),null);
  assert.deepEqual(rules.careerRank(saves,{means,groups}),{score:-2});
  saves.set({id:7},{finished:"Gave up",guesses:Array(8).fill(null)});
  // Four wins worth -2 and one defeat worth +5 give -0.6. Ties do not count as beaten.
  assert.deepEqual(rules.careerRank(saves,{means,groups}),{score:-0.6,level:8,percent:80});
  assert.deepEqual(rules.careerRank(saves,{means,groups:[]}),{score:-0.6});
  assert.deepEqual(rules.careerRank(saves,{means:{...means,1:6},groups}),{score:-1.2,level:9,percent:100,placement:1});
  saves.set({id:8},{dailyResult:"won",guesses:[{}]});
  assert.deepEqual(rules.careerRank(saves,{means,groups}),{score:-0.6,level:8,percent:80});
});

test("more finishes improve rank and Radiant placement without changing displayed +/-", () => {
  const saves = new Map();
  const means = {};
  const standings = { means, bonusPerGame:0.75/10, groups:[
    {score:-1.75,players:1}, {score:-1.5,players:1}, {score:-1.375,players:1}, {score:0,players:97}
  ] };
  for (let id=1; id<=10; id++) {
    saves.set({id}, {finished:"Solved", guesses:[{}]});
    means[id] = 2;
    const rank = rules.careerRank(saves, standings);
    assert.equal(rank.score,-1);
    if (id < 5) assert.equal(rank.level,undefined);
    if (id === 5) assert.deepEqual(rank,{score:-1,level:9,percent:97,placement:3});
    if (id === 10) assert.deepEqual(rank,{score:-1,level:9,percent:99,placement:1});
  }
});

test("Radiant placement counts only strictly better scores after five finishes", () => {
  const saves = new Map();
  const means = {};
  const groups = [{score:-3,players:13},{score:-2,players:50},{score:-1,players:7},{score:0,players:930}];
  for (let id=1; id<=4; id++) {
    means[id] = 2;
    saves.set({id}, {finished:"Solved", guesses:[{}]});
  }
  assert.deepEqual(rules.careerRank(saves,{means,groups}), {score:-1});
  means[5] = 2;
  saves.set({id:5}, {dailyResult:"won", guesses:[{}]});
  assert.deepEqual(rules.careerRank(saves,{means,groups}), {score:-1,level:9,percent:93,placement:64});
});

test("a score that is newer than the standings can't add a 501st Radiant player", () => {
  const saves = daily => new Map([1, 2, 3, 4, 5, 6].map(id => [{ id }, { finished: "Solved", guesses: [{}], ...(id <= daily && { dailyResult: "won" }) }]));
  // ahead players have a better score, one has the same one with 5 release-day finishes, and mine is -1.
  const rank = (ahead, daily, old) => {
    const top = [...Array(ahead).fill(0).map((_, i) => [-2, 5, "p" + i]), [-1, 5, "tied"]];
    if (old) top[0] = [-2, 5, "me"];
    const groups = [{ score: -2, players: ahead }, { score: -1, players: 1 }, { score: 0, players: 9000 }];
    const { level, placement } = rules.careerRank(saves(daily), { means: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2 }, groups, top, released: 6 }, "me");
    return [level, placement];
  };
  assert.deepEqual(rank(498, 5), [9, 500]);
  assert.deepEqual(rank(499, 5), [8, undefined]); // waits behind the tie
  assert.deepEqual(rank(499, 6), [9, 500]); // goes before it, with more release-day finishes
  assert.deepEqual(rank(500, 6), [8, undefined]);
  assert.deepEqual(rank(499, 5, true), [9, 500]); // their own older score isn't someone ahead of them
});

test("five archive finishes count toward Played and rank without building streaks", () => {
  const saves = new Map(Array.from({length:5}, (_,i) => [
    {id:i+1}, {finished:i===4 ? "Gave up" : "Solved", guesses:[{}]}
  ]));
  const standings = {means:{1:2,2:2,3:2,4:3}, groups:[{score:0,players:1},{score:1,players:1}]};
  assert.deepEqual(rules.careerRank(saves, standings), {score:0,level:5,percent:50});
  const stats = rules.stats([...saves.keys()], "2026-12-24", p=>saves.get(p));
  assert.equal(stats.played, 5);
  assert.equal(stats.streak, 0);
  assert.equal(stats.daily, 0);
});

test("Played counts each finish once and archive wins cannot bridge a daily streak gap", () => {
  const games = [
    {date:"2026-12-24", dailyResult:"won", finished:"Solved", guesses:[{}]},
    {date:"2026-12-23", finished:"Solved", guesses:[{}]},
    {date:"2026-12-22", dailyResult:"won", finished:"Solved", guesses:[{}]},
    {date:"2026-12-21", guesses:[{}]},
    {date:"2026-12-20", guesses:[]}
  ];
  const stats = rules.stats(games, "2026-12-24", game => game);
  assert.equal(stats.played, 3);
  assert.equal(stats.streak, 1);
  assert.equal(stats.daily, 2);
});

test("Daily puzzles counts release-day wins and defeats, not archive or unfinished games", () => {
  const games = [
    {date:"2026-12-24", guesses:[{}]},
    {date:"2026-12-23", dailyResult:"lost", finished:"Gave up", guesses:[{}]},
    {date:"2026-12-22", dailyResult:"won", finished:"Solved", guesses:[{}]},
    {date:"2026-12-21", finished:"Gave up", guesses:[{}]},
    {date:"2026-12-20", dailyResult:"won", finished:"Solved", guesses:[{}]}
  ];
  const stats = rules.stats(games, "2026-12-24", game => game);
  assert.equal(stats.daily, 3);
  assert.equal(stats.played, 4);
});

test("all completed daily and archive games count regardless of date", () => {
  const saves = new Map([
    [{date:"2026-12-24"}, {dailyResult:"won"}],
    [{date:"2026-12-25"}, {dailyResult:"lost"}],
    [{date:"2027-01-01"}, {dailyResult:"won"}],
    [{date:"2027-01-02"}, {finished:"Solved"}]
  ]);
  saves.set({date:"2026-12-21"}, {finished:"Solved",finishedOn:"2026-12-25"});
  saves.set({date:"2026-12-22",id:10}, {finished:"Gave up"});
  saves.set({date:"2026-12-23"}, {guesses:[{}]});
  const ranked = rules.rankedSaves(saves);
  assert.equal(ranked.size,6);
  assert.ok([...ranked.keys()].every(p => p.date !== "2026-12-23"));
});

test("career uses all nine percentile tiers and counts five defeats as placements", () => {
  const saves = new Map(Array.from({length:5}, (_, id) => [{id},{dailyResult:"lost"}]));
  for (let n=0;n<9;n++) {
    const groups = [{score:6,players:n},{score:5,players:9-n}];
    assert.equal(rules.careerRank(saves,{means:{},groups}).level,n+1);
  }
});

test("career keeps unfinished puzzles hidden and counts skips", () => {
  assert.deepEqual(rules.careerResult({guesses: []}),
    {status: "Unplayed", archive: false, completed: false, count: 0});
  assert.deepEqual(rules.careerResult({guesses: [null, {key: "wrong"}]}),
    {status: "In Progress", archive: false, completed: false, count: 2});
});

test("career marks archive finishes independently of daily stats", () => {
  const player = {key: "answer"};
  for (const daily of [true, false]) {
    const started = {guesses: [null]};
    const win = rules.takeTurn(started, player, player, daily);
    const loss = rules.giveUp(started, daily);
    assert.deepEqual(rules.careerResult(win),
      {status: "Victory", archive: !daily, completed: true, count: 2});
    assert.deepEqual(rules.careerResult(loss),
      {status: "Defeat", archive: !daily, completed: true, count: 1});
  }
  const replay = {dailyResult: "lost", finished: "Solved", guesses: [null, player]};
  assert.equal(rules.careerResult(replay).archive, true);
});

test("the daily puzzle rolls over at midnight in New York", () => {
  for (const [day, next] of [
    ["2026-12-20", "2026-12-21T05:00:00Z"],
    ["2026-07-31", "2026-08-01T04:00:00Z"],
    ["2026-03-08", "2026-03-09T04:00:00Z"],
    ["2026-11-01", "2026-11-02T05:00:00Z"],
  ]) {
    const midnight = rules.nextMidnight(day);
    assert.equal(midnight, Date.parse(next));
    assert.equal(rules.dayKey(midnight - 1), day);
    assert.equal(rules.dayKey(midnight), next.slice(0, 10));
  }
});

test("countdown rounds up and supports long daylight saving days", () => {
  assert.equal(rules.countdown(25 * 3600000), "25:00:00");
  assert.equal(rules.countdown(3723000), "01:02:03");
  assert.equal(rules.countdown(1), "00:00:01");
  assert.equal(rules.countdown(-1), "00:00:00");
});

const players = [
  { id: "1", name: "Mover", aliases: ["Old"], country: "Spain", teams: ["KRÜ Esports", "FNATIC"], regions: ["Americas", "EMEA"], roles: ["Duelist", "Sentinel"], winnings: 90000 },
  { id: "2", name: "Loyal", country: "Spain", teams: ["FNATIC"], regions: ["EMEA"], roles: ["Duelist"], winnings: 100000 },
  { id: "3", name: "Other", country: "Japan", teams: ["ZETA DIVISION"], regions: ["Pacific"], roles: [], winnings: 5000 },
  { id: "4", name: "Loyal", country: "Japan", teams: ["DRX"], regions: ["Pacific"], roles: ["Initiator"] },
];
const states = (guess, answer) => {
  const { players: all, solution } = rules.roster(players, answer);
  return rules.results(all.find(p => p.key === "vlr:" + guess), solution).map(r => r.state).join(" ");
};

test("columns are team, country, region and winnings, in that order", () => {
  const { players: all, solution } = rules.roster(players, { id: "2", name: "Loyal" });
  assert.deepEqual(rules.results(all[0], solution).map(r => r.label), ["Team", "Country", "Region", "Winnings"]);
});

test("team tiles put the latest team first, including a return to a former team", () => {
  for (const tier1Teams of [undefined, ["FNATIC", "KRÜ Esports"]]) {
    const mover = { ...players[0], tier1Teams };
    const { solution } = rules.roster([mover], mover);
    assert.deepEqual(rules.results(solution, solution)[0].values, ["FNATIC", "KRÜ Esports"]);
    assert.equal(solution.team, "FNATIC");
    assert.deepEqual(solution.searchTeams, mover.teams);
  }
});

test("the player card ranks other guesses, excluding the answer and missing players", () => {
  const { players: roster, solution } = rules.roster(players, players[0]);
  const top = counts => rules.otherPicks(roster, solution, counts).map(p => p.key);
  assert.deepEqual(top(null), []);
  assert.deepEqual(top({ "vlr:1": 100, "vlr:2": 0 }), []);
  assert.deepEqual(top({ "vlr:1": 1, "vlr:3": 2 }), ["vlr:3"]);
  assert.deepEqual(top({ "vlr:1": 20, "vlr:2": 4, "vlr:3": 4, "vlr:4": 8, "vlr:999": 90 }),
    ["vlr:4", "vlr:2"]);
});

test("every team and region counts, and some overlap is a partial match", () => {
  assert.equal(states("1", { id: "2", name: "Loyal" }), "partial hit partial partial");
  assert.equal(states("3", { id: "2", name: "Loyal" }), "miss miss miss miss");
  assert.equal(states("2", { id: "2", name: "Loyal" }), "hit hit hit hit");
});

test("winnings are close within a quarter of the answer, with an arrow toward it", () => {
  const roster = rules.roster(players, { id: "2", name: "Loyal" });
  const find = id => roster.players.find(p => p.key === "vlr:" + id);
  const winnings = id => rules.results(find(id), roster.solution).at(-1);
  assert.equal(winnings("1").state, "partial");
  assert.equal(winnings("1").arrow, "↑");
  assert.equal(winnings("3").state, "miss");
  assert.equal(winnings("2").state, "hit");
  assert.equal(rules.money(5000), "$5,000");
  assert.equal(rules.money(1250000), "$1,250,000");
});

test("only Tier 1 appearances are shown and scored, including empty histories", () => {
  const data = [
    { ...players[0], tier1Teams: ["KRÜ Esports"] },
    players[1],
    { ...players[2], tier1Teams: [] },
  ];
  const { players: all, guessable, solution } = rules.roster(data, data[1]);
  assert.deepEqual(guessable.map(p => p.name), ["Loyal", "Mover"]);
  assert.ok(guessable.includes(solution));
  const mover = all.find(p => p.name === "Mover");
  const team = rules.results(mover, solution)[0];
  assert.deepEqual(team.values, ["KRÜ Esports"]);
  assert.equal(team.state, "miss");
  assert.ok(mover.searchTeams.includes("FNATIC"));
  assert.deepEqual(all.find(p => p.name === "Other").values.team, []);
});

test("the answer is found by id when two players share a name", () => {
  assert.equal(rules.roster(players, { id: "4", name: "Loyal" }).solution.team, "DRX");
});

test("an answer missing from the list can still be guessed", () => {
  const { players: all, solution } = rules.roster(players, { name: "New", team: "Sentinels", region: "Americas", country: "Canada", role: "Duelist" });
  assert.equal(all.length, 5);
  assert.deepEqual(solution.values.team, ["Sentinels"]);
});

test("the first two misses unlock clues, then optional sound unlocks after six", () => {
  const all = ["intel", "frame", "video"];
  const shown = misses => rules.clues(all, misses, false).join(" ");
  assert.deepEqual([0, 1, 2, 3, 6].map(shown), ["intel", "intel frame", "intel frame video", "intel frame video", "intel frame video"]);
  assert.deepEqual([0, 5, 6, 7, 32].map(misses => rules.hasSound(misses, false)), [false, false, true, true, true]);
  // A finished game has everything.
  assert.deepEqual(rules.clues(all, 0, true), all);
  assert.equal(rules.hasSound(0, true), true);
  // A puzzle with only a clip starts with it.
  assert.deepEqual(rules.clues(["video"], 0, false), ["video"]);
});

test("wrong guesses and skips never end the game, and a long solve counts once", () => {
  const solution = { key: "vlr:123" };
  let game = { guesses: [] };
  for (let i = 0; i < 27; i++) {
    game = rules.takeTurn(game, i % 2 ? null : { key: "vlr:" + i }, solution, true);
    assert.equal(game.finished, undefined);
    assert.equal(game.dailyResult, undefined);
    assert.equal(game.guesses.length, i + 1);
  }
  game = rules.takeTurn(game, solution, solution, true);
  assert.equal(game.finished, "Solved");
  assert.equal(game.dailyResult, "won");
  assert.equal(rules.takeTurn(game, null, solution, true), game);
  const date = "2026-12-16";
  assert.deepEqual(rules.stats([{ date }], date, () => game),
    { played: 1, wins: 1, streak: 1, daily: 1, spread: { 28: 1 } });
});

test("old misses resume without erasing the original daily result in the archive", () => {
  const solution = { key: "vlr:123" };
  const missed = { guesses: Array(7).fill(null), finished: "Missed", dailyResult: "lost" };
  const game = rules.resume(missed, solution);
  assert.equal(game.finished, undefined);
  assert.equal(game.guesses.length, 7);
  const archive = rules.takeTurn(game, solution, solution, false);
  assert.equal(archive.finished, "Solved");
  assert.equal(archive.dailyResult, "lost");
  assert.deepEqual(rules.resume(archive, solution), archive);
  const today = rules.takeTurn(game, solution, solution, true);
  assert.equal(today.dailyResult, "won");
  assert.equal(today.guesses.length, 8);
  assert.deepEqual(rules.resume(today, solution), today);
  assert.equal(rules.resume({ guesses: [solution] }, solution).finished, "Solved");
  assert.equal(rules.resume({ guesses: [null], finished: "Missed" }).finished, undefined);
});

test("events with a region in the name hide the region and location in intel", () => {
  const window = {};
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname, "../intel.js"), "utf8"), { window });
  const { INTEL } = window;
  const regions = ["Americas", "EMEA", "Pacific", "China"];
  const league = INTEL.eventClue("VCT 2023 EMEA League");
  assert.equal(league.name, "VCT 2023 Regional League");
  assert.deepEqual(Array.from(league.regions, r => r.alt), regions);
  assert.equal(league.place, undefined);
  assert.equal(league.coordinates, undefined);
  for (const region of regions) {
    const clue = INTEL.eventClue(`VCT 2024 ${region} Stage 1`);
    assert.equal(clue.name, "VCT 2024 Regional Stage 1");
    assert.deepEqual(Array.from(clue.regions, r => r.alt), regions);
    assert.equal(new Set(clue.regions.map(r => r.logo)).size, 4);
    assert.equal(clue.place, undefined);
    assert.equal(clue.coordinates, undefined);
  }
  assert.equal(INTEL.eventClue("VCT 2026 Pacific Stage 2").name, "VCT 2026 Regional Stage 2");
  const kickoff = INTEL.eventClue("VCT 2025 Americas Kickoff");
  assert.equal(kickoff.name, "VCT 2025 Regional Kickoff");
  assert.deepEqual(Array.from(kickoff.regions, r => r.alt), regions);
  assert.equal(kickoff.place, undefined);
  for (const region of regions) {
    const clue = INTEL.eventClue(`VCT 2023 ${region} Last Chance Qualifier`);
    assert.equal(clue.name, "VCT 2023 Regional Last Chance Qualifier");
    assert.deepEqual(Array.from(clue.regions, r => r.alt), regions);
  }
  // Events without a region in the name show where they were.
  const masters = INTEL.eventClue("VCT 2024 Masters Shanghai");
  assert.deepEqual([masters.name, masters.place, masters.coordinates, masters.regions],
    ["VCT 2024 Masters Shanghai", "Shanghai, China", "31°14'N, 121°28'E", undefined]);
});

test("every puzzle's agent, map, event and still can be shown", () => {
  globalThis.window = {};
  require("../puzzles.js");
  require("../intel.js");
  const { PUZZLES, INTEL } = globalThis.window;
  delete globalThis.window;
  for (const puzzle of PUZZLES) {
    assert.ok(INTEL.agents[puzzle.agent], `${puzzle.id}: ${puzzle.agent}`);
    assert.ok(INTEL.maps[puzzle.map], `${puzzle.id}: ${puzzle.map}`);
    assert.ok(INTEL.events[puzzle.event], `${puzzle.id}: ${puzzle.event}`);
    assert.ok(puzzle.still && fs.existsSync(path.join(__dirname, "..", puzzle.still)), `${puzzle.id}: ${puzzle.still}`);
  }
});

test("archive links use release order and preserve permanent clip IDs", () => {
  const plays = [{ id: 12, date: "2026-12-20" }, { id: 3, date: "2026-12-19" }];
  const first = rules.schedule(plays, "2026-12-20", "#1");
  assert.equal(first.puzzle.id, 3);
  assert.deepEqual(first.released.map(p => p.number), [2, 1]);
  assert.equal(rules.schedule(plays, "2026-12-20", "#2").puzzle.id, 12);
  assert.equal(rules.schedule(plays, "2026-12-19", "#2").puzzle.id, 3);
});

test("the archive has every day back to the first, newest first", () => {
  const released = [{ id: 2, date: "2026-12-15" }, { id: 1, date: "2026-12-14" }];
  const days = rules.calendar(released, "2026-12-16", "2026-08-23");
  assert.equal(days.length, 116);
  assert.equal(days[0].date, "2026-12-16");
  assert.equal(days.at(-1).date, "2026-08-23");
  assert.equal(new Set(days.map(day => day.date)).size, 116);
  assert.deepEqual(days.filter(day => day.puzzle).map(day => [day.date, day.puzzle.id]), [["2026-12-15", 2], ["2026-12-14", 1]]);
  // A puzzle from before the first day still shows, and so does one when there is no first day.
  assert.equal(rules.calendar([{ date: "2026-08-01" }], "2026-12-16", "2026-08-23").at(-1).date, "2026-08-01");
  assert.equal(rules.calendar(released, "2026-12-16").length, 3);
});

test("search ignores accents and finds earlier names", () => {
  assert.equal(rules.normalize(" KRÜ "), "kru");
  assert.deepEqual(rules.names(players[0]), ["mover", "old"]);
});

test("search reads numbers as letters", () => {
  assert.deepEqual(rules.searchNames({ name: "Wo0t" }), ["wo0t", "woot", "woot"]);
  assert.deepEqual(rules.searchNames({ name: "ANGE1" }), ["ange1", "angei", "angel"]);
});

test("KangKang and VLR team tags find current and former players", () => {
  const window = {};
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname, "../players.js"), "utf8"), { window });
  const { PLAYERS, TEAM_TAGS } = window;
  const { guessable } = rules.roster(PLAYERS, PLAYERS[0]);
  const search = (q, used) => rules.searchPlayers(guessable, q, TEAM_TAGS, used);
  for (const player of guessable) {
    for (const team of player.values.team) {
      assert.ok(player.searchTeams.includes(team), `${player.name} is missing ${team} in search`);
    }
  }
  const rainy = search("ra1ny").find(p => p.key === "vlr:63107");
  assert.equal(rainy.name, "ra1ny");
  assert.deepEqual([...rainy.values.region], ["China"]);
  const xlele = search("FPX").find(p => p.name === "Xlele");
  assert.ok(search("TE").includes(xlele));
  assert.deepEqual([...xlele.values.team], ["FunPlus Phoenix", "Trace Esports"]);
  const kovaq = search("FPX").find(p => p.name === "KovaQ");
  assert.equal(kovaq.team, "FunPlus Phoenix");
  assert.deepEqual([...kovaq.values.team], ["FunPlus Phoenix", "Team Vitality"]);
  assert.deepEqual([...kovaq.values.region], ["EMEA", "China"]);
  assert.equal(search("WOL").find(p => p.name === "glacier").team, "JD Gaming");
  assert.equal(search("EDG").find(p => p.name === "cb").team, "Nova Esports");
  const kk = search(" KangKang ")[0];
  assert.equal(kk.name, "ZmjjKK");
  assert.ok(rules.names(kk).includes("kangkang"));
  assert.ok(search("edg").includes(kk));
  assert.ok(!search("EDG", new Set([kk.key])).includes(kk));
  for (const team of new Set(guessable.flatMap(p => p.searchTeams))) {
    const tag = TEAM_TAGS[team];
    assert.ok(tag, team);
    const found = new Set(search(tag));
    for (const p of guessable.filter(p => p.searchTeams.includes(team))) {
      assert.ok(found.has(p), `${tag} should find ${p.name}`);
    }
  }
  const former = guessable.find(p => p.searchTeams.includes("Team Liquid") && p.team !== "Team Liquid");
  assert.ok(former);
  for (const query of ["TL", "Team Liquid"]) {
    const match = search(query).find(p => p.key === former.key);
    assert.equal(match.team, former.searchTeams.at(-1));
  }
  assert.ok(!former.values.team.includes("TL"));
});
