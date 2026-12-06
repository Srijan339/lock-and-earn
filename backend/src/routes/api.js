const express = require('express');
const { calculateDisciplineDelta, calculateLevel, calculateStreakUpdate, calculateXpAward } = require('../logic/scoring');
const { buildAnalyticsSnapshot, isValidTimeZone } = require('../logic/analytics');
const { createCoachService } = require('../services/coach-service');
const { createAuthMiddleware, createFirebaseTokenVerifier } = require('../auth/firebase-admin');

const ALLOWED_MISSION_PATCH_FIELDS = ['completed', 'missionText', 'priority', 'targetDate'];
const ALLOWED_MISSION_PRIORITIES = new Set(['low', 'medium', 'high']);
const ALLOWED_SESSION_MODES = new Set(['focus', '25', '60']);
const MAX_MISSION_TEXT_LENGTH = 200;

function countWords(text) {
  if (typeof text !== 'string') return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isValidIsoDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function validateMissionCreate(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'Request body is required' };
  }

  if (typeof body.missionText !== 'string') {
    return { error: 'missionText must be a non-empty string' };
  }
  const trimmedText = body.missionText.trim();
  if (!trimmedText) {
    return { error: 'missionText cannot be empty' };
  }
  if (trimmedText.length > MAX_MISSION_TEXT_LENGTH) {
    return { error: `missionText must be at most ${MAX_MISSION_TEXT_LENGTH} characters` };
  }

  const priority = body.priority === undefined ? 'medium' : body.priority;
  if (typeof priority !== 'string' || !ALLOWED_MISSION_PRIORITIES.has(priority)) {
    return { error: 'priority must be one of: low, medium, high' };
  }

  const targetDate = body.targetDate === undefined ? new Date().toISOString().slice(0, 10) : body.targetDate;
  if (!isValidIsoDateOnly(targetDate)) {
    return { error: 'targetDate must be a valid YYYY-MM-DD date' };
  }

  return {
    value: {
      missionText: trimmedText,
      priority,
      targetDate
    }
  };
}

function buildSafeMissionPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be an object' };
  }

  const safe = {};
  for (const key of ALLOWED_MISSION_PATCH_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, key) || body[key] === undefined) {
      continue;
    }

    if (key === 'completed') {
      if (typeof body.completed !== 'boolean') {
        return { error: 'completed must be a boolean' };
      }
      safe.completed = body.completed;
    } else if (key === 'missionText') {
      if (typeof body.missionText !== 'string' || !body.missionText.trim()) {
        return { error: 'missionText must be a non-empty string' };
      }
      const trimmed = body.missionText.trim();
      if (trimmed.length > MAX_MISSION_TEXT_LENGTH) {
        return { error: `missionText must be at most ${MAX_MISSION_TEXT_LENGTH} characters` };
      }
      safe.missionText = trimmed;
    } else if (key === 'priority') {
      if (typeof body.priority !== 'string' || !ALLOWED_MISSION_PRIORITIES.has(body.priority)) {
        return { error: 'priority must be one of: low, medium, high' };
      }
      safe.priority = body.priority;
    } else if (key === 'targetDate') {
      if (!isValidIsoDateOnly(body.targetDate)) {
        return { error: 'targetDate must be a valid YYYY-MM-DD date' };
      }
      safe.targetDate = body.targetDate;
    }
  }

  if (Object.keys(safe).length === 0) {
    return { error: 'No valid updatable mission fields provided' };
  }

  return { value: safe };
}

function createInMemoryWindowLimiter({ windowMs, maxRequests }) {
  const hits = new Map();
  return function checkLimit(key) {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= maxRequests) {
      return false;
    }
    entry.count += 1;
    return true;
  };
}

