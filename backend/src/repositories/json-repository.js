const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const {
  buildCounterKey,
  emptyCounter,
  formatUserUsageSummary,
  getPeriodKeys
} = require('./ai-governance-helpers');
const { validateAiRuntimeConfig } = require('../config');

const emptyState = () => ({
  users: [],
  focusSessions: [],
  dailyMissions: [],
  unlockSessions: [],
  disciplineHistory: [],
  streakEvents: [],
  userFeatureEntitlements: [],
  aiUsageCounters: {},
  aiUsageReservations: [],
  aiUsageEvents: [],
  aiCoachCache: []
});

function ensureAiCollections(data) {
  if (!Array.isArray(data.userFeatureEntitlements)) data.userFeatureEntitlements = [];
  if (!data.aiUsageCounters || typeof data.aiUsageCounters !== 'object') data.aiUsageCounters = {};
  if (!Array.isArray(data.aiUsageReservations)) data.aiUsageReservations = [];
  if (!Array.isArray(data.aiUsageEvents)) data.aiUsageEvents = [];
  if (!Array.isArray(data.aiCoachCache)) data.aiCoachCache = [];
  return data;
}

class JsonRepository {
  constructor(filePath, { seedFilePath = null } = {}) {
    this.filePath = filePath;
    this.seedFilePath = seedFilePath;
  }

