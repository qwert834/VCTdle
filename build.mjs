import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, "dist");
// Only publish the game. The Worker serves /clips/ directly from R2.
const assets = [
  "index.html", "style.css", "player.css", "holiday.css", "theme.js", "game.js", "wheel.js", "player.js",
  "players.js", "puzzles.js", "intel.js", "popularity.js", "facts.js", "rules.js",
  "difficulty.js", "arena.jpg", "crowd.jpg", "bind.jpg", "fonts", "icons", "stills", "reveals",
];

await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const asset of assets) {
  await cp(join(root, asset), join(output, asset), { recursive: true });
}
