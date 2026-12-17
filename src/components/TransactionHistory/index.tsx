import React from "react";
import {
  FiArrowDownLeft,
  FiArrowLeft,
  FiArrowUpRight,
  FiBookOpen,
  FiClock,
  FiShield,
} from "react-icons/fi";
import { DemoAccount, DemoWalletTransaction } from "../../utils/interfaces";
import { apiRequest } from "../../utils/api";
import { formatPKR } from "../../utils/currency";
import "./transactions.scss";

interface TransactionHistoryPageProps {
  user: DemoAccount | null;
  token: string | null;
  onBack: () => void;
  onLogin: () => void;
}

interface WalletResponse {
  transactions: DemoWalletTransaction[];
}

function transactionLabel(transaction: DemoWalletTransaction) {
  switch (transaction.type) {
    case "deposit": return "Credit addition";
    case "withdraw": return "Credit removal";
    case "bet_debit": return "Bet placed";
    case "cashout_payout": return "Cashout payout";
    case "bet_refund": return "Bet refund";
    case "arcade_bet": return `${transaction.gameName || "Arcade"} stake`;
    case "arcade_payout": return `${transaction.gameName || "Arcade"} payout`;
    default: return "Wallet activity";
  }
}

function isCredit(transaction: DemoWalletTransaction) {
  return typeof transaction.balanceChange === "number"
    ? transaction.balanceChange >= 0
    : transaction.type === "deposit";
}

export default function TransactionHistoryPage({
  user,
  token,
  onBack,
  onLogin,
}: TransactionHistoryPageProps) {
  const [transactions, setTransactions] = React.useState<DemoWalletTransaction[]>([]);
  const [loading, setLoading] = React.useState(Boolean(user && token));
  const [error, setError] = React.useState("");
  const [reloadVersion, setReloadVersion] = React.useState(0);

  React.useEffect(() => {
    if (!user || !token) {
      setTransactions([]);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError("");
    apiRequest<WalletResponse>("/wallet", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((result) => {
        if (active) setTransactions(result.transactions);
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not load transaction history."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadVersion, token, user]);

  const totalDebits = transactions
    .filter((transaction) => !isCredit(transaction))
    .reduce((total, transaction) => total + transaction.amount, 0);
  const totalCredits = transactions
    .filter(isCredit)
    .reduce((total, transaction) => total + transaction.amount, 0);

  return (
    <main className="transactions-page">
      <header className="transactions-topbar">
        <button className="transactions-back" onClick={onBack} type="button">
          <FiArrowLeft aria-hidden="true" />
          <span>Back to lobby</span>
        </button>
        <span className="transactions-brand">AVIATOR <b>CRASH MASTER</b></span>
      </header>

      <div className="transactions-content">
        <div className="transactions-heading">
          <div className="transactions-heading-icon"><FiBookOpen aria-hidden="true" /></div>
          <div>
            <p className="transactions-eyebrow">PLAYER ACTIVITY</p>
            <h1>Transaction history</h1>
            <p>Wallet and game activity recorded for your demo account.</p>
          </div>
          <span className="transactions-virtual-tag"><FiShield aria-hidden="true" /> VIRTUAL CREDITS</span>
        </div>

        {user && (
          <section aria-label="Transaction totals" className="transaction-summary">
            <div><span>Entries</span><strong>{transactions.length}</strong></div>
            <div><span>Credits in</span><strong>+{formatPKR(totalCredits)}</strong></div>
            <div><span>Credits out</span><strong>−{formatPKR(totalDebits)}</strong></div>
          </section>
        )}

        {!user || !token ? (
          <section className="transactions-empty">
            <FiClock aria-hidden="true" />
            <h2>Sign in to see saved activity</h2>
            <p>Guest activity is temporary. Sign in to view your account’s saved wallet and betting transactions.</p>
            <button className="transactions-primary" onClick={onLogin} type="button">Sign in</button>
          </section>
        ) : loading ? (
          <section className="transactions-empty" role="status">
            <FiClock aria-hidden="true" />
            <p>Loading your transaction history…</p>
          </section>
        ) : error ? (
          <section className="transactions-error" role="alert">
            <p>{error}</p>
            <button onClick={() => setReloadVersion((version) => version + 1)} type="button">
              Try again
            </button>
          </section>
        ) : transactions.length ? (
          <section aria-label="Saved wallet and betting transactions" className="transactions-list">
            {transactions.map((transaction) => {
              const credit = isCredit(transaction);
              return (
                <article className="transaction-row" key={transaction.id}>
                  <span className={`transaction-row-icon ${credit ? "credit" : "debit"}`}>
                    {credit
                      ? <FiArrowDownLeft aria-hidden="true" />
                      : <FiArrowUpRight aria-hidden="true" />}
                  </span>
                  <div className="transaction-row-main">
                    <strong>{transactionLabel(transaction)}</strong>
                    <span>{new Date(transaction.createdAt).toLocaleString()}</span>
                    {transaction.roundId && <small>Round #{transaction.roundId}</small>}
                    {transaction.gameOutcome && (
                      <small>
                        {transaction.gameOutcome.won ? "Win" : "Result"} · {transaction.gameName} practice
                      </small>
                    )}
                  </div>
                  <div className="transaction-row-amount">
                    <strong className={credit ? "credit" : "debit"}>
                      {credit ? "+" : "−"}{formatPKR(transaction.amount)}
                    </strong>
                    <span>Balance {formatPKR(transaction.balanceAfter)}</span>
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          <section className="transactions-empty">
            <FiClock aria-hidden="true" />
            <h2>No transactions yet</h2>
            <p>Wallet changes, game bets, payouts, cashouts, and refunds will appear here.</p>
          </section>
        )}
      </div>
    </main>
  );
}
