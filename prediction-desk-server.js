require("dotenv").config();

const { getGameBackendUrl } = require("./prediction-desk-config");

if (!process.env.GAME_BACKEND_URL) {
  process.env.GAME_BACKEND_URL = getGameBackendUrl();
}

const express = require("express");
const path = require("path");
const predictionHistoryHandler = require("./api/prediction/history");

const app = express();
const port = Number(process.env.PREDICTION_PORT || 6125);
const backendBaseUrl = process.env.GAME_BACKEND_URL
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/api$/i, "");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PREDICTION_PORT must be a valid TCP port.");
}

app.disable("x-powered-by");
app.get("/api/prediction/history", predictionHistoryHandler);
app.get("/health", async (req, res) => {
  try {
    const [backendHealth, historyResponse] = await Promise.all([
      fetch(new URL("/health", `${backendBaseUrl}/`), { cache: "no-store" }),
      fetch(new URL("/api/prediction/history", `${backendBaseUrl}/`), { cache: "no-store" }),
    ]);
    if (!backendHealth.ok || !historyResponse.ok) {
      return res.status(503).json({
        status: "degraded",
        backendStatus: backendHealth.status,
        historyStatus: historyResponse.status,
      });
    }

    const source = await historyResponse.json();
    return res.json({
      status: "ok",
      backend: "connected",
      phase: source.phase,
      roundId: source.roundId,
      historyCount: Array.isArray(source.history) ? source.history.length : 0,
      predictionHistoryPersistent: source.predictionHistoryPersistent === true,
    });
  } catch (error) {
    console.error("Prediction Desk health check failed:", error.message);
    return res.status(503).json({ status: "degraded", backend: "unavailable" });
  }
});
app.use("/prediction", express.static(path.join(__dirname, "public", "prediction")));
app.get("/", (req, res) => res.redirect(302, "/prediction/"));

app.listen(port, "0.0.0.0", () => {
  console.log(`Aviator Prediction Desk listening at http://localhost:${port}/prediction/`);
});
