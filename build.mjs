import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, "dist");
// Only publish the game. The Worker serves /clips/ directly from R2, and /puzzles.js without the
// puzzles that aren't out yet: never add puzzles.js here, because it has their answers.
const assets = [
  "index.html", "favicon.ico", "style.css", "player.css", "move.js", "theme.js", "game.js", "account.js", "bullethell.js", "wheel.js", "player.js",
  "players.js", "intel.js", "rules.js",
  "difficulty.js", "arena.jpg", "crowd.jpg", "bind.jpg", "fonts", "icons", "stills", "reveals",
];

await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const asset of assets) {
  await cp(join(root, asset), join(output, asset), { recursive: true });
}

// The privacy policy at its own address, /privacy, with the same text as the window in the game.
const policy = (await readFile(join(root, "index.html"), "utf8"))
  .match(/<dialog id="privacy"[^>]*>\s*<h2[^>]*>Privacy Policy<\/h2>([\s\S]*?)<form method="dialog">/)?.[1];
if (!policy) throw new Error("index.html has no privacy policy");
await writeFile(join(output, "privacy.html"), `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy Policy | VCTdle</title>
  <meta name="description" content="What VCTdle saves and what it does with it.">
  <link rel="canonical" href="https://vctdle.org/privacy">
  <link rel="icon" type="image/png" sizes="144x144" href="/icons/favicon-144.png">
  <style>
    @font-face { font-family: Anton; src: url("/fonts/Anton-latin.woff2") format("woff2"); font-display: swap; }
    @font-face { font-family: DINish; src: url("/fonts/DINish-Medium.woff2") format("woff2"); font-display: swap; }
    :root { color-scheme: dark; }
    body { margin: 0; background: #0c1318; color: #f4f7f9; font: 1.0625rem/1.6 DINish, sans-serif; }
    main { max-width: 42rem; margin: 0 auto; padding: 32px 20px 64px; overflow-wrap: break-word; }
    h1, h2 { font-family: Anton, sans-serif; font-weight: 400; line-height: 1.2; }
    h1 { margin: 24px 0 0; font-size: 2.5rem; }
    h2 { margin: 32px 0 0; font-size: 1.375rem; }
    p { margin: 8px 0 0; color: rgb(255 255 255 / 0.8); }
    a { color: #4be9c3; }
  </style>
</head>
<body>
  <main>
    <a href="/">Play VCTdle</a>
    <h1>Privacy Policy</h1>${policy.replaceAll("<h3>", "<h2>").replaceAll("</h3>", "</h2>").trimEnd()}
  </main>
</body>
</html>
`);

// The whole schedule goes into the Worker's code, which visitors can't read.
const window = {};
runInNewContext(await readFile(join(root, "puzzles.js"), "utf8"), { window });
const { FIRST_DAY: firstDay, PUZZLES: puzzles } = window;
if (!firstDay || !puzzles?.length) throw new Error("puzzles.js has no puzzles");
for (const puzzle of puzzles) {
  if (puzzle.clip?.censored !== true || puzzle.blurs?.length || puzzle.tags?.length || puzzle.hide?.length) {
    throw new Error(`Puzzle ${puzzle.id} needs a pre-blurred clip with censored: true and no browser masks`);
  }
}
// Headshots of the scheduled players, for the player cards on the private dashboard
runInNewContext(await readFile(join(root, "players.js"), "utf8"), { window });
const scheduled = new Set(puzzles.map(p => p.player.id));
const photos = Object.fromEntries((window.PLAYERS ?? []).filter(p => scheduled.has(p.id) && p.photo).map(p => [p.id, p.photo]));
await writeFile(join(root, "schedule.mjs"), `export default ${JSON.stringify({ firstDay, puzzles, photos })};\n`);
