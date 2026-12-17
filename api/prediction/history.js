module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const configuredBackendUrl = process.env.GAME_BACKEND_URL;
  if (!configuredBackendUrl) {
    return res.status(503).json({ error: "Prediction history source is not configured" });
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(configuredBackendUrl);
    if (upstreamUrl.username || upstreamUrl.password) {
      return res.status(500).json({ error: "Prediction history source configuration is invalid" });
    }
    if (process.env.NODE_ENV === "production" && upstreamUrl.protocol !== "https:") {
      return res.status(500).json({ error: "Prediction history source must use HTTPS" });
    }
    upstreamUrl.pathname = "/api/prediction/history";
    upstreamUrl.search = "";
    upstreamUrl.hash = "";
  } catch {
    return res.status(500).json({ error: "Prediction history source configuration is invalid" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, 5000);

  try {
    const response = await fetch(upstreamUrl.toString(), {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return res.status(502).json({ error: "Game history source is unavailable" });
    }

    const data = await response.json();
    const sanitizePrediction = function (record) {
      if (!record || !Number.isInteger(record.roundId)) return null;
      const nullableNumber = function (value) {
        return value === null || (typeof value === "number" && Number.isFinite(value));
      };
      if (
        typeof record.predictedMultiplier !== "number" ||
        !Number.isFinite(record.predictedMultiplier) ||
        record.predictedMultiplier < 1 ||
        typeof record.lowMultiplier !== "number" ||
        !Number.isFinite(record.lowMultiplier) ||
        typeof record.highMultiplier !== "number" ||
        !Number.isFinite(record.highMultiplier) ||
        !Number.isInteger(record.sampleSize) ||
        typeof record.confidence !== "string" ||
        !Number.isFinite(Date.parse(record.predictedAt)) ||
        !nullableNumber(record.actualMultiplier) ||
        !nullableNumber(record.absoluteError) ||
        !nullableNumber(record.accuracyPercent) ||
        !["pending", "correct", "incorrect"].includes(record.outcome) ||
        !(record.completedAt === null || Number.isFinite(Date.parse(record.completedAt)))
      ) {
        return null;
      }
      return {
        roundId: record.roundId,
        predictedMultiplier: record.predictedMultiplier,
        lowMultiplier: record.lowMultiplier,
        highMultiplier: record.highMultiplier,
        sampleSize: record.sampleSize,
        confidence: record.confidence,
        predictedAt: new Date(record.predictedAt).toISOString(),
        actualMultiplier: record.actualMultiplier,
        absoluteError: record.absoluteError,
        accuracyPercent: record.accuracyPercent,
        outcome: record.outcome,
        completedAt: record.completedAt
          ? new Date(record.completedAt).toISOString()
          : null,
      };
    };
    if (
      !data ||
      typeof data.phase !== "string" ||
      !Number.isInteger(data.roundId) ||
      !Number.isFinite(data.serverTime) ||
      !Number.isFinite(data.phaseStartedAt) ||
      !Number.isFinite(data.roundStartedAt) ||
      !Array.isArray(data.history) ||
      !Array.isArray(data.completedRounds) ||
      !(data.prediction === null || sanitizePrediction(data.prediction)) ||
      !Array.isArray(data.predictionRecords) ||
      !data.predictionRecords.every(sanitizePrediction) ||
      !data.predictionStats ||
      !Number.isInteger(data.predictionStats.total) ||
      !Number.isInteger(data.predictionStats.evaluated) ||
      !Number.isInteger(data.predictionStats.correct) ||
      !Number.isInteger(data.predictionStats.incorrect) ||
      !(
        data.predictionStats.averageAccuracyPercent === null ||
        (
          typeof data.predictionStats.averageAccuracyPercent === "number" &&
          Number.isFinite(data.predictionStats.averageAccuracyPercent)
        )
      ) ||
      typeof data.betRecordsPersistent !== "boolean" ||
      typeof data.predictionHistoryPersistent !== "boolean"
    ) {
      return res.status(502).json({ error: "Game history source returned invalid data" });
    }

    const history = data.history
      .filter(function (value) { return typeof value === "number" && Number.isFinite(value) && value >= 1; })
      .slice(0, 20);
    const completedRounds = data.completedRounds
      .filter(function (round) {
        return round
          && Number.isInteger(round.roundId)
          && typeof round.multiplier === "number"
          && Number.isFinite(round.multiplier)
          && round.multiplier >= 1
          && (
            round.crashPoint === undefined
            || (
              typeof round.crashPoint === "number"
              && Number.isFinite(round.crashPoint)
              && round.crashPoint >= 1
            )
          )
          && typeof round.completedAt === "string"
          && Number.isFinite(Date.parse(round.completedAt));
      })
      .slice(0, 20)
      .map(function (round) {
        return {
          roundId: round.roundId,
          multiplier: round.multiplier,
          crashPoint: round.crashPoint === undefined
            ? round.multiplier
            : round.crashPoint,
          completedAt: new Date(round.completedAt).toISOString(),
        };
      });
    const prediction = data.prediction === null
      ? null
      : sanitizePrediction(data.prediction);
    const predictionRecords = data.predictionRecords
      .map(sanitizePrediction)
      .slice(0, 100);
    return res.status(200).json({
      phase: data.phase,
      roundId: data.roundId,
      serverTime: data.serverTime,
      phaseStartedAt: data.phaseStartedAt,
      roundStartedAt: data.roundStartedAt,
      history,
      completedRounds,
      historyPersistent: data.historyPersistent === true,
      betRecordsPersistent: data.betRecordsPersistent,
      prediction,
      predictionRecords,
      predictionStats: {
        total: data.predictionStats.total,
        evaluated: data.predictionStats.evaluated,
        correct: data.predictionStats.correct,
        incorrect: data.predictionStats.incorrect,
        averageAccuracyPercent: data.predictionStats.averageAccuracyPercent,
      },
      predictionHistoryPersistent: data.predictionHistoryPersistent,
      demoMode: data.demoMode === true,
    });
  } catch (error) {
    console.error("Prediction history proxy failed:", error.message);
    return res.status(502).json({ error: "Game history source is unavailable" });
  } finally {
    clearTimeout(timeout);
  }
};
