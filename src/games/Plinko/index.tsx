import React from "react";
import { GameComponentProps } from "../types";

const multipliers = [3.5, 2, 1.2, 0.9, 0.6, 0.9, 1.2, 2, 3.5];

export default function Plinko({ outcome }: GameComponentProps) {
  let x = 200;
  const points = ["200,14"];
  (outcome?.path || []).forEach((direction, index) => {
    x += direction === 0 ? -16 : 16;
    points.push(`${x},${42 + index * 31}`);
  });
  const pegs: Array<{ x: number; y: number }> = [];
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      pegs.push({
        x: 200 + (column - row / 2) * 32,
        y: 48 + row * 31,
      });
    }
  }

  return (
    <section aria-label="Plinko game board" className="arcade-play-area arcade-plinko">
      <div className="arcade-play-area-header">
        <span>GAME BOARD</span><span>SERVER-SET RESULT</span>
      </div>
      <div className="plinko-board">
        <svg aria-label="Eight-row Plinko board" role="img" viewBox="0 0 400 320">
          {pegs.map((peg, index) => (
            <circle className="plinko-peg" cx={peg.x} cy={peg.y} key={index} r="4" />
          ))}
          {outcome?.path && (
            <>
              <polyline className="plinko-path" points={points.join(" ")} />
              <circle className="plinko-ball" cx={x} cy="294" r="8" />
            </>
          )}
        </svg>
        <div aria-label="Plinko multiplier slots" className="plinko-slots">
          {multipliers.map((multiplier, index) => (
            <span className={outcome?.slot === index ? "selected" : ""} key={index}>
              {multiplier}×
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
