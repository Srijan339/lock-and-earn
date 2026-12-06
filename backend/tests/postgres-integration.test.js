const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const { createAppConfig } = require('../src/config');
const { PostgresRepository } = require('../src/repositories/postgres-repository');

function getValidatedTestDbUrl() {
  const url = process.env.TEST_DATABASE_URL || '';
  if (!url) {
    return null;
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(`Refusing to run integration tests on non-test database: "${dbName}"`);
  }
  return url;
}

const TEST_DB_URL = getValidatedTestDbUrl();

function makeConfig(overrides = {}) {
  return createAppConfig({
    NODE_ENV: 'development',
    FRONTEND_ORIGIN: 'http://localhost:4200',
    OPENAI_API_KEY: 'sk-test-not-real',
    AI_COACH_ENABLED: 'true',
    AI_COACH_ACCESS_MODE: 'authenticated',
    AI_COACH_MODEL: 'gpt-4.1-mini',
    AI_ALLOWED_MODELS: 'gpt-4.1-mini',
    AI_MAX_REQUESTS_PER_MINUTE: '20',
    AI_MAX_REQUESTS_PER_DAY: '8',
    AI_MAX_INPUT_TOKENS: '2000',
    AI_MAX_OUTPUT_TOKENS: '400',
    AI_USER_DAILY_TOKEN_LIMIT: '20000',
    AI_USER_MONTHLY_TOKEN_LIMIT: '100000',
    AI_MAX_CONCURRENT_REQUESTS_PER_USER: '1',
    AI_RESERVATION_LEASE_SECONDS: '120',
    AI_GLOBAL_DAILY_REQUEST_LIMIT: '500',
    AI_GLOBAL_DAILY_TOKEN_LIMIT: '1000000',
    AI_GLOBAL_MONTHLY_TOKEN_LIMIT: '10000000',
    AI_GLOBAL_DAILY_BUDGET_USD: '5.00',
    AI_INPUT_PRICE_USD_PER_1M_TOKENS: '0.40',
    AI_OUTPUT_PRICE_USD_PER_1M_TOKENS: '1.60',
    ...overrides
  });
}

async function resetTestTables(repo) {
  await repo.pool.query(
    'TRUNCATE TABLE ai_usage_events, ai_usage_reservations, ai_usage_counters, ai_coach_cache, user_feature_entitlements, streak_event, discipline_score_history, active_recall_log, focus_session, task_mission, app_user CASCADE'
  );
}

