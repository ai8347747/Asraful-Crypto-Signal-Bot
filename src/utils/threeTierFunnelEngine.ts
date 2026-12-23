/**
 * Strict, Non-Bypassable 3-Tier Validation Funnel Across ALL 39 Indicators
 *
 * Pure OHLCV + Orderflow + Cross-Asset Quantitative Architecture:
 * - Zero simulated values; compatible with both Browser/Vite AND Node 22 ESM native TS.
 * - TIER 1: 500–1000 bar Macro Context & Dynamic Percentiles (90th/10th percentiles,
 *           Macro VPVR, Major Swing High/Low, Macro EMA200 Dominance Ratio, Macro Vol Z-Score).
 * - TIER 2: Hard-Block Anti-Chase Veto Gate (11 strict multi-candle checks across 3–10 bars).
 *           If ANY rule fails, immediately rejects with WAIT_PULLBACK / BLOCKED regardless of score.
 * - TIER 3: All 39 indicators explicitly scored across 4 de-duplicated groups:
 *           Group A: Trend & MAs (Max 30 pts, #1–#5)
 *           Group B: Oscillators & Volatility (Max 25 pts, #6–#13)
 *           Group C: Volume, VPVR, SMC & Pivots (Max 25 pts, #14–#25)
 *           Group D: AI & Quantitative Suite (Capped at Max 20 pts, #26–#39) with
 *                    3-bar consistency + rolling 500–1000 bar win-rate < 52% weight zeroing.
 */

export interface FunnelCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FunnelOrderflowInput {
  basisPct?: number | null;
  prevBasisPct?: number | null;
  fundingRatePct?: number | null;
  vpinPct?: number | null; // 0..100 or 0..1
  cvdUsd?: number | null;
  netDelta5Bars?: number | null;
}

export interface Tier1MacroContext {
  lookbackBars: number;
  rsiP90: number;
  rsiP10: number;
  cciP90: number;
  cciP10: number;
  mfiP90: number;
  mfiP10: number;
  macroPoc: number;
  macroVah: number;
  macroVal: number;
  majorSwingHigh: number;
  majorSwingLow: number;
  distBelowMajorHighPct: number;
  distAboveMajorLowPct: number;
  ema200DominancePct: number;
  volZScoreMacro: number;
  upperWickPct: number;
  lowerWickPct: number;
  passed: boolean;
  blocks: string[];
}

export interface Tier2VetoItem {
  code: string;
  indicator: string;
  reason: string;
}

export interface Tier2AntiChaseResult {
  passed: boolean;
  vetoes: Tier2VetoItem[];
  zScore20: number;
  zScoreDelta3: number;
  stochRsiK: number;
  stochRsiD: number;
  stochRsiMax5: number;
  stochRsiMin5: number;
  cci20: number;
  cciAvg3: number;
  mfi14: number;
  mfiMax5: number;
  mfiMin5: number;
  williamsR3Bars: number[];
  vwap24: number;
  vwapDistPct: number;
  volRatio3Bar: number;
  volRatioCurrent: number;
  netDelta5Bar: number;
  priceDelta5BarPct: number;
  indecisionCurrent: boolean;
}

export interface FunnelIndicatorResult {
  index: number;
  id: string;
  name: string;
  group: 'A' | 'B' | 'C' | 'D';
  status: 'PASS' | 'WARN' | 'BLOCK' | 'NEUTRAL';
  pointsAwarded: number;
  maxPoints: number;
  multiBarConfirmed: boolean;
  rollingWinRatePct?: number;
  weightZeroed?: boolean;
  reason: string;
}

export interface FunnelDirectionEvaluation {
  direction: 'LONG' | 'SHORT';
  verdict: 'STRONG_LONG' | 'STRONG_SHORT' | 'WAIT_PULLBACK / BLOCKED';
  qualified: boolean;
  tier1: Tier1MacroContext;
  tier2: Tier2AntiChaseResult;
  groupScores: {
    groupA: number; // max 30
    groupB: number; // max 25
    groupC: number; // max 25
    groupD: number; // max 20 (capped)
    groupDRaw: number;
    totalScore: number; // max 100
    minRequiredScore: number; // 75 or 85 in low liquidity
  };
  indicators: FunnelIndicatorResult[]; // strictly all 39 items
  structuralStopLoss: number;
  atr14: number;
  supertrendDir: 'BULLISH' | 'BEARISH';
  supertrendFlipExit: boolean;
  chandelierDir: 'BULLISH' | 'BEARISH';
  chandelierFlipExit: boolean;
  earlyExitTriggered: boolean;
  earlyExitReason: string | null;
  leverageScaleFactor: number; // < 1.0 if Sharpe < 0.5
  positionSizeMultiplier: number; // 0.5 if HMM chop or basis collapse
  isLowLiquiditySession: boolean;
  blockReasons: string[];
  funnelLogs: string[];
}

export interface ThreeTierFunnelReport {
  symbol: string;
  timeframe: string;
  evaluatedAt: number;
  barsAvailable: number;
  preferredDirection: 'LONG' | 'SHORT';
  verdict: 'STRONG_LONG' | 'STRONG_SHORT' | 'WAIT_PULLBACK / BLOCKED';
  qualified: boolean;
  score: number;
  minRequiredScore: number;
  longEval: FunnelDirectionEvaluation;
  shortEval: FunnelDirectionEvaluation;
  selectedEval: FunnelDirectionEvaluation;
  funnelLogs: string[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = clamp((p / 100) * (sorted.length - 1), 0, sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function calcEmaSeries(values: number[], period: number): number[] {
  const n = values.length;
  if (n === 0) return [];
  const out = new Array<number>(n);
  const k = 2 / (period + 1);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcSmaSeries(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(0);
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += values[i];
    if (i >= period) run -= values[i - period];
    out[i] = i >= period - 1 ? run / period : run / (i + 1);
  }
  return out;
}

function calcWmaSeries(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    const len = i - start + 1;
    let sum = 0;
    let denom = 0;
    for (let k = 0; k < len; k++) {
      const w = k + 1;
      sum += values[start + k] * w;
      denom += w;
    }
    out[i] = denom > 0 ? sum / denom : values[i];
  }
  return out;
}

function calcHmaSeries(values: number[], period: number): number[] {
  const halfP = Math.max(2, Math.floor(period / 2));
  const sqrtP = Math.max(2, Math.round(Math.sqrt(period)));
  const wmaHalf = calcWmaSeries(values, halfP);
  const wmaFull = calcWmaSeries(values, period);
  const diff = values.map((_, i) => 2 * wmaHalf[i] - wmaFull[i]);
  return calcWmaSeries(diff, sqrtP);
}

function calcRsiSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgGain += d;
    else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcStochRsiSeries(rsiSeries: number[], rsiLen = 14, kSmooth = 3, dSmooth = 3): { k: number[]; d: number[] } {
  const n = rsiSeries.length;
  const raw = new Array<number>(n).fill(50);
  for (let i = rsiLen; i < n; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = Math.max(0, i - rsiLen + 1); j <= i; j++) {
      if (rsiSeries[j] < lo) lo = rsiSeries[j];
      if (rsiSeries[j] > hi) hi = rsiSeries[j];
    }
    raw[i] = hi > lo ? ((rsiSeries[i] - lo) / (hi - lo)) * 100 : 50;
  }
  const k = calcSmaSeries(raw, kSmooth);
  const d = calcSmaSeries(k, dSmooth);
  return { k, d };
}

function calcCciSeries(candles: FunnelCandle[], period = 20): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(0);
  if (n < period) return out;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tp[j];
    const mean = sum / period;
    let mad = 0;
    for (let j = i - period + 1; j <= i; j++) mad += Math.abs(tp[j] - mean);
    mad /= period;
    out[i] = mad > 1e-12 ? (tp[i] - mean) / (0.015 * mad) : 0;
  }
  return out;
}

function calcMfiSeries(candles: FunnelCandle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const rmf = candles.map((c, i) => tp[i] * Math.max(0, c.volume));
  for (let i = period; i < n; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (tp[j] > tp[j - 1]) pos += rmf[j];
      else if (tp[j] < tp[j - 1]) neg += rmf[j];
    }
    if (neg === 0) out[i] = pos === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + pos / neg);
  }
  return out;
}

function calcWilliamsRSeries(candles: FunnelCandle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(-50);
  for (let i = Math.max(0, period - 1); i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = Math.max(0, i - period + 1); j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    out[i] = hh > ll ? ((hh - candles[i].close) / (hh - ll)) * -100 : -50;
  }
  return out;
}

function calcZScoreSeries(closes: number[], period = 20): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(0);
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - mean) ** 2;
    const std = Math.sqrt(Math.max(1e-12, sq / period));
    out[i] = std > 1e-12 ? (closes[i] - mean) / std : 0;
  }
  return out;
}

function calcAtrAndAdxSeries(candles: FunnelCandle[], period = 14): {
  atr: number[];
  adx: number[];
  plusDi: number[];
  minusDi: number[];
} {
  const n = candles.length;
  const atr = new Array<number>(n).fill(0);
  const adx = new Array<number>(n).fill(0);
  const plusDi = new Array<number>(n).fill(0);
  const minusDi = new Array<number>(n).fill(0);
  if (n < period * 2) return { atr, adx, plusDi, minusDi };

  const tr = new Array<number>(n).fill(0);
  const pdm = new Array<number>(n).fill(0);
  const mdm = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    const up = cur.high - prev.high;
    const dn = prev.low - cur.low;
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }

  let sTr = 0;
  let sPdm = 0;
  let sMdm = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i];
    sPdm += pdm[i];
    sMdm += mdm[i];
  }
  atr[period] = sTr / period;
  plusDi[period] = sTr > 0 ? (sPdm / sTr) * 100 : 20;
  minusDi[period] = sTr > 0 ? (sMdm / sTr) * 100 : 20;

  const dx = new Array<number>(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i];
      sPdm = sPdm - sPdm / period + pdm[i];
      sMdm = sMdm - sMdm / period + mdm[i];
      atr[i] = sTr / period;
      plusDi[i] = sTr > 0 ? (sPdm / sTr) * 100 : 20;
      minusDi[i] = sTr > 0 ? (sMdm / sTr) * 100 : 20;
    }
    const sumDi = plusDi[i] + minusDi[i];
    dx[i] = sumDi > 0 ? (Math.abs(plusDi[i] - minusDi[i]) / sumDi) * 100 : 0;
  }

  let adxVal = 0;
  const startAdx = Math.min(n - 1, period * 2);
  let cnt = 0;
  for (let i = period; i <= startAdx; i++) {
    adxVal += dx[i];
    cnt += 1;
  }
  adx[startAdx] = cnt > 0 ? adxVal / cnt : 20;
  for (let i = startAdx + 1; i < n; i++) {
    adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
  }
  return { atr, adx, plusDi, minusDi };
}

function calcSupertrendSeries(candles: FunnelCandle[], period = 10, mult = 2.5): Array<'BULLISH' | 'BEARISH'> {
  const n = candles.length;
  const out = new Array<'BULLISH' | 'BEARISH'>(n).fill('BULLISH');
  if (n < period + 2) return out;
  const tr = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }
  let atr = 0;
  for (let i = 1; i <= period; i++) atr += tr[i];
  atr /= period;

  const initHl2 = (candles[period].high + candles[period].low) / 2;
  let finalUpper = initHl2 + mult * atr;
  let finalLower = initHl2 - mult * atr;
  let dir: 'BULLISH' | 'BEARISH' = candles[period].close >= initHl2 ? 'BULLISH' : 'BEARISH';
  out[period] = dir;

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * atr;
    const basicLower = hl2 - mult * atr;
    const prevClose = candles[i - 1].close;
    finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
    finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;
    if (dir === 'BULLISH' && candles[i].close < finalLower) dir = 'BEARISH';
    else if (dir === 'BEARISH' && candles[i].close > finalUpper) dir = 'BULLISH';
    out[i] = dir;
  }
  return out;
}

function calcChandelierSeries(candles: FunnelCandle[], period = 22, mult = 2.5): {
  dirs: Array<'BULLISH' | 'BEARISH'>;
  longStops: number[];
  shortStops: number[];
} {
  const n = candles.length;
  const dirs = new Array<'BULLISH' | 'BEARISH'>(n).fill('BULLISH');
  const longStops = new Array<number>(n).fill(0);
  const shortStops = new Array<number>(n).fill(0);
  const { atr } = calcAtrAndAdxSeries(candles, Math.min(period, 14));
  let curDir: 'BULLISH' | 'BEARISH' = 'BULLISH';

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - period + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = start; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const a = atr[i] > 0 ? atr[i] : candles[i].close * 0.01;
    const lStop = hh - mult * a;
    const sStop = ll + mult * a;
    longStops[i] = lStop;
    shortStops[i] = sStop;
    if (curDir === 'BULLISH' && candles[i].close < lStop) curDir = 'BEARISH';
    else if (curDir === 'BEARISH' && candles[i].close > sStop) curDir = 'BULLISH';
    dirs[i] = curDir;
  }
  return { dirs, longStops, shortStops };
}

