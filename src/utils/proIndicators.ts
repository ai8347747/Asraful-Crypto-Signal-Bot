/**
 * Pro-Level Institutional Crypto Indicators Suite
 * Pure mathematical implementations on real OHLCV candles designed to eliminate
 * chop-market losses, anti-chase overextended pumps/dumps, and confirm genuine
 * high-probability institutional trend continuations:
 *   1. Hull Moving Average (HMA 21 / 55) — ultra-low-lag slope & alignment
 *   2. Stochastic RSI (14, 3, 3) — pullback trigger & overbought/oversold exhaustion guard
 *   3. Commodity Channel Index (CCI 20) — momentum expansion vs climax exhaustion
 *   4. Williams %R (14) — institutional swing exhaustion detector
 *   5. Choppiness Index (CHOP 14) — hard sideways-chop veto (>58 = chop trap)
 *   6. Kaufman Efficiency Ratio (KER 14) — directional signal-to-noise purity
 *   7. Mean-Reversion Z-Score (20) — anti-chase filter (|Z| > 2.15 blocks chasing)
 *   8. Relative Strength vs BTC (RS-BTC 20) — alpha outperformance / underperformance
 *   9. Candle Price Action & Liquidity Sweep — body conviction & rejection wick check
 */

import type { TechnicalCandle } from './technicalEngine.ts';

export interface ProIndicatorsSnapshot {
  hma21: number;
  hma21Prev: number;
  hma55: number;
  hmaBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  stochRsiK: number;
  stochRsiD: number;
  stochRsiBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  cci20: number;
  cciBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  williamsR14: number;
  williamsBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  choppiness14: number;
  isChoppyMarket: boolean;
  ker14: number;
  zScore20: number;
  zScoreVolRatio: number;
  zScoreStatusLabel: string;
  isOverextendedChase: boolean;
  rsVsBtcPct: number | null;
  rsVsBtcBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  candleBodyRatio: number;
  upperWickRatio: number;
  lowerWickRatio: number;
  priceActionBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  priceActionLabel: string;
  rsi14: number;
  rsiSlope?: number;
  mfi14: number;
  stochRsiKPrev?: number;
  cciSlope?: number;
  williamsRPrev?: number;
}

function calcWma(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(values[0] || 0);
  if (n < period || period <= 1) return values.slice();
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < period; k++) {
      sum += values[i - period + 1 + k] * (k + 1);
    }
    out[i] = sum / denom;
  }
  return out;
}

function calcHma(closes: number[], period: number): number[] {
  if (closes.length < period + 4) return closes.slice();
  const half = Math.max(2, Math.floor(period / 2));
  const sqrtP = Math.max(2, Math.round(Math.sqrt(period)));
  const wmaHalf = calcWma(closes, half);
  const wmaFull = calcWma(closes, period);
  const diff = closes.map((_, i) => 2 * wmaHalf[i] - wmaFull[i]);
  return calcWma(diff, sqrtP);
}

function calcRsiSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss += Math.abs(d);
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcMfi14(candles: TechnicalCandle[], period = 14): number {
  const n = candles.length;
  if (n <= period) return 50;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = n - period; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tp = (c.high + c.low + c.close) / 3;
    const prevTp = (p.high + p.low + p.close) / 3;
    const rmf = tp * (c.volume || 0);
    if (tp > prevTp) posFlow += rmf;
    else if (tp < prevTp) negFlow += rmf;
  }
  if (negFlow === 0) return posFlow === 0 ? 50 : 100;
  const ratio = posFlow / negFlow;
  return Number((100 - 100 / (1 + ratio)).toFixed(1));
}

