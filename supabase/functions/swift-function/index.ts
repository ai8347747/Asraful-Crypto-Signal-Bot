// ============================================================================
// AMTOLA CRYPTO SIGNALS BOT (ACSB) — Supabase Edge Function: swift-function
// Exclusive CLASSIC_SCANNER Worker (Deno.serve)
//
// Enforced CLASSIC_SCANNER Rules:
//   - Source: CLASSIC_SCANNER (owner_id: classic_scanner_bot)
//   - Futures-only crypto USDT perpetuals (Binance Futures + Bybit V5 fallback)
//   - Max 5x leverage cap (capped to 2x–3x when 15m ATR%  > 1.08%, skipped > 2.16%)
//   - Unlimited active trades across distinct coins (4h per-symbol duplicate guard)
//   - No break-even trailing (sl_trailed_to_breakeven = false)
//   - +12.0% fee-adjusted Net ROI TP & -6.0% fee-adjusted Net ROI SL (0.10% RT fee)
//   - 5 Live Pre-Entry Gates saved in public.acsb_signals.indicators_snapshot:
//       1. Taker Buy/Sell CVD (kline index 9)
//       2. Real Spot-Perp Basis Spread
//       3. Funding Rate + Open Interest (OI) Delta
//       4. ATR-to-SL Volatility Gate
//       5. Stricter BTC Macro Regime Filter (15m & 1H EMA20/EMA50 + >0.60% move lock)
// ============================================================================

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

type Direction = "LONG" | "SHORT";
type GateVote = "LONG" | "SHORT" | "NEUTRAL";

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyBaseAssetVolume?: number;
}

interface PairTicker {
  symbol: string;
  lastPrice: number;
  quoteVolume: number;
  priceChangePct: number;
  fundingRatePct: number | null;
  source: "Binance Futures" | "Bybit V5" | "OKX SWAP";
}

interface OpenInterestPoint {
  timestamp?: number;
  sumOpenInterest?: number;
  sumOpenInterestValue?: number;
}

const ROUND_TRIP_FEE_PCT = 0.1; // 0.10% round-trip fee (0.05% entry + 0.05% exit)
const MAX_LEVERAGE = 5;
const MIN_LEVERAGE = 1;
const TP_NET_TARGET_PCT = 12.0;
const SL_NET_TARGET_PCT = -6.0;
const MIN_PAIR_VOLUME_24H_USD = 1_000_000;
const DUPLICATE_SYMBOL_WINDOW_MS = 4 * 60 * 60 * 1000;
const MAX_NEW_SIGNAL_ALERT_AGE_MS = 15 * 60 * 1000; // Never send new-signal alerts older than 15 minutes
const MAX_CLOSE_ALERT_AGE_MS = 48 * 60 * 60 * 1000; // Never send TP/SL alerts for stale backlog > 48h
const MAX_PRICE_DRIFT_RATIO = 0.005;
const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

const TRADFI_AND_NON_CRYPTO_BASES = new Set<string>([
  "USDC", "FDUSD", "TUSD", "BUSD", "USDP", "DAI", "USDD", "USDE", "USD1", "PYUSD", "USTC", "AEUR",
  "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD", "CNH", "HKD", "KRW", "TRY", "BRL", "MXN", "ZAR", "SGD",
  "PAXG", "XAUT", "CL", "WTI", "BRENT", "BZ", "USOIL", "UKOIL", "OIL", "CRUDE", "NATGAS", "NG",
  "XAU", "XAG", "XPT", "XPD", "GOLD", "SILVER", "COPPER", "PLATINUM",
  "SPX", "SP500", "NDX", "NAS100", "US30", "DJI", "RUT", "VIX", "DXY", "BTCDOM", "DEFI", "ALL",
  "FOOTBALL", "BLUEBIRD", "KORU", "SKHYNIX", "SKHY",
  "TSLA", "NVDA", "AAPL", "AMZN", "GOOG", "GOOGL", "META", "MSFT", "NFLX", "AMD",
  "COIN", "MSTR", "HOOD", "SPY", "QQQ", "TQQQ", "SQQQ", "PLTR", "GME", "AMC",
  "INTC", "CRML", "USAR", "CRCL", "RKLB", "BABA",
  "ANTHROPIC", "OPENAI", "SPACEX", "SPCX", "SAMSUNG", "MRNA", "SOXS", "SNDK", "AVGO",
  "MRVL", "ORCL", "CRWV", "ASTS", "SNXX", "MU", "EWY", "NBIS", "AXTI", "ZHIPU", "ZHONGJI", "MINIMAX", "UNITREE",
]);

function isValidCryptoUsdtSymbol(rawSymbol: string): boolean {
  const sym = String(rawSymbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!sym || !sym.endsWith("USDT") || /(UP|DOWN|BEAR|BULL)USDT$/.test(sym)) return false;
  const base = sym.slice(0, -4);
  if (!base || TRADFI_AND_NON_CRYPTO_BASES.has(base)) return false;
  return /^[A-Z0-9]{2,14}USDT$/.test(sym);
}

function roundPrice(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (p >= 1000) return Number(p.toFixed(2));
  if (p >= 10) return Number(p.toFixed(3));
  if (p >= 1) return Number(p.toFixed(4));
  if (p >= 0.05) return Number(p.toFixed(5));
  return Number(p.toFixed(6));
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function formatBstDateTime(tsMs: number): { dateKey: string; formatted: string } {
  const d = new Date(tsMs + BST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateKey = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const formatted = `${dateKey} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} BST`;
  return { dateKey, formatted };
}

async function fetchJsonTimeout<T = unknown>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "ACSB-ClassicScanner/1.0" },
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Technical Indicator & Core Structure Evaluators
// ============================================================================

function computeEmaSeries(values: number[], period: number): number[] {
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

function computeRsi14(closes: number[]): number {
  if (closes.length < 15) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= 14; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / 14;
  let avgLoss = lossSum / 14;
  for (let i = 15; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * 13 + (diff > 0 ? diff : 0)) / 14;
    avgLoss = (avgLoss * 13 + (diff < 0 ? -diff : 0)) / 14;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function computeAtr14(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    if (Number.isFinite(tr)) trs.push(tr);
  }
  if (trs.length < period) return null;
  let atr = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trs.length; i++) atr = (atr * (period - 1) + trs[i]) / period;
  return Number.isFinite(atr) && atr > 0 ? atr : null;
}

function computeAdx14(candles: Candle[]): number {
  const period = 14;
  if (candles.length < period * 2 + 2) return 20;
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    trs.push(Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - candles[i - 1].close), Math.abs(candles[i].low - candles[i - 1].close)));
  }
  let sTr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sPlus = plusDm.slice(0, period).reduce((a, b) => a + b, 0);
  let sMinus = minusDm.slice(0, period).reduce((a, b) => a + b, 0);
  const dxList: number[] = [];
  for (let i = period; i < trs.length; i++) {
    sTr = sTr - sTr / period + trs[i];
    sPlus = sPlus - sPlus / period + plusDm[i];
    sMinus = sMinus - sMinus / period + minusDm[i];
    if (sTr > 0) {
      const pdi = (sPlus / sTr) * 100;
      const mdi = (sMinus / sTr) * 100;
      dxList.push(pdi + mdi > 0 ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0);
    }
  }
  if (dxList.length < period) return dxList.length ? dxList[dxList.length - 1] : 20;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) adx = (adx * (period - 1) + dxList[i]) / period;
  return Number.isFinite(adx) ? adx : 20;
}

function computeSupertrendDirection(candles: Candle[], period = 10, mult = 3.0): Direction {
  if (candles.length < period + 5) return "LONG";
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let atr = 0;
  let upperBand = 0;
  let lowerBand = 0;
  let dir: Direction = "LONG";
  for (let i = 0; i < trs.length; i++) {
    if (i < period) {
      atr += trs[i] / period;
      continue;
    }
    atr = (atr * (period - 1) + trs[i]) / period;
    const c = candles[i + 1];
    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + mult * atr;
    const basicLower = hl2 - mult * atr;
    upperBand = i === period || basicUpper < upperBand || candles[i].close > upperBand ? basicUpper : upperBand;
    lowerBand = i === period || basicLower > lowerBand || candles[i].close < lowerBand ? basicLower : lowerBand;
    if (dir === "LONG" && c.close < lowerBand) dir = "SHORT";
    else if (dir === "SHORT" && c.close > upperBand) dir = "LONG";
  }
  return dir;
}

