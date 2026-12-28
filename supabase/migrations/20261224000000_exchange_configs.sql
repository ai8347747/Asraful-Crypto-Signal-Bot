-- ============================================================================
-- Multi-Exchange Auto-Trading Manager Configuration Table
-- Migration: 20261224000000_exchange_configs.sql
--
-- Stores encrypted futures-only exchange credentials and global Master Kill
-- Switch state. All credential columns are strictly service-role-only via RLS
-- so browser/anon clients can never read encrypted or raw API secrets.
--
-- Safe & idempotent: preserves existing rows.
-- ============================================================================

create table if not exists public.exchange_configs (
  exchange text primary key check (
    exchange in ('__global__', 'bybit', 'binance', 'okx', 'bitget', 'gateio', 'kucoin', 'mexc')
  ),
  is_enabled boolean not null default false,
  master_enabled boolean not null default false,
  mode text not null default 'TESTNET' check (mode in ('TESTNET', 'LIVE')),
  api_key_encrypted text,
  api_secret_encrypted text,
  passphrase_encrypted text,
  api_key_hint text,
  position_size_usdt double precision not null default 50 check (position_size_usdt > 0 and position_size_usdt <= 1000000),
  max_leverage integer not null default 5 check (max_leverage between 1 and 10),
  connection_status text not null default 'DISCONNECTED' check (
    connection_status in ('CONNECTED', 'DISCONNECTED', 'ERROR')
  ),
  last_balance_usdt double precision,
  last_error text,
  last_tested_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_exchange_configs_enabled
  on public.exchange_configs (is_enabled, mode);

-- Seed default global kill switch (OFF/PAUSED) and 7 disabled TESTNET rows safely
insert into public.exchange_configs (exchange, is_enabled, master_enabled, mode, position_size_usdt, max_leverage, connection_status)
values
  ('__global__', false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('bybit',      false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('binance',    false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('okx',        false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('bitget',     false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('gateio',     false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('kucoin',     false, false, 'TESTNET', 50, 5, 'DISCONNECTED'),
  ('mexc',       false, false, 'TESTNET', 50, 5, 'DISCONNECTED')
on conflict (exchange) do nothing;

-- Strict Row Level Security: service_role ONLY (never expose encrypted keys to anon/authenticated)
alter table public.exchange_configs enable row level security;

drop policy if exists "Service role full access exchange_configs" on public.exchange_configs;
create policy "Service role full access exchange_configs"
  on public.exchange_configs for all
  to service_role
  using (true)
  with check (true);

-- Explicitly revoke direct client access as defense-in-depth
revoke all on table public.exchange_configs from anon, authenticated;
grant all on table public.exchange_configs to service_role;

-- Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
