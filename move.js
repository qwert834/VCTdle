// The site's address is vctdle.org. The old address and www send people there, with their saved games.
// This runs first in the <head>, before anything reads what's saved.
(() => {
  "use strict";
  const HOME = "https://vctdle.org";
  const MOVED = ["https://vctdle.phlee2007.workers.dev", "https://www.vctdle.org"];
  const MINE = "guess-the-pro:"; // how the name of everything the game saves starts
  const TAG = "#moved=";

  // A browser keeps what's saved apart for each address, so it travels in the link. The part after
  // the # never leaves the browser: no server sees it.
  if (MOVED.includes(location.origin)) {
    const saved = {};
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(MINE)) saved[key] = localStorage.getItem(key);
    } catch { /* storage is off: nothing to bring */ }
    const hash = Object.keys(saved).length
      ? TAG + encodeURIComponent(JSON.stringify({ hash: location.hash, saved })) : location.hash;
    window.stop(); // don't start the game here
    location.replace(HOME + location.pathname + location.search + hash);
    return;
  }

  if (!location.hash.startsWith(TAG)) return;
  let hash = "";
  try {
    const moved = JSON.parse(decodeURIComponent(location.hash.slice(TAG.length)));
    if (/^#\d+$/.test(moved.hash)) hash = moved.hash;
    // Only from our own old addresses, so nobody can make a link that changes someone's games
    if (MOVED.includes(new URL(document.referrer).origin)) {
      for (const [key, value] of Object.entries(moved.saved)) {
        // What's already saved here is newer
        if (key.startsWith(MINE) && typeof value === "string" && localStorage.getItem(key) === null) localStorage.setItem(key, value);
      }
    }
  } catch { /* not a link of ours, or storage is off */ }
  history.replaceState(null, "", location.pathname + location.search + hash);
})();
