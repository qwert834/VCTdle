const latest = "SELECT revision, saved, assignments FROM schedule_history ORDER BY revision DESC";
const byDate = (a,b) => a.date.localeCompare(b.date);
export const RANKS = ["Iron","Bronze","Silver","Gold","Platinum","Diamond","Ascendant","Immortal","Radiant"];
const prediction = p => RANKS.includes(p.prediction) ? p.prediction : null;

// Each snapshot permutes existing slots. New puzzle IDs keep their initial dates.
export function resolveSchedule(base, row) {
  // Older snapshots contain [id,date]. A third field overrides the initial
  // prediction for that play, with null selecting automatic difficulty.
  const dates = new Map();
  for (const [id,date,rank] of row ? JSON.parse(row.assignments) : []) {
    if (rank !== undefined && rank !== null && !RANKS.includes(rank)) throw new Error("Invalid prediction");
    dates.set(id, rank === undefined ? {date} : {date, prediction:rank});
  }
  const puzzles = base.puzzles.map(p => dates.has(p.id) ? { ...p, ...dates.get(p.id) } : p).sort(byDate);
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
    const plays = resolveSchedule(base, row).puzzles.filter(p => ids.has(p.id));
    const predictions = Object.fromEntries(plays.map(p => [p.id,prediction(p)]));
    return { label: row ? "#" + row.revision + " · " + row.saved + " UTC" : "Original schedule",
      order: plays.map(p => p.id), predictions };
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
  const { revision, order, slots, predictions = {} } = input ?? {};
  const current = await loadSchedule(db, base);
  const future = current.puzzles.filter(p => p.date > locked);
  if (revision !== current.revision || JSON.stringify(slots) !== JSON.stringify(future.map(p => p.date))) return conflict();
  const ranks = new Map(future.map(p => [String(p.id),prediction(p)]));
  const remaining = new Set(future.map(p => p.id));
  if (!Array.isArray(order) || order.length !== future.length || order.some(id => !remaining.delete(id)))
    return reply("Invalid order.", 400);
  if (!predictions || typeof predictions !== "object" || Array.isArray(predictions))
    return reply("Invalid predictions.",400);
  for (const [id,rank] of Object.entries(predictions)) {
    if (!ranks.has(id) || (rank !== null && !RANKS.includes(rank))) return reply("Invalid prediction.",400);
    ranks.set(id,rank);
  }
  if (future.every((p,i) => order[i] === p.id && ranks.get(String(p.id)) === prediction(p)))
    return reply("No changes.",400);
  const initial = new Map(base.puzzles.map(p => [p.id,prediction(p)]));
  const entry = (id,date,rank) => rank === null && !initial.get(id) ? [id,date] : [id,date,rank];
  const entries = current.puzzles.filter(p => p.date <= locked).map(p => entry(p.id,p.date,prediction(p)));
  order.forEach((id,i) => entries.push(entry(id,slots[i],ranks.get(String(id)))));
  // Check both revision and the release cutoff inside the same SQLite statement.
  const result = await db.prepare(`INSERT INTO schedule_history(revision, editor, assignments)
    SELECT ?1 + 1, ?2, ?3 WHERE ?1 = COALESCE((SELECT MAX(revision) FROM schedule_history),0)
    AND datetime('now','+1 minute') < ?4`)
    .bind(revision, editor, JSON.stringify(entries), boundary(slots[0])).run();
  return result.meta.changes === 1 ? reply("Schedule saved.", 200) : conflict();
}
