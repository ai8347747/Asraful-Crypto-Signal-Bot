/**
 * Asraful Crypto Signal — 24/7 Dual-Channel Cloud Market Scanner (Node.js ES Module)
 *
 * 1. Scans Top 36 high-liquidity Binance Futures USDT pairs on 15m + 1H timeframes.
 * 2. Computes 1.4x ATR Structural Stop-Loss, Analysis-Based Auto-Leverage (3x–20x, ~6% ROI risk),
 *    and Exact +10% ROI TP1 target (10 / Leverage).
 * 3. For every qualified signal:
 *    a) Saves directly into Firebase Firestore (`signals` collection) so Signals & Portfolio stay synced.
 *    b) Sends formatted HTML alert to Telegram (`TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID`).
 *    c) Sends high-priority Mobile Push Notification (`sendEachForMulticast`) with sound & vibration
 *       to all enabled registration tokens in Firestore (`device_tokens` collection).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  buildCanonicalSignalId,
  executeClaimFirstDispatch,
  loadPhase10AConfig,
} from './shared/signalClaimReconciler.mjs';
import {
  computeBalancedRiskPlan,
  evaluateUnified20Confluence,
  loadPhase10UnifiedConfig,
} from './shared/unified20IndicatorEngine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scannerPkgPath = path.resolve(__dirname, 'scanner', 'package.json');
const scannerRequire = createRequire(
  fs.existsSync(scannerPkgPath) ? scannerPkgPath : import.meta.url
);
let initializeApp = null;
let cert = null;
let getApps = null;
let getApp = null;
let getFirestore = null;
let FieldValue = null;
let getMessaging = null;
let firebaseAdminAvailable = false;

try {
  ({ initializeApp, cert, getApps, getApp } = scannerRequire('firebase-admin/app'));
  ({ getFirestore, FieldValue } = scannerRequire('firebase-admin/firestore'));
  ({ getMessaging } = scannerRequire('firebase-admin/messaging'));
  firebaseAdminAvailable = true;
} catch {
  firebaseAdminAvailable = false;
}

const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || '').trim();
const FIREBASE_SERVICE_ACCOUNT_RAW = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
const PHASE10A_CONFIG = loadPhase10AConfig(process.env);
const PHASE10_UNIFIED_CONFIG = loadPhase10UnifiedConfig(process.env);

const TOP_PAIRS_LIMIT = 500;
const TIMEFRAMES = ['15m', '1h'];
const MIN_CONFIDENCE_HIGH_PROB = 74;
const MIN_CONFIDENCE_SNIPER = 80;
const MIN_SNIPER_VOL_RATIO = 1.25;
const HIGH_PROB_VOL_SPIKE = 2.0;
const MIN_PAIR_VOLUME_24H_USD = 1000000;
const MAX_SL_DISTANCE_PCT = 2.6;
const MIN_TP1_RR_RATIO = 1.25;
const MAX_ALERTS_PER_RUN = 6;
const MAX_EMA20_STRETCH_PCT = 2.0;
const MAX_ZSCORE_ANTI_CHASE = 2.1;
const MIN_ADX_TRENDING = 20;
const MAX_ADX_EXHAUSTION = 38;
const EXHAUSTION_RSI_LONG = 70;
const EXHAUSTION_RSI_SHORT = 30;

const BLOCKED_BASE_ASSETS = new Set([
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDD', 'USDE', 'USD1', 'PYUSD', 'USTC', 'AEUR',
  'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNH', 'HKD', 'KRW', 'TRY', 'BRL', 'MXN', 'ZAR', 'SGD',
  'PAXG', 'XAUT', 'CL', 'WTI', 'BRENT', 'USOIL', 'UKOIL', 'OIL', 'CRUDE', 'NATGAS', 'NG',
  'XAU', 'XAG', 'XPT', 'XPD', 'GOLD', 'SILVER', 'COPPER', 'PLATINUM',
  'SPX', 'SP500', 'NDX', 'NAS100', 'US30', 'DJI', 'RUT', 'VIX', 'DXY', 'BTCDOM', 'DEFI', 'ALL', 'FOOTBALL', 'BLUEBIRD',
  'KORU', 'SKHYNIX', 'TSLA', 'NVDA', 'AAPL', 'AMZN', 'GOOG', 'GOOGL', 'META', 'MSFT', 'NFLX', 'AMD',
  'COIN', 'MSTR', 'HOOD', 'SPY', 'QQQ', 'PLTR', 'GME', 'AMC',
]);

function loadAppletFirebaseConfig() {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch (err) {
    console.warn(`Unable to read firebase-applet-config.json: ${err.message}`);
  }
  return {};
}

function parseServiceAccount(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8');
      return JSON.parse(decoded);
    } catch {
      return null;
    }
  }
}

function initFirebaseAdmin() {
  if (!firebaseAdminAvailable || !initializeApp || !getFirestore || !getMessaging) {
    console.warn('firebase-admin is not installed in ./scanner — Firestore sync & FCM Mobile Push skipped.');
    return { db: null, messaging: null };
  }

  if (!FIREBASE_SERVICE_ACCOUNT_RAW) {
    console.warn('FIREBASE_SERVICE_ACCOUNT is not set — Firestore sync & FCM Mobile Push will be skipped.');
    return { db: null, messaging: null };
  }

  const serviceAccount = parseServiceAccount(FIREBASE_SERVICE_ACCOUNT_RAW);
  if (!serviceAccount || !serviceAccount.project_id) {
    console.warn('FIREBASE_SERVICE_ACCOUNT is invalid JSON — Firestore sync & FCM Mobile Push skipped.');
    return { db: null, messaging: null };
  }

  const appletConfig = loadAppletFirebaseConfig();
  const projectId = serviceAccount.project_id || appletConfig.projectId || 'asraful-crypto-signal';
  const explicitDbId = (process.env.FIREBASE_DATABASE_ID || '').trim();

  const app = getApps().length
    ? getApp()
    : initializeApp({
        credential: cert(serviceAccount),
        projectId,
      });

  // Connect to (default) Firestore database for asraful-crypto-signal unless FIREBASE_DATABASE_ID is explicitly set
  const db =
    explicitDbId && explicitDbId !== '(default)'
      ? getFirestore(app, explicitDbId)
      : getFirestore(app);
  const messaging = getMessaging(app);

  return { db, messaging };
}

function isValidFuturesUsdtPair(symbol) {
  if (!symbol || !symbol.endsWith('USDT')) return false;
  if (/(UP|DOWN|BEAR|BULL)USDT$/.test(symbol)) return false;
  const base = symbol.slice(0, -4);
  if (BLOCKED_BASE_ASSETS.has(base)) return false;
  return /^[A-Z0-9]{2,14}USDT$/.test(symbol);
}

function formatPrice(price) {
  if (!Number.isFinite(price) || price <= 0) return '0.00';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.05) return price.toFixed(5);
  return price.toFixed(6);
}

function roundPrice(price) {
  return Number(formatPrice(price));
}

function formatBangladeshTime(ts = Date.now()) {
  try {
    const datePart = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(ts));
    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(ts));
    return `${datePart} • ${timePart} (BST / UTC+6)`;
  } catch {
    const bstDate = new Date(ts + 6 * 3600 * 1000);
    return `${bstDate.toISOString().replace('T', ' ').slice(0, 19)} (BST / UTC+6)`;
  }
}

async function fetchJsonWithTimeout(url, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AsrafulCryptoSignalCloudScanner/2.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let cachedBinanceWhitelist = null;
const cachedBinanceTickSizes = new Map();
let cachedBybitTickSizes = { map: new Map(), expiresAt: 0 };

async function fetchBinanceCryptoPerpWhitelist() {
  const now = Date.now();
  if (cachedBinanceWhitelist && cachedBinanceWhitelist.expiresAt > now) {
    return cachedBinanceWhitelist.symbols;
  }
  try {
    const info = await fetchJsonWithTimeout('https://fapi.binance.com/fapi/v1/exchangeInfo', 8000);
    if (!Array.isArray(info?.symbols)) return cachedBinanceWhitelist?.symbols ?? null;
    const allowed = new Set();
    for (const s of info.symbols) {
      const subTypes = Array.isArray(s?.underlyingSubType) ? s.underlyingSubType : [];
      const isTradFi = subTypes.some((t) => /tradfi|equity|stock|commodity|forex|etf/i.test(String(t)));
      if (
        s?.status === 'TRADING' &&
        s?.quoteAsset === 'USDT' &&
        s?.contractType === 'PERPETUAL' &&
        s?.underlyingType === 'COIN' &&
        !isTradFi &&
        isValidFuturesUsdtPair(s.symbol)
      ) {
        allowed.add(s.symbol);
        const pf = Array.isArray(s?.filters)
          ? s.filters.find((f) => f?.filterType === 'PRICE_FILTER')
          : null;
        const tick = Number(pf?.tickSize);
        if (Number.isFinite(tick) && tick > 0) {
          cachedBinanceTickSizes.set(s.symbol, tick);
        }
      }
    }
    if (allowed.size >= 20) {
      cachedBinanceWhitelist = { symbols: allowed, expiresAt: now + 30 * 60_000 };
      return allowed;
    }
    return cachedBinanceWhitelist?.symbols ?? null;
  } catch {
    return cachedBinanceWhitelist?.symbols ?? null;
  }
}

async function fetchBybitTickSizesCached() {
  const now = Date.now();
  if (cachedBybitTickSizes.expiresAt > now && cachedBybitTickSizes.map.size > 0) {
    return cachedBybitTickSizes.map;
  }
  try {
    const res = await fetchJsonWithTimeout(
      'https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000',
      8000
    );
    const list = res?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      const next = new Map();
      for (const inst of list) {
        const sym = String(inst?.symbol || '').toUpperCase();
        const tick = Number(inst?.priceFilter?.tickSize);
        if (sym.endsWith('USDT') && Number.isFinite(tick) && tick > 0) {
          next.set(sym, tick);
        }
      }
      if (next.size > 0) {
        cachedBybitTickSizes = { map: next, expiresAt: now + 30 * 60_000 };
      }
    }
  } catch {
    // Keep any prior cache entry
  }
  return cachedBybitTickSizes.map;
}

async function resolveSymbolTickSize(symbol) {
  const sym = String(symbol || '').toUpperCase();
  if (!sym) return undefined;
  if (cachedBinanceTickSizes.has(sym)) return cachedBinanceTickSizes.get(sym);
  if (!cachedBinanceWhitelist || cachedBinanceWhitelist.expiresAt <= Date.now()) {
    await fetchBinanceCryptoPerpWhitelist();
    if (cachedBinanceTickSizes.has(sym)) return cachedBinanceTickSizes.get(sym);
  }
  const bybitMap = await fetchBybitTickSizesCached();
  return bybitMap.get(sym);
}

async function fetchTopLiquidUsdtPairs() {
  // 0. Primary: Binance Futures 24hr Tickers
  try {
    const rows = await fetchJsonWithTimeout("https://fapi.binance.com/fapi/v1/ticker/24hr");
    if (Array.isArray(rows) && rows.length > 0) {
      const pairs = rows
        .map((t) => {
          const symbol = String(t?.symbol || "").toUpperCase();
          if (!symbol.endsWith("USDT") || !isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(t.lastPrice);
          const quoteVolume = Number(t.quoteVolume);
          const priceChangePct = Number(t.priceChangePercent || 0);
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          return { symbol, lastPrice, quoteVolume, priceChangePct };
        })
        .filter(Boolean)
        .filter((p) => p.quoteVolume >= 1000000)
        .sort((a, b) => b.quoteVolume - a.quoteVolume)
        .slice(0, 500);
      if (pairs.length > 0) return pairs;
    }
  } catch (err) {
    console.warn(`Binance Futures ticker fetch failed (${err.message}), trying OKX fallback...`);
  }

  // 1. Primary (US/Cloud-safe): OKX V5 USDT-SWAP Perpetual Tickers
  try {
    const okx = await fetchJsonWithTimeout('https://www.okx.com/api/v5/market/tickers?instType=SWAP');
    const list = okx?.data;
    if (Array.isArray(list) && list.length > 0) {
      const pairs = list
        .map((t) => {
          const instId = String(t?.instId || '').toUpperCase();
          if (!instId.endsWith('-USDT-SWAP')) return null;
          const base = instId.replace(/-USDT-SWAP$/, '').replace(/[^A-Z0-9]/g, '');
          const symbol = `${base}USDT`;
          if (!isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(t.last);
          const open24h = Number(t.open24h || t.sodUtc0);
          const quoteVolume = Number(t.volCcy24h) * (Number.isFinite(lastPrice) ? lastPrice : 0);
          const priceChangePct =
            Number.isFinite(open24h) && open24h > 0 && Number.isFinite(lastPrice)
              ? ((lastPrice - open24h) / open24h) * 100
              : 0;
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          return {
            symbol,
            lastPrice,
            quoteVolume,
            priceChangePct: Number(priceChangePct.toFixed(2)),
            source: 'OKX SWAP',
          };
        })
        .filter((p) => p && p.quoteVolume >= MIN_PAIR_VOLUME_24H_USD)
        .sort((a, b) => b.quoteVolume - a.quoteVolume)
        .slice(0, TOP_PAIRS_LIMIT);
      if (pairs.length >= 15) return pairs;
    }
  } catch (err) {
    console.warn(`OKX SWAP ticker fetch failed (${err.message}), trying Gate.io Futures fallback...`);
  }

  // 2. Secondary (US/Cloud-safe): Gate.io USDT Perpetual Futures Tickers
  try {
    const gate = await fetchJsonWithTimeout('https://api.gateio.ws/api/v4/futures/usdt/tickers');
    if (Array.isArray(gate) && gate.length > 0) {
      const pairs = gate
        .map((t) => {
          const contract = String(t?.contract || '').toUpperCase();
          if (!contract.endsWith('_USDT')) return null;
          const symbol = contract.replace('_USDT', 'USDT').replace(/[^A-Z0-9]/g, '');
          if (!isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(t.last || t.mark_price);
          const quoteVolume = Number(t.volume_24h_settle || t.volume_24h_quote);
          const priceChangePct = Number(t.change_percentage) || 0;
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          return {
            symbol,
            lastPrice,
            quoteVolume,
            priceChangePct,
            source: 'Gate.io Futures',
          };
        })
        .filter((p) => p && p.quoteVolume >= MIN_PAIR_VOLUME_24H_USD)
        .sort((a, b) => b.quoteVolume - a.quoteVolume)
        .slice(0, TOP_PAIRS_LIMIT);
      if (pairs.length >= 10) return pairs;
    }
  } catch (err) {
    console.warn(`Gate.io Futures ticker fetch failed (${err.message}), trying CoinGecko fallback...`);
  }

  // 3. Tertiary (US/Cloud-safe): CoinGecko Market Cap / 24h Volume Leaders
  try {
    const cg = await fetchJsonWithTimeout(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=volume_desc&per_page=80&page=1&sparkline=false&price_change_percentage=24h'
    );
    if (Array.isArray(cg) && cg.length > 0) {
      const pairs = cg
        .map((c) => {
          const base = String(c?.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          const symbol = `${base}USDT`;
          if (!isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(c.current_price);
          const quoteVolume = Number(c.total_volume);
          const priceChangePct = Number(c.price_change_percentage_24h) || 0;
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          return {
            symbol,
            lastPrice,
            quoteVolume,
            priceChangePct: Number(priceChangePct.toFixed(2)),
            source: 'CoinGecko',
          };
        })
        .filter((p) => p && p.quoteVolume >= MIN_PAIR_VOLUME_24H_USD)
        .slice(0, TOP_PAIRS_LIMIT);
      if (pairs.length >= 10) return pairs;
    }
  } catch {
    // Optional legacy fallbacks below
  }

  // 4. Optional Fallback: Binance Futures
  try {
    const [data, cryptoWhitelist] = await Promise.all([
      fetchJsonWithTimeout('https://fapi.binance.com/fapi/v1/ticker/24hr'),
      fetchBinanceCryptoPerpWhitelist(),
    ]);
    if (Array.isArray(data) && data.length > 0) {
      const pairs = data
        .filter((t) => {
          if (!isValidFuturesUsdtPair(t.symbol) || Number(t.quoteVolume) < MIN_PAIR_VOLUME_24H_USD) return false;
          if (cryptoWhitelist && !cryptoWhitelist.has(t.symbol)) return false;
          return true;
        })
        .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
        .slice(0, TOP_PAIRS_LIMIT)
        .map((t) => ({
          symbol: t.symbol,
          lastPrice: Number(t.lastPrice),
          quoteVolume: Number(t.quoteVolume),
          priceChangePct: Number(t.priceChangePercent),
          source: 'Binance Futures',
        }));
      if (pairs.length >= 10) return pairs;
    }
  } catch {
    // Geo-blocked on US servers; silently try Bybit fallback
  }

  // 5. Optional Fallback: Bybit V5
  try {
    const bybit = await fetchJsonWithTimeout('https://api.bybit.com/v5/market/tickers?category=linear');
    const list = bybit?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      return list
        .filter((t) => isValidFuturesUsdtPair(t.symbol) && Number(t.turnover24h) >= MIN_PAIR_VOLUME_24H_USD)
        .sort((a, b) => Number(b.turnover24h) - Number(a.turnover24h))
        .slice(0, TOP_PAIRS_LIMIT)
        .map((t) => ({
          symbol: t.symbol,
          lastPrice: Number(t.lastPrice),
          quoteVolume: Number(t.turnover24h),
          priceChangePct: Number(t.price24hPcnt) * 100,
          source: 'Bybit V5',
        }));
    }
  } catch {
    // Unreachable
  }

  return [];
}

async function fetchCandles(symbol, interval, limit = 220) {
  const base = symbol.replace(/USDT$/, '').replace(/^1000/, '');
  const scale = /^1000[A-Z]/.test(symbol) ? 1000 : 1;

  // 0. Primary: Binance Futures Klines
  try {
    const rows = await fetchJsonWithTimeout(
      `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`
    );
    if (Array.isArray(rows) && rows.length >= 60) {
      return rows.map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
    }
  } catch {
    // Fallback to OKX / Gate.io / Bybit below
  }

  // 1. Primary (US/Cloud-safe): OKX V5 SWAP Candles
  try {
    const okxInst = `${base}-USDT-SWAP`;
    const okxBar = interval === '1h' ? '1H' : interval === '5m' ? '5m' : '15m';
    const res = await fetchJsonWithTimeout(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(okxInst)}&bar=${okxBar}&limit=${Math.min(limit, 300)}`
    );
    const rows = res?.data;
    if (Array.isArray(rows) && rows.length >= 60) {
      return rows
        .slice()
        .reverse()
        .map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]) * scale,
          high: Number(k[2]) * scale,
          low: Number(k[3]) * scale,
          close: Number(k[4]) * scale,
          volume: Number(k[5]),
        }));
    }
  } catch {
    // Fallback to Gate.io below
  }

  // 2. Secondary (US/Cloud-safe): Gate.io USDT Perpetual Candlesticks
  try {
    const gateContract = `${base}_USDT`;
    const gateTf = interval === '1h' ? '1h' : interval === '5m' ? '5m' : '15m';
    const rows = await fetchJsonWithTimeout(
      `https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(gateContract)}&interval=${gateTf}&limit=${Math.min(limit, 300)}`
    );
    if (Array.isArray(rows) && rows.length >= 60) {
      return rows
        .map((k) => ({
          time: Number(k.t) * 1000,
          open: Number(k.o) * scale,
          high: Number(k.h) * scale,
          low: Number(k.l) * scale,
          close: Number(k.c) * scale,
          volume: Number(k.v),
        }))
        .sort((a, b) => a.time - b.time);
    }
  } catch {
    // Optional legacy fallbacks below
  }

  // 3. Optional Fallback: Binance Futures
  try {
    const rows = await fetchJsonWithTimeout(
      `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`
    );
    if (Array.isArray(rows) && rows.length >= 60) {
      return rows.map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
    }
  } catch {
    // Optional fallback below
  }

  // 4. Optional Fallback: Bybit V5
  const bybitTf = interval === '1h' ? '60' : interval === '5m' ? '5' : '15';
  try {
    const res = await fetchJsonWithTimeout(
      `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${bybitTf}&limit=${limit}`
    );
    const list = res?.result?.list;
    if (Array.isArray(list) && list.length >= 60) {
      return list
        .slice()
        .reverse()
        .map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        }));
    }
  } catch {
    return [];
  }

  return [];
}

function calcEmaSeries(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = new Array(values.length).fill(values[0]);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcWilderRsi(closes, period = 14) {
  if (closes.length <= period) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function calcWilderAtrAndAdx(candles, period = 14) {
  const n = candles.length;
  if (n < period * 2) return { atr14: 0, adx14: 0, plusDi: 0, minusDi: 0 };

  const tr = [];
  const plusDm = [];
  const minusDm = [];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const highDiff = cur.high - prev.high;
    const lowDiff = prev.low - cur.low;
    tr.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
    plusDm.push(highDiff > lowDiff && highDiff > 0 ? highDiff : 0);
    minusDm.push(lowDiff > highDiff && lowDiff > 0 ? lowDiff : 0);
  }

  let atr = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let smoothPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothTr = tr.slice(0, period).reduce((a, b) => a + b, 0);

  const dxList = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < tr.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];

    const plusDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    lastPlusDi = plusDi;
    lastMinusDi = minusDi;
    const sum = plusDi + minusDi;
    dxList.push(sum > 0 ? (Math.abs(plusDi - minusDi) / sum) * 100 : 0);
  }

  let adx14 = dxList.slice(0, period).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(period, dxList.length));
  for (let i = period; i < dxList.length; i++) {
    adx14 = (adx14 * (period - 1) + dxList[i]) / period;
  }

  return { atr14: atr, adx14, plusDi: lastPlusDi, minusDi: lastMinusDi };
}

/**
 * 1. AI Volatility & Liquidation Cluster (`garchVolatility`) — pure OHLCV GARCH(1,1) on log returns.
 * var_t = 0.00001 + 0.1 * r_{t-1}^2 + 0.85 * var_{t-1}
 * volRatio = sqrt(var_t) / avgStdDev20
 */
