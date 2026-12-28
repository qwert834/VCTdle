// What Cloudflare runs: worker.js with the full puzzle schedule, which build.mjs writes to schedule.mjs.
// Keeping it in the code instead of in dist means nobody can download the answers of upcoming puzzles.
import worker, { releaseDay } from "./worker.js";
import SCHEDULE from "./schedule.mjs";
import { dashboard, careerRanks } from "./analytics.mjs";
import { loadSchedule } from "./ordering.mjs";
import { accounts, isAccountPath, refuseResult } from "./accounts.mjs";

// Only the released subset matters for public routes. It cannot change until
// the next release. Never reuse a cached future order across that boundary.
let cached;
async function publicSchedule(db) {
  const day = releaseDay();
  if (cached?.day === day) return cached.schedule;
  const schedule = await loadSchedule(db, SCHEDULE);
  if (releaseDay() !== day) return publicSchedule(db);
  schedule.puzzles = schedule.puzzles.filter(p => p.date <= day);
  cached = { day, schedule };
  return schedule;
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/analytics") return dashboard(request, env, SCHEDULE);
    const needsDates = ["/puzzles.js", "/api/career", "/api/start", "/api/share", "/api/arrival", "/api/result"].includes(path)
      || path.startsWith("/clips/") || isAccountPath(path);
    if (!needsDates) return worker.fetch(request, env);
    let schedule;
    try { schedule = await publicSchedule(env.RESULTS); }
    catch { return new Response("Schedule unavailable", { status: 503, headers: { "Cache-Control":"no-store" } }); }
    if (path === "/api/career") return careerRanks(request, env.RESULTS, schedule.puzzles);
    const site = { ...env, SCHEDULE: schedule };
    if (isAccountPath(path)) return accounts(request, site);
    if (path === "/api/result") {
      try {
        const refused = await refuseResult(request, site);
        if (refused) return refused;
      } catch (error) { console.error("Accounts: " + error.message); } // guests can still finish their games
    }
    return worker.fetch(request, site);
  },
};
