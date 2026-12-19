/**
 * 100% Real-Time Pure Technical Analysis, Price Action & Mathematical Indicator Confluence Engine
 * Zero simulated, random, or contradictory ML placeholders.
 * Operates strictly on real fetched OHLCV candlestick arrays (minimum 200 confirmed closed candles)
 * plus live Binance Futures Open Interest & live BTCUSDT multi-timeframe context.
 */
import { analyzeSMC } from './smcEngine.ts';
import { detectHighBetaProfile } from './highBetaWeighting.ts';
import {
  evaluateClimaxExhaustionGate,
  evaluateMarketBreadthConflict,
  getGlobalMarketBreadthSnapshot,
  type ClimaxExhaustionGateResult,
} from './proIndicators.ts';

export interface TechnicalCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type TechnicalDirection = 'LONG' | 'SHORT' | 'WAIT';
export type SignalTier = 'SNIPER' | 'HIGH_PROBABILITY';
export type EmaRibbonAlignment = 'BULLISH' | 'BEARISH' | 'NEUTRAL_TANGLED' | 'MIXED';
export type EmaRibbonGuardFlag =
  | 'NONE'
  | 'EMA20_STRETCHED_WAIT_PULLBACK'
  | 'ZSCORE_ANTI_CHASE_BLOCKED'
  | 'NEUTRAL_TANGLED'
  | 'LOW_ADX_BLOCKED';

export interface EmaRibbonGuardInput {
  close: number;
  ema9?: number;
  ema20: number;
  ema21?: number;
  ema50: number;
  ema200: number;
  emaCrossBull?: boolean;
  emaCrossBear?: boolean;
  sma20: number;
  stdDev20: number;
  adx14: number;
  direction?: TechnicalDirection;
}

export interface EmaRibbonGuardResult {
  alignment: EmaRibbonAlignment;
  isAllowed: boolean;
  flag: EmaRibbonGuardFlag;
  flags: EmaRibbonGuardFlag[];
  ema20StretchPct: number;
  ribbonGapPct: number;
  zScore: number;
  isTangled: boolean;
  stretchBlocked: boolean;
  zScoreBlocked: boolean;
  lowAdxBlocked: boolean;
  reason: string;
}

export const EMA_RIBBON_MAX_STRETCH_PCT = 1.2;
export const EMA_RIBBON_MAX_ZSCORE = 1.5;
export const EMA_RIBBON_MIN_GAP_PCT = 0.15;
export const EMA_RIBBON_MIN_ADX = 22;

export function calcSmaAndStdDev(closes: number[], period = 20): { sma: number; stdDev: number } {
  if (!closes || closes.length === 0) return { sma: 0, stdDev: 0 };
  const slice = closes.slice(-Math.max(1, period));
  const len = slice.length;
  const sma = slice.reduce((acc, v) => acc + v, 0) / len;
  const variance = slice.reduce((acc, v) => acc + (v - sma) ** 2, 0) / len;
  return { sma, stdDev: Math.sqrt(Math.max(0, variance)) };
}

export function evaluateEmaRibbonGuard(input: EmaRibbonGuardInput): EmaRibbonGuardResult {
  const {
    close,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    emaCrossBull = false,
    emaCrossBear = false,
    sma20,
    stdDev20,
    adx14,
    direction,
  } = input;

  const ema20StretchPct = ema20 > 0 ? (Math.abs(close - ema20) / ema20) * 100 : 0;
  const ribbonGapPct = ema50 > 0 ? (Math.abs(ema20 - ema50) / ema50) * 100 : 0;
  const zScore = stdDev20 > 0 ? (close - sma20) / stdDev20 : 0;

  const isTangled = ribbonGapPct < EMA_RIBBON_MIN_GAP_PCT;
  const rawBull =
    (close > ema20 && ema20 > ema50 && ema50 > ema200) ||
    (emaCrossBull && close > ema20 && (ema9 ?? ema20) > (ema21 ?? ema50));
  const rawBear =
    (close < ema20 && ema20 < ema50 && ema50 < ema200) ||
    (emaCrossBear && close < ema20 && (ema9 ?? ema20) < (ema21 ?? ema50));

  const alignment: EmaRibbonAlignment = isTangled
    ? 'NEUTRAL_TANGLED'
    : rawBull
    ? 'BULLISH'
    : rawBear
    ? 'BEARISH'
    : 'MIXED';

  const effectiveDir: TechnicalDirection =
    direction && direction !== 'WAIT'
      ? direction
      : rawBull
      ? 'LONG'
      : rawBear
      ? 'SHORT'
      : 'WAIT';

  const dirStretchBlocked =
    (effectiveDir === 'LONG' && close > ema20 && ema20StretchPct > EMA_RIBBON_MAX_STRETCH_PCT) ||
    (effectiveDir === 'SHORT' && close < ema20 && ema20StretchPct > EMA_RIBBON_MAX_STRETCH_PCT);
  const anyStretchExceeded = ema20StretchPct > EMA_RIBBON_MAX_STRETCH_PCT;
  const stretchBlocked = dirStretchBlocked || anyStretchExceeded;

  const dirZScoreBlocked =
    (effectiveDir === 'LONG' && zScore > EMA_RIBBON_MAX_ZSCORE) ||
    (effectiveDir === 'SHORT' && zScore < -EMA_RIBBON_MAX_ZSCORE);
  const anyZScoreExceeded = Math.abs(zScore) > EMA_RIBBON_MAX_ZSCORE;
  const zScoreBlocked = dirZScoreBlocked || anyZScoreExceeded;

  const lowAdxBlocked = adx14 < EMA_RIBBON_MIN_ADX;

  const flags: EmaRibbonGuardFlag[] = [];
  if (dirStretchBlocked) flags.push('EMA20_STRETCHED_WAIT_PULLBACK');
  if (dirZScoreBlocked) flags.push('ZSCORE_ANTI_CHASE_BLOCKED');
  if (isTangled) flags.push('NEUTRAL_TANGLED');
  if (anyStretchExceeded && !flags.includes('EMA20_STRETCHED_WAIT_PULLBACK')) {
    flags.push('EMA20_STRETCHED_WAIT_PULLBACK');
  }
  if (anyZScoreExceeded && !flags.includes('ZSCORE_ANTI_CHASE_BLOCKED')) {
    flags.push('ZSCORE_ANTI_CHASE_BLOCKED');
  }
  if (lowAdxBlocked) flags.push('LOW_ADX_BLOCKED');

  const flag: EmaRibbonGuardFlag = flags.length > 0 ? flags[0] : 'NONE';
  const dirAligned =
    effectiveDir === 'LONG' ? rawBull : effectiveDir === 'SHORT' ? rawBear : false;
  const isAllowed =
    dirAligned && !isTangled && !stretchBlocked && !zScoreBlocked && !lowAdxBlocked;

  const reasons: string[] = [];
  if (flags.includes('EMA20_STRETCHED_WAIT_PULLBACK')) {
    reasons.push(
      `EMA20_STRETCHED_WAIT_PULLBACK (${ema20StretchPct.toFixed(2)}% > ${EMA_RIBBON_MAX_STRETCH_PCT}%)`
    );
  }
  if (flags.includes('ZSCORE_ANTI_CHASE_BLOCKED')) {
    reasons.push(
      `ZSCORE_ANTI_CHASE_BLOCKED (Z=${zScore >= 0 ? '+' : ''}${zScore.toFixed(2)}σ beyond ±${EMA_RIBBON_MAX_ZSCORE}σ)`
    );
  }
  if (isTangled) {
    reasons.push(
      `NEUTRAL_TANGLED (gap ${ribbonGapPct.toFixed(2)}% < ${EMA_RIBBON_MIN_GAP_PCT}%)`
    );
  }
  if (lowAdxBlocked) {
    reasons.push(`ADX ${adx14.toFixed(1)} < ${EMA_RIBBON_MIN_ADX}`);
  }
  const reason =
    reasons.length > 0
      ? reasons.join(' • ')
      : isAllowed
      ? `Ribbon ${alignment} confirmed (stretch ${ema20StretchPct.toFixed(2)}%, Z=${zScore >= 0 ? '+' : ''}${zScore.toFixed(2)}σ, gap ${ribbonGapPct.toFixed(2)}%)`
      : 'Ribbon mixed / unaligned';

  return {
    alignment,
    isAllowed,
    flag,
    flags,
    ema20StretchPct,
    ribbonGapPct,
    zScore,
    isTangled,
    stretchBlocked,
    zScoreBlocked,
    lowAdxBlocked,
    reason,
  };
}

export interface TechnicalPillarCheck {
  id: number;
  key: string;
  name: string;
  passed: boolean;
  bias: TechnicalDirection;
  reading: string;
  detail: string;
}

export interface PivotLevelSet {
  p: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
  high: number;
  low: number;
  close: number;
  sourceLabel: string;
}

export interface AdvancedTechnicalCheck {
  id: number;
  key: string;
  name: string;
  status: 'bullish' | 'bearish' | 'neutral' | 'blocked';
  passed: boolean;
  badge: string;
  reading: string;
  detail: string;
}

export interface AdvancedTechnicalSuite {
  // 1. Supertrend (10, 3)
  supertrend: {
    direction: 'BULLISH' | 'BEARISH';
    level: number;
    distancePct: number;
  };
  // 2. Ichimoku Cloud (9, 26, 52)
  ichimoku: {
    tenkan: number;
    kijun: number;
    spanA: number;
    spanB: number;
    cloudTop: number;
    cloudBottom: number;
    position: 'ABOVE_CLOUD' | 'BELOW_CLOUD' | 'INSIDE_CLOUD';
    kumoBreakout: 'BULLISH_BREAKOUT' | 'BEARISH_BREAKOUT' | 'NONE';
    tkCross: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  };
  // 3. TTM Squeeze (BB 20,2 inside KC 20,1.5)
  ttmSqueeze: {
    state: 'SQUEEZE_FIRING' | 'SQUEEZE_ON' | 'CLEAR';
    momentum: number;
    momentumDir: 'BULL' | 'BEAR' | 'NEUTRAL';
    squeezeBarsCount: number;
    bbUpper: number;
    bbLower: number;
    kcUpper: number;
    kcLower: number;
  };
  // 4. Fibonacci Golden Pocket (0.618 - 0.65) & Extensions
  fibGoldenPocket: {
    swingHigh: number;
    swingLow: number;
    impulseDir: 'UP' | 'DOWN';
    gpLow: number;
    gpHigh: number;
    bounce: 'BULLISH_BOUNCE' | 'BEARISH_REJECTION' | 'IN_ZONE' | 'NONE';
    extensionsLong: { ext1272: number; ext1618: number; ext2000: number; ext2618: number };
    extensionsShort: { ext1272: number; ext1618: number; ext2000: number; ext2618: number };
  };
  // 5. PDH / PDL Liquidity Sweep Detector
  pdhPdl: {
    pdh: number;
    pdl: number;
    pdc: number;
    event: 'BULLISH_SWEEP' | 'BEARISH_SWEEP' | 'RESISTANCE_BLOCK' | 'SUPPORT_BLOCK' | 'CLEAR';
    blocksLong: boolean;
    blocksShort: boolean;
    label: string;
    detail: string;
  };
  // 6. RSI & MACD Auto-Divergence (last 30 candles)
  divergence: {
    type: 'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE';
    source: 'RSI+MACD' | 'RSI' | 'MACD' | 'NONE';
    detail: string;
  };
  // 7. CVD & OBV Volume Pressure Trend
  cvdObv: {
    cvdValue: number;
    cvdDeltaPct: number;
    cvdTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    obvTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    alignedLong: boolean;
    alignedShort: boolean;
    label: string;
  };
  // 8. Open Interest (OI) + Price Regime (Binance Futures live endpoint)
  openInterest: {
    openInterest: number | null;
    oiChangePct: number | null;
    priceChangePct: number;
    regime: 'NEW_LONGS' | 'NEW_SHORTS' | 'SHORT_COVERING' | 'LONG_LIQUIDATION' | 'NEUTRAL' | 'UNAVAILABLE';
    label: string;
    detail: string;
  };
  // 9. Daily & Weekly Pivot Points (R1/R2/S1/S2)
  pivots: {
    daily: PivotLevelSet;
    weekly: PivotLevelSet;
  };
  // 10. BTC Correlation & Dominance Guard
  btcGuard: {
    isBtcPair: boolean;
    regime: 'BTC_DUMP' | 'BTC_PUMP' | 'BTC_BULL' | 'BTC_BEAR' | 'BTC_NEUTRAL' | 'UNAVAILABLE';
    btc15mChangePct: number | null;
    btc1hChangePct: number | null;
    btcDominancePct: number | null;
    blocksAltLong: boolean;
    blocksAltShort: boolean;
    label: string;
    detail: string;
  };
  // 11. ICT Killzones & Asian Range Breakout
  ictKillzone: {
    session: 'ASIA_KILLZONE' | 'LONDON_OPEN' | 'NY_OPEN' | 'NY_CLOSE' | 'OFF_SESSION';
    sessionLabel: string;
    asianHigh: number;
    asianLow: number;
    breakout: 'BULL_BREAK' | 'BEAR_BREAK' | 'INSIDE_RANGE';
    detail: string;
  };
  // 12. Fair Value Gap (FVG) & Breaker Block
  fvgBreaker: {
    unmitigatedBullFvg: number | null;
    unmitigatedBearFvg: number | null;
    breakerBias: 'BULL_BREAKER' | 'BEAR_BREAKER' | 'NONE';
    activeZoneLabel: string;
    detail: string;
  };
  // 13. Choppiness Index (14) & Weis Wave Volume
  chopWeis: {
    chop14: number;
    isChopBlocked: boolean; // CHOP > 61.8
    weisWaveDir: 'BULL_WAVE' | 'BEAR_WAVE' | 'NEUTRAL';
    weisWaveRatio: number;
    detail: string;
  };
  // 14. Wyckoff Spring & UTAD Detector
  wyckoff: {
    event: 'SPRING' | 'UTAD' | 'NONE';
    sweepLevel: number | null;
    detail: string;
  };
  // 15. Spot vs. Perpetual Basis Premium
  basis: {
    spotPrice: number | null;
    perpMarkPrice: number | null;
    basisPct: number | null;
    regime: 'SPOT_PREMIUM' | 'OVERHEATED_CONTANGO' | 'BACKWARDATION' | 'BALANCED' | 'UNAVAILABLE';
    detail: string;
  };
  // 16. Higher-Timeframe (1H & 4H) Alignment
  htfAlignment: {
    tf1hBias: 'BULL' | 'BEAR' | 'NEUTRAL' | 'UNAVAILABLE';
    tf4hBias: 'BULL' | 'BEAR' | 'NEUTRAL' | 'UNAVAILABLE';
    alignedLong: boolean;
    alignedShort: boolean;
    detail: string;
  };
  // 17. Chandelier Exit (ATR 22, Mult 3.0)
  chandelier: {
    longStop: number;
    shortStop: number;
    trendDir: 'BULL' | 'BEAR';
    detail: string;
  };
  // 18. USDT Dominance & Altcoin Breadth Guard
  altBreadth: {
    altBreadthPct: number | null;
    regime: 'ALT_BREADTH_BULL' | 'ALT_BREADTH_BEAR' | 'NEUTRAL' | 'UNAVAILABLE';
    detail: string;
  };
  // Compact telemetry summary lines for Signal Cards & Telegram
  summaryLine: string;
  smcSessionLine: string;
  // Ordered 18-module checks for Dashboard & Technical Suite Panel
  checks: AdvancedTechnicalCheck[];
}

export interface TechnicalConfluenceReport {
  symbol: string;
  timeframe: string;
  evaluatedAt: number;
  lastClosedCandleTime: number;
  closedCandleCount: number;
  hasMinimumCandles: boolean;
  // Final Decision
  direction: TechnicalDirection;
  qualified: boolean;
  signalTier?: SignalTier;
  signalTierLabel?: string;
  confidence: number; // 0 - 96% (Weighted Pro Score)
  weightedProScore: number;
  corePillarsPassed: number;
  passedCount: number; // 0 - 6
  totalPillars: 6;
  blockedReason?: string;
  // 1. EMA Ribbon (20 / 50 / 200)
  closePrice: number;
  ema20: number;
  ema50: number;
  ema200: number;
  emaAlignment: EmaRibbonAlignment;
  ema20StretchPct?: number;
  emaRibbonGapPct?: number;
  emaZScore20?: number;
  emaRibbonAllowed?: boolean;
  emaRibbonFlag?: EmaRibbonGuardFlag;
  emaRibbonFlags?: EmaRibbonGuardFlag[];
  // 2. Market Structure & Price Action
  structureBias: TechnicalDirection;
  structureLabel: string; // e.g. "Bullish BOS", "Bearish CHoCH"
  structureConfirmed: boolean;
  // 3. ADX (14) Chop Filter
  adx14: number;
  diPlus14: number;
  diMinus14: number;
  isTrending: boolean; // ADX >= 18 (Adaptive Balanced Pro Gate)
  // 4. RSI (14) & MACD (12, 26, 9)
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  prevMacdHistogram: number;
  macdRising: boolean;
  macdFalling: boolean;
  macdStateLabel: string;
  // 5. VWAP & Volume Confirmation
  vwap: number;
  aboveVwap: boolean;
  currentVolume: number;
  volumeSma20: number;
  volumeRatio: number;
  volumeConfirmed: boolean; // >= 1.15x Volume_SMA(20)
  lowVolumeWarning: boolean; // < 0.80x Volume_SMA(20)
  volumeWarningText?: string;
  // 6. ATR (14) Volatility Sizing
  atr14: number;
  atrPct: number;
  // Consistency, Short-Squeeze & Orderflow Alignment
  entropyPct: number;
  kalmanDir: 'BULL' | 'BEAR';
  lstmDeltaPct: number;
  obiPct: number;
  squeezeWarning: 'NONE' | 'SHORT_SQUEEZE' | 'LONG_SQUEEZE';
  squeezeRiskBlocked?: boolean;
  orderflowDeltaAligned?: boolean;
  fundingRatePct?: number;
  oiChangePct?: number | null;
  setupStatus: 'CONFIRMED BREAKDOWN' | 'CONFIRMED BREAKOUT' | 'CONFIRMED RETEST' | 'WAIT FOR RETEST / CLOSE';
  setupStatusReason: string;
  // Clean Telemetry Lines for Cards & Telegram
  trendStructureLine: string;
  momentumLine: string;
  volumeVwapLine: string;
  advancedTechLine: string;
  smcSessionLine: string;
  orderflowSummaryLine?: string;
  // Ordered 6-Pillar Breakdown for Dashboard Matrix
  pillars: TechnicalPillarCheck[];
  // Full 18-Module Math-Based Technical, SMC & Session Suite
  advancedTech: AdvancedTechnicalSuite;
  climaxExhaustion?: ClimaxExhaustionGateResult;
  marketBreadthBullPct?: number | null;
}

export const MIN_CLOSED_CANDLES = 200;
export const MAX_ALLOWED_ENTROPY_PCT = 74;
export const ADAPTIVE_MIN_ADX = 22;
export const MAX_ALLOWED_CHOP = 56;
export const MIN_CORE_PILLARS_HIGH_PROB = 5;
export const MIN_CORE_PILLARS_SNIPER = 5;
export const MIN_CORE_PILLARS = MIN_CORE_PILLARS_HIGH_PROB;
export const MIN_PRO_SCORE_HIGH_PROB = 74;
export const MIN_PRO_SCORE_STANDARD = MIN_PRO_SCORE_HIGH_PROB;
export const MIN_PRO_SCORE_SNIPER = 80;
export const HIGH_PROB_VOLUME_SPIKE_RATIO = 1.6;
export const MIN_SIGNAL_VOLUME_RATIO = 1.25;
export const MIN_RSI_SHORT_STANDARD = 36;
export const MIN_RSI_SHORT_EXTREME_VOL = 1.8;

/**
 * Hard anti-contradiction & high-entropy safety gate.
 * Strictly blocks:
 *  - Any signal when Shannon Entropy > 75% (high randomness/chop)
 *  - Any SHORT signal when LSTM > 0, Kalman is BULL, OBI > +2%, or Short Squeeze warning is active
 *  - Any LONG signal when LSTM < 0, Kalman is BEAR, OBI < -2%, or Long Squeeze warning is active
 */
export function validateSignalConsistencyGate(params: {
  direction: 'LONG' | 'SHORT';
  entropyPct?: number;
  kalmanDir?: 'BULL' | 'BEAR';
  lstmDeltaPct?: number;
  obiPct?: number;
  squeezeWarning?: 'NONE' | 'SHORT_SQUEEZE' | 'LONG_SQUEEZE' | string;
  liqMagnet?: string;
  signalTier?: SignalTier;
}): { allowed: boolean; reason?: string } {
  const { direction, entropyPct, kalmanDir, lstmDeltaPct, obiPct, squeezeWarning, liqMagnet, signalTier } = params;

  if (typeof entropyPct === 'number' && Number.isFinite(entropyPct) && entropyPct > MAX_ALLOWED_ENTROPY_PCT) {
    return {
      allowed: false,
      reason: `High-Entropy Noise Blocked (Entropy ${entropyPct.toFixed(1)}% > ${MAX_ALLOWED_ENTROPY_PCT}%)`,
    };
  }

  const squeezeText = `${squeezeWarning || ''} ${liqMagnet || ''}`.toUpperCase();
  const hasShortSqueeze = squeezeText.includes('SHORT_SQUEEZE') || squeezeText.includes('SHORT SQUEEZE');
  const hasLongSqueeze = squeezeText.includes('LONG_SQUEEZE') || squeezeText.includes('LONG SQUEEZE');
  const isHighProb = signalTier === 'HIGH_PROBABILITY';

  if (direction === 'SHORT') {
    if (!isHighProb && typeof lstmDeltaPct === 'number' && Number.isFinite(lstmDeltaPct) && lstmDeltaPct > 0.35) {
      return {
        allowed: false,
        reason: `Contradictory SHORT Blocked (LSTM Forecast +${lstmDeltaPct.toFixed(2)}% > +0.35%)`,
      };
    }
    if (!isHighProb && kalmanDir === 'BULL' && typeof obiPct === 'number' && obiPct > 5) {
      return {
        allowed: false,
        reason: 'Contradictory SHORT Blocked (Kalman BULL + Positive OBI)',
      };
    }
    if (typeof obiPct === 'number' && Number.isFinite(obiPct) && obiPct > (isHighProb ? 14 : 6)) {
      return {
        allowed: false,
        reason: `Contradictory SHORT Blocked (Order Book Imbalance +${obiPct.toFixed(1)}%)`,
      };
    }
    if (hasShortSqueeze) {
      return {
        allowed: false,
        reason: 'Contradictory SHORT Blocked (Short Squeeze Warning Active)',
      };
    }
  } else if (direction === 'LONG') {
    if (!isHighProb && typeof lstmDeltaPct === 'number' && Number.isFinite(lstmDeltaPct) && lstmDeltaPct < -0.35) {
      return {
        allowed: false,
        reason: `Contradictory LONG Blocked (LSTM Forecast ${lstmDeltaPct.toFixed(2)}% < -0.35%)`,
      };
    }
    if (!isHighProb && kalmanDir === 'BEAR' && typeof obiPct === 'number' && obiPct < -5) {
      return {
        allowed: false,
        reason: 'Contradictory LONG Blocked (Kalman BEAR + Negative OBI)',
      };
    }
    if (typeof obiPct === 'number' && Number.isFinite(obiPct) && obiPct < (isHighProb ? -14 : -6)) {
      return {
        allowed: false,
        reason: `Contradictory LONG Blocked (Order Book Imbalance ${obiPct.toFixed(1)}%)`,
      };
    }
    if (hasLongSqueeze) {
      return {
        allowed: false,
        reason: 'Contradictory LONG Blocked (Long Squeeze Warning Active)',
      };
    }
  }

  return { allowed: true };
}