function computeChoppiness14(candles: Candle[]): number {
  if (candles.length < 15) return 50;
  const slice = candles.slice(-15);
  let trSum = 0;
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = 1; i < slice.length; i++) {
    const cur = slice[i];
    const prev = slice[i - 1];
    trSum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    if (cur.high > hi) hi = cur.high;
    if (cur.low < lo) lo = cur.low;
  }
  const range = hi - lo;
  return range <= 1e-12 || trSum <= 0 ? 50 : (100 * Math.log10(trSum / range)) / Math.log10(14);
}

function computeKaufmanEr10(closes: number[]): number {
  if (closes.length < 12) return 0.35;
  const n = closes.length;
  const netChange = Math.abs(closes[n - 1] - closes[n - 11]);
  let volSum = 0;
  for (let i = n - 10; i < n; i++) volSum += Math.abs(closes[i] - closes[i - 1]);
  return volSum > 1e-12 ? netChange / volSum : 0;
}

function evaluateCoreStructure(rawCandles: Candle[]) {
  if (rawCandles.length < 210) return null;
  const closed = rawCandles.slice(0, -1); // strictly closed bars only
  const closes = closed.map((c) => c.close);
  const last = closed[closed.length - 1];
  const prev = closed[closed.length - 2];

  const e20 = computeEmaSeries(closes, 20).pop()!;
  const e50 = computeEmaSeries(closes, 50).pop()!;
  const e200 = computeEmaSeries(closes, 200).pop()!;
  const rsi14 = computeRsi14(closes);
  const adx14 = computeAdx14(closed);
  const atr14 = computeAtr14(closed, 14) ?? last.close * 0.006;
  const atrPct = (atr14 / last.close) * 100;
  const supertrendDir = computeSupertrendDirection(closed, 10, 3.0);
  const chop14 = computeChoppiness14(closed);
  const ker10 = computeKaufmanEr10(closes);
  const avgVol20 = closed.slice(-21, -1).reduce((s, c) => s + c.volume, 0) / 20;
  const volumeRatio = avgVol20 > 0 ? last.volume / avgVol20 : 1;

  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const macdSignal = computeEmaSeries(macdLine, 9);
  const macdCur = macdLine[macdLine.length - 1];
  const macdSigCur = macdSignal[macdSignal.length - 1];

  const mean20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const std20 = Math.sqrt(closes.slice(-20).reduce((a, v) => a + (v - mean20) ** 2, 0) / 20);
  const zScore20 = std20 > 1e-12 ? (last.close - mean20) / std20 : 0;

  let longScore = 0;
  let shortScore = 0;
  if (last.close > e20 && e20 > e50 && last.close > e200) longScore += 28;
  if (last.close < e20 && e20 < e50 && last.close < e200) shortScore += 28;
  if (supertrendDir === "LONG") longScore += 18; else shortScore += 18;
  if (macdCur > macdSigCur) longScore += 16; else shortScore += 16;
  if (rsi14 >= 45 && rsi14 <= 66) longScore += 14;
  if (rsi14 >= 34 && rsi14 <= 55) shortScore += 14;
  if (adx14 >= 20) { if (longScore > shortScore) longScore += 12; else shortScore += 12; }
  if (volumeRatio >= 1.1) { if (longScore > shortScore) longScore += 12; else shortScore += 12; }

  const direction: Direction = longScore >= shortScore ? "LONG" : "SHORT";
  const confidence = Math.min(96, Math.max(longScore, shortScore));
  const isLong = direction === "LONG";

  const emaStretchPct = Math.abs((last.close - e20) / e20) * 100;
  const maxStretchAllowedPct = Math.min(3.0, Math.max(1.8, atrPct * 1.8));
  const notOverextended = emaStretchPct <= maxStretchAllowedPct && (isLong ? zScore20 <= 2.0 : zScore20 >= -2.0);
  const macroTrendOk = isLong ? last.close > e50 && e20 > e50 && last.close > e200 : last.close < e50 && e20 < e50 && last.close < e200;
  const candleConfirmed = isLong ? last.close > last.open && last.close >= prev.close * 0.999 : last.close < last.open && last.close <= prev.close * 1.001;
  const rsiHealthy = isLong ? rsi14 >= 38 && rsi14 <= 68 : rsi14 >= 32 && rsi14 <= 62;
  const notChoppy = chop14 < 61.5 && ker10 >= 0.16;

  const entryQualityPassed =
    macroTrendOk && supertrendDir === direction && notOverextended && candleConfirmed &&
    rsiHealthy && notChoppy && volumeRatio >= 1.0 && adx14 >= 18 && adx14 <= 52;

  return {
    direction,
    confidence,
    closePrice: last.close,
    rsi14: roundTo(rsi14, 1),
    adx14: roundTo(adx14, 1),
    atrPct: roundTo(atrPct, 3),
    volumeRatio: roundTo(volumeRatio, 2),
    ema20StretchPct: roundTo(emaStretchPct, 2),
    entryQualityPassed,
    // Shadow-only calibration score. This never changes live qualification by itself.
    coreQualityScore: [macroTrendOk, supertrendDir === direction, notOverextended, candleConfirmed, rsiHealthy, notChoppy, volumeRatio >= 1.0, adx14 >= 18 && adx14 <= 52].filter(Boolean).length,
    qualityChecks: { macroTrendOk, supertrendAligned: supertrendDir === direction, notOverextended, candleConfirmed, rsiHealthy, notChoppy, volumeConfirmed: volumeRatio >= 1.0, adxInRange: adx14 >= 18 && adx14 <= 52 },
    htfTrendAligned: macroTrendOk && supertrendDir === direction,
  };
}

// ============================================================================
// 5 Real-Time Orderflow, Volatility & BTC Macro Gates
// ============================================================================

function evaluateTakerCvdGate(candles: Candle[], direction: Direction) {
  const valid = candles.slice(-5).filter(
    (c) => Number.isFinite(c.volume) && c.volume > 0 && typeof c.takerBuyBaseAssetVolume === "number" && Number.isFinite(c.takerBuyBaseAssetVolume),
  );
  if (valid.length < 3) {
    return { id: "cvd_taker_delta", name: "Taker Buy/Sell CVD Delta", passed: true, dataAvailable: false, vote: "NEUTRAL" as GateVote, strength: 0, value: "N/A", reason: "Taker buy volume unavailable on fallback feed (neutral pass-through)", metrics: { barsUsed: valid.length } };
  }
  const deltas = valid.map((c) => 2 * (c.takerBuyBaseAssetVolume as number) - c.volume);
  const totalVol = valid.reduce((s, c) => s + c.volume, 0);
  const totalBuy = valid.reduce((s, c) => s + (c.takerBuyBaseAssetVolume as number), 0);
  const cvdSum = deltas.reduce((s, d) => s + d, 0);
  const buyRatio = totalVol > 0 ? totalBuy / totalVol : 0.5;
  const curDelta = deltas[deltas.length - 1];
  const split = Math.max(1, Math.floor(deltas.length / 2));
  const earlierAvg = deltas.slice(0, split).reduce((s, d) => s + d, 0) / split;
  const newerAvg = deltas.slice(split).reduce((s, d) => s + d, 0) / (deltas.length - split);
  const slope = newerAvg - earlierAvg;

  const isLong = direction === "LONG";
  const passed = isLong
    ? (cvdSum > 0 || (curDelta > 0 && slope > 0)) && buyRatio >= 0.48 && curDelta >= -0.05 * (totalVol / valid.length)
    : (cvdSum < 0 || (curDelta < 0 && slope < 0)) && buyRatio <= 0.52 && curDelta <= 0.05 * (totalVol / valid.length);
  const vote: GateVote = cvdSum > 0 && slope >= 0 ? "LONG" : cvdSum < 0 && slope <= 0 ? "SHORT" : curDelta > 0 ? "LONG" : "NEUTRAL";

  return {
    id: "cvd_taker_delta",
    name: "Taker Buy/Sell CVD Delta",
    passed,
    dataAvailable: true,
    vote,
    strength: roundTo(Math.min(1, Math.abs(buyRatio - 0.5) * 4), 3),
    value: `Buy ${(buyRatio * 100).toFixed(1)}% / CVD ${cvdSum >= 0 ? "+" : ""}${roundTo(cvdSum, 2)}`,
    reason: passed ? `Aggressive taker ${isLong ? "buying" : "selling"} confirmed (${(buyRatio * 100).toFixed(1)}%)` : `Weak/opposing taker CVD (${(buyRatio * 100).toFixed(1)}%)`,
    metrics: { barsUsed: valid.length, buyRatioPct: roundTo(buyRatio * 100, 2), cvdSum: roundTo(cvdSum, 4), recentSlope: roundTo(slope, 4) },
  };
}

