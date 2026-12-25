// Wingman's bullet hell, which opens from the mascot in the corner.
// create() and step() are the rules, without any drawing. The rest draws them on the canvas and handles the popup.
(() => {
  // The canvas in its own units. The arena is the box that the drawn line goes around. The space around it is where the
  // off-screen projectiles (Chamber's bullet and Omen's blind) show up before they fire.
  const W = 700, H = 724;
  const ARENA = { x: 75, y: 140, size: 550 };
  const LEFT = ARENA.x, RIGHT = ARENA.x + ARENA.size, TOP = ARENA.y, BOTTOM = ARENA.y + ARENA.size;
  // The inside of the drawn line in icons/bullet-hell-arena.png, from the arena's top left corner. It was drawn
  // for an arena of 400. The player and the knives go up to this line, not to the straight box.
  const GROW = ARENA.size / 400;
  const DRAWN = "M404 200L404 213L403 227L404 241L404 255L403 269L401 283L400 299L400 315L399 333L400 353L400 375L399 399L379 404L357 405L337 405L318 405L301 405L285 405L270 405L255 405L241 406L227 406L214 406L200 406L187 405L173 406L159 406L145 406L130 406L115 406L99 405L82 404L64 404L44 403L24 401L3 397L-1 376L-1 354L-4 336L-6 319L-8 303L-9 286L-10 271L-13 257L-14 243L-16 228L-16 214L-16 200L-15 186L-15 172L-16 157L-16 142L-14 127L-12 112L-10 96L-8 80L-5 63L-3 44L-2 23L1 1L24 0L49 3L69 5L86 3L102 2L117 0L132 1L147 1L160 1L174 1L187 1L200 1L213 2L226 1L240 1L253 1L268 1L283 0L299 -1L316 -1L335 -2L356 -3L377 -2L397 3L400 25L399 47L399 67L400 84L401 101L402 116L402 132L403 146L404 159L404 173L405 187Z";
  const LINE = [...DRAWN.matchAll(/(-?\d+) (-?\d+)/g)].map(([, x, y]) => ({ x: LEFT + x * GROW, y: TOP + y * GROW }));
  const ROOM = 15; // between the middle of the player and the line
  const EDGE = 36; // how far outside the arena the warnings sit
  const SPEED = 200, HIT = 6.9, FACE = 32; // the player's speed, a hit area smaller than the face, and the face's width
  const LAST = 0.85; // the hit area is 15% smaller on the last heart
  const HURT = { slow: 0.75, time: 0.8 }; // a hit slows the player to 75% for a moment, but not their dash
  const DASH = { speed: 640, life: 0.15, wait: 2.4, lines: 0.36 };
  const HEARTS = 5; // a knife or a pulse costs one, and Chamber's bullet all of them
  const MOLLY = { radius: 62, flight: 1, life: 1.5, pulse: 0.45, every: 15, most: 8 }; // long enough for three pulses
  const SEIZE = { radius: 78, windup: 0.35, flight: 1.2, open: 0.35, life: 5, miss: 0.3, slow: 0.55, every: 30, most: 4 };
  const CHAMBER = { warn: 1.4, speed: 2200, trail: 0.5, width: 20, every: 15, most: 10 };
  const OMEN = { warn: 1.1, speed: 430, radius: 26, blind: 3, most: 3 };
  // Now and then Wingman comes down into the arena, spins and throws knives all around, while the other attacks wait.
  const VISIT = { arrive: 1.3, ready: 0.2, shoot: 6, leave: 1.1, reach: 30, turns: 5, tightest: 5 }; // every visit is tighter than the last, up to the fifth
  // A mini Wingman joins after half a minute. It goes from one simple pattern to another without a break, and never aims at the player.
  const MINI = { from: 30, turn: 9, slide: 0.6, pattern: 3.5, speed: 190, near: 40 };
  const SIDES = ["left", "right", "top", "bottom"];

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const mix = (from, to, amount) => from + (to - from) * amount;
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  // Whether a point is inside the drawn line, and the nearest point on it
  function toLine(p) {
    let inside = false, near = null, best = Infinity;
    LINE.forEach((a, i) => {
      const b = LINE[(i + 1) % LINE.length], dx = b.x - a.x, dy = b.y - a.y;
      if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (p.y - a.y) / dy * dx) inside = !inside;
      const part = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
      const on = { x: a.x + dx * part, y: a.y + dy * part }, away = far(on, p);
      if (away < best) { best = away; near = on; }
    });
    return { inside, near, away: best };
  }
  // Pushes the player back from the line, so that they slide along it
  function keepInside(p) {
    p.x = clamp(p.x, LEFT - 30, RIGHT + 30);
    p.y = clamp(p.y, TOP - 30, BOTTOM + 30);
    for (let i = 0; i < 6; i++) {
      const { inside, near, away } = toLine(p);
      if (inside && away >= ROOM - 0.01) return;
      const push = (inside ? ROOM : -ROOM) / (away || 1);
      p.x = near.x + (p.x - near.x) * push;
      p.y = near.y + (p.y - near.y) * push;
    }
  }
  // Where the line is on the left (-1) or right (1) side at this height
  function sideLine(y, side) {
    let x = W / 2;
    LINE.forEach((a, i) => {
      const b = LINE[(i + 1) % LINE.length];
      if ((a.y > y) === (b.y > y)) return;
      const at = a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x);
      if ((at - x) * side > 0) x = at;
    });
    return x;
  }
  const inArena = p => (p.x > LEFT + 10 && p.x < RIGHT - 10 && p.y > TOP + 10 && p.y < BOTTOM - 10) || toLine(p).inside;

  function create(random = Math.random) {
    return {
      random, time: 0, hearts: HEARTS, safe: 0, slowed: 0, burnt: null, blind: 0, tether: null, over: false,
      dash: 0, rest: 0, way: { x: 0, y: -1 }, dashed: { x: 0, y: -1 }, // time left of a dash and until the next one, and which way the player last moved and dashed
      player: { x: W / 2, y: TOP + ARENA.size * 0.65 }, boss: { x: W / 2, y: 78 }, visit: null, visits: 0, mini: null,
      knives: [], queue: [], shot: 0.6, mollies: [], seizes: [], osps: [],
      // When each attack comes next. They join one at a time.
      next: { knives: 1, molly: 5, omen: 9, visit: 12, chamber: 13, seize: 18 },
    };
  }

  const hitArea = g => g.hearts === 1 ? HIT * LAST : HIT;

  // The short safe time after a hit doesn't cover the next pulses of the molly that did it.
  function hurt(g, damage = 1, molly = null) {
    const safe = g.safe > 0 && !(molly && molly === g.burnt);
    if ((safe || g.dash > 0) && damage < HEARTS) return; // a dash goes through everything but Chamber's bullet
    g.burnt = molly;
    g.hearts = Math.max(0, g.hearts - damage);
    g.safe = 0.8;
    g.slowed = HURT.time;
    if (!g.hearts) g.over = true;
  }

  // Straight down is 0, and positive angles go right.
  const knife = (g, angle, speed) => g.knives.push({ x: g.boss.x, y: g.boss.y + 20, vx: Math.sin(angle) * speed, vy: Math.cos(angle) * speed });

  // He never stops throwing: one knife after another, sweeping from side to side
  function streamKnives(g, hard) {
    const spinning = g.visit && g.visit.age >= VISIT.arrive && g.visit.age < VISIT.arrive + VISIT.ready + VISIT.shoot;
    if (spinning || g.time < g.shot) return;
    knife(g, Math.sin(g.time * 1.7) * 0.95, mix(215, 300, hard));
    g.shot = g.time + mix(0.16, 0.1, hard);
  }

  // It walks up and down beside the arena, then slides off the paper and comes back on the other side. It keeps going while
  // Wingman is in the arena, and holds a knife that would start on top of the player.
  function stepMini(g, dt) {
    if (g.time < MINI.from) return;
    g.mini ??= { x: 0, y: 0, side: g.random() < 0.5 ? -1 : 1, turn: 0, age: 0, shot: 0, until: 0, kind: -1, way: 1, count: 0 };
    const m = g.mini;
    m.age += dt;
    m.turn += dt;
    if (m.turn >= MINI.turn) { m.turn -= MINI.turn; m.side = -m.side; }
    const off = Math.max(0, 1 - m.turn / MINI.slide, 1 - (MINI.turn - m.turn) / MINI.slide);
    m.y = TOP + ARENA.size / 2 - Math.sin(m.turn / MINI.turn * Math.PI * 2) * 210;
    m.x = sideLine(m.y, m.side) + m.side * (24 + 90 * off * off);
    if (off || m.age < m.shot) return;
    if (m.age >= m.until) { // on to another pattern, never the same one twice in a row
      m.kind = m.kind < 0 ? Math.floor(g.random() * 4) : (m.kind + 1 + Math.floor(g.random() * 3)) % 4;
      m.way = g.random() < 0.5 ? -1 : 1;
      m.count = 0;
      m.until = m.age + MINI.pattern;
    }
    const n = m.count++;
    // Straight into the arena is 0, and positive angles go down.
    const throwIn = angle => {
      const from = { x: m.x - m.side * 32, y: m.y };
      if (far(from, g.player) < MINI.near) return;
      g.knives.push({ ...from, vx: -m.side * Math.cos(angle) * MINI.speed, vy: Math.sin(angle) * MINI.speed, small: true, inside: true });
    };
    if (m.kind === 0) { // a slow sweep from side to side
      throwIn(m.way * Math.sin(n * 0.5) * 0.9);
      m.shot = m.age + 0.32;
    } else if (m.kind === 1) { // small fans, leaning one way and then the other
      for (const i of [-1, 0, 1]) throwIn(m.way * (n % 2 ? 0.25 : -0.25) + i * 0.35);
      m.shot = m.age + 0.95;
    } else if (m.kind === 2) { // pairs that open like a V
      const wide = 0.15 + (n % 5) * 0.2;
      throwIn(wide); throwIn(-wide);
      m.shot = m.age + 0.65;
    } else { // one here, one there
      throwIn((g.random() - 0.5) * 1.9);
      m.shot = m.age + 0.36;
    }
  }

  // Fans, quick sweeps and walls, on top of the stream
  function throwKnives(g, hard) {
    const speed = mix(215, 320, hard), kind = Math.floor(g.random() * 3);
    const aim = Math.atan2(g.player.x - g.boss.x, g.player.y - g.boss.y - 20);
    if (kind === 0) { // a fan at the player
      const count = 5 + 2 * Math.round(hard * 2);
      for (let i = 0; i < count; i++) knife(g, aim + (i - (count - 1) / 2) * 0.195, speed);
    } else if (kind === 1) { // one after another, from side to side
      const count = Math.round(mix(11, 16, hard)), way = g.random() < 0.5 ? -1 : 1;
      for (let i = 0; i < count; i++) g.queue.push({ at: g.time + i * 0.07, angle: way * mix(-0.95, 0.95, i / (count - 1)), speed });
    } else { // a wide wall, shifted at random so that the gaps move
      const count = Math.round(mix(10, 13, hard)), gap = 2 / count, shift = g.random() * gap;
      for (let i = 0; i < count; i++) knife(g, -1 + shift + i * gap, speed * 0.85);
    }
  }

  function startVisit(g) {
    // In the upper middle of the arena, but never right on top of the player
    const spots = [0, -90, 90].map(x => ({ x: W / 2 + x, y: TOP + ARENA.size * 0.42 }));
    const to = spots.find(s => far(s, g.player) > 120) ?? spots[1];
    g.visit = { age: 0, to, kind: Math.floor(g.random() * 3), turn: g.random() < 0.5 ? -1 : 1, thrown: 0, tight: Math.min(1, g.visits++ / (VISIT.tightest - 1)) };
  }

  // What Wingman throws while he spins. Each kind goes on at its own pace.
  function spinAttack(g, hard) {
    const v = g.visit, shooting = v.age - VISIT.arrive - VISIT.ready;
    const from = (angle, speed, bend = 0) => g.knives.push({ x: g.boss.x + Math.cos(angle) * 26, y: g.boss.y + Math.sin(angle) * 26, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, bend, small: true, inside: true });
    const pace = [mix(0.138, 0.1, v.tight), mix(0.041, 0.023, v.tight), mix(0.8, 0.58, v.tight)][v.kind];
    while (v.thrown * pace <= shooting && shooting < VISIT.shoot) {
      const n = v.thrown++;
      if (v.kind === 0) { // spiral arms that turn
        const arms = 4 + Math.round(v.tight * 2);
        for (let i = 0; i < arms; i++) from(v.turn * n * pace * 0.96 + i * Math.PI * 2 / arms, mix(150, 175, hard));
      } else if (v.kind === 1) { // a sunflower: every knife is a golden angle further round than the last
        from(v.turn * n * Math.PI * (3 - Math.sqrt(5)), mix(125, 150, hard));
      } else { // rings, which curve one way and then the other
        const count = Math.round(mix(16, 24, v.tight)), bend = n % 2 ? 0.55 : -0.55;
        for (let i = 0; i < count; i++) from((i + (n % 2) / 2) * Math.PI * 2 / count, mix(145, 170, hard), bend);
      }
    }
  }

  // Lands close to the player, so standing still is never safe.
  function landing(g, spread) {
    const near = (n, low, high) => clamp(n + (g.random() - 0.5) * spread, low + 30, high - 30);
    return { x: near(g.player.x, LEFT, RIGHT), y: near(g.player.y, TOP, BOTTOM) };
  }

  // Tejo's mollies and Fade's seizes: one at first, and one more with every so many seconds, up to the most on the board.
  // The first one is for the player, and the others land apart from it.
  function throwAtArena(g, list, kind, spread, delay) {
    const count = Math.min(1 + Math.floor(g.time / kind.every), kind.most - list.length), room = kind.radius * 0.8;
    for (let i = 0; i < count; i++) {
      let to = landing(g, spread);
      for (let tries = 0; i && tries < 30; tries++) {
        to = { x: LEFT + room + g.random() * (ARENA.size - 2 * room), y: TOP + room + g.random() * (ARENA.size - 2 * room) };
        if (list.every(m => far(m, to) > kind.radius * 2.1)) break;
      }
      list.push({ from: { ...g.boss }, ...to, age: -i * delay, pulses: 0 });
    }
  }

  function offScreen(g, kind, count) {
    const first = Math.floor(g.random() * 4);
    for (let i = 0; i < count; i++) {
      const side = SIDES[(first + i) % 4], across = side === "left" || side === "right";
      const middle = across ? g.player.y : g.player.x, start = across ? TOP : LEFT;
      // The first one is on the player, and the others are anywhere.
      const lane = i ? start + 20 + g.random() * (ARENA.size - 40) : clamp(middle + (g.random() - 0.5) * 30, start + 14, start + ARENA.size - 14);
      g.osps.push({ kind, side, lane, age: 0, hit: false });
    }
  }

  // Chamber's bullets fly along a line right across the arena, straight or diagonal. They start with one, and get one
  // more with every so many seconds. The first goes through the player, and there is always a safe spot close by.
  function throwBullets(g) {
    const count = Math.min(1 + Math.floor(g.time / CHAMBER.every), CHAMBER.most), p = g.player;
    // Spots the player can get to in time, even when slowed down or held by the tether
    let safe = [];
    const middle = g.tether ?? p, reach = g.tether ? SEIZE.radius - 6 : 130;
    for (let x = -reach; x <= reach; x += 12) for (let y = -reach; y <= reach; y += 12) {
      const spot = { x: middle.x + x, y: middle.y + y };
      if (Math.hypot(x, y) <= reach && spot.x > LEFT + 15 && spot.x < RIGHT - 15 && spot.y > TOP + 15 && spot.y < BOTTOM - 15) safe.push(spot);
    }
    const first = Math.floor(g.random() * 8);
    for (let i = 0; i < count; i++) {
      for (let tries = 0; tries < 20; tries++) {
        // Every other one is diagonal, give or take a little.
        const turn = (first + i + 2 * Math.floor(g.random() * 4)) % 8, angle = turn * Math.PI / 4 + (turn % 2 ? (g.random() - 0.5) * 0.4 : 0);
        const dx = Math.cos(angle), dy = Math.sin(angle);
        const through = i ? { x: LEFT + 20 + g.random() * (ARENA.size - 40), y: TOP + 20 + g.random() * (ARENA.size - 40) } : { x: p.x, y: p.y };
        const left = safe.filter(spot => Math.abs((spot.x - through.x) * dy - (spot.y - through.y) * dx) > CHAMBER.width / 2 + HIT + 4);
        if (!left.length) continue;
        safe = left;
        // How far it is from that point to the edge, backwards and forwards
        const edge = way => Math.min(
          Math.abs(dx) < 1e-6 ? Infinity : ((dx * way > 0 ? RIGHT + EDGE : LEFT - EDGE) - through.x) / (dx * way),
          Math.abs(dy) < 1e-6 ? Infinity : ((dy * way > 0 ? BOTTOM + EDGE : TOP - EDGE) - through.y) / (dy * way));
        const back = edge(-1);
        g.osps.push({ kind: "chamber", x: through.x - dx * back, y: through.y - dy * back, angle, long: back + edge(1), age: -i * 0.08 });
        break;
      }
    }
  }

  // Where an off-screen projectile is: along is how far it has gone from its warning spot.
  function spot(o, along = 0) {
    if (o.side === "left") return { x: LEFT - EDGE + along, y: o.lane };
    if (o.side === "right") return { x: RIGHT + EDGE - along, y: o.lane };
    if (o.side === "top") return { x: o.lane, y: TOP - EDGE + along };
    return { x: o.lane, y: BOTTOM + EDGE - along };
  }

  function due(g, name, wait) {
    if (g.time < g.next[name]) return false;
    g.next[name] = g.time + wait * (0.85 + g.random() * 0.3);
    return true;
  }

  // Dashes the way the player last moved, unless it's still recharging.
  function dash(g) {
    if (g.over || g.rest > 0) return false;
    g.dash = DASH.life;
    g.dashed = { ...g.way };
    g.rest = DASH.wait;
    return true;
  }

  // move is { x, y } from the keys, each from -1 to 1. drag is how far a finger or the mouse still wants to move the player.
  function step(g, dt, move = { x: 0, y: 0 }, drag = { x: 0, y: 0 }) {
    if (g.over) return;
    g.time += dt;
    g.safe = Math.max(0, g.safe - dt);
    g.blind = Math.max(0, g.blind - dt);
    g.slowed = Math.max(0, g.slowed - dt);
    const hard = Math.min(1, g.time / 80), p = g.player;
    const home = { x: W / 2 + Math.sin(g.time * 0.9) * 90, y: 78 };
    if (g.visit) {
      g.visit.age += dt;
      const leaving = g.visit.age - VISIT.arrive - VISIT.ready - VISIT.shoot;
      const part = clamp(leaving > 0 ? 1 - leaving / VISIT.leave : g.visit.age / VISIT.arrive, 0, 1), smooth = part * part * (3 - 2 * part);
      g.boss.x = mix(home.x, g.visit.to.x, smooth);
      g.boss.y = mix(home.y, g.visit.to.y, smooth);
      spinAttack(g, hard);
      if (leaving >= VISIT.leave) g.visit = null;
    } else {
      g.boss.x = home.x;
      g.boss.y = home.y;
    }

    // The player
    const slow = g.tether ? SEIZE.slow : 1, reach = SPEED * slow * (g.slowed > 0 ? HURT.slow : 1) * dt, length = Math.hypot(move.x, move.y);
    g.rest = Math.max(0, g.rest - dt);
    if (g.dash > 0) {
      const part = Math.min(dt, g.dash);
      p.x += g.way.x * DASH.speed * slow * part;
      p.y += g.way.y * DASH.speed * slow * part;
      g.dash = Math.max(0, g.dash - dt);
    } else if (length) {
      g.way = { x: move.x / length, y: move.y / length };
      p.x += move.x / Math.max(1, length) * reach;
      p.y += move.y / Math.max(1, length) * reach;
    } else {
      const wanted = Math.hypot(drag.x, drag.y);
      if (wanted) {
        g.way = { x: drag.x / wanted, y: drag.y / wanted };
        // A finger can move faster than the keys, but it is slowed down just the same.
        const part = Math.min(1, reach * 2.2 / wanted), dx = drag.x * part, dy = drag.y * part;
        p.x += dx; p.y += dy; drag.x -= dx; drag.y -= dy;
      }
    }
    if (g.tether) {
      const away = far(p, g.tether);
      if (away > SEIZE.radius) {
        p.x = g.tether.x + (p.x - g.tether.x) * SEIZE.radius / away;
        p.y = g.tether.y + (p.y - g.tether.y) * SEIZE.radius / away;
      }
    }
    keepInside(p);

    // Bumping into Wingman hurts as well
    if (g.visit && far(p, g.boss) < VISIT.reach + hitArea(g)) hurt(g);

    // New attacks. They wait while Wingman is in the arena, or is about to come down.
    if (g.visit || g.time >= g.next.visit) {
      for (const name in g.next) if (name !== "visit") g.next[name] += dt;
      if (!g.visit && !g.seizes.length && due(g, "visit", mix(27, 21, hard))) startVisit(g);
    }
    streamKnives(g, hard);
    stepMini(g, dt);
    if (due(g, "knives", mix(1.3, 0.75, hard))) throwKnives(g, hard);
    if (due(g, "molly", mix(6, 3.4, hard))) throwAtArena(g, g.mollies, MOLLY, 90, 0.1);
    if (due(g, "seize", mix(13, 9, hard))) throwAtArena(g, g.seizes, SEIZE, 70, 0);
    if (due(g, "omen", mix(7.5, 3, hard))) offScreen(g, "omen", 1 + Math.floor(hard * (OMEN.most - 1)));
    if (due(g, "chamber", mix(8, 4.2, hard))) throwBullets(g);

    // Jett's knives
    g.queue = g.queue.filter(k => k.at > g.time || (knife(g, k.angle, k.speed), false));
    g.knives = g.knives.filter(k => {
      if (k.bend) {
        const turn = k.bend * dt, vx = k.vx;
        k.vx = vx * Math.cos(turn) - k.vy * Math.sin(turn);
        k.vy = vx * Math.sin(turn) + k.vy * Math.cos(turn);
      }
      k.x += k.vx * dt;
      k.y += k.vy * dt;
      if (far(k, p) < hitArea(g) + 6) {
        if (g.safe > 0 || g.dash > 0) return true;
        hurt(g);
        return false;
      }
      return !k.inside && k.y < TOP + 10 ? k.y > 0 && k.x > 0 && k.x < W : inArena(k);
    });

    // Tejo's molly: it hurts at the moment of each pulse
    g.mollies = g.mollies.filter(m => {
      m.age += dt;
      const landed = m.age - MOLLY.flight;
      if (landed >= (m.pulses + 0.6) * MOLLY.pulse) {
        m.pulses++;
        if (far(m, p) < MOLLY.radius + hitArea(g)) hurt(g, 1, m);
      }
      return landed < MOLLY.life;
    });

    // Fade's seize: a player inside as it opens is slowed and can't leave the circle. If it misses, it goes away.
    g.seizes = g.seizes.filter(s => {
      s.age += dt;
      const open = s.age - SEIZE.flight - SEIZE.open;
      if (open >= 0 && s.caught === undefined) {
        s.caught = !g.tether && far(s, p) < SEIZE.radius;
        if (s.caught) g.tether = s;
      }
      if (open < (s.caught === false ? SEIZE.miss : SEIZE.life)) return true;
      if (g.tether === s) g.tether = null;
      return false;
    });

    // Chamber's bullet and Omen's blind
    g.osps = g.osps.filter(o => {
      o.age += dt;
      if (o.kind === "chamber") {
        const fired = o.age - CHAMBER.warn;
        if (fired < 0) return true;
        const gone = Math.min(o.long, fired * CHAMBER.speed), dx = Math.cos(o.angle), dy = Math.sin(o.angle);
        const depth = (p.x - o.x) * dx + (p.y - o.y) * dy, off = Math.abs((p.x - o.x) * dy - (p.y - o.y) * dx);
        if (off < CHAMBER.width / 2 + hitArea(g) && depth > 0 && depth < gone) hurt(g, HEARTS); // the bullet and its trail both kill
        return fired < o.long / CHAMBER.speed + CHAMBER.trail;
      }
      const fired = o.age - OMEN.warn;
      if (fired < 0) return true;
      if (!o.hit && far(spot(o, fired * OMEN.speed), p) < OMEN.radius + hitArea(g)) {
        o.hit = true;
        g.blind = OMEN.blind;
      }
      return fired * OMEN.speed < ARENA.size + 2 * EDGE;
    });
  }

  window.BULLET_HELL = { create, step, dash, ARENA, SEIZE };

  /* ---------- Drawing ---------- */

  const dialog = document.getElementById("bullet-hell");
  if (!dialog) return;
  const canvas = document.getElementById("bh-canvas"), menu = document.getElementById("bh-menu");
  const title = document.getElementById("bh-title"), text = document.getElementById("bh-text"), play = document.getElementById("bh-play");
  const c = canvas.getContext("2d");
  const wingman = new Image(), art = new Image(), box = new Image(), blind = new Image(), face = new Image(), alerts = new Image();
  // The team's drawings, all in icons/bullet-hell.png: x, y, width and height of each. Those that fly point right.
  const ART = {
    fadeTarget: [0, 0, 526, 454], tejoTarget: [0, 458, 482, 442], fadeRing: [486, 458, 351, 353], tejo: [0, 904, 297, 277],
    recharge: [301, 904, 237, 240], pulse: [542, 904, 237, 239], player: [0, 1185, 252, 234], dash: [0, 1423, 900, 180],
    fadePlant: [0, 1607, 178, 161], half3: [182, 1607, 77, 137], omenFull: [263, 1607, 131, 129], half1: [398, 1607, 71, 128],
    omenEmpty: [473, 1607, 119, 127], half2: [596, 1607, 72, 126], smoke: [0, 1772, 440, 123], half0: [444, 1772, 91, 118],
    trail: [539, 1772, 358, 115], full0: [0, 1899, 84, 115], full1: [0, 2018, 75, 100], full2: [158, 2018, 86, 98],
    full3: [248, 2018, 82, 98], tejoBall: [0, 2218, 95, 83], fadeBall: [352, 2218, 94, 81], bullet: [450, 2218, 185, 81],
    knife: [562, 2305, 286, 71], fadeDot: [0, 2387, 55, 47], tether: [59, 2387, 190, 36], aim: [0, 2438, 900, 15],
    // The digits of the timer, five of each: n30 to n34 are all a 3
    n00: [755, 2018, 76, 94], n01: [639, 2218, 71, 81], n02: [85, 2305, 66, 76], n03: [675, 2122, 70, 87], n04: [793, 2218, 70, 79],
    n10: [99, 2218, 25, 83], n11: [835, 2018, 21, 94], n12: [607, 1899, 18, 103], n13: [410, 2018, 27, 96], n14: [514, 1899, 23, 104],
    n20: [216, 1899, 67, 107], n21: [79, 2018, 75, 99], n22: [357, 1899, 89, 106], n23: [334, 2018, 72, 98], n24: [700, 1899, 76, 103],
    n30: [441, 2018, 87, 95], n31: [0, 2122, 83, 92], n32: [432, 2122, 76, 88], n33: [403, 2305, 67, 72], n34: [474, 2305, 84, 72],
    n40: [287, 2122, 66, 89], n41: [714, 2218, 75, 80], n42: [285, 2218, 63, 82], n43: [867, 2218, 51, 78], n44: [860, 2018, 51, 94],
    n50: [749, 2122, 82, 85], n51: [357, 2122, 71, 89], n52: [532, 2018, 113, 95], n53: [0, 2305, 81, 78], n54: [306, 2305, 93, 74],
    n60: [541, 1899, 62, 103], n61: [87, 2122, 59, 91], n62: [287, 1899, 66, 107], n63: [148, 1899, 64, 108], n64: [224, 2122, 59, 91],
    n70: [649, 2018, 102, 94], n71: [128, 2218, 90, 83], n72: [592, 2122, 79, 87], n73: [150, 2122, 70, 91], n74: [228, 2305, 74, 75],
    n80: [852, 2305, 62, 71], n81: [835, 2122, 55, 84], n82: [512, 2122, 76, 88], n83: [222, 2218, 59, 83], n84: [155, 2305, 69, 76],
    n90: [780, 1899, 67, 101], n91: [450, 1899, 60, 104], n92: [88, 1899, 56, 113], n93: [629, 1899, 67, 103], n94: [851, 1899, 63, 101],
  };
  const AROUND = 24 * GROW; // the picture has 24 of its units around the arena
  const INSIDE = new Path2D();
  INSIDE.addPath(new Path2D(DRAWN), new DOMMatrix([GROW, 0, 0, GROW, LEFT, TOP]));
  const COVER = new Path2D(); // the same but slightly bigger, to reach under the line and into the corners
  COVER.addPath(INSIDE, new DOMMatrix([1.015, 0, 0, 1.015, -0.015 * (LEFT + ARENA.size / 2), -0.015 * (TOP + ARENA.size / 2)]));
  const SHARP = 2;
  canvas.width = W * SHARP;
  canvas.height = H * SHARP;
  const angles = { left: 0, right: Math.PI, top: Math.PI / 2, bottom: -Math.PI / 2 };

  const circle = (x, y, r) => { c.beginPath(); c.arc(x, y, Math.max(0, r), 0, Math.PI * 2); };
  function at(x, y, angle, draw) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    draw();
    c.restore();
  }
  // Draws one of the drawings with its middle at x, y. Without a height it keeps its proportions.
  function sprite(name, x, y, width, height) {
    const [left, top, w, h] = ART[name], tall = height ?? width * h / w;
    if (art.complete && art.naturalWidth) c.drawImage(art, left, top, w, h, x - width / 2, y - tall / 2, width, tall);
  }
  // A thrown ball goes in a small arc.
  const thrown = (a, part) => ({ x: mix(a.from.x, a.x, part), y: mix(a.from.y, a.y, part) - Math.sin(part * Math.PI) * 40 });
  // A little back from the point that hits, which is in the blade
  const drawKnife = k => at(k.x, k.y, Math.atan2(k.vy, k.vx), () => sprite("knife", k.small ? -5 : -7, 0, k.small ? 36 : 46));

  function drawMolly(m) {
    const part = Math.max(0, m.age / MOLLY.flight); // some are thrown a moment later
    if (part < 1) {
      sprite("tejoTarget", m.x, m.y, MOLLY.radius * 2, MOLLY.radius * 2);
      const b = thrown(m, part);
      at(b.x, b.y, Math.atan2(m.y - m.from.y, m.x - m.from.x), () => sprite("tejoBall", 0, 0, 34));
      return;
    }
    // Each ring winds up slowly and snaps to the edge at the moment it hurts. The circle then flashes and kicks outward.
    const landed = m.age - MOLLY.flight, beats = landed / MOLLY.pulse + 0.4, beat = beats % 1;
    const kick = beats >= 1 ? (1 - beat) ** 3 : 0;
    const pop = 1 - (1 - Math.min(1, landed / 0.18)) ** 3; // it opens quickly as it lands,
    const fade = clamp((MOLLY.life - landed) / 0.25, 0, 1); // and fades after the last pulse
    const radius = MOLLY.radius * mix(0.5, 1, pop);
    c.fillStyle = "#e58a45";
    c.globalAlpha = (0.14 + 0.45 * kick) * fade;
    circle(m.x, m.y, radius - 3); c.fill();
    if (beats < 3) {
      c.globalAlpha = 0.35 + 0.65 * beat;
      sprite("pulse", m.x, m.y, MOLLY.radius * 2 * beat ** 3);
    }
    c.globalAlpha = fade;
    sprite("tejo", m.x, m.y, radius * 2 * (1 + 0.08 * kick), radius * 2 * (1 + 0.08 * kick));
    c.globalAlpha = 1;
  }

  function drawSeize(g, s) {
    if (s.age < SEIZE.flight) {
      sprite("fadeTarget", s.x, s.y, SEIZE.radius * 2, SEIZE.radius * 2);
      // The plant grows at Wingman's feet, and is then thrown as a ball.
      if (s.age < SEIZE.windup) return sprite("fadePlant", s.from.x, s.from.y + 45, 46 * s.age / SEIZE.windup);
      const b = thrown(s, (s.age - SEIZE.windup) / (SEIZE.flight - SEIZE.windup));
      at(b.x, b.y, s.age * 9, () => sprite("fadeBall", 0, 0, 34));
      return;
    }
    const wide = SEIZE.radius * 2 * clamp((s.age - SEIZE.flight) / SEIZE.open, 0, 1);
    // It fades just before it lets go, or right away if it missed.
    const open = s.age - SEIZE.flight - SEIZE.open;
    c.globalAlpha = s.caught === false ? clamp(1 - open / SEIZE.miss, 0, 1) : clamp((SEIZE.life - open) / 0.6, 0.35, 1);
    c.fillStyle = "rgb(128 62 190 / 0.22)";
    circle(s.x, s.y, wide / 2 - 2); c.fill();
    sprite("fadeRing", s.x, s.y, wide, wide);
    if (g.tether === s) {
      const dx = g.player.x - s.x, dy = g.player.y - s.y, long = Math.hypot(dx, dy);
      at(s.x, s.y, Math.atan2(dy, dx), () => sprite("tether", long / 2, 0, long, 15 + Math.sin(s.age * 14) * 3));
    }
    sprite("fadeDot", s.x, s.y, 20);
    c.globalAlpha = 1;
  }

  function drawChamber(o) {
    if (o.age < 0) return;
    const fired = o.age - CHAMBER.warn, end = o.long;
    at(o.x, o.y, o.angle, () => {
      if (fired >= 0) {
        // It shoots, and its trail stays deadly for a moment.
        const gone = Math.min(end, fired * CHAMBER.speed), fade = clamp(1 - (fired - end / CHAMBER.speed) / CHAMBER.trail, 0, 1);
        const tile = 96, tall = 32 * (0.45 + 0.55 * fade);
        c.save();
        c.beginPath(); c.rect(0, -20, gone, 40); c.clip();
        // Every other piece is mirrored, so that their ends meet.
        for (let i = 0; i * tile < gone; i++) {
          c.save();
          c.translate((i + 0.5) * tile, 0);
          if (i % 2) c.scale(-1, 1);
          sprite("trail", 0, 0, tile + 1, tall);
          c.restore();
        }
        c.restore();
        if (gone < end) sprite("bullet", gone, 0, 58);
        return;
      }
      // The warning: the bullet draws itself, and shoots once it's done.
      const drawn = o.age / CHAMBER.warn;
      c.globalAlpha = 0.4 + 0.6 * drawn;
      sprite("aim", (32 + end) / 2, 0, end - 32, 8);
      c.globalAlpha = 1;
      c.beginPath(); c.rect(-29, -16, 58 * drawn, 32); c.clip();
      sprite("bullet", 0, 0, 58);
    });
  }

  // A flashing exclamation mark just inside the line, where Chamber's bullet (yellow) or Omen's blind (blue) comes in
  function drawAlert(o) {
    if (o.age < 0 || Math.floor(o.age / 0.18) % 2 || !alerts.complete || !alerts.naturalWidth) return;
    if (!o.alert) {
      const from = o.kind === "omen" ? spot(o) : o, angle = o.kind === "omen" ? angles[o.side] : o.angle;
      const way = { x: Math.cos(angle), y: Math.sin(angle) }, p = { x: from.x, y: from.y };
      for (let i = 0; i < 60 && !toLine(p).inside; i++) { p.x += way.x * 4; p.y += way.y * 4; }
      // From where it comes in, far enough for the whole mark to be inside, also in the corners
      const deep = Math.abs(way.x) * 28 + Math.abs(way.y) * 50;
      const y = clamp(p.y + way.y * deep, TOP + 54, BOTTOM - 52);
      o.alert = { x: clamp(p.x + way.x * deep, sideLine(y, -1) + 30, sideLine(y, 1) - 30), y };
    }
    c.globalAlpha = 0.65; // so that the knives behind it still show
    c.drawImage(alerts, o.kind === "omen" ? 112 : 0, 0, 112, 212, o.alert.x - 25, o.alert.y - 47, 50, 94);
    c.globalAlpha = 1;
  }

  function drawOmen(o) {
    const fired = o.age - OMEN.warn, { x, y } = spot(o, Math.max(0, fired) * OMEN.speed);
    at(x, y, angles[o.side], () => {
      // The warning flashes between the filled and the empty triangle.
      if (fired < 0) return sprite(Math.floor(o.age / 0.18) % 2 ? "omenEmpty" : "omenFull", 0, 0, 38);
      sprite("smoke", -50, 0, 160, 60);
    });
  }

  function drawPlayer(g) {
    c.globalAlpha = g.safe > 0 && !g.over && Math.floor(g.safe / 0.1) % 2 ? 0.35 : 1;
    const { x, y } = g.player;
    const since = DASH.wait - g.rest; // the speed lines go on for a moment after the dash
    if (g.rest > 0 && since < DASH.lines) {
      const frame = Math.min(5, Math.floor(since / 0.06)), [left, top, width, height] = ART.dash;
      // Six pictures side by side, of a player moving up whose face is at (57, 9) of 115 x 138
      at(x, y, Math.atan2(g.dashed.y, g.dashed.x) + Math.PI / 2, () => {
        if (art.complete && art.naturalWidth) c.drawImage(art, left + frame * width / 6, top, width / 6, height, -57, -9, 115, 138);
      });
    }
    if (face.complete && face.naturalWidth) {
      const tall = FACE * face.naturalHeight / face.naturalWidth;
      c.drawImage(face, x - FACE / 2, y - tall / 2, FACE, tall);
    } else sprite("player", x, y, FACE); // the smiley, until the photo is there
    c.globalAlpha = 1;
    if (g.rest > 0 && since >= DASH.lines && !g.over) { // once the dash is over, the ring is drawn round until the next one
      c.save();
      c.beginPath(); c.moveTo(x, y); c.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - g.rest / (DASH.wait - DASH.lines))); c.clip();
      sprite("recharge", x, y, 50, 50);
      c.restore();
    }
  }

  // Ruled notebook paper, with its margin line on the left
  function drawPaper() {
    c.fillStyle = "#f7f3e8";
    c.fillRect(0, 0, W, H);
    c.lineWidth = 1;
    c.strokeStyle = "#a9c4e2";
    c.beginPath();
    for (let y = 48; y < H; y += 24) { c.moveTo(0, y); c.lineTo(W, y); }
    c.stroke();
    c.strokeStyle = "#e79a9a";
    c.beginPath(); c.moveTo(40, 0); c.lineTo(40, H); c.stroke();
  }

  // Graph paper inside the drawn box, with every fifth line darker
  function drawGraph() {
    c.save();
    c.clip(INSIDE);
    c.fillStyle = "#fbfdf9";
    c.fillRect(LEFT - AROUND, TOP - AROUND, ARENA.size + 2 * AROUND, ARENA.size + 2 * AROUND);
    c.lineWidth = 1;
    for (let i = -1; i <= 26; i++) {
      const line = i * ARENA.size / 25;
      c.strokeStyle = i % 5 ? "#dcebe3" : "#b3d3c4";
      c.beginPath();
      c.moveTo(LEFT + line, TOP - AROUND); c.lineTo(LEFT + line, BOTTOM + AROUND);
      c.moveTo(LEFT - AROUND, TOP + line); c.lineTo(RIGHT + AROUND, TOP + line);
      c.stroke();
    }
    c.restore();
  }

  // The time in handwritten digits, from the right. Each place uses another version, so that no two look the same.
  function drawTime(time) {
    const text = time.toFixed(1);
    let x = W - 14;
    for (let i = text.length - 1, place = 0; i >= 0; i--, place++) {
      if (text[i] === ".") { // a dot of the same pen
        c.fillStyle = "#1c1c1c";
        c.beginPath(); c.ellipse(x - 2, 34, 1.9, 1.6, 0.4, 0, Math.PI * 2); c.fill();
        x -= 8;
        continue;
      }
      const name = `n${text[i]}${place % 5}`, [, , w, h] = ART[name], width = w * 0.25;
      sprite(name, x - width / 2, 25, width, h * 0.25);
      x -= Math.max(9, width) + 3;
    }
  }

  function draw(g) {
    c.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    drawPaper();
    drawGraph();

    c.save();
    c.clip(INSIDE);
    for (const m of g.mollies) if (m.age >= MOLLY.flight) drawMolly(m);
    for (const s of g.seizes) if (s.age >= SEIZE.flight) drawSeize(g, s);
    c.restore();
    for (const o of g.osps) if (o.kind === "chamber" && o.age >= CHAMBER.warn) drawChamber(o);
    drawPlayer(g);
    g.knives.forEach(drawKnife);
    for (const o of g.osps) if (o.kind === "omen" && o.age >= OMEN.warn) drawOmen(o);
    if (g.blind > 0 && !g.over) {
      // Nearsighted: the paint covers all of the arena but a hole around the player
      c.save();
      c.clip(COVER);
      c.globalAlpha = Math.min(1, g.blind / 0.4);
      if (blind.complete && blind.naturalWidth) c.drawImage(blind, g.player.x - 583, g.player.y - 583, 1166, 1166);
      c.restore();
    }
    if (box.complete && box.naturalWidth) c.drawImage(box, LEFT - AROUND, TOP - AROUND, ARENA.size + 2 * AROUND, ARENA.size + 2 * AROUND);

    if (wingman.complete && wingman.naturalWidth) {
      const height = 108, width = height * wingman.naturalWidth / wingman.naturalHeight;
      // The tail takes up the right of the picture, so the body is left of its middle.
      const spun = g.visit ? clamp((g.visit.age - VISIT.arrive - VISIT.ready) / VISIT.shoot, 0, 1) * VISIT.turns * g.visit.turn : 0;
      at(g.boss.x, g.boss.y - 16 + Math.sin(g.time * 3) * 3, spun * Math.PI * 2, () => c.drawImage(wingman, -width * 0.37, -height / 2, width, height));
    }
    if (g.mini && wingman.complete && wingman.naturalWidth) {
      const height = 58, width = height * wingman.naturalWidth / wingman.naturalHeight;
      c.drawImage(wingman, g.mini.x - width * 0.37, g.mini.y - height / 2 + Math.sin(g.time * 5) * 2, width, height);
    }
    // Warnings, and balls on their way, are in front of Wingman and stay visible even when nearsighted.
    for (const o of g.osps) if (o.kind === "omen" && o.age < OMEN.warn) drawOmen(o);
    for (const o of g.osps) if (o.kind === "chamber" && o.age < CHAMBER.warn) drawChamber(o);
    for (const o of g.osps) if (o.age < (o.kind === "omen" ? OMEN : CHAMBER).warn) drawAlert(o);
    for (const m of g.mollies) if (m.age < MOLLY.flight) drawMolly(m);
    for (const s of g.seizes) if (s.age < SEIZE.flight) drawSeize(g, s);

    for (let i = 0; i < HEARTS; i++) { // a faint one once it's lost. There are four drawings, so the fifth is the first again.
      const name = "full" + i % 4, [, , w, h] = ART[name];
      c.globalAlpha = g.hearts > i ? 1 : 0.18;
      sprite(name, 25 + i * 30, 25, 34 * w / h, 34);
    }
    c.globalAlpha = 1;
    drawTime(g.time);
  }

  /* ---------- The popup ---------- */

  const BEST = "guess-the-pro:wingman-best";
  const readBest = () => { try { return Number(localStorage.getItem(BEST)) || 0; } catch { return 0; } };
  const KEYS = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };
  const stick = document.getElementById("bh-stick"), knob = document.getElementById("bh-knob"), dashButton = document.getElementById("bh-dash");
  const touch = matchMedia("(hover: none) and (pointer: coarse) and (min-height: 500px)"); // the same as in style.css
  const held = new Set(), drag = { x: 0, y: 0 }, push = { x: 0, y: 0, id: null };
  let game = create(), frame = 0, last = 0, pointer = null, lastTap = 0;
  const running = () => frame !== 0;

  // Which way the keys and the joystick point, each from -1 to 1
  function heading() {
    const way = { x: push.x, y: push.y };
    for (const key of held) { way.x += KEYS[key][0]; way.y += KEYS[key][1]; }
    return { x: clamp(way.x, -1, 1), y: clamp(way.y, -1, 1) };
  }
  function dashNow() {
    // The way they point now counts, even if the player hasn't moved that way yet.
    const { x, y } = heading();
    if (game.dash <= 0 && (x || y)) game.way = { x: x / Math.hypot(x, y), y: y / Math.hypot(x, y) };
    dash(game);
  }

  function showMenu(heading, words, button) {
    title.textContent = heading;
    text.textContent = words;
    play.textContent = button;
    menu.hidden = false;
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    held.clear();
    pointer = null;
    letGo();
    dashButton.classList.remove("resting");
  }
  function letGo() {
    push.x = push.y = 0;
    push.id = null;
    knob.style.translate = "";
  }

  function tick(now) {
    // A long pause, such as another tab, counts as one short step. The first frame can be from just before the start.
    const dt = clamp((now - last) / 1000, 0, 0.034);
    last = now;
    step(game, dt, heading(), drag);
    draw(game);
    dashButton.classList.toggle("resting", game.rest > 0 && !game.over);
    if (!game.over) { frame = requestAnimationFrame(tick); return; }
    stop();
    const best = readBest(), record = game.time > best;
    if (record) try { localStorage.setItem(BEST, game.time.toFixed(1)); } catch { /* storage is off */ }
    showMenu(`You lasted ${game.time.toFixed(1)}s`, record ? "New best!" : `Your best is ${best.toFixed(1)}s`, "Try again");
    // Not straight away, or pressing Space to dash at that moment would start the next game.
    setTimeout(() => { if (dialog.open && !running()) play.focus(); }, 600);
  }

  function start() {
    stop();
    game = create();
    drag.x = drag.y = 0;
    menu.hidden = true;
    canvas.focus();
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  play.addEventListener("click", start);

  // game.js opens the popup, like all the others.
  new MutationObserver(() => {
    if (!dialog.open) return stop();
    wingman.onload = art.onload = box.onload = face.onload = () => { if (!running()) draw(game); };
    if (!wingman.src) {
      wingman.src = "icons/mascot-boss.png";
      art.src = "icons/bullet-hell.png?v=13";
      alerts.src = "icons/bullet-hell-alerts.png?v=2";
      face.src = "icons/bullet-hell-player.png";
      blind.src = "icons/bullet-hell-blind.png?v=2";
      box.src = "icons/bullet-hell-arena.png?v=3";
    }
    game = create();
    draw(game);
    showMenu("Dodge everything", `${touch.matches ? "Move with the joystick and dash with the button" : "Move with WASD or arrow keys and dash with space"}\n\nart made by me in procreate\n\nleaderboard + rank coming soon`, "Play");
    play.focus();
  }).observe(dialog, { attributeFilter: ["open"] });

  dialog.addEventListener("keydown", e => {
    if (!running() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (["Space", "ShiftLeft", "ShiftRight"].includes(e.code) && !e.target.closest("button")) {
      e.preventDefault();
      if (!e.repeat) dashNow();
      return;
    }
    if (!KEYS[e.code]) return;
    e.preventDefault();
    held.add(e.code);
  });
  document.addEventListener("keyup", e => held.delete(e.code));
  window.addEventListener("blur", () => held.clear());

  // Dragging moves the player by as much as the finger moves, so that the finger doesn't cover them.
  canvas.addEventListener("pointerdown", e => {
    if (!running()) return;
    // A double tap dashes, and so does a tap with a second finger while the first one is moving the player.
    if (pointer) return dashNow();
    if (e.timeStamp - lastTap < 320) { dashNow(); lastTap = 0; } else lastTap = e.timeStamp;
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", e => {
    if (pointer?.id !== e.pointerId) return;
    const scale = W / canvas.clientWidth;
    drag.x += (e.clientX - pointer.x) * scale;
    drag.y += (e.clientY - pointer.y) * scale;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, e => {
    if (pointer?.id !== e.pointerId) return;
    pointer = null;
    drag.x = drag.y = 0;
  });
  // The joystick: full speed from a bit past halfway to its edge, and slower closer to the middle
  function pushTo(e) {
    const box = stick.getBoundingClientRect(), most = box.width * 0.36;
    let x = (e.clientX - box.left - box.width / 2) / most, y = (e.clientY - box.top - box.height / 2) / most;
    const long = Math.max(1, Math.hypot(x, y));
    x /= long; y /= long;
    knob.style.translate = `${x * most}px ${y * most}px`;
    const much = Math.hypot(x, y), speed = much < 0.15 ? 0 : Math.min(1, much / 0.6) / much;
    push.x = x * speed;
    push.y = y * speed;
  }
  stick.addEventListener("pointerdown", e => {
    if (!running() || push.id !== null) return;
    push.id = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    pushTo(e);
  });
  stick.addEventListener("pointermove", e => { if (push.id === e.pointerId) pushTo(e); });
  for (const type of ["pointerup", "pointercancel"]) stick.addEventListener(type, e => { if (push.id === e.pointerId) letGo(); });
  dashButton.addEventListener("pointerdown", () => { if (running()) dashNow(); });

  // game.js closes a popup on a click outside it, which is easy to do by accident in the middle of a game.
  dialog.addEventListener("click", e => { if (running() && e.target === dialog) e.stopImmediatePropagation(); }, true);
})();
