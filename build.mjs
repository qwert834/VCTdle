import { copyFile, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import schedule from "./puzzles.js";

const root = await realpath(dirname(fileURLToPath(import.meta.url)));
const output = join(root, "dist");
// Only these files may go online, even when building from a developer's checkout.
const files = [
  "_headers", "index.html", "style.css", "player.css", "arena.jpg", "crowd.jpg",
  "theme.js", "players.js", "puzzles.js", "intel.js", "popularity.js", "facts.js",
  "rules.js", "difficulty.js", "player.js", "saves.js", "game.js",
  "icons/light.png", "icons/night.png", "fonts/Anton-OFL.txt", "fonts/DINish-OFL.txt",
  "fonts/Anton-latin.woff2", "fonts/Anton-latin-ext.woff2",
  "fonts/DINish-Bold.woff2", "fonts/DINish-Medium.woff2",
];
const dates = new Set(), ids = new Set();
for (const { id, date, still, clip } of schedule.PUZZLES) {
  if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) throw Error("Bad or duplicate puzzle id " + id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date || dates.has(date)) {
    throw Error("Bad or duplicate date for puzzle " + id);
  }
  dates.add(date);
  ids.add(id);
  if (still !== "stills/" + id + ".jpg") throw Error("Expected numbered still for puzzle " + id);
  if (!Number.isFinite(clip.start) || clip.start < 0 || !Number.isFinite(clip.end) || clip.end <= clip.start) {
    throw Error("Invalid clip timing for puzzle " + id);
  }
  if (clip.file && !/^clips\/clip-\d+\.mp4$/.test(clip.file) &&
      clip.file !== "Most Iconic Clips in VCT History - havens8 (1080p).mp4") {
    throw Error("Unexpected clip path for puzzle " + id);
  }
  files.push(still);
}
for (const file of files) {
  const path = join(root, file);
  const info = await lstat(path);
  if (!info.isFile() || !info.size || info.size > 25 * 1024 * 1024 || await realpath(path) !== path) {
    throw Error("Unsafe or invalid public asset " + file);
  }
}
const previous = await lstat(output).catch(error => {
  if (error.code !== "ENOENT") throw error;
});
if (previous && (!previous.isDirectory() || await realpath(output) !== output)) throw Error("Unexpected dist location");
await rm(output, { recursive: true, force: true });
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
console.log("Built " + files.length + " public assets for " + ids.size + " puzzles.");
