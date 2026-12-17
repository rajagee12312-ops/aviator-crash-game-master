const PREDICTION_HISTORY_LIMIT = 100;
const HISTORY_SAMPLE_LIMIT = 20;
const CORRECT_RELATIVE_ERROR = 0.1;

function roundToTwo(value) {
  return Math.round(value * 100) / 100;
}

function createPrediction(history, roundId, predictedAt = new Date()) {
  const sorted = history
    .filter((value) => typeof value === "number" && Number.isFinite(value) && value >= 1)
    .slice(0, HISTORY_SAMPLE_LIMIT)
    .sort((left, right) => left - right);
  if (!sorted.length) return null;

  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;

  return {
    roundId,
    predictedMultiplier: Math.max(1, roundToTwo(median)),
    lowMultiplier: sorted[0],
    highMultiplier: sorted[sorted.length - 1],
    sampleSize: sorted.length,
    confidence: sorted.length >= 5 ? "LOW" : "INSUFFICIENT DATA",
    predictedAt: new Date(predictedAt),
    actualMultiplier: null,
    absoluteError: null,
    accuracyPercent: null,
    outcome: "pending",
    completedAt: null,
  };
}

function completePrediction(prediction, actualMultiplier, completedAt = new Date()) {
  if (
    !prediction
    || typeof actualMultiplier !== "number"
    || !Number.isFinite(actualMultiplier)
    || actualMultiplier < 1
  ) {
    return null;
  }
  if (prediction.outcome !== "pending") return prediction;

  const absoluteError = roundToTwo(
    Math.abs(prediction.predictedMultiplier - actualMultiplier)
  );
  const relativeError = absoluteError / actualMultiplier;

  return {
    ...prediction,
    actualMultiplier,
    absoluteError,
    accuracyPercent: roundToTwo(Math.max(0, 100 * (1 - relativeError))),
    outcome: relativeError <= CORRECT_RELATIVE_ERROR ? "correct" : "incorrect",
    completedAt: new Date(completedAt),
  };
}

function emptyPredictionStats() {
  return {
    total: 0,
    evaluated: 0,
    correct: 0,
    incorrect: 0,
    averageAccuracyPercent: null,
  };
}

function statsFromAggregation(rows) {
  if (!rows.length) return emptyPredictionStats();
  const row = rows[0];
  const evaluated = Number(row.evaluated) || 0;
  return {
    total: Number(row.total) || 0,
    evaluated,
    correct: Number(row.correct) || 0,
    incorrect: Number(row.incorrect) || 0,
    averageAccuracyPercent: evaluated
      ? roundToTwo(Number(row.accuracyTotal || 0) / evaluated)
      : null,
  };
}

function statsFromRecords(records) {
  const evaluatedRecords = records.filter((record) => (
    record.outcome === "correct" || record.outcome === "incorrect"
  ));
  const accuracyTotal = evaluatedRecords.reduce(
    (total, record) => total + record.accuracyPercent,
    0
  );
  return {
    total: records.length,
    evaluated: evaluatedRecords.length,
    correct: evaluatedRecords.filter((record) => record.outcome === "correct").length,
    incorrect: evaluatedRecords.filter((record) => record.outcome === "incorrect").length,
    averageAccuracyPercent: evaluatedRecords.length
      ? roundToTwo(accuracyTotal / evaluatedRecords.length)
      : null,
  };
}

async function loadPredictionHistory(collection) {
  const [records, aggregateRows] = await Promise.all([
    collection.find({}).sort({ roundId: -1 }).limit(PREDICTION_HISTORY_LIMIT).toArray(),
    collection.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          evaluated: {
            $sum: {
              $cond: [
                { $in: ["$outcome", ["correct", "incorrect"]] },
                1,
                0,
              ],
            },
          },
          correct: { $sum: { $cond: [{ $eq: ["$outcome", "correct"] }, 1, 0] } },
          incorrect: { $sum: { $cond: [{ $eq: ["$outcome", "incorrect"] }, 1, 0] } },
          accuracyTotal: {
            $sum: {
              $cond: [
                { $in: ["$outcome", ["correct", "incorrect"]] },
                { $ifNull: ["$accuracyPercent", 0] },
                0,
              ],
            },
          },
        },
      },
    ]).toArray(),
  ]);

  return {
    records,
    stats: statsFromAggregation(aggregateRows),
  };
}

async function persistPrediction(collection, prediction) {
  await collection.updateOne(
    { roundId: prediction.roundId },
    { $setOnInsert: prediction },
    { upsert: true }
  );
  return collection.findOne({ roundId: prediction.roundId });
}

async function persistPredictionResult(collection, roundId, actualMultiplier, completedAt) {
  const existing = await collection.findOne({ roundId });
  if (!existing) return null;
  const completed = completePrediction(existing, actualMultiplier, completedAt);
  if (!completed || completed === existing) return existing;

  const {
    actualMultiplier: actual,
    absoluteError,
    accuracyPercent,
    outcome,
    completedAt: completedDate,
  } = completed;
  await collection.updateOne(
    { roundId, outcome: "pending" },
    {
      $set: {
        actualMultiplier: actual,
        absoluteError,
        accuracyPercent,
        outcome,
        completedAt: completedDate,
      },
    }
  );
  return collection.findOne({ roundId });
}

module.exports = {
  PREDICTION_HISTORY_LIMIT,
  completePrediction,
  createPrediction,
  emptyPredictionStats,
  loadPredictionHistory,
  persistPrediction,
  persistPredictionResult,
  statsFromRecords,
};