function evaluateSpotPerpBasisGate(spotPrice: number | null, futuresPrice: number | null, direction: Direction) {
  if (!spotPrice || !futuresPrice || spotPrice <= 0 || futuresPrice <= 0) {
    return { id: "real_spot_perp_basis", name: "Real Spot-Perp Basis Spread", passed: true, dataAvailable: false, vote: "NEUTRAL" as GateVote, strength: 0, value: "N/A", reason: "Spot or Perp price unavailable (neutral pass-through)", metrics: { spotPrice, futuresPrice, basisPct: null } };
  }
  const basisPct = roundTo(((futuresPrice - spotPrice) / spotPrice) * 100, 4);
  const isLong = direction === "LONG";
  const passed = isLong ? basisPct <= 0.25 && basisPct >= -0.05 : basisPct >= -0.25 && basisPct <= 0.05;
  const vote: GateVote = isLong ? (passed ? "LONG" : "SHORT") : (passed ? "SHORT" : "LONG");
  return {
    id: "real_spot_perp_basis",
    name: "Real Spot-Perp Basis Spread",
    passed,
    dataAvailable: true,
    vote,
    strength: roundTo(Math.min(1, Math.abs(basisPct) / 0.35), 3),
    value: `${basisPct >= 0 ? "+" : ""}${basisPct.toFixed(3)}%`,
    reason: passed ? `Healthy spot-perp basis (${basisPct >= 0 ? "+" : ""}${basisPct.toFixed(3)}%)` : `Overheated basis spread (${basisPct.toFixed(3)}%)`,
    metrics: { spotPrice, futuresPrice, basisPct },
  };
}

function evaluateFundingOiGate(fundingRatePct: number | null, oiHistory: OpenInterestPoint[], direction: Direction) {
  const validOi = oiHistory.map((p) => Number(p.sumOpenInterestValue ?? p.sumOpenInterest)).filter((v) => Number.isFinite(v) && v > 0);
  const oiDeltaPct = validOi.length >= 2 ? roundTo(((validOi[validOi.length - 1] - validOi[0]) / validOi[0]) * 100, 3) : null;
  if (fundingRatePct === null && oiDeltaPct === null) {
    return { id: "funding_oi_delta", name: "Funding Rate & OI Delta Guard", passed: true, dataAvailable: false, vote: "NEUTRAL" as GateVote, strength: 0, value: "N/A", reason: "Funding & OI history unavailable (neutral pass-through)", metrics: { fundingRatePct: null, oiDeltaPct: null } };
  }
  const isLong = direction === "LONG";
  const crowded = fundingRatePct !== null && fundingRatePct >= 0.05 ? "LONG" : fundingRatePct !== null && fundingRatePct <= -0.05 ? "SHORT" : null;
  const oiOk = oiDeltaPct === null || oiDeltaPct > 0;
  const passed = (isLong ? crowded !== "LONG" : crowded !== "SHORT") && oiOk;
  const vote: GateVote = crowded === "LONG" ? "SHORT" : crowded === "SHORT" ? "LONG" : oiDeltaPct !== null && oiDeltaPct > 0 ? direction : "NEUTRAL";
  return {
    id: "funding_oi_delta",
    name: "Funding Rate & OI Delta Guard",
    passed,
    dataAvailable: true,
    vote,
    strength: roundTo(Math.min(1, (crowded ? 0.65 : 0) + (oiDeltaPct !== null ? Math.min(0.65, Math.abs(oiDeltaPct) / 2.5) : 0)), 3),
    value: `FR ${fundingRatePct !== null ? `${fundingRatePct.toFixed(3)}%` : "N/A"} / OI ${oiDeltaPct !== null ? `${oiDeltaPct >= 0 ? "+" : ""}${oiDeltaPct.toFixed(2)}%` : "N/A"}`,
    reason: passed ? "Funding & OI healthy" : `Funding/OI check failed (FR=${fundingRatePct}, OI=${oiDeltaPct}%)`,
    metrics: { fundingRatePct, oiDeltaPct, crowdedSide: crowded },
  };
}

function evaluateAtrVolatilityGate(candles15m: Candle[], requestedLeverage: number) {
  const atr14 = computeAtr14(candles15m, 14);
  const lastClose = candles15m.length ? candles15m[candles15m.length - 1].close : 0;
  const reqLev = Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, Math.round(requestedLeverage || MAX_LEVERAGE)));
  if (!atr14 || lastClose <= 0) {
    return { id: "atr_sl_volatility_gate", name: "ATR-to-SL Volatility Gate", passed: true, dataAvailable: false, vote: "NEUTRAL" as GateVote, strength: 0, cappedLeverage: Math.min(reqLev, 3), value: "N/A", reason: "15m ATR(14) unavailable — capped leverage conservatively", metrics: { atrPct: null, cappedLeverage: Math.min(reqLev, 3) } };
  }
  const atrPct = roundTo((atr14 / lastClose) * 100, 3);
  if (atrPct > 1.8) {
    return { id: "atr_sl_volatility_gate", name: "ATR-to-SL Volatility Gate", passed: false, dataAvailable: true, vote: "NEUTRAL" as GateVote, strength: roundTo(Math.min(1, atrPct / 2.7), 3), cappedLeverage: 2, value: `ATR ${atrPct.toFixed(2)}% -> SKIP`, reason: `Extreme 15m ATR (${atrPct.toFixed(2)}% > 2.16%) — skipped to protect -6% Net SL`, metrics: { atrPct, cappedLeverage: 2, action: "SKIP_EXTREME_VOL" } };
  }
  const cappedLeverage = atrPct > 0.9 ? Math.min(reqLev, atrPct <= 1.35 ? 3 : 2) : reqLev;
  return {
    id: "atr_sl_volatility_gate",
    name: "ATR-to-SL Volatility Gate",
    passed: true,
    dataAvailable: true,
    vote: "NEUTRAL" as GateVote,
    strength: roundTo(Math.min(1, atrPct / 1.8), 3),
    cappedLeverage,
    value: `ATR ${atrPct.toFixed(2)}% -> ${cappedLeverage}x`,
    reason: atrPct > 0.9 ? `Elevated 15m ATR (${atrPct.toFixed(2)}%) — capped leverage to ${cappedLeverage}x` : `Healthy 15m ATR (${atrPct.toFixed(2)}%) — ${cappedLeverage}x allowed`,
    metrics: { atrPct, cappedLeverage, action: atrPct > 0.9 ? "CAP_LEVERAGE" : "ALLOW_FULL" },
  };
}

