/**
 * 24/7 Server-Side Autonomous Crypto Market Analysis & Signal Scanner Worker
 *
 * Runs continuously inside the Express server process (every 60 seconds, non-blocking)
 * so market analysis, signal detection, live TP1/SL status tracking, and optional Telegram
 * broadcasting stay active 24/7 even when no browser tab is open.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, cert, getApps, getApp, type App } from 'firebase-admin/app';
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';
import { callPythonAnalyze, callPythonPostMortem } from './serverPythonBridge.ts';
import {
  checkFunnelEarlyExitTrigger,
  evaluateThreeTierFunnel,
} from './src/utils/threeTierFunnelEngine.ts';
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
import {
  calcSmaAndStdDev,
  evaluateEmaRibbonGuard,
} from './src/utils/technicalEngine.ts';
import {
  formatServerBotTelegramMessage,
  type TelegramInlineKeyboardMarkup,
} from './src/utils/telegramDeepLink.ts';

export interface ServerDiscoveredSignal {
  id: string;
  symbol: string;
  exchange: string;
  direction: 'LONG' | 'SHORT';
  confidence: number;
  entryPrice: number;
  recommendedLeverage: number;
  marginMode: 'CROSS' | 'ISOLATED';
  stopLoss: number;
  originalStopLoss?: number;
  slTrailedToBreakeven: boolean;
  tp1: number;
  tp2: number;
  tp3: number;
  slDistancePct: number;
  tp1RoiPct: number;
  riskRewardRatio: string;
  signalTier: 'SNIPER' | 'HIGH_PROBABILITY';
  signalStatus: 'ACTIVE' | 'TP HIT' | 'SL HIT' | 'CLOSED_BE_TP1' | 'TP1_SECURED' | 'COMPLETED';
  telegramStatus: 'SENT' | 'PENDING' | 'FAILED';
  source: 'AUTO_SCANNER' | 'LIVE_SCANNER' | 'CLOUD_SCANNER';
  timeframe: string;
  smcReason: string;
  formattedDhakaTime: string;
  createdAt: number;
  updatedAt: number;
  tp1Hit?: boolean;
  tp1HitAt?: number;
  slHitAt?: number;
  slHitPrice?: number;
  closedAt?: number;
  closedPrice?: number;
  closeReason?: string;
  finalRoiPct?: number;
  highSinceSignal?: number;
  lowSinceSignal?: number;
  slBasisLabel?: string;
  maxFavorableExcursionPct?: number;
  timeStopTriggered?: boolean;
  timeStopAlertAt?: number;
  earlyExitReason?: string;
  lastCheckedAt?: number;
  lastLivePrice?: number;
  tpLevelsHit?: number[];
  telegramMessageId?: number;
  newAlertSent?: boolean;
  tp1AlertSent?: boolean;
  tp2AlertSent?: boolean;
  beAlertSent?: boolean;
  slAlertSent?: boolean;
}

export interface ServerPostMortemRecord {
  id: string;
  signalId: string;
  symbol: string;
  mode: 'TP' | 'SL';
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entryPrice: number;
  stopLoss: number;
  hitPrice: number;
  leverage: number;
  maxFavorableExcursionPct: number;
  entryAt: number;
  hitAt: number;
  summary: string;
  verdictCount: number;
  warnedCount: number;
  faultyCount: number;
  report: Record<string, unknown> | null;
  createdAt: number;
}

export interface WorkerHeartbeatStatus {
  docId: 'heartbeat';
  status: 'ONLINE' | 'DEGRADED';
  workerPid: number;
  uptimeSec: number;
  wsConnected: boolean;
  wsSymbolsTracked: number;
  wsReconnectCount: number;
  lastWsTickAt: number;
  lastScanAt: number;
  nextScanAt: number;
  isScanning: boolean;
  scansCompleted: number;
  pairsAnalyzed: number;
  activeSignalsCount: number;
  tpHits: number;
  slHits: number;
  postMortemsCount: number;
  telegramConfigured: boolean;
  exchangeConnectivity: string;
  storageMode: string;
}

export interface SignalReconciliationInput {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  originalStopLoss?: number;
  tp1: number;
  tp2?: number;
  tp3?: number;
  recommendedLeverage?: number;
  slTrailedToBreakeven?: boolean;
  tp1Hit?: boolean;
  tp1HitAt?: number;
  signalStatus?: string;
  highSinceSignal?: number;
  lowSinceSignal?: number;
  timeframe?: string;
  maxFavorableExcursionPct?: number;
  timeStopTriggered?: boolean;
  createdAt: number;
}

export interface SignalReconciliationResult {
  id: string;
  symbol: string;
  signalStatus: 'ACTIVE' | 'TP HIT' | 'SL HIT' | 'CLOSED_BE_TP1' | 'TP1_SECURED' | 'COMPLETED';
  livePrice: number | null;
  hitPrice?: number;
  hitAt?: number;
  closedAt?: number;
  closedPrice?: number;
  closeReason?: string;
  finalRoiPct?: number;
  highSinceSignal?: number;
  lowSinceSignal?: number;
  tp1Hit?: boolean;
  tpLevelsHit: number[];
  checkedCandles: number;
  maxFavorableExcursionPct?: number;
  slTrailedToBreakeven?: boolean;
  updatedStopLoss?: number;
  slBasisLabel?: string;
  timeStopTriggered?: boolean;
  earlyExitReason?: string;
}

export interface ServerScannerStats {
  scannerStatus: string;
  telegramStatus: string;
  exchangeConnectivity: string;
  isScanning: boolean;
  scansCompleted: number;
  pairsAnalyzed: number;
  qualifiedSignalsCount: number;
  rejectedSignalsCount: number;
  activeSignalsCount: number;
  pendingMessagesCount: number;
  successfulBroadcasts: number;
  failedBroadcasts: number;
  tpHits: number;
  slHits: number;
  lastSuccessfulScan: number;
  nextScanAt: number;
  lastBroadcastTimestamp: number;
  workerPid: number;
  retryQueueSize: number;
  wsConnected?: boolean;
  lastWsTickAt?: number;
}

interface RawCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface PairTicker {
  symbol: string;
  lastPrice: number;
  quoteVolume: number;
  priceChangePct: number;
  source: string;
}

const SCAN_INTERVAL_MS = 60_000;
const TOP_PAIRS_LIMIT = 80;
const MAX_STORED_SIGNALS = 1000;
const MAX_NEW_SIGNALS_PER_CYCLE = 6;
const MIN_CONFIDENCE_HIGH_PROB = 74;
const MIN_CONFIDENCE_SNIPER = 80;
const MIN_SNIPER_VOL_RATIO = 1.0;
const HIGH_PROB_VOL_SPIKE = 1.1;
const MIN_PAIR_VOLUME_24H_USD = 5_000_000;
const MAX_SL_DISTANCE_PCT = 2.6;
const MIN_TP1_RR_RATIO = 0.85;
const PHASE10A_CONFIG = loadPhase10AConfig(process.env);
const PHASE10_UNIFIED_CONFIG = loadPhase10UnifiedConfig(process.env);

const BLOCKED_BASES = new Set([
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDD', 'USDE', 'USD1', 'PYUSD', 'AEUR', 'EUR', 'GBP',
  'PAXG', 'XAUT', 'CL', 'WTI', 'BRENT', 'USOIL', 'UKOIL', 'OIL', 'XAU', 'XAG', 'GOLD', 'SILVER',
  'SPX', 'NDX', 'DXY', 'BTCDOM', 'KORU', 'SKHYNIX', 'TSLA', 'NVDA', 'AAPL', 'AMZN', 'MSFT', 'GOOG', 'META', 'COIN', 'MSTR',
]);

function isValidUsdtPair(symbol: string): boolean {
  if (!symbol || !symbol.endsWith('USDT')) return false;
  if (/(UP|DOWN|BEAR|BULL)USDT$/.test(symbol)) return false;
  const base = symbol.slice(0, -4);
  if (BLOCKED_BASES.has(base)) return false;
  return /^[A-Z0-9]{2,14}USDT$/.test(symbol);
}

function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0.00';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.05) return price.toFixed(5);
  return price.toFixed(6);
}

function roundPrice(price: number): number {
  return Number(formatPrice(price));
}

function formatDhakaTime(ts: number): string {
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
    return `${datePart} • ${timePart}`;
  } catch {
    return new Date(ts).toISOString();
  }
}

async function fetchJsonTimeout(url: string, timeoutMs = 6000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AsrafulCryptoSignalServerWorker/2.0' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function calcEma(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = new Array<number>(values.length);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcWilderRsiSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcWilderRsi(closes: number[], period = 14): number {
  const series = calcWilderRsiSeries(closes, period);
  return series[series.length - 1] ?? 50;
}

function calcSupertrendServer(candles: RawCandle[], period = 10, mult = 3.0): 'BULLISH' | 'BEARISH' {
  const n = candles.length;
  if (n < period + 2) return 'BULLISH';
  const tr: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
  }
  let atr = 0;
  for (let i = 1; i <= period; i++) atr += tr[i];
  atr /= period;

  let finalUpper = (candles[period].high + candles[period].low) / 2 + mult * atr;
  let finalLower = (candles[period].high + candles[period].low) / 2 - mult * atr;
  let dir: 'BULLISH' | 'BEARISH' = candles[period].close >= finalUpper ? 'BULLISH' : 'BEARISH';

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * atr;
    const basicLower = hl2 - mult * atr;
    const prevClose = candles[i - 1].close;

    finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
    finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;

    if (dir === 'BULLISH' && candles[i].close < finalLower) {
      dir = 'BEARISH';
    } else if (dir === 'BEARISH' && candles[i].close > finalUpper) {
      dir = 'BULLISH';
    }
  }
  return dir;
}

function calcMfi14Server(candles: RawCandle[], period = 14): number {
  const n = candles.length;
  if (n <= period) return 50;
  let pos = 0;
  let neg = 0;
  for (let i = n - period; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tp = (c.high + c.low + c.close) / 3;
    const prevTp = (p.high + p.low + p.close) / 3;
    const rmf = tp * (c.volume || 0);
    if (tp > prevTp) pos += rmf;
    else if (tp < prevTp) neg += rmf;
  }
  if (neg === 0) return pos === 0 ? 50 : 100;
  return 100 - 100 / (1 + pos / neg);
}

function calcAtrAndAdx(candles: RawCandle[], period = 14) {
  const n = candles.length;
  if (n < period * 2) return { atr14: 0, adx14: 0, plusDi: 0, minusDi: 0 };
  const tr: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const hd = cur.high - prev.high;
    const ld = prev.low - cur.low;
    tr.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
    plusDm.push(hd > ld && hd > 0 ? hd : 0);
    minusDm.push(ld > hd && ld > 0 ? ld : 0);
  }
  let atr = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let smoothPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothTr = tr.slice(0, period).reduce((a, b) => a + b, 0);
  const dxList: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < tr.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    const pdi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const mdi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    lastPlusDi = pdi;
    lastMinusDi = mdi;
    const sum = pdi + mdi;
    dxList.push(sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0);
  }

  let adx14 =
    dxList.slice(0, period).reduce((a, b) => a + b, 0) /
    Math.max(1, Math.min(period, dxList.length));
  for (let i = period; i < dxList.length; i++) {
    adx14 = (adx14 * (period - 1) + dxList[i]) / period;
  }
  return { atr14: atr, adx14, plusDi: lastPlusDi, minusDi: lastMinusDi };
}

function isHighBetaServerSymbol(symbol?: string): boolean {
  if (!symbol) return false;
  const base = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(USDT|USDC|PERP|USD)$/i, '');
  if (!base) return false;
  if (/^(1000|10000|1000000|1M)[A-Z0-9]{2,}$/.test(base)) return true;
  return /(FARTCOIN|PEPE|BANANAS31|SHIB|BONK|FLOKI|WIF|DOGE|POPCAT|BRETT|MEW|BOME|NEIRO|PNUT|MOODENG|GOAT|TURBO|MEME|TRUMP|PENGU|SPX|AI16Z|VINE|PIPPIN)/.test(
    base
  );
}

function analyzeCandles(candles: RawCandle[], symbol?: string) {
  if (!candles || candles.length < 65) return null;
  const closed = candles.slice(0, -1);
  const closes = closed.map((c) => c.close);
  const n = closed.length;
  const last = closed[n - 1];
  const prev = closed[n - 2];

  const ema9 = calcEma(closes, 9);
  const ema20 = calcEma(closes, 20);
  const ema21 = calcEma(closes, 21);
  const ema50 = calcEma(closes, 50);
  const ema200 = calcEma(closes, Math.min(200, n));

  const lookback = Math.min(6, n - 2);
  let emaCrossBull = false;
  let emaCrossBear = false;
  for (let i = n - lookback; i < n; i++) {
    if (ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i]) emaCrossBull = true;
    if (ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i]) emaCrossBear = true;
    if (ema20[i - 1] <= ema50[i - 1] && ema20[i] > ema50[i]) emaCrossBull = true;
    if (ema20[i - 1] >= ema50[i - 1] && ema20[i] < ema50[i]) emaCrossBear = true;
  }

  const rsi14 = calcWilderRsi(closes, 14);
  const prevRsi14 = calcWilderRsi(closes.slice(0, -1), 14);

  const ema12 = calcEma(closes, 12);
  const ema26 = calcEma(closes, 26);
  const macd = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalLine = calcEma(macd, 9);
  const macdCur = macd[n - 1];
  const macdSig = signalLine[n - 1];
  const macdHist = macdCur - macdSig;
  const prevHist = macd[n - 2] - signalLine[n - 2];

  const { atr14, adx14, plusDi, minusDi } = calcAtrAndAdx(closed, 14);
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
  const vol20 = closed.slice(-21, -1);
  const avgVol20 = vol20.reduce((s, c) => s + c.volume, 0) / Math.max(1, vol20.length);
  const volumeRatio = avgVol20 > 0 ? last.volume / avgVol20 : 1;

  const prev10 = closed.slice(-11, -1);
  const prev10High = Math.max(...prev10.map((c) => c.high));
  const prev10Low = Math.min(...prev10.map((c) => c.low));

  const e20 = ema20[n - 1];
  const e50 = ema50[n - 1];
  const e200 = ema200[n - 1];

  // Anti-Chase & Candle Quality Metrics
  const candleRange = Math.max(1e-9, last.high - last.low);
  const candleBody = Math.abs(last.close - last.open);
  const bodyRatio = candleBody / candleRange;
  const upperWickRatio = (last.high - Math.max(last.open, last.close)) / candleRange;
  const lowerWickRatio = (Math.min(last.open, last.close) - last.low) / candleRange;
  const distFromEma20Atr = Math.abs(last.close - e20) / Math.max(1e-9, atr14);

  const bullCandleConfirmed = last.close > last.open && bodyRatio >= 0.25 && upperWickRatio <= 0.52;
  const bearCandleConfirmed = last.close < last.open && bodyRatio >= 0.25 && lowerWickRatio <= 0.52;

  // EMA Ribbon (20/50/200) Post-Mortem Audit Guards (Stretch <=1.2%, Z ±1.5σ, Gap >=0.15%, ADX >=22)
  const { sma: sma20Val, stdDev: stdDev20Val } = calcSmaAndStdDev(closes, 20);
  const emaGuardLong = evaluateEmaRibbonGuard({
    close: last.close,
    ema20: e20,
    ema50: e50,
    ema200: e200,
    sma20: sma20Val,
    stdDev20: stdDev20Val,
    adx14,
    direction: 'LONG',
  });
  const emaGuardShort = evaluateEmaRibbonGuard({
    close: last.close,
    ema20: e20,
    ema50: e50,
    ema200: e200,
    sma20: sma20Val,
    stdDev20: stdDev20Val,
    adx14,
    direction: 'SHORT',
  });

  const bullPillars = [
    emaGuardLong.isAllowed,
    rsi14 >= 45 && rsi14 <= 72 && rsi14 >= prevRsi14 - 1.5,
    macdCur > macdSig || macdHist >= prevHist,
    adx14 >= 18 && adx14 <= 56 && plusDi > minusDi,
    last.close >= vwap && volumeRatio >= 0.85,
    (last.close > prev.high && last.low >= prev10Low) || last.close > prev10High * 0.996,
  ];

  const bearPillars = [
    emaGuardShort.isAllowed,
    rsi14 >= 28 && rsi14 <= 55 && rsi14 <= prevRsi14 + 1.5,
    macdCur < macdSig || macdHist <= prevHist,
    adx14 >= 18 && adx14 <= 56 && minusDi > plusDi,
    last.close <= vwap && volumeRatio >= 0.85,
    (last.close < prev.low && last.high <= prev10High) || last.close < prev10Low * 1.004,
  ];

  const bullCount = bullPillars.filter(Boolean).length;
  const bearCount = bearPillars.filter(Boolean).length;
  const direction: 'LONG' | 'SHORT' = bullCount >= bearCount ? 'LONG' : 'SHORT';
  const passedCount = direction === 'LONG' ? bullCount : bearCount;
  const activeEmaGuard = direction === 'LONG' ? emaGuardLong : emaGuardShort;

  const atrPct = last.close > 0 ? (atr14 / last.close) * 100 : 0;
  const isHighBeta = isHighBetaServerSymbol(symbol) || atrPct > 1.2;
  const leadingMult = isHighBeta ? 2.0 : 1.0;
  const laggingMult = isHighBeta ? 0.5 : 1.0;

  // Compute live 10-bar CVD % for leading orderflow confirmation
  let netDelta10 = 0;
  let totVol10 = 0;
  for (let i = Math.max(0, n - 10); i < n; i++) {
    const c = closed[i];
    const rng = Math.max(1e-9, c.high - c.low);
    const buyRatio = Math.max(0.05, Math.min(0.95, (c.close - c.low) / rng));
    netDelta10 += c.volume * (2 * buyRatio - 1);
    totVol10 += c.volume;
  }
  const cvdDeltaPct = totVol10 > 0 ? (netDelta10 / totVol10) * 100 : 0;
  const cvdAligned = direction === 'LONG' ? cvdDeltaPct > 5 : cvdDeltaPct < -5;
  const cvdOpposing = direction === 'LONG' ? cvdDeltaPct < -10 : cvdDeltaPct > 10;

  const baseScore = (passedCount / 6) * 74;
  const adxBonus = adx14 >= 22 && adx14 <= 48 ? Math.min(10, (adx14 - 20) * 0.5) : 0;
  const volBonus = Math.min(10, Math.max(0, (volumeRatio - 1.1) * 9));
  const cvdOrderflowBonus = cvdAligned ? 4 * leadingMult : cvdOpposing ? -6 * leadingMult : 0;
  const trendAlignBonus =
    (direction === 'LONG'
      ? last.close > e200 && e50 >= e200 ? 6 : 0
      : last.close < e200 && e50 <= e200 ? 6 : 0) * laggingMult;
  const confidence = Math.max(
    10,
    Math.min(96, Math.round(baseScore + adxBonus + volBonus + cvdOrderflowBonus + trendAlignBonus))
  );

  // Pro Anti-Chop & Anti-Chase Metrics: CHOP(14), Z-Score(20), and HMA(21) slope
  let choppiness14 = 48;
  if (n >= 16) {
    let trSum = 0;
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = n - 14; i < n; i++) {
      const c = closed[i];
      const p = closed[i - 1];
      trSum += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
      if (c.high > hh) hh = c.high;
      if (c.low < ll) ll = c.low;
    }
    choppiness14 = Math.min(88, Math.max(12, (100 * Math.log10(Math.max(1.01, trSum / Math.max(1e-9, hh - ll)))) / Math.log10(14)));
  }

  let zScore20 = 0;
  if (n >= 20) {
    const slice20 = closes.slice(-20);
    const mean20 = slice20.reduce((a, b) => a + b, 0) / 20;
    const var20 = slice20.reduce((a, v) => a + (v - mean20) ** 2, 0) / 20;
    zScore20 = (last.close - mean20) / Math.sqrt(Math.max(1e-12, var20));
  }

  const calcWmaVal = (arr: number[], period: number, endIdx: number): number => {
    const start = Math.max(0, endIdx - period + 1);
    const len = endIdx - start + 1;
    let sum = 0;
    let denom = 0;
    for (let k = 0; k < len; k++) {
      sum += arr[start + k] * (k + 1);
      denom += k + 1;
    }
    return denom > 0 ? sum / denom : arr[endIdx];
  };
  const hma21Cur = 2 * calcWmaVal(closes, 10, n - 1) - calcWmaVal(closes, 21, n - 1);
  const hma21Prev = 2 * calcWmaVal(closes, 10, n - 2) - calcWmaVal(closes, 21, n - 2);
  const hmaSlopeAligned = direction === 'LONG' ? hma21Cur > hma21Prev && last.close > hma21Cur : hma21Cur < hma21Prev && last.close < hma21Cur;

  // Rule 1 & Rule 3: Supertrend(10,3) + Stochastic RSI %K + CCI(20) + Williams %R(14) + MFI(14) Climax Exhaustion Veto
  const supertrendDir = calcSupertrendServer(closed, 10, 3.0);
  const supertrendAligned =
    (direction === 'LONG' && supertrendDir === 'BULLISH') ||
    (direction === 'SHORT' && supertrendDir === 'BEARISH');

  const rsiSeries14 = calcWilderRsiSeries(closes, 14);
  const stochRaw = new Array<number>(n).fill(50);
  for (let i = 14; i < n; i++) {
    const win = rsiSeries14.slice(Math.max(0, i - 13), i + 1);
    const lo = Math.min(...win);
    const hi = Math.max(...win);
    stochRaw[i] = hi > lo ? ((rsiSeries14[i] - lo) / (hi - lo)) * 100 : 50;
  }
  const stochRsiK =
    n >= 3 ? (stochRaw[n - 1] + stochRaw[n - 2] + stochRaw[n - 3]) / 3 : stochRaw[n - 1] ?? 50;
  const prevStochK =
    n >= 4 ? (stochRaw[n - 2] + stochRaw[n - 3] + stochRaw[n - 4]) / 3 : stochRsiK;
  const prev2StochK =
    n >= 5 ? (stochRaw[n - 3] + stochRaw[n - 4] + stochRaw[n - 5]) / 3 : prevStochK;
  const stochRsiD = (stochRsiK + prevStochK + prev2StochK) / 3;

  // Kaufman Efficiency Ratio (10) to detect noisy chop before entry
  let ker10 = 0.35;
  if (n >= 12) {
    const netChange = Math.abs(closes[n - 1] - closes[n - 11]);
    let volatilitySum = 0;
    for (let i = n - 10; i < n; i++) {
      volatilitySum += Math.abs(closes[i] - closes[i - 1]);
    }
    ker10 = volatilitySum > 1e-12 ? netChange / volatilitySum : 0;
  }

  let cci20 = 0;
  if (n >= 20) {
    const tps = closed.slice(-20).map((c) => (c.high + c.low + c.close) / 3);
    const smaTp = tps.reduce((a, b) => a + b, 0) / tps.length;
    const meanDev = tps.reduce((a, v) => a + Math.abs(v - smaTp), 0) / tps.length;
    cci20 = meanDev > 1e-12 ? (tps[tps.length - 1] - smaTp) / (0.015 * meanDev) : 0;
  }

  let williamsR14 = -50;
  if (n >= 14) {
    const win14 = closed.slice(-14);
    const hh = Math.max(...win14.map((c) => c.high));
    const ll = Math.min(...win14.map((c) => c.low));
    williamsR14 = hh > ll ? ((hh - last.close) / (hh - ll)) * -100 : -50;
  }

  const mfi14 = calcMfi14Server(closed, 14);

  const climaxFlags: string[] = [];
  if (direction === 'SHORT') {
    if (rsi14 < 32) climaxFlags.push('RSI<32');
    if (williamsR14 < -80) climaxFlags.push('WR<-80');
    if (cci20 < -120) climaxFlags.push('CCI<-120');
    if (mfi14 < 32) climaxFlags.push('MFI<32');
    if (stochRsiK < 15) climaxFlags.push('StochRSI_K<15');
  } else {
    if (rsi14 > 68) climaxFlags.push('RSI>68');
    if (williamsR14 > -20) climaxFlags.push('WR>-20');
    if (cci20 > 120) climaxFlags.push('CCI>120');
    if (mfi14 > 68) climaxFlags.push('MFI>68');
    if (stochRsiK > 85) climaxFlags.push('StochRSI_K>85');
  }
  const climaxExhaustionBlocked = climaxFlags.length >= 2 && volumeRatio >= 2.0;

  // Calibrated Anti-Chop, Anti-Chase & Institutional Entry Quality Flags
  const notChoppy = choppiness14 < 61.5 && ker10 >= 0.16;
  const isZPumpExhaustion = zScore20 > 2.0 && volumeRatio > 5.0;
  const isZDumpExhaustion = zScore20 < -2.0 && volumeRatio > 5.0;
  const notZChase =
    Math.abs(zScore20) <= 1.5 && !isZPumpExhaustion && !isZDumpExhaustion;
  const notOverextended =
    distFromEma20Atr <= 2.2 &&
    activeEmaGuard.ema20StretchPct <= 1.2 &&
    notZChase;
  const candleQualityOk = direction === 'LONG' ? bullCandleConfirmed : bearCandleConfirmed;
  const rsiHealthy =
    direction === 'LONG'
      ? rsi14 >= 44 && rsi14 <= 72
      : rsi14 >= 28 && rsi14 <= 56;
  const macroTrendOk =
    !activeEmaGuard.isTangled &&
    (direction === 'LONG'
      ? (last.close > e50 && e20 > e50) || last.close > e200
      : (last.close < e50 && e20 < e50) || last.close < e200);

  // Rule 1 TS Active Indicator Warnings (blocks entry if Supertrend warns, EMA Ribbon guard blocks, OR >= 3 indicators warn)
  const tsWarnings: string[] = [];
  if (!supertrendAligned) tsWarnings.push('Supertrend');
  if (ker10 < 0.16) tsWarnings.push('Kaufman Efficiency Ratio');
  if (adx14 < 22) tsWarnings.push('ADX Chop (<22)');
  if (choppiness14 >= 61.5) tsWarnings.push('Choppiness Index');
  if (!hmaSlopeAligned) tsWarnings.push('HMA(21)');
  if (!notZChase) tsWarnings.push('ZSCORE_ANTI_CHASE_BLOCKED');
  if (activeEmaGuard.flags.includes('EMA20_STRETCHED_WAIT_PULLBACK')) {
    tsWarnings.push('EMA20_STRETCHED_WAIT_PULLBACK');
  }
  if (activeEmaGuard.isTangled) tsWarnings.push('NEUTRAL_TANGLED');
  if (climaxExhaustionBlocked) tsWarnings.push('Climax Exhaustion');
  if (direction === 'LONG' ? stochRsiK > 88 && stochRsiK < stochRsiD : stochRsiK < 12 && stochRsiK > stochRsiD) {
    tsWarnings.push('StochRSI Exhaustion');
  }
  if (direction === 'LONG' ? macdCur < macdSig && macdHist < prevHist : macdCur > macdSig && macdHist > prevHist) {
    tsWarnings.push('MACD Momentum');
  }
  const warningVetoBlocked =
    !supertrendAligned ||
    !activeEmaGuard.isAllowed ||
    tsWarnings.length >= 3;

  return {
    direction,
    passedCount,
    confidence,
    closePrice: last.close,
    atr14,
    adx14,
    rsi14,
    stochRsiK,
    stochRsiD,
    ker10,
    volumeRatio,
    choppiness14,
    zScore20,
    emaAlignment: activeEmaGuard.alignment,
    emaRibbonAllowed: activeEmaGuard.isAllowed,
    emaRibbonFlag: activeEmaGuard.flag,
    emaRibbonFlags: activeEmaGuard.flags,
    ema20StretchPct: activeEmaGuard.ema20StretchPct,
    ribbonGapPct: activeEmaGuard.ribbonGapPct,
    supertrendDir,
    supertrendAligned,
    climaxExhaustionBlocked,
    climaxFlags,
    tsWarnings,
    warningVetoBlocked,
    htfTrendAligned: activeEmaGuard.isAllowed,
    entryQualityPassed:
      !warningVetoBlocked &&
      !climaxExhaustionBlocked &&
      activeEmaGuard.isAllowed &&
      supertrendAligned &&
      notChoppy &&
      notOverextended &&
      hmaSlopeAligned &&
      candleQualityOk &&
      rsiHealthy &&
      macroTrendOk &&
      adx14 >= 22 &&
      adx14 <= 56,
  };
}

let cachedBinanceCryptoWhitelist: { symbols: Set<string>; expiresAt: number } | null = null;
const cachedBinanceTickSizes = new Map<string, number>();
let cachedBybitTickSizes: { map: Map<string, number>; expiresAt: number } = {
  map: new Map(),
  expiresAt: 0,
};

async function fetchBinanceCryptoPerpWhitelist(): Promise<Set<string> | null> {
  const now = Date.now();
  if (cachedBinanceCryptoWhitelist && cachedBinanceCryptoWhitelist.expiresAt > now) {
    return cachedBinanceCryptoWhitelist.symbols;
  }
  const info = await fetchJsonTimeout('https://fapi.binance.com/fapi/v1/exchangeInfo', 7000);
  if (!Array.isArray(info?.symbols)) return cachedBinanceCryptoWhitelist?.symbols ?? null;

  const symbols = new Set<string>();
  for (const s of info.symbols) {
    const subTypes: string[] = Array.isArray(s?.underlyingSubType) ? s.underlyingSubType : [];
    const isTradFi = subTypes.some((t) => /tradfi|equity|stock|commodity|forex|etf/i.test(String(t)));
    if (
      s?.status === 'TRADING' &&
      s?.quoteAsset === 'USDT' &&
      s?.contractType === 'PERPETUAL' &&
      s?.underlyingType === 'COIN' &&
      !isTradFi &&
      isValidUsdtPair(String(s.symbol || ''))
    ) {
      const sym = String(s.symbol);
      symbols.add(sym);
      const pf = Array.isArray(s?.filters)
        ? s.filters.find((f: any) => f?.filterType === 'PRICE_FILTER')
        : null;
      const tick = Number(pf?.tickSize);
      if (Number.isFinite(tick) && tick > 0) {
        cachedBinanceTickSizes.set(sym, tick);
      }
    }
  }

  if (symbols.size >= 20) {
    cachedBinanceCryptoWhitelist = { symbols, expiresAt: now + 30 * 60_000 };
    return symbols;
  }
  return cachedBinanceCryptoWhitelist?.symbols ?? null;
}

async function fetchBybitTickSizesCached(): Promise<Map<string, number>> {
  const now = Date.now();
  if (cachedBybitTickSizes.expiresAt > now && cachedBybitTickSizes.map.size > 0) {
    return cachedBybitTickSizes.map;
  }
  try {
    const res = await fetchJsonTimeout(
      'https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000',
      7000
    );
    const list = res?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      const next = new Map<string, number>();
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

async function resolveSymbolTickSize(symbol: string): Promise<number | undefined> {
  const sym = String(symbol || '').toUpperCase();
  if (!sym) return undefined;
  if (cachedBinanceTickSizes.has(sym)) return cachedBinanceTickSizes.get(sym);
  try {
    if (!cachedBinanceCryptoWhitelist || cachedBinanceCryptoWhitelist.expiresAt <= Date.now()) {
      await fetchBinanceCryptoPerpWhitelist();
      if (cachedBinanceTickSizes.has(sym)) return cachedBinanceTickSizes.get(sym);
    }
  } catch {
    // Fall through to Bybit instruments cache
  }
  const bybitMap = await fetchBybitTickSizesCached();
  return bybitMap.get(sym);
}

async function fetchTopPairs(): Promise<PairTicker[]> {
  const [fapi, cryptoWhitelist] = await Promise.all([
    fetchJsonTimeout('https://fapi.binance.com/fapi/v1/ticker/24hr', 6000),
    fetchBinanceCryptoPerpWhitelist(),
  ]);
  if (Array.isArray(fapi) && fapi.length > 0) {
    const pairs = fapi
      .filter((t: any) => {
        const sym = String(t.symbol || '');
        if (!isValidUsdtPair(sym) || Number(t.quoteVolume) < MIN_PAIR_VOLUME_24H_USD) return false;
        if (cryptoWhitelist && !cryptoWhitelist.has(sym)) return false;
        return true;
      })
      .sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, TOP_PAIRS_LIMIT)
      .map((t: any) => ({
        symbol: String(t.symbol),
        lastPrice: Number(t.lastPrice),
        quoteVolume: Number(t.quoteVolume),
        priceChangePct: Number(t.priceChangePercent) || 0,
        source: 'Binance Futures',
      }));
    if (pairs.length >= 15) return pairs;
  }

  const bybit = await fetchJsonTimeout('https://api.bybit.com/v5/market/tickers?category=linear', 6000);
  const list = bybit?.result?.list;
  if (Array.isArray(list) && list.length > 0) {
    return list
      .filter((t: any) => isValidUsdtPair(String(t.symbol || '')) && Number(t.turnover24h) >= MIN_PAIR_VOLUME_24H_USD)
      .sort((a: any, b: any) => Number(b.turnover24h) - Number(a.turnover24h))
      .slice(0, TOP_PAIRS_LIMIT)
      .map((t: any) => ({
        symbol: String(t.symbol),
        lastPrice: Number(t.lastPrice),
        quoteVolume: Number(t.turnover24h),
        priceChangePct: (Number(t.price24hPcnt) || 0) * 100,
        source: 'Bybit V5',
      }));
  }

  // Fallback 3: OKX V5 USDT-SWAP Tickers (US/Cloud geo-block resilient)
  const okx = await fetchJsonTimeout('https://www.okx.com/api/v5/market/tickers?instType=SWAP', 6500);
  const okxList = okx?.data;
  if (Array.isArray(okxList) && okxList.length > 0) {
    const okxPairs = okxList
      .map((t: any) => {
        const instId = String(t?.instId || '').toUpperCase();
        if (!instId.endsWith('-USDT-SWAP')) return null;
        const base = instId.replace(/-USDT-SWAP$/, '').replace(/[^A-Z0-9]/g, '');
        const symbol = `${base}USDT`;
        if (!isValidUsdtPair(symbol)) return null;
        const lastPrice = Number(t.last);
        const open24h = Number(t.open24h || t.sodUtc0);
        const quoteVolume = Number(t.volCcy24h) * (Number.isFinite(lastPrice) ? lastPrice : 0);
        const priceChangePct =
          Number.isFinite(open24h) && open24h > 0 && Number.isFinite(lastPrice)
            ? Number((((lastPrice - open24h) / open24h) * 100).toFixed(2))
            : 0;
        if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
        return {
          symbol,
          lastPrice,
          quoteVolume,
          priceChangePct,
          source: 'OKX SWAP',
        };
      })
      .filter((p: PairTicker | null): p is PairTicker => p !== null && p.quoteVolume >= MIN_PAIR_VOLUME_24H_USD)
      .sort((a: PairTicker, b: PairTicker) => b.quoteVolume - a.quoteVolume)
      .slice(0, TOP_PAIRS_LIMIT);
    if (okxPairs.length >= 10) return okxPairs;
  }

  // Fallback 4: Gate.io USDT Perpetual Futures Tickers
  const gate = await fetchJsonTimeout('https://api.gateio.ws/api/v4/futures/usdt/tickers', 6500);
  if (Array.isArray(gate) && gate.length > 0) {
    return gate
      .map((t: any) => {
        const contract = String(t?.contract || '').toUpperCase();
        if (!contract.endsWith('_USDT')) return null;
        const symbol = contract.replace('_USDT', 'USDT').replace(/[^A-Z0-9]/g, '');
        if (!isValidUsdtPair(symbol)) return null;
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
      .filter((p: PairTicker | null): p is PairTicker => p !== null && p.quoteVolume >= MIN_PAIR_VOLUME_24H_USD)
      .sort((a: PairTicker, b: PairTicker) => b.quoteVolume - a.quoteVolume)
      .slice(0, TOP_PAIRS_LIMIT);
  }

  return [];
}

async function fetchCandles(
  symbol: string,
  interval: '5m' | '15m' | '1h',
  limit = 600
): Promise<RawCandle[]> {
  const safeLimit = Math.min(1000, Math.max(20, limit));
  const fapi = await fetchJsonTimeout(
    `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${safeLimit}`,
    5000
  );
  if (Array.isArray(fapi) && fapi.length >= 2) {
    return fapi.map((k: any) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
  }

  const bybitTf = interval === '1h' ? '60' : interval === '5m' ? '5' : '15';
  const bybit = await fetchJsonTimeout(
    `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${bybitTf}&limit=${safeLimit}`,
    5000
  );
  const list = bybit?.result?.list;
  if (Array.isArray(list) && list.length >= 2) {
    return list
      .slice()
      .reverse()
      .map((k: any) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
  }

  const base = symbol.replace(/USDT$/, '').replace(/^1000/, '');
  const scale = /^1000[A-Z]/.test(symbol) ? 1000 : 1;

  // Fallback 3: OKX V5 USDT-SWAP Candles
  const okxBar = interval === '1h' ? '1H' : interval === '5m' ? '5m' : '15m';
  const okx = await fetchJsonTimeout(
    `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(base)}-USDT-SWAP&bar=${okxBar}&limit=${Math.min(300, safeLimit)}`,
    5500
  );
  const okxRows = okx?.data;
  if (Array.isArray(okxRows) && okxRows.length >= 2) {
    return okxRows
      .slice()
      .reverse()
      .map((k: any) => ({
        time: Number(k[0]),
        open: Number(k[1]) * scale,
        high: Number(k[2]) * scale,
        low: Number(k[3]) * scale,
        close: Number(k[4]) * scale,
        volume: Number(k[5]),
      }));
  }

  // Fallback 4: Gate.io USDT Perpetual Candlesticks
  const gate = await fetchJsonTimeout(
    `https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(base)}_USDT&interval=${interval}&limit=${Math.min(300, safeLimit)}`,
    5500
  );
  if (Array.isArray(gate) && gate.length >= 2) {
    return gate
      .map((k: any) => ({
        time: Number(k.t) * 1000,
        open: Number(k.o) * scale,
        high: Number(k.h) * scale,
        low: Number(k.l) * scale,
        close: Number(k.c) * scale,
        volume: Number(k.v),
      }))
      .sort((a: RawCandle, b: RawCandle) => a.time - b.time);
  }

  return [];
}

async function fetchLiveSymbolPrice(symbol: string): Promise<number | null> {
  const sym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!isValidUsdtPair(sym)) return null;

  const fapi = await fetchJsonTimeout(
    `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(sym)}`,
    3500
  );
  const fPrice = Number(fapi?.price);
  if (Number.isFinite(fPrice) && fPrice > 0) return fPrice;

  const bybit = await fetchJsonTimeout(
    `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(sym)}`,
    3500
  );
  const bPrice = Number(bybit?.result?.list?.[0]?.lastPrice || bybit?.result?.list?.[0]?.markPrice);
  if (Number.isFinite(bPrice) && bPrice > 0) return bPrice;

  const spot = await fetchJsonTimeout(
    `https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(sym)}`,
    3500
  );
  const sPrice = Number(spot?.price);
  if (Number.isFinite(sPrice) && sPrice > 0) return sPrice;

  const base = sym.replace(/USDT$/, '').replace(/^1000/, '');
  const scale = /^1000[A-Z]/.test(sym) ? 1000 : 1;

  const okx = await fetchJsonTimeout(
    `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(base)}-USDT-SWAP`,
    3500
  );
  const oPrice = Number(okx?.data?.[0]?.last) * scale;
  if (Number.isFinite(oPrice) && oPrice > 0) return oPrice;

  const gate = await fetchJsonTimeout(
    `https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=${encodeURIComponent(base)}_USDT`,
    3500
  );
  const gPrice = Number(gate?.[0]?.last || gate?.[0]?.mark_price) * scale;
  if (Number.isFinite(gPrice) && gPrice > 0) return gPrice;

  return null;
}

export async function evaluateSignalAgainstLiveMarket(
  input: SignalReconciliationInput,
  knownLivePrice?: number | null
): Promise<SignalReconciliationResult> {
  const sym = String(input.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const now = Date.now();
  const isLong = input.direction === 'LONG';
  const entry = Number(input.entryPrice);
  const initialSl = Number(input.stopLoss);
  const tp1 = Number(input.tp1);
  const tp2 = Number(input.tp2) || 0;
  const tp3 = Number(input.tp3) || 0;
  const leverage = Number(input.recommendedLeverage) || 10;
  const createdAt = Number(input.createdAt) || now - 15 * 60_000;
  const tfUpper = String(input.timeframe || (String(input.id || '').toUpperCase().includes('_15M_') ? '15M' : '15M')).toUpperCase();
  const is15m = tfUpper === '15M';

  let livePrice =
    typeof knownLivePrice === 'number' && Number.isFinite(knownLivePrice) && knownLivePrice > 0
      ? knownLivePrice
      : await fetchLiveSymbolPrice(sym);

  if (!Number.isFinite(entry) || entry <= 0 || !isValidUsdtPair(sym)) {
    return {
      id: input.id,
      symbol: sym,
      signalStatus: 'ACTIVE',
      livePrice,
      tpLevelsHit: [],
      checkedCandles: 0,
    };
  }

  const ageMinutes = Math.max(1, (now - createdAt) / 60_000);
  const interval: '5m' | '15m' | '1h' =
    ageMinutes <= 750 ? '5m' : ageMinutes <= 2400 ? '15m' : '1h';
  const intervalMs = interval === '5m' ? 300_000 : interval === '15m' ? 900_000 : 3_600_000;

  const candles = await fetchCandles(sym, interval, 180);
  if (!livePrice && candles.length > 0) {
    livePrice = candles[candles.length - 1].close;
  }

  const tpLevelsHit = new Set<number>();
  const inputStatusUpper = String(input.signalStatus || 'ACTIVE').toUpperCase().replace(/[_-]+/g, ' ').trim();
  let tp1Hit = Boolean(input.tp1Hit) || Boolean(input.tp1HitAt) || inputStatusUpper === 'TP HIT';
  let tp1HitAt = Number(input.tp1HitAt) || 0;
  let status: 'ACTIVE' | 'TP HIT' | 'SL HIT' | 'CLOSED_BE_TP1' | 'TP1_SECURED' | 'COMPLETED' =
    tp1Hit ? 'TP HIT' : 'ACTIVE';
  let hitPrice: number | undefined;
  let hitAt: number | undefined;
  let closedAt: number | undefined;
  let closedPrice: number | undefined;
  let closeReason: string | undefined;
  let finalRoiPct: number | undefined;
  let checkedCandles = 0;

  let maxFavorableExcursionPct = Math.max(0, Number(input.maxFavorableExcursionPct) || 0);
  let effectiveSl = initialSl;
  let effectiveSlTrailed = Boolean(input.slTrailedToBreakeven);
  if (tp1Hit && (!Number.isFinite(effectiveSl) || effectiveSl <= 0 || (isLong ? effectiveSl < entry : effectiveSl > entry))) {
    effectiveSl = roundPrice(entry);
    effectiveSlTrailed = true;
  }
  let highSinceSignal = Math.max(
    Number(input.highSinceSignal) > 0 ? Number(input.highSinceSignal) : entry,
    entry,
    livePrice && livePrice > 0 ? livePrice : entry
  );
  let lowSinceSignal = Math.min(
    Number(input.lowSinceSignal) > 0 ? Number(input.lowSinceSignal) : entry,
    entry,
    livePrice && livePrice > 0 ? livePrice : entry
  );
  let slBasisLabel: string | undefined;
  let timeStopTriggered = Boolean(input.timeStopTriggered);
  let earlyExitReason: string | undefined;

  const tp1DistPct =
    Number.isFinite(tp1) && tp1 > 0 ? (Math.abs(tp1 - entry) / entry) * 100 : 0;
  const tp1TargetRoi =
    Number.isFinite(tp1) && tp1 > 0 ? Math.max(10, (Math.abs(tp1 - entry) / entry) * leverage * 100) : 10;
  const beWithFeesPrice = roundPrice(isLong ? entry * 1.001 : entry * 0.999);

  for (const bar of candles) {
    if (!bar || bar.time + intervalMs < createdAt) continue;
    checkedCandles += 1;

    if (bar.high > 0 && bar.high > highSinceSignal) highSinceSignal = bar.high;
    if (bar.low > 0 && bar.low < lowSinceSignal) lowSinceSignal = bar.low;

    const barSpotFavPct = Math.max(0, ((isLong ? bar.high - entry : entry - bar.low) / entry) * 100);
    if (barSpotFavPct > maxFavorableExcursionPct) {
      maxFavorableExcursionPct = Number(barSpotFavPct.toFixed(2));
    }

    const barMaxRoi = barSpotFavPct * leverage;
    const hitTp1Bar =
      (Number.isFinite(tp1) && tp1 > 0 && (isLong ? bar.high >= tp1 : bar.low <= tp1)) ||
      barMaxRoi >= 10;
    const hitTp2Bar =
      tp2 > 0 && (isLong ? bar.high >= tp2 : bar.low <= tp2);
    const hitTp3Bar =
      tp3 > 0 && (isLong ? bar.high >= tp3 : bar.low <= tp3);

    // Rule 4a (15M): Auto-move SL to Breakeven+fees once >= +1.2% spot MFE OR >= 50% of TP1 distance reached
    if (
      is15m &&
      status === 'ACTIVE' &&
      !tp1Hit &&
      !effectiveSlTrailed &&
      (maxFavorableExcursionPct >= 1.2 ||
        (tp1DistPct > 0 && maxFavorableExcursionPct >= 0.5 * tp1DistPct))
    ) {
      effectiveSl = beWithFeesPrice;
      effectiveSlTrailed = true;
      slBasisLabel = 'Breakeven+Fees ✓ (1.2% MFE / 50% TP1)';
    }

    const activeSl = Number.isFinite(effectiveSl) && effectiveSl > 0 ? effectiveSl : initialSl;
    const hitSlBar =
      Number.isFinite(activeSl) &&
      activeSl > 0 &&
      (isLong ? bar.low <= activeSl : bar.high >= activeSl);

    if (!tp1Hit) {
      if (hitTp1Bar && hitSlBar) {
        const distTp = Math.abs(bar.open - (tp1 || entry));
        const distSl = Math.abs(bar.open - activeSl);
        if (distTp <= distSl) {
          tp1Hit = true;
          tp1HitAt = tp1HitAt || bar.time;
          status = 'TP HIT';
          tpLevelsHit.add(1);
          if (hitTp2Bar) tpLevelsHit.add(2);
          if (hitTp3Bar) tpLevelsHit.add(3);
          hitPrice = tp1 || (isLong ? bar.high : bar.low);
          hitAt = bar.time;
          effectiveSl = roundPrice(entry);
          effectiveSlTrailed = true;
          slBasisLabel = 'Breakeven ✓ (10% ROI TP1 Hit)';
        } else {
          status = 'SL HIT';
          hitPrice = activeSl;
          hitAt = bar.time;
          closedAt = bar.time;
          closedPrice = activeSl;
          closeReason = effectiveSlTrailed ? 'BE_SL_HIT' : 'SL_HIT';
          finalRoiPct = Number((((isLong ? activeSl - entry : entry - activeSl) / entry) * leverage * 100).toFixed(1));
          break;
        }
      } else if (hitTp1Bar) {
        tp1Hit = true;
        tp1HitAt = tp1HitAt || bar.time;
        status = 'TP HIT';
        hitPrice = tp1 || (isLong ? bar.high : bar.low);
        hitAt = bar.time;
        effectiveSl = roundPrice(entry);
        effectiveSlTrailed = true;
        slBasisLabel = 'Breakeven ✓ (10% ROI TP1 Hit)';
        tpLevelsHit.add(1);
        if (hitTp2Bar) tpLevelsHit.add(2);
        if (hitTp3Bar) tpLevelsHit.add(3);
      } else if (hitSlBar) {
        status = 'SL HIT';
        hitPrice = activeSl;
        hitAt = bar.time;
        closedAt = bar.time;
        closedPrice = activeSl;
        closeReason = effectiveSlTrailed ? 'BE_SL_HIT' : 'SL_HIT';
        finalRoiPct = Number((((isLong ? activeSl - entry : entry - activeSl) / entry) * leverage * 100).toFixed(1));
        break;
      }
    } else {
      // TP1 already hit: track higher TPs AND strictly check BE SL on subsequent bars!
      if (hitTp2Bar) tpLevelsHit.add(2);
      if (hitTp3Bar) tpLevelsHit.add(3);
      const isAfterTp1Bar = tp1HitAt > 0 ? bar.time > tp1HitAt : true;
      if (isAfterTp1Bar && hitSlBar) {
        status = 'CLOSED_BE_TP1';
        hitPrice = activeSl;
        hitAt = bar.time;
        closedAt = bar.time;
        closedPrice = activeSl;
        closeReason = 'BE_SL_HIT_AFTER_TP1';
        slBasisLabel = 'Closed @ BE ✓ (TP1 Secured)';
        const realizedBeRoi = ((isLong ? activeSl - entry : entry - activeSl) / entry) * leverage * 100;
        finalRoiPct = Number(Math.max(10, tp1TargetRoi, realizedBeRoi).toFixed(1));
        break;
      }
    }
  }

  // Final instant live ticker price check (never skips BE/SL check!)
  if (
    status !== 'SL HIT' &&
    status !== 'CLOSED_BE_TP1' &&
    livePrice &&
    Number.isFinite(livePrice) &&
    livePrice > 0
  ) {
    if (livePrice > highSinceSignal) highSinceSignal = livePrice;
    if (livePrice < lowSinceSignal) lowSinceSignal = livePrice;
    const liveSpotFavPct = Math.max(0, ((isLong ? livePrice - entry : entry - livePrice) / entry) * 100);
    if (liveSpotFavPct > maxFavorableExcursionPct) {
      maxFavorableExcursionPct = Number(liveSpotFavPct.toFixed(2));
    }

    if (
      is15m &&
      status === 'ACTIVE' &&
      !tp1Hit &&
      !effectiveSlTrailed &&
      (maxFavorableExcursionPct >= 1.2 ||
        (tp1DistPct > 0 && maxFavorableExcursionPct >= 0.5 * tp1DistPct))
    ) {
      effectiveSl = beWithFeesPrice;
      effectiveSlTrailed = true;
      slBasisLabel = 'Breakeven+Fees ✓ (1.2% MFE / 50% TP1)';
    }

    // Rule 4b (15M Time-Stop): > 24 bars (6 hours = 360 mins) without TP1 -> tighten SL & flag EARLY_EXIT / STALE_TRADE
    if (is15m && status === 'ACTIVE' && !tp1Hit && tpLevelsHit.size === 0 && ageMinutes > 24 * 15) {
      const signedSpotPct = ((isLong ? livePrice - entry : entry - livePrice) / entry) * 100;
      if (signedSpotPct >= 0.25 && !effectiveSlTrailed) {
        effectiveSl = beWithFeesPrice;
        effectiveSlTrailed = true;
        slBasisLabel = 'Time-Stop Tightened SL (Breakeven+Fees)';
      } else if (!effectiveSlTrailed && Number.isFinite(effectiveSl) && effectiveSl > 0 && !timeStopTriggered) {
        effectiveSl = roundPrice((effectiveSl + entry) / 2);
        slBasisLabel = 'Time-Stop Tightened SL (50% Reduced Risk)';
      }
      timeStopTriggered = true;
      earlyExitReason = 'EARLY_EXIT / STALE_TRADE (>24 15M bars / 6h without TP1)';
    }

    // Rule 4c (Funnel Early Exit Trigger): Supertrend(10, 2.5/2.0) or Chandelier(22, 2.5) flip against open position
    if (status === 'ACTIVE' && !tp1Hit && checkedCandles >= 2 && candles.length >= 35 && !earlyExitReason) {
      const earlyCheck = checkFunnelEarlyExitTrigger(candles.slice(0, -1), input.direction);
      if (earlyCheck.triggered && earlyCheck.reason) {
        const signedSpotPct = ((isLong ? livePrice - entry : entry - livePrice) / entry) * 100;
        if (signedSpotPct >= 0.25 && !effectiveSlTrailed) {
          effectiveSl = beWithFeesPrice;
          effectiveSlTrailed = true;
          slBasisLabel = 'Early-Exit Lock (Breakeven+Fees)';
        } else if (!effectiveSlTrailed && Number.isFinite(effectiveSl) && effectiveSl > 0) {
          effectiveSl = roundPrice((effectiveSl + entry) / 2);
          slBasisLabel = 'Early-Exit Tightened SL (50% Reduced Risk)';
        }
        earlyExitReason = earlyCheck.reason;
      }
    }

    const liveRoi = ((isLong ? livePrice - entry : entry - livePrice) / entry) * leverage * 100;
    const hitTp1Now =
      (Number.isFinite(tp1) && tp1 > 0 && (isLong ? livePrice >= tp1 : livePrice <= tp1)) ||
      liveRoi >= 10;
    const hitTp2Now = tp2 > 0 && (isLong ? livePrice >= tp2 : livePrice <= tp2);
    const hitTp3Now = tp3 > 0 && (isLong ? livePrice >= tp3 : livePrice <= tp3);
    const tp1WasHitBeforeLive = tp1Hit;

    if (!tp1Hit && hitTp1Now) {
      tp1Hit = true;
      tp1HitAt = tp1HitAt || now;
      status = 'TP HIT';
      hitPrice = livePrice;
      hitAt = now;
      effectiveSl = roundPrice(entry);
      effectiveSlTrailed = true;
      slBasisLabel = 'Breakeven ✓ (10% ROI TP1 Hit)';
      tpLevelsHit.add(1);
      if (hitTp2Now) tpLevelsHit.add(2);
      if (hitTp3Now) tpLevelsHit.add(3);
    } else if (tp1Hit) {
      tpLevelsHit.add(1);
      if (hitTp2Now) tpLevelsHit.add(2);
      if (hitTp3Now) tpLevelsHit.add(3);
    }

    const activeSlNow = Number.isFinite(effectiveSl) && effectiveSl > 0 ? effectiveSl : initialSl;
    const hitSlNow =
      Number.isFinite(activeSlNow) &&
      activeSlNow > 0 &&
      (isLong ? livePrice <= activeSlNow : livePrice >= activeSlNow);

    if (hitSlNow && (tp1WasHitBeforeLive || !tp1Hit)) {
      if (tp1Hit) {
        status = 'CLOSED_BE_TP1';
        hitPrice = activeSlNow;
        hitAt = now;
        closedAt = now;
        closedPrice = activeSlNow;
        closeReason = 'BE_SL_HIT_AFTER_TP1';
        slBasisLabel = 'Closed @ BE ✓ (TP1 Secured)';
        const realizedBeRoi = ((isLong ? activeSlNow - entry : entry - activeSlNow) / entry) * leverage * 100;
        finalRoiPct = Number(Math.max(10, tp1TargetRoi, realizedBeRoi).toFixed(1));
      } else {
        status = 'SL HIT';
        hitPrice = livePrice;
        hitAt = now;
        closedAt = now;
        closedPrice = livePrice;
        closeReason = effectiveSlTrailed ? 'BE_SL_HIT' : 'SL_HIT';
        finalRoiPct = Number(liveRoi.toFixed(1));
      }
    }
  }

  return {
    id: input.id,
    symbol: sym,
    signalStatus: status,
    livePrice,
    hitPrice,
    hitAt,
    closedAt,
    closedPrice,
    closeReason,
    finalRoiPct,
    highSinceSignal,
    lowSinceSignal,
    tp1Hit,
    tpLevelsHit: Array.from(tpLevelsHit).sort((a, b) => a - b),
    checkedCandles,
    maxFavorableExcursionPct,
    slTrailedToBreakeven: effectiveSlTrailed,
    updatedStopLoss: effectiveSl !== initialSl ? effectiveSl : undefined,
    slBasisLabel,
    timeStopTriggered,
    earlyExitReason,
  };
}

const WORKER_DATA_DIR = (process.env.DATA_DIR || '').trim() || os.tmpdir();
const PERSISTED_SCANNER_STATE_PATH = path.join(
  WORKER_DATA_DIR,
  'asraful_247_scanner_state_v2.json'
);
const MONITOR_INTERVAL_MS = 10_000;
const WS_STALE_MS = 35_000;
const BINANCE_FUTURES_WS_MINITICKER = 'wss://fstream.binance.com/ws/!miniTicker@arr';

interface ServerTelegramSendResult {
  status: 'SENT' | 'PENDING' | 'FAILED';
  messageId?: number;
}

async function sendServerTelegramHtml(
  html: string,
  options?: {
    replyMarkup?: TelegramInlineKeyboardMarkup;
    replyToMessageId?: number;
  }
): Promise<ServerTelegramSendResult> {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!botToken || !chatId) return { status: 'PENDING' };

  const body: Record<string, unknown> = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (options?.replyMarkup) {
    body.reply_markup = options.replyMarkup;
  }
  if (
    typeof options?.replyToMessageId === 'number' &&
    Number.isInteger(options.replyToMessageId) &&
    options.replyToMessageId > 0
  ) {
    body.reply_to_message_id = options.replyToMessageId;
    body.allow_sending_without_reply = true;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data: any = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      const msgId = Number(data?.result?.message_id);
      return {
        status: 'SENT',
        messageId: Number.isInteger(msgId) && msgId > 0 ? msgId : undefined,
      };
    }
    return { status: 'FAILED' };
  } catch {
    return { status: 'FAILED' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFreeBinanceFlowGuard(symbol: string): Promise<{
  fundingRatePct: number | null;
  takerBuySellRatio: number | null;
  basisPct: number | null;
}> {
  const sym = encodeURIComponent(symbol);
  const base = symbol.replace(/USDT$/, '').replace(/^1000/, '');
  const [prem, taker, spot, okxFund] = await Promise.all([
    fetchJsonTimeout(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`, 3500),
    fetchJsonTimeout(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${sym}&period=15m&limit=2`, 3500),
    fetchJsonTimeout(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`, 3500),
    fetchJsonTimeout(`https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(base)}-USDT-SWAP`, 3500),
  ]);
  const okxFrRaw = Number(okxFund?.data?.[0]?.fundingRate);
  const fundingRatePct =
    prem && Number.isFinite(Number(prem.lastFundingRate))
      ? Number(prem.lastFundingRate) * 100
      : Number.isFinite(okxFrRaw)
      ? okxFrRaw * 100
      : null;
  const markPx = Number(prem?.markPrice);
  const spotPx = Number(spot?.price);
  const basisPct =
    Number.isFinite(markPx) && Number.isFinite(spotPx) && spotPx > 0
      ? Number((((markPx - spotPx) / spotPx) * 100).toFixed(4))
      : null;
  const takerLatest = Array.isArray(taker) && taker.length > 0 ? taker[taker.length - 1] : null;
  const takerBuySellRatio =
    takerLatest && Number.isFinite(Number(takerLatest.buySellRatio))
      ? Number(takerLatest.buySellRatio)
      : null;
  return { fundingRatePct, takerBuySellRatio, basisPct };
}

async function broadcastTelegramIfConfigured(
  sig: ServerDiscoveredSignal
): Promise<ServerTelegramSendResult> {
  if (sig.newAlertSent) {
    return { status: 'SENT', messageId: sig.telegramMessageId };
  }
  const tpl = formatServerBotTelegramMessage({
    event: 'NEW_SIGNAL',
    id: sig.id,
    symbol: sig.symbol,
    timeframe: sig.timeframe,
    direction: sig.direction,
    leverage: sig.recommendedLeverage,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.originalStopLoss,
    tp1: sig.tp1,
    tp2: sig.tp2,
    tp3: sig.tp3,
    tp1RoiPct: sig.tp1RoiPct,
    confidence: sig.confidence,
    signalTier: sig.signalTier,
    formattedDhakaTime: sig.formattedDhakaTime,
    deepLinkTab: 'signals',
  });
  return sendServerTelegramHtml(tpl.html, {
    replyMarkup: tpl.replyMarkup,
  });
}

async function broadcastBreakevenTelegramIfConfigured(
  sig: ServerDiscoveredSignal
): Promise<ServerTelegramSendResult> {
  if (sig.beAlertSent) {
    return { status: 'SENT' };
  }
  const tpl = formatServerBotTelegramMessage({
    event: 'BE_ACTIVATED',
    id: sig.id,
    symbol: sig.symbol,
    timeframe: sig.timeframe,
    direction: sig.direction,
    leverage: sig.recommendedLeverage,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.originalStopLoss,
    slTrailedToBreakeven: true,
    maxFavorableExcursionPct: sig.maxFavorableExcursionPct,
    deepLinkTab: 'signals',
    telegramMessageId: sig.telegramMessageId,
    chatId: process.env.TELEGRAM_CHAT_ID,
    channelUsername: process.env.TELEGRAM_CHANNEL_USERNAME,
  });
  return sendServerTelegramHtml(tpl.html, {
    replyMarkup: tpl.replyMarkup,
    replyToMessageId: sig.telegramMessageId,
  });
}

async function broadcastTpHitTelegramIfConfigured(
  sig: ServerDiscoveredSignal,
  tpLevel: number,
  hitPrice?: number
): Promise<ServerTelegramSendResult> {
  if (tpLevel === 1 && sig.tp1AlertSent) return { status: 'SENT' };
  if (tpLevel === 2 && sig.tp2AlertSent) return { status: 'SENT' };
  const px = hitPrice || (tpLevel === 1 ? sig.tp1 : tpLevel === 2 ? sig.tp2 : sig.tp3);
  const roiPct = Math.abs(((px - sig.entryPrice) / Math.max(1e-9, sig.entryPrice)) * 100 * sig.recommendedLeverage);
  const event = tpLevel === 1 ? 'TP1_HIT' : tpLevel === 2 ? 'TP2_HIT' : 'TP3_HIT';
  const tpl = formatServerBotTelegramMessage({
    event,
    id: sig.id,
    symbol: sig.symbol,
    timeframe: sig.timeframe,
    direction: sig.direction,
    leverage: sig.recommendedLeverage,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.originalStopLoss,
    targetPrice: px,
    tp1: sig.tp1,
    tp2: sig.tp2,
    tp3: sig.tp3,
    roiPct,
    slTrailedToBreakeven: sig.slTrailedToBreakeven,
    deepLinkTab: 'signals',
    telegramMessageId: sig.telegramMessageId,
    chatId: process.env.TELEGRAM_CHAT_ID,
    channelUsername: process.env.TELEGRAM_CHANNEL_USERNAME,
  });
  return sendServerTelegramHtml(tpl.html, {
    replyMarkup: tpl.replyMarkup,
    replyToMessageId: sig.telegramMessageId,
  });
}

async function broadcastSlHitTelegramIfConfigured(
  sig: ServerDiscoveredSignal
): Promise<ServerTelegramSendResult> {
  if (sig.slAlertSent) return { status: 'SENT' };
  const px = sig.slHitPrice || sig.stopLoss;
  const roiLoss = -Math.abs(((px - sig.entryPrice) / Math.max(1e-9, sig.entryPrice)) * 100 * sig.recommendedLeverage);
  const tpl = formatServerBotTelegramMessage({
    event: 'SL_HIT',
    id: sig.id,
    symbol: sig.symbol,
    timeframe: sig.timeframe,
    direction: sig.direction,
    leverage: sig.recommendedLeverage,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.originalStopLoss,
    targetPrice: px,
    roiPct: roiLoss,
    slTrailedToBreakeven: sig.slTrailedToBreakeven,
    maxFavorableExcursionPct: sig.maxFavorableExcursionPct,
    deepLinkTab: 'portfolio',
    telegramMessageId: sig.telegramMessageId,
    chatId: process.env.TELEGRAM_CHAT_ID,
    channelUsername: process.env.TELEGRAM_CHANNEL_USERNAME,
  });
  return sendServerTelegramHtml(tpl.html, {
    replyMarkup: tpl.replyMarkup,
    replyToMessageId: sig.telegramMessageId,
  });
}

async function broadcastStaleTradeTelegramIfConfigured(
  sig: ServerDiscoveredSignal,
  reason: string
): Promise<ServerTelegramSendResult> {
  const ageHrs = ((Date.now() - sig.createdAt) / 3600000).toFixed(1);
  const tpl = formatServerBotTelegramMessage({
    event: 'STALE_TRADE',
    id: sig.id,
    symbol: sig.symbol,
    timeframe: sig.timeframe,
    direction: sig.direction,
    leverage: sig.recommendedLeverage,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    originalStopLoss: sig.originalStopLoss,
    ageHours: ageHrs,
    reason,
    slTrailedToBreakeven: sig.slTrailedToBreakeven,
    deepLinkTab: 'portfolio',
    telegramMessageId: sig.telegramMessageId,
    chatId: process.env.TELEGRAM_CHAT_ID,
    channelUsername: process.env.TELEGRAM_CHANNEL_USERNAME,
  });
  return sendServerTelegramHtml(tpl.html, {
    replyMarkup: tpl.replyMarkup,
    replyToMessageId: sig.telegramMessageId,
  });
}

const ADMIN_APP_NAME = 'asraful-server-worker-admin';

function sanitizeServerDocId(rawId: string): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned.length >= 2) return cleaned;
  return `sig_${cleaned || Date.now()}`;
}

function loadAppletProjectId(): string {
  const candidates = [
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidates) {
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
          return parsed.projectId.trim();
        }
      }
    } catch {
      // Ignore config read issues
    }
  }
  return '';
}

function isFirestoreNotFoundOrDenied(err: unknown): { notFound: boolean; denied: boolean; msg: string } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;
  const msg = err instanceof Error ? err.message : String(err);
  const notFound = code === 5 || String(code) === '5' || /NOT_FOUND/i.test(msg);
  const denied = code === 7 || String(code) === '7' || /PERMISSION_DENIED/i.test(msg);
  return { notFound, denied, msg };
}

function getOptionalAdminFirestore(): {
  db: Firestore | null;
  projectId: string;
  databaseId: string;
} {
  const rawCreds = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!rawCreds) return { db: null, projectId: '', databaseId: '(default)' };

  try {
    let parsedJson = rawCreds;
    if (!parsedJson.startsWith('{')) {
      parsedJson = Buffer.from(rawCreds, 'base64').toString('utf8').trim();
    }
    const serviceAccount = JSON.parse(parsedJson);
    if (!serviceAccount?.project_id || !serviceAccount?.client_email || !serviceAccount?.private_key) {
      return { db: null, projectId: '', databaseId: '(default)' };
    }

    const serviceProjectId = String(serviceAccount.project_id).trim();
    const appletProjectId = loadAppletProjectId();
    if (appletProjectId && serviceProjectId !== appletProjectId) {
      console.log(
        `[ServerWorker] Direct Admin Firestore sync disabled: FIREBASE_SERVICE_ACCOUNT project_id "${serviceProjectId}" does not match app project "${appletProjectId}". Using client Firestore sync.`
      );
      return { db: null, projectId: serviceProjectId, databaseId: '(default)' };
    }

    const explicitDbId = (process.env.FIREBASE_DATABASE_ID || '').trim();
    const databaseId = explicitDbId && explicitDbId !== '(default)' ? explicitDbId : '(default)';

    const existingApp: App | undefined = getApps().find((a) => a.name === ADMIN_APP_NAME);
    const app = existingApp
      ? getApp(ADMIN_APP_NAME)
      : initializeApp(
          {
            credential: cert(serviceAccount),
            projectId: serviceProjectId,
          },
          ADMIN_APP_NAME
        );

    const db = databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app);
    return { db, projectId: serviceProjectId, databaseId };
  } catch (err) {
    console.log(
      '[ServerWorker] Firebase Admin init skipped (invalid FIREBASE_SERVICE_ACCOUNT):',
      err instanceof Error ? err.message : err
    );
    return { db: null, projectId: '', databaseId: '(default)' };
  }
}

export class Server247ScannerWorker {
  private adminDb: Firestore | null = null;
  private adminProjectId = '';
  private adminDatabaseId = '(default)';
  private adminDbProbePromise: Promise<Firestore | null> | null = null;
  private adminDbVerified = false;
  private signals = new Map<string, ServerDiscoveredSignal>();
  private postMortems = new Map<string, ServerPostMortemRecord>();
  private wsLivePrices = new Map<string, number>();
  private timeStopAlertSentSet = new Set<string>();
  private sentAlertKeys = new Set<string>();
  private startupTimeoutHandle: NodeJS.Timeout | null = null;
  private intervalHandle: NodeJS.Timeout | null = null;
  private monitorHandle: NodeJS.Timeout | null = null;
  private wsWatchdogHandle: NodeJS.Timeout | null = null;
  private wsReconnectTimer: NodeJS.Timeout | null = null;
  private wsClient: WebSocket | null = null;
  private wsConnected = false;
  private wsReconnectDelayMs = 2000;
  private wsReconnectCount = 0;
  private lastWsTickAt = 0;
  private isStopped = false;
  private isScanning = false;
  private isMonitoring = false;
  private scansCompleted = 0;
  private pairsAnalyzed = 0;
  private qualifiedCount = 0;
  private rejectedCount = 0;
  private successfulBroadcasts = 0;
  private failedBroadcasts = 0;
  private lastSuccessfulScan = Date.now();
  private nextScanAt = Date.now() + 10000;
  private lastBroadcastTimestamp = 0;
  private exchangeConnectivity = 'BINANCE FUTURES WS & BYBIT V5 ONLINE';

  constructor() {
    const adminInit = getOptionalAdminFirestore();
    this.adminDb = adminInit.db;
    this.adminProjectId = adminInit.projectId;
    this.adminDatabaseId = adminInit.databaseId;
    this.loadPersistedState();
  }

  private loadPersistedState(): void {
    try {
      if (!fs.existsSync(PERSISTED_SCANNER_STATE_PATH)) return;
      const raw = fs.readFileSync(PERSISTED_SCANNER_STATE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.signals)) {
        for (const s of parsed.signals) {
          if (
            s &&
            typeof s.id === 'string' &&
            typeof s.symbol === 'string' &&
            isValidUsdtPair(s.symbol) &&
            Number.isFinite(Number(s.entryPrice)) &&
            Number(s.entryPrice) > 0
          ) {
            this.signals.set(s.id, s as ServerDiscoveredSignal);
          }
        }
      }
      if (Array.isArray(parsed?.postMortems)) {
        for (const pm of parsed.postMortems) {
          if (pm && typeof pm.id === 'string' && typeof pm.symbol === 'string') {
            this.postMortems.set(pm.id, pm as ServerPostMortemRecord);
          }
        }
      }
      if (Array.isArray(parsed?.sentAlertKeys)) {
        for (const k of parsed.sentAlertKeys.slice(-500)) {
          if (typeof k === 'string') this.sentAlertKeys.add(k);
        }
      }
      if (Number.isFinite(Number(parsed?.scansCompleted))) this.scansCompleted = Number(parsed.scansCompleted);
      if (Number.isFinite(Number(parsed?.qualifiedCount))) this.qualifiedCount = Number(parsed.qualifiedCount);
      if (Number.isFinite(Number(parsed?.rejectedCount))) this.rejectedCount = Number(parsed.rejectedCount);
      if (Number.isFinite(Number(parsed?.successfulBroadcasts))) this.successfulBroadcasts = Number(parsed.successfulBroadcasts);
      if (Number.isFinite(Number(parsed?.failedBroadcasts))) this.failedBroadcasts = Number(parsed.failedBroadcasts);
      if (Number.isFinite(Number(parsed?.lastBroadcastTimestamp))) this.lastBroadcastTimestamp = Number(parsed.lastBroadcastTimestamp);
    } catch {
      // Ignore corrupt/missing temp state; starts clean from live market data
    }
  }

  private persistState(): void {
    try {
      fs.mkdirSync(WORKER_DATA_DIR, { recursive: true });
      const payload = {
        savedAt: Date.now(),
        scansCompleted: this.scansCompleted,
        qualifiedCount: this.qualifiedCount,
        rejectedCount: this.rejectedCount,
        successfulBroadcasts: this.successfulBroadcasts,
        failedBroadcasts: this.failedBroadcasts,
        lastBroadcastTimestamp: this.lastBroadcastTimestamp,
        sentAlertKeys: Array.from(this.sentAlertKeys).slice(-500),
        signals: this.getSignals().slice(0, MAX_STORED_SIGNALS),
        postMortems: this.getPostMortems().slice(0, 100),
      };
      const tmpPath = `${PERSISTED_SCANNER_STATE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, PERSISTED_SCANNER_STATE_PATH);
    } catch {
      // Non-fatal on ephemeral/read-only filesystems
    }
  }

  private async ensureAdminDbReady(): Promise<Firestore | null> {
    if (!this.adminDb) return null;
    if (this.adminDbVerified) return this.adminDb;
    if (!this.adminDbProbePromise) {
      this.adminDbProbePromise = (async () => {
        if (!this.adminDb) return null;
        try {
          await this.adminDb.collection('signals').limit(1).get();
          this.adminDbVerified = true;
          return this.adminDb;
        } catch (err) {
          const { notFound, denied, msg } = isFirestoreNotFoundOrDenied(err);
          if (notFound || denied) {
            console.log(
              `[ServerWorker] Direct Admin Firestore sync paused for project "${this.adminProjectId}" db "${this.adminDatabaseId}" (${notFound ? '5 NOT_FOUND' : '7 PERMISSION_DENIED'}). Client Firestore sync remains active.`
            );
            this.adminDb = null;
            return null;
          }
          console.log('[ServerWorker] Direct Admin Firestore probe deferred:', msg);
          return null;
        } finally {
          if (!this.adminDbVerified) {
            this.adminDbProbePromise = null;
          }
        }
      })();
    }
    return this.adminDbProbePromise;
  }

  private disableAdminDbOnFatalError(err: unknown, context: string): boolean {
    const { notFound, denied, msg } = isFirestoreNotFoundOrDenied(err);
    if (notFound || denied) {
      if (this.adminDb) {
        console.log(
          `[ServerWorker] Disabling direct Admin Firestore writes after ${notFound ? '5 NOT_FOUND' : '7 PERMISSION_DENIED'} during ${context} (project="${this.adminProjectId}", db="${this.adminDatabaseId}").`
        );
      }
      this.adminDb = null;
      this.adminDbVerified = false;
      this.adminDbProbePromise = null;
      return true;
    }
    console.warn(`[ServerWorker] ${context} deferred:`, msg);
    return false;
  }

  private async hydrateFromFirestoreOnStartup(): Promise<void> {
    const db = await this.ensureAdminDbReady();
    if (!db) return;
    try {
      const snap = await db
        .collection('signals')
        .where('sharedFeed', '==', true)
        .get();
      let hydratedCount = 0;
      snap.forEach((docSnap) => {
        const d = docSnap.data() || {};
        const id = typeof d.id === 'string' && d.id ? d.id : docSnap.id;
        const symbol = String(d.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const entryPrice = Number(d.entryPrice);
        const stopLoss = Number(d.stopLoss);
        if (!id || !isValidUsdtPair(symbol) || !Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopLoss) || stopLoss <= 0) {
          return;
        }
        const createdAtMs =
          typeof d.createdAtMs === 'number' && Number.isFinite(d.createdAtMs)
            ? d.createdAtMs < 1e12
              ? d.createdAtMs * 1000
              : d.createdAtMs
            : typeof d.createdAt?.toMillis === 'function'
            ? d.createdAt.toMillis()
            : 0;
        if (createdAtMs <= 0) return;

        const existingLocal = this.signals.get(id);
        const rawStatus = String(d.signalStatus || d.status || 'ACTIVE').toUpperCase().replace(/[_-]+/g, ' ').trim();
        const signalStatus: ServerDiscoveredSignal['signalStatus'] =
          rawStatus === 'CLOSED BE TP1'
            ? 'CLOSED_BE_TP1'
            : rawStatus === 'TP1 SECURED'
            ? 'TP1_SECURED'
            : rawStatus === 'TP HIT' || rawStatus === 'TP1' || rawStatus === 'WIN'
            ? 'TP HIT'
            : rawStatus === 'SL HIT' || rawStatus === 'LOSS'
            ? 'SL HIT'
            : rawStatus === 'COMPLETED' && !d.slTrailedToBreakeven
            ? 'COMPLETED'
            : 'ACTIVE';

        if (existingLocal && existingLocal.updatedAt > (typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : 0)) {
          return;
        }

        const tp1 = Number(d.tp1) || entryPrice;
        const tp2 = Number(d.tp2) || tp1;
        const tp3 = Number(d.tp3) || tp2;
        const leverage = Math.min(50, Math.max(1, Math.round(Number(d.recommendedLeverage) || 10)));
        const slTrailedToBreakeven = Boolean(d.slTrailedToBreakeven);
        const updatedAt = typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : createdAtMs;

        this.signals.set(id, {
          id,
          symbol,
          exchange: String(d.exchange || 'OKX / Multi-Exchange'),
          direction: String(d.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG',
          confidence: Math.min(100, Math.max(0, Math.round(Number(d.confidence) || 75))),
          entryPrice,
          recommendedLeverage: leverage,
          marginMode: String(d.marginMode || 'CROSS').toUpperCase() === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
          stopLoss,
          originalStopLoss: Number(d.originalStopLoss) || stopLoss,
          slTrailedToBreakeven,
          tp1,
          tp2,
          tp3,
          slDistancePct: Number(d.slDistancePct) || Number(((Math.abs(entryPrice - stopLoss) / entryPrice) * 100).toFixed(2)),
          tp1RoiPct: Number(d.tp1RoiPct) || Number((((Math.abs(tp1 - entryPrice) / entryPrice) * 100) * leverage).toFixed(1)),
          riskRewardRatio: String(d.riskRewardRatio || '1:1.67'),
          signalTier: String(d.signalTier || '').toUpperCase() === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
          signalStatus,
          telegramStatus: d.telegramStatus === 'SENT' || d.telegramStatus === 'FAILED' ? d.telegramStatus : 'PENDING',
          source: d.source === 'LIVE_SCANNER' || d.source === 'CLOUD_SCANNER' ? d.source : 'AUTO_SCANNER',
          timeframe: String(d.timeframe || '15M'),
          smcReason: String(d.smcReason || '24/7 Cloud Scanner Setup'),
          formattedDhakaTime: String(d.formattedDhakaTime || formatDhakaTime(createdAtMs)),
          createdAt: createdAtMs,
          updatedAt,
          tp1Hit: Boolean(d.tp1Hit) || Boolean(d.tp1HitAt) || signalStatus === 'TP HIT' || signalStatus === 'CLOSED_BE_TP1' || signalStatus === 'TP1_SECURED',
          tp1HitAt: typeof d.tp1HitAt === 'number' ? d.tp1HitAt : undefined,
          slHitAt: typeof d.slHitAt === 'number' ? d.slHitAt : undefined,
          slHitPrice: typeof d.slHitPrice === 'number' ? d.slHitPrice : undefined,
          closedAt: typeof d.closedAt === 'number' ? d.closedAt : undefined,
          closedPrice: typeof d.closedPrice === 'number' && d.closedPrice > 0 ? d.closedPrice : undefined,
          closeReason: typeof d.closeReason === 'string' ? d.closeReason : undefined,
          finalRoiPct: typeof d.finalRoiPct === 'number' && Number.isFinite(d.finalRoiPct) ? d.finalRoiPct : undefined,
          highSinceSignal: typeof d.highSinceSignal === 'number' && d.highSinceSignal > 0 ? d.highSinceSignal : undefined,
          lowSinceSignal: typeof d.lowSinceSignal === 'number' && d.lowSinceSignal > 0 ? d.lowSinceSignal : undefined,
          slBasisLabel: typeof d.slBasisLabel === 'string' ? d.slBasisLabel : undefined,
          maxFavorableExcursionPct: typeof d.maxFavorableExcursionPct === 'number' ? d.maxFavorableExcursionPct : undefined,
          timeStopTriggered: Boolean(d.timeStopTriggered),
          timeStopAlertAt: typeof d.timeStopAlertAt === 'number' ? d.timeStopAlertAt : undefined,
          earlyExitReason: typeof d.earlyExitReason === 'string' ? d.earlyExitReason : undefined,
          lastLivePrice: typeof d.livePriceAtSignal === 'number' ? d.livePriceAtSignal : undefined,
          tpLevelsHit: Array.isArray(d.tpLevelsHit)
            ? d.tpLevelsHit.map((v: unknown) => Number(v)).filter((n: number) => Number.isFinite(n) && n >= 1)
            : undefined,
          telegramMessageId:
            typeof d.telegramMessageId === 'number' && Number.isInteger(d.telegramMessageId) && d.telegramMessageId > 0
              ? d.telegramMessageId
              : existingLocal?.telegramMessageId,
          newAlertSent: Boolean(d.newAlertSent || existingLocal?.newAlertSent),
          tp1AlertSent: Boolean(d.tp1AlertSent || existingLocal?.tp1AlertSent),
          tp2AlertSent: Boolean(d.tp2AlertSent || existingLocal?.tp2AlertSent),
          beAlertSent: Boolean(d.beAlertSent || existingLocal?.beAlertSent),
          slAlertSent: Boolean(d.slAlertSent || existingLocal?.slAlertSent),
        });
        hydratedCount += 1;
      });

      if (this.signals.size > MAX_STORED_SIGNALS) {
        const sorted = this.getSignals().slice(0, MAX_STORED_SIGNALS);
        this.signals = new Map(sorted.map((s) => [s.id, s]));
      }
      if (hydratedCount > 0) {
        this.persistState();
        console.log(`[ServerWorker] Hydrated ${hydratedCount} signals permanently from Firestore.`);
      }
    } catch (err) {
      this.disableAdminDbOnFatalError(err, 'startup hydration');
    }
  }

  private async persistSignalToFirestore(sig: ServerDiscoveredSignal): Promise<void> {
    const db = await this.ensureAdminDbReady();
    if (!db) return;
    const docId = sanitizeServerDocId(sig.id);
    const docRef = db.collection('signals').doc(docId);

    const isLong = sig.direction !== 'SHORT';
    const leverage = Math.min(50, Math.max(1, Math.round(sig.recommendedLeverage || 10)));
    const mfeSpotPct = Number(Math.min(500, Math.max(0, Number(sig.maxFavorableExcursionPct) || 0)).toFixed(2));
    const tpLevelsHit = Array.isArray(sig.tpLevelsHit)
      ? Array.from(new Set(sig.tpLevelsHit.filter((n) => Number.isFinite(n) && n >= 1))).sort((a, b) => a - b).slice(0, 10)
      : [];
    const isBeClosed = sig.signalStatus === 'CLOSED_BE_TP1' || sig.signalStatus === 'TP1_SECURED';
    if ((sig.signalStatus === 'TP HIT' || isBeClosed || sig.tp1Hit) && !tpLevelsHit.includes(1)) {
      tpLevelsHit.unshift(1);
    }

    const evalPx =
      sig.signalStatus === 'SL HIT' && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
        ? sig.slHitPrice
        : isBeClosed && typeof sig.closedPrice === 'number' && sig.closedPrice > 0
        ? sig.closedPrice
        : typeof sig.lastLivePrice === 'number' && sig.lastLivePrice > 0
        ? sig.lastLivePrice
        : sig.entryPrice;
    let roiPct =
      typeof sig.finalRoiPct === 'number' && Number.isFinite(sig.finalRoiPct) && (isBeClosed || sig.signalStatus === 'SL HIT')
        ? sig.finalRoiPct
        : sig.entryPrice > 0
        ? ((isLong ? evalPx - sig.entryPrice : sig.entryPrice - evalPx) / sig.entryPrice) * leverage * 100
        : 0;
    if ((sig.signalStatus === 'TP HIT' || isBeClosed) && roiPct < 10) {
      roiPct = Math.max(10, mfeSpotPct * leverage);
    }
    const clampedRoiPct = Number(Math.min(5000, Math.max(-1000, roiPct)).toFixed(1));
    const clampedPeakRoiPct = Number(
      Math.min(5000, Math.max(-1000, mfeSpotPct * leverage, clampedRoiPct > 0 ? clampedRoiPct : 0)).toFixed(1)
    );

    try {
      const existingSnap = await docRef.get();
      if (existingSnap.exists) {
        const existingData = existingSnap.data() || {};
        if (
          existingData.signalStatus === 'COMPLETED' ||
          existingData.signalStatus === 'EXPIRED' ||
          existingData.signalStatus === 'CLOSED_BE_TP1' ||
          existingData.signalStatus === 'TP1_SECURED'
        ) {
          return;
        }
        const highCandidates = [
          Number(existingData.highSinceSignal) || 0,
          Number(sig.highSinceSignal) || 0,
          sig.entryPrice,
        ].filter((n) => n > 0);
        const lowCandidates = [
          Number(existingData.lowSinceSignal) || 0,
          Number(sig.lowSinceSignal) || 0,
          sig.entryPrice,
        ].filter((n) => n > 0);
        const patch: Record<string, unknown> = {
          signalStatus: sig.signalStatus,
          telegramStatus: sig.telegramStatus,
          stopLoss: sig.stopLoss,
          originalStopLoss: Number(existingData.originalStopLoss) || sig.originalStopLoss || sig.stopLoss,
          slTrailedToBreakeven: Boolean(sig.slTrailedToBreakeven || existingData.slTrailedToBreakeven),
          maxFavorableExcursionPct: Math.max(Number(existingData.maxFavorableExcursionPct) || 0, mfeSpotPct),
          roiPct: clampedRoiPct,
          peakRoiPct: Math.max(Number(existingData.peakRoiPct) || 0, clampedPeakRoiPct),
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (highCandidates.length > 0) patch.highSinceSignal = Math.max(...highCandidates);
        if (lowCandidates.length > 0) patch.lowSinceSignal = Math.min(...lowCandidates);
        if (sig.tp1Hit || isBeClosed || sig.signalStatus === 'TP HIT') patch.tp1Hit = true;
        if (typeof sig.finalRoiPct === 'number' && Number.isFinite(sig.finalRoiPct)) {
          patch.finalRoiPct = Number(Math.min(5000, Math.max(-1000, sig.finalRoiPct)).toFixed(1));
        }
        if (sig.closedAt) patch.closedAt = sig.closedAt;
        if (typeof sig.closedPrice === 'number' && sig.closedPrice > 0) patch.closedPrice = sig.closedPrice;
        if (sig.closeReason) patch.closeReason = sig.closeReason.slice(0, 160);
        if (sig.slBasisLabel) patch.slBasisLabel = sig.slBasisLabel.slice(0, 96);
        if (typeof sig.lastLivePrice === 'number' && sig.lastLivePrice > 0) {
          patch.livePriceAtSignal = sig.lastLivePrice;
        }
        if (tpLevelsHit.length > 0) patch.tpLevelsHit = tpLevelsHit;
        if (sig.tp1HitAt) patch.tp1HitAt = Number(existingData.tp1HitAt) || sig.tp1HitAt;
        if (sig.slHitAt) patch.slHitAt = Number(existingData.slHitAt) || sig.slHitAt;
        if (typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0) patch.slHitPrice = sig.slHitPrice;
        if (sig.timeStopTriggered) {
          patch.timeStopTriggered = true;
          if (sig.timeStopAlertAt) patch.timeStopAlertAt = sig.timeStopAlertAt;
          if (sig.earlyExitReason) patch.earlyExitReason = sig.earlyExitReason.slice(0, 160);
        }
        const msgId =
          (typeof sig.telegramMessageId === 'number' && sig.telegramMessageId > 0
            ? sig.telegramMessageId
            : undefined) ??
          (typeof existingData.telegramMessageId === 'number' && existingData.telegramMessageId > 0
            ? existingData.telegramMessageId
            : undefined);
        if (msgId) patch.telegramMessageId = msgId;
        patch.newAlertSent = Boolean(sig.newAlertSent || existingData.newAlertSent);
        patch.tp1AlertSent = Boolean(sig.tp1AlertSent || existingData.tp1AlertSent);
        patch.tp2AlertSent = Boolean(sig.tp2AlertSent || existingData.tp2AlertSent);
        patch.beAlertSent = Boolean(sig.beAlertSent || existingData.beAlertSent);
        patch.slAlertSent = Boolean(sig.slAlertSent || existingData.slAlertSent);
        await docRef.set(patch, { merge: true });
        return;
      }

      const createDoc: Record<string, unknown> = {
        id: docId,
        symbol: sig.symbol,
        direction: sig.direction,
        timeframe: (sig.timeframe || '15M').slice(0, 12),
        exchange: (sig.exchange || 'Binance Futures').slice(0, 64),
        confidence: Math.min(100, Math.max(0, Math.round(sig.confidence))),
        entryPrice: sig.entryPrice,
        livePriceAtSignal: typeof sig.lastLivePrice === 'number' && sig.lastLivePrice > 0 ? sig.lastLivePrice : sig.entryPrice,
        recommendedLeverage: leverage,
        marginMode: sig.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
        stopLoss: sig.stopLoss,
        originalStopLoss: sig.originalStopLoss || sig.stopLoss,
        tp1: sig.tp1,
        tp2: sig.tp2,
        tp3: sig.tp3,
        slDistancePct: Math.min(100, Math.max(0, Number(sig.slDistancePct.toFixed(2)))),
        tp1RoiPct: Math.min(500, Math.max(0, Number(sig.tp1RoiPct.toFixed(1)))),
        riskRewardRatio: (sig.riskRewardRatio || '1:1.67').slice(0, 32),
        signalTier: sig.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
        signalStatus: sig.signalStatus,
        telegramStatus: sig.telegramStatus,
        source: sig.source,
        smcReason: (sig.smcReason || '24/7 Server Scanner Setup').slice(0, 250),
        formattedDhakaTime: (sig.formattedDhakaTime || '').slice(0, 90),
        ownerId: 'server_scanner_bot',
        sharedFeed: true,
        slTrailedToBreakeven: Boolean(sig.slTrailedToBreakeven),
        maxFavorableExcursionPct: mfeSpotPct,
        roiPct: clampedRoiPct,
        peakRoiPct: clampedPeakRoiPct,
        createdAtMs: sig.createdAt || Date.now(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (sig.slBasisLabel) createDoc.slBasisLabel = sig.slBasisLabel.slice(0, 96);
      if (tpLevelsHit.length > 0) createDoc.tpLevelsHit = tpLevelsHit;
      if (sig.tp1HitAt) createDoc.tp1HitAt = sig.tp1HitAt;
      if (sig.slHitAt) createDoc.slHitAt = sig.slHitAt;
      if (typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0) createDoc.slHitPrice = sig.slHitPrice;
      if (typeof sig.telegramMessageId === 'number' && sig.telegramMessageId > 0) {
        createDoc.telegramMessageId = sig.telegramMessageId;
      }
      createDoc.newAlertSent = Boolean(sig.newAlertSent);
      createDoc.tp1AlertSent = Boolean(sig.tp1AlertSent);
      createDoc.tp2AlertSent = Boolean(sig.tp2AlertSent);
      createDoc.beAlertSent = Boolean(sig.beAlertSent);
      createDoc.slAlertSent = Boolean(sig.slAlertSent);

      await docRef.set(createDoc);
    } catch (err) {
      this.disableAdminDbOnFatalError(err, `persistSignal(${docId})`);
    }
  }

  private async syncDailySummariesToFirestore(): Promise<void> {
    const db = await this.ensureAdminDbReady();
    if (!db) return;
    try {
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

      interface DayBucket {
        dateKey: string;
        totalCoins: number;
        gainers10Count: number;
        lossCount: number;
        pendingCount: number;
        netRoiSum: number;
        breakevenEarlyExitCount: number;
        longWins: number;
        longTotal: number;
        shortWins: number;
        shortTotal: number;
        bestCoin: { symbol: string; roiPct: number } | null;
        worstCoin: { symbol: string; roiPct: number } | null;
      }

      const dayBuckets = new Map<string, DayBucket>();
      let totalTpAllTime = 0;
      let totalSlAllTime = 0;
      let totalActiveAllTime = 0;

      const getOrCreateBucket = (dk: string): DayBucket => {
        const existing = dayBuckets.get(dk);
        if (existing) return existing;
        const fresh: DayBucket = {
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
        };
        dayBuckets.set(dk, fresh);
        return fresh;
      };

      snap.docs.forEach((docSnap) => {
        const s = docSnap.data() || {};
        const status = String(s.signalStatus || s.status || 'ACTIVE').toUpperCase().replace(/[_-]+/g, ' ').trim();
        const slTrailed = Boolean(s.slTrailedToBreakeven) || /breakeven|BE\s*✓/i.test(String(s.slBasisLabel || ''));
        const sym = String(s.symbol || '').toUpperCase();
        const entry = Number(s.entryPrice) || 1;
        const livePrice = this.wsLivePrices.get(sym) || Number(s.livePriceAtSignal) || entry;
        const isLong = String(s.direction || 'LONG').toUpperCase() !== 'SHORT';
        const leverage = Math.max(1, Number(s.recommendedLeverage) || 10);
        const liveRoiPct = entry > 0 ? ((isLong ? livePrice - entry : entry - livePrice) / entry) * leverage * 100 : 0;
        const mfeRoiPct =
          typeof s.maxFavorableExcursionPct === 'number' && Number.isFinite(s.maxFavorableExcursionPct)
            ? s.maxFavorableExcursionPct * leverage
            : 0;
        const storedPeakRoiPct =
          typeof s.peakRoiPct === 'number' && Number.isFinite(s.peakRoiPct) ? s.peakRoiPct : 0;

        const anyTpHit =
          status === 'TP HIT' || status === 'TP1' || status === 'WIN' || status === 'WON' || Boolean(s.tp1HitAt);
        const isExplicitSlStatus =
          status === 'SL HIT' || status === 'LOSS' || status === 'LOST' || status === 'STOPPED';
        const isExplicitClosedStatus =
          status === 'CLOSED' || status === 'COMPLETED' || status === 'EXPIRED' || status === 'REJECTED';

        const stopLoss = Number(s.stopLoss) || 0;
        const originalStopLoss = Number(s.originalStopLoss) || 0;
        const realStopLoss = !slTrailed
          ? stopLoss
          : originalStopLoss > 0 && (isLong ? originalStopLoss < entry : originalStopLoss > entry)
          ? originalStopLoss
          : 0;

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
          typeof s.slHitPrice === 'number' && s.slHitPrice > 0 ? s.slHitPrice : realStopLoss || livePrice;
        const slExitRoi =
          entry > 0 ? ((isLong ? slExitPrice - entry : entry - slExitPrice) / entry) * leverage * 100 : 0;
        const displayRoiPct = Number(
          (isWin10 ? Math.max(liveRoiPct, peakRoiPct, 10) : isLoss ? slExitRoi : liveRoiPct).toFixed(1)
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

      const upsertSummaryDoc = async (docId: string, bucket: DayBucket) => {
        const resolved = bucket.gainers10Count + bucket.lossCount;
        const winRatePct = resolved > 0 ? Number(((bucket.gainers10Count / resolved) * 100).toFixed(1)) : 0;
        const avgRoiPct = bucket.totalCoins > 0 ? Number((bucket.netRoiSum / bucket.totalCoins).toFixed(1)) : 0;
        const docRef = db.collection('global_portfolio').doc(docId);
        const existing = await docRef.get();
        const metricsPayload: Record<string, unknown> = {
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
          sharedFeed: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (bucket.bestCoin) {
          metricsPayload.bestCoinSymbol = bucket.bestCoin.symbol.slice(0, 24);
          metricsPayload.bestCoinRoiPct = bucket.bestCoin.roiPct;
        }
        if (bucket.worstCoin && bucket.totalCoins >= 2) {
          metricsPayload.worstCoinSymbol = bucket.worstCoin.symbol.slice(0, 24);
          metricsPayload.worstCoinRoiPct = bucket.worstCoin.roiPct;
        }
        if (existing.exists) {
          await docRef.set(metricsPayload, { merge: true });
        } else {
          await docRef.set({
            ...metricsPayload,
            ownerId: 'server_scanner_bot',
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      };

      await upsertSummaryDoc('summary', todayBucket);
      for (const [dk, dayBucket] of dayBuckets.entries()) {
        if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dk)) continue;
        await upsertSummaryDoc(dk, dayBucket);
      }
    } catch (err) {
      this.disableAdminDbOnFatalError(err, 'syncDailySummaries');
    }
  }

  private connectBinanceWebSocket(): void {
    if (this.isStopped || typeof WebSocket !== 'function') return;
    if (this.wsClient && (this.wsClient.readyState === WebSocket.OPEN || this.wsClient.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const ws = new WebSocket(BINANCE_FUTURES_WS_MINITICKER);
      this.wsClient = ws;

      ws.addEventListener('open', () => {
        this.wsConnected = true;
        this.wsReconnectDelayMs = 2000;
        this.lastWsTickAt = Date.now();
        this.exchangeConnectivity = 'BINANCE FUTURES WS LIVE 24/7';
      });

      ws.addEventListener('message', (event) => {
        try {
          const raw = typeof event.data === 'string' ? event.data : String(event.data || '');
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
          if (!list.length) return;
          const now = Date.now();
          let updatedAny = false;
          for (const item of list) {
            const sym = String(item?.s || '').toUpperCase();
            const px = Number(item?.c);
            if (sym && isValidUsdtPair(sym) && Number.isFinite(px) && px > 0) {
              this.wsLivePrices.set(sym, px);
              updatedAny = true;
            }
          }
          if (updatedAny) {
            this.lastWsTickAt = now;
            this.wsConnected = true;
          }
        } catch {
          // Ignore malformed WS frame
        }
      });

      const handleDisconnect = () => {
        if (this.wsClient === ws) {
          this.wsClient = null;
        }
        this.wsConnected = false;
        this.scheduleWsReconnect();
      };

      ws.addEventListener('close', handleDisconnect);
      ws.addEventListener('error', () => {
        try {
          ws.close();
        } catch {
          handleDisconnect();
        }
      });
    } catch {
      this.wsConnected = false;
      this.scheduleWsReconnect();
    }
  }

  private scheduleWsReconnect(): void {
    if (this.isStopped || this.wsReconnectTimer) return;
    const delay = this.wsReconnectDelayMs;
    this.wsReconnectDelayMs = Math.min(30_000, Math.round(this.wsReconnectDelayMs * 1.6));
    this.wsReconnectCount += 1;
    this.wsReconnectTimer = setTimeout(() => {
      this.wsReconnectTimer = null;
      this.connectBinanceWebSocket();
    }, delay);
  }

  public start(): void {
    if (this.intervalHandle || this.startupTimeoutHandle) return;
    this.isStopped = false;
    void this.hydrateFromFirestoreOnStartup();
    // Connect persistent Binance Futures WebSocket live ticker stream
    this.connectBinanceWebSocket();
    this.wsWatchdogHandle = setInterval(() => {
      if (this.isStopped) return;
      if (!this.wsConnected || (this.lastWsTickAt > 0 && Date.now() - this.lastWsTickAt > WS_STALE_MS)) {
        try {
          this.wsClient?.close();
        } catch {
          // ignore
        }
        this.wsClient = null;
        this.wsConnected = false;
        this.connectBinanceWebSocket();
      }
    }, 20_000);

    // Defer first scan by 8s so Express binds PORT and passes Cloud Run startup checks cleanly
    this.startupTimeoutHandle = setTimeout(() => {
      this.startupTimeoutHandle = null;
      void this.monitorActiveSignals();
      void this.runCycle();
    }, 8000);
    this.intervalHandle = setInterval(() => {
      void this.runCycle();
    }, SCAN_INTERVAL_MS);
    this.monitorHandle = setInterval(() => {
      void this.monitorActiveSignals();
    }, MONITOR_INTERVAL_MS);
  }

  public stop(): void {
    this.isStopped = true;
    if (this.startupTimeoutHandle) {
      clearTimeout(this.startupTimeoutHandle);
      this.startupTimeoutHandle = null;
    }
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    if (this.monitorHandle) {
      clearInterval(this.monitorHandle);
      this.monitorHandle = null;
    }
    if (this.wsWatchdogHandle) {
      clearInterval(this.wsWatchdogHandle);
      this.wsWatchdogHandle = null;
    }
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.wsClient) {
      try {
        this.wsClient.close();
      } catch {
        // ignore
      }
      this.wsClient = null;
    }
    this.wsConnected = false;
    this.persistState();
  }

  public getSignals(): ServerDiscoveredSignal[] {
    return Array.from(this.signals.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  public getPostMortems(): ServerPostMortemRecord[] {
    return Array.from(this.postMortems.values()).sort((a, b) => b.hitAt - a.hitAt);
  }

  public getHeartbeat(): WorkerHeartbeatStatus {
    const all = this.getSignals();
    const activeSignalsCount = all.filter((s) => s.signalStatus === 'ACTIVE').length;
    const tpHits = all.filter((s) => s.signalStatus === 'TP HIT').length;
    const slHits = all.filter((s) => s.signalStatus === 'SL HIT').length;
    return {
      docId: 'heartbeat',
      status: 'ONLINE',
      workerPid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      wsConnected: this.wsConnected,
      wsSymbolsTracked: this.wsLivePrices.size,
      wsReconnectCount: this.wsReconnectCount,
      lastWsTickAt: this.lastWsTickAt,
      lastScanAt: this.lastSuccessfulScan,
      nextScanAt: this.nextScanAt,
      isScanning: this.isScanning,
      scansCompleted: this.scansCompleted,
      pairsAnalyzed: this.pairsAnalyzed,
      activeSignalsCount,
      tpHits,
      slHits,
      postMortemsCount: this.postMortems.size,
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      exchangeConnectivity: this.exchangeConnectivity,
      storageMode: this.adminDb
        ? 'FIRESTORE_ADMIN_PRIMARY'
        : 'SERVER_PERSISTED_CLIENT_FIRESTORE_SYNC',
    };
  }

  public trackSignal(raw: Partial<ServerDiscoveredSignal>): ServerDiscoveredSignal | null {
    const id = String(raw.id || '').trim().slice(0, 128);
    const symbol = String(raw.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const entryPrice = Number(raw.entryPrice);
    const stopLoss = Number(raw.stopLoss);
    const tp1 = Number(raw.tp1);
    if (!id || !isValidUsdtPair(symbol) || !Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopLoss) || stopLoss <= 0) {
      return null;
    }

    const existing = this.signals.get(id);
    const now = Date.now();
    const direction: 'LONG' | 'SHORT' = raw.direction === 'SHORT' ? 'SHORT' : 'LONG';
    const leverage = Math.min(50, Math.max(1, Math.round(Number(raw.recommendedLeverage) || 10)));
    const safeTp1 = Number.isFinite(tp1) && tp1 > 0 ? tp1 : roundPrice(direction === 'LONG' ? entryPrice * (1 + 0.1 / leverage) : entryPrice * (1 - 0.1 / leverage));
    const safeTp2 = Number.isFinite(Number(raw.tp2)) && Number(raw.tp2) > 0 ? Number(raw.tp2) : safeTp1;
    const safeTp3 = Number.isFinite(Number(raw.tp3)) && Number(raw.tp3) > 0 ? Number(raw.tp3) : safeTp2;
    const slDistPct = Number(((Math.abs(entryPrice - stopLoss) / entryPrice) * 100).toFixed(2));
    const tp1RoiPct = Number((((Math.abs(safeTp1 - entryPrice) / entryPrice) * 100) * leverage).toFixed(1));

    const merged: ServerDiscoveredSignal = existing
      ? {
          ...existing,
          signalStatus:
            existing.signalStatus === 'TP HIT' || existing.signalStatus === 'SL HIT' || existing.signalStatus === 'COMPLETED'
              ? existing.signalStatus
              : raw.signalStatus === 'TP HIT' || raw.signalStatus === 'SL HIT' || raw.signalStatus === 'COMPLETED'
              ? raw.signalStatus
              : 'ACTIVE',
          slTrailedToBreakeven: existing.slTrailedToBreakeven || Boolean(raw.slTrailedToBreakeven),
          stopLoss: existing.slTrailedToBreakeven ? existing.stopLoss : stopLoss,
          maxFavorableExcursionPct: Math.max(
            Number(existing.maxFavorableExcursionPct) || 0,
            Number(raw.maxFavorableExcursionPct) || 0
          ) || undefined,
          timeStopTriggered: existing.timeStopTriggered || Boolean(raw.timeStopTriggered),
          earlyExitReason: existing.earlyExitReason || raw.earlyExitReason,
          slBasisLabel: existing.slBasisLabel || raw.slBasisLabel,
          telegramMessageId: existing.telegramMessageId ?? (typeof raw.telegramMessageId === 'number' ? raw.telegramMessageId : undefined),
          newAlertSent: Boolean(existing.newAlertSent || raw.newAlertSent),
          tp1AlertSent: Boolean(existing.tp1AlertSent || raw.tp1AlertSent),
          tp2AlertSent: Boolean(existing.tp2AlertSent || raw.tp2AlertSent),
          beAlertSent: Boolean(existing.beAlertSent || raw.beAlertSent),
          slAlertSent: Boolean(existing.slAlertSent || raw.slAlertSent),
          updatedAt: now,
        }
      : {
          id,
          symbol,
          exchange: String(raw.exchange || 'Binance Futures').slice(0, 64),
          direction,
          confidence: Math.min(100, Math.max(0, Math.round(Number(raw.confidence) || 75))),
          entryPrice,
          recommendedLeverage: leverage,
          marginMode: raw.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
          stopLoss,
          originalStopLoss: Number(raw.originalStopLoss) || stopLoss,
          slTrailedToBreakeven: Boolean(raw.slTrailedToBreakeven),
          tp1: safeTp1,
          tp2: safeTp2,
          tp3: safeTp3,
          slDistancePct: slDistPct,
          tp1RoiPct,
          riskRewardRatio: String(raw.riskRewardRatio || '1:2.0').slice(0, 32),
          signalTier: raw.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
          signalStatus:
            raw.signalStatus === 'TP HIT' || raw.signalStatus === 'SL HIT' || raw.signalStatus === 'COMPLETED'
              ? raw.signalStatus
              : 'ACTIVE',
          telegramStatus:
            raw.telegramStatus === 'SENT' || raw.telegramStatus === 'FAILED'
              ? raw.telegramStatus
              : 'PENDING',
          source:
            raw.source === 'LIVE_SCANNER' || raw.source === 'CLOUD_SCANNER'
              ? raw.source
              : 'AUTO_SCANNER',
          timeframe: String(raw.timeframe || '15M').slice(0, 12),
          smcReason: String(raw.smcReason || 'Live Multi-Indicator Confluence').slice(0, 250),
          formattedDhakaTime: String(raw.formattedDhakaTime || formatDhakaTime(Number(raw.createdAt) || now)).slice(0, 96),
          createdAt: Number(raw.createdAt) || now,
          updatedAt: now,
          slHitAt: typeof raw.slHitAt === 'number' ? raw.slHitAt : undefined,
          slHitPrice: typeof raw.slHitPrice === 'number' ? raw.slHitPrice : undefined,
          maxFavorableExcursionPct:
            typeof raw.maxFavorableExcursionPct === 'number' ? raw.maxFavorableExcursionPct : undefined,
          timeStopTriggered: Boolean(raw.timeStopTriggered),
          earlyExitReason: raw.earlyExitReason,
          slBasisLabel: raw.slBasisLabel,
        };

    this.signals.set(id, merged);
    if (this.signals.size > MAX_STORED_SIGNALS) {
      const sorted = this.getSignals().slice(0, MAX_STORED_SIGNALS);
      this.signals = new Map(sorted.map((s) => [s.id, s]));
    }
    this.persistState();
    void this.persistSignalToFirestore(merged);
    return merged;
  }

  public removeSignal(id: string): boolean {
    const existed = this.signals.delete(id);
    if (existed) this.persistState();
    return existed;
  }

  public async monitorActiveSignals(knownPriceMap?: Map<string, number>): Promise<number> {
    if (this.isMonitoring) return 0;
    const activeList = Array.from(this.signals.values()).filter(
      (s) => s.signalStatus === 'ACTIVE' || s.signalStatus === 'TP HIT'
    );
    if (activeList.length === 0) return 0;

    this.isMonitoring = true;
    let updatedCount = 0;
    try {
      const BATCH = 6;
      for (let i = 0; i < activeList.length; i += BATCH) {
        const chunk = activeList.slice(i, i + BATCH);
        await Promise.all(
          chunk.map(async (sig) => {
            const wsPrice = this.wsLivePrices.get(sig.symbol) ?? null;
            const liveKnownPrice = knownPriceMap?.get(sig.symbol) ?? wsPrice;
            const evalRes = await evaluateSignalAgainstLiveMarket(
              {
                id: sig.id,
                symbol: sig.symbol,
                direction: sig.direction,
                entryPrice: sig.entryPrice,
                stopLoss: sig.stopLoss,
                originalStopLoss: sig.originalStopLoss,
                tp1: sig.tp1,
                tp2: sig.tp2,
                tp3: sig.tp3,
                recommendedLeverage: sig.recommendedLeverage,
                slTrailedToBreakeven: sig.slTrailedToBreakeven,
                tp1Hit: sig.tp1Hit,
                tp1HitAt: sig.tp1HitAt,
                signalStatus: sig.signalStatus,
                highSinceSignal: sig.highSinceSignal,
                lowSinceSignal: sig.lowSinceSignal,
                timeframe: sig.timeframe,
                maxFavorableExcursionPct: sig.maxFavorableExcursionPct,
                timeStopTriggered: sig.timeStopTriggered,
                createdAt: sig.createdAt,
              },
              liveKnownPrice
            );

            sig.lastCheckedAt = Date.now();
            if (evalRes.livePrice && Number.isFinite(evalRes.livePrice)) {
              sig.lastLivePrice = evalRes.livePrice;
            }
            if (typeof evalRes.maxFavorableExcursionPct === 'number') {
              sig.maxFavorableExcursionPct = evalRes.maxFavorableExcursionPct;
            }
            if (typeof evalRes.highSinceSignal === 'number' && evalRes.highSinceSignal > (sig.highSinceSignal || 0)) {
              sig.highSinceSignal = evalRes.highSinceSignal;
              sig.updatedAt = Date.now();
              updatedCount += 1;
            }
            if (
              typeof evalRes.lowSinceSignal === 'number' &&
              evalRes.lowSinceSignal > 0 &&
              (!sig.lowSinceSignal || evalRes.lowSinceSignal < sig.lowSinceSignal)
            ) {
              sig.lowSinceSignal = evalRes.lowSinceSignal;
              sig.updatedAt = Date.now();
              updatedCount += 1;
            }

            if (evalRes.slTrailedToBreakeven && !sig.slTrailedToBreakeven && evalRes.signalStatus === 'ACTIVE') {
              sig.slTrailedToBreakeven = true;
              sig.originalStopLoss = sig.originalStopLoss ?? sig.stopLoss;
              if (evalRes.updatedStopLoss) sig.stopLoss = evalRes.updatedStopLoss;
              if (evalRes.slBasisLabel) sig.slBasisLabel = evalRes.slBasisLabel;
              sig.updatedAt = Date.now();
              updatedCount += 1;
              const beKey = `${sig.id}:BE`;
              if (!sig.beAlertSent && !this.sentAlertKeys.has(beKey)) {
                this.sentAlertKeys.add(beKey);
                void broadcastBreakevenTelegramIfConfigured(sig).then((res) => {
                  if (res.status === 'SENT') {
                    sig.beAlertSent = true;
                    sig.updatedAt = Date.now();
                    this.persistState();
                    void this.persistSignalToFirestore(sig);
                  } else {
                    this.sentAlertKeys.delete(beKey);
                  }
                });
              }
            } else if (evalRes.updatedStopLoss && evalRes.updatedStopLoss !== sig.stopLoss && evalRes.signalStatus === 'ACTIVE') {
              sig.originalStopLoss = sig.originalStopLoss ?? sig.stopLoss;
              sig.stopLoss = evalRes.updatedStopLoss;
              if (evalRes.slBasisLabel) sig.slBasisLabel = evalRes.slBasisLabel;
              sig.updatedAt = Date.now();
              updatedCount += 1;
            }

            if (evalRes.timeStopTriggered && !sig.timeStopTriggered) {
              sig.timeStopTriggered = true;
              sig.timeStopAlertAt = Date.now();
              sig.earlyExitReason = evalRes.earlyExitReason || 'EARLY_EXIT / STALE_TRADE';
              sig.updatedAt = Date.now();
              updatedCount += 1;
              if (!this.timeStopAlertSentSet.has(sig.id)) {
                this.timeStopAlertSentSet.add(sig.id);
                void broadcastStaleTradeTelegramIfConfigured(sig, sig.earlyExitReason);
              }
            }

            if (evalRes.signalStatus === 'CLOSED_BE_TP1' || evalRes.signalStatus === 'TP1_SECURED') {
              sig.signalStatus = evalRes.signalStatus;
              sig.tp1Hit = true;
              sig.slTrailedToBreakeven = true;
              sig.originalStopLoss = sig.originalStopLoss ?? sig.stopLoss;
              sig.stopLoss = evalRes.updatedStopLoss ?? sig.stopLoss ?? sig.entryPrice;
              sig.slBasisLabel = evalRes.slBasisLabel || 'Closed @ BE ✓ (TP1 Secured)';
              sig.closedAt = evalRes.closedAt || evalRes.hitAt || Date.now();
              sig.closedPrice = evalRes.closedPrice || evalRes.hitPrice || sig.stopLoss;
              sig.closeReason = evalRes.closeReason || 'BE_SL_HIT_AFTER_TP1';
              sig.finalRoiPct = evalRes.finalRoiPct;
              if (evalRes.tpLevelsHit.length > 0) {
                sig.tpLevelsHit = Array.from(new Set([...(sig.tpLevelsHit || []), ...evalRes.tpLevelsHit])).sort((a, b) => a - b);
              }
              sig.updatedAt = Date.now();
              updatedCount += 1;
              void this.persistSignalToFirestore(sig);
            } else if (evalRes.signalStatus === 'TP HIT') {
              const prevHits = new Set(sig.tpLevelsHit || []);
              const newLevels = evalRes.tpLevelsHit.filter((lvl) => !prevHits.has(lvl));
              const wasActive = sig.signalStatus === 'ACTIVE';
              if (wasActive) {
                sig.signalStatus = 'TP HIT';
                sig.tp1Hit = true;
                sig.slTrailedToBreakeven = true;
                sig.originalStopLoss = sig.originalStopLoss ?? sig.stopLoss;
                sig.stopLoss = sig.entryPrice;
                sig.tp1HitAt = evalRes.hitAt || Date.now();
                sig.updatedAt = Date.now();
                updatedCount += 1;
                void this.triggerBackgroundPythonPostMortem(sig, 'TP', evalRes.hitAt, evalRes.hitPrice);
              }
              if (newLevels.length > 0) {
                sig.tpLevelsHit = Array.from(new Set([...prevHits, ...newLevels])).sort((a, b) => a - b);
                updatedCount += 1;
                for (const lvl of newLevels) {
                  const alreadySent =
                    (lvl === 1 && Boolean(sig.tp1AlertSent)) ||
                    (lvl === 2 && Boolean(sig.tp2AlertSent));
                  const tpKey = `${sig.id}:TP${lvl}`;
                  if (!alreadySent && !this.sentAlertKeys.has(tpKey)) {
                    this.sentAlertKeys.add(tpKey);
                    void broadcastTpHitTelegramIfConfigured(sig, lvl, evalRes.hitPrice).then((res) => {
                      if (res.status === 'SENT') {
                        if (lvl === 1) sig.tp1AlertSent = true;
                        if (lvl === 2) sig.tp2AlertSent = true;
                        sig.updatedAt = Date.now();
                        this.persistState();
                        void this.persistSignalToFirestore(sig);
                      } else {
                        this.sentAlertKeys.delete(tpKey);
                      }
                    });
                  }
                }
              }
            } else if (evalRes.signalStatus === 'COMPLETED') {
              sig.signalStatus = evalRes.slTrailedToBreakeven ? 'ACTIVE' : 'COMPLETED';
              if (evalRes.slTrailedToBreakeven) {
                sig.slTrailedToBreakeven = true;
              }
              sig.earlyExitReason = evalRes.earlyExitReason || sig.earlyExitReason;
              sig.updatedAt = Date.now();
              updatedCount += 1;
            } else if (evalRes.signalStatus === 'SL HIT' && sig.signalStatus === 'ACTIVE') {
              sig.signalStatus = 'SL HIT';
              sig.slHitAt = evalRes.hitAt || Date.now();
              sig.slHitPrice = evalRes.closedPrice || evalRes.hitPrice || evalRes.livePrice || sig.stopLoss;
              sig.closedAt = evalRes.closedAt || sig.slHitAt;
              sig.closedPrice = sig.slHitPrice;
              sig.closeReason = evalRes.closeReason || (sig.slTrailedToBreakeven ? 'BE_SL_HIT' : 'SL_HIT');
              sig.finalRoiPct = evalRes.finalRoiPct;
              sig.updatedAt = Date.now();
              updatedCount += 1;
              const slKey = `${sig.id}:SL`;
              if (!sig.slAlertSent && !this.sentAlertKeys.has(slKey)) {
                this.sentAlertKeys.add(slKey);
                void broadcastSlHitTelegramIfConfigured(sig).then((res) => {
                  if (res.status === 'SENT') {
                    sig.slAlertSent = true;
                    sig.updatedAt = Date.now();
                    this.persistState();
                    void this.persistSignalToFirestore(sig);
                  } else {
                    this.sentAlertKeys.delete(slKey);
                  }
                });
              }
              void this.triggerBackgroundPythonPostMortem(sig, 'SL', sig.slHitAt, sig.slHitPrice);
            }

            if (sig.updatedAt >= Date.now() - 15_000) {
              void this.persistSignalToFirestore(sig);
            }
          })
        );
      }

      if (updatedCount > 0) {
        this.persistState();
        void this.syncDailySummariesToFirestore();
      }
      return updatedCount;
    } catch {
      return updatedCount;
    } finally {
      this.isMonitoring = false;
    }
  }

  private async triggerBackgroundPythonPostMortem(
    sig: ServerDiscoveredSignal,
    mode: 'TP' | 'SL',
    hitAt?: number,
    hitPrice?: number
  ): Promise<void> {
    const resolvedHitAt = hitAt || Date.now();
    const resolvedHitPrice = hitPrice || (mode === 'TP' ? sig.tp1 : sig.stopLoss);
    try {
      const tfLower = String(sig.timeframe || '15m').toLowerCase();
      const interval: '5m' | '15m' | '1h' =
        tfLower === '5m' ? '5m' : tfLower === '1h' ? '1h' : '15m';
      const candles = await fetchCandles(sig.symbol, interval, 240);
      let pyReport: any = null;
      if (candles.length >= 40) {
        pyReport = await callPythonPostMortem({
          symbol: sig.symbol,
          mode,
          direction: sig.direction,
          timeframe: interval,
          entry_price: sig.entryPrice,
          stop_loss: sig.stopLoss,
          original_stop_loss: sig.originalStopLoss ?? sig.stopLoss,
          tp_targets: [
            { level: 1, price: sig.tp1, hit: mode === 'TP', hitTimestamp: hitAt },
            { level: 2, price: sig.tp2 },
            { level: 3, price: sig.tp3 },
          ],
          entry_timestamp: sig.createdAt,
          hit_timestamp: resolvedHitAt,
          hit_price: resolvedHitPrice,
          leverage: sig.recommendedLeverage,
          candles,
        });
      }

      const auditItems: any[] = Array.isArray(pyReport?.auditItems) ? pyReport.auditItems : [];
      const warnedCount = auditItems.filter((a) => /warned/i.test(String(a?.auditVerdict || ''))).length;
      const faultyCount = auditItems.filter((a) => /false|misleading|lagged/i.test(String(a?.auditVerdict || ''))).length;

      const pmId = `pm_${sig.id}_${mode}`;
      const record: ServerPostMortemRecord = {
        id: pmId,
        signalId: sig.id,
        symbol: sig.symbol,
        mode,
        direction: sig.direction,
        timeframe: sig.timeframe,
        entryPrice: sig.entryPrice,
        stopLoss: sig.originalStopLoss ?? sig.stopLoss,
        hitPrice: resolvedHitPrice,
        leverage: sig.recommendedLeverage,
        maxFavorableExcursionPct: sig.maxFavorableExcursionPct ?? 0,
        entryAt: sig.createdAt,
        hitAt: resolvedHitAt,
        summary:
          String(pyReport?.summary || '') ||
          `${sig.symbol} ${sig.direction} ${mode} Hit @ $${formatPrice(resolvedHitPrice)} (MFE +${(sig.maxFavorableExcursionPct ?? 0).toFixed(2)}%)`,
        verdictCount: auditItems.length,
        warnedCount,
        faultyCount,
        report: pyReport,
        createdAt: Date.now(),
      };
      this.postMortems.set(pmId, record);
      if (this.postMortems.size > 100) {
        const sorted = this.getPostMortems().slice(0, 100);
        this.postMortems = new Map(sorted.map((r) => [r.id, r]));
      }
      this.persistState();
    } catch {
      // Non-fatal background learning update
    }
  }

  public async reconcileClientSignals(inputs: SignalReconciliationInput[]): Promise<SignalReconciliationResult[]> {
    const safeInputs = inputs
      .filter((s) => s && typeof s.id === 'string' && isValidUsdtPair(String(s.symbol || '').toUpperCase()))
      .slice(0, 60);
    if (safeInputs.length === 0) return [];

    const results: SignalReconciliationResult[] = [];
    const BATCH = 6;
    for (let i = 0; i < safeInputs.length; i += BATCH) {
      const chunk = safeInputs.slice(i, i + BATCH);
      const chunkRes = await Promise.all(
        chunk.map((item) => {
          const sym = String(item.symbol || '').toUpperCase();
          return evaluateSignalAgainstLiveMarket(item, this.wsLivePrices.get(sym) ?? null);
        })
      );
      results.push(...chunkRes);
    }
    return results;
  }

  public getStats(pendingMessagesCount = 0, retryQueueSize = 0): ServerScannerStats {
    const all = this.getSignals();
    const activeSignalsCount = all.filter((s) => s.signalStatus === 'ACTIVE').length;
    const tpHits = all.filter((s) => s.signalStatus === 'TP HIT').length;
    const slHits = all.filter((s) => s.signalStatus === 'SL HIT').length;
    return {
      scannerStatus: 'ACTIVE (24/7 AUTONOMOUS SERVER BOT)',
      telegramStatus:
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
          ? 'CONNECTED & AUTO-BROADCASTING'
          : 'STANDBY (CONFIGURED IN APP / SERVER ENV)',
      exchangeConnectivity: this.wsConnected ? 'BINANCE FUTURES WS & BYBIT V5 LIVE 24/7' : this.exchangeConnectivity,
      isScanning: this.isScanning,
      scansCompleted: this.scansCompleted,
      pairsAnalyzed: this.pairsAnalyzed,
      qualifiedSignalsCount: Math.max(this.qualifiedCount, all.length),
      rejectedSignalsCount: this.rejectedCount,
      activeSignalsCount,
      pendingMessagesCount,
      successfulBroadcasts: this.successfulBroadcasts,
      failedBroadcasts: this.failedBroadcasts,
      tpHits,
      slHits,
      lastSuccessfulScan: this.lastSuccessfulScan,
      nextScanAt: this.nextScanAt,
      lastBroadcastTimestamp: this.lastBroadcastTimestamp,
      workerPid: process.pid,
      retryQueueSize,
      wsConnected: this.wsConnected,
      lastWsTickAt: this.lastWsTickAt,
    };
  }

  public async runCycle(): Promise<{ scanned: number; newSignals: number }> {
    if (this.isScanning) {
      return { scanned: this.pairsAnalyzed, newSignals: 0 };
    }
    this.isScanning = true;
    const startedAt = Date.now();
    let newSignalsCount = 0;

    try {
      const pairs = await fetchTopPairs();
      if (!pairs.length) {
        this.exchangeConnectivity = 'DEGRADED (RETRYING EXCHANGES)';
        return { scanned: 0, newSignals: 0 };
      }

      this.exchangeConnectivity = this.wsConnected
        ? `${pairs[0].source.toUpperCase()} + WS LIVE 24/7`
        : `${pairs[0].source.toUpperCase()} LIVE 24/7`;
      const livePriceMap = new Map(pairs.map((p) => [p.symbol, this.wsLivePrices.get(p.symbol) ?? p.lastPrice]));

      // 1. Update live TP1 (+10% ROI) / SL hit status on ALL open server-tracked signals (including candle-wick check)
      await this.monitorActiveSignals(livePriceMap);

      // 2. Evaluate Live BTC Market Regime (blocks counter-trend altcoin LONGs during BTC dumps & SHORTs during BTC pumps)
      let btcBlocksAltLong = false;
      let btcBlocksAltShort = false;
      try {
        const [btc15, btc1h] = await Promise.all([
          fetchCandles('BTCUSDT', '15m'),
          fetchCandles('BTCUSDT', '1h'),
        ]);
        const btcEval1h = analyzeCandles(btc1h);
        const btcEval15 = analyzeCandles(btc15);
        const btcRecentMovePct =
          btc15.length >= 5
            ? ((btc15[btc15.length - 1].close - btc15[btc15.length - 5].close) /
                Math.max(1, btc15[btc15.length - 5].close)) *
              100
            : 0;
        if (
          (btcEval1h && btcEval1h.direction === 'SHORT' && btcEval1h.htfTrendAligned) ||
          btcRecentMovePct <= -0.45 ||
          (btcEval15 && btcEval15.direction === 'SHORT' && btcEval15.adx14 >= 24)
        ) {
          btcBlocksAltLong = true;
        }
        if (
          (btcEval1h && btcEval1h.direction === 'LONG' && btcEval1h.htfTrendAligned) ||
          btcRecentMovePct >= 0.45 ||
          (btcEval15 && btcEval15.direction === 'LONG' && btcEval15.adx14 >= 24)
        ) {
          btcBlocksAltShort = true;
        }
      } catch {
        // Proceed with pair-level filters if BTC fetch temporarily fails
      }

      // 3. Scan top liquid pairs ($5M+ 24h volume) in batches of 6 across 15m + 1h
      let cachedBtc15: RawCandle[] = [];
      let cachedBtc1h: RawCandle[] = [];
      try {
        [cachedBtc15, cachedBtc1h] = await Promise.all([
          fetchCandles('BTCUSDT', '15m'),
          fetchCandles('BTCUSDT', '1h'),
        ]);
      } catch {
        cachedBtc15 = [];
        cachedBtc1h = [];
      }
      const phase10CtxMap = new Map<
        string,
        { candles: RawCandle[]; htfCandles: RawCandle[]; btcCandles: RawCandle[] }
      >();
      const candidates: Array<{
        sig: ServerDiscoveredSignal;
        rank: number;
      }> = [];
      let evaluatedCount = 0;
      let rejectedThisCycle = 0;

      interface EvaluatedPairEntry {
        pair: PairTicker;
        c15: RawCandle[];
        c1h: RawCandle[];
        eval15: ReturnType<typeof analyzeCandles>;
        eval1h: ReturnType<typeof analyzeCandles>;
      }
      const evaluatedEntries: EvaluatedPairEntry[] = [];
      let breadthBullCount = 0;
      let breadthBearCount = 0;

      const BATCH = 6;
      for (let i = 0; i < pairs.length; i += BATCH) {
        const chunk = pairs.slice(i, i + BATCH);
        await Promise.all(
          chunk.map(async (pair) => {
            const [c15, c1h] = await Promise.all([
              fetchCandles(pair.symbol, '15m'),
              fetchCandles(pair.symbol, '1h'),
            ]);
            const eval15 = analyzeCandles(c15, pair.symbol);
            const eval1h = analyzeCandles(c1h, pair.symbol);
            if (!eval15 && !eval1h) return;
            evaluatedCount += 1;
            const refEval = eval15 || eval1h;
            if (refEval?.direction === 'LONG') breadthBullCount += 1;
            else if (refEval?.direction === 'SHORT') breadthBearCount += 1;
            evaluatedEntries.push({ pair, c15, c1h, eval15, eval1h });
          })
        );
      }

      const marketBullPct = evaluatedCount >= 10 ? (breadthBullCount / evaluatedCount) * 100 : 50;
      const marketBearPct = evaluatedCount >= 10 ? (breadthBearCount / evaluatedCount) * 100 : 50;

      for (let i = 0; i < evaluatedEntries.length; i += BATCH) {
        const entryChunk = evaluatedEntries.slice(i, i + BATCH);
        await Promise.all(
          entryChunk.map(async ({ pair, c15, c1h, eval15, eval1h }) => {
            const chosen = [
              { tf: '15M', primary: eval15, htf: eval1h },
              { tf: '1H', primary: eval1h, htf: null },
            ];

            let bestForSymbol: { sig: ServerDiscoveredSignal; rank: number } | null = null;

            for (const item of chosen) {
              const p = item.primary;
              if (!p || !p.entryQualityPassed || p.passedCount < 4) continue;

              // Rule 2: Market Breadth Conflict Guard (>=70% Bull blocks SHORT, >=70% Bear blocks LONG)
              if (evaluatedCount >= 10) {
                if (p.direction === 'SHORT' && marketBullPct >= 70) continue;
                if (p.direction === 'LONG' && marketBearPct >= 70) continue;
              }

              // Enforce 1H HTF alignment on all signals (never trade against 1H structure)
              const htfAligned = item.htf
                ? item.htf.direction === p.direction && item.htf.htfTrendAligned
                : p.htfTrendAligned;
              if (!htfAligned) continue;

              // Enforce BTC Market Regime Guard on altcoins
              if (pair.symbol !== 'BTCUSDT') {
                if (p.direction === 'LONG' && btcBlocksAltLong) continue;
                if (p.direction === 'SHORT' && btcBlocksAltShort) continue;
              }

              let tier: 'SNIPER' | 'HIGH_PROBABILITY' | null = null;
              if (
                p.confidence >= MIN_CONFIDENCE_SNIPER &&
                p.passedCount >= 5 &&
                p.volumeRatio >= MIN_SNIPER_VOL_RATIO
              ) {
                tier = 'SNIPER';
              } else if (
                p.confidence >= MIN_CONFIDENCE_HIGH_PROB &&
                p.passedCount >= 4 &&
                (p.volumeRatio >= HIGH_PROB_VOL_SPIKE || p.confidence >= 78)
              ) {
                tier = 'HIGH_PROBABILITY';
              }
              if (!tier) continue;

              const entryPrice = pair.lastPrice > 0 ? pair.lastPrice : p.closePrice;
              // Reject if live price already drifted > 1.2% away from closed signal candle (anti-slippage/anti-chase)
              if (Math.abs(entryPrice - p.closePrice) / Math.max(1e-9, p.closePrice) > 0.012) {
                continue;
              }

              const isLong = p.direction === 'LONG';

              // Free Binance Futures Derivatives Flow & Basis Backwardation Guard
              const flowGuard = await fetchFreeBinanceFlowGuard(pair.symbol);
              if (
                flowGuard.fundingRatePct !== null &&
                ((isLong && flowGuard.fundingRatePct >= 0.08) || (!isLong && flowGuard.fundingRatePct <= -0.08))
              ) {
                continue;
              }
              if (
                flowGuard.takerBuySellRatio !== null &&
                ((isLong && flowGuard.takerBuySellRatio < 0.72) || (!isLong && flowGuard.takerBuySellRatio > 1.38))
              ) {
                continue;
              }
              // Negative Spot-Perp Basis (<-0.05% Backwardation) is BEARISH/WARNING for LONG trades
              if (isLong && flowGuard.basisPct !== null && flowGuard.basisPct < -0.05) {
                continue;
              }

              // Strict, Non-Bypassable 3-Tier Validation Funnel Across ALL 39 Indicators
              const primaryCandles = item.tf === '1H' ? c1h : c15;
              const funnel = evaluateThreeTierFunnel({
                symbol: pair.symbol,
                timeframe: item.tf.toLowerCase(),
                candles: primaryCandles,
                btcCandles: pair.symbol !== 'BTCUSDT' && cachedBtc15.length >= 40 ? cachedBtc15 : undefined,
                orderflow: {
                  basisPct: flowGuard.basisPct,
                  fundingRatePct: flowGuard.fundingRatePct,
                },
                directionHint: p.direction,
              });
              if (!funnel.qualified || funnel.selectedEval.verdict === 'WAIT_PULLBACK / BLOCKED') {
                if (funnel.selectedEval.tier2.vetoes.length > 0 || funnel.selectedEval.tier1.blocks.length > 0) {
                  console.log(
                    `[3-Tier Funnel] ${pair.symbol} ${item.tf} ${p.direction} -> WAIT_PULLBACK / BLOCKED (${funnel.score}/${funnel.minRequiredScore}): ${funnel.selectedEval.blockReasons.slice(0, 2).join(' | ')}`
                  );
                }
                continue;
              }

              // Structural SL: min(OB/FVG Low, Swing Low) - 0.5*ATR14 for LONG (mirrored for SHORT), capped at MAX_SL_DISTANCE_PCT
              const fallbackSlDist = Math.min(
                entryPrice * (MAX_SL_DISTANCE_PCT / 100),
                Math.max(1.45 * p.atr14, entryPrice * 0.009)
              );
              let rawSl = isLong ? entryPrice - fallbackSlDist : entryPrice + fallbackSlDist;
              const structSl = funnel.selectedEval.structuralStopLoss;
              if (Number.isFinite(structSl) && structSl > 0) {
                const structDist = isLong ? entryPrice - structSl : structSl - entryPrice;
                if (structDist >= entryPrice * 0.005 && structDist <= entryPrice * (MAX_SL_DISTANCE_PCT / 100)) {
                  rawSl = structSl;
                }
              }
              const stopLoss = roundPrice(Math.max(0.00001, rawSl));
              const slDistancePct = Math.max(0.5, (Math.abs(entryPrice - stopLoss) / entryPrice) * 100);

              // Reject wide/wild SL distances (>2.6%)
              if (slDistancePct > MAX_SL_DISTANCE_PCT) continue;

              // Forward raw OHLCV + orderflow to Python FastAPI Quant/ML microservice (/analyze)
              const pyQuant = await callPythonAnalyze({
                symbol: pair.symbol,
                timeframe: item.tf.toLowerCase(),
                direction: p.direction,
                candles: primaryCandles,
                btc_candles: pair.symbol !== 'BTCUSDT' && cachedBtc15.length >= 40 ? cachedBtc15 : undefined,
                orderflow: flowGuard,
              });
              let resolvedConfidence = Math.round(0.55 * p.confidence + 0.45 * funnel.score);
              let pyTelemetryTag = '';
              if (pyQuant) {
                if (pyQuant.threeTierFunnel && !pyQuant.threeTierFunnel.qualified) {
                  continue;
                }
                const criticalVetoes: Array<{ id: string }> = Array.isArray(pyQuant.vetoes) ? pyQuant.vetoes : [];
                const blockedCritical = criticalVetoes.some(
                  (v) =>
                    v.id === 'zscore_20' ||
                    v.id === 'check_spot_perp_basis' ||
                    v.id === 'check_btc_guard' ||
                    v.id === 'supertrend'
                );
                if (blockedCritical) continue;

                // Rule 1 (Python Indicator Audit): Block if Supertrend OR BTC Guard warns against trade OR >=3 items warn against trade
                const pyItems: Array<{ id?: string; signal?: string }> = Array.isArray(pyQuant.items) ? pyQuant.items : [];
                const opposingSig = isLong ? 'BEARISH' : 'BULLISH';
                const pyWarned = pyItems.filter(
                  (ind) => ind?.signal === 'BLOCKED' || ind?.signal === opposingSig
                );
                const pySupertrendWarn = pyItems.some(
                  (ind) => ind?.id === 'supertrend' && (ind.signal === 'BLOCKED' || ind.signal === opposingSig)
                );
                const pyBtcWarn =
                  pair.symbol !== 'BTCUSDT' &&
                  pyItems.some(
                    (ind) =>
                      (ind?.id === 'check_btc_guard' || ind?.id === 'btc_guard') &&
                      (ind.signal === 'BLOCKED' || ind.signal === opposingSig)
                  );
                if (pySupertrendWarn || pyBtcWarn || pyWarned.length >= 3) {
                  continue;
                }

                if (typeof pyQuant.confidence === 'number') {
                  resolvedConfidence = Math.round(0.35 * p.confidence + 0.35 * funnel.score + 0.30 * pyQuant.confidence);
                }
                const mtfBadge = pyQuant.quantMetrics?.mtfEnsemble?.badge;
                const chandBadge = pyQuant.quantMetrics?.chandelier?.badge;
                if (mtfBadge && chandBadge) {
                  pyTelemetryTag = ` · PyQuant ${mtfBadge} ${chandBadge}`;
                }
              }

              // High-WR leverage calibration (~11% risk at protected structural SL, scaled by Sharpe regime factor)
              const leverage = Math.min(
                20,
                Math.max(3, Math.round((11 / slDistancePct) * funnel.selectedEval.leverageScaleFactor))
              );
              const tp1DistPct = 10 / leverage;
              const tp1 = roundPrice(
                isLong
                  ? entryPrice * (1 + tp1DistPct / 100)
                  : Math.max(0.00001, entryPrice * (1 - tp1DistPct / 100))
              );
              const tp2 = roundPrice(
                isLong
                  ? entryPrice * (1 + (tp1DistPct * 1.75) / 100)
                  : Math.max(0.00001, entryPrice * (1 - (tp1DistPct * 1.75) / 100))
              );
              const tp3 = roundPrice(
                isLong
                  ? entryPrice * (1 + (tp1DistPct * 2.65) / 100)
                  : Math.max(0.00001, entryPrice * (1 - (tp1DistPct * 2.65) / 100))
              );
              const tp1RoiPct = Math.max(10, ((Math.abs(tp1 - entryPrice) / entryPrice) * 100) * leverage);
              const slRoiPct = slDistancePct * leverage;
              const numericRr = tp1RoiPct / Math.max(1, slRoiPct);

              // Require healthy TP1 expectancy (>= 0.85R at TP1 for Breakeven lock; TP2 >= 1.5R, TP3 >= 2.2R)
              if (numericRr < MIN_TP1_RR_RATIO) continue;

              const rrRatio = `1:${numericRr.toFixed(2)}`;
              const nowMs = Date.now();
              const bucket60m = Math.floor(nowMs / (60 * 60 * 1000));
              const id = `srv_${pair.symbol}_${item.tf}_${p.direction}_${bucket60m}`;
              const gs = funnel.selectedEval.groupScores;
              console.log(`[3-Tier Funnel PASS] ${pair.symbol} ${item.tf} ${funnel.verdict} (${funnel.score}/100): ${funnel.funnelLogs.join(' || ')}`);

              const sig: ServerDiscoveredSignal = {
                id,
                symbol: pair.symbol,
                exchange: pair.source,
                direction: p.direction,
                confidence: resolvedConfidence,
                entryPrice: roundPrice(entryPrice),
                recommendedLeverage: leverage,
                marginMode: 'CROSS',
                stopLoss,
                slTrailedToBreakeven: false,
                tp1,
                tp2,
                tp3,
                slDistancePct: Number(slDistancePct.toFixed(2)),
                tp1RoiPct: Number(tp1RoiPct.toFixed(1)),
                riskRewardRatio: rrRatio,
                signalTier: tier,
                signalStatus: 'ACTIVE',
                telegramStatus: 'PENDING',
                newAlertSent: false,
                tp1AlertSent: false,
                tp2AlertSent: false,
                beAlertSent: false,
                slAlertSent: false,
                source: 'AUTO_SCANNER',
                timeframe: item.tf,
                slBasisLabel: `Structural OB/Swing - 0.5*ATR14`,
                smcReason: `${tier === 'SNIPER' ? 'Sniper 3-Tier' : 'High-Prob 3-Tier'} (${funnel.score}/100 • A${gs.groupA}/B${gs.groupB}/C${gs.groupC}/D${gs.groupD} • RSI ${p.rsi14.toFixed(1)} • ADX ${p.adx14.toFixed(1)} • Vol ${p.volumeRatio.toFixed(2)}x • R:R ${rrRatio}${pyTelemetryTag})`,
                formattedDhakaTime: formatDhakaTime(nowMs),
                createdAt: nowMs,
                updatedAt: nowMs,
              };

              const rank = (tier === 'SNIPER' ? 1000 : 0) + resolvedConfidence * 10 + numericRr * 120 + p.volumeRatio * 20;
              if (!bestForSymbol || rank > bestForSymbol.rank) {
                bestForSymbol = { sig, rank };
                const btcRef = item.tf === '1H' ? cachedBtc1h : cachedBtc15;
                phase10CtxMap.set(sig.id, {
                  candles: Array.isArray(primaryCandles) ? primaryCandles.slice(0, -1) : [],
                  htfCandles: item.tf === '15M' && Array.isArray(c1h) ? c1h.slice(0, -1) : [],
                  btcCandles: Array.isArray(btcRef) ? btcRef.slice(0, -1) : [],
                });
              }
            }

            if (bestForSymbol) {
              candidates.push(bestForSymbol);
            } else {
              rejectedThisCycle += 1;
            }
          })
        );
      }

      const activeSymbolTfSet = new Set(
        Array.from(this.signals.values())
          .filter((s) => s.signalStatus === 'ACTIVE')
          .map((s) => `${s.symbol.toUpperCase()}_${String(s.timeframe || '15M').toUpperCase()}`)
      );

      candidates.sort((a, b) => b.rank - a.rank);
      const topNew = candidates
        .filter(
          (c) =>
            !this.signals.has(c.sig.id) &&
            !activeSymbolTfSet.has(
              `${c.sig.symbol.toUpperCase()}_${String(c.sig.timeframe || '15M').toUpperCase()}`
            )
        )
        .slice(0, MAX_NEW_SIGNALS_PER_CYCLE);

      const activeLegacySignalsList = Array.from(this.signals.values()).filter(
        (s) => s.signalStatus === 'ACTIVE'
      );

      for (const { sig: rawSig } of topNew) {
        let sig = rawSig;
        const p10Ctx = phase10CtxMap.get(sig.id);
        if (PHASE10_UNIFIED_CONFIG.enabled) {
          if (!p10Ctx || p10Ctx.candles.length < 30) {
            console.log(
              `[Phase10 UNIFIED ${PHASE10_UNIFIED_CONFIG.shadowMode ? 'SHADOW' : 'ACTIVE'}] ${sig.symbol} ${sig.timeframe} incomplete_candle_context(${p10Ctx?.candles?.length ?? 0}/30)`
            );
            if (!PHASE10_UNIFIED_CONFIG.shadowMode) {
              continue;
            }
          } else {
            const uEval = evaluateUnified20Confluence({
              symbol: sig.symbol,
              timeframe: String(sig.timeframe || '15M').toLowerCase(),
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
              `[Phase10 UNIFIED ${PHASE10_UNIFIED_CONFIG.shadowMode ? 'SHADOW' : 'ACTIVE'}] ${sig.symbol} ${sig.timeframe} legacy=${sig.direction} unified=${uEval.direction} regime=${uEval.regime} score=${uEval.score}/100 htf=${uEval.htfBias} rsi=${uEval.rsi14} stretch=${uEval.ema20StretchPct}% tick=${symbolTickSize ?? 'fallback'} qualified=${uEval.qualified} rr=${uRisk.valid ? uRisk.riskRewardRatio : uRisk.reason} dq=${uEval.dataQualityCount}/20${uEval.rejectionReasons.length ? ` reasons=${uEval.rejectionReasons.slice(0, 3).join(',')}` : ''}`
            );
            if (!PHASE10_UNIFIED_CONFIG.shadowMode) {
              if (!uEval.qualified || !uRisk.valid || uEval.direction !== sig.direction) {
                console.log(
                  `[Phase10 UNIFIED ACTIVE] Blocked ${sig.symbol} ${sig.timeframe}: ${!uEval.qualified ? uEval.rejectionReasons.join(',') : !uRisk.valid ? uRisk.reason : 'direction_mismatch'}`
                );
                continue;
              }
              sig = {
                ...sig,
                entryPrice: uRisk.entryPrice ?? sig.entryPrice,
                recommendedLeverage: uRisk.leverage ?? sig.recommendedLeverage,
                stopLoss: uRisk.stopLoss ?? sig.stopLoss,
                originalStopLoss: uRisk.stopLoss ?? sig.originalStopLoss,
                tp1: uRisk.tp1 ?? sig.tp1,
                tp2: uRisk.tp2 ?? sig.tp2,
                tp3: uRisk.tp3 ?? sig.tp3,
                slDistancePct: uRisk.slDistancePct ?? sig.slDistancePct,
                tp1RoiPct: uRisk.tp1RoiPct ?? sig.tp1RoiPct,
                riskRewardRatio: uRisk.riskRewardRatio ?? sig.riskRewardRatio,
              };
            }
          }
        }

        // Phase 10A feature-flagged Claim-First Reconciliation / Shadow Mode (default OFF)
        if (PHASE10A_CONFIG.claimEnabled) {
          const canonicalId = buildCanonicalSignalId(
            sig.symbol,
            sig.direction,
            sig.createdAt || Date.now(),
            PHASE10A_CONFIG.bucketMs
          );
          const db = await this.ensureAdminDbReady();
          const canonicalSig: ServerDiscoveredSignal = { ...sig, id: canonicalId };
          const claimPayload = {
            id: canonicalId,
            symbol: sig.symbol,
            direction: sig.direction,
            timeframe: (sig.timeframe || '15M').slice(0, 12),
            exchange: (sig.exchange || 'Binance Futures').slice(0, 64),
            confidence: Math.min(100, Math.max(0, Math.round(sig.confidence))),
            entryPrice: sig.entryPrice,
            livePriceAtSignal:
              typeof sig.lastLivePrice === 'number' && sig.lastLivePrice > 0
                ? sig.lastLivePrice
                : sig.entryPrice,
            recommendedLeverage: Math.min(50, Math.max(1, Math.round(sig.recommendedLeverage || 5))),
            marginMode: sig.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
            stopLoss: sig.stopLoss,
            originalStopLoss: sig.originalStopLoss || sig.stopLoss,
            slBasisLabel: sig.slBasisLabel ? sig.slBasisLabel.slice(0, 96) : undefined,
            tp1: sig.tp1,
            tp2: sig.tp2,
            tp3: sig.tp3,
            slDistancePct: Math.min(100, Math.max(0, Number(sig.slDistancePct.toFixed(2)))),
            tp1RoiPct: Math.min(500, Math.max(0, Number(sig.tp1RoiPct.toFixed(1)))),
            riskRewardRatio: (sig.riskRewardRatio || '1:1.67').slice(0, 32),
            signalTier: sig.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
            signalStatus: 'ACTIVE',
            tp1AlertSent: false,
            tp2AlertSent: false,
            beAlertSent: false,
            slAlertSent: false,
            smcReason: (sig.smcReason || '24/7 Server Scanner Setup').slice(0, 250),
            formattedDhakaTime: (sig.formattedDhakaTime || '').slice(0, 90),
            ownerId: 'server_scanner_bot',
            sharedFeed: true,
            slTrailedToBreakeven: Boolean(sig.slTrailedToBreakeven),
            maxFavorableExcursionPct: 0,
            roiPct: 0,
            peakRoiPct: 0,
            createdAtMs: sig.createdAt || Date.now(),
          };

          const p10aResult: any = await executeClaimFirstDispatch({
            db,
            FieldValue,
            signalId: canonicalId,
            symbol: sig.symbol,
            direction: sig.direction,
            ownerSource: 'AUTO_SCANNER',
            claimPayload,
            activeSignals: activeLegacySignalsList,
            config: PHASE10A_CONFIG,
            sendTelegram: async () => broadcastTelegramIfConfigured(canonicalSig),
            sendPush: undefined,
          });

          if (p10aResult.mode === 'SHADOW') {
            console.log(
              `[Phase10A SHADOW] ${canonicalId} -> ${p10aResult.shadow?.decision} (no Telegram/FCM/Firestore mutation)`
            );
            continue;
          }

          if (!p10aResult.claimResult?.acquired) {
            console.log(
              `[Phase10A CLAIM] Skipped ${canonicalId}: ${p10aResult.claimResult?.reason} (owner=${p10aResult.claimResult?.ownerSource || 'none'})`
            );
            continue;
          }

          canonicalSig.telegramStatus = (p10aResult.outcomeStatus || 'FAILED') as ServerDiscoveredSignal['telegramStatus'];
          if (p10aResult.outcomeStatus === 'SENT') {
            canonicalSig.newAlertSent = true;
            if (p10aResult.telegramMessageId) {
              canonicalSig.telegramMessageId = p10aResult.telegramMessageId;
            }
            this.successfulBroadcasts += 1;
            this.lastBroadcastTimestamp = Date.now();
          } else if (p10aResult.outcomeStatus === 'FAILED') {
            this.failedBroadcasts += 1;
          }
          this.signals.set(canonicalId, canonicalSig);
          activeLegacySignalsList.push(canonicalSig);
          this.qualifiedCount += 1;
          newSignalsCount += 1;
          continue;
        }

        // Legacy dispatch path (unchanged when PHASE10A_CLAIM_ENABLED=false)
        const tgRes = await broadcastTelegramIfConfigured(sig);
        sig.telegramStatus = tgRes.status;
        if (tgRes.status === 'SENT') {
          sig.newAlertSent = true;
          if (tgRes.messageId) sig.telegramMessageId = tgRes.messageId;
          this.successfulBroadcasts += 1;
          this.lastBroadcastTimestamp = Date.now();
        } else if (tgRes.status === 'FAILED') {
          this.failedBroadcasts += 1;
        }
        this.signals.set(sig.id, sig);
        await this.persistSignalToFirestore(sig);
        this.qualifiedCount += 1;
        newSignalsCount += 1;
      }

      // Trim stored local memory cache to MAX_STORED_SIGNALS newest entries (Firestore retains all records permanently)
      if (this.signals.size > MAX_STORED_SIGNALS) {
        const sorted = this.getSignals().slice(0, MAX_STORED_SIGNALS);
        this.signals = new Map(sorted.map((s) => [s.id, s]));
      }

      this.pairsAnalyzed = evaluatedCount;
      this.rejectedCount += rejectedThisCycle;
      this.scansCompleted += 1;
      this.lastSuccessfulScan = Date.now();
      this.persistState();
      await this.syncDailySummariesToFirestore();
      return { scanned: evaluatedCount, newSignals: newSignalsCount };
    } catch (err) {
      console.error('24/7 Server scanner cycle error:', err instanceof Error ? err.message : err);
      return { scanned: this.pairsAnalyzed, newSignals: 0 };
    } finally {
      this.isScanning = false;
      this.nextScanAt = Math.max(Date.now() + 5000, startedAt + SCAN_INTERVAL_MS);
    }
  }
}
