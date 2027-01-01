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
  const ENDED = MINE + "ended"; // which games were here when the account's sign-in ended by itself
  const LATER = MINE + "later"; // games started after that, until whoever signs in next says whose they are
  const SWITCHED = MINE + "switched"; // when an account last signed in, signed out or was deleted in this browser
  const PLAYER = MINE + "player";
  const ALSO = MINE + "also"; // older random ids of this browser, which still have results of games that are here
  const JOINING = MINE + "joining"; // the ids whose results an account is taking over, until it says it has them
  // What belongs to whoever is playing. Settings such as the theme and volume stay with the browser.
  const PERSONAL = /^guess-the-pro:(daily:|started:|sent:|shared:|player$|also$|joining$|rank$|career-means)/;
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
  const PATIENCE = 30_000; // on a bad connection a request can hang for ever
  async function ask(path, body, options) {
    let response, answer;
    try {
      response = await fetch(path, body === undefined ? { cache: "no-store", signal: AbortSignal.timeout?.(PATIENCE), ...options } : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(PATIENCE), ...options,
      });
      answer = await response.json().catch(error => { if (error.name === "TimeoutError") throw error; });
    } catch (error) {
      throw new Refused(0, error.name === "TimeoutError" ? "That took too long. Check your connection and try again." : "You seem to be offline. Try again later.");
    }
    if (response.status === 412) reloadAfterSync(); // another account signed in, so this page shows the wrong games
    if (!response.ok || !answer) throw new Refused(response.ok ? 0 : response.status, answer?.error || "Something went wrong. Try again later.");
    return answer;
  }

  // Says which account this page is for, in case another tab has signed in to a different one.
  const askAs = (path, body, options) => ask(path, { account: me.id, ...body }, options);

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

  // Every save goes through here. If the page closed while the account was taking over this browser's results, the next
  // save asks for that again first. Otherwise the same games would be counted again, as if they were finished today.
  async function sync(body, options) {
    const joining = read(JOINING), players = joining?.account === me.id ? joining.players : [];
    const send = async part => {
      const answer = await askAs("/api/account/sync", part, options);
      if (read(OWNER) !== me.id) { // another tab signed out while this was on its way, so none of it belongs here any more
        reloadAfterSync();
        throw new Refused(0, "You signed out in another tab.");
      }
      return answer;
    };
    for (const player of players.slice(0, -1)) await send({ player });
    const answer = await send(players.length ? { ...body, player: players.at(-1) } : body);
    if (players.length) {
      write(PLAYER, answer.player);
      localStorage.removeItem(JOINING);
    }
    return answer;
  }

  // Gets the account's games, then sends the ones that are further along here.
  async function syncAll() {
    const answer = await sync({ all: true });
    const theirs = new Map(answer.games.map(({ puzzle: id, game }) => [id, game]));
    const ahead = localGames().filter(({ puzzle: id, game }) => {
      const stored = theirs.get(id);
      return !stored || rules.mergeGames(stored, game) === game && !same(stored, game);
    });
    let changed = apply(answer);
    try {
      if (ahead.length) changed = apply(await sync({ games: ahead })) || changed;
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
    if (state === "expired") {
      me = { ...me, signedIn: false };
      noteEnded();
    }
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
      return game && sync({ games: [{ puzzle: detail.puzzle, game }] }, { keepalive: true });
    }).then(() => { state = "saved"; render(); }, failed);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastSync > 60_000) catchUp();
  });

  /* ---------- Whose games are in this browser ---------- */

  // Another tab may change whose games these are. This one still has the old ones on screen, and playing on would
  // save them to the wrong account, so it starts over. A tab that was asleep finds out when it's looked at again.
  let switchedBefore = read(SWITCHED);
  const switched = () => { write(SWITCHED, Date.now()); switchedBefore = read(SWITCHED); };
  function checkSwitched() {
    if (read(SWITCHED) !== switchedBefore) reloadAfterSync();
  }
  window.addEventListener("storage", e => { if (e.key === SWITCHED) checkSwitched(); });
  window.addEventListener("pageshow", checkSwitched);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkSwitched(); });

  function clearPersonal() {
    for (const key of personalKeys()) localStorage.removeItem(key);
  }
  const isGame = key => key.startsWith(MINE + "daily:");
  // Of two saves of one puzzle, as text, the one to keep: the one further along, or the first
  function further(first, second) {
    const [a, b] = [first, second].map(text => {
      try { const game = JSON.parse(text); return Array.isArray(game?.guesses) ? game : null; } catch { return null; }
    });
    return b && rules.mergeGames(a, b) === b ? second : first;
  }
  // Puts everything personal here away, together with what is already there.
  function setAside(where) {
    const saved = read(where) ?? {};
    for (const key of personalKeys()) {
      const value = localStorage.getItem(key);
      saved[key] = isGame(key) && key in saved ? further(saved[key], value) : value;
    }
    if (!write(where, saved)) throw new Refused(0, "This browser is out of space for saved games.");
    clearPersonal();
  }
  function restoreGuest() {
    const saved = read(GUEST);
    clearPersonal();
    if (!saved) return;
    for (const [key, value] of Object.entries(saved)) if (PERSONAL.test(key)) localStorage.setItem(key, value);
    localStorage.removeItem(GUEST);
  }

  // An account's sign-in can end by itself, and whoever plays on then may be someone else. Remembers which games were
  // there, so that the ones started later can be told apart.
  function noteEnded() {
    const owner = read(OWNER);
    if (owner && read(ENDED)?.owner !== owner) write(ENDED, { owner, games: personalKeys().filter(isGame) });
  }
  // Another account signed in before this one signed out. Its latest games may not be saved yet, so they wait here for it.
  function makeRoom(owner) {
    const ended = read(ENDED);
    const later = ended?.owner === owner ? personalKeys().filter(key => isGame(key) && !ended.games.includes(key)) : [];
    if (later.length) {
      if (!write(LATER, { owner, games: Object.fromEntries(later.map(key => [key, localStorage.getItem(key)])) })) {
        throw new Refused(0, "This browser is out of space for saved games.");
      }
      for (const key of later) localStorage.removeItem(key);
    }
    setAside(KEPT + owner);
    localStorage.removeItem(ENDED);
    localStorage.removeItem(OWNER);
  }
  // Puts games that were kept aside back with the ones here. Of two saves of one puzzle, the one further along stays.
  function putBack(from) {
    const saved = read(from) ?? {};
    // Without games here, this browser's random id is a new one. The old one has the results of the games that return.
    if (from !== KEPT + me.id && saved[PLAYER]) {
      const here = read(PLAYER);
      if (!localGames().length) localStorage.setItem(PLAYER, saved[PLAYER]);
      else if (here && saved[PLAYER] !== localStorage.getItem(PLAYER)) write(ALSO, [...read(ALSO) ?? [], JSON.parse(saved[PLAYER])]);
    }
    bring(saved);
    localStorage.removeItem(from);
  }
  function bring(saved) {
    for (const [key, value] of Object.entries(saved)) {
      if (!PERSONAL.test(key)) continue;
      const here = localStorage.getItem(key);
      if (read(key) === null) localStorage.setItem(key, value);
      else if (isGame(key) && further(here, value) === value) localStorage.setItem(key, value);
    }
  }
  // The answer about games that were started after an account's sign-in had ended
  function settleLater(mine) {
    const later = read(LATER);
    if (!later) return;
    if (mine) bring(later.games);
    else {
      const kept = read(KEPT + later.owner) ?? {};
      for (const [key, value] of Object.entries(later.games)) kept[key] = key in kept ? further(kept[key], value) : value;
      if (!write(KEPT + later.owner, kept)) throw new Refused(0, "This browser is out of space for saved games.");
    }
    localStorage.removeItem(LATER);
  }

  // The first time this browser sees the account. adding says whether its own games join the account.
  async function adopt(adding) {
    const players = adding ? [...new Set([read(PLAYER), ...read(ALSO) ?? []])].filter(id => /^[a-z0-9]{16,40}$/.test(id)) : [];
    if (!adding) setAside(GUEST);
    if (players.length && !write(JOINING, { account: me.id, players }) || !write(OWNER, me.id)) {
      localStorage.removeItem(JOINING);
      if (!adding) restoreGuest();
      throw new Refused(0, "This browser doesn't let sites save anything, so your games can't be loaded here.");
    }
    // Other tabs still show the guest's games, and playing on there would now save them to the account.
    if (!adding) switched();
    try {
      await inTurn(() => syncAll());
      localStorage.removeItem(ALSO);
    } catch (error) {
      // Once the account's games are in this browser, it's theirs. The ones that weren't sent follow after the reload.
      if (!error.loaded) {
        // Leave things as they were, so that the next visit asks again.
        localStorage.removeItem(OWNER);
        localStorage.removeItem(JOINING);
        if (!adding) {
          // Another tab may have played on as the account by now. Those games wait here for it.
          try { if (localGames().length) setAside(KEPT + me.id); } catch { /* out of space */ }
          restoreGuest();
          switched();
        }
        throw error;
      }
    }
    try { putBack(KEPT + me.id); } catch { /* out of space: they stay aside */ }
    switched(); // when adding, only now, so that other tabs can't sync before this browser's id has joined the account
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
    if (owner === me.id) {
      localStorage.removeItem(ENDED);
      return catchUp();
    }
    try {
      if (owner) {
        // Another account's games. They make room for this one's until that account is back, before anything is asked, so
        // that they can't get mixed if that fails. The page still shows them, so it starts over.
        makeRoom(owner);
        return reloadAfterSync();
      }
      // If that account was deleted on another device, this may be the only copy left: a guest's games from now on,
      // together with any that were kept separate from it.
      for (const key of Object.keys(localStorage).filter(key => key.startsWith(KEPT) && key !== KEPT + me.id)) {
        const id = key.slice(KEPT.length);
        if (await exists(id)) continue;
        try {
          putBack(key);
          if (read(LATER)?.owner === id) settleLater(true);
          putBack(GUEST);
        } catch { /* out of space: the rest stay aside */ }
      }
      const later = read(LATER);
      if (later?.owner === me.id) settleLater(true);
      else if (later) {
        const n = Object.keys(later.games).length;
        return choose("later", `${n} ${n === 1 ? "game was" : "games were"} played here after the last account was signed out`);
      }
      const mine = localGames().length;
      if (!mine) return await adopt(true);
      const { games } = await askAs("/api/account/sync", { all: true });
      if (!games.length) return await adopt(true);
      choose("guest", `This browser has ${mine} saved ${mine === 1 ? "game" : "games"} from before you signed in`);
    } catch (error) {
      failed(error);
      say(error.message);
    }
  }

  // Asks whose games these are: a guest's from before signing in, or ones started after another account was signed out.
  const CHOICES = {
    guest: ["Your account already has games of its own. Do you want to combine them?", "Keep separate",
      "You'll only see your account's games. What you played here comes back when you sign out."],
    later: ["Was that you? If not, what was played stays here for the other account.", "That wasn't me",
      "It's kept in this browser until the other account signs in here again."],
  };
  let asking = "";
  function choose(what, text) {
    asking = what;
    state = "choose";
    say(text, "account-choose-text");
    const [question, no, result] = CHOICES[what];
    say(question, "account-choose-why");
    say(no, "account-separate-label");
    say(result, "account-separate-why");
    render();
    open();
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

  // A name that is too long for its place gets smaller letters, down to a size that is still readable. After that it ends
  // in "…" where there is one line, and takes more lines elsewhere. Each has its lines and its smallest size.
  const FITS = [["#me-name", 1, 0.6], ["#home-me-name", 1, 0.7], ["#mobile-me-name", 1, 0.8], ["#profile-name, .look-name", 2, 0.5], [".board-name strong", 2, 0.7]];
  function fitNames() {
    for (const [names, lines, least] of FITS) {
      let long = [...document.querySelectorAll(names)];
      for (const name of long) name.style.removeProperty("--fit");
      for (let size = 95; size >= 100 * least; size -= 5) {
        long = long.filter(name => lines === 1 ? name.scrollWidth > name.clientWidth
          : name.offsetHeight > lines * parseFloat(getComputedStyle(name).lineHeight) + 1);
        if (!long.length) break;
        for (const name of long) name.style.setProperty("--fit", size / 100);
      }
    }
  }
  // Runs when a place opens or changes width, but not when the names change its height.
  const widths = new WeakMap();
  const places = new ResizeObserver(changes => {
    const changed = changes.filter(({ target, contentRect: { width } }) => widths.get(target) !== width);
    for (const { target, contentRect } of changed) widths.set(target, contentRect.width);
    if (changed.length) fitNames();
  });
  for (const id of ["me-name", "home-me-name", "mobile-me-name", "profile-name"]) places.observe($(id).parentElement);
  for (const id of ["look-preview", "board-list"]) places.observe($(id));
  document.fonts.ready.then(fitNames);

  // The page itself says so when a sign-in has ended, because games are only saved here from then on.
  let dismissed = false;
  $("signed-out-close").addEventListener("click", () => { dismissed = true; $("signed-out").hidden = true; });

  function render() {
    const { providers, signedIn } = me;
    if (providers.length) {
      say("Account", "stats-title");
      say(signedIn ? me.name || "Player" : "Guest", "me-name");
      say($("me-name").textContent, "home-me-name");
      say($("me-name").textContent, "mobile-me-name");
      fitNames();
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
    $("signed-out").hidden = state !== "expired" || !providers.length || dismissed;
    say(state === "expired" ? "Sign in again to keep saving your games. The ones in this browser are still here."
      + (read(GUEST) ? " The games you kept separate are set aside. They come back when you sign in and then sign out." : "")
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
    fitNames();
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
      me = await askAs("/api/account", { picture: look.picture ?? null, banner: look.banner ?? null });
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

  // Saves the name or the switch, one after the other, so that neither puts back an older version of the other.
  let saving = Promise.resolve();
  const saveProfile = work => saving = saving.then(async () => {
    say("");
    try {
      if (!await work()) return;
      render();
      say(me.removed ? "Saved." : me.board && me.name ? `Saved. ${me.name} shows on the leaderboard while you're Radiant.`
        : me.board ? "Saved. You're listed as Anonymous until you save a public name." : "Saved. You're Anonymous on the leaderboard.", "account-note", true);
    } catch (error) {
      if (error.status === 401) failed(error);
      say(error.message);
    }
  });
  let flips = 0; // of the Anonymous switch
  $("account-form").addEventListener("submit", e => {
    e.preventDefault();
    const name = $("account-name").value.trim(), before = flips;
    saveProfile(async () => {
      // An empty box takes the name away, if there is one.
      me = await askAs("/api/account", name ? { name } : me.name ? { name: null } : {});
      $("account-name").value = me.name ?? "";
      if (flips === before) $("account-board").checked = !me.board; // it may have changed on another device
      return true;
    });
  });
  // The switch saves by itself. If it's flipped again before that's done, only the last flip counts. A name that is
  // still being typed stays in the box.
  $("account-board").addEventListener("change", () => {
    const flip = ++flips, board = !$("account-board").checked;
    saveProfile(async () => {
      if (flip !== flips) return false;
      try {
        me = await askAs("/api/account", { board });
        return true;
      } finally {
        if (flip === flips) $("account-board").checked = !me.board; // back to what the account has if it didn't save
      }
    });
  });
  onPress("account-add", () => {
    settleLater(true);
    return adopt(true);
  });
  onPress("account-separate", () => {
    if (asking !== "later") return adopt(false);
    settleLater(false);
    return firstVisit(); // there may be a guest's games as well
  });
  async function signOut(everywhere) {
    // Anything not saved yet would be lost with this browser's copy. Signing out everywhere can't wait for that, so
    // then the games stay here until the next sign-in.
    let saved = true;
    if (state !== "choose" && read(OWNER) === me.id) {
      try { await inTurn(() => syncAll()); } catch (error) {
        if (!everywhere || error.status === 412) throw error;
        saved = false;
      }
    }
    await ask(everywhere ? "/api/auth/logout-all" : "/api/auth/logout", {});
    const owner = read(OWNER);
    if (saved && owner === me.id) {
      restoreGuest();
      localStorage.removeItem(OWNER);
    } else if (owner && owner !== me.id) {
      // These were never this account's, and may not be saved anywhere else.
      makeRoom(owner);
      restoreGuest();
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
    if (read(JOINING)) await inTurn(() => syncAll());
    // The games stay here as a guest's, since they may be the only copy left. Any that were kept separate join them, and
    // the server puts the results of both under one id, so that they keep one rank and don't count twice later.
    let guest;
    try { guest = JSON.parse(read(GUEST)?.[PLAYER] ?? "null"); } catch { /* not an id */ }
    const { player } = await askAs("/api/account/delete", guest ? { player: guest } : {});
    try {
      localStorage.removeItem(OWNER);
      putBack(GUEST);
      write(PLAYER, player);
      localStorage.removeItem(ALSO);
    } catch { /* storage is off or full */ }
    switched();
    location.reload();
  });
  // Only Save changes the name, so opening the window always shows what the account has. The close
  // event can come late, after the window is open again.
  for (const button of document.querySelectorAll('[data-opens="stats"]')) {
    button.addEventListener("click", () => { if (me.signedIn) fillForm(); });
  }
  $("stats").addEventListener("close", () => { confirmLeaving(); say(""); });

  /* ---------- The leaderboard ---------- */

  const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
  async function showBoard() {
    const list = $("board-list"), visible = !!(me.signedIn && me.board && me.name), player = me.signedIn ? "" : read(PLAYER);
    list.replaceChildren();
    say("Loading…", "board-note");
    say(me.removed ? "You're not on the leaderboard." : "", "board-you");
    say(!me.signedIn ? "Sign in" : me.removed ? "Account" : visible ? "Edit name" : me.board ? "Change my name" : "Show my name", "board-account");
    $("board-account").classList.toggle("filled", !visible);
    try {
      const { players, total, everyone, you } = await ask("/api/leaderboard", undefined, /^[a-z0-9]{16,40}$/.test(player) ? { headers: { "X-VCTdle-Player": player } } : {});
      $("board-total").textContent = everyone ? "Total Players: " + everyone.toLocaleString() : "";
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
      fitNames();
      say(players.length ? "" : "Nobody is Radiant yet. You could be the first.", "board-note");
      if (!me.removed) {
        say(you ? `You're #${you} of ${total} Radiant ${total === 1 ? "player" : "players"}${visible ? "" : ", as Anonymous"}`
          : `Reach Radiant to show up here${visible ? "" : " as Anonymous"}.`, "board-you");
      }
    } catch (error) { say(error.message, "board-note"); }
  }
  for (const button of document.querySelectorAll('[data-opens="leaderboard"]')) button.addEventListener("click", showBoard);

  /* ---------- What's new ---------- */

  // Introduces the newest patch once, on the start screen, to new players as well.
  const PATCH = MINE + "patch"; // the last one this browser was told about
  function introduce() {
    const news = $("whats-new"), home = $("home"), { patch } = news.dataset;
    if (!me.providers.length || read(PATCH) === patch) return;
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
    if (!me.signedIn && me.providers.length && read(OWNER)) {
      state = "expired";
      noteEnded();
    }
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
