import React from "react";
import {
  FiArrowUpRight,
  FiActivity,
  FiBookOpen,
  FiChevronLeft,
  FiChevronRight,
  FiCreditCard,
  FiDownload,
  FiGift,
  FiGrid,
  FiHeadphones,
  FiHome,
  FiLogOut,
  FiLayers,
  FiMenu,
  FiShield,
  FiTarget,
  FiTrendingUp,
  FiUsers,
  FiUser,
  FiX,
  FiZap,
} from "react-icons/fi";
import { toast } from "react-toastify";
import AccountPage, { AccountMode } from "./components/Account";
import WalletPage from "./components/Wallet";
import BetsUsers from "./components/bet-users";
import Header from "./components/header";
import Main from "./components/Main";
import ArcadeGame from "./components/ArcadeGame";
import GameAdmin from "./components/GameAdmin";
import Context, { reconnectSocketSession } from "./context";
import rocket from "./assets/images/rocket5.gif";
import aviatorCardArt from "./assets/images/lobby/aviator-card.svg";
import cardsCardArt from "./assets/images/lobby/cards-card.svg";
import miniGamesCardArt from "./assets/images/lobby/mini-games-card.svg";
import { ApiRequestError, apiRequest } from "./utils/api";
import { getGameArtwork, getGameRuntime } from "./games/runtime-registry";
import { GameCatalogEntry, GameCategory } from "./games/types";
import TransactionHistoryPage from "./components/TransactionHistory";
import {
  DemoAccount,
  GameStatusType,
  UserType,
  init_userInfo,
} from "./utils/interfaces";
import { formatPKR } from "./utils/currency";
import "./lobby.scss";

type AppPage = "home" | "game" | "arcade" | "preview" | "admin-games" | "wallet" | "transactions" | "login" | "register" | "profile" | "support";
type LobbyCategory = "All" | "Hot" | GameCategory;

const gameCategories: LobbyCategory[] = [
  "All",
  "Hot",
  "Slots",
  "Mini Games",
  "Cards",
  "Crash",
];

const lobbyCategories = [
  { label: "Hot", category: "Hot" as const, icon: <FiZap aria-hidden="true" /> },
  { label: "Slot", category: "Slots" as const, icon: <FiGrid aria-hidden="true" /> },
  { label: "Mini Games", category: "Mini Games" as const, icon: <FiActivity aria-hidden="true" /> },
  { label: "Cards", category: "Cards" as const, icon: <FiLayers aria-hidden="true" /> },
  { label: "Crash", category: "Crash" as const, icon: <FiTarget aria-hidden="true" /> },
];

const promoSlides = [
  {
    id: "flight",
    eyebrow: "THE ARCADE HEADLINER",
    title: "Take your seat in the sky.",
    description: "Follow the live Aviator round and decide when to cash out.",
    action: "Play Aviator",
    art: aviatorCardArt,
    theme: "flight",
  },
  {
    id: "practice",
    eyebrow: "PRACTICE, YOUR WAY",
    title: "Your credits. Your pace.",
    description: "Explore the wallet with virtual credits only. No real-money payments.",
    action: "Open wallet",
    art: miniGamesCardArt,
    theme: "practice",
  },
  {
    id: "arcade",
    eyebrow: "MORE TO EXPLORE",
    title: "Find your next favorite.",
    description: "Play original mini-games and browse slots, cards, and crash previews.",
    action: "Browse games",
    art: cardsCardArt,
    theme: "arcade",
  },
] as const;

interface LobbyProps {
  balance: number;
  gameState: GameStatusType;
  playerName: string;
  signedIn: boolean;
  games: GameCatalogEntry[];
  catalogLoading: boolean;
  catalogError: string;
  isAdmin: boolean;
  onNavigate: (page: AppPage) => void;
  onPlay: () => void;
  onOpenGame: (game: GameCatalogEntry) => void;
  onAdminOpen: () => void;
  onLogout: () => void;
}

interface MobileBottomNavProps {
  currentPage: "home" | "wallet" | "transactions" | "support" | "profile";
  onNavigate: (page: AppPage) => void;
  onPlay: () => void;
}