function evaluateBtcMacroRegimeGate(btc15m: Candle[], btc1h: Candle[], direction: Direction, isBtcSymbol: boolean) {
  const closes15 = btc15m.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);
  const closes1h = btc1h.map((c) => c.close).filter((v) => Number.isFinite(v) && v > 0);
  if (closes15.length < 50 && closes1h.length < 50) {
    return { id: "btc_macro_regime_gate", name: "BTC Macro Regime Filter (15m/1H)", passed: isBtcSymbol, dataAvailable: false, vote: "NEUTRAL" as GateVote, strength: 0, value: "N/A", reason: isBtcSymbol ? "BTC self-symbol" : "BTC 15m/1H history insufficient (fail-safe block)", metrics: { dataAvailable: false } };
  }
  const e20_15 = computeEmaSeries(closes15, 20).pop()!;
  const e50_15 = computeEmaSeries(closes15, 50).pop()!;
  const c15 = closes15[closes15.length - 1];
  const t15Bull = closes15.length >= 50 ? c15 >= e20_15 && e20_15 >= e50_15 : null;
  const t15Bear = closes15.length >= 50 ? c15 <= e20_15 && e20_15 <= e50_15 : null;

  const e20_1h = computeEmaSeries(closes1h, 20).pop()!;
  const e50_1h = computeEmaSeries(closes1h, 50).pop()!;
  const c1h = closes1h[closes1h.length - 1];
  const t1hBull = closes1h.length >= 50 ? c1h >= e20_1h && e20_1h >= e50_1h : null;
  const t1hBear = closes1h.length >= 50 ? c1h <= e20_1h && e20_1h <= e50_1h : null;

  const changes: number[] = [];
  for (const bars of [1, 2, 3, 4]) {
    if (closes15.length > bars && closes15[closes15.length - 1 - bars] > 0) {
      changes.push(roundTo(((c15 - closes15[closes15.length - 1 - bars]) / closes15[closes15.length - 1 - bars]) * 100, 3));
    }
  }
  const worstDrop = changes.length ? Math.min(...changes) : null;
  const bestRally = changes.length ? Math.max(...changes) : null;
  const change60m = changes.length >= 4 ? changes[3] : null;

  const blocks: string[] = [];
  if (!isBtcSymbol) {
    if (direction === "LONG") {
      if (t15Bull === false) blocks.push("BTC 15m below EMA20/EMA50");
      if (t1hBull === false) blocks.push("BTC 1H below EMA20/EMA50");
      if (worstDrop !== null && worstDrop < -0.6) blocks.push(`BTC dropped ${worstDrop.toFixed(2)}% (15-60m)`);
    } else {
      if (t15Bear === false) blocks.push("BTC 15m not bearish");
      if (t1hBear === false) blocks.push("BTC 1H not bearish");
      if (bestRally !== null && bestRally > 0.6) blocks.push(`BTC rallied +${bestRally.toFixed(2)}% (15-60m)`);
    }
  }
  const passed = blocks.length === 0;
  const vote: GateVote = t15Bull && t1hBull ? "LONG" : t15Bear && t1hBear ? "SHORT" : "NEUTRAL";
  return {
    id: "btc_macro_regime_gate",
    name: "BTC Macro Regime Filter (15m/1H)",
    passed,
    dataAvailable: true,
    vote,
    strength: passed ? 0.8 : 1.0,
    value: `60m ${change60m !== null ? `${change60m >= 0 ? "+" : ""}${change60m.toFixed(2)}%` : "N/A"} (15m ${t15Bull ? "BULL" : t15Bear ? "BEAR" : "MIX"} / 1H ${t1hBull ? "BULL" : t1hBear ? "BEAR" : "MIX"})`,
    reason: passed ? "BTC 15m & 1H macro regime aligned" : blocks.join(" | "),
    metrics: { change60mPct: change60m, worstDropPct15to60: worstDrop, bestRallyPct15to60: bestRally, trend15mBullish: t15Bull, trend1hBullish: t1hBull },
  };
}

// ============================================================================
// Exchange Data Fetchers (Binance Futures Primary + Bybit V5 / OKX Fallbacks)
// ============================================================================

async function fetchTopFuturesPairs(maxPairs: number): Promise<{ pairs: PairTicker[]; allPrices: Map<string, number> }> {
  const allPrices = new Map<string, number>();
  const [exInfo, tickers24h, premIndex] = await Promise.all([
    fetchJsonTimeout<{ symbols?: Array<Record<string, unknown>> }>("https://fapi.binance.com/fapi/v1/exchangeInfo", 4500),
    fetchJsonTimeout<Array<Record<string, unknown>>>("https://fapi.binance.com/fapi/v1/ticker/24hr", 4500),
    fetchJsonTimeout<Array<Record<string, unknown>>>("https://fapi.binance.com/fapi/v1/premiumIndex", 4000),
  ]);

  if (Array.isArray(tickers24h) && tickers24h.length > 0) {
    const allowed = new Set<string>();
    if (Array.isArray(exInfo?.symbols)) {
      for (const s of exInfo.symbols) {
        if (s?.status === "TRADING" && s?.contractType === "PERPETUAL" && s?.quoteAsset === "USDT" && isValidCryptoUsdtSymbol(String(s.symbol))) {
          allowed.add(String(s.symbol).toUpperCase());
        }
      }
    }
    const fundingMap = new Map<string, number>();
    if (Array.isArray(premIndex)) {
      for (const p of premIndex) {
        const fr = Number(p?.lastFundingRate);
        if (p?.symbol && Number.isFinite(fr)) fundingMap.set(String(p.symbol).toUpperCase(), fr * 100);
      }
    }
    for (const t of tickers24h) {
      const sym = String(t?.symbol || "").toUpperCase();
      const px = Number(t?.lastPrice);
      if (isValidCryptoUsdtSymbol(sym) && Number.isFinite(px) && px > 0) allPrices.set(sym, px);
    }
    const pairs: PairTicker[] = tickers24h
      .filter((t) => {
        const sym = String(t?.symbol || "").toUpperCase();
        if (!isValidCryptoUsdtSymbol(sym)) return false;
        if (allowed.size > 0 && !allowed.has(sym)) return false;
        return Number(t.quoteVolume) >= MIN_PAIR_VOLUME_24H_USD && Number(t.lastPrice) > 0;
      })
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, maxPairs)
      .map((t) => {
        const sym = String(t.symbol).toUpperCase();
        return {
          symbol: sym,
          lastPrice: Number(t.lastPrice),
          quoteVolume: Number(t.quoteVolume),
          priceChangePct: Number(t.priceChangePercent) || 0,
          fundingRatePct: fundingMap.get(sym) ?? null,
          source: "Binance Futures",
        };
      });
    if (pairs.length >= 10) return { pairs, allPrices };
  }

  // Fallback 2: Bybit V5 Linear USDT Perpetuals
  const bybit = await fetchJsonTimeout<{ result?: { list?: Array<Record<string, unknown>> } }>("https://api.bybit.com/v5/market/tickers?category=linear", 5000);
  const bybitList = bybit?.result?.list;
  if (Array.isArray(bybitList) && bybitList.length > 0) {
    for (const t of bybitList) {
      const sym = String(t?.symbol || "").toUpperCase();
      const px = Number(t?.lastPrice);
      if (isValidCryptoUsdtSymbol(sym) && Number.isFinite(px) && px > 0 && !allPrices.has(sym)) allPrices.set(sym, px);
    }
    const pairs: PairTicker[] = bybitList
      .filter((t) => isValidCryptoUsdtSymbol(String(t?.symbol || "")) && Number(t.turnover24h) >= MIN_PAIR_VOLUME_24H_USD && Number(t.lastPrice) > 0)
      .sort((a, b) => Number(b.turnover24h) - Number(a.turnover24h))
      .slice(0, maxPairs)
      .map((t) => {
        const fr = Number(t.fundingRate);
        return {
          symbol: String(t.symbol).toUpperCase(),
          lastPrice: Number(t.lastPrice),
          quoteVolume: Number(t.turnover24h),
          priceChangePct: (Number(t.price24hPcnt) || 0) * 100,
          fundingRatePct: Number.isFinite(fr) ? fr * 100 : null,
          source: "Bybit V5",
        };
      });
    if (pairs.length >= 5) return { pairs, allPrices };
  }

  // Fallback 3: OKX V5 USDT-SWAP Tickers
  const okx = await fetchJsonTimeout<{ data?: Array<Record<string, unknown>> }>("https://www.okx.com/api/v5/market/tickers?instType=SWAP", 5000);
  const okxList = okx?.data;
  if (Array.isArray(okxList)) {
    const pairs = okxList
      .map((t): PairTicker | null => {
        const instId = String(t?.instId || "").toUpperCase();
        if (!instId.endsWith("-USDT-SWAP")) return null;
        const sym = `${instId.replace(/-USDT-SWAP$/, "").replace(/[^A-Z0-9]/g, "")}USDT`;
        if (!isValidCryptoUsdtSymbol(sym)) return null;
        const lastPrice = Number(t.last);
        const quoteVolume = Number(t.volCcy24h) * (Number.isFinite(lastPrice) ? lastPrice : 0);
        if (!Number.isFinite(lastPrice) || lastPrice <= 0) return null;
        if (!allPrices.has(sym)) allPrices.set(sym, lastPrice);
        if (!Number.isFinite(quoteVolume) || quoteVolume < MIN_PAIR_VOLUME_24H_USD) return null;
        return { symbol: sym, lastPrice, quoteVolume, priceChangePct: 0, fundingRatePct: null, source: "OKX SWAP" };
      })
      .filter((x): x is PairTicker => x !== null)
      .sort((a, b) => b.quoteVolume - a.quoteVolume)
      .slice(0, maxPairs);
    return { pairs, allPrices };
  }

  return { pairs: [], allPrices };
}

