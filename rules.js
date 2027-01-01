// Pure game rules shared by the page and the offline tests.
globalThis.VCTRules = (() => {
  "use strict";

  const facts = [
    ["team", "Team"], ["country", "Country"], ["region", "Region"], ["winnings", "Winnings"],
  ];
  const states = {
    hit: { label: "correct", mark: "✓", share: "🟩" },
    partial: { label: "partial match", mark: "≈", share: "🟨" },
    miss: { label: "wrong", mark: "×", share: "🟥" },
  };

  // Wrong guesses and skips unlock the first frame, then the clip, then optional audio.
  const SOUND_AFTER = 6;
  // Career winnings within this share of the answer's count as close.
  const CLOSE_WINNINGS = 0.25;
  const clues = (available, misses, solved) => solved ? available : available.slice(0, misses + 1);
  const hasSound = (misses, solved) => solved || misses >= SOUND_AFTER;

  // Previous versions closed a puzzle after a fixed number of tries. Keep those
  // turns and the historical daily result, but allow a missed puzzle to resume.
  function resume({ finished, ...game }, solution) {
    if (finished === "Solved" || game.dailyResult === "won" ||
        (solution && game.guesses.some(g => g?.key === solution.key))) {
      game.finished = "Solved";
    } else if (finished === "Gave up") {
      game.finished = finished;
    }
    return game;
  }

  // Giving up ends the puzzle and shows the answer. On the release day it counts as a loss.
  function giveUp(game, daily) {
    if (game.finished) return game;
    return { ...game, finished: "Gave up", ...(daily && !game.dailyResult && { dailyResult: "lost" }) };
  }

  function careerResult(game) {
    const { finished, guesses, dailyResult } = resume(game);
    const status = finished === "Solved" ? "Victory" : finished === "Gave up" ? "Defeat"
      : guesses.length ? "In Progress" : "Unplayed";
    // A resumed legacy loss can be solved later without changing its daily result.
    const archive = !!finished && dailyResult !== (finished === "Solved" ? "won" : "lost");
    return { status, archive, completed: !!finished, count: guesses.length };
  }

  const PLACEMENTS = 5;
  // Radiant is for the best scores that also finished a share of every released puzzle, and some on their release day.
  // A ban rules it out, which the callers check. Everyone else stops at Immortal. ahead is how many ranked players are in front. The page and the server both use this.
  const RADIANT = { places: 500, share: 0.7, daily: 5 };
  const isRadiant = (ahead, played, daily, released) =>
    ahead < RADIANT.places && played / released >= RADIANT.share && daily >= RADIANT.daily;

  function careerOutcome(game) {
    return game.dailyResult || (game.finished === "Solved" ? "won" : game.finished === "Gave up" ? "lost" : null);
  }

  function rankedSaves(saves) {
    return new Map([...saves].filter(([, game]) => careerOutcome(game)));
  }

  // Saves follow release order, newest first. Leave unfinished attempts for Career.
  function nextArchive(saves, today) {
    for (const [p, game] of saves) {
      if (p.date < today && !careerOutcome(game) && !game.guesses.length) return p;
    }
  }

  function careerScore(game, mean) {
    const outcome = careerOutcome(game);
    if (outcome === "lost") {
      if (!Number.isFinite(mean) || game.finished === "Solved") return 5;
      return Math.max(5, game.guesses.length - mean);
    }
    if (outcome === "won" && Number.isFinite(mean)) return game.guesses.length - mean;
    return null;
  }

  // Match the server's scoring and precision so floating point noise cannot break ties.
  function careerRank(saves, { means, groups, top, released, banned, bonusPerGame = 0 }, tag) {
    let sum = 0, games = 0, daily = 0;
    for (const [puzzle, game] of saves) {
      const contribution = careerScore(game, means[puzzle.id]);
      if (contribution === null) continue; // Includes wins awaiting their first cached mean.
      sum += contribution;
      games++;
      if (game.dailyResult) daily++;
    }
    if (!games) return null;
    const score = Number((sum / games).toFixed(8));
    if (games < PLACEMENTS || !groups.length) return { score };
    // Keep the displayed +/- raw. Apply the standings snapshot's bonus only for comparisons.
    const rankScore = Number((sum / games - bonusPerGame * games).toFixed(8));
    let beaten = 0, ahead = 0, tied = 0, total = 0;
    for (const group of groups) {
      total += group.players;
      if (group.score === rankScore) tied = group.players;
      if (group.score > rankScore) beaten += group.players;
      if (group.score < rankScore) ahead += group.players;
    }
    if (!total) return { score };
    let level = Math.min(9, 1 + Math.floor(9 * beaten / total));
    // Ties go to more puzzles finished on release day, then to whoever got there first, which only the server knows: top
    // has the Radiant players in that order. Anyone else waits behind their ties, such as with a score that is newer than
    // the standings, so that no more than 500 players are Radiant.
    const own = top ? top.findIndex(([s, , t]) => t === tag && s === rankScore) : -1;
    const others = top ? top.filter(([, , t]) => t !== tag) : [];
    if (own >= 0) ahead = own;
    else if (top) {
      ahead += tied - others.filter(([s, d]) => s === rankScore && d < daily).length;
      if (top.some(([s, , t]) => t === tag && s < rankScore)) ahead--; // their own older score
    }
    // Standings saved before this rule don't say how many puzzles were out.
    if (released) level = !banned && isRadiant(ahead, games, daily, released) ? 9 : Math.min(8, level);
    // The number is the place among Radiant players.
    if (level === 9 && top && own < 0) ahead = others.filter(([s, d]) => s < rankScore || s === rankScore && d >= daily).length;
    return { score, level, percent: 100 * beaten / total, ...(level === 9 && { placement: ahead + 1 }) };
  }

  // Which of two saves of the same puzzle to keep: a finished one, then one finished on release day, then the one
  // that got further. The first one stands if neither is ahead. The page and the server both use this.
  function mergeGames(first, second) {
    if (!first || !second) return first || second;
    const rank = game => [Number(!!resume(game).finished), Number(!!game.dailyResult)];
    const [a, b] = [first, second].map(rank);
    for (const i of a.keys()) if (a[i] !== b[i]) return a[i] > b[i] ? first : second;
    return !a[0] && second.guesses.length > first.guesses.length ? second : first;
  }

  function takeTurn(game, guess, solution, daily) {
    if (game.finished) return game;
    const next = { ...game, guesses: [...game.guesses, guess] };
    if (guess?.key === solution.key) {
      next.finished = "Solved";
      if (daily) next.dailyResult = "won";
    }
    return next;
  }

  // Swedish date formatting gives YYYY-MM-DD in the game's release time zone.
  const easternDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" });
  function dayKey(now = new Date()) {
    return easternDate.format(now);
  }

  function nextMidnight(day) {
    // Midnight in New York is 04:00 UTC in summer or 05:00 UTC in winter.
    // Check the target date because the offset can change during the current day.
    const hour = 3600000;
    const early = Date.parse(day + "T00:00:00Z") + 28 * hour;
    return dayKey(early) === day ? early + hour : early;
  }

  function countdown(ms) {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(n => String(n).padStart(2, "0")).join(":");
  }

  function schedule(puzzles, today, hash) {
    // Number plays by release order. Permanent IDs still identify saves and clip data.
    const released = puzzles.filter(p => p.date <= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((p, i) => ({ ...p, number: i + 1 }))
      .reverse();
    const puzzle = released.find(p => "#" + p.number === hash) || released[0];
    return { released, puzzle };
  }

  // Every day from today back to the first one, with its puzzle if it has one. Older puzzles are included too.
  // These dates are read and written as UTC, so that a clock change can't skip or repeat a day.
  function calendar(released, today, firstDay = today) {
    const first = [firstDay, ...released.map(p => p.date)].sort()[0];
    const days = [];
    for (let time = Date.parse(today); time >= Date.parse(first); time -= 86400000) {
      const date = new Date(time).toISOString().slice(0, 10);
      days.push({ date, puzzle: released.find(p => p.date === date) });
    }
    return days;
  }

  // Accents are dropped so that "kru" finds KRÜ Esports.
  const normalize = text => text.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  const names = p => [p.name, ...(p.aliases || [])].map(normalize);
  // Many names use numbers as letters: "woo" has to find Wo0t, "tex" t3xture and "angel" ANGE1.
  const letters = { 0: "o", 3: "e", 4: "a", 5: "s" };
  const searchNames = p => names(p).flatMap(name => {
    const spelled = name.replace(/[0345]/g, digit => letters[digit]);
    return [name, spelled.replaceAll("1", "i"), spelled.replaceAll("1", "l")];
  });
  // Exact tags rank ahead of incidental name fragments, especially for short tags like TL.
  function searchPlayers(players, text, tags = {}, used = new Set()) {
    const q = normalize(text);
    if (!q) return [];
    const ranked = Array.from({ length: 6 }, () => []);
    for (const player of players) {
      if (used.has(player.key)) continue;
      const names = searchNames(player);
      const teams = player.searchTeams;
      if (names.includes(q)) ranked[0].push(player);
      else if (teams.some(t => tags[t] && normalize(tags[t]) === q)) ranked[1].push(player);
      else if (names.some(n => n.startsWith(q))) ranked[2].push(player);
      else if (names.some(n => n.includes(q))) ranked[3].push(player);
      else if (teams.some(t => normalize(t).startsWith(q))) ranked[4].push(player);
      else if (teams.some(t => normalize(t).includes(q))) ranked[5].push(player);
    }
    return ranked.flat().slice(0, 40);
  }

  const known = value => value && !["unknown", "not listed"].includes(normalize(value));
  const unique = values => [...new Set(values.filter(known))];

  function compare(guess, answer) {
    const a = new Set(guess.map(normalize));
    const b = new Set(answer.map(normalize));
    const matches = [...a].filter(value => b.has(value)).length;
    if (!matches) return "miss";
    return matches === a.size && matches === b.size ? "hit" : "partial";
  }

  // Keep full team history searchable, but only compare Tier 1 appearances.
  function profile(p) {
    const teams = p.teams || [p.team];
    // Older rosters can list a returning player's latest team at its first appearance.
    const latest = teams.at(-1);
    const history = unique(p.tier1Teams ?? teams).reverse();
    const current = history.indexOf(latest);
    if (current > 0) history.unshift(...history.splice(current, 1));
    return {
      key: p.id != null ? "vlr:" + p.id : normalize(p.name),
      name: p.name, aliases: p.aliases || [], photo: p.photo, team: latest,
      searchTeams: unique(teams),
      values: {
        team: history,
        country: unique([p.country]),
        region: unique(p.regions || [p.region]),
      },
      winnings: Number.isFinite(p.winnings) ? p.winnings : null,
    };
  }

  // The answer can always be guessed, even if the player list doesn't have them.
  function roster(players, answer) {
    const match = players.find(p => answer.id != null && p.id != null
      ? String(p.id) === String(answer.id)
      : names(p).includes(normalize(answer.name)));
    const profiles = (match ? players : [...players, answer]).map(profile);
    const solution = profiles[match ? players.indexOf(match) : players.length];
    profiles.sort((a, b) => a.name.localeCompare(b.name));
    // Retain retired guesses for saved boards, but only offer Tier 1 players.
    const guessable = profiles.filter(p => p.values.team.length > 0);
    return { players: profiles, guessable, solution };
  }

  // The roster is alphabetical, so ties keep a consistent order.
  function otherPicks(players, solution, counts) {
    return players.filter(p => p.key !== solution.key && counts?.[p.key] > 0)
      .sort((a, b) => counts[b.key] - counts[a.key]).slice(0, 2);
  }

  // $599,629
  const money = amount => "$" + String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  // Green for the same amount, gold when close. The arrow points toward the answer.
  function winningsResult(guess, solution, label) {
    const mine = guess.winnings ?? null, theirs = solution.winnings ?? null;
    if (mine === null) return { ...states.miss, state: "miss", values: [], label, verdict: "not listed" };
    const same = guess.key === solution.key || mine === theirs;
    const close = theirs !== null && Math.abs(mine - theirs) <= CLOSE_WINNINGS * Math.max(mine, theirs);
    const state = same ? "hit" : close ? "partial" : "miss";
    const higher = theirs !== null && theirs > mine;
    const arrow = same || theirs === null ? null : higher ? "↑" : "↓";
    const verdict = states[state].label + (arrow ? higher ? ", the answer earned more" : ", the answer earned less" : "");
    return { ...states[state], ...(arrow && { mark: arrow }), arrow, state, values: [money(mine)], label, verdict };
  }

  function results(guess, solution) {
    return facts.map(([key, label]) => {
      if (key === "winnings") return winningsResult(guess, solution, label);
      const values = guess.values?.[key] || [];
      const state = guess.key === solution.key ? "hit" : compare(values, solution.values[key]);
      return { ...states[state], state, values, label, verdict: states[state].label };
    });
  }

  // Played counts every finish. Only release-day wins build streaks.
  function stats(released, today, readGame) {
    const totals = { played: 0, wins: 0, streak: 0, daily: 0, spread: {} };
    let lastWin;
    const dayNumber = date => Date.parse(date) / 86400000;
    for (const p of [...released].reverse()) {
      const game = readGame(p);
      if (careerOutcome(game)) totals.played++;
      if (!game.dailyResult) continue;
      totals.daily++; // won or lost, as Radiant counts them
      if (game.dailyResult === "lost") {
        totals.streak = 0;
        continue;
      }
      const n = game.guesses.length;
      totals.wins++;
      totals.spread[n] = (totals.spread[n] || 0) + 1;
      const day = dayNumber(p.date);
      totals.streak = lastWin === day - 1 ? totals.streak + 1 : 1;
      lastWin = day;
    }
    if (lastWin < dayNumber(today) - 1) totals.streak = 0;
    return totals;
  }

  return { SOUND_AFTER, CLOSE_WINNINGS, money, clues, hasSound, resume, mergeGames, takeTurn, giveUp, careerResult, PLACEMENTS, isRadiant, careerOutcome, rankedSaves, nextArchive, careerScore, careerRank, dayKey, nextMidnight, countdown, schedule, calendar, normalize, names, searchNames, searchPlayers, compare, roster, results, otherPicks, stats };
})();
