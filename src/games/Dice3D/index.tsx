import React from "react";
import { GameComponentProps } from "../types";

const faceDots: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

export function Dice3DControls({ choice, onChoiceChange }: GameComponentProps) {
  const selectedFace = typeof choice === "number" ? choice : 6;

  return (
    <fieldset className="arcade-choice-group">
      <legend>Choose a face</legend>
      <div className="dice-choices">
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <button
            aria-pressed={selectedFace === face}
            className={selectedFace === face ? "selected" : ""}
            key={face}
            onClick={() => onChoiceChange(face)}
            type="button"
          >
            {face}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export default function Dice3D({ outcome, playing, choice }: GameComponentProps) {
  const resultFace = outcome?.roll || (typeof choice === "number" ? choice : 6);

  return (
    <section aria-label="Dice 3D game board" className="arcade-play-area arcade-dice">
      <div className="arcade-play-area-header">
        <span>GAME BOARD</span><span>SERVER-SET RESULT</span>
      </div>
      <div aria-live="polite" className="dice-board">
        <div className={`dice-face ${playing ? "rolling" : ""}`}>
          {Array.from({ length: 9 }, (_, index) => (
            <i className={faceDots[resultFace].includes(index) ? "visible" : ""} key={index} />
          ))}
        </div>
        <p>{outcome ? `Rolled ${outcome.roll}` : "Ready to roll"}</p>
      </div>
    </section>
  );
}