export function computeProIndicators(
  candles: TechnicalCandle[],
  btcCandles?: TechnicalCandle[]
): ProIndicatorsSnapshot {
  // Use confirmed closed candles (excluding currently forming bar when >= 65 bars)
  const closed = candles.length >= 65 ? candles.slice(0, -1) : candles;
  const n = closed.length;
  const last = closed[n - 1] || { open: 1, high: 1, low: 1, close: 1, volume: 0, time: 0 };
  const prev = closed[n - 2] || last;
  const closes = closed.map((c) => c.close);

  // 1. Hull Moving Average (HMA 21 / 55)
  const hma21Arr = calcHma(closes, 21);
  const hma55Arr = calcHma(closes, 55);
  const hma21 = hma21Arr[n - 1] || last.close;
  const hma21Prev = hma21Arr[Math.max(0, n - 2)] || hma21;
  const hma55 = hma55Arr[n - 1] || last.close;
  const hmaBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    last.close > hma21 && hma21 > hma21Prev && hma21 >= hma55
      ? 'BULLISH'
      : last.close < hma21 && hma21 < hma21Prev && hma21 <= hma55
      ? 'BEARISH'
      : 'NEUTRAL';

  // 2. Stochastic RSI (14, 3, 3)
  const rsiSeries = calcRsiSeries(closes, 14);
  const stochRaw = new Array<number>(n).fill(50);
  for (let i = 14; i < n; i++) {
    const win = rsiSeries.slice(Math.max(0, i - 13), i + 1);
    const lo = Math.min(...win);
    const hi = Math.max(...win);
    stochRaw[i] = hi > lo ? ((rsiSeries[i] - lo) / (hi - lo)) * 100 : 50;
  }
  const kArr = new Array<number>(n).fill(50);
  for (let i = 2; i < n; i++) {
    kArr[i] = (stochRaw[i] + stochRaw[i - 1] + stochRaw[i - 2]) / 3;
  }
  const dArr = new Array<number>(n).fill(50);
  for (let i = 4; i < n; i++) {
    dArr[i] = (kArr[i] + kArr[i - 1] + kArr[i - 2]) / 3;
  }
  const stochRsiK = Number((kArr[n - 1] ?? 50).toFixed(1));
  const stochRsiKPrev = Number((kArr[Math.max(0, n - 2)] ?? stochRsiK).toFixed(1));
  const stochRsiD = Number((dArr[n - 1] ?? 50).toFixed(1));
  const kSlope = stochRsiK - stochRsiKPrev;
  // Require BOTH zone and slope/cross alignment so rolling-over overbought never votes BULLISH
  const stochRsiBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
    stochRsiK >= 92 && kSlope < 0 && stochRsiK < stochRsiD
      ? 'BLOCKED'
      : stochRsiK <= 8 && kSlope > 0 && stochRsiK > stochRsiD
      ? 'BLOCKED'
      : stochRsiK > stochRsiD && kSlope >= -0.5 && stochRsiK <= 88
      ? 'BULLISH'
      : stochRsiK < stochRsiD && kSlope <= 0.5 && stochRsiK >= 12
      ? 'BEARISH'
      : stochRsiK > 55 && kSlope > 1.5 && stochRsiK <= 85
      ? 'BULLISH'
      : stochRsiK < 45 && kSlope < -1.5 && stochRsiK >= 15
      ? 'BEARISH'
      : 'NEUTRAL';

  // 3. CCI (20) — Standard Lambert momentum rules with slope confirmation (prevents calling falling +200 -> +80 BULLISH)
  const calcCciAt = (endIdx: number): number => {
    if (endIdx < 19) return 0;
    const tps: number[] = [];
    for (let i = endIdx - 19; i <= endIdx; i++) {
      tps.push((closed[i].high + closed[i].low + closed[i].close) / 3);
    }
    const smaTp = tps.reduce((a, b) => a + b, 0) / tps.length;
    const meanDev = tps.reduce((a, v) => a + Math.abs(v - smaTp), 0) / tps.length;
    return meanDev > 1e-12 ? (tps[tps.length - 1] - smaTp) / (0.015 * meanDev) : 0;
  };
  const cci20 = n >= 20 ? calcCciAt(n - 1) : 0;
  const cci20Prev = n >= 21 ? calcCciAt(n - 2) : cci20;
  const cciSlope = Number((cci20 - cci20Prev).toFixed(1));
  const cciBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
    Math.abs(cci20) >= 245
      ? 'BLOCKED'
      : cci20 >= 25 && (cciSlope >= -15 || cci20 >= 100) && cci20 <= 210
      ? 'BULLISH'
      : cci20 <= -25 && (cciSlope <= 15 || cci20 <= -100) && cci20 >= -210
      ? 'BEARISH'
      : 'NEUTRAL';

  // 4. Williams %R (14) — Require directional momentum slope (avoids calling -10 rolling over BULLISH)
  const calcWrAt = (endIdx: number): number => {
    if (endIdx < 13) return -50;
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = endIdx - 13; i <= endIdx; i++) {
      if (closed[i].high > hh) hh = closed[i].high;
      if (closed[i].low < ll) ll = closed[i].low;
    }
    return hh > ll ? ((hh - closed[endIdx].close) / (hh - ll)) * -100 : -50;
  };
  const williamsR14 = n >= 14 ? calcWrAt(n - 1) : -50;
  const williamsRPrev = n >= 15 ? calcWrAt(n - 2) : williamsR14;
  const wrSlope = williamsR14 - williamsRPrev;
  const williamsBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    williamsR14 > -48 && williamsR14 <= -10 && wrSlope >= -4
      ? 'BULLISH'
      : williamsR14 < -52 && williamsR14 >= -90 && wrSlope <= 4
      ? 'BEARISH'
      : williamsR14 <= -80 && wrSlope > 6
      ? 'BULLISH'
      : williamsR14 >= -20 && wrSlope < -6
      ? 'BEARISH'
      : 'NEUTRAL';

  // 5. Choppiness Index (CHOP 14) — >58 indicates range-bound chop trap
  let choppiness14 = 48;
  if (n >= 16) {
    const len = 14;
    let trSum = 0;
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = n - len; i < n; i++) {
      const c = closed[i];
      const p = closed[i - 1];
      const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
      trSum += tr;
      if (c.high > hh) hh = c.high;
      if (c.low < ll) ll = c.low;
    }
    const span = Math.max(1e-9, hh - ll);
    choppiness14 = Math.min(88, Math.max(12, (100 * Math.log10(Math.max(1.01, trSum / span))) / Math.log10(len)));
  }
  const isChoppyMarket = choppiness14 >= 61.8;

  // 6. Kaufman Efficiency Ratio (KER 14)
  let ker14 = 0.45;
  if (n >= 15) {
    const net = Math.abs(closes[n - 1] - closes[n - 15]);
    let volSum = 0;
    for (let i = n - 14; i < n; i++) {
      volSum += Math.abs(closes[i] - closes[i - 1]);
    }
    ker14 = volSum > 1e-12 ? Math.min(1, Math.max(0, net / volSum)) : 0;
  }

  // 7. Mean-Reversion Z-Score (20) — prevents buying parabolic climax / >+2.0σ + >5x vol exhaustion or shorting capitulation wick
  let zScore20 = 0;
  if (n >= 20) {
    const slice = closes.slice(-20);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((a, v) => a + (v - mean) ** 2, 0) / slice.length;
    const std = Math.sqrt(Math.max(1e-12, variance));
    zScore20 = (last.close - mean) / std;
  }
  const volSlice20 = closed.slice(Math.max(0, n - 21), Math.max(1, n - 1));
  const avgVol20 = volSlice20.reduce((s, c) => s + (c.volume || 0), 0) / Math.max(1, volSlice20.length);
  const zScoreVolRatio = avgVol20 > 0 ? last.volume / avgVol20 : 1;
  const isZPumpExhaustion = zScore20 > 2.0 && zScoreVolRatio > 5.0;
  const isZDumpExhaustion = zScore20 < -2.0 && zScoreVolRatio > 5.0;
  const isOverextendedChase = Math.abs(zScore20) >= 2.6 || isZPumpExhaustion || isZDumpExhaustion;
  const zScoreStatusLabel = isZPumpExhaustion
    ? 'Overextended Exhausted Pump Warning'
    : isZDumpExhaustion
    ? 'Capitulation Flush Exhaustion Warning'
    : Math.abs(zScore20) >= 2.6
    ? 'Extreme Climax Block'
    : Math.abs(zScore20) > 2.0
    ? 'Extended Beyond 2.0σ Caution'
    : Math.abs(zScore20) > 0.25
    ? 'Healthy Trend Band'
    : 'Equilibrium Band';

  // 8. Relative Strength vs BTC (20-bar Alpha)
  let rsVsBtcPct: number | null = null;
  if (btcCandles && btcCandles.length >= 22 && n >= 21) {
    const coinRet = ((closes[n - 1] - closes[n - 21]) / Math.max(1e-9, closes[n - 21])) * 100;
    const btcClosed = btcCandles.slice(0, -1);
    const bn = btcClosed.length;
    const btcRet =
      ((btcClosed[bn - 1].close - btcClosed[bn - 21].close) / Math.max(1e-9, btcClosed[bn - 21].close)) * 100;
    if (Number.isFinite(coinRet) && Number.isFinite(btcRet)) {
      rsVsBtcPct = Number((coinRet - btcRet).toFixed(2));
    }
  }
  const rsVsBtcBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    rsVsBtcPct === null
      ? 'NEUTRAL'
      : rsVsBtcPct >= 0.45
      ? 'BULLISH'
      : rsVsBtcPct <= -0.45
      ? 'BEARISH'
      : 'NEUTRAL';

  // 9. Candle Price Action & Liquidity Sweep Conviction
  const range = Math.max(1e-9, last.high - last.low);
  const body = Math.abs(last.close - last.open);
  const candleBodyRatio = Number((body / range).toFixed(2));
  const upperWickRatio = Number(((last.high - Math.max(last.open, last.close)) / range).toFixed(2));
  const lowerWickRatio = Number(((Math.min(last.open, last.close) - last.low) / range).toFixed(2));

  const isGreen = last.close > last.open;
  const isRed = last.close < last.open;
  const bullSweep = isGreen && lowerWickRatio >= 0.35 && upperWickRatio <= 0.32 && last.close > prev.open;
  const bearSweep = isRed && upperWickRatio >= 0.35 && lowerWickRatio <= 0.32 && last.close < prev.open;
  const bullConviction = isGreen && candleBodyRatio >= 0.42 && upperWickRatio <= 0.38;
  const bearConviction = isRed && candleBodyRatio >= 0.42 && lowerWickRatio <= 0.38;
  const extremeRejectionTrap =
    (isGreen && upperWickRatio >= 0.68) || (isRed && lowerWickRatio >= 0.68);

  let priceActionBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' = 'NEUTRAL';
  let priceActionLabel = 'Indecision Bar';
  if (extremeRejectionTrap) {
    priceActionBias = 'BLOCKED';
    priceActionLabel = isGreen ? 'Upper Wick Exhaustion' : 'Lower Wick Absorption';
  } else if (bullSweep) {
    priceActionBias = 'BULLISH';
    priceActionLabel = 'Bullish Liquidity Sweep';
  } else if (bearSweep) {
    priceActionBias = 'BEARISH';
    priceActionLabel = 'Bearish Liquidity Sweep';
  } else if (bullConviction) {
    priceActionBias = 'BULLISH';
    priceActionLabel = 'Bullish Impulse Close';
  } else if (bearConviction) {
    priceActionBias = 'BEARISH';
    priceActionLabel = 'Bearish Impulse Close';
  }

  const rsi14 = Number((rsiSeries[n - 1] ?? 50).toFixed(1));
  const rsiPrev = Number((rsiSeries[Math.max(0, n - 2)] ?? rsi14).toFixed(1));
  const rsiSlope = Number((rsi14 - rsiPrev).toFixed(2));
  const mfi14 = calcMfi14(closed, 14);

  return {
    hma21,
    hma21Prev,
    hma55,
    hmaBias,
    stochRsiK,
    stochRsiD,
    stochRsiBias,
    cci20: Number(cci20.toFixed(1)),
    cciBias,
    williamsR14: Number(williamsR14.toFixed(1)),
    williamsBias,
    choppiness14: Number(choppiness14.toFixed(1)),
    isChoppyMarket,
    ker14: Number(ker14.toFixed(2)),
    zScore20: Number(zScore20.toFixed(2)),
    zScoreVolRatio: Number(zScoreVolRatio.toFixed(2)),
    zScoreStatusLabel,
    isOverextendedChase,
    rsVsBtcPct,
    rsVsBtcBias,
    candleBodyRatio,
    upperWickRatio,
    lowerWickRatio,
    priceActionBias,
    priceActionLabel,
    rsi14,
    rsiSlope,
    mfi14,
    stochRsiKPrev,
    cciSlope,
    williamsRPrev: Number(williamsRPrev.toFixed(1)),
  };
}

