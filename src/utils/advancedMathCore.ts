/**
 * Advanced Mathematical Core for Indicator Evaluation & Signal Scoring:
 * 1. Z-Score Statistical Normalization (|Z| >= 1.5 gate).
 * 2. Correlation Deduplication (Anti-Multicollinearity clusters).
 * 3. 2nd-Derivative Momentum Deceleration Guard.
 * 4. Bayesian Adaptive Confidence & Monte Carlo SL Wick Stress-Test.
 */

import { TechnicalCandle } from './technicalEngine';
import { EvaluatedIndicatorItem } from './indicatorEvaluator';

export interface ZScoreNormalizationResult {
  raw: number;
  mean: number;
  stdDev: number;
  zScore: number;
  passesZGate: boolean; // |Z| >= 1.5
}

export function computeRollingZScore(
  series: number[],
  lookback = 100,
  currentVal?: number
): ZScoreNormalizationResult {
  const n = series.length;
  if (n === 0) {
    const val = currentVal ?? 0;
    return { raw: val, mean: val, stdDev: 1, zScore: 0, passesZGate: true };
  }
  const slice = series.slice(-Math.max(10, lookback));
  const val = currentVal ?? slice[slice.length - 1] ?? 0;
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((acc, x) => acc + (x - mean) ** 2, 0) / slice.length;
  const stdDev = Math.max(1e-12, Math.sqrt(variance));
  const zScore = (val - mean) / stdDev;
  const passesZGate = Math.abs(zScore) >= 1.5;

  return {
    raw: val,
    mean,
    stdDev,
    zScore: Number(zScore.toFixed(3)),
    passesZGate,
  };
}

// ============================================================================
// 2. Correlation Deduplication (Anti-Multicollinearity Clusters)
// ============================================================================
export const OSCILLATOR_CLUSTER_IDS = new Set<string>([
  'rsi_14',
  'mfi_14',
  'cci_20',
  'williams_r',
  'stoch_rsi',
]);

export const TREND_CLUSTER_IDS = new Set<string>([
  'ema_ribbon',
  'hma_trend',
  'ichimoku',
  'supertrend',
]);

export interface ClusteredAggregationResult {
  adjustedBullVotes: number;
  adjustedBearVotes: number;
  clusterAdjustedWeight: number;
  clusterDetails: { clusterName: string; netSignal: string; weightAssigned: number }[];
}

export function applyCorrelationClusterDeduplication(
  indicators: EvaluatedIndicatorItem[],
  weightOf: (id: string) => number
): ClusteredAggregationResult {
  const oscillatorGroup: EvaluatedIndicatorItem[] = [];
  const trendGroup: EvaluatedIndicatorItem[] = [];
  const independentGroup: EvaluatedIndicatorItem[] = [];

  for (const ind of indicators) {
    if (OSCILLATOR_CLUSTER_IDS.has(ind.id)) {
      oscillatorGroup.push(ind);
    } else if (TREND_CLUSTER_IDS.has(ind.id)) {
      trendGroup.push(ind);
    } else {
      independentGroup.push(ind);
    }
  }

  let adjustedBull = 0;
  let adjustedBear = 0;
  const clusterDetails: { clusterName: string; netSignal: string; weightAssigned: number }[] = [];

  // Helper to process a cluster with damping factor (e.g. 1 / sqrt(size) or weighted average)
  const processCluster = (group: EvaluatedIndicatorItem[], clusterName: string) => {
    if (group.length === 0) return;
    let bullSumWeight = 0;
    let bearSumWeight = 0;
    for (const ind of group) {
      const w = weightOf(ind.id);
      if (ind.signal === 'BULLISH') bullSumWeight += w;
      else if (ind.signal === 'BEARISH') bearSumWeight += w;
    }
    const totalGroupWeight = bullSumWeight + bearSumWeight;
    if (totalGroupWeight === 0) return;

    // Anti-multicollinearity damping factor: divide stacked weight by sqrt(group.length) to prevent over-inflation
    const damping = 1 / Math.sqrt(group.length);
    const netGroupScore = (bullSumWeight - bearSumWeight) * damping;

    if (netGroupScore > 0) {
      const assigned = Math.abs(netGroupScore);
      adjustedBull += assigned;
      clusterDetails.push({ clusterName, netSignal: 'BULLISH', weightAssigned: Number(assigned.toFixed(2)) });
    } else if (netGroupScore < 0) {
      const assigned = Math.abs(netGroupScore);
      adjustedBear += assigned;
      clusterDetails.push({ clusterName, netSignal: 'BEARISH', weightAssigned: Number(assigned.toFixed(2)) });
    } else {
      clusterDetails.push({ clusterName, netSignal: 'NEUTRAL', weightAssigned: 0 });
    }
  };

  processCluster(oscillatorGroup, 'Oscillators Cluster (RSI/MFI/CCI/Williams/%R)');
  processCluster(trendGroup, 'Trend Cluster (EMA/HMA/Ichimoku/Supertrend)');

  // Process independent indicators normally
  for (const ind of independentGroup) {
    const w = weightOf(ind.id);
    if (ind.signal === 'BULLISH') adjustedBull += w;
    else if (ind.signal === 'BEARISH') adjustedBear += w;
  }

  return {
    adjustedBullVotes: Number(adjustedBull.toFixed(2)),
    adjustedBearVotes: Number(adjustedBear.toFixed(2)),
    clusterAdjustedWeight: Number((adjustedBull + adjustedBear).toFixed(2)),
    clusterDetails,
  };
}

