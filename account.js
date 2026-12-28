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
  const PLAYER = MINE + "player";
  // What belongs to whoever is playing. Settings such as the theme and volume stay with the browser.
  const PERSONAL = /^guess-the-pro:(daily:|started:|sent:|shared:|player$|career-means)/;
  const LABELS = { discord: "Discord", google: "Google" };

  const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (key, value) => {
    const text = JSON.stringify(value);
    try { localStorage.setItem(key, text); return localStorage.getItem(key) === text; } catch { return false; }
  };
  const say = (text, where = "account-note") => { $(where).textContent = text; };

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
      response = await fetch(path, body === undefined ? { cache: "no-store" } : {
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
    if (ahead.length) changed = apply(await ask("/api/account/sync", { games: ahead })) || changed;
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
      if (changed) location.reload();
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

  function clearPersonal() {
    for (const key of personalKeys()) localStorage.removeItem(key);
  }
  function stashGuest() {
    const saved = Object.fromEntries(personalKeys().map(key => [key, localStorage.getItem(key)]));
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
      // Leave things as they were, so that the next visit asks again.
      localStorage.removeItem(OWNER);
      if (!adding) restoreGuest();
      throw error;
    }
    location.reload();
  }

  async function firstVisit() {
    const owner = read(OWNER);
    if (owner === me.id) return catchUp();
    try {
      // Another account's games. They are saved there, so they make room for this one's.
      if (owner) {
        clearPersonal();
        return await adopt(true);
      }
      const mine = localGames().length;
      if (!mine) return await adopt(true);
      const { games } = await ask("/api/account/sync", { all: true });
      if (!games.length) return await adopt(true);
      state = "choose";
      say(`This browser has ${mine} saved ${mine === 1 ? "game" : "games"} from before you signed in. Add ${mine === 1 ? "it" : "them"} to your account?`, "account-choose-text");
      render();
      open();
    } catch (error) {
      failed(error);
      say(error.message);
    }
  }

  /* ---------- The account dialog ---------- */

  const open = () => { if (!$("account").open && !document.querySelector("dialog[open]")) $("account").showModal(); };
  const signInLink = (provider, link) =>
    `/api/auth/${provider}?${link ? "link&" : ""}${location.hash ? "puzzle=" + puzzle.number : ""}`;

  function render() {
    const { providers, signedIn } = me;
    const button = $("account-open");
    button.hidden = !providers.length;
    button.classList.toggle("on", signedIn);
    for (const node of document.querySelectorAll("[data-accounts]")) node.hidden = !providers.length;
    $("account-out").hidden = signedIn;
    $("account-in").hidden = !signedIn || state === "choose";
    $("account-choose").hidden = state !== "choose";
    $("account-expired").hidden = state !== "expired";
    $("account-providers").replaceChildren(...providers.map(provider =>
      el("a", { className: "pill filled", href: signInLink(provider), textContent: "Continue with " + LABELS[provider] })));
    if (!signedIn) return;
    $("account-state").textContent = state === "saved" ? "Your games are saved to your account."
      : state === "waiting" ? "Your latest games aren't saved to your account yet. We'll try again." : "Saving your games…";
    $("account-linked").replaceChildren(...me.linked.map(provider => el("li", { textContent: LABELS[provider] + " · connected" })),
      ...providers.filter(provider => !me.linked.includes(provider)).map(provider =>
        el("li", {}, el("a", { href: signInLink(provider, true), textContent: "Connect " + LABELS[provider] }))));
  }
  function fillForm() {
    $("account-name").value = me.name ?? "";
    $("account-board").checked = !!me.board;
  }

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
    const name = $("account-name").value.trim(), board = $("account-board").checked;
    try {
      me = await ask("/api/account", { board, ...(name && { name }) });
      fillForm();
      render();
      say(me.board ? `Saved. ${me.name} shows on the leaderboard within 15 minutes of finishing 5 puzzles.` : "Saved. You're not on the leaderboard.");
    } catch (error) {
      if (error.status === 401) failed(error);
      say(error.message);
    }
  });
  onPress("account-add", () => adopt(true));
  onPress("account-separate", () => adopt(false));
  onPress("account-sign-out", async () => {
    // Anything not saved yet would be lost with this browser's copy.
    if (state !== "choose" && read(OWNER) === me.id) await inTurn(() => syncAll());
    await ask("/api/auth/logout", {});
    if (read(OWNER)) {
      restoreGuest();
      localStorage.removeItem(OWNER);
    }
    location.reload();
  });
  const confirmDelete = on => {
    $("account-delete").hidden = on;
    $("account-confirm").hidden = !on;
    if (on) $("account-keep").focus();
  };
  $("account-delete").addEventListener("click", () => confirmDelete(true));
  $("account-keep").addEventListener("click", () => confirmDelete(false));
  onPress("account-delete-yes", async () => {
    await ask("/api/account/delete", {});
    // The games stay here as a guest's, since they may be the only copy left.
    try { localStorage.removeItem(OWNER); localStorage.removeItem(GUEST); } catch { /* storage is off */ }
    location.reload();
  });
  $("account").addEventListener("close", () => { confirmDelete(false); say(""); });

  /* ---------- The leaderboard ---------- */

  const RANK_ICONS = "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04";
  async function showBoard() {
    const list = $("board-list");
    list.replaceChildren();
    say("Loading…", "board-note");
    try {
      const { players } = await ask("/api/leaderboard");
      list.replaceChildren(...players.map(({ name, level, score, played }, i) => {
        const tier = window.VCTDifficulty.MODEL.levels[level - 1].label;
        const row = el("li", {},
          el("span", { className: "board-place", textContent: i + 1 }),
          el("img", { src: `${RANK_ICONS}/${Math.min(3 * level + 2, 27)}/largeicon.png`, alt: tier, title: tier, loading: "lazy" }),
          el("strong", { textContent: name }),
          el("span", { className: "board-score", textContent: score.toLocaleString(undefined, {
            signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2 }) }),
          el("small", { textContent: `${played} played` }));
        if (me.board && name === me.name) row.setAttribute("aria-current", "true");
        return row;
      }));
      say(players.length ? "" : "Nobody is on the leaderboard yet. Sign in and pick a name to be the first.", "board-note");
    } catch (error) { say(error.message, "board-note"); }
  }
  for (const button of document.querySelectorAll('[data-opens="leaderboard"]')) button.addEventListener("click", showBoard);

  /* ---------- Start ---------- */

  const outcome = new URLSearchParams(location.search).get("account");
  if (outcome) history.replaceState(null, "", location.pathname + location.hash);
  const MESSAGES = {
    cancelled: "Sign-in was cancelled.", failed: "Sign-in didn't work. Try again.", linked: "Connected. You can sign in with either one.",
    busy: "Too many tries. Wait a minute and try again.", taken: "That one already has its own VCTdle account, so it can't be connected to this one.",
  };
  (async () => {
    try { me = await ask("/api/account"); } catch { return; } // the local preview, or offline: no accounts
    if (!me.signedIn && read(OWNER)) state = "expired";
    render();
    if (Object.hasOwn(MESSAGES, outcome ?? "")) {
      say(MESSAGES[outcome]);
      open();
    }
    if (!me.signedIn) return;
    fillForm();
    await firstVisit();
  })();
})();