test(
  'PG-INT: Real PostgreSQL concurrency, idempotency, quotas, budget, settlement, stale recovery, rollback & Phase 1.1 settlement',
  { skip: !TEST_DB_URL ? 'TEST_DATABASE_URL not set' : false },
  async (t) => {
    const repo1 = new PostgresRepository({ databaseUrl: TEST_DB_URL, autoMigrate: false });
    const repo2 = new PostgresRepository({ databaseUrl: TEST_DB_URL, autoMigrate: false });

    t.after(async () => {
      await repo1.pool.end();
      await repo2.pool.end();
    });

    await t.test('A. Concurrent user reservations with concurrency=1 allow exactly one', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid', displayName: 'PG A' });

      const cfg = makeConfig({ AI_MAX_CONCURRENT_REQUESTS_PER_USER: '1' });
      const [r1, r2] = await Promise.all([
        repo1.reserveAiUsage({
          userId: 'pg-user-a',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.001,
          idempotencyKey: `conc-a-${randomUUID()}`,
          config: cfg
        }),
        repo2.reserveAiUsage({
          userId: 'pg-user-a',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.001,
          idempotencyKey: `conc-b-${randomUUID()}`,
          config: cfg
        })
      ]);

      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, ['concurrent_limit', 'reserved']);
    });

    await t.test('B. Simultaneous requests with identical idempotency_key produce 1 reservation and 1 duplicate without constraint error', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid' });

      const cfg = makeConfig();
      const sameKey = `same-key-${randomUUID()}`;
      const [r1, r2] = await Promise.all([
        repo1.reserveAiUsage({
          userId: 'pg-user-a',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.001,
          idempotencyKey: sameKey,
          config: cfg
        }),
        repo2.reserveAiUsage({
          userId: 'pg-user-a',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.001,
          idempotencyKey: sameKey,
          config: cfg
        })
      ]);

      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, ['duplicate', 'reserved']);

      const reservedOne = r1.status === 'reserved' ? r1.reservation : r2.reservation;
      await repo1.settleAiUsageReservation({
        reservationId: reservedOne.id,
        userId: 'pg-user-a',
        status: 'settled',
        outcomeReason: 'ok',
        actualInputTokens: 200,
        actualOutputTokens: 100,
        actualTotalTokens: 300,
        actualCostUsd: 0.00024,
        response: { mode: 'ai', headline: 'Saved Replay' }
      });

      const replay = await repo2.reserveAiUsage({
        userId: 'pg-user-a',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 500,
        estimatedMaxCostUsd: 0.001,
        idempotencyKey: sameKey,
        config: cfg
      });
      assert.equal(replay.status, 'duplicate');
      assert.equal(replay.reservation.status, 'settled');
      assert.equal(replay.reservation.response.headline, 'Saved Replay');
    });

    await t.test('C & D. Different users are independent per-user while sharing global quota and global budget', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid' });
      await repo1.upsertUser({ id: 'pg-user-b', email: 'pg.b@example.invalid' });

      const cfg = makeConfig({ AI_GLOBAL_DAILY_BUDGET_USD: '0.0025' });
      const [ra, rb] = await Promise.all([
        repo1.reserveAiUsage({
          userId: 'pg-user-a',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.0012,
          idempotencyKey: 'u-a-1',
          config: cfg
        }),
        repo2.reserveAiUsage({
          userId: 'pg-user-b',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          requestType: 'coach_insight',
          estimatedMaxTokens: 500,
          estimatedMaxCostUsd: 0.0012,
          idempotencyKey: 'u-b-1',
          config: cfg
        })
      ]);
      assert.equal(ra.status, 'reserved');
      assert.equal(rb.status, 'reserved');

      // Next user A attempt exceeds remaining $0.0001 global budget
      await repo1.upsertUser({ id: 'pg-user-c', email: 'pg.c@example.invalid' });
      const rc = await repo1.reserveAiUsage({
        userId: 'pg-user-c',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 500,
        estimatedMaxCostUsd: 0.0012,
        idempotencyKey: 'u-c-1',
        config: cfg
      });
      assert.equal(rc.status, 'global_budget_exceeded');
    });

    await t.test('E & F. Daily/monthly quotas, duplicate settlement idempotency, and lastGeneratedAt', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid' });
      await repo1.upsertUser({ id: 'pg-user-b', email: 'pg.b@example.invalid' });

      const cfg = makeConfig({ AI_USER_DAILY_TOKEN_LIMIT: '900' });
      const r1 = await repo1.reserveAiUsage({
        userId: 'pg-user-a',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 600,
        estimatedMaxCostUsd: 0.001,
        idempotencyKey: 'q-1',
        config: cfg
      });
      assert.equal(r1.status, 'reserved');

      // Settle twice (second must be a no-op)
      await repo1.settleAiUsageReservation({
        reservationId: r1.reservation.id,
        userId: 'pg-user-a',
        status: 'settled',
        outcomeReason: 'ok',
        actualInputTokens: 300,
        actualOutputTokens: 150,
        actualTotalTokens: 450,
        actualCostUsd: 0.00036
      });
      await repo2.settleAiUsageReservation({
        reservationId: r1.reservation.id,
        userId: 'pg-user-a',
        status: 'settled',
        outcomeReason: 'ok',
        actualInputTokens: 300,
        actualOutputTokens: 150,
        actualTotalTokens: 450,
        actualCostUsd: 0.00036
      });

      const summaryA = await repo1.getAiUsageSummary({ userId: 'pg-user-a', config: cfg });
      const summaryB = await repo1.getAiUsageSummary({ userId: 'pg-user-b', config: cfg });
      assert.equal(summaryA.dailyTokensUsed, 450);
      assert.equal(summaryA.dailyRequestsUsed, 1);
      assert.ok(summaryA.lastGeneratedAt);
      assert.equal(summaryB.dailyTokensUsed, 0);
      assert.equal(summaryB.lastGeneratedAt, null);

      // 450 + 600 > 900 -> rejected
      const r2 = await repo1.reserveAiUsage({
        userId: 'pg-user-a',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 600,
        estimatedMaxCostUsd: 0.001,
        idempotencyKey: 'q-2',
        config: cfg
      });
      assert.equal(r2.status, 'user_daily_token_limit');
    });

    await t.test('G. Stale reservation recovery is conservative and idempotent', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid' });
      const cfg = makeConfig({ AI_RESERVATION_LEASE_SECONDS: '1' });

      const pastIso = new Date(Date.now() - 10_000).toISOString();
      const r1 = await repo1.reserveAiUsage({
        userId: 'pg-user-a',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 500,
        estimatedMaxCostUsd: 0.002,
        idempotencyKey: 'pg-stale-1',
        config: cfg,
        nowIso: pastIso
      });
      assert.equal(r1.status, 'reserved');

      const rec1 = await repo1.recoverStaleAiReservations({ userId: 'pg-user-a', nowIso: new Date().toISOString() });
      const rec2 = await repo2.recoverStaleAiReservations({ userId: 'pg-user-a', nowIso: new Date().toISOString() });
      assert.equal(rec1, 1);
      assert.equal(rec2, 0);

      const summary = await repo1.getAiUsageSummary({ userId: 'pg-user-a', config: cfg });
      // Conservative accounting: 500 tokens retained, not refunded; concurrency slot freed
      assert.equal(summary.dailyTokensUsed, 500);
      assert.equal(summary.lastGeneratedAt, null);

      const r2 = await repo1.reserveAiUsage({
        userId: 'pg-user-a',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        requestType: 'coach_insight',
        estimatedMaxTokens: 500,
        estimatedMaxCostUsd: 0.002,
        idempotencyKey: 'pg-stale-2',
        config: cfg
      });
      assert.equal(r2.status, 'reserved');
    });

    await t.test('H. Transaction rollback on forced error leaves no partial state, and Phase 1.1 session settlement is atomic', async () => {
      await resetTestTables(repo1);
      await repo1.upsertUser({ id: 'pg-user-a', email: 'pg.a@example.invalid' });
      await repo1.upsertUser({ id: 'pg-user-b', email: 'pg.b@example.invalid' });

      const session = await repo1.createFocusSession({
        userId: 'pg-user-a',
        mode: '25',
        durationMinutes: 25,
        startTime: new Date().toISOString(),
        completed: false,
        distractionCount: 0
      });

      // Forced error inside computeRewards triggers ROLLBACK
      await assert.rejects(
        () =>
          repo1.finalizeFocusSession({
            sessionId: session.id,
            userId: 'pg-user-a',
            stoppedAt: new Date().toISOString(),
            distractionCount: 0,
            computeRewards: () => {
              throw new Error('Forced mid-transaction failure');
            }
          }),
        /Forced mid-transaction failure/
      );

      const untouched = await repo1.getFocusSessionById(session.id);
      assert.equal(untouched.endTime, null);

      // Concurrent stop settlements: exactly 1 finalized, 1 already_finalized
      const [s1, s2] = await Promise.all([
        repo1.finalizeFocusSession({
          sessionId: session.id,
          userId: 'pg-user-a',
          stoppedAt: new Date().toISOString(),
          distractionCount: 0,
          computeRewards: () => ({
            completed: false,
            disciplineDelta: 10,
            xpAward: 25,
            nextLevel: 1,
            streak: { currentStreak: 1, bestStreak: 1, recovered: false }
          })
        }),
        repo2.finalizeFocusSession({
          sessionId: session.id,
          userId: 'pg-user-a',
          stoppedAt: new Date().toISOString(),
          distractionCount: 0,
          computeRewards: () => ({
            completed: false,
            disciplineDelta: 10,
            xpAward: 25,
            nextLevel: 1,
            streak: { currentStreak: 1, bestStreak: 1, recovered: false }
          })
        })
      ]);
      assert.deepEqual([s1.status, s2.status].sort(), ['already_finalized', 'finalized']);

      // Ownership: User B cannot update User A's mission
      const mA = await repo1.createMission({
        userId: 'pg-user-a',
        missionText: 'Owned by A',
        priority: 'high',
        targetDate: '2026-01-15',
        completed: false
      });
      const denied = await repo2.updateMissionForUser(mA.id, 'pg-user-b', { completed: true });
      assert.equal(denied, null);
    });
  }
);
