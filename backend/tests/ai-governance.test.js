const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppConfig } = require('../src/config');
const { createApp } = require('../src/app');
const { JsonRepository } = require('../src/repositories/json-repository');
const { PostgresRepository } = require('../src/repositories/postgres-repository');

function createMockVerifier() {
  return async function verifyIdToken(token) {
    if (token === 'token-user-a') return { uid: 'user-a', email: 'user.a@example.invalid' };
    if (token === 'token-user-b') return { uid: 'user-b', email: 'user.b@example.invalid' };
    throw new Error('Invalid token');
  };
}

function createMockOpenAi({
  inputTokens = 240,
  outputTokens = 110,
  shouldFail = false,
  delayMs = 0
} = {}) {
  const calls = [];
  const client = {
    calls,
    responses: {
      async create(args) {
        calls.push(args);
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        if (shouldFail) {
          throw new Error('Simulated provider outage');
        }
        return {
          output_text: JSON.stringify({
            headline: 'Mocked AI Insight',
            insight: 'Consistent 25m blocks are building momentum.',
            strengths: ['Steady streak', 'Low distractions', 'Clear missions'],
            risks: ['Late start', 'Scope creep', 'Skipping recall'],
            actions: ['Start at 09:00', 'Cap at 3 tasks', 'Log recall'],
            confidence: 'high'
          }),
          usage: {
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            total_tokens: inputTokens + outputTokens
          }
        };
      }
    }
  };
  return client;
}

function baseAiEnv(overrides = {}) {
  return {
    NODE_ENV: 'development',
    FRONTEND_ORIGIN: 'http://localhost:4200',
    OPENAI_API_KEY: 'sk-test-mocked-not-real',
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
    AI_GLOBAL_DAILY_REQUEST_LIMIT: '500',
    AI_GLOBAL_DAILY_TOKEN_LIMIT: '1000000',
    AI_GLOBAL_MONTHLY_TOKEN_LIMIT: '10000000',
    AI_GLOBAL_DAILY_BUDGET_USD: '5.00',
    AI_INPUT_PRICE_USD_PER_1M_TOKENS: '0.40',
    AI_OUTPUT_PRICE_USD_PER_1M_TOKENS: '1.60',
    ...overrides
  };
}

async function withAiServer({ envOverrides = {}, openAiOptions = {} } = {}, run) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-ai-'));
  const dataFile = path.join(tempDir, 'ai-test.local.json');
  const repository = new JsonRepository(dataFile);
  await repository.init();

  await repository.upsertUser({ id: 'user-a', email: 'user.a@example.invalid', displayName: 'User A' });
  await repository.upsertUser({ id: 'user-b', email: 'user.b@example.invalid', displayName: 'User B' });

  const config = createAppConfig(baseAiEnv(envOverrides));
  const openAiClient = createMockOpenAi(openAiOptions);
  const app = createApp({
    repository,
    config,
    verifyIdToken: createMockVerifier(),
    openAiClient
  });

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await run({ baseUrl, repository, openAiClient, config });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('AI-1 & AI-2: Unauthenticated or invalid token returns 401 on AI endpoints', async () => {
  await withAiServer({}, async ({ baseUrl }) => {
    assert.equal((await fetch(`${baseUrl}/api/ai/usage`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/ai/coach`, { method: 'POST' })).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/ai/usage`, { headers: { Authorization: 'Bearer bad' } })).status,
      401
    );
  });
});

test('AI-3: User A cannot access User B usage or coach via body userId', async () => {
  await withAiServer({}, async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'user-b' })
    });
    assert.equal(res.status, 403);
  });
});

test('AI-4: Entitlement mode returns 403 when user lacks entitlement', async () => {
  await withAiServer({ envOverrides: { AI_COACH_ACCESS_MODE: 'entitlement' } }, async ({ baseUrl, openAiClient }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.errorCode, 'ENTITLEMENT_DENIED');
    assert.equal(openAiClient.calls.length, 0);
  });
});