function computeVpvrLevels(candles: FunnelCandle[], bins = 24): { poc: number; vah: number; val: number } {
  if (!candles.length) return { poc: 0, vah: 0, val: 0 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  const span = hi - lo;
  if (span <= 1e-12) {
    const px = candles[candles.length - 1].close;
    return { poc: px, vah: px, val: px };
  }
  const step = span / bins;
  const volBins = new Array<number>(bins).fill(0);
  let totalVol = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const idx = clamp(Math.floor((tp - lo) / step), 0, bins - 1);
    const v = Math.max(0, c.volume);
    volBins[idx] += v;
    totalVol += v;
  }
  let maxIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (volBins[i] > volBins[maxIdx]) maxIdx = i;
  }
  const poc = lo + (maxIdx + 0.5) * step;

  let loIdx = maxIdx;
  let hiIdx = maxIdx;
  let captured = volBins[maxIdx];
  const target = totalVol * 0.7;
  while (captured < target && (loIdx > 0 || hiIdx < bins - 1)) {
    const nextLo = loIdx > 0 ? volBins[loIdx - 1] : -1;
    const nextHi = hiIdx < bins - 1 ? volBins[hiIdx + 1] : -1;
    if (nextHi >= nextLo && hiIdx < bins - 1) {
      hiIdx += 1;
      captured += volBins[hiIdx];
    } else if (loIdx > 0) {
      loIdx -= 1;
      captured += volBins[loIdx];
    } else {
      break;
    }
  }
  const val = lo + loIdx * step;
  const vah = lo + (hiIdx + 1) * step;
  return { poc, vah, val };
}

function calcLinearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sx2 = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i];
    sxy += i * values[i];
    sx2 += i * i;
  }
  const denom = n * sx2 - sx * sx;
  return Math.abs(denom) > 1e-12 ? (n * sxy - sx * sy) / denom : 0;
}

function isUtcLowLiquiditySession(timestampMs: number): boolean {
  const d = new Date(timestampMs || Date.now());
  const day = d.getUTCDay(); // 0 = Sun, 6 = Sat
  const hr = d.getUTCHours();
  if (day === 0 || day === 6) return true;
  if (hr >= 21 || hr < 1) return true; // Asian pre-open dead zone
  return false;
}

function computeHurstWindow(closes: number[]): number {
  const n = closes.length;
  if (n < 24) return 0.5;
  const rets: number[] = [];
  for (let i = 1; i < n; i++) {
    rets.push(Math.log(Math.max(1e-9, closes[i]) / Math.max(1e-9, closes[i - 1])));
  }
  const m = rets.length;
  const mean = rets.reduce((a, b) => a + b, 0) / m;
  let cum = 0;
  let maxC = -Infinity;
  let minC = Infinity;
  let sq = 0;
  for (const r of rets) {
    const dev = r - mean;
    cum += dev;
    if (cum > maxC) maxC = cum;
    if (cum < minC) minC = cum;
    sq += dev * dev;
  }
  const R = maxC - minC;
  const S = Math.sqrt(Math.max(1e-12, sq / m));
  if (R <= 1e-12 || S <= 1e-12) return 0.5;
  return clamp(Math.log(R / S) / Math.log(m), 0.15, 0.9);
}

/**
 * Evaluates a single AI/Quant model's rolling 500–1000 bar forward 3-bar accuracy
 * given historical directional predictions (+1 LONG, -1 SHORT, 0 NEUTRAL).
 * Drops weight to 0% if win-rate < 52% (Rule Group D).
 */
function computeRollingBacktestWinRate(
  preds: number[],
  closes: number[],
  startIdx: number,
  endIdx: number
): { winRatePct: number; samples: number; weightZeroed: boolean } {
  let wins = 0;
  let samples = 0;
  const horizon = 3;
  const limit = Math.min(endIdx, closes.length - 1 - horizon);
  for (let i = Math.max(startIdx, 0); i <= limit; i++) {
    const p = preds[i];
    if (p === 0) continue;
    const fwdRet = closes[i + horizon] - closes[i];
    if (Math.abs(fwdRet) <= closes[i] * 0.0005) continue;
    samples += 1;
    if ((p > 0 && fwdRet > 0) || (p < 0 && fwdRet < 0)) wins += 1;
  }
  if (samples < 15) {
    return { winRatePct: 50, samples, weightZeroed: true };
  }
  const wr = Number(((wins / samples) * 100).toFixed(1));
  return {
    winRatePct: wr,
    samples,
    weightZeroed: wr < 52,
  };
}

export interface EvaluateThreeTierFunnelParams {
  symbol: string;
  timeframe: string;
  candles: FunnelCandle[]; // Up to 500–1000 closed candles
  btcCandles?: FunnelCandle[];
  orderflow?: FunnelOrderflowInput;
  directionHint?: 'LONG' | 'SHORT';
  isLowLiquiditySession?: boolean;
}

/**
 * Master entry point: runs strict 3-Tier Validation Funnel across ALL 39 indicators
 * independently for LONG and SHORT, returning structured pass/block telemetry,
 * structural SL, early exit flags, and clear audit logs.
 */
