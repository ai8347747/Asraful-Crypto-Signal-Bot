/**
 * 24/7 Server-Side Autonomous Crypto Market Analysis & Signal Scanner Worker
 *
 * Runs continuously inside the Express server process (every 60 seconds, non-blocking)
 * so market analysis, signal detection, live TP1/SL status tracking, and optional Telegram
 * broadcasting stay active 24/7 even when no browser tab is open.
 */

export interface ServerDiscoveredSignal {
  id: string;
  symbol: string;
  exchange: string;
  direction: 'LONG' | 'SHORT';
  confidence: number;
  entryPrice: number;
  recommendedLeverage: number;
  marginMode: 'CROSS';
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
  signalStatus: 'ACTIVE' | 'TP HIT' | 'SL HIT';
  telegramStatus: 'SENT' | 'PENDING' | 'FAILED';
  source: 'AUTO_SCANNER';
  timeframe: string;
  smcReason: string;
  formattedDhakaTime: string;
  createdAt: number;
  updatedAt: number;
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
const TOP_PAIRS_LIMIT = 28;
const MAX_STORED_SIGNALS = 120;
const MAX_NEW_SIGNALS_PER_CYCLE = 3;
const MIN_CONFIDENCE_HIGH_PROB = 66;
const MIN_CONFIDENCE_SNIPER = 75;
const HIGH_PROB_VOL_SPIKE = 1.4;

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

function calcWilderRsi(closes: number[], period = 14): number {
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
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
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

function analyzeCandles(candles: RawCandle[]) {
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

  const bullPillars = [
    (last.close > e20 && e20 > e50) || emaCrossBull || (last.close > e50 && e50 > e200),
    (rsi14 >= 44 && rsi14 <= 70 && rsi14 >= prevRsi14 - 1.5) || (rsi14 <= 40 && rsi14 > prevRsi14),
    macdCur > macdSig || (macdHist > prevHist && macdHist > -Math.abs(macdCur) * 0.2),
    adx14 >= 18 && plusDi >= minusDi,
    last.close >= vwap && volumeRatio >= 1.05,
    last.close > prev10High * 0.998 || (last.close > prev.high && last.low >= prev10Low),
  ];

  const bearPillars = [
    (last.close < e20 && e20 < e50) || emaCrossBear || (last.close < e50 && e50 < e200),
    (rsi14 >= 30 && rsi14 <= 56 && rsi14 <= prevRsi14 + 1.5) || (rsi14 >= 60 && rsi14 < prevRsi14),
    macdCur < macdSig || (macdHist < prevHist && macdHist < Math.abs(macdCur) * 0.2),
    adx14 >= 18 && minusDi >= plusDi,
    last.close <= vwap && volumeRatio >= 1.05,
    last.close < prev10Low * 1.002 || (last.close < prev.low && last.high <= prev10High),
  ];

  const bullCount = bullPillars.filter(Boolean).length;
  const bearCount = bearPillars.filter(Boolean).length;
  const direction: 'LONG' | 'SHORT' = bullCount >= bearCount ? 'LONG' : 'SHORT';
  const passedCount = direction === 'LONG' ? bullCount : bearCount;

  const baseScore = (passedCount / 6) * 72;
  const adxBonus = Math.min(12, Math.max(0, (adx14 - 15) * 0.6));
  const volBonus = Math.min(10, Math.max(0, (volumeRatio - 1) * 8));
  const trendAlignBonus =
    direction === 'LONG'
      ? last.close > e200 ? 6 : 0
      : last.close < e200 ? 6 : 0;
  const confidence = Math.min(96, Math.round(baseScore + adxBonus + volBonus + trendAlignBonus));

  return {
    direction,
    passedCount,
    confidence,
    closePrice: last.close,
    atr14,
    adx14,
    rsi14,
    volumeRatio,
    htfTrendAligned: direction === 'LONG' ? last.close > e50 && e20 >= e50 : last.close < e50 && e20 <= e50,
  };
}

let cachedBinanceCryptoWhitelist: { symbols: Set<string>; expiresAt: number } | null = null;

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
      symbols.add(String(s.symbol));
    }
  }

  if (symbols.size >= 20) {
    cachedBinanceCryptoWhitelist = { symbols, expiresAt: now + 30 * 60_000 };
    return symbols;
  }
  return cachedBinanceCryptoWhitelist?.symbols ?? null;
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
        if (!isValidUsdtPair(sym) || Number(t.quoteVolume) <= 5_000_000) return false;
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
      .filter((t: any) => isValidUsdtPair(String(t.symbol || '')) && Number(t.turnover24h) > 3_000_000)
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

  return [];
}

