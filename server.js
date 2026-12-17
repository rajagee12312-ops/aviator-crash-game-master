const express = require("express");
const cors = require("cors");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const crypto = require("crypto");
const { MongoClient } = require("mongodb");
const { loadGameHistory, persistCompletedRound } = require("./game-history-store");
const {
  gameEngines,
  getBuiltInGames,
  isValidGameMetadata,
  toPublicGame,
} = require("./game-registry");
const {
  loadPersonalBetHistory,
  loadUnresolvedBetRecords,
  persistBetRecord,
  toPersonalBetRecord,
} = require("./bet-history-store");
const {
  completePrediction,
  createPrediction,
  emptyPredictionStats,
  loadPredictionHistory,
  persistPrediction,
  persistPredictionResult,
} = require("./prediction-history-store");
require("dotenv").config();
const app = express();
const server = http.createServer(app);
let mongoClient = null;
let accountsCollection = null;
let sessionsCollection = null;
let gameCatalogSettingsCollection = null;
let gameCatalogEntriesCollection = null;
let gameHistoryCollection = null;
let betRecordsCollection = null;
let gameHistoryPersistenceHealthy = false;
let betRecordsPersistenceHealthy = false;
let predictionHistoryCollection = null;
let predictionHistoryPersistenceHealthy = false;
let currentPrediction = null;
let predictionStats = emptyPredictionStats();
let demoPrecomputedCrashAt = null;
const gameCatalogSettings = new Map();
const customGameEntries = new Map();
const builtInGameIds = new Set(getBuiltInGames().map((game) => game.id));
const configuredAdminEmails = new Set(
  (process.env.GAME_ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);
const demoPredictableMode = process.env.DEMO_PREDICTABLE_MODE === 'true' && process.env.NODE_ENV !== 'production';
const accountOperationQueues = new Map();
const configuredOrigins = (process.env.FRONTEND_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const localOrigins = process.env.NODE_ENV === "production"
  ? []
  : ["http://localhost:3000", "http://127.0.0.1:3000"];
const allowedOrigins = new Set([...configuredOrigins, ...localOrigins]);

function safeErrorMessage(error) {
  if (!(error instanceof Error)) return "Unknown error";
  return error.message.replace(
    /(mongodb(?:\+srv)?:\/\/)[^@\s]+@/gi,
    "$1[redacted]@"
  );
}

function getMongoConnectionOptions(uri) {
  let parsedUri;
  try {
    parsedUri = new URL(uri);
  } catch {
    throw new Error("MONGODB_URI must be a valid mongodb:// or mongodb+srv:// URI.");
  }

  const protocol = parsedUri.protocol.toLowerCase();
  if (protocol !== "mongodb:" && protocol !== "mongodb+srv:") {
    throw new Error("MONGODB_URI must use mongodb:// or mongodb+srv://.");
  }

  const hostname = parsedUri.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(hostname);
  const uriOptions = new Map(
    Array.from(parsedUri.searchParams.entries(), ([key, value]) => [
      key.toLowerCase(),
      value.toLowerCase(),
    ])
  );
  const insecureTlsOption = [
    "tlsinsecure",
    "tlsallowinvalidcertificates",
    "tlsallowinvalidhostnames",
  ].find((option) => ["true", "1", "yes"].includes(uriOptions.get(option)));
  if (insecureTlsOption) {
    throw new Error(
      "MongoDB certificate validation cannot be disabled. Configure a trusted CA instead."
    );
  }

  const uriTlsSetting = uriOptions.get("tls") || uriOptions.get("ssl");
  const tlsRequired = process.env.NODE_ENV === "production"
    || protocol === "mongodb+srv:"
    || !isLoopback;
  if (tlsRequired && uriTlsSetting === "false") {
    throw new Error("TLS must remain enabled for remote or production MongoDB connections.");
  }

  const tls = tlsRequired || uriTlsSetting === "true";
  return {
    profile: `protocol=${protocol.slice(0, -1)}; endpoint=${isLoopback ? "loopback" : "remote (redacted)"}; tls=${tls ? "enabled" : "disabled for loopback"}; certificateValidation=enabled`,
    options: {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      tls,
      tlsAllowInvalidCertificates: false,
      tlsAllowInvalidHostnames: false,
    },
  };
}

function isAllowedOrigin(origin) {
  return !origin || allowedOrigins.has(origin);
}

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Origin not allowed"));
      }
    },
    credentials: true,
  },
});

app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Origin not allowed"));
    }
  },
  credentials: true,
}));
app.use(express.json({ limit: "10kb" }));
app.use(
  "/prediction",
  express.static(path.join(__dirname, "public", "prediction"))
);

app.get("/health", async (req, res) => {
  if (!mongoClient) {
    const memoryMode = process.env.DEMO_STORAGE === "memory";
    return res.status(memoryMode ? 200 : 503).json({
      status: memoryMode ? "ok" : "unavailable",
      storage: memoryMode ? "memory" : "mongodb",
      persistenceAvailable: false,
    });
  }

  try {
    await mongoClient.db(process.env.MONGODB_DB || "aviator_crash").command({ ping: 1 });
    return res.json({
      status: "ok",
      storage: "mongodb",
      persistenceAvailable: Boolean(
        accountsCollection
        && sessionsCollection
        && gameHistoryCollection
        && betRecordsCollection
        && predictionHistoryCollection
      ),
    });
  } catch (error) {
    console.error("MongoDB health check failed:", safeErrorMessage(error));
    return res.status(503).json({
      status: "degraded",
      storage: "mongodb",
      persistenceAvailable: false,
    });
  }
});

function publicAccount(account) {
  return {
    id: account.id,
    username: account.username,
    email: account.email,
    balance: account.balance,
    isAdmin: configuredAdminEmails.has(account.email.toLowerCase()),
  };
}

function withAccountLock(accountId, operation) {
  const previous = accountOperationQueues.get(accountId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  accountOperationQueues.set(accountId, current);
  return previous
    .then(operation)
    .finally(() => {
      release();
      if (accountOperationQueues.get(accountId) === current) {
        accountOperationQueues.delete(accountId);
      }
    });
}

function findSession(token) {
  return getSession(token);
}

async function getSession(token) {
  let session = demoSessions.get(token);
  if (!session && sessionsCollection) {
    const storedSession = await sessionsCollection.findOne({
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      expiresAt: { $gt: new Date() },
    });
    if (storedSession) {
      session = {
        accountId: storedSession.accountId,
        expiresAt: new Date(storedSession.expiresAt).getTime(),
      };
      demoSessions.set(token, session);
    }
  }
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    demoSessions.delete(token);
    if (sessionsCollection) {
      await sessionsCollection.deleteOne({
        tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      });
    }
    return null;
  }
  return session;
}

async function createSession(account) {
  const token = crypto.randomBytes(32).toString("base64url");
  const session = {
    accountId: account.id,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  if (sessionsCollection) {
    await sessionsCollection.insertOne({
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      accountId: session.accountId,
      expiresAt: new Date(session.expiresAt),
    });
  }
  demoSessions.set(token, session);
  return token;
}

async function requireDemoAccount(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const session = match && await findSession(match[1]);
  const account = session && await getAccountById(session.accountId);
  if (!account) {
    return res.status(401).json({ message: "Please sign in to your account." });
  }
  req.demoAccount = account;
  req.demoToken = match[1];
  next();
}

function requireDemoAdmin(req, res, next) {
  if (!configuredAdminEmails.has(req.demoAccount.email.toLowerCase())) {
    return res.status(403).json({ message: "Game catalog administration is restricted." });
  }
  next();
}

function getRegisteredGames() {
  return [...getBuiltInGames(), ...customGameEntries.values()];
}

function isGameEnabled(gameId) {
  return gameCatalogSettings.get(gameId) !== false;
}

function getGameById(gameId) {
  return getRegisteredGames().find((game) => game.id === gameId) || null;
}

function gameCatalogResponse(includeDisabled = false) {
  return getRegisteredGames()
    .filter((game) => includeDisabled || isGameEnabled(game.id))
    .map((game) => ({
      ...toPublicGame(game, isGameEnabled(game.id)),
      ...(includeDisabled ? { isCustom: !builtInGameIds.has(game.id) } : {}),
    }));
}

function normalizeAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) return null;
  return Math.round(amount * 100) / 100;
}

