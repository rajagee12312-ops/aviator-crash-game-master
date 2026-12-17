import React from "react";
import { GameComponentProps } from "../types";

export function CoinFlipControls({ choice, onChoiceChange }: GameComponentProps) {
  const selectedSide = choice === "tails" ? "tails" : "heads";

  return (
    <fieldset className="arcade-choice-group">
      <legend>Call the side</legend>
      <div className="coin-choices">
        {(["heads", "tails"] as const).map((side) => (
          <button
            aria-pressed={selectedSide === side}
            className={selectedSide === side ? "selected" : ""}
            key={side}
            onClick={() => onChoiceChange(side)}
            type="button"
          >
            {side}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export default function CoinFlip({ outcome, playing }: GameComponentProps) {
  return (
    <section aria-label="Coin Flip game board" className="arcade-play-area arcade-coin-flip">
      <div className="arcade-play-area-header">
        <span>GAME BOARD</span><span>SERVER-SET RESULT</span>
      </div>
      <div aria-live="polite" className="coin-board">
        <div className={`coin ${playing ? "flipping" : ""} ${outcome ? `landed-${outcome.landed}` : ""}`}>
          {outcome ? outcome.landed?.slice(0, 1).toUpperCase() : "?"}
        </div>
        <p>{outcome ? `Landed ${outcome.landed}` : "Call your side"}</p>
      </div>
    </section>
  );
}
