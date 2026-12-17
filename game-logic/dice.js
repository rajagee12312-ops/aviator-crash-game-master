const crypto = require("node:crypto");

function isValidChoice(choice) {
  return Number.isInteger(choice) && choice >= 1 && choice <= 6;
}

function createOutcome(choice) {
  const roll = crypto.randomInt(1, 7);
  const won = roll === choice;
  return {
    choice,
    roll,
    multiplier: won ? 5.7 : 0,
    won,
  };
}

module.exports = { createOutcome, isValidChoice };