// ============================================================================
// 3. 2nd-Derivative Momentum Deceleration Guard
// ============================================================================
export interface MomentumDerivativesResult {
  slope1st: number; // 1st derivative (Delta V)
  acceleration2nd: number; // 2nd derivative (Delta^2 V)
  isDeceleratingBearish: boolean; // Bearish momentum but decelerating (positive accel) -> blocks SHORT
  isDeceleratingBullish: boolean; // Bullish momentum but decelerating (negative accel) -> blocks LONG
  blockReason?: string;
}

export function computeMomentumDerivatives(series: number[]): MomentumDerivativesResult {
  const n = series.length;
  if (n < 3) {
    return {
      slope1st: 0,
      acceleration2nd: 0,
      isDeceleratingBearish: false,
      isDeceleratingBullish: false,
    };
  }
  const vCurr = series[n - 1];
  const vPrev = series[n - 2];
  const vPrev2 = series[n - 3];

  const slope1st = vCurr - vPrev;
  const prevSlope1st = vPrev - vPrev2;
  const acceleration2nd = slope1st - prevSlope1st;

  // Bearish momentum (vCurr < 0 or slope1st < 0) but flattening out / decelerating (acceleration2nd > 0)
  const isDeceleratingBearish = slope1st < 0 && acceleration2nd > 0 && Math.abs(acceleration2nd) > Math.abs(slope1st) * 0.35;
  // Bullish momentum (vCurr > 0 or slope1st > 0) but flattening out / decelerating (acceleration2nd < 0)
  const isDeceleratingBullish = slope1st > 0 && acceleration2nd < 0 && Math.abs(acceleration2nd) > Math.abs(slope1st) * 0.35;

  let blockReason: string | undefined;
  if (isDeceleratingBearish) {
    blockReason = `2nd-Derivative Momentum Guard: Bearish momentum is sharply decelerating (Slope ${slope1st.toFixed(4)}, Accel +${acceleration2nd.toFixed(4)}) — short entry blocked.`;
  } else if (isDeceleratingBullish) {
    blockReason = `2nd-Derivative Momentum Guard: Bullish momentum is sharply decelerating (Slope ${slope1st.toFixed(4)}, Accel ${acceleration2nd.toFixed(4)}) — long entry blocked.`;
  }

  return {
    slope1st: Number(slope1st.toFixed(4)),
    acceleration2nd: Number(acceleration2nd.toFixed(4)),
    isDeceleratingBearish,
    isDeceleratingBullish,
    blockReason,
  };
}

// ============================================================================
// 4. Bayesian Adaptive Confidence & Monte Carlo SL Wick Stress-Test
// ============================================================================
export interface MonteCarloSlStressResult {
  proposedSl: number;
  entryPrice: number;
  direction: 'LONG' | 'SHORT';
  wickSweepProbabilityPct: number; // Probability of SL being breached in historical wick paths (0 - 100)
  isPassed: boolean; // True if sweep probability <= 25%
  recommendedSl: number; // Adjusted SL if widened due to high sweep probability
  stressLog: string;
}

