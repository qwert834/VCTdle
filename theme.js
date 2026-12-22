// Night or light mode. This runs in the <head>, so that the page never flashes in the wrong one.
// The colours of both are at the top of style.css.
(() => {
  "use strict";
  const KEY = "guess-the-pro:theme";
  const root = document.documentElement;
  const isLight = () => root.dataset.theme === "light";

  // How far the switch's icons have turned, in degrees. It only ever goes up, so they always spin clockwise.
  // The sun is upright at every full turn, and the night icon half a turn later.
  let turn;

  function show(light) {
    if (turn === undefined) turn = light ? 0 : 180;
    else if (light !== isLight()) turn += 180;
    root.style.setProperty("--turn", `${turn}deg`);
    root.dataset.theme = light ? "light" : "night";
    // Colours the browser's own bar on phones
    document.querySelector('meta[name="theme-color"]').content = light ? "#ece8e1" : "#0c1318";
    document.getElementById("theme")?.setAttribute("aria-checked", String(!light));
  }

  let saved;
  try { saved = localStorage.getItem(KEY); } catch { /* storage is off */ }
  show(saved === "light");

  document.addEventListener("DOMContentLoaded", () => {
    show(isLight()); // the switch exists now
    document.getElementById("theme").addEventListener("click", () => {
      show(!isLight());
      try { localStorage.setItem(KEY, root.dataset.theme); } catch { /* lasts until the page is closed */ }
    });
  });
  // Has the other background ready for the switch
  addEventListener("load", () => { new Image().src = isLight() ? "arena.jpg" : "crowd.jpg"; });
})();