function serializeAccount(account) {
  return {
    ...account,
    passwordSalt: account.passwordSalt.toString("hex"),
    passwordHash: account.passwordHash.toString("hex"),
  };
}

function deserializeAccount(document) {
  const { _id, ...account } = document;
  return {
    ...account,
    transactions: Array.isArray(account.transactions) ? account.transactions : [],
    passwordSalt: Buffer.from(account.passwordSalt, "hex"),
    passwordHash: Buffer.from(account.passwordHash, "hex"),
  };
}

async function getAccountByEmail(email) {
  const cachedAccount = demoAccounts.get(email);
  if (cachedAccount || !accountsCollection) return cachedAccount || null;
  const document = await accountsCollection.findOne({ email });
  if (!document) return null;
  const account = deserializeAccount(document);
  demoAccounts.set(email, account);
  return account;
}

async function getAccountById(id) {
  const cachedAccount = Array.from(demoAccounts.values()).find(
    (candidate) => candidate.id === id
  );
  if (cachedAccount || !accountsCollection) return cachedAccount || null;
  const document = await accountsCollection.findOne({ id });
  if (!document) return null;
  const account = deserializeAccount(document);
  demoAccounts.set(account.email, account);
  return account;
}

async function persistAccount(account) {
  if (!accountsCollection) return;
  await accountsCollection.updateOne(
    { id: account.id },
    { $set: serializeAccount(account) },
    { upsert: true }
  );
}

async function reconcileUnresolvedBets() {
  const unresolved = await loadUnresolvedBetRecords(betRecordsCollection);
  if (!unresolved.length) return;

  const roundIds = Array.from(new Set(unresolved.map((wager) => wager.roundId)));
  const finishedRounds = await gameHistoryCollection
    .find({ roundId: { $in: roundIds } })
    .toArray();
  const roundsById = new Map(finishedRounds.map((round) => [round.roundId, round]));

  for (const wager of unresolved) {
    const wagerId = wager.id || wager._id;
    const account = wager.accountId ? await getAccountById(wager.accountId) : null;
    if (wager.accountId && !account) {
      throw new Error("Cannot reconcile a persisted wager without its player account.");
    }
    const debitId = `wager:${wagerId}:debit`;
    const payoutId = `wager:${wagerId}:cashout`;
    const debit = account && account.transactions.find((entry) => entry.id === debitId);
    const payout = account && account.transactions.find((entry) => entry.id === payoutId);
    const completedRound = roundsById.get(wager.roundId);

    wager.id = wagerId;
    if (!debit) {
      wager.status = "cancelled";
      wager.result = "CANCELLED";
      wager.resolved = true;
      wager.profit = 0;
    } else if (payout) {
      wager.cashouted = true;
      wager.cashOut = Number(payout.multiplier) || wager.cashOut || 0;
      wager.target = wager.cashOut;
      wager.profit = roundMoney(payout.amount - wager.betAmount);
      wager.status = completedRound ? "settled" : "interrupted";
      wager.result = "CASHED OUT";
      wager.resolved = true;
    } else if (completedRound) {
      const crashPoint = Number.isFinite(completedRound.crashPoint)
        ? completedRound.crashPoint
        : completedRound.multiplier;
      wager.cashouted = false;
      wager.target = crashPoint;
      wager.profit = -wager.betAmount;
      wager.status = "settled";
      wager.result = "CRASHED";
      wager.resolved = true;
    } else if (account) {
      await recordAccountTransaction(account, {
        id: `wager:${wagerId}:refund`,
        type: "bet_refund",
        amount: wager.betAmount,
        balanceChange: wager.betAmount,
        wagerId,
        roundId: wager.roundId,
        side: wager.side,
        reason: "backend_restart",
      });
      wager.status = "refunded";
      wager.result = "REFUNDED";
      wager.profit = 0;
      wager.resolved = true;
    } else {
      wager.status = "interrupted";
      wager.result = "INTERRUPTED";
      wager.profit = 0;
      wager.resolved = true;
    }

    await persistBetRecord(betRecordsCollection, wager);
  }
}

async function recordAccountTransaction(account, transaction) {
  const existing = account.transactions.find((entry) => entry.id === transaction.id);
  if (existing) return existing;

  const previousBalance = account.balance;
  const previousTransactions = account.transactions;
  account.balance = roundMoney(account.balance + transaction.balanceChange);
  const savedTransaction = {
    ...transaction,
    balanceAfter: account.balance,
    createdAt: transaction.createdAt || new Date().toISOString(),
    mode: "demo",
  };
  account.transactions = [savedTransaction, ...account.transactions];

  try {
    await persistAccount(account);
  } catch (error) {
    account.balance = previousBalance;
    account.transactions = previousTransactions;
    throw error;
  }

  syncAccountPlayers(account);
  return savedTransaction;
}

async function recordWalletAction(account, type, amount) {
  return withAccountLock(account.id, () => recordAccountTransaction(account, {
    id: crypto.randomUUID(),
    type,
    amount,
    balanceChange: type === "deposit" ? amount : -amount,
  }));
}

function syncAccountPlayers(account) {
  for (const [socketId, player] of playerBets.entries()) {
    if (playerAccountIds.get(socketId) !== account.id) continue;
    player.balance = account.balance;
    const activeSocket = io.sockets.sockets.get(socketId);
    if (activeSocket) activeSocket.emit("myInfo", player);
  }
}

app.post("/api/auth/register", async (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (username.length < 2 || username.length > 24) {
    return res.status(400).json({ message: "Username must be 2–24 characters." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }
  if (password.length < 10 || password.length > 128) {
    return res.status(400).json({ message: "Password must be 10–128 characters." });
  }
  if (await getAccountByEmail(email)) {
    return res.status(409).json({ message: "An account with that email already exists." });
  }

  const salt = crypto.randomBytes(16);
  const account = {
    id: crypto.randomUUID(),
    username,
    email,
    passwordSalt: salt,
    passwordHash: crypto.scryptSync(password, salt, 64),
    balance: 1000,
    transactions: [],
  };
  if (accountsCollection) {
    try {
      await accountsCollection.insertOne(serializeAccount(account));
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ message: "An account with that email already exists." });
      }
      throw error;
    }
  }
  demoAccounts.set(email, account);
  const token = await createSession(account);
  return res.status(201).json({ token, user: publicAccount(account) });
});

app.post("/api/auth/login", async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const account = await getAccountByEmail(email);
  if (!account || password.length > 128) {
    return res.status(401).json({ message: "Email or password is incorrect." });
  }
  const passwordHash = crypto.scryptSync(password, account.passwordSalt, 64);
  if (!crypto.timingSafeEqual(passwordHash, account.passwordHash)) {
    return res.status(401).json({ message: "Email or password is incorrect." });
  }
  const token = await createSession(account);
  return res.json({ token, user: publicAccount(account) });
});

