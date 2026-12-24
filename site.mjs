// What Cloudflare runs: worker.js with the full puzzle schedule, which build.mjs writes to schedule.mjs.
// Keeping it in the code instead of in dist means nobody can download the answers of upcoming puzzles.
import worker from "./worker.js";
import SCHEDULE from "./schedule.mjs";
import { dashboard, careerRanks } from "./analytics.mjs";

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/analytics") return dashboard(request, env, SCHEDULE);
    if (path === "/api/career") return careerRanks(request, env.RESULTS, SCHEDULE.puzzles);
    return worker.fetch(request, { ...env, SCHEDULE });
  },
};
