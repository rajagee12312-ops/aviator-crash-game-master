import React from "react";
import {
  FiArrowLeft,
  FiArrowUpRight,
  FiRefreshCw,
  FiShield,
  FiZap,
} from "react-icons/fi";
import { ApiRequestError, apiRequest } from "../../utils/api";
import { formatPKR } from "../../utils/currency";
import { DemoAccount, DemoWalletTransaction } from "../../utils/interfaces";
import { getGameRuntime } from "../../games/runtime-registry";
import { GameCatalogEntry, GameOutcome, GameRoundResult } from "../../games/types";
import "./arcade-game.scss";

interface ArcadePlayResponse {
  balance: number;
  gameId: string;
  gameName: string;
  outcome: GameOutcome;
  payout: number;
  transactions: DemoWalletTransaction[];
}

interface ArcadeGameProps {
  game: GameCatalogEntry;
  account: DemoAccount;
  token: string;
  onBack: () => void;
  onLogin: () => void;
  onWallet: () => void;
  onBalanceChange: (balance: number) => void;
}

interface GameHistoryResponse {
  records: GameRoundResult[];
}

export default function ArcadeGame({
  game,
  account,
  token,
  onBack,
  onLogin,
  onWallet,
  onBalanceChange,
}: ArcadeGameProps) {
  const [amount, setAmount] = React.useState("10");
  const [choice, setChoice] = React.useState<string | number | undefined>(() => (
    game.id === "dice" ? 6 : game.id === "coin-flip" ? "heads" : undefined
  ));
  const [lastPlay, setLastPlay] = React.useState<ArcadePlayResponse | null>(null);
  const [records, setRecords] = React.useState<GameRoundResult[]>([]);
  const [historyLoading, setHistoryLoading] = React.useState(true);
  const [historyError, setHistoryError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const runtime = getGameRuntime(game.id);
  const stake = Number(amount);
  const maxStake = Math.min(1000, account.balance);

  React.useEffect(() => {
    let active = true;
    setRecords([]);
    setHistoryLoading(true);
    setHistoryError("");
    apiRequest<GameHistoryResponse>(`/games/${encodeURIComponent(game.id)}/history`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((result) => {
        if (active) setRecords(result.records);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setHistoryError(
            requestError instanceof Error
              ? requestError.message
              : "Could not load this game's history."
          );
        }
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [game.id, token, lastPlay]);

  const play = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      onLogin();
      return;
    }
    if (!Number.isFinite(stake) || stake < 1 || stake > maxStake) {
      setError(`Enter a stake between 1 and ${formatPKR(maxStake)}.`);
      return;
    }

    setError("");
    setLastPlay(null);
    setSubmitting(true);
    try {
      const result = await apiRequest<ArcadePlayResponse>("/arcade/play", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gameId: game.id,
          amount: stake,
          choice,
          playId: window.crypto.randomUUID(),
        }),
      });
      setLastPlay(result);
      onBalanceChange(result.balance);
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        setError("Your sign-in has expired. Sign in again to play with your saved wallet.");
      } else {
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not complete this practice round."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const returnMessage = lastPlay
    ? lastPlay.payout > 0
      ? `${formatPKR(lastPlay.payout)} credits returned`
      : "No credits returned"
    : "Your result will appear here.";

  return (
    <main className="arcade-game-page">
      <header className="arcade-game-topbar">
        <button className="arcade-back" onClick={onBack} type="button">
          <FiArrowLeft aria-hidden="true" /> Back to arcade
        </button>
        <strong>AVIATOR <span>CRASH</span></strong>
        <button className="arcade-wallet" onClick={onWallet} type="button">
          {formatPKR(account.balance)} <FiArrowUpRight aria-hidden="true" />
        </button>
      </header>

      <div className="arcade-game-content">
        <div className="arcade-game-heading">
          <div>
            <p className="arcade-eyebrow"><FiZap aria-hidden="true" /> VIRTUAL CREDIT ARCADE</p>
            <h1>{game.name}</h1>
            <p>{game.description}</p>
          </div>
          <div className="arcade-balance-card">
            <span>YOUR WALLET</span>
            <strong>{formatPKR(account.balance)}</strong>
          </div>
        </div>

        {runtime ? (
          <>
            <div className="arcade-game-layout">
              <form className="arcade-controls" onSubmit={play}>
                <div className="arcade-control-heading">
                  <span>ROUND SETUP</span>
                  <small>Virtual credits only</small>
                </div>
                <label htmlFor="arcade-stake">Stake</label>
                <div className="arcade-stake-input">
                  <input
                    autoComplete="off"
                    id="arcade-stake"
                    max={maxStake}
                    min="1"
                    onChange={(event) => setAmount(event.target.value)}
                    step="0.01"
                    type="number"
                    value={amount}
                  />
                  <span>PKR</span>
                </div>
                <div className="arcade-stake-presets">
                  {[10, 25, 50, 100].map((preset) => (
                    <button
                      disabled={preset > maxStake}
                      key={preset}
                      onClick={() => setAmount(String(preset))}
                      type="button"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <runtime.Controls
                  choice={choice}
                  onChoiceChange={setChoice}
                  outcome={lastPlay?.outcome || null}
                  playing={submitting}
                />
                <button
                  className="arcade-play-button"
                  disabled={submitting || stake < 1 || stake > maxStake}
                  type="submit"
                >
                  <FiRefreshCw aria-hidden="true" className={submitting ? "spinning" : ""} />
                  {submitting ? "Playing..." : `Play for ${formatPKR(stake || 0)}`}
                </button>
                {!error && stake > maxStake && (
                  <p className="arcade-error" role="status">Stake exceeds your available virtual credits.</p>
                )}
                {error && <p className="arcade-error" role="alert">{error}</p>}
                <p className="arcade-safety-note">
                  <FiShield aria-hidden="true" />
                  No real-money payments. Each round is recorded in your account history.
                </p>
              </form>

              <runtime.Board
                choice={choice}
                onChoiceChange={setChoice}
                outcome={lastPlay?.outcome || null}
                playing={submitting}
              />
            </div>

            <section aria-label="Round result" className={`arcade-result ${lastPlay?.outcome.won ? "won" : ""}`}>
              <div>
                <span>{lastPlay ? (lastPlay.outcome.won ? "ROUND WON" : "ROUND COMPLETE") : "WAITING FOR ROUND"}</span>
                <strong>{returnMessage}</strong>
              </div>
              <span>{lastPlay ? `${lastPlay.outcome.multiplier.toFixed(2)}×` : "—"}</span>
            </section>
          </>
        ) : (
          <section aria-label={`${game.name} game preview`} className="game-preview-page">
            <p className="arcade-eyebrow">GAME PREVIEW</p>
            <h2>This game is registered and ready for its own game component.</h2>
            <p>Its catalog listing and category are live; gameplay will be enabled when its game module is registered.</p>
          </section>
        )}

        <section aria-labelledby="arcade-history-title" className="arcade-history">
          <div className="arcade-history-heading">
            <div>
              <p className="arcade-eyebrow">PLAYER HISTORY</p>
              <h2 id="arcade-history-title">{game.name} rounds</h2>
            </div>
            <span>Only your rounds</span>
          </div>
          {historyLoading ? (
            <p className="arcade-history-note" role="status">Loading your game history…</p>
          ) : historyError ? (
            <p className="arcade-history-error" role="alert">{historyError}</p>
          ) : records.length ? (
            <ul className="arcade-history-list">
              {records.slice(0, 10).map((record) => (
                <li key={record.id}>
                  <div>
                    <strong>{record.result}</strong>
                    <small>{new Date(record.createdAt).toLocaleString()}</small>
                  </div>
                  <div>
                    <strong>{formatPKR(record.betAmount)} stake</strong>
                    <small>{record.outcome.multiplier.toFixed(2)}× result</small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="arcade-history-note">Your {game.name} results will appear here after you play.</p>
          )}
        </section>
      </div>
    </main>
  );
}