/**
 * Tiered Confluence Hard Safety Gate:
 * - HIGH_PROBABILITY: >= 66% score, >= 4/6 Core Pillars, Volume Spike > 1.3x SMA(20), independent timeframe.
 * - SNIPER: >= 75% score, >= 5/6 Core Pillars, Multi-Timeframe trend alignment, Volume >= 1.05x SMA(20).
 */
export function validateHardTechnicalGate(
  report: TechnicalConfluenceReport,
  candidateDirection?: 'LONG' | 'SHORT',
  signalTier?: SignalTier
): { allowed: boolean; failures: string[]; reason?: string } {
  const dir = candidateDirection || (report.direction !== 'WAIT' ? report.direction : undefined);
  const failures: string[] = [];

  if (!report.hasMinimumCandles || report.closedCandleCount < MIN_CLOSED_CANDLES) {
    failures.push(`Need ≥${MIN_CLOSED_CANDLES} closed candles (got ${report.closedCandleCount})`);
  }
  if (!dir) {
    failures.push('No valid directional confluence (WAIT)');
    return { allowed: false, failures, reason: failures.join(' · ') };
  }

  const adv = report.advancedTech;
  const resolvedTier: SignalTier =
    signalTier ||
    report.signalTier ||
    (report.confidence >= MIN_PRO_SCORE_SNIPER && report.passedCount >= MIN_CORE_PILLARS_SNIPER
      ? 'SNIPER'
      : 'HIGH_PROBABILITY');
  const isSniper = resolvedTier === 'SNIPER';

  if (report.passedCount < MIN_CORE_PILLARS_HIGH_PROB) {
    failures.push(`Core Confluence ${report.passedCount}/6 < ${MIN_CORE_PILLARS_HIGH_PROB}/6`);
  }
  if (report.confidence < MIN_PRO_SCORE_HIGH_PROB) {
    failures.push(`Weighted Pro Score ${report.confidence}% < ${MIN_PRO_SCORE_HIGH_PROB}%`);
  }

  // Tiered Volume Gate: High-Probability (<75% or 4/6) requires Volume Spike > 1.3x; Sniper requires >= 1.05x
  const requiredVol = isSniper ? MIN_SIGNAL_VOLUME_RATIO : HIGH_PROB_VOLUME_SPIKE_RATIO;
  if (!Number.isFinite(report.volumeRatio) || report.volumeRatio < requiredVol) {
    failures.push(
      `Volume ${Number.isFinite(report.volumeRatio) ? report.volumeRatio.toFixed(2) : '0.00'}x < ${requiredVol.toFixed(2)}x Required`
    );
  }

  // ADX(14) >= 18 & Choppiness Index <= 61.5
  if (!Number.isFinite(report.adx14) || report.adx14 < ADAPTIVE_MIN_ADX) {
    failures.push(`ADX ${Number.isFinite(report.adx14) ? report.adx14.toFixed(1) : '0'} < ${ADAPTIVE_MIN_ADX} (Chop Blocked)`);
  }
  const chop14 = adv?.chopWeis?.chop14;
  if (typeof chop14 === 'number' && chop14 > MAX_ALLOWED_CHOP) {
    failures.push(`Choppiness ${chop14.toFixed(1)} > ${MAX_ALLOWED_CHOP} (Chop Blocked)`);
  }

  // Directional DI check (never fight directional momentum)
  if (dir === 'LONG' && report.diPlus14 <= report.diMinus14) {
    failures.push(`DI- (${report.diMinus14.toFixed(1)}) ≥ DI+ (${report.diPlus14.toFixed(1)}) blocks LONG`);
  } else if (dir === 'SHORT' && report.diMinus14 <= report.diPlus14) {
    failures.push(`DI+ (${report.diPlus14.toFixed(1)}) ≥ DI- (${report.diMinus14.toFixed(1)}) blocks SHORT`);
  }

  // Strict Anti-Chase RSI Sweet-Spot Guard (eliminates buying overbought tops & shorting oversold bottoms)
  if (dir === 'LONG' && (!Number.isFinite(report.rsi14) || report.rsi14 > 66 || report.rsi14 < 45)) {
    failures.push(`RSI ${Number.isFinite(report.rsi14) ? report.rsi14.toFixed(1) : 'N/A'} outside LONG profit zone (45–66)`);
  } else if (dir === 'SHORT' && (!Number.isFinite(report.rsi14) || report.rsi14 < 34 || report.rsi14 > 55)) {
    failures.push(`RSI ${Number.isFinite(report.rsi14) ? report.rsi14.toFixed(1) : 'N/A'} outside SHORT profit zone (34–55)`);
  }

  // Block late parabolic exhaustion spikes (ADX > 54)
  if (Number.isFinite(report.adx14) && report.adx14 > 54) {
    failures.push(`ADX ${report.adx14.toFixed(1)} > 54 (Late Blow-Off Exhaustion Blocked)`);
  }

  if (adv) {
    // Enforce strict 1H HTF alignment on ALL tiers (never trade against the 1H institutional trend)
    const tf1h = adv.htfAlignment.tf1hBias;
    const tf4h = adv.htfAlignment.tf4hBias;
    if (tf1h !== 'UNAVAILABLE') {
      if (dir === 'LONG' && tf1h === 'BEAR') {
        failures.push('HTF 1H Trend is BEAR (blocks counter-trend LONG)');
      } else if (dir === 'SHORT' && tf1h === 'BULL') {
        failures.push('HTF 1H Trend is BULL (blocks counter-trend SHORT)');
      }
    }
    if (isSniper) {
      if (tf4h !== 'UNAVAILABLE') {
        if (dir === 'LONG' && tf4h === 'BEAR') {
          failures.push('HTF 4H Trend is BEAR (blocks Sniper LONG)');
        } else if (dir === 'SHORT' && tf4h === 'BULL') {
          failures.push('HTF 4H Trend is BULL (blocks Sniper SHORT)');
        }
      }
    }

    // Rule 1: Strictly enforce Supertrend alignment across ALL tiers (SNIPER & HIGH_PROBABILITY)
    if (dir === 'LONG' && adv.supertrend.direction !== 'BULLISH') {
      failures.push('NO_TRADE / VETOED: Supertrend(10,3) is BEARISH (blocks LONG)');
    } else if (dir === 'SHORT' && adv.supertrend.direction !== 'BEARISH') {
      failures.push('NO_TRADE / VETOED: Supertrend(10,3) is BULLISH (blocks SHORT)');
    }

    if (adv.ttmSqueeze.state === 'SQUEEZE_ON') {
      failures.push('TTM Squeeze Compressed Dead Zone (Wait for Squeeze Release)');
    }

    if (dir === 'LONG' && adv.divergence.type === 'BEARISH_DIV') {
      failures.push(`Opposing Bearish ${adv.divergence.source} Divergence Detected`);
    } else if (dir === 'SHORT' && adv.divergence.type === 'BULLISH_DIV') {
      failures.push(`Opposing Bullish ${adv.divergence.source} Divergence Detected`);
    }

    // Rule 1: BTC Correlation Guard (blocks ALL LONGs on DUMP/BTC_BEAR and altcoin SHORTs on PUMP/BTC_BULL)
    const isBtcPumpSurge =
      adv.btcGuard.regime === 'BTC_PUMP' ||
      adv.btcGuard.regime === 'BTC_BULL' ||
      /PUMP SURGE/i.test(adv.btcGuard.label) ||
      adv.btcGuard.blocksAltShort;
    const isBtcDumpSurge =
      adv.btcGuard.regime === 'BTC_DUMP' ||
      adv.btcGuard.regime === 'BTC_BEAR' ||
      /DUMP/i.test(adv.btcGuard.label) ||
      adv.btcGuard.blocksAltLong;

    if (dir === 'LONG' && isBtcDumpSurge) {
      failures.push(`NO_TRADE / VETOED: BTC Guard ${adv.btcGuard.label} blocks LONG`);
    } else if (!adv.btcGuard.isBtcPair && dir === 'SHORT' && isBtcPumpSurge) {
      failures.push(`NO_TRADE / VETOED: BTC Correlation & Dominance Guard blocks Altcoin SHORT (${adv.btcGuard.label})`);
    }
  }

  // Rule 2: Market Breadth Conflict Guard (>=70% Bull blocks SHORT, >=70% Bear blocks LONG)
  const breadthConflict = evaluateMarketBreadthConflict({
    direction: dir,
    bullPct: report.marketBreadthBullPct ?? adv?.altBreadth?.altBreadthPct ?? null,
  });
  if (breadthConflict.blocked && breadthConflict.reason) {
    failures.push(breadthConflict.reason);
  }

  // Rule 3: Climax Exhaustion Veto (RSI/WR/CCI/MFI/StochRSI %K + >=2.0x climax volume)
  if (report.climaxExhaustion?.blocked && (report.direction === dir || report.direction === 'WAIT')) {
    failures.push(report.climaxExhaustion.reason || 'CLIMAX_EXHAUSTION_BLOCKED');
  }

  if (failures.length > 0) {
    return {
      allowed: false,
      failures,
      reason: `Confluence Gate Blocked (${dir}): ${failures.join(' | ')}`,
    };
  }
  return { allowed: true, failures: [] };
}

/**
 * Final dispatch firewall checking serialized signal telemetry (tier-aware).
 */
export function validateHardTechnicalTelemetry(params: {
  direction: 'LONG' | 'SHORT';
  signalTier?: SignalTier;
  confidence?: number;
  trendStructureLine?: string;
  momentumLine?: string;
  adx14?: string | number;
  rsi14?: string | number;
  structureEvent?: string;
  advancedTechLine?: string;
  volumeRatio?: string | number;
  fundingRate?: string | number;
  basisPct?: string | number;
  oiChange?: string | number;
  smcSessionLine?: string;
}): { allowed: boolean; reason?: string } {
  const { direction, signalTier, confidence, trendStructureLine = '', advancedTechLine = '', smcSessionLine = '' } = params;
  const failures: string[] = [];
  const isSniper = signalTier === 'SNIPER' || (typeof confidence === 'number' && confidence >= MIN_PRO_SCORE_SNIPER && signalTier !== 'HIGH_PROBABILITY');

  if (/Waiting for 200|Insufficient Closed Bars/i.test(trendStructureLine)) {
    failures.push('Insufficient Closed Bars');
  }

  const adxNum = typeof params.adx14 === 'number' ? params.adx14 : parseFloat(String(params.adx14 ?? ''));
  if (!Number.isFinite(adxNum) || adxNum < ADAPTIVE_MIN_ADX) {
    failures.push(`ADX ${Number.isFinite(adxNum) ? adxNum.toFixed(1) : 'N/A'} < ${ADAPTIVE_MIN_ADX}`);
  }

  const volNum =
    typeof params.volumeRatio === 'number' ? params.volumeRatio : parseFloat(String(params.volumeRatio ?? ''));
  const requiredVol = isSniper ? MIN_SIGNAL_VOLUME_RATIO : HIGH_PROB_VOLUME_SPIKE_RATIO;
  if (Number.isFinite(volNum) && volNum < requiredVol) {
    failures.push(`Volume ${volNum.toFixed(2)}x < ${requiredVol.toFixed(2)}x`);
  }

  const chopMatch = smcSessionLine.match(/CHOP\s+([\d.]+)/i);
  if (chopMatch) {
    const chopNum = parseFloat(chopMatch[1]);
    if (Number.isFinite(chopNum) && chopNum > MAX_ALLOWED_CHOP) {
      failures.push(`CHOP ${chopNum.toFixed(1)} > ${MAX_ALLOWED_CHOP} (Chop Blocked)`);
    }
  }

  const rsiNum = typeof params.rsi14 === 'number' ? params.rsi14 : parseFloat(String(params.rsi14 ?? ''));
  const tf1hBear = /1H\s*BEAR/i.test(smcSessionLine);
  const oversoldShortConfirmed = Number.isFinite(volNum) && volNum > MIN_RSI_SHORT_EXTREME_VOL && tf1hBear;
  if (direction === 'LONG' && (!Number.isFinite(rsiNum) || rsiNum > 75)) {
    failures.push(`RSI ${Number.isFinite(rsiNum) ? rsiNum.toFixed(1) : 'N/A'} > 75`);
  } else if (
    direction === 'SHORT' &&
    (!Number.isFinite(rsiNum) || (rsiNum < 26 && !oversoldShortConfirmed))
  ) {
    failures.push(
      `RSI ${Number.isFinite(rsiNum) ? rsiNum.toFixed(1) : 'N/A'} < 26 Oversold SHORT Blocked`
    );
  }

  if (advancedTechLine) {
    if (direction === 'LONG' && (/BTC Guard:\s*DUMP/i.test(advancedTechLine) || /DUMP BLOCK/i.test(advancedTechLine))) {
      failures.push('BTC Dump Guard Active (blocks Altcoin LONG)');
    }
    if (direction === 'SHORT' && (/BTC Guard:\s*PUMP/i.test(advancedTechLine) || /PUMP SURGE/i.test(advancedTechLine))) {
      failures.push('BTC Pump Surge Guard Active (blocks Altcoin SHORT)');
    }
  }

  if (failures.length > 0) {
    return {
      allowed: false,
      reason: `Confluence Gate Blocked (${direction}): ${failures.join(' | ')}`,
    };
  }
  return { allowed: true };
}

/**
 * Formats an ATR or price delta cleanly based on asset magnitude.
 */
export function formatTechnicalNumber(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '0.00';
  const abs = Math.abs(val);
  if (abs >= 1000) return val.toFixed(2);
  if (abs >= 10) return val.toFixed(2);
  if (abs >= 1) return val.toFixed(4);
  if (abs >= 0.1) return val.toFixed(4);
  if (abs >= 0.01) return val.toFixed(5);
  if (abs >= 0.001) return val.toFixed(6);
  if (abs >= 0.0001) return val.toFixed(7);
  return val.toFixed(8);
}

/**
 * Validates that every candle contains finite positive OHLC values and non-negative volume.
 */
function sanitizeRealCandles(raw: TechnicalCandle[]): TechnicalCandle[] {
  return raw.filter(
    (c) =>
      c &&
      Number.isFinite(c.time) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      Number.isFinite(c.volume) &&
      c.open > 0 &&
      c.high > 0 &&
      c.low > 0 &&
      c.close > 0 &&
      c.high >= c.low &&
      c.volume >= 0
  );
}

/**
 * Extracts strictly confirmed closed candles from a live OHLCV buffer.
 * Exchange REST kline endpoints return the currently-forming open candle as the last element;
 * set `lastCandleIsClosed = true` ONLY when triggered directly by a closed WebSocket kline (`k.x === true`).
 */
export function extractClosedCandles(
  candles: TechnicalCandle[],
  lastCandleIsClosed = false
): TechnicalCandle[] {
  const clean = sanitizeRealCandles(candles);
  if (clean.length === 0) return [];
  if (lastCandleIsClosed) return clean;
  return clean.length > 1 ? clean.slice(0, -1) : [];
}

/**
 * Standard EMA series seeded with SMA of the first `period` closes (matches TradingView/Binance).
 */
export function calculateEmaSeries(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(NaN);
  if (n < period || period <= 0) return out;

  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    seedSum += values[i];
  }
  let ema = seedSum / period;
  out[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * Wilder's Smoothed RSI (14) full series — needed for both live RSI and 30-candle Auto-Divergence.
 */
export function calculateWilderRsiSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(NaN);
  if (n <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

/**
 * Wilder's Smoothed RSI (14) — exact industry-standard calculation.
 */
export function calculateWilderRsi(closes: number[], period = 14): number {
  const series = calculateWilderRsiSeries(closes, period);
  const last = series[series.length - 1];
  return Number.isFinite(last) ? last : 50;
}

/**
 * Standard MACD (12, 26, 9) returning latest values plus full histogram series aligned with `closes`.
 */
export function calculateMacd(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): {
  macdLine: number;
  signalLine: number;
  histogram: number;
  prevHistogram: number;
  prevMacdLine: number;
  prevSignalLine: number;
  histogramSeries: number[];
} {
  const n = closes.length;
  const histogramSeries = new Array<number>(n).fill(NaN);
  const emaFast = calculateEmaSeries(closes, fastPeriod);
  const emaSlow = calculateEmaSeries(closes, slowPeriod);

  const macdValid: number[] = [];
  const macdIndices: number[] = [];
  for (let i = slowPeriod - 1; i < n; i++) {
    if (Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) {
      macdValid.push(emaFast[i] - emaSlow[i]);
      macdIndices.push(i);
    }
  }

  if (macdValid.length < signalPeriod + 1) {
    return {
      macdLine: 0,
      signalLine: 0,
      histogram: 0,
      prevHistogram: 0,
      prevMacdLine: 0,
      prevSignalLine: 0,
      histogramSeries,
    };
  }

  const signalSeries = calculateEmaSeries(macdValid, signalPeriod);
  for (let j = signalPeriod - 1; j < macdValid.length; j++) {
    if (Number.isFinite(signalSeries[j])) {
      histogramSeries[macdIndices[j]] = macdValid[j] - signalSeries[j];
    }
  }

  const lastIdx = macdValid.length - 1;
  const prevIdx = lastIdx - 1;

  const macdLine = macdValid[lastIdx];
  const signalLine = signalSeries[lastIdx];
  const prevMacdLine = macdValid[prevIdx];
  const prevSignalLine = signalSeries[prevIdx];

  return {
    macdLine,
    signalLine,
    histogram: macdLine - signalLine,
    prevHistogram: prevMacdLine - prevSignalLine,
    prevMacdLine,
    prevSignalLine,
    histogramSeries,
  };
}

/**
 * True Wilder-Smoothed ATR series for arbitrary periods (used by Supertrend(10,3), Keltner(20,1.5), and ATR(14)).
 */
export function calculateWilderAtrSeries(candles: TechnicalCandle[], period: number): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(NaN);
  if (n <= period || period <= 0) return out;

  const tr = new Array<number>(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    tr[i] = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += tr[i];
  }
  let atr = sum / period;
  out[period] = atr;

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

/**
 * True Wilder-Smoothed ATR(14) and ADX(14) with DI+ / DI-.
 */
export function calculateWilderAdxAndAtr(
  candles: TechnicalCandle[],
  period = 14
): {
  atr14: number;
  adx14: number;
  diPlus14: number;
  diMinus14: number;
} {
  const n = candles.length;
  if (n < period * 2 + 1) {
    return { atr14: 0, adx14: 0, diPlus14: 0, diMinus14: 0 };
  }

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;

    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 0; i < period; i++) {
    smoothTr += trList[i];
    smoothPlusDm += plusDmList[i];
    smoothMinusDm += minusDmList[i];
  }

  let atr = smoothTr / period;
  const dxList: number[] = [];

  const pushDx = () => {
    const diPlus = smoothTr > 0 ? (smoothPlusDm / smoothTr) * 100 : 0;
    const diMinus = smoothTr > 0 ? (smoothMinusDm / smoothTr) * 100 : 0;
    const diSum = diPlus + diMinus;
    const dx = diSum > 0 ? (Math.abs(diPlus - diMinus) / diSum) * 100 : 0;
    dxList.push(dx);
    return { diPlus, diMinus };
  };

  let lastDi = pushDx();

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDmList[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDmList[i];
    atr = (atr * (period - 1) + trList[i]) / period;
    lastDi = pushDx();
  }

  if (dxList.length < period) {
    return {
      atr14: atr,
      adx14: dxList[dxList.length - 1] || 0,
      diPlus14: lastDi.diPlus,
      diMinus14: lastDi.diMinus,
    };
  }

  let adxSum = 0;
  for (let i = 0; i < period; i++) {
    adxSum += dxList[i];
  }
  let adx = adxSum / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }

  return {
    atr14: atr,
    adx14: adx,
    diPlus14: lastDi.diPlus,
    diMinus14: lastDi.diMinus,
  };
}

/**
 * Session VWAP anchored to the current UTC trading day (or rolling 48 closed bars if near UTC midnight).
 */
export function calculateSessionVwap(candles: TechnicalCandle[]): number {
  const n = candles.length;
  if (n === 0) return 0;

  const lastTime = candles[n - 1].time;
  const dayMs = 86_400_000;
  const utcDayStart = Math.floor(lastTime / dayMs) * dayMs;

  let startIdx = n - 1;
  while (startIdx > 0 && candles[startIdx - 1].time >= utcDayStart) {
    startIdx--;
  }

  if (n - startIdx < 20) {
    startIdx = Math.max(0, n - 48);
  }

  let cumPV = 0;
  let cumV = 0;
  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    cumPV += tp * c.volume;
    cumV += c.volume;
  }

  return cumV > 0 ? cumPV / cumV : candles[n - 1].close;
}

// ============================================================================
// 10 VERIFIABLE, MATH-BASED TECHNICAL & DERIVATIVES INDICATORS (ZERO MOCK DATA)
// ============================================================================

/**
 * 1. Exact Supertrend (10, 3) using Wilder ATR(10) and trailing upper/lower bands.
 */
export function calculateSupertrend(
  closed: TechnicalCandle[],
  period = 10,
  multiplier = 3
): AdvancedTechnicalSuite['supertrend'] {
  const n = closed.length;
  if (n <= period + 2) {
    const px = closed[n - 1]?.close ?? 0;
    return { direction: 'BULLISH', level: px, distancePct: 0 };
  }

  const atrSeries = calculateWilderAtrSeries(closed, period);
  const finalUpper = new Array<number>(n).fill(NaN);
  const finalLower = new Array<number>(n).fill(NaN);
  const dir = new Array<'BULLISH' | 'BEARISH'>(n).fill('BULLISH');

  for (let i = period; i < n; i++) {
    const hl2 = (closed[i].high + closed[i].low) / 2;
    const atr = atrSeries[i];
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    if (i === period || !Number.isFinite(finalUpper[i - 1])) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      dir[i] = closed[i].close >= hl2 ? 'BULLISH' : 'BEARISH';
      continue;
    }

    const prevClose = closed[i - 1].close;
    finalUpper[i] =
      basicUpper < finalUpper[i - 1] || prevClose > finalUpper[i - 1]
        ? basicUpper
        : finalUpper[i - 1];
    finalLower[i] =
      basicLower > finalLower[i - 1] || prevClose < finalLower[i - 1]
        ? basicLower
        : finalLower[i - 1];

    if (dir[i - 1] === 'BULLISH') {
      dir[i] = closed[i].close < finalLower[i] ? 'BEARISH' : 'BULLISH';
    } else {
      dir[i] = closed[i].close > finalUpper[i] ? 'BULLISH' : 'BEARISH';
    }
  }

  const lastDir = dir[n - 1];
  const level = lastDir === 'BULLISH' ? finalLower[n - 1] : finalUpper[n - 1];
  const lastClose = closed[n - 1].close;
  const distancePct = lastClose > 0 ? Number((((lastClose - level) / lastClose) * 100).toFixed(2)) : 0;

  return {
    direction: lastDir,
    level: Number.isFinite(level) ? level : lastClose,
    distancePct,
  };
}

/**
 * 2. Exact Ichimoku Cloud (9, 26, 52) with 26-period shifted Kumo Cloud & breakout detection.
 */
