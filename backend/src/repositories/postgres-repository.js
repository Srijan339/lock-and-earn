const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { formatUserUsageSummary, getPeriodKeys } = require('./ai-governance-helpers');
const { validateAiRuntimeConfig } = require('../config');
const { resolvePostgresConnectionConfig } = require('./postgres-ssl');

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    photoUrl: row.photo_url,
    disciplineScore: row.discipline_score,
    xp: row.xp,
    level: row.level,
    currentStreak: row.current_streak,
    bestStreak: row.best_streak,
    lastActivityDate: row.last_activity_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapMission(row) {
  return {
    id: row.id,
    userId: row.user_id,
    missionText: row.mission_text,
    priority: row.priority,
    targetDate: row.target_date,
    completed: row.completed,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapSession(row) {
  return {
    id: row.id,
    userId: row.user_id,
    taskId: row.task_id,
    mode: row.mode,
    durationMinutes: row.duration_minutes,
    distractionCount: row.distraction_count,
    startTime: row.start_time,
    endTime: row.end_time,
    completed: row.completed,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapRecall(row) {
  return {
    id: row.id,
    userId: row.user_id,
    taskDescription: row.task_description,
    recallText: row.recall_text,
    wordCount: row.word_count,
    timeSpentSeconds: row.time_spent_seconds,
    success: row.success,
    qualityBand: row.quality_band,
    timestamp: row.created_at
  };
}

function mapDisciplineHistory(row) {
  return {
    id: row.id,
    userId: row.user_id,
    source: row.source,
    sourceId: row.source_id,
    delta: row.delta,
    xpAward: row.xp_award,
    totalDisciplineScore: row.total_discipline_score,
    totalXp: row.total_xp,
    createdAt: row.created_at
  };
}

class PostgresRepository {
  constructor({
    databaseUrl,
    autoMigrate,
    databaseSslRootCert = process.env.DATABASE_SSL_ROOT_CERT || '',
    databaseSslRejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED,
    appEnv = process.env.NODE_ENV || 'development',
    logger = console
  }) {
    const resolved = resolvePostgresConnectionConfig({
      databaseUrl,
      databaseSslRootCert,
      databaseSslRejectUnauthorized,
      appEnv,
      logger
    });

    this.tlsConfig = resolved.ssl;
    this.pool = new Pool({
      connectionString: resolved.connectionString,
      ssl: resolved.ssl
    });
    this.autoMigrate = autoMigrate;
  }

  async init() {
    if (!this.autoMigrate) {
      return;
    }

    const schemaPath = path.join(process.cwd(), 'docs', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await this.pool.query(schemaSql);
  }

  async health() {
    const result = await this.pool.query('select current_database() as database_name');
    return {
      provider: 'postgres',
      database: result.rows[0]?.database_name || null
    };
  }

  async getUserById(id) {
    const result = await this.pool.query('select * from app_user where id = $1', [id]);
    return mapUser(result.rows[0]);
  }

  async upsertUser(user) {
    const result = await this.pool.query(
      `insert into app_user (
        id, email, display_name, photo_url, discipline_score, xp, level, current_streak, best_streak, last_activity_date
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (id) do update set
        email = excluded.email,
        display_name = excluded.display_name,
        photo_url = excluded.photo_url,
        discipline_score = excluded.discipline_score,
        xp = excluded.xp,
        level = excluded.level,
        current_streak = excluded.current_streak,
        best_streak = excluded.best_streak,
        last_activity_date = excluded.last_activity_date,
        updated_at = now()
      returning *`,
      [
        user.id,
        user.email,
        user.displayName || null,
        user.photoUrl || null,
        user.disciplineScore || 0,
        user.xp || 0,
        user.level || 1,
        user.currentStreak || 0,
        user.bestStreak || 0,
        user.lastActivityDate || null
      ]
    );

    return mapUser(result.rows[0]);
  }

  async getFocusSessionById(id) {
    const result = await this.pool.query('select * from focus_session where id = $1', [id]);
    return mapSession(result.rows[0] || null);
  }

  async createFocusSession(payload) {
    const id = payload.id || randomUUID();
    const result = await this.pool.query(
      `insert into focus_session (id, user_id, task_id, mode, duration_minutes, distraction_count, start_time, end_time, completed)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning *`,
      [
        id,
        payload.userId,
        payload.taskId || null,
        payload.mode,
        payload.durationMinutes,
        payload.distractionCount || 0,
        payload.startTime,
        payload.endTime || null,
        payload.completed || false
      ]
    );
    return mapSession(result.rows[0]);
  }

  async updateFocusSession(id, patch) {
    const existing = await this.pool.query('select * from focus_session where id = $1', [id]);
    if (!existing.rows[0]) return null;
    const patchData = this.toDbSessionPatch(patch);
    const row = { ...existing.rows[0] };

    for (const [key, value] of Object.entries(patchData)) {
      if (value !== undefined) {
        row[key] = value;
      }
    }

    const result = await this.pool.query(
      `update focus_session
       set task_id = $2, mode = $3, duration_minutes = $4, distraction_count = $5, start_time = $6, end_time = $7, completed = $8, updated_at = now()
       where id = $1
       returning *`,
      [id, row.task_id, row.mode, row.duration_minutes, row.distraction_count, row.start_time, row.end_time, row.completed]
    );
    return mapSession(result.rows[0]);
  }

  async updateFocusSessionForUser(id, userId, patch) {
    const existing = await this.pool.query('select * from focus_session where id = $1 and user_id = $2', [id, userId]);
    if (!existing.rows[0]) return null;
    const patchData = this.toDbSessionPatch(patch);
    const row = { ...existing.rows[0] };

    for (const [key, value] of Object.entries(patchData)) {
      if (value !== undefined) {
        row[key] = value;
      }
    }

    const result = await this.pool.query(
      `update focus_session
       set task_id = $3, mode = $4, duration_minutes = $5, distraction_count = $6, start_time = $7, end_time = $8, completed = $9, updated_at = now()
       where id = $1 and user_id = $2
       returning *`,
      [id, userId, row.task_id, row.mode, row.duration_minutes, row.distraction_count, row.start_time, row.end_time, row.completed]
    );
    return mapSession(result.rows[0]);
  }

  async finalizeFocusSession({ sessionId, userId, stoppedAt, distractionCount, computeRewards }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const lockResult = await client.query(
        'select * from focus_session where id = $1 for update',
        [sessionId]
      );
      const existingRow = lockResult.rows[0];
      if (!existingRow) {
        await client.query('ROLLBACK');
        return { status: 'not_found' };
      }
      if (existingRow.user_id !== userId) {
        await client.query('ROLLBACK');
        return { status: 'forbidden' };
      }
      if (existingRow.end_time !== null) {
        await client.query('ROLLBACK');
        return { status: 'already_finalized', session: mapSession(existingRow) };
      }

      const userResult = await client.query(
        'select * from app_user where id = $1 for update',
        [userId]
      );
      const userRow = userResult.rows[0];
      if (!userRow) {
        await client.query('ROLLBACK');
        return { status: 'user_not_found' };
      }

      const existingSession = mapSession(existingRow);
      const existingUser = mapUser(userRow);
      const rewards = computeRewards({ session: existingSession, user: existingUser });

      const sessionUpdate = await client.query(
        `update focus_session
         set end_time = $3, completed = $4, distraction_count = $5, updated_at = now()
         where id = $1 and user_id = $2 and end_time is null
         returning *`,
        [sessionId, userId, stoppedAt, rewards.completed, distractionCount]
      );
      if (!sessionUpdate.rows[0]) {
        await client.query('ROLLBACK');
        return { status: 'already_finalized', session: existingSession };
      }

      const nextDiscipline = Math.max(0, (existingUser.disciplineScore || 0) + rewards.disciplineDelta);
      const nextXp = (existingUser.xp || 0) + rewards.xpAward;

      const userUpdate = await client.query(
        `update app_user
         set discipline_score = $2, xp = $3, level = $4, current_streak = $5, best_streak = $6, last_activity_date = $7, updated_at = now()
         where id = $1
         returning *`,
        [
          userId,
          nextDiscipline,
          nextXp,
          rewards.nextLevel,
          rewards.streak.currentStreak,
          rewards.streak.bestStreak,
          stoppedAt.slice(0, 10)
        ]
      );

      await client.query(
        `insert into discipline_score_history (id, user_id, source, source_id, delta, xp_award, total_discipline_score, total_xp, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          randomUUID(),
          userId,
          'focus-session',
          sessionId,
          rewards.disciplineDelta,
          rewards.xpAward,
          nextDiscipline,
          nextXp,
          stoppedAt
        ]
      );

      if (rewards.streak.recovered) {
        await client.query(
          `insert into streak_event (id, user_id, type, session_id, created_at) values ($1,$2,$3,$4,$5)`,
          [randomUUID(), userId, 'recovered', sessionId, stoppedAt]
        );
      }

      await client.query('COMMIT');

      return {
        status: 'finalized',
        session: mapSession(sessionUpdate.rows[0]),
        user: mapUser(userUpdate.rows[0]),
        disciplineDelta: rewards.disciplineDelta,
        xpAward: rewards.xpAward
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getMissionById(id) {
    const result = await this.pool.query('select * from task_mission where id = $1', [id]);
    return result.rows[0] ? mapMission(result.rows[0]) : null;
  }

  async createMission(payload) {
    const id = payload.id || randomUUID();
    const result = await this.pool.query(
      `insert into task_mission (id, user_id, mission_text, priority, target_date, completed, completed_at)
       values ($1,$2,$3,$4,$5,$6,$7)
       returning *`,
      [
        id,
        payload.userId,
        payload.missionText,
        payload.priority || 'medium',
        payload.targetDate,
        payload.completed || false,
        payload.completed ? new Date().toISOString() : null
      ]
    );
    return mapMission(result.rows[0]);
  }

  async updateMission(id, patch) {
    const existing = await this.pool.query('select * from task_mission where id = $1', [id]);
    if (!existing.rows[0]) return null;
    const nextCompleted = patch.completed ?? existing.rows[0].completed;
    const result = await this.pool.query(
      `update task_mission
       set mission_text = $2, priority = $3, target_date = $4, completed = $5, completed_at = $6, updated_at = now()
       where id = $1
       returning *`,
      [
        id,
        patch.missionText ?? existing.rows[0].mission_text,
        patch.priority ?? existing.rows[0].priority,
        patch.targetDate ?? existing.rows[0].target_date,
        nextCompleted,
        nextCompleted ? new Date().toISOString() : null
      ]
    );
    return mapMission(result.rows[0]);
  }

  async updateMissionForUser(id, userId, patch) {
    const existing = await this.pool.query('select * from task_mission where id = $1 and user_id = $2', [id, userId]);
    if (!existing.rows[0]) return null;
    const nextCompleted = patch.completed ?? existing.rows[0].completed;
    const result = await this.pool.query(
      `update task_mission
       set mission_text = $3, priority = $4, target_date = $5, completed = $6, completed_at = $7, updated_at = now()
       where id = $1 and user_id = $2
       returning *`,
      [
        id,
        userId,
        patch.missionText ?? existing.rows[0].mission_text,
        patch.priority ?? existing.rows[0].priority,
        patch.targetDate ?? existing.rows[0].target_date,
        nextCompleted,
        nextCompleted ? new Date().toISOString() : null
      ]
    );
    return mapMission(result.rows[0]);
  }

  async createRecall(payload) {
    const id = payload.id || randomUUID();
    const result = await this.pool.query(
      `insert into active_recall_log (id, user_id, task_description, recall_text, word_count, time_spent_seconds, success, quality_band)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       returning *`,
      [
        id,
        payload.userId,
        payload.taskDescription || null,
        payload.recallText,
        payload.wordCount,
        payload.timeSpentSeconds || 0,
        payload.success,
        payload.qualityBand || null
      ]
    );
    return mapRecall(result.rows[0]);
  }

  async createDisciplineHistory(payload) {
    const id = payload.id || randomUUID();
    const result = await this.pool.query(
      `insert into discipline_score_history (id, user_id, source, source_id, delta, xp_award, total_discipline_score, total_xp, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning *`,
      [id, payload.userId, payload.source, payload.sourceId || null, payload.delta, payload.xpAward || 0, payload.totalDisciplineScore, payload.totalXp, payload.createdAt]
    );
    return mapDisciplineHistory(result.rows[0]);
  }

  async createStreakEvent(payload) {
    const id = payload.id || randomUUID();
    await this.pool.query(
      `insert into streak_event (id, user_id, type, session_id, created_at) values ($1,$2,$3,$4,$5)`,
      [id, payload.userId, payload.type, payload.sessionId || null, payload.createdAt]
    );
    return { id, ...payload };
  }

  async getDashboard(userId) {
    const [userResult, sessionResult, missionResult, recallResult, historyResult] = await Promise.all([
      this.pool.query('select * from app_user where id = $1', [userId]),
      this.pool.query('select * from focus_session where user_id = $1 order by start_time desc limit 100', [userId]),
      this.pool.query('select * from task_mission where user_id = $1 order by target_date desc, created_at desc limit 25', [userId]),
      this.pool.query('select * from active_recall_log where user_id = $1 order by created_at desc limit 25', [userId]),
      this.pool.query('select * from discipline_score_history where user_id = $1 order by created_at desc limit 60', [userId])
    ]);

    if (!userResult.rows[0]) return null;

    return {
      user: mapUser(userResult.rows[0]),
      sessions: sessionResult.rows.map(mapSession),
      missions: missionResult.rows.map(mapMission),
      unlocks: recallResult.rows.map(mapRecall),
      disciplineHistory: historyResult.rows.map(mapDisciplineHistory)
    };
  }

  async getAnalyticsData(userId) {
    const [sessionResult, historyResult] = await Promise.all([
      this.pool.query('select * from focus_session where user_id = $1 order by start_time desc limit 365', [userId]),
      this.pool.query('select * from discipline_score_history where user_id = $1 order by created_at desc limit 365', [userId])
    ]);

    return {
      sessions: sessionResult.rows.map(mapSession),
      disciplineHistory: historyResult.rows.map(mapDisciplineHistory)
    };
  }

  toDbSessionPatch(patch) {
    return {
      task_id: patch.taskId,
      mode: patch.mode,
      duration_minutes: patch.durationMinutes,
      distraction_count: patch.distractionCount,
      start_time: patch.startTime,
      end_time: patch.endTime,
      completed: patch.completed
    };
  }

  async getUserFeatureEntitlement(userId, featureKey, nowIso = new Date().toISOString()) {
    const result = await this.pool.query(
      `select enabled, expires_at from user_feature_entitlements where user_id = $1 and feature_key = $2`,
      [userId, featureKey]
    );
    const row = result.rows[0];
    if (!row || !row.enabled) return false;
    if (row.expires_at && new Date(row.expires_at) <= new Date(nowIso)) return false;
    return true;
  }

  async setUserFeatureEntitlement({ userId, featureKey, enabled, grantedBy = 'system', expiresAt = null }) {
    const result = await this.pool.query(
      `insert into user_feature_entitlements (user_id, feature_key, enabled, granted_by, expires_at)
       values ($1, $2, $3, $4, $5)
       on conflict (user_id, feature_key) do update set
         enabled = excluded.enabled,
         granted_by = excluded.granted_by,
         expires_at = excluded.expires_at,
         updated_at = now()
       returning *`,
      [userId, featureKey, Boolean(enabled), grantedBy, expiresAt]
    );
    return result.rows[0];
  }

  async getCachedCoachInsight({ userId, cacheKey, nowIso = new Date().toISOString() }) {
    const result = await this.pool.query(
      `select cache_key, user_id, fingerprint, model, prompt_version, response_json, expires_at, created_at
       from ai_coach_cache
       where cache_key = $1 and user_id = $2 and expires_at > $3`,
      [cacheKey, userId, nowIso]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      cacheKey: row.cache_key,
      userId: row.user_id,
      fingerprint: row.fingerprint,
      model: row.model,
      promptVersion: row.prompt_version,
      response: row.response_json,
      expiresAt: row.expires_at,
      createdAt: row.created_at
    };
  }

  async setCachedCoachInsight({ cacheKey, userId, fingerprint, model, promptVersion, response, expiresAt }) {
    await this.pool.query(
      `insert into ai_coach_cache (cache_key, user_id, fingerprint, model, prompt_version, response_json, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (cache_key) do update set
         fingerprint = excluded.fingerprint,
         model = excluded.model,
         prompt_version = excluded.prompt_version,
         response_json = excluded.response_json,
         expires_at = excluded.expires_at,
         created_at = now()`,
      [cacheKey, userId, fingerprint, model, promptVersion, JSON.stringify(response), expiresAt]
    );
  }

  async getAiUsageSummary({ userId, nowIso = new Date().toISOString(), config }) {
    const nowDate = new Date(nowIso);
    const { dayKey, monthKey } = getPeriodKeys(nowDate);
    const userScope = `user:${userId}`;

    const [dayRes, monthRes, lastRes] = await Promise.all([
      this.pool.query(
        `select * from ai_usage_counters where scope = $1 and period_type = 'day' and period_key = $2`,
        [userScope, dayKey]
      ),
      this.pool.query(
        `select * from ai_usage_counters where scope = $1 and period_type = 'month' and period_key = $2`,
        [userScope, monthKey]
      ),
      this.pool.query(
        `select created_at from ai_usage_events where user_id = $1 and status = 'settled' and cache_hit = false order by created_at desc limit 1`,
        [userId]
      )
    ]);

    const mapCounter = (row) =>
      row
        ? {
            requestCount: Number(row.request_count || 0),
            reservedRequests: Number(row.reserved_requests || 0),
            totalTokens: Number(row.total_tokens || 0),
            reservedTokens: Number(row.reserved_tokens || 0)
          }
        : null;

    const entitled =
      config.aiCoachAccessMode === 'authenticated'
        ? true
        : await this.getUserFeatureEntitlement(userId, 'ai_coach', nowIso);

    return formatUserUsageSummary({
      dayCounter: mapCounter(dayRes.rows[0]),
      monthCounter: mapCounter(monthRes.rows[0]),
      lastEventAt: lastRes.rows[0]?.created_at || null,
      entitled,
      config,
      runtimeValidation: validateAiRuntimeConfig(config),
      nowDate
    });
  }

  async recoverStaleAiReservationsInTx(client, { userId = null, nowDate = new Date() }) {
    const nowIso = nowDate.toISOString();
    const expiredRes = userId
      ? await client.query(
          `select * from ai_usage_reservations
           where user_id = $1 and status = 'reserved' and expires_at is not null and expires_at <= $2
           for update`,
          [userId, nowIso]
        )
      : await client.query(
          `select * from ai_usage_reservations
           where status = 'reserved' and expires_at is not null and expires_at <= $1
           for update`,
          [nowIso]
        );

    let recovered = 0;
    for (const row of expiredRes.rows) {
      const keys = getPeriodKeys(new Date(row.created_at || nowIso));
      const userScope = `user:${row.user_id}`;
      const scopes = [
        ['global', 'day', keys.dayKey],
        ['global', 'month', keys.monthKey],
        [userScope, 'day', keys.dayKey],
        [userScope, 'minute', keys.minuteKey],
        [userScope, 'month', keys.monthKey]
      ].sort((a, b) => `${a[0]}|${a[1]}|${a[2]}`.localeCompare(`${b[0]}|${b[1]}|${b[2]}`));

      for (const [scope, pType, pKey] of scopes) {
        await client.query(
          `update ai_usage_counters
           set reserved_requests = greatest(0, reserved_requests - 1),
               reserved_tokens = greatest(0, reserved_tokens - $4),
               reserved_cost_usd = greatest(0, reserved_cost_usd - $5),
               request_count = request_count + 1,
               total_tokens = total_tokens + $4,
               estimated_cost_usd = estimated_cost_usd + $5,
               updated_at = now()
           where scope = $1 and period_type = $2 and period_key = $3`,
          [scope, pType, pKey, Number(row.reserved_tokens), Number(row.reserved_cost_usd)]
        );
      }

      await client.query(
        `update ai_usage_reservations
         set status = 'expired_ambiguous',
             outcome_reason = 'lease_expired_conservative_settlement',
             actual_total_tokens = reserved_tokens,
             actual_cost_usd = reserved_cost_usd,
             settled_at = now()
         where id = $1 and status = 'reserved'`,
        [row.id]
      );

      await client.query(
        `insert into ai_usage_events (id, user_id, provider, model, request_type, input_tokens, output_tokens, total_tokens, estimated_cost_usd, status, cache_hit, latency_ms, idempotency_key)
         values ($1,$2,$3,$4,$5,0,0,$6,$7,'expired_ambiguous',false,0,$8)`,
        [
          randomUUID(),
          row.user_id,
          row.provider,
          row.model,
          row.request_type,
          Number(row.reserved_tokens),
          Number(row.reserved_cost_usd),
          row.idempotency_key
        ]
      );
      recovered += 1;
    }

    return recovered;
  }

  async recoverStaleAiReservations({ userId = null, nowIso = new Date().toISOString() } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const recovered = await this.recoverStaleAiReservationsInTx(client, { userId, nowDate: new Date(nowIso) });
      await client.query('COMMIT');
      return recovered;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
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
    const nowDate = new Date(nowIso);
    const { minuteKey, dayKey, monthKey } = getPeriodKeys(nowDate);
    const leaseSeconds = Number.isInteger(config.aiReservationLeaseSeconds) ? config.aiReservationLeaseSeconds : 120;
    const expiresAt = new Date(nowDate.getTime() + leaseSeconds * 1000).toISOString();
    const userScope = `user:${userId}`;
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Serialize all reservation & idempotency checks per user via app_user row lock
      const userLock = await client.query(`select id from app_user where id = $1 for update`, [userId]);
      if (!userLock.rows[0]) {
        await client.query('ROLLBACK');
        return { status: 'user_not_found' };
      }

      await this.recoverStaleAiReservationsInTx(client, { userId, nowDate });

      if (idempotencyKey) {
        const dup = await client.query(
          `select * from ai_usage_reservations where user_id = $1 and idempotency_key = $2`,
          [userId, idempotencyKey]
        );
        if (dup.rows[0]) {
          await client.query('ROLLBACK');
          const r = dup.rows[0];
          return {
            status: 'duplicate',
            reservation: {
              id: r.id,
              userId: r.user_id,
              idempotencyKey: r.idempotency_key,
              status: r.status,
              response: r.response_json,
              settledAt: r.settled_at,
              createdAt: r.created_at
            }
          };
        }
      }

      if (config.aiCoachAccessMode === 'entitlement') {
        const entRes = await client.query(
          `select enabled, expires_at from user_feature_entitlements where user_id = $1 and feature_key = 'ai_coach'`,
          [userId]
        );
        const ent = entRes.rows[0];
        const ok = Boolean(ent && ent.enabled && (!ent.expires_at || new Date(ent.expires_at) > nowDate));
        if (!ok) {
          await client.query('ROLLBACK');
          return { status: 'entitlement_denied' };
        }
      }

      const activeRes = await client.query(
        `select count(*)::int as cnt from ai_usage_reservations
         where user_id = $1 and status = 'reserved' and (expires_at is null or expires_at > $2)`,
        [userId, nowIso]
      );
      if ((activeRes.rows[0]?.cnt || 0) >= config.aiMaxConcurrentRequestsPerUser) {
        await client.query('ROLLBACK');
        return { status: 'concurrent_limit' };
      }

      // Deterministic sorted lock acquisition order to prevent deadlocks
      const scopes = [
        ['global', 'day', dayKey],
        ['global', 'month', monthKey],
        [userScope, 'day', dayKey],
        [userScope, 'minute', minuteKey],
        [userScope, 'month', monthKey]
      ].sort((a, b) => `${a[0]}|${a[1]}|${a[2]}`.localeCompare(`${b[0]}|${b[1]}|${b[2]}`));

      for (const [scope, pType, pKey] of scopes) {
        await client.query(
          `insert into ai_usage_counters (scope, period_type, period_key) values ($1,$2,$3) on conflict do nothing`,
          [scope, pType, pKey]
        );
      }

      const locked = await client.query(
        `select * from ai_usage_counters
         where (scope = $1 and period_type = 'minute' and period_key = $2)
            or (scope = $1 and period_type = 'day' and period_key = $3)
            or (scope = $1 and period_type = 'month' and period_key = $4)
            or (scope = 'global' and period_type = 'day' and period_key = $3)
            or (scope = 'global' and period_type = 'month' and period_key = $4)
         order by scope, period_type, period_key
         for update`,
        [userScope, minuteKey, dayKey, monthKey]
      );

      const findC = (scope, pType) => locked.rows.find((r) => r.scope === scope && r.period_type === pType);
      const uMin = findC(userScope, 'minute');
      const uDay = findC(userScope, 'day');
      const uMonth = findC(userScope, 'month');
      const gDay = findC('global', 'day');
      const gMonth = findC('global', 'month');

      if (Number(uMin.request_count) + Number(uMin.reserved_requests) >= config.aiMaxRequestsPerMinute) {
        await client.query('ROLLBACK');
        return { status: 'rate_limit' };
      }
      if (Number(uDay.request_count) + Number(uDay.reserved_requests) >= config.aiMaxRequestsPerDay) {
        await client.query('ROLLBACK');
        return { status: 'user_daily_quota_exceeded' };
      }
      if (Number(uDay.total_tokens) + Number(uDay.reserved_tokens) + estimatedMaxTokens > config.aiUserDailyTokenLimit) {
        await client.query('ROLLBACK');
        return { status: 'user_daily_token_limit' };
      }
      if (Number(uMonth.total_tokens) + Number(uMonth.reserved_tokens) + estimatedMaxTokens > config.aiUserMonthlyTokenLimit) {
        await client.query('ROLLBACK');
        return { status: 'user_monthly_token_limit' };
      }
      if (Number(gDay.request_count) + Number(gDay.reserved_requests) >= config.aiGlobalDailyRequestLimit) {
        await client.query('ROLLBACK');
        return { status: 'global_quota_exceeded' };
      }
      if (
        Number(gDay.total_tokens) + Number(gDay.reserved_tokens) + estimatedMaxTokens > config.aiGlobalDailyTokenLimit ||
        Number(gMonth.total_tokens) + Number(gMonth.reserved_tokens) + estimatedMaxTokens > config.aiGlobalMonthlyTokenLimit
      ) {
        await client.query('ROLLBACK');
        return { status: 'global_quota_exceeded' };
      }
      if (
        Number.isFinite(config.aiGlobalDailyBudgetUsd) &&
        Number(gDay.estimated_cost_usd) + Number(gDay.reserved_cost_usd) + estimatedMaxCostUsd > config.aiGlobalDailyBudgetUsd
      ) {
        await client.query('ROLLBACK');
        return { status: 'global_budget_exceeded' };
      }

      for (const [scope, pType, pKey] of scopes) {
        await client.query(
          `update ai_usage_counters
           set reserved_requests = reserved_requests + 1,
               reserved_tokens = reserved_tokens + $4,
               reserved_cost_usd = reserved_cost_usd + $5,
               updated_at = now()
           where scope = $1 and period_type = $2 and period_key = $3`,
          [scope, pType, pKey, estimatedMaxTokens, estimatedMaxCostUsd]
        );
      }

      const reservationId = randomUUID();
      await client.query(
        `insert into ai_usage_reservations (id, user_id, idempotency_key, provider, model, request_type, status, reserved_tokens, reserved_cost_usd, expires_at)
         values ($1,$2,$3,$4,$5,$6,'reserved',$7,$8,$9)`,
        [reservationId, userId, idempotencyKey, provider, model, requestType, estimatedMaxTokens, estimatedMaxCostUsd, expiresAt]
      );

      await client.query('COMMIT');
      return {
        status: 'reserved',
        reservation: {
          id: reservationId,
          userId,
          idempotencyKey,
          provider,
          model,
          requestType,
          status: 'reserved',
          reservedTokens: estimatedMaxTokens,
          reservedCostUsd: estimatedMaxCostUsd,
          minuteKey,
          dayKey,
          monthKey
        }
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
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
    response = null,
    minuteKey,
    dayKey,
    monthKey
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const resLock = await client.query(
        `select * from ai_usage_reservations where id = $1 and user_id = $2 for update`,
        [reservationId, userId]
      );
      const row = resLock.rows[0];
      if (!row || row.status !== 'reserved') {
        await client.query('ROLLBACK');
        return row || null;
      }

      const created = new Date(row.created_at || Date.now());
      const keys = getPeriodKeys(created);
      const mKey = minuteKey || keys.minuteKey;
      const dKey = dayKey || keys.dayKey;
      const moKey = monthKey || keys.monthKey;
      const userScope = `user:${userId}`;

      const scopes = [
        [userScope, 'minute', mKey],
        [userScope, 'day', dKey],
        [userScope, 'month', moKey],
        ['global', 'day', dKey],
        ['global', 'month', moKey]
      ];

      for (const [scope, pType, pKey] of scopes) {
        await client.query(
          `update ai_usage_counters
           set reserved_requests = greatest(0, reserved_requests - 1),
               reserved_tokens = greatest(0, reserved_tokens - $4),
               reserved_cost_usd = greatest(0, reserved_cost_usd - $5),
               request_count = request_count + 1,
               input_tokens = input_tokens + $6,
               output_tokens = output_tokens + $7,
               total_tokens = total_tokens + $8,
               estimated_cost_usd = estimated_cost_usd + $9,
               updated_at = now()
           where scope = $1 and period_type = $2 and period_key = $3`,
          [
            scope,
            pType,
            pKey,
            Number(row.reserved_tokens),
            Number(row.reserved_cost_usd),
            actualInputTokens,
            actualOutputTokens,
            actualTotalTokens,
            actualCostUsd
          ]
        );
      }

      const updatedRes = await client.query(
        `update ai_usage_reservations
         set status = $3,
             outcome_reason = $4,
             actual_input_tokens = $5,
             actual_output_tokens = $6,
             actual_total_tokens = $7,
             actual_cost_usd = $8,
             response_json = $9,
             settled_at = now()
         where id = $1 and user_id = $2
         returning *`,
        [
          reservationId,
          userId,
          status,
          outcomeReason,
          actualInputTokens,
          actualOutputTokens,
          actualTotalTokens,
          actualCostUsd,
          response ? JSON.stringify(response) : null
        ]
      );

      await client.query(
        `insert into ai_usage_events (id, user_id, provider, model, request_type, input_tokens, output_tokens, total_tokens, estimated_cost_usd, status, cache_hit, latency_ms, idempotency_key)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          randomUUID(),
          userId,
          row.provider,
          row.model,
          row.request_type,
          actualInputTokens,
          actualOutputTokens,
          actualTotalTokens,
          actualCostUsd,
          status,
          Boolean(cacheHit),
          Math.max(0, Math.round(latencyMs)),
          row.idempotency_key
        ]
      );

      await client.query('COMMIT');
      return updatedRes.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = {
  PostgresRepository
};