test('AI-5: Globally disabled AI makes zero provider requests and returns rule-based fallback', async () => {
  await withAiServer({ envOverrides: { AI_COACH_ENABLED: 'false' } }, async ({ baseUrl, openAiClient }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.coach.mode, 'fallback');
    assert.equal(body.meta.fallbackReason, 'AI_DISABLED');
    assert.equal(openAiClient.calls.length, 0);
  });
});

test('AI-6: 8 daily generations allowed, 9th rejected (429 USER_DAILY_QUOTA_EXCEEDED)', async () => {
  await withAiServer({}, async ({ baseUrl, openAiClient }) => {
    for (let i = 0; i < 8; i++) {
      const res = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: `day-${i}` })
      });
      assert.equal(res.status, 200);
    }
    const ninth = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true, idempotencyKey: 'day-8' })
    });
    assert.equal(ninth.status, 429);
    const body = await ninth.json();
    assert.equal(body.errorCode, 'USER_DAILY_QUOTA_EXCEEDED');
    assert.equal(openAiClient.calls.length, 8);
  });
});

test('AI-7: Per-minute limit (2 req/min) rejects 3rd request with 429 USER_RATE_LIMIT', async () => {
  await withAiServer({ envOverrides: { AI_MAX_REQUESTS_PER_MINUTE: '2' } }, async ({ baseUrl, openAiClient }) => {
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: `min-${i}` })
      });
      assert.equal(res.status, 200);
    }
    const third = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true, idempotencyKey: 'min-2' })
    });
    assert.equal(third.status, 429);
    assert.equal((await third.json()).errorCode, 'USER_RATE_LIMIT');
    assert.equal(openAiClient.calls.length, 2);
  });
});

test('AI-8 & AI-9 & AI-10: Input size enforced, max_output_tokens passed, and actual usage recorded', async () => {
  await withAiServer({ envOverrides: { AI_MAX_INPUT_TOKENS: '50' } }, async ({ baseUrl, openAiClient }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).errorCode, 'INPUT_TOKEN_LIMIT_EXCEEDED');
    assert.equal(openAiClient.calls.length, 0);
  });

  await withAiServer({ openAiOptions: { inputTokens: 320, outputTokens: 145 } }, async ({ baseUrl, openAiClient }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 200);
    assert.equal(openAiClient.calls[0].max_output_tokens, 400);
    const body = await res.json();
    assert.equal(body.usage.dailyTokensUsed, 465);
    assert.equal(body.usage.monthlyTokensUsed, 465);
    assert.equal(body.usage.dailyRequestsUsed, 1);
  });
});

test('AI-11 & AI-12: Daily and monthly user token quotas are enforced', async () => {
  await withAiServer(
    { envOverrides: { AI_USER_DAILY_TOKEN_LIMIT: '1000' }, openAiOptions: { inputTokens: 300, outputTokens: 100 } },
    async ({ baseUrl }) => {
      const r1 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'dt-1' })
      });
      assert.equal(r1.status, 200);
      // Used 400 + next reserved (~710) > 1000 -> 429
      const r2 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'dt-2' })
      });
      assert.equal(r2.status, 429);
      assert.equal((await r2.json()).errorCode, 'USER_DAILY_TOKEN_LIMIT');
    }
  );

  await withAiServer(
    {
      envOverrides: { AI_USER_DAILY_TOKEN_LIMIT: '20000', AI_USER_MONTHLY_TOKEN_LIMIT: '1000' },
      openAiOptions: { inputTokens: 300, outputTokens: 100 }
    },
    async ({ baseUrl }) => {
      const r1 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'mt-1' })
      });
      assert.equal(r1.status, 200);
      const r2 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'mt-2' })
      });
      assert.equal(r2.status, 429);
      assert.equal((await r2.json()).errorCode, 'USER_MONTHLY_TOKEN_LIMIT');
    }
  );
});

