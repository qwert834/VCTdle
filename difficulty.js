// How hard a puzzle is, from how many people have seen the clip and how many follow the player.
// A missing number means unknown, and is estimated from the others. 0 means known to be zero.
globalThis.VCTDifficulty = (() => {
  "use strict";

  // Change these freely; the tests adapt. Three kinds of numbers:
  //   measured   YouTube and TikTok likes and comments (210 and 694 VCT posts, 2026), and the ends of the
  //              player scale (Twitch and X followings of Tier 1 players).
  //   reported   X, from studies of other topics. We found no VCT sample.
  //   judgement  worth, fill, blend, levels, signals, and whatever is marked as a guess.
  const MODEL = {
    // Seeing the clip before gives the answer away. Knowing the player only makes them a likely guess.
    // lean above 1 makes the more famous of the two count extra, because either can be enough. 1 is a plain average.
    blend: { clip: 0.6, player: 0.4, lean: 1.5 },

    // Lowest fame for each level, easiest first, named after VALORANT's ranks. game.js picks
    // the icon by place in this list, so keep all nine in order. The middle bands are narrower because
    // combining two scores pulls most puzzles towards 50.
    levels: [
      { label: "Iron", from: 80 },
      { label: "Bronze", from: 71 },
      { label: "Silver", from: 62 },
      { label: "Gold", from: 54 },
      { label: "Platinum", from: 46 },
      { label: "Diamond", from: 38 },
      { label: "Ascendant", from: 29 },
      { label: "Immortal", from: 20 },
      { label: "Radiant", from: 0 },
    ],

    // How far to trust each signal as a measure of audience. Views count it directly, likes follow
    // it closely, and the rest are small numbers that depend more on what the post says.
    signals: { views: 5, likes: 2, comments: 1, reposts: 1, shares: 1, saves: 1 },

    // Added to every count, so 0 comments reads as "fewer than one" and not "nobody saw it".
    margin: 0.5,

    clip: {
      low: 10000, // audience that scores 0: only the keenest fans saw it
      // Audience that scores 100: most people who follow VALORANT saw it. The biggest VCT posts we
      // found had 5.1M views on TikTok, 1.3M on X, 800K on YouTube and 330K on Twitch.
      high: 5000000,
      // How much of a platform's usual audience to assume when we found less than that, or no post.
      // Below 1 because we may have missed a post, or it may not have been posted there. Must be below 1.
      fill: 0.75,
      // worth    What one view counts for, compared with a YouTube view.
      // typical  Usual views for a VCT play that gets noticed. Only the ratios between platforms matter.
      // rates    How many of each signal a post gets per view. A signal without a rate isn't counted.
      platforms: {
        youtube: {
          worth: 1, // usually chosen by clicking it
          typical: 50000,
          rates: { views: 1, likes: 0.02, comments: 0.0005, shares: 0.004 }, // shares are a guess: only the uploader sees them
        },
        twitch: {
          worth: 1, // clicked, and nearly all VALORANT viewers
          typical: 10000,
          rates: { views: 1, likes: 0.01, comments: 0.001, shares: 0.005 }, // guesses: usually only views are shown
        },
        x: {
          worth: 0.2, // a view is the post appearing on screen, whether or not the video was watched
          typical: 150000,
          // comments are replies, shares are quote posts and saves are bookmarks
          rates: { views: 1, likes: 0.006, comments: 0.0003, reposts: 0.0012, shares: 0.0002, saves: 0.0005 },
        },
        tiktok: {
          worth: 0.4, // plays by itself, and many viewers swipe past
          typical: 200000,
          rates: { views: 1, likes: 0.07, comments: 0.0005, reposts: 0.001, shares: 0.002, saves: 0.003 }, // reposts are a guess
        },
      },
    },

    player: {
      low: 2000, // following that scores 0: a newcomer
      high: 5000000, // following that scores 100: known outside VALORANT
      fill: 0.9, // higher than for clips, because an account is easier to find than every repost
      // The part of a player's usual following we need numbers for. Some stars hardly use YouTube or
      // TikTok, so a count from one of those alone says little and the puzzle stays unrated.
      enough: 0.15,
      // worth    What one follower counts for, compared with a Twitch follower.
      // typical  Usual followers for a VCT player. Only the ratios between platforms matter.
      platforms: {
        twitch: { worth: 1, typical: 40000 }, // has watched them play
        youtube: { worth: 1, typical: 12000 }, // same, but fewer players run a channel
        x: { worth: 1, typical: 40000 }, // where most esports news is
        instagram: { worth: 0.8, typical: 16000 }, // follows the person more than the play
        tiktok: { worth: 0.6, typical: 10000 }, // one viral video can bring in casual followers
      },
    },

    // Once enough people have finished a puzzle, the card's difficulty comes from how they did, and the
    // numbers above become our prediction. All of these are guesses until real results come in.
    results: {
      enough: 20,       // fewer players than this, and the card shows the prediction
      easy: 1.5,        // average guesses (of those who solved it) that alone scores Iron
      hard: 8,          // ...and Radiant
      gaveUp: 0.5,      // share giving up that alone scores Radiant
      weights: { guesses: 0.7, gaveUp: 0.3 },
    },
  };

  const usable = n => typeof n === "number" && Number.isFinite(n) && n >= 0;
  const sum = values => values.reduce((total, n) => total + n, 0);
  const round = (n, digits) => Number(n.toFixed(digits));

  // Each platform's usual part of the whole audience. The parts add up to 1.
  function shares(platforms) {
    const usual = Object.entries(platforms).map(([name, p]) => [name, p.worth * p.typical]);
    const total = sum(usual.map(([, n]) => n));
    return Object.fromEntries(usual.map(([name, n]) => [name, n / total]));
  }

  // Every signal is its own estimate of the views: 300 likes at 3 per 100 views suggests 10,000.
  // The weighted average is taken on a log scale, so one odd number can't take over.
  function reach(post, rates) {
    const known = Object.keys(rates).filter(signal => usable(post[signal]));
    if (!known.length) return null;
    const logs = known.map(signal =>
      MODEL.signals[signal] * Math.log10((post[signal] + MODEL.margin) / rates[signal]));
    return 10 ** (sum(logs) / sum(known.map(signal => MODEL.signals[signal])));
  }

  // Adds up every post of the play on one platform. The same link listed twice counts once.
  function platformReach(posts, rates) {
    const byUrl = new Map();
    posts.forEach((post, i) => {
      const views = reach(post, rates);
      const key = post.url || i;
      if (views !== null) byUrl.set(key, Math.max(views, byUrl.get(key) || 0));
    });
    return byUrl.size ? sum([...byUrl.values()]) : null;
  }

  // Adds the platforms together. What we know says how big the whole audience should be, and
  // each gap gets its usual part of that, times fill.
  // Follower counts are exact, so only unknown ones are gaps, and the known ones together set the size.
  // Posts are only what we found, so a platform with less than that is topped up too, and the platform
  // where the clip did best sets the size. Otherwise finding a tiny repost on a new platform
  // would make the clip look less famous than before.
  function audience(found, { platforms, fill }, exact) {
    const share = shares(platforms);
    const rows = Object.keys(platforms).map(name => ({
      amount: (found[name] ?? 0) * platforms[name].worth, share: share[name], known: found[name] !== null,
    }));
    const known = rows.filter(row => row.known);
    const whole = exact
      ? sum(known.map(row => row.amount)) / sum(known.map(row => row.share))
      : Math.max(...known.map(row => row.amount / row.share));
    return sum(rows.map(row =>
      exact && row.known ? row.amount : Math.max(row.amount, fill * row.share * whole)));
  }

  // Popularity grows by multiples: going from 10,000 to 100,000 matters as much as 100,000 to a million.
  function score(total, { low, high }) {
    const position = Math.log10(total / low) / Math.log10(high / low);
    return 100 * Math.min(1, Math.max(0, position));
  }

  function rateClip(posts) {
    const { platforms } = MODEL.clip;
    const share = shares(platforms);
    const found = {};
    let coverage = 0;
    for (const [name, { rates }] of Object.entries(platforms)) {
      const own = posts.filter(post => post?.platform === name);
      const weight = signals => sum(signals.map(signal => MODEL.signals[signal]));
      const signals = Object.keys(rates);
      found[name] = platformReach(own, rates);
      coverage += share[name] * weight(signals.filter(s => own.some(post => usable(post[s])))) / weight(signals);
    }
    const known = Object.values(found).some(n => n !== null);
    return { score: known ? score(audience(found, MODEL.clip, false), MODEL.clip) : null, coverage };
  }

  function ratePlayer(followers) {
    const { platforms } = MODEL.player;
    const share = shares(platforms);
    const names = Object.keys(platforms);
    const found = Object.fromEntries(names.map(name => [name, usable(followers[name]) ? followers[name] : null]));
    const coverage = sum(names.filter(name => found[name] !== null).map(name => share[name]));
    const enough = coverage >= MODEL.player.enough;
    return { score: enough ? score(audience(found, MODEL.player, true), MODEL.player) : null, coverage };
  }

  // Level 1 (Iron) is the easiest and 9 (Radiant) the hardest. A clip we found no post of gets the hardest level for now,
  // with no fame because nothing was measured. The level is null if only the player's numbers are missing.
  function rate(puzzle) {
    const { posts, followers } = puzzle || {};
    const clip = rateClip(Array.isArray(posts) ? posts : []);
    const player = ratePlayer(followers || {});
    const { blend, levels } = MODEL;
    const result = {
      level: null, label: "Not rated yet", fame: null,
      parts: {
        clip: clip.score === null ? null : round(clip.score, 1),
        player: player.score === null ? null : round(player.score, 1),
      },
      coverage: round(blend.clip * clip.coverage + blend.player * player.coverage, 2),
    };
    if (clip.score === null) return { ...result, level: levels.length, label: levels.at(-1).label };
    if (player.score === null) return result;
    const mean = blend.clip * clip.score ** blend.lean + blend.player * player.score ** blend.lean;
    const fame = round(mean ** (1 / blend.lean), 1);
    const index = levels.findIndex(level => fame >= level.from);
    return { ...result, level: index + 1, label: levels[index].label, fame };
  }

  // The level from players' results, or null if too few have finished. guesses adds up the guesses of
  // those who solved it, skips included.
  function fromResults(results) {
    const { players = 0, solved = 0, guesses = 0 } = results || {};
    const { enough, easy, hard, gaveUp, weights } = MODEL.results;
    if (players < enough) return null;
    const share = value => Math.max(0, Math.min(1, value));
    const average = solved ? guesses / solved : hard;
    const score = weights.guesses * share((average - easy) / (hard - easy))
      + weights.gaveUp * share((1 - solved / players) / gaveUp);
    const index = Math.round(score * (MODEL.levels.length - 1));
    return { level: index + 1, label: MODEL.levels[index].label, average: round(average, 1), solvedShare: solved / players };
  }

  return { MODEL, rate, fromResults };
})();