app.get("/api/auth/me", requireDemoAccount, (req, res) => {
  res.json({ user: publicAccount(req.demoAccount) });
});

app.get("/api/games", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ games: gameCatalogResponse() });
});

app.get("/api/games/:gameId/history", requireDemoAccount, async (req, res) => {
  const game = getGameById(req.params.gameId);
  if (!game) {
    return res.status(404).json({ message: "That game is not registered." });
  }

  const records = game.id === "aviator"
    ? betRecordsCollection
      ? await loadPersonalBetHistory(betRecordsCollection, req.demoAccount.id)
      : req.demoAccount.transactions
        .filter((transaction) => transaction.type === "bet_debit")
        .slice(0, 100)
        .map((transaction) => ({
          _id: transaction.wagerId || transaction.id,
          name: req.demoAccount.username,
          betAmount: transaction.amount,
          cashoutAt: 0,
          cashouted: false,
          createdAt: transaction.createdAt,
          roundId: transaction.roundId,
          result: "RECORDED",
          resolved: false,
        }))
    : req.demoAccount.transactions
      .filter((transaction) => (
        transaction.type === "arcade_bet"
        && transaction.gameId === game.id
      ))
      .slice(0, 100)
      .map((transaction) => ({
        id: transaction.id,
        gameId: transaction.gameId,
        betAmount: transaction.amount,
        balanceAfter: transaction.balanceAfter,
        outcome: transaction.gameOutcome,
        result: transaction.gameOutcome && transaction.gameOutcome.won ? "WON" : "LOST",
        createdAt: transaction.createdAt,
      }));

  return res.json({ gameId: game.id, records });
});

app.get("/api/admin/games", requireDemoAccount, requireDemoAdmin, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ games: gameCatalogResponse(true) });
});

app.patch("/api/admin/games/:gameId", requireDemoAccount, requireDemoAdmin, async (req, res) => {
  const game = getGameById(req.params.gameId);
  if (!game) {
    return res.status(404).json({ message: "That game is not registered." });
  }
  const enabled = req.body && req.body.enabled;
  if (typeof enabled !== "boolean") {
    return res.status(400).json({ message: "Set enabled to true or false." });
  }

  const setting = {
    gameId: game.id,
    enabled,
    updatedAt: new Date(),
    updatedBy: req.demoAccount.id,
  };
  if (gameCatalogSettingsCollection) {
    await gameCatalogSettingsCollection.updateOne(
      { gameId: game.id },
      { $set: setting },
      { upsert: true }
    );
  }
  gameCatalogSettings.set(game.id, setting.enabled);
  return res.json({
    game: toPublicGame(game, setting.enabled),
  });
});

app.post("/api/admin/games", requireDemoAccount, requireDemoAdmin, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const game = {
    id: typeof body.id === "string" ? body.id.trim().toLowerCase() : "",
    name: typeof body.name === "string" ? body.name.trim() : "",
    description: typeof body.description === "string" ? body.description.trim() : "",
    category: body.category,
    art: body.art,
    hot: body.hot === true,
  };
  if (!isValidGameMetadata(game)) {
    return res.status(400).json({ message: "Enter a valid game ID, name, category, artwork, and description." });
  }
  if (getGameById(game.id)) {
    return res.status(409).json({ message: "A game with that ID is already registered." });
  }
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    return res.status(400).json({ message: "Set enabled to true or false." });
  }

  const registeredGame = {
    ...game,
    custom: true,
    createdAt: new Date(),
    createdBy: req.demoAccount.id,
  };
  if (gameCatalogEntriesCollection) {
    try {
      await gameCatalogEntriesCollection.insertOne(registeredGame);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ message: "A game with that ID is already registered." });
      }
      throw error;
    }
  }
  customGameEntries.set(game.id, registeredGame);
  const enabled = body.enabled !== false;
  if (!enabled) {
    if (gameCatalogSettingsCollection) {
      await gameCatalogSettingsCollection.updateOne(
        { gameId: game.id },
        { $set: { gameId: game.id, enabled: false, updatedAt: new Date(), updatedBy: req.demoAccount.id } },
        { upsert: true }
      );
    }
    gameCatalogSettings.set(game.id, false);
  }
  return res.status(201).json({ game: toPublicGame(registeredGame, enabled) });
});

app.post("/api/auth/logout", requireDemoAccount, async (req, res) => {
  demoSessions.delete(req.demoToken);
  if (sessionsCollection) {
    await sessionsCollection.deleteOne({
      tokenHash: crypto.createHash("sha256").update(req.demoToken).digest("hex"),
    });
  }
  res.json({ status: "ok" });
});

app.get("/api/wallet", requireDemoAccount, (req, res) => {
  res.json({
    balance: req.demoAccount.balance,
    transactions: req.demoAccount.transactions,
    mode: "demo",
  });
});

app.post("/api/wallet/deposit", requireDemoAccount, async (req, res) => {
  const amount = normalizeAmount(req.body.amount);
  if (amount === null) {
    return res.status(400).json({ message: "Enter an amount between 0.01 and 10000 virtual credits." });
  }
  await recordWalletAction(req.demoAccount, "deposit", amount);
  res.json({
    balance: req.demoAccount.balance,
    transactions: req.demoAccount.transactions,
    mode: "demo",
  });
});

app.post("/api/wallet/withdraw", requireDemoAccount, async (req, res) => {
  const amount = normalizeAmount(req.body.amount);
  if (amount === null) {
    return res.status(400).json({ message: "Enter an amount between 0.01 and 10000 virtual credits." });
  }
  if (amount > req.demoAccount.balance) {
    return res.status(400).json({ message: "Your virtual balance is too low for this withdrawal." });
  }
  await recordWalletAction(req.demoAccount, "withdraw", amount);
  res.json({
    balance: req.demoAccount.balance,
    transactions: req.demoAccount.transactions,
    mode: "demo",
  });
});

