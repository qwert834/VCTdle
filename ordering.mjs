import { createRemoteJWKSet, jwtVerify } from "jose";

let keys, issuer;
// Access protects /analytics. Verify its signed identity here too, including on alternate hosts.
export async function editorIdentity(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  const team = env.ACCESS_TEAM;
  if (!token || !/^[a-z0-9-]+$/.test(team || "") || !env.ACCESS_AUD || !env.SCHEDULE_EDITORS) return null;
  try {
    const domain = "https://" + team + ".cloudflareaccess.com";
    if (issuer !== domain) {
      keys = createRemoteJWKSet(new URL(domain + "/cdn-cgi/access/certs"));
      issuer = domain;
    }
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: env.ACCESS_AUD, algorithms: ["RS256"], requiredClaims: ["exp", "email"]
    });
    const email = payload.email.toLowerCase();
    return env.SCHEDULE_EDITORS.split(",").some(s => s.trim().toLowerCase() === email) ? email : null;
  } catch { return null; }
}

const latest = "SELECT revision, saved, editor, assignments FROM schedule_history ORDER BY revision DESC";
const byDate = (a,b) => a.date.localeCompare(b.date);

// Each snapshot permutes existing slots. New puzzle IDs keep their initial dates.
export function resolveSchedule(base, row) {
  const dates = new Map(row ? JSON.parse(row.assignments) : []);
  const puzzles = base.puzzles.map(p => dates.has(p.id) ? { ...p, date: dates.get(p.id) } : p).sort(byDate);
  const slots = new Set(base.puzzles.map(p => p.date));
  const ids = new Set(puzzles.map(p => p.id));
  if (ids.size !== puzzles.length || [...dates.keys()].some(id => !ids.has(id)) ||
      puzzles.some(p => !Number.isSafeInteger(p.id) || !slots.delete(p.date))) {
    throw new Error("Schedule does not match deployed puzzles");
  }
  return { ...base, puzzles, revision: row?.revision ?? 0 };
}

export async function loadSchedule(db, base) {
  return resolveSchedule(base, await db.prepare(latest + " LIMIT 1").first());
}

export async function editorData(db, base, locked) {
  const { results } = await db.prepare(latest + " LIMIT 10").all();
  const schedule = resolveSchedule(base, results[0]);
  const future = schedule.puzzles.filter(p => p.date > locked);
  const ids = new Set(future.map(p => p.id));
  const history = [...results, null].map(row => {
    const order = resolveSchedule(base, row).puzzles.filter(p => ids.has(p.id)).map(p => p.id);
    return { label: row ? "#" + row.revision + " · " + row.saved + " UTC · " + row.editor : "Original order", order };
  });
  return { ...schedule, editor: { history, locked, revision: schedule.revision, slots: future.map(p => p.date) } };
}

export async function saveOrder(request, db, base, editor, locked, boundary) {
  const reply = (message, status) => Response.json({ message }, { status, headers: { "Cache-Control":"no-store" } });
  const conflict = () => reply("The schedule changed or a puzzle locked. Reload before editing.", 409);
  const bytes = new Uint8Array(32768);
  let length = 0;
  if (request.body) for await (const chunk of request.body) {
    if (length + chunk.length > bytes.length) return reply("Order too large.", 413);
    bytes.set(chunk, length);
    length += chunk.length;
  }
  let input;
  try { input = JSON.parse(new TextDecoder().decode(bytes.subarray(0,length))); }
  catch { return reply("Invalid order.", 400); }
  const { revision, order, slots } = input ?? {};
  const current = await loadSchedule(db, base);
  const future = current.puzzles.filter(p => p.date > locked);
  if (revision !== current.revision || JSON.stringify(slots) !== JSON.stringify(future.map(p => p.date))) return conflict();
  const remaining = new Set(future.map(p => p.id));
  if (!Array.isArray(order) || order.length !== future.length || order.some(id => !remaining.delete(id)) ||
      order.every((id,i) => id === future[i].id)) return reply("Choose a different order of upcoming puzzles.", 400);
  const entries = current.puzzles.filter(p => p.date <= locked).map(p => [p.id,p.date]);
  order.forEach((id,i) => entries.push([id,slots[i]]));
  // Check both revision and the release cutoff inside the same SQLite statement.
  const result = await db.prepare(`INSERT INTO schedule_history(revision, editor, assignments)
    SELECT ?1 + 1, ?2, ?3 WHERE ?1 = COALESCE((SELECT MAX(revision) FROM schedule_history),0)
    AND datetime('now','+1 minute') < ?4`)
    .bind(revision, editor, JSON.stringify(entries), boundary(slots[0])).run();
  return result.meta.changes === 1 ? reply("Order saved.", 200) : conflict();
}
