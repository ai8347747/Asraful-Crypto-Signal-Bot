export interface InstitutionalIndicatorData {
  poc: number;
  vah: number;
  val: number;
  cvd: number;
  mfi14: number;
  ichimokuStatus: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  tkCross: 'BULLISH_CROSS' | 'BEARISH_CROSS' | 'NONE';
  supertrendDirection: 'BULLISH' | 'BEARISH';
  supertrendLevel: number;
  pivots: {
    pivot: number;
    r1: number;
    r2: number;
    s1: number;
    s2: number;
  };
  divergence: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE' | 'NONE';
  ttmSqueeze: boolean;
  masterConfluenceScore: number;
}

type OhlcvBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

function calcWilderAtrSeriesLocal(candles: OhlcvBar[], period = 10): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(NaN);
  if (n <= period || period <= 0) return out;

  const tr = new Array<number>(n).fill(0);
  tr[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

function calcWilderRsiSeriesLocal(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(NaN);
  if (n <= period || period <= 0) return out;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else if (diff < 0) losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] =
    avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
    out[i] =
      avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcEmaSeriesLocal(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  if (n < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calculateInstitutionalIndicators(
  candles: OhlcvBar[]
): InstitutionalIndicatorData {
  if (!Array.isArray(candles) || candles.length < 30) {
    const p = candles?.[candles.length - 1]?.close || 0;
    return {
      poc: p,
      vah: p,
      val: p,
      cvd: 0,
      mfi14: 50,
      ichimokuStatus: 'NEUTRAL',
      tkCross: 'NONE',
      supertrendDirection: 'BULLISH',
      supertrendLevel: p,
      pivots: { pivot: p, r1: p, r2: p, s1: p, s2: p },
      divergence: 'NONE',
      ttmSqueeze: false,
      masterConfluenceScore: 50,
    };
  }

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const n = candles.length;
  const lastIdx = n - 1;
  const currentPrice = closes[lastIdx];

  // 1. Volume Profile (VPVR) with true 70% Value Area expansion around POC
  const vpStart = Math.max(0, n - 60);
  const minLow = Math.min(...lows.slice(vpStart));
  const maxHigh = Math.max(...highs.slice(vpStart));
  const binsCount = 20;
  const spanRange = maxHigh - minLow;
  const binSize = spanRange > 1e-12 ? spanRange / binsCount : 1;
  const volumeBins: number[] = new Array(binsCount).fill(0);
  let totalVpVol = 0;

  for (let i = vpStart; i < n; i++) {
    const c = candles[i];
    const v = Math.max(0, c.volume);
    const avgPrice = (c.high + c.low + c.close) / 3;
    const binIdx = spanRange > 1e-12
      ? Math.min(binsCount - 1, Math.max(0, Math.floor((avgPrice - minLow) / binSize)))
      : 0;
    volumeBins[binIdx] += v;
    totalVpVol += v;
  }

  let maxVol = -1;
  let pocBin = 0;
  for (let i = 0; i < binsCount; i++) {
    if (volumeBins[i] > maxVol) {
      maxVol = volumeBins[i];
      pocBin = i;
    }
  }

  let loBin = pocBin;
  let hiBin = pocBin;
  let coveredVol = volumeBins[pocBin];
  const targetVol = totalVpVol * 0.7;
  while (coveredVol < targetVol && (loBin > 0 || hiBin < binsCount - 1)) {
    const nextLoVol = loBin > 0 ? volumeBins[loBin - 1] : -1;
    const nextHiVol = hiBin < binsCount - 1 ? volumeBins[hiBin + 1] : -1;
    if (nextHiVol >= nextLoVol && hiBin < binsCount - 1) {
      hiBin++;
      coveredVol += volumeBins[hiBin];
    } else if (loBin > 0) {
      loBin--;
      coveredVol += volumeBins[loBin];
    } else {
      break;
    }
  }
  const poc = spanRange > 1e-12 ? minLow + (pocBin + 0.5) * binSize : currentPrice;
  const vah = spanRange > 1e-12 ? Math.min(maxHigh, minLow + (hiBin + 1) * binSize) : currentPrice;
  const val = spanRange > 1e-12 ? Math.max(minLow, minLow + loBin * binSize) : currentPrice;

  // 2. CVD & Exact MFI (14) — flat typical price bars are neutral (never pushed to negMF)
  let cvd = 0;
  for (let i = 0; i < n; i++) {
    const span = candles[i].high - candles[i].low;
    if (span <= 1e-12) continue;
    const pressure = Math.max(-1, Math.min(1, (2 * candles[i].close - candles[i].high - candles[i].low) / span));
    cvd += Math.max(0, candles[i].volume) * pressure;
  }

  let posMF = 0;
  let negMF = 0;
  for (let i = n - 14; i < n; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const rawMF = tp * Math.max(0, candles[i].volume);
    if (tp > prevTp) posMF += rawMF;
    else if (tp < prevTp) negMF += rawMF;
  }
  const mfi14 =
    negMF === 0 ? (posMF === 0 ? 50 : 100) : 100 - 100 / (1 + posMF / negMF);

  // 3. True Shifted Ichimoku Cloud (9, 26, 52) — Kumo compared at current bar is shifted back 26 periods
  const getHigh = (len: number, idx: number) => {
    const start = Math.max(0, idx - len + 1);
    let hh = -Infinity;
    for (let i = start; i <= idx; i++) if (highs[i] > hh) hh = highs[i];
    return hh;
  };
  const getLow = (len: number, idx: number) => {
    const start = Math.max(0, idx - len + 1);
    let ll = Infinity;
    for (let i = start; i <= idx; i++) if (lows[i] < ll) ll = lows[i];
    return ll;
  };

  const tenkan = (getHigh(9, lastIdx) + getLow(9, lastIdx)) / 2;
  const kijun = (getHigh(26, lastIdx) + getLow(26, lastIdx)) / 2;
  const kumoSrcIdx = Math.max(0, lastIdx - 26);
  let ichimokuStatus: 'BULLISH' | 'NEUTRAL' | 'BEARISH' = 'NEUTRAL';
  if (n >= 78) {
    const spanA = ((getHigh(9, kumoSrcIdx) + getLow(9, kumoSrcIdx)) / 2 + (getHigh(26, kumoSrcIdx) + getLow(26, kumoSrcIdx)) / 2) / 2;
    const spanB = (getHigh(52, kumoSrcIdx) + getLow(52, kumoSrcIdx)) / 2;
    if (currentPrice > Math.max(spanA, spanB)) ichimokuStatus = 'BULLISH';
    else if (currentPrice < Math.min(spanA, spanB)) ichimokuStatus = 'BEARISH';
  } else {
    const spanA = (tenkan + kijun) / 2;
    if (currentPrice > spanA && tenkan > kijun) ichimokuStatus = 'BULLISH';
    else if (currentPrice < spanA && tenkan < kijun) ichimokuStatus = 'BEARISH';
  }

  const prevTenkan = (getHigh(9, lastIdx - 1) + getLow(9, lastIdx - 1)) / 2;
  const prevKijun = (getHigh(26, lastIdx - 1) + getLow(26, lastIdx - 1)) / 2;
  let tkCross: 'BULLISH_CROSS' | 'BEARISH_CROSS' | 'NONE' = 'NONE';
  if (prevTenkan <= prevKijun && tenkan > kijun) tkCross = 'BULLISH_CROSS';
  else if (prevTenkan >= prevKijun && tenkan < kijun) tkCross = 'BEARISH_CROSS';

  // 4. Exact Supertrend (10, 3) using Wilder ATR(10), true (high+low)/2, and stateful trailing bands
  const stPeriod = 10;
  const stMult = 3.0;
  const stAtrSeries = calcWilderAtrSeriesLocal(candles, stPeriod);
  const finalUpper = new Array<number>(n).fill(NaN);
  const finalLower = new Array<number>(n).fill(NaN);
  const stDirArr = new Array<'BULLISH' | 'BEARISH'>(n).fill('BULLISH');

  for (let i = stPeriod; i < n; i++) {
    const hl2 = (highs[i] + lows[i]) / 2;
    const a = stAtrSeries[i];
    if (!Number.isFinite(a)) continue;
    const basicUpper = hl2 + stMult * a;
    const basicLower = hl2 - stMult * a;

    if (i === stPeriod || !Number.isFinite(finalUpper[i - 1])) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      stDirArr[i] = closes[i] >= hl2 ? 'BULLISH' : 'BEARISH';
      continue;
    }

    const prevClose = closes[i - 1];
    finalUpper[i] =
      basicUpper < finalUpper[i - 1] || prevClose > finalUpper[i - 1]
        ? basicUpper
        : finalUpper[i - 1];
    finalLower[i] =
      basicLower > finalLower[i - 1] || prevClose < finalLower[i - 1]
        ? basicLower
        : finalLower[i - 1];

    if (stDirArr[i - 1] === 'BULLISH') {
      stDirArr[i] = closes[i] < finalLower[i] ? 'BEARISH' : 'BULLISH';
    } else {
      stDirArr[i] = closes[i] > finalUpper[i] ? 'BULLISH' : 'BEARISH';
    }
  }
  const supertrendDirection = stDirArr[lastIdx];
  const rawStLevel = supertrendDirection === 'BULLISH' ? finalLower[lastIdx] : finalUpper[lastIdx];
  const supertrendLevel = Number.isFinite(rawStLevel) ? rawStLevel : currentPrice;

  // 5. Real Daily Pivot Points (aggregates previous UTC day's full H/L/C, falling back to prior 24-bar range)
  const dayMs = 86_400_000;
  const lastDayStart = Math.floor(candles[lastIdx].time / dayMs) * dayMs;
  const prevDayBars = candles.filter(
    (c) => c.time >= lastDayStart - dayMs && c.time < lastDayStart
  );
  const pivotBars =
    prevDayBars.length >= 4
      ? prevDayBars
      : candles.slice(Math.max(0, n - 48), Math.max(1, n - 1));
  const pHigh = Math.max(...pivotBars.map((c) => c.high));
  const pLow = Math.min(...pivotBars.map((c) => c.low));
  const pClose = pivotBars[pivotBars.length - 1].close;
  const p = (pHigh + pLow + pClose) / 3;
  const r1 = 2 * p - pLow;
  const s1 = 2 * p - pHigh;
  const r2 = p + (pHigh - pLow);
  const s2 = p - (pHigh - pLow);

  // 6. True Pivot-to-Pivot Wilder RSI (14) Regular Divergence over the last 36 closed candles
  const rsiSeries = calcWilderRsiSeriesLocal(closes, 14);
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];
  const divStart = Math.max(16, n - 36);
  for (let i = divStart; i < n - 2; i++) {
    if (
      lows[i] <= lows[i - 1] &&
      lows[i] <= lows[i - 2] &&
      lows[i] < lows[i + 1] &&
      lows[i] <= lows[i + 2]
    ) {
      pivotLows.push(i);
    }
    if (
      highs[i] >= highs[i - 1] &&
      highs[i] >= highs[i - 2] &&
      highs[i] > highs[i + 1] &&
      highs[i] >= highs[i + 2]
    ) {
      pivotHighs.push(i);
    }
  }

  let divergence: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE' | 'NONE' = 'NONE';
  if (pivotLows.length >= 2) {
    const i1 = pivotLows[pivotLows.length - 2];
    const i2 = pivotLows[pivotLows.length - 1];
    if (
      i2 - i1 >= 4 &&
      lows[i2] < lows[i1] * 0.999 &&
      Number.isFinite(rsiSeries[i1]) &&
      Number.isFinite(rsiSeries[i2]) &&
      rsiSeries[i2] > rsiSeries[i1] + 2.0
    ) {
      divergence = 'BULLISH_DIVERGENCE';
    }
  }
  if (divergence === 'NONE' && pivotHighs.length >= 2) {
    const i1 = pivotHighs[pivotHighs.length - 2];
    const i2 = pivotHighs[pivotHighs.length - 1];
    if (
      i2 - i1 >= 4 &&
      highs[i2] > highs[i1] * 1.001 &&
      Number.isFinite(rsiSeries[i1]) &&
      Number.isFinite(rsiSeries[i2]) &&
      rsiSeries[i2] < rsiSeries[i1] - 2.0
    ) {
      divergence = 'BEARISH_DIVERGENCE';
    }
  }

  // 7. True TTM Squeeze (BB 20,2 vs KC EMA20 + 1.5*Wilder ATR20) — strictly non-directional compression
  const sma20Slice = closes.slice(-20);
  const sma20 = sma20Slice.reduce((a, b) => a + b, 0) / sma20Slice.length;
  const variance =
    sma20Slice.reduce((a, b) => a + Math.pow(b - sma20, 2), 0) / sma20Slice.length;
  const stdev = Math.sqrt(variance);
  const bbUpper = sma20 + 2 * stdev;
  const bbLower = sma20 - 2 * stdev;

  const ema20Arr = calcEmaSeriesLocal(closes, 20);
  const atr20Arr = calcWilderAtrSeriesLocal(candles, 20);
  const kcMid = Number.isFinite(ema20Arr[lastIdx]) ? ema20Arr[lastIdx] : sma20;
  const kcAtr = Number.isFinite(atr20Arr[lastIdx]) ? atr20Arr[lastIdx] : stdev;
  const kcUpper = kcMid + 1.5 * kcAtr;
  const kcLower = kcMid - 1.5 * kcAtr;
  const ttmSqueeze = bbUpper < kcUpper && bbLower > kcLower;

  // 8. Balanced Master Confluence Score (0–100; neutral compression NEVER inflates bullishness)
  let score = 50;
  if (ichimokuStatus === 'BULLISH') score += 12;
  else if (ichimokuStatus === 'BEARISH') score -= 12;
  if (supertrendDirection === 'BULLISH') score += 12;
  else score -= 12;
  if (mfi14 >= 54) score += 8;
  else if (mfi14 <= 46) score -= 8;
  if (divergence === 'BULLISH_DIVERGENCE') score += 12;
  else if (divergence === 'BEARISH_DIVERGENCE') score -= 12;
  if (tkCross === 'BULLISH_CROSS') score += 6;
  else if (tkCross === 'BEARISH_CROSS') score -= 6;
  if (currentPrice > vah) score += 4;
  else if (currentPrice < val) score -= 4;

  const masterConfluenceScore = Math.min(95, Math.max(5, Math.round(score)));

  return {
    poc,
    vah,
    val,
    cvd,
    mfi14: Number(mfi14.toFixed(1)),
    ichimokuStatus,
    tkCross,
    supertrendDirection,
    supertrendLevel,
    pivots: { pivot: p, r1, r2, s1, s2 },
    divergence,
    ttmSqueeze,
    masterConfluenceScore,
  };
}
