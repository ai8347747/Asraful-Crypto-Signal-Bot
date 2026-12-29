# Cloudflare Worker Preview (isolated branch)

This branch is an isolated deployment experiment. It does not replace the existing production deployment.

## Current scope

- Serves the Vite-built frontend from Cloudflare static assets.
- Exposes /api/health and /api/runtime/status for deployment diagnostics.
- Returns HTTP 503 for other /api routes until their Node.js backend behavior is explicitly migrated.
- Reports market data as DISCONNECTED; it never fabricates live prices or signals.
- Hard-locks AUTO_EXECUTION=false and LIVE_AUTO_EXECUTION=false.

## Important

This is a frontend/worker deployment scaffold, not a production trading application. The existing Express scanner, exchange WebSocket clients, Python bridge, Triple AI provider calls, Telegram dispatch, persistence, and audit storage are not running in this Worker. Do not route production traffic to it and do not merge it as a production replacement.

Before production use, migrate and test each required API, data source, persistence path, auth boundary, and notification workflow. Confirm stale-data handling and all safety gates with automated tests.