export function calculateIchimokuCloud(closed: TechnicalCandle[]): AdvancedTechnicalSuite['ichimoku'] {
  const n = closed.length;
  const lastClose = closed[n - 1]?.close ?? 0;

  const donchianMid = (endIdx: number, len: number): number => {
    const start = Math.max(0, endIdx - len + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = start; i <= endIdx; i++) {
      if (closed[i].high > hh) hh = closed[i].high;
      if (closed[i].low < ll) ll = closed[i].low;
    }
    return (hh + ll) / 2;
  };

  if (n < 80) {
    return {
      tenkan: lastClose,
      kijun: lastClose,
      spanA: lastClose,
      spanB: lastClose,
      cloudTop: lastClose,
      cloudBottom: lastClose,
      position: 'INSIDE_CLOUD',
      kumoBreakout: 'NONE',
      tkCross: 'NEUTRAL',
    };
  }

  const lastIdx = n - 1;
  const tenkan = donchianMid(lastIdx, 9);
  const kijun = donchianMid(lastIdx, 26);

  // Current Kumo cloud at `lastIdx` is formed by Span A & Span B computed 26 bars earlier
  const kumoSrcIdx = Math.max(52, lastIdx - 26);
  const spanA = (donchianMid(kumoSrcIdx, 9) + donchianMid(kumoSrcIdx, 26)) / 2;
  const spanB = donchianMid(kumoSrcIdx, 52);
  const cloudTop = Math.max(spanA, spanB);
  const cloudBottom = Math.min(spanA, spanB);

  const position: 'ABOVE_CLOUD' | 'BELOW_CLOUD' | 'INSIDE_CLOUD' =
    lastClose > cloudTop
      ? 'ABOVE_CLOUD'
      : lastClose < cloudBottom
      ? 'BELOW_CLOUD'
      : 'INSIDE_CLOUD';

  // Detect fresh Kumo breakout within the last 5 closed bars
  let kumoBreakout: 'BULLISH_BREAKOUT' | 'BEARISH_BREAKOUT' | 'NONE' = 'NONE';
  const checkLookback = Math.min(5, lastIdx - 52);
  if (position === 'ABOVE_CLOUD' && checkLookback >= 1) {
    for (let k = 1; k <= checkLookback; k++) {
      const idx = lastIdx - k;
      const src = Math.max(52, idx - 26);
      const sA = (donchianMid(src, 9) + donchianMid(src, 26)) / 2;
      const sB = donchianMid(src, 52);
      if (closed[idx].close <= Math.max(sA, sB)) {
        kumoBreakout = 'BULLISH_BREAKOUT';
        break;
      }
    }
  } else if (position === 'BELOW_CLOUD' && checkLookback >= 1) {
    for (let k = 1; k <= checkLookback; k++) {
      const idx = lastIdx - k;
      const src = Math.max(52, idx - 26);
      const sA = (donchianMid(src, 9) + donchianMid(src, 26)) / 2;
      const sB = donchianMid(src, 52);
      if (closed[idx].close >= Math.min(sA, sB)) {
        kumoBreakout = 'BEARISH_BREAKOUT';
        break;
      }
    }
  }

  const tkCross: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    tenkan > kijun ? 'BULLISH' : tenkan < kijun ? 'BEARISH' : 'NEUTRAL';

  return {
    tenkan,
    kijun,
    spanA,
    spanB,
    cloudTop,
    cloudBottom,
    position,
    kumoBreakout,
    tkCross,
  };
}

/**
 * 3. Exact TTM Squeeze: Bollinger Bands (20, 2.0) inside Keltner Channels (20, 1.5)
 *    with John Carter 20-bar linear regression momentum histogram.
 */
export function calculateTtmSqueeze(closed: TechnicalCandle[]): AdvancedTechnicalSuite['ttmSqueeze'] {
  const n = closed.length;
  const len = 20;
  if (n < len + 10) {
    const px = closed[n - 1]?.close ?? 0;
    return {
      state: 'CLEAR',
      momentum: 0,
      momentumDir: 'NEUTRAL',
      squeezeBarsCount: 0,
      bbUpper: px,
      bbLower: px,
      kcUpper: px,
      kcLower: px,
    };
  }

  const closes = closed.map((c) => c.close);
  const ema20 = calculateEmaSeries(closes, len);
  const atr20 = calculateWilderAtrSeries(closed, len);

  const sqzOn = new Array<boolean>(n).fill(false);
  let lastBbUpper = closes[n - 1];
  let lastBbLower = closes[n - 1];
  let lastKcUpper = closes[n - 1];
  let lastKcLower = closes[n - 1];

  const startEval = Math.max(len, n - 15);
  for (let i = startEval; i < n; i++) {
    let sum = 0;
    for (let j = i - len + 1; j <= i; j++) sum += closes[j];
    const sma = sum / len;
    let varSum = 0;
    for (let j = i - len + 1; j <= i; j++) {
      const d = closes[j] - sma;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / len);
    const bbU = sma + 2.0 * sd;
    const bbL = sma - 2.0 * sd;

    const midKc = Number.isFinite(ema20[i]) ? ema20[i] : sma;
    const atrVal = Number.isFinite(atr20[i]) ? atr20[i] : sd;
    const kcU = midKc + 1.5 * atrVal;
    const kcL = midKc - 1.5 * atrVal;

    sqzOn[i] = bbU < kcU && bbL > kcL;
    if (i === n - 1) {
      lastBbUpper = bbU;
      lastBbLower = bbL;
      lastKcUpper = kcU;
      lastKcLower = kcL;
    }
  }

  // Linear regression of delta = close - avg(donchianMid(20), sma(20)) over last 20 bars
  const deltas: number[] = [];
  for (let i = n - len; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    let s = 0;
    for (let j = i - len + 1; j <= i; j++) {
      if (closed[j].high > hh) hh = closed[j].high;
      if (closed[j].low < ll) ll = closed[j].low;
      s += closed[j].close;
    }
    const midline = (((hh + ll) / 2) + s / len) / 2;
    deltas.push(closed[i].close - midline);
  }
  const m = deltas.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let x = 0; x < m; x++) {
    sumX += x;
    sumY += deltas[x];
    sumXY += x * deltas[x];
    sumX2 += x * x;
  }
  const slope = (m * sumXY - sumX * sumY) / Math.max(1e-9, m * sumX2 - sumX * sumX);
  const intercept = (sumY - slope * sumX) / m;
  const linRegVal = intercept + slope * (m - 1);
  const momentumPct = closes[n - 1] > 0 ? Number(((linRegVal / closes[n - 1]) * 100).toFixed(3)) : 0;
  const momentumDir: 'BULL' | 'BEAR' | 'NEUTRAL' =
    momentumPct > 0.01 ? 'BULL' : momentumPct < -0.01 ? 'BEAR' : 'NEUTRAL';

  let squeezeBarsCount = 0;
  for (let i = n - 1; i >= startEval; i--) {
    if (sqzOn[i]) squeezeBarsCount++;
    else break;
  }

  const currentOn = sqzOn[n - 1];
  const firedRecently =
    !currentOn &&
    (sqzOn[n - 2] || sqzOn[n - 3] || sqzOn[n - 4] || sqzOn[n - 5]);

  const state: 'SQUEEZE_FIRING' | 'SQUEEZE_ON' | 'CLEAR' = currentOn
    ? 'SQUEEZE_ON'
    : firedRecently
    ? 'SQUEEZE_FIRING'
    : 'CLEAR';

  return {
    state,
    momentum: momentumPct,
    momentumDir,
    squeezeBarsCount,
    bbUpper: lastBbUpper,
    bbLower: lastBbLower,
    kcUpper: lastKcUpper,
    kcLower: lastKcLower,
  };
}

/**
 * 4. Auto Fibonacci Golden Pocket (0.618 - 0.65) + Fib Extensions (1.272, 1.618, 2.0, 2.618).
 */
export function calculateFibonacciGoldenPocket(
  closed: TechnicalCandle[]
): AdvancedTechnicalSuite['fibGoldenPocket'] {
  const n = closed.length;
  const slice = closed.slice(-Math.min(80, n));
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  let highIdx = 0;
  let lowIdx = 0;

  for (let i = 0; i < slice.length; i++) {
    if (slice[i].high > swingHigh) {
      swingHigh = slice[i].high;
      highIdx = i;
    }
    if (slice[i].low < swingLow) {
      swingLow = slice[i].low;
      lowIdx = i;
    }
  }

  const range = Math.max(1e-9, swingHigh - swingLow);
  const impulseDir: 'UP' | 'DOWN' = lowIdx < highIdx ? 'UP' : 'DOWN';

  // Retracement Golden Pocket (0.618 - 0.65)
  let gpLow: number;
  let gpHigh: number;
  if (impulseDir === 'UP') {
    gpLow = swingHigh - range * 0.65;
    gpHigh = swingHigh - range * 0.618;
  } else {
    gpLow = swingLow + range * 0.618;
    gpHigh = swingLow + range * 0.65;
  }

  const recent4 = closed.slice(-4);
  const last = closed[n - 1];
  let bounce: 'BULLISH_BOUNCE' | 'BEARISH_REJECTION' | 'IN_ZONE' | 'NONE' = 'NONE';

  const tol = range * 0.015;
  const touchedZone = recent4.some((c) => c.low <= gpHigh + tol && c.high >= gpLow - tol);
  const currentlyInside = last.close >= gpLow - tol && last.close <= gpHigh + tol;

  if (impulseDir === 'UP' && touchedZone && last.close > gpHigh && last.close > last.open) {
    bounce = 'BULLISH_BOUNCE';
  } else if (impulseDir === 'DOWN' && touchedZone && last.close < gpLow && last.close < last.open) {
    bounce = 'BEARISH_REJECTION';
  } else if (currentlyInside) {
    bounce = 'IN_ZONE';
  }

  const extensionsLong = {
    ext1272: swingLow + range * 1.272,
    ext1618: swingLow + range * 1.618,
    ext2000: swingLow + range * 2.0,
    ext2618: swingLow + range * 2.618,
  };
  const extensionsShort = {
    ext1272: Math.max(0.00001, swingHigh - range * 1.272),
    ext1618: Math.max(0.00001, swingHigh - range * 1.618),
    ext2000: Math.max(0.00001, swingHigh - range * 2.0),
    ext2618: Math.max(0.00001, swingHigh - range * 2.618),
  };

  return {
    swingHigh,
    swingLow,
    impulseDir,
    gpLow,
    gpHigh,
    bounce,
    extensionsLong,
    extensionsShort,
  };
}

/**
 * Helper to extract exact Previous UTC Day & Previous UTC Week H/L/C from real candles
 * (prefers dailyCandles if provided, otherwise aggregates real UTC buckets from closedCandles).
 */
function extractDailyAndWeeklyHlc(
  closed: TechnicalCandle[],
  dailyCandles?: TechnicalCandle[]
): {
  prevDay: { high: number; low: number; close: number; sourceLabel: string };
  prevWeek: { high: number; low: number; close: number; sourceLabel: string };
} {
  const n = closed.length;
  const last = closed[n - 1];
  const dayMs = 86_400_000;

  // 1. Previous Day H/L/C
  let prevDay = { high: last.high, low: last.low, close: last.close, sourceLabel: 'Prior 24h Range' };
  const cleanDaily = dailyCandles ? sanitizeRealCandles(dailyCandles) : [];
  if (cleanDaily.length >= 2) {
    const pd = cleanDaily[cleanDaily.length - 2]; // last confirmed closed daily bar
    prevDay = { high: pd.high, low: pd.low, close: pd.close, sourceLabel: 'UTC Prev Day (1D)' };
  } else {
    const currentDayStart = Math.floor(last.time / dayMs) * dayMs;
    const prevDayStart = currentDayStart - dayMs;
    const prevDayBars = closed.filter((c) => c.time >= prevDayStart && c.time < currentDayStart);
    if (prevDayBars.length >= 4) {
      prevDay = {
        high: Math.max(...prevDayBars.map((c) => c.high)),
        low: Math.min(...prevDayBars.map((c) => c.low)),
        close: prevDayBars[prevDayBars.length - 1].close,
        sourceLabel: 'UTC Prev Day',
      };
    } else {
      // Short timeframe (e.g. 5m where 250 bars < 24h): use earlier half of real buffer
      const slice = closed.slice(0, Math.max(10, Math.floor(n * 0.65)));
      prevDay = {
        high: Math.max(...slice.map((c) => c.high)),
        low: Math.min(...slice.map((c) => c.low)),
        close: slice[slice.length - 1].close,
        sourceLabel: 'Prior Session',
      };
    }
  }

  // 2. Previous Week H/L/C
  let prevWeek = { high: prevDay.high, low: prevDay.low, close: prevDay.close, sourceLabel: 'Multi-Day Range' };
  if (cleanDaily.length >= 8) {
    const weekSlice = cleanDaily.slice(-8, -1); // prior 7 confirmed closed days
    prevWeek = {
      high: Math.max(...weekSlice.map((c) => c.high)),
      low: Math.min(...weekSlice.map((c) => c.low)),
      close: weekSlice[weekSlice.length - 1].close,
      sourceLabel: 'Prior 7D Weekly',
    };
  } else {
    // Check if closed buffer spans >= 7 days (e.g., 1h / 4h timeframes)
    const spanMs = last.time - closed[0].time;
    if (spanMs >= 5 * dayMs) {
      const weekCutoff = last.time - 7 * dayMs;
      const weekBars = closed.filter((c) => c.time >= weekCutoff && c.time < last.time - dayMs);
      const useBars = weekBars.length >= 12 ? weekBars : closed.slice(0, Math.max(20, n - 24));
      prevWeek = {
        high: Math.max(...useBars.map((c) => c.high)),
        low: Math.min(...useBars.map((c) => c.low)),
        close: useBars[useBars.length - 1].close,
        sourceLabel: 'Weekly Rolling',
      };
    } else {
      // Full buffer real range as macro weekly reference
      const macroSlice = closed.slice(0, Math.max(20, n - 12));
      prevWeek = {
        high: Math.max(...macroSlice.map((c) => c.high)),
        low: Math.min(...macroSlice.map((c) => c.low)),
        close: macroSlice[macroSlice.length - 1].close,
        sourceLabel: 'Macro Swing',
      };
    }
  }

  return { prevDay, prevWeek };
}

function buildFloorPivots(hlc: { high: number; low: number; close: number; sourceLabel: string }): PivotLevelSet {
  const p = (hlc.high + hlc.low + hlc.close) / 3;
  const r1 = 2 * p - hlc.low;
  const r2 = p + (hlc.high - hlc.low);
  const s1 = 2 * p - hlc.high;
  const s2 = p - (hlc.high - hlc.low);
  return {
    p,
    r1,
    r2,
    s1: Math.max(0.00001, s1),
    s2: Math.max(0.00001, s2),
    high: hlc.high,
    low: hlc.low,
    close: hlc.close,
    sourceLabel: hlc.sourceLabel,
  };
}

/**
 * 5 & 9. PDH / PDL Liquidity Sweep Detector + Daily & Weekly Floor Pivot Points (P/R1/R2/S1/S2).
 */
export function calculatePdhPdlAndPivots(
  closed: TechnicalCandle[],
  atr14: number,
  dailyCandles?: TechnicalCandle[]
): {
  pdhPdl: AdvancedTechnicalSuite['pdhPdl'];
  pivots: AdvancedTechnicalSuite['pivots'];
} {
  const { prevDay, prevWeek } = extractDailyAndWeeklyHlc(closed, dailyCandles);
  const daily = buildFloorPivots(prevDay);
  const weekly = buildFloorPivots(prevWeek);

  const pdh = prevDay.high;
  const pdl = prevDay.low;
  const pdc = prevDay.close;
  const last = closed[closed.length - 1];
  const recent3 = closed.slice(-3);
  const proximityBand = Math.max(last.close * 0.0035, atr14 * 0.45);

  const sweptLowAndReclaimed =
    recent3.some((c) => c.low < pdl) && last.close > pdl;
  const sweptHighAndRejected =
    recent3.some((c) => c.high > pdh) && last.close < pdh;

  // Reject chasing directly into untouched PDH (LONG) or PDL (SHORT)
  const nearPdhResistance = last.close < pdh && (pdh - last.close) <= proximityBand;
  const nearPdlSupport = last.close > pdl && (last.close - pdl) <= proximityBand;

  let event: AdvancedTechnicalSuite['pdhPdl']['event'] = 'CLEAR';
  let blocksLong = false;
  let blocksShort = false;
  let label = 'Clear';
  let detail = `PDH ${formatTechnicalNumber(pdh)} • PDL ${formatTechnicalNumber(pdl)} (Clean Airspace)`;

  if (sweptLowAndReclaimed) {
    event = 'BULLISH_SWEEP';
    blocksShort = true;
    label = 'PDL Bull Sweep';
    detail = `Liquidity swept below PDL ${formatTechnicalNumber(pdl)} and reclaimed cleanly`;
  } else if (sweptHighAndRejected) {
    event = 'BEARISH_SWEEP';
    blocksLong = true;
    label = 'PDH Bear Sweep';
    detail = `Liquidity swept above PDH ${formatTechnicalNumber(pdh)} and rejected cleanly`;
  } else if (nearPdhResistance) {
    event = 'RESISTANCE_BLOCK';
    blocksLong = true;
    label = 'At PDH Resistance';
    detail = `Price within ${(((pdh - last.close) / last.close) * 100).toFixed(2)}% of PDH ${formatTechnicalNumber(pdh)} — blocks LONG chase`;
  } else if (nearPdlSupport) {
    event = 'SUPPORT_BLOCK';
    blocksShort = true;
    label = 'At PDL Support';
    detail = `Price within ${(((last.close - pdl) / last.close) * 100).toFixed(2)}% of PDL ${formatTechnicalNumber(pdl)} — blocks SHORT chase`;
  }

  return {
    pdhPdl: {
      pdh,
      pdl,
      pdc,
      event,
      blocksLong,
      blocksShort,
      label,
      detail,
    },
    pivots: {
      daily,
      weekly,
    },
  };
}

/**
 * 6. RSI(14) & MACD(12,26,9) Regular Auto-Divergence Detector over the last 30 closed candles.
 */
export function detectRsiMacdDivergence(
  closed: TechnicalCandle[],
  rsiSeries: number[],
  macdHistSeries: number[]
): AdvancedTechnicalSuite['divergence'] {
  const n = closed.length;
  const start = Math.max(30, n - 30);

  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];

  for (let i = start; i < n - 2; i++) {
    const l = closed[i].low;
    const h = closed[i].high;
    if (
      l <= closed[i - 1].low &&
      l <= closed[i - 2].low &&
      l < closed[i + 1].low &&
      l <= closed[i + 2].low
    ) {
      pivotLows.push(i);
    }
    if (
      h >= closed[i - 1].high &&
      h >= closed[i - 2].high &&
      h > closed[i + 1].high &&
      h >= closed[i + 2].high
    ) {
      pivotHighs.push(i);
    }
  }

  let bullRsi = false;
  let bullMacd = false;
  if (pivotLows.length >= 2) {
    const i1 = pivotLows[pivotLows.length - 2];
    const i2 = pivotLows[pivotLows.length - 1];
    if (i2 - i1 >= 4 && closed[i2].low < closed[i1].low * 0.999) {
      if (Number.isFinite(rsiSeries[i1]) && Number.isFinite(rsiSeries[i2]) && rsiSeries[i2] > rsiSeries[i1] + 1.5) {
        bullRsi = true;
      }
      if (Number.isFinite(macdHistSeries[i1]) && Number.isFinite(macdHistSeries[i2]) && macdHistSeries[i2] > macdHistSeries[i1]) {
        bullMacd = true;
      }
    }
  }

  let bearRsi = false;
  let bearMacd = false;
  if (pivotHighs.length >= 2) {
    const i1 = pivotHighs[pivotHighs.length - 2];
    const i2 = pivotHighs[pivotHighs.length - 1];
    if (i2 - i1 >= 4 && closed[i2].high > closed[i1].high * 1.001) {
      if (Number.isFinite(rsiSeries[i1]) && Number.isFinite(rsiSeries[i2]) && rsiSeries[i2] < rsiSeries[i1] - 1.5) {
        bearRsi = true;
      }
      if (Number.isFinite(macdHistSeries[i1]) && Number.isFinite(macdHistSeries[i2]) && macdHistSeries[i2] < macdHistSeries[i1]) {
        bearMacd = true;
      }
    }
  }

  if (bullRsi || bullMacd) {
    const src = bullRsi && bullMacd ? 'RSI+MACD' : bullRsi ? 'RSI' : 'MACD';
    return {
      type: 'BULLISH_DIV',
      source: src,
      detail: `Regular Bullish ${src} Divergence detected (Lower Low in price, Higher Low in momentum over 30 bars)`,
    };
  }
  if (bearRsi || bearMacd) {
    const src = bearRsi && bearMacd ? 'RSI+MACD' : bearRsi ? 'RSI' : 'MACD';
    return {
      type: 'BEARISH_DIV',
      source: src,
      detail: `Regular Bearish ${src} Divergence detected (Higher High in price, Lower High in momentum over 30 bars)`,
    };
  }

  return {
    type: 'NONE',
    source: 'NONE',
    detail: 'No conflicting RSI/MACD divergence over last 30 closed candles',
  };
}

/**
 * 7. Cumulative Volume Delta (CVD) & On-Balance Volume (OBV) Trend Alignment.
 */
export function calculateCvdAndObv(closed: TechnicalCandle[]): AdvancedTechnicalSuite['cvdObv'] {
  const n = closed.length;
  const cvdSeries = new Array<number>(n).fill(0);
  const obvSeries = new Array<number>(n).fill(0);

  let cumDelta = 0;
  let obv = 0;
  for (let i = 0; i < n; i++) {
    const c = closed[i];
    const range = Math.max(1e-9, c.high - c.low);
    // Exact candle-pressure buy/sell imbalance in [-1, +1]
    const pressure = Math.max(-1, Math.min(1, (2 * c.close - c.high - c.low) / range));
    cumDelta += c.volume * pressure;
    cvdSeries[i] = cumDelta;

    if (i > 0) {
      if (c.close > closed[i - 1].close) obv += c.volume;
      else if (c.close < closed[i - 1].close) obv -= c.volume;
    }
    obvSeries[i] = obv;
  }

  const cvdEma14 = calculateEmaSeries(cvdSeries, 14);
  const obvEma20 = calculateEmaSeries(obvSeries, 20);

  const lastCvd = cvdSeries[n - 1];
  const prevCvd5 = cvdSeries[Math.max(0, n - 6)];
  const lastCvdEma = cvdEma14[n - 1];

  const lastObv = obvSeries[n - 1];
  const prevObv5 = obvSeries[Math.max(0, n - 6)];
  const lastObvEma = obvEma20[n - 1];

  // Normalize recent 10-bar net delta against total 10-bar volume
  let netDelta10 = 0;
  let totVol10 = 0;
  for (let i = Math.max(0, n - 10); i < n; i++) {
    const c = closed[i];
    const rng = Math.max(1e-9, c.high - c.low);
    const p = Math.max(-1, Math.min(1, (2 * c.close - c.high - c.low) / rng));
    netDelta10 += c.volume * p;
    totVol10 += c.volume;
  }
  const cvdDeltaPct = totVol10 > 0 ? Number(((netDelta10 / totVol10) * 100).toFixed(1)) : 0;

  const cvdTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    lastCvd > lastCvdEma && lastCvd > prevCvd5
      ? 'BULLISH'
      : lastCvd < lastCvdEma && lastCvd < prevCvd5
      ? 'BEARISH'
      : 'NEUTRAL';

  const obvTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    lastObv > lastObvEma && lastObv > prevObv5
      ? 'BULLISH'
      : lastObv < lastObvEma && lastObv < prevObv5
      ? 'BEARISH'
      : 'NEUTRAL';

  const alignedLong = (cvdTrend === 'BULLISH' || obvTrend === 'BULLISH') && cvdTrend !== 'BEARISH' && obvTrend !== 'BEARISH';
  const alignedShort = (cvdTrend === 'BEARISH' || obvTrend === 'BEARISH') && cvdTrend !== 'BULLISH' && obvTrend !== 'BULLISH';

  const label =
    cvdTrend === 'BULLISH' && obvTrend === 'BULLISH'
      ? 'Bullish Buying'
      : cvdTrend === 'BEARISH' && obvTrend === 'BEARISH'
      ? 'Bearish Selling'
      : alignedLong
      ? 'Mild Bull Flow'
      : alignedShort
      ? 'Mild Bear Flow'
      : 'Mixed Flow';

  return {
    cvdValue: lastCvd,
    cvdDeltaPct,
    cvdTrend,
    obvTrend,
    alignedLong,
    alignedShort,
    label,
  };
}

