import { fetchMultiExchangeKlines } from '../services/multiExchangeFeed';
import {
  TechnicalCandle,
  TechnicalConfluenceReport,
  evaluatePureTechnicalConfluence,
} from './technicalEngine';
import { calculateInstitutionalIndicators } from './institutionalIndicators';
import { computeAiIndicatorSuite } from './aiIndicatorsEngine';
import { analyzeSMC } from './smcEngine';
import { analyzeOrderflowFootprint } from './orderflowFootprintEngine';
import { computeProIndicators, ProIndicatorsSnapshot } from './proIndicators';
import {
  EvaluatedIndicatorItem,
  buildEvaluatedIndicatorItems,
} from './indicatorEvaluator';
import { isIndicatorEnabled } from './indicatorRegistry';
import { loadAllIndicatorConfigs } from './indicatorConfigStore';
import {
  CentralSignalRecord,
  formatDhakaTimestamp,
  formatSignalPrice,
} from './signalCenterStore';
import {
  IndicatorAuditVoteOutcome,
  RegimeFitContext,
  getIndicatorHybridMetrics,
  loadHybridReliabilityState,
  mergeExternalHybridWeights,
  recordTradeIndicatorsReliability,
} from './hybridIndicatorReliability';
import {
  PythonQuantAuditItem,
  fetchPythonQuantPostMortem,
} from '../services/pythonQuantApi';
import {
  IndicatorAuditBreakdown,
  generateIndicatorAuditBreakdown,
} from './indicatorAuditExplainer';

const CORE_TP_INDICATOR_NAMES: Record<string, string> = {
  ema_ribbon: 'EMA Ribbon (20 / 50 / 200)',
  supertrend: 'Supertrend (10, 3)',
  ichimoku: 'Ichimoku Kumo Cloud & TK Cross (9/26/52)',
  rsi_14: 'Relative Strength Index (RSI 14)',
  macd_12_26_9: 'MACD Momentum (12 / 26 / 9)',
  adx_filter: 'ADX / DMI Trend Strength (14)',
  atr_sizing: 'Average True Range (ATR 14)',
  vwap_vol: 'Session VWAP Fair Value',
  volume_spike: 'Volume Spike vs 20-SMA',
  cvd_obv: 'CVD / OBV Aggressive Flow',
  check_open_interest: 'Open Interest & Capital Flow',
  vpvr_profile: 'Volume Profile (VPVR POC / VAH / VAL)',
  smc_zones: 'SMC Order Blocks & Fair Value Gaps (FVG)',
  check_chandelier_exit: 'Chandelier Exit (ATR 22, 3.0x)',
  check_spot_perp_basis: 'Spot vs. Perp Basis Premium',
  check_btc_guard: 'BTC Dump Guard (Correlation Filter)',
  zscore_20: 'Mean-Reversion Z-Score (20) Anti-Chase',
  mtf_ensemble: 'Multi-Timeframe Momentum Ensemble (1x-8x)',
};

const ALLOWED_TP_AUDIT_IDS = new Set(Object.keys(CORE_TP_INDICATOR_NAMES));

function mapPythonIndicatorId(rawId: string): string {
  return rawId === 'ai_mtf_ensemble' ? 'mtf_ensemble' : rawId;
}

function resolveCanonicalTpName(id: string, fallbackName?: string): string {
  return CORE_TP_INDICATOR_NAMES[id] || fallbackName || id;
}

export interface TpPricePathPoint {
  index: number;
  time: number;
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  isEntry: boolean;
  isTp1Hit: boolean;
  isHighestTpHit: boolean;
  isSlBreach?: boolean;
}

export interface TpSuccessDriver {
  id: string;
  title: string;
  impact: 'HIGH' | 'MEDIUM' | 'SUPPORTIVE';
  metricLabel: string;
  explanation: string;
}

export interface WinningIndicatorAuditItem {
  id: string;
  name: string;
  category: string;
  classification: 'CONFIRMED' | 'OPPOSED' | 'NEUTRAL';
  entrySignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  entryBadge: string;
  entryReading: string;
  tpSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  tpBadge: string;
  tpReading: string;
  auditVerdict: string;
  auditReason: string;
  breakdown: IndicatorAuditBreakdown;
  // Hybrid Quantitative Reliability & Weighting telemetry
  reliabilityPct: number;
  historicalAccuracyPct: number;
  currentRegimeFitPct: number;
  hybridWeightScorePct: number;
  falseVetoRatePct: number;
  needsCalibration: boolean;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
}

export interface TpPostMortemReport {
  signalId: string;
  symbol: string;
  pairLabel: string;
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  leverage: number;
  entryPrice: number;
  stopLoss: number;
  tp1Price: number;
  highestTpLevel: number;
  highestTpPrice: number;
  createdAt: number;
  tpHitAt: number;
  durationMs: number;
  candlesToTp: number;
  mfePct: number;
  maePct: number;
  actualGainPct: number;
  leveragedGainRoiPct: number;
  estimatedFeeSlippageSpotPct: number;
  netGainPct: number;
  netLeveragedRoiPct: number;
  riskDistancePct: number;
  achievedRr: number;
  impulseVelocity: number;
  velocityClass: 'FAST_IMPULSE' | 'SLOW_GRIND';
  velocityLabel: 'Fast Impulse' | 'Slow Grind';
  edgeRatio: number;
  slBreachedBeforeTp1: boolean;
  slBreachAt?: number;
  slBreachPrice?: number;
  resolvedOutcome: 'TP_HIT' | 'SL_HIT_BEFORE_TP1';
  needsCalibrationCount: number;
  entryAtrPct: number;
  tpAtrPct: number;
  atrExpansionRatio: number;
  btcMovePct: number | null;
  breakoutCandleBodyRatio: number;
  closedBeyondTp: boolean;
  primaryWinTitle: string;
  primaryWinSummary: string;
  successDrivers: TpSuccessDriver[];
  confirmedIndicators: WinningIndicatorAuditItem[];
  opposedIndicators: WinningIndicatorAuditItem[];
  neutralIndicators: WinningIndicatorAuditItem[];
  allActiveIndicators: WinningIndicatorAuditItem[];
  activeIndicatorCount: number;
  reconstructionMode: 'PYTHON_PANDAS_ML' | 'STORED_SNAPSHOT' | 'EXACT_CANDLE_REPLAY' | 'NEAREST_LOOKBACK';
  quantEngineLabel?: string;
  dataNote: string;
  pricePath: TpPricePathPoint[];
}

function formatCompactTime(ts: number): string {
  try {
    return formatDhakaTimestamp(ts).shortTimeStr;
  } catch {
    return new Date(ts).toLocaleTimeString();
  }
}

function timeframeToMs(tf: string): number {
  const m = tf.trim().toLowerCase();
  if (m === '1m') return 60_000;
  if (m === '3m') return 3 * 60_000;
  if (m === '5m') return 5 * 60_000;
  if (m === '15m') return 15 * 60_000;
  if (m === '30m') return 30 * 60_000;
  if (m === '1h') return 60 * 60_000;
  if (m === '2h') return 2 * 60 * 60_000;
  if (m === '4h') return 4 * 60 * 60_000;
  if (m === '1d') return 24 * 60 * 60_000;
  return 15 * 60_000;
}

/**
 * Recovers the true initial Structural Stop-Loss prior to Break-Even trailing,
 * preventing 0-distance division (e.g. 249.48R bugs) when stopLoss === entryPrice.
 */