app.post("/api/arcade/play", requireDemoAccount, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const gameId = body.gameId;
  const game = getGameById(gameId);
  const amount = normalizeAmount(body.amount);
  const playId = typeof body.playId === "string" ? body.playId : "";
  const choice = body.choice;

  if (!game || !game.engine || !gameEngines[game.engine]) {
    return res.status(400).json({ message: "Choose an available playable arcade game." });
  }
  if (amount === null || amount < 1 || amount > 1000) {
    return res.status(400).json({ message: "Choose a stake between 1 and 1000 virtual credits." });
  }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(playId)) {
    return res.status(400).json({ message: "This game round is invalid. Please try again." });
  }
  const engine = gameEngines[game.engine];
  if (engine.isValidChoice && !engine.isValidChoice(choice)) {
    return res.status(400).json({ message: "Choose a valid option before playing." });
  }

  const playResult = await withAccountLock(req.demoAccount.id, async () => {
    const account = req.demoAccount;
    const betTransactionId = `arcade:${playId}:bet`;
    const existingBet = account.transactions.find(
      (transaction) => transaction.id === betTransactionId
    );
    if (existingBet) {
      const existingPayout = account.transactions.find(
        (transaction) => transaction.id === `arcade:${playId}:payout`
      );
      return {
        balance: account.balance,
        gameId: existingBet.gameId,
        gameName: existingBet.gameName,
        outcome: existingBet.gameOutcome,
        payout: existingPayout ? existingPayout.amount : 0,
        transactions: account.transactions.filter((transaction) => (
          transaction.id === betTransactionId
          || transaction.id === `arcade:${playId}:payout`
        )),
      };
    }

    if (amount > account.balance) {
      return { error: "Your virtual balance is too low for that stake." };
    }
    if (!isGameEnabled(gameId)) {
      return { error: "This game is currently disabled." };
    }

    const gameOutcome = engine.createOutcome(choice);
    const payout = roundMoney(amount * gameOutcome.multiplier);
    const createdAt = new Date().toISOString();
    const previousBalance = account.balance;
    const previousTransactions = account.transactions;
    const betTransaction = {
      id: betTransactionId,
      type: "arcade_bet",
      amount,
      balanceChange: -amount,
      gameId,
      gameName: game.name,
      gameOutcome,
      createdAt,
      mode: "demo",
      balanceAfter: roundMoney(previousBalance - amount),
    };
    const savedTransactions = [betTransaction];
    account.balance = betTransaction.balanceAfter;

    if (payout > 0) {
      const payoutTransaction = {
        id: `arcade:${playId}:payout`,
        type: "arcade_payout",
        amount: payout,
        balanceChange: payout,
        gameId,
        gameName: game.name,
        gameOutcome,
        createdAt,
        mode: "demo",
        balanceAfter: roundMoney(account.balance + payout),
      };
      account.balance = payoutTransaction.balanceAfter;
      savedTransactions.unshift(payoutTransaction);
    }
    account.transactions = [...savedTransactions, ...previousTransactions];

    try {
      await persistAccount(account);
    } catch (error) {
      account.balance = previousBalance;
      account.transactions = previousTransactions;
      throw error;
    }

    syncAccountPlayers(account);
    return {
      balance: account.balance,
      gameId,
      gameName: game.name,
      outcome: gameOutcome,
      payout,
      transactions: savedTransactions,
    };
  });

  if (playResult.error) {
    return res.status(400).json({ message: playResult.error });
  }
  return res.json({ ...playResult, mode: "demo" });
});

const history = [];
const completedRounds = [];
const predictionRecords = [];
const playerBets = new Map();
const playerAccountIds = new Map();
const onlinePlayerCounts = new Map();
const chat = [];
const demoAccounts = new Map();
const demoSessions = new Map();
const roundWagers = new Map();
const simulatedWagers = new Map();
const personalBetHistories = new Map();
const wagerHistoryOwners = new Map();
const pendingBetSlots = new Set();
const pendingCashOutSlots = new Set();
const GAME_MIN_BET = 1;
const GAME_MAX_BET = 1000;
const WAITING_DURATION_MS = 1000;
const BET_DURATION_MS = 10000;
const CRASHED_DURATION_MS = 3000;
const NEXT_ROUND_DURATION_MS = 3000;
const GAME_TICK_MS = 100;
const MULTIPLIER_RATE = 0.22;
const SIMULATED_BET_AMOUNTS = [20, 50, 100, 200, 500];
const MAX_SIMULATED_BETS_PER_ROUND = 18;
let lastRoundParticipants = [];
let lastSimulatedRoundParticipants = [];
let roundId = 1000;
let phase = "WAITING";
let phaseStartedAt = Date.now();
let crashAt = 1.25;
let roundStartAt = Date.now();
let nextSimulatedBetAt = 0;
let simulatedBetSequence = 0;

function makeUser(socketId, account, token) {
  return {
    balance: account ? account.balance : 1000,
    userType: false,
    avatar: "",
    userId: account ? account.id : socketId,
    currency: "PKR",
    userName: account ? account.username : "Guest Player",
    ipAddress: "",
    platform: "web",
    token: token || "",
    Session_Token: token || "",
    isSoundEnable: true,
    isMusicEnable: true,
    msgVisible: true,
    f: { auto: false, autocashout: false, betid: "", betted: false, cashouted: false, betAmount: 20, cashAmount: 0, target: 2 },
    s: { auto: false, autocashout: false, betid: "", betted: false, cashouted: false, betAmount: 20, cashAmount: 0, target: 2 },
  };
}

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    const session = token && await findSession(token);
    const account = session && await getAccountById(session.accountId);
    socket.data.account = account || null;
    socket.data.sessionToken = account ? token : "";
    next();
  } catch (error) {
    next(error);
  }
});

function randomCrash() {
  const roll = Math.random();
  const flightDurationSeconds = roll < 0.08
    ? 1.5 + (roll / 0.08) * 2.5
    : 7 + ((roll - 0.08) / 0.92) * 17;
  return Number((1 + flightDurationSeconds * MULTIPLIER_RATE).toFixed(2));
}

function getCrashPoint() {
  const testCrashAt = Number(process.env.DEMO_TEST_CRASH_AT);
  if (
    process.env.NODE_ENV === "test"
    && Number.isFinite(testCrashAt)
    && testCrashAt >= 1.25
    && testCrashAt <= 25
  ) {
    return testCrashAt;
  }
  return randomCrash();
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function currentMultiplier(now = Date.now()) {
  if (phase !== "FLYING") return 0;
  const elapsed = Math.max(0, (now - roundStartAt) / 1000);
  return Math.min(crashAt, 1 + elapsed * MULTIPLIER_RATE);
}

function currentWagerRows() {
  return Array.from(roundWagers.values(), (wager) => ({ ...wager }));
}

function currentSimulatedWagerRows() {
  return Array.from(simulatedWagers.values(), (wager) => ({ ...wager }));
}

function emitSimulatedWagers() {
  io.emit("simulatedBettedUserInfo", currentSimulatedWagerRows());
}

function emitOnlinePlayerCount() {
  io.emit("onlinePlayerCount", onlinePlayerCounts.size);
}

function registerOnlinePlayer(socket) {
  const identity = socket.data.account
    ? `account:${socket.data.account.id}`
    : `guest:${socket.id}`;
  socket.data.onlinePlayerIdentity = identity;
  onlinePlayerCounts.set(identity, (onlinePlayerCounts.get(identity) || 0) + 1);
  emitOnlinePlayerCount();
}

function unregisterOnlinePlayer(socket) {
  const identity = socket.data.onlinePlayerIdentity;
  if (!identity) return;
  const connections = onlinePlayerCounts.get(identity) || 0;
  if (connections <= 1) onlinePlayerCounts.delete(identity);
  else onlinePlayerCounts.set(identity, connections - 1);
  socket.data.onlinePlayerIdentity = "";
  emitOnlinePlayerCount();
}

function personalHistoryKey(socket) {
  return socket.data.account
    ? `account:${socket.data.account.id}`
    : `socket:${socket.id}`;
}

async function savePersonalBetHistory(wager) {
  const historyKey = wagerHistoryOwners.get(wager.id);
  const record = toPersonalBetRecord(wager);
  if (historyKey) {
    const records = personalBetHistories.get(historyKey) || [];
    const existingIndex = records.findIndex((entry) => entry._id === record._id);
    const nextRecords = records.slice();
    if (existingIndex >= 0) nextRecords[existingIndex] = record;
    else nextRecords.unshift(record);
    personalBetHistories.set(historyKey, nextRecords.slice(0, 100));
  }
  if (betRecordsCollection) {
    try {
      await persistBetRecord(betRecordsCollection, wager);
      betRecordsPersistenceHealthy = true;
    } catch (error) {
      betRecordsPersistenceHealthy = false;
      throw error;
    }
  }
}

async function emitPersonalBetHistory(socket) {
  try {
    const records = betRecordsCollection && socket.data.account
      ? await loadPersonalBetHistory(betRecordsCollection, socket.data.account.id)
      : personalBetHistories.get(personalHistoryKey(socket)) || [];
    socket.emit("myBets", records);
  } catch (error) {
    betRecordsPersistenceHealthy = false;
    console.error("Could not load personal bet history:", safeErrorMessage(error));
    socket.emit("error", { message: "Could not load your betting history. Please retry." });
  }
}

async function emitPersonalBetHistoryForWager(wager) {
  const historyKey = wagerHistoryOwners.get(wager.id);
  if (!historyKey) return;
  for (const socket of io.sockets.sockets.values()) {
    if (personalHistoryKey(socket) === historyKey) await emitPersonalBetHistory(socket);
  }
}

function emitBettedUsers() {
  io.emit("bettedUserInfo", currentWagerRows());
}

function emitGameState() {
  const serverTime = Date.now();
  const durationMs = phase === "COUNTDOWN"
    ? BET_DURATION_MS
    : phase === "WAITING"
      ? WAITING_DURATION_MS
      : phase === "NEXT ROUND"
        ? NEXT_ROUND_DURATION_MS
        : 0;
  const currentValue = phase === "FLYING"
    ? currentMultiplier(serverTime)
    : phase === "CRASHED"
      ? crashAt
      : 0;
  io.emit("gameState", {
    currentNum: currentValue.toFixed(2),
    currentSecondNum: currentValue,
    GameState: phase,
    time: phase === "FLYING" || phase === "CRASHED" ? roundStartAt : phaseStartedAt,
    serverTime,
    multiplierRate: phase === "FLYING" ? MULTIPLIER_RATE : 0,
    durationMs,
    roundId,
  });
}

function predictionForApi(record) {
  if (!record) return null;
  const toIso = (value) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  };
  return {
    roundId: record.roundId,
    predictedMultiplier: record.predictedMultiplier,
    lowMultiplier: record.lowMultiplier,
    highMultiplier: record.highMultiplier,
    sampleSize: record.sampleSize,
    confidence: record.confidence,
    predictedAt: toIso(record.predictedAt),
    actualMultiplier: record.actualMultiplier,
    absoluteError: record.absoluteError,
    accuracyPercent: record.accuracyPercent,
    outcome: record.outcome,
    completedAt: toIso(record.completedAt),
  };
}

