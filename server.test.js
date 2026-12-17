const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const { test } = require("node:test");
const { io } = require("socket.io-client");
const predictionHistoryHandler = require("./api/prediction/history");
const { loadGameHistory, persistCompletedRound } = require("./game-history-store");
const {
  loadPersonalBetHistory,
  persistBetRecord,
  toPersonalBetRecord,
} = require("./bet-history-store");
const { getGameBackendUrl } = require("./prediction-desk-config");
const {
  createPrediction,
  loadPredictionHistory,
  persistPrediction,
  persistPredictionResult,
} = require("./prediction-history-store");

test("completed-round history restores after a backend restart", async () => {
  const storedRounds = [];
  const collection = {
    find() {
      return {
        sort() {
          return {
            limit(count) {
              return {
                async toArray() {
                  return storedRounds
                    .slice()
                    .sort((left, right) => right.roundId - left.roundId)
                    .slice(0, count);
                },
              };
            },
          };
        },
      };
    },
    async updateOne(filter, update) {
      if (storedRounds.some((round) => round.roundId === filter.roundId)) return;
      storedRounds.push(update.$setOnInsert);
    },
  };

  for (let roundId = 1001; roundId <= 1022; roundId += 1) {
    await persistCompletedRound(collection, roundId, roundId / 100);
  }

  const afterRestart = await loadGameHistory(collection);
  assert.equal(afterRestart.latestRoundId, 1022);
  assert.equal(afterRestart.history.length, 20);
  assert.deepEqual(afterRestart.history.slice(0, 3), [10.22, 10.21, 10.2]);
  assert.equal(afterRestart.completedRounds[0].roundId, 1022);
  assert.equal(Number.isFinite(Date.parse(afterRestart.completedRounds[0].completedAt)), true);

  await persistCompletedRound(collection, 1022, 99);
  await persistCompletedRound(collection, 1023, 10.23);
  const afterNextRestart = await loadGameHistory(collection);
  assert.equal(afterNextRestart.latestRoundId, 1023);
  assert.equal(afterNextRestart.history.length, 20);
  assert.equal(afterNextRestart.history[0], 10.23);
  assert.equal(afterNextRestart.history[1], 10.22);
});

test("prediction records persist estimates, outcomes, and relative accuracy", async () => {
  const storedRecords = [];
  const collection = {
    find() {
      return {
        sort() {
          return {
            limit(count) {
              return {
                async toArray() {
                  return storedRecords
                    .slice()
                    .sort((left, right) => right.roundId - left.roundId)
                    .slice(0, count);
                },
              };
            },
          };
        },
      };
    },
    aggregate() {
      return {
        async toArray() {
          const evaluated = storedRecords.filter((record) => (
            record.outcome === "correct" || record.outcome === "incorrect"
          ));
          if (!storedRecords.length) return [];
          return [{
            total: storedRecords.length,
            evaluated: evaluated.length,
            correct: evaluated.filter((record) => record.outcome === "correct").length,
            incorrect: evaluated.filter((record) => record.outcome === "incorrect").length,
            accuracyTotal: evaluated.reduce(
              (total, record) => total + (record.accuracyPercent || 0),
              0
            ),
          }];
        },
      };
    },
    async findOne(filter) {
      return storedRecords.find((record) => record.roundId === filter.roundId) || null;
    },
    async updateOne(filter, update) {
      let record = storedRecords.find((entry) => (
        entry.roundId === filter.roundId
        && (!filter.outcome || entry.outcome === filter.outcome)
      ));
      if (!record && update.$setOnInsert) {
        record = storedRecords.find((entry) => entry.roundId === filter.roundId);
        if (!record) {
          record = { ...update.$setOnInsert };
          storedRecords.push(record);
        }
      } else if (record && update.$set) {
        Object.assign(record, update.$set);
      }
    },
  };

  const history = [1.5, 2, 2.2, 2.4, 3];
  const firstPrediction = createPrediction(history, 1042, new Date("2026-01-01T00:00:00.000Z"));
  const secondPrediction = createPrediction(history, 1043, new Date("2026-01-01T00:01:00.000Z"));
  assert.equal(firstPrediction.predictedMultiplier, 2.2);
  assert.equal(firstPrediction.outcome, "pending");
  await persistPrediction(collection, firstPrediction);
  await persistPrediction(collection, secondPrediction);

  const afterRestart = await loadPredictionHistory(collection);
  assert.equal(afterRestart.records.length, 2);
  assert.equal(afterRestart.records[0].roundId, 1043);
  assert.equal(afterRestart.stats.total, 2);
  assert.equal(afterRestart.stats.evaluated, 0);

  const correct = await persistPredictionResult(
    collection,
    1042,
    2.4,
    new Date("2026-01-01T00:02:00.000Z")
  );
  const incorrect = await persistPredictionResult(
    collection,
    1043,
    3,
    new Date("2026-01-01T00:03:00.000Z")
  );
  assert.equal(correct.outcome, "correct");
  assert.equal(correct.absoluteError, 0.2);
  assert.equal(correct.accuracyPercent, 91.67);
  assert.equal(incorrect.outcome, "incorrect");
  assert.equal(incorrect.accuracyPercent, 73.33);

  const restored = await loadPredictionHistory(collection);
  assert.equal(restored.stats.correct, 1);
  assert.equal(restored.stats.incorrect, 1);
  assert.equal(restored.stats.evaluated, 2);
  assert.equal(restored.stats.averageAccuracyPercent, 82.5);
  assert.equal(restored.records.find((record) => record.roundId === 1042).actualMultiplier, 2.4);
});