async function fetchCandles(symbol: string, interval: '15m' | '1h'): Promise<RawCandle[]> {
  const fapi = await fetchJsonTimeout(
    `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=160`,
    5000
  );
  if (Array.isArray(fapi) && fapi.length >= 65) {
    return fapi.map((k: any) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
  }

  const bybitTf = interval === '1h' ? '60' : '15';
  const bybit = await fetchJsonTimeout(
    `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${bybitTf}&limit=160`,
    5000
  );
  const list = bybit?.result?.list;
  if (Array.isArray(list) && list.length >= 65) {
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

  return [];
}

async function broadcastTelegramIfConfigured(sig: ServerDiscoveredSignal): Promise<'SENT' | 'PENDING' | 'FAILED'> {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!botToken || !chatId) return 'PENDING';

  const pairLabel = sig.symbol.replace(/USDT$/, '/USDT');
  const dirIcon = sig.direction === 'LONG' ? '🟢 LONG' : '🔴 SHORT';
  const html =
    `<b>Asraful Crypto Signal — 24/7 Server Bot</b>\n` +
    `🪙 Coin : <code>${pairLabel}</code> (${sig.timeframe} · ${sig.signalTier === 'SNIPER' ? '⚡ SNIPER' : '🎯 HIGH-PROB'})\n` +
    `${dirIcon} | Confidence : <b>${sig.confidence}%</b>\n` +
    `⚡ Auto-Leverage : <b>Cross ${sig.recommendedLeverage}x</b>\n\n` +
    `★ Entry : <code>$${formatPrice(sig.entryPrice)}</code>\n` +
    `🎯 TP1 (+${sig.tp1RoiPct.toFixed(1)}% ROI) : <code>$${formatPrice(sig.tp1)}</code>\n` +
    `🔥 Structural SL (1.4x ATR) : <code>$${formatPrice(sig.stopLoss)}</code>\n` +
    `🕒 Time : ${sig.formattedDhakaTime} (BST)`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: html,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: ctrl.signal,
    });
    const data: any = await res.json().catch(() => null);
    return res.ok && data?.ok ? 'SENT' : 'FAILED';
  } catch {
    return 'FAILED';
  } finally {
    clearTimeout(timer);
  }
}

export class Server247ScannerWorker {
  private signals = new Map<string, ServerDiscoveredSignal>();
  private intervalHandle: NodeJS.Timeout | null = null;
  private isScanning = false;
  private scansCompleted = 0;
  private pairsAnalyzed = 0;
  private qualifiedCount = 0;
  private rejectedCount = 0;
  private successfulBroadcasts = 0;
  private failedBroadcasts = 0;
  private lastSuccessfulScan = Date.now();
  private nextScanAt = Date.now() + 4000;
  private lastBroadcastTimestamp = 0;
  private exchangeConnectivity = 'BINANCE FUTURES & BYBIT V5 ONLINE';

  public start(): void {
    if (this.intervalHandle) return;
    // Defer first scan slightly so Express binds PORT and passes Cloud Run startup checks immediately
    setTimeout(() => {
      void this.runCycle();
    }, 4000);
    this.intervalHandle = setInterval(() => {
      void this.runCycle();
    }, SCAN_INTERVAL_MS);
  }

