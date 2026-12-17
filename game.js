(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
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
  const { players, solution } = rules.roster(window.PLAYERS, puzzle.player);
  const answer = puzzle.player;

  /* ---------- Game state ---------- */

  let storage;
  try { storage = window.localStorage; } catch { /* unavailable in some browsers */ }
  const saves = window.VCTSaves.create(storage, released, text => say(text, "storage-note"));
  const readGame = saves.read;
  async function exclusive(fn) {
    // A browser may deny Web Locks on a local file or in private mode.
    let started = false;
    try {
      if (navigator.locks?.request) {
        return await navigator.locks.request("vctdle-history", () => {
          started = true;
          return fn();
        });
      }
    } catch (error) {
      if (started) throw error;
    }
    return fn();
  }
  // Saved guesses only say who was guessed, so they always show the current player details.
  const profilesByKey = new Map(players.map(p => [p.key, p]));
  const profilesByName = new Map();
  for (const p of players) {
    for (const name of rules.names(p)) {
      profilesByName.set(name, profilesByName.has(name) ? null : p);
    }
  }
  function openGame() {
    const saved = readGame(puzzle);
    const current = g => profilesByKey.get(g.key)
      || (!g.key.startsWith("vlr:") && profilesByName.get(rules.normalize(g.name))) || g;
    return rules.resume({ ...saved, guesses: saved.guesses.map(g => g && current(g)) }, solution);
  }
  const snapshot = () => JSON.stringify(readGame(puzzle));
  let revision = snapshot();
  addEventListener("storage", e => {
    if ((!e.key || e.key === window.VCTSaves.key(puzzle)) && snapshot() !== revision) location.reload();
  });
  let game = openGame();
  const solved = () => game.finished === "Solved";
  const misses = () => game.guesses.length - Number(solved());
  const canUnmute = () => rules.hasSound(misses(), solved());
  const videoAccess = () => ({ canUnmute: canUnmute(), solved: solved() });

  let month = puzzle.date.slice(0, 7);
  function renderArchive() {
    const days = rules.calendar(released, today, window.FIRST_DAY);
    const months = [...new Set(days.map(d => d.date.slice(0, 7)))];
    const current = months.indexOf(month);
    const nav = (label, offset) => el("button", {
      type: "button", className: "pill", textContent: label, disabled: !months[current + offset],
      onclick() {
        month = months[current + offset];
        renderArchive();
        $("calendar").querySelector("strong").focus();
      },
    });
    const first = new Date(month + "-01T12:00:00");
    const title = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const grid = el("div", { className: "month-grid" });
    for (const day of "Su Mo Tu We Th Fr Sa".split(" ")) grid.append(el("span", { textContent: day }));
    for (let i = 0; i < first.getDay(); i++) grid.append(el("span"));
    const rows = [];
    const byDate = new Map(days.map(d => [d.date, d.puzzle]));
    for (let i = 1; i <= new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(); i++) {
      const day = month + "-" + String(i).padStart(2, "0");
      const p = byDate.get(day);
      const date = day === today ? "Today" : formatDate(day);
      const cell = el(p ? "a" : "span", { textContent: String(i) });
      grid.append(cell);
      if (day === today) cell.setAttribute("aria-current", "date");
      if (!p) {
        cell.dataset.state = "empty";
        cell.setAttribute("aria-label", date + ", unavailable");
        continue;
      }
      const saved = p === puzzle ? game : rules.resume(readGame(p));
      const turns = saved.guesses.length;
      const status = saved.finished ? (saved.dailyResult === "won" ? "Daily" : "Archive") + " · " + turns + (turns === 1 ? " turn" : " turns")
        : turns ? "In progress" : "Unplayed";
      cell.dataset.state = saved.dailyResult === "won" ? "won" : saved.finished ? "archive" : turns ? "played" : "unplayed";
      cell.href = "#" + p.id;
      cell.setAttribute("aria-label", date + ", " + status + (p.clip.localOnly ? ", local video demo" : ""));
      cell.onclick = () => $("archive").close();
      const link = el("a", { href: "#" + p.id },
        el("span", { textContent: `#${p.id} · ${date}${p.clip.localOnly ? " · Demo" : ""}` }),
        el("small", { textContent: status }));
      if (p === puzzle) link.setAttribute("aria-current", "page");
      link.addEventListener("click", () => $("archive").close());
      rows.unshift(el("li", {}, link));
    }
    $("calendar").replaceChildren(
      el("div", { className: "month-nav" }, nav("Previous", 1), el("strong", { tabIndex: -1, textContent: title }), nav("Next", -1)),
      grid, el("p", { className: "month-key", textContent: "✓ Daily solve   + Archive solve   • In progress" }));
    $("days").replaceChildren(...(rows.length ? rows : [el("li", { textContent: "No puzzles this month." })]));
    $("days").scrollTop = 0;
  }

  function formatDate(date) {
    return new Date(date + "T12:00:00").toLocaleDateString(undefined,
      { month: "short", day: "numeric", year: "numeric" });
  }

  // guess is a player, or null when the turn was skipped.
  function takeTurn(guess) {
    if (solved()) return;
    const expected = revision;
    exclusive(() => {
      if (expected === revision) submitTurn(guess);
    });
  }

  function submitTurn(guess) {
    if (solved()) return;
    if (rules.dayKey() !== today || snapshot() !== revision) return location.reload();
    const before = unlocked().length;
    game = rules.takeTurn(game, guess, solution, isDaily && rules.dayKey() === today);
    saves.write(puzzle, game);
    revision = snapshot();
    render(true);
    if (solved()) {
      say("");
      $("answer").focus();
      openReward();
    } else {
      const news = misses() === rules.SOUND_AFTER ? "You can now unmute the clip."
        : unlocked().length > before ? `Here’s ${CLUES[unlocked().at(-1)].what}.` : "";
      say(`${guess ? `Not ${guess.name}.` : "Skipped."} ${news}`.trim());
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
    if (fresh) {
      $("guesses").prepend(guessRow(game.guesses.at(-1), true));
    } else {
      $("guesses").replaceChildren(...game.guesses.map(g => guessRow(g, false)).reverse());
    }
    $("empty").hidden = game.guesses.length > 0;

    $("left").textContent = `Guess ${game.guesses.length + 1}`;
    $("form").hidden = solved();
    $("result").hidden = !solved();
    video?.setAccess(videoAccess());
    // Something new goes on screen right away. Otherwise the clue being looked at stays.
    if (unlocked().length !== opened) {
      opened = unlocked().length;
      showClue(unlocked().at(-1));
    } else {
      renderClues();
    }
    if (solved()) renderResult();
  }

  function renderResult() {
    const n = game.guesses.length;
    $("verdict").textContent = n === 1 ? "First guess. It was" : `Solved in ${n}. It was`;
    $("answer").textContent = answer.name;
    $("summary").textContent = puzzle.summary;

    const { youtube, credit } = puzzle.clip;
    $("credit").replaceChildren(...(credit ? ["Clip by ", youtube
      ? el("a", { href: `https://www.youtube.com/watch?v=${encodeURIComponent(youtube)}&t=${Math.floor(puzzle.clip.start || 0)}`, target: "_blank", rel: "noopener noreferrer", textContent: credit })
      : credit] : []));
  }

  // Every rank's icon in a line, with this puzzle's big. If that one doesn't load, its name shows instead.
  // The site numbers the icons by division, from 3 for Iron 1 to 27 for Radiant. These are the third
  // divisions, which have the clearest outline.
  const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
  function showDifficulty({ level } = {}) {
    if (!level) return;
    $("reward-level").textContent = "";
    $("reward-ranks").replaceChildren(...window.VCTDifficulty.MODEL.levels.map(({ label }, i) => {
      const on = i + 1 === level;
      const icon = el("img", {
        alt: on ? label : "", title: label, className: on ? "on" : "",
        src: `${RANK_ICONS}/${Math.min(3 * i + 5, 27)}/largeicon.png`,
      });
      icon.addEventListener("error", () => {
        icon.remove();
        if (on) $("reward-level").textContent = label;
      });
      return icon;
    }));
  }

  // Facts can be written by hand, so any part may be missing. A source without a web address is shown as text.
  function showFact(fact) {
    if (!fact?.text) return;
    $("reward-text").textContent = fact.text;
    const { label, url } = fact.source || {};
    if (!label) return;
    $("reward-source").replaceChildren("From ", /^https:\/\//.test(url)
      ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: label }) : label);
  }

  // The player card. Team, country and role are from the time of the play.
  function openReward() {
    if (!solved()) return;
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
    const counts = Object.entries(s.spread);
    const total = counts.reduce((sum, [n, games]) => sum + Number(n) * games, 0);
    const best = counts[0]?.[0];
    $("personal-best").textContent = s.wins
      ? `Best solve · ${best} ${best === "1" ? "turn" : "turns"}  /  Average · ${(total / s.wins).toFixed(1)}`
      : "";
    const most = Math.max(1, ...Object.values(s.spread));
    // Only draw observed counts. A solve on turn 100 should not add 99 empty bars.
    $("spread").replaceChildren(...counts.map(([attempts, n]) => {
      const bar = el("span", { className: "bar", textContent: n });
      bar.style.width = `${Math.max(9, (n / most) * 100)}%`;
      return el("li", {}, el("span", { textContent: attempts }), bar);
    }));
    $("no-solves").hidden = s.wins > 0;
    renderSaveTools();
  }

  function renderSaveTools() {
    const note = el("p", { textContent: "History stays in this browser. Export a backup before changing devices." });
    note.setAttribute("role", "status");
    const actions = el("div", { className: "actions" });
    const button = (textContent, onclick) => el("button", { type: "button", className: "pill", textContent, onclick });
    function confirmAction(text, label, action) {
      note.textContent = text;
      const cancel = button("Cancel", renderSaveTools);
      actions.replaceChildren(cancel, button(label, async () => {
        try {
          await exclusive(action);
          location.reload();
        } catch {
          renderSaveTools();
          $("save-tools").querySelector("p").textContent = "Could not update history. Check available storage.";
        }
      }));
      cancel.focus();
    }
    const picker = el("input", { type: "file", accept: ".json", hidden: true });
    picker.onchange = async () => {
      const file = picker.files[0];
      picker.value = "";
      if (!file) return;
      try {
        if (file.size > VCTSaves.maxBytes) throw new Error();
        const plan = saves.preview(await file.text());
        if (!plan.additions.length) {
          note.textContent = "No new games. Existing saves are kept.";
          return;
        }
        confirmAction(`Add ${plan.additions.length} games? ${plan.skipped} existing saves will be skipped.`,
          "Import", () => saves.merge(plan));
      } catch {
        note.textContent = "Choose a valid VCTdle backup up to 5 MB containing only released puzzles.";
      }
    };
    actions.append(button("Export", () => {
      const blob = new Blob([saves.backup()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      el("a", { href: url, download: "VCTdle-" + today + ".json" }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }), button("Import", () => picker.click()), button("Reset", () =>
      confirmAction("Delete all released puzzle history and streaks in this browser? This cannot be undone.", "Delete history", saves.reset)));
    $("save-tools").replaceChildren(el("h3", { textContent: "Saved games" }), note, actions, picker);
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

  function positionOptions() {
    if (list.hidden) return;
    const rect = input.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop || 0;
    const below = top + (viewport?.height || innerHeight) - rect.bottom - 8;
    const above = rect.top - top - document.querySelector(".top").offsetHeight - 8;
    const flip = below < 156 && above > below;
    list.classList.toggle("above", flip);
    list.style.maxHeight = Math.max(44, Math.min(342, flip ? above : below)) + "px";
  }
  window.visualViewport?.addEventListener("resize", positionOptions);
  window.visualViewport?.addEventListener("scroll", positionOptions);
  window.addEventListener("resize", positionOptions);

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
    positionOptions();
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
    if (e.isComposing || !options.length) return;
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

  /* ---------- The clues: intel, first frame, clip ---------- */

  const CLUES = {
    intel: { label: "Intel" },
    frame: { label: "First frame", what: "the first frame" },
    video: { label: "Clip", what: "the clip" },
  };
  // A puzzle without intel or a still starts with the next clue it has.
  const available = [(puzzle.agent || puzzle.map) && "intel", puzzle.still && "frame", "video"].filter(Boolean);
  const unlocked = () => rules.clues(available, misses(), solved());
  let opened = 0; // how many are unlocked on the page
  let clue; // the one on screen
  let video; // made once the clip is unlocked, so that it can't load before then
  let namesShown = false;

  function drawIntel() {
    const { agents = {}, maps = {}, events = {} } = window.INTEL || {};
    const { agent, map, event } = puzzle;
    const { logo, darkLogo, place, coordinates } = events[event] || {};
    const art = (kind, id, file) => `https://media.valorant-api.com/${kind}/${id}/${file}.png`;
    const line = (className, textContent) => textContent ? [el("p", { className, textContent })] : [];
    // Anything that has no picture, or whose picture doesn't load, is written out or left out.
    const picture = (className, src, alt, instead = []) => {
      if (!src) return instead;
      const img = el("img", { className, src, alt });
      img.addEventListener("error", () => img.replaceWith(...instead));
      return [img];
    };
    $("intel").replaceChildren(
      ...picture("intel-map", maps[map] && art("maps", maps[map], "splash"), ""),
      ...picture("intel-agent", agents[agent] && art("agents", agents[agent], "fullportrait"), agent, line("intel-agent intel-name", agent)),
      el("div", { className: "intel-text" },
        ...line("intel-name", map),
        ...picture(darkLogo ? "intel-logo dark" : "intel-logo", logo, ""),
        ...line("intel-event", event), ...line("", place), ...line("intel-coordinates", coordinates)));
  }

  function showClue(name) {
    if (name !== "video") video?.pause();
    clue = name;
    for (const id of Object.keys(CLUES)) $(id).hidden = id !== name;
    // Only local video can show the authored masks while a puzzle is in progress.
    if (name === "video" && !video) {
      video = window.createPlayer($("video"), {
        clip: puzzle.clip, blurs: puzzle.blurs, tags: puzzle.tags, hide: puzzle.hide, ...videoAccess(),
      });
    }
    renderClues();
  }

  function renderClues() {
    for (const button of $("clues").children) {
      button.disabled = !unlocked().includes(button.dataset.clue);
      button.setAttribute("aria-pressed", String(button.dataset.clue === clue));
    }
    const next = available[unlocked().length];
    $("names").hidden = !solved() || !video?.canReveal;
    $("names").textContent = namesShown ? "Hide names" : "Show names";
    $("hint").textContent = clue !== "video"
      ? next ? `A wrong guess or a skip unlocks ${CLUES[next].what}.` : ""
      : canUnmute()
        ? solved() ? "You can now watch with sound." : "You can unmute the clip. Commentary may give away the answer."
        : `Sound unlocks after ${rules.SOUND_AFTER} wrong guesses or skips.`;
  }

  if (available.includes("intel")) drawIntel();
  if (puzzle.still) {
    const still = el("img", { alt: "First frame of the play on " + puzzle.map + " with player names hidden" });
    still.addEventListener("error", () => still.replaceWith(el("p", {
      className: "unavailable", textContent: "Still unavailable. You can keep guessing or skip to the clip.",
    })));
    still.src = puzzle.still;
    $("frame").append(still);
  }
  $("clues").hidden = available.length < 2;
  $("clues").append(...available.map(name => {
    const button = el("button", { type: "button", textContent: CLUES[name].label });
    button.dataset.clue = name;
    button.addEventListener("click", () => showClue(name));
    return button;
  }));
  $("video").addEventListener("maskchange", () => {
    namesShown = false;
    renderClues();
  });
  $("names").addEventListener("click", () => {
    if (!solved() || !video?.canReveal) return;
    showClue("video");
    namesShown = !namesShown;
    video.showNames(namesShown);
    renderClues();
  });

  /* ---------- After the game ---------- */

  function shareText() {
    const n = game.guesses.length;
    const rows = game.guesses.slice(-10).map(g => g
      ? rules.results(g, solution).map(result => result.share).join("") : "Skipped");
    if (n > rows.length) rows.unshift(`… ${n - rows.length} earlier ${n - rows.length === 1 ? "turn" : "turns"}`);
    const link = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname)
      ? [] : [location.origin + location.pathname + "#" + puzzle.id];
    return [`VCTdle #${puzzle.id} · ${puzzle.date} · Solved in ${n} ${n === 1 ? "guess" : "guesses"}`, ...rows, ...link].join("\n");
  }

  async function share(where) {
    if (!solved()) return;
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
  function checkMidnight() {
    if (rules.dayKey() !== today) return location.reload();
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    setTimeout(checkMidnight, Math.min(60000, Math.max(100, midnight - Date.now() + 100)));
  }
  checkMidnight();

  /* ---------- Start ---------- */

  $("edition").textContent = [
    isDaily ? "Today" : released[0].date < today && !location.hash ? "Latest puzzle" : "Archive",
    "Puzzle #" + puzzle.id, formatDate(puzzle.date), ...(puzzle.clip.localOnly ? ["Local video demo"] : []),
  ].join(" · ");
  $("intro").textContent = `${puzzle.title}. You have unlimited guesses.`;
  $("help-sound").textContent = `You can unmute the clip after ${rules.SOUND_AFTER} wrong guesses or skips, or when you solve the puzzle. Commentary may give away the answer.`;
  $("as-of").textContent = window.PLAYERS_AS_OF ? ` · ${window.PLAYERS_AS_OF}` : "";
  render();
})();