function evaluateGarchVolatility(closed, _biasLong = true) {
  const n = Array.isArray(closed) ? closed.length : 0;
  if (n < 22) {
    return {
      key: 'ai_garch_liq',
      alias: 'garchVolatility',
      name: 'AI Volatility & Liquidation Cluster',
      state: 'NEUTRAL',
      vote: 'NEUTRAL',
      volRatio: 1,
      garchVolPct: 0,
      avgStdDev20Pct: 0,
      reading: 'Insufficient bars — GARCH NEUTRAL',
    };
  }

  // Compute log returns across closed candles
  const logReturns = [];
  for (let i = 1; i < n; i++) {
    const prevClose = Number(closed[i - 1].close);
    const curClose = Number(closed[i].close);
    if (prevClose > 0 && curClose > 0) {
      logReturns.push(Math.log(curClose / prevClose));
    } else {
      logReturns.push(0);
    }
  }

  // 20-period rolling standard deviation of log returns
  const retSlice20 = logReturns.slice(-20);
  const meanRet20 = retSlice20.reduce((s, r) => s + r, 0) / Math.max(1, retSlice20.length);
  const sampleVar20 =
    retSlice20.reduce((s, r) => s + (r - meanRet20) * (r - meanRet20), 0) /
    Math.max(1, retSlice20.length);
  const avgStdDev20 = Math.sqrt(Math.max(1e-12, sampleVar20));

  // Rolling GARCH(1,1) conditional variance: var_t = 0.00001 + 0.1 * r_{t-1}^2 + 0.85 * var_{t-1}
  let garchVar = sampleVar20 > 0 ? sampleVar20 : 0.0001;
  const garchStart = Math.max(1, logReturns.length - 40);
  for (let i = garchStart; i < logReturns.length; i++) {
    const rPrev = logReturns[i - 1];
    garchVar = 0.00001 + 0.1 * (rPrev * rPrev) + 0.85 * garchVar;
  }

  const garchStd = Math.sqrt(Math.max(0, garchVar));
  const volRatio = avgStdDev20 > 0 ? garchStd / avgStdDev20 : 1;

  const last = closed[n - 1];
  const body = Math.abs(last.close - last.open);
  const upperWick = Math.max(0, last.high - Math.max(last.open, last.close));
  const lowerWick = Math.max(0, Math.min(last.open, last.close) - last.low);
  const maxWick = Math.max(upperWick, lowerWick);

  // Recent swing high / low (previous 20 candles excluding current closed bar)
  const swingSlice = closed.slice(-21, -1);
  const swingHigh = swingSlice.length > 0 ? Math.max(...swingSlice.map((c) => c.high)) : last.high;
  const swingLow = swingSlice.length > 0 ? Math.min(...swingSlice.map((c) => c.low)) : last.low;

  let state = 'NEUTRAL';
  let vote = 'NEUTRAL';
  let reading = `GARCH volRatio ${volRatio.toFixed(2)}x (NEUTRAL)`;

  if (volRatio > 1.8 && maxWick >= 1.5 * Math.max(body, 1e-9)) {
    state = 'HIGH_VOL_CLUSTER';
    vote = 'HIGH_VOL_CLUSTER';
    reading = `volRatio ${volRatio.toFixed(2)}x > 1.8 with long rejection wick (HIGH_VOL_CLUSTER)`;
  } else if (volRatio > 1.2 && last.low < swingLow && last.close > swingLow) {
    state = 'BULLISH';
    vote = 'BULLISH';
    reading = `Low sweep ${roundPrice(swingLow)} reclaimed @ ${volRatio.toFixed(2)}x vol (BULLISH)`;
  } else if (volRatio > 1.2 && last.high > swingHigh && last.close < swingHigh) {
    state = 'BEARISH';
    vote = 'BEARISH';
    reading = `High sweep ${roundPrice(swingHigh)} rejected @ ${volRatio.toFixed(2)}x vol (BEARISH)`;
  }

  return {
    key: 'ai_garch_liq',
    alias: 'garchVolatility',
    name: 'AI Volatility & Liquidation Cluster',
    state,
    vote,
    volRatio: Number(volRatio.toFixed(2)),
    garchVolPct: Number((garchStd * 100).toFixed(3)),
    avgStdDev20Pct: Number((avgStdDev20 * 100).toFixed(3)),
    reading,
  };
}

/**
 * 2. PDH / PDL Liquidity Sweep Guard (`pdhPdlSweepGuard`) — prior 24h / daily candle high & low.
 */
function evaluatePdhPdlGuard(closed, _atr14, direction, htfCandles = null) {
  const n = Array.isArray(closed) ? closed.length : 0;
  if (n < 10) {
    return {
      key: 'check_pdh_pdl',
      alias: 'pdhPdlSweepGuard',
      name: 'PDH / PDL Liquidity Sweep Guard',
      state: 'CLEAR',
      vote: 'CLEAR',
      pdh: 0,
      pdl: 0,
      blocked: false,
      reading: 'Insufficient bars — PDH/PDL CLEAR',
    };
  }

  const last = closed[n - 1];

  // Derive PDH and PDL from prior 24h candles (1h preferred: bars -48..-24, else 15m rolling fallback)
  let prevDaySlice = [];
  if (Array.isArray(htfCandles) && htfCandles.length >= 49) {
    const closedHtf = htfCandles.slice(0, -1);
    prevDaySlice = closedHtf.slice(-48, -24);
  } else if (n >= 120) {
    prevDaySlice = closed.slice(-192, -96);
    if (prevDaySlice.length < 20) prevDaySlice = closed.slice(-96, -24);
  } else {
    const lookbackEnd = Math.max(10, n - 4);
    const lookbackStart = Math.max(0, lookbackEnd - 24);
    prevDaySlice = closed.slice(lookbackStart, lookbackEnd);
  }

  const pdh = prevDaySlice.length > 0 ? Math.max(...prevDaySlice.map((c) => c.high)) : last.high;
  const pdl = prevDaySlice.length > 0 ? Math.min(...prevDaySlice.map((c) => c.low)) : last.low;

  const isBullishSweep = last.low < pdl && last.close > pdl;
  const isBearishSweep = last.high > pdh && last.close < pdh;
  const distBelowPdhPct = pdh > 0 && last.close < pdh ? (pdh - last.close) / pdh : Infinity;
  const distAbovePdlPct = pdl > 0 && last.close > pdl ? (last.close - pdl) / pdl : Infinity;

  let state = 'CLEAR';
  let vote = 'NEUTRAL';
  let blocked = false;
  let reading = `PDH ${roundPrice(pdh)} / PDL ${roundPrice(pdl)} (CLEAR)`;

  if (isBullishSweep) {
    state = 'BULLISH';
    vote = 'BULLISH';
    reading = `BULLISH Sweep below PDL ${roundPrice(pdl)} & close back above`;
  } else if (isBearishSweep) {
    state = 'BEARISH';
    vote = 'BEARISH';
    reading = `BEARISH Sweep above PDH ${roundPrice(pdh)} & close back below`;
  } else if (direction === 'LONG' && distBelowPdhPct <= 0.003) {
    state = 'GUARD_BLOCK';
    vote = 'GUARD_BLOCK';
    blocked = true;
    reading = `Within ${(distBelowPdhPct * 100).toFixed(2)}% below PDH ${roundPrice(pdh)} (GUARD_BLOCK)`;
  } else if (direction === 'SHORT' && distAbovePdlPct <= 0.003) {
    state = 'GUARD_BLOCK';
    vote = 'GUARD_BLOCK';
    blocked = true;
    reading = `Within ${(distAbovePdlPct * 100).toFixed(2)}% above PDL ${roundPrice(pdl)} (GUARD_BLOCK)`;
  }

  return {
    key: 'check_pdh_pdl',
    alias: 'pdhPdlSweepGuard',
    name: 'PDH / PDL Liquidity Sweep Guard',
    state,
    vote,
    pdh: roundPrice(pdh),
    pdl: roundPrice(pdl),
    blocked,
    reading,
  };
}

