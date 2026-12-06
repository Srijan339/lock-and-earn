function estimateTokens(text) {
  const raw = String(text || '');
  if (!raw) return 0;

  // Conservative upper-bound estimator:
  // - ASCII characters: ~3 chars/token + 25% safety margin
  // - Non-ASCII / Unicode / emoji codepoints: ~2 tokens per codepoint
  let asciiCount = 0;
  let nonAsciiCodepoints = 0;
  for (const ch of raw) {
    if (ch.codePointAt(0) <= 0x7f) {
      asciiCount += 1;
    } else {
      nonAsciiCodepoints += 1;
    }
  }

  const baseEstimate = Math.ceil(asciiCount / 3) + nonAsciiCodepoints * 2;
  return Math.ceil(baseEstimate * 1.25);
}

function calculateEstimatedCostUsd({ inputTokens, outputTokens, inputPricePer1M, outputPricePer1M }) {
  const safeIn = Math.max(0, Number(inputTokens) || 0);
  const safeOut = Math.max(0, Number(outputTokens) || 0);
  const inPrice = Number.isFinite(inputPricePer1M) && inputPricePer1M > 0 ? inputPricePer1M : 0;
  const outPrice = Number.isFinite(outputPricePer1M) && outputPricePer1M > 0 ? outputPricePer1M : 0;

  return Number((((safeIn * inPrice) + (safeOut * outPrice)) / 1_000_000).toFixed(8));
}

function getUtcDayKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().slice(0, 10);
}

function getUtcMonthKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().slice(0, 7);
}

function getUtcMinuteKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().slice(0, 16);
}

function getNextUtcDailyResetIso(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0)).toISOString();
}

function getNextUtcMonthlyResetIso(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0)).toISOString();
}

module.exports = {
  estimateTokens,
  calculateEstimatedCostUsd,
  getUtcDayKey,
  getUtcMonthKey,
  getUtcMinuteKey,
  getNextUtcDailyResetIso,
  getNextUtcMonthlyResetIso
};
