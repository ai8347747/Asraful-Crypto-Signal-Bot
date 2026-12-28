# 24/7 Always-On Deployment & Keep-Alive Guide

This project runs a **Server-First 24/7 CLASSIC_SCANNER engine**:
- **Express + Node 22 (`server.ts`)** serves the built React app and API routes.
- **24/7 Autonomous Scanner Worker (`serverScannerWorker.ts`)** maintains a direct live connection to Binance Futures (`wss://fstream.binance.com/ws/!miniTicker@arr` with REST fallbacks), runs the 60-second market scan with real-time Taker CVD, Spot-Perp Basis, Funding Rate + OI Delta, ATR-to-SL, and BTC 15m/1H Macro Regime gates, enforces max `5x` leverage, unlimited active trades, single `+10.0%` fee-adjusted Net ROI TP & `-5.0%` Net ROI SL (no break-even trailing), monitors outcomes every 20 seconds, and writes directly to Supabase `public.acsb_signals`.
- **Legacy Workers Disabled:** `CLOUD_SCANNER` (`asraful_crypto_scanner`, `acsb-batch` cron jobs, GitHub Actions workflows, and `/api/scanner/track-signal` / `/api/cloud-scanner*`) are permanently disabled.

---

## 1. Environment Variables
Set these in your hosting dashboard (never commit real secrets):

| Variable | Description |
| :--- | :--- |
| `PORT` | HTTP port (`3000` recommended; hosting platforms inject this automatically) |
| `NODE_ENV` | `production` |
| `DATA_DIR` | Persistent disk mount path (e.g. `/data`) so local fallback state survives restarts |
| `SUPABASE_URL` | Supabase project URL for `public.acsb_signals` persistence |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key used exclusively by the backend `CLASSIC_SCANNER` worker |
| `TELEGRAM_BOT_TOKEN` | Your Telegram Bot API token for 24/7 alerts |
| `TELEGRAM_CHAT_ID` | Destination Telegram channel/group/user chat ID |

---

## 2. Deploy Options

### Option A — Railway (Recommended Docker + Persistent Volume)
1. Push this repository to GitHub.
2. Create a **New Project → Deploy from GitHub Repo** on Railway (it auto-detects `Dockerfile`).
3. Add a **Volume** mounted at `/data` and set `DATA_DIR=/data`.
4. Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NODE_ENV=production`, and `PORT=3000` under **Variables**.
5. Set Healthcheck Path to `/api/health`.

### Option B — Render (Docker Web Service)
1. Create a **New Web Service** connected to your GitHub repo and choose **Docker** runtime.
2. Attach a **Persistent Disk** mounted at `/data` and set `DATA_DIR=/data`.
3. Set **Health Check Path** to `/api/health`.
4. Configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_CHAT_ID` in **Environment**.

### Option C — Linux VPS (Ubuntu + PM2 / Docker)
With Docker:
```bash
docker build -t acsb-bot .
docker run -d --name acsb-bot --restart unless-stopped \
  -p 3000:3000 \
  -v acsb_data:/data \
  -e DATA_DIR=/data \
  -e SUPABASE_URL="https://YOUR_PROJECT.supabase.co" \
  -e SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY" \
  -e TELEGRAM_BOT_TOKEN="YOUR_TOKEN" \
  -e TELEGRAM_CHAT_ID="YOUR_CHAT_ID" \
  acsb-bot
```

---

## 3. Free-Tier Keep-Alive Setup
If deploying on a platform that sleeps on inactivity:
1. Create a free monitor in **UptimeRobot** or **Better Stack**.
2. Point an HTTP(S) `GET` monitor at `https://your-app-domain/api/health` every **5 minutes**.
3. `/api/health` returns HTTP `200` with live `CLASSIC_SCANNER` status, Binance Futures WebSocket status, last scan timestamp, active signals count, and uptime.