/**
 * 3. Orderflow Absorption & Trapped Traders (`orderflowAbsorption`) — pure OHLCV wick + volume spike logic.
 * volRatio = currentVolume / smaVolume20
 * BULLISH: volRatio >= 1.5 && lowerWick >= 1.5 * body && close >= (high + low) / 2
 * BEARISH: volRatio >= 1.5 && upperWick >= 1.5 * body && close <= (high + low) / 2
 */
function evaluateOrderflowAbsorption(closed, volumeRatio) {
  const n = Array.isArray(closed) ? closed.length : 0;
  if (n < 5) {
    return {
      key: 'footprint_absorption',
      alias: 'orderflowAbsorption',
      name: 'Orderflow Absorption & Trapped',
      state: 'NEUTRAL',
      vote: 'NEUTRAL',
      volRatio: Number((volumeRatio || 1).toFixed(2)),
      body: 0,
      lowerWick: 0,
      upperWick: 0,
      reading: 'Insufficient bars — Absorption NEUTRAL',
    };
  }

  const last = closed[n - 1];
  const open = Number(last.open);
  const high = Number(last.high);
  const low = Number(last.low);
  const close = Number(last.close);
  const volRatio = Number(volumeRatio) || 1;
  const body = Math.abs(close - open);
  const lowerWick = Math.max(0, Math.min(open, close) - low);
  const upperWick = Math.max(0, high - Math.max(open, close));
  const midPrice = (high + low) / 2;

  let state = 'NEUTRAL';
  let vote = 'NEUTRAL';
  let reading = `Vol ${volRatio.toFixed(2)}x | L-Wick/Body ${(lowerWick / Math.max(body, 1e-9)).toFixed(2)} | U-Wick/Body ${(upperWick / Math.max(body, 1e-9)).toFixed(2)}`;

  if (volRatio >= 1.5 && lowerWick >= 1.5 * body && close >= midPrice) {
    state = 'BULLISH';
    vote = 'BULLISH';
    reading = `BULLISH Absorption (Trapped Shorts) — Vol ${volRatio.toFixed(2)}x, lowerWick>=1.5x body`;
  } else if (volRatio >= 1.5 && upperWick >= 1.5 * body && close <= midPrice) {
    state = 'BEARISH';
    vote = 'BEARISH';
    reading = `BEARISH Absorption (Trapped Longs) — Vol ${volRatio.toFixed(2)}x, upperWick>=1.5x body`;
  }

  return {
    key: 'footprint_absorption',
    alias: 'orderflowAbsorption',
    name: 'Orderflow Absorption & Trapped',
    state,
    vote,
    volRatio: Number(volRatio.toFixed(2)),
    body: roundPrice(body),
    lowerWick: roundPrice(lowerWick),
    upperWick: roundPrice(upperWick),
    reading,
  };
}

function analyzeCandles(candles, htfCandles = null) {
  if (!candles || candles.length < 65) return null;
  const closed = candles.slice(0, -1);
  const closes = closed.map((c) => c.close);
  const n = closed.length;
  const last = closed[n - 1];
  const prev = closed[n - 2];

  const ema9Arr = calcEmaSeries(closes, 9);
  const ema20Arr = calcEmaSeries(closes, 20);
  const ema21Arr = calcEmaSeries(closes, 21);
  const ema50Arr = calcEmaSeries(closes, 50);
  const ema200Arr = calcEmaSeries(closes, Math.min(200, n));

  const ema20 = ema20Arr[n - 1];
  const ema50 = ema50Arr[n - 1];
  const ema200 = ema200Arr[n - 1];

  const emaCrossLookback = Math.min(6, n - 2);
  let emaCrossBull = false;
  let emaCrossBear = false;
  for (let i = n - emaCrossLookback; i < n; i++) {
    if (ema9Arr[i - 1] <= ema21Arr[i - 1] && ema9Arr[i] > ema21Arr[i]) emaCrossBull = true;
    if (ema9Arr[i - 1] >= ema21Arr[i - 1] && ema9Arr[i] < ema21Arr[i]) emaCrossBear = true;
    if (ema20Arr[i - 1] <= ema50Arr[i - 1] && ema20Arr[i] > ema50Arr[i]) emaCrossBull = true;
    if (ema20Arr[i - 1] >= ema50Arr[i - 1] && ema20Arr[i] < ema50Arr[i]) emaCrossBear = true;
  }

  const rsi14 = calcWilderRsi(closes, 14);
  const prevRsi14 = calcWilderRsi(closes.slice(0, -1), 14);

  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalLine = calcEmaSeries(macdLine, 9);
  const macdCur = macdLine[n - 1];
  const macdSig = signalLine[n - 1];
  const macdHist = macdCur - macdSig;
  const prevMacdHist = macdLine[n - 2] - signalLine[n - 2];

  const { atr14, adx14, plusDi, minusDi } = calcWilderAtrAndAdx(closed, 14);
  if (!Number.isFinite(atr14) || atr14 <= 0) return null;

  const vwapSlice = closed.slice(-24);
  let pvSum = 0;
  let volSum = 0;
  for (const bar of vwapSlice) {
    const tp = (bar.high + bar.low + bar.close) / 3;
    pvSum += tp * bar.volume;
    volSum += bar.volume;
  }
  const vwap = volSum > 0 ? pvSum / volSum : last.close;
  const vol20Slice = closed.slice(-21, -1);
  const avgVol20 = vol20Slice.reduce((s, c) => s + c.volume, 0) / Math.max(1, vol20Slice.length);
  const volumeRatio = avgVol20 > 0 ? last.volume / avgVol20 : 1;

  const prev10 = closed.slice(-11, -1);
  const prev10High = Math.max(...prev10.map((c) => c.high));
  const prev10Low = Math.min(...prev10.map((c) => c.low));

  // Anti-Chase & Candle Quality Checks
  const candleRange = Math.max(1e-9, last.high - last.low);
  const candleBody = Math.abs(last.close - last.open);
  const bodyRatio = candleBody / candleRange;
  const upperWickRatio = (last.high - Math.max(last.open, last.close)) / candleRange;
  const lowerWickRatio = (Math.min(last.open, last.close) - last.low) / candleRange;
  const distFromEma20Atr = Math.abs(last.close - ema20) / Math.max(1e-9, atr14);

  // EMA Ribbon (20/50/200) Post-Mortem Audit Guards
  const slice20 = closes.slice(-20);
  const mean20 = slice20.reduce((s, v) => s + v, 0) / Math.max(1, slice20.length);
  const var20 = slice20.reduce((s, v) => s + (v - mean20) ** 2, 0) / Math.max(1, slice20.length);
  const stdDev20 = Math.sqrt(Math.max(0, var20));
  const zScore = stdDev20 > 0 ? (last.close - mean20) / stdDev20 : 0;
  const ema20StretchPct = ema20 > 0 ? (Math.abs(last.close - ema20) / ema20) * 100 : 0;
  const ribbonGapPct = ema50 > 0 ? (Math.abs(ema20 - ema50) / ema50) * 100 : 0;
  const ribbonTangled = ribbonGapPct < 0.15;

  const evalRibbonGuardForDir = (dir) => {
    const rawAligned =
      dir === 'LONG'
        ? last.close > ema20 && ema20 > ema50 && last.close > ema200
        : last.close < ema20 && ema20 < ema50 && last.close < ema200;
    const dirStretchBlocked =
      (dir === 'LONG' && last.close > ema20 && ema20StretchPct > 1.2) ||
      (dir === 'SHORT' && last.close < ema20 && ema20StretchPct > 1.2);
    const anyStretchExceeded = ema20StretchPct > 1.2;
    const dirZBlocked = (dir === 'LONG' && zScore > 1.5) || (dir === 'SHORT' && zScore < -1.5);
    const anyZExceeded = Math.abs(zScore) > 1.5;
    const lowAdxBlocked = adx14 < MIN_ADX_TRENDING;
    const flags = [];
    if (dirStretchBlocked) flags.push('EMA20_STRETCHED_WAIT_PULLBACK');
    if (dirZBlocked) flags.push('ZSCORE_ANTI_CHASE_BLOCKED');
    if (ribbonTangled) flags.push('NEUTRAL_TANGLED');
    if (anyStretchExceeded && !flags.includes('EMA20_STRETCHED_WAIT_PULLBACK')) {
      flags.push('EMA20_STRETCHED_WAIT_PULLBACK');
    }
    if (anyZExceeded && !flags.includes('ZSCORE_ANTI_CHASE_BLOCKED')) {
      flags.push('ZSCORE_ANTI_CHASE_BLOCKED');
    }
    if (lowAdxBlocked) flags.push('LOW_ADX_BLOCKED');
    const isAllowed =
      rawAligned && !ribbonTangled && !anyStretchExceeded && !anyZExceeded && !lowAdxBlocked;
    return {
      isAllowed,
      flag: flags[0] || 'NONE',
      flags,
      rawAligned,
    };
  };

  const emaGuardLong = evalRibbonGuardForDir('LONG');
  const emaGuardShort = evalRibbonGuardForDir('SHORT');

  const bullCandleConfirmed = last.close > last.open && bodyRatio >= 0.35 && upperWickRatio <= 0.42;
  const bearCandleConfirmed = last.close < last.open && bodyRatio >= 0.35 && lowerWickRatio <= 0.42;

  const bullPillars = [
    emaGuardLong.isAllowed,
    rsi14 >= 48 && rsi14 <= 64 && rsi14 >= prevRsi14 - 0.5,
    macdCur > macdSig && macdHist >= prevMacdHist,
    adx14 >= MIN_ADX_TRENDING && adx14 <= 52 && plusDi > minusDi,
    last.close >= vwap && volumeRatio >= MIN_SNIPER_VOL_RATIO,
    (last.close > prev.high && last.low >= prev10Low) || last.close > prev10High * 0.999,
  ];

  const bearPillars = [
    emaGuardShort.isAllowed,
    rsi14 >= 36 && rsi14 <= 52 && rsi14 <= prevRsi14 + 0.5,
    macdCur < macdSig && macdHist <= prevMacdHist,
    adx14 >= MIN_ADX_TRENDING && adx14 <= 52 && minusDi > plusDi,
    last.close <= vwap && volumeRatio >= MIN_SNIPER_VOL_RATIO,
    (last.close < prev.low && last.high <= prev10High) || last.close < prev10Low * 1.001,
  ];

  const bullCount = bullPillars.filter(Boolean).length;
  const bearCount = bearPillars.filter(Boolean).length;
  const direction = bullCount >= bearCount ? 'LONG' : 'SHORT';
  const passedCount = direction === 'LONG' ? bullCount : bearCount;
  const activeEmaGuard = direction === 'LONG' ? emaGuardLong : emaGuardShort;
  const emaAlignment = ribbonTangled
    ? 'NEUTRAL_TANGLED'
    : emaGuardLong.rawAligned
    ? 'BULLISH'
    : emaGuardShort.rawAligned
    ? 'BEARISH'
    : 'MIXED';

  let score = Math.round((passedCount / 6) * 74);
  if (adx14 >= MIN_ADX_TRENDING && adx14 <= MAX_ADX_EXHAUSTION) score += 7;
  else if (adx14 >= MIN_ADX_TRENDING && adx14 <= 52) score += 4;
  if (volumeRatio >= 2.0) score += 8;
  else if (volumeRatio >= MIN_SNIPER_VOL_RATIO) score += 5;
  if ((direction === 'LONG' && emaCrossBull) || (direction === 'SHORT' && emaCrossBear)) score += 3;
  if ((direction === 'LONG' && last.close > ema200 && ema50 >= ema200) || (direction === 'SHORT' && last.close < ema200 && ema50 <= ema200)) score += 4;
  score = Math.min(96, Math.max(0, score));

  const notOverextended =
    distFromEma20Atr <= 2.0 && ema20StretchPct <= 2.0 && Math.abs(zScore) <= 2.1;
  const candleQualityOk = direction === 'LONG' ? bullCandleConfirmed : bearCandleConfirmed;
  const rsiHealthy =
    direction === 'LONG'
      ? rsi14 >= 48 && rsi14 <= 64
      : rsi14 >= 36 && rsi14 <= 52;
  const htfTrendAligned = activeEmaGuard.isAllowed;

  const dmiAligned = direction === 'LONG' ? plusDi > minusDi : minusDi > plusDi;
  const adxExhaustionBlocked =
    adx14 > MAX_ADX_EXHAUSTION &&
    ((direction === 'LONG' && rsi14 >= EXHAUSTION_RSI_LONG) ||
      (direction === 'SHORT' && rsi14 <= EXHAUSTION_RSI_SHORT));

  // Execute the 3 audited OHLCV indicators on every scan cycle
  const garch = evaluateGarchVolatility(closed, direction === 'LONG');
  const pdhPdl = evaluatePdhPdlGuard(closed, atr14, direction, htfCandles);
  const absorption = evaluateOrderflowAbsorption(closed, volumeRatio);
  const diagnosticStatus = `GARCH=${garch.state}, PDH/PDL=${pdhPdl.state}, Absorption=${absorption.state}`;

  return {
    direction,
    passedCount,
    confidence: score,
    closePrice: last.close,
    atr14,
    adx14,
    plusDi,
    minusDi,
    rsi14,
    volumeRatio,
    emaCrossBull,
    emaCrossBear,
    emaAlignment,
    emaRibbonAllowed: activeEmaGuard.isAllowed,
    emaRibbonFlag: activeEmaGuard.flag,
    emaRibbonFlags: activeEmaGuard.flags,
    emaRibbonRawAligned: activeEmaGuard.rawAligned,
    ema20,
    mean20,
    stdDev20,
    ema20StretchPct,
    ribbonGapPct,
    zScore,
    aboveVwap: last.close >= vwap,
    htfTrendAligned,
    adxThresholdUsed: MIN_ADX_TRENDING,
    garch,
    pdhPdl,
    absorption,
    diagnosticStatus,
    entryQualityPassed:
      activeEmaGuard.isAllowed &&
      notOverextended &&
      candleQualityOk &&
      rsiHealthy &&
      htfTrendAligned &&
      adx14 >= MIN_ADX_TRENDING &&
      adx14 <= 52 &&
      dmiAligned &&
      !adxExhaustionBlocked,
  };
}