export interface ClimaxExhaustionGateResult {
  blocked: boolean;
  code?: 'CLIMAX_EXHAUSTION_BLOCKED';
  flags: string[];
  flagCount: number;
  volumeRatio: number;
  isClimaxVolume: boolean;
  rsi14: number;
  mfi14: number;
  cci20: number;
  williamsR14: number;
  stochRsiK: number;
  reason?: string;
}

/**
 * Rule 3: Climax Exhaustion Veto (Oversold SHORT / Overbought LONG)
 * Flags:
 *   SHORT (Oversold): RSI < 32, WR < -80, CCI < -120, MFI < 32, StochRSI %K < 15
 *   LONG (Overbought): RSI > 68, WR > -20, CCI > 120, MFI > 68, StochRSI %K > 85
 * Blocks entry immediately as CLIMAX_EXHAUSTION_BLOCKED if >= 2 exhaustion flags
 * are active AND Volume >= 2.0 * SMA(20).
 */
export function evaluateClimaxExhaustionGate(params: {
  direction: 'LONG' | 'SHORT';
  candles?: TechnicalCandle[];
  rsi14?: number | null;
  mfi14?: number | null;
  cci20?: number | null;
  williamsR14?: number | null;
  stochRsiK?: number | null;
  volumeRatio?: number | null;
}): ClimaxExhaustionGateResult {
  const { direction, candles } = params;
  const needSnap =
    candles &&
    candles.length >= 22 &&
    (typeof params.rsi14 !== 'number' ||
      !Number.isFinite(params.rsi14) ||
      typeof params.mfi14 !== 'number' ||
      !Number.isFinite(params.mfi14) ||
      typeof params.cci20 !== 'number' ||
      !Number.isFinite(params.cci20) ||
      typeof params.williamsR14 !== 'number' ||
      !Number.isFinite(params.williamsR14) ||
      typeof params.stochRsiK !== 'number' ||
      !Number.isFinite(params.stochRsiK) ||
      typeof params.volumeRatio !== 'number' ||
      !Number.isFinite(params.volumeRatio));

  const snap = needSnap && candles ? computeProIndicators(candles) : null;

  const rsi14 =
    typeof params.rsi14 === 'number' && Number.isFinite(params.rsi14)
      ? params.rsi14
      : snap?.rsi14 ?? 50;
  const mfi14 =
    typeof params.mfi14 === 'number' && Number.isFinite(params.mfi14)
      ? params.mfi14
      : snap?.mfi14 ?? 50;
  const cci20 =
    typeof params.cci20 === 'number' && Number.isFinite(params.cci20)
      ? params.cci20
      : snap?.cci20 ?? 0;
  const williamsR14 =
    typeof params.williamsR14 === 'number' && Number.isFinite(params.williamsR14)
      ? params.williamsR14
      : snap?.williamsR14 ?? -50;
  const stochRsiK =
    typeof params.stochRsiK === 'number' && Number.isFinite(params.stochRsiK)
      ? params.stochRsiK
      : snap?.stochRsiK ?? 50;
  const volumeRatio =
    typeof params.volumeRatio === 'number' && Number.isFinite(params.volumeRatio)
      ? params.volumeRatio
      : snap?.zScoreVolRatio ?? 1;

  const flags: string[] = [];
  if (direction === 'SHORT') {
    if (rsi14 < 32) flags.push(`RSI ${rsi14.toFixed(1)} < 32`);
    if (williamsR14 < -80) flags.push(`WR ${williamsR14.toFixed(1)} < -80`);
    if (cci20 < -120) flags.push(`CCI ${cci20.toFixed(1)} < -120`);
    if (mfi14 < 32) flags.push(`MFI ${mfi14.toFixed(1)} < 32`);
    if (stochRsiK < 15) flags.push(`StochRSI %K ${stochRsiK.toFixed(1)} < 15`);
  } else {
    if (rsi14 > 68) flags.push(`RSI ${rsi14.toFixed(1)} > 68`);
    if (williamsR14 > -20) flags.push(`WR ${williamsR14.toFixed(1)} > -20`);
    if (cci20 > 120) flags.push(`CCI ${cci20.toFixed(1)} > 120`);
    if (mfi14 > 68) flags.push(`MFI ${mfi14.toFixed(1)} > 68`);
    if (stochRsiK > 85) flags.push(`StochRSI %K ${stochRsiK.toFixed(1)} > 85`);
  }

  const isClimaxVolume = volumeRatio >= 2.0;
  const blocked = flags.length >= 2 && isClimaxVolume;
  const code = blocked ? ('CLIMAX_EXHAUSTION_BLOCKED' as const) : undefined;
  const reason = blocked
    ? `CLIMAX_EXHAUSTION_BLOCKED (${direction}): ${flags.join(', ')} with ${volumeRatio.toFixed(2)}x climax volume (>=2.0x SMA20)`
    : undefined;

  return {
    blocked,
    code,
    flags,
    flagCount: flags.length,
    volumeRatio: Number(volumeRatio.toFixed(2)),
    isClimaxVolume,
    rsi14,
    mfi14,
    cci20,
    williamsR14,
    stochRsiK,
    reason,
  };
}

