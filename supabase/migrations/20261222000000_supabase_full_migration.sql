-- ============================================================================
-- ASRAFUL CRYPTO SIGNAL BOT — Full Firestore -> Supabase (Postgres + Realtime)
-- Migration: 20261222000000_supabase_full_migration.sql
--
-- Replaces Firestore collections:
--   1. signals                  -> public.acsb_signals
--   2. global_portfolio         -> public.global_portfolio_summary
--   3. indicator_weights        -> public.indicator_weights
--   4. Phase 10A Claim-First tx -> public.signal_dispatch_claims + atomic RPCs
--   5. device_tokens (FCM)      -> public.device_tokens
--
-- Run in Supabase SQL Editor (safe & idempotent; preserves existing rows).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. BST (Asia/Dhaka, UTC+6, no DST) Date Key Helper
-- ----------------------------------------------------------------------------
create or replace function public.bst_date_key(ts_ms bigint)
returns text
language sql
immutable
as $$
  select to_char(
    to_timestamp((coalesce(ts_ms, (extract(epoch from now()) * 1000)::bigint) / 1000.0) + 21600),
    'YYYY-MM-DD'
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. public.acsb_signals (Single Source of Truth for Signals)
-- ----------------------------------------------------------------------------
create table if not exists public.acsb_signals (
  id text primary key,
  symbol text not null,
  direction text not null check (direction in ('LONG', 'SHORT')),
  timeframe text not null default '15M',
  exchange text not null default 'Binance Futures',
  regime text not null default 'TRENDING',
  confidence integer not null check (confidence between 0 and 100),
  score numeric(6,2) not null default 0,
  data_quality_count integer not null default 0,
  entry_price double precision not null check (entry_price > 0),
  recommended_leverage integer not null check (recommended_leverage between 1 and 50),
  margin_mode text not null default 'CROSS',
  stop_loss double precision not null check (stop_loss > 0),
  original_stop_loss double precision not null check (original_stop_loss > 0),
  sl_basis_label text,
  tp1 double precision not null check (tp1 > 0),
  tp2 double precision not null check (tp2 > 0),
  tp3 double precision not null check (tp3 > 0),
  sl_distance_pct double precision not null default 0,
  sl_roi_pct double precision not null default 0,
  tp1_roi_pct double precision not null default 0,
  risk_reward_ratio text not null default '1:1.67',
  signal_tier text not null default 'HIGH_PROBABILITY',
  signal_status text not null default 'ACTIVE',
  telegram_status text not null default 'PENDING',
  telegram_message_id bigint,
  new_alert_sent boolean not null default false,
  roi_10_hit boolean not null default false,
  roi_10_hit_at bigint,
  tp1_hit boolean not null default false,
  tp1_hit_at bigint,
  tp2_hit boolean not null default false,
  tp3_hit boolean not null default false,
  tp_levels_hit integer[] not null default '{}',
  tp1_alert_sent boolean not null default false,
  tp2_alert_sent boolean not null default false,
  be_alert_sent boolean not null default false,
  sl_alert_sent boolean not null default false,
  sl_trailed_to_breakeven boolean not null default false,
  sl_hit_at bigint,
  sl_hit_price double precision,
  sl_hit_reason_summary text,
  time_stop_triggered boolean not null default false,
  time_stop_alert_at bigint,
  early_exit_reason text,
  roi_pct double precision not null default 0,
  peak_roi_pct double precision not null default 0,
  final_roi_pct double precision,
  max_favorable_excursion_pct double precision not null default 0,
  high_since_signal double precision not null default 0,
  low_since_signal double precision not null default 0,
  live_price double precision not null default 0,
  rsi14 double precision,
  adx14 double precision,
  ema20_stretch_pct double precision,
  volume_ratio double precision,
  htf_bias text,
  smc_reason text,
  formatted_bst_time text,
  close_reason text,
  closed_price double precision,
  closed_at bigint,
  source text not null default 'CLOUD_SCANNER',
  owner_id text not null default 'server_scanner_bot',
  shared_feed boolean not null default true,
  date_key text not null default public.bst_date_key((extract(epoch from now()) * 1000)::bigint),
  created_at_ms bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Safely add new columns if public.acsb_signals already existed from earlier Edge Function setup
alter table public.acsb_signals
  add column if not exists sl_basis_label text,
  add column if not exists roi_10_hit boolean not null default false,
  add column if not exists roi_10_hit_at bigint,
  add column if not exists tp_levels_hit integer[] not null default '{}',
  add column if not exists sl_hit_at bigint,
  add column if not exists sl_hit_price double precision,
  add column if not exists sl_hit_reason_summary text,
  add column if not exists time_stop_triggered boolean not null default false,
  add column if not exists time_stop_alert_at bigint,
  add column if not exists early_exit_reason text,
  add column if not exists source text not null default 'CLOUD_SCANNER',
  add column if not exists owner_id text not null default 'server_scanner_bot',
  add column if not exists shared_feed boolean not null default true,
  add column if not exists date_key text;

update public.acsb_signals
set date_key = public.bst_date_key(created_at_ms)
where date_key is null or date_key = '';

alter table public.acsb_signals
  alter column date_key set not null;

-- Keep date_key accurate and permanently lock roi_10_hit once true
create or replace function public.acsb_signals_before_write()
returns trigger
language plpgsql
as $$
begin
  if new.created_at_ms is null or new.created_at_ms <= 0 then
    new.created_at_ms := (extract(epoch from now()) * 1000)::bigint;
  end if;
  new.date_key := public.bst_date_key(new.created_at_ms);

  if tg_op = 'UPDATE' then
    -- Permanently lock roi_10_hit & tp1_hit once triggered (never reset on subsequent BE/SL)
    if coalesce(old.roi_10_hit, false) or coalesce(old.tp1_hit, false) or coalesce(old.peak_roi_pct, 0) >= 10 then
      new.roi_10_hit := true;
      new.roi_10_hit_at := coalesce(old.roi_10_hit_at, new.roi_10_hit_at, (extract(epoch from now()) * 1000)::bigint);
    end if;
    if coalesce(old.tp1_hit, false) then
      new.tp1_hit := true;
      new.tp1_hit_at := coalesce(old.tp1_hit_at, new.tp1_hit_at);
    end if;
    new.peak_roi_pct := greatest(coalesce(old.peak_roi_pct, 0), coalesce(new.peak_roi_pct, 0));
    new.max_favorable_excursion_pct := greatest(
      coalesce(old.max_favorable_excursion_pct, 0),
      coalesce(new.max_favorable_excursion_pct, 0)
    );
    if coalesce(new.peak_roi_pct, 0) >= 10 and not coalesce(new.roi_10_hit, false) then
      new.roi_10_hit := true;
      new.roi_10_hit_at := coalesce(new.roi_10_hit_at, (extract(epoch from now()) * 1000)::bigint);
    end if;
    new.updated_at := now();
  else
    if coalesce(new.peak_roi_pct, 0) >= 10 or coalesce(new.tp1_hit, false) then
      new.roi_10_hit := true;
      new.roi_10_hit_at := coalesce(new.roi_10_hit_at, new.created_at_ms);
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_acsb_signals_before_write on public.acsb_signals;
create trigger trg_acsb_signals_before_write
  before insert or update on public.acsb_signals
  for each row execute function public.acsb_signals_before_write();

create index if not exists idx_acsb_signals_status on public.acsb_signals (signal_status);
create index if not exists idx_acsb_signals_created_ms on public.acsb_signals (created_at_ms desc);
create index if not exists idx_acsb_signals_date_key on public.acsb_signals (date_key desc, created_at_ms desc);
create index if not exists idx_acsb_signals_symbol_dir on public.acsb_signals (symbol, direction, created_at_ms desc);
create index if not exists idx_acsb_signals_shared_created on public.acsb_signals (shared_feed, created_at_ms desc);

-- ----------------------------------------------------------------------------
-- 3. public.global_portfolio_summary (replaces global_portfolio collection)
--    id = 'summary'     -> live Today (Asia/Dhaka) snapshot
--    id = 'YYYY-MM-DD'  -> permanent daily historical snapshot
-- ----------------------------------------------------------------------------
create table if not exists public.global_portfolio_summary (
  id text primary key,
  date_key text not null,
  total_coins integer not null default 0,
  gainers_10_count integer not null default 0,
  loss_count integer not null default 0,
  pending_count integer not null default 0,
  resolved_count integer not null default 0,
  total_signals_all_time integer not null default 0,
  active_signals_count integer not null default 0,
  tp_hit_count integer not null default 0,
  sl_hit_count integer not null default 0,
  win_rate_pct double precision not null default 0,
  net_roi_pct double precision not null default 0,
  avg_roi_pct double precision not null default 0,
  breakeven_early_exit_count integer not null default 0,
  long_wins integer not null default 0,
  long_total integer not null default 0,
  short_wins integer not null default 0,
  short_total integer not null default 0,
  best_coin_symbol text,
  best_coin_roi_pct double precision,
  worst_coin_symbol text,
  worst_coin_roi_pct double precision,
  shared_feed boolean not null default true,
  owner_id text not null default 'server_scanner_bot',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_global_portfolio_date_key on public.global_portfolio_summary (date_key desc);

-- ----------------------------------------------------------------------------
-- 4. public.indicator_weights (replaces indicator_weights collection)
-- ----------------------------------------------------------------------------
create table if not exists public.indicator_weights (
  indicator_id text primary key,
  wins integer not null default 0,
  losses integer not null default 0,
  false_vetoes integer not null default 0,
  correct_vetoes integer not null default 0,
  historical_win_rate_pct double precision not null default 65,
  regime_fit_pct double precision not null default 68,
  hybrid_weight_score double precision not null default 66,
  false_veto_rate_pct double precision not null default 0,
  needs_calibration boolean not null default false,
  vote_weight double precision not null default 1.0,
  shared_feed boolean not null default true,
  owner_id text not null default 'server_scanner_bot',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. public.signal_dispatch_claims (Phase 10A Atomic Claim-First Lock)
-- ----------------------------------------------------------------------------
create table if not exists public.signal_dispatch_claims (
  signal_id text primary key,
  symbol text not null,
  direction text not null check (direction in ('LONG', 'SHORT')),
  owner_source text not null,
  claim_status text not null check (claim_status in ('SENDING', 'SENT', 'FAILED', 'PENDING')),
  telegram_message_id bigint,
  acquired_at_ms bigint not null,
  updated_at_ms bigint not null,
  expires_at_ms bigint not null,
  fence_token bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dispatch_claims_symbol_dir on public.signal_dispatch_claims (symbol, direction, acquired_at_ms desc);
create index if not exists idx_dispatch_claims_expires_ms on public.signal_dispatch_claims (expires_at_ms);

-- ----------------------------------------------------------------------------
-- 6. public.device_tokens (Optional: stores FCM push tokens without Firestore)
-- ----------------------------------------------------------------------------
create table if not exists public.device_tokens (
  id text primary key,
  token text not null unique,
  owner_id text not null default 'anonymous',
  enabled boolean not null default true,
  platform text not null default 'Web Push',
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 7. Atomic Phase 10A Claim-First RPC Functions (replaces Firestore runTransaction)
-- ----------------------------------------------------------------------------
create or replace function public.acquire_signal_dispatch_claim(
  p_signal_id text,
  p_symbol text,
  p_direction text,
  p_owner_source text,
  p_now_ms bigint,
  p_claim_ttl_ms bigint default 120000,
  p_failed_retry_cooldown_ms bigint default 60000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.signal_dispatch_claims%rowtype;
  v_new_fence bigint;
  v_expires bigint := p_now_ms + greatest(15000, least(600000, p_claim_ttl_ms));
  v_cooldown bigint := greatest(10000, least(600000, p_failed_retry_cooldown_ms));
begin
  -- Fast path: insert brand-new claim atomically
  insert into public.signal_dispatch_claims (
    signal_id, symbol, direction, owner_source, claim_status,
    acquired_at_ms, updated_at_ms, expires_at_ms, fence_token
  ) values (
    p_signal_id, upper(p_symbol), upper(p_direction), upper(p_owner_source), 'SENDING',
    p_now_ms, p_now_ms, v_expires, 1
  )
  on conflict (signal_id) do nothing;

  if found then
    return jsonb_build_object(
      'acquired', true,
      'reason', 'NEW_CLAIM',
      'signalId', p_signal_id,
      'ownerSource', upper(p_owner_source),
      'fenceToken', 1
    );
  end if;

  -- Existing row: lock row for atomic classification & optional reclaim
  select * into v_existing
  from public.signal_dispatch_claims
  where signal_id = p_signal_id
  for update;

  if v_existing.claim_status = 'SENT' then
    return jsonb_build_object(
      'acquired', false,
      'reason', 'ALREADY_SENT',
      'ownerSource', v_existing.owner_source
    );
  end if;

  if v_existing.claim_status = 'SENDING' and p_now_ms < v_existing.expires_at_ms then
    return jsonb_build_object(
      'acquired', false,
      'reason', 'CLAIM_IN_FLIGHT',
      'ownerSource', v_existing.owner_source,
      'remainingTtlMs', v_existing.expires_at_ms - p_now_ms
    );
  end if;

  if v_existing.claim_status = 'FAILED' and (p_now_ms - v_existing.updated_at_ms) < v_cooldown then
    return jsonb_build_object(
      'acquired', false,
      'reason', 'FAILED_RETRY_COOLDOWN',
      'ownerSource', v_existing.owner_source,
      'remainingCooldownMs', v_cooldown - (p_now_ms - v_existing.updated_at_ms)
    );
  end if;

  -- Expired SENDING claim, FAILED past cooldown, or PENDING: reclaim with incremented fence token
  v_new_fence := v_existing.fence_token + 1;
  update public.signal_dispatch_claims
  set
    owner_source = upper(p_owner_source),
    claim_status = 'SENDING',
    acquired_at_ms = p_now_ms,
    updated_at_ms = p_now_ms,
    expires_at_ms = v_expires,
    fence_token = v_new_fence,
    updated_at = now()
  where signal_id = p_signal_id;

  return jsonb_build_object(
    'acquired', true,
    'reason', case
      when v_existing.claim_status = 'SENDING' then 'EXPIRED_CLAIM_RECLAIMED'
      when v_existing.claim_status = 'FAILED' then 'FAILED_RETRY_RECLAIMED'
      else 'PENDING_RECLAIMED'
    end,
    'signalId', p_signal_id,
    'ownerSource', upper(p_owner_source),
    'fenceToken', v_new_fence
  );
end;
$$;

create or replace function public.finalize_signal_dispatch_claim(
  p_signal_id text,
  p_owner_source text,
  p_fence_token bigint,
  p_outcome_status text,
  p_telegram_message_id bigint default null,
  p_now_ms bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.signal_dispatch_claims%rowtype;
  v_now bigint := coalesce(p_now_ms, (extract(epoch from now()) * 1000)::bigint);
begin
  if upper(p_outcome_status) not in ('SENT', 'FAILED', 'PENDING') then
    raise exception 'Invalid outcome status: %', p_outcome_status;
  end if;

  select * into v_existing
  from public.signal_dispatch_claims
  where signal_id = p_signal_id
  for update;

  if not found then
    return jsonb_build_object('finalized', false, 'reason', 'CLAIM_MISSING');
  end if;

  if v_existing.claim_status = 'SENT' then
    return jsonb_build_object('finalized', false, 'reason', 'ALREADY_SENT');
  end if;

  if v_existing.owner_source <> upper(p_owner_source) or v_existing.fence_token <> p_fence_token then
    return jsonb_build_object('finalized', false, 'reason', 'OWNERSHIP_OR_FENCE_LOST');
  end if;

  update public.signal_dispatch_claims
  set
    claim_status = upper(p_outcome_status),
    telegram_message_id = coalesce(p_telegram_message_id, telegram_message_id),
    updated_at_ms = v_now,
    updated_at = now()
  where signal_id = p_signal_id;

  return jsonb_build_object('finalized', true, 'outcomeStatus', upper(p_outcome_status));
end;
$$;

-- Restrict RPC execution to service_role only
revoke all on function public.acquire_signal_dispatch_claim(text, text, text, text, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.finalize_signal_dispatch_claim(text, text, bigint, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.acquire_signal_dispatch_claim(text, text, text, text, bigint, bigint, bigint) to service_role;
grant execute on function public.finalize_signal_dispatch_claim(text, text, bigint, text, bigint, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS) Policies
--    Dashboard (anon / authenticated): read-only
--    Edge Function / Server Worker (service_role): full read/write
-- ----------------------------------------------------------------------------
alter table public.acsb_signals enable row level security;
alter table public.global_portfolio_summary enable row level security;
alter table public.indicator_weights enable row level security;
alter table public.signal_dispatch_claims enable row level security;
alter table public.device_tokens enable row level security;

drop policy if exists "Public read acsb_signals" on public.acsb_signals;
create policy "Public read acsb_signals"
  on public.acsb_signals for select
  to anon, authenticated
  using (shared_feed = true);

drop policy if exists "Service role full access acsb_signals" on public.acsb_signals;
create policy "Service role full access acsb_signals"
  on public.acsb_signals for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Public read global_portfolio_summary" on public.global_portfolio_summary;
create policy "Public read global_portfolio_summary"
  on public.global_portfolio_summary for select
  to anon, authenticated
  using (shared_feed = true);

drop policy if exists "Service role full access global_portfolio_summary" on public.global_portfolio_summary;
create policy "Service role full access global_portfolio_summary"
  on public.global_portfolio_summary for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Public read indicator_weights" on public.indicator_weights;
create policy "Public read indicator_weights"
  on public.indicator_weights for select
  to anon, authenticated
  using (shared_feed = true);

drop policy if exists "Service role full access indicator_weights" on public.indicator_weights;
create policy "Service role full access indicator_weights"
  on public.indicator_weights for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Service role full access signal_dispatch_claims" on public.signal_dispatch_claims;
create policy "Service role full access signal_dispatch_claims"
  on public.signal_dispatch_claims for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Service role full access device_tokens" on public.device_tokens;
create policy "Service role full access device_tokens"
  on public.device_tokens for all
  to service_role
  using (true)
  with check (true);

-- ----------------------------------------------------------------------------
-- 9. Helper Function: Recompute Today's BST Portfolio Summary directly in Postgres
-- ----------------------------------------------------------------------------
create or replace function public.refresh_global_portfolio_summary(
  p_now_ms bigint default null
)
returns public.global_portfolio_summary
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now bigint := coalesce(p_now_ms, (extract(epoch from now()) * 1000)::bigint);
  v_today_key text := public.bst_date_key(v_now);
  v_row public.global_portfolio_summary%rowtype;
begin
  with classified as (
    select
      date_key,
      direction,
      roi_pct,
      peak_roi_pct,
      final_roi_pct,
      sl_trailed_to_breakeven,
      time_stop_triggered,
      symbol,
      case
        when roi_10_hit = true or tp1_hit = true or coalesce(peak_roi_pct, 0) >= 10 then 'WIN_10'
        when upper(coalesce(signal_status, '')) in ('LOSS_SL', 'SL_HIT', 'SL HIT', 'LOSS', 'LOST', 'STOPPED')
          or upper(coalesce(close_reason, '')) = 'SL_HIT'
          or sl_alert_sent = true then 'LOSS'
        else 'PENDING'
      end as bucket
    from public.acsb_signals
    where shared_feed = true
  ),
  today_stats as (
    select
      count(*)::int as total_coins,
      count(*) filter (where bucket = 'WIN_10')::int as gainers_10_count,
      count(*) filter (where bucket = 'LOSS')::int as loss_count,
      count(*) filter (where bucket = 'PENDING')::int as pending_count,
      coalesce(sum(coalesce(final_roi_pct, roi_pct, 0)), 0) as net_roi_sum,
      count(*) filter (where sl_trailed_to_breakeven = true or time_stop_triggered = true)::int as be_count,
      count(*) filter (where direction = 'LONG' and bucket = 'WIN_10')::int as long_wins,
      count(*) filter (where direction = 'LONG')::int as long_total,
      count(*) filter (where direction = 'SHORT' and bucket = 'WIN_10')::int as short_wins,
      count(*) filter (where direction = 'SHORT')::int as short_total
    from classified
    where date_key = v_today_key
  ),
  all_time as (
    select
      count(*)::int as total_all,
      count(*) filter (where bucket = 'WIN_10')::int as tp_all,
      count(*) filter (where bucket = 'LOSS')::int as sl_all,
      count(*) filter (where bucket = 'PENDING')::int as active_all
    from classified
  )
  insert into public.global_portfolio_summary (
    id, date_key, total_coins, gainers_10_count, loss_count, pending_count, resolved_count,
    total_signals_all_time, active_signals_count, tp_hit_count, sl_hit_count,
    win_rate_pct, net_roi_pct, avg_roi_pct, breakeven_early_exit_count,
    long_wins, long_total, short_wins, short_total, updated_at
  )
  select
    'summary',
    v_today_key,
    t.total_coins,
    t.gainers_10_count,
    t.loss_count,
    t.pending_count,
    t.gainers_10_count + t.loss_count,
    a.total_all,
    a.active_all,
    a.tp_all,
    a.sl_all,
    case when (t.gainers_10_count + t.loss_count) > 0
      then round(((t.gainers_10_count::numeric / (t.gainers_10_count + t.loss_count)) * 100)::numeric, 1)::double precision
      else 0 end,
    round(t.net_roi_sum::numeric, 1)::double precision,
    case when t.total_coins > 0
      then round((t.net_roi_sum / t.total_coins)::numeric, 1)::double precision
      else 0 end,
    t.be_count,
    t.long_wins,
    t.long_total,
    t.short_wins,
    t.short_total,
    now()
  from today_stats t, all_time a
  on conflict (id) do update set
    date_key = excluded.date_key,
    total_coins = excluded.total_coins,
    gainers_10_count = excluded.gainers_10_count,
    loss_count = excluded.loss_count,
    pending_count = excluded.pending_count,
    resolved_count = excluded.resolved_count,
    total_signals_all_time = excluded.total_signals_all_time,
    active_signals_count = excluded.active_signals_count,
    tp_hit_count = excluded.tp_hit_count,
    sl_hit_count = excluded.sl_hit_count,
    win_rate_pct = excluded.win_rate_pct,
    net_roi_pct = excluded.net_roi_pct,
    avg_roi_pct = excluded.avg_roi_pct,
    breakeven_early_exit_count = excluded.breakeven_early_exit_count,
    long_wins = excluded.long_wins,
    long_total = excluded.long_total,
    short_wins = excluded.short_wins,
    short_total = excluded.short_total,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.refresh_global_portfolio_summary(bigint) from public, anon, authenticated;
grant execute on function public.refresh_global_portfolio_summary(bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 10. Enable Supabase Realtime (postgres_changes)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'acsb_signals'
    ) then
      alter publication supabase_realtime add table public.acsb_signals;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'global_portfolio_summary'
    ) then
      alter publication supabase_realtime add table public.global_portfolio_summary;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'indicator_weights'
    ) then
      alter publication supabase_realtime add table public.indicator_weights;
    end if;
  end if;
end;
$$;

-- Refresh PostgREST schema cache immediately after applying this migration
notify pgrst, 'reload schema';