function checkAdxDmiFilters({ direction, adx14, plusDi, minusDi, rsi14 }) {
  const dir = direction === 'SHORT' ? 'SHORT' : 'LONG';
  const safeAdx = Number(adx14);
  const safePlusDi = Number(plusDi);
  const safeMinusDi = Number(minusDi);
  const safeRsi = Number(rsi14);

  // 1. Raise minimum ADX trending threshold to 25 (blocks weak trend / chop)
  if (!Number.isFinite(safeAdx) || safeAdx < MIN_ADX_TRENDING) {
    const adxText = Number.isFinite(safeAdx) ? safeAdx.toFixed(1) : '0.0';
    return {
      blocked: true,
      code: 'LOW_ADX_CHOP',
      reason: `Weak trend / low ADX chop (ADX: ${adxText} < ${MIN_ADX_TRENDING})`,
    };
  }

  // 2. Block late-chase exhaustion (ADX > 38 + extreme RSI >= 70 LONG / <= 30 SHORT)
  const isLongExhausted =
    dir === 'LONG' &&
    safeAdx > MAX_ADX_EXHAUSTION &&
    Number.isFinite(safeRsi) &&
    safeRsi >= EXHAUSTION_RSI_LONG;
  const isShortExhausted =
    dir === 'SHORT' &&
    safeAdx > MAX_ADX_EXHAUSTION &&
    Number.isFinite(safeRsi) &&
    safeRsi <= EXHAUSTION_RSI_SHORT;
  if (isLongExhausted || isShortExhausted) {
    return {
      blocked: true,
      code: 'ADX_RSI_EXHAUSTION',
      reason: `Exhausted trend / late-chase (ADX: ${safeAdx.toFixed(1)}, RSI: ${safeRsi.toFixed(1)})`,
    };
  }

  // 3. Require matching DMI direction (+DI > -DI for LONG, -DI > +DI for SHORT)
  const dmiAligned = dir === 'LONG' ? safePlusDi > safeMinusDi : safeMinusDi > safePlusDi;
  if (!dmiAligned) {
    return {
      blocked: true,
      code: 'DMI_MISMATCH',
      reason: `DMI direction mismatch (+DI: ${Number.isFinite(safePlusDi) ? safePlusDi.toFixed(1) : '0.0'}, -DI: ${Number.isFinite(safeMinusDi) ? safeMinusDi.toFixed(1) : '0.0'})`,
    };
  }

  return {
    blocked: false,
    code: null,
    reason: null,
  };
}

function checkAntiChaseFilters({ direction, close, ema20, mean20, stdDev20 }) {
  const dir = direction === 'SHORT' ? 'SHORT' : 'LONG';
  const safeClose = Number(close);
  const safeEma20 = Number(ema20);
  const safeMean20 = Number(mean20);
  const safeStd20 = Number(stdDev20);

  // 1. Directional Price vs EMA20 Stretch Limit (1.2% max)
  const directionalStretchPct =
    safeEma20 > 0 && Number.isFinite(safeClose)
      ? dir === 'LONG'
        ? ((safeClose - safeEma20) / safeEma20) * 100
        : ((safeEma20 - safeClose) / safeEma20) * 100
      : 0;
  const stretchExceeded = directionalStretchPct > MAX_EMA20_STRETCH_PCT;

  // 2. Z-Score Anti-Chase Filter (±1.5σ)
  const zScore =
    Number.isFinite(safeStd20) && safeStd20 > 0 && Number.isFinite(safeClose) && Number.isFinite(safeMean20)
      ? (safeClose - safeMean20) / safeStd20
      : 0;
  const zScoreExceeded =
    (dir === 'LONG' && zScore > MAX_ZSCORE_ANTI_CHASE) ||
    (dir === 'SHORT' && zScore < -MAX_ZSCORE_ANTI_CHASE);

  return {
    blocked: stretchExceeded || zScoreExceeded,
    stretchExceeded,
    zScoreExceeded,
    zScore,
    ema20StretchPct: directionalStretchPct,
    reason:
      stretchExceeded || zScoreExceeded
        ? `Overextended (Z-Score: ${zScore.toFixed(2)}, EMA20 stretch: ${directionalStretchPct.toFixed(1)}%)`
        : null,
  };
}

function buildSignalPackage({ pair, timeframe, evalPrimary, evalHtf, btcRegime }) {
  if (!evalPrimary) return null;

  // Strict Anti-Chase check on closed candle before qualification (logs EMA-aligned trend-lag rejections cleanly)
  const closedAntiChase = checkAntiChaseFilters({
    direction: evalPrimary.direction,
    close: evalPrimary.closePrice,
    ema20: evalPrimary.ema20,
    mean20: evalPrimary.mean20,
    stdDev20: evalPrimary.stdDev20,
  });
  if (closedAntiChase.blocked) {
    if (evalPrimary.emaRibbonRawAligned || evalPrimary.passedCount >= 4) {
      console.log(`Skipped ${pair.symbol}: ${closedAntiChase.reason}`);
    }
    return null;
  }

  // Strict ADX / DMI Trend Strength (14) check before qualification
  const adxCheck = checkAdxDmiFilters({
    direction: evalPrimary.direction,
    adx14: evalPrimary.adx14,
    plusDi: evalPrimary.plusDi,
    minusDi: evalPrimary.minusDi,
    rsi14: evalPrimary.rsi14,
  });
  if (adxCheck.blocked) {
    if (evalPrimary.emaRibbonRawAligned || evalPrimary.passedCount >= 4 || adxCheck.code === 'ADX_RSI_EXHAUSTION') {
      console.log(`Skipped ${pair.symbol}: ${adxCheck.reason}`);
    }
    return null;
  }

  if (!evalPrimary.entryQualityPassed || evalPrimary.passedCount < 5) return null;

  const entryPrice = pair.lastPrice > 0 ? pair.lastPrice : evalPrimary.closePrice;
  // Strict Anti-Chase check on live entry price BEFORE dispatching any signal
  const liveAntiChase = checkAntiChaseFilters({
    direction: evalPrimary.direction,
    close: entryPrice,
    ema20: evalPrimary.ema20,
    mean20: evalPrimary.mean20,
    stdDev20: evalPrimary.stdDev20,
  });
  if (liveAntiChase.blocked) {
    console.log(`Skipped ${pair.symbol}: ${liveAntiChase.reason}`);
    return null;
  }

  // Anti-slippage / anti-chase guard: reject if live price already ran >0.65% away from closed candle
  if (Math.abs(entryPrice - evalPrimary.closePrice) / Math.max(1e-9, evalPrimary.closePrice) > 0.0065) {
    return null;
  }

  const isLong = evalPrimary.direction === 'LONG';

  // Enforce strict 1H HTF trend alignment on ALL signals
  const htfMatches = evalHtf
    ? evalHtf.direction === evalPrimary.direction && evalHtf.htfTrendAligned
    : evalPrimary.htfTrendAligned;
  if (!htfMatches) return null;

  // Enforce Live BTC Market Regime Alignment on all altcoins
  if (pair.symbol !== 'BTCUSDT' && btcRegime) {
    if (isLong && btcRegime.blocksAltLong) return null;
    if (!isLong && btcRegime.blocksAltShort) return null;
  }

  const isSniper =
    evalPrimary.confidence >= MIN_CONFIDENCE_SNIPER &&
    evalPrimary.passedCount >= 5 &&
    evalPrimary.volumeRatio >= MIN_SNIPER_VOL_RATIO;
  const isHighProb =
    evalPrimary.confidence >= MIN_CONFIDENCE_HIGH_PROB &&
    evalPrimary.passedCount >= 5 &&
    evalPrimary.volumeRatio >= HIGH_PROB_VOL_SPIKE;

  if (!isSniper && !isHighProb) return null;

  const tier = isSniper ? 'SNIPER' : 'HIGH_PROBABILITY';

  // 1. Structural Stop-Loss (1.4x ATR) — reject excessive volatility > 2.6% SL distance
  const slDist = evalPrimary.atr14 * 1.4;
  const rawSl = isLong ? Math.max(0.00001, entryPrice - slDist) : entryPrice + slDist;
  const stopLoss = roundPrice(rawSl);
  const slDistancePct = Math.max(0.25, (Math.abs(entryPrice - stopLoss) / entryPrice) * 100);
  if (slDistancePct > MAX_SL_DISTANCE_PCT) return null;

  // 2. Analysis-Based Auto-Leverage: Math.round(6 / SL_Distance_%), clamped 3x–20x
  const leverage = Math.min(20, Math.max(3, Math.round(6 / slDistancePct)));
  const slRoiPct = -(slDistancePct * leverage);

  // 3. Exact +10% ROI Target (TP1): TP1_Distance_% = 10 / Leverage
  const tp1DistancePct = 10 / leverage;
  const rawTp1 = isLong
    ? entryPrice * (1 + tp1DistancePct / 100)
    : Math.max(0.00001, entryPrice * (1 - tp1DistancePct / 100));
  const tp1 = roundPrice(rawTp1);
  const tp1MovePct = (Math.abs(tp1 - entryPrice) / entryPrice) * 100;
  const tp1RoiPct = Math.max(10.0, tp1MovePct * leverage);

  // Strictly require positive Risk-to-Reward (>= 1:1.25 at TP1)
  const numericRr = tp1RoiPct / Math.max(1, Math.abs(slRoiPct));
  if (numericRr < MIN_TP1_RR_RATIO) return null;

  const tp2 = roundPrice(
    isLong
      ? entryPrice * (1 + (tp1DistancePct * 2.0) / 100)
      : Math.max(0.00001, entryPrice * (1 - (tp1DistancePct * 2.0) / 100))
  );
  const tp3 = roundPrice(
    isLong
      ? entryPrice * (1 + (tp1DistancePct * 2.4) / 100)
      : Math.max(0.00001, entryPrice * (1 - (tp1DistancePct * 2.4) / 100))
  );

  const nowMs = Date.now();
  const bucket60m = Math.floor(nowMs / (60 * 60 * 1000));
  const signalId = `cloud_${pair.symbol}_${evalPrimary.direction}_${bucket60m}`;

  const targetVote = evalPrimary.direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const garchMeta = evalPrimary.garch || evaluateGarchVolatility([], evalPrimary.direction === 'LONG');
  const pdhPdlMeta = evalPrimary.pdhPdl || evaluatePdhPdlGuard([], evalPrimary.atr14 || 0, evalPrimary.direction);
  const absorptionMeta = evalPrimary.absorption || evaluateOrderflowAbsorption([], evalPrimary.volumeRatio || 1);

  const indicatorVotes = {
    'AI Volatility & Liquidation Cluster': garchMeta.vote,
    'PDH / PDL Liquidity Sweep Guard': pdhPdlMeta.vote,
    'Orderflow Absorption & Trapped': absorptionMeta.vote,
    garchVolatility: garchMeta.vote,
    pdhPdlSweepGuard: pdhPdlMeta.vote,
    orderflowAbsorption: absorptionMeta.vote,
    ai_garch_liq: garchMeta.vote,
    check_pdh_pdl: pdhPdlMeta.vote,
    footprint_absorption: absorptionMeta.vote,
    ema_ribbon: evalPrimary.emaRibbonAllowed ? targetVote : 'NEUTRAL',
    adx_filter: dmiAlignedSafe(evalPrimary) ? targetVote : 'NEUTRAL',
    rsi_14: evalPrimary.entryQualityPassed ? targetVote : 'NEUTRAL',
    vwap_vol:
      (evalPrimary.direction === 'LONG' && evalPrimary.aboveVwap) ||
      (evalPrimary.direction === 'SHORT' && !evalPrimary.aboveVwap)
        ? targetVote
        : 'NEUTRAL',
    atr_sizing: 'GUARD_PASS',
  };

  const indicators = {
    'AI Volatility & Liquidation Cluster': garchMeta,
    'PDH / PDL Liquidity Sweep Guard': pdhPdlMeta,
    'Orderflow Absorption & Trapped': absorptionMeta,
    garchVolatility: garchMeta,
    pdhPdlSweepGuard: pdhPdlMeta,
    orderflowAbsorption: absorptionMeta,
    ai_garch_liq: garchMeta,
    check_pdh_pdl: pdhPdlMeta,
    footprint_absorption: absorptionMeta,
  };

  const confirmedIndicators = Object.entries(indicatorVotes)
    .filter(([, v]) => v === targetVote || v === 'GUARD_PASS' || v === 'CLEAR' || v === 'NEUTRAL')
    .map(([k]) => k);

  return {
    id: signalId,
    symbol: pair.symbol,
    source: pair.source,
    timeframe: timeframe.toUpperCase(),
    direction: evalPrimary.direction,
    tier,
    confidence: evalPrimary.confidence,
    passedCount: evalPrimary.passedCount,
    volumeRatio: evalPrimary.volumeRatio,
    adx14: evalPrimary.adx14,
    rsi14: evalPrimary.rsi14,
    adxThresholdUsed: MIN_ADX_TRENDING,
    entryAdx: Number(evalPrimary.adx14.toFixed(2)),
    entryPlusDI: Number(evalPrimary.plusDi.toFixed(2)),
    entryMinusDI: Number(evalPrimary.minusDi.toFixed(2)),
    entryRsi: Number(evalPrimary.rsi14.toFixed(2)),
    entryPrice: roundPrice(entryPrice),
    leverage,
    tp1,
    tp1MovePct,
    tp1RoiPct,
    tp2,
    tp3,
    stopLoss,
    slDistancePct,
    slRoiPct,
    ema20: evalPrimary.ema20,
    mean20: evalPrimary.mean20,
    stdDev20: evalPrimary.stdDev20,
    zScore: liveAntiChase.zScore,
    ema20StretchPct: liveAntiChase.ema20StretchPct,
    indicators,
    indicatorVotes,
    confirmedIndicators,
    diagnosticStatus:
      evalPrimary.diagnosticStatus ||
      `GARCH=${garchMeta.state}, PDH/PDL=${pdhPdlMeta.state}, Absorption=${absorptionMeta.state}`,
    createdAtMs: nowMs,
    bstTime: formatBangladeshTime(nowMs),
  };
}

function dmiAlignedSafe(ev) {
  return ev.direction === 'LONG' ? ev.plusDi > ev.minusDi : ev.minusDi > ev.plusDi;
}

const APP_BASE_URL = (
  process.env.APP_BASE_URL ||
  process.env.APP_URL ||
  'https://ais-pre-mrstditbqaa54p4fnxsum4-348626124040.asia-east1.run.app'
).replace(/\/+$/, '');