function resolveInitialStructuralStopLoss(
  signal: CentralSignalRecord,
  entryPrice: number
): number {
  const isLong = signal.direction === 'LONG';
  const minValidDist = entryPrice * 0.0005; // 0.05% minimum structural distance

  const isSideValid = (sl: number) =>
    Number.isFinite(sl) &&
    sl > 0 &&
    Math.abs(entryPrice - sl) >= minValidDist &&
    (isLong ? sl < entryPrice : sl > entryPrice);

  const orig = Number(signal.originalStopLoss);
  if (isSideValid(orig)) return orig;

  const curSl = Number(signal.stopLoss);
  if (!signal.slTrailedToBreakeven && isSideValid(curSl)) return curSl;

  // Recover from saved slPercentAbs or slPercent
  const rawPct = Math.abs(
    parseFloat(String(signal.slPercentAbs || signal.slPercent || '0'))
  );
  if (Number.isFinite(rawPct) && rawPct >= 0.08 && rawPct <= 25) {
    return isLong ? entryPrice * (1 - rawPct / 100) : entryPrice * (1 + rawPct / 100);
  }

  // Fallback to telemetry Garman-Klass vol-based structural distance (~1.0x gkVol, min 1.2%)
  const telemetryVol = parseFloat(String(signal.telemetry?.gkVol || '0'));
  const fallbackPct =
    Number.isFinite(telemetryVol) && telemetryVol > 0.2
      ? Math.max(0.8, Math.min(4.5, telemetryVol))
      : 1.5;

  return isLong
    ? entryPrice * (1 - fallbackPct / 100)
    : entryPrice * (1 + fallbackPct / 100);
}

function evaluateSliceAllIndicators(params: {
  symbol: string;
  timeframe: string;
  candles: TechnicalCandle[];
  btcSlice?: TechnicalCandle[];
}): {
  items: EvaluatedIndicatorItem[];
  report: TechnicalConfluenceReport;
  proIndicators: ProIndicatorsSnapshot;
} {
  const { symbol, timeframe, candles, btcSlice } = params;
  const lastPrice = candles[candles.length - 1]?.close || 0;

  const orderflowReport = analyzeOrderflowFootprint({
    symbol,
    timeframe,
    candles,
    perpMarkPrice: lastPrice,
    sourceLabel: 'HISTORICAL_REPLAY',
  });

  const report = evaluatePureTechnicalConfluence({
    symbol,
    timeframe,
    candles,
    btcCandles15m: btcSlice && btcSlice.length >= 55 ? btcSlice : undefined,
    perpMarkPrice: lastPrice,
    orderflowReport: {
      summaryLine: orderflowReport.summaryLine,
      confidenceBonus: orderflowReport.confidenceBonus,
      blocksLong: orderflowReport.blocksLong,
      blocksShort: orderflowReport.blocksShort,
      blockReason: orderflowReport.blockReason,
      spotPrice: orderflowReport.spotPrice,
      perpMarkPrice: orderflowReport.perpMarkPrice,
      basisPct: orderflowReport.basisPct,
      latestCandleDeltaUsd: orderflowReport.latestCandleDeltaUsd,
      deltaRiverSlope: orderflowReport.deltaRiverSlope,
      cvdUsd: orderflowReport.cvdUsd,
      dataMode: orderflowReport.dataMode,
    },
  });

  const institutionalData = calculateInstitutionalIndicators(candles);
  const smcResult = analyzeSMC(candles);
  const aiSuite = computeAiIndicatorSuite({
    symbol,
    timeframe,
    candles,
    btcCandles: btcSlice && btcSlice.length >= 55 ? btcSlice : undefined,
  });
  const proIndicators = computeProIndicators(
    candles,
    btcSlice && btcSlice.length >= 25 ? btcSlice : undefined
  );

  const items = buildEvaluatedIndicatorItems({
    report,
    institutionalData,
    aiSuite,
    smcResult,
    orderflowReport,
    proIndicators,
    preserveRawVetoes: true,
  });

  return { items, report, proIndicators };
}

function classifyAndExplainWinningIndicator(params: {
  direction: 'LONG' | 'SHORT';
  entryItem: EvaluatedIndicatorItem;
  tpItem: EvaluatedIndicatorItem;
  highestTpLevel: number;
  slBreachedBeforeTp1: boolean;
  context?: {
    entryAtrPct?: number | null;
    exitAtrPct?: number | null;
    atrExpansionRatio?: number | null;
    btcMovePct?: number | null;
    mfePct?: number | null;
    maePct?: number | null;
    candlesToExit?: number | null;
    entryRsiVal?: number | null;
    entryAdxVal?: number | null;
    entryVolRatio?: number | null;
  };
}): Omit<
  WinningIndicatorAuditItem,
  | 'reliabilityPct'
  | 'historicalAccuracyPct'
  | 'currentRegimeFitPct'
  | 'hybridWeightScorePct'
  | 'falseVetoRatePct'
  | 'needsCalibration'
  | 'wins'
  | 'losses'
  | 'falseVetoes'
  | 'correctVetoes'
