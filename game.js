(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
  const load = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  };
  const save = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is off: play on without saving */ }
  };
  const say = (text) => { $("note").textContent = text; };

  /* ---------- Today's play ---------- */

  const LAUNCH = Date.UTC(2026, 11, 15);
  const puzzles = window.PUZZLES;

  // One play per day, looping once every play has had a turn. A link ending in #3 opens play 3.
  function pickPuzzle() {
    const linked = puzzles.find((p) => location.hash === `#${p.id}`);
    if (linked) return linked;
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const day = Math.max(0, Math.round((today - LAUNCH) / 864e5));
    return puzzles[day % puzzles.length];
  }

  const puzzle = pickPuzzle();
  const answer = puzzle.player;
  const MAX = puzzle.clues.length + 1;
  const FACTS = [["team", "Team"], ["region", "Region"], ["country", "Country"], ["role", "Role"]];

  const isAnswer = (p) => !!p && p.name.toLowerCase() === answer.name.toLowerCase();
  const keyOf = (p) => `${p.name}|${p.team}`;

  // The answer keeps the team from the day of the play, even if the list has moved on.
  const players = (window.PLAYERS || [])
    .filter((p) => !isAnswer(p))
    .concat(answer)
    .sort((a, b) => a.name.localeCompare(b.name));

  /* ---------- Game state ---------- */

  const GAME_KEY = `guess-the-pro:play:${puzzle.id}`;
  const STATS_KEY = "guess-the-pro:stats";
  let game = load(GAME_KEY, { guesses: [], counted: false });

  const misses = () => game.guesses.filter((g) => !isAnswer(g)).length;
  const won = () => game.guesses.some((g) => isAnswer(g));
  const over = () => won() || game.guesses.length >= MAX;
  const loadStats = () => load(STATS_KEY, { played: 0, wins: 0, streak: 0, best: 0, spread: {} });

  function countResult() {
    const stats = loadStats();
    stats.played += 1;
    if (won()) {
      const n = game.guesses.length;
      stats.wins += 1;
      stats.streak += 1;
      stats.best = Math.max(stats.best, stats.streak);
      stats.spread[n] = (stats.spread[n] || 0) + 1;
    } else {
      stats.streak = 0;
    }
    save(STATS_KEY, stats);
  }

  // guess is a player, or null when the turn was skipped.
  function takeTurn(guess) {
    if (over()) return;
    game.guesses.push(guess);
    const done = over();
    if (done && !game.counted) {
      countResult();
      game.counted = true;
    }
    save(GAME_KEY, game);
    render(true);
    if (done) {
      say("");
      $("answer").focus();
    } else {
      const [label, value] = puzzle.clues[misses() - 1];
      say(`${guess ? `Not ${guess.name}.` : "Skipped."} New clue: ${label.toLowerCase()}, ${value}.`);
    }
  }

  /* ---------- Drawing the board ---------- */

  function guessRow(guess, isNew) {
    const row = el("li", { className: isNew ? "guess new" : "guess" });
    row.append(el("span", { className: "who", textContent: guess ? guess.name : "Skipped" }));
    if (!guess) {
      row.classList.add("skipped");
      return row;
    }
    for (const [key, label] of FACTS) {
      const hit = guess[key] === answer[key];
      row.append(el("span", { className: hit ? "tile hit" : "tile" },
        el("span", { className: "tile-label", textContent: label }),
        el("span", { className: "tile-value", textContent: guess[key] }),
        el("span", { className: "sr", textContent: hit ? "matches" : "does not match" })));
    }
    return row;
  }

  function render(fresh = false) {
    const done = over();
    const open = done ? puzzle.clues.length : misses();

    $("clues").replaceChildren(...puzzle.clues.map(([label, value], i) => {
      const shown = i < open;
      const item = el("li", { className: shown ? "clue" : "clue locked" },
        el("span", { className: "clue-label", textContent: label }),
        el("span", { className: "clue-value", textContent: shown ? value : `After ${i + 1} ${i ? "misses" : "miss"}` }));
      if (fresh && !done && i === open - 1) item.classList.add("fresh");
      return item;
    }));

    const last = game.guesses.length - 1;
    $("guesses").replaceChildren(...game.guesses.map((g, i) => guessRow(g, fresh && i === last)).reverse());
    $("empty").hidden = game.guesses.length > 0;

    const left = MAX - game.guesses.length;
    $("left").textContent = `${left} ${left === 1 ? "guess" : "guesses"} left`;
    $("form").hidden = done;
    $("result").hidden = !done;
    if (done) renderResult();
  }

  function renderResult() {
    const n = game.guesses.length;
    $("verdict").textContent = !won() ? "Out of guesses. It was" : n === 1 ? "First guess. It was" : `Solved in ${n}. It was`;
    $("answer").textContent = answer.name;
    $("summary").textContent = puzzle.summary;

    const { youtube, credit } = puzzle.clip;
    $("credit").replaceChildren(...(credit ? ["Clip by ", youtube
      ? el("a", { href: `https://www.youtube.com/watch?v=${youtube}`, target: "_blank", rel: "noopener", textContent: credit })
      : credit] : []));

    const next = puzzles[(puzzles.indexOf(puzzle) + 1) % puzzles.length];
    $("next").hidden = next === puzzle;
    $("next").href = `#${next.id}`;
  }

  function renderStats() {
    const s = loadStats();
    const rate = s.played ? Math.round((s.wins / s.played) * 100) : 0;
    $("numbers").replaceChildren(...[["Played", s.played], ["Solved", `${rate}%`], ["Streak", s.streak], ["Best streak", s.best]]
      .map(([label, value]) => el("li", {}, el("strong", { textContent: value }), el("span", { textContent: label }))));
    const most = Math.max(1, ...Object.values(s.spread));
    $("spread").replaceChildren(...Array.from({ length: MAX }, (_, i) => {
      const n = s.spread[i + 1] || 0;
      const bar = el("span", { className: "bar", textContent: n });
      bar.style.width = `${Math.max(9, (n / most) * 100)}%`;
      return el("li", {}, el("span", { textContent: i + 1 }), bar);
    }));
  }

  /* ---------- Picking a player ---------- */

  const input = $("player");
  const list = $("options");
  let options = [];
  let active = -1;
  let picked = null;

  // Names that start with the text come first, then names that contain it, then teams.
  function find(text) {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    const used = new Set(game.guesses.filter(Boolean).map(keyOf));
    const rank = (p) => {
      const name = p.name.toLowerCase();
      const team = p.team.toLowerCase();
      return name.startsWith(q) ? 0 : name.includes(q) ? 1 : team.startsWith(q) ? 2 : team.includes(q) ? 3 : 4;
    };
    return players
      .filter((p) => rank(p) < 4 && !used.has(keyOf(p)))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 8);
  }

  function showOptions() {
    list.replaceChildren(...options.map((p, i) => {
      const item = el("li", { id: `option-${i}` },
        el("span", { textContent: p.name }),
        el("small", { textContent: p.team }));
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(i === active));
      item.addEventListener("click", () => choose(p));
      return item;
    }));
    list.hidden = !options.length;
    input.setAttribute("aria-expanded", String(options.length > 0));
    if (active < 0) {
      input.removeAttribute("aria-activedescendant");
    } else {
      input.setAttribute("aria-activedescendant", `option-${active}`);
      list.children[active].scrollIntoView({ block: "nearest" });
    }
  }

  function closeOptions() {
    options = [];
    active = -1;
    showOptions();
  }

  function choose(p) {
    picked = p;
    input.value = p.name;
    closeOptions();
    input.focus();
  }

  list.addEventListener("mousedown", (e) => e.preventDefault()); // keeps focus in the text box
  input.addEventListener("blur", closeOptions);
  input.addEventListener("input", () => {
    picked = null;
    options = find(input.value);
    active = options.length ? 0 : -1;
    showOptions();
    say(input.value.trim() && !options.length ? "No player or team by that name." : "");
  });
  input.addEventListener("keydown", (e) => {
    if (!options.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      showOptions();
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Escape") {
      closeOptions();
    }
  });

  $("form").addEventListener("submit", (e) => {
    e.preventDefault();
    const typed = input.value.trim().toLowerCase();
    const guess = picked || players.find((p) => p.name.toLowerCase() === typed);
    if (!guess) {
      say("Pick a player from the list first.");
      input.focus();
      return;
    }
    if (game.guesses.some((g) => g && keyOf(g) === keyOf(guess))) {
      say(`You already guessed ${guess.name}.`);
      return;
    }
    picked = null;
    input.value = "";
    closeOptions();
    takeTurn(guess);
  });
  $("skip").addEventListener("click", () => takeTurn(null));

  /* ---------- The clip ---------- */

  // player.js shows the video, blurs the names and goes black while the view is another player's.
  // If it can't load, the game still works from the clues.
  const video = window.createPlayer?.($("video"), {
    clip: puzzle.clip,
    blurs: puzzle.blurs,
    tags: puzzle.tags,
    hide: puzzle.hide,
  });
  let namesShown = false;

  function showNames(on) {
    namesShown = on;
    video?.showNames(on);
    $("names").textContent = on ? "Blur names" : "Show names";
  }
  $("names").addEventListener("click", () => showNames(!namesShown));

  /* ---------- After the game ---------- */

  function shareText() {
    const rows = game.guesses.map((g) => (g ? FACTS.map(([key]) => (g[key] === answer[key] ? "⬜" : "⬛")).join("") : "Skipped"));
    const link = ["localhost", "127.0.0.1"].includes(location.hostname) ? [] : [location.origin + location.pathname];
    return [`Guess the Pro ${puzzle.id}: ${won() ? game.guesses.length : "X"}/${MAX}`, ...rows, ...link].join("\n");
  }

  $("share").addEventListener("click", async () => {
    const text = shareText();
    try {
      await navigator.clipboard.writeText(text);
      say("Result copied. Paste it anywhere.");
    } catch {
      say(text); // copying is blocked, so show it to copy by hand
    }
  });

  // Replays are for fun: only the first result counts towards the stats.
  $("again").addEventListener("click", () => {
    game = { guesses: [], counted: true };
    save(GAME_KEY, game);
    showNames(false);
    video?.reset();
    say("");
    render();
    input.focus();
  });

  for (const button of document.querySelectorAll("[data-opens]")) {
    button.addEventListener("click", () => {
      if (button.dataset.opens === "stats") renderStats();
      $(button.dataset.opens).showModal();
    });
  }
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  }
  window.addEventListener("hashchange", () => location.reload());

  /* ---------- Start ---------- */

  const clueNames = puzzle.clues.map(([label]) => label.toLowerCase());
  $("intro").textContent = `${puzzle.title}. You get ${MAX} guesses, and every miss unlocks a clue.`;
  $("help-guesses").textContent = `Guess the player. You have ${MAX} guesses.`;
  $("help-clues").textContent = `Every miss unlocks a clue, in this order: ${clueNames.join(", ")}.`;
  $("as-of").textContent = window.PLAYERS_AS_OF ? `, as of ${window.PLAYERS_AS_OF}` : "";
  render();
})();