function formatDisplaySignalId(rawId) {
  const cleaned = String(rawId || '').trim();
  const alreadyMatch = cleaned.match(/^#?SIG-([A-Za-z0-9]+)$/i);
  if (alreadyMatch) return `#SIG-${alreadyMatch[1].toUpperCase()}`;
  const digits = cleaned.match(/(\d{3,8})$/);
  if (digits) return `#SIG-${digits[1]}`;
  let hash = 0;
  for (let i = 0; i < cleaned.length; i++) {
    hash = (hash * 31 + cleaned.charCodeAt(i)) % 900000;
  }
  return `#SIG-${100000 + Math.abs(hash)}`;
}

function buildSignalDeepLink(signalId, tab = 'signals') {
  return `${APP_BASE_URL}/?tab=${tab}&signalId=${encodeURIComponent(String(signalId || '').trim())}`;
}

function formatTelegramHtml(sig) {
  const pairLabel = sig.symbol.replace(/USDT$/, '/USDT');
  const tierLine = sig.tier === 'SNIPER' ? '⚡ SNIPER (MTF)' : '🎯 HIGH-PROB (66%+ Vol)';
  const dirIcon = sig.direction === 'LONG' ? '🟢 LONG' : '🔴 SHORT';
  const signalUrl = buildSignalDeepLink(sig.id, 'signals');
  const displayId = formatDisplaySignalId(sig.id);

  return (
    `🤖 <b>Asraful Crypto Signal</b>\n` +
    `📡 Source: <b>24/7 Server Bot</b> | Signal: <a href="${signalUrl}"><b>${displayId}</b></a>\n` +
    `━━━━━━━━━━━━━━━━\n` +
    `🚀 <b>NEW SIGNAL — ${pairLabel}</b> (${sig.timeframe} • ${sig.direction} ${sig.leverage}x)\n` +
    `${dirIcon} | ${tierLine} | Confidence: <b>${sig.confidence}%</b> (${sig.passedCount}/6 Pillars)\n\n` +
    `📍 Original Entry: <code>$${formatPrice(sig.entryPrice)}</code>\n` +
    `🎯 TP1 (+${sig.tp1RoiPct.toFixed(1)}% ROI): <code>$${formatPrice(sig.tp1)}</code> (+${sig.tp1MovePct.toFixed(2)}%)\n` +
    `📈 TP2: <code>$${formatPrice(sig.tp2)}</code> | TP3: <code>$${formatPrice(sig.tp3)}</code>\n` +
    `🛡 Stop Loss (1.4x ATR): <code>$${formatPrice(sig.stopLoss)}</code> (-${sig.slDistancePct.toFixed(2)}% | ${sig.slRoiPct.toFixed(1)}% ROI)\n\n` +
    `📊 RSI(14): ${sig.rsi14.toFixed(1)} • ADX(14): ${sig.adx14.toFixed(1)} • Vol: ${sig.volumeRatio.toFixed(2)}x\n` +
    `🕒 Time: ${sig.bstTime}\n` +
    `🔗 <a href="https://www.binance.com/en/futures/${sig.symbol}">Trade ${pairLabel} on Binance Futures</a>`
  );
}

async function sendTelegramAlert(htmlMessage, options = {}) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn('Skipping Telegram broadcast: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set.');
    return { sent: false, reason: 'MISSING_ENV' };
  }
  const url = `https://api.telegram.org/bot${encodeURIComponent(TELEGRAM_BOT_TOKEN)}/sendMessage`;
  const payload = {
    chat_id: TELEGRAM_CHAT_ID,
    text: htmlMessage,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (options.signalUrl) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: '📊 Open Signal in App', url: options.signalUrl }]],
    };
  }
  if (Number.isInteger(options.replyToMessageId) && options.replyToMessageId > 0) {
    payload.reply_to_message_id = options.replyToMessageId;
    payload.allow_sending_without_reply = true;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.description || `Telegram HTTP ${res.status}`);
  }
  return { sent: true, messageId: data.result?.message_id };
}

async function saveSignalToFirestore(db, sig, telegramStatus, meta = {}) {
  if (!db) return { saved: false, skipped: true };

  const docRef = db.collection('signals').doc(sig.id);
  const existing = await docRef.get();
  if (existing.exists) {
    console.log(`   Firestore signal ${sig.id} already exists (30m dedup active).`);
    return { saved: true, alreadyExists: true };
  }

  const rrRatio = `1:${(sig.tp1RoiPct / Math.max(1, Math.abs(sig.slRoiPct))).toFixed(2)}`;
  const smcReason =
    `${sig.tier === 'SNIPER' ? 'Sniper MTF' : 'High-Prob Vol'} (${sig.passedCount}/6 Pillars • ` +
    `RSI ${sig.rsi14.toFixed(1)} • ADX ${sig.adx14.toFixed(1)} • Vol ${sig.volumeRatio.toFixed(2)}x)`;

  await docRef.set({
    id: sig.id,
    symbol: sig.symbol,
    direction: sig.direction,
    timeframe: sig.timeframe,
    exchange: sig.source || 'OKX / Multi-Exchange',
    confidence: Math.round(sig.confidence),
    entryPrice: sig.entryPrice,
    livePriceAtSignal: sig.entryPrice,
    recommendedLeverage: sig.leverage,
    marginMode: 'CROSS',
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.stopLoss,
    slBasisLabel: 'Structural ATR Stop-Loss',
    tp1: sig.tp1,
    tp2: sig.tp2,
    tp3: sig.tp3,
    tpLevelsHit: [],
    roiPct: 0,
    peakRoiPct: 0,
    maxFavorableExcursionPct: 0,
    slDistancePct: Number(sig.slDistancePct.toFixed(2)),
    tp1RoiPct: Number(sig.tp1RoiPct.toFixed(1)),
    riskRewardRatio: rrRatio,
    signalTier: sig.tier,
    signalStatus: 'ACTIVE',
    telegramStatus,
    ...(Number.isInteger(meta.telegramMessageId) && meta.telegramMessageId > 0
      ? { telegramMessageId: meta.telegramMessageId }
      : {}),
    newAlertSent: Boolean(meta.newAlertSent),
    tp1AlertSent: false,
    tp2AlertSent: false,
    beAlertSent: false,
    slAlertSent: false,
    source: 'CLOUD_SCANNER',
    adxThresholdUsed: sig.adxThresholdUsed ?? MIN_ADX_TRENDING,
    entryAdx: Number((sig.entryAdx ?? sig.adx14 ?? 0).toFixed(2)),
    entryPlusDI: Number((sig.entryPlusDI ?? 0).toFixed(2)),
    entryMinusDI: Number((sig.entryMinusDI ?? 0).toFixed(2)),
    entryRsi: Number((sig.entryRsi ?? sig.rsi14 ?? 0).toFixed(2)),
    ...(sig.indicators ? { indicators: sig.indicators } : {}),
    ...(sig.indicatorVotes ? { indicatorVotes: sig.indicatorVotes } : {}),
    ...(Array.isArray(sig.confirmedIndicators) ? { confirmedIndicators: sig.confirmedIndicators } : {}),
    ...(sig.diagnosticStatus ? { diagnosticStatus: sig.diagnosticStatus } : {}),
    smcReason: smcReason.slice(0, 250),
    formattedDhakaTime: sig.bstTime.slice(0, 90),
    ownerId: 'cloud_scanner_bot',
    sharedFeed: true,
    slTrailedToBreakeven: false,
    createdAtMs: sig.createdAtMs,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { saved: true, alreadyExists: false };
}

async function fetchActiveDeviceTokens(db) {
  if (!db) return [];
  const snap = await db.collection('device_tokens').where('enabled', '==', true).get();
  const entries = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data && typeof data.token === 'string' && data.token.length >= 20) {
      entries.push({ docId: docSnap.id, token: data.token });
    }
  });
  return entries;
}

async function sendMobilePushNotifications(db, messaging, sig, tokenEntries) {
  if (!messaging || !tokenEntries.length) {
    return { sentCount: 0, failureCount: 0 };
  }

  const pairLabel = sig.symbol.replace(/USDT$/, '/USDT');
  const dirIcon = sig.direction === 'LONG' ? '🟢 LONG' : '🔴 SHORT';
  const title = `${dirIcon} ${pairLabel} (${sig.leverage}x · +10% ROI Target)`;
  const body =
    `Entry $${formatPrice(sig.entryPrice)} • TP1 $${formatPrice(sig.tp1)} (+${sig.tp1RoiPct.toFixed(1)}% ROI) • ` +
    `SL $${formatPrice(sig.stopLoss)} • Conf ${sig.confidence}%`;

  let sentCount = 0;
  let failureCount = 0;

  // FCM sendEachForMulticast supports up to 500 tokens per batch
  const CHUNK_SIZE = 500;
  for (let i = 0; i < tokenEntries.length; i += CHUNK_SIZE) {
    const chunk = tokenEntries.slice(i, i + CHUNK_SIZE);
    const response = await messaging.sendEachForMulticast({
      tokens: chunk.map((entry) => entry.token),
      notification: {
        title,
        body,
      },
      android: {
        priority: 'high',
        notification: {
          sound: 'default',
          channelId: 'crypto_signals_high',
          defaultVibrateTimings: false,
          vibrateTimingsMillis: [250, 100, 250, 100, 250],
        },
      },
      apns: {
        headers: {
          'apns-priority': '10',
        },
        payload: {
          aps: {
            sound: 'default',
            badge: 1,
            'content-available': 1,
          },
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '900',
        },
        notification: {
          title,
          body,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          vibrate: [250, 100, 250, 100, 250],
          requireInteraction: true,
          renotify: true,
          tag: sig.id,
        },
        fcmOptions: {
          link: '/',
        },
      },
      data: {
        signalId: sig.id,
        symbol: sig.symbol,
        direction: sig.direction,
        timeframe: sig.timeframe,
        confidence: String(sig.confidence),
        leverage: String(sig.leverage),
        entry: formatPrice(sig.entryPrice),
        tp1: formatPrice(sig.tp1),
        stopLoss: formatPrice(sig.stopLoss),
        url: '/',
      },
    });

    sentCount += response.successCount;
    failureCount += response.failureCount;

    // Disable expired/unregistered device tokens in Firestore so dead tokens don't accumulate
    if (db && response.failureCount > 0) {
      const staleUpdates = [];
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const code = resp.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            staleUpdates.push(
              db
                .collection('device_tokens')
                .doc(chunk[idx].docId)
                .update({ enabled: false, updatedAt: FieldValue.serverTimestamp() })
                .catch(() => {})
            );
          }
        }
      });
      if (staleUpdates.length) await Promise.all(staleUpdates);
    }
  }

  return { sentCount, failureCount };
}

async function fetchLiveSymbolPrice(symbol) {
  const base = symbol.replace(/USDT$/, '').replace(/^1000/, '');
  const scale = /^1000[A-Z]/.test(symbol) ? 1000 : 1;

  // 1. Primary (US/Cloud-safe): OKX V5 USDT-SWAP ticker
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(
      `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(base)}-USDT-SWAP`,
      { signal: ctrl.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.data?.[0]?.last) * scale;
      if (Number.isFinite(price) && price > 0) return price;
    }
  } catch {
    // Fallback below
  }

  // 2. Secondary (US/Cloud-safe): Gate.io USDT Perpetual ticker
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(
      `https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=${encodeURIComponent(base)}_USDT`,
      { signal: ctrl.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.[0]?.last || data?.[0]?.mark_price) * scale;
      if (Number.isFinite(price) && price > 0) return price;
    }
  } catch {
    // Optional legacy fallbacks below
  }

  // 3. Optional Fallback: Binance Futures
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(
      `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(symbol)}`,
      { signal: ctrl.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.price);
      if (Number.isFinite(price) && price > 0) return price;
    }
  } catch {
    // Fallback to Bybit V5 below
  }

  // 4. Optional Fallback: Bybit V5
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(
      `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`,
      { signal: ctrl.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.result?.list?.[0]?.lastPrice);
      if (Number.isFinite(price) && price > 0) return price;
    }
  } catch {
    // Unreachable
  }
  return null;
}

