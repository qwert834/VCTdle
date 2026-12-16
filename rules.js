// Pure game rules shared by the page and the offline tests.
globalThis.VCTRules = (() => {
  "use strict";

  const facts = [
    ["team", "Team"], ["region", "Region"], ["country", "Nationality"],
    ["event", "Event"], ["roles", "Main roles"],
  ];
  const states = {
    hit: { label: "Accurate", mark: "✓", share: "⬜" },
    partial: { label: "Partial", mark: "≈", share: "🟨" },
    miss: { label: "Incorrect", mark: "×", share: "⬛" },
  };

  // Date strings sort in calendar order. Avoid turning local midnight into a UTC date.
  function dayKey(now = new Date()) {
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0")].join("-");
  }

  function schedule(puzzles, today, hash) {
    const released = puzzles.filter(p => p.date <= today).sort((a, b) => b.date.localeCompare(a.date));
    const puzzle = released.find(p => "#" + p.id === hash) || released[0];
    return { released, puzzle };
  }

  const normalize = text => text.trim().toLowerCase();
  const names = p => [p.name, ...(p.aliases || [])].map(normalize);
  const known = value => value && !["unknown", "not listed"].includes(normalize(value));
  const unique = values => [...new Set(values.filter(known))];

  function compare(guess, answer) {
    const a = new Set(guess.map(normalize));
    const b = new Set(answer.map(normalize));
    const matches = [...a].filter(value => b.has(value)).length;
    if (!matches) return "miss";
    return matches === a.size && matches === b.size ? "hit" : "partial";
  }

  // Legacy players.js has a single appearance per player, with the season in its header.
  function appearances(player, season, extras) {
    const history = player.history?.length ? player.history : [{
      ...player, event: player.event || season?.replace(" Stage ", " " + player.region + " Stage "),
    }];
    return [...history, ...(extras[player.name] || [])];
  }

  function roster(players, puzzle, season, extras = {}) {
    const answer = puzzle.player;
    const match = players.find(p => answer.id != null && p.id != null
      ? String(p.id) === String(answer.id)
      : names(p).includes(normalize(answer.name)));
    const candidates = match ? players : [...players, answer];
    const target = match || answer;
    const profiles = candidates.map(p => {
      const records = p === answer ? [] : appearances(p, season, extras);
      if (p === target) records.unshift({ ...answer, event: puzzle.event });
      const atEvent = records.find(record => record.event === puzzle.event) || p;
      const values = {
        team: unique(records.map(r => r.team)),
        region: unique([atEvent.region]),
        country: unique([atEvent.country]),
        event: unique(records.map(r => r.event)),
        roles: unique(records.flatMap(r => r.roles || [r.role])),
      };
      return {
        key: p.id != null ? "vlr:" + p.id : normalize(p.name),
        name: p.name, aliases: p.aliases || [], team: p.team, values,
      };
    });
    const solution = profiles[candidates.indexOf(target)];
    profiles.sort((a, b) => a.name.localeCompare(b.name));
    return { players: profiles, solution };
  }

  function results(guess, solution) {
    return facts.map(([key, label]) => {
      const values = guess.values[key];
      const state = guess.key === solution.key ? "hit" : compare(values, solution.values[key]);
      return { label, values, state, ...states[state] };
    });
  }

  // Only completions on the release date are eligible. Reopening an old puzzle
  // cannot fill a gap in a streak or modify a recorded daily win.
  function stats(released, today, readGame) {
    const totals = { played: 0, wins: 0, streak: 0, best: 0, spread: {} };
    let lastWin;
    const dayNumber = date => Date.parse(date) / 86400000;
    for (const p of [...released].reverse()) {
      const game = readGame(p);
      if (!game.dailyResult) continue;
      totals.played++;
      if (game.dailyResult === "lost") {
        totals.streak = 0;
        continue;
      }
      const n = game.guesses.length;
      totals.wins++;
      totals.spread[n] = (totals.spread[n] || 0) + 1;
      const day = dayNumber(p.date);
      totals.streak = lastWin === day - 1 ? totals.streak + 1 : 1;
      totals.best = Math.max(totals.best, totals.streak);
      lastWin = day;
    }
    if (lastWin < dayNumber(today) - 1) totals.streak = 0;
    return totals;
  }

  return { facts, dayKey, schedule, names, compare, roster, results, stats };
})();
