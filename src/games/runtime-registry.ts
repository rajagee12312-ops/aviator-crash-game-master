import aviatorArt from "../assets/images/lobby/aviator-card.svg";
import cardsArt from "../assets/images/lobby/cards-card.svg";
import coinFlipArt from "../assets/images/lobby/coin-flip-card.svg";
import diceArt from "../assets/images/lobby/dice-card.svg";
import miniGamesArt from "../assets/images/lobby/mini-games-card.svg";
import plinkoArt from "../assets/images/lobby/plinko-card.svg";
import slotsArt from "../assets/images/lobby/slots-card.svg";
import CoinFlip, { CoinFlipControls } from "./CoinFlip";
import Dice3D, { Dice3DControls } from "./Dice3D";
import Plinko from "./Plinko";
import { GameComponentProps, RegisteredGameComponent } from "./types";

export interface GameRuntime {
  Controls: RegisteredGameComponent;
  Board: RegisteredGameComponent;
}

const EmptyControls = (_props: GameComponentProps) => null;

const gameRuntimes: Record<string, GameRuntime> = {
  dice: { Controls: Dice3DControls, Board: Dice3D },
  "coin-flip": { Controls: CoinFlipControls, Board: CoinFlip },
  plinko: { Controls: EmptyControls, Board: Plinko },
};

const gameArtwork: Record<string, string> = {
  aviator: aviatorArt,
  cards: cardsArt,
  "coin-flip": coinFlipArt,
  dice: diceArt,
  "mini-games": miniGamesArt,
  plinko: plinkoArt,
  slots: slotsArt,
};

export function getGameRuntime(gameId: string) {
  return gameRuntimes[gameId] || null;
}

export function getGameArtwork(artKey: string) {
  return gameArtwork[artKey] || miniGamesArt;
}