function evaluateOpenSignalLifecycle(data, livePrice, recentCandles = [], now = Date.now(), tfMs = 300_000) {
  const direction = data.direction === 'SHORT' ? 'SHORT' : 'LONG';
  const isLong = direction === 'LONG';
  const entryPrice = Number(data.entryPrice);
  const tp1 = Number(data.tp1) || 0;
  const tp2 = Number(data.tp2) || 0;
  const tp3 = Number(data.tp3) || 0;
  const rawStopLoss = Number(data.stopLoss) || 0;
  const originalStopLoss = Number(data.originalStopLoss) || rawStopLoss;
  const leverage = Math.max(1, Number(data.recommendedLeverage) || 10);

  const createdAtMs =
    typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs)
      ? data.createdAtMs < 1e12
        ? data.createdAtMs * 1000
        : data.createdAtMs
      : typeof data.createdAt?.toMillis === 'function'
      ? data.createdAt.toMillis()
      : now - 30 * 60_000;

  const statusUpper = String(data.signalStatus || data.status || 'ACTIVE')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();

  const hitLevels = new Set(
    Array.isArray(data.tpLevelsHit)
      ? data.tpLevelsHit.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n >= 1)
      : []
  );

  let slTrailed = Boolean(data.slTrailedToBreakeven);
  let tp1Hit =
    Boolean(data.tp1Hit) ||
    Boolean(data.tp1HitAt) ||
    statusUpper === 'TP HIT' ||
    statusUpper === 'CLOSED BE TP1' ||
    statusUpper === 'TP1 SECURED' ||
    hitLevels.has(1);
  let tp1HitAt = Number(data.tp1HitAt) || 0;
  let activeSlPrice = rawStopLoss > 0 ? rawStopLoss : originalStopLoss;

  // If TP1 was already hit and SL has not yet moved to at least BE/entry, enforce BE floor.
  if (tp1Hit && (!Number.isFinite(activeSlPrice) || activeSlPrice <= 0 || (isLong ? activeSlPrice < entryPrice : activeSlPrice > entryPrice))) {
    activeSlPrice = entryPrice;
    slTrailed = true;
  }

  let highSinceSignal = Math.max(
    Number(data.highSinceSignal) > 0 ? Number(data.highSinceSignal) : entryPrice,
    entryPrice,
    livePrice > 0 ? livePrice : entryPrice
  );
  let lowSinceSignal = Math.min(
    Number(data.lowSinceSignal) > 0 ? Number(data.lowSinceSignal) : entryPrice,
    entryPrice,
    livePrice > 0 ? livePrice : entryPrice
  );

  let maxSpotFavPct = Math.max(0, Number(data.maxFavorableExcursionPct) || 0);
  let outcome = 'OPEN'; // 'OPEN' | 'CLOSED_BE_TP1' | 'SL_HIT'
  let closedAt = 0;
  let closedPrice = 0;
  let closeReason = '';

  const tp1TargetRoi =
    tp1 > 0 && entryPrice > 0
      ? Math.max(10, (Math.abs(tp1 - entryPrice) / entryPrice) * leverage * 100)
      : 10;

  const sortedCandles = Array.isArray(recentCandles)
    ? [...recentCandles].filter((b) => b && Number.isFinite(b.high) && Number.isFinite(b.low)).sort((a, b) => a.time - b.time)
    : [];

  // 1. Chronological candle high/low sweep since signal creation (backfills stuck signals & catches wicks)
  for (const bar of sortedCandles) {
    if (bar.time + tfMs < createdAtMs) continue;

    if (bar.high > 0 && bar.high > highSinceSignal) highSinceSignal = bar.high;
    if (bar.low > 0 && bar.low < lowSinceSignal) lowSinceSignal = bar.low;

    const barFavPct = Math.max(
      0,
      ((isLong ? bar.high - entryPrice : entryPrice - bar.low) / entryPrice) * 100
    );
    if (barFavPct > maxSpotFavPct) maxSpotFavPct = barFavPct;

    if (!tp1Hit) {
      const barTp1 =
        (tp1 > 0 && (isLong ? bar.high >= tp1 : bar.low <= tp1)) || barFavPct * leverage >= 10;
      const barSl =
        Number.isFinite(activeSlPrice) &&
        activeSlPrice > 0 &&
        (isLong ? bar.low <= activeSlPrice : bar.high >= activeSlPrice);

      if (barTp1 && barSl) {
        const distTp = Math.abs(bar.open - (tp1 || entryPrice));
        const distSl = Math.abs(bar.open - activeSlPrice);
        if (distTp <= distSl) {
          tp1Hit = true;
          tp1HitAt = tp1HitAt || bar.time;
          hitLevels.add(1);
          if (tp2 > 0 && (isLong ? bar.high >= tp2 : bar.low <= tp2)) hitLevels.add(2);
          if (tp3 > 0 && (isLong ? bar.high >= tp3 : bar.low <= tp3)) hitLevels.add(3);
          slTrailed = true;
          activeSlPrice = entryPrice;
        } else {
          outcome = 'SL_HIT';
          closedAt = bar.time;
          closedPrice = activeSlPrice;
          closeReason = slTrailed ? 'BE_SL_HIT' : 'SL_HIT';
          break;
        }
      } else if (barTp1) {
        tp1Hit = true;
        tp1HitAt = tp1HitAt || bar.time;
        hitLevels.add(1);
        if (tp2 > 0 && (isLong ? bar.high >= tp2 : bar.low <= tp2)) hitLevels.add(2);
        if (tp3 > 0 && (isLong ? bar.high >= tp3 : bar.low <= tp3)) hitLevels.add(3);
        slTrailed = true;
        activeSlPrice = entryPrice;
      } else if (barSl) {
        outcome = 'SL_HIT';
        closedAt = bar.time;
        closedPrice = activeSlPrice;
        closeReason = slTrailed ? 'BE_SL_HIT' : 'SL_HIT';
        break;
      }
    } else {
      // TP1 already hit: update higher TP levels AND strictly check BE/trailing SL on subsequent bars
      if (tp2 > 0 && (isLong ? bar.high >= tp2 : bar.low <= tp2)) hitLevels.add(2);
      if (tp3 > 0 && (isLong ? bar.high >= tp3 : bar.low <= tp3)) hitLevels.add(3);

      const isAfterTp1Bar = tp1HitAt > 0 ? bar.time > tp1HitAt : true;
      if (
        isAfterTp1Bar &&
        Number.isFinite(activeSlPrice) &&
        activeSlPrice > 0 &&
        (isLong ? bar.low <= activeSlPrice : bar.high >= activeSlPrice)
      ) {
        outcome = 'CLOSED_BE_TP1';
        closedAt = bar.time;
        closedPrice = activeSlPrice;
        closeReason = 'BE_SL_HIT_AFTER_TP1';
        break;
      }
    }
  }

  // 2. Instant live ticker evaluation (never skips SL/BE check when tp1Hit === true!)
  const liveSpotFavPct = Math.max(
    0,
    ((isLong ? livePrice - entryPrice : entryPrice - livePrice) / entryPrice) * 100
  );
  if (liveSpotFavPct > maxSpotFavPct) maxSpotFavPct = liveSpotFavPct;
  const liveRoiPct =
    ((isLong ? livePrice - entryPrice : entryPrice - livePrice) / entryPrice) * leverage * 100;

  if (outcome === 'OPEN') {
    const tp1WasHitBeforeLive = tp1Hit;
    if (!tp1Hit) {
      if ((tp1 > 0 && (isLong ? livePrice >= tp1 : livePrice <= tp1)) || liveRoiPct >= 10) {
        tp1Hit = true;
        tp1HitAt = tp1HitAt || now;
        hitLevels.add(1);
        if (tp2 > 0 && (isLong ? livePrice >= tp2 : livePrice <= tp2)) hitLevels.add(2);
        if (tp3 > 0 && (isLong ? livePrice >= tp3 : livePrice <= tp3)) hitLevels.add(3);
        slTrailed = true;
        activeSlPrice = entryPrice;
      }
    } else {
      if (tp2 > 0 && (isLong ? livePrice >= tp2 : livePrice <= tp2)) hitLevels.add(2);
      if (tp3 > 0 && (isLong ? livePrice >= tp3 : livePrice <= tp3)) hitLevels.add(3);
    }

    // Check active SL/BE breach unconditionally for both LONG & SHORT
    const liveBreachedSl =
      Number.isFinite(activeSlPrice) &&
      activeSlPrice > 0 &&
      (isLong ? livePrice <= activeSlPrice : livePrice >= activeSlPrice);

    if (liveBreachedSl && (tp1WasHitBeforeLive || !tp1Hit)) {
      if (tp1Hit) {
        outcome = 'CLOSED_BE_TP1';
        closedAt = now;
        closedPrice = activeSlPrice;
        closeReason = 'BE_SL_HIT_AFTER_TP1';
      } else {
        outcome = 'SL_HIT';
        closedAt = now;
        closedPrice = livePrice;
        closeReason = slTrailed ? 'BE_SL_HIT' : 'SL_HIT';
      }
    }
  }

  const clampedMfe = Number(Math.min(500, Math.max(0, maxSpotFavPct)).toFixed(2));
  const peakRoiPct = Number(
    Math.min(5000, Math.max(-1000, Number(data.peakRoiPct) || 0, clampedMfe * leverage, liveRoiPct)).toFixed(1)
  );
  const tpLevelsArray = Array.from(hitLevels).sort((a, b) => a - b);

  let finalRoiPct;
  if (outcome === 'CLOSED_BE_TP1') {
    const realizedBeRoi =
      entryPrice > 0
        ? ((isLong ? closedPrice - entryPrice : entryPrice - closedPrice) / entryPrice) * leverage * 100
        : 0;
    finalRoiPct = Number(Math.min(5000, Math.max(10, tp1TargetRoi, realizedBeRoi)).toFixed(1));
  } else if (outcome === 'SL_HIT') {
    finalRoiPct = Number(
      Math.min(
        5000,
        Math.max(
          -1000,
          ((isLong ? closedPrice - entryPrice : entryPrice - closedPrice) / entryPrice) * leverage * 100
        )
      ).toFixed(1)
    );
  }

  const extremesChanged =
    highSinceSignal > (Number(data.highSinceSignal) || 0) ||
    (Number(data.lowSinceSignal) > 0 ? lowSinceSignal < Number(data.lowSinceSignal) : lowSinceSignal !== entryPrice) ||
    clampedMfe > (Number(data.maxFavorableExcursionPct) || 0);

  return {
    outcome,
    tp1Hit,
    tp1HitAt,
    tpLevelsArray,
    slTrailed,
    activeSlPrice,
    originalStopLoss: originalStopLoss > 0 ? originalStopLoss : activeSlPrice,
    highSinceSignal,
    lowSinceSignal,
    clampedMfe,
    peakRoiPct,
    liveRoiPct,
    finalRoiPct,
    closedAt,
    closedPrice,
    closeReason,
    extremesChanged,
  };
}