async function fetchCandles(symbol: string, interval: "15m" | "1h", limit = 240): Promise<Candle[]> {
  const minimumBars = 210;
  const normalize = (rows: Array<unknown[]>, newestFirst = false, takerBuyIndex?: number): Candle[] => {
    const ordered = newestFirst ? rows.slice().reverse() : rows.slice();
    return ordered
      .map((k): Candle => {
        const time = Number(k[0]);
        const open = Number(k[1]);
        const high = Number(k[2]);
        const low = Number(k[3]);
        const close = Number(k[4]);
        const volume = Number(k[5]);
        const takerBuy = takerBuyIndex === undefined ? NaN : Number(k[takerBuyIndex]);
        return {
          time,
          open,
          high,
          low,
          close,
          volume,
          takerBuyBaseAssetVolume: Number.isFinite(takerBuy) && takerBuy >= 0 ? takerBuy : undefined,
        };
      })
      .filter((c) =>
        Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) &&
        Number.isFinite(c.low) && Number.isFinite(c.close) && Number.isFinite(c.volume) &&
        c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0 && c.volume >= 0 &&
        c.high >= Math.max(c.open, c.close, c.low) && c.low <= Math.min(c.open, c.close, c.high)
      )
      .sort((a, b) => a.time - b.time)
      .filter((c, i, all) => i === 0 || c.time !== all[i - 1].time);
  };

  // Binance Futures is primary. Fall through on throttling, transient errors, or short history.
  const fapi = await fetchJsonTimeout<Array<unknown[]>>(
    `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${Math.min(500, Math.max(minimumBars + 1, limit))}`,
    6500,
  );
  if (Array.isArray(fapi)) {
    const candles = normalize(fapi, false, 9);
    if (candles.length >= minimumBars) return candles;
  }

  // Bybit V5 returns newest-first candles; normalize to chronological order.
  const bybitTf = interval === "1h" ? "60" : "15";
  const bybit = await fetchJsonTimeout<{ result?: { list?: Array<unknown[]> } }>(
    `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${bybitTf}&limit=${Math.min(500, Math.max(minimumBars + 1, limit))}`,
    6500,
  );
  const bybitList = bybit?.result?.list;
  if (Array.isArray(bybitList)) {
    const candles = normalize(bybitList, true);
    if (candles.length >= minimumBars) return candles;
  }

  // OKX V5 is the final independent fallback. It also returns newest-first candles.
  const okxBar = interval === "1h" ? "1H" : "15m";
  const okxSymbol = `${symbol.replace(/USDT$/, "")}-USDT-SWAP`;
  const okx = await fetchJsonTimeout<{ data?: Array<unknown[]> }>(
    `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(okxSymbol)}&bar=${okxBar}&limit=${Math.min(300, Math.max(minimumBars + 1, limit))}`,
    6500,
  );
  if (Array.isArray(okx?.data)) {
    const candles = normalize(okx.data, true);
    if (candles.length >= minimumBars) return candles;
  }

  return [];
}

async function fetchSymbolOrderflow(symbol: string, fallbackFundingPct: number | null, futuresPrice: number) {
  const [spotRes, fundingRes, oiRes, bybitOiRes] = await Promise.all([
    fetchJsonTimeout<{ price?: string }>(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`, 3000),
    fetchJsonTimeout<Array<{ fundingRate?: string }>>(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(symbol)}&limit=1`, 3000),
    fetchJsonTimeout<Array<Record<string, unknown>>>(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=15m&limit=4`, 3000),
    fetchJsonTimeout<{ result?: { list?: Array<Record<string, unknown>> } }>(`https://api.bybit.com/v5/market/open-interest?category=linear&symbol=${encodeURIComponent(symbol)}&intervalTime=15min&limit=4`, 3000),
  ]);

  const spotPx = Number(spotRes?.price);
  const spotPrice = Number.isFinite(spotPx) && spotPx > 0 ? spotPx : null;
  let fundingRatePct = fallbackFundingPct;
  if (Array.isArray(fundingRes) && fundingRes[0]?.fundingRate !== undefined) {
    const fr = Number(fundingRes[0].fundingRate);
    if (Number.isFinite(fr)) fundingRatePct = roundTo(fr * 100, 4);
  }

  let oiHistory: OpenInterestPoint[] = [];
  if (Array.isArray(oiRes) && oiRes.length >= 2) {
    oiHistory = oiRes.map((r) => ({ timestamp: Number(r.timestamp), sumOpenInterest: Number(r.sumOpenInterest), sumOpenInterestValue: Number(r.sumOpenInterestValue) }));
  } else if (Array.isArray(bybitOiRes?.result?.list) && bybitOiRes.result.list.length >= 2) {
    oiHistory = bybitOiRes.result.list.slice().reverse().map((r) => ({ timestamp: Number(r.timestamp), sumOpenInterest: Number(r.openInterest) }));
  }

  return { spotPrice, futuresPrice, fundingRatePct, oiHistory };
}

async function sendTelegramIfConfigured(html: string, replyToMessageId?: number): Promise<number | null> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
  if (!token || !chatId) return null;
  try {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    };
    if (typeof replyToMessageId === "number" && Number.isInteger(replyToMessageId) && replyToMessageId > 0) {
      payload.reply_to_message_id = replyToMessageId;
      payload.allow_sending_without_reply = true;
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    return data?.ok && data?.result?.message_id ? Number(data.result.message_id) : null;
  } catch {
    return null;
  }
}

interface SignalAlertRow {
  id: string;
  symbol?: string | null;
  direction?: string | null;
  timeframe?: string | null;
  signal_tier?: string | null;
  recommended_leverage?: number | null;
  entry_price?: number | null;
  tp1?: number | null;
  stop_loss?: number | null;
  formatted_bst_time?: string | null;
  signal_status?: string | null;
  telegram_status?: string | null;
  telegram_message_id?: number | null;
  new_alert_sent?: boolean | null;
  created_at_ms?: number | null;
}

async function claimAndSendNewSignalTelegram(
  supabase: SupabaseClient,
  row: SignalAlertRow,
): Promise<{ sent: boolean; messageId: number | null; reason?: string }> {
  const nowMs = Date.now();
  const minCreatedAtMs = nowMs - MAX_NEW_SIGNAL_ALERT_AGE_MS;
  const createdAtMs = Number(row.created_at_ms || 0);
  if (!row.id) return { sent: false, messageId: null, reason: "MISSING_ID" };
  if (!["PENDING", "FAILED"].includes(String(row.telegram_status || "")) || Boolean(row.new_alert_sent) || Number(row.telegram_message_id) > 0) {
    return { sent: false, messageId: null, reason: "ALREADY_SENT_OR_CLAIMED" };
  }
  const statusUpper = String(row.signal_status || "ACTIVE").toUpperCase();
  if (statusUpper !== "ACTIVE" && statusUpper !== "PENDING") {
    return { sent: false, messageId: null, reason: "SIGNAL_CLOSED" };
  }
  if (!Number.isFinite(createdAtMs) || createdAtMs < minCreatedAtMs) {
    return { sent: false, messageId: null, reason: "OLD_SIGNAL_BLOCKED" };
  }

  // Atomic PENDING -> SENDING lock so overlapping Edge Function runs cannot double-alert.
  const { data: claimed, error: claimErr } = await supabase
    .from("acsb_signals")
    .update({ telegram_status: "SENDING", updated_at: new Date(nowMs).toISOString() })
    .eq("id", row.id)
    .in("telegram_status", ["PENDING", "FAILED"])
    .or("new_alert_sent.is.false,new_alert_sent.is.null")
    .is("telegram_message_id", null)
    .gte("created_at_ms", minCreatedAtMs)
    .in("signal_status", ["ACTIVE", "PENDING"])
    .select("id")
    .maybeSingle();

  if (claimErr || !claimed?.id) {
    return { sent: false, messageId: null, reason: claimErr ? claimErr.message : "CLAIM_LOST" };
  }

  const tier = row.signal_tier === "SNIPER" ? "SNIPER" : "HIGH_PROBABILITY";
  const sym = String(row.symbol || "").toUpperCase();
  const dir = row.direction === "SHORT" ? "SHORT" : "LONG";
  const tf = String(row.timeframe || "15M").toUpperCase();
  const lev = Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, Number(row.recommended_leverage) || MAX_LEVERAGE));
  const entry = Number(row.entry_price) || 0;
  const tp1 = Number(row.tp1) || 0;
  const stopLoss = Number(row.stop_loss) || 0;
  const formatted = row.formatted_bst_time || formatBstDateTime(createdAtMs).formatted;

  const msgId = await sendTelegramIfConfigured(
    `⚡ <b>CLASSIC_SCANNER ${tier}</b>\n<b>${sym}</b> | <b>${dir}</b> (${tf}) · <b>${lev}x CROSS</b>\nSignal ID: <code>${row.id}</code>\nEntry: <code>$${entry}</code>\nTP (+12% Net): <code>$${tp1}</code>\nSL (-6% Net): <code>$${stopLoss}</code>\n<i>${formatted}</i>`,
  );

  if (msgId) {
    const sentPatch = {
      telegram_status: "SENT",
      telegram_message_id: msgId,
      new_alert_sent: true,
      updated_at: new Date().toISOString(),
    };
    await supabase.from("acsb_signals").update(sentPatch).eq("id", row.id);
    try {
      await supabase.from("signals_history").update(sentPatch).eq("id", row.id);
    } catch {
      // Optional mirror
    }
    return { sent: true, messageId: msgId };
  }

  const failedPatch = {
    telegram_status: "FAILED",
    updated_at: new Date().toISOString(),
  };
  await supabase.from("acsb_signals").update(failedPatch).eq("id", row.id).eq("telegram_status", "SENDING");
  try {
    await supabase.from("signals_history").update(failedPatch).eq("id", row.id).eq("telegram_status", "SENDING");
  } catch {
    // Optional mirror
  }

  return { sent: false, messageId: null, reason: "TELEGRAM_SEND_FAILED" };
}

