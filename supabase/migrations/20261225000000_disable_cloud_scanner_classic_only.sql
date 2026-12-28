-- ============================================================================
-- AMTOLA CRYPTO SIGNALS BOT (ACSB) — Disable CLOUD_SCANNER & Enforce CLASSIC_SCANNER
-- Migration: 20261225000000_disable_cloud_scanner_classic_only.sql
--
-- Purpose:
--   1. Unschedule any pg_cron jobs invoking legacy signals-scanner / CLOUD_SCANNER.
--   2. Change table defaults from CLOUD_SCANNER to CLASSIC_SCANNER (5x leverage).
--   3. Reject CLOUD_SCANNER claims inside acquire_signal_dispatch_claim RPC.
--   4. Add BEFORE INSERT guard triggers on signals_history, trades_portfolio,
--      acsb_signals, and signal_dispatch_claims blocking CLOUD_SCANNER writes,
--      >5x leverage signals, and TradFi/non-crypto tickers while keeping all
--      historical rows intact and readable.
-- ============================================================================

-- 1. Unschedule any legacy pg_cron jobs that trigger signals-scanner / CLOUD_SCANNER / acsb-batch
do $$
declare
  v_job record;
begin
  if to_regclass('cron.job') is not null then
    for v_job in
      select jobid, jobname
      from cron.job
      where coalesce(jobname, '') ~* '(signals[-_]?scanner|cloud[-_]?scanner|acsb[-_]?scanner|acsb[-_]?batch|asraful_crypto_scanner)'
         or coalesce(command, '') ~* '(signals[-_]?scanner|cloud[-_]?scanner|acsb[-_]?batch|asraful_crypto_scanner)'
    loop
      begin
        perform cron.unschedule(v_job.jobid);
      exception when others then
        null;
      end;
    end loop;
  end if;
exception when others then
  null;
end $$;

-- 2. Update default source / owner_id / leverage to CLASSIC_SCANNER rules & ensure snapshot column
do $$
begin
  if to_regclass('public.acsb_signals') is not null then
    alter table public.acsb_signals
      add column if not exists indicators_snapshot jsonb not null default '{}'::jsonb;
    alter table public.acsb_signals alter column source set default 'CLASSIC_SCANNER';
    alter table public.acsb_signals alter column owner_id set default 'classic_scanner_bot';
    alter table public.acsb_signals alter column recommended_leverage set default 5;
  end if;

  if to_regclass('public.signals_history') is not null then
    alter table public.signals_history alter column recommended_leverage set default 5;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'signals_history' and column_name = 'source'
    ) then
      alter table public.signals_history alter column source set default 'CLASSIC_SCANNER';
    end if;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'signals_history' and column_name = 'owner_id'
    ) then
      alter table public.signals_history alter column owner_id set default 'classic_scanner_bot';
    end if;
  end if;

  if to_regclass('public.trades_portfolio') is not null then
    alter table public.trades_portfolio alter column recommended_leverage set default 5;
  end if;
end $$;

-- 3. Update acquire_signal_dispatch_claim RPC to hard-reject CLOUD_SCANNER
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
  v_owner_source text := upper(coalesce(p_owner_source, ''));
begin
  if v_owner_source = 'CLOUD_SCANNER' or lower(coalesce(p_signal_id, '')) like 'cloud_%' then
    return jsonb_build_object(
      'acquired', false,
      'reason', 'CLOUD_SCANNER_DISABLED',
      'signalId', p_signal_id,
      'ownerSource', v_owner_source
    );
  end if;

  insert into public.signal_dispatch_claims (
    signal_id, symbol, direction, owner_source, claim_status,
    acquired_at_ms, updated_at_ms, expires_at_ms, fence_token
  ) values (
    p_signal_id, upper(p_symbol), upper(p_direction), v_owner_source, 'SENDING',
    p_now_ms, p_now_ms, v_expires, 1
  )
  on conflict (signal_id) do nothing;

  if found then
    return jsonb_build_object(
      'acquired', true,
      'reason', 'NEW_CLAIM',
      'signalId', p_signal_id,
      'ownerSource', v_owner_source,
      'fenceToken', 1
    );
  end if;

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

  v_new_fence := v_existing.fence_token + 1;
  update public.signal_dispatch_claims
  set owner_source = v_owner_source,
      claim_status = 'SENDING',
      updated_at_ms = p_now_ms,
      expires_at_ms = v_expires,
      fence_token = v_new_fence,
      updated_at = now()
  where signal_id = p_signal_id;

  return jsonb_build_object(
    'acquired', true,
    'reason', case when v_existing.claim_status = 'FAILED' then 'FAILED_RETRY_RECLAIMED' else 'EXPIRED_CLAIM_RECOVERED' end,
    'signalId', p_signal_id,
    'ownerSource', v_owner_source,
    'fenceToken', v_new_fence
  );
