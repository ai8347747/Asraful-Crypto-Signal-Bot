# Asraful NextGen Signal Engine — Foundation Plan

Status: foundation only; NOT deployed; no live signal generation enabled.

## Non-negotiable safety
- Preserve existing signal history and all existing tables.
- Do not delete legacy scanner source until the replacement passes acceptance tests and a rollback window.
- Auto-trading and exchange order placement remain disabled.
- Do not enable `signals-scanner`, `classic-scanner`, or `swift-function`.
- Telegram relay remains a notification-only service.
- Never claim a 75% win rate without out-of-sample and forward-test evidence.

## Target architecture
1. A new isolated Supabase Edge Function named `asraful-signal-engine`, invoked by a scheduled job.
2. Market-data adapters for Binance USD-M Futures and Bybit linear perpetuals, with timeouts, rate-limit handling, symbol normalization, and stale-data rejection.
3. Multi-timeframe evaluation (15m and 1h) with deterministic indicator/confluence calculations. AI agents may annotate or veto candidates but must not fabricate prices or bypass risk gates.
4. Persistent signal records and idempotency claims using the repository's existing schema only after schema compatibility is verified.
5. Lifecycle monitor for entry, TP and SL state transitions; each transition is persisted before notification.
6. Notification adapter calling the existing `telegram-relay` using a server-side secret. No browser token storage.
7. Heartbeat, scan diagnostics, retries, alerting, and stale-worker detection.

## Proposed validation gates
- Unit tests for indicator calculations, symbol filtering, signal direction, price precision, SL/TP geometry, and duplicate prevention.
- Historical backtest with fees, slippage, funding, delisted-symbol bias controls, and chronological train/validation/test splits.
- Walk-forward evaluation and paper-trading forward test.
- Report trade count, win rate, expectancy in R, profit factor, max drawdown, average hold time, and confidence intervals.
- 75% win rate is a research target, not a release condition or guarantee. A release requires positive out-of-sample expectancy and acceptable drawdown, not a win-rate threshold alone.

## Runtime and $0 constraint
Supabase Free may pause or constrain workloads and scheduled execution; it cannot be represented as guaranteed 24/7 uptime. Before production, verify the project's actual plan, scheduler availability, function limits, and invocation cadence. If true always-on uptime is mandatory, a continuously running host may be required and may not be free.

## Migration sequence
1. Inspect current schema, RLS, RPCs, and existing signal lifecycle semantics.
2. Implement the isolated engine and additive migrations on this branch.
3. Run static checks and unit tests; keep deployment disabled.
4. Deploy in shadow mode and compare candidates without publishing.
5. Paper trade and validate lifecycle + Telegram delivery.
6. Only after explicit approval, switch production dispatch; retain rollback path.
7. Archive legacy scanner code only after stable replacement operation; never delete historical data.

## Current repository facts
- `supabase/functions/telegram-relay` is enabled and only sends a text message to the configured Telegram chat.
- `signals-scanner`, `classic-scanner`, and `swift-function` are disabled in `supabase/config.toml`.
- `signals-scanner` is a tombstone and returns 410; it is not a viable scanner to re-enable.
- The existing `classic-scanner` and `swift-function` sources contain separate scanner implementations and must not be enabled blindly.
- `serverScannerWorker.ts` is an Express-process worker, not a Supabase always-on service.
