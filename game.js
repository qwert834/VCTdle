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
    $("home").hidden = true;
    document.querySelector("main").replaceChildren(el("p", {
      className: "about", textContent: "The first puzzle hasn’t been released yet.",
    }));
    document.querySelector(".top nav").hidden = true;
    return;
  }
  const isDaily = puzzle.date === today;
  // Fade's look: on the whole site for these three days, and later on their puzzles in the archive
  const nightfall = [today, puzzle.date].some(day => day >= "2027-01-22" && day <= "2027-01-24");
  const { players, guessable, solution } = rules.roster(window.PLAYERS, puzzle.player);
  const answer = puzzle.player;

  /* ---------- Start screen ---------- */

  function birthdayCredit(home) {
    const credit = $("isotopichero");
    const button = el("button", { type: "button", className: "birthday" });
    button.setAttribute("aria-label", "isotopichero — release birthday balloons");
    for (const letter of credit.textContent.trim()) {
      const span = el("span", { textContent: letter });
      span.style.animationDelay = button.childElementCount * 75 + "ms";
      button.append(span);
    }
    button.append(credit.querySelector("svg"));
    credit.replaceChildren(button);

    const colors = ["#99c413", "#ffae08", "#1484ca", "#ff0b19"];
    const template = $("balloon-template").content.firstElementChild;
    button.addEventListener("click", () => {
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const count = Math.min(42, Math.max(14, Math.round(innerWidth / 44)));
      const layer = el("div", { className: "birthday-balloons" });
      layer.setAttribute("aria-hidden", "true");
      button.disabled = true;
      home.append(layer);
      for (let i = 0; i < count; i++) {
        const balloon = template.cloneNode(true);
        const foreground = i === 0 && !reduced;
        const depth = foreground ? 1 : Math.random() * 0.75;
        balloon.style.left = foreground ? "60%" : (i + Math.random()) * 100 / count + "%";
        balloon.style.color = colors[i % colors.length];
        balloon.style.width = foreground ? "min(82vmin, 700px)" : (0.42 + depth * 1.28) + "em";
        balloon.style.zIndex = Math.round(depth * 100);
        layer.append(balloon);
        const sway = foreground ? 3 : Math.random() * 10 - 5;
        // Nearer balloons overtake the smaller ones as they rise.
        const flight = balloon.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [
          { transform: `translate(-50%, 0) rotate(${-sway}deg)` },
          { transform: `translate(calc(-50% + ${sway * 3}px), calc(-33dvh - 33%)) rotate(${sway}deg)` },
          { transform: `translate(calc(-50% - ${sway * 2}px), calc(-67dvh - 67%)) rotate(${-sway}deg)` },
          { transform: `translate(-50%, calc(-100dvh - 110%)) rotate(${sway}deg)` },
        ], {
          duration: reduced ? 1200 : foreground ? 2300 : 2650 - depth * 700 + Math.random() * 300,
          delay: reduced ? 0 : foreground ? 800 : Math.random() * 1700,
          fill: "forwards",
        });
        flight.onfinish = () => {
          balloon.remove();
          if (!layer.childElementCount) {
            layer.remove();
            button.disabled = false;
          }
        };
      }
    });
  }

  // It shows each time the site opens; archive links (#N) go straight to the game. On a day without
  // a new puzzle it opens the latest one. index.html also hides it for #N, so it can't flash first.
  function showHome() {
    const home = $("home");
    if (nightfall) home.classList.add("nightfall");
    if (location.hash) {
      home.hidden = true;
      if (over()) openReward();
      else startIntel(returningFromAccount);
      return;
    }
    if (today.endsWith("-01-20")) birthdayCredit(home);
    const started = game.guesses.length > 0;
    // Partway through, the tagline becomes your progress. Skips count, as they do everywhere else.
    if (started && !over()) {
      const n = game.guesses.length;
      $("home-tagline").replaceChildren(el("p", { className: "home-tag", textContent: `You've made ${n} ${n === 1 ? "guess" : "guesses"} so far` }));
    }
    $("home-play-label").textContent = isDaily
      ? over() ? "See today's result" : started ? "Continue today's clip" : "Play today's clip"
      : over() ? "See the latest result" : started ? "Continue the latest clip" : "Play the latest clip";
    const date = new Date(puzzle.date + "T12:00:00").toLocaleDateString(undefined, { month: "long", day: "numeric" });
    $("home-today").textContent = `Puzzle #${puzzle.number} · ${date}`;
    $("home-play").addEventListener("click", () => {
      home.classList.add("gone");
      home.inert = true;
      startIntel();
      if (over()) openReward();
      else if (matchMedia("(pointer: fine)").matches) $("player").focus({ preventScroll: true }); // no keyboard pop-up on phones
    }, { once: true });
    $("home-play").focus({ preventScroll: true });

    const menu = $("home-menu"), menuButton = $("home-menu-open");
    const setMenu = open => {
      menu.hidden = !open;
      menuButton.setAttribute("aria-expanded", open);
    };
    menuButton.addEventListener("click", () => setMenu(menu.hidden));
    // Runs before the choice opens its screen, so that closing the screen returns focus to the menu button.
    menu.addEventListener("click", () => { setMenu(false); menuButton.focus(); }, true);
    menu.parentElement.addEventListener("focusout", e => {
      if (e.relatedTarget && !menu.parentElement.contains(e.relatedTarget)) setMenu(false);
    });
    home.addEventListener("click", e => { if (!menu.parentElement.contains(e.target)) setMenu(false); });
    home.addEventListener("keydown", e => {
      if (e.key !== "Escape" || menu.hidden) return;
      setMenu(false);
      menuButton.focus();
    });

    // Remember the first tap before the browser focuses the link. A second tap opens Ko-fi.
    const info = home.querySelector(".home-info"), tip = $("home-tip");
    function showTip() {
      // Shift left only when the icon is too close to the right edge.
      const space = home.clientWidth - info.getBoundingClientRect().left - 8;
      tip.style.translate = `${Math.min(0, space - tip.offsetWidth)}px 0`;
      tip.classList.add("on");
    }
    const hideTip = () => tip.classList.remove("on");
    window.addEventListener("resize", () => {
      if (tip.classList.contains("on")) showTip();
    });
    let firstTap = false;
    home.addEventListener("pointerdown", e => {
      const inside = info.contains(e.target);
      firstTap = inside && e.pointerType !== "mouse" && !tip.classList.contains("on");
      if (!inside) hideTip();
    });
    info.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") showTip(); });
    info.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") hideTip(); });
    info.addEventListener("focus", showTip);
    info.addEventListener("blur", hideTip);
    info.addEventListener("keydown", e => { if (e.key === "Escape") hideTip(); });
    info.addEventListener("click", e => {
      if (firstTap && e.detail) { e.preventDefault(); showTip(); }
      firstTap = false;
    });
  }

  /* ---------- Game state ---------- */

  const gameKey = p => `guess-the-pro:daily:${p.date}:${p.id}`;
  const readGame = p => load(gameKey(p), { guesses: [] });
  // Saved guesses only say who was guessed, so they always show the current player details.
  function openGame() {
    const saved = readGame(puzzle);
    const current = g => players.find(p => p.key === g.key)
      || players.find(p => rules.names(p).includes(rules.normalize(g.name))) || g;
    return rules.resume({ ...saved, guesses: saved.guesses.map(g => g && current(g)) }, solution);
  }
  const saveGame = () => {
    save(gameKey(puzzle), { ...game, guesses: game.guesses.map(g => g && { key: g.key, name: g.name }) });
    document.dispatchEvent(new CustomEvent("vct-saved", { detail: { puzzle: puzzle.id } })); // for account.js
  };
  let game = openGame();
  const solved = () => game.finished === "Solved";
  const gaveUp = () => game.finished === "Gave up";
  const over = () => solved() || gaveUp(); // the answer is out, either way
  const FF_AFTER = 6; // wrong guesses or skips before Skip turns into /ff?, so from Guess 7
  const misses = () => game.guesses.length - Number(solved());
  const canUnmute = () => rules.hasSound(misses(), over());
  const videoAccess = () => ({ canUnmute: canUnmute(), solved: over() });

  function puzzleLink(p, dialog) {
    const link = el("a", { href: "#" + p.number });
    if (p === puzzle) link.setAttribute("aria-current", "page");
    link.addEventListener("click", () => {
      dialog.close();
      // Re-selecting the same hash won't trigger the usual page reload.
      if (link.hash === location.hash && p === puzzle) {
        if (over()) openReward();
        else startIntel();
      }
    });
    return link;
  }

  function renderArchive() {
    const rows = rules.calendar(released, today, window.FIRST_DAY).map(({ date: day, puzzle: p }) => {
      const date = day === today ? "Today" : formatDate(day);
      if (!p) {
        return el("li", {}, el("div", {},
          el("span", { textContent: date }), el("small", { textContent: "No puzzle" })));
      }
      const saved = p === puzzle ? game : rules.resume(readGame(p));
      const status = saved.finished || (saved.guesses.length ? "In progress" : "Unplayed");
      const link = puzzleLink(p, $("archive"));
      link.append(el("span", { textContent: `#${p.number} · ${date}` }),
        el("small", { textContent: status }));
      return el("li", {}, link);
    });
    $("days").replaceChildren(...rows);
  }

  function formatDate(date, showYear = true) {
    return new Date(date + "T12:00:00").toLocaleDateString(undefined,
      { month: "short", day: "numeric", year: showYear ? "numeric" : undefined });
  }

  const regionTip = $("region-tip");
  const regionKey = "guess-the-pro:region-partial";
  let regionSeen = load(regionKey, false);
  function firstRegionPartial(guess) {
    if (regionSeen || !guess || guess.key === solution.key ||
        rules.compare(guess.values.region, solution.values.region) !== "partial") return false;
    regionSeen = true;
    if (load(regionKey, false)) return false; // Another tab may have shown it.
    save(regionKey, true);
    // Check games saved before the tip existed, before saving this turn.
    const byKey = new Map(players.map(p => [p.key, p]));
    return !released.some(p => {
      const answer = byKey.get("vlr:" + p.player.id);
      return answer && readGame(p).guesses.some(g => {
        const prior = g && byKey.get(g.key);
        return prior && rules.compare(prior.values.region, answer.values.region) === "partial";
      });
    });
  }
  regionTip.querySelector("button").onclick = () => { regionTip.hidden = true; };
  document.addEventListener("click", e => {
    if (!regionTip.hidden && !regionTip.contains(e.target)) regionTip.hidden = true;
  }, true);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") regionTip.hidden = true;
  });

  // guess is a player, or null when the turn was skipped.
  function takeTurn(guess) {
    if (over()) return;
    regionTip.hidden = true;
    stopIntel();
    // Check again on submit in case another tab already finished this puzzle.
    const saved = openGame();
    if (saved.finished || saved.guesses.length > game.guesses.length) {
      game = saved;
      render();
      say("Your progress was updated in another tab.");
      return;
    }
    const before = unlocked().length;
    const showRegionTip = firstRegionPartial(guess);
    game = rules.takeTurn(game, guess, solution, isDaily && rules.dayKey() === today);
    saveGame();
    sendStart();
    sendResult();
    if (solved()) {
      // Keep the surprise: only the winning row flips in. The rest of the page (the answer on
      // the side, the clues, the sound) stays as it was until the confetti and the player card
      // have had their moment, and catches up when the card closes.
      $("guesses").prepend(guessRow(game.guesses.at(-1), true));
      $("form").inert = true;
      $("player").blur();
      const reveal = () => {
        $("form").inert = false;
        render();
        say("");
        $("answer").focus({ preventScroll: true });
        revealClip(true);
      };
      const row = $("guesses").firstElementChild;
      const flips = row.getAnimations({ subtree: true });
      Promise.allSettled(flips.map(animation => animation.finished)).then(() => {
        if (row.isConnected && !document.querySelector("dialog[open]")) {
          $("reward").addEventListener("close", reveal, { once: true });
          openReward();
          celebrateWin();
        } else {
          reveal();
        }
      });
    } else {
      // A wrong guess shakes the box and moves the guess count on at once. The new clue and sound
      // unlock once the last tile (Winnings) has flipped over. A skip lands straight away.
      renderCount();
      $("guesses").prepend(guessRow(game.guesses.at(-1), true));
      const row = $("guesses").firstElementChild;
      const tiles = [...row.querySelectorAll(".tile")];
      const flip = tiles.at(-1)?.getAnimations()[0];
      const land = () => {
        if (game.guesses.length !== turns || gaveUp()) return; // something already moved things on
        renderSide();
        if (showRegionTip) regionTip.hidden = false;
        const news = misses() === rules.SOUND_AFTER ? "You can now unmute the clip."
          : unlocked().length > before ? `Here’s ${CLUES[unlocked().at(-1)].what}.` : "";
        say(guess ? news : `Skipped. ${news}`.trim());
      };
      const turns = game.guesses.length;
      if (guess) jiggle();
      if (guess && flip) flip.finished.then(land, land);
      else land();
    }
  }

  // A quick head-shake on the guess box for a wrong guess. Restart it if guesses come fast.
  let jiggleTimer;
  function jiggle() {
    const form = $("form");
    clearTimeout(jiggleTimer);
    form.classList.remove("wrong");
    void form.offsetWidth;
    form.classList.add("wrong");
    jiggleTimer = setTimeout(() => form.classList.remove("wrong"), 450);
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
    row.dataset.pro = guess.key;
    row.append(el("div", { className: "portrait" }, face,
      el("span", { className: "who" }, guess.name, el("span", {
        className: "who-count", tabIndex: 0,
        ariaDescription: "The amount of people that also guessed this player",
      }))));
    showPickCount(row);
    for (const { state, label, verdict, values, mark, arrow } of rules.results(guess, solution)) {
      const symbol = el("span", { className: "tile-mark" + (arrow ? arrow === "↑" ? " up" : " down" : ""), textContent: mark });
      symbol.setAttribute("aria-hidden", "true");
      row.append(el("div", { className: "tile " + state },
        el("span", { className: "sr", textContent: `${label}: ${verdict}` }),
        ...(arrow ? [symbol] : []),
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
    renderSide();
  }

  // The guess count, and how far off the sound is
  $("sound-bar").append(...Array.from({ length: rules.SOUND_AFTER }, () => el("span")));
  function renderCount() {
    $("guess-count").textContent = `Guess ${game.guesses.length + 1}`;
    $("sound-in").textContent = `Sound unlocks in ${rules.SOUND_AFTER - misses()}`;
    $("sound-in").hidden = $("sound-bar").hidden = canUnmute();
    [...$("sound-bar").children].forEach((part, i) => part.classList.toggle("done", i < misses()));
  }

  // Everything off the board: the guess count, the clues, the sound, the answer once solved.
  function renderSide() {
    renderCount();
    $("form").hidden = over();
    $("result").hidden = !over();
    showFf(!over() && misses() >= FF_AFTER);
    video?.setAccess(videoAccess());
    // Something new goes on screen right away. Otherwise the clue being looked at stays.
    if (unlocked().length !== opened) {
      opened = unlocked().length;
      showClue(unlocked().at(-1));
    } else {
      renderClues();
    }
    if (over()) renderResult();
  }

  function renderResult() {
    const n = game.guesses.length;
    $("verdict").textContent = gaveUp() ? "You gave up. It was"
      : n === 1 ? "One Tap. It was" : `Solved in ${n}. It was`;
    $("answer").textContent = answer.name;
    $("summary").textContent = puzzle.summary;

    const { youtube, credit } = puzzle.clip;
    $("credit").replaceChildren(...(credit ? ["Clip by ", youtube
      ? el("a", { href: `https://www.youtube.com/watch?v=${youtube}`, target: "_blank", rel: "noopener", textContent: credit })
      : credit] : []));
  }

  // Every rank's icon in a line, with this puzzle's big. If that one doesn't load, its name shows instead.
  // The site numbers the icons by division, from 3 for Iron 1 to 27 for Radiant. These are the third
  // divisions, which have the clearest outline.
  const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
  const rankIcon = i => `${RANK_ICONS}/${Math.min(3 * i + 5, 27)}/largeicon.png`;
  const placementIcon = RANK_ICONS + "/0/largeicon.png";

  async function celebrateWin() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dialog = $("reward");
    // Special celebrations follow the clip even if its release date changes.
    let portrait;
    if (puzzle.id === 151) { // stax kissing his mouse
      portrait = el("img", { src: "icons/confetti-151.png" });
      try { await portrait.decode(); } catch { return; }
      if (!dialog.open) return;
    } else if (puzzle.id === 131) { // mada's Corrode ace
      portrait = $("reward-face").querySelector("img");
      if (!portrait) return;
      portrait.loading = "eager";
      try { await portrait.decode(); } catch { return; }
      if (!dialog.open || !dialog.contains(portrait)) return;
    }
    const icons = portrait ? [portrait] : [...$("reward-ranks").children];
    const aspect = portrait ? portrait.naturalHeight / portrait.naturalWidth : 1;
    // Unrated puzzles have no difficulty row to draw from.
    if (!icons.length) {
      window.VCTDifficulty.MODEL.levels.forEach((_, i) => icons.push(el("img", { src: rankIcon(i) })));
    }
    const layer = el("canvas", { className: "rank-confetti" });
    layer.setAttribute("aria-hidden", "true");
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    const w = innerWidth, h = innerHeight, scale = Math.min(devicePixelRatio, 2);
    layer.width = w * scale;
    layer.height = h * scale;
    ctx.scale(scale, scale);
    dialog.append(layer);

    const random = (low, high) => low + Math.random() * (high - low);
    // Double the original desktop sizes at 1272px, scaling by the shorter edge.
    const iconScale = Math.max(0.55, Math.min(1.25, Math.sqrt(Math.min(w, h) / 1272)));
    const pieces = Array.from({ length: w < 600 ? 36 : 72 }, (_, i) => ({
      icon: icons[i % icons.length], side: i % 2 ? 1 : -1,
      delay: random(0, 0.36), size: random(36, 88) * iconScale,
      originY: random(0.12, 0.88), travel: random(0.15, 0.72),
      rise: random(0.05, 0.65), gravity: random(0.62, 1.05),
      spin: random(-4, 4), phase: random(0, Math.PI * 2),
    }));
    let start;
    function draw(now) {
      start ??= now;
      const elapsed = (now - start) / 1000;
      if (!dialog.open || elapsed > 3) return layer.remove();
      ctx.clearRect(0, 0, w, h);
      for (const p of pieces) {
        const t = elapsed - p.delay;
        if (t < 0 || !p.icon.naturalWidth) continue;
        // A ballistic arc with horizontal drag and a flutter as the badge falls.
        const y = h * (p.originY - p.rise * t + 0.5 * p.gravity * t * t);
        if (y > h + p.size) continue;
        const x = w / 2 + p.side * (w / 2 + p.size / 2 - w * p.travel * (1 - Math.exp(-1.65 * t)));
        ctx.save();
        ctx.translate(x + 12 * Math.sin(6 * t + p.phase), y);
        ctx.rotate(p.spin * t + p.phase);
        ctx.scale(1, 0.68 + 0.32 * Math.cos(7 * t + p.phase));
        ctx.globalAlpha = Math.max(0, Math.min(1, (2.9 - elapsed) * 2));
        ctx.drawImage(p.icon, -p.size / 2, -p.size * aspect / 2, p.size, p.size * aspect);
        ctx.restore();
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  /* ---------- Difficulty: players' results, and our prediction ---------- */

  // Each finished game is sent once, with a random id this browser keeps so a game counts once.
  const playerId = () => {
    let id = load("guess-the-pro:player", "");
    if (!/^[a-z0-9]{16,40}$/.test(id)) {
      id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
      save("guess-the-pro:player", id);
    }
    return id;
  };
  // How these standings name this browser, without giving away its id. Matches tagOf() in analytics.mjs.
  async function playerTag(salt = "") {
    try {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + playerId())));
      return [...hash.subarray(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
    } catch { return ""; } // Only secure pages can hash.
  }
  // The first guess or skip counts as a play, once, so we can see how many people don't finish.
  function sendStart() {
    const sent = `guess-the-pro:started:${puzzle.id}`;
    if (!game.guesses.length || over() || load(sent, false)) return; // a finished game's result counts as a play too
    fetch("/api/start", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ puzzle: puzzle.id, player: playerId() }),
    }).then(response => { if (response.ok) save(sent, true); }).catch(() => { /* offline: the next guess tries again */ });
  }
  // Pressing Share Result counts once per puzzle, so we can see how many people share.
  function sendShare() {
    const sent = `guess-the-pro:shared:${puzzle.id}`;
    if (load(sent, false)) return;
    fetch("/api/share", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ puzzle: puzzle.id, player: playerId() }),
    }).then(response => { if (response.ok) save(sent, true); }).catch(() => { /* offline: the next press tries again */ });
  }
  // The link in a shared result has ?s, so we can see whether sharing brings people here. Each browser counts
  // once. The ?s then leaves the address bar, so that it isn't in links copied from there.
  function sendArrival() {
    if (!new URLSearchParams(location.search).has("s")) return;
    history.replaceState(null, "", location.pathname + location.hash);
    const sent = "guess-the-pro:arrived";
    if (load(sent, false)) return;
    fetch("/api/arrival", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ puzzle: puzzle.id, player: playerId() }),
    }).then(response => { if (response.ok) save(sent, true); }).catch(() => { /* offline: it isn't counted */ });
  }
  // Playing Wingman's bullet hell counts once per day, so we can see how many people play it.
  function sendBulletHell() {
    const sent = "guess-the-pro:bullet-hell", day = rules.dayKey();
    if (load(sent, "") === day) return;
    fetch("/api/bullet-hell", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ player: playerId() }),
    }).then(response => { if (response.ok) save(sent, day); }).catch(() => { /* offline: the next game tries again */ });
  }
  $("bullet-hell").addEventListener("bh-start", sendBulletHell);

  function sendOnce(kind, source) {
    const sent = "guess-the-pro:" + kind + ":" + source;
    if (load(sent, false)) return;
    fetch("/api/" + kind, {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ player: playerId(), source }),
    }).then(response => { if (response.ok) save(sent, true); }).catch(() => { /* retry on next use */ });
  }
  let sending = Promise.resolve();
  function sendResult() {
    const sent = `guess-the-pro:sent:${puzzle.id}`;
    if (!over() || load(sent, false)) return;
    sending = fetch("/api/result", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({
        puzzle: puzzle.id, player: playerId(), guesses: game.guesses.length, solved: solved(),
        picks: [...new Set(game.guesses.filter(Boolean).map(guess => guess.key))],
      }),
    }).then(response => {
      if (response.ok) save(sent, true);
      else if (response.status === 429) setTimeout(sendResult, 65000); // too many from this connection in a minute
    }).catch(() => { /* offline: the card shows the prediction */ });
  }

  let predicted = null, liveTimer = 0;
  // How many people a puzzle's difficulty is based on stays hidden until this many have finished it.
  const SHOW_PLAYER_COUNT_FROM = 100;

  // How many finished games guessed each pro, under their name in the guesses. Shown at any count.
  let pickCounts = null;
  function showPickCount(row) {
    const count = row.querySelector(".who-count");
    if (!count) return;
    const n = pickCounts?.[row.dataset.pro] ?? 0;
    count.textContent = pickCounts ? n.toLocaleString() : "";
    if (pickCounts) count.append(el("span", { className: "sr", textContent: n === 1 ? " guess" : " guesses" }));
  }
  function showPickCounts(results) {
    pickCounts = results?.picks ?? null;
    for (const row of $("guesses").children) showPickCount(row);
    if ($("reward").open) showRewardPicks();
  }

  function showRewardPicks() {
    const answerCount = $("reward-count");
    answerCount.hidden = !pickCounts;
    if (pickCounts) {
      const n = pickCounts[solution.key] ?? 0;
      answerCount.textContent = n.toLocaleString();
      answerCount.title = `${n.toLocaleString()} ${n === 1 ? "player" : "players"} guessed ${answer.name}`;
      answerCount.append(el("span", { className: "sr", textContent: n === 1 ? " player guessed correctly" : " players guessed correctly" }));
    }
    const box = $("reward-picks");
    const top = rules.otherPicks(players, solution, pickCounts);
    box.hidden = !top.length;
    // Keep loaded portraits in place during the live refresh.
    top.forEach((p, i) => {
      const count = pickCounts[p.key];
      let card = box.children[i];
      if (card?.dataset.pro !== p.key) {
        const face = el("div", { className: "face" });
        showFace(face, p.photo);
        card = el("div", { className: "other-pick" }, face,
          el("div", { className: "pick-caption" },
            el("strong", { textContent: p.name }), el("span", { className: "pick-count" })));
        card.dataset.pro = p.key;
        if (box.children[i]) box.children[i].replaceWith(card);
        else box.append(card);
      }
      card.querySelector(".pick-count").textContent = count.toLocaleString();
      card.title = `${p.name} · ${count.toLocaleString()} ${count === 1 ? "guess" : "guesses"}`;
      card.setAttribute("role", "img");
      card.setAttribute("aria-label", card.title);
    });
    while (box.children.length > top.length) box.lastElementChild.remove();
    fitRewardText();
  }

  function fitRewardText() {
    if (!$("reward").open) return;
    for (const name of document.querySelectorAll("#reward-title, #reward-name, #reward-picks strong")) {
      name.style.fontSize = "";
      name.classList.remove("wrap-name");
      const width = name.clientWidth;
      if (width && name.scrollWidth > width) {
        const size = parseFloat(getComputedStyle(name).fontSize);
        const minimum = name.id === "reward-title" ? 0 : name.id === "reward-name" ? 14 : 10;
        const fitted = Math.floor(size * (width - 1) / name.scrollWidth);
        name.style.fontSize = Math.max(minimum, fitted) + "px";
        if (fitted < minimum) name.classList.add("wrap-name");
      }
    }
  }
  new ResizeObserver(fitRewardText).observe($("reward"));
  document.fonts.addEventListener("loadingdone", fitRewardText);
  function rankRow() {
    const row = $("reward-ranks");
    if (!row.children.length) {
      row.append(...window.VCTDifficulty.MODEL.levels.map(({ label }, i) => {
        const icon = el("img", { alt: "", title: label, src: rankIcon(i) });
        icon.addEventListener("error", () => icon.remove());
        return icon;
      }));
    }
    return row;
  }
  // level counts from 1 (Iron); null shows no rank.
  function showCardRank(level) {
    for (const icon of rankRow().children) {
      const on = icon.title === window.VCTDifficulty.MODEL.levels[level - 1]?.label;
      icon.classList.toggle("on", on);
      icon.alt = on ? icon.title : "";
    }
    $("reward-ranks").hidden = !level;
  }

  // A rank picked by hand in the schedule, like prediction: "Gold". null if none, or not a rank's name.
  function pickedRank(label) {
    if (!label) return null;
    const levels = window.VCTDifficulty?.MODEL.levels ?? [];
    const i = levels.findIndex(l => l.label.toLowerCase() === String(label).trim().toLowerCase());
    if (i < 0) { console.warn(`prediction: "${label}" isn't a rank in difficulty.js`); return null; }
    return { level: i + 1, label: levels[i].label };
  }

  function showPrediction(rating) {
    predicted = rating?.level ? rating : null;
    const iconShown = $("guess-icon");
    iconShown.hidden = !predicted;
    if (predicted) iconShown.src = rankIcon(predicted.level - 1);
    $("guess-name").textContent = predicted ? predicted.label : "Not rated yet";
    $("guess-why").textContent = puzzle.date === "2027-01-20" ? "this is my favorite clip :)"
      : predicted?.label === "Radiant" ? "I saw this in a dacoit video once" : "";
  }

  const liveRanks = new Map();
  function liveDifficulty(id, results) {
    const live = window.VCTDifficulty.fromResults(results);
    if (live) liveRanks.set(String(id), live);
    return live;
  }

  // results is null when they couldn't be loaded (offline, or the local preview).
  function showResults(results) {
    if (results) showPickCounts(results);
    const live = liveDifficulty(puzzle.id, results);
    const level = $("reward-level"), stats = $("reward-stats"), verdict = $("guess-verdict");
    const n = results?.players ?? 0;
    const note = puzzle.date === "2027-01-01" ? "happy new year!" : null; // shows whatever the results are
    level.classList.toggle("live", Boolean(live));
    level.classList.toggle("waiting", Boolean(results && !live));
    const showCount = n >= SHOW_PLAYER_COUNT_FROM;
    stats.hidden = !results || (!live && !showCount);
    if (live) {
      showCardRank(live.level);
      level.textContent = showCount ? `${live.label} · ${n.toLocaleString()} players` : live.label;
      stats.textContent = `${live.average.toLocaleString()} guesses on average · ${Math.round(100 * live.solvedShare)}% solved it`;
      const off = predicted ? Math.abs(predicted.level - live.level) : null;
      verdict.textContent = note ?? (off === 0 ? "BANG!!!" : off >= 2 ? "lol" : "");
      return;
    }
    showCardRank(predicted?.level ?? null);
    level.textContent = !predicted ? "Not rated yet" : results ? "Our predicted difficulty until enough players finish" : "Our predicted difficulty";
    stats.textContent = `${n.toLocaleString()} ${n === 1 ? "player has" : "players have"} finished so far`;
    verdict.textContent = note ?? (results ? "We'll compare once enough players have finished." : "");
  }

  // While the card is open, check for new results every 10 seconds.
  async function followResults() {
    clearTimeout(liveTimer);
    if (!$("reward").open) return;
    if (!document.hidden) {
      await sending;
      try {
        const response = await fetch(`/api/difficulty/${puzzle.id}`);
        if (!response.ok) throw new Error(response.status);
        showResults(await response.json());
      } catch {
        // Offline, or the local preview: keep what the card shows.
      }
    }
    if ($("reward").open) liveTimer = setTimeout(followResults, 10000);
  }
  $("reward").addEventListener("close", () => clearTimeout(liveTimer));
  // Clicking the big rank sets off the confetti again.
  $("reward-ranks").addEventListener("click", e => { if (e.target.classList?.contains("on")) celebrateWin(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) followResults(); });

  // Match the country at the time of the play, including historical roster changes.
  const flagCodes = new Map(Object.entries({
    "Algeria": "dz", "Argentina": "ar", "Armenia": "am", "Australia": "au", "Austria": "at",
    "Azerbaijan": "az", "Belarus": "by", "Belgium": "be", "Bosnia and Herzegovina": "ba",
    "Brazil": "br", "Bulgaria": "bg", "Cambodia": "kh", "Canada": "ca", "Chile": "cl",
    "China": "cn", "Colombia": "co", "Croatia": "hr", "Czechia": "cz", "Denmark": "dk",
    "Dominican Republic": "do", "Egypt": "eg", "Estonia": "ee", "Finland": "fi", "France": "fr",
    "Georgia": "ge", "Germany": "de", "Greece": "gr", "Hong Kong": "hk", "Hungary": "hu",
    "Iceland": "is", "India": "in", "Indonesia": "id", "Ireland": "ie", "Israel": "il",
    "Italy": "it", "Japan": "jp", "Jordan": "jo", "Kazakhstan": "kz", "Kuwait": "kw",
    "Latvia": "lv", "Lebanon": "lb", "Lithuania": "lt", "Macau": "mo", "Malaysia": "my",
    "Mexico": "mx", "Mongolia": "mn", "Morocco": "ma", "Netherlands": "nl", "New Zealand": "nz",
    "North Macedonia": "mk", "Norway": "no", "Pakistan": "pk", "Peru": "pe", "Philippines": "ph",
    "Poland": "pl", "Portugal": "pt", "Romania": "ro", "Russia": "ru", "Saudi Arabia": "sa",
    "Serbia": "rs", "Singapore": "sg", "Slovakia": "sk", "Slovenia": "si", "South Africa": "za",
    "South Korea": "kr", "Spain": "es", "Sweden": "se", "Switzerland": "ch", "Taiwan": "tw",
    "Thailand": "th", "Tunisia": "tn", "Turkey": "tr", "Ukraine": "ua",
    "United Arab Emirates": "ae", "United Kingdom": "gb", "United States": "us", "Uruguay": "uy",
    "Uzbekistan": "uz", "Venezuela": "ve", "Vietnam": "vn",
  }));

  function showRewardDetails(country, role) {
    const details = $("reward-details");
    details.textContent = [country, role].filter(Boolean).join(" · ");
    prependFlag(details, country);
  }

  function prependFlag(container, country) {
    const code = flagCodes.get(country);
    if (!code) return;
    // VLR rejects flag requests carrying an external site's referrer.
    const flag = el("img", { alt: "", referrerPolicy: "no-referrer" });
    flag.addEventListener("error", () => flag.remove());
    flag.src = `https://www.vlr.gg/img/icons/flags/32/${code}.png`;
    container.prepend(flag);
  }

  // The player card. Team, country and role are from the time of the play.
  function careerSaves() {
    return new Map(released.map(p => [p, p === puzzle ? game : readGame(p)]));
  }

  function showRewardProgress() {
    const saves = careerSaves();
    const played = rules.rankedSaves(saves).size;
    const remaining = rules.PLACEMENTS - played;
    $("reward-progress").hidden = remaining <= 0;
    if (remaining > 0) {
      $("reward-diamonds").replaceChildren(...Array.from({ length: rules.PLACEMENTS },
        (_, i) => el("span", { className: i < played ? "complete" : "" })));
      say(`Complete ${remaining} more ${remaining === 1 ? "puzzle" : "puzzles"} to reveal your rank`, "reward-remaining");
    } else if (!load(RANK_KEY, {}).level) renderStats(); // the header gets the rank this game revealed
    const next = rules.nextArchive(saves, today);
    $("reward-another").hidden = !next;
    if (next) {
      const link = puzzleLink(next, $("reward"));
      link.className = "pill";
      link.textContent = "Play another puzzle";
      link.addEventListener("click", () => sendOnce("play-another", "clicked"));
      $("reward-another").replaceChildren(link);
    }
  }

  function openReward() {
    if (!over()) return;
    const n = game.guesses.length;
    const stats = puzzle.stats || [];
    // A puzzle without an id is matched by name, so leave the id out if players share that name.
    const named = players.filter(p => rules.names(p).includes(rules.normalize(answer.name)));
    const id = answer.id ?? (named.length === 1 ? solution.key.split("vlr:")[1] : undefined);
    $("reward-title").textContent = gaveUp() ? "Gave up" : n === 1 ? "One Tap"
      : n >= 5 ? `Spray Down: Solved in ${n}` : `Solved in ${n}`;
    $("reward-verdict").classList.toggle("gave-up", gaveUp());
    showFace($("reward-face"), solution.photo);
    $("reward-name").textContent = answer.name;
    $("reward-team").textContent = answer.team;
    showRewardDetails(answer.country, answer.role);
    $("reward-form").hidden = !stats.length;
    $("reward-event").textContent = puzzle.event;
    $("reward-profile").href = "https://www.vlr.gg" + (id ? "/player/" + id : "");
    showNumbers("reward-numbers", stats);
    showPrediction(pickedRank(puzzle.prediction));
    showResults(null);
    showRewardProgress();
    say("", "reward-note");
    $("reward").showModal();
    if (!$("reward-another").hidden) sendOnce("play-another", "shown");
    showRewardPicks();
    updateClock();
    followResults();
  }

  const art = (kind, id, file) => `https://media.valorant-api.com/${kind}/${id}/${file}.png`;

  // Only load totals for finished rows as they come into view.
  const historyRanks = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      historyRanks.unobserve(target);
      refreshHistoryRank(target);
    }
  });

  async function refreshHistoryRank(icon) {
    const id = icon.dataset.puzzle;
    await sending;
    if (!icon.isConnected) return;
    try {
      const response = await fetch(`/api/difficulty/${id}`);
      if (!response.ok) return;
      const live = liveDifficulty(id, await response.json());
      if (!live) return;
      icon.alt = icon.title = live.label;
      icon.src = rankIcon(live.level - 1);
    } catch { /* Keep the last known rank or prediction when offline. */ }
  }

  function careerRow(p, saved, byKey) {
    const { status, archive, completed, count } = rules.careerResult(saved);
    const link = puzzleLink(p, $("history"));
    link.className = "career-row";
    const face = el("span", { className: "face" });
    const agent = p.agent?.toLowerCase().replace(/[^a-z0-9]/g, "");
    const player = completed && (byKey.get("vlr:" + p.player.id) ?? p.player);
    const rank = completed && (liveRanks.get(String(p.id)) ?? pickedRank(p.prediction));
    showFace(face, completed ? player.photo : agent && `https://www.vlr.gg/img/vlr/game/agents/${agent}.png`);
    face.title = completed ? player.name : p.agent || "";
    const agentId = window.INTEL?.agents?.[p.agent];
    if (!completed && agentId) {
      face.firstChild?.addEventListener("error", () => showFace(face, art("agents", agentId, "displayicon")), { once: true });
    }
    const label = completed ? rank?.label || "Unrated" : "Placement";
    const icon = el("img", { className: "career-rank", alt: label, title: label, loading: "lazy",
      src: rank?.level ? rankIcon(rank.level - 1) : placementIcon });
    if (completed) {
      icon.dataset.puzzle = p.id;
      historyRanks.observe(icon);
    }
    const meta = el("span", { className: "career-meta" },
      el("strong", { textContent: "#" + p.number }),
      el("time", { dateTime: p.date, title: formatDate(p.date),
        textContent: formatDate(p.date, p.date.slice(0, 4) !== today.slice(0, 4)) }));
    const result = el("span", { className: "career-result" }, el("strong", { textContent: status }));
    if (completed || count) {
      const guesses = `${count} ${count === 1 ? "Guess" : "Guesses"}`;
      result.append(el("span", { textContent: status === "Defeat" ? guesses + " · FF" : guesses }));
    }
    link.append(face, icon, meta, result);
    const map = window.INTEL?.maps?.[p.map];
    if (map) link.append(el("img", { className: "career-map", loading: "lazy", alt: "", src: art("maps", map, "splash") }));
    if (archive) link.append(el("small", { textContent: "Archive" }));
    const row = el("li", {}, link);
    row.dataset.status = status;
    return row;
  }

  function filterHistory() {
    const filter = $("career-filter").value;
    const list = $("career-list");
    let shown = 0;
    for (const item of list.children) {
      item.hidden = filter !== "All" && item.dataset.status !== filter;
      if (!item.hidden) shown++;
    }
    $("career-empty").hidden = shown > 0;
    list.scrollTop = 0;
  }
  $("career-filter").addEventListener("change", filterHistory);

  // The account screen and the career window both show the rank and its explanation.
  const RANKED = ["career", "history"];
  const sayRank = (text, part) => { for (const place of RANKED) say(text, `${place}-${part}`); };
  function showRank(text, level = 0, top = "") {
    sayRank(text, "tier");
    sayRank(top, "top");
    for (const place of RANKED) {
      $(`${place}-tier`).dataset.level = level;
      $(`${place}-emblem`).src = level ? rankIcon(level - 1) : placementIcon;
    }
  }

  // A dot by the title marks someone left out of the standings. A ban from Radiant doesn't show it.
  const markOut = out => { for (const id of ["stats-title", "history-title"]) $(id).classList.toggle("out", out); };

  $("history-tip").append($("career-tip").firstElementChild.cloneNode(true));
  for (const rankTip of document.querySelectorAll(".rank-tip")) {
    const rankHelp = rankTip.previousElementSibling, dialog = rankTip.closest("dialog");
    rankHelp.addEventListener("pointerenter", e => {
      if (e.pointerType === "mouse") rankTip.hidden = false;
    });
    rankHelp.parentElement.addEventListener("pointerleave", () => {
      if (document.activeElement !== rankHelp) rankTip.hidden = true;
    });
    rankHelp.addEventListener("focus", () => { rankTip.hidden = false; });
    rankHelp.addEventListener("click", () => { rankHelp.focus(); rankTip.hidden = false; });
    rankHelp.addEventListener("blur", () => { rankTip.hidden = true; });
    dialog.addEventListener("keydown", e => {
      if (e.key === "Escape" && !rankTip.hidden) {
        e.preventDefault();
        rankTip.hidden = true;
      }
    });
    dialog.addEventListener("close", () => { rankTip.hidden = true; });
  }
  $("history").addEventListener("close", () => historyRanks.disconnect());

  // The header shows the last rank Career worked out, so that a page load rarely has to ask for it.
  const RANK_KEY = "guess-the-pro:rank", RANK_AGE = 15 * 60_000; // the server works ranks out again this often
  function showMe({ text = "Unranked", level = 0, top = "" } = {}) {
    say(top, "me-top");
    for (const rank of ["me-rank", "home-me-rank", "mobile-me-rank", "news-rank"]) {
      say(text, rank);
      $(rank).dataset.level = level;
    }
    for (const emblem of document.querySelectorAll(".me-emblem")) emblem.src = level ? rankIcon(level - 1) : placementIcon;
  }
  function keepRank(text, level, top = "") {
    showMe({ text, level, top });
    // Unranked can end with the next game, so it never counts as fresh.
    save(RANK_KEY, { text, level, top, at: level ? Date.now() : 0 });
  }

  // Gives up after a while, so that nothing keeps loading for ever on a bad connection. signal can stop it sooner.
  const PATIENCE = 15_000;
  function fetchSoon(path, { signal, ...options } = {}) {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), PATIENCE);
    if (signal?.aborted) stop.abort();
    signal?.addEventListener("abort", () => stop.abort(), { once: true });
    return fetch(path, { ...options, signal: stop.signal });
  }

  async function careerStandings(saves, signal) {
    let standings;
    try {
      const response = await fetchSoon("/api/career", { signal });
      if (response.ok) standings = await response.json();
    } catch { /* The preview or an offline game may have no standings. */ }
    if (signal.aborted) return;
    const key = "guess-the-pro:career-means-v2";
    const cached = load(key, {});
    const means = { ...standings?.means };
    let provisional = !standings;
    for (const [p, saved] of saves) {
      // A solve takes at least one guess, so a loss in six turns or fewer always scores +5.
      if (rules.careerOutcome(saved) === "lost" && (saved.guesses?.length ?? 0) <= 6) continue;
      if (!Number.isFinite(means[p.id])) {
        provisional = true;
        means[p.id] = cached[p.id];
        if (p.id === puzzle.id) {
          try {
            const response = await fetchSoon(`/api/difficulty/${p.id}`, { signal });
            if (response.ok) {
              const { guesses, solved } = await response.json();
              if (solved > 0) means[p.id] = guesses / solved;
            }
          } catch { /* Keep the cached mean. Defeats need no mean. */ }
        }
      }
      if (Number.isFinite(means[p.id])) cached[p.id] = means[p.id];
    }
    if (!signal.aborted) save(key, cached);
    return { means, standings, provisional };
  }

  // This browser's ban from Radiant, once the server tells it: its ID, and "sent" or "kept" after an appeal. Asked once per page.
  let banAnswer;
  const askBan = () => banAnswer ??= fetchSoon("/api/ban", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ player: playerId() }),
  }).then(async response => {
    const answer = response.ok ? await response.json() : {};
    return answer.ban ? answer : null;
  }).catch(() => null); // offline, or the local preview

  let careerRequest;
  function showPlacements(played) {
    const remaining = rules.PLACEMENTS - played;
    for (const place of RANKED) $(`${place}-progress`).hidden = remaining <= 0;
    if (remaining > 0) {
      showRank("Unranked");
      keepRank("Unranked", 0);
      sayRank(`Play ${remaining} more ${remaining === 1 ? "game" : "games"} to reveal your rank`, "progress");
    } else showRank("Ranking…");
  }

  async function showCareerRank(allSaves, scores) {
    careerRequest?.abort();
    markOut(false);
    const saves = rules.rankedSaves(allSaves);
    showPlacements(saves.size);
    if (!saves.size) return;
    const request = new AbortController();
    careerRequest = request;
    try {
      await Promise.race([sending, new Promise(done => setTimeout(done, PATIENCE))]);
      if (request.signal.aborted) return;
      const [data, banned] = await Promise.all([careerStandings(saves, request.signal), askBan()]);
      if (request.signal.aborted) return;
      const { means, standings, provisional } = data;
      const tag = await playerTag(standings?.salt);
      if (request.signal.aborted) return;
      markOut(!!standings?.out?.includes(tag));
      const rank = standings && rules.careerRank(saves, { ...standings, banned: !!banned }, tag);
      const summary = provisional ? rules.careerRank(saves, { means, groups: [] }) : rank;
      if (summary) {
        const score = summary.score.toLocaleString(undefined, {
          signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2,
        });
        for (const tile of scores) tile.textContent = score;
      }
      if (saves.size < rules.PLACEMENTS) return;
      if (!rank?.level) {
        showRank(standings ? "Rank pending" : "Rank unavailable");
        return;
      }
      const tier = window.VCTDifficulty.MODEL.levels[rank.level - 1].label;
      const place = rank.placement ? `${tier} #${rank.placement}` : tier;
      // Beating 39.2% of players is the top 61%. It rounds up, and only shows a decimal inside the top 1%.
      const above = 100 - rank.percent;
      const top = `Top ${above > 1 ? Math.ceil(above) : Math.max(0.1, Math.ceil(above * 10) / 10)}%`;
      showRank(place, rank.level, top);
      keepRank(place, rank.level, top);
    } catch {
      if (saves.size >= rules.PLACEMENTS && !request.signal.aborted) showRank("Rank unavailable");
    }
  }

  function renderStats() {
    const saves = careerSaves();
    const s = rules.stats(released, today, p => saves.get(p));
    const scores = ["numbers", "history-numbers"].map(id => {
      showNumbers(id, [["Played", s.played], ["+/- vs. Average", "—"], ["Daily streak", s.streak], ["Daily puzzles", s.daily]]);
      const tile = $(id).children[1];
      tile.title = "Your guesses minus the puzzle average. Giving up scores at least +5. Lower is better.";
      return tile.querySelector("strong");
    });
    showCareerRank(saves, scores);
  }

  function renderHistory() {
    const saves = careerSaves();
    const byKey = new Map(players.map(p => [p.key, p]));
    $("career-list").replaceChildren(...released.map(p => careerRow(p, saves.get(p), byKey)));
    $("career-filter").value = "All";
    filterHistory();
  }

  /* ---------- Picking a player ---------- */

  const input = $("player");
  const list = $("options");
  let options = [];
  let active = -1;
  let picked = null;

  function find(text) {
    const used = new Set(game.guesses.filter(Boolean).map(p => p.key));
    return rules.searchPlayers(guessable, text, window.TEAM_TAGS, used);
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
    const matches = picked ? [picked] : guessable.filter((p) => rules.names(p).includes(typed));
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
  // By Guess 7 there is nothing left for a skip to unlock, so Skip turns into /ff?, which opens the vote.
  function showFf(show) {
    $("skip").classList.toggle("ff", show);
    $("skip").textContent = show ? "/ff?" : "Skip";
    if (show) $("skip").setAttribute("aria-label", "/ff? Vote to surrender");
    else $("skip").removeAttribute("aria-label");
    if (over()) showSurrender(false);
  }
  // The surrender vote. You're the only vote, so Yes passes it.
  function showSurrender(show) {
    const box = $("surrender");
    if (show === !box.hidden && !box.classList.contains("leaving")) return;
    box.classList.remove("leaving", "voted");
    box.hidden = !show;
    box.classList.toggle("counting", show);
  }
  function declineSurrender() {
    const box = $("surrender");
    if (box.hidden || box.classList.contains("leaving")) return;
    if (box.contains(document.activeElement)) $("skip").focus();
    box.classList.remove("counting");
    box.classList.add("leaving");
    const done = () => { if (box.classList.contains("leaving")) { box.hidden = true; box.classList.remove("leaving"); } };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) done();
    else setTimeout(done, 300);
  }
  $("surrender-no").addEventListener("click", declineSurrender);
  $("surrender").addEventListener("animationend", e => {
    if (e.animationName === "vote-time") declineSurrender();
  });
  $("surrender-yes").addEventListener("click", () => {
    const box = $("surrender");
    if (over() || box.classList.contains("leaving") || box.classList.contains("voted")) return;
    box.classList.add("voted");
    // A beat to see your vote land, then the answer.
    setTimeout(() => {
      const saved = openGame();
      if (saved.finished) game = saved;
      else game = rules.giveUp(game, isDaily && rules.dayKey() === today);
      saveGame();
      sendResult();
      render();
      say("");
      $("answer").focus();
      $("reward").addEventListener("close", () => revealClip(true), { once: true });
      openReward();
    }, 450);
  });

  $("skip").addEventListener("click", () => {
    if ($("skip").classList.contains("ff")) {
      showSurrender(true);
      $("surrender-no").focus(); // brings the vote into view, on the safe answer
      return;
    }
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
  const unlocked = () => rules.clues(available, misses(), over());
  let opened = 0; // how many are unlocked on the page
  let clue; // the one on screen
  let video; // made once the clip is unlocked, so that it can't load before then
  let namesShown = false;

  // Sign-in returns through the provider callback and can reload again after syncing games.
  const returningFromAccount = new URLSearchParams(location.search).has("account") || history.state?.accountSync === puzzle.id;
  if (history.state?.accountSync != null) {
    if (returningFromAccount) $("player").value = history.state.typed ?? "";
    history.replaceState(null, "");
  }
  let stopIntel = () => {};
  function startIntel(resuming = false) {
    stopIntel();
    if (clue !== "intel" || game.guesses.length || over() || !window.INTEL?.agents?.[puzzle.agent]) return;
    const seenKey = gameKey(puzzle) + ":reveal";
    try {
      if (resuming && sessionStorage.getItem(seenKey)) return;
    } catch { /* Storage may be unavailable. */ }
    const stage = $("intel");
    stopIntel = window.spinIntel(stage, Object.keys(window.INTEL.agents), puzzle.agent);
    if (stage.classList.contains("spinning")) {
      try { sessionStorage.setItem(seenKey, "1"); } catch { /* Storage may be unavailable. */ }
    }
  }

  function drawIntel() {
    const { agents = {}, maps = {} } = window.INTEL || {};
    const { agent, map, event } = puzzle;
    const clue = window.INTEL?.eventClue(event) ?? { name: event };
    const line = (className, textContent) => textContent ? [el("p", { className, textContent })] : [];
    // Anything that has no picture, or whose picture doesn't load, is written out or left out.
    const picture = (className, src, alt, instead = []) => {
      if (!src) return instead;
      const img = el("img", { className, src, alt });
      img.addEventListener("error", () => img.replaceWith(...instead));
      return [img];
    };
    const eventLogo = ({ logo, darkLogo, wideLogo, alt = "" }) =>
      picture(`intel-logo${darkLogo ? " dark" : ""}${wideLogo ? " wide" : ""}`, logo, alt);
    const logos = clue.regions
      ? [el("div", { className: "intel-regions" }, ...clue.regions.flatMap(eventLogo))]
      : eventLogo(clue);
    $("intel").replaceChildren(
      ...picture("intel-map", maps[map] && art("maps", maps[map], "splash"), ""),
      ...picture("intel-agent", agents[agent] && art("agents", agents[agent], "fullportrait"), agent, line("intel-agent intel-name", agent)),
      el("div", { className: "intel-text" },
        ...line("intel-name", map),
        ...logos,
        ...line("intel-event", clue.name), ...line("", clue.place), ...line("intel-coordinates", clue.coordinates)));
  }

  function showClue(name) {
    if (name !== "video") video?.pause();
    clue = name;
    for (const id of Object.keys(CLUES)) $(id).hidden = id !== name;
    if (name === "video" && !video) {
      video = window.createPlayer($("video"), {
        clip: puzzle.clip, ...videoAccess(),
        transition: REVEAL,
      });
    }
    renderClues();
  }

  // Every reveal plays Clove's animation, or Fade's during her look. cover is the second at which it
  // hides the whole picture, when the clip underneath is swapped. pace is how fast it plays from each
  // second on: Clove's throw and burst are slowed down so that the start and the end last longer.
  const REVEAL = nightfall
    ? { file: "reveals/fade.mp4", cover: 2.42 }
    : { file: "reveals/clove.mp4", cover: 1.37, pace: [[0, 0.6], [0.45, 1], [1.1, 0.5]] };

  // Once the answer is out, the clip switches to the one with the names showing. Right after the
  // game it also comes into view and plays from the start.
  function revealClip(replay) {
    if (!over()) return;
    showClue("video");
    if (!video?.canReveal) return;
    namesShown = true;
    video.showNames(true, replay);
    renderClues();
    if (replay) scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderClues() {
    for (const button of $("clues").children) {
      button.disabled = !unlocked().includes(button.dataset.clue);
      button.setAttribute("aria-pressed", String(button.dataset.clue === clue));
    }
    const next = available[unlocked().length];
    $("names").hidden = !over() || !video?.canReveal;
    $("names").textContent = namesShown ? "Hide names" : "Show names";
    $("hint").textContent = clue !== "video"
      ? next === "video" ? "A wrong guess or a skip unlocks the clip." : ""
      : canUnmute()
        ? over() ? "You can now watch with sound." : "You can unmute the clip. Commentary may give away the answer."
        : ""; // the bar over the guess box counts down to the sound
    $("hint").hidden = !$("hint").textContent;
  }

  if (available.includes("intel")) drawIntel();
  if (puzzle.still) {
    $("frame").append(el("img", { src: puzzle.still, alt: "The first frame of the clip, with the names covered" }));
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
    if (!over() || !video?.canReveal) return;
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
      ? [] : [location.origin + location.pathname + "?s#" + puzzle.number];
    const title = `VCTdle #${puzzle.number}` + (solved() && n === 1 ? " - One Tap" : "");
    return [title, ...rows, ...link].join("\n");
  }

  async function share(where) {
    if (!over()) return;
    sendShare();
    const text = shareText();
    try {
      await navigator.clipboard.writeText(text);
      say("Copied!", where);
    } catch {
      say(text, where); // copying is blocked, so show it to copy by hand
    }
  }
  $("share").addEventListener("click", () => share("note"));
  $("reward-share").addEventListener("click", () => share("reward-note"));

  for (const button of document.querySelectorAll("[data-opens]")) {
    button.addEventListener("click", () => {
      const from = button.closest("dialog");
      from?.close(); // one dialog at a time
      if (button.dataset.opens === "reward") return openReward();
      if (button.dataset.opens === "stats") renderStats();
      // Returning from the leaderboard keeps the existing Career filter and navigation.
      if (button.dataset.opens === "history" && from !== $("leaderboard")) {
        if (from !== $("stats")) renderStats();
        renderHistory();
        $("history").querySelector('form [data-opens="stats"]').hidden = from !== $("stats");
      }
      if (button.dataset.opens === "leaderboard") {
        $("board-back").hidden = from !== $("stats") && from !== $("history");
        $("board-back").dataset.opens = from === $("history") ? "history" : "stats";
      }
      if (button.dataset.opens === "archive") renderArchive();
      $(button.dataset.opens).showModal();
      if (button.dataset.opens === "leaderboard") showBanButton();
      if (button.dataset.careerSource) sendOnce("career-visit", button.dataset.careerSource);
    });
  }
  document.addEventListener("vct-account", () => { // from account.js, when it has something to say
    renderStats();
    $("stats").showModal();
  });
  const keptRank = load(RANK_KEY, {});
  showMe(keptRank);
  if (rules.rankedSaves(careerSaves()).size >= rules.PLACEMENTS && !(Date.now() - keptRank.at < RANK_AGE)) renderStats();
  for (const dialog of document.querySelectorAll("dialog")) {
    // A click on the dialog's own padding also targets the dialog, so check it landed outside.
    dialog.addEventListener("click", (e) => {
      const box = dialog.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
      if (e.target === dialog && !inside) dialog.close();
    });
  }
  window.addEventListener("hashchange", () => location.reload());

  // Someone banned from Radiant is told once. After that, a button on the leaderboard opens the same screen.
  const BAN_SEEN = "guess-the-pro:ban-seen"; // the ID of the ban this browser was told about
  // Only ranked browsers need to ask.
  const myBan = async () => rules.rankedSaves(careerSaves()).size < rules.PLACEMENTS ? null : askBan();
  async function showBanButton() {
    const banned = !!await myBan();
    $("board-ban").hidden = !banned;
    $("board-you").hidden = banned; // it says how to get on the leaderboard
  }
  $("board-ban").addEventListener("click", () => showBan(true));
  async function showBan(again) {
    const answer = await myBan();
    if (!answer || $("ban").open || !again && load(BAN_SEEN, "") === answer.ban) return;
    say(answer.ban, "ban-id");
    showAppeal(answer.appeal);
    $("ban").showModal();
  }
  function showAppeal(appeal) {
    say(appeal === "kept" ? "Appeal denied" : appeal ? "Appeal sent" : "Appeal ban", "ban-appeal");
    $("ban-appeal").disabled = !!appeal;
  }
  $("ban-appeal").addEventListener("click", () => { say("", "appeal-note"); $("appeal").showModal(); });
  $("appeal-cancel").addEventListener("click", () => $("appeal").close());
  $("appeal-form").addEventListener("submit", async e => {
    e.preventDefault();
    $("appeal-send").disabled = true;
    say("", "appeal-note");
    try {
      const response = await fetchSoon("/api/ban/appeal", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player: playerId(), message: $("appeal-message").value }),
      });
      const answer = await response.json();
      if (!response.ok) say(answer.error, "appeal-note");
      else {
        banAnswer = Promise.resolve(answer);
        showAppeal(answer.appeal);
        $("appeal").close();
      }
    } catch { say("Your message couldn't be sent. Try again later.", "appeal-note"); }
    $("appeal-send").disabled = false;
  });
  // The close event can come after a quick reload, so the buttons count too.
  for (const event of ["submit", "close"]) $("ban").addEventListener(event, () => save(BAN_SEEN, $("ban-id").textContent));
  showBan();

  // The daily puzzle and the player card share the same Eastern midnight.
  const midnight = rules.nextMidnight(today);
  // Each digit sits on a wheel, like a combination lock. Counting down rolls the next
  // number in from above. Rows 0 and 1 repeat the digits above 0, so 0 can roll on to the
  // top digit (and bounce past it) before snapping back to the real one.
  const WHEEL_TOPS = [9, 9, 5, 9, 5, 9]; // hh:mm:ss
  // A clock of combination-lock wheels for hh:mm:ss. show() turns them to a time, rolling if asked.
  function makeClock(clock) {
    const wheels = [];
    const said = el("span", { className: "sr" });
    const face = el("span", { className: "wheels" });
    face.setAttribute("aria-hidden", "true");
    WHEEL_TOPS.forEach((top, i) => {
      if (i && i % 2 === 0) face.append(el("span", { className: "colon", textContent: ":" }));
      const reel = el("span", { className: "reel" },
        ...[top - 1, top, ...Array.from({ length: top + 1 }, (_, d) => d)].map(d => el("span", { textContent: d })));
      face.append(el("span", { className: "wheel" }, reel));
      wheels.push({ reel, top, value: null, snap: 0 });
    });
    clock.replaceChildren(said, face);
    return (text, roll) => {
      said.textContent = text;
      [...text.replaceAll(":", "")].forEach((d, i) => turn(wheels[i], Number(d), roll));
    };
  }
  const showClock = makeClock($("next-play"));

  function turn(wheel, digit, roll) {
    if (wheel.value === digit) return;
    clearTimeout(wheel.snap);
    const step = wheel.value !== null && (digit === wheel.value - 1 || (wheel.value === 0 && digit === wheel.top));
    const smooth = roll && step && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const place = (row, animate) => {
      wheel.reel.classList.toggle("rolling", animate);
      wheel.reel.style.setProperty("--row", row);
    };
    if (smooth && digit === wheel.top && wheel.value === 0) {
      place(1, true);
      wheel.snap = setTimeout(() => place(digit + 2, false), 600);
    } else {
      place(digit + 2, smooth);
    }
    wheel.value = digit;
  }

  let clockTimer, clockShown = false;
  function updateClock() {
    clearTimeout(clockTimer);
    const remaining = midnight - Date.now();
    if (remaining <= 0) {
      // Today's puzzle can have its number in the address, which would hide the new one.
      if (isDaily) history.replaceState(null, "", location.pathname);
      return location.reload();
    }
    const counting = $("reward").open && !document.hidden;
    // Roll only from one second to the next; on opening, the wheels just show the time.
    if (counting) showClock(rules.countdown(remaining).slice(-8), clockShown);
    clockShown = counting;
    clockTimer = setTimeout(updateClock, counting ? remaining % 1000 || 1000 : remaining);
  }
  $("reward").addEventListener("close", updateClock);
  window.addEventListener("pageshow", updateClock);
  document.addEventListener("visibilitychange", updateClock);
  updateClock();

  /* ---------- The spike by the question ---------- */

  (() => {
    const spike = $("spike");
    const picture = spike.querySelector("img");
    const FAST = 5; // clicks a second
    let spins = 0;
    let clicks = [];
    spike.addEventListener("click", event => {
      if (spike.classList.contains("gone")) return;
      spike.style.setProperty("--spins", ++spins);
      if (!event.detail) return; // holding Enter down isn't clicking
      clicks = [...clicks, event.timeStamp].slice(-FAST);
      if (clicks.length === FAST && clicks.at(-1) - clicks[0] <= (FAST - 1) * 1000 / FAST) flyAway();
    });
    // Clicked too fast, it comes loose and flies off the screen the way it was moving at that moment,
    // like a stone from a sling. A refresh brings it back.
    function flyAway() {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const box = spike.getBoundingClientRect();
      const angle = parseFloat(getComputedStyle(picture).rotate) || 0;
      const turn = angle * Math.PI / 180;
      // From the corner it swings around (96% 6%) to its middle: at rest, and turned as it is now
      const [restX, restY] = [-0.46 * picture.offsetWidth, 0.44 * picture.offsetHeight];
      const armX = restX * Math.cos(turn) - restY * Math.sin(turn);
      const armY = restX * Math.sin(turn) + restY * Math.cos(turn);
      // Swinging clockwise, it moves at a right angle to that
      const arm = Math.hypot(armX, armY);
      const [goX, goY] = [-armY / arm, armX / arm];
      const [fromX, fromY] = [armX - restX, armY - restY];
      const x = box.left + box.width / 2 + fromX;
      const y = box.top + box.height / 2 + fromY;
      const edge = 40; // far enough out to be out of sight
      const distance = Math.min(
        (goX > 0 ? innerWidth + edge - x : x + edge) / Math.abs(goX),
        (goY > 0 ? innerHeight + edge - y : y + edge) / Math.abs(goY),
      );
      const duration = Math.max(500, distance / 0.9);
      const flying = el("span", { className: "spike flying", ariaHidden: "true" });
      Object.assign(flying.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      flying.append(picture.cloneNode());
      document.body.append(flying);
      // The unseen button stays until the flight is over, to catch the clicks that are still coming.
      spike.classList.add("gone");
      flying.firstChild.animate({ rotate: [`${angle}deg`, `${angle + duration * 1.5}deg`] }, { duration });
      flying.animate({ translate: [`${fromX}px ${fromY}px`, `${fromX + goX * distance}px ${fromY + goY * distance}px`] },
        { duration }).onfinish = () => {
          flying.remove();
          spike.style.visibility = "hidden";
        };
    }
  })();

  /* ---------- Start ---------- */

  render();
  revealClip(false);
  showHome();
  sendArrival();
  sendStart(); // in case these didn't get through last time
  sendResult();
  // The counts under the guesses, once. While the player card is open they update with it.
  fetch(`/api/difficulty/${puzzle.id}`).then(r => r.ok ? r.json() : null).then(showPickCounts).catch(() => {});
})();