end;
$$;

-- 4. BEFORE INSERT trigger enforcing CLASSIC_SCANNER-only new inserts (preserves all history)
create or replace function public.enforce_classic_scanner_only_insert()
returns trigger
language plpgsql
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_source text := upper(coalesce(v_row->>'source', v_row->>'owner_source', ''));
  v_owner_id text := lower(coalesce(v_row->>'owner_id', ''));
  v_id text := lower(coalesce(v_row->>'id', v_row->>'signal_id', ''));
  v_symbol text := upper(regexp_replace(coalesce(v_row->>'symbol', ''), '[^A-Za-z0-9]', '', 'g'));
  v_base text := regexp_replace(v_symbol, 'USDT$', '');
  v_lev double precision := null;
begin
  if v_source = 'CLOUD_SCANNER' or v_owner_id = 'cloud_scanner_bot' or v_id like 'cloud_%' then
    raise exception 'CLOUD_SCANNER is permanently disabled. Only CLASSIC_SCANNER may insert new signals.';
  end if;

  if (v_row ? 'recommended_leverage') and coalesce(v_row->>'recommended_leverage', '') ~ '^[0-9]+(\.[0-9]+)?$' then
    v_lev := (v_row->>'recommended_leverage')::double precision;
    if v_lev > 5 then
      raise exception 'CLASSIC_SCANNER max leverage cap is 5x (received %x).', v_lev;
    end if;
  end if;

  if v_symbol <> '' and v_base in (
    'INTC', 'CRML', 'USAR', 'CRCL', 'RKLB', 'BABA', 'HOOD', 'PLTR', 'GME', 'AMC',
    'TSLA', 'NVDA', 'AAPL', 'AMZN', 'GOOG', 'GOOGL', 'META', 'MSFT', 'NFLX', 'AMD',
    'COIN', 'MSTR', 'SPY', 'QQQ', 'TQQQ', 'SQQQ', 'SNDK', 'AVGO', 'MRVL', 'ORCL',
    'CRWV', 'ASTS', 'SNXX', 'MU', 'EWY', 'NBIS', 'AXTI', 'MRNA', 'SOXS', 'SAMSUNG',
    'ANTHROPIC', 'OPENAI', 'SPACEX', 'SPCX', 'SPX', 'SP500', 'NDX', 'DXY', 'BTCDOM',
    'XAU', 'XAG', 'PAXG', 'XAUT', 'GOLD', 'SILVER', 'CL', 'WTI', 'BRENT', 'OIL',
    'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDD', 'USDE', 'USD1', 'PYUSD'
  ) then
    raise exception 'TradFi / non-crypto ticker % is blocked by CLASSIC_SCANNER.', v_symbol;
  end if;

  return new;
end;
$$;

do $$
begin
  if to_regclass('public.signals_history') is not null then
    drop trigger if exists trg_block_cloud_scanner_signals_history on public.signals_history;
    create trigger trg_block_cloud_scanner_signals_history
      before insert on public.signals_history
      for each row execute function public.enforce_classic_scanner_only_insert();
  end if;

  if to_regclass('public.trades_portfolio') is not null then
    drop trigger if exists trg_block_cloud_scanner_trades_portfolio on public.trades_portfolio;
    create trigger trg_block_cloud_scanner_trades_portfolio
      before insert on public.trades_portfolio
      for each row execute function public.enforce_classic_scanner_only_insert();
  end if;

  if to_regclass('public.acsb_signals') is not null then
    drop trigger if exists trg_block_cloud_scanner_acsb_signals on public.acsb_signals;
    create trigger trg_block_cloud_scanner_acsb_signals
      before insert on public.acsb_signals
      for each row execute function public.enforce_classic_scanner_only_insert();
  end if;

  if to_regclass('public.signal_dispatch_claims') is not null then
    drop trigger if exists trg_block_cloud_scanner_dispatch_claims on public.signal_dispatch_claims;
    create trigger trg_block_cloud_scanner_dispatch_claims
      before insert on public.signal_dispatch_claims
      for each row execute function public.enforce_classic_scanner_only_insert();
  end if;
end $$;

notify pgrst, 'reload schema';
