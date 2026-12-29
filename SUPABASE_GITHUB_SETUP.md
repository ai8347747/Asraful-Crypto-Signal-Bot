# Supabase + GitHub deployment setup

This repository uses Supabase for PostgreSQL, Realtime and Edge Functions. GitHub Actions is the controlled deployment path. Cloudflare is not required for this architecture.

## Safety rules

- Work on `feat/supabase-github-only-20261229` until tests and Supabase project settings are verified.
- Never deploy from `main` just to test.
- Existing database rows and migrations must be preserved. Do not reset the project.
- The legacy `signals-scanner` function is disabled and must stay disabled.
- Do not enable exchange auto-trading. `AUTO_EXECUTION=false` and `LIVE_AUTO_EXECUTION=false` remain mandatory.
- The current CLASSIC_SCANNER Edge Function is an invocation-based job. Supabase Edge Functions do not provide a permanently running process or continuous outbound WebSocket scanner.

## GitHub Actions secrets

In GitHub repository Settings -> Secrets and variables -> Actions, add:

- `SUPABASE_ACCESS_TOKEN`: Supabase personal access token.
- `SUPABASE_PROJECT_REF`: project reference (not the database password or service-role key).

Never commit secrets or paste them into source files.

## Controlled Edge Function deployment

Open Actions -> “Supabase Deploy — Asraful Crypto” -> Run workflow. Select the branch `feat/supabase-github-only-20261229`. Select only the function(s) you intend to deploy. Both inputs default to false, so the workflow will not deploy anything unless explicitly selected.

The workflow deploys only the existing `classic-scanner` and/or `swift-function` functions. It does not run database migrations, reset data, deploy the disabled `signals-scanner`, or change production hosting.

## Database

Existing migrations are in `supabase/migrations`. Before applying them to a project, inspect the Supabase migration history and current schema. Never use `supabase db reset` on a project containing user data. Apply pending migrations only after confirming the target project and backup/restore plan.

## Runtime limitations

- Supabase PostgreSQL and Realtime are suitable for persistent signal records and dashboard updates.
- Edge Functions execute on invocation; they are not always-on daemons.
- GitHub Actions schedules are best-effort and may be delayed. They are not a substitute for a continuously connected market-data process.
- Every signal must include a source timestamp and pass a freshness check. If exchange data is stale or disconnected, the scanner must report disconnected and must not publish a signal.
- Triple AI provider keys belong in Supabase Edge Function secrets or another server-side secret store, never in browser code.
