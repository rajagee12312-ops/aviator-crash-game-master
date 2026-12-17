import React from "react";
import { BettedUserType } from "../../utils/interfaces";
import { formatPKR } from "../../utils/currency";

interface AllDataProps {
  allData: BettedUserType[];
  simulatedRows: BettedUserType[];
  emptyMessage: string;
}

export default function AllData({ allData, simulatedRows, emptyMessage }: AllDataProps) {
  const renderWager = (bet: BettedUserType, index: number) => {
    const name = bet.name || "Player";
    const multiplier = bet.cashouted
      ? `${Number(bet.cashOut).toFixed(2)}x`
      : bet.resolved
        ? `${Number(bet.target).toFixed(2)}x`
        : "—";
    const profit = bet.cashouted || bet.resolved ? Number(bet.profit || 0) : null;

    return (
      <div
        className={`bets-table-row ${bet.isSimulated ? "simulated-bet-row" : ""}`}
        key={bet.id || `${bet.playerId || name}-${bet.side || index}`}
      >
        <div className="bets-player">
          <span aria-hidden="true" className="bets-avatar">{name.charAt(0).toUpperCase()}</span>
          <span className="bets-player-name" title={name}>{name}</span>
          {bet.isSimulated && (
            <span aria-label="Simulated player" className="simulated-bet-tag" title="Simulated player">
              SIM
            </span>
          )}
        </div>
        <span className="bets-amount">{formatPKR(bet.betAmount)}</span>
        <span
          aria-label={bet.resolved && !bet.cashouted
            ? `Crashed at ${Number(bet.target).toFixed(2)}x`
            : undefined}
          className={`bets-multiplier ${bet.cashouted ? "won" : ""} ${bet.resolved && !bet.cashouted ? "lost" : ""}`}
          title={bet.resolved && !bet.cashouted
            ? `Crashed at ${Number(bet.target).toFixed(2)}x; no cashout`
            : undefined}
        >
          {multiplier}
        </span>
        <span className={`bets-profit ${profit !== null && profit > 0 ? "positive" : ""} ${profit !== null && profit < 0 ? "negative" : ""}`}>
          {profit === null ? "—" : formatPKR(profit)}
        </span>
      </div>
    );
  };

  return (
    <div className="bets-list">
      <div className="bets-table-head">
        <span>Player</span>
        <span>Bet<br />PKR</span>
        <span>Mult.</span>
        <span>Profit<br />PKR</span>
      </div>
      <div className="bets-table-body">
        {!allData.length && !simulatedRows.length && (
          <div className="bets-empty">{emptyMessage}</div>
        )}
        {allData.map(renderWager)}
        {simulatedRows.length > 0 && (
          <>
            <div className="simulated-feed-divider">
              <strong>SIMULATED PLAYERS</strong>
              <span>Demo wagers only; excluded from real counts and totals.</span>
            </div>
            {simulatedRows.map(renderWager)}
          </>
        )}
      </div>
    </div>
  );
}