export interface MarketBreadthSnapshot {
  bullPct: number;
  bearPct: number | null;
  longCount?: number;
  shortCount?: number;
  total?: number;
  updatedAt: number;
}

let globalMarketBreadthSnapshot: MarketBreadthSnapshot | null = null;

export function setGlobalMarketBreadthSnapshot(snapshot: {
  bullPct: number;
  bearPct?: number | null;
  longCount?: number;
  shortCount?: number;
  total?: number;
}): void {
  if (!Number.isFinite(snapshot.bullPct)) return;
  const clampedBull = Math.max(0, Math.min(100, snapshot.bullPct));
  const clampedBear =
    typeof snapshot.bearPct === 'number' && Number.isFinite(snapshot.bearPct)
      ? Math.max(0, Math.min(100, snapshot.bearPct))
      : null;
  globalMarketBreadthSnapshot = {
    bullPct: Number(clampedBull.toFixed(1)),
    bearPct: clampedBear !== null ? Number(clampedBear.toFixed(1)) : null,
    longCount: snapshot.longCount,
    shortCount: snapshot.shortCount,
    total: snapshot.total,
    updatedAt: Date.now(),
  };
}

export function getGlobalMarketBreadthSnapshot(maxAgeMs = 15 * 60 * 1000): MarketBreadthSnapshot | null {
  if (!globalMarketBreadthSnapshot) return null;
  if (Date.now() - globalMarketBreadthSnapshot.updatedAt > maxAgeMs) return null;
  return globalMarketBreadthSnapshot;
}

