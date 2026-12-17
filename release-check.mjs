// Offline inventory only. Do not include in the Worker or run on untrusted checkouts.
import { lstat, open, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import checks from "./clip-checks.js";
import "./rules.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const launch = process.argv[2] ?? globalThis.VCTRules.dayKey();
function isDay(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
if (!isDay(launch) || process.argv.length > 3) {
  console.error("Usage: node release-check.mjs [YYYY-MM-DD]");
  process.exit(2);
}

// The same trusted data scripts as index.html. Never import editor drafts or backups.
globalThis.window = {};
await import("./puzzles.js");
await import("./players.js");
await import("./intel.js");
const { PUZZLES, PLAYERS, INTEL, FIRST_DAY } = globalThis.window;
delete globalThis.window;

const errors = [];
const limited = [];
const durations = [];
let padded = 0;
const dates = new Set(), ids = new Set(), clips = new Set();
const roster = new Set(PLAYERS.map(p => p.id));
const populated = value => typeof value === "string" && value.trim().length > 0;

// Match case even on Windows. Reject symlinks and LFS pointer files.
async function inventory(dir, pattern) {
  const folder = join(root, dir);
  const info = await lstat(folder).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info?.isDirectory()) return new Set();
  const files = await readdir(folder, { withFileTypes: true });
  return new Set(files.filter(f => f.isFile() && pattern.test(f.name)).map(f => dir + "/" + f.name));
}
const videos = await inventory("clips", /^clip-\d+\.mp4$/);
const images = await inventory("stills", /^\d+\.jpg$/);
// Read only MP4 box headers, skipping the potentially large media data by offset.
async function movieDuration(handle, size) {
  const header = Buffer.alloc(48);
  let insideMovie = false;
  for (let at = 0, count = 0; at + 8 <= size && count < 512; count++) {
    const { bytesRead } = await handle.read(header, 0, header.length, at);
    if (bytesRead < 8) return;
    const type = header.toString("latin1", 4, 8);
    const short = header.readUInt32BE(0);
    const skip = short === 1 ? 16 : 8;
    if (bytesRead < skip) return;
    const length = short === 1 ? Number(header.readBigUInt64BE(8)) : short || size - at;
    if (length < skip || length > size - at) return;
    if (!insideMovie && type === "moov") {
      insideMovie = true;
      size = at + length;
      at += skip;
      continue;
    }
    if (insideMovie && type === "mvhd") {
      const version = header[skip];
      if (version !== 0 && version !== 1) return;
      const scaleAt = skip + (version ? 20 : 12);
      if (Math.min(length, bytesRead) < scaleAt + (version ? 12 : 8)) return;
      const scale = header.readUInt32BE(scaleAt);
      const ticks = version ? Number(header.readBigUInt64BE(scaleAt + 4)) : header.readUInt32BE(scaleAt + 4);
      if (scale && Number.isSafeInteger(ticks)) return ticks / scale;
      return;
    }
    at += length;
  }
}

async function inspectAsset(file, inventory, kind) {
  if (!inventory.has(file)) return false;
  const handle = await open(join(root, file), "r");
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header);
    if (bytesRead < header.length) return false;
    if (kind === "mp4") {
      if (header.toString("latin1", 4, 8) !== "ftyp") return false;
      return await movieDuration(handle, (await handle.stat()).size);
    }
    return header[0] === 255 && header[1] === 216 && header[2] === 255;
  } finally {
    await handle.close();
  }
}

if (!isDay(FIRST_DAY) || !PUZZLES.length) errors.push("Check FIRST_DAY and schedule.");
for (const [index, puzzle] of PUZZLES.entries()) {
  const { id, date, player, clip, still } = puzzle;
  const report = issue => errors.push("#" + id + " " + issue);
  if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) report("Invalid or duplicate ID");
  if (!isDay(date) || dates.has(date)) report("Invalid or duplicate date " + date);
  ids.add(id);
  dates.add(date);
  for (const key of ["title", "summary", "map", "event", "agent"]) {
    if (!populated(puzzle[key])) report("Missing " + key);
  }
  for (const key of ["name", "team", "country", "region", "role"]) {
    if (!populated(player?.[key])) report("Missing player." + key);
  }
  if (!roster.has(player?.id)) report("Unknown player ID");
  for (const key of ["map", "agent", "event"]) {
    if (!Object.hasOwn(INTEL[key + "s"], puzzle[key])) report("Unknown " + key);
  }
  for (const issue of checks.issues(puzzle, PUZZLES.slice(0, index))) report(issue);
  if (!await inspectAsset(still, images, "jpg")) report("Missing or invalid JPEG " + still);
  if (typeof clip?.file === "string" && clip.file.startsWith("clips/")) {
    clips.add(clip.file);
    const seconds = await inspectAsset(clip.file, videos, "mp4");
    if (!seconds) report("Missing or unreadable MP4 " + clip.file);
    else {
      durations.push(seconds);
      // Full-file cuts have a small tail allowance. player.js clamps to the actual end.
      if (clip.start >= seconds || clip.end > seconds + 0.2) {
        report(clip.file + " ends at " + seconds.toFixed(3) + "s, requested " + clip.end + "s");
      } else if (clip.end > seconds) padded++;
    }
  } else {
    limited.push("#" + id);
    if (date >= launch) report("No hosted video clue for this scheduled play");
  }
}

const dayAfter = day => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
let gap = launch, days = 0;
while (dates.has(gap)) {
  days++;
  gap = dayAfter(gap);
}
console.log("Schedule:", PUZZLES.length, "puzzles. Latest:", [...dates].sort().at(-1));
console.log("Local inventory:", videos.size, "numbered MP4s,", clips.size, "referenced paths,", images.size, "numbered JPEGs.");
if (durations.length) console.log("Movie headers:", durations.length, "checked,", Math.min(...durations).toFixed(2), "to", Math.max(...durations).toFixed(2), "seconds.", padded, "end times clamped by up to 0.2s.");
if (limited.length) console.log("Limited demos without hosted video:", limited.join(", "));
console.log("Consecutive dates from", launch, "=", days, "• first gap", gap);
if (days < 14) {
  const missing = [];
  for (let day = launch, i = 0; i < 14; day = dayAfter(day), i++) {
    if (!dates.has(day)) missing.push(day);
  }
  errors.push("Below the 14-day planning target. Missing dates: " + missing.join(", "));
}
console.log("Manual review still required: verify answer, audio, masks, stills, clip boundaries and R2 playback. See LAUNCH.md.");
for (const issue of errors) console.error(issue);
if (errors.length) process.exitCode = 1;
