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

export function calculateInstitutionalIndicators(
  candles: { time: number; open: number; high: number; low: number; close: number; volume: number }[]
): InstitutionalIndicatorData {
  if (candles.length < 30) {
    const p = candles[candles.length - 1]?.close || 100;
    return {
      poc: p,
      vah: p * 1.01,
      val: p * 0.99,
      cvd: 0,
      mfi14: 50,
      ichimokuStatus: 'NEUTRAL',
      tkCross: 'NONE',
      supertrendDirection: 'BULLISH',
      supertrendLevel: p * 0.95,
      pivots: { pivot: p, r1: p * 1.01, r2: p * 1.02, s1: p * 0.99, s2: p * 0.98 },
      divergence: 'NONE',
      ttmSqueeze: false,
      masterConfluenceScore: 70
    };
  }

  const closes = candles.map(c => c.close);
  const highs = candles.map(c => c.high);
  const lows = candles.map(c => c.low);
  const volumes = candles.map(c => c.volume);
  const currentPrice = closes[closes.length - 1];

  // 1. Volume Profile (VPVR)
  const minLow = Math.min(...lows.slice(-60));
  const maxHigh = Math.max(...highs.slice(-60));
  const binsCount = 20;
  const binSize = (maxHigh - minLow) / binsCount || 1;
  const volumeBins: number[] = new Array(binsCount).fill(0);

  for (let i = Math.max(0, candles.length - 60); i < candles.length; i++) {
    const c = candles[i];
    const avgPrice = (c.high + c.low + c.close) / 3;
    const binIdx = Math.min(binsCount - 1, Math.max(0, Math.floor((avgPrice - minLow) / binSize)));
    volumeBins[binIdx] += c.volume;
  }

  let maxVol = -1;
  let pocBin = 0;
  for (let i = 0; i < binsCount; i++) {
    if (volumeBins[i] > maxVol) {
      maxVol = volumeBins[i];
      pocBin = i;
    }
  }
  const poc = minLow + (pocBin + 0.5) * binSize;
  const vah = Math.min(maxHigh, poc + binSize * 2.5);
  const val = Math.max(minLow, poc - binSize * 2.5);

  // CVD & MFI 14
  let cvd = 0;
  for (let i = 1; i < candles.length; i++) {
    const span = candles[i].high - candles[i].low || 1;
    const buyingPressure = (candles[i].close - candles[i].low) / span;
    cvd += candles[i].volume * (2 * buyingPressure - 1);
  }

  let posMF = 0;
  let negMF = 0;
  for (let i = candles.length - 14; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const rawMF = tp * candles[i].volume;
    if (tp > prevTp) posMF += rawMF;
    else negMF += rawMF;
  }
  const mfi14 = negMF === 0 ? 100 : 100 - (100 / (1 + posMF / negMF));

  // Ichimoku Cloud
  const getHigh = (len: number, idx: number) => Math.max(...highs.slice(Math.max(0, idx - len + 1), idx + 1));
  const getLow = (len: number, idx: number) => Math.min(...lows.slice(Math.max(0, idx - len + 1), idx + 1));
  const lastIdx = candles.length - 1;

  const tenkan = (getHigh(9, lastIdx) + getLow(9, lastIdx)) / 2;
  const kijun = (getHigh(26, lastIdx) + getLow(26, lastIdx)) / 2;
  const spanA = (tenkan + kijun) / 2;
  const spanB = (getHigh(52, lastIdx) + getLow(52, lastIdx)) / 2;

  let ichimokuStatus: 'BULLISH' | 'NEUTRAL' | 'BEARISH' = 'NEUTRAL';
  if (currentPrice > Math.max(spanA, spanB)) ichimokuStatus = 'BULLISH';
  else if (currentPrice < Math.min(spanA, spanB)) ichimokuStatus = 'BEARISH';

  const prevTenkan = (getHigh(9, lastIdx - 1) + getLow(9, lastIdx - 1)) / 2;
  const prevKijun = (getHigh(26, lastIdx - 1) + getLow(26, lastIdx - 1)) / 2;
  let tkCross: 'BULLISH_CROSS' | 'BEARISH_CROSS' | 'NONE' = 'NONE';
  if (prevTenkan <= prevKijun && tenkan > kijun) tkCross = 'BULLISH_CROSS';
  else if (prevTenkan >= prevKijun && tenkan < kijun) tkCross = 'BEARISH_CROSS';

  // Supertrend (10, 3)
  let atrSum = 0;
  for (let i = lastIdx - 14; i <= lastIdx; i++) {
    const h = highs[i];
    const l = lows[i];
    const pc = closes[i - 1];
    atrSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  const atr = atrSum / 14;
  const hl2 = (currentPrice + currentPrice) / 2;
  const upperBasic = hl2 + 3 * atr;
  const lowerBasic = hl2 - 3 * atr;
  const supertrendDirection = currentPrice >= lowerBasic ? 'BULLISH' : 'BEARISH';
  const supertrendLevel = supertrendDirection === 'BULLISH' ? lowerBasic : upperBasic;

  // Daily Pivot Points
  const lastDay = candles[Math.max(0, candles.length - 24)];
  const p = (lastDay.high + lastDay.low + lastDay.close) / 3;
  const r1 = 2 * p - lastDay.low;
  const s1 = 2 * p - lastDay.high;
  const r2 = p + (lastDay.high - lastDay.low);
  const s2 = p - (lastDay.high - lastDay.low);

  // Auto-Divergence Detector (RSI divergence over last 30 candles)
  let divergence: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE' | 'NONE' = 'NONE';
  const recentCloses = closes.slice(-30);
  const firstHalfMin = Math.min(...recentCloses.slice(0, 15));
  const secondHalfMin = Math.min(...recentCloses.slice(15));
  const firstHalfMax = Math.max(...recentCloses.slice(0, 15));
  const secondHalfMax = Math.max(...recentCloses.slice(15));

  if (secondHalfMin < firstHalfMin && mfi14 > 45) {
    divergence = 'BULLISH_DIVERGENCE';
  } else if (secondHalfMax > firstHalfMax && mfi14 < 55) {
    divergence = 'BEARISH_DIVERGENCE';
  }

  // TTM Squeeze Indicator (Bollinger Bands inside Keltner Channels)
  const sma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const variance = closes.slice(-20).reduce((a, b) => a + Math.pow(b - sma20, 2), 0) / 20;
  const stdev = Math.sqrt(variance);
  const bbUpper = sma20 + 2 * stdev;
  const bbLower = sma20 - 2 * stdev;

  const kcUpper = sma20 + 1.5 * atr;
  const kcLower = sma20 - 1.5 * atr;
  const ttmSqueeze = bbUpper < kcUpper && bbLower > kcLower;

  // Master Confluence Score (0 - 100%)
  let score = 50;
  if (ichimokuStatus === 'BULLISH') score += 12;
  if (ichimokuStatus === 'BEARISH') score -= 12;
  if (supertrendDirection === 'BULLISH') score += 10;
  else score -= 10;
  if (mfi14 > 50) score += 8;
  else score -= 8;
  if (divergence === 'BULLISH_DIVERGENCE') score += 15;
  if (divergence === 'BEARISH_DIVERGENCE') score -= 15;
  if (ttmSqueeze) score += 10; // High volatility breakout pending
  if (currentPrice >= val && currentPrice <= vah) score += 5; // Value area support

  const masterConfluenceScore = Math.min(99, Math.max(30, Math.round(score)));

  return {
    poc,
    vah,
    val,
    cvd,
    mfi14,
    ichimokuStatus,
    tkCross,
    supertrendDirection,
    supertrendLevel,
    pivots: { pivot: p, r1, r2, s1, s2 },
    divergence,
    ttmSqueeze,
    masterConfluenceScore
  };
}