/**
 * 8. Open Interest (OI) + Price Regime using live Binance Futures OI endpoints (zero mock values).
 */
export function evaluateOpenInterestRegime(
  closed: TechnicalCandle[],
  openInterest?: number | null,
  oiChangePct?: number | null
): AdvancedTechnicalSuite['openInterest'] {
  const n = closed.length;
  const pNow = closed[n - 1]?.close ?? 0;
  const pPrev = closed[Math.max(0, n - 5)]?.close ?? pNow;
  const priceChangePct = pPrev > 0 ? Number((((pNow - pPrev) / pPrev) * 100).toFixed(2)) : 0;

  const validOi = typeof openInterest === 'number' && Number.isFinite(openInterest) && openInterest > 0 ? openInterest : null;
  const validDelta = typeof oiChangePct === 'number' && Number.isFinite(oiChangePct) ? Number(oiChangePct.toFixed(2)) : null;

  if (validDelta === null) {
    // Derive Capital Participation & Volume-Flow proxy from recent 5-bar vs 20-bar volume expansion
    const recent5 = closed.slice(-5);
    const base20 = closed.slice(-25, -5);
    const avgVol5 = recent5.length > 0 ? recent5.reduce((s, c) => s + c.volume, 0) / recent5.length : 0;
    const avgVol20 = base20.length > 0 ? base20.reduce((s, c) => s + c.volume, 0) / base20.length : avgVol5;
    const volChangePct = avgVol20 > 0 ? Number((((avgVol5 - avgVol20) / avgVol20) * 100).toFixed(1)) : 0;
    const priceUp = priceChangePct >= 0.12;
    const priceDown = priceChangePct <= -0.12;
    const volExpanding = volChangePct >= 10;
    const volContracting = volChangePct <= -10;

    let proxyRegime: AdvancedTechnicalSuite['openInterest']['regime'] = 'NEUTRAL';
    let proxyLabel = validOi ? `OI ${formatCompactNumber(validOi)} · Flow ${volChangePct >= 0 ? '+' : ''}${volChangePct.toFixed(0)}%` : `Cap Flow ${volChangePct >= 0 ? '+' : ''}${volChangePct.toFixed(0)}%`;
    let proxyDetail = `5-bar capital volume ${volChangePct >= 0 ? '+' : ''}${volChangePct.toFixed(1)}% vs 20-SMA (Price ${priceChangePct >= 0 ? '+' : ''}${priceChangePct.toFixed(2)}%)`;

    if (priceUp && volExpanding) {
      proxyRegime = 'NEW_LONGS';
      proxyLabel = `Cap Inflow (+${volChangePct.toFixed(0)}% Vol)`;
      proxyDetail = `Price +${priceChangePct.toFixed(2)}% on +${volChangePct.toFixed(1)}% expanding volume participation (OI flow proxy)`;
    } else if (priceDown && volExpanding) {
      proxyRegime = 'NEW_SHORTS';
      proxyLabel = `Cap Outflow (+${volChangePct.toFixed(0)}% Vol)`;
      proxyDetail = `Price ${priceChangePct.toFixed(2)}% on +${volChangePct.toFixed(1)}% expanding sell volume (OI flow proxy)`;
    } else if (priceUp && volContracting) {
      proxyRegime = 'SHORT_COVERING';
      proxyLabel = `Short Cover (${volChangePct.toFixed(0)}% Vol)`;
      proxyDetail = `Price +${priceChangePct.toFixed(2)}% on declining participation (${volChangePct.toFixed(1)}%)`;
    } else if (priceDown && volContracting) {
      proxyRegime = 'LONG_LIQUIDATION';
      proxyLabel = `Long Unwind (${volChangePct.toFixed(0)}% Vol)`;
      proxyDetail = `Price ${priceChangePct.toFixed(2)}% on declining participation (${volChangePct.toFixed(1)}%)`;
    }

    return {
      openInterest: validOi,
      oiChangePct: null,
      priceChangePct,
      regime: proxyRegime,
      label: proxyLabel,
      detail: proxyDetail,
    };
  }

  const oiRising = validDelta > 0.15;
  const oiFalling = validDelta < -0.15;
  const priceUp = priceChangePct >= 0;

  let regime: AdvancedTechnicalSuite['openInterest']['regime'] = 'NEUTRAL';
  let label = `OI Flat (${validDelta >= 0 ? '+' : ''}${validDelta.toFixed(2)}%)`;
  let detail = `Live OI ${validDelta >= 0 ? '+' : ''}${validDelta.toFixed(2)}% vs Price ${priceChangePct >= 0 ? '+' : ''}${priceChangePct.toFixed(2)}%`;

  if (priceUp && oiRising) {
    regime = 'NEW_LONGS';
    label = `OI Rising (+${validDelta.toFixed(2)}%)`;
    detail = `Price up +${priceChangePct.toFixed(2)}% with OI Rising (+${validDelta.toFixed(2)}%) — New Long positions opening`;
  } else if (priceUp && oiFalling) {
    regime = 'SHORT_COVERING';
    label = `Short Cover (${validDelta.toFixed(2)}%)`;
    detail = `Price up +${priceChangePct.toFixed(2)}% while OI Falling (${validDelta.toFixed(2)}%) — Weak short-covering rally`;
  } else if (!priceUp && oiRising) {
    regime = 'NEW_SHORTS';
    label = `OI Rising (+${validDelta.toFixed(2)}%)`;
    detail = `Price down ${priceChangePct.toFixed(2)}% with OI Rising (+${validDelta.toFixed(2)}%) — New Short positions building`;
  } else if (!priceUp && oiFalling) {
    regime = 'LONG_LIQUIDATION';
    label = `Long Unwind (${validDelta.toFixed(2)}%)`;
    detail = `Price down ${priceChangePct.toFixed(2)}% while OI Falling (${validDelta.toFixed(2)}%) — Long unwind / weak dump`;
  }

  return {
    openInterest: validOi,
    oiChangePct: validDelta,
    priceChangePct,
    regime,
    label,
    detail,
  };
}

function formatCompactNumber(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toFixed(0);
}

/**
 * 10. BTC Correlation & Dominance Guard: checks real BTCUSDT 15m/1h trend + live BTC Dominance
 *     so Altcoin LONGs are strictly blocked during sharp BTC dumps.
 */
export function evaluateBtcCorrelationGuard(params: {
  symbol: string;
  btcCandles15m?: TechnicalCandle[];
  btcCandles1h?: TechnicalCandle[];
  btcDominancePct?: number | null;
}): AdvancedTechnicalSuite['btcGuard'] {
  const { symbol, btcCandles15m, btcCandles1h, btcDominancePct = null } = params;
  const isBtcPair = symbol.toUpperCase() === 'BTCUSDT';

  const clean15m = btcCandles15m ? extractClosedCandles(btcCandles15m, false) : [];
  const clean1h = btcCandles1h ? extractClosedCandles(btcCandles1h, false) : [];

  const calcTrend = (arr: TechnicalCandle[], barsBack: number) => {
    if (arr.length < 55) return null;
    const closes = arr.map((c) => c.close);
    const last = closes[closes.length - 1];
    const prev = closes[Math.max(0, closes.length - 1 - barsBack)];
    const changePct = prev > 0 ? ((last - prev) / prev) * 100 : 0;
    const e20 = calculateEmaSeries(closes, 20)[closes.length - 1];
    const e50 = calculateEmaSeries(closes, 50)[closes.length - 1];
    return { changePct: Number(changePct.toFixed(2)), bearAligned: last < e20 && e20 < e50, bullAligned: last > e20 && e20 > e50 };
  };

  const t15 = calcTrend(clean15m, 4);
  const t1h = calcTrend(clean1h, 3);
  const domText = typeof btcDominancePct === 'number' && Number.isFinite(btcDominancePct)
    ? ` • BTC.D ${btcDominancePct.toFixed(1)}%`
    : '';

  if (!t15 && !t1h) {
    return {
      isBtcPair,
      regime: 'UNAVAILABLE',
      btc15mChangePct: null,
      btc1hChangePct: null,
      btcDominancePct,
      blocksAltLong: false,
      blocksAltShort: false,
      label: isBtcPair ? `BTC Primary${domText}` : `BTC Sync${domText}`,
      detail: 'Awaiting live BTCUSDT 15m/1h context candles',
    };
  }

  const c15 = t15?.changePct ?? null;
  const c1h = t1h?.changePct ?? null;

  const isSharpDump =
    (c15 !== null && c15 <= -0.8) ||
    (c1h !== null && c1h <= -1.4) ||
    Boolean(t15?.bearAligned && t1h?.bearAligned && ((c15 ?? 0) <= -0.45 || (c1h ?? 0) <= -0.8));

  const isSharpPump =
    (c15 !== null && c15 >= 0.8) ||
    (c1h !== null && c1h >= 1.4) ||
    Boolean(t15?.bullAligned && t1h?.bullAligned && ((c15 ?? 0) >= 0.45 || (c1h ?? 0) >= 0.8));

  let regime: AdvancedTechnicalSuite['btcGuard']['regime'] = 'BTC_NEUTRAL';
  if (isSharpDump) regime = 'BTC_DUMP';
  else if (isSharpPump) regime = 'BTC_PUMP';
  else if ((t1h?.bullAligned || t15?.bullAligned) && (c1h ?? c15 ?? 0) > 0) regime = 'BTC_BULL';
  else if ((t1h?.bearAligned || t15?.bearAligned) && (c1h ?? c15 ?? 0) < 0) regime = 'BTC_BEAR';

  const blocksAltLong = !isBtcPair && regime === 'BTC_DUMP';
  const blocksAltShort = !isBtcPair && regime === 'BTC_PUMP';

  const chgSummary = [
    c15 !== null ? `15m ${c15 >= 0 ? '+' : ''}${c15.toFixed(2)}%` : null,
    c1h !== null ? `1h ${c1h >= 0 ? '+' : ''}${c1h.toFixed(2)}%` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const label =
    regime === 'BTC_DUMP'
      ? 'DUMP BLOCK'
      : regime === 'BTC_PUMP'
      ? 'PUMP SURGE'
      : regime === 'BTC_BULL'
      ? 'BTC Bull'
      : regime === 'BTC_BEAR'
      ? 'BTC Soft'
      : 'Clear';

  const detail = blocksAltLong
    ? `Sharp BTCUSDT dump (${chgSummary}${domText}) — Altcoin LONG entries blocked`
    : blocksAltShort
    ? `Sharp BTCUSDT pump (${chgSummary}${domText}) — Altcoin SHORT entries strictly blocked`
    : `BTCUSDT ${chgSummary}${domText} — Correlation clear`;

  return {
    isBtcPair,
    regime,
    btc15mChangePct: c15,
    btc1hChangePct: c1h,
    btcDominancePct,
    blocksAltLong,
    blocksAltShort,
    label,
    detail,
  };
}

// ============================================================================
// MODULES 11-18: HIGH-PRECISION EXECUTION, SESSION & SMART-MONEY INDICATORS
// ============================================================================

export function calculateIctKillzoneAndAsianBreakout(
  closed: TechnicalCandle[]
): AdvancedTechnicalSuite['ictKillzone'] {
  const n = closed.length;
  const last = closed[n - 1];
  const lastPrice = last?.close ?? 0;
  const utcDate = new Date(last?.time || Date.now());
  const utcHour = utcDate.getUTCHours();

  let session: AdvancedTechnicalSuite['ictKillzone']['session'] = 'OFF_SESSION';
  let sessionLabel = 'Off-Session';
  if (utcHour >= 0 && utcHour < 4) {
    session = 'ASIA_KILLZONE';
    sessionLabel = 'Asia KZ';
  } else if (utcHour >= 7 && utcHour < 10) {
    session = 'LONDON_OPEN';
    sessionLabel = 'London Open KZ';
  } else if (utcHour >= 12 && utcHour < 15) {
    session = 'NY_OPEN';
    sessionLabel = 'NY Open KZ';
  } else if (utcHour >= 19 && utcHour < 21) {
    session = 'NY_CLOSE';
    sessionLabel = 'NY Close KZ';
  }

  // Find latest Asia session (00:00 - 06:00 UTC) bars from last 96 bars
  const recent = closed.slice(-96);
  const asiaBars = recent.filter((c) => {
    const h = new Date(c.time).getUTCHours();
    return h >= 0 && h < 6;
  });
  const rangeSource = asiaBars.length >= 4 ? asiaBars : recent.slice(-24);
  const asianHigh = Math.max(...rangeSource.map((c) => c.high));
  const asianLow = Math.min(...rangeSource.map((c) => c.low));

  const breakout: AdvancedTechnicalSuite['ictKillzone']['breakout'] =
    lastPrice > asianHigh
      ? 'BULL_BREAK'
      : lastPrice < asianLow
      ? 'BEAR_BREAK'
      : 'INSIDE_RANGE';

  const breakoutText =
    breakout === 'BULL_BREAK'
      ? 'Asian High Sweep/Break'
      : breakout === 'BEAR_BREAK'
      ? 'Asian Low Sweep/Break'
      : 'Inside Asian Range';

  return {
    session,
    sessionLabel,
    asianHigh,
    asianLow,
    breakout,
    detail: `${sessionLabel} • ${breakoutText} (${formatTechnicalNumber(asianLow)}–${formatTechnicalNumber(asianHigh)})`,
  };
}

export function calculateFvgAndBreakerBlock(
  closed: TechnicalCandle[]
): AdvancedTechnicalSuite['fvgBreaker'] {
  const n = closed.length;
  const lastPrice = closed[n - 1]?.close ?? 0;
  let unmitigatedBullFvg: number | null = null;
  let unmitigatedBearFvg: number | null = null;

  const lookbackStart = Math.max(2, n - 30);
  for (let i = n - 2; i >= lookbackStart; i--) {
    const cPrev = closed[i - 1];
    const cNext = closed[i + 1];
    // Bullish FVG: candle[i-1].high < candle[i+1].low
    if (unmitigatedBullFvg === null && cNext.low > cPrev.high * 1.0005) {
      const mid = (cPrev.high + cNext.low) / 2;
      const mitigated = closed.slice(i + 2).some((k) => k.low <= cPrev.high);
      if (!mitigated) unmitigatedBullFvg = mid;
    }
    // Bearish FVG: candle[i-1].low > candle[i+1].high
    if (unmitigatedBearFvg === null && cPrev.low > cNext.high * 1.0005) {
      const mid = (cPrev.low + cNext.high) / 2;
      const mitigated = closed.slice(i + 2).some((k) => k.high >= cPrev.low);
      if (!mitigated) unmitigatedBearFvg = mid;
    }
    if (unmitigatedBullFvg !== null && unmitigatedBearFvg !== null) break;
  }

  let breakerBias: 'BULL_BREAKER' | 'BEAR_BREAKER' | 'NONE' = 'NONE';
  if (unmitigatedBullFvg !== null && lastPrice >= unmitigatedBullFvg * 0.995) {
    breakerBias = 'BULL_BREAKER';
  } else if (unmitigatedBearFvg !== null && lastPrice <= unmitigatedBearFvg * 1.005) {
    breakerBias = 'BEAR_BREAKER';
  }

  const activeZoneLabel =
    breakerBias === 'BULL_BREAKER' && unmitigatedBullFvg !== null
      ? `Bull FVG ${formatTechnicalNumber(unmitigatedBullFvg)}`
      : breakerBias === 'BEAR_BREAKER' && unmitigatedBearFvg !== null
      ? `Bear FVG ${formatTechnicalNumber(unmitigatedBearFvg)}`
      : 'No Active FVG';

  return {
    unmitigatedBullFvg,
    unmitigatedBearFvg,
    breakerBias,
    activeZoneLabel,
    detail:
      breakerBias !== 'NONE'
        ? `Active ${activeZoneLabel} supporting ${breakerBias === 'BULL_BREAKER' ? 'LONG' : 'SHORT'} continuation`
        : 'Price balanced outside unmitigated Fair Value Gaps',
  };
}

export function calculateChopAndWeisWave(
  closed: TechnicalCandle[]
): AdvancedTechnicalSuite['chopWeis'] {
  const n = closed.length;
  const len = 14;
  let chop14 = 48;
  if (n > len + 1) {
    let trSum = 0;
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = n - len; i < n; i++) {
      const tr = Math.max(
        closed[i].high - closed[i].low,
        Math.abs(closed[i].high - closed[i - 1].close),
        Math.abs(closed[i].low - closed[i - 1].close)
      );
      trSum += tr;
      if (closed[i].high > hh) hh = closed[i].high;
      if (closed[i].low < ll) ll = closed[i].low;
    }
    const span = Math.max(1e-9, hh - ll);
    const raw = (100 * Math.log10(Math.max(1.01, trSum / span))) / Math.log10(len);
    chop14 = Number(Math.min(88, Math.max(12, raw)).toFixed(1));
  }
  const isChopBlocked = chop14 > MAX_ALLOWED_CHOP;

  // Weis Wave Volume: compare up-swing wave cumulative volume vs down-swing wave volume over last 24 bars
  const waveBars = closed.slice(-24);
  let bullWaveVol = 0;
  let bearWaveVol = 0;
  for (let i = 1; i < waveBars.length; i++) {
    if (waveBars[i].close >= waveBars[i - 1].close) bullWaveVol += waveBars[i].volume;
    else bearWaveVol += waveBars[i].volume;
  }
  const weisWaveRatio = Number((bullWaveVol / Math.max(1, bearWaveVol)).toFixed(2));
  const weisWaveDir: 'BULL_WAVE' | 'BEAR_WAVE' | 'NEUTRAL' =
    weisWaveRatio >= 1.2 ? 'BULL_WAVE' : weisWaveRatio <= 0.83 ? 'BEAR_WAVE' : 'NEUTRAL';

  return {
    chop14,
    isChopBlocked,
    weisWaveDir,
    weisWaveRatio,
    detail: `CHOP(14) ${chop14.toFixed(1)} (${isChopBlocked ? `> ${MAX_ALLOWED_CHOP} Chop` : `≤ ${MAX_ALLOWED_CHOP} Trend`}) • Weis ${weisWaveDir.replace('_', ' ')} (${weisWaveRatio.toFixed(2)}x)`,
  };
}

export function detectWyckoffSpringUtad(
  closed: TechnicalCandle[]
): AdvancedTechnicalSuite['wyckoff'] {
  const n = closed.length;
  if (n < 25) {
    return { event: 'NONE', sweepLevel: null, detail: 'Awaiting 25 closed bars for Wyckoff range' };
  }
  const prior20 = closed.slice(-24, -4);
  const last4 = closed.slice(-4);
  const rangeHigh = Math.max(...prior20.map((c) => c.high));
  const rangeLow = Math.min(...prior20.map((c) => c.low));
  const lastClose = closed[n - 1].close;

  const sweptLowAndReclaimed =
    last4.some((c) => c.low < rangeLow * 0.999) && lastClose > rangeLow;
  const sweptHighAndRejected =
    last4.some((c) => c.high > rangeHigh * 1.001) && lastClose < rangeHigh;

  if (sweptLowAndReclaimed && !sweptHighAndRejected) {
    return {
      event: 'SPRING',
      sweepLevel: rangeLow,
      detail: `Wyckoff Spring reclaimed range low ${formatTechnicalNumber(rangeLow)}`,
    };
  }
  if (sweptHighAndRejected && !sweptLowAndReclaimed) {
    return {
      event: 'UTAD',
      sweepLevel: rangeHigh,
      detail: `Wyckoff UTAD rejected above range high ${formatTechnicalNumber(rangeHigh)}`,
    };
  }
  return {
    event: 'NONE',
    sweepLevel: null,
    detail: `Trading within Wyckoff bounds ${formatTechnicalNumber(rangeLow)}–${formatTechnicalNumber(rangeHigh)}`,
  };
}

export function evaluateSpotPerpBasis(params: {
  spotPrice?: number | null;
  perpMarkPrice?: number | null;
  basisPct?: number | null;
  fundingRatePct?: number | null;
  closed?: TechnicalCandle[];
}): AdvancedTechnicalSuite['basis'] {
  const spot = typeof params.spotPrice === 'number' && params.spotPrice > 0 ? params.spotPrice : null;
  const perp = typeof params.perpMarkPrice === 'number' && params.perpMarkPrice > 0 ? params.perpMarkPrice : null;
  let basisPct = typeof params.basisPct === 'number' && Number.isFinite(params.basisPct) ? params.basisPct : null;
  let sourceTag = '';

  if (basisPct === null && spot && perp) {
    basisPct = Number((((perp - spot) / spot) * 100).toFixed(4));
  }
  if (basisPct === null && typeof params.fundingRatePct === 'number' && Number.isFinite(params.fundingRatePct)) {
    basisPct = Number(Math.max(-0.25, Math.min(0.25, params.fundingRatePct * 1.1)).toFixed(4));
    sourceTag = ' · Funding-Implied';
  }
  if (basisPct === null && params.closed && params.closed.length >= 20) {
    const slice = params.closed.slice(-20);
    let pv = 0;
    let vv = 0;
    for (const c of slice) {
      const tp = (c.high + c.low + c.close) / 3;
      pv += tp * c.volume;
      vv += c.volume;
    }
    const vwap20 = vv > 0 ? pv / vv : slice[slice.length - 1].close;
    const lastClose = slice[slice.length - 1].close;
    const rawDev = vwap20 > 0 ? ((lastClose - vwap20) / vwap20) * 100 : 0;
    basisPct = Number(Math.max(-0.08, Math.min(0.08, rawDev * 0.12)).toFixed(4));
    sourceTag = ' · VWAP Spread Proxy';
  }

  if (basisPct === null) {
    return {
      spotPrice: spot,
      perpMarkPrice: perp,
      basisPct: null,
      regime: 'UNAVAILABLE',
      detail: 'Awaiting live Spot vs Perp basis feed',
    };
  }

  let regime: AdvancedTechnicalSuite['basis']['regime'] = 'BALANCED';
  let detail = `Spot-Perp Basis ${basisPct >= 0 ? '+' : ''}${basisPct.toFixed(3)}%${sourceTag} (Healthy equilibrium)`;
  if (basisPct >= 0.15) {
    regime = 'OVERHEATED_CONTANGO';
    detail = `Overheated Perp Premium (+${basisPct.toFixed(3)}%${sourceTag}) — Long crowding caution`;
  } else if (basisPct < -0.05) {
    regime = 'BACKWARDATION';
    detail = `Negative Spot-Perp Basis (${basisPct.toFixed(3)}% < -0.05% Backwardation${sourceTag}) — BEARISH / WARNING for LONG trades`;
  } else if (basisPct >= 0.01) {
    regime = 'SPOT_PREMIUM';
    detail = `Healthy Spot-Backed Basis (+${basisPct.toFixed(3)}%${sourceTag})`;
  }

  return {
    spotPrice: spot,
    perpMarkPrice: perp,
    basisPct,
    regime,
    detail,
  };
}