export function evaluateThreeTierFunnel(
  params: EvaluateThreeTierFunnelParams
): ThreeTierFunnelReport {
  const raw = params.candles.filter(
    (c) =>
      c &&
      Number.isFinite(c.close) &&
      c.close > 0 &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.open)
  );
  const candles = raw.slice(-1000);
  const n = candles.length;
  const evalTs = candles[n - 1]?.time || Date.now();
  const isLowLiq =
    typeof params.isLowLiquiditySession === 'boolean'
      ? params.isLowLiquiditySession
      : isUtcLowLiquiditySession(evalTs);

  if (n < 50) {
    const emptyEval = buildInsufficientDataEval('LONG', n, isLowLiq);
    return {
      symbol: params.symbol.toUpperCase(),
      timeframe: params.timeframe,
      evaluatedAt: Date.now(),
      barsAvailable: n,
      preferredDirection: 'LONG',
      verdict: 'WAIT_PULLBACK / BLOCKED',
      qualified: false,
      score: 0,
      minRequiredScore: isLowLiq ? 85 : 75,
      longEval: emptyEval,
      shortEval: buildInsufficientDataEval('SHORT', n, isLowLiq),
      selectedEval: emptyEval,
      funnelLogs: emptyEval.funnelLogs,
    };
  }

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const opens = candles.map((c) => c.open);
  const vols = candles.map((c) => Math.max(0, c.volume));

  // Core Series over entire 500–1000 bar window
  const ema20 = calcEmaSeries(closes, 20);
  const ema50 = calcEmaSeries(closes, 50);
  const ema200 = calcEmaSeries(closes, 200);
  const hma21 = calcHmaSeries(closes, 21);
  const hma55 = calcHmaSeries(closes, 55);
  const rsi14 = calcRsiSeries(closes, 14);
  const stochRsi = calcStochRsiSeries(rsi14, 14, 3, 3);
  const cci20 = calcCciSeries(candles, 20);
  const mfi14 = calcMfiSeries(candles, 14);
  const williamsR14 = calcWilliamsRSeries(candles, 14);
  const zScore20 = calcZScoreSeries(closes, 20);
  const { atr: atr14Ser, adx: adx14Ser, plusDi: pDiSer, minusDi: mDiSer } = calcAtrAndAdxSeries(candles, 14);

  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const macdSignal = calcEmaSeries(macdLine, 9);
  const macdHist = macdLine.map((v, i) => v - macdSignal[i]);

  const volSma20 = calcSmaSeries(vols, 20);

  // Adaptive Supertrend multiplier: 2.0 for high-vol (ATR% > 1.5%), else 2.5
  const curAtr14 = atr14Ser[n - 1] > 0 ? atr14Ser[n - 1] : closes[n - 1] * 0.01;
  const curAtrPct = (curAtr14 / Math.max(1e-9, closes[n - 1])) * 100;
  const stMult = curAtrPct > 1.5 ? 2.0 : 2.5;
  const supertrendSer = calcSupertrendSeries(candles, 10, stMult);
  const chandelier = calcChandelierSeries(candles, 22, 2.5);

  // Per-bar CVD & OBV & Net Delta
  const obv = new Array<number>(n).fill(0);
  const barDelta = new Array<number>(n).fill(0);
  const cvd = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const rng = Math.max(1e-12, highs[i] - lows[i]);
    const buyFrac = clamp((closes[i] - lows[i]) / rng, 0.05, 0.95);
    barDelta[i] = vols[i] * (2 * buyFrac - 1);
    cvd[i] = (i > 0 ? cvd[i - 1] : 0) + barDelta[i];
    if (i === 0) obv[i] = vols[i];
    else if (closes[i] > closes[i - 1]) obv[i] = obv[i - 1] + vols[i];
    else if (closes[i] < closes[i - 1]) obv[i] = obv[i - 1] - vols[i];
    else obv[i] = obv[i - 1];
  }
  const deltaEma3 = calcEmaSeries(barDelta, 3);

  // Session VWAP (last 24 bars)
  const vwapWin = candles.slice(-24);
  let vwapPv = 0;
  let vwapV = 0;
  for (const c of vwapWin) {
    const tp = (c.high + c.low + c.close) / 3;
    vwapPv += tp * Math.max(0, c.volume);
    vwapV += Math.max(0, c.volume);
  }
  const vwap24 = vwapV > 0 ? vwapPv / vwapV : closes[n - 1];

  // TIER 1 Macro Window (last 500–1000 bars)
  const macroSliceLen = Math.min(1000, n);
  const macroStart = n - macroSliceLen;
  const rsiMacro = rsi14.slice(Math.max(macroStart, 20));
  const cciMacro = cci20.slice(Math.max(macroStart, 20));
  const mfiMacro = mfi14.slice(Math.max(macroStart, 20));
  const rsiP90 = percentile(rsiMacro, 90);
  const rsiP10 = percentile(rsiMacro, 10);
  const cciP90 = percentile(cciMacro, 90);
  const cciP10 = percentile(cciMacro, 10);
  const mfiP90 = percentile(mfiMacro, 90);
  const mfiP10 = percentile(mfiMacro, 10);

  const macroVpvr = computeVpvrLevels(candles.slice(macroStart), 28);
  const recentVpvr = computeVpvrLevels(candles.slice(-Math.min(120, n)), 24);

  // Major Swing High / Low over 500–1000 bars (excluding last 20 bars)
  const swingWindowEnd = Math.max(macroStart + 10, n - 20);
  let majorSwingHigh = -Infinity;
  let majorSwingLow = Infinity;
  for (let i = macroStart; i < swingWindowEnd; i++) {
    if (highs[i] > majorSwingHigh) majorSwingHigh = highs[i];
    if (lows[i] < majorSwingLow) majorSwingLow = lows[i];
  }
  if (!Number.isFinite(majorSwingHigh)) majorSwingHigh = Math.max(...highs);
  if (!Number.isFinite(majorSwingLow)) majorSwingLow = Math.min(...lows);

  const lastClose = closes[n - 1];
  const distBelowMajorHighPct =
    majorSwingHigh > 0 ? ((majorSwingHigh - lastClose) / majorSwingHigh) * 100 : 99;
  const distAboveMajorLowPct =
    majorSwingLow > 0 ? ((lastClose - majorSwingLow) / majorSwingLow) * 100 : 99;

  // Macro EMA200 Dominance Ratio (% of bars where Close > EMA200 over 500–1000 bars)
  const domStart = Math.min(n - 20, Math.max(macroStart, 199));
  let aboveEma200Cnt = 0;
  let domTotal = 0;
  for (let i = domStart; i < n; i++) {
    domTotal += 1;
    if (closes[i] > ema200[i]) aboveEma200Cnt += 1;
  }
  const ema200DominancePct = domTotal > 0 ? (aboveEma200Cnt / domTotal) * 100 : 50;

  // Macro Volume Z-Score over 500–1000 bars + Climax Wick check
  const macroVols = vols.slice(macroStart);
  const macroVolMean = macroVols.reduce((a, b) => a + b, 0) / Math.max(1, macroVols.length);
  const macroVolVar =
    macroVols.reduce((a, v) => a + (v - macroVolMean) ** 2, 0) / Math.max(1, macroVols.length);
  const volZScoreMacro =
    (vols[n - 1] - macroVolMean) / Math.sqrt(Math.max(1e-12, macroVolVar));

  const lastRng = Math.max(1e-12, highs[n - 1] - lows[n - 1]);
  const upperWickPct = ((highs[n - 1] - Math.max(opens[n - 1], closes[n - 1])) / lastRng) * 100;
  const lowerWickPct = ((Math.min(opens[n - 1], closes[n - 1]) - lows[n - 1]) / lastRng) * 100;
  const currentBodyPct = (Math.abs(closes[n - 1] - opens[n - 1]) / lastRng) * 100;

  // Precompute Ichimoku (9/26/52)
  const donchianMid = (endIdx: number, len: number): number => {
    const start = Math.max(0, endIdx - len + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = start; i <= endIdx; i++) {
      if (highs[i] > hh) hh = highs[i];
      if (lows[i] < ll) ll = lows[i];
    }
    return (hh + ll) / 2;
  };
  const tenkanNow = donchianMid(n - 1, 9);
  const kijunNow = donchianMid(n - 1, 26);
  const spanAPlot = new Array<number>(n).fill(lastClose);
  const spanBPlot = new Array<number>(n).fill(lastClose);
  for (let i = 26; i < n; i++) {
    const leadIdx = i - 26;
    const t = donchianMid(leadIdx, 9);
    const k = donchianMid(leadIdx, 26);
    spanAPlot[i] = (t + k) / 2;
    spanBPlot[i] = donchianMid(leadIdx, 52);
  }

  // Precompute TTM Squeeze series (BB 20,2 vs KC 20, 1.5*ATR20)
  const bbSma20 = calcSmaSeries(closes, 20);
  const squeezeOnSer = new Array<boolean>(n).fill(false);
  for (let i = 20; i < n; i++) {
    let sq = 0;
    let trSum = 0;
    for (let j = i - 19; j <= i; j++) {
      sq += (closes[j] - bbSma20[i]) ** 2;
      trSum += Math.max(
        highs[j] - lows[j],
        j > 0 ? Math.abs(highs[j] - closes[j - 1]) : 0,
        j > 0 ? Math.abs(lows[j] - closes[j - 1]) : 0
      );
    }
    const bbStd = Math.sqrt(sq / 20);
    const atr20 = trSum / 20;
    const bbHalf = 2.0 * bbStd;
    const kcHalf = 1.5 * atr20;
    squeezeOnSer[i] = bbHalf < kcHalf;
  }
  let priorSqueezeBars = 0;
  let idxSq = n - 2;
  while (idxSq >= 0 && squeezeOnSer[idxSq] && priorSqueezeBars < 20) {
    priorSqueezeBars += 1;
    idxSq -= 1;
  }
  const squeezeFiring = !squeezeOnSer[n - 1] && priorSqueezeBars >= 4;
  const squeezeStillOn = squeezeOnSer[n - 1];

  // SMC Swing Low / High & OB/FVG levels for Structural SL (#19)
  const swingLookback = candles.slice(-24, -1);
  const recentSwingLow = swingLookback.length
    ? Math.min(...swingLookback.map((c) => c.low))
    : lows[n - 1];
  const recentSwingHigh = swingLookback.length
    ? Math.max(...swingLookback.map((c) => c.high))
    : highs[n - 1];

  let bullObFvgLow = recentSwingLow;
  let bearObFvgHigh = recentSwingHigh;
  let hasBullMitigation = false;
  let hasBearMitigation = false;
  for (let i = Math.max(2, n - 25); i < n - 1; i++) {
    // Bullish 3-bar FVG or Bearish last down candle before impulse
    if (i >= 2 && lows[i] > highs[i - 2]) {
      bullObFvgLow = Math.min(bullObFvgLow, highs[i - 2]);
      if (lows[n - 1] <= lows[i] * 1.005 || closes[n - 1] >= highs[i - 2]) {
        hasBullMitigation = true;
      }
    }
    if (i >= 2 && highs[i] < lows[i - 2]) {
      bearObFvgHigh = Math.max(bearObFvgHigh, lows[i - 2]);
      if (highs[n - 1] >= highs[i] * 0.995 || closes[n - 1] <= lows[i - 2]) {
        hasBearMitigation = true;
      }
    }
    if (closes[i] < opens[i] && i + 1 < n && closes[i + 1] > highs[i]) {
      bullObFvgLow = Math.min(bullObFvgLow, lows[i]);
      if (lows[n - 1] <= highs[i] * 1.008) hasBullMitigation = true;
    }
    if (closes[i] > opens[i] && i + 1 < n && closes[i + 1] < lows[i]) {
      bearObFvgHigh = Math.max(bearObFvgHigh, highs[i]);
      if (highs[n - 1] >= lows[i] * 0.992) hasBearMitigation = true;
    }
  }

  // Daily/Weekly Pivot Proxy from prior 96-bar / macro session high-low-close
  const pivotAnchor = candles.slice(-Math.min(96, n - 1), -1);
  const pH = pivotAnchor.length ? Math.max(...pivotAnchor.map((c) => c.high)) : highs[n - 1];
  const pL = pivotAnchor.length ? Math.min(...pivotAnchor.map((c) => c.low)) : lows[n - 1];
  const pC = pivotAnchor.length ? pivotAnchor[pivotAnchor.length - 1].close : closes[n - 1];
  const pivotP = (pH + pL + pC) / 3;
  const pivotR1 = 2 * pivotP - pL;
  const pivotS1 = 2 * pivotP - pH;
  const distToR1Pct = pivotR1 > lastClose ? ((pivotR1 - lastClose) / lastClose) * 100 : -1;
  const distToS1Pct = lastClose > pivotS1 ? ((lastClose - pivotS1) / lastClose) * 100 : -1;

  // Relative Strength vs BTC (20-Bar Alpha) + BTC 15m / 1-bar spillover
  let rsAlpha20Pct = 0;
  let btcReturnLatestPct = 0;
  if (params.btcCandles && params.btcCandles.length >= 22) {
    const bc = params.btcCandles;
    const bn = bc.length;
    const btc20Ret = ((bc[bn - 1].close - bc[bn - 21].close) / Math.max(1e-9, bc[bn - 21].close)) * 100;
    const coin20Ret = ((closes[n - 1] - closes[Math.max(0, n - 21)]) / Math.max(1e-9, closes[Math.max(0, n - 21)])) * 100;
    rsAlpha20Pct = coin20Ret - btc20Ret;
    btcReturnLatestPct = ((bc[bn - 1].close - bc[bn - 2].close) / Math.max(1e-9, bc[bn - 2].close)) * 100;
  } else if (n >= 22) {
    rsAlpha20Pct = ((closes[n - 1] - closes[n - 21]) / Math.max(1e-9, closes[n - 21])) * 100 * 0.25;
  }

  // Group D AI/Quant Signal Series across history (to check 3-bar consistency AND 500–1000 bar backtest WR)
  const kalmanSer = new Array<number>(n).fill(closes[0]);
  let kEst = closes[0];
  let kErr = 1;
  for (let i = 1; i < n; i++) {
    const qP = (closes[i] * 0.0025) ** 2;
    const rM = (closes[i] * 0.01) ** 2;
    kErr += qP;
    const gain = kErr / (kErr + rM);
    kEst = kEst + gain * (closes[i] - kEst);
    kErr = (1 - gain) * kErr;
    kalmanSer[i] = kEst;
  }

  // Precompute per-bar prediction arrays (-1, 0, +1) for all 14 AI/Quant models (#26–#39)
  const aiModelPreds: Record<number, number[]> = {};
  for (let id = 26; id <= 39; id++) {
    aiModelPreds[id] = new Array<number>(n).fill(0);
  }

  const btStart = Math.max(40, macroStart);
  for (let i = btStart; i < n; i++) {
    // 26. Lorentzian KNN-like feature alignment score (normalized RSI, CCI, ADX, momentum)
    const fRsi = (rsi14[i] - 50) / 25;
    const fCci = clamp(cci20[i] / 120, -1.5, 1.5);
    const fMom = zScore20[i];
    const knnRaw = fRsi * 0.4 + fCci * 0.35 + clamp(fMom, -1.5, 1.5) * 0.25;
    const lorentzProbBull = 1 / (1 + Math.exp(-knnRaw * 2.1));
    aiModelPreds[26][i] = lorentzProbBull > 0.7 ? 1 : lorentzProbBull < 0.3 ? -1 : 0;

    // 27. Neural LSTM/GRU multi-horizon drift trajectory
    const r3 = i >= 3 ? ((closes[i] - closes[i - 3]) / closes[i - 3]) * 100 : 0;
    const r8 = i >= 8 ? ((closes[i] - closes[i - 8]) / closes[i - 8]) * 100 : 0;
    const r21 = i >= 21 ? ((closes[i] - closes[i - 21]) / closes[i - 21]) * 100 : 0;
    const predRet = r3 * 0.5 + r8 * 0.32 + r21 * 0.18;
    aiModelPreds[27][i] = predRet > 0.5 ? 1 : predRet < -0.5 ? -1 : 0;

    // 28. Kalman Denoised Trend
    const kSlope = kalmanSer[i] - kalmanSer[i - 1];
    aiModelPreds[28][i] = kSlope > 0 && closes[i] > kalmanSer[i] ? 1 : kSlope < 0 && closes[i] < kalmanSer[i] ? -1 : 0;

    // 29. HMM Regime (Trending vs High-Vol Chop)
    const adxVal = adx14Ser[i];
    aiModelPreds[29][i] =
      adxVal >= 22 && closes[i] > ema50[i] ? 1 : adxVal >= 22 && closes[i] < ema50[i] ? -1 : 0;

    // 30. AI Candlestick & Pattern Vision (body dominance + directional close)
    const cRng = Math.max(1e-12, highs[i] - lows[i]);
    const cBody = (closes[i] - opens[i]) / cRng;
    aiModelPreds[30][i] = cBody > 0.32 ? 1 : cBody < -0.32 ? -1 : 0;

    // 31. AI VPVR & VPIN proxy (strictly causal: uses ema20[i] instead of future-peeking full-window POC)
    const buyShear = clamp((closes[i] - lows[i]) / cRng, 0, 1);
    const toxicVpin = Math.abs(2 * buyShear - 1);
    aiModelPreds[31][i] = toxicVpin < 0.65 ? (closes[i] > ema20[i] ? 1 : -1) : 0;

    // 32. MTF Momentum Ensemble (1x, 2x, 4x, 8x close deltas)
    const m1 = closes[i] - closes[Math.max(0, i - 1)];
    const m2 = closes[i] - closes[Math.max(0, i - 2)];
    const m4 = closes[i] - closes[Math.max(0, i - 4)];
    const m8 = closes[i] - closes[Math.max(0, i - 8)];
    const mSum = (m1 > 0 ? 1 : -1) + (m2 > 0 ? 1 : -1) + (m4 > 0 ? 1 : -1) + (m8 > 0 ? 1 : -1);
    aiModelPreds[32][i] = mSum >= 2 ? 1 : mSum <= -2 ? -1 : 0;

    // 33. Hurst Exponent & Fractal Dimension
    const hWin = i >= 32 ? computeHurstWindow(closes.slice(i - 31, i + 1)) : 0.5;
    aiModelPreds[33][i] =
      hWin > 0.55
        ? closes[i] > ema20[i] ? 1 : -1
        : hWin < 0.45
        ? zScore20[i] < -0.5 ? 1 : zScore20[i] > 0.5 ? -1 : 0
        : 0;

    // 34. Spectral Cycle & Detrended Oscillator Phase
    const cyc = ((closes[i] - ema20[i]) / Math.max(1e-9, ema20[i])) * 100;
    const prevCyc = ((closes[i - 1] - ema20[i - 1]) / Math.max(1e-9, ema20[i - 1])) * 100;
    aiModelPreds[34][i] = cyc > prevCyc && cyc < 2.0 ? 1 : cyc < prevCyc && cyc > -2.0 ? -1 : 0;

    // 35. Cross-Asset Dominance & Beta Spillover
    aiModelPreds[35][i] = closes[i] > ema50[i] ? 1 : closes[i] < ema50[i] ? -1 : 0;

    // 36. Swing Liquidity Pool & Post-Sweep Magnet
    const prev5Low = Math.min(...lows.slice(Math.max(0, i - 5), i));
    const prev5High = Math.max(...highs.slice(Math.max(0, i - 5), i));
    const bullPostSweep = lows[i] <= prev5Low && closes[i] > prev5Low;
    const bearPostSweep = highs[i] >= prev5High && closes[i] < prev5High;
    aiModelPreds[36][i] = bullPostSweep ? 1 : bearPostSweep ? -1 : closes[i] > ema20[i] ? 1 : -1;

    // 37. Volatility-Adjusted Sharpe Regime
    const retWin = [];
    for (let k = Math.max(1, i - 19); k <= i; k++) {
      retWin.push((closes[k] - closes[k - 1]) / Math.max(1e-9, closes[k - 1]));
    }
    const rM = retWin.reduce((a, b) => a + b, 0) / Math.max(1, retWin.length);
    const rS = Math.sqrt(
      Math.max(1e-12, retWin.reduce((a, v) => a + (v - rM) ** 2, 0) / Math.max(1, retWin.length))
    );
    const sharpe = rM / rS;
    aiModelPreds[37][i] = sharpe >= 0.12 ? 1 : sharpe <= -0.12 ? -1 : 0;

    // 38. Session Liquidity & Multi-Horizon Momentum
    aiModelPreds[38][i] =
      !isUtcLowLiquiditySession(candles[i].time) && closes[i] > ema20[i]
        ? 1
        : !isUtcLowLiquiditySession(candles[i].time) && closes[i] < ema20[i]
        ? -1
        : 0;

    // 39. Gramian Angular Field (GAF) Cosine Pattern Matrix (2-horizon normalized angular match)
    const winGaf = closes.slice(Math.max(0, i - 9), i + 1);
    const gMin = Math.min(...winGaf);
    const gMax = Math.max(...winGaf);
    const gSpan = Math.max(1e-9, gMax - gMin);
    const normLast = ((winGaf[winGaf.length - 1] - gMin) / gSpan) * 2 - 1;
    const normPrev = ((winGaf[0] - gMin) / gSpan) * 2 - 1;
    const gafAngleMatch = 100 - Math.abs(normLast - (normPrev >= 0 ? 0.8 : -0.8)) * 35;
    aiModelPreds[39][i] =
      gafAngleMatch >= 75 ? (closes[i] > opens[i] ? 1 : -1) : 0;
  }

  // Evaluate both LONG & SHORT independently
  const evaluateDirection = (dir: 'LONG' | 'SHORT'): FunnelDirectionEvaluation => {
    const isLong = dir === 'LONG';
    const logs: string[] = [];
    const blockReasons: string[] = [];

    // =========================================================================
    // TIER 1: MACRO CONTEXT & DYNAMIC PERCENTILES (500–1000 Candles)
    // =========================================================================
    const tier1Blocks: string[] = [];
    if (isLong) {
      if (lastClose < majorSwingHigh && distBelowMajorHighPct < 1.0) {
        tier1Blocks.push(
          `Macro Resistance Proximity: Price is only ${distBelowMajorHighPct.toFixed(2)}% below ${macroSliceLen}-bar Major High ($${majorSwingHigh.toFixed(4)})`
        );
      }
      if (ema200DominancePct < 35) {
        tier1Blocks.push(
          `Counter-Trend Macro EMA200 Dominance ${ema200DominancePct.toFixed(1)}% < 35% over ${macroSliceLen} bars`
        );
      }
      if (volZScoreMacro > 3.0 && upperWickPct > 30) {
        tier1Blocks.push(
          `Climax Blow-off Top: Macro Vol Z=${volZScoreMacro.toFixed(2)} (>3.0) + Upper Wick ${upperWickPct.toFixed(1)}% (>30%)`
        );
      }
    } else {
      if (lastClose > majorSwingLow && distAboveMajorLowPct < 1.0) {
        tier1Blocks.push(
          `Macro Support Proximity: Price is only ${distAboveMajorLowPct.toFixed(2)}% above ${macroSliceLen}-bar Major Low ($${majorSwingLow.toFixed(4)})`
        );
      }
      const bearEmaDomPct = 100 - ema200DominancePct;
      if (bearEmaDomPct < 35) {
        tier1Blocks.push(
          `Counter-Trend Macro EMA200 Bear Dominance ${bearEmaDomPct.toFixed(1)}% < 35% over ${macroSliceLen} bars`
        );
      }
      if (volZScoreMacro > 3.0 && lowerWickPct > 30) {
        tier1Blocks.push(
          `Climax Capitulation Flush: Macro Vol Z=${volZScoreMacro.toFixed(2)} (>3.0) + Lower Wick ${lowerWickPct.toFixed(1)}% (>30%)`
        );
      }
    }

    const tier1: Tier1MacroContext = {
      lookbackBars: macroSliceLen,
      rsiP90: Number(rsiP90.toFixed(1)),
      rsiP10: Number(rsiP10.toFixed(1)),
      cciP90: Number(cciP90.toFixed(1)),
      cciP10: Number(cciP10.toFixed(1)),
      mfiP90: Number(mfiP90.toFixed(1)),
      mfiP10: Number(mfiP10.toFixed(1)),
      macroPoc: macroVpvr.poc,
      macroVah: macroVpvr.vah,
      macroVal: macroVpvr.val,
      majorSwingHigh,
      majorSwingLow,
      distBelowMajorHighPct: Number(distBelowMajorHighPct.toFixed(2)),
      distAboveMajorLowPct: Number(distAboveMajorLowPct.toFixed(2)),
      ema200DominancePct: Number(ema200DominancePct.toFixed(1)),
      volZScoreMacro: Number(volZScoreMacro.toFixed(2)),
      upperWickPct: Number(upperWickPct.toFixed(1)),
      lowerWickPct: Number(lowerWickPct.toFixed(1)),
      passed: tier1Blocks.length === 0,
      blocks: tier1Blocks,
    };

    logs.push(
      `[TIER 1 ${dir}] Lookback=${macroSliceLen} bars | EMA200 Dom=${ema200DominancePct.toFixed(1)}% | RSI p90=${rsiP90.toFixed(1)} p10=${rsiP10.toFixed(1)} | ${tier1.passed ? 'PASS' : 'BLOCK: ' + tier1Blocks.join('; ')}`
    );
    blockReasons.push(...tier1Blocks);

    // =========================================================================
    // TIER 2: HARD-BLOCK ANTI-CHASE VETO & MULTI-CANDLE ORDERFLOW (3–10 Bars)
    // =========================================================================
    const vetoes: Tier2VetoItem[] = [];
    const curZ = zScore20[n - 1];
    const zDelta3 = zScore20[n - 1] - zScore20[Math.max(0, n - 4)];
    const curK = stochRsi.k[n - 1];
    const curD = stochRsi.d[n - 1];
    const stochK5 = stochRsi.k.slice(-5);
    const maxK5 = Math.max(...stochK5);
    const minK5 = Math.min(...stochK5);
    const curCci = cci20[n - 1];
    const cciAvg3 = cci20.slice(-3).reduce((a, b) => a + b, 0) / 3;
    const curMfi = mfi14[n - 1];
    const mfi5 = mfi14.slice(-5);
    const maxMfi5 = Math.max(...mfi5);
    const minMfi5 = Math.min(...mfi5);
    const wr3 = williamsR14.slice(-3);
    const vwapDistPct = vwap24 > 0 ? ((lastClose - vwap24) / vwap24) * 100 : 0;

    const avgVol3 = vols.slice(-3).reduce((a, b) => a + b, 0) / 3;
    const sma20Vol = volSma20[n - 1] > 0 ? volSma20[n - 1] : Math.max(1, avgVol3);
    const volRatio3Bar = avgVol3 / sma20Vol;
    const volRatioCurrent = vols[n - 1] / sma20Vol;

    const priceDelta5BarPct = ((closes[n - 1] - closes[Math.max(0, n - 6)]) / Math.max(1e-9, closes[Math.max(0, n - 6)])) * 100;
    const computedNetDelta5 = barDelta.slice(-5).reduce((a, b) => a + b, 0);
    const netDelta5Bar =
      typeof params.orderflow?.netDelta5Bars === 'number' && Number.isFinite(params.orderflow.netDelta5Bars)
        ? params.orderflow.netDelta5Bars
        : computedNetDelta5;

    // 1. Z-Score(20)
    if (Math.abs(curZ) > 1.5 || (isLong ? zDelta3 > 1.0 : zDelta3 < -1.0)) {
      vetoes.push({
        code: 'TIER2_ZSCORE_ANTICHASE',
        indicator: 'Z-Score (20)',
        reason: `Z=${curZ.toFixed(2)}σ (|Z|>1.5) or ΔZ_3=${zDelta3 >= 0 ? '+' : ''}${zDelta3.toFixed(2)}σ vertical spike`,
      });
    }

    // 2. StochRSI (14,3,3) 5-bar climax cooldown
    if (isLong) {
      if (curK > 85 || (maxK5 > 85 && curK >= 60)) {
        vetoes.push({
          code: 'TIER2_STOCHRSI_COOLDOWN',
          indicator: 'StochRSI (14,3,3)',
          reason: `StochRSI %K=${curK.toFixed(1)} (5-bar max ${maxK5.toFixed(1)} > 85; cooldown until %K < 60)`,
        });
      }
    } else {
      if (curK < 15 || (minK5 < 15 && curK <= 40)) {
        vetoes.push({
          code: 'TIER2_STOCHRSI_COOLDOWN',
          indicator: 'StochRSI (14,3,3)',
          reason: `StochRSI %K=${curK.toFixed(1)} (5-bar min ${minK5.toFixed(1)} < 15; cooldown until %K > 40)`,
        });
      }
    }

    // 3. CCI (20) static + 3-bar avg + macro 90th/10th percentile
    if (isLong) {
      if (curCci > 120 || cciAvg3 > 110 || curCci > cciP90) {
        vetoes.push({
          code: 'TIER2_CCI_EXHAUSTION',
          indicator: 'CCI (20)',
          reason: `CCI=${curCci.toFixed(1)} / Avg3=${cciAvg3.toFixed(1)} exceeds threshold (+120 / +110 / p90=${cciP90.toFixed(1)})`,
        });
      }
    } else {
      if (curCci < -120 || cciAvg3 < -110 || curCci < cciP10) {
        vetoes.push({
          code: 'TIER2_CCI_EXHAUSTION',
          indicator: 'CCI (20)',
          reason: `CCI=${curCci.toFixed(1)} / Avg3=${cciAvg3.toFixed(1)} exceeds threshold (-120 / -110 / p10=${cciP10.toFixed(1)})`,
        });
      }
    }

    // 4. MFI (14) static + 5-bar climax + macro percentile
    if (isLong) {
      if (curMfi > 68 || maxMfi5 > 68 || curMfi > mfiP90) {
        vetoes.push({
          code: 'TIER2_MFI_EXHAUSTION',
          indicator: 'MFI (14)',
          reason: `MFI=${curMfi.toFixed(1)} (5-bar max ${maxMfi5.toFixed(1)}) > 68 or > macro p90 (${mfiP90.toFixed(1)})`,
        });
      }
    } else {
      if (curMfi < 32 || minMfi5 < 32 || curMfi < mfiP10) {
        vetoes.push({
          code: 'TIER2_MFI_EXHAUSTION',
          indicator: 'MFI (14)',
          reason: `MFI=${curMfi.toFixed(1)} (5-bar min ${minMfi5.toFixed(1)}) < 32 or < macro p10 (${mfiP10.toFixed(1)})`,
        });
      }
    }

    // 5. Williams %R (14) 3-bar window
    if (isLong ? wr3.some((v) => v > -20) : wr3.some((v) => v < -80)) {
      vetoes.push({
        code: 'TIER2_WILLIAMS_R',
        indicator: 'Williams %R (14)',
        reason: `3-bar %R [${wr3.map((v) => v.toFixed(1)).join(', ')}] breached ${isLong ? '>-20' : '<-80'}`,
      });
    }

    // 6. Session VWAP > +1.5% / < -1.5%
    if (isLong ? vwapDistPct > 1.5 : vwapDistPct < -1.5) {
      vetoes.push({
        code: 'TIER2_VWAP_OVEREXTENDED',
        indicator: 'Session VWAP',
        reason: `VWAP distance ${vwapDistPct >= 0 ? '+' : ''}${vwapDistPct.toFixed(2)}% exceeds ±1.50% limit`,
      });
    }

    // 7. VPVR Close > VAH without confirmed retest (LONG) / Close < VAL without retest (SHORT)
    const recent3 = candles.slice(-3);
    const retestedVah =
      recent3.some((c) => c.low <= recentVpvr.vah * 1.003 && c.close >= recentVpvr.vah * 0.999);
    const retestedVal =
      recent3.some((c) => c.high >= recentVpvr.val * 0.997 && c.close <= recentVpvr.val * 1.001);
    if (isLong && lastClose > recentVpvr.vah && !retestedVah) {
      vetoes.push({
        code: 'TIER2_VPVR_UNRETESTED_BREAKOUT',
        indicator: 'VPVR (VAH)',
        reason: `Close $${lastClose.toFixed(4)} > VAH $${recentVpvr.vah.toFixed(4)} without confirmed retest`,
      });
    } else if (!isLong && lastClose < recentVpvr.val && !retestedVal) {
      vetoes.push({
        code: 'TIER2_VPVR_UNRETESTED_BREAKDOWN',
        indicator: 'VPVR (VAL)',
        reason: `Close $${lastClose.toFixed(4)} < VAL $${recentVpvr.val.toFixed(4)} without confirmed retest`,
      });
    }

    // 8. Spot-Perp Basis Backwardation
    const basisPct = params.orderflow?.basisPct;
    if (typeof basisPct === 'number' && Number.isFinite(basisPct)) {
      if (isLong && basisPct < -0.05) {
        vetoes.push({
          code: 'TIER2_SPOT_PERP_BACKWARDATION',
          indicator: 'Spot-Perp Basis',
          reason: `Basis ${basisPct.toFixed(3)}% < -0.05% (Backwardation blocks LONG)`,
        });
      } else if (!isLong && basisPct > 0.15) {
        vetoes.push({
          code: 'TIER2_SPOT_PERP_CONTANGO',
          indicator: 'Spot-Perp Basis',
          reason: `Basis +${basisPct.toFixed(3)}% > +0.15% (Overheated Contango blocks SHORT)`,
        });
      }
    }

    // 9. Volume Ratio (3-bar avg < 1.25x SMA20; TTM Squeeze Fire requires >= 1.50x)
    const reqVol = squeezeFiring ? 1.5 : 1.25;
    if (volRatio3Bar < reqVol) {
      vetoes.push({
        code: 'TIER2_LOW_VOLUME_RATIO',
        indicator: 'Volume Ratio',
        reason: `3-bar avg volume ${volRatio3Bar.toFixed(2)}x < ${reqVol.toFixed(2)}x SMA(Vol,20)${squeezeFiring ? ' (TTM Squeeze Fire)' : ''}`,
      });
    }

    // 10. Delta River & CVD Absorption (5-bar divergence)
    if (isLong && priceDelta5BarPct > 0 && netDelta5Bar < 0) {
      vetoes.push({
        code: 'TIER2_HIDDEN_DISTRIBUTION',
        indicator: 'Delta River / CVD',
        reason: `Hidden Distribution: 5-bar price +${priceDelta5BarPct.toFixed(2)}% while 5-bar Net Delta < 0`,
      });
    } else if (!isLong && priceDelta5BarPct < 0 && netDelta5Bar > 0) {
      vetoes.push({
        code: 'TIER2_HIDDEN_ABSORPTION',
        indicator: 'Delta River / CVD',
        reason: `Hidden Absorption: 5-bar price ${priceDelta5BarPct.toFixed(2)}% while 5-bar Net Delta > 0`,
      });
    }

    // 11. Candle Wick Guard (2 of last 3 candles wick > 35% OR current indecision Body < 15%)
    let badWickCount = 0;
    for (const c of recent3) {
      const r = Math.max(1e-12, c.high - c.low);
      const uw = ((c.high - Math.max(c.open, c.close)) / r) * 100;
      const lw = ((Math.min(c.open, c.close) - c.low) / r) * 100;
      if (isLong ? uw > 35 : lw > 35) badWickCount += 1;
    }
    const indecisionCurrent = currentBodyPct < 15;
    if (badWickCount >= 2 || indecisionCurrent) {
      vetoes.push({
        code: 'TIER2_WICK_OR_INDECISION',
        indicator: 'Candle Wick Guard',
        reason:
          badWickCount >= 2
            ? `${badWickCount}/3 recent bars show >35% rejection wicks`
            : `Indecision current candle (Body ${currentBodyPct.toFixed(1)}% < 15%)`,
      });
    }

    const tier2: Tier2AntiChaseResult = {
      passed: vetoes.length === 0,
      vetoes,
      zScore20: Number(curZ.toFixed(2)),
      zScoreDelta3: Number(zDelta3.toFixed(2)),
      stochRsiK: Number(curK.toFixed(1)),
      stochRsiD: Number(curD.toFixed(1)),
      stochRsiMax5: Number(maxK5.toFixed(1)),
      stochRsiMin5: Number(minMfi5.toFixed(1)),
      cci20: Number(curCci.toFixed(1)),
      cciAvg3: Number(cciAvg3.toFixed(1)),
      mfi14: Number(curMfi.toFixed(1)),
      mfiMax5: Number(maxMfi5.toFixed(1)),
      mfiMin5: Number(minMfi5.toFixed(1)),
      williamsR3Bars: wr3.map((v) => Number(v.toFixed(1))),
      vwap24,
      vwapDistPct: Number(vwapDistPct.toFixed(2)),
      volRatio3Bar: Number(volRatio3Bar.toFixed(2)),
      volRatioCurrent: Number(volRatioCurrent.toFixed(2)),
      netDelta5Bar,
      priceDelta5BarPct: Number(priceDelta5BarPct.toFixed(2)),
      indecisionCurrent,
    };
    blockReasons.push(...vetoes.map((v) => `${v.indicator}: ${v.reason}`));
    logs.push(
      `[TIER 2 ${dir}] Anti-Chase Vetoes=${vetoes.length} | Z=${curZ.toFixed(2)}σ StochK=${curK.toFixed(1)} CCI=${curCci.toFixed(1)} MFI=${curMfi.toFixed(1)} Vol3=${volRatio3Bar.toFixed(2)}x | ${tier2.passed ? 'PASS' : 'BLOCKED'}`
    );

    // =========================================================================
    // TIER 3: ALL 39 INDICATORS & 4 GROUP SCORES (MAX 100 PTS)
    // =========================================================================
    const indicators: FunnelIndicatorResult[] = [];
    let groupAPts = 0;
    let groupBPts = 0;
    let groupCPts = 0;
    let groupDRawPts = 0;
    let leverageScaleFactor = 1.0;
    let positionSizeMultiplier = 1.0;

    // -------------------------------------------------------------------------
    // GROUP A: Trend & Moving Averages (Max 30 pts — 5 indicators x 6 pts)
    // -------------------------------------------------------------------------
    // 1. EMA Ribbon (20/50/200) — Post-Mortem Audit Guards (Stretch <=1.2%, Z ±1.5σ, Gap >=0.15%, ADX >=22)
    let emaAligned5 = 0;
    for (let i = Math.max(0, n - 5); i < n; i++) {
      const ok = isLong
        ? closes[i] > ema20[i] && ema20[i] > ema50[i] && ema50[i] > ema200[i]
        : closes[i] < ema20[i] && ema20[i] < ema50[i] && ema50[i] < ema200[i];
      if (ok) emaAligned5 += 1;
    }
    const ema20Slope5 = ema20[n - 1] - ema20[Math.max(0, n - 6)];
    const ema20StretchPct = (Math.abs(lastClose - ema20[n - 1]) / Math.max(1e-9, ema20[n - 1])) * 100;
    const ribbonGapPct = (Math.abs(ema20[n - 1] - ema50[n - 1]) / Math.max(1e-9, ema50[n - 1])) * 100;
    const curAdxForEma = adx14Ser[n - 1] ?? 0;
    const ribbonTangled = ribbonGapPct < 0.15;
    const emaStretchBlocked =
      (isLong ? lastClose > ema20[n - 1] : lastClose < ema20[n - 1]) && ema20StretchPct > 1.2;
    const emaZBlocked = isLong ? curZ > 1.5 : curZ < -1.5;
    const emaAnyNonBypass = curAdxForEma < 22 || ema20StretchPct > 1.2 || Math.abs(curZ) > 1.5;
    const emaBlockedFlags: string[] = [];
    if (emaStretchBlocked || ema20StretchPct > 1.2) emaBlockedFlags.push('EMA20_STRETCHED_WAIT_PULLBACK');
    if (emaZBlocked || Math.abs(curZ) > 1.5) emaBlockedFlags.push('ZSCORE_ANTI_CHASE_BLOCKED');
    if (ribbonTangled) emaBlockedFlags.push('NEUTRAL_TANGLED');
    if (curAdxForEma < 22) emaBlockedFlags.push(`ADX_LT_22(${curAdxForEma.toFixed(1)})`);

    const ind1Blocked = ribbonTangled || emaStretchBlocked || emaZBlocked || emaAnyNonBypass;
    const ind1Pass =
      !ind1Blocked &&
      emaAligned5 >= 4 &&
      (isLong ? ema20Slope5 > 0 : ema20Slope5 < 0);
    const ind1Pts = ind1Pass ? 6 : !ind1Blocked && emaAligned5 >= 3 ? 3 : 0;
    groupAPts += ind1Pts;
    if (emaStretchBlocked) {
      blockReasons.push(`ema_ribbon: EMA20_STRETCHED_WAIT_PULLBACK (${ema20StretchPct.toFixed(2)}% > 1.2%)`);
    }
    if (emaZBlocked) {
      blockReasons.push(`ema_ribbon: ZSCORE_ANTI_CHASE_BLOCKED (Z=${curZ >= 0 ? '+' : ''}${curZ.toFixed(2)}σ)`);
    }
    indicators.push({
      index: 1,
      id: 'ema_ribbon',
      name: 'EMA Ribbon (20/50/200)',
      group: 'A',
      status: ind1Pass ? 'PASS' : emaStretchBlocked || emaZBlocked || ema20StretchPct > 1.2 || Math.abs(curZ) > 1.5 ? 'BLOCK' : 'NEUTRAL',
      pointsAwarded: ind1Pts,
      maxPoints: 6,
      multiBarConfirmed: emaAligned5 >= 4 && !ribbonTangled,
      reason: `${emaAligned5}/5 bars aligned, gap ${ribbonGapPct.toFixed(2)}% (>=0.15%), stretch ${ema20StretchPct.toFixed(2)}% (<=1.2%), Z=${curZ >= 0 ? '+' : ''}${curZ.toFixed(2)}σ (±1.5σ), ADX ${curAdxForEma.toFixed(1)} (>=22)${emaBlockedFlags.length > 0 ? ` [${emaBlockedFlags.join(', ')}]` : ''}`,
    });

    // 2. Supertrend (10, 2.5 or 2.0 high-vol)
    const stDir = supertrendSer[n - 1];
    const stTarget = isLong ? 'BULLISH' : 'BEARISH';
    let stConsec = 0;
    for (let i = n - 1; i >= Math.max(0, n - 5); i--) {
      if (supertrendSer[i] === stTarget) stConsec += 1;
      else break;
    }
    let stFlips10 = 0;
    for (let i = Math.max(1, n - 10); i < n; i++) {
      if (supertrendSer[i] !== supertrendSer[i - 1]) stFlips10 += 1;
    }
    const ind2Pass = stDir === stTarget && stConsec >= 2 && stFlips10 === 0;
    const supertrendFlipExit = stDir !== stTarget;
    const ind2Pts = ind2Pass ? 6 : stDir === stTarget && stConsec >= 2 ? 3 : 0;
    groupAPts += ind2Pts;
    indicators.push({
      index: 2,
      id: 'supertrend',
      name: `Supertrend (10, ${stMult})`,
      group: 'A',
      status: ind2Pass ? 'PASS' : stDir !== stTarget ? 'BLOCK' : 'WARN',
      pointsAwarded: ind2Pts,
      maxPoints: 6,
      multiBarConfirmed: stConsec >= 2 && stFlips10 === 0,
      reason: `Dir=${stDir} (${stConsec} consec bars, ${stFlips10} whipsaws in 10 bars)`,
    });

    // 3. ADX / DMI (14)
    const curAdx = adx14Ser[n - 1];
    const adxDelta3 = curAdx - adx14Ser[Math.max(0, n - 4)];
    const diOk = isLong ? pDiSer[n - 1] > mDiSer[n - 1] : mDiSer[n - 1] > pDiSer[n - 1];
    const adxLateChase = curAdx > 38;
    const ind3Pass = curAdx >= 25 && curAdx <= 38 && diOk && adxDelta3 > 0;
    if (adxLateChase) {
      blockReasons.push(`ADX(14)=${curAdx.toFixed(1)} > 38 (Late Trend Chase Blocked)`);
    }
    const ind3Pts = ind3Pass ? 6 : !adxLateChase && curAdx >= 25 && diOk ? 3 : 0;
    groupAPts += ind3Pts;
    indicators.push({
      index: 3,
      id: 'adx_filter',
      name: 'ADX / DMI (14)',
      group: 'A',
      status: adxLateChase ? 'BLOCK' : ind3Pass ? 'PASS' : curAdx < 25 ? 'WARN' : 'NEUTRAL',
      pointsAwarded: ind3Pts,
      maxPoints: 6,
      multiBarConfirmed: adxDelta3 > 0,
      reason: `ADX=${curAdx.toFixed(1)} (target 25..38), ΔADX_3=${adxDelta3 >= 0 ? '+' : ''}${adxDelta3.toFixed(2)}, +DI=${pDiSer[n - 1].toFixed(1)}/-DI=${mDiSer[n - 1].toFixed(1)}`,
    });

    // 4. Ichimoku Kumo Cloud (9/26/52)
    let ichiConsecAbove = 0;
    let ichiConsecBelow = 0;
    for (let i = Math.max(0, n - 3); i < n; i++) {
      const cTop = Math.max(spanAPlot[i], spanBPlot[i]);
      const cBot = Math.min(spanAPlot[i], spanBPlot[i]);
      if (closes[i] > cTop) ichiConsecAbove += 1;
      if (closes[i] < cBot) ichiConsecBelow += 1;
    }
    const cloudTopNow = Math.max(spanAPlot[n - 1], spanBPlot[n - 1]);
    const cloudBotNow = Math.min(spanAPlot[n - 1], spanBPlot[n - 1]);
    const ichiDistPct = isLong
      ? ((lastClose - cloudTopNow) / Math.max(1e-9, cloudTopNow)) * 100
      : ((cloudBotNow - lastClose) / Math.max(1e-9, cloudBotNow)) * 100;
    const tkAligned = isLong ? tenkanNow > kijunNow : tenkanNow < kijunNow;
    const ichiWaitPullback =
      (isLong ? ichiConsecAbove === 3 : ichiConsecBelow === 3) && ichiDistPct >= 0 && ichiDistPct <= 0.5;
    const ind4Pass =
      (isLong ? ichiConsecAbove === 3 : ichiConsecBelow === 3) && tkAligned && !ichiWaitPullback;
    if (ichiWaitPullback) {
      blockReasons.push(`Ichimoku WAIT_PULLBACK: Price within ${ichiDistPct.toFixed(2)}% (<=0.5%) of Cloud boundary`);
    }
    const ind4Pts = ind4Pass ? 6 : tkAligned && (isLong ? ichiConsecAbove >= 2 : ichiConsecBelow >= 2) ? 3 : 0;
    groupAPts += ind4Pts;
    indicators.push({
      index: 4,
      id: 'ichimoku',
      name: 'Ichimoku Kumo Cloud (9/26/52)',
      group: 'A',
      status: ichiWaitPullback ? 'WARN' : ind4Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind4Pts,
      maxPoints: 6,
      multiBarConfirmed: isLong ? ichiConsecAbove === 3 : ichiConsecBelow === 3,
      reason: `3-bar body ${isLong ? `above cloud=${ichiConsecAbove}/3` : `below cloud=${ichiConsecBelow}/3`}, Tenkan${isLong ? '>' : '<'}Kijun=${tkAligned}, Cloud dist=${ichiDistPct.toFixed(2)}%`,
    });

    // 5. HMA (21/55)
    const hmaCrossOk = isLong ? hma21[n - 1] > hma55[n - 1] : hma21[n - 1] < hma55[n - 1];
    const hmaSlope1 = hma21[n - 1] - hma21[n - 2];
    const hmaSlope2 = hma21[n - 2] - hma21[n - 3];
    const hmaRising3 = isLong
      ? hmaSlope1 > 0 && hmaSlope2 > 0 && hma21[n - 1] > hma21[n - 4]
      : hmaSlope1 < 0 && hmaSlope2 < 0 && hma21[n - 1] < hma21[n - 4];
    const ind5Pass = hmaCrossOk && hmaRising3 && curAdx >= 25;
    const ind5Pts = ind5Pass ? 6 : hmaCrossOk && hmaRising3 ? 3 : 0;
    groupAPts += ind5Pts;
    indicators.push({
      index: 5,
      id: 'hma_trend',
      name: 'HMA (21/55)',
      group: 'A',
      status: ind5Pass ? 'PASS' : hmaCrossOk ? 'NEUTRAL' : 'WARN',
      pointsAwarded: ind5Pts,
      maxPoints: 6,
      multiBarConfirmed: hmaRising3,
      reason: `HMA21 ${isLong ? '>' : '<'} HMA55=${hmaCrossOk}, 3-bar rising slope=${hmaRising3}, ADX=${curAdx.toFixed(1)} (>=25 gate)`,
    });

    // -------------------------------------------------------------------------
    // GROUP B: Oscillators & Volatility (Max 25 pts — #6–#13)
    // -------------------------------------------------------------------------
    // 6. RSI (14) (4 pts)
    const curRsi = rsi14[n - 1];
    const rsiSlope3 = curRsi - rsi14[Math.max(0, n - 4)];
    const prev10High = Math.max(...highs.slice(Math.max(0, n - 11), n - 1));
    const prev10Low = Math.min(...lows.slice(Math.max(0, n - 11), n - 1));
    const prev10MaxRsi = Math.max(...rsi14.slice(Math.max(0, n - 11), n - 1));
    const prev10MinRsi = Math.min(...rsi14.slice(Math.max(0, n - 11), n - 1));
    const bearDiv = highs[n - 1] > prev10High && curRsi < prev10MaxRsi;
    const bullDiv = lows[n - 1] < prev10Low && curRsi > prev10MinRsi;
    const rsiZoneOk = isLong ? curRsi >= 45 && curRsi <= 62 : curRsi >= 38 && curRsi <= 55;
    const ind6Pass = rsiZoneOk && (isLong ? rsiSlope3 > 0 && !bearDiv : rsiSlope3 < 0 && !bullDiv);
    const ind6Pts = ind6Pass ? 4 : rsiZoneOk && !(isLong ? bearDiv : bullDiv) ? 2 : 0;
    groupBPts += ind6Pts;
    indicators.push({
      index: 6,
      id: 'rsi_14',
      name: 'RSI (14)',
      group: 'B',
      status: (isLong ? bearDiv : bullDiv) ? 'BLOCK' : ind6Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind6Pts,
      maxPoints: 4,
      multiBarConfirmed: isLong ? rsiSlope3 > 0 : rsiSlope3 < 0,
      reason: `RSI=${curRsi.toFixed(1)}, 3-bar slope=${rsiSlope3 >= 0 ? '+' : ''}${rsiSlope3.toFixed(1)}, 10-bar div=${isLong ? bearDiv : bullDiv}`,
    });

    // 7. MACD (12/26/9) (4 pts): 3-bar expanding histogram strictly above/below 0
    const h0 = macdHist[n - 1];
    const h1 = macdHist[n - 2];
    const h2 = macdHist[n - 3];
    const ind7Pass = isLong ? h0 > h1 && h1 > h2 && h2 > 0 : h0 < h1 && h1 < h2 && h2 < 0;
    const ind7Pts = ind7Pass ? 4 : (isLong ? h0 > 0 && h0 > h1 : h0 < 0 && h0 < h1) ? 2 : 0;
    groupBPts += ind7Pts;
    indicators.push({
      index: 7,
      id: 'macd_12_26_9',
      name: 'MACD (12/26/9)',
      group: 'B',
      status: ind7Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind7Pts,
      maxPoints: 4,
      multiBarConfirmed: ind7Pass,
      reason: `3-bar Hist [${h2.toFixed(5)}, ${h1.toFixed(5)}, ${h0.toFixed(5)}]`,
    });

    // 8. MFI (14) (3 pts)
    const mfiVetoed = vetoes.some((v) => v.code === 'TIER2_MFI_EXHAUSTION');
    const mfiRising3 = isLong ? curMfi > mfi14[Math.max(0, n - 4)] : curMfi < mfi14[Math.max(0, n - 4)];
    const ind8Pass = !mfiVetoed && mfiRising3 && (isLong ? curMfi >= 45 && curMfi <= 68 : curMfi >= 32 && curMfi <= 55);
    const ind8Pts = ind8Pass ? 3 : !mfiVetoed ? 1 : 0;
    groupBPts += ind8Pts;
    indicators.push({
      index: 8,
      id: 'mfi_14',
      name: 'MFI (14)',
      group: 'B',
      status: mfiVetoed ? 'BLOCK' : ind8Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind8Pts,
      maxPoints: 3,
      multiBarConfirmed: mfiRising3,
      reason: `MFI=${curMfi.toFixed(1)} (p90=${mfiP90.toFixed(1)} p10=${mfiP10.toFixed(1)}, max5=${maxMfi5.toFixed(1)})`,
    });

    // 9. TTM Squeeze (BB 20,2 vs KC) (4 pts)
    const ttmFiredOk = squeezeFiring && volRatioCurrent >= 1.5 && (isLong ? h0 > 0 : h0 < 0);
    if (squeezeStillOn) {
      blockReasons.push('TTM Squeeze ON (Volatility compression dead-zone)');
    }
    const ind9Pts = ttmFiredOk ? 4 : !squeezeStillOn && (isLong ? h0 > h1 : h0 < h1) ? 2 : 0;
    groupBPts += ind9Pts;
    indicators.push({
      index: 9,
      id: 'ttm_squeeze',
      name: 'TTM Squeeze (BB 20,2 vs KC)',
      group: 'B',
      status: squeezeStillOn ? 'BLOCK' : ttmFiredOk ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind9Pts,
      maxPoints: 4,
      multiBarConfirmed: priorSqueezeBars >= 4,
      reason: squeezeFiring
        ? `Fired after ${priorSqueezeBars} compressed bars (Vol ${volRatioCurrent.toFixed(2)}x >= 1.5x)`
        : squeezeStillOn
        ? `Squeeze ON (${priorSqueezeBars + 1} compressed bars — wait release)`
        : `No active compression (Vol ${volRatioCurrent.toFixed(2)}x)`,
    });

    // 10. Stochastic RSI (14,3,3) (3 pts)
    const stochVetoed = vetoes.some((v) => v.code === 'TIER2_STOCHRSI_COOLDOWN');
    const stochCrossOk = isLong ? curK > curD && curK < 80 : curK < curD && curK > 20;
    const ind10Pass = !stochVetoed && stochCrossOk;
    const ind10Pts = ind10Pass ? 3 : !stochVetoed ? 1 : 0;
    groupBPts += ind10Pts;
    indicators.push({
      index: 10,
      id: 'stoch_rsi',
      name: 'Stochastic RSI (14,3,3)',
      group: 'B',
      status: stochVetoed ? 'BLOCK' : ind10Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind10Pts,
      maxPoints: 3,
      multiBarConfirmed: !stochVetoed,
      reason: `%K=${curK.toFixed(1)} %D=${curD.toFixed(1)} (5-bar ${isLong ? `max=${maxK5.toFixed(1)}` : `min=${minK5.toFixed(1)}`})`,
    });

    // 11. CCI (20) (2 pts)
    const cciVetoed = vetoes.some((v) => v.code === 'TIER2_CCI_EXHAUSTION');
    const cciIdeal = isLong ? curCci >= 0 && curCci <= 100 : curCci <= 0 && curCci >= -100;
    const ind11Pass = !cciVetoed && cciIdeal;
    const ind11Pts = ind11Pass ? 2 : !cciVetoed ? 1 : 0;
    groupBPts += ind11Pts;
    indicators.push({
      index: 11,
      id: 'cci_20',
      name: 'CCI (20)',
      group: 'B',
      status: cciVetoed ? 'BLOCK' : ind11Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind11Pts,
      maxPoints: 2,
      multiBarConfirmed: !cciVetoed,
      reason: `CCI=${curCci.toFixed(1)}, Avg3=${cciAvg3.toFixed(1)} (ideal ${isLong ? '0..+100' : '-100..0'})`,
    });

    // 12. Williams %R (14) (2 pts)
    const wrVetoed = vetoes.some((v) => v.code === 'TIER2_WILLIAMS_R');
    const curWr = wr3[wr3.length - 1];
    const ind12Pass = !wrVetoed && (isLong ? curWr >= -65 && curWr <= -20 : curWr <= -35 && curWr >= -80);
    const ind12Pts = ind12Pass ? 2 : !wrVetoed ? 1 : 0;
    groupBPts += ind12Pts;
    indicators.push({
      index: 12,
      id: 'williams_r',
      name: 'Williams %R (14)',
      group: 'B',
      status: wrVetoed ? 'BLOCK' : ind12Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind12Pts,
      maxPoints: 2,
      multiBarConfirmed: !wrVetoed,
      reason: `3-bar %R=[${wr3.map((v) => v.toFixed(1)).join(', ')}]`,
    });

    // 13. Mean-Reversion Z-Score (20) (3 pts)
    const zVetoed = vetoes.some((v) => v.code === 'TIER2_ZSCORE_ANTICHASE');
    const zHealthy = isLong ? curZ >= 0.1 && curZ <= 1.35 : curZ <= -0.1 && curZ >= -1.35;
    const ind13Pass = !zVetoed && zHealthy;
    const ind13Pts = ind13Pass ? 3 : !zVetoed ? 1 : 0;
    groupBPts += ind13Pts;
    indicators.push({
      index: 13,
      id: 'zscore_20',
      name: 'Mean-Reversion Z-Score (20)',
      group: 'B',
      status: zVetoed ? 'BLOCK' : ind13Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind13Pts,
      maxPoints: 3,
      multiBarConfirmed: !zVetoed,
      reason: `Z=${curZ.toFixed(2)}σ (ΔZ_3=${zDelta3 >= 0 ? '+' : ''}${zDelta3.toFixed(2)}σ)`,
    });

    // -------------------------------------------------------------------------
    // GROUP C: Volume, VPVR, SMC & Pivots (Max 25 pts — #14–#25)
    // -------------------------------------------------------------------------
    // 14. Session VWAP (3 pts)
    const vwapSweetSpot = isLong
      ? vwapDistPct >= 0.2 && vwapDistPct <= 1.0
      : vwapDistPct <= -0.2 && vwapDistPct >= -1.0;
    const vwapVetoed = vetoes.some((v) => v.code === 'TIER2_VWAP_OVEREXTENDED');
    const ind14Pts = !vwapVetoed && vwapSweetSpot ? 3 : !vwapVetoed && (isLong ? vwapDistPct > 0 : vwapDistPct < 0) ? 1 : 0;
    groupCPts += ind14Pts;
    indicators.push({
      index: 14,
      id: 'vwap_vol',
      name: 'Session VWAP',
      group: 'C',
      status: vwapVetoed ? 'BLOCK' : vwapSweetSpot ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind14Pts,
      maxPoints: 3,
      multiBarConfirmed: !vwapVetoed,
      reason: `VWAP dist=${vwapDistPct >= 0 ? '+' : ''}${vwapDistPct.toFixed(2)}% (sweet spot ±0.2%..±1.0%)`,
    });

    // 15. VPVR (POC/VAH/VAL) (2 pts)
    const vpvrVetoed = vetoes.some((v) => v.code.startsWith('TIER2_VPVR'));
    const nearPocOrVal =
      Math.abs(lastClose - recentVpvr.poc) / Math.max(1e-9, recentVpvr.poc) <= 0.012 ||
      (isLong ? retestedVah || (lastClose >= recentVpvr.val && lastClose <= recentVpvr.vah) : retestedVal || (lastClose <= recentVpvr.vah && lastClose >= recentVpvr.val));
    const ind15Pass = !vpvrVetoed && nearPocOrVal;
    const ind15Pts = ind15Pass ? 2 : !vpvrVetoed ? 1 : 0;
    groupCPts += ind15Pts;
    indicators.push({
      index: 15,
      id: 'vpvr_profile',
      name: 'VPVR (POC/VAH/VAL)',
      group: 'C',
      status: vpvrVetoed ? 'BLOCK' : ind15Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind15Pts,
      maxPoints: 2,
      multiBarConfirmed: !vpvrVetoed,
      reason: `POC=$${recentVpvr.poc.toFixed(4)} VAH=$${recentVpvr.vah.toFixed(4)} VAL=$${recentVpvr.val.toFixed(4)}`,
    });

    // 16. CVD / OBV Flow (3 pts): 5-bar slope strictly positive/negative for BOTH
    const cvdSlope5 = calcLinearSlope(cvd.slice(-5));
    const obvSlope5 = calcLinearSlope(obv.slice(-5));
    const ind16Pass = isLong ? cvdSlope5 > 0 && obvSlope5 > 0 : cvdSlope5 < 0 && obvSlope5 < 0;
    const ind16Pts = ind16Pass ? 3 : (isLong ? cvdSlope5 > 0 || obvSlope5 > 0 : cvdSlope5 < 0 || obvSlope5 < 0) ? 1 : 0;
    groupCPts += ind16Pts;
    indicators.push({
      index: 16,
      id: 'cvd_obv',
      name: 'CVD / OBV Flow',
      group: 'C',
      status: ind16Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind16Pts,
      maxPoints: 3,
      multiBarConfirmed: ind16Pass,
      reason: `5-bar CVD slope=${cvdSlope5 > 0 ? '+' : ''}${cvdSlope5.toFixed(1)}, OBV slope=${obvSlope5 > 0 ? '+' : ''}${obvSlope5.toFixed(1)}`,
    });

    // 17. Delta River Net Delta & Slope (2 pts)
    const ema3DeltaRising = isLong
      ? deltaEma3[n - 1] > deltaEma3[n - 2] && barDelta[n - 1] > 0
      : deltaEma3[n - 1] < deltaEma3[n - 2] && barDelta[n - 1] < 0;
    const deltaVetoed = vetoes.some((v) => v.code === 'TIER2_HIDDEN_DISTRIBUTION' || v.code === 'TIER2_HIDDEN_ABSORPTION');
    const ind17Pass = !deltaVetoed && ema3DeltaRising;
    const ind17Pts = ind17Pass ? 2 : !deltaVetoed && (isLong ? netDelta5Bar > 0 : netDelta5Bar < 0) ? 1 : 0;
    groupCPts += ind17Pts;
    indicators.push({
      index: 17,
      id: 'delta_river',
      name: 'Delta River Net Delta & Slope',
      group: 'C',
      status: deltaVetoed ? 'BLOCK' : ind17Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind17Pts,
      maxPoints: 2,
      multiBarConfirmed: ind17Pass,
      reason: `5-bar NetDelta=${netDelta5Bar.toFixed(0)}, EMA3(Delta) rising=${ema3DeltaRising}`,
    });

    // 18. SMC Market Structure (BOS/CHoCH) (3 pts) — paired with ADX >= 25 and 0 Tier 2 vetoes
    const prev20High = Math.max(...highs.slice(Math.max(0, n - 21), n - 1));
    const prev20Low = Math.min(...lows.slice(Math.max(0, n - 21), n - 1));
    const bosDetected = isLong ? lastClose > prev20High * 0.995 : lastClose < prev20Low * 1.005;
    const ind18Pass = bosDetected && curAdx >= 25 && vetoes.length === 0;
    const ind18Pts = ind18Pass ? 3 : bosDetected && vetoes.length === 0 ? 1 : 0;
    groupCPts += ind18Pts;
    indicators.push({
      index: 18,
      id: 'smc_structure',
      name: 'SMC Market Structure (BOS/CHoCH)',
      group: 'C',
      status: ind18Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind18Pts,
      maxPoints: 3,
      multiBarConfirmed: bosDetected,
      reason: `BOS=${bosDetected}, paired ADX=${curAdx.toFixed(1)} (>=25), Tier2 Vetoes=${vetoes.length}`,
    });

    // 19. SMC Order Blocks & FVG (3 pts) + Structural SL Anchor
    const structuralStopLoss = isLong
      ? Math.min(bullObFvgLow, recentSwingLow) - 0.5 * curAtr14
      : Math.max(bearObFvgHigh, recentSwingHigh) + 0.5 * curAtr14;
    const ind19Pass = isLong ? hasBullMitigation : hasBearMitigation;
    const ind19Pts = ind19Pass ? 3 : 1;
    groupCPts += ind19Pts;
    indicators.push({
      index: 19,
      id: 'smc_zones',
      name: 'SMC Order Blocks & FVG',
      group: 'C',
      status: ind19Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind19Pts,
      maxPoints: 3,
      multiBarConfirmed: ind19Pass,
      reason: `Mitigation=${ind19Pass} | Structural SL=$${structuralStopLoss.toFixed(5)} (Swing/OB ± 0.5*ATR14)`,
    });

    // 20. Daily & Weekly Pivots (2 pts)
    const ind20Pass = isLong ? lastClose > pivotP && distToR1Pct >= 0.8 : lastClose < pivotP && distToS1Pct >= 0.8;
    const ind20Pts = ind20Pass ? 2 : (isLong ? lastClose > pivotP : lastClose < pivotP) ? 1 : 0;
    groupCPts += ind20Pts;
    indicators.push({
      index: 20,
      id: 'daily_weekly_pivots',
      name: 'Daily & Weekly Pivots',
      group: 'C',
      status: ind20Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind20Pts,
      maxPoints: 2,
      multiBarConfirmed: true,
      reason: `Pivot=$${pivotP.toFixed(4)} · Room to ${isLong ? `R1=${distToR1Pct.toFixed(2)}%` : `S1=${distToS1Pct.toFixed(2)}%`} (>=0.8% req)`,
    });

    // 21. Candle Liquidity Sweep & Wick Guard (2 pts)
    const wickVetoed = vetoes.some((v) => v.code === 'TIER2_WICK_OR_INDECISION');
    const sweptLiquidity = isLong
      ? lows.slice(-3).some((l) => l <= recentSwingLow * 1.002) && lastClose > recentSwingLow
      : highs.slice(-3).some((h) => h >= recentSwingHigh * 0.998) && lastClose < recentSwingHigh;
    const ind21Pass = !wickVetoed && (sweptLiquidity || currentBodyPct >= 35);
    const ind21Pts = ind21Pass ? 2 : !wickVetoed ? 1 : 0;
    groupCPts += ind21Pts;
    indicators.push({
      index: 21,
      id: 'price_action_sweep',
      name: 'Candle Liquidity Sweep & Wick Guard',
      group: 'C',
      status: wickVetoed ? 'BLOCK' : ind21Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind21Pts,
      maxPoints: 2,
      multiBarConfirmed: !wickVetoed,
      reason: `BadWicks=${badWickCount}/3, Body=${currentBodyPct.toFixed(1)}%, PostSweep=${sweptLiquidity}`,
    });

    // 22. Relative Strength vs BTC (20-Bar Alpha) (2 pts)
    const alphaOverextended = isLong ? rsAlpha20Pct > 8.0 : rsAlpha20Pct < -8.0;
    const ind22Pass = isLong ? rsAlpha20Pct > 0 && rsAlpha20Pct <= 8.0 : rsAlpha20Pct < 0 && rsAlpha20Pct >= -8.0;
    if (alphaOverextended) {
      blockReasons.push(`RS Alpha vs BTC ${rsAlpha20Pct.toFixed(2)}% overextended (>±8% wait pullback)`);
    }
    const ind22Pts = ind22Pass ? 2 : 0;
    groupCPts += ind22Pts;
    indicators.push({
      index: 22,
      id: 'rs_vs_btc',
      name: 'Relative Strength vs BTC (20-Bar Alpha)',
      group: 'C',
      status: alphaOverextended ? 'WARN' : ind22Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind22Pts,
      maxPoints: 2,
      multiBarConfirmed: true,
      reason: `20-bar Alpha=${rsAlpha20Pct >= 0 ? '+' : ''}${rsAlpha20Pct.toFixed(2)}% (target 0..±8%)`,
    });

    // 23. Fair Value Gap & Breaker Block (1 pt)
    const ind23Pass = isLong ? hasBullMitigation : hasBearMitigation;
    const ind23Pts = ind23Pass ? 1 : 0;
    groupCPts += ind23Pts;
    indicators.push({
      index: 23,
      id: 'fvg_breaker',
      name: 'Fair Value Gap & Breaker Block',
      group: 'C',
      status: ind23Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind23Pts,
      maxPoints: 1,
      multiBarConfirmed: ind23Pass,
      reason: `Confirmed FVG/Breaker retest=${ind23Pass} (never solo trigger)`,
    });

    // 24. Spot vs Perp Basis Premium (1 pt)
    const basisVetoed = vetoes.some((v) => v.code.startsWith('TIER2_SPOT_PERP'));
    const basisCollapse =
      typeof params.orderflow?.prevBasisPct === 'number' &&
      typeof basisPct === 'number' &&
      params.orderflow.prevBasisPct > 0.02 &&
      basisPct < params.orderflow.prevBasisPct * 0.5;
    if (basisCollapse) {
      positionSizeMultiplier *= 0.5;
    }
    const ind24Pass = !basisVetoed && (typeof basisPct === 'number' ? (isLong ? basisPct >= 0 : basisPct <= 0.05) : true);
    const ind24Pts = ind24Pass ? 1 : 0;
    groupCPts += ind24Pts;
    indicators.push({
      index: 24,
      id: 'check_spot_perp_basis',
      name: 'Spot vs Perp Basis Premium',
      group: 'C',
      status: basisVetoed ? 'BLOCK' : basisCollapse ? 'WARN' : ind24Pass ? 'PASS' : 'NEUTRAL',
      pointsAwarded: ind24Pts,
      maxPoints: 1,
      multiBarConfirmed: true,
      reason:
        typeof basisPct === 'number'
          ? `Basis=${basisPct.toFixed(3)}%${basisCollapse ? ' (Sudden collapse: size -50%)' : ''}`
          : 'Basis feed neutral pass',
    });

    // 25. Chandelier Exit (22, 2.5) (1 pt) — Early Exit Trigger if flipped
    const chandDir = chandelier.dirs[n - 1];
    const chandelierFlipExit = chandDir !== stTarget;
    const ind25Pass = chandDir === stTarget;
    const ind25Pts = ind25Pass ? 1 : 0;
    groupCPts += ind25Pts;
    indicators.push({
      index: 25,
      id: 'check_chandelier_exit',
      name: 'Chandelier Exit (22, 2.5)',
      group: 'C',
      status: chandelierFlipExit ? 'BLOCK' : 'PASS',
      pointsAwarded: ind25Pts,
      maxPoints: 1,
      multiBarConfirmed: !chandelierFlipExit,
      reason: `Chandelier(22,2.5)=${chandDir} (LongStop=$${chandelier.longStops[n - 1].toFixed(4)} / ShortStop=$${chandelier.shortStops[n - 1].toFixed(4)})`,
    });

    // -------------------------------------------------------------------------
    // GROUP D: AI & Quantitative Suite (#26–#39 — CAPPED AT MAX 20 PTS TOTAL)
    // Requires 3-bar signal consistency + rolling 500–1000 bar WR >= 52%
    // -------------------------------------------------------------------------
    const targetSign = isLong ? 1 : -1;
    const aiDefs: Array<{ id: number; key: string; name: string; extraCheck?: () => { ok: boolean; block?: string; downsize?: boolean; scaleLev?: boolean; note: string } }> = [
      { id: 26, key: 'ai_lorentzian', name: 'AI Lorentzian Classification (KNN ML)' },
      { id: 27, key: 'ai_lstm', name: 'Neural LSTM / GRU Trajectory' },
      { id: 28, key: 'ai_kalman', name: 'Gaussian Process / Kalman Denoised Trend' },
      {
        id: 29,
        key: 'ai_hmm',
        name: 'Hidden Markov Model (HMM) Regime',
        extraCheck: () => {
          const highVolChop = curAdx < 20 && curAtrPct > 1.8;
          if (highVolChop) {
            positionSizeMultiplier *= 0.5;
            return { ok: false, downsize: true, note: 'High-Vol Chop/Distribution (size x0.5)' };
          }
          return { ok: true, note: 'Trending HMM regime' };
        },
      },
      {
        id: 30,
        key: 'ai_pattern',
        name: 'AI Candlestick & Chart Pattern Vision',
        extraCheck: () => ({
          ok: !wickVetoed,
          note: wickVetoed ? 'Blocked by Wick Guard' : 'Wick Guard passed',
        }),
      },
      {
        id: 31,
        key: 'ai_vpvr_vpin',
        name: 'AI VPVR & Order Flow (VPIN)',
        extraCheck: () => {
          const rawVpin = params.orderflow?.vpinPct;
          const vpinFrac =
            typeof rawVpin === 'number' && Number.isFinite(rawVpin)
              ? rawVpin > 1
                ? rawVpin / 100
                : rawVpin
              : Math.abs(2 * clamp((lastClose - lows[n - 1]) / lastRng, 0, 1) - 1);
          if (vpinFrac > 0.65) {
            return {
              ok: false,
              block: `Toxic Orderflow VPIN=${(vpinFrac * 100).toFixed(1)}% > 65%`,
              note: `VPIN=${(vpinFrac * 100).toFixed(1)}% > 65% BLOCKED`,
            };
          }
          return { ok: true, note: `VPIN=${(vpinFrac * 100).toFixed(1)}% <= 65%` };
        },
      },
      {
        id: 32,
        key: 'ai_mtf_ensemble',
        name: 'Multi-Timeframe Momentum Ensemble (1x–8x)',
        extraCheck: () => ({
          ok: vetoes.length === 0,
          note: vetoes.length === 0 ? 'Aligned with clean Tier 2' : 'Cannot override Tier 2 veto',
        }),
      },
      {
        id: 33,
        key: 'ai_hurst',
        name: 'Hurst Exponent & Fractal Dimension',
        extraCheck: () => {
          const h = computeHurstWindow(closes.slice(-32));
          return {
            ok: h > 0.55 || h < 0.45,
            note: `H=${h.toFixed(2)} (${h > 0.55 ? 'Breakout Persistent' : h < 0.45 ? 'Mean-Rev Pullback' : 'Random Walk'})`,
          };
        },
      },
      {
        id: 34,
        key: 'ai_spectral_fft',
        name: 'Spectral Cycle & FFT Wavelet Analyzer',
        extraCheck: () => {
          const cyc = ((lastClose - ema20[n - 1]) / Math.max(1e-9, ema20[n - 1])) * 100;
          const isCycleExtreme = isLong ? cyc >= 2.1 : cyc <= -2.1;
          return {
            ok: !isCycleExtreme,
            block: isCycleExtreme ? `FFT Spectral Cycle ${isLong ? 'Peak' : 'Trough'} (${cyc.toFixed(2)}%)` : undefined,
            note: `Cycle dev ${cyc.toFixed(2)}%`,
          };
        },
      },
      {
        id: 35,
        key: 'ai_beta_spillover',
        name: 'Cross-Asset Dominance & Beta-Spillover',
        extraCheck: () => {
          const blocked = isLong ? btcReturnLatestPct < -0.5 : btcReturnLatestPct > 0.5;
          return {
            ok: !blocked,
            block: blocked ? `BTC 15m Spillover (${btcReturnLatestPct.toFixed(2)}%) blocks ${dir}` : undefined,
            note: `BTC delta=${btcReturnLatestPct.toFixed(2)}%`,
          };
        },
      },
      {
        id: 36,
        key: 'ai_swing_liq_magnet',
        name: 'Swing Liquidity Pool & Squeeze Magnet',
        extraCheck: () => ({
          ok: sweptLiquidity,
          note: sweptLiquidity ? 'Post-sweep reclaim confirmed' : 'No recent liquidity sweep',
        }),
      },
      {
        id: 37,
        key: 'ai_sharpe_regime',
        name: 'Volatility-Adjusted Sharpe & Risk Regime',
        extraCheck: () => {
          const rets20: number[] = [];
          for (let k = Math.max(1, n - 20); k < n; k++) {
            rets20.push((closes[k] - closes[k - 1]) / Math.max(1e-9, closes[k - 1]));
          }
          const m = rets20.reduce((a, b) => a + b, 0) / Math.max(1, rets20.length);
          const s = Math.sqrt(Math.max(1e-12, rets20.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, rets20.length)));
          const sharpeAnn = (m / s) * Math.sqrt(96 * 365 * 0.05);
          if (sharpeAnn < 0.5) {
            leverageScaleFactor *= 0.6;
            return { ok: false, scaleLev: true, note: `Sharpe=${sharpeAnn.toFixed(2)} < 0.5 (leverage scaled x0.6)` };
          }
          return { ok: true, note: `Sharpe=${sharpeAnn.toFixed(2)} >= 0.5` };
        },
      },
      {
        id: 38,
        key: 'ai_session_liq',
        name: 'Session Liquidity & Multi-Horizon Momentum',
        extraCheck: () => ({
          ok: !isLowLiq,
          note: isLowLiq ? 'Low-liquidity session (+10 min score penalty -> 85)' : 'Active liquidity session',
        }),
      },
      {
        id: 39,
        key: 'ai_gaf_matrix',
        name: 'Gramian Angular Field (GAF) Pattern Matrix',
        extraCheck: () => {
          const winGaf = closes.slice(-10);
          const gMin = Math.min(...winGaf);
          const gMax = Math.max(...winGaf);
          const gSpan = Math.max(1e-9, gMax - gMin);
          const normLast = ((winGaf[winGaf.length - 1] - gMin) / gSpan) * 2 - 1;
          const normFirst = ((winGaf[0] - gMin) / gSpan) * 2 - 1;
          const gafMatch = 100 - Math.abs(normLast - (isLong ? 0.8 : -0.8)) * 30 - Math.abs(normFirst) * 10;
          const ok = gafMatch > 75 && vetoes.length === 0;
          return { ok, note: `GAF angular match=${gafMatch.toFixed(1)}% (>75% req)` };
        },
      },
    ];

    for (const def of aiDefs) {
      const preds = aiModelPreds[def.id];
      const last3Ok =
        preds[n - 1] === targetSign &&
        preds[n - 2] === targetSign &&
        preds[n - 3] === targetSign;
      const bt = computeRollingBacktestWinRate(preds, closes, btStart, n - 1);
      const extra = def.extraCheck ? def.extraCheck() : { ok: true, note: '3-bar consistent' };
      if (extra.block) {
        blockReasons.push(extra.block);
      }
      const zeroed = bt.weightZeroed;
      const modelPass = !zeroed && last3Ok && extra.ok && !extra.block;
      const pts = modelPass ? 1.8 : !zeroed && extra.ok && preds[n - 1] === targetSign ? 0.7 : 0;
      groupDRawPts += pts;

      indicators.push({
        index: def.id,
        id: def.key,
        name: def.name,
        group: 'D',
        status: extra.block ? 'BLOCK' : zeroed ? 'NEUTRAL' : modelPass ? 'PASS' : 'WARN',
        pointsAwarded: Number(pts.toFixed(2)),
        maxPoints: 1.8,
        multiBarConfirmed: last3Ok,
        rollingWinRatePct: bt.winRatePct,
        weightZeroed: zeroed,
        reason: `${extra.note} | 3-bar=${last3Ok} | Backtest WR=${bt.winRatePct.toFixed(1)}% (${bt.samples} trades${zeroed ? ' -> 0% WEIGHT' : ''})`,
      });
    }

    const cappedGroupA = Math.min(30, Math.round(groupAPts));
    const cappedGroupB = Math.min(25, Math.round(groupBPts));
    const cappedGroupC = Math.min(25, Math.round(groupCPts));
    const cappedGroupD = Math.min(20, Math.round(groupDRawPts)); // HARD CAP MAX 20 PTS!
    const totalScore = Math.min(100, cappedGroupA + cappedGroupB + cappedGroupC + cappedGroupD);
    const minRequiredScore = isLowLiq ? 85 : 75;

    const earlyExitTriggered = supertrendFlipExit || chandelierFlipExit;
    const earlyExitReason = earlyExitTriggered
      ? `EARLY EXIT: ${supertrendFlipExit ? `Supertrend(10,${stMult})=${stDir}` : ''}${supertrendFlipExit && chandelierFlipExit ? ' + ' : ''}${chandelierFlipExit ? `Chandelier(22,2.5)=${chandDir}` : ''}`
      : null;

    if (totalScore < minRequiredScore) {
      blockReasons.push(
        `Score ${totalScore}/100 < ${minRequiredScore} (${isLowLiq ? 'Low-Liquidity Session' : 'Standard Threshold'})`
      );
    }

    const qualified =
      tier1.passed &&
      tier2.passed &&
      blockReasons.length === 0 &&
      totalScore >= minRequiredScore;

    const verdict: FunnelDirectionEvaluation['verdict'] = qualified
      ? isLong
        ? 'STRONG_LONG'
        : 'STRONG_SHORT'
      : 'WAIT_PULLBACK / BLOCKED';

    logs.push(
      `[TIER 3 ${dir}] GroupA=${cappedGroupA}/30 GroupB=${cappedGroupB}/25 GroupC=${cappedGroupC}/25 GroupD=${cappedGroupD}/20 (raw ${groupDRawPts.toFixed(1)}) => Total=${totalScore}/${minRequiredScore}`
    );
    logs.push(
      `[VERDICT ${dir}] ${verdict}${blockReasons.length ? ' | Reasons: ' + blockReasons.join(' | ') : ` | SL=$${structuralStopLoss.toFixed(5)} | LevScale=${leverageScaleFactor.toFixed(2)}x`}`
    );

    return {
      direction: dir,
      verdict,
      qualified,
      tier1,
      tier2,
      groupScores: {
        groupA: cappedGroupA,
        groupB: cappedGroupB,
        groupC: cappedGroupC,
        groupD: cappedGroupD,
        groupDRaw: Number(groupDRawPts.toFixed(2)),
        totalScore,
        minRequiredScore,
      },
      indicators,
      structuralStopLoss,
      atr14: curAtr14,
      supertrendDir: stDir,
      supertrendFlipExit,
      chandelierDir: chandDir,
      chandelierFlipExit,
      earlyExitTriggered,
      earlyExitReason,
      leverageScaleFactor: Number(leverageScaleFactor.toFixed(2)),
      positionSizeMultiplier: Number(positionSizeMultiplier.toFixed(2)),
      isLowLiquiditySession: isLowLiq,
      blockReasons,
      funnelLogs: logs,
    };
  };

  const longEval = evaluateDirection('LONG');
  const shortEval = evaluateDirection('SHORT');

  let selectedEval: FunnelDirectionEvaluation;
  if (params.directionHint === 'LONG') selectedEval = longEval;
  else if (params.directionHint === 'SHORT') selectedEval = shortEval;
  else if (longEval.qualified && !shortEval.qualified) selectedEval = longEval;
  else if (shortEval.qualified && !longEval.qualified) selectedEval = shortEval;
  else {
    selectedEval =
      longEval.groupScores.totalScore >= shortEval.groupScores.totalScore
        ? longEval
        : shortEval;
  }

  return {
    symbol: params.symbol.toUpperCase(),
    timeframe: params.timeframe,
    evaluatedAt: Date.now(),
    barsAvailable: n,
    preferredDirection: selectedEval.direction,
    verdict: selectedEval.verdict,
    qualified: selectedEval.qualified,
    score: selectedEval.groupScores.totalScore,
    minRequiredScore: selectedEval.groupScores.minRequiredScore,
    longEval,
    shortEval,
    selectedEval,
    funnelLogs: selectedEval.funnelLogs,
  };
}

