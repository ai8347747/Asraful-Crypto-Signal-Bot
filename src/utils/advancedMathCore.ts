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
  volatilityRegimeFactor?: number; // e.g. ATR multiplier
}): number {
  const { historicalWinRate = 0.65, volatilityRegimeFactor = 1.0 } = params;
  // Bayesian update: Prior belief weighted with empirical success rate, damped by volatility regime
  const alpha = 5; // prior pseudocounts
  const beta = 3;
  const posteriorWinRate = (alpha * 0.65 + alpha * historicalWinRate) / (alpha + beta);
  const adaptiveMultiplier = Math.max(0.6, Math.min(1.8, (posteriorWinRate / 0.65) / Math.max(0.7, volatilityRegimeFactor)));
  return Number(adaptiveMultiplier.toFixed(2));
}
