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
  const say = (text, where = "note") => { $(where).textContent = text; };
  const showNumbers = (id, pairs) => $(id).replaceChildren(...pairs.map(([label, value]) =>
    el("li", {}, el("strong", { textContent: value }), el("span", { textContent: label }))));
  // An empty .face shows a silhouette.
  const showFace = (face, src) => {
    face.replaceChildren();
    if (!src) return;
    const photo = el("img", { alt: "", loading: "lazy", src });
    photo.addEventListener("error", () => photo.remove());
    face.append(photo);
  };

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
  const MAX = 6;
  const { players, solution } = rules.roster(window.PLAYERS, puzzle.player);
  const isAnswer = guess => guess?.key === solution.key;
  const answer = puzzle.player;

  /* ---------- Game state ---------- */

  const gameKey = p => `guess-the-pro:daily:${p.date}:${p.id}`;
  const readGame = p => load(gameKey(p), { guesses: [] });
  // Saved guesses only say who was guessed, so they always show the current player details.
  function openGame() {
    const saved = readGame(puzzle);
    const current = g => players.find(p => p.key === g.key)
      || players.find(p => rules.names(p).includes(rules.normalize(g.name))) || g;
    return { ...saved, guesses: saved.guesses.map(g => g && current(g)) };
  }
  const saveGame = () => save(gameKey(puzzle), {
    ...game, guesses: game.guesses.map(g => g && { key: g.key, name: g.name }),
  });
  let game = openGame();
  const won = () => game.guesses.some(isAnswer);
  const misses = () => game.guesses.filter(g => !isAnswer(g)).length;
  const canUnmute = () => won() || misses() >= 5;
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
    const saved = openGame();
    if (saved.finished || saved.guesses.length > game.guesses.length) {
      game = saved;
      render();
      say("Your progress was updated in another tab.");
      return;
    }
    game.guesses.push(guess);
    const done = over();
    if (done) {
      game.finished = won() ? "Solved" : "Missed";
      if (isDaily && rules.dayKey() === today) game.dailyResult = won() ? "won" : "lost";
    }
    saveGame();
    render(true);
    if (done) {
      say("");
      $("answer").focus();
      if (won()) openReward();
    } else {
      say(guess ? `Not ${guess.name}.` : "Skipped.");
    }
  }

  /* ---------- Drawing the board ---------- */

  function guessRow(guess, isNew) {
    const row = el("li", { className: isNew ? "guess new" : "guess" });
    if (!guess) {
      row.classList.add("skipped");
      row.append(el("span", { className: "who", textContent: "Skipped" }));
      return row;
    }
    const face = el("div", { className: "face" });
    showFace(face, guess.photo);
    row.append(face, el("span", { className: "who", textContent: guess.name }));
    for (const { state, label, verdict, values, mark } of rules.results(guess, solution)) {
      const symbol = el("span", { className: "tile-mark", textContent: mark });
      symbol.setAttribute("aria-hidden", "true");
      row.append(el("div", { className: "tile " + state },
        el("span", { className: "sr", textContent: `${label}: ${verdict}` }), symbol,
        ...(values.length ? values : ["Not listed"]).map(textContent => el("span", { className: "tile-value", textContent }))));
    }
    return row;
  }

  function render(fresh = false) {
    const done = over();
    const last = game.guesses.length - 1;
    $("guesses").replaceChildren(...game.guesses.map((g, i) => guessRow(g, fresh && i === last)).reverse());
    $("empty").hidden = game.guesses.length > 0;

    const left = MAX - game.guesses.length;
    $("left").textContent = `${left} ${left === 1 ? "guess" : "guesses"} left`;
    $("form").hidden = done;
    $("result").hidden = !done;
    video?.setCanUnmute?.(canUnmute());
    updateVideoHint();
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
    $("card").hidden = !won();
  }

  function showDifficulty({ level, label } = {}) {
    if (!level) return;
    $("reward-level").textContent = label;
    $("reward-meter").dataset.level = level;
    [...$("reward-meter").children].forEach((bar, i) => bar.classList.toggle("on", i < level));
  }

  // Facts can be written by hand, so any part may be missing. A source without a web address is shown as text.
  function showFact(fact) {
    if (!fact?.text) return;
    $("reward-text").textContent = fact.text;
    const { label, url } = fact.source || {};
    if (!label) return;
    $("reward-source").replaceChildren("From ", /^https:\/\//.test(url)
      ? el("a", { href: url, target: "_blank", rel: "noopener", textContent: label }) : label);
  }

  // The player card. Team, country and role are from the time of the play.
  function openReward() {
    const n = game.guesses.length;
    const stats = puzzle.stats || [];
    // A puzzle without an id is matched by name, so leave the id out if players share that name.
    const named = players.filter(p => rules.names(p).includes(rules.normalize(answer.name)));
    const id = answer.id ?? (named.length === 1 ? solution.key.split("vlr:")[1] : undefined);
    $("reward-verdict").textContent = n === 1 ? "First guess" : `Solved in ${n}`;
    showFace($("reward-face"), solution.photo);
    $("reward-name").textContent = answer.name;
    $("reward-team").textContent = answer.team;
    $("reward-details").textContent = [answer.country, answer.role].filter(Boolean).join(" · ");
    $("reward-form").hidden = !stats.length;
    $("reward-event").textContent = puzzle.event;
    $("reward-profile").href = "https://www.vlr.gg" + (id ? "/player/" + id : "");
    showNumbers("reward-numbers", stats);
    showDifficulty(window.VCTDifficulty?.rate({
      posts: window.POPULARITY?.clips?.[puzzle.id], followers: window.POPULARITY?.players?.[id],
    }));
    showFact(window.FACTS?.players?.[id]);
    say("", "reward-note");
    $("reward").showModal();
  }

  function renderStats() {
    const s = rules.stats(released, today, p => p === puzzle ? game : readGame(p));
    const rate = s.played ? Math.round((s.wins / s.played) * 100) : 0;
    showNumbers("numbers", [["Played", s.played], ["Solved", `${rate}%`], ["Streak", s.streak], ["Best streak", s.best]]);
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
    const q = rules.normalize(text);
    if (!q) return [];
    const used = new Set(game.guesses.filter(Boolean).map(p => p.key));
    const rank = (p) => {
      const names = rules.searchNames(p);
      const teams = p.values.team.map(rules.normalize);
      return names.some(n => n.startsWith(q)) ? 0 : names.some(n => n.includes(q)) ? 1
        : teams.some(t => t.startsWith(q)) ? 2 : teams.some(t => t.includes(q)) ? 3 : 4;
    };
    return players
      .filter((p) => rank(p) < 4 && !used.has(p.key))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 40);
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
    // Fits the space under the text box: nine rows at most, four at least
    const space = innerHeight - input.getBoundingClientRect().bottom - 12;
    list.style.maxHeight = `${Math.max(152, Math.min(342, space))}px`;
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
    const typed = rules.normalize(input.value);
    const matches = picked ? [picked] : players.filter((p) => rules.names(p).includes(typed));
    const guess = matches.length === 1 ? matches[0] : null;
    if (!guess) {
      say(matches.length ? "More than one player has used that name. Pick one from the list." : "Pick a player from the list first.");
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
    canUnmute: canUnmute(),
  });
  let namesShown = false;

  function updateVideoHint() {
    $("names").hidden = !video?.canReveal;
    $("hint").textContent = !video?.canReveal
      ? "Use a local copy to mask names; YouTube embeds may reveal the answer."
      : canUnmute()
        ? "Sound is unlocked — click Unmute if you want audio."
        : "Sound stays muted until 5 misses because casters may say who it is.";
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
    return [`VCTdle #${puzzle.id} · ${puzzle.date} · ${won() ? game.guesses.length : "X"}/${MAX}`, ...rows, ...link].join("\n");
  }

  async function share(where) {
    const text = shareText();
    try {
      await navigator.clipboard.writeText(text);
      say("Result copied. Paste it anywhere.", where);
    } catch {
      say(text, where); // copying is blocked, so show it to copy by hand
    }
  }
  $("share").addEventListener("click", () => share("note"));
  $("reward-share").addEventListener("click", () => share("reward-note"));

  for (const button of document.querySelectorAll("[data-opens]")) {
    button.addEventListener("click", () => {
      button.closest("dialog")?.close(); // one dialog at a time
      if (button.dataset.opens === "reward") return openReward();
      if (button.dataset.opens === "stats") renderStats();
      if (button.dataset.opens === "archive") renderArchive();
      $(button.dataset.opens).showModal();
    });
  }
  for (const dialog of document.querySelectorAll("dialog")) {
    // A click on the dialog's own padding also targets the dialog, so check it landed outside.
    dialog.addEventListener("click", (e) => {
      const box = dialog.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
      if (e.target === dialog && !inside) dialog.close();
    });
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

  $("edition").textContent = [
    isDaily ? "Today" : released[0].date < today && !location.hash ? "Latest puzzle" : "Archive",
    "Puzzle #" + puzzle.id, formatDate(puzzle.date),
  ].join(" · ");
  $("intro").textContent = `${puzzle.title}. You get ${MAX} guesses.`;
  $("help-guesses").textContent = `Guess the player. You have ${MAX} guesses.`;
  $("as-of").textContent = window.PLAYERS_AS_OF ? ` · ${window.PLAYERS_AS_OF}` : "";
  render();
})();
