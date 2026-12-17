const crypto = require("node:crypto");

const multipliers = [3.5, 2, 1.2, 0.9, 0.6, 0.9, 1.2, 2, 3.5];

function createOutcome() {
  const path = Array.from({ length: 8 }, () => crypto.randomInt(0, 2));
  const slot = path.reduce((total, direction) => total + direction, 0);
  const multiplier = multipliers[slot];
  return {
    path,
    slot,
    multiplier,
    won: multiplier > 1,
  };
}

module.exports = { createOutcome, multipliers };