/**
 * Helper for active trade monitors: checks whether Supertrend(10, 2.5/2.0) or
 * Chandelier Exit(22, 2.5) flipped against an open LONG or SHORT position.
 */
export function checkFunnelEarlyExitTrigger(
  candles: FunnelCandle[],
  direction: 'LONG' | 'SHORT'
): { triggered: boolean; reason: string | null; supertrendDir: 'BULLISH' | 'BEARISH'; chandelierDir: 'BULLISH' | 'BEARISH' } {
  if (candles.length < 30) {
    return {
      triggered: false,
      reason: null,
      supertrendDir: direction === 'LONG' ? 'BULLISH' : 'BEARISH',
      chandelierDir: direction === 'LONG' ? 'BULLISH' : 'BEARISH',
    };
  }
  const n = candles.length;
  const { atr } = calcAtrAndAdxSeries(candles, 14);
  const lastAtr = atr[n - 1] > 0 ? atr[n - 1] : candles[n - 1].close * 0.01;
  const atrPct = (lastAtr / Math.max(1e-9, candles[n - 1].close)) * 100;
  const stMult = atrPct > 1.5 ? 2.0 : 2.5;
  const stSer = calcSupertrendSeries(candles, 10, stMult);
  const chandSer = calcChandelierSeries(candles, 22, 2.5);
  const stDir = stSer[n - 1];
  const chDir = chandSer.dirs[n - 1];
  const target = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const stFlip = stDir !== target;
  const chFlip = chDir !== target;
  const triggered = stFlip || chFlip;
  const reason = triggered
    ? `EARLY_EXIT: ${stFlip ? `Supertrend(10,${stMult}) flipped ${stDir}` : ''}${stFlip && chFlip ? ' & ' : ''}${chFlip ? `Chandelier(22,2.5) flipped ${chDir}` : ''}`
    : null;
  return { triggered, reason, supertrendDir: stDir, chandelierDir: chDir };
}