function MobileBottomNav({ currentPage, onNavigate, onPlay }: MobileBottomNavProps) {
  const items: Array<{
    page: MobileBottomNavProps["currentPage"];
    label: string;
    icon: React.ReactNode;
  }> = [
    { page: "home", label: "Home", icon: <FiHome aria-hidden="true" /> },
    { page: "wallet", label: "Wallet", icon: <FiCreditCard aria-hidden="true" /> },
    { page: "transactions", label: "History", icon: <FiBookOpen aria-hidden="true" /> },
    { page: "support", label: "Support", icon: <FiHeadphones aria-hidden="true" /> },
    { page: "profile", label: "Profile", icon: <FiUser aria-hidden="true" /> },
  ];

  return (
    <nav aria-label="Mobile navigation" className="mobile-bottom-nav">
      {items.slice(0, 2).map((item) => (
        <button
          aria-current={currentPage === item.page ? "page" : undefined}
          className={currentPage === item.page ? "active" : ""}
          key={item.page}
          onClick={() => onNavigate(item.page)}
          type="button"
        >
          {item.icon}<span>{item.label}</span>
        </button>
      ))}
      <button className="mobile-play" onClick={onPlay} type="button">
        <FiTrendingUp aria-hidden="true" /><span>Play</span>
      </button>
      {items.slice(2).map((item) => (
        <button
          aria-current={currentPage === item.page ? "page" : undefined}
          className={currentPage === item.page ? "active" : ""}
          key={item.page}
          onClick={() => onNavigate(item.page)}
          type="button"
        >
          {item.icon}<span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

interface LobbyBottomNavProps {
  onHome: () => void;
  onPromo: () => void;
  onDeposit: () => void;
  onSupport: () => void;
  onProfile: () => void;
}

function LobbyBottomNav({
  onHome,
  onPromo,
  onDeposit,
  onSupport,
  onProfile,
}: LobbyBottomNavProps) {
  return (
    <nav aria-label="Primary navigation" className="lobby-bottom-nav">
      <button aria-current="page" className="active" onClick={onHome} type="button">
        <FiHome aria-hidden="true" /><span>Home</span>
      </button>
      <button onClick={onPromo} type="button">
        <FiGift aria-hidden="true" /><span>Promo</span>
      </button>
      <button onClick={onDeposit} type="button">
        <FiCreditCard aria-hidden="true" /><span>Deposit</span>
      </button>
      <button onClick={onSupport} type="button">
        <FiHeadphones aria-hidden="true" /><span>Support</span>
      </button>
      <button onClick={onProfile} type="button">
        <FiUser aria-hidden="true" /><span>Profile</span>
      </button>
    </nav>
  );
}

function Lobby({
  balance,
  gameState,
  playerName,
  signedIn,
  games,
  catalogLoading,
  catalogError,
  isAdmin,
  onNavigate,
  onPlay,
  onOpenGame,
  onAdminOpen,
  onLogout,
}: LobbyProps) {
  const [category, setCategory] = React.useState<LobbyCategory>("Hot");
  const [promoIndex, setPromoIndex] = React.useState(0);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const gamesSectionRef = React.useRef<HTMLElement>(null);
  const promoSectionRef = React.useRef<HTMLElement>(null);
  const lobbyShellRef = React.useRef<HTMLDivElement>(null);
  const { onlinePlayerCount } = React.useContext(Context);
  const roundIsLive = gameState.GameState === "FLYING";
  const roundHasCrashed = gameState.GameState === "CRASHED";
  const aviatorEnabled = games.some((game) => game.id === "aviator");
  const visibleGames = games.filter(
    (game) => category === "All"
      || (category === "Hot" ? game.hot : game.category === category)
  );
  const currentPromo = promoSlides[promoIndex];
  const multiplier = roundIsLive || roundHasCrashed
    ? `${Number(gameState.currentNum).toFixed(2)}×`
    : "1.00×";
  const openGames = () => gamesSectionRef.current?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
  const openPromo = () => promoSectionRef.current?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
  const navigate = (page: AppPage) => {
    setMenuOpen(false);
    onNavigate(page);
  };
  const returnHome = () => lobbyShellRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  const showInstallHelp = () => {
    toast.info("This demo runs in your browser. Use the browser menu to add it to your home screen.");
  };

  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      setPromoIndex((index) => (index + 1) % promoSlides.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, []);

  const openPromoAction = () => {
    if (currentPromo.id === "flight") {
      onPlay();
    } else if (currentPromo.id === "practice") {
      onNavigate("wallet");
    } else {
      setCategory("All");
      openGames();
    }
  };

  const openGame = (game: GameCatalogEntry) => onOpenGame(game);

  return (
    <div className="lobby-page-frame">
      <div className="lobby-shell" ref={lobbyShellRef}>
        <div className="app-download-bar">
          <span className="app-download-mark">AC</span>
          <span className="app-download-copy">
            <strong>Aviator Crash Master</strong>
            <small>Practice arcade · virtual credits</small>
          </span>
          <button onClick={showInstallHelp} type="button">
            <FiDownload aria-hidden="true" /> Get the app
          </button>
        </div>

      <header className="lobby-header">
        <div className="lobby-header-brand">
          <button
            aria-controls="lobby-quick-menu"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            className="lobby-menu-toggle"
            onClick={() => setMenuOpen((isOpen) => !isOpen)}
            type="button"
          >
            {menuOpen ? <FiX aria-hidden="true" /> : <FiMenu aria-hidden="true" />}
          </button>
          <button
            aria-label="Aviator Crash home"
            className="brand-lockup"
            onClick={() => {
              navigate("home");
              returnHome();
            }}
            type="button"
          >
            <span className="brand-mark">AC</span>
            <span className="brand-wordmark">AVIATOR <b>CRASH</b></span>
          </button>
        </div>

        <div className="header-account">
          <button
            className="header-wallet"
            onClick={() => navigate("wallet")}
            type="button"
          >
            <FiCreditCard aria-hidden="true" />
            <span>{formatPKR(balance)}</span>
          </button>
          {signedIn ? (
            <>
              <button
                className="profile-chip"
                onClick={() => navigate("profile")}
                type="button"
              >
                <span className="profile-avatar">{playerName.slice(0, 1).toUpperCase()}</span>
                <span>{playerName}</span>
              </button>
              <button aria-label="Sign out" className="icon-button signout-button" onClick={onLogout} type="button">
                <FiLogOut aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button className="header-login" onClick={() => navigate("login")} type="button">Log in</button>
              <button className="header-register" onClick={() => navigate("register")} type="button">Register</button>
            </>
          )}
        </div>
      </header>

      {menuOpen && (
        <nav aria-label="Quick navigation" className="lobby-menu-panel" id="lobby-quick-menu">
          <button onClick={() => { setMenuOpen(false); returnHome(); }} type="button"><FiHome /> Lobby</button>
          <button onClick={() => { setMenuOpen(false); openGames(); }} type="button"><FiGrid /> Games</button>
          <button onClick={() => navigate("wallet")} type="button"><FiCreditCard /> Wallet & deposit</button>
          <button onClick={() => navigate("transactions")} type="button"><FiBookOpen /> Transaction history</button>
          <button onClick={() => navigate("support")} type="button"><FiHeadphones /> Support</button>
          <button onClick={() => navigate("profile")} type="button"><FiUser /> Profile</button>
          {isAdmin && (
            <button onClick={onAdminOpen} type="button"><FiShield /> Game management</button>
          )}
          {!signedIn && (
            <div className="lobby-menu-auth">
              <button onClick={() => navigate("login")} type="button">Log in</button>
              <button onClick={() => navigate("register")} type="button">Register</button>
            </div>
          )}
        </nav>
      )}

      <main className="lobby-content">
        <section
          aria-label="Featured promotions"
          aria-roledescription="carousel"
          className={`promo-carousel promo-${currentPromo.theme}`}
          ref={promoSectionRef}
        >
          <div className="promo-copy" aria-live="polite">
            <p className="promo-eyebrow">{currentPromo.eyebrow}</p>
            <h2>{currentPromo.title}</h2>
            <p className="promo-description">{currentPromo.description}</p>
            <button className="promo-action" onClick={openPromoAction} type="button">
              {currentPromo.action}
              <FiArrowUpRight aria-hidden="true" />
            </button>
          </div>
          <div className="promo-art" aria-hidden="true">
            <img src={currentPromo.art} alt="" />
            <span className="promo-art-orbit" />
          </div>
          <div className="promo-controls">
            <button
              aria-label="Previous promotion"
              onClick={() => setPromoIndex((index) => (index + promoSlides.length - 1) % promoSlides.length)}
              type="button"
            >
              <FiChevronLeft aria-hidden="true" />
            </button>
            <div className="promo-dots" aria-label="Choose a promotion">
              {promoSlides.map((slide, index) => (
                <button
                  aria-label={`Show promotion ${index + 1}: ${slide.title}`}
                  aria-pressed={promoIndex === index}
                  className={promoIndex === index ? "active" : ""}
                  key={slide.id}
                  onClick={() => setPromoIndex(index)}
                  type="button"
                />
              ))}
            </div>
            <button
              aria-label="Next promotion"
              onClick={() => setPromoIndex((index) => (index + 1) % promoSlides.length)}
              type="button"
            >
              <FiChevronRight aria-hidden="true" />
            </button>
          </div>
        </section>

        <section aria-label="Popular games" className="games-shortcuts">
          <div className="games-shortcuts-track">
            {games.slice(0, 8).map((game) => (
              <button
                aria-label={`Open ${game.name}`}
                className="game-shortcut"
                key={game.id}
                onClick={() => openGame(game)}
                type="button"
              >
                <span className="game-shortcut-art">
                  <img alt="" loading="lazy" src={getGameArtwork(game.art)} />
                </span>
                <span>{game.name}</span>
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Daily reward promotion" className="daily-reward">
          <span className="daily-reward-icon"><FiGift aria-hidden="true" /></span>
          <span className="daily-reward-copy">
            <strong>Daily Reward</strong>
            <small>Pick a game for today’s practice session</small>
          </span>
          <button onClick={() => { setCategory("Hot"); openGames(); }} type="button">
            View <FiChevronRight aria-hidden="true" />
          </button>
        </section>

        <nav aria-label="Game categories" className="category-shortcuts">
          {lobbyCategories.map((item) => (
            <button
              aria-pressed={category === item.category}
              className={category === item.category ? "selected" : ""}
              key={item.label}
              onClick={() => {
                setCategory(item.category);
                openGames();
              }}
              type="button"
            >
              <span className={`category-shortcut-icon category-${item.category.toLowerCase().replace(/\s+/g, "-")}`}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <section aria-label="Featured game: Aviator" className="featured-game">
          <div className="featured-grid">
            <div className="featured-copy">
              <div className="featured-status">
                <span className="featured-tag">FEATURED GAME</span>
                <span className={`round-indicator ${roundIsLive ? "active" : ""} ${roundHasCrashed ? "finished" : ""}`}>
                  <i /> {roundIsLive ? "ROUND LIVE" : roundHasCrashed ? "ROUND COMPLETE" : "NEXT ROUND"}
                </span>
              </div>
              <h2>Aviator</h2>
              <p>Watch the flight climb. Cash out before the round ends.</p>
              <div className="featured-multiplier">
                <strong>{multiplier}</strong>
                <span>{roundIsLive ? "CURRENT MULTIPLIER" : roundHasCrashed ? "LAST CRASH POINT" : "NEXT ROUND"}</span>
              </div>
              <button
                className="primary-play"
                disabled={!aviatorEnabled}
                onClick={onPlay}
                type="button"
              >
                <FiTrendingUp aria-hidden="true" />
                {aviatorEnabled ? "Play Aviator" : "Aviator is disabled"}
                <FiArrowUpRight aria-hidden="true" />
              </button>
            </div>
            <div className="flight-art" aria-hidden="true">
              <div className="flight-orbit orbit-one" />
              <div className="flight-orbit orbit-two" />
              <div className="flight-path" />
              <div className="flight-glow" />
              <img src={rocket} alt="" />
              <span className="flight-art-label">AC / 01</span>
            </div>
          </div>
          <div className="featured-foot">
            <span><i className="status-dot" /> Real-time rounds</span>
            <span>Original game · Original sounds</span>
          </div>
        </section>

        <section aria-label="Live game information" className="lobby-telemetry">
          <div className="telemetry-item">
            <span className="telemetry-icon"><FiActivity aria-hidden="true" /></span>
            <span><small>ROUND ID</small><strong>#{gameState.roundId || "—"}</strong></span>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-icon"><FiUsers aria-hidden="true" /></span>
            <span><small>PLAYERS ONLINE</small><strong>{onlinePlayerCount}</strong></span>
          </div>
          <div className="telemetry-item telemetry-status">
            <i className={`status-dot ${roundIsLive ? "is-live" : ""}`} />
            <span><small>GAME STATUS</small><strong>{roundIsLive ? "Live flight" : roundHasCrashed ? "Round complete" : "Ready for take-off"}</strong></span>
          </div>
          <span className="telemetry-disclaimer"><FiShield aria-hidden="true" /> DEMO CREDITS ONLY</span>
        </section>

        <section aria-label="Virtual wallet summary" className="wallet-teaser">
          <div className="wallet-teaser-icon"><FiCreditCard aria-hidden="true" /></div>
          <div className="wallet-teaser-copy">
            <span>YOUR PRACTICE WALLET</span>
            <strong>{formatPKR(balance)} <small>credits</small></strong>
          </div>
          <p>Use virtual credits only. No payments or payouts are connected.</p>
          <div className="wallet-teaser-actions">
            <button onClick={() => onNavigate("wallet")} type="button">Open wallet <FiChevronRight aria-hidden="true" /></button>
          </div>
        </section>

        <section aria-labelledby="games-title" className="games-section" ref={gamesSectionRef}>
          <div className="games-heading">
            <div>
              <p className="eyebrow">PICK A GAME</p>
              <h2 id="games-title">The game room</h2>
            </div>
            <span className="game-count">{games.length} games in the arcade</span>
          </div>

          <div aria-label="Game categories" className="game-filters" role="tablist">
            {gameCategories.map((item) => (
              <button
                aria-selected={category === item}
                className={category === item ? "active" : ""}
                key={item}
                onClick={() => setCategory(item)}
                role="tab"
                id={`game-category-${item.toLowerCase().replace(/\s+/g, "-")}`}
                type="button"
              >
                {item}
              </button>
            ))}
          </div>

          {catalogError && <p className="catalog-error" role="alert">{catalogError}</p>}
          {catalogLoading ? (
            <p className="catalog-loading" role="status">Loading games…</p>
          ) : !visibleGames.length ? (
            <p className="catalog-loading" role="status">No games are available in this category.</p>
          ) : <div className="game-grid">
            {visibleGames.map((game) => (
              <button
                aria-label={`${game.name}, ${game.playable ? "playable" : "preview"}`}
                className={`game-tile accent-${game.accent || "blue"} ${game.playable ? "game-ready" : ""}`}
                key={game.id}
                onClick={() => openGame(game)}
                type="button"
              >
                <span className="game-card-art">
                  <img alt="" loading="lazy" src={getGameArtwork(game.art)} />
                  <span className={`game-state ${game.playable ? "ready" : ""}`}>
                    {game.playable ? "PLAYABLE" : "PREVIEW"}
                  </span>
                  {game.hot && <span className="game-hot-tag">HOT</span>}
                </span>
                <span className="game-tile-content">
                  <span className="game-tile-heading">
                    <span className="game-tile-title">{game.name}</span>
                    <FiChevronRight aria-hidden="true" />
                  </span>
                  <span className="game-tile-description">{game.description}</span>
                  <span className="game-tile-bottom">
                    <span>{game.category}</span>
                    <span>{game.playable ? "Play now" : "Open preview"}</span>
                  </span>
                </span>
              </button>
            ))}
          </div>}
        </section>

        <section className="lobby-safety">
          <FiShield aria-hidden="true" />
          <p><strong>Practice play only.</strong> Credits have no cash value. No deposits, withdrawals, or payment services move real money.</p>
          <button onClick={() => onNavigate("support")} type="button">About virtual credits <FiChevronRight aria-hidden="true" /></button>
        </section>
      </main>

      <LobbyBottomNav
        onHome={returnHome}
        onPromo={openPromo}
        onDeposit={() => navigate("wallet")}
        onSupport={() => navigate("support")}
        onProfile={() => navigate("profile")}
      />
      </div>
    </div>
  );
}

interface PlayerPageProps {
  account: DemoAccount | null;
  onBack: () => void;
  onLogin: () => void;
  onLogout: () => void;
  onWallet: () => void;
}

function ProfilePage({ account, onBack, onLogin, onLogout, onWallet }: PlayerPageProps) {
  return (
    <main className="info-page">
      <button className="info-back" onClick={onBack} type="button">← Back to lobby</button>
      <section className="info-card">
        <div className="profile-large-avatar">{account?.username.slice(0, 1).toUpperCase() || <FiUser />}</div>
        <p className="eyebrow">PLAYER PROFILE</p>
        <h1>{account ? account.username : "Guest player"}</h1>
        <p>{account ? account.email : "You are playing with a temporary virtual balance."}</p>
        <div className="profile-balance"><span>Virtual wallet balance</span><strong>{(account?.balance ?? 1000).toFixed(2)} credits</strong></div>
        <div className="profile-actions">
          <button className="primary-play" onClick={account ? onWallet : onLogin} type="button">
            {account ? "Open wallet" : "Sign in or create account"}
          </button>
          {account && <button className="secondary-action" onClick={onLogout} type="button">Sign out <FiLogOut /></button>}
        </div>
        <small>Virtual credits have no cash value.</small>
      </section>
    </main>
  );
}

function SupportPage({ onBack }: { onBack: () => void }) {
  return (
    <main className="info-page">
      <button className="info-back" onClick={onBack} type="button">← Back to lobby</button>
      <section className="support-intro">
        <span className="support-icon"><FiHeadphones /></span>
        <p className="eyebrow">PLAYER HELP</p>
        <h1>Game support</h1>
        <p>Quick answers about the Aviator Crash practice arcade.</p>
      </section>
      <section aria-label="Frequently asked questions" className="support-faq">
        <details>
          <summary>Are the wallet credits real money?</summary>
          <p>No. Credits are virtual and have no cash value. No payment or payout services are connected.</p>
        </details>
        <details>
          <summary>Which game is playable?</summary>
          <p>Aviator, Dice 3D, Coin Flip, and Plinko have registered game modules. Other catalog entries open previews until their game modules are registered.</p>
        </details>
        <details>
          <summary>Will my account and wallet stay forever?</summary>
          <p>Registered accounts and wallets persist when the backend is connected to MongoDB. If its database is unavailable, the service reports the connection problem instead of silently switching to temporary storage.</p>
        </details>
        <details>
          <summary>How do I keep playing as a guest?</summary>
          <p>Return to the lobby and choose Play Aviator. A virtual balance is available without signing in.</p>
        </details>
      </section>
    </main>
  );
}

function GamePreviewPage({
  game,
  onBack,
}: {
  game: GameCatalogEntry;
  onBack: () => void;
}) {
  return (
    <main className="game-preview-page">
      <button className="info-back" onClick={onBack} type="button">← Back to arcade</button>
      <section className="game-preview-card">
        <img alt="" src={getGameArtwork(game.art)} />
        <p className="arcade-eyebrow">{game.category.toUpperCase()} · GAME PREVIEW</p>
        <h1>{game.name}</h1>
        <p>{game.description}</p>
        <span>This game is in the catalog. Its play module is not available yet.</span>
        <button className="primary-play" onClick={onBack} type="button">Return to games</button>
      </section>
    </main>
  );
}

function GameRoom({
  onLobby,
  onWallet,
}: {
  onLobby: () => void;
  onWallet: () => void;
}) {
  const { rechargeState, errorBackend, clearRechargeState } = React.useContext(Context);

  return (
    <div className="main-container">
      {errorBackend && (
        <div className="game-connection-alert" role="status">
          Connection to the game server was lost. Reconnecting...
        </div>
      )}
      {rechargeState && (
        <div className="recharge credit-recharge">
          <div aria-labelledby="credit-recharge-title" aria-modal="true" className="recharge-body" role="dialog">
            <button aria-label="Close virtual balance notice" className="credit-recharge-close" onClick={clearRechargeState} type="button">×</button>
            <div className="recharge-body-font" id="credit-recharge-title">Virtual credits are low</div>
            <p>This game uses virtual credits only. No payment is needed.</p>
            <button className="credit-recharge-button" onClick={() => {
              clearRechargeState();
              onWallet();
            }} type="button">
              Open wallet
            </button>
          </div>
        </div>
      )}
      <Header onLobby={onLobby} onWallet={onWallet} />
      <div className="game-container">
        <BetsUsers />
        <Main />
      </div>
    </div>
  );
}

function updateContextUser(updateUserInfo: (attrs: Partial<UserType>) => void, user: DemoAccount, token: string) {
  updateUserInfo({
    balance: user.balance,
    userName: user.username,
    userId: user.id,
    token,
    Session_Token: token,
  });
}

function resetContextUser(
  updateUserInfo: (attrs: Partial<UserType>) => void,
  update: (attrs: { userInfo: UserType }) => void
) {
  const guestUser: UserType = {
    ...init_userInfo,
    balance: 1000,
    userName: "Guest Player",
    f: { ...init_userInfo.f },
    s: { ...init_userInfo.s },
  };
  updateUserInfo(guestUser);
  update({ userInfo: guestUser });
}

function App() {
  const {
    userInfo,
    updateUserInfo,
    update,
    currentNum,
    currentSecondNum,
    GameState,
    time,
    durationMs,
    roundId,
  } = React.useContext(Context);
  const gameState: GameStatusType = {
    currentNum,
    currentSecondNum,
    GameState,
    time,
    durationMs,
    roundId,
  };
  const [page, setPage] = React.useState<AppPage>("home");
  const [gameCatalog, setGameCatalog] = React.useState<GameCatalogEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = React.useState(true);
  const [catalogError, setCatalogError] = React.useState("");
  const [selectedGameId, setSelectedGameId] = React.useState<string | null>(null);
  const [previewGame, setPreviewGame] = React.useState<GameCatalogEntry | null>(null);
  const [account, setAccount] = React.useState<DemoAccount | null>(null);
  const [sessionToken, setSessionToken] = React.useState<string | null>(() =>
    window.sessionStorage.getItem("aviator.demo-session")
  );
  const updateUserInfoRef = React.useRef(updateUserInfo);
  updateUserInfoRef.current = updateUserInfo;
  const updateStateRef = React.useRef(update);
  updateStateRef.current = update;
  const gameUserInfoRef = React.useRef(userInfo);
  gameUserInfoRef.current = userInfo;
  const pendingGameIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (page !== "home") return;
    let active = true;
    setCatalogLoading(true);
    setCatalogError("");
    apiRequest<{ games: GameCatalogEntry[] }>("/games")
      .then((result) => {
        if (active) setGameCatalog(result.games);
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        const message = requestError instanceof Error
          ? requestError.message
          : "Could not load the game catalog.";
        setCatalogError(message);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page]);

  React.useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    apiRequest<{ user: DemoAccount }>("/auth/me", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((result) => {
        if (active) {
          setAccount(result.user as DemoAccount);
          updateContextUser(updateUserInfoRef.current, result.user as DemoAccount, sessionToken);
        }
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        if (requestError instanceof ApiRequestError && requestError.status === 401) {
          window.sessionStorage.removeItem("aviator.demo-session");
          setSessionToken(null);
          setAccount(null);
          resetContextUser(updateUserInfoRef.current, updateStateRef.current);
          reconnectSocketSession(null);
          toast.info("Your account session expired. Please sign in again.");
          return;
        }
        toast.error(
          requestError instanceof Error
            ? requestError.message
            : "Could not verify the account session."
        );
      });
    return () => {
      active = false;
    };
  }, [sessionToken]);

  React.useEffect(() => {
    setAccount((previous) =>
      previous && previous.balance !== userInfo.balance
        ? { ...previous, balance: userInfo.balance }
        : previous
    );
  }, [userInfo.balance]);

  const updateAccountBalance = React.useCallback((balance: number) => {
    setAccount((previous) => previous ? { ...previous, balance } : previous);
    updateUserInfoRef.current({ balance });
    updateStateRef.current({
      userInfo: { ...gameUserInfoRef.current, balance },
    });
  }, []);

  const playAviator = () => {
    if (!gameCatalog.some((game) => game.id === "aviator")) {
      toast.error("Aviator is currently disabled.");
      return;
    }
    setPage("game");
  };

  const openCatalogGame = (game: GameCatalogEntry) => {
    if (game.id === "aviator") {
      playAviator();
      return;
    }
    if (game.playable && getGameRuntime(game.id)) {
      if (!account || !sessionToken) {
        pendingGameIdRef.current = game.id;
        toast.info("Sign in to play with your saved virtual wallet.");
        setPage("login");
        return;
      }
      setSelectedGameId(game.id);
      setPage("arcade");
      return;
    }
    setPreviewGame(game);
    setPage("preview");
  };

  const handleAuthSuccess = (user: DemoAccount, token: string) => {
    window.sessionStorage.setItem("aviator.demo-session", token);
    setSessionToken(token);
    setAccount(user);
    updateContextUser(updateUserInfoRef.current, user, token);
    reconnectSocketSession(token);
    const pendingGameId = pendingGameIdRef.current;
    if (pendingGameId) {
      pendingGameIdRef.current = null;
      setSelectedGameId(pendingGameId);
      setPage("arcade");
    } else {
      setPage("home");
    }
    toast.success(`Welcome, ${user.username}. Your account is ready.`);
  };

  const logout = async () => {
    if (sessionToken) {
      try {
        await apiRequest<{ status: string }>("/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
      } catch {
        toast.error("Could not reach the server; this device will still sign out.");
      }
    }
    window.sessionStorage.removeItem("aviator.demo-session");
    setSessionToken(null);
    setAccount(null);
    resetContextUser(updateUserInfoRef.current, updateStateRef.current);
    reconnectSocketSession(null);
    setPage("home");
  };

  if (page === "login" || page === "register") {
    return (
      <AccountPage
        mode={page as AccountMode}
        onBack={() => setPage("home")}
        onSuccess={handleAuthSuccess}
        onSwitch={(mode) => setPage(mode)}
      />
    );
  }

  if (page === "wallet") {
    return (
      <>
        <WalletPage
          guestBalance={userInfo.balance}
          onBack={() => setPage("home")}
          onBalanceChange={updateAccountBalance}
          onHistory={() => setPage("transactions")}
          onLogin={() => setPage("login")}
          token={sessionToken}
          user={account}
        />
        <MobileBottomNav
          currentPage="wallet"
          onNavigate={setPage}
          onPlay={() => setPage("game")}
        />
      </>
    );
  }

  if (page === "transactions") {
    return (
      <>
        <TransactionHistoryPage
          onBack={() => setPage("home")}
          onLogin={() => setPage("login")}
          token={sessionToken}
          user={account}
        />
        <MobileBottomNav
          currentPage="transactions"
          onNavigate={setPage}
          onPlay={() => setPage("game")}
        />
      </>
    );
  }

  if (page === "profile") {
    return (
      <>
        <ProfilePage
          account={account}
          onBack={() => setPage("home")}
          onLogin={() => setPage("login")}
          onLogout={logout}
          onWallet={() => setPage("wallet")}
        />
        <MobileBottomNav
          currentPage="profile"
          onNavigate={setPage}
          onPlay={() => setPage("game")}
        />
      </>
    );
  }

  if (page === "support") {
    return (
      <>
        <SupportPage onBack={() => setPage("home")} />
        <MobileBottomNav
          currentPage="support"
          onNavigate={setPage}
          onPlay={() => setPage("game")}
        />
      </>
    );
  }

  if (page === "admin-games" && account?.isAdmin && sessionToken) {
    return <GameAdmin onBack={() => setPage("home")} token={sessionToken} />;
  }

  if (page === "admin-games") {
    return (
      <main className="info-page">
        <button className="info-back" onClick={() => setPage("home")} type="button">← Back to lobby</button>
        <section className="info-card">
          <FiShield aria-hidden="true" />
          <h1>Administrator access required</h1>
          <p>Game catalog controls are limited to accounts authorized by the server.</p>
        </section>
      </main>
    );
  }

  if (page === "preview" && previewGame) {
    return <GamePreviewPage game={previewGame} onBack={() => setPage("home")} />;
  }

  const selectedArcadeGame = gameCatalog.find((game) => game.id === selectedGameId);
  if (page === "arcade" && account && sessionToken) {
    if (selectedArcadeGame && selectedArcadeGame.playable) {
      return (
        <ArcadeGame
          account={account}
          game={selectedArcadeGame}
          onBack={() => setPage("home")}
          onBalanceChange={updateAccountBalance}
          onLogin={() => setPage("login")}
          onWallet={() => setPage("wallet")}
          token={sessionToken}
        />
      );
    }
    return <GamePreviewPage
      game={selectedArcadeGame || {
        id: "unavailable",
        name: "Game unavailable",
        description: "This game is no longer available.",
        category: "Mini Games",
        art: "mini-games",
        hot: false,
        enabled: false,
        playable: false,
      }}
      onBack={() => setPage("home")}
    />;
  }

  if (page === "game") {
    return (
      <GameRoom
        onLobby={() => setPage("home")}
        onWallet={() => setPage("wallet")}
      />
    );
  }

  return (
    <Lobby
      balance={account?.balance ?? userInfo.balance}
      gameState={gameState}
      games={gameCatalog}
      catalogLoading={catalogLoading}
      catalogError={catalogError}
      isAdmin={Boolean(account?.isAdmin)}
      onLogout={logout}
      onNavigate={setPage}
      onPlay={playAviator}
      onOpenGame={openCatalogGame}
      onAdminOpen={() => setPage("admin-games")}
      playerName={account?.username || userInfo.userName || "Guest"}
      signedIn={Boolean(account)}
    />
  );
}

export default App;
