const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildAnalyticsSnapshot, formatDateInTimeZone, getLocalHourAndWeekday, isValidTimeZone } = require('../src/logic/analytics');
const { createAppConfig } = require('../src/config');
const { createApp } = require('../src/app');
const { JsonRepository } = require('../src/repositories/json-repository');

test('AN-1: totalMinutes includes only completed sessions while preserving attemptedMinutes', () => {
  const empty = buildAnalyticsSnapshot({ sessions: [], disciplineHistory: [] });
  assert.equal(empty.totalMinutes, 0);
  assert.equal(empty.attemptedMinutes, 0);
  assert.equal(empty.totalSessions, 0);
  assert.equal(empty.completedSessions, 0);

  const oneCompleted = buildAnalyticsSnapshot({
    sessions: [{ startTime: '2026-01-15T10:00:00.000Z', durationMinutes: 25, completed: true }],
    disciplineHistory: []
  });
  assert.equal(oneCompleted.totalMinutes, 25);
  assert.equal(oneCompleted.attemptedMinutes, 25);

  const oneAborted = buildAnalyticsSnapshot({
    sessions: [{ startTime: '2026-01-15T10:00:00.000Z', durationMinutes: 60, completed: false }],
    disciplineHistory: []
  });
  assert.equal(oneAborted.totalMinutes, 0);
  assert.equal(oneAborted.attemptedMinutes, 60);
  assert.equal(oneAborted.completedSessions, 0);
  assert.equal(oneAborted.totalSessions, 1);

  const mixed = buildAnalyticsSnapshot({
    sessions: [
      { startTime: '2026-01-15T10:00:00.000Z', durationMinutes: 25, completed: true },
      { startTime: '2026-01-15T11:00:00.000Z', durationMinutes: 60, completed: false },
      { startTime: '2026-01-15T12:00:00.000Z', durationMinutes: 60, completed: true }
    ],
    disciplineHistory: []
  });
  assert.equal(mixed.totalMinutes, 85);
  assert.equal(mixed.attemptedMinutes, 145);
  assert.equal(mixed.completedSessions, 2);
  assert.equal(mixed.totalSessions, 3);
});

test('AN-2: IANA timezone handling for Asia/Kolkata (01:00 IST), midnights, weekday transitions, and DST', () => {
  // 2026-01-19 is Monday. 01:00 IST = 2026-01-18T19:30:00.000Z (Sunday UTC)
  const ist1am = '2026-01-18T19:30:00.000Z';
  assert.equal(formatDateInTimeZone(ist1am, 'UTC'), '2026-01-18');
  assert.equal(formatDateInTimeZone(ist1am, 'Asia/Kolkata'), '2026-01-19');
  assert.deepEqual(getLocalHourAndWeekday(ist1am, 'Asia/Kolkata'), { weekday: 1, hour: 1 });
  assert.deepEqual(getLocalHourAndWeekday(ist1am, 'UTC'), { weekday: 0, hour: 19 });

  // Near local midnight IST: 2026-01-19 23:55 IST = 2026-01-19T18:25:00.000Z
  assert.equal(formatDateInTimeZone('2026-01-19T18:25:00.000Z', 'Asia/Kolkata'), '2026-01-19');
  // Near UTC midnight: 2026-01-20T00:05:00.000Z = 2026-01-20 05:35 IST
  assert.equal(formatDateInTimeZone('2026-01-20T00:05:00.000Z', 'Asia/Kolkata'), '2026-01-20');

  // DST transition in America/New_York (spring forward 2026-03-08 02:00 EST -> 03:00 EDT)
  // 2026-03-08T06:30:00.000Z = 01:30 EST; 2026-03-08T07:30:00.000Z = 03:30 EDT
  assert.deepEqual(getLocalHourAndWeekday('2026-03-08T06:30:00.000Z', 'America/New_York'), { weekday: 0, hour: 1 });
  assert.deepEqual(getLocalHourAndWeekday('2026-03-08T07:30:00.000Z', 'America/New_York'), { weekday: 0, hour: 3 });

  const snap = buildAnalyticsSnapshot({
    sessions: [{ startTime: ist1am, durationMinutes: 25, completed: true }],
    disciplineHistory: [],
    timeZone: 'Asia/Kolkata'
  });
  assert.equal(snap.timeZone, 'Asia/Kolkata');
  assert.equal(snap.focusDays[0].date, '2026-01-19');
  assert.equal(snap.bestFocusWindow.hour, 1);

  assert.equal(isValidTimeZone('Asia/Kolkata'), true);
  assert.equal(isValidTimeZone('Invalid/Timezone'), false);
});

test('AN-3: API rejects invalid tz parameter with 400 and passes valid tz to analytics', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-earn-tz-'));
  const repo = new JsonRepository(path.join(tempDir, 'db.json'));
  await repo.init();
  await repo.upsertUser({ id: 'user-a', email: 'a@example.invalid' });
  await repo.createFocusSession({
    userId: 'user-a',
    mode: '25',
    durationMinutes: 25,
    startTime: '2026-01-18T19:30:00.000Z',
    endTime: '2026-01-18T19:55:00.000Z',
    completed: true,
    distractionCount: 0
  });

  const app = createApp({
    repository: repo,
    config: createAppConfig({ NODE_ENV: 'development', FRONTEND_ORIGIN: 'http://localhost:4200' }),
    verifyIdToken: async () => ({ uid: 'user-a', email: 'a@example.invalid' })
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    const badRes = await fetch(`${baseUrl}/api/analytics/user-a/summary?tz=Mars/Olympus`, {
      headers: { Authorization: 'Bearer valid' }
    });
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`${baseUrl}/api/analytics/user-a/summary?tz=Asia%2FKolkata`, {
      headers: { Authorization: 'Bearer valid' }
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.analytics.timeZone, 'Asia/Kolkata');
    assert.equal(body.analytics.totalMinutes, 25);
    assert.equal(body.analytics.focusDays[0].date, '2026-01-19');
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

const { calculateDisciplineDelta, isMorningSession } = require('../src/logic/scoring');

test('SC-1: isMorningSession & calculateDisciplineDelta respect validated IANA timezones (IST and DST)', () => {
  // 04:30 UTC = 10:00 IST (morning in Asia/Kolkata, not morning in UTC)
  const utcMorningIst = '2026-01-19T04:30:00.000Z';
  assert.equal(isMorningSession(utcMorningIst, 'UTC'), false);
  assert.equal(isMorningSession(utcMorningIst, 'Asia/Kolkata'), true);

  const deltaUtc = calculateDisciplineDelta({
    durationMinutes: 25,
    recallWordCount: 0,
    completed: true,
    distractionCount: 0,
    sessionStartedAt: utcMorningIst,
    timeZone: 'UTC'
  });
  const deltaIst = calculateDisciplineDelta({
    durationMinutes: 25,
    recallWordCount: 0,
    completed: true,
    distractionCount: 0,
    sessionStartedAt: utcMorningIst,
    timeZone: 'Asia/Kolkata'
  });
  assert.equal(deltaIst - deltaUtc, 4);

  // DST-observing America/New_York: 15:30 UTC = 10:30 EST (Jan, morning) vs 11:30 EDT (Jul, not morning)
  assert.equal(isMorningSession('2026-01-15T15:30:00.000Z', 'America/New_York'), true);
  assert.equal(isMorningSession('2026-07-15T15:30:00.000Z', 'America/New_York'), false);
});