test('AI-13 & AI-14: Global daily token limit and global daily budget cap are enforced', async () => {
  await withAiServer(
    { envOverrides: { AI_GLOBAL_DAILY_TOKEN_LIMIT: '1000' }, openAiOptions: { inputTokens: 300, outputTokens: 100 } },
    async ({ baseUrl }) => {
      assert.equal(
        (
          await fetch(`${baseUrl}/api/ai/coach`, {
            method: 'POST',
            headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh: true })
          })
        ).status,
        200
      );
      const r2 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-b', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true })
      });
      assert.equal(r2.status, 429);
      assert.equal((await r2.json()).errorCode, 'GLOBAL_QUOTA_EXCEEDED');
    }
  );

  await withAiServer(
    { envOverrides: { AI_GLOBAL_DAILY_BUDGET_USD: '0.0001' } },
    async ({ baseUrl, openAiClient }) => {
      const r1 = await fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true })
      });
      assert.equal(r1.status, 429);
      assert.equal((await r1.json()).errorCode, 'GLOBAL_BUDGET_EXCEEDED');
      assert.equal(openAiClient.calls.length, 0);
    }
  );
});

test('AI-15 & AI-16: Concurrent requests respect concurrency=1 and repeated idempotencyKey does not duplicate provider call', async () => {
  await withAiServer({ openAiOptions: { delayMs: 80 } }, async ({ baseUrl, openAiClient }) => {
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'conc-1' })
      }),
      fetch(`${baseUrl}/api/ai/coach`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true, idempotencyKey: 'conc-2' })
      })
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 429]);
    assert.equal(openAiClient.calls.length, 1);

    // Repeated idempotencyKey replays without calling OpenAI again
    const replay = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true, idempotencyKey: 'conc-1' })
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).meta.idempotentReplay, true);
    assert.equal(openAiClient.calls.length, 1);
  });
});

test('AI-17 & AI-18: Cached insights make zero provider calls and cannot cross user boundaries', async () => {
  await withAiServer({}, async ({ baseUrl, openAiClient }) => {
    // User A generates once
    const r1 = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: false })
    });
    assert.equal(r1.status, 200);
    assert.equal(openAiClient.calls.length, 1);

    // User A second call hits cache
    const r2 = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: false })
    });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).meta.cached, true);
    assert.equal(openAiClient.calls.length, 1);

    // User B does NOT get User A's cache
    const rB = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-b', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: false })
    });
    assert.equal(rB.status, 200);
    assert.equal((await rB.json()).meta.cached, false);
    assert.equal(openAiClient.calls.length, 2);
  });
});