async function updateOpenFirestoreSignals(db, pairs) {
  if (!db) return { checked: 0, tpHits: 0, beClosed: 0, slHits: 0, extremesUpdated: 0 };
  const priceBySymbol = new Map();
  for (const p of pairs) {
    if (p?.symbol && Number.isFinite(p.lastPrice) && p.lastPrice > 0) {
      priceBySymbol.set(String(p.symbol).toUpperCase(), Number(p.lastPrice));
    }
  }

  let snap;
  try {
    snap = await db
      .collection('signals')
      .where('signalStatus', 'in', ['ACTIVE', 'TP HIT', 'COMPLETED'])
      .get();
  } catch (err) {
    console.warn(`Failed querying open Firestore signals: ${err.message}`);
    return { checked: 0, tpHits: 0, beClosed: 0, slHits: 0, extremesUpdated: 0 };
  }

  if (!snap || snap.empty) return { checked: 0, tpHits: 0, beClosed: 0, slHits: 0, extremesUpdated: 0 };

  // Filter out truly finalized COMPLETED signals (keep COMPLETED only if BE-trailed/open recovery)
  const openDocs = snap.docs.filter((docSnap) => {
    const d = docSnap.data() || {};
    const st = String(d.signalStatus || '').toUpperCase().trim();
    if (st === 'COMPLETED' && !d.slTrailedToBreakeven) return false;
    return true;
  });

  if (openDocs.length === 0) return { checked: 0, tpHits: 0, beClosed: 0, slHits: 0, extremesUpdated: 0 };

  let tpHits = 0;
  let beClosed = 0;
  let slHits = 0;
  let extremesUpdated = 0;
  const now = Date.now();

  await Promise.all(
    openDocs.map(async (docSnap) => {
      const data = docSnap.data() || {};
      const symbol = String(data.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const entryPrice = Number(data.entryPrice);
      if (!symbol || !Number.isFinite(entryPrice) || entryPrice <= 0) return;

      let livePrice = priceBySymbol.get(symbol);
      if (!livePrice) {
        livePrice = await fetchLiveSymbolPrice(symbol);
        if (livePrice) priceBySymbol.set(symbol, livePrice);
      }
      if (!Number.isFinite(livePrice) || livePrice <= 0) return;

      const createdAtMs =
        typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs)
          ? data.createdAtMs < 1e12
            ? data.createdAtMs * 1000
            : data.createdAtMs
          : typeof data.createdAt?.toMillis === 'function'
          ? data.createdAt.toMillis()
          : now - 30 * 60_000;

      const ageMinutes = Math.max(1, (now - createdAtMs) / 60_000);
      const tf = ageMinutes <= 180 ? '1m' : ageMinutes <= 750 ? '5m' : '15m';
      const tfMs = tf === '1m' ? 60_000 : tf === '5m' ? 300_000 : 900_000;

      let recentCandles = [];
      try {
        recentCandles = await fetchCandles(symbol, tf, 180);
        if (!recentCandles.length && tf === '1m') {
          recentCandles = await fetchCandles(symbol, '5m', 180);
        }
      } catch {
        // Continue to instant live price evaluation below
      }

      const prevStatus = String(data.signalStatus || 'ACTIVE').toUpperCase().trim();
      const res = evaluateOpenSignalLifecycle(data, livePrice, recentCandles, now, tfMs);

      if (res.outcome === 'CLOSED_BE_TP1') {
        beClosed += 1;
        const patch = {
          signalStatus: 'CLOSED_BE_TP1',
          tp1Hit: true,
          tp1HitAt: res.tp1HitAt || now,
          tpLevelsHit: res.tpLevelsArray,
          originalStopLoss: res.originalStopLoss,
          stopLoss: res.activeSlPrice || entryPrice,
          slTrailedToBreakeven: true,
          slBasisLabel: 'Closed @ BE ✓ (TP1 Secured)',
          finalRoiPct: res.finalRoiPct,
          roiPct: res.finalRoiPct,
          peakRoiPct: Math.max(res.peakRoiPct, res.finalRoiPct),
          maxFavorableExcursionPct: res.clampedMfe,
          highSinceSignal: res.highSinceSignal,
          lowSinceSignal: res.lowSinceSignal,
          closedAt: res.closedAt || now,
          closedPrice: res.closedPrice || res.activeSlPrice || entryPrice,
          closeReason: res.closeReason || 'BE_SL_HIT_AFTER_TP1',
          updatedAt: FieldValue.serverTimestamp(),
        };
        await docSnap.ref.set(patch, { merge: true }).catch((e) => {
          console.warn(`Failed closing BE TP1 for ${docSnap.id}: ${e.message}`);
        });
      } else if (res.outcome === 'SL_HIT') {
        slHits += 1;
        const patch = {
          signalStatus: 'SL HIT',
          tp1Hit: false,
          originalStopLoss: res.originalStopLoss,
          slHitAt: res.closedAt || now,
          slHitPrice: res.closedPrice,
          closedAt: res.closedAt || now,
          closedPrice: res.closedPrice,
          closeReason: res.closeReason || 'SL_HIT',
          finalRoiPct: res.finalRoiPct,
          roiPct: res.finalRoiPct,
          peakRoiPct: res.peakRoiPct,
          maxFavorableExcursionPct: res.clampedMfe,
          highSinceSignal: res.highSinceSignal,
          lowSinceSignal: res.lowSinceSignal,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await docSnap.ref.set(patch, { merge: true }).catch((e) => {
          console.warn(`Failed updating SL HIT for ${docSnap.id}: ${e.message}`);
        });
      } else if (res.tp1Hit) {
        const newlyHitTp1 = prevStatus !== 'TP HIT' || !data.tp1Hit;
        if (newlyHitTp1) tpHits += 1;
        const realizedTpRoi = Number(Math.max(10, res.liveRoiPct, res.peakRoiPct).toFixed(1));
        const needsUpdate =
          newlyHitTp1 ||
          res.extremesChanged ||
          res.tpLevelsArray.length > (Array.isArray(data.tpLevelsHit) ? data.tpLevelsHit.length : 0) ||
          !data.slTrailedToBreakeven;
        if (needsUpdate) {
          if (res.extremesChanged) extremesUpdated += 1;
          const patch = {
            signalStatus: 'TP HIT',
            tp1Hit: true,
            tp1HitAt: res.tp1HitAt || now,
            tpLevelsHit: res.tpLevelsArray,
            originalStopLoss: res.originalStopLoss,
            stopLoss: res.activeSlPrice || entryPrice,
            slTrailedToBreakeven: true,
            slBasisLabel: 'Breakeven ✓ (10% ROI TP1 Hit)',
            roiPct: realizedTpRoi,
            peakRoiPct: Math.max(res.peakRoiPct, realizedTpRoi),
            maxFavorableExcursionPct: res.clampedMfe,
            highSinceSignal: res.highSinceSignal,
            lowSinceSignal: res.lowSinceSignal,
            updatedAt: FieldValue.serverTimestamp(),
          };
          await docSnap.ref.set(patch, { merge: true }).catch((e) => {
            console.warn(`Failed updating TP HIT for ${docSnap.id}: ${e.message}`);
          });
        }
      } else if (res.extremesChanged || prevStatus === 'COMPLETED') {
        extremesUpdated += 1;
        const patch = {
          signalStatus: 'ACTIVE',
          highSinceSignal: res.highSinceSignal,
          lowSinceSignal: res.lowSinceSignal,
          maxFavorableExcursionPct: res.clampedMfe,
          peakRoiPct: res.peakRoiPct,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await docSnap.ref.set(patch, { merge: true }).catch((e) => {
          console.warn(`Failed updating extremes for ${docSnap.id}: ${e.message}`);
        });
      }
    })
  );

  return { checked: openDocs.length, tpHits, beClosed, slHits, extremesUpdated };
}

async function syncGlobalPortfolioSummary(db, pairs) {
  if (!db) return;
  try {
    const priceBySymbol = new Map();
    for (const p of pairs) {
      if (p?.symbol && Number.isFinite(p.lastPrice) && p.lastPrice > 0) {
        priceBySymbol.set(String(p.symbol).toUpperCase(), Number(p.lastPrice));
      }
    }

    const snap = await db
      .collection('signals')
      .where('sharedFeed', '==', true)
      .get();

    const BST_OFFSET_MS = 6 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const bstNow = new Date(nowMs + BST_OFFSET_MS);
    const todayKey = `${bstNow.getUTCFullYear()}-${String(bstNow.getUTCMonth() + 1).padStart(2, '0')}-${String(
      bstNow.getUTCDate()
    ).padStart(2, '0')}`;

    const dayBuckets = new Map();
    let totalTpAllTime = 0;
    let totalSlAllTime = 0;
    let totalActiveAllTime = 0;

    const getOrCreateBucket = (dk) => {
      if (!dayBuckets.has(dk)) {
        dayBuckets.set(dk, {
          dateKey: dk,
          totalCoins: 0,
          gainers10Count: 0,
          lossCount: 0,
          pendingCount: 0,
          netRoiSum: 0,
          breakevenEarlyExitCount: 0,
          longWins: 0,
          longTotal: 0,
          shortWins: 0,
          shortTotal: 0,
          bestCoin: null,
          worstCoin: null,
        });
      }
      return dayBuckets.get(dk);
    };

    snap.docs.forEach((docSnap) => {
      const s = docSnap.data() || {};
      const status = String(s.signalStatus || s.status || 'ACTIVE')
        .toUpperCase()
        .replace(/[_-]+/g, ' ')
        .trim();
      const slTrailed =
        Boolean(s.slTrailedToBreakeven) ||
        /breakeven|BE\s*✓/i.test(String(s.slBasisLabel || ''));

      const sym = String(s.symbol || '').toUpperCase();
      const entry = Number(s.entryPrice) || 1;
      const livePrice = priceBySymbol.get(sym) || Number(s.livePriceAtSignal) || entry;
      const isLong = String(s.direction || 'LONG').toUpperCase() !== 'SHORT';
      const leverage = Math.max(1, Number(s.recommendedLeverage) || 10);
      const delta = entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
      const liveRoiPct = delta * leverage * 100;
      const mfeRoiPct =
        typeof s.maxFavorableExcursionPct === 'number' && Number.isFinite(s.maxFavorableExcursionPct)
          ? s.maxFavorableExcursionPct * leverage
          : 0;
      const storedPeakRoiPct =
        typeof s.peakRoiPct === 'number' && Number.isFinite(s.peakRoiPct) ? s.peakRoiPct : 0;

      const isClosedBeTp1 = status === 'CLOSED BE TP1' || status === 'TP1 SECURED';
      const tp0Hit = Array.isArray(s.tpTargets) && Boolean(s.tpTargets[0]?.hit);
      const anyTpHit =
        isClosedBeTp1 ||
        status === 'TP HIT' ||
        status === 'TP1' ||
        status === 'WIN' ||
        status === 'WON' ||
        tp0Hit ||
        Boolean(s.tp1Hit) ||
        Boolean(s.tp1HitAt);
      const isExplicitSlStatus =
        status === 'SL HIT' || status === 'LOSS' || status === 'LOST' || status === 'STOPPED';
      const isExplicitClosedStatus =
        isClosedBeTp1 ||
        status === 'CLOSED' ||
        status === 'COMPLETED' ||
        status === 'EXPIRED' ||
        status === 'REJECTED';

      const stopLoss = Number(s.stopLoss) || 0;
      const originalStopLoss = Number(s.originalStopLoss) || 0;
      const realStopLoss = !slTrailed
        ? stopLoss
        : originalStopLoss > 0 && (isLong ? originalStopLoss < entry : originalStopLoss > entry)
        ? originalStopLoss
        : 0;

      const lockedFinalRoi =
        typeof s.finalRoiPct === 'number' && Number.isFinite(s.finalRoiPct) ? s.finalRoiPct : null;

      const validExplicitSlHit = isExplicitSlStatus && !slTrailed;
      const liveSlBreached =
        !slTrailed &&
        !isExplicitClosedStatus &&
        realStopLoss > 0 &&
        livePrice > 0 &&
        (isLong ? livePrice <= realStopLoss : livePrice >= realStopLoss);

      const peakRoiPct = validExplicitSlHit ? mfeRoiPct : Math.max(liveRoiPct, mfeRoiPct, storedPeakRoiPct);
      const isWin10 = anyTpHit || (!validExplicitSlHit && peakRoiPct >= 10);
      const slHit = !isWin10 && (validExplicitSlHit || liveSlBreached);
      const closedWithRealLoss =
        !isWin10 &&
        !slHit &&
        !slTrailed &&
        status === 'CLOSED' &&
        typeof s.slHitPrice === 'number' &&
        s.slHitPrice > 0 &&
        liveRoiPct <= 0 &&
        ((isLong ? (s.slHitPrice - entry) / entry : (entry - s.slHitPrice) / entry) * leverage * 100) < -0.25;
      const isLoss = slHit || closedWithRealLoss;

      if (isWin10) totalTpAllTime += 1;
      else if (isLoss) totalSlAllTime += 1;
      else totalActiveAllTime += 1;

      const createdAtMs =
        typeof s.createdAtMs === 'number' && Number.isFinite(s.createdAtMs)
          ? s.createdAtMs < 1e12
            ? s.createdAtMs * 1000
            : s.createdAtMs
          : typeof s.createdAt?.toMillis === 'function'
          ? s.createdAt.toMillis()
          : 0;
      if (createdAtMs <= 0) return;

      const bDate = new Date(createdAtMs + BST_OFFSET_MS);
      const dk = `${bDate.getUTCFullYear()}-${String(bDate.getUTCMonth() + 1).padStart(2, '0')}-${String(
        bDate.getUTCDate()
      ).padStart(2, '0')}`;
      const bucket = getOrCreateBucket(dk);

      const slExitPrice =
        typeof s.closedPrice === 'number' && s.closedPrice > 0
          ? s.closedPrice
          : typeof s.slHitPrice === 'number' && s.slHitPrice > 0
          ? s.slHitPrice
          : realStopLoss || livePrice;
      const slExitRoi =
        entry > 0 ? ((isLong ? slExitPrice - entry : entry - slExitPrice) / entry) * leverage * 100 : 0;
      const displayRoiPct = Number(
        (isClosedBeTp1
          ? lockedFinalRoi !== null
            ? lockedFinalRoi
            : Math.max(storedPeakRoiPct, 10)
          : isWin10
          ? Math.max(liveRoiPct, peakRoiPct, 10)
          : isLoss
          ? lockedFinalRoi !== null
            ? lockedFinalRoi
            : slExitRoi
          : liveRoiPct
        ).toFixed(1)
      );

      bucket.totalCoins += 1;
      bucket.netRoiSum += displayRoiPct;
      if (isLong) bucket.longTotal += 1;
      else bucket.shortTotal += 1;

      if (isWin10) {
        bucket.gainers10Count += 1;
        if (isLong) bucket.longWins += 1;
        else bucket.shortWins += 1;
      } else if (isLoss) {
        bucket.lossCount += 1;
      } else {
        bucket.pendingCount += 1;
      }

      if (slTrailed || Boolean(s.timeStopTriggered) || /STALE_TRADE|EARLY_EXIT/i.test(String(s.earlyExitReason || ''))) {
        bucket.breakevenEarlyExitCount += 1;
      }

      if (!bucket.bestCoin || displayRoiPct > bucket.bestCoin.roiPct) {
        bucket.bestCoin = { symbol: sym, roiPct: displayRoiPct };
      }
      if (!bucket.worstCoin || displayRoiPct < bucket.worstCoin.roiPct) {
        bucket.worstCoin = { symbol: sym, roiPct: displayRoiPct };
      }
    });

    const todayBucket = getOrCreateBucket(todayKey);

    const upsertSummaryDoc = async (docId, bucket) => {
      const resolved = bucket.gainers10Count + bucket.lossCount;
      const winRatePct = resolved > 0 ? Number(((bucket.gainers10Count / resolved) * 100).toFixed(1)) : 0;
      const avgRoiPct =
        bucket.totalCoins > 0 ? Number((bucket.netRoiSum / bucket.totalCoins).toFixed(1)) : 0;

      const docRef = db.collection('global_portfolio').doc(docId);
      const existing = await docRef.get();
      const metricsPayload = {
        id: docId,
        dateKey: bucket.dateKey,
        totalCoins: bucket.totalCoins,
        gainers10Count: bucket.gainers10Count,
        lossCount: bucket.lossCount,
        pendingCount: bucket.pendingCount,
        resolvedCount: resolved,
        totalSignalsAllTime: snap.size,
        activeSignalsCount: totalActiveAllTime,
        tpHitCount: totalTpAllTime,
        slHitCount: totalSlAllTime,
        winRatePct,
        netRoiPct: Number(bucket.netRoiSum.toFixed(1)),
        avgRoiPct,
        breakevenEarlyExitCount: bucket.breakevenEarlyExitCount,
        longWins: bucket.longWins,
        longTotal: bucket.longTotal,
        shortWins: bucket.shortWins,
        shortTotal: bucket.shortTotal,
        ...(bucket.bestCoin
          ? { bestCoinSymbol: bucket.bestCoin.symbol.slice(0, 24), bestCoinRoiPct: bucket.bestCoin.roiPct }
          : {}),
        ...(bucket.worstCoin && bucket.totalCoins >= 2
          ? { worstCoinSymbol: bucket.worstCoin.symbol.slice(0, 24), worstCoinRoiPct: bucket.worstCoin.roiPct }
          : {}),
        sharedFeed: true,
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (existing.exists) {
        await docRef.set(metricsPayload, { merge: true });
      } else {
        await docRef.set({
          ...metricsPayload,
          ownerId: 'cloud-scanner',
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    };

    await upsertSummaryDoc('summary', todayBucket);
    for (const [dk, bucket] of dayBuckets.entries()) {
      await upsertSummaryDoc(dk, bucket);
    }

    console.log(
      `Synced /global_portfolio/summary (${todayKey}) + ${dayBuckets.size} permanent daily summary doc(s): Today Total=${todayBucket.totalCoins}, 10%+ROI=${todayBucket.gainers10Count}, Loss=${todayBucket.lossCount}, All=${snap.size}.`
    );
  } catch (err) {
    console.warn(`Failed syncing /global_portfolio/summary: ${err.message}`);
  }
}

async function runCloudScan() {
  console.log(`[${formatBangladeshTime()}] Starting 24/7 Dual-Channel Cloud Scan...`);
  const { db, messaging } = initFirebaseAdmin();

  const [pairs, deviceTokens] = await Promise.all([
    fetchTopLiquidUsdtPairs(),
    fetchActiveDeviceTokens(db).catch((err) => {
      console.warn(`Failed to load device_tokens from Firestore: ${err.message}`);
      return [];
    }),
  ]);

  console.log(
    `Discovered ${pairs.length} top liquid USDT futures pairs. Active mobile push devices: ${deviceTokens.length}.`
  );

  // Track live TP1 (+10% ROI) / BE Closure / Structural SL hits & High/Low extremes on all open Firestore signals 24/7
  const outcomeSummary = await updateOpenFirestoreSignals(db, pairs);
  if (outcomeSummary.checked > 0) {
    console.log(
      `Evaluated ${outcomeSummary.checked} open Firestore signal(s): ${outcomeSummary.tpHits} TP1 hit(s), ${outcomeSummary.beClosed} BE TP1 closed, ${outcomeSummary.slHits} SL hit(s), ${outcomeSummary.extremesUpdated} high/low updated.`
    );
  }

  // Evaluate Live BTC Market Regime so altcoin signals never fight Bitcoin's trend
  const btcRegime = { blocksAltLong: false, blocksAltShort: false };
  let btc15mCache = [];
  let btc1hCache = [];
  try {
    const [btc15m, btc1h] = await Promise.all([
      fetchCandles('BTCUSDT', '15m', 220),
      fetchCandles('BTCUSDT', '1h', 220),
    ]);
    btc15mCache = Array.isArray(btc15m) ? btc15m : [];
    btc1hCache = Array.isArray(btc1h) ? btc1h : [];
    const btcEval15 = analyzeCandles(btc15m);
    const btcEval1h = analyzeCandles(btc1h);
    const btcRecentMovePct =
      btc15m.length >= 5
        ? ((btc15m[btc15m.length - 1].close - btc15m[btc15m.length - 5].close) /
            Math.max(1, btc15m[btc15m.length - 5].close)) *
          100
        : 0;
    if (
      (btcEval1h && btcEval1h.direction === 'SHORT' && btcEval1h.htfTrendAligned) ||
      btcRecentMovePct <= -0.55 ||
      (btcEval15 && btcEval15.direction === 'SHORT' && btcEval15.adx14 >= 25)
    ) {
      btcRegime.blocksAltLong = true;
    }
    if (
      (btcEval1h && btcEval1h.direction === 'LONG' && btcEval1h.htfTrendAligned) ||
      btcRecentMovePct >= 0.55 ||
      (btcEval15 && btcEval15.direction === 'LONG' && btcEval15.adx14 >= 25)
    ) {
      btcRegime.blocksAltShort = true;
    }
  } catch (err) {
    console.warn(`BTC regime check skipped: ${err.message}`);
  }

  const qualified = [];
  const phase10CtxMap = new Map();
  const diagStats = {
    scanned: 0,
    garchCounts: {},
    pdhPdlCounts: {},
    absorptionCounts: {},
    sampleLine: '',
  };

  const BATCH_SIZE = 6;
  for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
    const batch = pairs.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (pair) => {
        try {
          const [candles15m, candles1h] = await Promise.all([
            fetchCandles(pair.symbol, '15m', 220),
            fetchCandles(pair.symbol, '1h', 220),
          ]);
          const eval15m = analyzeCandles(candles15m, candles1h);
          const eval1h = analyzeCandles(candles1h, candles1h);

          const diagRef = eval15m || eval1h;
          if (diagRef && diagRef.garch && diagRef.pdhPdl && diagRef.absorption) {
            diagStats.scanned += 1;
            diagStats.garchCounts[diagRef.garch.state] = (diagStats.garchCounts[diagRef.garch.state] || 0) + 1;
            diagStats.pdhPdlCounts[diagRef.pdhPdl.state] = (diagStats.pdhPdlCounts[diagRef.pdhPdl.state] || 0) + 1;
            diagStats.absorptionCounts[diagRef.absorption.state] = (diagStats.absorptionCounts[diagRef.absorption.state] || 0) + 1;
            if (!diagStats.sampleLine || pair.symbol === 'BTCUSDT') {
              diagStats.sampleLine = `${pair.symbol}: ${diagRef.diagnosticStatus}`;
            }
          }

          for (const tf of TIMEFRAMES) {
            const evalPrimary = tf === '15m' ? eval15m : eval1h;
            if (!evalPrimary) continue;
            const evalHtf = tf === '15m' ? eval1h : null;
            const pkg = buildSignalPackage({ pair, timeframe: tf, evalPrimary, evalHtf, btcRegime });
            if (pkg) {
              console.log(
                `Advanced: GARCH=${pkg.indicators?.garchVolatility?.state || 'NEUTRAL'}, PDH/PDL=${pkg.indicators?.pdhPdlSweepGuard?.state || 'CLEAR'}, Absorption=${pkg.indicators?.orderflowAbsorption?.state || 'NEUTRAL'} (${pair.symbol} ${tf.toUpperCase()})`
              );
              const primaryRaw = tf === '15m' ? candles15m : candles1h;
              const btcRaw = tf === '15m' ? btc15mCache : btc1hCache;
              phase10CtxMap.set(pkg.id, {
                candles: Array.isArray(primaryRaw) ? primaryRaw.slice(0, -1) : [],
                htfCandles: tf === '15m' && Array.isArray(candles1h) ? candles1h.slice(0, -1) : [],
                btcCandles: Array.isArray(btcRaw) ? btcRaw.slice(0, -1) : [],
              });
              qualified.push(pkg);
            }
          }
        } catch (err) {
          console.warn(`Failed scanning ${pair.symbol}: ${err.message}`);
        }
      })
    );
  }

  const fmtCounts = (obj) =>
    Object.entries(obj)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}:${v}`)
      .join('/') || 'NEUTRAL';
  console.log(
    `Advanced: GARCH=${fmtCounts(diagStats.garchCounts)}, PDH/PDL=${fmtCounts(diagStats.pdhPdlCounts)}, Absorption=${fmtCounts(diagStats.absorptionCounts)}` +
      (diagStats.sampleLine ? ` | ${diagStats.sampleLine}` : '')
  );

  const bestBySymbol = new Map();
  for (const sig of qualified) {
    const existing = bestBySymbol.get(sig.symbol);
    if (!existing) {
      bestBySymbol.set(sig.symbol, sig);
      continue;
    }
    const sigRank = (sig.tier === 'SNIPER' ? 1000 : 0) + sig.confidence * 10 + sig.adx14;
    const exRank = (existing.tier === 'SNIPER' ? 1000 : 0) + existing.confidence * 10 + existing.adx14;
    if (sigRank > exRank) bestBySymbol.set(sig.symbol, sig);
  }

  const topSignals = Array.from(bestBySymbol.values())
    .sort((a, b) => {
      const tierDiff = (b.tier === 'SNIPER' ? 1 : 0) - (a.tier === 'SNIPER' ? 1 : 0);
      if (tierDiff !== 0) return tierDiff;
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b.adx14 - a.adx14;
    })
    .slice(0, MAX_ALERTS_PER_RUN);

  console.log(`Found ${bestBySymbol.size} qualified signal(s). Dispatching top ${topSignals.length}.`);

  let cachedActiveLegacySignals = [];
  if (PHASE10A_CONFIG.claimEnabled && topSignals.length > 0 && db && typeof db.collection === 'function') {
    try {
      const activeSnap = await db.collection('signals').where('signalStatus', '==', 'ACTIVE').get();
      activeSnap.forEach((docSnap) => {
        cachedActiveLegacySignals.push({ id: docSnap.id, ...(docSnap.data() || {}) });
      });
    } catch {
      cachedActiveLegacySignals = [];
    }
  }

  for (const rawSig of topSignals) {
    let sig = rawSig;
    // Final strict Anti-Chase guard right before dispatching to Telegram / Firestore / FCM
    const dispatchAntiChase = checkAntiChaseFilters({
      direction: sig.direction,
      close: sig.entryPrice,
      ema20: sig.ema20,
      mean20: sig.mean20,
      stdDev20: sig.stdDev20,
    });
    if (dispatchAntiChase.blocked) {
      console.log(`Skipped ${sig.symbol}: ${dispatchAntiChase.reason}`);
      continue;
    }

    // Final strict ADX / DMI Trend Strength & Exhaustion guard right before dispatch
    const dispatchAdxCheck = checkAdxDmiFilters({
      direction: sig.direction,
      adx14: sig.entryAdx ?? sig.adx14,
      plusDi: sig.entryPlusDI,
      minusDi: sig.entryMinusDI,
      rsi14: sig.entryRsi ?? sig.rsi14,
    });
    if (dispatchAdxCheck.blocked) {
      console.log(`Skipped ${sig.symbol}: ${dispatchAdxCheck.reason}`);
      continue;
    }

    // Phase 10 Unified 20-Indicator Engine (shadow mode logs comparison only; active mode gates & applies plan)
    const p10Ctx = phase10CtxMap.get(sig.id);
    if (PHASE10_UNIFIED_CONFIG.enabled) {
      if (!p10Ctx || p10Ctx.candles.length < 30) {
        console.log(
          `   [Phase10 UNIFIED ${PHASE10_UNIFIED_CONFIG.shadowMode ? 'SHADOW' : 'ACTIVE'}] ${sig.symbol} ${String(sig.timeframe).toUpperCase()} incomplete_candle_context(${p10Ctx?.candles?.length ?? 0}/30)`
        );
        if (!PHASE10_UNIFIED_CONFIG.shadowMode) {
          continue;
        }
      } else {
        const uEval = evaluateUnified20Confluence({
          symbol: sig.symbol,
          timeframe: sig.timeframe,
          candles: p10Ctx.candles,
          htfCandles: p10Ctx.htfCandles,
          btcCandles: p10Ctx.btcCandles,
        });
        const symbolTickSize = await resolveSymbolTickSize(sig.symbol);
        const uRisk = computeBalancedRiskPlan({
          direction: uEval.direction,
          entryPrice: uEval.entryPrice,
          atr14: uEval.atr14,
          swingHigh: uEval.swings.hiMax,
          swingLow: uEval.swings.loMin,
          tickSize: symbolTickSize,
          minPlannedRrOverride: PHASE10_UNIFIED_CONFIG.minPlannedRr,
        });
        console.log(
          `   [Phase10 UNIFIED ${PHASE10_UNIFIED_CONFIG.shadowMode ? 'SHADOW' : 'ACTIVE'}] ${sig.symbol} ${String(sig.timeframe).toUpperCase()} legacy=${sig.direction} unified=${uEval.direction} regime=${uEval.regime} score=${uEval.score}/100 htf=${uEval.htfBias} rsi=${uEval.rsi14} stretch=${uEval.ema20StretchPct}% tick=${symbolTickSize ?? 'fallback'} qualified=${uEval.qualified} rr=${uRisk.valid ? uRisk.riskRewardRatio : uRisk.reason} dq=${uEval.dataQualityCount}/20${uEval.rejectionReasons.length ? ` reasons=${uEval.rejectionReasons.slice(0, 3).join(',')}` : ''}`
        );
        if (!PHASE10_UNIFIED_CONFIG.shadowMode) {
          if (!uEval.qualified || !uRisk.valid || uEval.direction !== sig.direction) {
            console.log(`   [Phase10 UNIFIED ACTIVE] Blocked ${sig.symbol}: ${!uEval.qualified ? uEval.rejectionReasons.join(',') : !uRisk.valid ? uRisk.reason : 'direction_mismatch'}`);
            continue;
          }
          sig = {
            ...sig,
            entryPrice: uRisk.entryPrice,
            leverage: uRisk.leverage,
            stopLoss: uRisk.stopLoss,
            tp1: uRisk.tp1,
            tp2: uRisk.tp2,
            tp3: uRisk.tp3,
            slDistancePct: uRisk.slDistancePct,
            slRoiPct: uRisk.slRoiPct,
            tp1RoiPct: uRisk.tp1RoiPct,
          };
        }
      }
    }

    const html = formatTelegramHtml(sig);
    const signalUrl = buildSignalDeepLink(sig.id, 'signals');
    console.log(
      `-> ${sig.symbol} [${sig.timeframe}] ${sig.direction} ${sig.confidence}% | Lev: ${sig.leverage}x | Entry: ${sig.entryPrice} | TP1: ${sig.tp1} (+10% ROI) | SL: ${sig.stopLoss}`
    );

    // Phase 10A feature-flagged Claim-First Reconciliation / Shadow Mode (default OFF)
    if (PHASE10A_CONFIG.claimEnabled) {
      const canonicalId = buildCanonicalSignalId(
        sig.symbol,
        sig.direction,
        sig.createdAtMs || Date.now(),
        PHASE10A_CONFIG.bucketMs
      );
      const rrRatio = `1:${(sig.tp1RoiPct / Math.max(1, Math.abs(sig.slRoiPct))).toFixed(2)}`;
      const smcReason =
        `${sig.tier === 'SNIPER' ? 'Sniper MTF' : 'High-Prob Vol'} (${sig.passedCount}/6 Pillars • ` +
        `RSI ${sig.rsi14.toFixed(1)} • ADX ${sig.adx14.toFixed(1)} • Vol ${sig.volumeRatio.toFixed(2)}x)`;
      const claimPayload = {
        id: canonicalId,
        symbol: sig.symbol,
        direction: sig.direction,
        timeframe: sig.timeframe,
        exchange: sig.source || 'OKX / Multi-Exchange',
        confidence: Math.round(sig.confidence),
        entryPrice: sig.entryPrice,
        livePriceAtSignal: sig.entryPrice,
        recommendedLeverage: sig.leverage,
        marginMode: 'CROSS',
        stopLoss: sig.stopLoss,
        originalStopLoss: sig.stopLoss,
        slBasisLabel: 'Structural ATR Stop-Loss',
        tp1: sig.tp1,
        tp2: sig.tp2,
        tp3: sig.tp3,
        tpLevelsHit: [],
        roiPct: 0,
        peakRoiPct: 0,
        maxFavorableExcursionPct: 0,
        slDistancePct: Number(sig.slDistancePct.toFixed(2)),
        tp1RoiPct: Number(sig.tp1RoiPct.toFixed(1)),
        riskRewardRatio: rrRatio,
        signalTier: sig.tier,
        signalStatus: 'ACTIVE',
        tp1AlertSent: false,
        tp2AlertSent: false,
        beAlertSent: false,
        slAlertSent: false,
        smcReason: smcReason.slice(0, 250),
        formattedDhakaTime: String(sig.bstTime || '').slice(0, 90),
        ownerId: 'cloud_scanner_bot',
        sharedFeed: true,
        slTrailedToBreakeven: false,
        createdAtMs: sig.createdAtMs || Date.now(),
      };

      const canonicalSig = { ...sig, id: canonicalId };
      const canonicalUrl = buildSignalDeepLink(canonicalId, 'signals');
      const canonicalHtml = formatTelegramHtml(canonicalSig);

      const p10aResult = await executeClaimFirstDispatch({
        db,
        FieldValue,
        signalId: canonicalId,
        symbol: sig.symbol,
        direction: sig.direction,
        ownerSource: 'CLOUD_SCANNER',
        claimPayload,
        activeSignals: cachedActiveLegacySignals,
        config: PHASE10A_CONFIG,
        sendTelegram: async () => sendTelegramAlert(canonicalHtml, { signalUrl: canonicalUrl }),
        sendPush:
          deviceTokens.length > 0
            ? async () => sendMobilePushNotifications(db, messaging, canonicalSig, deviceTokens)
            : undefined,
      });

      if (p10aResult.mode === 'SHADOW') {
        console.log(
          `   [Phase10A SHADOW] ${canonicalId} -> ${p10aResult.shadow?.decision} (no Telegram/FCM/Firestore mutation)`
        );
      } else if (!p10aResult.claimResult?.acquired) {
        console.log(
          `   [Phase10A CLAIM] Skipped ${canonicalId}: ${p10aResult.claimResult?.reason} (owner=${p10aResult.claimResult?.ownerSource || 'none'})`
        );
      } else {
        console.log(
          `   [Phase10A CLAIM] Winner ${canonicalId} (${p10aResult.claimResult.reason}) -> TG=${p10aResult.outcomeStatus}, push=${p10aResult.pushDispatched}`
        );
      }
      continue;
    }

    // Legacy dispatch path (unchanged when PHASE10A_CLAIM_ENABLED=false)
    // Check Firestore first so duplicate New Signal alerts are never sent across scanner runs
    let alreadyAlerted = false;
    if (db) {
      try {
        const preSnap = await db.collection('signals').doc(sig.id).get();
        if (preSnap.exists && preSnap.data()?.newAlertSent === true) {
          alreadyAlerted = true;
          console.log(`   Skipping duplicate Telegram alert for ${sig.id} (newAlertSent=true).`);
        }
      } catch {
        // Proceed if pre-check fails transiently
      }
    }

    // 1. Send Telegram Alert with clickable deep link + inline button
    let telegramStatus = alreadyAlerted ? 'SENT' : 'PENDING';
    let telegramMessageId;
    let newAlertSent = alreadyAlerted;
    if (!alreadyAlerted) {
      try {
        const outcome = await sendTelegramAlert(html, { signalUrl });
        if (outcome.sent) {
          telegramStatus = 'SENT';
          newAlertSent = true;
          telegramMessageId = outcome.messageId;
          console.log(`   Telegram sent (Message ID #${outcome.messageId})`);
        }
      } catch (err) {
        telegramStatus = 'FAILED';
        console.error(`   Telegram send failed for ${sig.symbol}: ${err.message}`);
      }
    }

    // 2. Save Signal to Firestore (`signals` collection)
    let isDuplicate = false;
    try {
      const fsRes = await saveSignalToFirestore(db, sig, telegramStatus, {
        telegramMessageId,
        newAlertSent,
      });
      if (fsRes.saved && !fsRes.alreadyExists) {
        console.log(`   Saved signal ${sig.id} to Firestore.`);
      } else if (fsRes.alreadyExists) {
        isDuplicate = true;
      }
    } catch (err) {
      console.error(`   Firestore save failed for ${sig.symbol}: ${err.message}`);
    }

    // 3. Send High-Priority Mobile Push Notification via FCM (`device_tokens`)
    if (!isDuplicate && deviceTokens.length > 0) {
      try {
        const pushRes = await sendMobilePushNotifications(db, messaging, sig, deviceTokens);
        console.log(
          `   FCM Push dispatched: ${pushRes.sentCount} delivered, ${pushRes.failureCount} failed.`
        );
      } catch (err) {
        console.error(`   FCM Push failed for ${sig.symbol}: ${err.message}`);
      }
    }
  }

  await syncGlobalPortfolioSummary(db, pairs);
  console.log(`[${formatBangladeshTime()}] 24/7 Dual-Channel Cloud Scan complete.`);
}

async function startContinuousLoop() {
  while (true) {
    try {
      await runCloudScan();
    } catch (err) {
      console.error("Fatal cloud scanner error:", err);
    }
    console.log("Waiting 15s before starting next full scan...");
    await new Promise((r) => setTimeout(r, 15000));
  }
}
startContinuousLoop();
