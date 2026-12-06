const path = require('node:path');

function parseAllowedOrigins(rawOrigin) {
  return String(rawOrigin || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function parseList(rawValue, fallback = []) {
  const items = String(rawValue || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

function parsePositiveIntOrInvalid(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num <= 0) {
    return Number.NaN;
  }
  return num;
}

function parseOptionalNumber(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return Number.NaN;
  }
  return Number(rawValue);
}

function createAppConfig(env = process.env) {
  const aiCoachModel = env.AI_COACH_MODEL || 'gpt-4.1-mini';
  const aiAllowedModels = parseList(env.AI_ALLOWED_MODELS, [aiCoachModel]);

  return {
    port: Number(env.PORT || env.API_PORT || 4001),
    dataFile: env.LOCK_AND_EARN_DATA_FILE || path.join(process.cwd(), 'backend', 'data', 'dev-db.local.json'),
    seedDataFile: env.LOCK_AND_EARN_SEED_FILE || path.join(process.cwd(), 'backend', 'data', 'dev-db.json'),
    databaseUrl: env.DATABASE_URL || '',
    databaseSslRootCert: env.DATABASE_SSL_ROOT_CERT || '',
    databaseSslRejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED,
    dbProvider: env.DB_PROVIDER || '',
    autoMigrate: env.AUTO_MIGRATE === 'true',
    openAiApiKey: env.OPENAI_API_KEY || '',
    frontendOrigin: env.FRONTEND_ORIGIN || '',
    appEnv: env.NODE_ENV || 'development',
    firebaseProjectId: env.FIREBASE_PROJECT_ID || '',
    firebaseClientEmail: env.FIREBASE_CLIENT_EMAIL || '',
    firebasePrivateKey: (env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    firebaseServiceAccountJson: env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
    googleApplicationCredentials: env.GOOGLE_APPLICATION_CREDENTIALS || '',

    // Phase 2A / 2A.1: AI Coach & Cost Governance (disabled by default)
    aiCoachEnabled: env.AI_COACH_ENABLED === 'true',
    aiCoachAccessMode: env.AI_COACH_ACCESS_MODE === 'entitlement' ? 'entitlement' : 'authenticated',
    aiCoachModel,
    aiAllowedModels,
    aiMaxRequestsPerMinute: parsePositiveIntOrInvalid(env.AI_MAX_REQUESTS_PER_MINUTE, 2),
    aiMaxRequestsPerDay: parsePositiveIntOrInvalid(env.AI_MAX_REQUESTS_PER_DAY, 8),
    aiMaxInputTokens: parsePositiveIntOrInvalid(env.AI_MAX_INPUT_TOKENS, 2000),
    aiMaxOutputTokens: parsePositiveIntOrInvalid(env.AI_MAX_OUTPUT_TOKENS, 400),
    aiUserDailyTokenLimit: parsePositiveIntOrInvalid(env.AI_USER_DAILY_TOKEN_LIMIT, 20000),
    aiUserMonthlyTokenLimit: parsePositiveIntOrInvalid(env.AI_USER_MONTHLY_TOKEN_LIMIT, 100000),
    aiCacheTtlSeconds: parsePositiveIntOrInvalid(env.AI_CACHE_TTL_SECONDS, 6 * 60 * 60),
    aiMaxConcurrentRequestsPerUser: parsePositiveIntOrInvalid(env.AI_MAX_CONCURRENT_REQUESTS_PER_USER, 1),
    aiReservationLeaseSeconds: parsePositiveIntOrInvalid(env.AI_RESERVATION_LEASE_SECONDS, 120),
    aiGlobalDailyRequestLimit: parsePositiveIntOrInvalid(env.AI_GLOBAL_DAILY_REQUEST_LIMIT, 500),
    aiGlobalDailyTokenLimit: parsePositiveIntOrInvalid(env.AI_GLOBAL_DAILY_TOKEN_LIMIT, 1000000),
    aiGlobalMonthlyTokenLimit: parsePositiveIntOrInvalid(env.AI_GLOBAL_MONTHLY_TOKEN_LIMIT, 10000000),
    aiGlobalDailyBudgetUsd: parseOptionalNumber(env.AI_GLOBAL_DAILY_BUDGET_USD),
    aiInputPriceUsdPer1MTokens: parseOptionalNumber(env.AI_INPUT_PRICE_USD_PER_1M_TOKENS),
    aiOutputPriceUsdPer1MTokens: parseOptionalNumber(env.AI_OUTPUT_PRICE_USD_PER_1M_TOKENS)
  };
}

function validateAppConfig(config) {
  const isProd = config.appEnv === 'production';
  const origins = parseAllowedOrigins(config.frontendOrigin);

  if (isProd) {
    if (origins.length === 0) {
      throw new Error('FRONTEND_ORIGIN must be explicitly configured in production (comma-separated origins, no wildcard).');
    }
    if (origins.includes('*')) {
      throw new Error('FRONTEND_ORIGIN cannot contain wildcard "*" in production.');
    }
  }

  return {
    allowedOrigins: origins.length > 0 ? origins : ['http://localhost:4200', 'http://127.0.0.1:4200']
  };
}

function validateAiRuntimeConfig(config) {
  if (!config.aiCoachEnabled) {
    return { ready: false, reason: 'AI_DISABLED' };
  }
  if (!config.openAiApiKey) {
    return { ready: false, reason: 'AI_PROVIDER_UNCONFIGURED' };
  }
  if (!config.aiAllowedModels.includes(config.aiCoachModel)) {
    return { ready: false, reason: 'AI_MODEL_NOT_ALLOWLISTED' };
  }

  const requiredPositiveQuotas = [
    config.aiMaxRequestsPerMinute,
    config.aiMaxRequestsPerDay,
    config.aiMaxInputTokens,
    config.aiMaxOutputTokens,
    config.aiUserDailyTokenLimit,
    config.aiUserMonthlyTokenLimit,
    config.aiCacheTtlSeconds,
    config.aiMaxConcurrentRequestsPerUser,
    config.aiReservationLeaseSeconds,
    config.aiGlobalDailyRequestLimit,
    config.aiGlobalDailyTokenLimit,
    config.aiGlobalMonthlyTokenLimit
  ];
  if (requiredPositiveQuotas.some((v) => !Number.isInteger(v) || v <= 0)) {
    return { ready: false, reason: 'AI_QUOTA_CONFIG_INVALID' };
  }

  if (
    !Number.isFinite(config.aiInputPriceUsdPer1MTokens) ||
    config.aiInputPriceUsdPer1MTokens <= 0 ||
    !Number.isFinite(config.aiOutputPriceUsdPer1MTokens) ||
    config.aiOutputPriceUsdPer1MTokens <= 0
  ) {
    return { ready: false, reason: 'AI_PRICING_NOT_CONFIGURED' };
  }
  if (!Number.isFinite(config.aiGlobalDailyBudgetUsd) || config.aiGlobalDailyBudgetUsd <= 0) {
    return { ready: false, reason: 'AI_GLOBAL_BUDGET_NOT_CONFIGURED' };
  }
  return { ready: true, reason: null };
}

module.exports = {
  createAppConfig,
  parseAllowedOrigins,
  validateAppConfig,
  validateAiRuntimeConfig
};
