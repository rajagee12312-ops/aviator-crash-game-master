const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const { test } = require("node:test");
const { io } = require("socket.io-client");
const { MongoClient } = require("mongodb");

const hasMongoUri = typeof process.env.MONGODB_URI === "string"
  && process.env.MONGODB_URI.length > 0;

function getMongoTestOptions(uri) {
  const parsedUri = new URL(uri);
  const protocol = parsedUri.protocol.toLowerCase();
  if (protocol !== "mongodb:" && protocol !== "mongodb+srv:") {
    throw new Error("The configured MongoDB URI protocol is not supported.");
  }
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
    throw new Error("MongoDB persistence tests require verified TLS.");
  }
  const hostname = parsedUri.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(hostname);
  const tlsRequired = protocol === "mongodb+srv:" || !isLoopback;
  const uriTlsSetting = uriOptions.get("tls") || uriOptions.get("ssl");
  if (tlsRequired && uriTlsSetting === "false") {
    throw new Error("Remote MongoDB persistence tests require TLS.");
  }
  return {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    tls: tlsRequired || uriTlsSetting === "true",
    tlsAllowInvalidCertificates: false,
    tlsAllowInvalidHostnames: false,
  };
}

function getAvailablePort() {
  const net = require("node:net");
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const { port } = listener.address();
      listener.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function startProcess(script, environment) {
  const child = spawn(process.execPath, [path.join(__dirname, script)], {
    cwd: __dirname,
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  return { child, getOutput: () => output };
}

async function waitForExit(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}

async function waitForHealth(baseUrl, child, getOutput) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Backend exited before becoming ready: ${getOutput()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return response.json();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Timed out waiting for backend health: ${getOutput()}`);
}

function waitForSocketEvent(socket, event, predicate, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for Socket.IO event ${event}`));
    }, timeoutMs);
    const onEvent = (value) => {
      if (predicate && !predicate(value)) return;
      clearTimeout(timeout);
      socket.off(event, onEvent);
      resolve(value);
    };
    socket.on(event, onEvent);
  });
}

function waitForGamePhase(socket, phase) {
  return waitForSocketEvent(
    socket,
    "gameState",
    (state) => state.GameState === phase
  );
}

