create table app_user (
  id text primary key,
  email text not null unique,
  display_name text,
  photo_url text,
  auth_provider text not null default 'google',
  discipline_score integer not null default 0,
  xp integer not null default 0,
  level integer not null default 1,
  current_streak integer not null default 0,
  best_streak integer not null default 0,
  last_activity_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table task_mission (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  mission_text text not null,
  priority text not null default 'medium',
  target_date date not null,
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_task_mission_user_target_date on task_mission(user_id, target_date);

create table focus_session (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  task_id text references task_mission(id) on delete set null,
  mode text not null default 'focus',
  duration_minutes integer not null,
  distraction_count integer not null default 0,
  start_time timestamptz not null,
  end_time timestamptz,
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_focus_session_user_start_time on focus_session(user_id, start_time desc);
create index idx_focus_session_user_completed on focus_session(user_id, completed);

create table active_recall_log (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  task_description text,
  recall_text text not null,
  word_count integer not null,
  time_spent_seconds integer not null default 0,
  success boolean not null,
  quality_band text,
  created_at timestamptz not null default now()
);

create index idx_active_recall_log_user_created_at on active_recall_log(user_id, created_at desc);

create table discipline_score_history (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  source text not null,
  source_id text,
  delta integer not null,
  xp_award integer not null default 0,
  total_discipline_score integer not null,
  total_xp integer not null,
  created_at timestamptz not null default now()
);

create index idx_discipline_score_history_user_created_at on discipline_score_history(user_id, created_at desc);

create table streak_event (
  id text primary key,
  user_id text not null references app_user(id) on delete cascade,
  type text not null,
  session_id text references focus_session(id) on delete set null,
  created_at timestamptz not null default now()
);

create index idx_streak_event_user_created_at on streak_event(user_id, created_at desc);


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
