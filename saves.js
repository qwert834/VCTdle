// Guest history stays on this origin. Only puzzle records belong in a backup.
globalThis.VCTSaves = (() => {
  "use strict";
  const key = p => `guess-the-pro:daily:${p.date}:${p.id}`;
  const maxBytes = 5 * 1024 * 1024;
  const check = ok => { if (!ok) throw new Error("Invalid history"); };
  const record = value => value && typeof value === "object" && !Array.isArray(value);

  // Rebuild from primitives. Never import DOM properties, URLs or arbitrary storage keys.
  function sanitize(value) {
    check(record(value) && Array.isArray(value.guesses));
    check([undefined, "Solved", "Missed"].includes(value.finished));
    check([undefined, "won", "lost"].includes(value.dailyResult));
    check(value.dailyStarted === undefined || typeof value.dailyStarted === "boolean");
    const guesses = value.guesses.map(g => {
      if (g === null) return null;
      check(record(g) && [g.key, g.name].every(s => typeof s === "string" && s.length && s.length <= 160));
      return { key: g.key, name: g.name };
    });
    const clean = { guesses };
    if (value.dailyStarted) clean.dailyStarted = true;
    if (value.dailyResult) clean.dailyResult = value.dailyResult;
    if (value.finished === "Solved" || value.dailyResult === "won") {
      check(guesses.at(-1));
      clean.finished = "Solved";
    }
    return clean;
  }

  function create(storage, released, warn) {
    const known = new Map(released.map(p => [key(p), p]));
    const temporary = new Map();
    let unavailable = !storage;
    const blocked = () => warn("Storage is blocked. Progress lasts only in this tab. Export before leaving.");
    if (!storage) blocked();
    function raw(k) {
      if (temporary.has(k)) return temporary.get(k);
      try { return storage.getItem(k); }
      catch {
        unavailable = true;
        blocked();
        return null;
      }
    }
    function read(p) {
      const text = raw(key(p));
      if (text !== null) {
        try { return sanitize(JSON.parse(text)); }
        catch { warn("A damaged save was skipped. Playing that puzzle will replace its save."); }
      }
      return { guesses: [] };
    }
    function write(p, game) {
      const k = key(p), text = JSON.stringify(sanitize(game));
      try {
        if (unavailable) throw new Error();
        storage.setItem(k, text);
        temporary.delete(k);
      } catch {
        temporary.set(k, text);
        warn("Progress is temporary. Export it before leaving, then check available storage.");
      }
    }
    function backup() {
      const games = [];
      for (const [k, p] of known) {
        const game = read(p);
        if (game.guesses.length) games.push({ key: k, game });
      }
      return JSON.stringify({ format: "VCTdle", version: 1, games });
    }
    function preview(text) {
      check(text.length <= maxBytes);
      const data = JSON.parse(text);
      check(data?.format === "VCTdle" && data.version === 1 && Array.isArray(data.games));
      check(data.games.length <= known.size);
      const seen = new Set(), additions = [];
      let turns = 0;
      for (const entry of data.games) {
        check(record(entry) && known.has(entry.key) && !seen.has(entry.key));
        seen.add(entry.key);
        const game = sanitize(entry.game);
        turns += game.guesses.length;
        check(game.guesses.length > 0 && game.guesses.length <= 5000 && turns <= 50000);
        if (raw(entry.key) === null) additions.push([entry.key, JSON.stringify(game)]);
      }
      return { additions, skipped: seen.size - additions.length };
    }
    function merge(plan) {
      // Recheck after confirmation. Never replace a local game.
      if (unavailable) throw new Error("Storage unavailable");
      const added = [];
      try {
        for (const [k, value] of plan.additions) {
          if (!known.has(k) || raw(k) !== null) continue;
          if (unavailable) throw new Error("Storage unavailable");
          storage.setItem(k, value);
          added.push([k, value]);
        }
        return added.length;
      } catch (error) {
        for (const [k, value] of added) if (storage.getItem(k) === value) storage.removeItem(k);
        throw error;
      }
    }
    function reset() {
      for (const k of known.keys()) {
        if (storage) storage.removeItem(k);
        temporary.delete(k);
      }
    }
    return { read, write, backup, preview, merge, reset };
  }
  return { create, key, maxBytes };
})();
