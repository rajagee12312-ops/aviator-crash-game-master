import React from "react";
import {
  FiArrowLeft,
  FiCheck,
  FiPlus,
  FiRefreshCw,
  FiShield,
  FiX,
} from "react-icons/fi";
import { apiRequest } from "../../utils/api";
import { GameCatalogEntry, GameCategory } from "../../games/types";
import "./game-admin.scss";

interface GameAdminProps {
  token: string;
  onBack: () => void;
}

interface GameAdminResponse {
  games: GameCatalogEntry[];
}

const categories: GameCategory[] = ["Slots", "Mini Games", "Cards", "Crash"];
const artworkOptions = [
  "aviator",
  "cards",
  "coin-flip",
  "dice",
  "mini-games",
  "plinko",
  "slots",
];

export default function GameAdmin({ token, onBack }: GameAdminProps) {
  const [games, setGames] = React.useState<GameCatalogEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [savingId, setSavingId] = React.useState("");
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [form, setForm] = React.useState({
    id: "",
    name: "",
    description: "",
    category: "Mini Games" as GameCategory,
    art: "mini-games",
    hot: false,
  });

  const loadGames = React.useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const result = await apiRequest<GameAdminResponse>("/admin/games", {
        headers: { Authorization: `Bearer ${token}` },
      });
      setGames(result.games);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not load the game catalog."
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  React.useEffect(() => {
    void loadGames();
  }, [loadGames]);

  const toggleGame = async (game: GameCatalogEntry) => {
    setSavingId(game.id);
    setError("");
    setNotice("");
    try {
      await apiRequest<{ game: GameCatalogEntry }>(`/admin/games/${encodeURIComponent(game.id)}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: !game.enabled }),
      });
      setGames((previous) => previous.map((entry) => (
        entry.id === game.id ? { ...entry, enabled: !game.enabled } : entry
      )));
      setNotice(`${game.name} ${game.enabled ? "disabled" : "enabled"} in the public catalog.`);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not update this game."
      );
    } finally {
      setSavingId("");
    }
  };

  const registerGame = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<{ game: GameCatalogEntry }>("/admin/games", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(form),
      });
      setGames((previous) => [...previous, result.game]);
      setForm({
        id: "",
        name: "",
        description: "",
        category: "Mini Games",
        art: "mini-games",
        hot: false,
      });
      setNotice(`${result.game.name} was added as a preview. Register a game module before enabling gameplay.`);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not register this game."
      );
    }
  };

  return (
    <main className="game-admin-page">
      <header className="game-admin-topbar">
        <button className="game-admin-back" onClick={onBack} type="button">
          <FiArrowLeft aria-hidden="true" /> Back to arcade
        </button>
        <span><FiShield aria-hidden="true" /> GAME MANAGEMENT</span>
      </header>
      <div className="game-admin-content">
        <div className="game-admin-heading">
          <div>
            <p className="arcade-eyebrow">ADMIN ONLY</p>
            <h1>Game catalog</h1>
            <p>Manage public visibility and register new catalog previews. Existing player and game records are unchanged.</p>
          </div>
          <button className="game-admin-refresh" disabled={loading} onClick={() => void loadGames()} type="button">
            <FiRefreshCw className={loading ? "spinning" : ""} /> Refresh
          </button>
        </div>

        {error && <p className="game-admin-message error" role="alert">{error}</p>}
        {notice && <p className="game-admin-message success" role="status">{notice}</p>}

        <section aria-labelledby="registered-games-title" className="game-admin-panel">
          <div className="game-admin-panel-heading">
            <div>
              <p className="arcade-eyebrow">REGISTERED GAMES</p>
              <h2 id="registered-games-title">{games.length} catalog entries</h2>
            </div>
          </div>
          {loading ? (
            <p className="game-admin-empty" role="status">Loading catalog…</p>
          ) : (
            <ul className="game-admin-list">
              {games.map((game) => (
                <li key={game.id}>
                  <div className="game-admin-game-copy">
                    <strong>{game.name}</strong>
                    <span>{game.category} · {game.id}</span>
                  </div>
                  <span className={`game-admin-runtime ${game.playable ? "ready" : ""}`}>
                    {game.playable ? "Playable" : "Preview"}
                  </span>
                  <button
                    aria-label={`${game.enabled ? "Disable" : "Enable"} ${game.name}`}
                    className={`game-admin-toggle ${game.enabled ? "enabled" : ""}`}
                    disabled={savingId === game.id}
                    onClick={() => void toggleGame(game)}
                    type="button"
                  >
                    {game.enabled ? <FiCheck aria-hidden="true" /> : <FiX aria-hidden="true" />}
                    {game.enabled ? "Enabled" : "Disabled"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="register-game-title" className="game-admin-panel">
          <div className="game-admin-panel-heading">
            <div>
              <p className="arcade-eyebrow">EXTEND THE CATALOG</p>
              <h2 id="register-game-title">Register a game</h2>
            </div>
          </div>
          <form className="game-admin-form" onSubmit={registerGame}>
            <label>
              Game ID
              <input
                autoComplete="off"
                maxLength={48}
                onChange={(event) => setForm((previous) => ({ ...previous, id: event.target.value }))}
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                placeholder="example-game"
                required
                value={form.id}
              />
              <small>Lowercase letters, digits and hyphens.</small>
            </label>
            <label>
              Display name
              <input
                maxLength={48}
                onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
                required
                value={form.name}
              />
            </label>
            <label className="game-admin-wide">
              Description
              <input
                maxLength={180}
                onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))}
                required
                value={form.description}
              />
            </label>
            <label>
              Category
              <select
                onChange={(event) => setForm((previous) => ({ ...previous, category: event.target.value as GameCategory }))}
                value={form.category}
              >
                {categories.map((category) => <option key={category}>{category}</option>)}
              </select>
            </label>
            <label>
              Original artwork
              <select
                onChange={(event) => setForm((previous) => ({ ...previous, art: event.target.value }))}
                value={form.art}
              >
                {artworkOptions.map((art) => <option key={art}>{art}</option>)}
              </select>
            </label>
            <label className="game-admin-hot-option">
              <input
                checked={form.hot}
                onChange={(event) => setForm((previous) => ({ ...previous, hot: event.target.checked }))}
                type="checkbox"
              />
              Mark as Hot
            </label>
            <button className="game-admin-submit" type="submit">
              <FiPlus aria-hidden="true" /> Register preview
            </button>
          </form>
          <p className="game-admin-footnote">
            New catalog entries are previews by default. A new client and server game module must be added before the entry can handle play or virtual-credit transactions.
          </p>
        </section>
      </div>
    </main>
  );
}