  public stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  public getSignals(): ServerDiscoveredSignal[] {
    return Array.from(this.signals.values()).sort((a, b) => b.createdAt - a.createdAt);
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
          : 'STANDBY (CONFIGURED IN APP / GITHUB SECRETS)',
      exchangeConnectivity: this.exchangeConnectivity,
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

      this.exchangeConnectivity = `${pairs[0].source.toUpperCase()} LIVE 24/7`;
      const livePriceMap = new Map(pairs.map((p) => [p.symbol, p.lastPrice]));

      // 1. Update live TP1 (+10% ROI) / SL hit status on open server-tracked signals
      for (const sig of this.signals.values()) {
        if (sig.signalStatus !== 'ACTIVE') continue;
        const livePx = livePriceMap.get(sig.symbol);
        if (!livePx || !Number.isFinite(livePx) || livePx <= 0) continue;
        const isLong = sig.direction === 'LONG';
        const roiPct = ((isLong ? livePx - sig.entryPrice : sig.entryPrice - livePx) / sig.entryPrice) * sig.recommendedLeverage * 100;
        const hitTp1 = (isLong ? livePx >= sig.tp1 : livePx <= sig.tp1) || roiPct >= 10;
        const hitSl = !sig.slTrailedToBreakeven && (isLong ? livePx <= sig.stopLoss : livePx >= sig.stopLoss);

        if (hitTp1) {
          sig.signalStatus = 'TP HIT';
          sig.slTrailedToBreakeven = true;
          sig.originalStopLoss = sig.originalStopLoss ?? sig.stopLoss;
          sig.stopLoss = sig.entryPrice;
          sig.updatedAt = Date.now();
        } else if (hitSl) {
          sig.signalStatus = 'SL HIT';
          sig.updatedAt = Date.now();
        }
      }

      // 2. Scan top liquid pairs in batches of 5 across 15m + 1h
      const candidates: Array<{
        sig: ServerDiscoveredSignal;
        rank: number;
      }> = [];
      let evaluatedCount = 0;
      let rejectedThisCycle = 0;

      const BATCH = 5;
      for (let i = 0; i < pairs.length; i += BATCH) {
        const chunk = pairs.slice(i, i + BATCH);
        await Promise.all(
          chunk.map(async (pair) => {
            const [c15, c1h] = await Promise.all([
              fetchCandles(pair.symbol, '15m'),
              fetchCandles(pair.symbol, '1h'),
            ]);
            const eval15 = analyzeCandles(c15);
            const eval1h = analyzeCandles(c1h);
            if (!eval15 && !eval1h) return;
            evaluatedCount += 1;

            const chosen = [
              { tf: '15M', primary: eval15, htf: eval1h },
              { tf: '1H', primary: eval1h, htf: null },
            ];

            let bestForSymbol: { sig: ServerDiscoveredSignal; rank: number } | null = null;

            for (const item of chosen) {
              const p = item.primary;
              if (!p || p.passedCount < 4) continue;
              const htfAligned = item.htf ? item.htf.direction === p.direction : p.htfTrendAligned;
              let tier: 'SNIPER' | 'HIGH_PROBABILITY' | null = null;
              if (p.confidence >= MIN_CONFIDENCE_SNIPER && htfAligned && p.passedCount >= 5) {
                tier = 'SNIPER';
              } else if (p.confidence >= MIN_CONFIDENCE_HIGH_PROB && p.volumeRatio >= HIGH_PROB_VOL_SPIKE) {
                tier = 'HIGH_PROBABILITY';
              }
              if (!tier) continue;

              const entryPrice = pair.lastPrice > 0 ? pair.lastPrice : p.closePrice;
              const isLong = p.direction === 'LONG';
              const rawSl = isLong ? entryPrice - 1.4 * p.atr14 : entryPrice + 1.4 * p.atr14;
              const stopLoss = roundPrice(Math.max(0.00001, rawSl));
              const slDistancePct = Math.max(0.25, (Math.abs(entryPrice - stopLoss) / entryPrice) * 100);
              const leverage = Math.min(20, Math.max(3, Math.round(6 / slDistancePct)));
              const tp1DistPct = 10 / leverage;
              const tp1 = roundPrice(
                isLong
                  ? entryPrice * (1 + tp1DistPct / 100)
                  : Math.max(0.00001, entryPrice * (1 - tp1DistPct / 100))
              );
              const tp2 = roundPrice(
                isLong
                  ? entryPrice * (1 + (tp1DistPct * 1.5) / 100)
                  : Math.max(0.00001, entryPrice * (1 - (tp1DistPct * 1.5) / 100))
              );
              const tp3 = roundPrice(
                isLong
                  ? entryPrice * (1 + (tp1DistPct * 2.2) / 100)
                  : Math.max(0.00001, entryPrice * (1 - (tp1DistPct * 2.2) / 100))
              );
              const tp1RoiPct = Math.max(10, ((Math.abs(tp1 - entryPrice) / entryPrice) * 100) * leverage);
              const slRoiPct = slDistancePct * leverage;
              const rrRatio = `1:${(tp1RoiPct / Math.max(1, slRoiPct)).toFixed(2)}`;

              const nowMs = Date.now();
              const bucket30m = Math.floor(nowMs / (30 * 60 * 1000));
              const id = `srv_${pair.symbol}_${p.direction}_${bucket30m}`;

              const sig: ServerDiscoveredSignal = {
                id,
                symbol: pair.symbol,
                exchange: pair.source,
                direction: p.direction,
                confidence: p.confidence,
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
                source: 'AUTO_SCANNER',
                timeframe: item.tf,
                smcReason: `${tier === 'SNIPER' ? 'Sniper MTF' : 'High-Prob Vol'} (${p.passedCount}/6 Pillars • RSI ${p.rsi14.toFixed(1)} • ADX ${p.adx14.toFixed(1)} • Vol ${p.volumeRatio.toFixed(2)}x)`,
                formattedDhakaTime: formatDhakaTime(nowMs),
                createdAt: nowMs,
                updatedAt: nowMs,
              };

              const rank = (tier === 'SNIPER' ? 1000 : 0) + p.confidence * 10 + p.adx14;
              if (!bestForSymbol || rank > bestForSymbol.rank) {
                bestForSymbol = { sig, rank };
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

      candidates.sort((a, b) => b.rank - a.rank);
      const topNew = candidates
        .filter((c) => !this.signals.has(c.sig.id))
        .slice(0, MAX_NEW_SIGNALS_PER_CYCLE);

      for (const { sig } of topNew) {
        const tgStatus = await broadcastTelegramIfConfigured(sig);
        sig.telegramStatus = tgStatus;
        if (tgStatus === 'SENT') {
          this.successfulBroadcasts += 1;
          this.lastBroadcastTimestamp = Date.now();
        } else if (tgStatus === 'FAILED') {
          this.failedBroadcasts += 1;
        }
        this.signals.set(sig.id, sig);
        this.qualifiedCount += 1;
        newSignalsCount += 1;
      }

      // Trim stored signals map to MAX_STORED_SIGNALS newest entries
      if (this.signals.size > MAX_STORED_SIGNALS) {
        const sorted = this.getSignals().slice(0, MAX_STORED_SIGNALS);
        this.signals = new Map(sorted.map((s) => [s.id, s]));
      }

      this.pairsAnalyzed = evaluatedCount;
      this.rejectedCount += rejectedThisCycle;
      this.scansCompleted += 1;
      this.lastSuccessfulScan = Date.now();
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
