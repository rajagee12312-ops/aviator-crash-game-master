const crypto = require("node:crypto");

function isValidChoice(choice) {
  return choice === "heads" || choice === "tails";
}

function createOutcome(choice) {
  const landed = crypto.randomInt(0, 2) === 0 ? "heads" : "tails";
  const won = landed === choice;
  return {
    choice,
    landed,
    multiplier: won ? 1.9 : 0,
    won,
  };
}

module.exports = { createOutcome, isValidChoice };