async function dispatchFreshPendingSignals(supabase: SupabaseClient) {
  const minCreatedAtMs = Date.now() - MAX_NEW_SIGNAL_ALERT_AGE_MS;
  const { data: pendingRows } = await supabase
    .from("acsb_signals")
    .select("id, symbol, direction, timeframe, signal_tier, recommended_leverage, entry_price, tp1, stop_loss, formatted_bst_time, signal_status, telegram_status, telegram_message_id, new_alert_sent, created_at_ms")
    .in("telegram_status", ["PENDING", "FAILED"])
    .or("new_alert_sent.is.false,new_alert_sent.is.null")
    .is("telegram_message_id", null)
    .in("signal_status", ["ACTIVE", "PENDING"])
    .gte("created_at_ms", minCreatedAtMs)
    .order("created_at_ms", { ascending: false })
    .limit(10);

  if (!Array.isArray(pendingRows) || pendingRows.length === 0) {
    return { checked: 0, sent: 0 };
  }

  let sent = 0;
  for (const row of pendingRows) {
    const res = await claimAndSendNewSignalTelegram(supabase, row as SignalAlertRow);
    if (res.sent) sent += 1;
  }
  return { checked: pendingRows.length, sent };
}

// ============================================================================
// Active Signal Monitor (+12.0% Net ROI TP / -6.0% Net ROI SL Auto-Close)
// ============================================================================

async function dispatchPendingLifecycleTelegramAlerts(supabase: SupabaseClient) {
  const { data: rows } = await supabase
    .from("acsb_signals")
    .select("id, symbol, direction, recommended_leverage, entry_price, closed_price, created_at_ms, telegram_message_id, signal_status, tp1_alert_sent, sl_alert_sent")
    .in("signal_status", ["TP HIT", "SL HIT"])
    .limit(100);
  if (!Array.isArray(rows) || rows.length === 0) return { checked: 0, sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;
  const nowMs = Date.now();
  for (const row of rows) {
    const isTp = row.signal_status === "TP HIT";
    const alertFlag = isTp ? "tp1_alert_sent" : "sl_alert_sent";
    if (Boolean(row[alertFlag])) continue;
    const createdAtMs = Number(row.created_at_ms) || 0;
    if (!createdAtMs || nowMs - createdAtMs > MAX_CLOSE_ALERT_AGE_MS) continue;

    // Claim exactly once; release the claim when Telegram delivery fails so the next scan can retry.
    const { data: claim } = await supabase
      .from("acsb_signals")
      .update({ [alertFlag]: true, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq(alertFlag, false)
      .eq("signal_status", row.signal_status)
      .select("id")
      .maybeSingle();
    if (!claim?.id) continue;

    const sym = String(row.symbol || "").toUpperCase();
    const direction = row.direction === "SHORT" ? "SHORT" : "LONG";
    const lev = Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, Number(row.recommended_leverage) || MAX_LEVERAGE));
    const entry = Number(row.entry_price) || 0;
    const exit = Number(row.closed_price) || 0;
    const replyToId = Number(row.telegram_message_id) > 0 ? Number(row.telegram_message_id) : undefined;
    const message = isTp
      ? `🎯 <b>+12.0% NET ROI TP HIT</b> | <b>${sym}</b> ${direction} (${lev}x)\\nSignal ID: <code>${row.id}</code>\\nEntry: <code>${entry}</code> → Exit: <code>${exit}</code>\\nNet ROI: <b>+12.00%</b>`
      : `🛑 <b>-6.0% NET SL HIT</b> | <b>${sym}</b> ${direction} (${lev}x)\\nSignal ID: <code>${row.id}</code>\\nEntry: <code>${entry}</code> → Exit: <code>${exit}</code>\\nNet ROI: <b>-6.00%</b>`;
    const messageId = await sendTelegramIfConfigured(message, replyToId);
    if (messageId) {
      sent += 1;
    } else {
      failed += 1;
      await supabase.from("acsb_signals").update({ [alertFlag]: false, updated_at: new Date().toISOString() }).eq("id", row.id).eq(alertFlag, true);
    }
  }
  return { checked: rows.length, sent, failed };
}

async function monitorOpenAcsbSignals(supabase: SupabaseClient, livePriceMap: Map<string, number>) {
  const { data: openRows } = await supabase
    .from("acsb_signals")
    .select("id, symbol, direction, entry_price, recommended_leverage, high_since_signal, low_since_signal, signal_status, created_at_ms, telegram_message_id, tp1_alert_sent, sl_alert_sent, be_alert_sent")
    .in("signal_status", ["ACTIVE", "PENDING"])
    .limit(100);

  if (!Array.isArray(openRows) || openRows.length === 0) {
    const lifecycleTelegram = await dispatchPendingLifecycleTelegramAlerts(supabase);
    return { checked: 0, closed: 0, lifecycleTelegram };
  }

  let closed = 0;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const row of openRows) {
    const sym = String(row.symbol || "").toUpperCase();
    const livePx = livePriceMap.get(sym);
    const entry = Number(row.entry_price);
    if (!livePx || livePx <= 0 || !Number.isFinite(entry) || entry <= 0) continue;

    const lev = Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, Number(row.recommended_leverage) || MAX_LEVERAGE));
    const isLong = row.direction !== "SHORT";
    const feeOnMarginPct = ROUND_TRIP_FEE_PCT * lev;
    const rawSpotPct = ((isLong ? livePx - entry : entry - livePx) / entry) * 100;
    const netRoiPct = roundTo(rawSpotPct * lev - feeOnMarginPct, 2);
    const highSince = Math.max(Number(row.high_since_signal) || livePx, livePx);
    const lowSince = Math.min(Number(row.low_since_signal) || livePx, livePx);
    const createdAtMs = Number(row.created_at_ms) || 0;
    const isRecentClose = createdAtMs > 0 && nowMs - createdAtMs <= MAX_CLOSE_ALERT_AGE_MS;
    const replyToId = Number(row.telegram_message_id) > 0 ? Number(row.telegram_message_id) : undefined;

    // Entry-zone confirmation: ±0.10% around the published EP, evaluated only from live exchange prices.
    // be_alert_sent is reused as the one-time EP notification latch because BE alerts are disabled.
    const epZonePct = 0.10;
    const epTouched = Math.abs((livePx - entry) / entry) * 100 <= epZonePct;
    if (epTouched && !row.be_alert_sent && isRecentClose) {
      const { data: epClaim } = await supabase
        .from("acsb_signals")
        .update({ be_alert_sent: true, updated_at: nowIso })
        .eq("id", row.id)
        .eq("be_alert_sent", false)
        .in("signal_status", ["ACTIVE", "PENDING"])
        .select("id")
        .maybeSingle();
      if (epClaim?.id) {
        const epMessageId = await sendTelegramIfConfigured(
          `🎯 <b>ENTRY / EP HIT</b> | <b>${sym}</b> ${row.direction} (${lev}x)\\nSignal ID: <code>${row.id}</code>\\nEntry: <code>$${entry}</code>\\nLive Price: <code>$${livePx}</code>\\nEntry Zone: <code>±${epZonePct.toFixed(2)}%</code>`,
          replyToId,
        );
        if (!epMessageId) {
          await supabase.from("acsb_signals").update({ be_alert_sent: false, updated_at: nowIso }).eq("id", row.id).eq("be_alert_sent", true);
        }
      }
    }

    if (netRoiPct >= TP_NET_TARGET_PCT) {
      const tpMovePct = (TP_NET_TARGET_PCT + feeOnMarginPct) / lev;
      const closedPrice = roundPrice(isLong ? entry * (1 + tpMovePct / 100) : Math.max(1e-8, entry * (1 - tpMovePct / 100)));
      const { data: claimedClose, error } = await supabase
        .from("acsb_signals")
        .update({
          status: "WIN_10",
          signal_status: "TP HIT",
          roi_10_hit: true,
          roi_10_hit_at: nowMs,
          tp1_hit: true,
          tp1_hit_at: nowMs,
          tp1_alert_sent: false,
          close_reason: "NET_TP_10",
          closed_price: closedPrice,
          closed_at: nowMs,
          final_roi_pct: TP_NET_TARGET_PCT,
          roi_pct: TP_NET_TARGET_PCT,
          net_roi_pct: TP_NET_TARGET_PCT,
          live_price: livePx,
          high_since_signal: highSince,
          low_since_signal: lowSince,
          sl_trailed_to_breakeven: false,
          sl_basis_label: "Auto-Closed @ +12.0% Net ROI",
          updated_at: nowIso,
        })
        .eq("id", row.id)
        .in("signal_status", ["ACTIVE", "PENDING"])
        .select("id")
        .maybeSingle();
      if (!error && claimedClose?.id) {
        closed += 1;

      }
    } else if (netRoiPct <= SL_NET_TARGET_PCT) {
      const slMovePct = Math.max(0.1, (Math.abs(SL_NET_TARGET_PCT) - feeOnMarginPct) / lev);
      const closedPrice = roundPrice(isLong ? Math.max(1e-8, entry * (1 - slMovePct / 100)) : entry * (1 + slMovePct / 100));
      const { data: claimedClose, error } = await supabase
        .from("acsb_signals")
        .update({
          status: "LOSS_5",
          signal_status: "SL HIT",
          sl_hit_at: nowMs,
          sl_hit_price: closedPrice,
          sl_alert_sent: false,
          close_reason: "NET_SL_5",
          closed_price: closedPrice,
          closed_at: nowMs,
          final_roi_pct: SL_NET_TARGET_PCT,
          roi_pct: SL_NET_TARGET_PCT,
          net_roi_pct: SL_NET_TARGET_PCT,
          live_price: livePx,
          high_since_signal: highSince,
          low_since_signal: lowSince,
          sl_trailed_to_breakeven: false,
          sl_basis_label: "Auto-Closed @ -6.0% Net SL",
          updated_at: nowIso,
        })
        .eq("id", row.id)
        .in("signal_status", ["ACTIVE", "PENDING"])
        .select("id")
        .maybeSingle();
      if (!error && claimedClose?.id) {
        closed += 1;

      }
    } else {
      await supabase
        .from("acsb_signals")
        .update({ live_price: livePx, high_since_signal: highSince, low_since_signal: lowSince, roi_pct: netRoiPct, net_roi_pct: netRoiPct, updated_at: nowIso })
        .eq("id", row.id)
        .in("signal_status", ["ACTIVE", "PENDING"]);
    }
  }
  const lifecycleTelegram = await dispatchPendingLifecycleTelegramAlerts(supabase);
  return { checked: openRows.length, closed, lifecycleTelegram };
}

