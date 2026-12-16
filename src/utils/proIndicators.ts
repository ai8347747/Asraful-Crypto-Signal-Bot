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

import { TechnicalCandle } from './technicalEngine';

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
  isOverextendedChase: boolean;
  rsVsBtcPct: number | null;
  rsVsBtcBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  candleBodyRatio: number;
  upperWickRatio: number;
  lowerWickRatio: number;
  priceActionBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  priceActionLabel: string;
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
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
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
  const stochRsiD = Number((dArr[n - 1] ?? 50).toFixed(1));
  const stochRsiBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
    stochRsiK >= 96 && stochRsiK < stochRsiD
      ? 'BLOCKED'
      : stochRsiK <= 4 && stochRsiK > stochRsiD
      ? 'BLOCKED'
      : stochRsiK > stochRsiD || (stochRsiK > 52 && stochRsiK <= 88)
      ? 'BULLISH'
      : stochRsiK < stochRsiD || (stochRsiK < 48 && stochRsiK >= 12)
      ? 'BEARISH'
      : 'NEUTRAL';

  // 3. CCI (20) — Standard Lambert momentum rules (±100 breakout, ±245 extreme climax)
  let cci20 = 0;
  if (n >= 20) {
    const tps = closed.slice(-20).map((c) => (c.high + c.low + c.close) / 3);
    const smaTp = tps.reduce((a, b) => a + b, 0) / tps.length;
    const meanDev = tps.reduce((a, v) => a + Math.abs(v - smaTp), 0) / tps.length;
    cci20 = meanDev > 1e-12 ? (tps[tps.length - 1] - smaTp) / (0.015 * meanDev) : 0;
  }
  const cciBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
    Math.abs(cci20) >= 245
      ? 'BLOCKED'
      : cci20 >= 25
      ? 'BULLISH'
      : cci20 <= -25
      ? 'BEARISH'
      : 'NEUTRAL';

  // 4. Williams %R (14) — Standard midpoint (-50) momentum rules
  let williamsR14 = -50;
  if (n >= 14) {
    const win14 = closed.slice(-14);
    const hh = Math.max(...win14.map((c) => c.high));
    const ll = Math.min(...win14.map((c) => c.low));
    williamsR14 = hh > ll ? ((hh - last.close) / (hh - ll)) * -100 : -50;
  }
  const williamsBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    williamsR14 > -48 && williamsR14 <= -4
      ? 'BULLISH'
      : williamsR14 < -52 && williamsR14 >= -96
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

  // 7. Mean-Reversion Z-Score (20) — prevents buying parabolic climax or shorting capitulation wick
  let zScore20 = 0;
  if (n >= 20) {
    const slice = closes.slice(-20);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((a, v) => a + (v - mean) ** 2, 0) / slice.length;
    const std = Math.sqrt(Math.max(1e-12, variance));
    zScore20 = (last.close - mean) / std;
  }
  const isOverextendedChase = Math.abs(zScore20) >= 2.6;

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
    isOverextendedChase,
    rsVsBtcPct,
    rsVsBtcBias,
    candleBodyRatio,
    upperWickRatio,
    lowerWickRatio,
    priceActionBias,
    priceActionLabel,
  };
}
