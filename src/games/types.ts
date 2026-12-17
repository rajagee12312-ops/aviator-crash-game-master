import React from "react";

export type GameCategory = "Slots" | "Mini Games" | "Cards" | "Crash";

export interface GameCatalogEntry {
  id: string;
  name: string;
  description: string;
  category: GameCategory;
  art: string;
  accent?: string;
  hot: boolean;
  enabled: boolean;
  playable: boolean;
  isCustom?: boolean;
}

export interface GameOutcome {
  choice?: string | number;
  roll?: number;
  landed?: "heads" | "tails";
  path?: number[];
  slot?: number;
  multiplier: number;
  won: boolean;
}

export interface GameRoundResult {
  id: string;
  gameId: string;
  betAmount: number;
  balanceAfter?: number;
  outcome: GameOutcome;
  result: string;
  createdAt: string;
}

export interface GameComponentProps {
  outcome: GameOutcome | null;
  playing: boolean;
  choice: string | number | undefined;
  onChoiceChange: (choice: string | number) => void;
}

export type RegisteredGameComponent = React.ComponentType<GameComponentProps>;
