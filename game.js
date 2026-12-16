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

  const rules = window.VCTRules;
  const today = rules.dayKey();
  const { released, puzzle } = rules.schedule(window.PUZZLES, today, location.hash);
  if (!puzzle) {
    document.querySelector("main").replaceChildren(el("p", {
      className: "about", textContent: "The first puzzle hasn’t been released yet.",
    }));
    document.querySelector(".top nav").hidden = true;
    return;
  }
  const isDaily = puzzle.date === today;
  const MAX = puzzle.clues.length + 1;
  const { players, solution } = rules.roster(window.PLAYERS, puzzle, window.PLAYERS_AS_OF, window.EXTRA_HISTORY);
  const isAnswer = guess => guess?.key === solution.key;
  const answer = puzzle.player;

  /* ---------- Game state ---------- */

  const gameKey = p => `guess-the-pro:daily:${p.date}:${p.id}`;
  const readGame = p => load(gameKey(p), { guesses: [] });
  let game = readGame(puzzle);
  const misses = () => game.guesses.filter(g => !isAnswer(g)).length;
  const won = () => game.guesses.some(isAnswer);
  const over = () => won() || game.guesses.length >= MAX;

  function renderArchive() {
    const rows = released.map(p => {
      const saved = p === puzzle ? game : readGame(p);
      const status = saved.finished || (saved.guesses.length ? "In progress" : "Unplayed");
      const date = p.date === today ? "Today" : formatDate(p.date);
      const link = el("a", { href: "#" + p.id },
        el("span", { textContent: `#${p.id} · ${date}` }),
        el("small", { textContent: status }));
      if (p === puzzle) link.setAttribute("aria-current", "page");
      link.addEventListener("click", () => $("archive").close());
      return el("li", {}, link);
    });
    $("days").replaceChildren(...rows);
  }

  function formatDate(date) {
    return new Date(date + "T12:00:00").toLocaleDateString(undefined,
      { month: "short", day: "numeric", year: "numeric" });
  }

  // guess is a player, or null when the turn was skipped.
  function takeTurn(guess) {
    if (over()) return;
    // Check again on submit in case another tab already finished this puzzle.
    const saved = readGame(puzzle);
    if (saved.finished || saved.guesses.length > game.guesses.length) {
      game = saved;
      render();
      say("Your progress was updated in another tab.");
      return;
    }
    game.guesses.push(guess && { key: guess.key, name: guess.name, values: guess.values });
    const done = over();
    if (done) {
      game.finished = won() ? "Solved" : "Missed";
      if (isDaily && rules.dayKey() === today) game.dailyResult = won() ? "won" : "lost";
    }
    save(gameKey(puzzle), game);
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
    for (const result of rules.results(guess, solution)) {
      const { state, label, values, mark } = result;
      const symbol = el("span", { className: "tile-mark", textContent: mark });
      symbol.setAttribute("aria-hidden", "true");
      const tile = el("div", { className: "tile " + state },
        el("span", { className: "tile-label", textContent: label }), symbol,
        el("span", { className: "sr", textContent: result.label }));
      if (values.length > 1) {
        tile.append(el("details", { className: "tile-value" },
          el("summary", { textContent: `${values[0]} +${values.length - 1}` }),
          ...values.slice(1).map(textContent => el("div", { textContent }))));
      } else {
        tile.append(el("span", { className: "tile-value", textContent: values[0] || "Not listed" }));
      }
      row.append(tile);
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

  }

  function renderStats() {
    const s = rules.stats(released, today, p => p === puzzle ? game : readGame(p));
    const rate = s.played ? Math.round((s.wins / s.played) * 100) : 0;
    $("numbers").replaceChildren(...[["Played", s.played], ["Solved", `${rate}%`], ["Streak", s.streak], ["Best streak", s.best]]
      .map(([label, value]) => el("li", {}, el("strong", { textContent: value }), el("span", { textContent: label }))));
    const most = Math.max(1, ...Object.values(s.spread));
    $("spread").replaceChildren(...Array.from({ length: Math.max(...released.map(p => p.clues.length + 1)) }, (_, i) => {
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
    const used = new Set(game.guesses.filter(Boolean).map(p => p.key));
    const rank = (p) => {
      const names = rules.names(p);
      const teams = p.values.team.map(t => t.toLowerCase());
      return names.some(n => n.startsWith(q)) ? 0 : names.some(n => n.includes(q)) ? 1
        : teams.some(t => t.startsWith(q)) ? 2 : teams.some(t => t.includes(q)) ? 3 : 4;
    };
    return players
      .filter((p) => rank(p) < 4 && !used.has(p.key))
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
    const guess = picked || players.find((p) => rules.names(p).includes(typed));
    if (!guess) {
      say("Pick a player from the list first.");
      input.focus();
      return;
    }
    if (game.guesses.some((g) => g?.key === guess.key)) {
      say(`You already guessed ${guess.name}.`);
      return;
    }
    picked = null;
    input.value = "";
    closeOptions();
    takeTurn(guess);
  });
  $("skip").addEventListener("click", () => {
    picked = null;
    input.value = "";
    closeOptions();
    takeTurn(null);
  });

  /* ---------- The clip ---------- */

  // A local video can use the authored censors. YouTube playback is opt-in.
  const video = window.createPlayer?.($("video"), {
    clip: puzzle.clip,
    blurs: puzzle.blurs,
    tags: puzzle.tags,
    hide: puzzle.hide,
  });
  let namesShown = false;

  function updateVideoHint() {
    $("names").hidden = !video?.canReveal;
    $("hint").textContent = video?.canReveal
      ? "Sound starts off because casters may say who it is."
      : "You can also play using just the clues.";
    $("names").textContent = namesShown ? "Hide names" : "Show names";
  }
  $("video").addEventListener("maskchange", () => {
    namesShown = false;
    updateVideoHint();
  });
  $("names").addEventListener("click", () => {
    namesShown = !namesShown;
    video.showNames(namesShown);
    updateVideoHint();
  });
  updateVideoHint();

  /* ---------- After the game ---------- */

  function shareText() {
    const rows = game.guesses.map(g => g
      ? rules.results(g, solution).map(result => result.share).join("") : "Skipped");
    const link = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname)
      ? [] : [location.origin + location.pathname + "#" + puzzle.id];
    return [`Guess the Pro #${puzzle.id} · ${puzzle.date} · ${won() ? game.guesses.length : "X"}/${MAX}`, ...rows, ...link].join("\n");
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

  for (const button of document.querySelectorAll("[data-opens]")) {
    button.addEventListener("click", () => {
      if (button.dataset.opens === "stats") renderStats();
      if (button.dataset.opens === "archive") renderArchive();
      $(button.dataset.opens).showModal();
    });
  }
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  }
  window.addEventListener("hashchange", () => location.reload());

  // Check again on foregrounding a tab that slept through local midnight.
  const refreshDate = () => {
    if (rules.dayKey() !== today) location.reload();
  };
  window.addEventListener("pageshow", refreshDate);
  document.addEventListener("visibilitychange", refreshDate);
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  setTimeout(refreshDate, midnight - Date.now() + 100);

  /* ---------- Start ---------- */

  const clueNames = puzzle.clues.map(([label]) => label.toLowerCase());
  $("edition").textContent = [
    isDaily ? "Today" : released[0].date < today && !location.hash ? "Latest puzzle" : "Archive",
    "Puzzle #" + puzzle.id, formatDate(puzzle.date),
  ].join(" · ");
  $("intro").textContent = `${puzzle.title}. You get ${MAX} guesses, and every miss unlocks a clue.`;
  $("help-guesses").textContent = `Guess the player. You have ${MAX} guesses.`;
  $("help-clues").textContent = `Every miss unlocks a clue, in this order: ${clueNames.join(", ")}.`;
  $("as-of").textContent = window.PLAYERS_AS_OF ? ` · ${window.PLAYERS_AS_OF} and selected historical events` : "";
  render();
})();