function createApiRouter({ repository, config, verifyIdToken, openAiClient }) {
  const router = express.Router();
  const coachService = createCoachService(config, { openAiClient });
  const verifier = verifyIdToken || createFirebaseTokenVerifier(config);
  const requireAuth = createAuthMiddleware(verifier);
  const aiIpLimiter = createInMemoryWindowLimiter({ windowMs: 60_000, maxRequests: 30 });
  const aiCacheUidLimiter = createInMemoryWindowLimiter({ windowMs: 60_000, maxRequests: 20 });

  router.get('/health', async (_req, res) => {
    const storage = await repository.health();
    res.json({
      status: 'ok',
      env: config.appEnv,
      aiConfigured: Boolean(config.openAiApiKey),
      storage
    });
  });

  router.use(requireAuth);

  router.post('/users/upsert', async (req, res) => {
    const authUid = req.auth.uid;
    const { id, email, displayName, photoUrl } = req.body || {};
    if (id && id !== authUid) {
      return res.status(403).json({ error: 'Forbidden: cannot modify another user profile' });
    }

    const effectiveEmail = req.auth.email || email;
    if (!effectiveEmail) {
      return res.status(400).json({ error: 'email is required' });
    }

    const existing = await repository.getUserById(authUid);
    const user = await repository.upsertUser({
      ...existing,
      id: authUid,
      email: effectiveEmail,
      displayName,
      photoUrl
    });
    return res.status(201).json({ user });
  });

  router.get('/users/:userId/dashboard', async (req, res) => {
    if (req.params.userId !== req.auth.uid) {
      return res.status(403).json({ error: 'Forbidden: cannot access another user dashboard' });
    }

    const rawTz = req.query.tz;
    if (rawTz !== undefined && !isValidTimeZone(String(rawTz))) {
      return res.status(400).json({ error: 'Invalid IANA timezone parameter' });
    }
    const timeZone = rawTz ? String(rawTz) : 'UTC';

    const dashboard = await repository.getDashboard(req.auth.uid);
    if (!dashboard) {
      return res.status(404).json({ error: 'user not found' });
    }

    return res.json({
      user: dashboard.user,
      analytics: buildAnalyticsSnapshot({
        sessions: dashboard.sessions,
        disciplineHistory: dashboard.disciplineHistory,
        timeZone
      }),
      missions: dashboard.missions.slice(-10),
      recentUnlocks: dashboard.unlocks.slice(-10).reverse(),
      recentSessions: dashboard.sessions.slice(0, 20),
      disciplineHistory: dashboard.disciplineHistory.slice(0, 30)
    });
  });

  router.post('/focus-sessions/start', async (req, res) => {
    const authUid = req.auth.uid;
    const { userId, durationMinutes, mode = 'focus', taskId = null } = req.body || {};
    if (userId && userId !== authUid) {
      return res.status(403).json({ error: 'Forbidden: cannot start a session for another user' });
    }

    if (typeof durationMinutes !== 'number' || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 180) {
      return res.status(400).json({ error: 'durationMinutes must be an integer between 1 and 180' });
    }

    if (typeof mode !== 'string' || !ALLOWED_SESSION_MODES.has(mode)) {
      return res.status(400).json({ error: 'mode must be one of: focus, 25, 60' });
    }

    const session = await repository.createFocusSession({
      userId: authUid,
      mode,
      taskId,
      durationMinutes,
      startTime: new Date().toISOString(),
      endTime: null,
      completed: false,
      distractionCount: 0
    });

    return res.status(201).json({ session });
  });

  router.post('/focus-sessions/:sessionId/stop', async (req, res) => {
    const authUid = req.auth.uid;
    const { distractionCount = 0, timeZone: bodyTimeZone } = req.body || {};

    if (typeof distractionCount !== 'number' || !Number.isInteger(distractionCount) || distractionCount < 0 || distractionCount > 1000) {
      return res.status(400).json({ error: 'distractionCount must be a non-negative integer' });
    }

    const rawTz = bodyTimeZone !== undefined ? bodyTimeZone : req.query.tz;
    if (rawTz !== undefined && !isValidTimeZone(String(rawTz))) {
      return res.status(400).json({ error: 'Invalid IANA timezone parameter' });
    }
    const timeZone = rawTz ? String(rawTz) : 'UTC';

    // Never trust client-supplied stoppedAt, completed, or recallWordCount.
    const serverStoppedAt = new Date();
    const stoppedAtIso = serverStoppedAt.toISOString();

    const result = await repository.finalizeFocusSession({
      sessionId: req.params.sessionId,
      userId: authUid,
      stoppedAt: stoppedAtIso,
      distractionCount,
      computeRewards: ({ session, user }) => {
        const startMs = new Date(session.startTime).getTime();
        const elapsedMs = Number.isFinite(startMs) ? Math.max(0, serverStoppedAt.getTime() - startMs) : 0;
        const requiredMs = Number(session.durationMinutes) * 60 * 1000;
        const serverCompleted = Number.isFinite(startMs) && elapsedMs >= requiredMs;

        // Recall bonuses require verified session-linked recall records; disabled until linked.
        const verifiedRecallWordCount = 0;

        const disciplineDelta = calculateDisciplineDelta({
          durationMinutes: session.durationMinutes,
          recallWordCount: verifiedRecallWordCount,
          completed: serverCompleted,
          distractionCount,
          sessionStartedAt: session.startTime,
          timeZone
        });

        const xpAward = calculateXpAward({
          durationMinutes: session.durationMinutes,
          recallWordCount: verifiedRecallWordCount,
          completed: serverCompleted
        });

        const streak = calculateStreakUpdate({
          currentStreak: user.currentStreak || 0,
          bestStreak: user.bestStreak || 0,
          lastActivityDate: user.lastActivityDate,
          activityDate: stoppedAtIso
        });

        const nextXp = (user.xp || 0) + xpAward;

        return {
          completed: serverCompleted,
          disciplineDelta,
          xpAward,
          nextLevel: calculateLevel(nextXp),
          streak
        };
      }
    });

    if (result.status === 'not_found') {
      return res.status(404).json({ error: 'session not found' });
    }
    if (result.status === 'forbidden') {
      return res.status(403).json({ error: 'Forbidden: cannot modify another user session' });
    }
    if (result.status === 'already_finalized') {
      return res.status(409).json({ error: 'Focus session is already finalized' });
    }
    if (result.status === 'user_not_found') {
      return res.status(404).json({ error: 'session user not found' });
    }

    return res.json({
      session: result.session,
      user: result.user,
      disciplineDelta: result.disciplineDelta,
      xpAward: result.xpAward
    });
  });

  router.post('/missions', async (req, res) => {
    const authUid = req.auth.uid;
    const { userId } = req.body || {};
    if (userId && userId !== authUid) {
      return res.status(403).json({ error: 'Forbidden: cannot create a mission for another user' });
    }

    const validated = validateMissionCreate(req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const mission = await repository.createMission({
      userId: authUid,
      missionText: validated.value.missionText,
      priority: validated.value.priority,
      targetDate: validated.value.targetDate,
      completed: false
    });

    return res.status(201).json({ mission });
  });

  router.patch('/missions/:missionId', async (req, res) => {
    const authUid = req.auth.uid;
    const existing = await repository.getMissionById(req.params.missionId);
    if (!existing) {
      return res.status(404).json({ error: 'mission not found' });
    }
    if (existing.userId !== authUid) {
      return res.status(403).json({ error: 'Forbidden: cannot modify another user mission' });
    }

    const safePatch = buildSafeMissionPatch(req.body);
    if (safePatch.error) {
      return res.status(400).json({ error: safePatch.error });
    }

    const mission = await repository.updateMissionForUser(req.params.missionId, authUid, safePatch.value);
    if (!mission) {
      return res.status(404).json({ error: 'mission not found' });
    }

    return res.json({ mission });
  });

  router.post('/active-recall', async (req, res) => {
    const authUid = req.auth.uid;
    const { userId, taskDescription = '', recallText, timeSpentSeconds = 0 } = req.body || {};
    if (userId && userId !== authUid) {
      return res.status(403).json({ error: 'Forbidden: cannot submit recall for another user' });
    }
    if (typeof recallText !== 'string' || !recallText.trim()) {
      return res.status(400).json({ error: 'recallText is required' });
    }

    const computedWordCount = countWords(recallText);
    const success = computedWordCount >= 100;
    const user = await repository.getUserById(authUid);
    if (!user) {
      return res.status(404).json({ error: 'user not found' });
    }

    const qualityBand = computedWordCount >= 180 ? 'strong' : computedWordCount >= 100 ? 'pass' : 'weak';
    const session = await repository.createRecall({
      userId: authUid,
      taskDescription,
      recallText,
      wordCount: computedWordCount,
      timeSpentSeconds: Number(timeSpentSeconds),
      success,
      qualityBand
    });

    let nextUser = user;
    if (success) {
      const disciplineDelta = Math.max(8, Math.round(computedWordCount * 0.1));
      const xpAward = Math.max(12, Math.round(computedWordCount * 0.12));
      const streak = calculateStreakUpdate({
        currentStreak: user.currentStreak || 0,
        bestStreak: user.bestStreak || 0,
        lastActivityDate: user.lastActivityDate,
        activityDate: session.timestamp
      });

      nextUser = await repository.upsertUser({
        ...user,
        disciplineScore: (user.disciplineScore || 0) + disciplineDelta,
        xp: (user.xp || 0) + xpAward,
        level: calculateLevel((user.xp || 0) + xpAward),
        currentStreak: streak.currentStreak,
        bestStreak: streak.bestStreak,
        lastActivityDate: session.timestamp.slice(0, 10)
      });

      await repository.createDisciplineHistory({
        userId: user.id,
        source: 'active-recall',
        sourceId: session.id,
        delta: disciplineDelta,
        xpAward,
        totalDisciplineScore: nextUser.disciplineScore,
        totalXp: nextUser.xp,
        createdAt: session.timestamp
      });
    }

    return res.status(201).json({
      recall: session,
      evaluation: {
        success,
        minimumWordsMet: success,
        qualityBand
      },
      user: nextUser
    });
  });

  router.get('/analytics/:userId/summary', async (req, res) => {
    if (req.params.userId !== req.auth.uid) {
      return res.status(403).json({ error: 'Forbidden: cannot access another user analytics' });
    }

    const rawTz = req.query.tz;
    if (rawTz !== undefined && !isValidTimeZone(String(rawTz))) {
      return res.status(400).json({ error: 'Invalid IANA timezone parameter' });
    }
    const timeZone = rawTz ? String(rawTz) : 'UTC';

    const analyticsData = await repository.getAnalyticsData(req.auth.uid);
    return res.json({
      analytics: buildAnalyticsSnapshot({ ...analyticsData, timeZone })
    });
  });

  router.get('/ai/usage', async (req, res) => {
    const authUid = req.auth.uid;
    const ipKey = req.ip || 'unknown';
    if (!aiIpLimiter(ipKey) || !aiCacheUidLimiter(authUid)) {
      return res.status(429).json({ errorCode: 'RATE_LIMITED', error: 'Too many usage requests.' });
    }

    const usage = await repository.getAiUsageSummary({ userId: authUid, config });
    return res.status(200).json({ usage });
  });

  router.post('/ai/coach', async (req, res) => {
    const authUid = req.auth.uid;
    const ipKey = req.ip || 'unknown';
    if (!aiIpLimiter(ipKey) || !aiCacheUidLimiter(authUid)) {
      return res.status(429).json({ errorCode: 'RATE_LIMITED', error: 'Too many AI coach requests.' });
    }

    const body = req.body || {};
    const { userId, refresh = false, idempotencyKey = null } = body;
    if (userId && userId !== authUid) {
      return res.status(403).json({ errorCode: 'FORBIDDEN', error: 'Forbidden: cannot request AI coach for another user' });
    }
    if (typeof refresh !== 'boolean') {
      return res.status(400).json({ errorCode: 'INVALID_REQUEST', error: 'refresh must be a boolean' });
    }
    if (idempotencyKey !== null && (typeof idempotencyKey !== 'string' || idempotencyKey.length > 128)) {
      return res.status(400).json({ errorCode: 'INVALID_REQUEST', error: 'idempotencyKey must be a string <= 128 chars' });
    }

    const dashboard = await repository.getDashboard(authUid);
    if (!dashboard) {
      return res.status(404).json({ errorCode: 'USER_NOT_FOUND', error: 'user not found' });
    }

    const payload = {
      user: dashboard.user,
      analytics: buildAnalyticsSnapshot({ sessions: dashboard.sessions, disciplineHistory: dashboard.disciplineHistory }),
      missions: dashboard.missions.slice(0, 10),
      recentUnlocks: dashboard.unlocks.slice(0, 10)
    };

    const result = await coachService.generateGovernedInsight({
      userId: authUid,
      payload,
      repository,
      refresh,
      idempotencyKey
    });

    const usage = await repository.getAiUsageSummary({ userId: authUid, config });
    return res.status(result.httpStatus).json({
      coach: result.coach,
      meta: result.meta,
      usage,
      ...(result.errorCode ? { errorCode: result.errorCode, error: result.error } : {})
    });
  });

  return router;
}

module.exports = {
  createApiRouter,
  countWords,
  buildSafeMissionPatch,
  validateMissionCreate
};
