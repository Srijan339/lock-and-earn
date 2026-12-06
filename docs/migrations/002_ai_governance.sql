-- Phase 2A: AI Coach Authorization, Usage Accounting, Reservations, and Caching

create table if not exists user_feature_entitlements (
  user_id text not null references app_user(id) on delete cascade,
  feature_key text not null,
  enabled boolean not null default false,
  granted_by text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, feature_key)
);

create table if not exists ai_usage_counters (
  scope text not null,
  period_type text not null,
  period_key text not null,
  request_count integer not null default 0,
  reserved_requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  total_tokens bigint not null default 0,
  reserved_tokens bigint not null default 0,
  estimated_cost_usd numeric(14, 8) not null default 0,
  reserved_cost_usd numeric(14, 8) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (scope, period_type, period_key)
);

create table if not exists ai_usage_reservations (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  idempotency_key text,
  provider text not null,
  model text not null,
  request_type text not null,
  status text not null,
  reserved_tokens integer not null default 0,
  reserved_cost_usd numeric(14, 8) not null default 0,
  actual_input_tokens integer not null default 0,
  actual_output_tokens integer not null default 0,
  actual_total_tokens integer not null default 0,
  actual_cost_usd numeric(14, 8) not null default 0,
  response_json jsonb,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create unique index if not exists idx_ai_res_user_idempotency
  on ai_usage_reservations(user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_ai_res_user_status
  on ai_usage_reservations(user_id, status, created_at desc);

create table if not exists ai_usage_events (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  provider text not null,
  model text not null,
  request_type text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  total_tokens integer not null default 0,
  estimated_cost_usd numeric(14, 8) not null default 0,
  status text not null,
  cache_hit boolean not null default false,
  latency_ms integer not null default 0,
  idempotency_key text,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_usage_events_user_created
  on ai_usage_events(user_id, created_at desc);

create table if not exists ai_coach_cache (
  cache_key text primary key,
  user_id text not null references app_user(id) on delete cascade,
  fingerprint text not null,
  model text not null,
  prompt_version text not null,
  response_json jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_coach_cache_user_expires
  on ai_coach_cache(user_id, expires_at desc);

alter table ai_usage_reservations add column if not exists expires_at timestamptz;
alter table ai_usage_reservations add column if not exists outcome_reason text;
create index if not exists idx_ai_res_status_expires on ai_usage_reservations(status, expires_at);