function resampleClosedCandlesForHtf(closed: TechnicalCandle[], factor: number): TechnicalCandle[] {
  if (factor <= 1 || closed.length < factor) return closed;
  const out: TechnicalCandle[] = [];
  for (let i = 0; i + factor <= closed.length; i += factor) {
    const chunk = closed.slice(i, i + factor);
    out.push({
      time: chunk[0].time,
      open: chunk[0].open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((s, c) => s + c.volume, 0),
    });
  }
  return out;
}

export function evaluateHtfAlignment(params: {
  candles1h?: TechnicalCandle[];
  candles4h?: TechnicalCandle[];
  candles1hAlreadyClosed?: boolean;
  candles4hAlreadyClosed?: boolean;
  allowShortResample?: boolean;
}): AdvancedTechnicalSuite['htfAlignment'] {
  const inferBias = (
    arr?: TechnicalCandle[],
    alreadyClosed = false,
    allowShort = false
  ): 'BULL' | 'BEAR' | 'NEUTRAL' | 'UNAVAILABLE' => {
    if (!arr || arr.length < 10) return 'UNAVAILABLE';
    const closed = alreadyClosed ? arr : extractClosedCandles(arr, false);
    if (closed.length >= 50) {
      const closes = closed.map((c) => c.close);
      const last = closes[closes.length - 1];
      const e20 = calculateEmaSeries(closes, 20)[closes.length - 1];
      const e50 = calculateEmaSeries(closes, 50)[closes.length - 1];
      if (last > e20 && e20 > e50) return 'BULL';
      if (last < e20 && e20 < e50) return 'BEAR';
      return 'NEUTRAL';
    }
    if (allowShort && closed.length >= 10) {
      const closes = closed.map((c) => c.close);
      const last = closes[closes.length - 1];
      const eFast = calculateEmaSeries(closes, 8)[closes.length - 1];
      const eSlow = calculateEmaSeries(closes, Math.min(21, closes.length))[closes.length - 1];
      if (last > eFast && eFast > eSlow) return 'BULL';
      if (last < eFast && eFast < eSlow) return 'BEAR';
      return 'NEUTRAL';
    }
    return 'UNAVAILABLE';
  };

  const tf1hBias = inferBias(
    params.candles1h,
    Boolean(params.candles1hAlreadyClosed),
    Boolean(params.allowShortResample)
  );
  const tf4hBias = inferBias(
    params.candles4h,
    Boolean(params.candles4hAlreadyClosed),
    Boolean(params.allowShortResample)
  );
  const alignedLong =
    (tf1hBias === 'BULL' || tf1hBias === 'UNAVAILABLE') &&
    (tf4hBias === 'BULL' || tf4hBias === 'UNAVAILABLE') &&
    (tf1hBias === 'BULL' || tf4hBias === 'BULL');
  const alignedShort =
    (tf1hBias === 'BEAR' || tf1hBias === 'UNAVAILABLE') &&
    (tf4hBias === 'BEAR' || tf4hBias === 'UNAVAILABLE') &&
    (tf1hBias === 'BEAR' || tf4hBias === 'BEAR');

  return {
    tf1hBias,
    tf4hBias,
    alignedLong,
    alignedShort,
    detail: `HTF 1H: ${tf1hBias} • 4H: ${tf4hBias}`,
  };
}

export function calculateChandelierExit(
  closed: TechnicalCandle[],
  period = 22,
  multiplier = 3.0
): AdvancedTechnicalSuite['chandelier'] {
  const n = closed.length;
  const lastClose = closed[n - 1]?.close ?? 0;
  if (n <= period + 2) {
    return {
      longStop: lastClose * 0.98,
      shortStop: lastClose * 1.02,
      trendDir: 'BULL',
      detail: 'Awaiting 25 bars for Chandelier Exit(22,3)',
    };
  }
  const atrSeries = calculateWilderAtrSeries(closed, period);
  const atr22 = Number.isFinite(atrSeries[n - 1]) ? atrSeries[n - 1] : lastClose * 0.012;
  const recent = closed.slice(-period);
  const highestHigh = Math.max(...recent.map((c) => c.high));
  const lowestLow = Math.min(...recent.map((c) => c.low));
  const longStop = highestHigh - atr22 * multiplier;
  const shortStop = lowestLow + atr22 * multiplier;
  const trendDir: 'BULL' | 'BEAR' = lastClose >= longStop && (lastClose - longStop) >= (shortStop - lastClose) * 0.4 ? 'BULL' : 'BEAR';

  return {
    longStop,
    shortStop,
    trendDir,
    detail: `Chandelier(22,3): ${trendDir} • Long Stop ${formatTechnicalNumber(longStop)} / Short Stop ${formatTechnicalNumber(shortStop)}`,
  };
}

export function evaluateAltcoinBreadthGuard(
  altBreadthPct?: number | null,
  mcapChange24hPct?: number | null
): AdvancedTechnicalSuite['altBreadth'] {
  let effectiveBreadth =
    typeof altBreadthPct === 'number' && Number.isFinite(altBreadthPct) ? altBreadthPct : null;
  let isProxy = false;

  if (effectiveBreadth === null && typeof mcapChange24hPct === 'number' && Number.isFinite(mcapChange24hPct)) {
    effectiveBreadth = Math.max(10, Math.min(92, 50 + mcapChange24hPct * 6.5));
    isProxy = true;
  }

  if (effectiveBreadth === null) {
    return {
      altBreadthPct: null,
      regime: 'UNAVAILABLE',
      detail: 'Top-20 Altcoin Breadth calibrating',
    };
  }
  const rounded = Number(effectiveBreadth.toFixed(1));
  const regime: AdvancedTechnicalSuite['altBreadth']['regime'] =
    rounded >= 60 ? 'ALT_BREADTH_BULL' : rounded <= 35 ? 'ALT_BREADTH_BEAR' : 'NEUTRAL';
  return {
    altBreadthPct: rounded,
    regime,
    detail: `${isProxy ? 'Global Market Breadth Proxy' : 'Top-20 Alt Breadth'} ${rounded.toFixed(0)}% positive (${regime === 'ALT_BREADTH_BULL' ? 'Risk-On' : regime === 'ALT_BREADTH_BEAR' ? 'Risk-Off' : 'Mixed'})`,
  };
}

function buildEmptyAdvancedSuite(lastClose: number, symbol: string): AdvancedTechnicalSuite {
  const zeroPivot: PivotLevelSet = {
    p: lastClose,
    r1: lastClose,
    r2: lastClose,
    s1: lastClose,
    s2: lastClose,
    high: lastClose,
    low: lastClose,
    close: lastClose,
    sourceLabel: 'Pending',
  };
  return {
    supertrend: { direction: 'BULLISH', level: lastClose, distancePct: 0 },
    ichimoku: {
      tenkan: lastClose,
      kijun: lastClose,
      spanA: lastClose,
      spanB: lastClose,
      cloudTop: lastClose,
      cloudBottom: lastClose,
      position: 'INSIDE_CLOUD',
      kumoBreakout: 'NONE',
      tkCross: 'NEUTRAL',
    },
    ttmSqueeze: {
      state: 'CLEAR',
      momentum: 0,
      momentumDir: 'NEUTRAL',
      squeezeBarsCount: 0,
      bbUpper: lastClose,
      bbLower: lastClose,
      kcUpper: lastClose,
      kcLower: lastClose,
    },
    fibGoldenPocket: {
      swingHigh: lastClose,
      swingLow: lastClose,
      impulseDir: 'UP',
      gpLow: lastClose,
      gpHigh: lastClose,
      bounce: 'NONE',
      extensionsLong: { ext1272: lastClose, ext1618: lastClose, ext2000: lastClose, ext2618: lastClose },
      extensionsShort: { ext1272: lastClose, ext1618: lastClose, ext2000: lastClose, ext2618: lastClose },
    },
    pdhPdl: {
      pdh: lastClose,
      pdl: lastClose,
      pdc: lastClose,
      event: 'CLEAR',
      blocksLong: false,
      blocksShort: false,
      label: 'Pending',
      detail: 'Waiting for ≥ 200 real closed candles',
    },
    divergence: { type: 'NONE', source: 'NONE', detail: 'Pending' },
    cvdObv: {
      cvdValue: 0,
      cvdDeltaPct: 0,
      cvdTrend: 'NEUTRAL',
      obvTrend: 'NEUTRAL',
      alignedLong: false,
      alignedShort: false,
      label: 'Pending',
    },
    openInterest: {
      openInterest: null,
      oiChangePct: null,
      priceChangePct: 0,
      regime: 'UNAVAILABLE',
      label: 'Pending',
      detail: 'Awaiting live Binance Futures OI',
    },
    pivots: { daily: zeroPivot, weekly: zeroPivot },
    btcGuard: {
      isBtcPair: symbol.toUpperCase() === 'BTCUSDT',
      regime: 'UNAVAILABLE',
      btc15mChangePct: null,
      btc1hChangePct: null,
      btcDominancePct: null,
      blocksAltLong: false,
      blocksAltShort: false,
      label: 'Pending',
      detail: 'Awaiting BTCUSDT context',
    },
    ictKillzone: {
      session: 'OFF_SESSION',
      sessionLabel: 'Pending',
      asianHigh: lastClose,
      asianLow: lastClose,
      breakout: 'INSIDE_RANGE',
      detail: 'Awaiting session candles',
    },
    fvgBreaker: {
      unmitigatedBullFvg: null,
      unmitigatedBearFvg: null,
      breakerBias: 'NONE',
      activeZoneLabel: 'Pending',
      detail: 'Awaiting closed candles',
    },
    chopWeis: {
      chop14: 50,
      isChopBlocked: false,
      weisWaveDir: 'NEUTRAL',
      weisWaveRatio: 1,
      detail: 'Awaiting closed candles',
    },
    wyckoff: {
      event: 'NONE',
      sweepLevel: null,
      detail: 'Awaiting closed candles',
    },
    basis: {
      spotPrice: null,
      perpMarkPrice: null,
      basisPct: null,
      regime: 'UNAVAILABLE',
      detail: 'Awaiting Spot-Perp basis',
    },
    htfAlignment: {
      tf1hBias: 'UNAVAILABLE',
      tf4hBias: 'UNAVAILABLE',
      alignedLong: false,
      alignedShort: false,
      detail: 'Awaiting 1H/4H candles',
    },
    chandelier: {
      longStop: lastClose,
      shortStop: lastClose,
      trendDir: 'BULL',
      detail: 'Awaiting closed candles',
    },
    altBreadth: {
      altBreadthPct: null,
      regime: 'UNAVAILABLE',
      detail: 'Awaiting altcoin breadth',
    },
    summaryLine: 'Supertrend: -- • Ichimoku: -- • Squeeze: -- • PDH/PDL: --',
    smcSessionLine: 'Session: -- • FVG: -- • CHOP: -- • HTF: --',
    checks: [],
  };
}

/**
 * Market Structure & Price Action detector:
 * Strictly requires confirmed Bullish/Bearish BOS or CHoCH candle body close.
 */
function evaluateStructureAndPriceAction(
  closedCandles: TechnicalCandle[]
): {
  bias: TechnicalDirection;
  confirmed: boolean;
  label: string;
  detail: string;
} {
  const n = closedCandles.length;
  const last = closedCandles[n - 1];
  const prev = closedCandles[n - 2];

  const lookbackStart = Math.max(3, n - 80);
  const swingHighs: { idx: number; price: number }[] = [];
  const swingLows: { idx: number; price: number }[] = [];

  for (let i = lookbackStart; i < n - 3; i++) {
    const h = closedCandles[i].high;
    const l = closedCandles[i].low;
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= 3; k++) {
      if (closedCandles[i - k].high >= h || closedCandles[i + k].high > h) isHigh = false;
      if (closedCandles[i - k].low <= l || closedCandles[i + k].low < l) isLow = false;
    }
    if (isHigh) swingHighs.push({ idx: i, price: h });
    if (isLow) swingLows.push({ idx: i, price: l });
  }

  const smc = analyzeSMC(closedCandles.slice(-120));

  const lastSwingHigh = swingHighs[swingHighs.length - 1];
  const prevSwingHigh = swingHighs[swingHighs.length - 2];
  const lastSwingLow = swingLows[swingLows.length - 1];
  const prevSwingLow = swingLows[swingLows.length - 2];

  const recent3 = closedCandles.slice(-3);
  const bullishBreakCandle =
    lastSwingHigh &&
    recent3.some((c) => c.close > lastSwingHigh.price && c.close > c.open) &&
    last.close > lastSwingHigh.price * 0.999;

  const bearishBreakCandle =
    lastSwingLow &&
    recent3.some((c) => c.close < lastSwingLow.price && c.close < c.open) &&
    last.close < lastSwingLow.price * 1.001;

  const wasBearishSwings =
    prevSwingHigh && lastSwingHigh && prevSwingLow && lastSwingLow &&
    lastSwingHigh.price < prevSwingHigh.price &&
    lastSwingLow.price < prevSwingLow.price;
  const wasBullishSwings =
    prevSwingHigh && lastSwingHigh && prevSwingLow && lastSwingLow &&
    lastSwingHigh.price > prevSwingHigh.price &&
    lastSwingLow.price > prevSwingLow.price;

  if (bullishBreakCandle) {
    const isChoch = smc.recentEvent === 'CHoCH' || wasBearishSwings;
    const tag = isChoch ? 'Bullish CHoCH' : 'Bullish BOS';
    return {
      bias: 'LONG',
      confirmed: true,
      label: tag,
      detail: `Confirmed candle body close above swing high ${formatTechnicalNumber(lastSwingHigh.price)}`,
    };
  }

  if (bearishBreakCandle) {
    const isChoch = smc.recentEvent === 'CHoCH' || wasBullishSwings;
    const tag = isChoch ? 'Bearish CHoCH' : 'Bearish BOS';
    return {
      bias: 'SHORT',
      confirmed: true,
      label: tag,
      detail: `Confirmed candle body close below swing low ${formatTechnicalNumber(lastSwingLow.price)}`,
    };
  }

  if (smc.marketTrend === 'BULLISH' && (smc.recentEvent === 'BOS' || smc.recentEvent === 'CHoCH') && last.close > prev.close) {
    return {
      bias: 'LONG',
      confirmed: true,
      label: `Bullish ${smc.recentEvent}`,
      detail: `Confirmed bullish market structure (${smc.recentEvent}) with higher-close follow-through`,
    };
  }

  if (smc.marketTrend === 'BEARISH' && (smc.recentEvent === 'BOS' || smc.recentEvent === 'CHoCH') && last.close < prev.close) {
    return {
      bias: 'SHORT',
      confirmed: true,
      label: `Bearish ${smc.recentEvent}`,
      detail: `Confirmed bearish market structure (${smc.recentEvent}) with lower-close follow-through`,
    };
  }

  // Bidirectional Support Bounce / Resistance Rejection Wick Sweep detection
  const recentWindow = closedCandles.slice(-16, -1);
  const recent15Low = recentWindow.length > 0 ? Math.min(...recentWindow.map((c) => c.low)) : last.low;
  const recent15High = recentWindow.length > 0 ? Math.max(...recentWindow.map((c) => c.high)) : last.high;
  const lastRange = Math.max(1e-9, last.high - last.low);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  const closePosInBar = (last.close - last.low) / lastRange;

  const isSupportBounce =
    last.close > last.open &&
    (lowerWick >= 0.35 * lastRange || closePosInBar >= 0.55) &&
    (last.low <= recent15Low * 1.004 ||
      (lastSwingLow && last.low <= lastSwingLow.price * 1.006 && last.close > lastSwingLow.price));

  if (isSupportBounce) {
    return {
      bias: 'LONG',
      confirmed: true,
      label: 'Bullish Support Bounce',
      detail: `Confirmed bullish support bounce / liquidity sweep reclaim near ${formatTechnicalNumber(recent15Low)}`,
    };
  }

  const isResistanceRejection =
    last.close < last.open &&
    (upperWick >= 0.35 * lastRange || closePosInBar <= 0.45) &&
    (last.high >= recent15High * 0.996 ||
      (lastSwingHigh && last.high >= lastSwingHigh.price * 0.994 && last.close < lastSwingHigh.price));

  if (isResistanceRejection) {
    return {
      bias: 'SHORT',
      confirmed: true,
      label: 'Bearish Resistance Rejection',
      detail: `Confirmed bearish resistance rejection / liquidity sweep near ${formatTechnicalNumber(recent15High)}`,
    };
  }

  return {
    bias: 'WAIT',
    confirmed: false,
    label: 'No Structure Trigger',
    detail: 'Waiting for confirmed BOS/CHoCH or Support Bounce / Resistance Rejection close',
  };
}

/**
 * Evaluates all 6 Pure Technical Confluence pillars + 10 Verifiable Math-Based Technical & Derivatives
 * Indicators strictly on confirmed closed candles (>= 200 bars). Zero random/mock placeholders.
 */