> {
  const { direction, entryItem, tpItem, highestTpLevel, slBreachedBeforeTp1, context } = params;
  const favorableSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const opposingSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BEARISH' : 'BULLISH';

  const id = tpItem.id || entryItem.id;
  const resolvedName = resolveCanonicalTpName(id, tpItem.name || entryItem.name);
  const heldDirection = tpItem.signal === favorableSignal;

  if (entryItem.signal === favorableSignal) {
    let verdict = slBreachedBeforeTp1 ? 'Lagged Fast SL Reversal' : 'Accurate Entry Confirmation';
    let reason = '';

    if (slBreachedBeforeTp1) {
      if (tpItem.signal === 'NEUTRAL') {
        verdict = 'Confirmed -> Weakened to Neutral';
        reason = `Confirmed ${direction} (${entryItem.badge}) at Entry, weakened to NEUTRAL by SL Hit (${tpItem.badge}).`;
      } else if (tpItem.signal === opposingSignal || tpItem.signal === 'BLOCKED') {
        verdict = 'Confirmed -> Reversed at SL';
        reason = `Confirmed ${direction} (${entryItem.badge}) at Entry, flipped to ${tpItem.signal} (${tpItem.badge}) at SL Hit.`;
      } else {
        verdict = 'Lagged Fast SL Reversal';
        reason = `Confirmed ${direction} (${entryItem.badge}) at Entry and lagged in ${tpItem.signal} (${tpItem.badge}) through SL Hit.`;
      }
    } else if (id === 'ema_ribbon' || id === 'supertrend' || id === 'ichimoku') {
      verdict = heldDirection ? 'Trend Alignment Held' : 'Initial Trend Thrust -> TP';
      reason = heldDirection
        ? `Identified ${entryItem.badge} at Entry and stayed ${tpItem.badge} smoothly through TP${highestTpLevel}.`
        : `Captured initial ${direction} trend break (${entryItem.badge}) to hit TP${highestTpLevel} before cooling (${tpItem.badge}).`;
    } else if (id === 'rsi_14' || id === 'macd_12_26_9') {
      verdict = heldDirection ? 'Momentum Follow-Through' : 'Momentum Thrust Delivered';
      reason = heldDirection
        ? `Confirmed ${direction} momentum (${entryItem.badge}) at Entry and expanded cleanly to ${tpItem.badge} at TP${highestTpLevel}.`
        : `Provided accurate ${direction} momentum launch (${entryItem.badge}) into TP${highestTpLevel} (${tpItem.badge}).`;
    } else if (id === 'vwap_vol' || id === 'vpvr_profile' || id === 'cvd_obv' || id === 'volume_spike') {
      verdict = 'Orderflow / Volume Expansion';
      reason = `Volume/VWAP backed ${direction} (${entryItem.badge}) at Entry and tracked to ${tpItem.badge} at TP${highestTpLevel}.`;
    } else if (id === 'smc_zones') {
      verdict = 'SMC OB / FVG Target Hit';
      reason = `Detected valid ${direction} OB/FVG (${entryItem.badge}) at Entry, guiding price into TP${highestTpLevel} (${tpItem.badge}).`;
    } else if (id === 'mtf_ensemble') {
      verdict = 'Multi-Timeframe Momentum Aligned';
      reason = `MTF Ensemble aligned ${direction} (${entryItem.badge}) at Entry and read ${tpItem.badge} at TP${highestTpLevel}.`;
    } else {
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry and validated the winning path to TP${highestTpLevel} (${tpItem.badge}).`;
    }

    return {
      id,
      name: resolvedName,
      category: tpItem.category || entryItem.category,
      classification: 'CONFIRMED',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      tpSignal: tpItem.signal,
      tpBadge: tpItem.badge,
      tpReading: tpItem.reading,
      auditVerdict: verdict,
      auditReason: reason,
      breakdown: generateIndicatorAuditBreakdown({
        id,
        name: resolvedName,
        category: tpItem.category || entryItem.category,
        direction,
        outcome: slBreachedBeforeTp1 ? 'SL' : 'TP',
        classification: slBreachedBeforeTp1 ? 'MISLEADING' : 'CONFIRMED',
        entrySignal: entryItem.signal,
        entryBadge: entryItem.badge,
        entryReading: entryItem.reading,
        exitSignal: tpItem.signal,
        exitBadge: tpItem.badge,
        exitReading: tpItem.reading,
        highestTpLevel,
        ...context,
      }),
    };
  }

  if (entryItem.signal === opposingSignal || entryItem.signal === 'BLOCKED') {
    const verdict = slBreachedBeforeTp1
      ? entryItem.signal === 'BLOCKED'
        ? 'Correct Risk Veto'
        : `Correct Counter-${direction} Warning`
      : entryItem.signal === 'BLOCKED'
      ? 'Over-Conservative Veto'
      : `False Counter-${direction} Read`;
    const reason = slBreachedBeforeTp1
      ? `Issued ${entryItem.signal} (${entryItem.badge}) at Entry — accurately warned against the setup before SL hit.`
      : entryItem.signal === 'BLOCKED'
      ? `Issued a BLOCKED warning (${entryItem.badge}) at Entry, yet price still hit TP${highestTpLevel} (${tpItem.badge}).`
      : `Signaled ${entryItem.signal} (${entryItem.badge}) against the winning ${direction} move at Entry; read ${tpItem.badge} at TP${highestTpLevel}.`;

    return {
      id,
      name: resolvedName,
      category: tpItem.category || entryItem.category,
      classification: 'OPPOSED',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      tpSignal: tpItem.signal,
      tpBadge: tpItem.badge,
      tpReading: tpItem.reading,
      auditVerdict: verdict,
      auditReason: reason,
      breakdown: generateIndicatorAuditBreakdown({
        id,
        name: resolvedName,
        category: tpItem.category || entryItem.category,
        direction,
        outcome: slBreachedBeforeTp1 ? 'SL' : 'TP',
        classification: slBreachedBeforeTp1 ? 'WARNED' : 'OPPOSED',
        entrySignal: entryItem.signal,
        entryBadge: entryItem.badge,
        entryReading: entryItem.reading,
        exitSignal: tpItem.signal,
        exitBadge: tpItem.badge,
        exitReading: tpItem.reading,
        highestTpLevel,
        ...context,
      }),
    };
  }

  return {
    id,
    name: resolvedName,
    category: tpItem.category || entryItem.category,
    classification: 'NEUTRAL',
    entrySignal: entryItem.signal,
    entryBadge: entryItem.badge,
    entryReading: entryItem.reading,
    tpSignal: tpItem.signal,
    tpBadge: tpItem.badge,
    tpReading: tpItem.reading,
    auditVerdict: heldDirection ? 'Late Confirmation' : 'Neutral / Stand-Aside',
    auditReason: heldDirection
      ? `Neutral at Entry (${entryItem.badge}), then turned ${tpItem.badge} during the push to TP${highestTpLevel}.`
      : `Remained neutral (${entryItem.badge}) at Entry; read ${tpItem.badge} at TP${highestTpLevel}.`,
    breakdown: generateIndicatorAuditBreakdown({
      id,
      name: resolvedName,
      category: tpItem.category || entryItem.category,
      direction,
      outcome: slBreachedBeforeTp1 ? 'SL' : 'TP',
      classification: 'NEUTRAL',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      exitSignal: tpItem.signal,
      exitBadge: tpItem.badge,
      exitReading: tpItem.reading,
      highestTpLevel,
      ...context,
    }),
  };
}

export async function analyzeTpPostMortem(params: {
  signal: CentralSignalRecord;
  enabledMap: Record<string, boolean>;
  fallbackLivePrice?: number;
}): Promise<TpPostMortemReport> {
  const { signal, enabledMap, fallbackLivePrice } = params;
  const symbol = signal.symbol.toUpperCase();
  const pairLabel = symbol.endsWith('USDT') ? symbol.replace(/USDT$/, '/USDT') : symbol;
  const timeframe = signal.timeframe || '15m';
  const tfMs = timeframeToMs(timeframe);
  const entryPrice = Number(signal.entryPrice || signal.entry || 1);
  const stopLoss = resolveInitialStructuralStopLoss(signal, entryPrice);
  const isLong = signal.direction === 'LONG';
  const leverage = Math.max(1, Number(signal.recommendedLeverage || 5));
  const createdAt = signal.createdAt || Date.now();

  const tpTargets = Array.isArray(signal.tpTargets) ? signal.tpTargets : [];
  const tp1Price = Number(tpTargets[0]?.price || signal.tp1 || entryPrice);

  const [symKlineRes, btcKlineRes] = await Promise.all([
    fetchMultiExchangeKlines(symbol, timeframe, 'AUTO', entryPrice, 0.03, 500),
    symbol === 'BTCUSDT'
      ? Promise.resolve(null)
      : fetchMultiExchangeKlines('BTCUSDT', timeframe, 'AUTO', 80000, 0.02, 500).catch(() => null),
  ]);

  const candles = symKlineRes.candles || [];
  const btcCandles = symbol === 'BTCUSDT' ? candles : btcKlineRes?.candles || [];

  // 1. Locate Exact Entry Candle Index & Strict Post-Entry Scan Boundary
  let entryIdx = candles.length > 0 ? Math.max(0, candles.length - 12) : 0;
  let exactEntryFound = false;
  let reconstructionMode: TpPostMortemReport['reconstructionMode'] = signal.entryIndicatorSnapshot?.length
    ? 'STORED_SNAPSHOT'
    : 'NEAREST_LOOKBACK';

  if (candles.length > 0) {
    const firstTime = candles[0].time;
    const lastTime = candles[candles.length - 1].time;

    if (createdAt >= firstTime && createdAt <= lastTime + tfMs * 2) {
      let foundIdx = -1;
      for (let i = 0; i < candles.length; i++) {
        if (candles[i].time <= createdAt) foundIdx = i;
        else break;
      }
      if (foundIdx >= 0) {
        exactEntryFound = true;
        entryIdx = foundIdx >= 55 ? foundIdx : Math.min(candles.length - 1, Math.max(foundIdx, Math.min(65, candles.length - 1)));
        if (foundIdx >= 55 && !signal.entryIndicatorSnapshot?.length) {
          reconstructionMode = 'EXACT_CANDLE_REPLAY';
        }
      }
    } else if (candles.length >= 80) {
      entryIdx = Math.min(candles.length - 2, 85);
    }
  }

  // Strictly post-entry candles start ONLY AFTER createdAt (excluding pre-entry partial bar wicks)
  let postEntryStartIdx = candles.length > 0 ? Math.min(candles.length - 1, entryIdx) : 0;
  if (candles.length > 0) {
    const strictNextIdx = candles.findIndex((c) => c.time > createdAt);
    if (strictNextIdx !== -1) {
      postEntryStartIdx = strictNextIdx;
    } else if (entryIdx + 1 < candles.length) {
      postEntryStartIdx = entryIdx + 1;
    }
  }

  // 2. Chronological Scan After Entry: Check SL Breach BEFORE TP1 vs TP1..TP4 Hit Order
  const hitTargetsFromSignal = tpTargets.filter((t) => Boolean(t.hit) && Number(t.price) > 0);
  const highestSignalTp = hitTargetsFromSignal.length > 0
    ? hitTargetsFromSignal.reduce((best, cur) => (cur.level > best.level ? cur : best), hitTargetsFromSignal[0])
    : null;

  let tp1Idx = candles.length > 0 ? candles.length - 1 : 0;
  let highestTpIdx = tp1Idx;
  let detectedTp1 = false;
  let detectedHighestLevel = highestSignalTp?.level || 1;
  let detectedHighestPrice = Number(highestSignalTp?.price || tp1Price);
  let detectedHighestTimestamp = highestSignalTp?.hitTimestamp || 0;

  let slBreachedBeforeTp1 = false;
  let slBreachIdx = -1;
  let slBreachAt: number | undefined;
  let slBreachPrice: number | undefined;

  if (candles.length > 0 && exactEntryFound) {
    const orderedTps = tpTargets
      .filter((t) => Number(t.price) > 0)
      .sort((a, b) => a.level - b.level);

    // Check strictly post-entry candles chronologically
    const searchStart = Math.min(candles.length - 1, postEntryStartIdx);
    for (let i = searchStart; i < candles.length; i++) {
      const c = candles[i];
      const hitSlHere = isLong ? c.low <= stopLoss : c.high >= stopLoss;
      const hitTp1Here = isLong ? c.high >= tp1Price : c.low <= tp1Price;

      if (!detectedTp1 && hitSlHere) {
        // Determine order if both SL & TP1 occurred on the very same candle
        let slFirst = !hitTp1Here;
        if (hitTp1Here) {
          const distOpenToSl = Math.abs(c.open - stopLoss);
          const distOpenToTp1 = Math.abs(tp1Price - c.open);
          const closedAgainst = isLong ? c.close < c.open : c.close > c.open;
          slFirst = distOpenToSl < distOpenToTp1 || closedAgainst;
        }
        if (slFirst) {
          slBreachedBeforeTp1 = true;
          slBreachIdx = i;
          slBreachAt = c.time;
          slBreachPrice = stopLoss;
          break;
        }
      }

      if (!detectedTp1 && hitTp1Here) {
        tp1Idx = i;
        detectedTp1 = true;
      }

      if (detectedTp1) {
        for (const tp of orderedTps) {
          const tpPx = Number(tp.price);
          const hitThisTp = isLong ? c.high >= tpPx : c.low <= tpPx;
          if (hitThisTp && tp.level >= detectedHighestLevel) {
            detectedHighestLevel = tp.level;
            detectedHighestPrice = tpPx;
            highestTpIdx = i;
            detectedHighestTimestamp = c.time;
          } else if (hitThisTp && tp.level === detectedHighestLevel && !detectedHighestTimestamp) {
            highestTpIdx = i;
            detectedHighestTimestamp = c.time;
          }
        }
      }
    }

    // Fallback: if TP1 hit timestamp was inside the exact entry candle before postEntryStartIdx opened
    if (!slBreachedBeforeTp1 && !detectedTp1 && tpTargets[0]?.hitTimestamp) {
      let closestIdx = tp1Idx;
      let minDiff = Infinity;
      for (let i = Math.max(0, entryIdx); i < candles.length; i++) {
        const diff = Math.abs(candles[i].time - tpTargets[0].hitTimestamp);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      tp1Idx = closestIdx;
      detectedTp1 = true;
      highestTpIdx = Math.max(tp1Idx, highestTpIdx);
    }

    if (highestTpIdx < tp1Idx) {
      highestTpIdx = tp1Idx;
    }
  } else if (candles.length > 0) {
    // Signal older than visible 500-candle window: align to end or nearest fallback safely
    tp1Idx = Math.min(candles.length - 1, Math.max(postEntryStartIdx, candles.length - 4));
    highestTpIdx = Math.min(candles.length - 1, Math.max(tp1Idx, candles.length - 2));
  }

  const resolvedOutcome: TpPostMortemReport['resolvedOutcome'] = slBreachedBeforeTp1
    ? 'SL_HIT_BEFORE_TP1'
    : 'TP_HIT';

  let endIdx = slBreachedBeforeTp1 && slBreachIdx >= 0 ? slBreachIdx : highestTpIdx;
  if (candles.length > entryIdx + 1 && endIdx <= entryIdx) {
    endIdx = Math.min(candles.length - 1, entryIdx + 1);
  }
  const tpCandle = candles[endIdx] || candles[tp1Idx];
  const entryCandle = candles[entryIdx];
  const tpHitAt = slBreachedBeforeTp1
    ? slBreachAt || Date.now()
    : detectedHighestTimestamp ||
      highestSignalTp?.hitTimestamp ||
      tpTargets[0]?.hitTimestamp ||
      (tpCandle ? tpCandle.time : Date.now());

  const highestTpPrice = slBreachedBeforeTp1
    ? slBreachPrice ?? stopLoss
    : Number.isFinite(detectedHighestPrice) && detectedHighestPrice > 0
    ? detectedHighestPrice
    : fallbackLivePrice || tp1Price;

  // Attempt Python FastAPI Quantitative & Pandas-TA Post-Mortem Engine first
  const pyReport = await fetchPythonQuantPostMortem({
    symbol,
    mode: 'TP',
    direction: signal.direction,
    timeframe,
    entryPrice,
    stopLoss,
    originalStopLoss: signal.originalStopLoss,
    tpTargets: tpTargets.map((t) => ({
      level: Number(t.level),
      price: Number(t.price),
      hit: Boolean(t.hit),
      hitTimestamp: t.hitTimestamp,
    })),
    tp1: tp1Price,
    entryTimestamp: createdAt,
    hitTimestamp: tpHitAt,
    hitPrice: highestTpPrice,
    leverage,
    candles,
    btcCandles: btcCandles.length >= 20 ? btcCandles : undefined,
    entryIndicatorSnapshot: signal.entryIndicatorSnapshot?.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      signal: s.signal,
      badge: s.badge,
      reading: s.reading,
    })),
  });

  if (pyReport) {
    if (pyReport.updatedWeights) {
      mergeExternalHybridWeights(pyReport.updatedWeights);
    }

    const pySlBreached = Boolean(pyReport.slBreachedBeforeTp1);

    const pyMap = new Map<string, PythonQuantAuditItem>();
    for (const item of pyReport.auditItems || []) {
      const mappedId = mapPythonIndicatorId(item.id);
      if (!ALLOWED_TP_AUDIT_IDS.has(mappedId)) continue;
      pyMap.set(mappedId, {
        ...item,
        id: mappedId,
        name: resolveCanonicalTpName(mappedId, item.name),
      });
    }

    const enabledIdSet = signal.enabledIndicatorIdsAtEntry?.length
      ? new Set(signal.enabledIndicatorIdsAtEntry)
      : null;

    const combinedAuditItems: WinningIndicatorAuditItem[] = [];
    const votesByIndicator: Record<string, IndicatorAuditVoteOutcome> = {};

    // Populate strictly from Python's 18 OHLCV/orderflow-computed verifiable indicators
    for (const [mappedId, pyItem] of pyMap.entries()) {
      const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, mappedId);
      const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(mappedId) : isCurrentlyEnabled;
      if (!isCurrentlyEnabled && !wasEnabledAtEntry) continue;

      const classification: WinningIndicatorAuditItem['classification'] =
        pyItem.classification === 'CONFIRMED' || pyItem.classification === 'OPPOSED'
          ? pyItem.classification
          : pyItem.classification === 'WARNED'
          ? 'OPPOSED'
          : pyItem.classification === 'MISLEADING'
          ? 'CONFIRMED'
          : 'NEUTRAL';

      const resolvedName = resolveCanonicalTpName(mappedId, pyItem.name);
      combinedAuditItems.push({
        id: mappedId,
        name: resolvedName,
        category: pyItem.category,
        classification,
        entrySignal: pyItem.entrySignal,
        entryBadge: pyItem.entryBadge,
        entryReading: pyItem.entryReading,
        tpSignal: pyItem.hitSignal,
        tpBadge: pyItem.hitBadge,
        tpReading: pyItem.hitReading,
        auditVerdict: pyItem.auditVerdict,
        auditReason: pyItem.auditReason,
        breakdown: generateIndicatorAuditBreakdown({
          id: mappedId,
          name: resolvedName,
          category: pyItem.category,
          direction: signal.direction,
          outcome: pySlBreached ? 'SL' : 'TP',
          classification: pySlBreached
            ? classification === 'CONFIRMED'
              ? 'MISLEADING'
              : classification === 'OPPOSED'
              ? 'WARNED'
              : 'NEUTRAL'
            : classification,
          entrySignal: pyItem.entrySignal,
          entryBadge: pyItem.entryBadge,
          entryReading: pyItem.entryReading,
          exitSignal: pyItem.hitSignal,
          exitBadge: pyItem.hitBadge,
          exitReading: pyItem.hitReading,
          entryAtrPct: pyReport.entryAtrPct,
          exitAtrPct: pyReport.hitAtrPct,
          atrExpansionRatio: pyReport.atrExpansionRatio,
          btcMovePct: pyReport.btcMovePct,
          mfePct: pyReport.mfePct,
          maePct: pyReport.maePct,
          candlesToExit: pyReport.candlesToHit,
          highestTpLevel: pyReport.highestTpLevel,
        }),
        reliabilityPct: pyItem.reliabilityPct,
        historicalAccuracyPct: pyItem.historicalAccuracyPct,
        currentRegimeFitPct: pyItem.currentRegimeFitPct,
        hybridWeightScorePct: pyItem.hybridWeightScorePct,
        falseVetoRatePct: pyItem.falseVetoRatePct,
        needsCalibration: pyItem.needsCalibration,
        wins: pyItem.wins,
        losses: pyItem.losses,
        falseVetoes: pyItem.falseVetoes,
        correctVetoes: pyItem.correctVetoes,
      });

      if (pySlBreached) {
        votesByIndicator[mappedId] =
          classification === 'CONFIRMED' ? 'LOSS' : classification === 'OPPOSED' ? 'CORRECT_VETO' : 'NEUTRAL';
      } else {
        votesByIndicator[mappedId] =
          classification === 'CONFIRMED' ? 'WIN' : classification === 'OPPOSED' ? 'FALSE_VETO' : 'NEUTRAL';
      }
    }

    if (combinedAuditItems.length > 0) {
      recordTradeIndicatorsReliability({
        signalId: signal.id,
        outcome: pySlBreached ? 'SL' : 'TP',
        votesByIndicator,
      });
    }

    const confirmedIndicators = combinedAuditItems.filter((a) => a.classification === 'CONFIRMED');
    const opposedIndicators = combinedAuditItems.filter((a) => a.classification === 'OPPOSED');
    const neutralIndicators = combinedAuditItems.filter((a) => a.classification === 'NEUTRAL');
    const needsCalibrationCount = combinedAuditItems.filter((a) => a.needsCalibration).length;

    const pyDrivers: TpSuccessDriver[] = [];
    if (pySlBreached) {
      pyDrivers.push({
        id: 'sl_breached_before_tp1',
        title: 'Structural SL Breached Before TP1 Hit',
        impact: 'HIGH',
        metricLabel: `SL $${formatSignalPrice(pyReport.stopLoss)} (-${pyReport.riskDistancePct.toFixed(2)}%)`,
        explanation: `Python chronological audit verified Structural SL ($${formatSignalPrice(pyReport.stopLoss)}) breached at ${formatCompactTime(pyReport.hitCandleTime)} prior to TP1 ($${formatSignalPrice(pyReport.tp1Price)}). Outcome corrected to SL HIT.`,
      });
    } else {
      if ((pyReport.highestTpLevel || 1) >= 2) {
        pyDrivers.push({
          id: 'runner_extension',
          title: `Multi-Tier Runner Extension (TP${pyReport.highestTpLevel})`,
          impact: 'HIGH',
          metricLabel: `TP${pyReport.highestTpLevel} · +${pyReport.netLeveragedRoiPct.toFixed(1)}% Net ROI`,
          explanation: `Cleared TP1 and extended to TP${pyReport.highestTpLevel} ($${formatSignalPrice(pyReport.hitPrice)}) achieving ${pyReport.achievedRr.toFixed(2)}R (${pyReport.edgeRatio.toFixed(2)}x Edge Ratio).`,
        });
      }
      if (pyReport.velocityClass === 'FAST_IMPULSE' || pyReport.candlesToHit <= 5) {
        pyDrivers.push({
          id: 'fast_momentum_expansion',
          title: pyReport.velocityClass === 'FAST_IMPULSE' ? 'Fast Impulse Velocity Expansion' : 'Immediate Impulse Expansion',
          impact: 'HIGH',
          metricLabel: `${pyReport.impulseVelocity.toFixed(2)}v · ${pyReport.candlesToHit} bar${pyReport.candlesToHit === 1 ? '' : 's'}`,
          explanation: `Qualified as ${pyReport.velocityLabel} (${pyReport.impulseVelocity.toFixed(2)} velocity) with +${pyReport.mfePct.toFixed(2)}% MFE and -${pyReport.maePct.toFixed(2)}% MAE.`,
        });
      }
      if (pyDrivers.length === 0) {
        pyDrivers.push({
          id: 'python_quant_verified',
          title: 'Python Quant & Multi-Indicator Target Hit',
          impact: 'HIGH',
          metricLabel: `+${pyReport.actualChangePct.toFixed(2)}% · ${pyReport.achievedRr.toFixed(2)}R`,
          explanation: `${confirmedIndicators.length}/${Math.max(1, combinedAuditItems.length)} verifiable Pandas-TA & orderflow indicators confirmed ${signal.direction} into TP${pyReport.highestTpLevel}.`,
        });
      }
    }

    const pyPath: TpPricePathPoint[] = (pyReport.pricePath || []).map((p) => ({
      index: p.index,
      time: p.time,
      timeLabel: formatCompactTime(p.time),
      open: p.open,
      high: p.high,
      low: p.low,
      close: p.close,
      isEntry: p.isEntry,
      isTp1Hit: p.isTp1Hit,
      isHighestTpHit: p.isHighestTpHit,
      isSlBreach: p.isSlBreach,
    }));

    const pyHitCandleData = pyPath.find((p) => p.isHighestTpHit || p.isSlBreach);
    const pyBodyRatio = pyHitCandleData
      ? Math.min(1, Math.max(0, Math.abs(pyHitCandleData.close - pyHitCandleData.open) / Math.max(pyHitCandleData.high - pyHitCandleData.low, 1e-9)))
      : 0.5;
    const pyClosedBeyond = pyHitCandleData
      ? isLong
        ? pyHitCandleData.close >= pyReport.tp1Price
        : pyHitCandleData.close <= pyReport.tp1Price
      : !pySlBreached;

    return {
      signalId: signal.id,
      symbol,
      pairLabel,
      direction: signal.direction,
      timeframe,
      leverage,
      entryPrice: pyReport.entryPrice,
      stopLoss: pyReport.stopLoss,
      tp1Price: pyReport.tp1Price,
      highestTpLevel: pyReport.highestTpLevel,
      highestTpPrice: pyReport.hitPrice,
      createdAt,
      tpHitAt: pyReport.hitCandleTime || tpHitAt,
      durationMs: Math.max(0, (pyReport.hitCandleTime || tpHitAt) - createdAt),
      candlesToTp: pyReport.candlesToHit,
      mfePct: pyReport.mfePct,
      maePct: pyReport.maePct,
      actualGainPct: pyReport.actualChangePct,
      leveragedGainRoiPct: pyReport.leveragedRoiPct,
      estimatedFeeSlippageSpotPct: 0.1,
      netGainPct: pyReport.netGainPct,
      netLeveragedRoiPct: pyReport.netLeveragedRoiPct,
      riskDistancePct: pyReport.riskDistancePct,
      achievedRr: pyReport.achievedRr,
      impulseVelocity: pyReport.impulseVelocity,
      velocityClass: pyReport.velocityClass,
      velocityLabel: pyReport.velocityLabel,
      edgeRatio: pyReport.edgeRatio,
      slBreachedBeforeTp1: pySlBreached,
      slBreachAt: pySlBreached ? pyReport.hitCandleTime : undefined,
      slBreachPrice: pySlBreached ? pyReport.hitPrice : undefined,
      resolvedOutcome: pySlBreached ? 'SL_HIT_BEFORE_TP1' : 'TP_HIT',
      needsCalibrationCount,
      entryAtrPct: pyReport.entryAtrPct,
      tpAtrPct: pyReport.hitAtrPct,
      atrExpansionRatio: pyReport.atrExpansionRatio,
      btcMovePct: pyReport.btcMovePct,
      breakoutCandleBodyRatio: pyBodyRatio,
      closedBeyondTp: pyClosedBeyond,
      primaryWinTitle: pyDrivers[0].title,
      primaryWinSummary: pySlBreached
        ? `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) breached Structural SL ($${formatSignalPrice(pyReport.stopLoss)}) prior to TP1. Reclassified to SL HIT.`
        : `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) hit TP${pyReport.highestTpLevel} at $${formatSignalPrice(pyReport.hitPrice)} (+${pyReport.actualChangePct.toFixed(2)}% / +${pyReport.netLeveragedRoiPct.toFixed(1)}% Net ROI at ${leverage}x) with -${pyReport.maePct.toFixed(2)}% MAE and ${pyReport.achievedRr.toFixed(2)}R.`,
      successDrivers: pyDrivers,
      confirmedIndicators,
      opposedIndicators,
      neutralIndicators,
      allActiveIndicators: combinedAuditItems,
      activeIndicatorCount: combinedAuditItems.length,
      reconstructionMode: 'PYTHON_PANDAS_ML',
      quantEngineLabel: 'Python FastAPI · Pandas-TA 18-Indicator Engine',
      dataNote: `Python Pandas-TA sliced independently at Entry (${formatCompactTime(pyReport.entryCandleTime)}) vs Exit (${formatCompactTime(pyReport.hitCandleTime)}).`,
      pricePath: pyPath,
    };
  }

  // 3. Measure Price Path strictly AFTER Entry timestamp (MFE, MAE, Edge Ratio, R-Multiple, Net ROI)
  const windowStart = Math.min(postEntryStartIdx, endIdx);
  const windowEnd = Math.max(postEntryStartIdx, endIdx);

  // Measure MAE strictly across [postEntryStartIdx .. tp1Idx] (or up to slBreachIdx if SL breached first)
  // because once TP1 hits, Break-Even stops out before initial SL can ever be touched!
  const maeEndIdx = slBreachedBeforeTp1 ? windowEnd : Math.max(windowStart, Math.min(tp1Idx, windowEnd));
  const maeWindow = candles.slice(windowStart, maeEndIdx + 1);
  const mfeWindow = candles.slice(windowStart, windowEnd + 1);

  let highestForMfe = entryPrice;
  let lowestForMfe = entryPrice;
  for (const c of mfeWindow) {
    if (c.high > highestForMfe) highestForMfe = c.high;
    if (c.low < lowestForMfe) lowestForMfe = c.low;
  }

  let highestForMae = entryPrice;
  let lowestForMae = entryPrice;
  for (const c of maeWindow) {
    if (c.high > highestForMae) highestForMae = c.high;
    if (c.low < lowestForMae) lowestForMae = c.low;
  }

  const slRiskDistanceAbs = Math.max(Math.abs(entryPrice - stopLoss), entryPrice * 0.001);
  const riskDistancePct = (slRiskDistanceAbs / Math.max(entryPrice, 1e-9)) * 100;

  const actualGainPct = isLong
    ? ((highestTpPrice - entryPrice) / Math.max(entryPrice, 1e-9)) * 100
    : ((entryPrice - highestTpPrice) / Math.max(entryPrice, 1e-9)) * 100;

  // Guarantee MFE % >= TP_Gain% for all valid TP hits
  const rawMfePct = isLong
    ? Math.max(0, ((highestForMfe - entryPrice) / Math.max(entryPrice, 1e-9)) * 100)
    : Math.max(0, ((entryPrice - lowestForMfe) / Math.max(entryPrice, 1e-9)) * 100);
  const mfePct = slBreachedBeforeTp1
    ? rawMfePct
    : Math.max(rawMfePct, Math.max(0, actualGainPct));

  // Strict post-entry MAE; if TP1 hit without pre-TP SL breach, MAE cannot exceed Structural SL%
  const rawMaePct = isLong
    ? Math.max(0, ((entryPrice - lowestForMae) / Math.max(entryPrice, 1e-9)) * 100)
    : Math.max(0, ((highestForMae - entryPrice) / Math.max(entryPrice, 1e-9)) * 100);
  const maePct = slBreachedBeforeTp1
    ? Math.max(rawMaePct, riskDistancePct)
    : Math.min(rawMaePct, Math.max(0, riskDistancePct * 0.99));

  const leveragedGainRoiPct = actualGainPct * leverage;
  const estimatedFeeSlippageSpotPct = 0.1;
  const netGainPct = actualGainPct - estimatedFeeSlippageSpotPct;
  const netLeveragedRoiPct = leveragedGainRoiPct - estimatedFeeSlippageSpotPct * leverage;

  // True Risk-Multiple formula: (Hit_Price - Entry_Price) / Math.abs(Entry_Price - SL_Price) (symmetric sign for SHORT)
  const hitDiff = isLong ? highestTpPrice - entryPrice : entryPrice - highestTpPrice;
  const achievedRr = hitDiff / slRiskDistanceAbs;

  const edgeRatio = maePct > 0.01 ? mfePct / maePct : mfePct > 0 ? mfePct / 0.05 : 1;

  let breakoutCandleBodyRatio = 0;
  let closedBeyondTp = false;
  if (tpCandle) {
    const range = Math.max(tpCandle.high - tpCandle.low, 1e-9);
    const body = Math.abs(tpCandle.close - tpCandle.open);
    breakoutCandleBodyRatio = Math.min(1, Math.max(0, body / range));
    closedBeyondTp = isLong ? tpCandle.close >= tp1Price : tpCandle.close <= tp1Price;
  }

  // 4. Evaluate All Indicators at ENTRY and at TP HIT (or Breach)
  const entrySlice = candles.slice(0, Math.max(1, entryIdx + 1));
  const tpSlice = candles.slice(0, Math.max(1, endIdx + 1));

  const btcEntrySlice =
    btcCandles.length > 0
      ? btcCandles.filter((b) => !entryCandle || b.time <= entryCandle.time)
      : undefined;
  const btcTpSlice =
    btcCandles.length > 0
      ? btcCandles.filter((b) => !tpCandle || b.time <= tpCandle.time)
      : undefined;

  const entryEval =
    entrySlice.length >= 35
      ? evaluateSliceAllIndicators({
          symbol,
          timeframe,
          candles: entrySlice,
          btcSlice: btcEntrySlice,
        })
      : null;

  const tpEval =
    tpSlice.length >= 35
      ? evaluateSliceAllIndicators({
          symbol,
          timeframe,
          candles: tpSlice,
          btcSlice: btcTpSlice,
        })
      : null;

  const entryAtrPct = entryEval?.report.atrPct ?? 0;
  const tpAtrPct = tpEval?.report.atrPct ?? entryAtrPct;
  const atrExpansionRatio = entryAtrPct > 0 ? tpAtrPct / entryAtrPct : 1;

  const candlesToTp = Math.max(1, windowEnd - windowStart + 1);
  const durationMs = Math.max(0, tpHitAt - createdAt);

  // Hybrid Impulse Velocity = Spot_Gain% / (Candles_to_TP * ATR%)
  const effectiveAtrPct = Math.max(0.1, entryAtrPct || tpAtrPct || 0.8);
  const impulseVelocity = Math.max(0, actualGainPct) / (candlesToTp * effectiveAtrPct);
  const velocityClass: 'FAST_IMPULSE' | 'SLOW_GRIND' =
    impulseVelocity >= 0.45 ? 'FAST_IMPULSE' : 'SLOW_GRIND';
  const velocityLabel: 'Fast Impulse' | 'Slow Grind' =
    velocityClass === 'FAST_IMPULSE' ? 'Fast Impulse' : 'Slow Grind';

  // BTC tailwind move during [entryTime .. tpTime]
  let btcMovePct: number | null = null;
  if (symbol !== 'BTCUSDT' && btcCandles.length > 10 && entryCandle && tpCandle) {
    const bStart =
      btcCandles.find((b) => b.time >= entryCandle.time) ||
      btcCandles[Math.max(0, btcCandles.length - 10)];
    const bEnd =
      [...btcCandles].reverse().find((b) => b.time <= tpCandle.time) ||
      btcCandles[btcCandles.length - 1];
    if (bStart && bEnd && bStart.close > 0) {
      btcMovePct = ((bEnd.close - bStart.close) / bStart.close) * 100;
    }
  }

  // 5. Cross-Reference Strictly the 18 Verifiable Core Indicators (Entry Slice vs Exit Slice)
  const tpItemsList = (tpEval?.items || entryEval?.items || []).map((it) => {
    const mapped = mapPythonIndicatorId(it.id);
    return { ...it, id: mapped, name: resolveCanonicalTpName(mapped, it.name) };
  });
  const entryReplayMap = new Map(
    (entryEval?.items || []).map((item) => {
      const mapped = mapPythonIndicatorId(item.id);
      return [mapped, { ...item, id: mapped, name: resolveCanonicalTpName(mapped, item.name) }];
    })
  );

  const enabledIdSet = signal.enabledIndicatorIdsAtEntry?.length
    ? new Set(signal.enabledIndicatorIdsAtEntry)
    : null;

  const baseAuditItems: ReturnType<typeof classifyAndExplainWinningIndicator>[] = [];
  const votesByIndicator: Record<string, IndicatorAuditVoteOutcome> = {};

  for (const tpItem of tpItemsList) {
    if (!ALLOWED_TP_AUDIT_IDS.has(tpItem.id)) continue;
    const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, tpItem.id);
    const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(tpItem.id) : isCurrentlyEnabled;
    if (!isCurrentlyEnabled && !wasEnabledAtEntry) continue;

    const entryItem = entryReplayMap.get(tpItem.id) || tpItem;

    const classified = classifyAndExplainWinningIndicator({
      direction: signal.direction,
      entryItem,
      tpItem,
      highestTpLevel: detectedHighestLevel,
      slBreachedBeforeTp1,
      context: {
        entryAtrPct,
        exitAtrPct: tpAtrPct,
        atrExpansionRatio,
        btcMovePct,
        mfePct,
        maePct,
        candlesToExit: candlesToTp,
        entryRsiVal: entryEval?.report.rsi14,
        entryAdxVal: entryEval?.report.adx14,
        entryVolRatio: entryEval?.report.volumeRatio,
      },
    });
    baseAuditItems.push(classified);

    if (slBreachedBeforeTp1) {
      if (classified.classification === 'CONFIRMED') votesByIndicator[classified.id] = 'LOSS';
      else if (classified.classification === 'OPPOSED') votesByIndicator[classified.id] = 'CORRECT_VETO';
      else votesByIndicator[classified.id] = 'NEUTRAL';
    } else {
      if (classified.classification === 'CONFIRMED') votesByIndicator[classified.id] = 'WIN';
      else if (classified.classification === 'OPPOSED') votesByIndicator[classified.id] = 'FALSE_VETO';
      else votesByIndicator[classified.id] = 'NEUTRAL';
    }
  }

  // Persist historical win/loss/false-veto counts idempotently per signalId
  if (baseAuditItems.length > 0) {
    recordTradeIndicatorsReliability({
      signalId: signal.id,
      outcome: slBreachedBeforeTp1 ? 'SL' : 'TP',
      votesByIndicator,
    });
  }

  const updatedReliabilityState = loadHybridReliabilityState();
  const regimeContext: RegimeFitContext = {
    adx14: entryEval?.report.adx14 ?? tpEval?.report.adx14 ?? null,
    atrPct: entryAtrPct || tpAtrPct || null,
    choppiness14: entryEval?.proIndicators.choppiness14 ?? tpEval?.proIndicators.choppiness14 ?? null,
    ker14: entryEval?.proIndicators.ker14 ?? tpEval?.proIndicators.ker14 ?? null,
    volumeRatio: entryEval?.report.volumeRatio ?? tpEval?.report.volumeRatio ?? null,
  };

  const activeAuditItems: WinningIndicatorAuditItem[] = baseAuditItems.map((item) => {
    const metrics = getIndicatorHybridMetrics({
      indicatorId: item.id,
      category: item.category,
      regimeContext,
      stateOverride: updatedReliabilityState,
    });
    return {
      ...item,
      reliabilityPct: metrics.reliabilityPct,
      historicalAccuracyPct: metrics.historicalAccuracyPct,
      currentRegimeFitPct: metrics.currentRegimeFitPct,
      hybridWeightScorePct: metrics.hybridWeightScorePct,
      falseVetoRatePct: metrics.falseVetoRatePct,
      needsCalibration: metrics.needsCalibration,
      wins: metrics.wins,
      losses: metrics.losses,
      falseVetoes: metrics.falseVetoes,
      correctVetoes: metrics.correctVetoes,
    };
  });

  const confirmedIndicators = activeAuditItems.filter(
    (a) => a.classification === 'CONFIRMED'
  );
  const opposedIndicators = activeAuditItems.filter(
    (a) => a.classification === 'OPPOSED'
  );
  const neutralIndicators = activeAuditItems.filter(
    (a) => a.classification === 'NEUTRAL'
  );
  const needsCalibrationCount = activeAuditItems.filter((a) => a.needsCalibration).length;

  // 6. Diagnose "Why the Signal Won" (or SL Breach Correction Notice)
  const successDrivers: TpSuccessDriver[] = [];

  if (slBreachedBeforeTp1) {
    successDrivers.push({
      id: 'sl_breached_before_tp1',
      title: 'Structural SL Breached Before TP1 Hit',
      impact: 'HIGH',
      metricLabel: `SL $${formatSignalPrice(stopLoss)} (-${riskDistancePct.toFixed(2)}%)`,
      explanation: `Chronological candle check detected price breaching Structural SL ($${formatSignalPrice(stopLoss)}) at ${formatCompactTime(slBreachAt || tpHitAt)} before reaching TP1 ($${formatSignalPrice(tp1Price)}). Outcome corrected to SL HIT.`,
    });
  } else {
    if (detectedHighestLevel >= 2) {
      successDrivers.push({
        id: 'runner_extension',
        title: `Multi-Tier Runner Extension (TP${detectedHighestLevel})`,
        impact: 'HIGH',
        metricLabel: `TP${detectedHighestLevel} · +${netLeveragedRoiPct.toFixed(1)}% Net ROI`,
        explanation: `Price cleared TP1 ($${formatSignalPrice(tp1Price)}) and continued running cleanly to TP${detectedHighestLevel} ($${formatSignalPrice(highestTpPrice)}), achieving ${achievedRr.toFixed(2)}R (${edgeRatio.toFixed(2)}x Edge Ratio).`,
      });
    }

    if (velocityClass === 'FAST_IMPULSE' || candlesToTp <= 5) {
      successDrivers.push({
        id: 'fast_momentum_expansion',
        title:
          velocityClass === 'FAST_IMPULSE'
            ? 'Fast Impulse Velocity Expansion'
            : 'Immediate Impulse Expansion After Entry',
        impact: 'HIGH',
        metricLabel: `${impulseVelocity.toFixed(2)}v · ${candlesToTp} bar${candlesToTp === 1 ? '' : 's'}`,
        explanation: `Setup qualified as ${velocityLabel} (${impulseVelocity.toFixed(2)} velocity = +${actualGainPct.toFixed(2)}% / (${candlesToTp} bars × ${effectiveAtrPct.toFixed(2)}% ATR)) with +${mfePct.toFixed(2)}% MFE.`,
      });
    }

    if (maePct <= Math.max(0.35, riskDistancePct * 0.3)) {
      successDrivers.push({
        id: 'precision_low_drawdown',
        title: 'Sniper Precision Entry (Minimal Drawdown)',
        impact: 'HIGH',
        metricLabel: `-${maePct.toFixed(2)}% MAE · ${edgeRatio.toFixed(1)}x Edge`,
        explanation: `Post-entry drawdown was only -${maePct.toFixed(2)}% against a ${riskDistancePct.toFixed(2)}% structural SL before accelerating into profit.`,
      });
    }

    if (breakoutCandleBodyRatio >= 0.52 && closedBeyondTp) {
      successDrivers.push({
        id: 'strong_candle_close',
        title: 'High-Conviction Candle Body Follow-Through',
        impact: 'MEDIUM',
        metricLabel: `${(breakoutCandleBodyRatio * 100).toFixed(0)}% Body`,
        explanation: `Target candle closed beyond TP1 ($${formatSignalPrice(tp1Price)}) with a ${(breakoutCandleBodyRatio * 100).toFixed(0)}% directional body showing genuine institutional conviction.`,
      });
    }

    if (
      btcMovePct !== null &&
      ((isLong && btcMovePct >= 0.35) || (!isLong && btcMovePct <= -0.35))
    ) {
      successDrivers.push({
        id: 'btc_tailwind',
        title: 'BTC Macro Correlation Tailwind',
        impact: Math.abs(btcMovePct) >= 0.8 ? 'HIGH' : 'MEDIUM',
        metricLabel: `BTC ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}%`,
        explanation: `BTC moved ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}% in favor of ${signal.direction}, reinforcing momentum across ${pairLabel}.`,
      });
    }

    if (confirmedIndicators.length >= 3) {
      successDrivers.push({
        id: 'multi_indicator_confluence',
        title: 'Strong Multi-Indicator Alignment',
        impact: confirmedIndicators.length >= 6 ? 'HIGH' : 'MEDIUM',
        metricLabel: `${confirmedIndicators.length}/${Math.max(1, activeAuditItems.length)} Aligned`,
        explanation: `${confirmedIndicators.length} active indicators (${confirmedIndicators
          .slice(0, 3)
          .map((c) => c.name.split(' (')[0])
          .join(', ')}) aligned cleanly in ${signal.direction} direction at Entry.`,
      });
    }

    if (successDrivers.length === 0) {
      successDrivers.push({
        id: 'structural_target_hit',
        title: 'Clean Structural Target Fulfillment',
        impact: 'SUPPORTIVE',
        metricLabel: `+${actualGainPct.toFixed(2)}% TP${detectedHighestLevel}`,
        explanation: `Price respected structural support/resistance and reached TP${detectedHighestLevel} ($${formatSignalPrice(highestTpPrice)}) over ${candlesToTp} ${timeframe} bars (${velocityLabel}).`,
      });
    }
  }

  const topDriver = successDrivers[0];
  const primaryWinTitle = topDriver.title;
  const primaryWinSummary = slBreachedBeforeTp1
    ? `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) breached Structural SL ($${formatSignalPrice(stopLoss)}) prior to TP1 after Entry ($${formatSignalPrice(entryPrice)}). Reclassified from TP1 Hit to SL HIT.`
    : `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) hit TP${detectedHighestLevel} at $${formatSignalPrice(highestTpPrice)} (+${actualGainPct.toFixed(2)}% spot / +${netLeveragedRoiPct.toFixed(1)}% Net ROI at ${leverage}x) with -${maePct.toFixed(2)}% max post-entry drawdown and ${achievedRr.toFixed(2)}R. ${topDriver.explanation}`;

  // 7. Build Price Path for Trajectory SVG
  const pathStart = Math.max(0, entryIdx - 3);
  const pathEnd = Math.min(candles.length - 1, Math.max(entryIdx, windowEnd) + 2);
  const pricePath: TpPricePathPoint[] = candles.slice(pathStart, pathEnd + 1).map((c, offset) => {
    const absIdx = pathStart + offset;
    return {
      index: absIdx,
      time: c.time,
      timeLabel: formatCompactTime(c.time),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      isEntry: absIdx === entryIdx,
      isTp1Hit: !slBreachedBeforeTp1 && absIdx === tp1Idx,
      isHighestTpHit: !slBreachedBeforeTp1 && absIdx === highestTpIdx,
      isSlBreach: slBreachedBeforeTp1 && absIdx === slBreachIdx,
    };
  });

  const dataNote =
    reconstructionMode === 'STORED_SNAPSHOT'
      ? `Entry values loaded from exact generation snapshot · Post-entry scan verified on ${candles.length} ${timeframe} candles.`
      : reconstructionMode === 'EXACT_CANDLE_REPLAY'
      ? `Replayed exact historical ${timeframe} candles post-Entry (${formatCompactTime(entryCandle?.time || createdAt)}) vs. Exit (${formatCompactTime(tpCandle?.time || tpHitAt)}).`
      : `Signal predates the latest ${candles.length}-bar ${timeframe} window — analyzed against nearest available ${timeframe} structure & live state.`;

  return {
    signalId: signal.id,
    symbol,
    pairLabel,
    direction: signal.direction,
    timeframe,
    leverage,
    entryPrice,
    stopLoss,
    tp1Price,
    highestTpLevel: detectedHighestLevel,
    highestTpPrice,
    createdAt,
    tpHitAt,
    durationMs,
    candlesToTp,
    mfePct,
    maePct,
    actualGainPct,
    leveragedGainRoiPct,
    estimatedFeeSlippageSpotPct,
    netGainPct,
    netLeveragedRoiPct,
    riskDistancePct,
    achievedRr,
    impulseVelocity,
    velocityClass,
    velocityLabel,
    edgeRatio,
    slBreachedBeforeTp1,
    slBreachAt,
    slBreachPrice,
    resolvedOutcome,
    needsCalibrationCount,
    entryAtrPct,
    tpAtrPct,
    atrExpansionRatio,
    btcMovePct,
    breakoutCandleBodyRatio,
    closedBeyondTp,
    primaryWinTitle,
    primaryWinSummary,
    successDrivers,
    confirmedIndicators,
    opposedIndicators,
    neutralIndicators,
    allActiveIndicators: activeAuditItems,
    activeIndicatorCount: activeAuditItems.length,
    reconstructionMode,
    dataNote,
    pricePath,
  };
}

const APPLIED_TP_LEARNING_KEY = 'asraful_tp_postmortem_learned_ids_v1';

/**
 * Automatically reinforces indicator vote weights once per winning signal using Hybrid Weight Score:
 * - Boosts voting weight (+0.15x, max 5.0x) for confirmed indicators on verified TP hits.
 * - Trims weight (-0.15x, min 0.5x) for false-veto indicators (especially Needs Calibration >40%).
 */
export function applyTpPostMortemSelfLearningWeights(report: TpPostMortemReport): void {
  if (report.slBreachedBeforeTp1) return;
  try {
    const rawSeen = localStorage.getItem(APPLIED_TP_LEARNING_KEY);
    const seenIds: string[] = rawSeen ? JSON.parse(rawSeen) : [];
    if (Array.isArray(seenIds) && seenIds.includes(report.signalId)) {
      return;
    }

    const allConfigs = loadAllIndicatorConfigs();
    let updatedCount = 0;

    for (const item of report.confirmedIndicators) {
      if (!item.id) continue;
      const existing = allConfigs[item.id] || { params: {}, voteWeight: 1, updatedAt: 0 };
      const currentWeight =
        typeof existing.voteWeight === 'number' && Number.isFinite(existing.voteWeight)
          ? existing.voteWeight
          : 1.0;
      const boost = item.hybridWeightScorePct >= 72 ? 0.2 : 0.12;
      const nextWeight = Math.min(5.0, Number((currentWeight + boost).toFixed(2)));
      if (nextWeight !== currentWeight) {
        allConfigs[item.id] = {
          ...existing,
          voteWeight: nextWeight,
          updatedAt: Date.now(),
        };
        updatedCount++;
      }
    }

    for (const item of report.opposedIndicators) {
      if (!item.id) continue;
      const existing = allConfigs[item.id] || { params: {}, voteWeight: 1, updatedAt: 0 };
      const currentWeight =
        typeof existing.voteWeight === 'number' && Number.isFinite(existing.voteWeight)
          ? existing.voteWeight
          : 1.0;
      const penalty = item.needsCalibration ? 0.2 : 0.1;
      const nextWeight = Math.max(0.5, Number((currentWeight - penalty).toFixed(2)));
      if (nextWeight !== currentWeight) {
        allConfigs[item.id] = {
          ...existing,
          voteWeight: nextWeight,
          updatedAt: Date.now(),
        };
        updatedCount++;
      }
    }

    if (updatedCount > 0) {
      localStorage.setItem('asraful_indicator_params_v1', JSON.stringify(allConfigs));
    }
    const nextSeen = [...(Array.isArray(seenIds) ? seenIds : []).slice(-199), report.signalId];
    localStorage.setItem(APPLIED_TP_LEARNING_KEY, JSON.stringify(nextSeen));
  } catch {
    // ignore storage errors
  }
}
