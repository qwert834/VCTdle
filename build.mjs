import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const output = resolve(root, "dist");
const excludedVideo = "Most Iconic Clips in VCT History - havens8 (1080p).mp4";

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

async function copySite(source, target) {
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    const pathFromRoot = relative(root, from).replaceAll("\\", "/");

    if (pathFromRoot === "dist" || pathFromRoot === "clips" || pathFromRoot === ".git" || pathFromRoot.startsWith(".git/")) continue;
    if (entry.isDirectory()) {
      await mkdir(to, { recursive: true });
      await copySite(from, to);
    } else if (entry.isFile() && entry.name !== excludedVideo) {
      await cp(from, to);
    }
  }
}

await copySite(root, output);