test("player wager history reloads persisted records after a backend restart", async () => {
  const storedRecords = new Map();
  const collection = {
    async updateOne(filter, update) {
      const current = storedRecords.get(filter._id) || { _id: filter._id };
      storedRecords.set(filter._id, { ...current, ...update.$set });
    },
    find(filter) {
      return {
        sort() {
          return {
            limit(count) {
              return {
                async toArray() {
                  return Array.from(storedRecords.values())
                    .filter((record) => record.playerId === filter.playerId)
                    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
                    .slice(0, count);
                },
              };
            },
          };
        },
      };
    },
  };
  const wager = {
    id: "1051:account:player-1:f",
    playerId: "player-1",
    accountId: "player-1",
    name: "Test Pilot",
    betAmount: 25,
    cashOut: 1.5,
    cashouted: true,
    target: 1.5,
    profit: 12.5,
    side: "f",
    resolved: true,
    result: "CASHED OUT",
    status: "settled",
    roundId: 1051,
    createdAt: "2026-12-16T12:00:00.000Z",
  };

  await persistBetRecord(collection, wager);
  const restoredHistory = await loadPersonalBetHistory(collection, "player-1");

  assert.deepEqual(restoredHistory, [toPersonalBetRecord(wager)]);
  assert.equal(restoredHistory[0].roundId, 1051);
  assert.equal(restoredHistory[0].result, "CASHED OUT");
  assert.equal(restoredHistory[0].profit, 12.5);
});

test("prediction history proxy returns only sanitized game history", async () => {
  const originalFetch = global.fetch;
  const originalBackendUrl = process.env.GAME_BACKEND_URL;
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.GAME_BACKEND_URL = "https://game.example.test/base?ignored=yes";
  process.env.NODE_ENV = "production";

  let upstreamUrl;
  global.fetch = async (url, options) => {
    upstreamUrl = url;
    assert.equal(options.headers.Accept, "application/json");
    return {
      ok: true,
      json: async () => ({
        phase: "FLYING",
        roundId: 42,
        serverTime: 1700000000000,
        phaseStartedAt: 1699999990000,
        roundStartedAt: 1699999995000,
        history: [1.5, 2.25, "3.5", 0],
        completedRounds: [
          {
            roundId: 41,
            multiplier: 1.5,
            crashPoint: 1.5,
            completedAt: "2023-11-14T22:13:20.000Z",
          },
          { roundId: 40, multiplier: "2.25", completedAt: "invalid" },
        ],
        historyPersistent: true,
        betRecordsPersistent: true,
        prediction: {
          roundId: 42,
          predictedMultiplier: 2.25,
          lowMultiplier: 1.5,
          highMultiplier: 3,
          sampleSize: 3,
          confidence: "INSUFFICIENT DATA",
          predictedAt: "2023-11-14T22:13:20.000Z",
          actualMultiplier: null,
          absoluteError: null,
          accuracyPercent: null,
          outcome: "pending",
          completedAt: null,
        },
        predictionRecords: [{
          roundId: 42,
          predictedMultiplier: 2.25,
          lowMultiplier: 1.5,
          highMultiplier: 3,
          sampleSize: 3,
          confidence: "INSUFFICIENT DATA",
          predictedAt: "2023-11-14T22:13:20.000Z",
          actualMultiplier: null,
          absoluteError: null,
          accuracyPercent: null,
          outcome: "pending",
          completedAt: null,
        }],
        predictionStats: {
          total: 1,
          evaluated: 0,
          correct: 0,
          incorrect: 0,
          averageAccuracyPercent: null,
        },
        predictionHistoryPersistent: true,
        crashAt: 9.99,
        wallet: { balance: 10000 },
      }),
    };
  };

  const response = {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  try {
    await predictionHistoryHandler({ method: "GET" }, response);
  } finally {
    global.fetch = originalFetch;
    if (originalBackendUrl === undefined) delete process.env.GAME_BACKEND_URL;
    else process.env.GAME_BACKEND_URL = originalBackendUrl;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }

  assert.equal(upstreamUrl, "https://game.example.test/api/prediction/history");
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Cache-Control"], "no-store, max-age=0");
  assert.deepEqual(response.body, {
    phase: "FLYING",
    roundId: 42,
    serverTime: 1700000000000,
    phaseStartedAt: 1699999990000,
    roundStartedAt: 1699999995000,
    history: [1.5, 2.25],
    completedRounds: [
      {
        roundId: 41,
        multiplier: 1.5,
        crashPoint: 1.5,
        completedAt: "2023-11-14T22:13:20.000Z",
      },
    ],
    historyPersistent: true,
    betRecordsPersistent: true,
    predictionHistoryPersistent: true,
    demoMode: false,
    prediction: {
      roundId: 42,
      predictedMultiplier: 2.25,
      lowMultiplier: 1.5,
      highMultiplier: 3,
      sampleSize: 3,
      confidence: "INSUFFICIENT DATA",
      predictedAt: "2023-11-14T22:13:20.000Z",
      actualMultiplier: null,
      absoluteError: null,
      accuracyPercent: null,
      outcome: "pending",
      completedAt: null,
    },
    predictionRecords: [{
      roundId: 42,
      predictedMultiplier: 2.25,
      lowMultiplier: 1.5,
      highMultiplier: 3,
      sampleSize: 3,
      confidence: "INSUFFICIENT DATA",
      predictedAt: "2023-11-14T22:13:20.000Z",
      actualMultiplier: null,
      absoluteError: null,
      accuracyPercent: null,
      outcome: "pending",
      completedAt: null,
    }],
    predictionStats: {
      total: 1,
      evaluated: 0,
      correct: 0,
      incorrect: 0,
      averageAccuracyPercent: null,
    },
    predictionHistoryPersistent: true,
  });
});

test("Prediction Desk defaults to IPv4 and honors configured backend URLs", () => {
  assert.equal(getGameBackendUrl({}), "http://127.0.0.1:5000");
  assert.equal(
    getGameBackendUrl({ REACT_APP_API_URL: "http://127.0.0.1:5001/" }),
    "http://127.0.0.1:5001/"
  );
  assert.equal(
    getGameBackendUrl({
      GAME_BACKEND_URL: "https://game.example.test",
      REACT_APP_API_URL: "http://127.0.0.1:5001/",
    }),
    "https://game.example.test"
  );
});

function waitForGamePhase(socket, phase, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("gameState", onState);
      reject(new Error(`Timed out waiting for ${phase}`));
    }, timeoutMs);
    const onState = (state) => {
      if (state.GameState !== phase) return;
      clearTimeout(timer);
      socket.off("gameState", onState);
      resolve(state);
    };
    socket.on("gameState", onState);
  });
}

