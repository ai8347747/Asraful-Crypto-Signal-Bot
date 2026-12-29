# Asraful Crypto Signal Bot — Hybrid Operations

## Runtime ownership
- Persistent Node host (Railway/Render/VPS): runs `server.ts`, the existing scanner worker and exchange WebSocket clients. This is the only always-on market scanner.
- Supabase: PostgreSQL persistence and Realtime; retain existing RLS and data.
- Existing `swift-function`: canonical Telegram Edge Function; deploy this function only.
- GitHub Actions: CI/deploy and five-minute health checks. It must not run a second market scanner.
- Live App: browser uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

## GitHub Actions secrets
Create repository secrets:
- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_PROJECT_REF`
- `APP_BASE_URL` (public persistent Node service URL)

The workflow deploys only `supabase/functions/swift-function`. It does not run `supabase db push`, alter migrations, or enable legacy scanner functions.

## Persistent Node service secrets
Set on the worker host:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `AUTO_EXECUTION=false`
- `LIVE_AUTO_EXECUTION=false`

## Triple AI secrets (server only)
- `TRIPLE_AI_ENABLED=true`
- `TRIPLE_AI_MODE=production`
- `TRIPLE_AI_ACCESS_TOKEN`
- `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`
- `OPENAI_API_KEY`, `OPENAI_MODEL`
- `GEMINI_API_KEY`, `GEMINI_MODEL`
- `TRIPLE_AI_GATE_SCANNER=true` only after all provider secrets are present and tested.

The Triple AI gate is fail-closed and requires unanimous 3/3 direction, quant confluence >= 80, entry validation and no HIGH risk. Provider confidence is not a calibrated win probability.

## Telegram
The existing Edge Function reads `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` from Supabase Edge Function secrets. Configure the existing database INSERT webhook for `public.acsb_signals` to invoke `swift-function`; do not create another scanner.

## Live data and health
The persistent Node process owns continuous exchange WebSockets. GitHub Actions only polls `/api/health` and `/api/scanner/status` every five minutes. A healthy HTTP response alone is not proof of a live WebSocket; verify `wsConnected=true` and a recent `lastWsTickAt`.

## Safety and data preservation
- Auto Trading remains server-locked OFF; exchange order execution is not part of this integration.
- No database migration is automatically applied by this workflow.
- Existing Phase 10/10A flags, scanner ownership, signal history, user data and RLS policies are not changed.
- Never place provider or Supabase service-role keys in browser variables or commit them to Git.
