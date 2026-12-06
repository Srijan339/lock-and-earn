const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppConfig, validateAppConfig } = require('../src/config');
const { createApp } = require('../src/app');
const { JsonRepository } = require('../src/repositories/json-repository');
const { PostgresRepository } = require('../src/repositories/postgres-repository');

function createMockVerifier() {
  return async function verifyIdToken(token) {
    if (token === 'token-user-a') {
      return { uid: 'user-a', email: 'user.a@example.invalid' };
    }
    if (token === 'token-user-b') {
      return { uid: 'user-b', email: 'user.b@example.invalid' };
    }
    if (token === 'expired-token') {
      const err = new Error('Firebase ID token has expired.');
      err.code = 'auth/id-token-expired';
      throw err;
    }
    throw new Error('Invalid token');
  };
}

async function withTestServer(run) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-sec-'));
  const dataFile = path.join(tempDir, 'test-db.local.json');
  const repository = new JsonRepository(dataFile);
  await repository.init();

  await repository.upsertUser({
    id: 'user-a',
    email: 'user.a@example.invalid',
    displayName: 'User A'
  });
  await repository.upsertUser({
    id: 'user-b',
    email: 'user.b@example.invalid',
    displayName: 'User B'
  });

  const config = createAppConfig({
    NODE_ENV: 'development',
    FRONTEND_ORIGIN: 'http://localhost:4200'
  });
  const app = createApp({
    repository,
    config,
    verifyIdToken: createMockVerifier()
  });

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await run({ baseUrl, repository });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('1. No token -> 401 on protected endpoints', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/users/user-a/dashboard`);
    assert.equal(res.status, 401);
  });
});

test('2. Invalid token -> 401', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/users/user-a/dashboard`, {
      headers: { Authorization: 'Bearer totally-invalid-token' }
    });
    assert.equal(res.status, 401);
  });
});

test('3. Expired token -> 401', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/users/user-a/dashboard`, {
      headers: { Authorization: 'Bearer expired-token' }
    });
    assert.equal(res.status, 401);
  });
});

test('4. Valid User A token accessing User A resources -> allowed', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const dashRes = await fetch(`${baseUrl}/api/users/user-a/dashboard`, {
      headers: { Authorization: 'Bearer token-user-a' }
    });
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.user.id, 'user-a');

    const missionRes = await fetch(`${baseUrl}/api/missions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ missionText: 'Ship Phase 1 tests' })
    });
    assert.equal(missionRes.status, 201);
    const created = await missionRes.json();
    assert.equal(created.mission.userId, 'user-a');
  });
});

test('5. Valid User A token accessing User B dashboard -> rejected (403)', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/users/user-b/dashboard`, {
      headers: { Authorization: 'Bearer token-user-a' }
    });
    assert.equal(res.status, 403);
  });
});

test('6. User A cannot update User B mission (403)', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    const missionB = await repository.createMission({
      userId: 'user-b',
      missionText: 'User B private mission',
      priority: 'high',
      targetDate: '2026-01-15',
      completed: false
    });

    const res = await fetch(`${baseUrl}/api/missions/${missionB.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ completed: true })
    });
    assert.equal(res.status, 403);
    const persisted = await repository.getMissionById(missionB.id);
    assert.equal(persisted.completed, false);
  });
});

test('7. User A cannot stop User B focus session (403)', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    const sessionB = await repository.createFocusSession({
      userId: 'user-b',
      mode: '25',
      durationMinutes: 25,
      startTime: new Date().toISOString(),
      endTime: null,
      completed: false,
      distractionCount: 0
    });

    const res = await fetch(`${baseUrl}/api/focus-sessions/${sessionB.id}/stop`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ completed: true })
    });
    assert.equal(res.status, 403);
    const persisted = await repository.getFocusSessionById(sessionB.id);
    assert.equal(persisted.completed, false);
  });
});

test('8. Client-supplied wordCount cannot bypass Active Recall 100-word requirement', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const res = await fetch(`${baseUrl}/api/active-recall`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        recallText: 'Too short recall text',
        wordCount: 500
      })
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.evaluation.success, false);
    assert.equal(body.evaluation.minimumWordsMet, false);
    assert.equal(body.recall.wordCount, 4);

    const validWords = Array.from({ length: 105 }, (_, i) => `word${i}`).join(' ');
    const passRes = await fetch(`${baseUrl}/api/active-recall`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        recallText: validWords,
        wordCount: 1
      })
    });
    assert.equal(passRes.status, 201);
    const passBody = await passRes.json();
    assert.equal(passBody.evaluation.success, true);
    assert.equal(passBody.recall.wordCount, 105);
  });
});