function waitForPersonalHistory(socket, getHistory, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const existingHistory = getHistory();
    if (predicate(existingHistory)) {
      resolve(existingHistory);
      return;
    }

    const timer = setTimeout(() => {
      socket.off("myBets", onHistory);
      reject(new Error("Timed out waiting for the expected personal bet update"));
    }, timeoutMs);
    const onHistory = (history) => {
      if (!predicate(history)) return;
      clearTimeout(timer);
      socket.off("myBets", onHistory);
      resolve(history);
    };
    socket.on("myBets", onHistory);
  });
}

function waitForSimulatedWagers(socket, getWagers, predicate, timeoutMs = 5000) {
  const currentWagers = getWagers();
  if (predicate(currentWagers)) return Promise.resolve(currentWagers);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("simulatedBettedUserInfo", onWagers);
      reject(new Error("Timed out waiting for simulated wager activity"));
    }, timeoutMs);
    const onWagers = (wagers) => {
      if (!predicate(wagers)) return;
      clearTimeout(timer);
      socket.off("simulatedBettedUserInfo", onWagers);
      resolve(wagers);
    };
    socket.on("simulatedBettedUserInfo", onWagers);
  });
}

function waitForOnlinePlayerCount(socket, expectedCount, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("onlinePlayerCount", onCount);
      reject(new Error(`Timed out waiting for online player count ${expectedCount}`));
    }, timeoutMs);
    const onCount = (count) => {
      if (count !== expectedCount) return;
      clearTimeout(timer);
      socket.off("onlinePlayerCount", onCount);
      resolve(count);
    };
    socket.on("onlinePlayerCount", onCount);
  });
}