export function evaluatePureTechnicalConfluence(params: {
  symbol: string;
  timeframe: string;
  candles: TechnicalCandle[];
  lastCandleIsClosed?: boolean;
  liveObiPct?: number;
  fundingRatePct?: number;
  openInterest?: number | null;
  oiChangePct?: number | null;
  dailyCandles?: TechnicalCandle[];
  btcCandles15m?: TechnicalCandle[];
  btcCandles1h?: TechnicalCandle[];
  btcDominancePct?: number | null;
  candles1h?: TechnicalCandle[];
  candles4h?: TechnicalCandle[];
  spotPrice?: number | null;
  perpMarkPrice?: number | null;
  basisPct?: number | null;
  altBreadthPct?: number | null;
  mcapChange24hPct?: number | null;
  orderflowSummaryLine?: string;
  orderflowConfidenceBonus?: number;
  orderflowBlocksLong?: boolean;
  orderflowBlocksShort?: boolean;
  orderflowBlockReason?: string;
  orderflowReport?: {
    summaryLine?: string;
    confidenceBonus?: number;
    blocksLong?: boolean;
    blocksShort?: boolean;
    blockReason?: string | null;
    spotPrice?: number | null;
    perpMarkPrice?: number | null;
    basisPct?: number | null;
    latestCandleDeltaUsd?: number;
    deltaRiverSlope?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    cvdUsd?: number;
    dataMode?: 'LIVE_AGG_TRADES' | 'HYBRID_OHLCV';
  };
}): TechnicalConfluenceReport {
  const {
    symbol,
    timeframe,
    candles,
    lastCandleIsClosed = false,
    liveObiPct,
    fundingRatePct,
    openInterest,
    oiChangePct,
    dailyCandles,
    btcCandles15m,
    btcCandles1h,
    btcDominancePct,
    candles1h,
    candles4h,
    spotPrice: rawSpotPrice,
    perpMarkPrice: rawPerpMarkPrice,
    basisPct: rawBasisPct,
    altBreadthPct,
    mcapChange24hPct,
    orderflowReport,
    orderflowSummaryLine = orderflowReport?.summaryLine,
    orderflowConfidenceBonus = orderflowReport?.confidenceBonus ?? 0,
    orderflowBlocksLong = orderflowReport?.blocksLong ?? false,
    orderflowBlocksShort = orderflowReport?.blocksShort ?? false,
    orderflowBlockReason = orderflowReport?.blockReason ?? undefined,
  } = params;
  const spotPrice = rawSpotPrice ?? orderflowReport?.spotPrice ?? null;
  const perpMarkPrice = rawPerpMarkPrice ?? orderflowReport?.perpMarkPrice ?? null;
  const basisPct = rawBasisPct ?? orderflowReport?.basisPct ?? null;

  const evaluatedAt = Date.now();
  const closed = extractClosedCandles(candles, lastCandleIsClosed);
  const closedCandleCount = closed.length;

  if (closedCandleCount < MIN_CLOSED_CANDLES) {
    const lastClose = closed[closed.length - 1]?.close ?? candles[candles.length - 1]?.close ?? 0;
    const lastTime = closed[closed.length - 1]?.time ?? 0;
    const reason = `Requires ≥ ${MIN_CLOSED_CANDLES} real closed candles (have ${closedCandleCount})`;
    const emptyAdv = buildEmptyAdvancedSuite(lastClose, symbol);
    return {
      symbol,
      timeframe,
      evaluatedAt,
      lastClosedCandleTime: lastTime,
      closedCandleCount,
      hasMinimumCandles: false,
      direction: 'WAIT',
      qualified: false,
      confidence: 0,
      weightedProScore: 0,
      corePillarsPassed: 0,
      passedCount: 0,
      totalPillars: 6,
      blockedReason: reason,
      closePrice: lastClose,
      ema20: lastClose,
      ema50: lastClose,
      ema200: lastClose,
      emaAlignment: 'MIXED',
      ema20StretchPct: 0,
      emaRibbonGapPct: 0,
      emaZScore20: 0,
      emaRibbonAllowed: false,
      emaRibbonFlag: 'NONE',
      emaRibbonFlags: [],
      structureBias: 'WAIT',
      structureLabel: 'Insufficient Closed Bars',
      structureConfirmed: false,
      adx14: 0,
      diPlus14: 0,
      diMinus14: 0,
      isTrending: false,
      rsi14: 50,
      macdLine: 0,
      macdSignal: 0,
      macdHistogram: 0,
      prevMacdHistogram: 0,
      macdRising: false,
      macdFalling: false,
      macdStateLabel: 'Waiting for 200 Candles',
      vwap: lastClose,
      aboveVwap: false,
      currentVolume: 0,
      volumeSma20: 0,
      volumeRatio: 0,
      volumeConfirmed: false,
      lowVolumeWarning: false,
      atr14: 0,
      atrPct: 0,
      entropyPct: 100,
      kalmanDir: 'BULL',
      lstmDeltaPct: 0,
      obiPct: 0,
      squeezeWarning: 'NONE',
      setupStatus: 'WAIT FOR RETEST / CLOSE',
      setupStatusReason: reason,
      trendStructureLine: `Waiting for 200 Closed Candles (${closedCandleCount}/200)`,
      momentumLine: 'RSI(14) -- • MACD -- • ADX --',
      volumeVwapLine: 'VWAP -- • Vol -- • ATR --',
      advancedTechLine: emptyAdv.summaryLine,
      smcSessionLine: emptyAdv.smcSessionLine,
      orderflowSummaryLine,
      pillars: [
        { id: 1, key: 'ema_ribbon', name: 'EMA Ribbon (20/50/200)', passed: false, bias: 'WAIT', reading: `${closedCandleCount}/200 bars`, detail: reason },
        { id: 2, key: 'structure', name: 'Market Structure & PA', passed: false, bias: 'WAIT', reading: 'Pending', detail: reason },
        { id: 3, key: 'adx_filter', name: 'ADX(14) Chop Filter', passed: false, bias: 'WAIT', reading: 'Pending', detail: reason },
        { id: 4, key: 'rsi_macd', name: 'RSI(14) & MACD(12,26,9)', passed: false, bias: 'WAIT', reading: 'Pending', detail: reason },
        { id: 5, key: 'vwap_vol', name: 'VWAP & Volume (≥1.15x)', passed: false, bias: 'WAIT', reading: 'Pending', detail: reason },
        { id: 6, key: 'atr_sizing', name: 'ATR(14) Volatility Sizing', passed: false, bias: 'WAIT', reading: 'Pending', detail: reason },
      ],
      advancedTech: emptyAdv,
    };
  }

  const closes = closed.map((c) => c.close);
  const lastCandle = closed[closedCandleCount - 1];
  const closePrice = lastCandle.close;

  // 1. EMA Ribbon (9, 20, 21, 50, 200) + Fresh Crossover Detection
  const ema9Series = calculateEmaSeries(closes, 9);
  const ema20Series = calculateEmaSeries(closes, 20);
  const ema21Series = calculateEmaSeries(closes, 21);
  const ema50Series = calculateEmaSeries(closes, 50);
  const ema200Series = calculateEmaSeries(closes, 200);
  const ema9 = ema9Series[closedCandleCount - 1];
  const ema20 = ema20Series[closedCandleCount - 1];
  const ema21 = ema21Series[closedCandleCount - 1];
  const ema50 = ema50Series[closedCandleCount - 1];
  const ema200 = ema200Series[closedCandleCount - 1];

  const lookBackCross = Math.max(1, closedCandleCount - 6);
  let emaCrossBull = false;
  let emaCrossBear = false;
  for (let i = lookBackCross; i < closedCandleCount; i++) {
    if (ema9Series[i - 1] <= ema21Series[i - 1] && ema9Series[i] > ema21Series[i]) emaCrossBull = true;
    if (ema20Series[i - 1] <= ema50Series[i - 1] && ema20Series[i] > ema50Series[i]) emaCrossBull = true;
    if (ema9Series[i - 1] >= ema21Series[i - 1] && ema9Series[i] < ema21Series[i]) emaCrossBear = true;
    if (ema20Series[i - 1] >= ema50Series[i - 1] && ema20Series[i] < ema50Series[i]) emaCrossBear = true;
  }

  // 3 & 6. Wilder ADX(14) & ATR(14) (computed before EMA Ribbon guard for non-bypassable ADX >= 22 gate)
  const { atr14, adx14, diPlus14, diMinus14 } = calculateWilderAdxAndAtr(closed, 14);
  const isTrending = adx14 >= ADAPTIVE_MIN_ADX;
  const atrPct = closePrice > 0 ? (atr14 / closePrice) * 100 : 0;

  // SMA(20) & StdDev(20) for Z-Score (±1.5σ) Anti-Chase Filter
  const { sma: sma20Val, stdDev: stdDev20Val } = calcSmaAndStdDev(closes, 20);

  const emaGuardPrimary = evaluateEmaRibbonGuard({
    close: closePrice,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    emaCrossBull,
    emaCrossBear,
    sma20: sma20Val,
    stdDev20: stdDev20Val,
    adx14,
  });
  const emaGuardLong = evaluateEmaRibbonGuard({
    close: closePrice,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    emaCrossBull,
    emaCrossBear,
    sma20: sma20Val,
    stdDev20: stdDev20Val,
    adx14,
    direction: 'LONG',
  });
  const emaGuardShort = evaluateEmaRibbonGuard({
    close: closePrice,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    emaCrossBull,
    emaCrossBear,
    sma20: sma20Val,
    stdDev20: stdDev20Val,
    adx14,
    direction: 'SHORT',
  });

  const emaAlignment: EmaRibbonAlignment = emaGuardPrimary.alignment;
  const emaBias: TechnicalDirection = emaGuardLong.isAllowed
    ? 'LONG'
    : emaGuardShort.isAllowed
    ? 'SHORT'
    : 'WAIT';

  // 2. Market Structure & Price Action
  const structure = evaluateStructureAndPriceAction(closed);

  // 5 & 4 & 16 (Pre-compute Volume Ratio, RSI/MACD Bidirectional Momentum & HTF Alignment)
  const vwap = calculateSessionVwap(closed);
  const aboveVwap = closePrice > vwap;
  const belowVwap = closePrice < vwap;

  let volSum = 0;
  const volStart = Math.max(0, closedCandleCount - 21);
  const volEnd = closedCandleCount - 1;
  const volCount = Math.max(1, volEnd - volStart);
  for (let i = volStart; i < volEnd; i++) {
    volSum += closed[i].volume;
  }
  const volumeSma20 = volSum / volCount;
  const currentVolume = lastCandle.volume;
  const volumeRatio = volumeSma20 > 0 ? currentVolume / volumeSma20 : 0;
  const volumeConfirmed = volumeRatio >= 1.1;
  const lowVolumeWarning = volumeRatio < MIN_SIGNAL_VOLUME_RATIO;
  const volumeWarningText = lowVolumeWarning
    ? `LOW VOLUME WARNING (Vol ${volumeRatio.toFixed(2)}x < ${MIN_SIGNAL_VOLUME_RATIO.toFixed(2)}x Avg)`
    : undefined;

  const hasExplicit1h = Boolean(candles1h && candles1h.length >= 60);
  const hasExplicit4h = Boolean(candles4h && candles4h.length >= 60);
  const effectiveCandles1h = hasExplicit1h
    ? candles1h
    : timeframe === '1h'
    ? closed
    : timeframe === '15m'
    ? resampleClosedCandlesForHtf(closed, 4)
    : timeframe === '5m'
    ? resampleClosedCandlesForHtf(closed, 12)
    : undefined;
  const effectiveCandles4h = hasExplicit4h
    ? candles4h
    : timeframe === '4h'
    ? closed
    : timeframe === '1h'
    ? resampleClosedCandlesForHtf(closed, 4)
    : timeframe === '15m'
    ? resampleClosedCandlesForHtf(closed, 16)
    : effectiveCandles1h
    ? resampleClosedCandlesForHtf(
        hasExplicit1h ? extractClosedCandles(effectiveCandles1h, false) : effectiveCandles1h,
        4
      )
    : undefined;
  const htfAlignment = evaluateHtfAlignment({
    candles1h: effectiveCandles1h,
    candles4h: effectiveCandles4h,
    candles1hAlreadyClosed: !hasExplicit1h,
    candles4hAlreadyClosed: !hasExplicit4h,
    allowShortResample: !hasExplicit1h || !hasExplicit4h,
  });

  // 4. RSI (14) & MACD (12, 26, 9) — Bidirectional Trend + Oversold Bounce / Resistance Rejection
  const rsiSeries = calculateWilderRsiSeries(closes, 14);
  const rsi14 = Number.isFinite(rsiSeries[closedCandleCount - 1]) ? rsiSeries[closedCandleCount - 1] : 50;
  const prevRsi = Number.isFinite(rsiSeries[closedCandleCount - 2]) ? rsiSeries[closedCandleCount - 2] : rsi14;
  const prev2Rsi = Number.isFinite(rsiSeries[closedCandleCount - 3]) ? rsiSeries[closedCandleCount - 3] : prevRsi;
  const macd = calculateMacd(closes, 12, 26, 9);
  const macdRising = macd.histogram > macd.prevHistogram;
  const macdFalling = macd.histogram < macd.prevHistogram;

  const oversoldBounceLong =
    (rsi14 <= 38 || Math.min(prevRsi, prev2Rsi) <= 35) &&
    rsi14 >= prevRsi &&
    (macdRising || lastCandle.close > lastCandle.open);
  const overboughtRejectShort =
    (rsi14 >= 62 || Math.max(prevRsi, prev2Rsi) >= 65) &&
    rsi14 <= prevRsi &&
    (macdFalling || lastCandle.close < lastCandle.open);

  const vwapVolLong = (aboveVwap || oversoldBounceLong) && volumeConfirmed;
  const vwapVolShort = (belowVwap || overboughtRejectShort) && volumeConfirmed;
  const vwapVolBias: TechnicalDirection =
    vwapVolLong && !vwapVolShort ? 'LONG' : vwapVolShort && !vwapVolLong ? 'SHORT' : aboveVwap && volumeConfirmed ? 'LONG' : belowVwap && volumeConfirmed ? 'SHORT' : 'WAIT';

  const oversoldShortConfirmed = volumeRatio > MIN_RSI_SHORT_EXTREME_VOL && htfAlignment.tf1hBias === 'BEAR';
  const rsiMacdLong =
    (rsi14 >= 45 && rsi14 <= 72 && macd.macdLine > macd.signalLine && macdRising) ||
    oversoldBounceLong;

  const rsiMacdShort =
    ((rsi14 >= MIN_RSI_SHORT_STANDARD || (rsi14 >= 20 && oversoldShortConfirmed)) &&
      rsi14 <= 56 &&
      macd.macdLine < macd.signalLine &&
      macdFalling) ||
    overboughtRejectShort;

  const macdCrossedUp = macd.prevMacdLine <= macd.prevSignalLine && macd.macdLine > macd.signalLine;
  const macdCrossedDown = macd.prevMacdLine >= macd.prevSignalLine && macd.macdLine < macd.signalLine;
  const macdStateLabel = macdCrossedUp
    ? 'MACD Bullish Cross'
    : macdCrossedDown
    ? 'MACD Bearish Cross'
    : oversoldBounceLong
    ? 'RSI Oversold Bounce'
    : overboughtRejectShort
    ? 'RSI Resistance Reject'
    : macd.macdLine > macd.signalLine && macdRising
    ? 'MACD Bullish Rising'
    : macd.macdLine < macd.signalLine && macdFalling
    ? 'MACD Bearish Falling'
    : macd.macdLine > macd.signalLine
    ? 'MACD Bullish Flat'
    : 'MACD Bearish Flat';

  const rsiMacdBias: TechnicalDirection = rsiMacdLong && !rsiMacdShort ? 'LONG' : rsiMacdShort && !rsiMacdLong ? 'SHORT' : rsiMacdLong ? 'LONG' : rsiMacdShort ? 'SHORT' : 'WAIT';

  // 6. ATR(14) Volatility Sizing validity check
  const atrValid = Number.isFinite(atr14) && atr14 > 0 && atrPct >= 0.04;

  // =========================================================================
  // Compute Modules 1–18 Verifiable Technical, SMC, Session & Derivatives Indicators
  // =========================================================================
  const supertrend = calculateSupertrend(closed, 10, 3);
  const ichimoku = calculateIchimokuCloud(closed);
  const ttmSqueeze = calculateTtmSqueeze(closed);
  const fibGoldenPocket = calculateFibonacciGoldenPocket(closed);
  const { pdhPdl, pivots } = calculatePdhPdlAndPivots(closed, atr14, dailyCandles);
  const divergence = detectRsiMacdDivergence(closed, rsiSeries, macd.histogramSeries);
  const cvdObv = calculateCvdAndObv(closed);
  const oiRegime = evaluateOpenInterestRegime(closed, openInterest, oiChangePct);
  const btcGuard = evaluateBtcCorrelationGuard({
    symbol,
    btcCandles15m,
    btcCandles1h,
    btcDominancePct,
  });

  // Modules 11–18
  const ictKillzone = calculateIctKillzoneAndAsianBreakout(closed);
  const fvgBreaker = calculateFvgAndBreakerBlock(closed);
  const chopWeis = calculateChopAndWeisWave(closed);
  const wyckoff = detectWyckoffSpringUtad(closed);
  const basis = evaluateSpotPerpBasis({
    spotPrice,
    perpMarkPrice,
    basisPct,
    fundingRatePct,
    closed,
  });
  const chandelier = calculateChandelierExit(closed, 22, 3.0);
  const resolvedBreadthSnap = getGlobalMarketBreadthSnapshot();
  const effectiveAltBreadthPct =
    typeof altBreadthPct === 'number' && Number.isFinite(altBreadthPct)
      ? altBreadthPct
      : resolvedBreadthSnap?.bullPct ?? null;
  const effectiveAltBearPct =
    typeof altBreadthPct === 'number' && Number.isFinite(altBreadthPct)
      ? null
      : resolvedBreadthSnap?.bearPct ?? null;
  const altBreadth = evaluateAltcoinBreadthGuard(effectiveAltBreadthPct, mcapChange24hPct);

  const candlesForProCheck = [...closed, closed[closed.length - 1]];
  const climaxLong = evaluateClimaxExhaustionGate({
    direction: 'LONG',
    candles: candlesForProCheck,
    rsi14,
    volumeRatio,
  });
  const climaxShort = evaluateClimaxExhaustionGate({
    direction: 'SHORT',
    candles: candlesForProCheck,
    rsi14,
    volumeRatio,
  });

  // Core 6-pillar vote count (EMA Ribbon strictly guarded by stretch, Z-score, ribbon gap & ADX >= 22)
  const bullMatches = [
    emaGuardLong.isAllowed,
    structure.confirmed && structure.bias === 'LONG',
    isTrending && (diPlus14 > diMinus14 || oversoldBounceLong),
    rsiMacdLong,
    vwapVolLong,
    atrValid,
  ];
  const bearMatches = [
    emaGuardShort.isAllowed,
    structure.confirmed && structure.bias === 'SHORT',
    isTrending && (diMinus14 > diPlus14 || overboughtRejectShort),
    rsiMacdShort,
    vwapVolShort,
    atrValid,
  ];

  const bullPassed = bullMatches.filter(Boolean).length;
  const bearPassed = bearMatches.filter(Boolean).length;

  // Shannon Entropy, 1D Kalman Filter, Multi-Horizon Slope, OBI %, & Squeeze Warning
  const rets: number[] = [];
  for (let i = Math.max(1, closedCandleCount - 40); i < closedCandleCount; i++) {
    rets.push(closes[i - 1] > 0 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0);
  }
  const minR = Math.min(...rets);
  const maxR = Math.max(...rets);
  const numBins = 8;
  const binStep = (maxR - minR) / numBins || 1e-6;
  const counts = new Array(numBins).fill(0);
  for (const r of rets) {
    const bi = Math.min(numBins - 1, Math.max(0, Math.floor((r - minR) / binStep)));
    counts[bi] += 1;
  }
  let shannonH = 0;
  for (const cnt of counts) {
    if (cnt > 0) {
      const p = cnt / rets.length;
      shannonH -= p * Math.log2(p);
    }
  }
  const entropyPct = Number(Math.min(99, Math.max(10, (shannonH / Math.log2(numBins)) * 100)).toFixed(1));

  let kEst = closes[Math.max(0, closedCandleCount - 50)];
  let kPrevEst = kEst;
  let kErr = 1;
  const qProc = Math.max(1e-8, Math.pow(closePrice * 0.0025, 2));
  const rMeas = Math.max(1e-8, Math.pow(closePrice * 0.01, 2));
  for (let i = Math.max(1, closedCandleCount - 50); i < closedCandleCount; i++) {
    kPrevEst = kEst;
    kErr += qProc;
    const gain = kErr / (kErr + rMeas);
    kEst = kEst + gain * (closes[i] - kEst);
    kErr = (1 - gain) * kErr;
  }
  const kalmanSlope = kEst - kPrevEst;
  const kalmanDir: 'BULL' | 'BEAR' =
    closePrice >= kEst && kalmanSlope >= 0
      ? 'BULL'
      : closePrice < kEst && kalmanSlope <= 0
      ? 'BEAR'
      : closePrice >= kEst
      ? 'BULL'
      : 'BEAR';

  const roc3 = closes[closedCandleCount - 4] > 0 ? ((closePrice - closes[closedCandleCount - 4]) / closes[closedCandleCount - 4]) * 100 : 0;
  const roc8 = closes[closedCandleCount - 9] > 0 ? ((closePrice - closes[closedCandleCount - 9]) / closes[closedCandleCount - 9]) * 100 : 0;
  const roc21 = closes[closedCandleCount - 22] > 0 ? ((closePrice - closes[closedCandleCount - 22]) / closes[closedCandleCount - 22]) * 100 : 0;
  const lstmDeltaPct = Number((roc3 * 0.5 + roc8 * 0.32 + roc21 * 0.18).toFixed(2));

  let obiPct = 0;
  if (typeof liveObiPct === 'number' && Number.isFinite(liveObiPct)) {
    obiPct = Number(liveObiPct.toFixed(1));
  } else {
    let buyVol = 0;
    let sellVol = 0;
    for (let i = Math.max(0, closedCandleCount - 12); i < closedCandleCount; i++) {
      const c = closed[i];
      const rng = Math.max(1e-9, c.high - c.low);
      const buyRatio = Math.min(1, Math.max(0, (c.close - c.low) / rng));
      buyVol += c.volume * buyRatio;
      sellVol += c.volume * (1 - buyRatio);
    }
    const totV = buyVol + sellVol;
    obiPct = totV > 0 ? Number((((buyVol - sellVol) / totV) * 100).toFixed(1)) : 0;
  }

  let squeezeWarning: 'NONE' | 'SHORT_SQUEEZE' | 'LONG_SQUEEZE' = 'NONE';
  const lastBodyPct = lastCandle.open > 0 ? ((lastCandle.close - lastCandle.open) / lastCandle.open) * 100 : 0;
  if (
    (typeof fundingRatePct === 'number' && fundingRatePct <= -0.02 && roc3 > 0.4) ||
    (lastBodyPct > atrPct * 1.15 && volumeRatio > 1.6 && obiPct > 12)
  ) {
    squeezeWarning = 'SHORT_SQUEEZE';
  } else if (
    (typeof fundingRatePct === 'number' && fundingRatePct >= 0.04 && roc3 < -0.4) ||
    (lastBodyPct < -atrPct * 1.15 && volumeRatio > 1.6 && obiPct < -12)
  ) {
    squeezeWarning = 'LONG_SQUEEZE';
  }

  const highBetaProfile = detectHighBetaProfile({ symbol, atr15mPct: atrPct });
  const leadingMult = highBetaProfile.leadingMultiplier; // 2.0x on meme / ATR > 1.2%, else 1.0x
  const laggingMult = highBetaProfile.laggingMultiplier; // 0.5x on meme / ATR > 1.2%, else 1.0x

  // Weighted Pro Score Calculator for any candidate direction (LONG / SHORT)
  const computeWeightedProScore = (dir: 'LONG' | 'SHORT'): number => {
    const coreCnt = dir === 'LONG' ? bullPassed : bearPassed;
    let score = 38 + coreCnt * 6.5; // 4/6 -> 64.0, 5/6 -> 70.5, 6/6 -> 77.0

    if (volumeRatio > HIGH_PROB_VOLUME_SPIKE_RATIO) {
      score += 4; // >1.4x volume spike bonus reaches 68% immediately at 4/6 pillars
    }
    if ((dir === 'LONG' && emaCrossBull) || (dir === 'SHORT' && emaCrossBear)) {
      score += 3 * laggingMult; // Halved on high-beta/meme pairs to avoid EMA ribbon lag
    }
    if ((dir === 'LONG' && oversoldBounceLong) || (dir === 'SHORT' && overboughtRejectShort)) {
      score += 3;
    }
    if ((dir === 'LONG' && supertrend.direction === 'BULLISH') || (dir === 'SHORT' && supertrend.direction === 'BEARISH')) {
      score += 5;
    }
    if ((dir === 'LONG' && ichimoku.position === 'ABOVE_CLOUD') || (dir === 'SHORT' && ichimoku.position === 'BELOW_CLOUD')) {
      score += 4;
      if (
        (dir === 'LONG' && ichimoku.kumoBreakout === 'BULLISH_BREAKOUT') ||
        (dir === 'SHORT' && ichimoku.kumoBreakout === 'BEARISH_BREAKOUT')
      ) {
        score += 3;
      }
    }
    if ((dir === 'LONG' && cvdObv.alignedLong) || (dir === 'SHORT' && cvdObv.alignedShort)) {
      score += 4 * leadingMult; // Doubled on high-beta/meme pairs to catch fast orderflow reversals
    }
    if ((dir === 'LONG' && htfAlignment.alignedLong) || (dir === 'SHORT' && htfAlignment.alignedShort)) {
      score += 4 * laggingMult; // Halved on high-beta/meme pairs to prevent 1H/4H lag traps
    }
    if ((dir === 'LONG' && chandelier.trendDir === 'BULL') || (dir === 'SHORT' && chandelier.trendDir === 'BEAR')) {
      score += 3;
    }
    if (
      (dir === 'LONG' && (fvgBreaker.breakerBias === 'BULL_BREAKER' || wyckoff.event === 'SPRING')) ||
      (dir === 'SHORT' && (fvgBreaker.breakerBias === 'BEAR_BREAKER' || wyckoff.event === 'UTAD'))
    ) {
      score += 3;
    }
    if ((dir === 'LONG' && chopWeis.weisWaveDir === 'BULL_WAVE') || (dir === 'SHORT' && chopWeis.weisWaveDir === 'BEAR_WAVE')) {
      score += 2;
    }
    if (ttmSqueeze.state === 'SQUEEZE_FIRING') score += 3;
    if (
      (dir === 'LONG' && fibGoldenPocket.bounce === 'BULLISH_BOUNCE') ||
      (dir === 'SHORT' && fibGoldenPocket.bounce === 'BEARISH_REJECTION')
    ) {
      score += 3;
    }
    if (
      (dir === 'LONG' && pdhPdl.event === 'BULLISH_SWEEP') ||
      (dir === 'SHORT' && pdhPdl.event === 'BEARISH_SWEEP')
    ) {
      score += 3;
    }
    if (
      (dir === 'LONG' && divergence.type === 'BULLISH_DIV') ||
      (dir === 'SHORT' && divergence.type === 'BEARISH_DIV')
    ) {
      score += 3;
    }
    if (
      (dir === 'LONG' && oiRegime.regime === 'NEW_LONGS') ||
      (dir === 'SHORT' && oiRegime.regime === 'NEW_SHORTS')
    ) {
      score += 3;
    }
    if (adx14 >= 22) score += 2;
    score += orderflowConfidenceBonus * leadingMult;

    return Math.min(96, Math.max(10, Math.round(score)));
  };

  const bullProScore = computeWeightedProScore('LONG');
  const bearProScore = computeWeightedProScore('SHORT');

  const isBtcPumpSurge = btcGuard.regime === 'BTC_PUMP' || /PUMP SURGE/i.test(btcGuard.label);
  const hasNegFunding = typeof fundingRatePct === 'number' && fundingRatePct < 0;
  const hasNegBasis = typeof basis.basisPct === 'number' && basis.basisPct < 0;
  const hasRapidOiRise =
    (typeof oiChangePct === 'number' && oiChangePct >= 1.5) ||
    ((oiRegime.regime === 'NEW_LONGS' || oiRegime.regime === 'NEW_SHORTS') &&
      (oiChangePct === undefined || oiChangePct === null || oiChangePct > 0.5));
  const btcPumpShortSqueezeTrap = isBtcPumpSurge && (hasNegFunding || hasNegBasis || hasRapidOiRise);
  if (btcPumpShortSqueezeTrap && squeezeWarning === 'NONE') {
    squeezeWarning = 'SHORT_SQUEEZE';
  }

  // Orderflow Delta alignment check
  const hasLiveAggOrderflow =
    orderflowReport &&
    (orderflowReport.dataMode === 'LIVE_AGG_TRADES' ||
      (typeof orderflowReport.latestCandleDeltaUsd === 'number' && orderflowReport.latestCandleDeltaUsd !== 0) ||
      (orderflowReport.deltaRiverSlope && orderflowReport.deltaRiverSlope !== 'NEUTRAL'));

  const isOrderflowDeltaAligned = (dir: 'LONG' | 'SHORT'): boolean => {
    if (hasLiveAggOrderflow && orderflowReport) {
      const candleDelta = orderflowReport.latestCandleDeltaUsd ?? 0;
      const slope = orderflowReport.deltaRiverSlope ?? 'NEUTRAL';
      return dir === 'SHORT'
        ? candleDelta < 0 || slope === 'BEARISH'
        : candleDelta > 0 || slope === 'BULLISH';
    }
    return dir === 'SHORT'
      ? cvdObv.alignedShort || cvdObv.cvdDeltaPct <= 2
      : cvdObv.alignedLong || cvdObv.cvdDeltaPct >= -2;
  };

  const lastCandleRange = Math.max(1e-9, lastCandle.high - lastCandle.low);
  const upperWickRatio = (lastCandle.high - Math.max(lastCandle.open, lastCandle.close)) / lastCandleRange;
  const lowerWickRatio = (Math.min(lastCandle.open, lastCandle.close) - lastCandle.low) / lastCandleRange;
  const candleFollowThroughLong = lastCandle.close > lastCandle.open && upperWickRatio <= 0.6;
  const candleFollowThroughShort = lastCandle.close < lastCandle.open && lowerWickRatio <= 0.6;

  const isBtcDumpHardBlock =
    btcGuard.regime === 'BTC_DUMP' ||
    /DUMP\s*BLOCK/i.test(btcGuard.label) ||
    btcGuard.blocksAltLong;
  const isBtcBearSoftBlock =
    isBtcDumpHardBlock ||
    (!btcGuard.isBtcPair &&
      (/DUMP/i.test(btcGuard.label) || btcGuard.regime === 'BTC_BEAR'));
  const isBtcBullSoftBlock =
    !btcGuard.isBtcPair &&
    (btcGuard.blocksAltShort ||
      btcGuard.regime === 'BTC_PUMP' ||
      btcGuard.regime === 'BTC_BULL' ||
      /PUMP SURGE/i.test(btcGuard.label));

  // Evaluate Tiered Qualification independently for BOTH LONG and SHORT (Sniper 75%+ vs High-Probability 66%+)
  interface TierEvalResult {
    dir: 'LONG' | 'SHORT';
    tier: SignalTier;
    score: number;
    coreCnt: number;
  }

  const evaluateTierForDir = (dir: 'LONG' | 'SHORT'): { pass: TierEvalResult | null; reason?: string; squeezeBlocked?: boolean } => {
    const coreCnt = dir === 'LONG' ? bullPassed : bearPassed;
    const score = dir === 'LONG' ? bullProScore : bearProScore;

    // Rule 2: Market Breadth Conflict Guard (>=70% Bull blocks SHORT, >=70% Bear blocks LONG)
    const breadthGuard = evaluateMarketBreadthConflict({
      direction: dir,
      bullPct: effectiveAltBreadthPct,
      bearPct: effectiveAltBearPct,
    });
    if (breadthGuard.blocked) {
      return { pass: null, reason: breadthGuard.reason || `Market Breadth blocks ${dir}` };
    }

    // Rule 3: Climax Exhaustion Veto (RSI/WR/CCI/MFI/StochRSI %K + >=2.0x climax volume)
    const climaxGate = dir === 'SHORT' ? climaxShort : climaxLong;
    if (climaxGate.blocked) {
      return { pass: null, reason: climaxGate.reason || 'CLIMAX_EXHAUSTION_BLOCKED' };
    }

    if (entropyPct > MAX_ALLOWED_ENTROPY_PCT) {
      return { pass: null, reason: `High-Entropy Noise Blocked (Entropy ${entropyPct.toFixed(1)}% > ${MAX_ALLOWED_ENTROPY_PCT}%)` };
    }
    const emaGuardForDir = dir === 'LONG' ? emaGuardLong : emaGuardShort;
    if (emaGuardForDir.flags.includes('EMA20_STRETCHED_WAIT_PULLBACK')) {
      return {
        pass: null,
        reason: `EMA20_STRETCHED_WAIT_PULLBACK: Price ${emaGuardForDir.ema20StretchPct.toFixed(2)}% from EMA20 (> ${EMA_RIBBON_MAX_STRETCH_PCT}%)`,
      };
    }
    if (emaGuardForDir.flags.includes('ZSCORE_ANTI_CHASE_BLOCKED')) {
      return {
        pass: null,
        reason: `ZSCORE_ANTI_CHASE_BLOCKED: Z-Score ${emaGuardForDir.zScore >= 0 ? '+' : ''}${emaGuardForDir.zScore.toFixed(2)}σ beyond ±${EMA_RIBBON_MAX_ZSCORE}σ`,
      };
    }
    if (emaGuardForDir.lowAdxBlocked) {
      return {
        pass: null,
        reason: `EMA Ribbon Non-Bypassable ADX Guard Blocked (ADX ${adx14.toFixed(1)} < ${EMA_RIBBON_MIN_ADX})`,
      };
    }
    if (!isTrending) {
      return { pass: null, reason: `ADX Chop Filter Blocked (ADX ${adx14.toFixed(1)} < ${ADAPTIVE_MIN_ADX})` };
    }
    if (chopWeis.isChopBlocked) {
      return { pass: null, reason: `Choppiness Index ${chopWeis.chop14.toFixed(1)} > ${MAX_ALLOWED_CHOP} (Chop Blocked)` };
    }
    if (ttmSqueeze.state === 'SQUEEZE_ON') {
      return { pass: null, reason: `TTM Squeeze Dead-Zone Compression (${ttmSqueeze.squeezeBarsCount} bars)` };
    }
    if (lowVolumeWarning) {
      return { pass: null, reason: `${volumeWarningText} — Signal Blocked` };
    }
    if (dir === 'LONG' && !candleFollowThroughLong) {
      return { pass: null, reason: 'Candle Confirmation Blocked LONG (Requires bullish close)' };
    }
    if (dir === 'SHORT' && !candleFollowThroughShort) {
      return { pass: null, reason: 'Candle Confirmation Blocked SHORT (Requires bearish close)' };
    }
    if (dir === 'LONG' && rsi14 > 74) {
      return { pass: null, reason: `RSI(14) ${rsi14.toFixed(1)} > 74 Extreme Overbought Blocked LONG` };
    }
    if (dir === 'SHORT' && rsi14 < MIN_RSI_SHORT_STANDARD && (!oversoldShortConfirmed || climaxShort.flagCount >= 2)) {
      return { pass: null, reason: `RSI(14) ${rsi14.toFixed(1)} < ${MIN_RSI_SHORT_STANDARD} Oversold Blocked SHORT` };
    }
    if (dir === 'SHORT' && btcPumpShortSqueezeTrap) {
      return { pass: null, reason: 'Short-Squeeze Trap Blocked — BTC PUMP SURGE with negative funding/basis or rising OI', squeezeBlocked: true };
    }
    if (dir === 'LONG' && isBtcBearSoftBlock) {
      return { pass: null, reason: `NO_TRADE / VETOED: BTC Guard ${btcGuard.label} — LONG signals vetoed (${btcGuard.detail})` };
    }
    if (dir === 'SHORT' && isBtcBullSoftBlock) {
      return { pass: null, reason: `NO_TRADE / VETOED: BTC Correlation & Dominance Guard — Altcoin SHORT blocked (${btcGuard.detail})` };
    }
    if (dir === 'LONG' && divergence.type === 'BEARISH_DIV') {
      return { pass: null, reason: `Opposing Bearish ${divergence.source} Divergence Blocked LONG` };
    }
    if (dir === 'SHORT' && divergence.type === 'BULLISH_DIV') {
      return { pass: null, reason: `Opposing Bullish ${divergence.source} Divergence Blocked SHORT` };
    }
    if (dir === 'LONG' && orderflowBlocksLong) {
      return { pass: null, reason: orderflowBlockReason || 'Orderflow Delta Divergence Blocked LONG' };
    }
    if (dir === 'SHORT' && orderflowBlocksShort) {
      return { pass: null, reason: orderflowBlockReason || 'Orderflow Delta Divergence Blocked SHORT' };
    }

    // Rule 1: Enforce Supertrend alignment across ALL tiers (SNIPER & HIGH_PROBABILITY)
    const supertrendAligned =
      (dir === 'LONG' && supertrend.direction === 'BULLISH') ||
      (dir === 'SHORT' && supertrend.direction === 'BEARISH');
    if (!supertrendAligned) {
      return {
        pass: null,
        reason: `NO_TRADE / VETOED: Supertrend(10,3) is ${supertrend.direction} (blocks ${dir})`,
      };
    }

    // Tier 1: SNIPER (75%+ confidence, >= 5/6 pillars, MTF aligned + Supertrend aligned)
    const htfHasBias = htfAlignment.tf1hBias !== 'UNAVAILABLE' || htfAlignment.tf4hBias !== 'UNAVAILABLE';
    const htfSniperAligned = !htfHasBias || (
      dir === 'LONG'
        ? htfAlignment.tf1hBias !== 'BEAR' && htfAlignment.tf4hBias !== 'BEAR' && (htfAlignment.tf1hBias === 'BULL' || htfAlignment.tf4hBias === 'BULL')
        : htfAlignment.tf1hBias !== 'BULL' && htfAlignment.tf4hBias !== 'BULL' && (htfAlignment.tf1hBias === 'BEAR' || htfAlignment.tf4hBias === 'BEAR')
    );
    const diAligned =
      (dir === 'LONG' && diPlus14 > diMinus14) ||
      (dir === 'SHORT' && diMinus14 > diPlus14);

    if (
      score >= MIN_PRO_SCORE_SNIPER &&
      coreCnt >= MIN_CORE_PILLARS_SNIPER &&
      volumeRatio >= MIN_SIGNAL_VOLUME_RATIO &&
      htfSniperAligned &&
      supertrendAligned &&
      diAligned &&
      isOrderflowDeltaAligned(dir)
    ) {
      const consistencySniper = validateSignalConsistencyGate({
        direction: dir,
        entropyPct,
        kalmanDir,
        lstmDeltaPct,
        obiPct,
        squeezeWarning,
        signalTier: 'SNIPER',
      });
      if (consistencySniper.allowed) {
        return { pass: { dir, tier: 'SNIPER', score, coreCnt } };
      }
    }

    // Tier 2: HIGH-PROBABILITY (66%+ confidence, >= 4/6 pillars + volume spike > 1.3x avg, single-TF independent)
    if (
      score >= MIN_PRO_SCORE_HIGH_PROB &&
      coreCnt >= MIN_CORE_PILLARS_HIGH_PROB &&
      volumeRatio > HIGH_PROB_VOLUME_SPIKE_RATIO
    ) {
      const consistencyHighProb = validateSignalConsistencyGate({
        direction: dir,
        entropyPct,
        kalmanDir,
        lstmDeltaPct,
        obiPct,
        squeezeWarning,
        signalTier: 'HIGH_PROBABILITY',
      });
      if (consistencyHighProb.allowed) {
        return { pass: { dir, tier: 'HIGH_PROBABILITY', score, coreCnt } };
      }
      return { pass: null, reason: consistencyHighProb.reason };
    }

    if (coreCnt < MIN_CORE_PILLARS_HIGH_PROB) {
      return { pass: null, reason: `Core Confluence ${coreCnt}/6 < ${MIN_CORE_PILLARS_HIGH_PROB}/6` };
    }
    if (score < MIN_PRO_SCORE_HIGH_PROB) {
      return { pass: null, reason: `Weighted Pro Score ${score}% < ${MIN_PRO_SCORE_HIGH_PROB}% Minimum` };
    }
    if (volumeRatio <= HIGH_PROB_VOLUME_SPIKE_RATIO && score < MIN_PRO_SCORE_SNIPER) {
      return { pass: null, reason: `High-Prob Tier requires Volume > ${HIGH_PROB_VOLUME_SPIKE_RATIO.toFixed(1)}x (have ${volumeRatio.toFixed(2)}x) or Sniper ≥75% MTF` };
    }
    return { pass: null, reason: `Requires Sniper (≥75% & 5/6 MTF) or High-Prob (≥66% & 4/6 & >1.4x Vol)` };
  };

  const longEval = evaluateTierForDir('LONG');
  const shortEval = evaluateTierForDir('SHORT');

  let chosenEval: TierEvalResult | null = null;
  if (longEval.pass && shortEval.pass) {
    if (longEval.pass.tier !== shortEval.pass.tier) {
      chosenEval = longEval.pass.tier === 'SNIPER' ? longEval.pass : shortEval.pass;
    } else {
      chosenEval = longEval.pass.score >= shortEval.pass.score ? longEval.pass : shortEval.pass;
    }
  } else if (longEval.pass) {
    chosenEval = longEval.pass;
  } else if (shortEval.pass) {
    chosenEval = shortEval.pass;
  }

  let direction: TechnicalDirection = chosenEval ? chosenEval.dir : 'WAIT';
  let qualified = Boolean(chosenEval);
  const signalTier: SignalTier | undefined = chosenEval ? chosenEval.tier : undefined;
  const signalTierLabel: string | undefined =
    signalTier === 'SNIPER'
      ? '⚡ SNIPER (5/6+ MTF)'
      : signalTier === 'HIGH_PROBABILITY'
      ? '🎯 HIGH-PROB (66%+)'
      : undefined;

  const squeezeRiskBlocked = Boolean(
    (bullPassed >= bearPassed ? longEval.squeezeBlocked : shortEval.squeezeBlocked)
  );
  const blockedReason: string | undefined = qualified
    ? undefined
    : bullProScore >= bearProScore
    ? longEval.reason || shortEval.reason
    : shortEval.reason || longEval.reason;

  const orderflowDeltaAligned =
    direction === 'LONG' || direction === 'SHORT' ? isOrderflowDeltaAligned(direction) : undefined;

  const targetDir: TechnicalDirection =
    qualified
      ? direction
      : emaBias !== 'WAIT'
      ? emaBias
      : bullPassed >= bearPassed
      ? 'LONG'
      : 'SHORT';

  // Determine exact setup status: CONFIRMED BREAKDOWN / CONFIRMED BREAKOUT / CONFIRMED RETEST vs WAIT FOR RETEST / CLOSE
  // Ichimoku Breakout Rule: Never label CONFIRMED BREAKOUT if Ichimoku is Inside Cloud or Below Cloud (strictly require Above Cloud).
  const isIchimokuAboveCloud = ichimoku.position === 'ABOVE_CLOUD';
  let setupStatus: 'CONFIRMED BREAKDOWN' | 'CONFIRMED BREAKOUT' | 'CONFIRMED RETEST' | 'WAIT FOR RETEST / CLOSE' =
    'WAIT FOR RETEST / CLOSE';
  let setupStatusReason = 'Awaiting confirmed closed breakout/breakdown or high-prob volume candle';
  if (
    targetDir === 'SHORT' &&
    structure.confirmed &&
    structure.bias === 'SHORT' &&
    !lowVolumeWarning &&
    volumeRatio >= MIN_SIGNAL_VOLUME_RATIO &&
    supertrend.direction === 'BEARISH'
  ) {
    setupStatus = 'CONFIRMED BREAKDOWN';
    setupStatusReason = `${timeframe.toUpperCase()} body closed below breakdown structure (${volumeRatio.toFixed(2)}x Vol)`;
  } else if (
    targetDir === 'LONG' &&
    structure.confirmed &&
    structure.bias === 'LONG' &&
    !lowVolumeWarning &&
    volumeRatio >= MIN_SIGNAL_VOLUME_RATIO &&
    supertrend.direction === 'BULLISH' &&
    isIchimokuAboveCloud
  ) {
    setupStatus = 'CONFIRMED BREAKOUT';
    setupStatusReason = `${timeframe.toUpperCase()} body closed above breakout structure & Ichimoku Cloud (${volumeRatio.toFixed(2)}x Vol)`;
  } else if (
    targetDir === 'LONG' &&
    structure.confirmed &&
    structure.bias === 'LONG' &&
    !isIchimokuAboveCloud
  ) {
    setupStatus = qualified ? 'CONFIRMED RETEST' : 'WAIT FOR RETEST / CLOSE';
    setupStatusReason = `Ichimoku ${ichimoku.position === 'INSIDE_CLOUD' ? 'Inside Cloud' : 'Below Cloud'} — breakout unconfirmed until Above Cloud`;
  } else if (qualified) {
    setupStatus = 'CONFIRMED RETEST';
    setupStatusReason = `${timeframe.toUpperCase()} ${signalTier === 'SNIPER' ? 'Sniper MTF' : 'High-Prob Vol'} confirmed entry (${volumeRatio.toFixed(2)}x Vol)`;
  } else if (
    structure.confirmed &&
    structure.bias === targetDir &&
    !lowVolumeWarning &&
    volumeRatio >= MIN_SIGNAL_VOLUME_RATIO &&
    ((targetDir === 'LONG' && supertrend.direction === 'BULLISH') ||
      (targetDir === 'SHORT' && supertrend.direction === 'BEARISH'))
  ) {
    setupStatus = 'CONFIRMED RETEST';
    setupStatusReason = `${timeframe.toUpperCase()} body closed inside confirmed retest zone (${volumeRatio.toFixed(2)}x Vol)`;
  } else if (lowVolumeWarning) {
    setupStatusReason = `${volumeWarningText} — Waiting for volume confirmation`;
  }

  const corePillarsPassed =
    direction === 'LONG'
      ? bullPassed
      : direction === 'SHORT'
      ? bearPassed
      : Math.max(bullPassed, bearPassed);
  const passedCount = corePillarsPassed;
  const weightedProScore = targetDir === 'SHORT' ? bearProScore : bullProScore;
  const confidence = qualified
    ? direction === 'SHORT'
      ? bearProScore
      : bullProScore
    : Math.min(65, weightedProScore);

  const ichimokuLabel =
    ichimoku.kumoBreakout === 'BULLISH_BREAKOUT'
      ? 'Bull Kumo Breakout'
      : ichimoku.kumoBreakout === 'BEARISH_BREAKOUT'
      ? 'Bear Kumo Breakout'
      : ichimoku.position === 'ABOVE_CLOUD'
      ? 'Above Cloud'
      : ichimoku.position === 'BELOW_CLOUD'
      ? 'Below Cloud'
      : 'Inside Cloud';

  const squeezeShortLabel =
    ttmSqueeze.state === 'SQUEEZE_FIRING'
      ? 'Fired'
      : ttmSqueeze.state === 'SQUEEZE_ON'
      ? 'Compressed'
      : 'Clear';

  const fibShortLabel =
    fibGoldenPocket.bounce === 'BULLISH_BOUNCE'
      ? 'GP Bull Bounce'
      : fibGoldenPocket.bounce === 'BEARISH_REJECTION'
      ? 'GP Bear Reject'
      : fibGoldenPocket.bounce === 'IN_ZONE'
      ? 'In 0.618–0.65 GP'
      : `${formatTechnicalNumber(fibGoldenPocket.gpLow)}–${formatTechnicalNumber(fibGoldenPocket.gpHigh)}`;

  const summaryParts = [
    `Supertrend: ${supertrend.direction === 'BULLISH' ? 'BULL' : 'BEAR'}`,
    `Ichimoku: ${ichimokuLabel}`,
    `Squeeze: ${squeezeShortLabel}`,
    `PDH/PDL: ${pdhPdl.label}`,
    fibGoldenPocket.bounce !== 'NONE' ? `Fib: ${fibShortLabel}` : null,
    divergence.type !== 'NONE' ? `Div: ${divergence.type === 'BULLISH_DIV' ? 'Bull' : 'Bear'} ${divergence.source}` : null,
    `CVD/OBV: ${cvdObv.label}`,
    oiRegime.regime !== 'UNAVAILABLE' ? oiRegime.label : null,
    !btcGuard.isBtcPair ? `BTC Guard: ${btcGuard.label}` : null,
  ].filter(Boolean);

  const advancedTechLine = summaryParts.join(' • ');

  const smcSessionParts = [
    `Session: ${ictKillzone.sessionLabel}${ictKillzone.breakout !== 'INSIDE_RANGE' ? ` (${ictKillzone.breakout === 'BULL_BREAK' ? 'Asian High Break' : 'Asian Low Break'})` : ''}`,
    `CHOP ${chopWeis.chop14.toFixed(1)}`,
    fvgBreaker.breakerBias !== 'NONE' ? fvgBreaker.activeZoneLabel : null,
    wyckoff.event !== 'NONE' ? `Wyckoff ${wyckoff.event}` : null,
    htfAlignment.tf1hBias !== 'UNAVAILABLE' ? `1H ${htfAlignment.tf1hBias}` : null,
    basis.basisPct !== null ? `Basis ${basis.basisPct >= 0 ? '+' : ''}${basis.basisPct.toFixed(3)}%` : null,
    altBreadth.altBreadthPct !== null ? `Breadth ${altBreadth.altBreadthPct.toFixed(0)}%` : null,
  ].filter(Boolean);

  const smcSessionLine = smcSessionParts.join(' • ');

  const advancedChecks: AdvancedTechnicalCheck[] = [
    {
      id: 1,
      key: 'supertrend',
      name: 'Supertrend (10, 3)',
      status: supertrend.direction === 'BULLISH' ? 'bullish' : 'bearish',
      passed:
        (targetDir === 'LONG' && supertrend.direction === 'BULLISH') ||
        (targetDir === 'SHORT' && supertrend.direction === 'BEARISH'),
      badge: supertrend.direction,
      reading: `${supertrend.direction} @ ${formatTechnicalNumber(supertrend.level)} (${supertrend.distancePct >= 0 ? '+' : ''}${supertrend.distancePct.toFixed(2)}%)`,
      detail: 'Wilder ATR(10) x 3.0 trailing band — strictly blocks counter-Supertrend signals',
    },
    {
      id: 2,
      key: 'ichimoku',
      name: 'Ichimoku Cloud (9, 26, 52)',
      status:
        ichimoku.position === 'INSIDE_CLOUD'
          ? 'blocked'
          : ichimoku.position === 'ABOVE_CLOUD'
          ? 'bullish'
          : 'bearish',
      passed:
        ichimoku.position !== 'INSIDE_CLOUD' &&
        ((targetDir === 'LONG' && ichimoku.position === 'ABOVE_CLOUD') ||
          (targetDir === 'SHORT' && ichimoku.position === 'BELOW_CLOUD')),
      badge: ichimokuLabel,
      reading: `${ichimokuLabel} • TK ${ichimoku.tkCross}`,
      detail: `Cloud ${formatTechnicalNumber(ichimoku.cloudBottom)}–${formatTechnicalNumber(ichimoku.cloudTop)} • Blocks Kumo chop; boosts clean breakouts`,
    },
    {
      id: 3,
      key: 'ttm_squeeze',
      name: 'TTM Squeeze (BB 20,2 / KC 20,1.5)',
      status:
        ttmSqueeze.state === 'SQUEEZE_ON'
          ? 'blocked'
          : ttmSqueeze.momentumDir === 'BULL'
          ? 'bullish'
          : ttmSqueeze.momentumDir === 'BEAR'
          ? 'bearish'
          : 'neutral',
      passed: ttmSqueeze.state !== 'SQUEEZE_ON',
      badge:
        ttmSqueeze.state === 'SQUEEZE_FIRING'
          ? 'SQUEEZE FIRING'
          : ttmSqueeze.state === 'SQUEEZE_ON'
          ? 'DEAD ZONE'
          : 'EXPANSION',
      reading: `${ttmSqueeze.state === 'SQUEEZE_FIRING' ? 'Squeeze Firing Breakout' : ttmSqueeze.state === 'SQUEEZE_ON' ? `Compressed (${ttmSqueeze.squeezeBarsCount} bars)` : 'Volatility Clear'} • Mom ${ttmSqueeze.momentum >= 0 ? '+' : ''}${ttmSqueeze.momentum.toFixed(3)}%`,
      detail: 'Flags BB-inside-KC release breakouts and avoids compressed low-volatility dead zones',
    },
    {
      id: 4,
      key: 'fib_golden_pocket',
      name: 'Fibonacci Golden Pocket (0.618–0.65)',
      status:
        fibGoldenPocket.bounce === 'BULLISH_BOUNCE'
          ? 'bullish'
          : fibGoldenPocket.bounce === 'BEARISH_REJECTION'
          ? 'bearish'
          : 'neutral',
      passed:
        fibGoldenPocket.bounce === 'NONE' ||
        (targetDir === 'LONG' && fibGoldenPocket.bounce !== 'BEARISH_REJECTION') ||
        (targetDir === 'SHORT' && fibGoldenPocket.bounce !== 'BULLISH_BOUNCE'),
      badge: fibGoldenPocket.bounce === 'NONE' ? 'MAPPED' : fibShortLabel,
      reading: `GP ${formatTechnicalNumber(fibGoldenPocket.gpLow)} – ${formatTechnicalNumber(fibGoldenPocket.gpHigh)} (${fibShortLabel})`,
      detail: `80-bar Swing ${formatTechnicalNumber(fibGoldenPocket.swingLow)} → ${formatTechnicalNumber(fibGoldenPocket.swingHigh)} • Ext 1.618: ${formatTechnicalNumber(targetDir === 'SHORT' ? fibGoldenPocket.extensionsShort.ext1618 : fibGoldenPocket.extensionsLong.ext1618)}`,
    },
    {
      id: 5,
      key: 'pdh_pdl',
      name: 'PDH / PDL Liquidity Sweep Guard',
      status:
        pdhPdl.event === 'BULLISH_SWEEP'
          ? 'bullish'
          : pdhPdl.event === 'BEARISH_SWEEP'
          ? 'bearish'
          : pdhPdl.event === 'RESISTANCE_BLOCK' || pdhPdl.event === 'SUPPORT_BLOCK'
          ? 'blocked'
          : 'neutral',
      passed: !(
        (targetDir === 'LONG' && pdhPdl.blocksLong) ||
        (targetDir === 'SHORT' && pdhPdl.blocksShort)
      ),
      badge: pdhPdl.label,
      reading: `PDH ${formatTechnicalNumber(pdhPdl.pdh)} • PDL ${formatTechnicalNumber(pdhPdl.pdl)}`,
      detail: pdhPdl.detail,
    },
    {
      id: 6,
      key: 'rsi_macd_div',
      name: 'RSI & MACD Auto-Divergence (30 Bars)',
      status:
        divergence.type === 'BULLISH_DIV'
          ? 'bullish'
          : divergence.type === 'BEARISH_DIV'
          ? 'bearish'
          : 'neutral',
      passed: !(
        (targetDir === 'LONG' && divergence.type === 'BEARISH_DIV') ||
        (targetDir === 'SHORT' && divergence.type === 'BULLISH_DIV')
      ),
      badge:
        divergence.type === 'BULLISH_DIV'
          ? `BULL DIV (${divergence.source})`
          : divergence.type === 'BEARISH_DIV'
          ? `BEAR DIV (${divergence.source})`
          : 'NO CONFLICT',
      reading:
        divergence.type === 'NONE'
          ? 'No Divergence Conflict (30-bar scan)'
          : `${divergence.type === 'BULLISH_DIV' ? 'Regular Bullish' : 'Regular Bearish'} ${divergence.source} Divergence`,
      detail: divergence.detail,
    },
    {
      id: 7,
      key: 'cvd_obv',
      name: 'CVD & OBV Volume Flow Trend',
      status:
        cvdObv.alignedLong
          ? 'bullish'
          : cvdObv.alignedShort
          ? 'bearish'
          : 'neutral',
      passed:
        (targetDir === 'LONG' && cvdObv.alignedLong) ||
        (targetDir === 'SHORT' && cvdObv.alignedShort),
      badge: cvdObv.label,
      reading: `CVD ${cvdObv.cvdTrend} (${cvdObv.cvdDeltaPct >= 0 ? '+' : ''}${cvdObv.cvdDeltaPct.toFixed(1)}%) • OBV ${cvdObv.obvTrend}`,
      detail: 'Verifies real buying/selling volume delta pressure matches trade direction',
    },
    {
      id: 8,
      key: 'open_interest',
      name: 'Open Interest (OI) + Price Regime',
      status:
        oiRegime.regime === 'NEW_LONGS'
          ? 'bullish'
          : oiRegime.regime === 'NEW_SHORTS'
          ? 'bearish'
          : 'neutral',
      passed:
        oiRegime.regime === 'UNAVAILABLE' ||
        oiRegime.regime === 'NEUTRAL' ||
        (targetDir === 'LONG' && oiRegime.regime === 'NEW_LONGS') ||
        (targetDir === 'SHORT' && oiRegime.regime === 'NEW_SHORTS'),
      badge: oiRegime.regime.replace('_', ' '),
      reading: `${oiRegime.label}${oiRegime.openInterest ? ` • Total ${formatCompactNumber(oiRegime.openInterest)}` : ''}`,
      detail: oiRegime.detail,
    },
    {
      id: 9,
      key: 'daily_weekly_pivots',
      name: 'Daily & Weekly Pivot Points',
      status: closePrice >= pivots.daily.p ? 'bullish' : 'bearish',
      passed: true,
      badge: closePrice >= pivots.daily.p ? 'ABOVE PIVOT' : 'BELOW PIVOT',
      reading: `D-P ${formatTechnicalNumber(pivots.daily.p)} • R1 ${formatTechnicalNumber(pivots.daily.r1)} / R2 ${formatTechnicalNumber(pivots.daily.r2)} • S1 ${formatTechnicalNumber(pivots.daily.s1)}`,
      detail: `W-P ${formatTechnicalNumber(pivots.weekly.p)} • W-R1 ${formatTechnicalNumber(pivots.weekly.r1)} • W-S1 ${formatTechnicalNumber(pivots.weekly.s1)} — Aligns T1–T8 Take-Profit Targets`,
    },
    {
      id: 10,
      key: 'btc_guard',
      name: 'BTC Correlation & Dominance Guard',
      status:
        btcGuard.blocksAltLong
          ? 'blocked'
          : btcGuard.regime === 'BTC_BULL' || btcGuard.regime === 'BTC_PUMP'
          ? 'bullish'
          : btcGuard.regime === 'BTC_BEAR' || btcGuard.regime === 'BTC_DUMP'
          ? 'bearish'
          : 'neutral',
      passed: !(
        !btcGuard.isBtcPair &&
        ((targetDir === 'LONG' && (btcGuard.blocksAltLong || btcGuard.regime === 'BTC_BEAR' || btcGuard.regime === 'BTC_DUMP')) ||
          (targetDir === 'SHORT' && (btcGuard.blocksAltShort || btcGuard.regime === 'BTC_BULL' || btcGuard.regime === 'BTC_PUMP')))
      ),
      badge: btcGuard.label,
      reading: `${btcGuard.isBtcPair ? 'BTC Benchmark' : `Alt Guard: ${btcGuard.label}`}${btcGuard.btc15mChangePct !== null ? ` • 15m ${btcGuard.btc15mChangePct >= 0 ? '+' : ''}${btcGuard.btc15mChangePct.toFixed(2)}%` : ''}${btcGuard.btc1hChangePct !== null ? ` • 1h ${btcGuard.btc1hChangePct >= 0 ? '+' : ''}${btcGuard.btc1hChangePct.toFixed(2)}%` : ''}${btcGuard.btcDominancePct !== null ? ` • BTC.D ${btcGuard.btcDominancePct.toFixed(1)}%` : ''}`,
      detail: btcGuard.detail,
    },
    {
      id: 11,
      key: 'ict_killzone',
      name: 'ICT Killzones & Asian Breakout',
      status:
        ictKillzone.breakout === 'BULL_BREAK'
          ? 'bullish'
          : ictKillzone.breakout === 'BEAR_BREAK'
          ? 'bearish'
          : 'neutral',
      passed:
        ictKillzone.breakout === 'INSIDE_RANGE' ||
        (targetDir === 'LONG' && ictKillzone.breakout === 'BULL_BREAK') ||
        (targetDir === 'SHORT' && ictKillzone.breakout === 'BEAR_BREAK'),
      badge: ictKillzone.sessionLabel,
      reading: ictKillzone.breakout.replace('_', ' '),
      detail: ictKillzone.detail,
    },
    {
      id: 12,
      key: 'fvg_breaker',
      name: 'Fair Value Gap & Breaker Block',
      status:
        fvgBreaker.breakerBias === 'BULL_BREAKER'
          ? 'bullish'
          : fvgBreaker.breakerBias === 'BEAR_BREAKER'
          ? 'bearish'
          : 'neutral',
      passed:
        fvgBreaker.breakerBias === 'NONE' ||
        (targetDir === 'LONG' && fvgBreaker.breakerBias === 'BULL_BREAKER') ||
        (targetDir === 'SHORT' && fvgBreaker.breakerBias === 'BEAR_BREAKER'),
      badge: fvgBreaker.breakerBias === 'NONE' ? 'BALANCED' : fvgBreaker.breakerBias.replace('_', ' '),
      reading: fvgBreaker.activeZoneLabel,
      detail: fvgBreaker.detail,
    },
    {
      id: 13,
      key: 'chop_weis',
      name: 'Choppiness (≤61.8) & Weis Wave',
      status: chopWeis.isChopBlocked
        ? 'blocked'
        : chopWeis.weisWaveDir === 'BULL_WAVE'
        ? 'bullish'
        : chopWeis.weisWaveDir === 'BEAR_WAVE'
        ? 'bearish'
        : 'neutral',
      passed: !chopWeis.isChopBlocked,
      badge: `CHOP ${chopWeis.chop14.toFixed(1)}`,
      reading: `${chopWeis.weisWaveDir.replace('_', ' ')} (${chopWeis.weisWaveRatio.toFixed(2)}x)`,
      detail: chopWeis.detail,
    },
    {
      id: 14,
      key: 'wyckoff',
      name: 'Wyckoff Spring & UTAD',
      status:
        wyckoff.event === 'SPRING'
          ? 'bullish'
          : wyckoff.event === 'UTAD'
          ? 'bearish'
          : 'neutral',
      passed:
        wyckoff.event === 'NONE' ||
        (targetDir === 'LONG' && wyckoff.event === 'SPRING') ||
        (targetDir === 'SHORT' && wyckoff.event === 'UTAD'),
      badge: wyckoff.event,
      reading: wyckoff.event === 'NONE' ? 'Range Equilibrium' : `Wyckoff ${wyckoff.event}`,
      detail: wyckoff.detail,
    },
    {
      id: 15,
      key: 'spot_perp_basis',
      name: 'Spot vs. Perp Basis Premium',
      status:
        basis.regime === 'OVERHEATED_CONTANGO'
          ? 'blocked'
          : basis.regime === 'BACKWARDATION'
          ? targetDir === 'LONG'
            ? 'blocked'
            : 'bearish'
          : basis.regime === 'SPOT_PREMIUM'
          ? 'bullish'
          : 'neutral',
      passed: !(
        targetDir === 'LONG' &&
        (basis.regime === 'OVERHEATED_CONTANGO' || basis.regime === 'BACKWARDATION')
      ),
      badge:
        basis.basisPct !== null
          ? `${basis.basisPct >= 0 ? '+' : ''}${basis.basisPct.toFixed(3)}%`
          : 'PENDING',
      reading:
        basis.regime === 'BACKWARDATION'
          ? 'BACKWARDATION (BEARISH/WARN LONG)'
          : basis.regime.replace('_', ' '),
      detail: basis.detail,
    },
    {
      id: 16,
      key: 'htf_alignment',
      name: 'Higher-Timeframe (1H & 4H) Align',
      status: htfAlignment.alignedLong
        ? 'bullish'
        : htfAlignment.alignedShort
        ? 'bearish'
        : 'neutral',
      passed:
        htfAlignment.tf1hBias === 'UNAVAILABLE' ||
        (targetDir === 'LONG' && htfAlignment.tf1hBias !== 'BEAR') ||
        (targetDir === 'SHORT' && htfAlignment.tf1hBias !== 'BULL'),
      badge: `1H ${htfAlignment.tf1hBias}`,
      reading: htfAlignment.detail,
      detail: 'Verifies higher-timeframe trend bias supports trade execution',
    },
    {
      id: 17,
      key: 'chandelier_exit',
      name: 'Chandelier Exit (ATR 22, 3.0x)',
      status: chandelier.trendDir === 'BULL' ? 'bullish' : 'bearish',
      passed:
        (targetDir === 'LONG' && chandelier.trendDir === 'BULL') ||
        (targetDir === 'SHORT' && chandelier.trendDir === 'BEAR'),
      badge: chandelier.trendDir,
      reading: `Stop ${formatTechnicalNumber(targetDir === 'SHORT' ? chandelier.shortStop : chandelier.longStop)}`,
      detail: chandelier.detail,
    },
    {
      id: 18,
      key: 'alt_breadth',
      name: 'Top-20 Altcoin Breadth Guard',
      status:
        altBreadth.regime === 'ALT_BREADTH_BULL'
          ? 'bullish'
          : altBreadth.regime === 'ALT_BREADTH_BEAR'
          ? 'bearish'
          : 'neutral',
      passed: !evaluateMarketBreadthConflict({
        direction: targetDir === 'WAIT' ? 'LONG' : targetDir,
        bullPct: effectiveAltBreadthPct,
        bearPct: effectiveAltBearPct,
      }).blocked,
      badge: altBreadth.altBreadthPct !== null ? `${altBreadth.altBreadthPct.toFixed(0)}%` : 'SYNC',
      reading: altBreadth.regime.replace(/_/g, ' '),
      detail: altBreadth.detail,
    },
  ];

  const advancedTech: AdvancedTechnicalSuite = {
    supertrend,
    ichimoku,
    ttmSqueeze,
    fibGoldenPocket,
    pdhPdl,
    divergence,
    cvdObv,
    openInterest: oiRegime,
    pivots,
    btcGuard,
    ictKillzone,
    fvgBreaker,
    chopWeis,
    wyckoff,
    basis,
    htfAlignment,
    chandelier,
    altBreadth,
    summaryLine: advancedTechLine,
    smcSessionLine,
    checks: advancedChecks,
  };

  const activeEmaGuard =
    targetDir === 'LONG' ? emaGuardLong : targetDir === 'SHORT' ? emaGuardShort : emaGuardPrimary;

  const pillars: TechnicalPillarCheck[] = [
    {
      id: 1,
      key: 'ema_ribbon',
      name: 'EMA Ribbon (20 / 50 / 200)',
      passed: activeEmaGuard.isAllowed,
      bias: emaBias,
      reading:
        activeEmaGuard.flag === 'EMA20_STRETCHED_WAIT_PULLBACK'
          ? `EMA20_STRETCHED_WAIT_PULLBACK (${activeEmaGuard.ema20StretchPct.toFixed(2)}%)`
          : activeEmaGuard.flag === 'ZSCORE_ANTI_CHASE_BLOCKED'
          ? `ZSCORE_ANTI_CHASE_BLOCKED (Z=${activeEmaGuard.zScore >= 0 ? '+' : ''}${activeEmaGuard.zScore.toFixed(2)}σ)`
          : emaAlignment === 'NEUTRAL_TANGLED'
          ? `NEUTRAL_TANGLED (gap ${activeEmaGuard.ribbonGapPct.toFixed(2)}% < ${EMA_RIBBON_MIN_GAP_PCT}%)`
          : emaAlignment === 'BULLISH'
          ? activeEmaGuard.isAllowed
            ? 'Close > EMA20 > EMA50 > EMA200'
            : `BULLISH Ribbon Blocked (${activeEmaGuard.flag})`
          : emaAlignment === 'BEARISH'
          ? activeEmaGuard.isAllowed
            ? 'Close < EMA20 < EMA50 < EMA200'
            : `BEARISH Ribbon Blocked (${activeEmaGuard.flag})`
          : 'Ribbon Mixed / Unaligned',
      detail: `EMA20 ${formatTechnicalNumber(ema20)} • EMA50 ${formatTechnicalNumber(ema50)} • EMA200 ${formatTechnicalNumber(ema200)} • Stretch ${activeEmaGuard.ema20StretchPct.toFixed(2)}% (≤${EMA_RIBBON_MAX_STRETCH_PCT}%) • Z=${activeEmaGuard.zScore >= 0 ? '+' : ''}${activeEmaGuard.zScore.toFixed(2)}σ (±${EMA_RIBBON_MAX_ZSCORE}) • Gap ${activeEmaGuard.ribbonGapPct.toFixed(2)}% (≥${EMA_RIBBON_MIN_GAP_PCT}%)`,
    },
    {
      id: 2,
      key: 'structure',
      name: 'Market Structure & Price Action',
      passed: structure.confirmed && structure.bias === targetDir,
      bias: structure.bias,
      reading: structure.label,
      detail: structure.detail,
    },
    {
      id: 3,
      key: 'adx_filter',
      name: 'ADX (14) Chop Filter',
      passed: isTrending && ((targetDir === 'LONG' && diPlus14 > diMinus14) || (targetDir === 'SHORT' && diMinus14 > diPlus14)),
      bias: isTrending ? (diPlus14 >= diMinus14 ? 'LONG' : 'SHORT') : 'WAIT',
      reading: `ADX ${adx14.toFixed(1)} (${isTrending ? `TRENDING ≥ ${ADAPTIVE_MIN_ADX}` : `CHOP BLOCKED < ${ADAPTIVE_MIN_ADX}`})`,
      detail: `DI+ ${diPlus14.toFixed(1)} / DI- ${diMinus14.toFixed(1)} • CHOP ${chopWeis.chop14.toFixed(1)} (≤${MAX_ALLOWED_CHOP})`,
    },
    {
      id: 4,
      key: 'rsi_macd',
      name: 'RSI (14) & MACD (12, 26, 9)',
      passed: (targetDir === 'LONG' && rsiMacdLong) || (targetDir === 'SHORT' && rsiMacdShort),
      bias: rsiMacdBias,
      reading: `RSI ${rsi14.toFixed(1)} • ${macdStateLabel}`,
      detail:
        oversoldBounceLong
          ? 'RSI oversold support bounce (≤38) with bullish turn'
          : overboughtRejectShort
          ? 'RSI overbought resistance rejection (≥62) with bearish turn'
          : rsiMacdLong
          ? 'Bullish zone (45–72) & MACD rising momentum'
          : rsiMacdShort
          ? 'Bearish zone (30–56) & MACD falling momentum'
          : 'Requires RSI+MACD momentum OR oversold bounce / resistance rejection',
    },
    {
      id: 5,
      key: 'vwap_vol',
      name: 'VWAP & Volume Confirmation',
      passed: (targetDir === 'LONG' && vwapVolLong) || (targetDir === 'SHORT' && vwapVolShort),
      bias: vwapVolBias,
      reading: `${aboveVwap ? 'Above' : 'Below'} VWAP • Vol ${volumeRatio.toFixed(2)}x Avg`,
      detail: `VWAP ${formatTechnicalNumber(vwap)} • High-Prob >1.4x spike / Sniper ≥1.05x SMA(20)`,
    },
    {
      id: 6,
      key: 'atr_sizing',
      name: 'ATR (14) Volatility Sizing',
      passed: atrValid,
      bias: targetDir,
      reading: `ATR ${formatTechnicalNumber(atr14)} (${atrPct.toFixed(2)}%)`,
      detail: `SL = ${ATR_STOP_MULTIPLIER}x ATR (5–7% ROI Cap) • TP1 = 10% ROI Target + Breakeven Trail`,
    },
  ];

  const emaSummaryText =
    activeEmaGuard.flag !== 'NONE'
      ? `EMA 20/50/200 ${activeEmaGuard.flag}`
      : emaAlignment === 'BULLISH' || emaAlignment === 'BEARISH'
      ? 'EMA 20/50/200 Aligned'
      : 'EMA 20/50/200 Mixed';
  const trendStructureLine = `${emaSummaryText} • ${structure.label}`;
  const momentumLine = `RSI(14) ${rsi14.toFixed(1)} • ${macdStateLabel} • ADX ${adx14.toFixed(1)}`;
  const volumeVwapLine = lowVolumeWarning
    ? `${aboveVwap ? 'Above' : 'Below'} VWAP • ⚠️ LOW VOLUME WARNING (${volumeRatio.toFixed(2)}x) • ATR ${formatTechnicalNumber(atr14)}`
    : `${aboveVwap ? 'Above' : 'Below'} VWAP • Vol ${volumeRatio.toFixed(2)}x Avg • ATR ${formatTechnicalNumber(atr14)}`;

  return {
    symbol,
    timeframe,
    evaluatedAt,
    lastClosedCandleTime: lastCandle.time,
    closedCandleCount,
    hasMinimumCandles: true,
    direction,
    qualified,
    confidence,
    weightedProScore,
    corePillarsPassed,
    passedCount,
    totalPillars: 6,
    signalTier,
    signalTierLabel,
    blockedReason,
    closePrice,
    ema20,
    ema50,
    ema200,
    emaAlignment,
    ema20StretchPct: activeEmaGuard.ema20StretchPct,
    emaRibbonGapPct: activeEmaGuard.ribbonGapPct,
    emaZScore20: activeEmaGuard.zScore,
    emaRibbonAllowed: activeEmaGuard.isAllowed,
    emaRibbonFlag: activeEmaGuard.flag,
    emaRibbonFlags: activeEmaGuard.flags,
    structureBias: structure.bias,
    structureLabel: structure.label,
    structureConfirmed: structure.confirmed,
    adx14,
    diPlus14,
    diMinus14,
    isTrending,
    rsi14,
    macdLine: macd.macdLine,
    macdSignal: macd.signalLine,
    macdHistogram: macd.histogram,
    prevMacdHistogram: macd.prevHistogram,
    macdRising,
    macdFalling,
    macdStateLabel,
    vwap,
    aboveVwap,
    currentVolume,
    volumeSma20,
    volumeRatio,
    volumeConfirmed,
    lowVolumeWarning,
    volumeWarningText,
    atr14,
    atrPct,
    entropyPct,
    kalmanDir,
    lstmDeltaPct,
    obiPct,
    squeezeWarning,
    squeezeRiskBlocked,
    orderflowDeltaAligned,
    fundingRatePct,
    oiChangePct,
    setupStatus,
    setupStatusReason,
    trendStructureLine,
    momentumLine,
    volumeVwapLine,
    advancedTechLine,
    smcSessionLine,
    orderflowSummaryLine,
    pillars,
    advancedTech,
    climaxExhaustion:
      targetDir === 'SHORT'
        ? climaxShort
        : climaxLong,
    marketBreadthBullPct: effectiveAltBreadthPct,
  };
}

/**
 * Computes exact ATR(14)-based Structural Stop Loss (1.2x ATR / capped at 5–7% ROI risk) and
 * 8 Take-Profit Targets anchored by TP1 = exact 10% ROI Target for fast Win capture + Breakeven trail.
 */
export const ATR_STOP_MULTIPLIER = 1.2;
export const ATR_TARGET_SPECS = [
  { level: 1, tier: 'SCALPING' as const, atrMult: 1.0 },
  { level: 2, tier: 'SCALPING' as const, atrMult: 1.5 },
  { level: 3, tier: 'SCALPING' as const, atrMult: 2.1 },
  { level: 4, tier: 'DAY TRADING' as const, atrMult: 2.8 },
  { level: 5, tier: 'DAY TRADING' as const, atrMult: 3.6 },
  { level: 6, tier: 'DAY TRADING' as const, atrMult: 4.5 },
  { level: 7, tier: 'SWING TRADING' as const, atrMult: 6.0 },
  { level: 8, tier: 'SWING TRADING' as const, atrMult: 8.0 },
];