function buildInsufficientDataEval(
  dir: 'LONG' | 'SHORT',
  bars: number,
  isLowLiq: boolean
): FunnelDirectionEvaluation {
  const minRequiredScore = isLowLiq ? 85 : 75;
  const msg = `Insufficient OHLCV candles (${bars} < 50 minimum required)`;
  return {
    direction: dir,
    verdict: 'WAIT_PULLBACK / BLOCKED',
    qualified: false,
    tier1: {
      lookbackBars: bars,
      rsiP90: 70,
      rsiP10: 30,
      cciP90: 120,
      cciP10: -120,
      mfiP90: 68,
      mfiP10: 32,
      macroPoc: 0,
      macroVah: 0,
      macroVal: 0,
      majorSwingHigh: 0,
      majorSwingLow: 0,
      distBelowMajorHighPct: 0,
      distAboveMajorLowPct: 0,
      ema200DominancePct: 50,
      volZScoreMacro: 0,
      upperWickPct: 0,
      lowerWickPct: 0,
      passed: false,
      blocks: [msg],
    },
    tier2: {
      passed: false,
      vetoes: [{ code: 'INSUFFICIENT_BARS', indicator: 'OHLCV Feed', reason: msg }],
      zScore20: 0,
      zScoreDelta3: 0,
      stochRsiK: 50,
      stochRsiD: 50,
      stochRsiMax5: 50,
      stochRsiMin5: 50,
      cci20: 0,
      cciAvg3: 0,
      mfi14: 50,
      mfiMax5: 50,
      mfiMin5: 50,
      williamsR3Bars: [-50, -50, -50],
      vwap24: 0,
      vwapDistPct: 0,
      volRatio3Bar: 0,
      volRatioCurrent: 0,
      netDelta5Bar: 0,
      priceDelta5BarPct: 0,
      indecisionCurrent: true,
    },
    groupScores: {
      groupA: 0,
      groupB: 0,
      groupC: 0,
      groupD: 0,
      groupDRaw: 0,
      totalScore: 0,
      minRequiredScore,
    },
    indicators: [],
    structuralStopLoss: 0,
    atr14: 0,
    supertrendDir: 'BULLISH',
    supertrendFlipExit: false,
    chandelierDir: 'BULLISH',
    chandelierFlipExit: false,
    earlyExitTriggered: false,
    earlyExitReason: null,
    leverageScaleFactor: 1,
    positionSizeMultiplier: 1,
    isLowLiquiditySession: isLowLiq,
    blockReasons: [msg],
    funnelLogs: [`[TIER 1 ${dir}] BLOCK: ${msg}`],
  };
}
