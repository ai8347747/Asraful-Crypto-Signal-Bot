-- Additive observability foundation for the isolated NextGen scanner.
-- Does not alter or delete existing signal/history tables.
create table if not exists public.asraful_engine_runs (
  id text primary key,
  engine_version text not null,
  run_mode text not null default 'SHADOW' check (run_mode in ('SHADOW','PAPER')),
  status text not null check (status in ('STARTED','OK','DEGRADED','FAILED')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  symbols_seen integer not null default 0,
  symbols_evaluated integer not null default 0,
  candidates_observed integer not null default 0,
  diagnostics jsonb not null default '{}'::jsonb,
  error_code text
);
create index if not exists idx_asraful_engine_runs_started on public.asraful_engine_runs (started_at desc);
alter table public.asraful_engine_runs enable row level security;
revoke all on public.asraful_engine_runs from anon, authenticated;
grant all on public.asraful_engine_runs to service_role;