function cachePrediction(record) {
  const index = predictionRecords.findIndex((entry) => entry.roundId === record.roundId);
  if (index >= 0) predictionRecords[index] = record;
  else predictionRecords.unshift(record);
  predictionRecords.splice(100);
  return index >= 0;
}

function prepareRoundPrediction(targetRoundId) {
  const cached = predictionRecords.find((record) => record.roundId === targetRoundId);
  const proposed = cached || createPrediction(history, targetRoundId);
  if (!proposed) {
    currentPrediction = null;
    return null;
  }

  currentPrediction = proposed;
  if (!cached) {
    cachePrediction(proposed);
    predictionStats.total += 1;
  }
  if (!predictionHistoryCollection || cached) return currentPrediction;

  persistPrediction(predictionHistoryCollection, proposed)
    .then((savedPrediction) => {
      predictionHistoryPersistenceHealthy = true;
      if (!savedPrediction) return;
      cachePrediction(savedPrediction);
      if (
        currentPrediction
        && currentPrediction.roundId === targetRoundId
        && currentPrediction.outcome === "pending"
      ) {
        currentPrediction = savedPrediction;
      }
    })
    .catch((error) => {
      predictionHistoryPersistenceHealthy = false;
      console.error(
        "Could not persist next-round prediction:",
        safeErrorMessage(error)
      );
    });
  return currentPrediction;
}

async function completeCurrentPrediction(actualMultiplier, completedAt) {
  if (!currentPrediction || currentPrediction.roundId !== roundId) return;
  const previous = currentPrediction;
  let completed = completePrediction(previous, actualMultiplier, completedAt);
  if (!completed || previous.outcome !== "pending") return;

  if (predictionHistoryCollection) {
    try {
      await persistPrediction(predictionHistoryCollection, previous);
      completed = await persistPredictionResult(
        predictionHistoryCollection,
        roundId,
        actualMultiplier,
        completedAt
      ) || completed;
      predictionHistoryPersistenceHealthy = true;
    } catch (error) {
      predictionHistoryPersistenceHealthy = false;
      console.error(
        "Could not persist completed prediction result:",
        safeErrorMessage(error)
      );
    }
  }

  currentPrediction = completed;
  cachePrediction(completed);
  const evaluated = predictionStats.evaluated;
  predictionStats = {
    ...predictionStats,
    evaluated: evaluated + 1,
    correct: predictionStats.correct + (completed.outcome === "correct" ? 1 : 0),
    incorrect: predictionStats.incorrect + (completed.outcome === "incorrect" ? 1 : 0),
    averageAccuracyPercent: (
      ((predictionStats.averageAccuracyPercent || 0) * evaluated)
      + completed.accuracyPercent
    ) / (evaluated + 1),
  };
  if (predictionStats.averageAccuracyPercent !== null) {
    predictionStats.averageAccuracyPercent = Math.round(
      predictionStats.averageAccuracyPercent * 100
    ) / 100;
  }
}

function startCountdown() {
  const nextRoundId = roundId + 1;
  if (!currentPrediction || currentPrediction.roundId !== nextRoundId) {
    prepareRoundPrediction(nextRoundId);
  }
  if (demoPredictableMode && currentPrediction) {
    const crashPoint = getCrashPoint();
    demoPrecomputedCrashAt = crashPoint;
    currentPrediction.predictedMultiplier = crashPoint;
    currentPrediction.outcome = "pending";
    currentPrediction.actualMultiplier = null;
    currentPrediction.absoluteError = null;
    currentPrediction.accuracyPercent = null;
    currentPrediction.completedAt = null;
    currentPrediction.predictedAt = new Date();
    if (predictionHistoryCollection) {
      predictionHistoryCollection.updateOne(
        { roundId: currentPrediction.roundId },
        { $set: currentPrediction },
        { upsert: true }
      ).catch((error) => {
        predictionHistoryPersistenceHealthy = false;
        console.error("Could not persist demo crash point:", safeErrorMessage(error));
      });
    }
  }
  phase = "COUNTDOWN";
  phaseStartedAt = Date.now();
  roundId = nextRoundId;
  roundWagers.clear();
  simulatedWagers.clear();
  simulatedBetSequence = 0;
  nextSimulatedBetAt = phaseStartedAt + 250;
  wagerHistoryOwners.clear();
  pendingBetSlots.clear();
  pendingCashOutSlots.clear();
  for (const player of playerBets.values()) {
    for (const side of ["f", "s"]) {
      player[side].betted = false;
      player[side].cashouted = false;
      player[side].cashAmount = 0;
    }
  }
  io.emit("history", history);
  emitBettedUsers();
  emitSimulatedWagers();
  emitGameState();
}

function startWaiting() {
  phase = "WAITING";
  phaseStartedAt = Date.now();
  emitGameState();
  setTimeout(startCountdown, WAITING_DURATION_MS);
}

function startPlaying() {
  if (phase !== "COUNTDOWN") return;
  phase = "FLYING";
  roundStartAt = Date.now();
  crashAt = demoPredictableMode && demoPrecomputedCrashAt !== null
    ? demoPrecomputedCrashAt
    : getCrashPoint();
  nextSimulatedBetAt = roundStartAt + 500;
  emitGameState();
}