// Lifecycle retry + live scanner deployment verification.
// ============================================================================
// HTTP Entry Point (Deno.serve)
// ============================================================================

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
      },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ ok: false, error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  let maxPairs = 215;
  let monitorOnly = false;
  let webhookRecord: SignalAlertRow | null = null;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (typeof body?.maxPairs === "number" && body.maxPairs >= 5 && body.maxPairs <= 300) maxPairs = Math.round(body.maxPairs);
      monitorOnly = Boolean(body?.monitorOnly);
      if (body?.type === "INSERT" && body?.record && typeof body.record === "object") {
        webhookRecord = body.record as SignalAlertRow;
      }
    } catch {
      // Empty body (cron invocation) uses defaults
    }
  }

  const startedAt = Date.now();
  if (webhookRecord) {
    const webhookRes = await claimAndSendNewSignalTelegram(supabase, webhookRecord);
    return new Response(
      JSON.stringify({ ok: true, source: "CLASSIC_SCANNER", mode: "WEBHOOK", ...webhookRes, durationMs: Date.now() - startedAt }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  const pendingDispatchStats = await dispatchFreshPendingSignals(supabase);
  const { pairs, allPrices } = await fetchTopFuturesPairs(maxPairs);
  const monitorStats = await monitorOpenAcsbSignals(supabase, allPrices);

  if (monitorOnly || pairs.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, source: "CLASSIC_SCANNER", pairsFetched: pairs.length, pendingDispatchStats, monitorStats, signalsSaved: 0, durationMs: Date.now() - startedAt }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  // Recent 4-hour symbol cooldown & active trade exclusion
  const cooldownCutoffMs = Date.now() - DUPLICATE_SYMBOL_WINDOW_MS;
  const { data: recentRows } = await supabase
    .from("acsb_signals")
    .select("symbol, signal_status, created_at_ms")
    .or(`signal_status.in.(ACTIVE,PENDING),created_at_ms.gte.${cooldownCutoffMs}`);

  const blockedSymbols = new Set<string>(
    (recentRows || []).map((r: { symbol?: string }) => String(r.symbol || "").toUpperCase()).filter(Boolean),
  );

  // Fetch BTC macro reference once per cycle
  const [btc15m, btc1h] = await Promise.all([fetchCandles("BTCUSDT", "15m", 220), fetchCandles("BTCUSDT", "1h", 220)]);
  const btcLongGate = evaluateBtcMacroRegimeGate(btc15m, btc1h, "LONG", false);
  const btcShortGate = evaluateBtcMacroRegimeGate(btc15m, btc1h, "SHORT", false);

  const pairSources = pairs.reduce((counts, pair) => {
    counts[pair.source] = (counts[pair.source] || 0) + 1;
    return counts;
  }, {} as Record<string, number>);

  const diagnostics = {
    pairsFetched: pairs.length,
    pairSources,
    btc15mBars: btc15m.length,
    btc1hBars: btc1h.length,
    btcMacroLongPassed: btcLongGate.passed,
    btcMacroShortPassed: btcShortGate.passed,
    pairsEvaluated: 0,
    blockedCooldownOrActive: 0,
    blockedInsufficientCandles: 0,
    blockedEntryQuality: 0,
    entryQualityFailureCounts: { macroTrend: 0, supertrend: 0, overextended: 0, candleConfirm: 0, rsi: 0, choppy: 0, volume: 0, adx: 0 },
    shadowEntryCandidates: 0,
    shadowSafetyPassed: 0,
    blockedHtf: 0,
    blockedBtcMacro: 0,
    blockedPriceDrift: 0,
    blockedCvd: 0,
    blockedBasis: 0,
    blockedFundingOi: 0,
    blockedAtrVol: 0,
    signalsQualified: 0,
    signalsSaved: 0,
    signalsDuplicate: 0,
    signalsSaveFailed: 0,
  };

  const savedSignals: Array<Record<string, unknown>> = [];
  const BATCH_SIZE = 6;

  for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
    const chunk = pairs.slice(i, i + BATCH_SIZE);
    await Promise.all(
      chunk.map(async (pair) => {
        if (blockedSymbols.has(pair.symbol)) {
          diagnostics.blockedCooldownOrActive += 1;
          return;
        }
        const [c15, c1h] = await Promise.all([
          pair.symbol === "BTCUSDT" ? Promise.resolve(btc15m) : fetchCandles(pair.symbol, "15m", 230),
          pair.symbol === "BTCUSDT" ? Promise.resolve(btc1h) : fetchCandles(pair.symbol, "1h", 230),
        ]);
        const eval15 = evaluateCoreStructure(c15);
        const eval1h = evaluateCoreStructure(c1h);
        if (!eval15 && !eval1h) {
          diagnostics.blockedInsufficientCandles += 1;
          return;
        }
        diagnostics.pairsEvaluated += 1;

        const candidates = [
          eval15 ? { tf: "15M" as const, primary: eval15, htf: eval1h, candles: c15 } : null,
          eval1h ? { tf: "1H" as const, primary: eval1h, htf: null, candles: c1h } : null,
        ].filter((x): x is NonNullable<typeof x> => x !== null);

        for (const cand of candidates) {
          const p = cand.primary;
          const shadowEntryPassed = p.coreQualityScore >= 6 && p.qualityChecks.macroTrendOk && p.qualityChecks.supertrendAligned && p.qualityChecks.notOverextended;
          if (!p.entryQualityPassed) {
            diagnostics.blockedEntryQuality += 1;
            if (!p.qualityChecks.macroTrendOk) diagnostics.entryQualityFailureCounts.macroTrend += 1;
            if (!p.qualityChecks.supertrendAligned) diagnostics.entryQualityFailureCounts.supertrend += 1;
            if (!p.qualityChecks.notOverextended) diagnostics.entryQualityFailureCounts.overextended += 1;
            if (!p.qualityChecks.candleConfirmed) diagnostics.entryQualityFailureCounts.candleConfirm += 1;
            if (!p.qualityChecks.rsiHealthy) diagnostics.entryQualityFailureCounts.rsi += 1;
            if (!p.qualityChecks.notChoppy) diagnostics.entryQualityFailureCounts.choppy += 1;
            if (!p.qualityChecks.volumeConfirmed) diagnostics.entryQualityFailureCounts.volume += 1;
            if (!p.qualityChecks.adxInRange) diagnostics.entryQualityFailureCounts.adx += 1;
            if (!shadowEntryPassed) continue;
            diagnostics.shadowEntryCandidates += 1;
          }

          const htfOk = cand.tf === "15M" ? Boolean(cand.htf && cand.htf.direction === p.direction && cand.htf.htfTrendAligned) : p.htfTrendAligned;
          if (!htfOk) { diagnostics.blockedHtf += 1; continue; }

          const btcGate = pair.symbol === "BTCUSDT"
            ? evaluateBtcMacroRegimeGate(btc15m, btc1h, p.direction, true)
            : p.direction === "LONG" ? btcLongGate : btcShortGate;
          if (!btcGate.passed) { diagnostics.blockedBtcMacro += 1; continue; }

          const entryPrice = pair.lastPrice > 0 ? pair.lastPrice : p.closePrice;
          if (Math.abs(entryPrice - p.closePrice) / Math.max(1e-9, p.closePrice) > MAX_PRICE_DRIFT_RATIO) {
            diagnostics.blockedPriceDrift += 1;
            continue;
          }

          const cvdGate = evaluateTakerCvdGate(c15.length >= 5 ? c15 : cand.candles, p.direction);
          if (!cvdGate.passed) { diagnostics.blockedCvd += 1; continue; }

          const flow = await fetchSymbolOrderflow(pair.symbol, pair.fundingRatePct, entryPrice);
          const basisGate = evaluateSpotPerpBasisGate(flow.spotPrice, flow.futuresPrice, p.direction);
          if (!basisGate.passed) { diagnostics.blockedBasis += 1; continue; }

          const fundingOiGate = evaluateFundingOiGate(flow.fundingRatePct, flow.oiHistory, p.direction);
          if (!fundingOiGate.passed) { diagnostics.blockedFundingOi += 1; continue; }

          const atrGate = evaluateAtrVolatilityGate(c15.length >= 15 ? c15 : cand.candles, MAX_LEVERAGE);
          if (!atrGate.passed) { diagnostics.blockedAtrVol += 1; continue; }

          if (!p.entryQualityPassed) {
            diagnostics.shadowSafetyPassed += 1;
            continue; // Shadow calibration only: never save or dispatch relaxed candidates.
          }

          diagnostics.signalsQualified += 1;
          const lev = Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, atrGate.cappedLeverage));
          const isLong = p.direction === "LONG";
          const feeOnMarginPct = ROUND_TRIP_FEE_PCT * lev;
          const tpMovePct = (TP_NET_TARGET_PCT + feeOnMarginPct) / lev;
          const slMovePct = Math.max(0.1, (Math.abs(SL_NET_TARGET_PCT) - feeOnMarginPct) / lev);

          const roundedEntry = roundPrice(entryPrice);
          const tp1 = roundPrice(isLong ? roundedEntry * (1 + tpMovePct / 100) : Math.max(1e-8, roundedEntry * (1 - tpMovePct / 100)));
          const stopLoss = roundPrice(isLong ? Math.max(1e-8, roundedEntry * (1 - slMovePct / 100)) : roundedEntry * (1 + slMovePct / 100));

          const nowMs = Date.now();
          const bucket60m = Math.floor(nowMs / (60 * 60 * 1000));
          const id = `sig_${pair.symbol}_${cand.tf}_${p.direction}_${bucket60m}`;
          const { dateKey, formatted } = formatBstDateTime(nowMs);
          const tier = p.confidence >= 82 && p.volumeRatio >= 1.25 ? "SNIPER" : "HIGH_PROBABILITY";

          const rowPayload = {
            id,
            symbol: pair.symbol,
            direction: p.direction,
            timeframe: cand.tf,
            exchange: pair.source,
            regime: tier === "SNIPER" ? "BREAKOUT" : "TRENDING",
            confidence: p.confidence,
            score: p.confidence,
            data_quality_count: 5,
            entry_price: roundedEntry,
            recommended_leverage: lev,
            margin_mode: "CROSS",
            stop_loss: stopLoss,
            original_stop_loss: stopLoss,
            sl_basis_label: `Net -6.0% SL (${slMovePct.toFixed(2)}% move @ ${lev}x)`,
            tp1,
            tp2: tp1,
            tp3: tp1,
            sl_distance_pct: Number(slMovePct.toFixed(2)),
            sl_roi_pct: 6.0,
            tp1_roi_pct: 12.0,
            risk_reward_ratio: "1:2.00",
            signal_tier: tier,
            signal_status: "ACTIVE",
            status: "PENDING",
            telegram_status: "PENDING",
            sl_trailed_to_breakeven: false,
            live_price: roundedEntry,
            high_since_signal: roundedEntry,
            low_since_signal: roundedEntry,
            rsi14: p.rsi14,
            adx14: p.adx14,
            ema20_stretch_pct: p.ema20StretchPct,
            volume_ratio: p.volumeRatio,
            htf_bias: cand.htf?.direction || p.direction,
            smc_reason: `CLASSIC_SCANNER (${cand.tf} · RSI ${p.rsi14} · ADX ${p.adx14} · Vol ${p.volumeRatio}x · ${cvdGate.value} · Basis ${basisGate.value} · ATR ${atrGate.value})`,
            indicators_snapshot: {
              cvd_taker_delta: cvdGate,
              real_spot_perp_basis: basisGate,
              funding_oi_delta: fundingOiGate,
              atr_sl_volatility_gate: atrGate,
              btc_macro_regime_gate: btcGate,
            },
            formatted_bst_time: formatted,
            date_key: dateKey,
            source: "CLASSIC_SCANNER",
            owner_id: "classic_scanner_bot",
            shared_feed: true,
            created_at_ms: nowMs,
            updated_at: new Date(nowMs).toISOString(),
          };

          const { data: insertedRow, error: insertErr } = await supabase
            .from("acsb_signals")
            .upsert(rowPayload, { onConflict: "id", ignoreDuplicates: true })
            .select("id, symbol, direction, timeframe, signal_tier, recommended_leverage, entry_price, tp1, stop_loss, formatted_bst_time, signal_status, telegram_status, telegram_message_id, new_alert_sent, created_at_ms")
            .maybeSingle();

          if (insertErr) {
            diagnostics.signalsSaveFailed += 1;
          } else if (!insertedRow?.id) {
            diagnostics.signalsDuplicate += 1;
          } else {
            blockedSymbols.add(pair.symbol);
            diagnostics.signalsSaved += 1;
            savedSignals.push({ id, symbol: pair.symbol, direction: p.direction, timeframe: cand.tf, leverage: lev, entry: roundedEntry, tp1, stopLoss });

            try {
              await supabase.from("signals_history").upsert(rowPayload, { onConflict: "id", ignoreDuplicates: true });
            } catch {
              // Optional mirror: ignore if signals_history is absent or lacks extended columns
            }

            await claimAndSendNewSignalTelegram(supabase, insertedRow as SignalAlertRow);
          }
          break; // one timeframe per symbol
        }
      }),
    );
  }

  return new Response(
    JSON.stringify({ ok: true, source: "CLASSIC_SCANNER", pendingDispatchStats, monitorStats, diagnostics, savedSignals, durationMs: Date.now() - startedAt }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
});