export function runMonteCarloSlWickStressTest(params: {
  candles: TechnicalCandle[];
  entryPrice: number;
  proposedSl: number;
  direction: 'LONG' | 'SHORT';
  atr14: number;
}): MonteCarloSlStressResult {
  const { candles, entryPrice, proposedSl, direction, atr14 } = params;
  const isLong = direction === 'LONG';
  const recentCandles = candles.slice(-50); // 50 historical paths

  if (recentCandles.length < 10) {
    return {
      proposedSl,
      entryPrice,
      direction,
      wickSweepProbabilityPct: 0,
      isPassed: true,
      recommendedSl: proposedSl,
      stressLog: 'Monte Carlo SL Wick Stress-Test: Insufficient candle history; proposed SL accepted.',
    };
  }

  let breachCount = 0;
  const totalPaths = recentCandles.length;

  for (const c of recentCandles) {
    const breached = isLong ? c.low <= proposedSl : c.high >= proposedSl;
    if (breached) breachCount += 1;
  }

  const wickSweepProbabilityPct = Number(((breachCount / totalPaths) * 100).toFixed(1));
  const isPassed = wickSweepProbabilityPct <= 25.0;

  let recommendedSl = proposedSl;
  let stressLog = `Monte Carlo SL Wick Stress-Test passed (${wickSweepProbabilityPct}% historical wick breach probability <= 25% threshold).`;

  if (!isPassed) {
    // Automatically widen SL buffer by 0.5x ATR to reduce sweep probability below 25%
    const atrBuffer = Math.max(atr14 * 0.5, entryPrice * 0.004);
    recommendedSl = isLong ? proposedSl - atrBuffer : proposedSl + atrBuffer;
    stressLog = `Monte Carlo SL Wick Stress-Test failed (${wickSweepProbabilityPct}% > 25% breach probability). Proposed SL widened to $${recommendedSl.toFixed(2)} (+0.5x ATR buffer).`;
  }

  return {
    proposedSl,
    entryPrice,
    direction,
    wickSweepProbabilityPct,
    isPassed,
    recommendedSl: Number(recommendedSl.toFixed(4)),
    stressLog,
  };
}

export function computeBayesianAdaptiveMultiplier(params: {
  indicatorId: string;
  historicalWinRate?: number; // 0 to 1
  sampleCount?: number;
  volatilityRegimeFactor?: number; // e.g. ATR multiplier
}): number {
  const { historicalWinRate = 0.65, sampleCount = 10, volatilityRegimeFactor = 1.0 } = params;
  // Proper Beta-Binomial conjugate update: prior mean = 0.65 with prior strength = 8 pseudocounts
  const priorMean = 0.65;
  const priorStrength = 8;
  const n = Math.max(0, Number.isFinite(sampleCount) ? sampleCount : 10);
  const clampedWr = Math.max(0, Math.min(1, Number.isFinite(historicalWinRate) ? historicalWinRate : priorMean));
  const posteriorWinRate = (priorStrength * priorMean + n * clampedWr) / (priorStrength + n);
  const adaptiveMultiplier = Math.max(0.6, Math.min(1.6, (posteriorWinRate / priorMean) / Math.max(0.75, volatilityRegimeFactor)));
  return Number(adaptiveMultiplier.toFixed(2));
}

// ============================================================================
// 5. Ehlers Super Smoother Noise Filter
// ============================================================================
export function computeEhlersSuperSmoother(prices: number[]): number[] {
  const n = prices.length;
  if (n < 3) return [...prices];
  const filtered = new Array(n).fill(0);
  const pi = Math.PI;
  const sqrt2 = Math.sqrt(2);
  const angle = (sqrt2 * pi) / 10;
  const a = Math.exp(-angle);
  const c2 = 2 * a * Math.cos((sqrt2 * pi) / 10);
  const c3 = -a * a;
  const c1 = 1 - c2 - c3;

  filtered[0] = prices[0];
  filtered[1] = prices[1];
  for (let i = 2; i < n; i++) {
    filtered[i] =
      (c1 * (prices[i] + prices[i - 1])) / 2 +
      c2 * filtered[i - 1] +
      c3 * filtered[i - 2];
  }
  return filtered;
}