function simulatedRandom(index, salt = 0) {
  const seed = Math.imul(roundId, 31) + index * 7919 + salt;
  return ((Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
}

function addSimulatedWager(now) {
  const index = simulatedBetSequence;
  simulatedBetSequence += 1;
  const amountIndex = Math.floor(
    simulatedRandom(index, 1) * SIMULATED_BET_AMOUNTS.length
  );
  const betAmount = SIMULATED_BET_AMOUNTS[amountIndex];
  const multiplierAtBet = phase === "FLYING" ? currentMultiplier(now) : 1;
  const target = index === 0
    ? 1.1
    : index === 1
      ? 1.2
      : Math.min(
        25,
        roundMoney(multiplierAtBet + 0.3 + simulatedRandom(index, 2) * 1.5)
      );
  const playerNumber = index + 1;
  simulatedWagers.set(`sim-${roundId}-${playerNumber}`, {
    id: `sim-${roundId}-${playerNumber}`,
    playerId: `sim-player-${playerNumber}`,
    name: `Sim Pilot ${String(playerNumber).padStart(2, "0")}`,
    betAmount,
    cashOut: 0,
    cashouted: false,
    target,
    img: "",
    profit: 0,
    side: "f",
    resolved: false,
    roundId,
    createdAt: new Date(now).toISOString(),
    isSimulated: true,
  });
}

function advanceSimulatedActivity(now) {
  let changed = false;
  if (phase === "FLYING") {
    const multiplier = currentMultiplier(now);
    for (const wager of simulatedWagers.values()) {
      if (wager.cashouted || wager.resolved || multiplier >= crashAt) continue;
      if (multiplier < wager.target) continue;
      wager.cashouted = true;
      wager.cashOut = wager.target;
      wager.profit = roundMoney(wager.betAmount * (wager.target - 1));
      changed = true;
    }
  }

  if (
    (phase === "COUNTDOWN" || phase === "FLYING")
    && simulatedBetSequence < MAX_SIMULATED_BETS_PER_ROUND
    && now >= nextSimulatedBetAt
  ) {
    addSimulatedWager(now);
    nextSimulatedBetAt = now + (phase === "COUNTDOWN" ? 850 : 500);
    changed = true;
  }

  if (changed) emitSimulatedWagers();
}

async function finishRound() {
  if (phase !== "FLYING") return;
  phase = "CRASHED";
  const completedRound = {
    roundId,
    multiplier: crashAt,
    crashPoint: crashAt,
    completedAt: new Date().toISOString(),
  };
  if (gameHistoryCollection) {
    try {
      await persistCompletedRound(
        gameHistoryCollection,
        completedRound.roundId,
        completedRound.multiplier,
        completedRound.completedAt
      );
      gameHistoryPersistenceHealthy = true;
    } catch (error) {
      gameHistoryPersistenceHealthy = false;
      console.error(
        "Could not persist completed game round history:",
        safeErrorMessage(error)
      );
    }
  }
  await completeCurrentPrediction(
    completedRound.multiplier,
    completedRound.completedAt
  );
  history.unshift(crashAt);
  history.splice(20);
  completedRounds.unshift(completedRound);
  completedRounds.splice(20);
  prepareRoundPrediction(roundId + 1);
  for (const wager of roundWagers.values()) {
    if (!wager.cashouted) {
      wager.profit = -wager.betAmount;
      wager.target = crashAt;
    }
    wager.resolved = true;
    wager.status = "settled";
    wager.result = wager.cashouted ? "CASHED OUT" : "CRASHED";
    try {
      await savePersonalBetHistory(wager);
    } catch (error) {
      betRecordsPersistenceHealthy = false;
      console.error("Could not save completed bet history:", safeErrorMessage(error));
    }
  }
  for (const wager of simulatedWagers.values()) {
    if (!wager.cashouted) {
      wager.profit = -wager.betAmount;
      wager.target = crashAt;
    }
    wager.resolved = true;
  }
  lastRoundParticipants = currentWagerRows();
  lastSimulatedRoundParticipants = currentSimulatedWagerRows();
  io.emit("history", history);
  io.emit("previousHand", lastRoundParticipants);
  io.emit("previousSimulatedHand", lastSimulatedRoundParticipants);

  for (const [socketId, player] of playerBets.entries()) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    if (player.f.betted) {
      player.f.betted = false;
    }
    if (player.s.betted) {
      player.s.betted = false;
    }
    socket.emit("finishGame", player);
    await emitPersonalBetHistory(socket);
  }

  emitBettedUsers();
  emitSimulatedWagers();
  emitGameState();
  demoPrecomputedCrashAt = null;
  setTimeout(() => {
    phase = "NEXT ROUND";
    phaseStartedAt = Date.now();
    emitGameState();
    setTimeout(startWaiting, NEXT_ROUND_DURATION_MS);
  }, CRASHED_DURATION_MS);
}

setInterval(() => {
  const now = Date.now();
  advanceSimulatedActivity(now);
  if (
    phase === "COUNTDOWN"
    && now - phaseStartedAt >= BET_DURATION_MS
    && pendingBetSlots.size === 0
  ) {
    startPlaying();
  } else if (phase === "FLYING") {
    const multiplier = currentMultiplier();
    emitGameState();
    if (multiplier >= crashAt) {
      void finishRound().catch((error) => {
        console.error("Could not finish game round:", safeErrorMessage(error));
      });
      return;
    }
    for (const [socketId, player] of playerBets.entries()) {
      const socket = io.sockets.sockets.get(socketId);
      if (!socket) continue;
      for (const side of ["f", "s"]) {
        const bet = player[side];
        if (bet.betted && !bet.cashouted && bet.autocashout && multiplier >= bet.target) {
          settleCashOut(socket, player, side).catch((error) => {
            console.error("Could not complete demo auto cashout:", safeErrorMessage(error));
          });
        }
      }
    }
  }
}, GAME_TICK_MS);

function betSlotKey(socket, side) {
  const playerId = socket.data.account
    ? `account:${socket.data.account.id}`
    : `socket:${socket.id}`;
  return `${playerId}:${side}`;
}

function emitBetError(socket, player, side, message, alreadyPlaced = false) {
  if (socket.data.account) player.balance = socket.data.account.balance;
  socket.emit("myInfo", player);
  socket.emit("myBetState", player);
  socket.emit("error", { index: side, message, alreadyPlaced });
}

async function settleCashOut(socket, player, side) {
  const slot = betSlotKey(socket, side);
  const wager = roundWagers.get(slot);
  if (!wager || pendingCashOutSlots.has(slot)) return false;
  pendingCashOutSlots.add(slot);
  const settle = async () => {
    if (phase !== "FLYING" || !player[side].betted || player[side].cashouted) return false;
    const multiplier = currentMultiplier();
    if (multiplier >= crashAt) {
      void finishRound().catch((error) => {
        console.error("Could not finish game round:", safeErrorMessage(error));
      });
      return false;
    }

    const bet = player[side];
    const payoutMultiplier = roundMoney(multiplier);
    const payout = roundMoney(bet.betAmount * payoutMultiplier);
    const previousBalance = socket.data.account
      ? socket.data.account.balance
      : player.balance;
    const previousWager = { ...wager };
    bet.cashouted = true;
    bet.cashAmount = payout;
    wager.cashouted = true;
    wager.cashOut = payoutMultiplier;
    wager.target = payoutMultiplier;
    wager.profit = roundMoney(payout - bet.betAmount);

    try {
      wager.status = "cashout_pending";
      if (betRecordsCollection) await persistBetRecord(betRecordsCollection, wager);
      if (socket.data.account) {
        await recordAccountTransaction(socket.data.account, {
          id: `wager:${wager.id}:cashout`,
          type: "cashout_payout",
          amount: payout,
          balanceChange: payout,
          wagerId: wager.id,
          roundId: wager.roundId,
          multiplier: payoutMultiplier,
        });
        player.balance = socket.data.account.balance;
      } else {
        player.balance = roundMoney(previousBalance + payout);
        socket.emit("myInfo", player);
      }

      socket.emit("myBetState", player);
      wager.status = "active";
      try {
        await savePersonalBetHistory(wager);
      } catch (error) {
        betRecordsPersistenceHealthy = false;
        console.error("Could not save successful cash-out history:", safeErrorMessage(error));
      }
      await emitPersonalBetHistoryForWager(wager);
      socket.emit("success", "Cash out successful");
      emitBettedUsers();
      return true;
    } catch (error) {
      bet.cashouted = false;
      bet.cashAmount = 0;
      Object.assign(wager, previousWager);
      if (socket.data.account) player.balance = socket.data.account.balance;
      console.error("Could not save cash-out balance:", safeErrorMessage(error));
      socket.emit("myInfo", player);
      socket.emit("error", {
        index: side,
        message: "Could not save your cash-out. Please try again.",
      });
      return false;
    }
  };

  try {
    return socket.data.account
      ? await withAccountLock(socket.data.account.id, settle)
      : await settle();
  } finally {
    pendingCashOutSlots.delete(slot);
  }
}

app.get("/api/my-info", (req, res) => res.json({ status: true, data: [] }));
app.post("/api/my-info", (req, res) => res.json({ status: true, data: [] }));
app.get("/api/game/seed/:id", (req, res) => res.json({
  createdAt: new Date().toISOString(),
  serverSeed: "demo-server-seed",
  seedOfUsers: [],
  flyDetailID: Number(req.params.id),
}));
app.get("/api/get-day-history", (req, res) => res.json({ status: true, data: history }));
app.get("/api/prediction/history", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    phase,
    roundId,
    serverTime: Date.now(),
    phaseStartedAt,
    roundStartedAt: roundStartAt,
    history: history.slice(0, 20),
    completedRounds: completedRounds.slice(0, 20),
    historyPersistent: Boolean(gameHistoryCollection && gameHistoryPersistenceHealthy),
    betRecordsPersistent: Boolean(betRecordsCollection && betRecordsPersistenceHealthy),
    prediction: predictionForApi(currentPrediction),
    predictionRecords: predictionRecords.slice(0, 100).map(predictionForApi),
    predictionStats,
    predictionHistoryPersistent: Boolean(
      predictionHistoryCollection && predictionHistoryPersistenceHealthy
    ),
    demoMode: demoPredictableMode,
  });
});
app.get("/api/get-week-history", (req, res) => res.json({ status: true, data: history }));
app.get("/api/get-month-history", (req, res) => res.json({ status: true, data: history }));
app.post("/api/get-all-chat", (req, res) => res.json({ status: true, data: chat }));

