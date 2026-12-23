-- ============================================================================
-- AMTOLA CRYPTO SIGNALS BOT (ACSB) — AIBot Forensic Audit Tables
-- Migration: 20261222010000_aibot_forensic_tables.sql
--
-- Creates dedicated tables powering the standalone offline AIBot tab:
--   1. public.signals_history   (immutable entry snapshots incl. indicators_snapshot)
--   2. public.trades_portfolio  (locked 10%+ ROI outcomes & SL-before-10% flags)
--   3. public.postmortem_logs   (permanent saved Bengali + Markdown audit reports)
--
-- Safe & idempotent: preserves existing rows.
-- ============================================================================

-- 1. public.signals_history
create table if not exists public.signals_history (
  id text primary key,
  signal_id text unique,
  symbol text not null,
  direction text not null check (direction in ('LONG', 'SHORT')),
  timeframe text not null default '15M',
  entry_price double precision not null default 0,
  stop_loss double precision not null default 0,
  tp1 double precision not null default 0,
  recommended_leverage integer not null default 10,
  confluence_score numeric(6,2) not null default 0,
  smc_reason text,
  adx14 double precision,
  rsi14 double precision,
  volume_ratio double precision,
  ema20_stretch_pct double precision,
  htf_bias text,
  regime text,
  indicators_snapshot jsonb not null default '{}'::jsonb,
  date_key text not null default public.bst_date_key((extract(epoch from now()) * 1000)::bigint),
  entry_hour_bst integer not null default 0,
  created_at_ms bigint not null default (extract(epoch from now()) * 1000)::bigint,
  created_at timestamptz not null default now()
);

create index if not exists idx_signals_history_date_key on public.signals_history (date_key desc, created_at_ms desc);
create index if not exists idx_signals_history_symbol on public.signals_history (symbol, created_at_ms desc);
create index if not exists idx_signals_history_signal_id on public.signals_history (signal_id);

-- 2. public.trades_portfolio (Respects permanently locked 10%+ ROI policy)
create table if not exists public.trades_portfolio (
  id text primary key,
  signal_id text references public.signals_history(signal_id) on delete set null,
  symbol text not null,
  direction text not null check (direction in ('LONG', 'SHORT')),
  entry_price double precision not null default 0,
  exit_price double precision,
  stop_loss double precision,
  recommended_leverage integer not null default 10,
  confluence_score numeric(6,2) not null default 0,
  hit_10_pct_roi boolean not null default false,
  sl_hit_before_10 boolean not null default false,
  summary_bucket text not null default 'PENDING' check (summary_bucket in ('WIN', 'LOSS', 'PENDING')),
  roi_pct double precision not null default 0,
  peak_roi_pct double precision not null default 0,
  final_roi_pct double precision,
  close_reason text,
  root_cause text,
  date_key text not null default public.bst_date_key((extract(epoch from now()) * 1000)::bigint),
  created_at_ms bigint not null default (extract(epoch from now()) * 1000)::bigint,
  closed_at_ms bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_trades_portfolio_date_key on public.trades_portfolio (date_key desc, created_at_ms desc);
create index if not exists idx_trades_portfolio_symbol on public.trades_portfolio (symbol, created_at_ms desc);
create index if not exists idx_trades_portfolio_bucket on public.trades_portfolio (summary_bucket, date_key desc);

-- 3. public.postmortem_logs (Permanent Saved Forensic Reports)
create table if not exists public.postmortem_logs (
  id text primary key default ('pm_' || extract(epoch from now())::bigint || '_' || substr(md5(random()::text), 1, 8)),
  symbol text not null,
  outcome text not null,
  root_cause text not null,
  full_report text not null,
  intent text,
  date_filter text,
  created_at timestamptz not null default now()
);

create index if not exists idx_postmortem_logs_created_at on public.postmortem_logs (created_at desc);
create index if not exists idx_postmortem_logs_symbol on public.postmortem_logs (symbol, created_at desc);

-- 4. Row Level Security (Read-only for signals_history & trades_portfolio; insert for postmortem_logs)
alter table public.signals_history enable row level security;
alter table public.trades_portfolio enable row level security;
alter table public.postmortem_logs enable row level security;

drop policy if exists "Public read signals_history" on public.signals_history;
create policy "Public read signals_history"
  on public.signals_history for select
  to anon, authenticated
  using (true);

drop policy if exists "Service role full access signals_history" on public.signals_history;
create policy "Service role full access signals_history"
  on public.signals_history for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Public read trades_portfolio" on public.trades_portfolio;
create policy "Public read trades_portfolio"
  on public.trades_portfolio for select
  to anon, authenticated
  using (true);

drop policy if exists "Service role full access trades_portfolio" on public.trades_portfolio;
create policy "Service role full access trades_portfolio"
  on public.trades_portfolio for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Public read postmortem_logs" on public.postmortem_logs;
create policy "Public read postmortem_logs"
  on public.postmortem_logs for select
  to anon, authenticated
  using (true);

drop policy if exists "Public insert postmortem_logs" on public.postmortem_logs;
create policy "Public insert postmortem_logs"
  on public.postmortem_logs for insert
  to anon, authenticated
  with check (length(trim(symbol)) > 0 and length(trim(full_report)) > 0);

drop policy if exists "Service role full access postmortem_logs" on public.postmortem_logs;
create policy "Service role full access postmortem_logs"
  on public.postmortem_logs for all
  to service_role
  using (true)
  with check (true);

-- Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
