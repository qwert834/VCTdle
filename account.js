// Optional accounts: signing in, keeping this browser's games the same as the account's, and the leaderboard.
// game.js works without this file. It only says when a game was saved, with a "vct-saved" event.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
  const rules = window.VCTRules;
  const MINE = "guess-the-pro:";
  const OWNER = MINE + "account"; // the account this browser's games belong to
  const GUEST = MINE + "guest"; // games someone chose to keep out of the account, until it signs out
  const KEPT = MINE + "kept:"; // and an account's id: its games, for when it signs in here again
  const SWITCHED = MINE + "switched"; // when an account last signed in, signed out or was deleted in this browser
  const PLAYER = MINE + "player";
  // What belongs to whoever is playing. Settings such as the theme and volume stay with the browser.
  const PERSONAL = /^guess-the-pro:(daily:|started:|sent:|shared:|player$|rank$|career-means)/;
  const LABELS = { discord: "Discord", google: "Google" };

  const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (key, value) => {
    const text = JSON.stringify(value);
    try { localStorage.setItem(key, text); return localStorage.getItem(key) === text; } catch { return false; }
  };
  const say = (text, where = "account-note", good = false) => {
    $(where).textContent = text;
    $(where).classList.toggle("good", good);
  };

  const { released, puzzle } = rules.schedule(window.PUZZLES, rules.dayKey(), location.hash);
  if (!puzzle) return;
  const gameKey = p => `${MINE}daily:${p.date}:${p.id}`;
  const byId = new Map(released.map(p => [p.id, p]));
  const localGames = () => released.map(p => ({ puzzle: p.id, game: read(gameKey(p)) }))
    .filter(({ game }) => Array.isArray(game?.guesses) && (game.guesses.length || game.finished));
  const personalKeys = () => { try { return Object.keys(localStorage).filter(key => PERSONAL.test(key)); } catch { return []; } };

  let me = { providers: [], signedIn: false };
  let state = ""; // what the dialog says about saving

  class Refused extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  async function ask(path, body, options) {
    let response;
    try {
      response = await fetch(path, body === undefined ? { cache: "no-store", ...options } : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...options,
      });
    } catch { throw new Refused(0, "You seem to be offline. Try again later."); }
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Refused(response.status, answer.error || "Something went wrong. Try again later.");
    return answer;
  }

  /* ---------- Keeping games the same everywhere ---------- */

  // Saves what the account has. Says whether the puzzle on screen changed, so the page can start over with it.
  function apply({ player, games }) {
    write(PLAYER, player);
    let changed = false;
    for (const { puzzle: id, game } of games) {
      const p = byId.get(id);
      if (!p) continue;
      const before = read(gameKey(p)), merged = rules.mergeGames(game, before);
      if (JSON.stringify(merged) !== JSON.stringify(before)) {
        const saved = write(gameKey(p), merged);
        if (saved && p.id === puzzle.id && !(before && same(before, merged))) changed = true;
      }
      if (game.finished) write(`${MINE}sent:${id}`, true); // the server records an account's finished games
    }
    return changed;
  }

  const same = (a, b) => a.guesses.length === b.guesses.length && !!a.finished === !!b.finished && a.dailyResult === b.dailyResult;

  // Gets the account's games, then sends the ones that are further along here.
  async function syncAll(extra = {}) {
    const answer = await ask("/api/account/sync", { all: true, ...extra });
    const theirs = new Map(answer.games.map(({ puzzle: id, game }) => [id, game]));
    const ahead = localGames().filter(({ puzzle: id, game }) => {
      const stored = theirs.get(id);
      return !stored || rules.mergeGames(stored, game) === game && !same(stored, game);
    });
    let changed = apply(answer);
    try {
      if (ahead.length) changed = apply(await ask("/api/account/sync", { games: ahead })) || changed;
    } catch (error) { throw Object.assign(error, { loaded: true }); } // the account's games are here already
    return changed;
  }

  // One request at a time, in order, so an older save can't land on top of a newer one.
  let queue = Promise.resolve(), lastSync = 0;
  function inTurn(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }
  function failed(error) {
    state = error.status === 401 ? "expired" : "waiting";
    if (state === "expired") me = { ...me, signedIn: false };
    render();
  }

  async function catchUp() {
    if (!me.signedIn || read(OWNER) !== me.id) return;
    lastSync = Date.now();
    try {
      const changed = await inTurn(() => syncAll());
      state = "saved";
      render();
      if (changed) reloadAfterSync();
    } catch (error) { failed(error); }
  }

  document.addEventListener("vct-saved", ({ detail }) => {
    if (!me.signedIn || read(OWNER) !== me.id) return;
    inTurn(() => {
      const game = read(gameKey(byId.get(detail.puzzle)));
      return game && ask("/api/account/sync", { games: [{ puzzle: detail.puzzle, game }] }, { keepalive: true });
    }).then(() => { state = "saved"; render(); }, failed);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastSync > 60_000) catchUp();
  });

  /* ---------- Whose games are in this browser ---------- */

  // Another tab may change whose games these are. This one still has the old ones on screen, and playing on would
  // save them to the wrong account, so it starts over. A tab that was asleep finds out when it's looked at again.
  const switchedBefore = read(SWITCHED);
  const switched = () => write(SWITCHED, Date.now());
  function checkSwitched() {
    if (read(SWITCHED) !== switchedBefore) reloadAfterSync();
  }
  window.addEventListener("storage", e => { if (e.key === SWITCHED) checkSwitched(); });
  window.addEventListener("pageshow", checkSwitched);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkSwitched(); });

  function clearPersonal() {
    for (const key of personalKeys()) localStorage.removeItem(key);
  }
  function stashGuest() {
    // Games from a deleted account join any that were already put aside.
    const saved = { ...read(GUEST), ...Object.fromEntries(personalKeys().map(key => [key, localStorage.getItem(key)])) };
    if (!write(GUEST, saved)) throw new Refused(0, "This browser is out of space for saved games.");
    clearPersonal();
  }
  function restoreGuest() {
    const saved = read(GUEST);
    clearPersonal();
    if (!saved) return;
    for (const [key, value] of Object.entries(saved)) if (PERSONAL.test(key)) localStorage.setItem(key, value);
    localStorage.removeItem(GUEST);
  }

  // Another account signed in before this one signed out, so its latest games may not be saved yet.
  function keepGames(owner) {
    const games = personalKeys().filter(key => key.startsWith(MINE + "daily:")).map(key => [key, localStorage.getItem(key)]);
    if (games.length && !write(KEPT + owner, { ...read(KEPT + owner), ...Object.fromEntries(games) })) {
      throw new Refused(0, "This browser is out of space for saved games.");
    }
    clearPersonal();
  }
  // Puts games that were kept aside back with the ones here. Of two saves of one puzzle, the one further along stays.
  function putBack(from) {
    for (const [key, value] of Object.entries(read(from) ?? {})) {
      if (!PERSONAL.test(key)) continue;
      const here = read(key);
      if (here === null) { localStorage.setItem(key, value); continue; }
      if (!key.startsWith(MINE + "daily:")) continue;
      let game;
      try { game = JSON.parse(value); } catch { continue; }
      if (Array.isArray(game?.guesses) && rules.mergeGames(here, game) === game) localStorage.setItem(key, value);
    }
    localStorage.removeItem(from);
  }

  // The first time this browser sees the account. adding says whether its own games join the account.
  async function adopt(adding) {
    const player = adding ? read(PLAYER) : undefined;
    if (!adding) stashGuest();
    if (!write(OWNER, me.id)) {
      if (!adding) restoreGuest();
      throw new Refused(0, "This browser doesn't let sites save anything, so your games can't be loaded here.");
    }
    try {
      await inTurn(() => syncAll(/^[a-z0-9]{16,40}$/.test(player) ? { player } : {}));
    } catch (error) {
      // Once the account's games are in this browser, it's theirs. The ones that weren't sent follow after the reload.
      if (!error.loaded) {
        // Leave things as they were, so that the next visit asks again.
        localStorage.removeItem(OWNER);
        if (!adding) restoreGuest();
        throw error;
      }
    }
    try { putBack(KEPT + me.id); } catch { /* out of space: they stay aside */ }
    switched(); // only now, so that other tabs can't sync before this browser's id has joined the account
    reloadAfterSync(); // which also saves the games that were put back
  }

  function reloadAfterSync() {
    try { localStorage.removeItem(MINE + "rank"); } catch { /* storage is off */ } // other games can mean another rank
    const atHome = !$("home").hidden && !$("home").inert;
    if (atHome) history.replaceState($("stats").open ? { homeAccount: true } : null, "");
    // The puzzle's number keeps the start screen from coming back over it.
    else history.replaceState({ accountSync: puzzle.id, typed: $("player").value }, "", `${location.pathname}#${puzzle.number}`);
    location.reload();
  }

  const exists = async id => (await ask("/api/account/exists", { id })).exists;
  async function firstVisit() {
    const owner = read(OWNER);
    if (owner === me.id) return catchUp();
    try {
      if (owner) {
        // Another account's games. They make room for this one's until that account is back. If it was deleted on
        // another device, this may be the only copy left: a guest's games from now on.
        if (await exists(owner)) keepGames(owner);
        localStorage.removeItem(OWNER);
      }
      // The same goes for games that were set aside for an account that is gone by now.
      for (const key of Object.keys(localStorage).filter(key => key.startsWith(KEPT) && key !== KEPT + me.id)) {
        if (await exists(key.slice(KEPT.length))) continue;
        try { putBack(key); } catch { /* out of space: the rest stay aside */ }
      }
      const mine = localGames().length;
      if (!mine) return await adopt(true);
      const { games } = await ask("/api/account/sync", { all: true });
      if (!games.length) return await adopt(true);
      state = "choose";
      say(`This browser has ${mine} saved ${mine === 1 ? "game" : "games"} from before you signed in`, "account-choose-text");
      render();
      open();
    } catch (error) {
      failed(error);
      say(error.message);
    }
  }

  /* ---------- The account dialog ---------- */

  // Coming back to a finished puzzle opens its player card, so this takes the card's place. Any other window is left
  // alone, and this opens once it closes.
  function open() {
    const other = document.querySelector("dialog[open]");
    if (other === $("stats")) return;
    if (other && other !== $("reward")) return other.addEventListener("close", open, { once: true });
    other?.close();
    if (me.signedIn) fillForm();
    document.dispatchEvent(new Event("vct-account"));
  }
  // Playing today's puzzle hides Home without changing the URL.
  const signInLink = (provider, link) => {
    const url = new URL(`/api/auth/${provider}`, location.origin);
    if (link) url.searchParams.set("link", "");
    if ($("home").hidden || $("home").inert) url.searchParams.set("puzzle", puzzle.number);
    return url.href;
  };
  $("home-play").addEventListener("click", render, { once: true });

  // A name that is too wide for the button gets smaller letters.
  function fitName() {
    const name = $("me-name");
    name.style.removeProperty("--fit");
    if (name.scrollWidth > name.clientWidth) name.style.setProperty("--fit", Math.floor(98 * name.clientWidth / name.scrollWidth) / 100);
  }
  new ResizeObserver(fitName).observe($("me-name").parentElement);
  document.fonts.ready.then(fitName);

  function render() {
    const { providers, signedIn } = me;
    if (providers.length) {
      say("Account", "stats-title");
      say(signedIn ? me.name || "Player" : "Guest", "me-name");
      say($("me-name").textContent, "home-me-name");
      say($("me-name").textContent, "mobile-me-name");
      fitName();
      say(signedIn ? me.name || "No name yet" : "Guest", "profile-name");
    }
    $("profile-name").hidden = !providers.length;
    $("look-open").hidden = !signedIn;
    dress($("career-emblem").parentElement, me);
    for (const place of [".career-top", ".me-row .me"]) showBanner(document.querySelector(place), me.banner);
    for (const picture of document.querySelectorAll(".me-picture")) {
      showPicture(picture, me.picture);
      picture.nextElementSibling.classList.toggle("small", !picture.hidden);
    }
    $("stats").classList.toggle("choosing", state === "choose");
    for (const node of document.querySelectorAll("[data-accounts]")) node.hidden = !providers.length;
    $("account-out").hidden = signedIn || !providers.length;
    $("account-in").hidden = !signedIn || state === "choose";
    $("account-choose").hidden = state !== "choose";
    say(state === "expired" ? "You've been signed out" : "Keep your career", "account-pitch");
    say(state === "expired" ? "Sign in again to keep saving your games. The ones in this browser are still here."
      : "Sign in to have your games, streak and rank on every device, and show your name on the leaderboard when you reach Radiant.", "account-why");
    $("account-providers").replaceChildren(...providers.map(provider =>
      el("a", { className: "provider " + provider, href: signInLink(provider) }, logo(provider), "Continue with " + LABELS[provider])));
    if (!signedIn) return;
    $("account-state").className = state;
    $("account-state").textContent = state === "saved" ? "Your games are saved to your account"
      : state === "waiting" ? "Your latest games aren't saved yet. We'll try again." : "Saving your games…";
    $("account-linked").replaceChildren(...providers.map(provider => el("li", { className: provider },
      logo(provider), el("span", { textContent: LABELS[provider] }), me.linked.includes(provider)
        ? el("small", { textContent: "Connected" })
        : el("a", { className: "pill", href: signInLink(provider, true), textContent: "Connect", ariaLabel: "Connect " + LABELS[provider] }))));
  }
  const logo = provider => el("img", { src: `icons/${provider}.svg`, alt: "" });
  function fillForm() {
    $("account-name").value = me.name ?? "";
    $("account-board").checked = !me.board;
    $("account-board").disabled = !!me.removed;
    if (me.removed) say("Your name was removed from the leaderboard. Contact us if you think that's a mistake.", "account-board-hint");
  }

  /* ---------- The picture and banner ---------- */

  // An agent and a map from intel.js, by name
  const artOf = (kind, name) => {
    const all = window.INTEL?.[kind] ?? {};
    return typeof name === "string" && Object.hasOwn(all, name) ? `https://media.valorant-api.com/${kind}/${all[name]}/` : "";
  };
  // The full picture is 400 KB, so only the big profile picture uses it. The small one is 64 pixels wide.
  const SMALL = "minimapportrait.png", FULL = "displayicon.png";
  function showPicture(img, name, file = SMALL) {
    const art = artOf("agents", name);
    img.hidden = !art;
    if (art) img.src = art + file; else img.removeAttribute("src");
  }
  // Puts the banner behind a profile, and the picture in it.
  function showBanner(box, banner) {
    const map = artOf("maps", banner), back = box.querySelector(".banner-art");
    box.classList.toggle("banner", !!map);
    back.hidden = !map;
    if (map) back.src = map + "splash.png"; else back.removeAttribute("src");
  }
  function dress(profile, { picture, banner }) {
    if (!profile.querySelector(".picture")) profile.prepend(el("img", { className: "banner-art", alt: "" }), el("img", { className: "picture", alt: "" }));
    showBanner(profile, banner);
    showPicture(profile.querySelector(".picture"), picture, FULL);
  }

  let look = {};
  function drawLook() {
    const preview = $("look-preview");
    dress(preview, look);
    preview.querySelector("img:not(.picture, .banner-art)").src = $("career-emblem").src;
    preview.querySelector("strong").textContent = $("profile-name").textContent;
    for (const button of document.querySelectorAll(".look-choices button")) {
      button.setAttribute("aria-pressed", String((look[button.dataset.part] ?? "") === button.value));
    }
    say(document.querySelector('.look-choices > :not([hidden]) [aria-pressed="true"]')?.title ?? "", "look-picked");
  }
  // The square portraits are on one sheet, 6 across and 5 down, in the order of intel.js. wheel.js uses it too.
  function portrait(i) {
    const face = el("i", { className: "sheet-face" });
    face.style.backgroundPosition = `${i % 6 * 20}% ${Math.floor(i / 6) * 25}%`;
    return face;
  }
  const mapView = name => el("img", { alt: "", loading: "lazy", src: artOf("maps", name) + "listviewicon.png" });
  function choices(part, kind, none) {
    const make = (name, art) => {
      const button = el("button", { type: "button", value: name, title: name || none }, art, el("span", { textContent: name || none }));
      button.dataset.part = part;
      button.addEventListener("click", () => { look[part] = name || null; drawLook(); });
      return button;
    };
    return [
      make("", part === "picture" ? el("img", { alt: "", src: $("career-emblem").src }) : ""),
      ...Object.keys(window.INTEL?.[kind] ?? {}).map((name, i) => make(name, kind === "agents" ? portrait(i) : mapView(name))),
    ];
  }
  function showChoices(id) {
    for (const tab of document.querySelectorAll(".look-tabs button")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.shows === id));
      $(tab.dataset.shows).hidden = tab.dataset.shows !== id;
    }
    say(id === "look-banners" ? "Select map" : "Select agent", "look-heading");
    document.querySelector(".look-choices").scrollTop = 0;
  }
  for (const tab of document.querySelectorAll(".look-tabs button")) tab.addEventListener("click", () => { showChoices(tab.dataset.shows); drawLook(); });
  $("look-open").addEventListener("click", () => {
    look = { picture: me.picture, banner: me.banner };
    showChoices("look-pictures");
    say("", "look-note");
    $("look-pictures").replaceChildren(...choices("picture", "agents", "My rank"));
    $("look-banners").replaceChildren(...choices("banner", "maps", "None"));
    drawLook();
  });
  $("look-save").addEventListener("click", async () => {
    $("look-save").disabled = true;
    say("", "look-note");
    try {
      me = await ask("/api/account", { picture: look.picture ?? null, banner: look.banner ?? null });
      render();
      $("look").close();
      open();
    } catch (error) {
      if (error.status === 401) failed(error);
      say(error.message, "look-note");
    }
    $("look-save").disabled = false;
  });

  // Runs a button's work once at a time, and shows what went wrong under it.
  function onPress(id, work) {
    $(id).addEventListener("click", async () => {
      $(id).disabled = true;
      say("");
      try { await work(); } catch (error) {
        if (error.status === 401) failed(error);
        say(error.message);
      }
      $(id).disabled = false;
    });
  }

  $("account-form").addEventListener("submit", async e => {
    e.preventDefault();
    say("");
    const name = $("account-name").value.trim(), board = !$("account-board").checked;
    try {
      // An empty box takes the name away, if there is one.
      me = await ask("/api/account", { board, ...(name ? { name } : me.name && { name: null }) });
      fillForm();
      render();
      say(me.board && me.name ? `Saved. ${me.name} shows on the leaderboard while you're Radiant.` : me.removed ? "Saved." : "Saved. You're Anonymous on the leaderboard.", "account-note", true);
    } catch (error) {
      if (error.status === 401) failed(error);
      say(error.message);
    }
  });
  onPress("account-add", () => adopt(true));
  onPress("account-separate", () => adopt(false));
  async function signOut(everywhere) {
    // Anything not saved yet would be lost with this browser's copy. Signing out everywhere can't wait for that, so
    // then the games stay here until the next sign-in.
    let saved = true;
    if (state !== "choose" && read(OWNER) === me.id) {
      try { await inTurn(() => syncAll()); } catch (error) {
        if (!everywhere) throw error;
        saved = false;
      }
    }
    await ask(everywhere ? "/api/auth/logout-all" : "/api/auth/logout", {});
    if (saved && read(OWNER)) {
      restoreGuest();
      localStorage.removeItem(OWNER);
    }
    switched();
    location.reload();
  }
  onPress("account-sign-out", () => signOut(false));
  onPress("account-sign-out-all", () => signOut(true));
  // Signing out and deleting ask first, in place of their buttons.
  function confirmLeaving(id) {
    document.querySelector("#stats .leave").hidden = !!id;
    for (const box of document.querySelectorAll(".leave-confirm")) box.hidden = box.id !== id;
    if (!id) return;
    document.querySelector(`#${id} [data-stays]`).focus();
    $(id).scrollIntoView({ block: "nearest" });
  }
  for (const button of document.querySelectorAll("[data-confirms]")) {
    const id = button.dataset.confirms;
    button.addEventListener("click", () => { say(""); confirmLeaving(id); });
    document.querySelector(`#${id} [data-stays]`).addEventListener("click", () => { say(""); confirmLeaving(); button.focus(); });
  }
  onPress("account-delete-yes", async () => {
    await ask("/api/account/delete", {});
    // The games stay here as a guest's, since they may be the only copy left. Any that were kept separate join them.
    try { localStorage.removeItem(OWNER); putBack(GUEST); } catch { /* storage is off or full */ }
    switched();
    location.reload();
  });
  // Only Save changes the name and the switch, so opening the window always shows what the account has. The close
  // event can come late, after the window is open again.
  for (const button of document.querySelectorAll('[data-opens="stats"]')) {
    button.addEventListener("click", () => { if (me.signedIn) fillForm(); });
  }
  $("account-board").addEventListener("change", () => {
    say($("account-board").checked === !me.board ? "" : "Press Save to change this on the leaderboard.");
  });
  $("stats").addEventListener("close", () => { confirmLeaving(); say(""); });

  /* ---------- The leaderboard ---------- */

  const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
  async function showBoard() {
    const list = $("board-list"), visible = !!(me.signedIn && me.board && me.name), player = me.signedIn ? "" : read(PLAYER);
    list.replaceChildren();
    say("Loading…", "board-note");
    say(me.removed ? "You're not on the leaderboard." : "", "board-you");
    say(!me.signedIn ? "Sign in" : me.removed ? "Account" : visible ? "Edit name" : "Show my name", "board-account");
    $("board-account").classList.toggle("filled", !visible);
    try {
      const { players, total, you } = await ask("/api/leaderboard", undefined, /^[a-z0-9]{16,40}$/.test(player) ? { headers: { "X-VCTdle-Player": player } } : {});
      list.replaceChildren(...players.map(({ name, level, played, picture, banner }, i) => {
        const tier = window.VCTDifficulty.MODEL.levels[level - 1].label;
        const row = el("li", {},
          el("span", { className: "board-place", textContent: i + 1 }),
          el("span", { className: "board-art" }, el("img", { className: "board-picture", alt: "", loading: "lazy" }),
            el("img", { src: `${RANK_ICONS}/${Math.min(3 * level + 2, 27)}/largeicon.png`, alt: "", loading: "lazy" })),
          el("span", { className: "board-name" }, el("strong", { textContent: name ?? "Anonymous", className: name ? "" : "unnamed" }), el("small", { textContent: tier })),
          el("span", { className: "board-played", textContent: played }));
        showPicture(row.querySelector(".board-picture"), picture);
        const map = artOf("maps", banner);
        if (map) row.append(el("img", { className: "board-banner", alt: "", loading: "lazy", src: map + "listviewicon.png" }));
        if (i + 1 === you) row.setAttribute("aria-current", "true");
        return row;
      }));
      say(players.length ? "" : "Nobody is Radiant yet. You could be the first.", "board-note");
      if (!me.removed) {
        say(you ? `You're #${you} of ${total} Radiant ${total === 1 ? "player" : "players"}${visible ? "" : ", as Anonymous"}`
          : `Reach Radiant to show up here${visible ? "" : " as Anonymous"}.`, "board-you");
      }
    } catch (error) { say(error.message, "board-note"); }
  }
  for (const button of document.querySelectorAll('[data-opens="leaderboard"]')) button.addEventListener("click", showBoard);

  /* ---------- What's new ---------- */

  // Introduces the newest patch once, on the start screen. Someone new to the game has nothing to catch up on.
  const PATCH = MINE + "patch"; // the last one this browser was told about
  function introduce() {
    const news = $("whats-new"), home = $("home"), { patch } = news.dataset;
    if (!me.providers.length || read(PATCH) === patch) return;
    if (!localGames().length) return write(PATCH, patch);
    if (home.hidden || home.classList.contains("gone") || document.querySelector("dialog[open]")) return; // next time
    // The close event can come late, after a quick click has already left the page.
    for (const event of ["click", "close"]) news.addEventListener(event, () => write(PATCH, patch));
    news.showModal();
  }

  /* ---------- Start ---------- */

  const outcome = new URLSearchParams(location.search).get("account");
  const returnToHomeAccount = !location.hash && (outcome === "in" || history.state?.homeAccount);
  if (outcome || history.state?.homeAccount) history.replaceState(null, "", location.pathname + location.hash);
  const MESSAGES = {
    cancelled: "Sign-in was cancelled.", failed: "Sign-in didn't work. Try again.", linked: "Connected. You can sign in with either one.",
    busy: "Too many tries. Wait a minute and try again.", taken: "That one already has its own VCTdle account, so it can't be connected to this one.",
  };
  (async () => {
    try { me = await ask("/api/account"); } catch { return; } // the local preview, or offline: no accounts
    if (!me.signedIn && read(OWNER)) state = "expired";
    render();
    if (Object.hasOwn(MESSAGES, outcome ?? "")) {
      say(MESSAGES[outcome], "account-note", outcome === "linked");
      open();
    }
    if (me.signedIn) {
      fillForm();
      if (returnToHomeAccount) open();
      await firstVisit();
    }
    introduce();
  })();
})();