io.on("connection", (socket) => {
  const player = makeUser(socket.id, socket.data.account, socket.data.sessionToken);
  playerBets.set(socket.id, player);
  registerOnlinePlayer(socket);
  if (socket.data.account) {
    playerAccountIds.set(socket.id, socket.data.account.id);
  }

  socket.on("enterRoom", async () => {
    socket.emit("myInfo", player);
    socket.emit("myBetState", player);
    socket.emit("history", history);
    socket.emit("bettedUserInfo", currentWagerRows());
    socket.emit("simulatedBettedUserInfo", currentSimulatedWagerRows());
    socket.emit("previousHand", lastRoundParticipants);
    socket.emit("previousSimulatedHand", lastSimulatedRoundParticipants);
    socket.emit("onlinePlayerCount", onlinePlayerCounts.size);
    await emitPersonalBetHistory(socket);
    socket.emit("getBetLimits", { max: 1000, min: 1 });
    emitGameState();
  });

  socket.on("getMyBets", async () => {
    await emitPersonalBetHistory(socket);
  });

  socket.on("playBet", async (bet) => {
    const side = bet && (bet.type === "f" || bet.type === "s") ? bet.type : null;
    if (!side) {
      emitBetError(socket, player, "f", "Invalid bet type");
      return;
    }
    if (phase !== "COUNTDOWN") {
      emitBetError(socket, player, side, "Betting is closed for this round");
      return;
    }
    const slot = betSlotKey(socket, side);
    if (roundWagers.has(slot) || pendingBetSlots.has(slot)) {
      emitBetError(
        socket,
        player,
        side,
        "A bet is already placed for this panel this round",
        true
      );
      return;
    }
    const rawAmount = Number(bet.betAmount);
    const amount = Number.isFinite(rawAmount) ? roundMoney(rawAmount) : NaN;
    if (!Number.isFinite(amount) || amount < GAME_MIN_BET || amount > GAME_MAX_BET) {
      emitBetError(socket, player, side, "Enter a valid bet between 1 and 1000 PKR");
      return;
    }
    const target = Number(bet.target);
    if (!Number.isFinite(target) || target < 1.01 || target > 25) {
      emitBetError(socket, player, side, "Auto cashout must be between 1.01x and 25x");
      return;
    }
    pendingBetSlots.add(slot);
    let previousBalance = player.balance;
    let wager = null;
    let wagerPersisted = false;
    const placeBet = async () => {
      if (!isGameEnabled("aviator")) {
        emitBetError(socket, player, side, "Aviator is currently disabled");
        return;
      }
      if (phase !== "COUNTDOWN") {
        emitBetError(socket, player, side, "Betting is closed for this round");
        return;
      }
      const balance = socket.data.account ? socket.data.account.balance : player.balance;
      if (amount > balance) {
        emitBetError(socket, player, side, "Your virtual balance is too low for this bet");
        return;
      }
      previousBalance = balance;
      player[side].betted = true;
      player[side].betAmount = amount;
      player[side].cashouted = false;
      player[side].cashAmount = 0;
      player[side].target = target;
      player[side].auto = Boolean(bet.auto);
      player[side].autocashout = Boolean(bet.autocashout);
      wager = {
        id: `${roundId}:${slot}`,
        playerId: socket.data.account ? socket.data.account.id : socket.id,
        accountId: socket.data.account ? socket.data.account.id : null,
        name: player.userName || "Guest Player",
        betAmount: amount,
        cashOut: 0,
        cashouted: false,
        target: 0,
        img: "",
        profit: 0,
        side,
        resolved: false,
        result: "PENDING",
        status: "pending",
        roundId,
        createdAt: new Date().toISOString(),
      };
      if (betRecordsCollection) {
        await persistBetRecord(betRecordsCollection, wager);
        wagerPersisted = true;
      }

      if (socket.data.account) {
        await recordAccountTransaction(socket.data.account, {
          id: `wager:${wager.id}:debit`,
          type: "bet_debit",
          amount,
          balanceChange: -amount,
          wagerId: wager.id,
          roundId,
          side,
        });
        player.balance = socket.data.account.balance;
      } else {
        player.balance = roundMoney(balance - amount);
        socket.emit("myInfo", player);
      }
      wager.status = "active";
      wagerHistoryOwners.set(wager.id, personalHistoryKey(socket));
      await savePersonalBetHistory(wager);
      roundWagers.set(slot, wager);
      await emitPersonalBetHistoryForWager(wager);
      socket.emit("myBetState", player);
      socket.emit("success", "Bet placed");
      emitBettedUsers();
    };

    try {
      if (socket.data.account) {
        await withAccountLock(socket.data.account.id, placeBet);
      } else {
        await placeBet();
      }
    } catch (error) {
      if (socket.data.account && wager) {
        const debitId = `wager:${wager.id}:debit`;
        const debitRecorded = socket.data.account.transactions.some(
          (entry) => entry.id === debitId
        );
        let refundRecorded = socket.data.account.transactions.some(
          (entry) => entry.id === `wager:${wager.id}:refund`
        );
        if (debitRecorded && !refundRecorded) {
          try {
            await withAccountLock(socket.data.account.id, () => recordAccountTransaction(
              socket.data.account,
              {
                id: `wager:${wager.id}:refund`,
                type: "bet_refund",
                amount,
                balanceChange: amount,
                wagerId: wager.id,
                roundId,
                side,
              }
            ));
            refundRecorded = true;
          } catch (refundError) {
            console.error("Could not refund a failed bet:", safeErrorMessage(refundError));
          }
        }
      }
      if (wager && wagerPersisted) {
        const needsStartupReconciliation = socket.data.account
          && socket.data.account.transactions.some(
            (entry) => entry.id === `wager:${wager.id}:debit`
          )
          && !socket.data.account.transactions.some(
            (entry) => entry.id === `wager:${wager.id}:refund`
          );
        wager.status = needsStartupReconciliation ? "pending" : "cancelled";
        wager.result = needsStartupReconciliation ? "PENDING" : "CANCELLED";
        wager.resolved = !needsStartupReconciliation;
        try {
          await persistBetRecord(betRecordsCollection, wager);
        } catch (recordError) {
          betRecordsPersistenceHealthy = false;
          console.error("Could not cancel an incomplete bet record:", safeErrorMessage(recordError));
        }
      }
      player[side].betted = false;
      player.balance = socket.data.account
        ? socket.data.account.balance
        : previousBalance;
      console.error("Could not save bet balance:", safeErrorMessage(error));
      emitBetError(socket, player, side, "Could not save your bet. Please try again.");
    } finally {
      pendingBetSlots.delete(slot);
    }
  });

  socket.on("cashOut", async (request) => {
    if (!request || (request.type !== "f" && request.type !== "s")) {
      socket.emit("error", { index: "f", message: "Invalid bet panel" });
      return;
    }
    await settleCashOut(socket, player, request.type);
  });

  socket.on("sendMsg", (message) => {
    chat.unshift({
      _id: String(Date.now()),
      userId: socket.id,
      userName: socket.data.account?.username || message.userInfo?.userName || "Guest Player",
      avatar: "",
      message: message.msgContent,
      img: message.msgType === "gif" ? message.msgContent : "",
      likes: 0,
      likesIDs: [],
      disLikes: 0,
      disLikesIDs: [],
    });
    io.emit("msgData", chat);
  });

  socket.on("disconnect", () => {
    playerBets.delete(socket.id);
    playerAccountIds.delete(socket.id);
    if (!socket.data.account) personalBetHistories.delete(`socket:${socket.id}`);
    unregisterOnlinePlayer(socket);
  });
});

