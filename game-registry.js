const dice = require("./game-logic/dice");
const coinFlip = require("./game-logic/coin-flip");
const plinko = require("./game-logic/plinko");

const categories = ["Slots", "Mini Games", "Cards", "Crash"];
const builtInGames = [
  {
    id: "aviator",
    name: "Aviator",
    description: "Track the flight and cash out before the crash.",
    category: "Crash",
    art: "aviator",
    accent: "coral",
    hot: true,
    engine: "aviator",
  },
  {
    id: "neon-reels",
    name: "Neon Reels",
    description: "A colorful reel-spin preview for the arcade.",
    category: "Slots",
    art: "slots",
    accent: "violet",
    hot: true,
  },
  {
    id: "starlight-spin",
    name: "Starlight Spin",
    description: "Spin through a night-sky themed slot preview.",
    category: "Slots",
    art: "slots",
    accent: "gold",
  },
  {
    id: "dice",
    name: "Dice 3D",
    description: "Pick a face, roll the die, and match the result.",
    category: "Mini Games",
    art: "dice",
    accent: "blue",
    hot: true,
    engine: "dice",
  },
  {
    id: "coin-flip",
    name: "Coin Flip",
    description: "Call heads or tails in a quick virtual-credit round.",
    category: "Mini Games",
    art: "coin-flip",
    accent: "gold",
    engine: "coin-flip",
  },
  {
    id: "limbo",
    name: "Limbo",
    description: "Set a target and see where the round lands.",
    category: "Mini Games",
    art: "mini-games",
    accent: "violet",
  },
  {
    id: "hi-lo",
    name: "Hi-Lo",
    description: "Read the next card and choose a direction.",
    category: "Cards",
    art: "cards",
    accent: "mint",
  },
  {
    id: "mines",
    name: "Mines",
    description: "Choose your path through a field of tiles.",
    category: "Mini Games",
    art: "mini-games",
    accent: "orange",
  },
  {
    id: "dragon-tower",
    name: "Dragon Tower",
    description: "Climb one level at a time in this preview.",
    category: "Mini Games",
    art: "mini-games",
    accent: "red",
  },
  {
    id: "plinko",
    name: "Plinko",
    description: "Drop the puck and see which multiplier slot it reaches.",
    category: "Mini Games",
    art: "plinko",
    accent: "cyan",
    engine: "plinko",
  },
  {
    id: "andar-bahar",
    name: "Andar Bahar",
    description: "A classic card-table format, coming soon.",
    category: "Cards",
    art: "cards",
    accent: "violet",
  },
  {
    id: "keno",
    name: "Keno",
    description: "Choose numbers for a quick draw preview.",
    category: "Mini Games",
    art: "mini-games",
    accent: "blue",
  },
  {
    id: "crash-comet",
    name: "Comet Run",
    description: "A second crash-style flight, coming soon.",
    category: "Crash",
    art: "aviator",
    accent: "cyan",
    hot: true,
  },
];

const gameEngines = {
  dice,
  "coin-flip": coinFlip,
  plinko,
};

function getBuiltInGames() {
  return builtInGames.map((game) => ({ ...game }));
}

function isValidGameMetadata(game) {
  return Boolean(
    game
    && typeof game.id === "string"
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(game.id)
    && typeof game.name === "string"
    && game.name.trim().length >= 2
    && game.name.trim().length <= 48
    && typeof game.description === "string"
    && game.description.trim().length <= 180
    && categories.includes(game.category)
    && typeof game.art === "string"
    && ["aviator", "cards", "coin-flip", "dice", "mini-games", "plinko", "slots"].includes(game.art)
    && (game.hot === undefined || typeof game.hot === "boolean")
  );
}

function toPublicGame(game, enabled) {
  return {
    id: game.id,
    name: game.name,
    description: game.description,
    category: game.category,
    art: game.art,
    accent: game.accent || "blue",
    hot: Boolean(game.hot),
    enabled,
    playable: Boolean(game.engine),
  };
}

module.exports = {
  categories,
  gameEngines,
  getBuiltInGames,
  isValidGameMetadata,
  toPublicGame,
};
