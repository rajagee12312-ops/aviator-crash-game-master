const HISTORY_LIMIT = 20;

async function loadGameHistory(collection) {
  const rounds = await collection
    .find({})
    .sort({ roundId: -1 })
    .limit(HISTORY_LIMIT)
    .toArray();
  const completedRounds = rounds.filter((round) => (
    Number.isInteger(round.roundId)
    && typeof round.multiplier === "number"
    && Number.isFinite(round.multiplier)
    && round.multiplier >= 1
  ));

  return {
    history: completedRounds.map((round) => round.multiplier),
    completedRounds: completedRounds.map((round) => ({
      roundId: round.roundId,
      multiplier: Number.isFinite(round.crashPoint) ? round.crashPoint : round.multiplier,
      crashPoint: Number.isFinite(round.crashPoint) ? round.crashPoint : round.multiplier,
      completedAt: round.completedAt instanceof Date
        ? round.completedAt.toISOString()
        : typeof round.completedAt === "string" && Number.isFinite(Date.parse(round.completedAt))
          ? new Date(round.completedAt).toISOString()
          : null,
    })),
    latestRoundId: completedRounds.reduce(
      (latest, round) => Math.max(latest, round.roundId),
      1000
    ),
  };
}

async function persistCompletedRound(collection, roundId, multiplier, completedAt = new Date()) {
  await collection.updateOne(
    { roundId },
    {
      $setOnInsert: {
        roundId,
        multiplier,
        crashPoint: multiplier,
        completedAt: new Date(completedAt),
      },
    },
    { upsert: true }
  );
}

module.exports = {
  loadGameHistory,
  persistCompletedRound,
};