test("standalone prediction page and read-only history endpoint", async (t) => {
  const port = 11000 + Math.floor(Math.random() * 1000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEMO_STORAGE: "memory",
      PORT: String(port),
      FRONTEND_ORIGIN: "http://localhost:3000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  });

  let ready = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/health`);
      ready = response.ok;
      if (ready) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(ready, true, "demo server did not start");

  const pageResponse = await fetch(`${baseUrl}/prediction/`);
  assert.equal(pageResponse.status, 200);
  assert.match(await pageResponse.text(), /SIGNAL 12/);

  const historyResponse = await fetch(`${baseUrl}/api/prediction/history`);
  assert.equal(historyResponse.headers.get("cache-control"), "no-store");
  const data = await historyResponse.json();
  assert.equal(typeof data.phase, "string");
  assert.equal(Number.isInteger(data.roundId), true);
  assert.deepEqual(data.history, []);
  assert.equal(Number.isFinite(data.serverTime), true);
  assert.equal(Number.isFinite(data.phaseStartedAt), true);
  assert.equal(Number.isFinite(data.roundStartedAt), true);
  assert.deepEqual(data.completedRounds, []);
  assert.equal(data.historyPersistent, false);
  assert.equal(data.betRecordsPersistent, false);
  assert.equal(data.prediction, null);
  assert.deepEqual(data.predictionRecords, []);
  assert.deepEqual(data.predictionStats, {
    total: 0,
    evaluated: 0,
    correct: 0,
    incorrect: 0,
    averageAccuracyPercent: null,
  });
  assert.equal(data.predictionHistoryPersistent, false);
  assert.equal("wallet" in data, false);
  assert.equal("crashAt" in data, false);
});

test("separate Prediction Desk service proxies the game backend", async (t) => {
  const backendPort = 13000 + Math.floor(Math.random() * 500);
  const deskPort = 13500 + Math.floor(Math.random() * 500);
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const deskUrl = `http://127.0.0.1:${deskPort}`;
  const backend = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEMO_STORAGE: "memory",
      PORT: String(backendPort),
      FRONTEND_ORIGIN: "http://localhost:3000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let backendOutput = "";
  backend.stdout.on("data", (chunk) => { backendOutput += chunk.toString(); });
  backend.stderr.on("data", (chunk) => { backendOutput += chunk.toString(); });
  let desk;

  t.after(async () => {
    for (const child of [desk, backend]) {
      if (!child || child.exitCode !== null) continue;
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  });

  let backendReady = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (backend.exitCode !== null) break;
    try {
      const response = await fetch(`${backendUrl}/health`);
      backendReady = response.ok;
      if (backendReady) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(backendReady, true, `game backend did not start: ${backendOutput}`);

  const deskEnvironment = { ...process.env };
  desk = spawn(process.execPath, [path.join(__dirname, "prediction-desk-server.js")], {
    cwd: __dirname,
    env: {
      ...deskEnvironment,
      NODE_ENV: "test",
      GAME_BACKEND_URL: backendUrl,
      PREDICTION_PORT: String(deskPort),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let deskOutput = "";
  desk.stdout.on("data", (chunk) => { deskOutput += chunk.toString(); });
  desk.stderr.on("data", (chunk) => { deskOutput += chunk.toString(); });

  let deskReady = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (desk.exitCode !== null) break;
    try {
      const response = await fetch(`${deskUrl}/health`);
      deskReady = response.ok;
      if (deskReady) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(deskReady, true, `Prediction Desk did not start: ${deskOutput}`);

  const pageResponse = await fetch(`${deskUrl}/prediction/`);
  assert.equal(pageResponse.status, 200);
  assert.match(await pageResponse.text(), /SIGNAL 12/);
  const health = await (await fetch(`${deskUrl}/health`)).json();
  assert.equal(health.status, "ok");
  assert.equal(health.backend, "connected");
  const historyResponse = await fetch(`${deskUrl}/api/prediction/history`);
  assert.equal(historyResponse.status, 200);
  const data = await historyResponse.json();
  assert.equal(Number.isInteger(data.roundId), true);
  assert.equal(data.prediction, null);
  assert.deepEqual(data.predictionRecords, []);
  assert.equal(data.predictionHistoryPersistent, false);
});

test("demo accounts, wallet actions, and authenticated game sessions", async (t) => {
  const port = 5100 + Math.floor(Math.random() * 1000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEMO_STORAGE: "memory",
      DEMO_TEST_CRASH_AT: "1.25",
      PORT: String(port),
      FRONTEND_ORIGIN: "http://localhost:3000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  });

  let ready = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/health`);
      ready = response.ok;
      if (ready) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(ready, true, `demo server did not start: ${serverOutput}`);
  const healthResponse = await fetch(`${baseUrl}/health`);
  assert.deepEqual(await healthResponse.json(), {
    status: "ok",
    storage: "memory",
    persistenceAvailable: false,
  });

  const predictionPageResponse = await fetch(`${baseUrl}/prediction/`);
  assert.equal(predictionPageResponse.status, 200);
  assert.match(predictionPageResponse.headers.get("content-type"), /text\/html/);
  assert.match(await predictionPageResponse.text(), /SIGNAL 12/);

  const email = `player-${Date.now()}@example.test`;
  const password = "PracticePass!123";
  const registerResponse = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "Test Pilot", email, password }),
  });
  assert.equal(registerResponse.status, 201);
  const registered = await registerResponse.json();
  assert.equal(registered.user.balance, 1000);
  assert.equal("passwordHash" in registered.user, false);

  const duplicate = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "Test Pilot", email, password }),
  });
  assert.equal(duplicate.status, 409);

  const invalidPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "wrong-password" }),
  });
  assert.equal(invalidPassword.status, 401);

  const walletHeaders = {
    Authorization: `Bearer ${registered.token}`,
    "Content-Type": "application/json",
  };
  const unauthenticatedWallet = await fetch(`${baseUrl}/api/wallet`);
  assert.equal(unauthenticatedWallet.status, 401);

  const deposit = await fetch(`${baseUrl}/api/wallet/deposit`, {
    method: "POST",
    headers: walletHeaders,
    body: JSON.stringify({ amount: 125.5 }),
  });
  assert.equal((await deposit.json()).balance, 1125.5);

  const rejectedWithdrawal = await fetch(`${baseUrl}/api/wallet/withdraw`, {
    method: "POST",
    headers: walletHeaders,
    body: JSON.stringify({ amount: 2000 }),
  });
  assert.equal(rejectedWithdrawal.status, 400);

  const withdraw = await fetch(`${baseUrl}/api/wallet/withdraw`, {
    method: "POST",
    headers: walletHeaders,
    body: JSON.stringify({ amount: 25.25 }),
  });
  assert.equal((await withdraw.json()).balance, 1100.25);

  const socket = io(baseUrl, {
    auth: { token: registered.token },
    transports: ["websocket"],
  });
  t.after(() => socket.disconnect());
  const gamePhases = [];
  let latestPersonalHistory = [];
  let latestWagers = [];
  let latestSimulatedWagers = [];
  let latestOnlinePlayerCount = 0;
  socket.on("gameState", (state) => gamePhases.push(state.GameState));
  socket.on("myBets", (history) => { latestPersonalHistory = history; });
  socket.on("bettedUserInfo", (wagers) => { latestWagers = wagers; });
  socket.on("simulatedBettedUserInfo", (wagers) => { latestSimulatedWagers = wagers; });
  socket.on("onlinePlayerCount", (count) => { latestOnlinePlayerCount = count; });
  const initialOnlineCount = once(socket, "onlinePlayerCount");
  await once(socket, "connect");
  const [firstOnlineCount] = await initialOnlineCount;
  assert.equal(firstOnlineCount, 1);
  const playerInfoPromise = once(socket, "myInfo");
  socket.emit("enterRoom");
  const [playerInfo] = await playerInfoPromise;
  assert.equal(playerInfo.userName, "Test Pilot");
  assert.equal(playerInfo.balance, 1100.25);
  assert.equal(playerInfo.currency, "PKR");

  const duplicateSocket = io(baseUrl, {
    auth: { token: registered.token },
    transports: ["websocket"],
  });
  t.after(() => duplicateSocket.disconnect());
  const duplicateOnlineCount = once(duplicateSocket, "onlinePlayerCount");
  await once(duplicateSocket, "connect");
  const [countWithDuplicateSession] = await duplicateOnlineCount;
  assert.equal(countWithDuplicateSession, 1);

  const betDeadline = Date.now() + 15000;
  while (Date.now() < betDeadline && !gamePhases.includes("COUNTDOWN")) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(gamePhases.includes("WAITING"), true);
  assert.equal(gamePhases.includes("COUNTDOWN"), true);
  const countdownSimulatedWagers = await waitForSimulatedWagers(
    socket,
    () => latestSimulatedWagers,
    (wagers) => wagers.length >= 2
  );
  assert.ok(countdownSimulatedWagers.every((wager) => wager.isSimulated));
  assert.ok(countdownSimulatedWagers.every((wager) => wager.betAmount > 0));
  assert.equal(latestOnlinePlayerCount, 1);
  assert.deepEqual(latestWagers, []);

  const betPlaced = once(socket, "success");
  const firstPersonalBet = once(socket, "myBets");
  socket.emit("playBet", { betAmount: 100, target: 2, type: "f", auto: false });
  const [[betMessage], [firstBetHistory]] = await Promise.all([betPlaced, firstPersonalBet]);
  assert.equal(betMessage, "Bet placed");
  assert.equal(firstBetHistory.length, 1);
  assert.equal(firstBetHistory[0].result, "PENDING");
  const duplicateBet = once(socket, "error");
  socket.emit("playBet", { betAmount: 100, target: 2, type: "f", auto: false });
  const [duplicateError] = await duplicateBet;
  assert.equal(duplicateError.alreadyPlaced, true);

  const invalidBet = once(socket, "error");
  socket.emit("playBet", { betAmount: 0.5, target: 2, type: "s", auto: false });
  const [invalidError] = await invalidBet;
  assert.match(invalidError.message, /between 1 and 1000 PKR/);

  const activeWagers = once(socket, "bettedUserInfo");
  const secondBet = once(socket, "success");
  const secondPersonalBet = once(socket, "myBets");
  socket.emit("playBet", {
    betAmount: 50,
    target: 1.1,
    type: "s",
    auto: true,
    autocashout: true,
  });
  const [[secondBetMessage], [wagers], [personalHistory]] = await Promise.all([
    secondBet,
    activeWagers,
    secondPersonalBet,
  ]);
  assert.equal(secondBetMessage, "Bet placed");
  assert.equal(personalHistory.length, 2);
  assert.equal(wagers.length, 2);
  assert.ok(wagers.every((wager) => wager.name === "Test Pilot"));
  assert.equal(wagers.reduce((total, wager) => total + wager.betAmount, 0), 150);

  const walletAfterBet = await fetch(`${baseUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  const walletAfterBetResult = await walletAfterBet.json();
  assert.equal(walletAfterBetResult.balance, 950.25);
  assert.deepEqual(
    walletAfterBetResult.transactions.map((transaction) => transaction.type),
    ["bet_debit", "bet_debit", "withdraw", "deposit"]
  );
  assert.ok(walletAfterBetResult.transactions[0].balanceChange < 0);
  assert.ok(walletAfterBetResult.transactions[1].balanceChange < 0);

  const guestSocket = io(baseUrl, { transports: ["websocket"] });
  t.after(() => guestSocket.disconnect());
  const updatedOnlineCount = waitForOnlinePlayerCount(socket, 2);
  const guestOnlineCount = waitForOnlinePlayerCount(guestSocket, 2);
  await once(guestSocket, "connect");
  const [countWithGuest] = await Promise.all([guestOnlineCount, updatedOnlineCount]);
  assert.equal(countWithGuest, 2);
  assert.equal(latestOnlinePlayerCount, 2);
  const guestInfoPromise = once(guestSocket, "myInfo");
  guestSocket.emit("enterRoom");
  const [guestInfo] = await guestInfoPromise;
  assert.equal(guestInfo.balance, 1000);
  assert.equal(guestInfo.userName, "Guest Player");
  const guestBetAccepted = once(guestSocket, "success");
  guestSocket.emit("playBet", { betAmount: 50, target: 2, type: "f", auto: false });
  const [guestBetMessage] = await guestBetAccepted;
  assert.equal(guestBetMessage, "Bet placed");
  assert.equal(guestInfo.currency, "PKR");

  const flyingState = await waitForGamePhase(socket, "FLYING");
  const crashedStatePromise = waitForGamePhase(socket, "CRASHED", 30000);
  const simulatedCashoutPromise = waitForSimulatedWagers(
    socket,
    () => latestSimulatedWagers,
    (wagers) => wagers.some((wager) => wager.cashouted && wager.profit > 0),
    10000
  );
  const simulatedResolutionPromise = waitForSimulatedWagers(
    socket,
    () => latestSimulatedWagers,
    (wagers) => wagers.length >= 2 && wagers.every((wager) => wager.resolved),
    30000
  );
  const guestFinish = once(guestSocket, "finishGame");
  assert.equal(flyingState.roundId > 1000, true);
  assert.equal(flyingState.multiplierRate, 0.22);
  assert.equal(
    flyingState.currentSecondNum,
    1 + ((flyingState.serverTime - flyingState.time) / 1000) * flyingState.multiplierRate
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  const manualCashout = once(socket, "success");
  const manualCashoutHistory = waitForPersonalHistory(
    socket,
    () => latestPersonalHistory,
    (history) => history.some(
      (entry) => entry._id.includes(":f") && entry.result === "CASHED OUT"
    )
  );
  const autoCashoutHistory = waitForPersonalHistory(
    socket,
    () => latestPersonalHistory,
    (history) => history.some(
      (entry) => entry._id.includes(":s") && entry.result === "CASHED OUT"
    )
  );
  socket.emit("cashOut", { type: "f", endTarget: 1.01 });
  const [manualCashoutMessage] = await manualCashout;
  assert.equal(manualCashoutMessage, "Cash out successful");
  const manualCashoutEntry = (await manualCashoutHistory)
    .find((entry) => entry._id.includes(":f"));
  assert.ok(manualCashoutEntry.cashoutAt > 1);
  assert.ok(manualCashoutEntry.profit > 0);
  const autoCashoutEntry = (await autoCashoutHistory)
    .find((entry) => entry._id.includes(":s"));
  assert.ok(autoCashoutEntry.cashoutAt >= 1.1);

  const finalPersonalHistory = waitForPersonalHistory(
    socket,
    () => latestPersonalHistory,
    (history) => history.length === 2 && history.every((entry) => entry.resolved)
  );
  const crashedState = await crashedStatePromise;
  const simulatedCashouts = await simulatedCashoutPromise;
  const resolvedSimulatedWagers = await simulatedResolutionPromise;
  assert.ok(simulatedCashouts.some((wager) => wager.isSimulated && wager.cashOut >= 1.1));
  assert.ok(resolvedSimulatedWagers.some((wager) => wager.profit < 0));
  assert.ok(resolvedSimulatedWagers.some(
    (wager) => new Date(wager.createdAt).getTime() >= flyingState.time
  ));
  const completedHistory = await finalPersonalHistory;
  assert.ok(completedHistory.every((entry) => entry.resolved));
  const [guestResult] = await guestFinish;
  assert.equal(guestResult.balance, 950);
  assert.ok(Number(crashedState.currentNum) >= 1.25);
  const historyResponse = await fetch(`${baseUrl}/api/get-day-history`);
  const roundHistory = await historyResponse.json();
  assert.equal(roundHistory.data[0], Number(crashedState.currentNum));
  const predictionHistoryResponse = await fetch(`${baseUrl}/api/prediction/history`);
  const predictionHistory = await predictionHistoryResponse.json();
  assert.deepEqual(
    Object.keys(predictionHistory).sort(),
    [
      "betRecordsPersistent",
      "completedRounds",
      "demoMode",
      "history",
      "historyPersistent",
      "phase",
      "phaseStartedAt",
      "prediction",
      "predictionHistoryPersistent",
      "predictionRecords",
      "predictionStats",
      "roundId",
      "roundStartedAt",
      "serverTime",
    ]
  );
  assert.equal(predictionHistory.history[0], Number(crashedState.currentNum));
  assert.equal(predictionHistory.roundId, crashedState.roundId);
  assert.equal(predictionHistory.completedRounds[0].roundId, crashedState.roundId);
  assert.equal(predictionHistory.completedRounds[0].multiplier, Number(crashedState.currentNum));
  assert.equal(
    Number.isFinite(Date.parse(predictionHistory.completedRounds[0].completedAt)),
    true
  );
  assert.equal(predictionHistory.prediction.roundId, crashedState.roundId + 1);
  assert.equal(predictionHistory.prediction.outcome, "pending");
  assert.equal(predictionHistory.predictionRecords[0].roundId, crashedState.roundId + 1);
  assert.equal(predictionHistory.predictionHistoryPersistent, false);
  assert.equal(predictionHistory.betRecordsPersistent, false);
  assert.equal(latestWagers.length, 3);
  assert.ok(latestWagers.every((wager) => !wager.isSimulated));
  assert.ok(latestWagers.every((wager) => wager.resolved));
  assert.equal(latestWagers.filter((wager) => wager.profit > 0).length, 2);
  assert.equal(latestWagers.filter((wager) => wager.profit < 0).length, 1);
  const walletAfterRound = await fetch(`${baseUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  const walletAfterRoundResult = await walletAfterRound.json();
  assert.ok(walletAfterRoundResult.balance > 1100.25);
  assert.equal(
    walletAfterRoundResult.transactions.filter(
      (transaction) => transaction.type === "cashout_payout"
    ).length,
    2
  );
  await waitForGamePhase(socket, "NEXT ROUND");
  const secondRoundCountdown = await waitForGamePhase(socket, "COUNTDOWN");
  const countdownPredictionResponse = await fetch(`${baseUrl}/api/prediction/history`);
  const countdownPredictionData = await countdownPredictionResponse.json();
  const countdownPrediction = countdownPredictionData.prediction;
  assert.equal(countdownPredictionData.phase, "COUNTDOWN");
  assert.equal(countdownPrediction.roundId, secondRoundCountdown.roundId);

  const secondRoundFlight = await waitForGamePhase(socket, "FLYING");
  const flightPredictionResponse = await fetch(`${baseUrl}/api/prediction/history`);
  const flightPredictionData = await flightPredictionResponse.json();
  assert.equal(flightPredictionData.phase, "FLYING");
  assert.equal(flightPredictionData.prediction.roundId, secondRoundFlight.roundId);
  assert.equal(
    flightPredictionData.prediction.predictedMultiplier,
    countdownPrediction.predictedMultiplier
  );
  const secondRoundCrash = await waitForGamePhase(socket, "CRASHED");
  const completedPredictionResponse = await fetch(`${baseUrl}/api/prediction/history`);
  const completedPredictionData = await completedPredictionResponse.json();
  const completedPrediction = completedPredictionData.predictionRecords.find(
    (record) => record.roundId === secondRoundCrash.roundId
  );
  assert.ok(completedPrediction);
  assert.equal(completedPrediction.actualMultiplier, Number(secondRoundCrash.currentNum));
  assert.equal(completedPrediction.outcome, "correct");
  assert.equal(completedPredictionData.prediction.roundId, secondRoundCrash.roundId + 1);
  await waitForGamePhase(socket, "NEXT ROUND");

  const extraDeposits = await Promise.all(Array.from({ length: 16 }, () => fetch(
    `${baseUrl}/api/wallet/deposit`,
    {
      method: "POST",
      headers: walletHeaders,
      body: JSON.stringify({ amount: 1 }),
    }
  )));
  assert.ok(extraDeposits.every((response) => response.status === 200));
  const completeWalletResponse = await fetch(`${baseUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  const completeWallet = await completeWalletResponse.json();
  assert.ok(completeWallet.transactions.length > 20);
  const unauthenticatedArcadePlay = await fetch(`${baseUrl}/api/arcade/play`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      gameId: "coin-flip",
      amount: 10,
      choice: "heads",
      playId: "unauth-test-001",
    }),
  });
  assert.equal(unauthenticatedArcadePlay.status, 401);

  const invalidArcadePlay = await fetch(`${baseUrl}/api/arcade/play`, {
    method: "POST",
    headers: walletHeaders,
    body: JSON.stringify({
      gameId: "dice",
      amount: 2000,
      choice: 1,
      playId: "invalid-test-001",
    }),
  });
  assert.equal(invalidArcadePlay.status, 400);

  let arcadeBalance = completeWallet.balance;
  const arcadeGames = [
    { gameId: "dice", choice: 3, playId: "test-dice-round-1" },
    { gameId: "coin-flip", choice: "heads", playId: "test-coin-round-1" },
    { gameId: "plinko", playId: "test-plinko-round-1" },
  ];
  for (const game of arcadeGames) {
    const response = await fetch(`${baseUrl}/api/arcade/play`, {
      method: "POST",
      headers: walletHeaders,
      body: JSON.stringify({ ...game, amount: 10 }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.gameId, game.gameId);
    assert.equal(result.mode, "demo");
    if (game.gameId === "dice") {
      assert.ok(result.outcome.roll >= 1 && result.outcome.roll <= 6);
      assert.equal(result.outcome.choice, game.choice);
      assert.equal(result.outcome.multiplier, result.outcome.won ? 5.7 : 0);
    } else if (game.gameId === "coin-flip") {
      assert.ok(["heads", "tails"].includes(result.outcome.landed));
      assert.equal(result.outcome.choice, game.choice);
      assert.equal(result.outcome.multiplier, result.outcome.won ? 1.9 : 0);
    } else {
      assert.equal(result.outcome.path.length, 8);
      assert.equal(result.outcome.slot, result.outcome.path.reduce((sum, step) => sum + step, 0));
      assert.equal(
        result.outcome.multiplier,
        [3.5, 2, 1.2, 0.9, 0.6, 0.9, 1.2, 2, 3.5][result.outcome.slot]
      );
    }

    const expectedPayout = Math.round(10 * result.outcome.multiplier * 100) / 100;
    arcadeBalance = Math.round((arcadeBalance - 10 + expectedPayout) * 100) / 100;
    assert.equal(result.payout, expectedPayout);
    assert.equal(result.balance, arcadeBalance);
    assert.ok(result.transactions.some((transaction) => transaction.type === "arcade_bet"));
    if (expectedPayout > 0) {
      assert.ok(result.transactions.some((transaction) => transaction.type === "arcade_payout"));
    }
    if (game.gameId === "dice") {
      const duplicatePlay = await fetch(`${baseUrl}/api/arcade/play`, {
        method: "POST",
        headers: walletHeaders,
        body: JSON.stringify({ ...game, amount: 10 }),
      });
      const duplicateResult = await duplicatePlay.json();
      assert.equal(duplicateResult.balance, arcadeBalance);
      assert.deepEqual(duplicateResult.outcome, result.outcome);
    }
  }

  const walletAfterArcadeResponse = await fetch(`${baseUrl}/api/wallet`, {
    headers: walletHeaders,
  });
  const walletAfterArcade = await walletAfterArcadeResponse.json();
  assert.equal(walletAfterArcade.balance, arcadeBalance);
  assert.ok(walletAfterArcade.transactions.some((transaction) => (
    transaction.id === "arcade:test-dice-round-1:bet"
  )));
  assert.ok(walletAfterArcade.transactions.some((transaction) => (
    transaction.id === "arcade:test-coin-round-1:bet"
  )));
  assert.ok(walletAfterArcade.transactions.some((transaction) => (
    transaction.id === "arcade:test-plinko-round-1:bet"
  )));

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const loginResult = await login.json();
  assert.equal(loginResult.user.id, registered.user.id);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${registered.token}` },
  });
  assert.equal(logout.status, 200);
  const expiredSession = await fetch(`${baseUrl}/api/wallet`, {
    headers: { Authorization: `Bearer ${registered.token}` },
  });
  assert.equal(expiredSession.status, 401);

  const countAfterDuplicateDisconnect = once(socket, "onlinePlayerCount");
  duplicateSocket.disconnect();
  const [onlineAfterDuplicateDisconnect] = await countAfterDuplicateDisconnect;
  assert.equal(onlineAfterDuplicateDisconnect, 2);
  const countAfterGuestDisconnect = once(socket, "onlinePlayerCount");
  guestSocket.disconnect();
  const [onlineAfterGuestDisconnect] = await countAfterGuestDisconnect;
  assert.equal(onlineAfterGuestDisconnect, 1);
});

test("central game catalog supports admin management, game-specific play, and private histories", async (t) => {
  const port = 7600 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEMO_STORAGE: "memory",
      PORT: String(port),
      GAME_ADMIN_EMAILS: "catalog-admin@example.test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/health`);
      ready = response.ok;
      if (ready) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(ready, true, `catalog test server did not start: ${serverOutput}`);

  const register = async (username, email) => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email, password: "PracticePass!123" }),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const admin = await register("Catalog Admin", "catalog-admin@example.test");
  const player = await register("Catalog Player", "catalog-player@example.test");
  const adminHeaders = {
    Authorization: `Bearer ${admin.token}`,
    "Content-Type": "application/json",
  };
  const playerHeaders = {
    Authorization: `Bearer ${player.token}`,
    "Content-Type": "application/json",
  };

  const catalogResponse = await fetch(`${baseUrl}/api/games`);
  assert.equal(catalogResponse.headers.get("cache-control"), "no-store");
  const catalog = await catalogResponse.json();
  assert.equal(catalog.games.length, 13);
  for (const id of ["aviator", "dice", "coin-flip", "plinko"]) {
    assert.ok(catalog.games.some((game) => game.id === id && game.playable));
  }
  assert.equal(
    catalog.games.filter((game) => ["Slots", "Cards", "Crash"].includes(game.category)).length,
    6
  );

  const unauthenticatedAdmin = await fetch(`${baseUrl}/api/admin/games`);
  assert.equal(unauthenticatedAdmin.status, 401);
  const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/games`, {
    headers: { Authorization: `Bearer ${player.token}` },
  });
  assert.equal(forbiddenAdmin.status, 403);
  const adminCatalog = await fetch(`${baseUrl}/api/admin/games`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  assert.equal((await adminCatalog.json()).games.length, 13);

  const disablePlinko = await fetch(`${baseUrl}/api/admin/games/plinko`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disablePlinko.status, 200);
  const hiddenCatalog = await (await fetch(`${baseUrl}/api/games`)).json();
  assert.equal(hiddenCatalog.games.some((game) => game.id === "plinko"), false);
  const disabledPlay = await fetch(`${baseUrl}/api/arcade/play`, {
    method: "POST",
    headers: playerHeaders,
    body: JSON.stringify({
      gameId: "plinko",
      amount: 10,
      playId: "disabled-plinko-1",
    }),
  });
  assert.equal(disabledPlay.status, 400);
  const enablePlinko = await fetch(`${baseUrl}/api/admin/games/plinko`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(enablePlinko.status, 200);

  const newGameResponse = await fetch(`${baseUrl}/api/admin/games`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      id: "future-table-game",
      name: "Future Table Game",
      description: "A newly registered arcade preview.",
      category: "Cards",
      art: "cards",
      hot: false,
    }),
  });
  assert.equal(newGameResponse.status, 201);
  assert.equal((await newGameResponse.json()).game.playable, false);
  const dynamicCatalog = await (await fetch(`${baseUrl}/api/games`)).json();
  assert.ok(dynamicCatalog.games.some((game) => game.id === "future-table-game"));
  const duplicateGame = await fetch(`${baseUrl}/api/admin/games`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      id: "future-table-game",
      name: "Duplicate",
      description: "Duplicate ID.",
      category: "Cards",
      art: "cards",
    }),
  });
  assert.equal(duplicateGame.status, 409);

  const playGame = async (gameId, choice, playId) => {
    const response = await fetch(`${baseUrl}/api/arcade/play`, {
      method: "POST",
      headers: playerHeaders,
      body: JSON.stringify({ gameId, amount: 10, choice, playId }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const diceResult = await playGame("dice", 4, "catalog-dice-round");
  const coinResult = await playGame("coin-flip", "tails", "catalog-coin-round");
  const plinkoResult = await playGame("plinko", undefined, "catalog-plinko-round");
  assert.ok(diceResult.outcome.roll >= 1 && diceResult.outcome.roll <= 6);
  assert.ok(["heads", "tails"].includes(coinResult.outcome.landed));
  assert.equal(plinkoResult.outcome.path.length, 8);

  for (const gameId of ["dice", "coin-flip", "plinko"]) {
    const response = await fetch(`${baseUrl}/api/games/${gameId}/history`, {
      headers: { Authorization: `Bearer ${player.token}` },
    });
    const history = await response.json();
    assert.equal(history.gameId, gameId);
    assert.equal(history.records.length, 1);
    assert.equal(history.records[0].gameId, gameId);
  }
  const otherPlayersHistory = await fetch(`${baseUrl}/api/games/dice/history`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  assert.equal((await otherPlayersHistory.json()).records.length, 0);
});

test("production refuses in-memory demo storage", async () => {
  const port = 6000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "production",
      DEMO_STORAGE: "memory",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      child.kill();
      reject(new Error("production server did not reject in-memory storage"));
    }, 15000);
  });
  try {
    const [exitCode] = await Promise.race([once(child, "exit"), timeout]);
    assert.equal(exitCode, 1, serverOutput);
    assert.match(serverOutput, /DEMO_STORAGE=memory is disabled in production/);
  } finally {
    clearTimeout(timer);
  }
});

test("MongoDB connection failures stop startup instead of falling back to memory", async () => {
  const port = 6500 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEMO_STORAGE: "",
      MONGODB_URI: "mongodb://127.0.0.1:1/aviator_crash_test",
      MONGODB_DB: "aviator_crash_test",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      child.kill();
      reject(new Error("MongoDB connection failure did not stop server startup"));
    }, 20000);
  });
  try {
    const [exitCode] = await Promise.race([once(child, "exit"), timeout]);
    assert.equal(exitCode, 1, serverOutput);
    assert.match(serverOutput, /Could not initialize demo backend storage/);
    assert.doesNotMatch(serverOutput, /running in temporary memory-only fallback/);
    assert.doesNotMatch(serverOutput, /Demo game backend listening/);
  } finally {
    clearTimeout(timer);
  }
});

test("MongoDB TLS verification cannot be disabled in the URI", async () => {
  const port = 7000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    cwd: __dirname,
    env: {
      ...process.env,
      NODE_ENV: "development",
      DEMO_STORAGE: "",
      MONGODB_URI: "mongodb+srv://cluster.example/demo?tlsAllowInvalidCertificates=true",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  child.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      child.kill();
      reject(new Error("MongoDB TLS validation was not enforced"));
    }, 15000);
  });
  try {
    const [exitCode] = await Promise.race([once(child, "exit"), timeout]);
    assert.equal(exitCode, 1, serverOutput);
    assert.match(serverOutput, /certificate validation cannot be disabled/);
  } finally {
    clearTimeout(timer);
  }
});