test('9. Mission PATCH cannot overwrite protected ownership fields', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    const missionA = await repository.createMission({
      userId: 'user-a',
      missionText: 'Original mission',
      priority: 'medium',
      targetDate: '2026-01-15',
      completed: false
    });

    const onlyProtectedRes = await fetch(`${baseUrl}/api/missions/${missionA.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ userId: 'user-b', id: 'hijacked-id' })
    });
    assert.equal(onlyProtectedRes.status, 400);

    const mixedRes = await fetch(`${baseUrl}/api/missions/${missionA.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ userId: 'user-b', id: 'hijacked-id', completed: true })
    });
    assert.equal(mixedRes.status, 200);
    const updated = await mixedRes.json();
    assert.equal(updated.mission.id, missionA.id);
    assert.equal(updated.mission.userId, 'user-a');
    assert.equal(updated.mission.completed, true);
  });
});

test('10. /api/health and CORS preflight OPTIONS work without authentication', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const preflightRes = await fetch(`${baseUrl}/api/users/user-a/dashboard`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:4200',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization, Content-Type'
      }
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), 'http://localhost:4200');
  });
});

test('11. Production config rejects wildcard or missing FRONTEND_ORIGIN and fails closed without Firebase Admin creds', async () => {
  assert.throws(
    () => validateAppConfig(createAppConfig({ NODE_ENV: 'production', FRONTEND_ORIGIN: '' })),
    /FRONTEND_ORIGIN must be explicitly configured/
  );
  assert.throws(
    () => validateAppConfig(createAppConfig({ NODE_ENV: 'production', FRONTEND_ORIGIN: '*' })),
    /cannot contain wildcard/
  );

  const validProd = validateAppConfig(
    createAppConfig({ NODE_ENV: 'production', FRONTEND_ORIGIN: 'https://lock-and-earn.netlify.app' })
  );
  assert.deepEqual(validProd.allowedOrigins, ['https://lock-and-earn.netlify.app']);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-failclosed-'));
  const repo = new JsonRepository(path.join(tempDir, 'db.json'));
  await repo.init();
  const app = createApp({
    repository: repo,
    config: createAppConfig({ NODE_ENV: 'development', FRONTEND_ORIGIN: 'http://localhost:4200' })
  });
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/users/user-a/dashboard`, {
      headers: { Authorization: 'Bearer some-token' }
    });
    assert.equal(res.status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('12. PostgresRepository scopes mission and focus-session updates by user_id', async () => {
  const queries = [];
  const repo = new PostgresRepository({
    databaseUrl: 'postgres://localhost:5432/lock_and_earn_test',
    autoMigrate: false
  });
  repo.pool = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: [] };
    }
  };

  await repo.updateMissionForUser('mission-1', 'user-a', { completed: true });
  await repo.updateFocusSessionForUser('session-1', 'user-a', { completed: true });

  assert.match(queries[0].sql, /where id = \$1 and user_id = \$2/i);
  assert.deepEqual(queries[0].params, ['mission-1', 'user-a']);
  assert.match(queries[1].sql, /where id = \$1 and user_id = \$2/i);
  assert.deepEqual(queries[1].params, ['session-1', 'user-a']);
});

test('13. Session cannot be completed before configured duration and client cannot spoof completed/stoppedAt', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const startRes = await fetch(`${baseUrl}/api/focus-sessions/start`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ durationMinutes: 25, mode: '25' })
    });
    assert.equal(startRes.status, 201);
    const { session } = await startRes.json();

    const futureStoppedAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const stopRes = await fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        completed: true,
        stoppedAt: futureStoppedAt
      })
    });
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.session.completed, false);
    assert.notEqual(stopBody.session.endTime, futureStoppedAt);
  });
});

test('14. Negative or invalid distractionCount is rejected (400)', async () => {
  await withTestServer(async ({ baseUrl }) => {
    const startRes = await fetch(`${baseUrl}/api/focus-sessions/start`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ durationMinutes: 25, mode: '25' })
    });
    const { session } = await startRes.json();

    for (const badCount of [-1, -50, 1.5, '3']) {
      const stopRes = await fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ distractionCount: badCount })
      });
      assert.equal(stopRes.status, 400);
    }
  });
});

test('15. Client-supplied recallWordCount cannot inflate focus-session rewards', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    const startRes = await fetch(`${baseUrl}/api/focus-sessions/start`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ durationMinutes: 25, mode: '25' })
    });
    const { session } = await startRes.json();

    const stopRes = await fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ recallWordCount: 500 })
    });
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    // Base XP for incomplete 25m session with 0 recall bonus = 25 (not 25 + 20)
    assert.equal(stopBody.xpAward, 25);
    const user = await repository.getUserById('user-a');
    assert.equal(user.xp, 25);
  });
});

test('16. Finalized session cannot award XP twice and concurrent stop requests settle exactly once', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    const startRes = await fetch(`${baseUrl}/api/focus-sessions/start`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ durationMinutes: 25, mode: '25' })
    });
    const { session } = await startRes.json();

    // Concurrent stop requests
    const [res1, res2] = await Promise.all([
      fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ distractionCount: 0 })
      }),
      fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ distractionCount: 0 })
      })
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    // Subsequent stop also returns 409
    const res3 = await fetch(`${baseUrl}/api/focus-sessions/${session.id}/stop`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ distractionCount: 0 })
    });
    assert.equal(res3.status, 409);

    const user = await repository.getUserById('user-a');
    assert.equal(user.xp, 25);
    const history = repository.read().disciplineHistory.filter((h) => h.sourceId === session.id);
    assert.equal(history.length, 1);
  });
});

test('17. Invalid focus-session start duration/mode and invalid mission types/priorities/dates are rejected (400)', async () => {
  await withTestServer(async ({ baseUrl, repository }) => {
    for (const badSession of [
      { durationMinutes: 0, mode: '25' },
      { durationMinutes: -10, mode: '25' },
      { durationMinutes: 999, mode: '25' },
      { durationMinutes: 25, mode: 'hacked-mode' }
    ]) {
      const res = await fetch(`${baseUrl}/api/focus-sessions/start`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(badSession)
      });
      assert.equal(res.status, 400);
    }

    for (const badMission of [
      { missionText: '   ' },
      { missionText: 12345 },
      { missionText: 'x'.repeat(201) },
      { missionText: 'Valid', priority: 'urgent' },
      { missionText: 'Valid', targetDate: '2026-02-30' }
    ]) {
      const res = await fetch(`${baseUrl}/api/missions`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(badMission)
      });
      assert.equal(res.status, 400);
    }

    const validMission = await repository.createMission({
      userId: 'user-a',
      missionText: 'Valid mission',
      priority: 'medium',
      targetDate: '2026-01-15',
      completed: false
    });

    for (const badPatch of [
      { completed: 'yes' },
      { priority: 'critical' },
      { missionText: '   ' },
      { targetDate: 'not-a-date' }
    ]) {
      const res = await fetch(`${baseUrl}/api/missions/${validMission.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(badPatch)
      });
      assert.equal(res.status, 400);
    }
  });
});

