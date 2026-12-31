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