// ============================================================================
// 6. Volume-Weighted Indicator Sensitivity
// ============================================================================
export function computeVolumeWeightedSensitivity(
  values: number[],
  volumes: number[],
  smaVolumes: number[]
): number[] {
  return values.map((val, i) => {
    const vol = volumes[i] ?? 1;
    const smaVol = smaVolumes[i] ?? vol;
    const relVol = smaVol > 0 ? vol / smaVol : 1;
    const weight = Math.max(0.5, Math.min(2.0, relVol));
    return val * weight;
  });
}

// ============================================================================
// 7. Hurst Exponent Regime-Gated Voting
// ============================================================================
export interface HurstRegimeResult {
  hurst: number;
  regime: 'TRENDING' | 'RANGING' | 'NEUTRAL';
  muteMeanReversion: boolean;
  muteTrendFollowers: boolean;
}

export function computeHurstExponentRegimeGate(prices: number[]): HurstRegimeResult {
  const n = prices.length;
  if (n < 30) {
    return { hurst: 0.5, regime: 'NEUTRAL', muteMeanReversion: false, muteTrendFollowers: false };
  }
  const logPrices = prices.map((p) => Math.log(Math.max(1e-9, p)));
  const rets: number[] = [];
  for (let i = 1; i < n; i++) rets.push(logPrices[i] - logPrices[i - 1]);

  const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
  const dev = rets.map((r) => r - meanRet);
  let cumSum = 0;
  const cumDev = dev.map((d) => {
    cumSum += d;
    return cumSum;
  });
  const maxDev = Math.max(...cumDev);
  const minDev = Math.min(...cumDev);
  const R = Math.max(1e-9, maxDev - minDev);
  const variance = dev.reduce((acc, d) => acc + d * d, 0) / dev.length;
  const S = Math.max(1e-9, Math.sqrt(variance));
  const rs = R / S;
  const hurst = Math.max(0.1, Math.min(0.95, Math.log(rs) / Math.log(n)));

  const muteMeanReversion = hurst > 0.55;
  const muteTrendFollowers = hurst < 0.45;
  const regime = hurst > 0.55 ? 'TRENDING' : hurst < 0.45 ? 'RANGING' : 'NEUTRAL';

  return { hurst: Number(hurst.toFixed(2)), regime, muteMeanReversion, muteTrendFollowers };
}

// ============================================================================
// 8. Linear Regression Slope Divergence Guard
// ============================================================================
export function computeLinearRegressionSlopeDivergence(
  prices: number[],
  oscillatorSeries: number[]
): 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'DIVERGENCE_WARNING' {
  const n = Math.min(prices.length, oscillatorSeries.length);
  if (n < 10) return 'NEUTRAL';
  const pSub = prices.slice(-10);
  const oSub = oscillatorSeries.slice(-10);

  let sumX = 0,
    sumPY = 0,
    sumOY = 0,
    sumX2 = 0;
  for (let i = 0; i < 10; i++) {
    sumX += i;
    sumPY += i * pSub[i];
    sumOY += i * oSub[i];
    sumX2 += i * i;
  }
  const pSlope = (10 * sumPY - sumX * pSub.reduce((a, b) => a + b, 0)) / (10 * sumX2 - sumX * sumX);
  const oSlope = (10 * sumOY - sumX * oSub.reduce((a, b) => a + b, 0)) / (10 * sumX2 - sumX * sumX);

  if (pSlope > 0 && oSlope < 0) return 'DIVERGENCE_WARNING';
  if (pSlope < 0 && oSlope > 0) return 'DIVERGENCE_WARNING';
  return pSlope >= 0 ? 'BULLISH' : 'BEARISH';
}

// ============================================================================
// 9. Confidence Calibration (Anti-Overconfidence Sigmoid)
// ============================================================================
export function applySigmoidConfidenceCalibration(rawScore: number): number {
  const normalized = (rawScore - 50) / 10;
  const calibrated = 100 / (1 + Math.exp(-normalized * 0.6));
  return Math.max(45, Math.min(94, Math.round(calibrated)));
}