test('18. PostgresRepository.finalizeFocusSession uses transaction + atomic conditional update', async () => {
  const queries = [];
  let released = false;
  const repo = new PostgresRepository({
    databaseUrl: 'postgres://localhost:5432/lock_and_earn_test',
    autoMigrate: false
  });

  repo.pool = {
    async connect() {
      return {
        async query(sql, params) {
          queries.push({ sql: sql.trim(), params });
          if (sql.includes('from focus_session where id = $1 for update')) {
            return {
              rows: [
                {
                  id: 's1',
                  user_id: 'user-a',
                  duration_minutes: 25,
                  mode: '25',
                  start_time: new Date().toISOString(),
                  end_time: null,
                  completed: false,
                  distraction_count: 0
                }
              ]
            };
          }
          if (sql.includes('from app_user where id = $1 for update')) {
            return {
              rows: [
                {
                  id: 'user-a',
                  email: 'user.a@example.invalid',
                  discipline_score: 0,
                  xp: 0,
                  level: 1,
                  current_streak: 0,
                  best_streak: 0,
                  last_activity_date: null
                }
              ]
            };
          }
          if (sql.includes('update focus_session')) {
            return {
              rows: [
                {
                  id: 's1',
                  user_id: 'user-a',
                  duration_minutes: 25,
                  mode: '25',
                  start_time: new Date().toISOString(),
                  end_time: new Date().toISOString(),
                  completed: false,
                  distraction_count: 0
                }
              ]
            };
          }
          if (sql.includes('update app_user')) {
            return { rows: [{ id: 'user-a', email: 'user.a@example.invalid', xp: 25 }] };
          }
          return { rows: [] };
        },
        release() {
          released = true;
        }
      };
    }
  };

  const result = await repo.finalizeFocusSession({
    sessionId: 's1',
    userId: 'user-a',
    stoppedAt: new Date().toISOString(),
    distractionCount: 0,
    computeRewards: () => ({
      completed: false,
      disciplineDelta: 10,
      xpAward: 25,
      nextLevel: 1,
      streak: { currentStreak: 1, bestStreak: 1, recovered: false }
    })
  });

  assert.equal(result.status, 'finalized');
  assert.equal(released, true);
  assert.equal(queries[0].sql, 'BEGIN');
  assert.ok(queries.some((q) => /update focus_session[\s\S]*where id = \$1 and user_id = \$2 and end_time is null/i.test(q.sql)));
  assert.equal(queries[queries.length - 1].sql, 'COMMIT');
});