/**
 * Rule 2: Market Breadth Conflict Guard
 * - Do NOT open SHORT when overall Market Breadth >= 70% Bull.
 * - Do NOT open LONG when overall Market Breadth >= 70% Bear.
 */
export function evaluateMarketBreadthConflict(params: {
  direction: 'LONG' | 'SHORT';
  bullPct?: number | null;
  bearPct?: number | null;
}): {
  blocked: boolean;
  bullPct: number | null;
  bearPct: number | null;
  reason?: string;
} {
  const cached = getGlobalMarketBreadthSnapshot();
  const bullPct =
    typeof params.bullPct === 'number' && Number.isFinite(params.bullPct)
      ? params.bullPct
      : cached?.bullPct ?? null;
  const explicitBear =
    typeof params.bearPct === 'number' && Number.isFinite(params.bearPct)
      ? params.bearPct
      : typeof params.bullPct === 'number' && Number.isFinite(params.bullPct)
      ? null
      : cached?.bearPct ?? null;
  const bearPct = explicitBear !== null ? explicitBear : bullPct !== null ? Math.max(0, 100 - bullPct) : null;

  if (params.direction === 'SHORT' && bullPct !== null && bullPct >= 70) {
    return {
      blocked: true,
      bullPct,
      bearPct,
      reason: `Market Breadth Conflict Guard: ${bullPct.toFixed(0)}% Bullish (>=70% Bull blocks SHORT)`,
    };
  }
  if (params.direction === 'LONG' && bearPct !== null && bearPct >= 70) {
    return {
      blocked: true,
      bullPct,
      bearPct,
      reason: `Market Breadth Conflict Guard: ${bearPct.toFixed(0)}% Bearish (>=70% Bear blocks LONG)`,
    };
  }
  return { blocked: false, bullPct, bearPct };
}