test("MongoDB stores wallet, bets, rounds, and sessions across backend restart", {
  skip: !hasMongoUri,
}, async (t) => {
  const databaseName = `aviator_crash_persist_test_${process.pid}_${Date.now()}`;
  const mongoClient = new MongoClient(
    process.env.MONGODB_URI,
    getMongoTestOptions(process.env.MONGODB_URI)
  );
  let backend;
  let desk;
  let socket;
  let restoredSocket;
  let connected = false;

  t.after(async () => {
    if (socket) socket.disconnect();
    if (restoredSocket) restoredSocket.disconnect();
    if (desk) await waitForExit(desk.child);
    if (backend) await waitForExit(backend.child);
    if (connected) await mongoClient.db(databaseName).dropDatabase();
    await mongoClient.close();
  });

  try {
    await mongoClient.connect();
    connected = true;
    await mongoClient.db(databaseName).command({ ping: 1 });
  } catch {
    throw new Error(
      "Could not connect to MongoDB for the isolated persistence test. Check Atlas availability and access without changing the configured credentials."
    );
  }

  const gamePort = await getAvailablePort();
  const gameUrl = `http://127.0.0.1:${gamePort}`;
  const email = `mongo-test-${Date.now()}@example.test`;
  const gameEnvironment = {
    ...process.env,
    NODE_ENV: "test",
    DEMO_STORAGE: "",
    GAME_ADMIN_EMAILS: email,
    MONGODB_DB: databaseName,
    PORT: String(gamePort),
    DEMO_TEST_CRASH_AT: "1.25",
  };
  backend = startProcess("server.js", gameEnvironment);
  const initialHealth = await waitForHealth(gameUrl, backend.child, backend.getOutput);
  assert.equal(initialHealth.storage, "mongodb");
  assert.equal(initialHealth.persistenceAvailable, true);

  const password = "MongoPractice!123";
  const registerResponse = await fetch(`${gameUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "Mongo Test", email, password }),
  });
  assert.equal(registerResponse.status, 201);
  const account = await registerResponse.json();
  const walletHeaders = { Authorization: `Bearer ${account.token}` };
  const adminCatalogHeaders = {
    ...walletHeaders,
    "Content-Type": "application/json",
  };
  const customGame = {
    id: "mongo-test-preview",
    name: "Mongo Test Preview",
    description: "Temporary catalog persistence check.",
    category: "Slots",
    art: "slots",
  };

  const initialCatalogResponse = await fetch(`${gameUrl}/api/admin/games`, {
    headers: walletHeaders,
  });
  assert.equal(initialCatalogResponse.status, 200);
  const initialCatalog = await initialCatalogResponse.json();
  assert.ok(initialCatalog.games.some((game) => game.id === "hi-lo" && game.enabled));

  const disableGameResponse = await fetch(`${gameUrl}/api/admin/games/hi-lo`, {
    method: "PATCH",
    headers: adminCatalogHeaders,
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disableGameResponse.status, 200);

  const registerGameResponse = await fetch(`${gameUrl}/api/admin/games`, {
    method: "POST",
    headers: adminCatalogHeaders,
    body: JSON.stringify(customGame),
  });
  assert.equal(registerGameResponse.status, 201);

  const depositResponse = await fetch(`${gameUrl}/api/wallet/deposit`, {
    method: "POST",
    headers: { ...walletHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: 25 }),
  });
  assert.equal(depositResponse.status, 200);

  socket = io(gameUrl, {
    auth: { token: account.token },
    transports: ["websocket"],
  });
  const countdownPromise = waitForGamePhase(socket, "COUNTDOWN");
  await once(socket, "connect");
  socket.emit("enterRoom");
  await countdownPromise;

  const betSuccess = waitForSocketEvent(socket, "success", (message) => message === "Bet placed");
  const betHistory = waitForSocketEvent(
    socket,
    "myBets",
    (records) => records.some((record) => record.roundId && record.result === "PENDING")
  );
  socket.emit("playBet", {
    betAmount: 20,
    target: 1.01,
    type: "f",
    auto: true,
    autocashout: true,
  });
  await Promise.all([betSuccess, betHistory]);

  const resolvedHistoryPromise = waitForSocketEvent(
    socket,
    "myBets",
    (records) => records.some((record) => record.resolved && record.cashouted)
  );
  const crashedStatePromise = waitForGamePhase(socket, "CRASHED");
  await Promise.all([resolvedHistoryPromise, crashedStatePromise]);

  const gameHistoryResponse = await fetch(`${gameUrl}/api/prediction/history`);
  const gameHistory = await gameHistoryResponse.json();
  const completedRound = gameHistory.completedRounds.find(
    (round) => round.roundId === gameHistory.roundId
  );
  assert.equal(gameHistory.historyPersistent, true);
  assert.equal(gameHistory.betRecordsPersistent, true);
  assert.equal(gameHistory.predictionHistoryPersistent, true);
  assert.ok(completedRound);
  assert.equal(completedRound.crashPoint, completedRound.multiplier);

  const walletResponse = await fetch(`${gameUrl}/api/wallet`, { headers: walletHeaders });
  const walletBeforeRestart = await walletResponse.json();
  assert.ok(walletBeforeRestart.transactions.some((entry) => entry.type === "bet_debit"));
  assert.ok(walletBeforeRestart.transactions.some((entry) => entry.type === "cashout_payout"));
  const wagerRoundId = completedRound.roundId;
  const wagerCrashPoint = completedRound.crashPoint;

  const interruptedCountdownPromise = waitForGamePhase(socket, "COUNTDOWN");
  const interruptedCountdown = await interruptedCountdownPromise;
  const interruptedBetSuccess = waitForSocketEvent(
    socket,
    "success",
    (message) => message === "Bet placed"
  );
  const interruptedBetHistory = waitForSocketEvent(
    socket,
    "myBets",
    (records) => records.some(
      (record) => record.roundId === interruptedCountdown.roundId && record.result === "PENDING"
    )
  );
  socket.emit("playBet", {
    betAmount: 10,
    target: 2,
    type: "s",
    auto: false,
    autocashout: false,
  });
  const [interruptedHistory] = await Promise.all([
    interruptedBetHistory,
    interruptedBetSuccess,
  ]);
  const interruptedWagerRoundId = interruptedHistory.find(
    (record) => record.roundId === interruptedCountdown.roundId
  ).roundId;
  const walletDuringInterruptedBetResponse = await fetch(`${gameUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  const walletDuringInterruptedBet = await walletDuringInterruptedBetResponse.json();

  socket.disconnect();
  await waitForExit(backend.child);
  backend = startProcess("server.js", gameEnvironment);
  const restartedHealth = await waitForHealth(gameUrl, backend.child, backend.getOutput);
  assert.equal(restartedHealth.storage, "mongodb");
  assert.equal(restartedHealth.persistenceAvailable, true);

  const restoredAdminCatalogResponse = await fetch(`${gameUrl}/api/admin/games`, {
    headers: walletHeaders,
  });
  assert.equal(restoredAdminCatalogResponse.status, 200);
  const restoredAdminCatalog = await restoredAdminCatalogResponse.json();
  assert.ok(restoredAdminCatalog.games.some((game) => game.id === "hi-lo" && !game.enabled));
  assert.ok(restoredAdminCatalog.games.some((game) => game.id === customGame.id && game.enabled));
  const restoredPublicCatalogResponse = await fetch(`${gameUrl}/api/games`);
  const restoredPublicCatalog = await restoredPublicCatalogResponse.json();
  assert.ok(!restoredPublicCatalog.games.some((game) => game.id === "hi-lo"));
  assert.ok(restoredPublicCatalog.games.some((game) => game.id === customGame.id));

  const walletAfterRestartResponse = await fetch(`${gameUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  assert.equal(walletAfterRestartResponse.status, 200);
  const walletAfterRestart = await walletAfterRestartResponse.json();
  assert.equal(
    walletAfterRestart.balance,
    walletDuringInterruptedBet.balance + 10
  );
  assert.ok(walletAfterRestart.transactions.some(
    (entry) => entry.type === "bet_refund"
      && entry.roundId === interruptedCountdown.roundId
      && entry.reason === "backend_restart"
  ));
  assert.ok(walletBeforeRestart.transactions.every((oldEntry) => (
    walletAfterRestart.transactions.some((entry) => entry.id === oldEntry.id)
  )));

  restoredSocket = io(gameUrl, {
    auth: { token: account.token },
    transports: ["websocket"],
  });
  const restoredHistoryPromise = waitForSocketEvent(
    restoredSocket,
    "myBets",
    (records) => records.some((record) => record.roundId === wagerRoundId)
  );
  await once(restoredSocket, "connect");
  restoredSocket.emit("enterRoom");
  const restoredHistory = await restoredHistoryPromise;
  assert.ok(restoredHistory.some(
    (record) => record.roundId === wagerRoundId && record.cashouted && record.resolved
  ));
  assert.ok(restoredHistory.some(
    (record) => record.roundId === interruptedWagerRoundId
      && record.result === "REFUNDED"
      && record.resolved
  ));

  const persistedGameResponse = await fetch(`${gameUrl}/api/prediction/history`);
  const persistedGame = await persistedGameResponse.json();
  const persistedRound = persistedGame.completedRounds.find(
    (round) => round.roundId === wagerRoundId
  );
  assert.ok(persistedRound);
  assert.equal(persistedRound.crashPoint, wagerCrashPoint);

  const deskPort = await getAvailablePort();
  const deskUrl = `http://127.0.0.1:${deskPort}`;
  desk = startProcess("prediction-desk-server.js", {
    ...process.env,
    NODE_ENV: "test",
    GAME_BACKEND_URL: gameUrl,
    PREDICTION_PORT: String(deskPort),
  });
  const deskHealth = await waitForHealth(deskUrl, desk.child, desk.getOutput);
  assert.equal(deskHealth.backend, "connected");
  const deskHistoryResponse = await fetch(`${deskUrl}/api/prediction/history`);
  const deskHistory = await deskHistoryResponse.json();
  const deskRound = deskHistory.completedRounds.find(
    (round) => round.roundId === wagerRoundId
  );
  assert.ok(deskRound);
  assert.equal(deskRound.crashPoint, wagerCrashPoint);
});