const port = Number(process.env.PORT || 5000);

async function initializeStorage() {
  if (process.env.DEMO_STORAGE === "memory") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DEMO_STORAGE=memory is disabled in production.");
    }
    console.warn(
      "DEMO_STORAGE=memory; game accounts and completed-round history are not persistent."
    );
    return;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI is required. Set DEMO_STORAGE=memory explicitly for local demo mode."
    );
  }

  const connection = getMongoConnectionOptions(uri);
  console.info(`MongoDB connection profile: ${connection.profile}`);
  mongoClient = new MongoClient(uri, connection.options);
  await mongoClient.connect();
  const database = mongoClient.db(process.env.MONGODB_DB || "aviator_crash");
  accountsCollection = database.collection("demo_accounts");
  sessionsCollection = database.collection("demo_sessions");
  gameCatalogSettingsCollection = database.collection("game_catalog_settings");
  gameCatalogEntriesCollection = database.collection("game_catalog_entries");
  gameHistoryCollection = database.collection("game_round_history");
  betRecordsCollection = database.collection("demo_bets");
  predictionHistoryCollection = database.collection("prediction_history");

  await Promise.all([
    accountsCollection.createIndex({ id: 1 }, { unique: true }),
    accountsCollection.createIndex({ email: 1 }, { unique: true }),
    sessionsCollection.createIndex({ tokenHash: 1 }, { unique: true }),
    sessionsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    gameCatalogSettingsCollection.createIndex({ gameId: 1 }, { unique: true }),
    gameCatalogEntriesCollection.createIndex({ id: 1 }, { unique: true }),
    gameHistoryCollection.createIndex({ roundId: 1 }, { unique: true }),
    betRecordsCollection.createIndex({ playerId: 1, createdAt: -1 }),
    betRecordsCollection.createIndex({ roundId: -1, resolved: 1 }),
    predictionHistoryCollection.createIndex({ roundId: 1 }, { unique: true }),
  ]);

  const [
    accounts,
    restoredHistory,
    restoredPredictions,
    latestBetRows,
    savedGameSettings,
    savedCustomGames,
  ] = await Promise.all([
    accountsCollection.find({}).toArray(),
    loadGameHistory(gameHistoryCollection),
    loadPredictionHistory(predictionHistoryCollection),
    betRecordsCollection.find({}).sort({ roundId: -1 }).limit(1).toArray(),
    gameCatalogSettingsCollection.find({}).toArray(),
    gameCatalogEntriesCollection.find({}).toArray(),
  ]);
  for (const document of accounts) {
    const account = deserializeAccount(document);
    demoAccounts.set(account.email, account);
  }
  for (const setting of savedGameSettings) {
    if (typeof setting.gameId === "string" && typeof setting.enabled === "boolean") {
      gameCatalogSettings.set(setting.gameId, setting.enabled);
    }
  }
  for (const game of savedCustomGames) {
    if (isValidGameMetadata(game)) customGameEntries.set(game.id, game);
  }

  await reconcileUnresolvedBets();

  history.push(...restoredHistory.history);
  completedRounds.push(...restoredHistory.completedRounds);
  predictionRecords.push(...restoredPredictions.records);
  predictionStats = restoredPredictions.stats;
  roundId = Math.max(
    restoredHistory.latestRoundId,
    latestBetRows.length ? Number(latestBetRows[0].roundId) || 1000 : 1000
  );
  gameHistoryPersistenceHealthy = true;
  betRecordsPersistenceHealthy = true;
  predictionHistoryPersistenceHealthy = true;
  prepareRoundPrediction(roundId + 1);
  console.info(
    `Restored ${history.length} completed game rounds and bet records from MongoDB.`
  );
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Backend request failed:", safeErrorMessage(error));
  const status = Number(error.status || error.statusCode) || 500;
  res.status(status).json({
    message: status >= 500
      ? "The demo backend could not complete the request."
      : error.message,
  });
});

initializeStorage()
  .then(() => {
    startWaiting();
    server.listen(port, "0.0.0.0", () => {
      console.log(`Demo game backend listening on http://localhost:${port}`);
    });
  })
  .catch((error) => {
    const message = safeErrorMessage(error);
    console.error(
      "Could not initialize demo backend storage. Verify MONGODB_URI and MongoDB network access.",
      message
    );
    if (/tlsv1 alert internal error|ssl routines/i.test(message)) {
      console.error(
        "MongoDB rejected the TLS handshake. Verify the redacted endpoint, provider TLS support, and any required trusted CA; certificate verification was not disabled."
      );
    }
    process.exit(1);
  });
