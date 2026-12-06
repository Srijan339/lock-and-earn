const {
  getUtcDayKey,
  getUtcMonthKey,
  getUtcMinuteKey,
  getNextUtcDailyResetIso,
  getNextUtcMonthlyResetIso
} = require('../services/ai-pricing');

function buildCounterKey(scope, periodType, periodKey) {
  return `${scope}|${periodType}|${periodKey}`;
}

function emptyCounter(scope, periodType, periodKey) {
  return {
    scope,
    periodType,
    periodKey,
    requestCount: 0,
    reservedRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reservedTokens: 0,
    estimatedCostUsd: 0,
    reservedCostUsd: 0,
    updatedAt: new Date().toISOString()
  };
}

function formatUserUsageSummary({ dayCounter, monthCounter, lastEventAt, entitled, config, runtimeValidation, nowDate }) {
  const dailyUsedRequests = (dayCounter?.requestCount || 0) + (dayCounter?.reservedRequests || 0);
  const dailyUsedTokens = (dayCounter?.totalTokens || 0) + (dayCounter?.reservedTokens || 0);
  const monthlyUsedTokens = (monthCounter?.totalTokens || 0) + (monthCounter?.reservedTokens || 0);

  return {
    aiEnabled: Boolean(config.aiCoachEnabled && runtimeValidation.ready),
    availabilityReason: runtimeValidation.reason,
    accessMode: config.aiCoachAccessMode,
    entitled: Boolean(entitled),
    model: config.aiCoachModel,
    dailyRequestsUsed: dailyUsedRequests,
    dailyRequestsLimit: config.aiMaxRequestsPerDay,
    dailyRequestsRemaining: Math.max(0, config.aiMaxRequestsPerDay - dailyUsedRequests),
    dailyTokensUsed: dailyUsedTokens,
    dailyTokensLimit: config.aiUserDailyTokenLimit,
    dailyTokensRemaining: Math.max(0, config.aiUserDailyTokenLimit - dailyUsedTokens),
    monthlyTokensUsed: monthlyUsedTokens,
    monthlyTokensLimit: config.aiUserMonthlyTokenLimit,
    monthlyTokensRemaining: Math.max(0, config.aiUserMonthlyTokenLimit - monthlyUsedTokens),
    dailyResetAt: getNextUtcDailyResetIso(nowDate),
    monthlyResetAt: getNextUtcMonthlyResetIso(nowDate),
    lastGeneratedAt: lastEventAt || null
  };
}

function getPeriodKeys(nowDate) {
  return {
    minuteKey: getUtcMinuteKey(nowDate),
    dayKey: getUtcDayKey(nowDate),
    monthKey: getUtcMonthKey(nowDate)
  };
}

module.exports = {
  buildCounterKey,
  emptyCounter,
  formatUserUsageSummary,
  getPeriodKeys
};
