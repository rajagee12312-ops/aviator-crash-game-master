const PERSONAL_BET_HISTORY_LIMIT = 100;

function toPersonalBetRecord(wager) {
  const resolved = wager.resolved === true;
  const cashouted = wager.cashouted === true;
  const result = wager.result
    || (!resolved ? "PENDING" : cashouted ? "CASHED OUT" : "CRASHED");
  return {
    _id: wager.id || wager._id,
    name: wager.name,
    betAmount: wager.betAmount,
    cashoutAt: wager.cashOut || 0,
    cashouted,
    createdAt: wager.createdAt,
    flyAway: wager.target,
    flyDetailID: wager.roundId,
    roundId: wager.roundId,
    profit: wager.profit,
    result,
    resolved,
  };
}

async function persistBetRecord(collection, wager) {
  const { _id, ...record } = wager;
  await collection.updateOne(
    { _id: wager.id || _id },
    { $set: { ...record, updatedAt: new Date() } },
    { upsert: true }
  );
}

async function loadPersonalBetHistory(collection, playerId) {
  const records = await collection
    .find({ playerId })
    .sort({ createdAt: -1 })
    .limit(PERSONAL_BET_HISTORY_LIMIT)
    .toArray();
  return records.map((record) => toPersonalBetRecord({
    ...record,
    id: record._id,
  }));
}

async function loadUnresolvedBetRecords(collection) {
  return collection.find({ resolved: { $ne: true } }).toArray();
}

module.exports = {
  PERSONAL_BET_HISTORY_LIMIT,
  loadPersonalBetHistory,
  loadUnresolvedBetRecords,
  persistBetRecord,
  toPersonalBetRecord,
};
