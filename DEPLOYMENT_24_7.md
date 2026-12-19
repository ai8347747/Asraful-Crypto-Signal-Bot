# 24/7 Always-On Deployment & Keep-Alive Guide

This project runs a **Server-First 24/7 engine**:
- **Express + Node 22 (`server.ts`)** serves the built React app and API routes.
- **24/7 Autonomous Scanner Worker (`serverScannerWorker.ts`)** maintains a direct live connection to Binance Futures (`wss://fstream.binance.com/ws/!miniTicker@arr` with REST fallbacks), runs the 60-second market scan and hard-veto filters, monitors `SL (BE ✓)`, Time-Stop (24 bars), TP1–TP8, and `SL HIT` every 20 seconds, records Post-Mortem audits, and dispatches deduplicated Telegram alerts even when all browser tabs are closed.
- **Python FastAPI Microservice (`python_quant/main.py`)** runs locally on port `8001` inside the same container/host.

---

## 1. Environment Variables
Set these in your hosting dashboard (never commit real secrets):

| Variable | Description |
| :--- | :--- |
| `PORT` | HTTP port (`3000` recommended; hosting platforms inject this automatically) |
| `NODE_ENV` | `production` |
| `DATA_DIR` | Persistent disk mount path (e.g. `/data`) so active signals & Post-Mortems survive restarts |
| `TELEGRAM_BOT_TOKEN` | Your Telegram Bot API token for 24/7 closed-browser alerts |
| `TELEGRAM_CHAT_ID` | Destination Telegram channel/group/user chat ID |
| `GEMINI_API_KEY` | Optional Gemini API key for AI trade analysis |

---

## 2. Deploy Options

### Option A — Railway (Recommended Docker + Persistent Volume)
1. Push this repository to GitHub.
2. Create a **New Project → Deploy from GitHub Repo** on Railway (it auto-detects `Dockerfile`).
3. Add a **Volume** mounted at `/data` and set `DATA_DIR=/data`.
4. Add `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NODE_ENV=production`, and `PORT=3000` under **Variables**.
5. Set Healthcheck Path to `/health`.

### Option B — Render (Docker Web Service)
1. Create a **New Web Service** connected to your GitHub repo and choose **Docker** runtime.
2. Attach a **Persistent Disk** mounted at `/data` and set `DATA_DIR=/data`.
3. Set **Health Check Path** to `/health`.
4. Configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in **Environment**.

### Option C — Linux VPS (Ubuntu + PM2 / Docker)
With Docker:
```bash
docker build -t asraful-bot .
docker run -d --name asraful-bot --restart unless-stopped \
  -p 3000:3000 \
  -v asraful_data:/data \
  -e DATA_DIR=/data \
  -e TELEGRAM_BOT_TOKEN="YOUR_TOKEN" \
  -e TELEGRAM_CHAT_ID="YOUR_CHAT_ID" \
  asraful-bot
```

Or directly on Ubuntu with Node 22 + Python 3:
```bash
python3 -m venv .venv && .venv/bin/pip install -r python_quant/requirements.txt
npm install && npm run build
DATA_DIR=./data TELEGRAM_BOT_TOKEN="..." TELEGRAM_CHAT_ID="..." pm2 start npm --name "asraful-bot" -- start
pm2 save
```

---

## 3. Free-Tier Keep-Alive Setup
If deploying on a platform that sleeps on inactivity:
1. Create a free monitor in **UptimeRobot** or **Better Stack**.
2. Point an HTTP(S) `GET` monitor at `https://your-app-domain/health` every **5 minutes**.
3. `/health` returns HTTP `200` with live worker status (`ONLINE`), Binance Futures WebSocket status, last scan timestamp, active signals count, and uptime.

---

## 4. Firebase Note (`asraful-crypto-signal`)
This app is wired to the user-owned Firebase project **`asraful-crypto-signal`** using the **`(default)`** Firestore database:
- **Client-side Firestore sync** (`onSnapshot`) reads live signals and `/global_portfolio/summary` directly from `asraful-crypto-signal`.
- **Server-side Admin SDK (`scanner.js`)** writes signals, outcomes, `/global_portfolio/summary`, and FCM mobile push notifications using `FIREBASE_SERVICE_ACCOUNT` for `asraful-crypto-signal`.
