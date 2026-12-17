(function () {
  "use strict";

  var elements = {
    connection: document.getElementById("signal-online"),
    status: document.getElementById("signal-status"),
    point: document.getElementById("signal-multiplier"),
    round: document.getElementById("signal-round"),
    date: document.getElementById("signal-date"),
    time: document.getElementById("signal-time"),
    mode: document.getElementById("round-mode"),
    phase: document.getElementById("round-phase"),
    roundIdValue: document.getElementById("round-id-value"),
    scanBtn: document.getElementById("scan-btn"),
    scanText: document.getElementById("scan-btn").querySelector(".scan-text"),
    records: document.getElementById("signal-records"),
    historyEmpty: document.getElementById("history-empty")
  };
  var prediction = null;
  var predictionHistory = [];
  var predictionStats = null;
  var gamePhase = "";
  var gameRoundId = null;
  var sourceConnected = false;
  var predictionHistoryPersistent = false;
  var connectionFailed = false;
  var refreshInProgress = false;
  var demoMode = false;
  var refreshTimer = null;

  function getApiUrl() {
    if (window.location.hostname === "localhost" && window.location.port === "3000") {
      return "http://localhost:5000/api/prediction/history";
    }
    return "/api/prediction/history";
  }

  function pad(n) { return n < 10 ? "0" + n : n; }

  function updateDateTime() {
    var now = new Date();
    var dateStr = pad(now.getDate()) + "/" + pad(now.getMonth() + 1) + "/" + now.getFullYear();
    var timeStr = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
    if (elements.date) elements.date.textContent = dateStr;
    if (elements.time) elements.time.textContent = timeStr;
  }

  function formatMultiplier(value) {
    return typeof value === "number" && Number.isFinite(value)
      ? value.toFixed(2) + "x"
      : "—";
  }

  function setOnlineStatus(connected) {
    sourceConnected = connected;
    if (!elements.connection) return;
    if (connected) {
      elements.connection.textContent = "ONLINE";
      elements.connection.className = "meta-value online";
    } else {
      elements.connection.textContent = "OFFLINE";
      elements.connection.className = "meta-value offline";
    }
  }

  function pinPrediction(candidate) {
    if (!candidate) {
      prediction = null;
      return;
    }
    if (
      prediction
      && prediction.roundId === candidate.roundId
      && prediction.predictedMultiplier !== candidate.predictedMultiplier
    ) {
      candidate = Object.assign({}, candidate, {
        predictedMultiplier: prediction.predictedMultiplier,
        lowMultiplier: prediction.lowMultiplier,
        highMultiplier: prediction.highMultiplier,
        sampleSize: prediction.sampleSize,
        confidence: prediction.confidence,
        predictedAt: prediction.predictedAt
      });
    } else if (prediction && candidate.roundId < prediction.roundId) {
      return;
    }
    prediction = candidate;
  }

  function renderStatus() {
    if (!elements.status) return;
    if (!prediction) {
      elements.status.textContent = connectionFailed ? "OFFLINE" : sourceConnected ? "SCANNING" : "CONNECTING";
      elements.status.className = "signal-status";
      return;
    }
    var statusBase = prediction.outcome === "pending"
      ? gamePhase === "FLYING" && prediction.roundId === gameRoundId
        ? "FIXED FOR THIS ROUND"
        : "READY FOR NEXT ROUND"
      : prediction.outcome.toUpperCase();
    var statusText = statusBase;
    elements.status.textContent = statusText;
    elements.status.className = "signal-status" + (demoMode ? " demo-mode" : "");
  }

  function renderPrediction() {
    if (!prediction) {
      if (elements.point) elements.point.textContent = "—";
      if (elements.round) elements.round.textContent = "—";
      if (elements.roundIdValue) elements.roundIdValue.textContent = "—";
      if (elements.phase) elements.phase.textContent = "—";
      if (elements.mode) elements.mode.textContent = "—";
      return;
    }
    if (elements.point) elements.point.textContent = formatMultiplier(prediction.predictedMultiplier);
    if (elements.round) elements.round.textContent = "#" + prediction.roundId;
    if (elements.roundIdValue) elements.roundIdValue.textContent = prediction.roundId;
    if (elements.phase) elements.phase.textContent = gamePhase || "—";
    if (elements.mode) elements.mode.textContent = demoMode ? "DEMO" : "LIVE";
    if (elements.mode) elements.mode.className = demoMode ? "round-value demo" : "round-value";
  }

  function render() {
    setOnlineStatus(sourceConnected);
    renderStatus();
    renderPrediction();

    if (!prediction) {
      renderHistory();
      return;
    }

    renderHistory();
  }

  function renderHistory() {
    if (!elements.records || !elements.historyEmpty) return;
    var records = predictionHistory.slice(0, 20);
    elements.records.replaceChildren();
    records.forEach(function (record) {
      var row = document.createElement("tr");
      var signalClass = record.outcome === "correct" ? "correct" : record.outcome === "incorrect" ? "incorrect" : "pending";
      var values = [
        "#" + record.roundId,
        formatMultiplier(record.predictedMultiplier),
        record.actualMultiplier === null ? "—" : formatMultiplier(record.actualMultiplier),
        record.outcome.toUpperCase()
      ];
      values.forEach(function (value, index) {
        var cell = document.createElement("td");
        cell.textContent = value;
        if (index === values.length - 1) {
          cell.className = "history-result " + signalClass;
        }
        row.appendChild(cell);
      });
      elements.records.appendChild(row);
    });
    elements.historyEmpty.hidden = records.length > 0;
  }

  async function refresh() {
    if (refreshInProgress) return;
    refreshInProgress = true;
    if (elements.scanBtn) elements.scanBtn.disabled = true;
    if (elements.scanText) elements.scanText.textContent = "SCANNING…";
    try {
      var response = await fetch(getApiUrl(), { cache: "no-store" });
      if (!response.ok) throw new Error("History endpoint returned " + response.status);

      var data = await response.json();
      if (
        !Array.isArray(data.history)
        || !Number.isInteger(data.roundId)
        || typeof data.phase !== "string"
        || !Array.isArray(data.predictionRecords)
        || !data.predictionStats
      ) {
        throw new Error("History endpoint returned an invalid response");
      }

      predictionHistory = data.predictionRecords;
      predictionStats = data.predictionStats;
      gamePhase = data.phase;
      gameRoundId = data.roundId;
      predictionHistoryPersistent = data.predictionHistoryPersistent === true;
      demoMode = data.demoMode === true;
      pinPrediction(data.prediction);
      connectionFailed = false;
      sourceConnected = true;
      render();
    } catch (error) {
      connectionFailed = true;
      sourceConnected = false;
      render();
      console.error("Prediction history request failed:", error);
    } finally {
      refreshInProgress = false;
      if (elements.scanBtn) elements.scanBtn.disabled = false;
      if (elements.scanText) elements.scanText.textContent = "RUN SCAN";
    }
  }

  refresh();
  updateDateTime();
  setInterval(updateDateTime, 1000);
  setInterval(refresh, 2000);

  if (elements.scanBtn) {
    elements.scanBtn.addEventListener("click", function () {
      refresh();
    });
  }
}());
