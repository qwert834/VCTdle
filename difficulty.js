// Live puzzle difficulty uses completed games, including archive results.
globalThis.VCTDifficulty = (() => {
  "use strict";

  const MODEL = {
    // Icon order runs from easiest to hardest.
    levels: ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal", "Radiant"]
      .map(label => ({ label })),
    results: {
      enough: 20,       // fewer players than this, and the card shows the prediction
      easy: 1.5,        // average guesses (of those who solved it) that alone scores Iron
      hard: 7,          // ...and Radiant
      gaveUp: 0.4,      // share giving up that alone scores Radiant
      weights: { guesses: 0.7, gaveUp: 0.3 },
    },
  };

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
    return { level: index + 1, label: MODEL.levels[index].label, average: Number(average.toFixed(1)), solvedShare: solved / players };
  }

  return { MODEL, fromResults };
})();