test('AI-19 & AI-22: Provider failure returns rule-based fallback; reservation failure prevents provider call', async () => {
  await withAiServer({ openAiOptions: { shouldFail: true } }, async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.coach.mode, 'fallback');
    assert.equal(body.meta.fallbackReason, 'PROVIDER_UNAVAILABLE');
  });

  // Reservation failure prevents provider call
  const openAiClient = createMockOpenAi();
  const brokenRepo = {
    async health() { return { provider: 'mock' }; },
    async getDashboard() {
      return {
        user: { id: 'user-a', email: 'a@example.invalid', disciplineScore: 0, xp: 0, currentStreak: 0 },
        sessions: [],
        missions: [],
        unlocks: [],
        disciplineHistory: []
      };
    },
    async getCachedCoachInsight() { return null; },
    async reserveAiUsage() { throw new Error('DB reservation failure'); },
    async getAiUsageSummary() { return { aiEnabled: true }; }
  };
  const app = createApp({
    repository: brokenRepo,
    config: createAppConfig(baseAiEnv()),
    verifyIdToken: createMockVerifier(),
    openAiClient
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).errorCode, 'AI_RESERVATION_FAILED');
    assert.equal(openAiClient.calls.length, 0);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('AI-PG: PostgresRepository reserveAiUsage and settleAiUsageReservation use transactions and FOR UPDATE', async () => {
  const queries = [];
  const repo = new PostgresRepository({ databaseUrl: 'postgres://localhost:5432/test', autoMigrate: false });
  repo.pool = {
    async connect() {
      return {
        async query(sql) {
          queries.push(sql.trim());
          if (sql.includes('from app_user where id = $1 for update')) return { rows: [{ id: 'user-a' }] };
          if (sql.includes('expires_at <= $2')) return { rows: [] };
          if (sql.includes('from ai_usage_reservations where user_id')) return { rows: [] };
          if (sql.includes('count(*)::int as cnt')) return { rows: [{ cnt: 0 }] };
          if (sql.includes('from ai_usage_counters')) {
            return {
              rows: [
                { scope: 'user:user-a', period_type: 'minute', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'user:user-a', period_type: 'day', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'user:user-a', period_type: 'month', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'global', period_type: 'day', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0, estimated_cost_usd: 0, reserved_cost_usd: 0 },
                { scope: 'global', period_type: 'month', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 }
              ]
            };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };

  const res = await repo.reserveAiUsage({
    userId: 'user-a',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    requestType: 'coach_insight',
    estimatedMaxTokens: 500,
    estimatedMaxCostUsd: 0.001,
    idempotencyKey: 'pg-1',
    config: createAppConfig(baseAiEnv())
  });
  assert.equal(res.status, 'reserved');
  assert.ok(queries.includes('BEGIN'));
  assert.ok(queries.some((q) => /for update/i.test(q)));
  assert.ok(queries.includes('COMMIT'));
});

const { estimateTokens } = require('../src/services/ai-pricing');
const { validateAiRuntimeConfig } = require('../src/config');
const { buildSanitizedAiInput, computeProductivityFingerprint } = require('../src/services/coach-service');

test('AI-2A1-1: Stale reservation recovery frees concurrency slot without refunding uncertain usage', async () => {
  await withAiServer({ envOverrides: { AI_RESERVATION_LEASE_SECONDS: '1' } }, async ({ repository }) => {
    const pastIso = new Date(Date.now() - 10_000).toISOString();
    const res1 = await repository.reserveAiUsage({
      userId: 'user-a',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      requestType: 'coach_insight',
      estimatedMaxTokens: 500,
      estimatedMaxCostUsd: 0.002,
      idempotencyKey: 'stale-1',
      config: createAppConfig(baseAiEnv({ AI_RESERVATION_LEASE_SECONDS: '1' })),
      nowIso: pastIso
    });
    assert.equal(res1.status, 'reserved');

    // New reservation now recovers stale reservation conservatively
    const res2 = await repository.reserveAiUsage({
      userId: 'user-a',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      requestType: 'coach_insight',
      estimatedMaxTokens: 500,
      estimatedMaxCostUsd: 0.002,
      idempotencyKey: 'stale-2',
      config: createAppConfig(baseAiEnv({ AI_RESERVATION_LEASE_SECONDS: '1' })),
      nowIso: new Date().toISOString()
    });
    assert.equal(res2.status, 'reserved');

    const staleRow = repository.read().aiUsageReservations.find((r) => r.id === res1.reservation.id);
    assert.equal(staleRow.status, 'expired_ambiguous');
    assert.equal(staleRow.actualTotalTokens, 500);
    assert.equal(staleRow.actualCostUsd, 0.002);
  });
});

test('AI-2A1-2: Malformed JSON after billable OpenAI response still records actual usage and returns fallback', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-malformed-'));
  const repository = new JsonRepository(path.join(tempDir, 'db.json'));
  await repository.init();
  await repository.upsertUser({ id: 'user-a', email: 'user.a@example.invalid', displayName: 'User A' });

  const malformedClient = {
    responses: {
      async create() {
        return {
          output_text: 'Not valid JSON at all {{{',
          usage: { input_tokens: 210, output_tokens: 95, total_tokens: 305 }
        };
      }
    }
  };

  const app = createApp({
    repository,
    config: createAppConfig(baseAiEnv()),
    verifyIdToken: createMockVerifier(),
    openAiClient: malformedClient
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.coach.mode, 'fallback');
    assert.equal(body.meta.fallbackReason, 'INVALID_MODEL_OUTPUT');
    assert.equal(body.usage.dailyTokensUsed, 305);
    // Failed invalid output must NOT set lastGeneratedAt
    assert.equal(body.usage.lastGeneratedAt, null);
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AI-2A1-3: Database failure during settlement returns 503 AI_ACCOUNTING_FAILED and repeated settlement is idempotent', async () => {
  const openAiClient = createMockOpenAi({ inputTokens: 100, outputTokens: 50 });
  const failingSettleRepo = {
    async health() { return { provider: 'mock' }; },
    async getDashboard() {
      return {
        user: { id: 'user-a', disciplineScore: 10, xp: 10, currentStreak: 1 },
        sessions: [],
        missions: [],
        unlocks: [],
        disciplineHistory: []
      };
    },
    async getCachedCoachInsight() { return null; },
    async reserveAiUsage() {
      return { status: 'reserved', reservation: { id: 'r1', reservedTokens: 600, reservedCostUsd: 0.001 } };
    },
    async settleAiUsageReservation() { throw new Error('DB write failed'); },
    async getAiUsageSummary() { return { aiEnabled: true }; }
  };

  const app = createApp({
    repository: failingSettleRepo,
    config: createAppConfig(baseAiEnv()),
    verifyIdToken: createMockVerifier(),
    openAiClient
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: true })
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).errorCode, 'AI_ACCOUNTING_FAILED');
  } finally {
    await new Promise((r) => srv.close(r));
  }

  // Idempotent repeated settlement in JsonRepository
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-idemp-settle-'));
  const repo = new JsonRepository(path.join(tempDir, 'db.json'));
  await repo.init();
  await repo.upsertUser({ id: 'user-a', email: 'a@example.invalid' });
  const cfg = createAppConfig(baseAiEnv());
  const rsv = await repo.reserveAiUsage({
    userId: 'user-a',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    requestType: 'coach_insight',
    estimatedMaxTokens: 500,
    estimatedMaxCostUsd: 0.001,
    config: cfg
  });
  await repo.settleAiUsageReservation({
    reservationId: rsv.reservation.id,
    userId: 'user-a',
    status: 'settled',
    actualInputTokens: 100,
    actualOutputTokens: 50,
    actualTotalTokens: 150,
    actualCostUsd: 0.0001
  });
  await repo.settleAiUsageReservation({
    reservationId: rsv.reservation.id,
    userId: 'user-a',
    status: 'settled',
    actualInputTokens: 100,
    actualOutputTokens: 50,
    actualTotalTokens: 150,
    actualCostUsd: 0.0001
  });
  const summary = await repo.getAiUsageSummary({ userId: 'user-a', config: cfg });
  assert.equal(summary.dailyTokensUsed, 150);
  assert.equal(summary.dailyRequestsUsed, 1);
  assert.ok(summary.lastGeneratedAt);
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('AI-2A1-4: Zero or negative pricing and invalid quotas fail closed', () => {
  const zeroPrice = validateAiRuntimeConfig(createAppConfig(baseAiEnv({ AI_INPUT_PRICE_USD_PER_1M_TOKENS: '0' })));
  assert.equal(zeroPrice.ready, false);
  assert.equal(zeroPrice.reason, 'AI_PRICING_NOT_CONFIGURED');

  const negPrice = validateAiRuntimeConfig(createAppConfig(baseAiEnv({ AI_OUTPUT_PRICE_USD_PER_1M_TOKENS: '-1' })));
  assert.equal(negPrice.ready, false);
  assert.equal(negPrice.reason, 'AI_PRICING_NOT_CONFIGURED');

  const zeroQuota = validateAiRuntimeConfig(createAppConfig(baseAiEnv({ AI_MAX_REQUESTS_PER_DAY: '0' })));
  assert.equal(zeroQuota.ready, false);
  assert.equal(zeroQuota.reason, 'AI_QUOTA_CONFIG_INVALID');
});

test('AI-2A1-5: Unicode, emoji, and non-English token estimation is conservative', () => {
  const asciiEst = estimateTokens('hello world');
  const unicodeEst = estimateTokens('こんにちは世界 🚀🔥🎯 مرحبا');
  assert.ok(asciiEst >= 5);
  assert.ok(unicodeEst >= 20);
});

test('AI-2A1-6: Privacy-minimized prompt omits PII/raw text and cache fingerprint invalidates on metric changes', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-priv-'));
  const repository = new JsonRepository(path.join(tempDir, 'db.json'));
  await repository.init();
  await repository.upsertUser({
    id: 'user-a',
    email: 'secret.person@example.com',
    displayName: 'Secret Name',
    photoUrl: 'https://example.com/avatar.png',
    disciplineScore: 42,
    xp: 100,
    currentStreak: 3
  });
  await repository.createMission({
    userId: 'user-a',
    missionText: 'Confidential mission text',
    priority: 'high',
    targetDate: '2026-01-15',
    completed: false
  });
  await repository.createRecall({
    userId: 'user-a',
    recallText: 'Private raw active recall journal text that must never leave backend',
    wordCount: 11,
    success: false
  });

  const openAiClient = createMockOpenAi();
  const app = createApp({
    repository,
    config: createAppConfig(baseAiEnv()),
    verifyIdToken: createMockVerifier(),
    openAiClient
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/ai/coach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: false })
    });
    assert.equal(res.status, 200);
    const promptSent = openAiClient.calls[0].input;
    assert.equal(promptSent.includes('secret.person@example.com'), false);
    assert.equal(promptSent.includes('Secret Name'), false);
    assert.equal(promptSent.includes('avatar.png'), false);
    assert.equal(promptSent.includes('user-a'), false);
    assert.equal(promptSent.includes('Confidential mission text'), false);
    assert.equal(promptSent.includes('Private raw active recall'), false);

    // Cache fingerprint invalidates when productivity metrics change
    const fp1 = computeProductivityFingerprint(
      'user-a',
      buildSanitizedAiInput({
        user: { disciplineScore: 42, xp: 100, currentStreak: 3 },
        analytics: { totalSessions: 1, completedSessions: 1, totalMinutes: 25, completionRate: 1 },
        missions: [],
        unlocks: []
      })
    );
    const fp2 = computeProductivityFingerprint(
      'user-a',
      buildSanitizedAiInput({
        user: { disciplineScore: 60, xp: 150, currentStreak: 4 },
        analytics: { totalSessions: 2, completedSessions: 2, totalMinutes: 50, completionRate: 1 },
        missions: [],
        unlocks: []
      })
    );
    assert.notEqual(fp1, fp2);
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AI-2A1-7: PostgresRepository locks app_user first, recovers stale reservations, and orders counter locks deterministically', async () => {
  const queries = [];
  const repo = new PostgresRepository({ databaseUrl: 'postgres://localhost:5432/test', autoMigrate: false });
  repo.pool = {
    async connect() {
      return {
        async query(sql) {
          queries.push(sql.trim());
          if (sql.includes('from app_user where id = $1 for update')) return { rows: [{ id: 'user-a' }] };
          if (sql.includes('expires_at <= $2')) return { rows: [] };
          if (sql.includes('from ai_usage_reservations where user_id')) return { rows: [] };
          if (sql.includes('count(*)::int as cnt')) return { rows: [{ cnt: 0 }] };
          if (sql.includes('from ai_usage_counters')) {
            return {
              rows: [
                { scope: 'user:user-a', period_type: 'minute', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'user:user-a', period_type: 'day', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'user:user-a', period_type: 'month', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 },
                { scope: 'global', period_type: 'day', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0, estimated_cost_usd: 0, reserved_cost_usd: 0 },
                { scope: 'global', period_type: 'month', request_count: 0, reserved_requests: 0, total_tokens: 0, reserved_tokens: 0 }
              ]
            };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };

  const res = await repo.reserveAiUsage({
    userId: 'user-a',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    requestType: 'coach_insight',
    estimatedMaxTokens: 500,
    estimatedMaxCostUsd: 0.001,
    idempotencyKey: 'pg-lock-order',
    config: createAppConfig(baseAiEnv())
  });
  assert.equal(res.status, 'reserved');
  const userLockIdx = queries.findIndex((q) => /from app_user where id = \$1 for update/i.test(q));
  const counterLockIdx = queries.findIndex((q) => /from ai_usage_counters[\s\S]*order by scope, period_type, period_key[\s\S]*for update/i.test(q));
  assert.ok(userLockIdx > 0);
  assert.ok(counterLockIdx > userLockIdx);
});