  async init() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      if (
        this.seedFilePath &&
        path.resolve(this.seedFilePath) !== path.resolve(this.filePath) &&
        fs.existsSync(this.seedFilePath)
      ) {
        fs.copyFileSync(this.seedFilePath, this.filePath);
      } else {
        fs.writeFileSync(this.filePath, JSON.stringify(emptyState(), null, 2));
      }
    }
  }

  async health() {
    return { provider: 'json' };
  }

  read() {
    return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
  }

  write(data) {
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2));
    return data;
  }

  update(updater) {
    const data = this.read();
    const next = updater(data) || data;
    this.write(next);
    return next;
  }

  async getUserById(id) {
    return this.read().users.find((entry) => entry.id === id) || null;
  }

  async upsertUser(user) {
    const now = new Date().toISOString();
    let savedUser = null;

    this.update((data) => {
      const index = data.users.findIndex((entry) => entry.id === user.id);
      const value = {
        xp: 0,
        level: 1,
        disciplineScore: 0,
        currentStreak: 0,
        bestStreak: 0,
        lastActivityDate: null,
        createdAt: now,
        updatedAt: now,
        ...user,
        updatedAt: now
      };

      if (index >= 0) {
        data.users[index] = { ...data.users[index], ...value };
        savedUser = data.users[index];
      } else {
        data.users.push(value);
        savedUser = value;
      }

      return data;
    });

    return savedUser;
  }

  async getFocusSessionById(id) {
    return this.read().focusSessions.find((entry) => entry.id === id) || null;
  }

  async createFocusSession(payload) {
    return this.insert('focusSessions', payload);
  }

  async updateFocusSession(id, patch) {
    return this.patch('focusSessions', id, patch);
  }

  async updateFocusSessionForUser(id, userId, patch) {
    return this.patchForUser('focusSessions', id, userId, patch);
  }

  async finalizeFocusSession({ sessionId, userId, stoppedAt, distractionCount, computeRewards }) {
    let outcome = null;

    this.update((data) => {
      const sessionIndex = data.focusSessions.findIndex((entry) => entry.id === sessionId);
      if (sessionIndex === -1) {
        outcome = { status: 'not_found' };
        return data;
      }

      const existingSession = data.focusSessions[sessionIndex];
      if (existingSession.userId !== userId) {
        outcome = { status: 'forbidden' };
        return data;
      }

      if (existingSession.endTime !== null && existingSession.endTime !== undefined) {
        outcome = { status: 'already_finalized', session: existingSession };
        return data;
      }

      const userIndex = data.users.findIndex((entry) => entry.id === userId);
      if (userIndex === -1) {
        outcome = { status: 'user_not_found' };
        return data;
      }

      const existingUser = data.users[userIndex];
      const rewards = computeRewards({ session: existingSession, user: existingUser });
      const now = new Date().toISOString();

      const updatedSession = {
        ...existingSession,
        endTime: stoppedAt,
        completed: rewards.completed,
        distractionCount,
        updatedAt: now
      };
      data.focusSessions[sessionIndex] = updatedSession;

      const nextUser = {
        ...existingUser,
        disciplineScore: Math.max(0, (existingUser.disciplineScore || 0) + rewards.disciplineDelta),
        xp: (existingUser.xp || 0) + rewards.xpAward,
        level: rewards.nextLevel,
        currentStreak: rewards.streak.currentStreak,
        bestStreak: rewards.streak.bestStreak,
        lastActivityDate: stoppedAt.slice(0, 10),
        updatedAt: now
      };
      data.users[userIndex] = nextUser;

      data.disciplineHistory.push({
        id: randomUUID(),
        userId: existingUser.id,
        source: 'focus-session',
        sourceId: updatedSession.id,
        delta: rewards.disciplineDelta,
        xpAward: rewards.xpAward,
        totalDisciplineScore: nextUser.disciplineScore,
        totalXp: nextUser.xp,
        createdAt: stoppedAt
      });

      if (rewards.streak.recovered) {
        data.streakEvents.push({
          id: randomUUID(),
          userId: existingUser.id,
          type: 'recovered',
          sessionId: updatedSession.id,
          createdAt: stoppedAt
        });
      }

      outcome = {
        status: 'finalized',
        session: updatedSession,
        user: nextUser,
        disciplineDelta: rewards.disciplineDelta,
        xpAward: rewards.xpAward
      };
      return data;
    });

    return outcome;
  }

  async getMissionById(id) {
    return this.read().dailyMissions.find((entry) => entry.id === id) || null;
  }

  async createMission(payload) {
    return this.insert('dailyMissions', payload);
  }

  async updateMission(id, patch) {
    return this.patch('dailyMissions', id, patch);
  }

  async updateMissionForUser(id, userId, patch) {
    return this.patchForUser('dailyMissions', id, userId, patch);
  }

  async createRecall(payload) {
    const timestamp = payload.timestamp || new Date().toISOString();
    return this.insert('unlockSessions', {
      ...payload,
      timestamp,
      createdAt: payload.createdAt || timestamp
    });
  }

  async createDisciplineHistory(payload) {
    return this.insert('disciplineHistory', payload);
  }

  async createStreakEvent(payload) {
    return this.insert('streakEvents', payload);
  }

  async getDashboard(userId) {
    const state = this.read();
    const user = state.users.find((entry) => entry.id === userId) || null;
    if (!user) {
      return null;
    }

    return {
      user,
      sessions: state.focusSessions.filter((entry) => entry.userId === userId),
      missions: state.dailyMissions.filter((entry) => entry.userId === userId),
      unlocks: state.unlockSessions.filter((entry) => entry.userId === userId),
      disciplineHistory: state.disciplineHistory.filter((entry) => entry.userId === userId)
    };
  }

  async getAnalyticsData(userId) {
    const state = this.read();
    return {
      sessions: state.focusSessions.filter((entry) => entry.userId === userId),
      disciplineHistory: state.disciplineHistory.filter((entry) => entry.userId === userId)
    };
  }

  insert(collectionName, payload) {
    const record = {
      id: payload.id || randomUUID(),
      createdAt: payload.createdAt || new Date().toISOString(),
      ...payload
    };

    this.update((data) => {
      data[collectionName].push(record);
      return data;
    });

    return record;
  }

  patch(collectionName, id, patchData) {
    let updated = null;

    this.update((data) => {
      const index = data[collectionName].findIndex((item) => item.id === id);
      if (index === -1) {
        return data;
      }

      data[collectionName][index] = {
        ...data[collectionName][index],
        ...patchData,
        updatedAt: new Date().toISOString()
      };
      updated = data[collectionName][index];
      return data;
    });

    return updated;
  }

  patchForUser(collectionName, id, userId, patchData) {
    let updated = null;

    this.update((data) => {
      const index = data[collectionName].findIndex((item) => item.id === id && item.userId === userId);
      if (index === -1) {
        return data;
      }

      data[collectionName][index] = {
        ...data[collectionName][index],
        ...patchData,
        updatedAt: new Date().toISOString()
      };
      updated = data[collectionName][index];
      return data;
    });

    return updated;
  }

  async getUserFeatureEntitlement(userId, featureKey, nowIso = new Date().toISOString()) {
    const state = ensureAiCollections(this.read());
    const entry = state.userFeatureEntitlements.find(
      (item) => item.userId === userId && item.featureKey === featureKey
    );
    if (!entry || !entry.enabled) return false;
    if (entry.expiresAt && new Date(entry.expiresAt) <= new Date(nowIso)) {
      return false;
    }
    return true;
  }

  async setUserFeatureEntitlement({ userId, featureKey, enabled, grantedBy = 'system', expiresAt = null }) {
    let saved = null;
    const now = new Date().toISOString();
    this.update((raw) => {
      const data = ensureAiCollections(raw);
      const idx = data.userFeatureEntitlements.findIndex(
        (item) => item.userId === userId && item.featureKey === featureKey
      );
      const record = {
        userId,
        featureKey,
        enabled: Boolean(enabled),
        grantedBy,
        expiresAt,
        createdAt: idx >= 0 ? data.userFeatureEntitlements[idx].createdAt : now,
        updatedAt: now
      };
      if (idx >= 0) {
        data.userFeatureEntitlements[idx] = record;
      } else {
        data.userFeatureEntitlements.push(record);
      }
      saved = record;
      return data;
    });
    return saved;
  }

  async getCachedCoachInsight({ userId, cacheKey, nowIso = new Date().toISOString() }) {
    const state = ensureAiCollections(this.read());
    const found = state.aiCoachCache.find(
      (entry) => entry.cacheKey === cacheKey && entry.userId === userId
    );
    if (!found) return null;
    if (new Date(found.expiresAt) <= new Date(nowIso)) {
      return null;
    }
    return found;
  }

  async setCachedCoachInsight({ cacheKey, userId, fingerprint, model, promptVersion, response, expiresAt }) {
    const now = new Date().toISOString();
    this.update((raw) => {
      const data = ensureAiCollections(raw);
      const idx = data.aiCoachCache.findIndex((entry) => entry.cacheKey === cacheKey);
      const record = {
        cacheKey,
        userId,
        fingerprint,
        model,
        promptVersion,
        response,
        expiresAt,
        createdAt: now
      };
      if (idx >= 0) {
        data.aiCoachCache[idx] = record;
      } else {
        data.aiCoachCache.push(record);
      }
      return data;
    });
  }

  async getAiUsageSummary({ userId, nowIso = new Date().toISOString(), config }) {
    const state = ensureAiCollections(this.read());
    const nowDate = new Date(nowIso);
    const { dayKey, monthKey } = getPeriodKeys(nowDate);
    const userScope = `user:${userId}`;
    const dayCounter = state.aiUsageCounters[buildCounterKey(userScope, 'day', dayKey)];
    const monthCounter = state.aiUsageCounters[buildCounterKey(userScope, 'month', monthKey)];
    const userEvents = state.aiUsageEvents
      .filter((e) => e.userId === userId && e.status === 'settled' && !e.cacheHit)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const entitled =
      config.aiCoachAccessMode === 'authenticated'
        ? true
        : await this.getUserFeatureEntitlement(userId, 'ai_coach', nowIso);

    return formatUserUsageSummary({
      dayCounter,
      monthCounter,
      lastEventAt: userEvents[0]?.createdAt || null,
      entitled,
      config,
      runtimeValidation: validateAiRuntimeConfig(config),
      nowDate
    });
  }

  recoverStaleReservationsInData(data, { userId = null, nowDate }) {
    let recoveredCount = 0;
    const nowIso = nowDate.toISOString();

    for (const res of data.aiUsageReservations) {
      if (res.status !== 'reserved') continue;
      if (userId && res.userId !== userId) continue;
      if (!res.expiresAt || new Date(res.expiresAt) > nowDate) continue;

      const userScope = `user:${res.userId}`;
      const targets = [
        buildCounterKey(userScope, 'minute', res.minuteKey),
        buildCounterKey(userScope, 'day', res.dayKey),
        buildCounterKey(userScope, 'month', res.monthKey),
        buildCounterKey('global', 'day', res.dayKey),
        buildCounterKey('global', 'month', res.monthKey)
      ];

      // Conservative recovery: free concurrency slot, retain reserved tokens/cost as actual usage
      for (const key of targets) {
        const c = data.aiUsageCounters[key];
        if (!c) continue;
        c.reservedRequests = Math.max(0, c.reservedRequests - 1);
        c.reservedTokens = Math.max(0, c.reservedTokens - res.reservedTokens);
        c.reservedCostUsd = Math.max(0, Number((c.reservedCostUsd - res.reservedCostUsd).toFixed(8)));
        c.requestCount += 1;
        c.totalTokens += res.reservedTokens;
        c.estimatedCostUsd = Number((c.estimatedCostUsd + res.reservedCostUsd).toFixed(8));
        c.updatedAt = nowIso;
      }

      res.status = 'expired_ambiguous';
      res.outcomeReason = 'lease_expired_conservative_settlement';
      res.actualTotalTokens = res.reservedTokens;
      res.actualCostUsd = res.reservedCostUsd;
      res.settledAt = nowIso;

      data.aiUsageEvents.push({
        id: randomUUID(),
        userId: res.userId,
        provider: res.provider,
        model: res.model,
        requestType: res.requestType,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: res.reservedTokens,
        estimatedCostUsd: res.reservedCostUsd,
        status: 'expired_ambiguous',
        cacheHit: false,
        latencyMs: 0,
        idempotencyKey: res.idempotencyKey,
        createdAt: nowIso
      });
      recoveredCount += 1;
    }

    return recoveredCount;
  }

  async recoverStaleAiReservations({ userId = null, nowIso = new Date().toISOString() } = {}) {
    let recovered = 0;
    this.update((raw) => {
      const data = ensureAiCollections(raw);
      recovered = this.recoverStaleReservationsInData(data, { userId, nowDate: new Date(nowIso) });
      return data;
    });
    return recovered;
  }

  async reserveAiUsage({
    userId,
    provider,
    model,
    requestType,
    estimatedMaxTokens,
    estimatedMaxCostUsd,
    idempotencyKey = null,
    config,
    nowIso = new Date().toISOString()
  }) {
    let outcome = null;
    const nowDate = new Date(nowIso);
    const { minuteKey, dayKey, monthKey } = getPeriodKeys(nowDate);
    const leaseSeconds = Number.isInteger(config.aiReservationLeaseSeconds) ? config.aiReservationLeaseSeconds : 120;
    const expiresAt = new Date(nowDate.getTime() + leaseSeconds * 1000).toISOString();

    this.update((raw) => {
      const data = ensureAiCollections(raw);
      this.recoverStaleReservationsInData(data, { userId, nowDate });

      if (idempotencyKey) {
        const existingRes = data.aiUsageReservations.find(
          (r) => r.userId === userId && r.idempotencyKey === idempotencyKey
        );
        if (existingRes) {
          outcome = { status: 'duplicate', reservation: existingRes };
          return data;
        }
      }

      if (config.aiCoachAccessMode === 'entitlement') {
        const ent = data.userFeatureEntitlements.find(
          (item) => item.userId === userId && item.featureKey === 'ai_coach'
        );
        const isEntitled = Boolean(ent && ent.enabled && (!ent.expiresAt || new Date(ent.expiresAt) > nowDate));
        if (!isEntitled) {
          outcome = { status: 'entitlement_denied' };
          return data;
        }
      }

      const activeForUser = data.aiUsageReservations.filter(
        (r) => r.userId === userId && r.status === 'reserved' && (!r.expiresAt || new Date(r.expiresAt) > nowDate)
      ).length;
      if (activeForUser >= config.aiMaxConcurrentRequestsPerUser) {
        outcome = { status: 'concurrent_limit' };
        return data;
      }

      const userScope = `user:${userId}`;
      const getC = (scope, pType, pKey) => {
        const k = buildCounterKey(scope, pType, pKey);
        if (!data.aiUsageCounters[k]) {
          data.aiUsageCounters[k] = emptyCounter(scope, pType, pKey);
        }
        return data.aiUsageCounters[k];
      };

      const uMin = getC(userScope, 'minute', minuteKey);
      const uDay = getC(userScope, 'day', dayKey);
      const uMonth = getC(userScope, 'month', monthKey);
      const gDay = getC('global', 'day', dayKey);
      const gMonth = getC('global', 'month', monthKey);

      if (uMin.requestCount + uMin.reservedRequests >= config.aiMaxRequestsPerMinute) {
        outcome = { status: 'rate_limit' };
        return data;
      }
      if (uDay.requestCount + uDay.reservedRequests >= config.aiMaxRequestsPerDay) {
        outcome = { status: 'user_daily_quota_exceeded' };
        return data;
      }
      if (uDay.totalTokens + uDay.reservedTokens + estimatedMaxTokens > config.aiUserDailyTokenLimit) {
        outcome = { status: 'user_daily_token_limit' };
        return data;
      }
      if (uMonth.totalTokens + uMonth.reservedTokens + estimatedMaxTokens > config.aiUserMonthlyTokenLimit) {
        outcome = { status: 'user_monthly_token_limit' };
        return data;
      }
      if (gDay.requestCount + gDay.reservedRequests >= config.aiGlobalDailyRequestLimit) {
        outcome = { status: 'global_quota_exceeded' };
        return data;
      }
      if (gDay.totalTokens + gDay.reservedTokens + estimatedMaxTokens > config.aiGlobalDailyTokenLimit) {
        outcome = { status: 'global_quota_exceeded' };
        return data;
      }
      if (gMonth.totalTokens + gMonth.reservedTokens + estimatedMaxTokens > config.aiGlobalMonthlyTokenLimit) {
        outcome = { status: 'global_quota_exceeded' };
        return data;
      }
      if (
        Number.isFinite(config.aiGlobalDailyBudgetUsd) &&
        gDay.estimatedCostUsd + gDay.reservedCostUsd + estimatedMaxCostUsd > config.aiGlobalDailyBudgetUsd
      ) {
        outcome = { status: 'global_budget_exceeded' };
        return data;
      }

      for (const c of [uMin, uDay, uMonth, gDay, gMonth]) {
        c.reservedRequests += 1;
        c.reservedTokens += estimatedMaxTokens;
        c.reservedCostUsd = Number((c.reservedCostUsd + estimatedMaxCostUsd).toFixed(8));
        c.updatedAt = nowIso;
      }

      const reservation = {
        id: randomUUID(),
        userId,
        idempotencyKey,
        provider,
        model,
        requestType,
        status: 'reserved',
        outcomeReason: null,
        expiresAt,
        reservedTokens: estimatedMaxTokens,
        reservedCostUsd: estimatedMaxCostUsd,
        actualInputTokens: 0,
        actualOutputTokens: 0,
        actualTotalTokens: 0,
        actualCostUsd: 0,
        response: null,
        minuteKey,
        dayKey,
        monthKey,
        createdAt: nowIso,
        settledAt: null
      };
      data.aiUsageReservations.push(reservation);
      outcome = { status: 'reserved', reservation };
      return data;
    });

    return outcome;
  }

  async settleAiUsageReservation({
    reservationId,
    userId,
    status,
    outcomeReason = null,
    actualInputTokens = 0,
    actualOutputTokens = 0,
    actualTotalTokens = 0,
    actualCostUsd = 0,
    latencyMs = 0,
    cacheHit = false,
    response = null
  }) {
    let settled = null;
    const nowIso = new Date().toISOString();

    this.update((raw) => {
      const data = ensureAiCollections(raw);
      const idx = data.aiUsageReservations.findIndex(
        (r) => r.id === reservationId && r.userId === userId
      );
      if (idx === -1) return data;

      const res = data.aiUsageReservations[idx];
      if (res.status !== 'reserved') {
        settled = res;
        return data;
      }

      const userScope = `user:${userId}`;
      const targets = [
        buildCounterKey(userScope, 'minute', res.minuteKey),
        buildCounterKey(userScope, 'day', res.dayKey),
        buildCounterKey(userScope, 'month', res.monthKey),
        buildCounterKey('global', 'day', res.dayKey),
        buildCounterKey('global', 'month', res.monthKey)
      ];

      for (const key of targets) {
        const c = data.aiUsageCounters[key];
        if (!c) continue;
        c.reservedRequests = Math.max(0, c.reservedRequests - 1);
        c.reservedTokens = Math.max(0, c.reservedTokens - res.reservedTokens);
        c.reservedCostUsd = Math.max(0, Number((c.reservedCostUsd - res.reservedCostUsd).toFixed(8)));
        c.requestCount += 1;
        c.inputTokens += actualInputTokens;
        c.outputTokens += actualOutputTokens;
        c.totalTokens += actualTotalTokens;
        c.estimatedCostUsd = Number((c.estimatedCostUsd + actualCostUsd).toFixed(8));
        c.updatedAt = nowIso;
      }

      res.status = status;
      res.outcomeReason = outcomeReason;
      res.actualInputTokens = actualInputTokens;
      res.actualOutputTokens = actualOutputTokens;
      res.actualTotalTokens = actualTotalTokens;
      res.actualCostUsd = actualCostUsd;
      res.response = response;
      res.settledAt = nowIso;

      data.aiUsageEvents.push({
        id: randomUUID(),
        userId,
        provider: res.provider,
        model: res.model,
        requestType: res.requestType,
        inputTokens: actualInputTokens,
        outputTokens: actualOutputTokens,
        totalTokens: actualTotalTokens,
        estimatedCostUsd: actualCostUsd,
        status,
        cacheHit: Boolean(cacheHit),
        latencyMs: Math.max(0, Math.round(latencyMs)),
        idempotencyKey: res.idempotencyKey,
        createdAt: nowIso
      });

      settled = res;
      return data;
    });

    return settled;
  }
}

module.exports = {
  JsonRepository
};
