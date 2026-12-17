# Aviator Crash Game ✈️

**Aviator Crash Game** is an exciting and dynamic multiplayer betting game where players test their luck and timing to win big! With a sleek, responsive interface and real-time gameplay powered by cutting-edge technologies, this game offers an engaging experience for users.

## �‍💻 Author

**Akash Mahla** - Full Stack Developer & Game Creator

 [GitHub](https://github.com/akashmahlax)
 [Linkedin](https://linkedin/in/akashmahlax)
 
## 🌟 Features

### 🎮 Game Mechanics

- **Place Bets**: Choose your bet amount and join the game.
- **Real-Time Multiplier**: Watch the multiplier increase as the plane takes off.
- **Cash Out**: Withdraw your winnings before the plane crashes.
- **Variable Crash Timing**: Flight length varies; there is no fixed 20-second round.

### 📈 Core Highlights

- **Real-Time Updates**: Powered by WebSocket for seamless gameplay.
- **Demo Round History**: Recent simulated multipliers are shown for reference; they are not independently verifiable.
- **Independent Prediction Desk**: Open `/prediction` for one fixed, low-confidence estimate based only on completed-round history. It is not a prediction of the randomly generated crash point.
- **User-Friendly UI**: Designed with Tailwind CSS for a smooth, responsive experience.
- **Leaderboards**: Track top players and compare performances.

### 🔒 Security & Transparency

- Secure login and gameplay.
- Demo credits have no cash value; the game does not process payments.

## 🛠️ Tech Stack

### Frontend

- **React.js**: For building a dynamic and responsive UI.
- **TypeScript:** Ensures robust and scalable code.
- **Tailwind CSS**: Provides a sleek and modern design.
- **Socket.IO**: Enables real-time communication between players and the server.

### Backend

- **Node.js**: High-performance server-side logic.
- **TypeScript**: For type safety and maintainability.
- **Socket.IO**: Real-time communication.
- **MongoDB**: Efficient database for managing user data and game states.

## 📂 Project Structure

```
aviator-crash-game/
├── aviator-front/
│   ├── src/
│   │   ├── @types/
│   │   ├── components/
│   │   ├── assets/
│   │   ├── utils/
├── aviator-back/
│   ├── src/
│   │   ├── controllers/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── services/
│   │   └── utils/
|   | 
|___aviator-backend
   
```

---

## ⚙️ Setup Instructions

### Frontend

1. Navigate to the aviator-front directory:

```
cd aviator-front
```

2. Install dependencies

```
yarn install
```

3. Start the development server:

```
npm run dev
```

## 🎉 How to Play

- Sign up or log in to your account.
- Place your bet and wait for the round to begin.
- Watch the multiplier increase and decide when to cash out.
- Win big if you cash out before the crash!

## Deployment

Deploy the backend from `render.yaml` as a Render Blueprint. Configure these Render environment variables in the service dashboard:

- `MONGODB_URI`: the MongoDB connection string (keep it in the provider's secret environment-variable store; never commit it).
- `MONGODB_DB`: database name; defaults to `aviator_crash`.
- `FRONTEND_ORIGIN`: the exact frontend origin, such as `https://your-project.vercel.app` (multiple comma-separated origins are supported).
- `GAME_ADMIN_EMAILS`: comma-separated account email allowlist for game catalog administration. Configure only trusted administrator accounts; this is enforced by the backend.

Render supplies `PORT`. The backend refuses to start in production without `MONGODB_URI`; account credentials, sessions, balances, and wallet history are stored in MongoDB.

Deploy the frontend from the same repository on Vercel and set `REACT_APP_API_URL` to the backend's HTTPS origin, for example `https://your-service.onrender.com` (no `/api` suffix). This public URL is embedded at build time, so redeploy after changing it. Never put secrets in `REACT_APP_*` variables.

The standalone prediction page is available at `/prediction`; it does not render inside the game UI. The Express backend serves it at that path and provides the read-only `/api/prediction/history` endpoint. For Vercel, also set the server-side `GAME_BACKEND_URL` environment variable to the backend's HTTPS origin (without a path). The Vercel function proxies only sanitized phase, round ID, server timestamps, completed history, prediction records, aggregate metrics, and persistence status; it does not expose wallet or account data. The backend prepares one median-based estimate from the latest completed rounds before the next round starts, keeps it fixed for that round, then stores its actual result and error. The estimate is not guaranteed and cannot know the random crash point.

For local development, the frontend defaults to `http://localhost:5000` when `REACT_APP_API_URL` is unset. Run `npm run server:local` to start the backend with the persistent local MongoDB database `aviator_crash`; this local command explicitly selects the loopback database. Run `npm run server:atlas` to start in MongoDB mode using the existing `MONGODB_URI` and `MONGODB_DB` values loaded from the local environment; it overrides only `DEMO_STORAGE` for this process and does not change `.env`. Run `npm run prediction:server` to serve the separate Desk at `http://localhost:6125/prediction/`; it proxies the read-only history API to `GAME_BACKEND_URL`, then `REACT_APP_API_URL`, then `http://127.0.0.1:5000`. To explicitly run the backend with in-memory practice accounts, set `DEMO_STORAGE=memory` and run `npm run server`; this mode is rejected when `NODE_ENV=production` and neither game nor prediction history persists in this mode. In MongoDB mode, startup fails if the database cannot be reached; the backend never falls back to memory. `mongodb+srv://` and remote MongoDB endpoints use TLS with certificate validation enabled. For a private certificate authority, configure its trusted CA through the MongoDB driver's supported TLS URI option; do not disable certificate or hostname verification. When MongoDB is enabled, player accounts and their complete wallet transaction ledger are stored in `demo_accounts`; authenticated sessions are stored as hashed tokens in `demo_sessions`; player wagers and personal bet history are stored in `demo_bets`; completed Aviator rounds are stored in `game_round_history`; predictions and their outcomes are stored in `prediction_history`. If a restart interrupts an authenticated player's unsettled wager, startup reconciles it against the durable round and payout records, settling completed rounds or refunding an uncompleted round once. The `/health` endpoint reports the active storage mode and whether persistence is available. The Prediction Desk receives the same round IDs and completed crash points from the game backend. Prediction accuracy is the mean of `max(0, 100 × (1 − absolute error ÷ actual multiplier))`; a result is marked correct when its relative error is at most 10%. The Desk displays the latest 20 records and database-wide aggregate totals. Simulated players place and settle demo wagers during countdown and flight; their activity is labeled separately and excluded from real bets, balances, and online-player counts. The live online count includes each connected guest session and each distinct authenticated account once. The active round phase and chat remain in memory and reset when the backend restarts. Run `npm run test:server` for backend behavior tests. `npm run test:mongo` uses a uniquely named temporary database against `MONGODB_URI`, verifies wallet, bet, round, session, and Prediction Desk persistence across a backend restart, then drops only that test database; it is skipped when `MONGODB_URI` is not configured.

### Game catalog and game modules

The backend game registry (`game-registry.js`) is the public catalog source for the lobby. It includes the existing previews and the playable Aviator, Dice 3D, Coin Flip, and Plinko entries. Each mini-game has its own React view under `src/games/` and a server outcome engine under `game-logic/`; Aviator continues to use its existing realtime game component and Socket.IO flow. Player game history is scoped by game ID; Aviator wager history continues to use the existing `demo_bets` records, while mini-game results are retained in the player's existing `demo_accounts` transaction ledger.

An authenticated account whose email is listed in `GAME_ADMIN_EMAILS` sees **Game management** in the lobby menu. The admin API can enable or disable games and add catalog-only entries without rebuilding the frontend. Catalog settings and new entries are stored in the `game_catalog_settings` and `game_catalog_entries` MongoDB collections; existing player and game records are not migrated or replaced. New entries are previews until a corresponding client view and server engine are registered. Adding new gameplay therefore requires adding those modules, but does not require redesigning or rewriting the lobby.

## 📜 Provably Fair

Each game round is provably fair, ensuring that the outcome is random and cannot be tampered with.

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! Feel free to check the [issues page](https://github.com/akashmahlax/aviator-crash/issues).

## 📝 License

This project is created by **Akash Mahla**. All rights reserved.

## 🙏 Acknowledgments

- Built with passion by Akash Mahla
- Thanks to the React and Node.js communities for their amazing tools
- Special thanks to all beta testers and contributors

---

### 💻 About the Developer

**Akash Mahla** is a passionate full-stack developer specializing in modern web technologies. With expertise in React, Node.js, and real-time applications, Akash creates engaging and innovative gaming experiences.

**Skills**: React.js, TypeScript, Node.js, MongoDB, Socket.IO, Game Development

**Contact**:  [GitHub](https://github.com/akashmahlax)

---

⭐ **Star this repository if you found it helpful!** ⭐
