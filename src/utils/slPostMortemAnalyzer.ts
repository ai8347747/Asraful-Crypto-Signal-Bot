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

const CORE_INDICATOR_DISPLAY_NAMES: Record<string, string> = {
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

function mapSlPythonId(rawId: string): string {
  return rawId === 'ai_mtf_ensemble' ? 'mtf_ensemble' : rawId;
}

function resolveCanonicalName(id: string, fallbackName?: string): string {
  return CORE_INDICATOR_DISPLAY_NAMES[id] || fallbackName || id;
}

export interface SlPricePathPoint {
  index: number;
  time: number;
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  isEntry: boolean;
  isSlBreach: boolean;
}

export interface SlFailureDriver {
  id: string;
  title: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  metricLabel: string;
  explanation: string;
}

export interface FaultyIndicatorAuditItem {
  id: string;
  name: string;
  category: string;
  classification: 'MISLEADING' | 'WARNED' | 'NEUTRAL';
  entrySignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  entryBadge: string;
  entryReading: string;
  slSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  slBadge: string;
  slReading: string;
  auditVerdict: string;
  auditReason: string;
  breakdown: IndicatorAuditBreakdown;
}

export interface SlPostMortemReport {
  signalId: string;
  symbol: string;
  pairLabel: string;
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  leverage: number;
  entryPrice: number;
  stopLoss: number;
  slHitPrice: number;
  createdAt: number;
  slHitAt: number;
  durationMs: number;
  candlesToSl: number;
  mfePct: number;
  maePct: number;
  actualLossPct: number;
  leveragedLossRoiPct: number;
  riskDistancePct: number;
  entryAtrPct: number;
  slAtrPct: number;
  atrExpansionRatio: number;
  btcMovePct: number | null;
  breachCandleWickRatio: number;
  closedBeyondSl: boolean;
  primaryFailureTitle: string;
  primaryFailureSummary: string;
  failureDrivers: SlFailureDriver[];
  misleadingIndicators: FaultyIndicatorAuditItem[];
  warnedIndicators: FaultyIndicatorAuditItem[];
  neutralIndicators: FaultyIndicatorAuditItem[];
  allActiveIndicators: FaultyIndicatorAuditItem[];
  activeIndicatorCount: number;
  reconstructionMode: 'PYTHON_PANDAS_ML' | 'STORED_SNAPSHOT' | 'EXACT_CANDLE_REPLAY' | 'NEAREST_LOOKBACK';
  quantEngineLabel?: string;
  dataNote: string;
  pricePath: SlPricePathPoint[];
}

function formatCompactTime(ts: number): string {
  try {
    return formatDhakaTimestamp(ts).shortTimeStr;
  } catch {
    return new Date(ts).toLocaleTimeString();
  }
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
  });

  return { items, report, proIndicators };
}

function classifyAndExplainIndicator(params: {
  direction: 'LONG' | 'SHORT';
  entryItem: EvaluatedIndicatorItem;
  slItem: EvaluatedIndicatorItem;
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
}): FaultyIndicatorAuditItem {
  const { direction, entryItem, slItem, context } = params;
  const favorableSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const opposingSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BEARISH' : 'BULLISH';

  const id = slItem.id || entryItem.id;
  const resolvedName = resolveCanonicalName(id, slItem.name || entryItem.name);
  const flipped = entryItem.signal !== slItem.signal;

  if (entryItem.signal === favorableSignal) {
    let verdict = 'Lagged Fast SL Reversal';
    let reason = '';

    if (slItem.signal === 'NEUTRAL') {
      verdict = 'Confirmed -> Weakened to Neutral';
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry, weakened to NEUTRAL by SL Hit (${slItem.badge}).`;
    } else if (slItem.signal === opposingSignal || slItem.signal === 'BLOCKED') {
      verdict = 'Confirmed -> Reversed at SL';
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry, flipped to ${slItem.signal} (${slItem.badge}) at SL Hit.`;
    } else if (id === 'ema_ribbon' || id === 'supertrend' || id === 'ichimoku') {
      verdict = flipped ? 'Trend Lag -> Reversed' : 'Lagged Fast Reversal';
      reason = flipped
        ? `Signaled ${entryItem.badge} at Entry, then flipped to ${slItem.badge} at SL Hit.`
        : `Moving average structure (${entryItem.badge}) lagged behind sudden counter-move and stayed ${slItem.badge} through SL.`;
    } else if (id === 'rsi_14' || id === 'macd_12_26_9') {
      verdict = 'Lagged Fast SL Reversal';
      reason = `Oscillator confirmed ${direction} (${entryItem.badge}) at Entry and stayed ${slItem.signal} (${slItem.badge}) through SL Hit.`;
    } else if (id === 'vwap_vol' || id === 'vpvr_profile' || id === 'cvd_obv' || id === 'volume_spike') {
      verdict = 'Volume / VWAP Lagged Reversal';
      reason = `Volume/VWAP thesis (${entryItem.badge}) stayed ${slItem.signal} (${slItem.badge}) as price swept SL.`;
    } else if (id === 'smc_zones') {
      verdict = 'Unmitigated Zone Swept';
      reason = `SMC Order Blocks/FVG read ${entryItem.badge} at Entry, remaining ${slItem.badge} through SL Hit.`;
    } else {
      verdict = 'Lagged Fast SL Reversal';
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry and lagged in ${slItem.signal} (${slItem.badge}) through SL Hit.`;
    }

    return {
      id,
      name: resolvedName,
      category: slItem.category || entryItem.category,
      classification: 'MISLEADING',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      slSignal: slItem.signal,
      slBadge: slItem.badge,
      slReading: slItem.reading,
      auditVerdict: verdict,
      auditReason: reason,
      breakdown: generateIndicatorAuditBreakdown({
        id,
        name: resolvedName,
        category: slItem.category || entryItem.category,
        direction,
        outcome: 'SL',
        classification: 'MISLEADING',
        entrySignal: entryItem.signal,
        entryBadge: entryItem.badge,
        entryReading: entryItem.reading,
        exitSignal: slItem.signal,
        exitBadge: slItem.badge,
        exitReading: slItem.reading,
        ...context,
      }),
    };
  }

  if (entryItem.signal === opposingSignal || entryItem.signal === 'BLOCKED') {
    const verdict =
      entryItem.signal === 'BLOCKED'
        ? 'Hard Risk Veto Triggered'
        : `Counter-${direction} Warning`;
    const reason =
      entryItem.signal === 'BLOCKED'
        ? `Flagged a BLOCKED risk condition (${entryItem.badge}) at Entry — warned not to take this trade; at SL it read ${slItem.badge}.`
        : `Already signaled ${entryItem.signal} (${entryItem.badge}) against the ${direction} setup at Entry; closed at ${slItem.badge} at SL Hit.`;

    return {
      id,
      name: resolvedName,
      category: slItem.category || entryItem.category,
      classification: 'WARNED',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      slSignal: slItem.signal,
      slBadge: slItem.badge,
      slReading: slItem.reading,
      auditVerdict: verdict,
      auditReason: reason,
      breakdown: generateIndicatorAuditBreakdown({
        id,
        name: resolvedName,
        category: slItem.category || entryItem.category,
        direction,
        outcome: 'SL',
        classification: 'WARNED',
        entrySignal: entryItem.signal,
        entryBadge: entryItem.badge,
        entryReading: entryItem.reading,
        exitSignal: slItem.signal,
        exitBadge: slItem.badge,
        exitReading: slItem.reading,
        ...context,
      }),
    };
  }

  // Neutral caution check for chop / weak ADX / squeeze
  const isNeutralCaution =
    (id === 'adx_filter' && /chop|low/i.test(`${entryItem.badge} ${entryItem.reading} ${entryItem.detail}`)) ||
    (id === 'choppiness_14' && !/trending/i.test(entryItem.reading)) ||
    id === 'ttm_squeeze' ||
    id === 'ker_14';

  if (isNeutralCaution) {
    return {
      id,
      name: resolvedName,
      category: slItem.category || entryItem.category,
      classification: 'WARNED',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      slSignal: slItem.signal,
      slBadge: slItem.badge,
      slReading: slItem.reading,
      auditVerdict: 'Weak Trend / Chop Caution',
      auditReason: `Remained ${entryItem.badge} (non-trending/coiling) at Entry rather than confirming breakout conviction; read ${slItem.badge} at SL.`,
      breakdown: generateIndicatorAuditBreakdown({
        id,
        name: resolvedName,
        category: slItem.category || entryItem.category,
        direction,
        outcome: 'SL',
        classification: 'WARNED',
        entrySignal: entryItem.signal,
        entryBadge: entryItem.badge,
        entryReading: entryItem.reading,
        exitSignal: slItem.signal,
        exitBadge: slItem.badge,
        exitReading: slItem.reading,
        ...context,
      }),
    };
  }

  return {
    id,
    name: resolvedName,
    category: slItem.category || entryItem.category,
    classification: 'NEUTRAL',
    entrySignal: entryItem.signal,
    entryBadge: entryItem.badge,
    entryReading: entryItem.reading,
    slSignal: slItem.signal,
    slBadge: slItem.badge,
    slReading: slItem.reading,
    auditVerdict: 'Neutral / Uncommitted',
    auditReason: `Neutral stance at Entry (${entryItem.badge}); shifted to ${slItem.badge} (${slItem.signal}) at SL Hit.`,
    breakdown: generateIndicatorAuditBreakdown({
      id,
      name: resolvedName,
      category: slItem.category || entryItem.category,
      direction,
      outcome: 'SL',
      classification: 'NEUTRAL',
      entrySignal: entryItem.signal,
      entryBadge: entryItem.badge,
      entryReading: entryItem.reading,
      exitSignal: slItem.signal,
      exitBadge: slItem.badge,
      exitReading: slItem.reading,
      ...context,
    }),
  };
}

export async function analyzeSlPostMortem(params: {
  signal: CentralSignalRecord;
  enabledMap: Record<string, boolean>;
  fallbackLivePrice?: number;
}): Promise<SlPostMortemReport> {
  const { signal, enabledMap, fallbackLivePrice } = params;
  const symbol = signal.symbol.toUpperCase();
  const pairLabel = symbol.endsWith('USDT') ? symbol.replace(/USDT$/, '/USDT') : symbol;
  const timeframe = signal.timeframe || '15m';
  const entryPrice = signal.entryPrice || signal.entry || 1;
  const stopLoss = signal.originalStopLoss ?? signal.stopLoss;
  const isLong = signal.direction === 'LONG';
  const leverage = signal.recommendedLeverage || 5;
  const createdAt = signal.createdAt || Date.now();

  const [symKlineRes, btcKlineRes] = await Promise.all([
    fetchMultiExchangeKlines(symbol, timeframe, 'AUTO', entryPrice, 0.03, 500),
    symbol === 'BTCUSDT'
      ? Promise.resolve(null)
      : fetchMultiExchangeKlines('BTCUSDT', timeframe, 'AUTO', 80000, 0.02, 500).catch(() => null),
  ]);

  const candles = symKlineRes.candles || [];
  const btcCandles =
    symbol === 'BTCUSDT' ? candles : btcKlineRes?.candles || [];

  // 1. Locate Entry Candle Index (with >= 60 bars lookback whenever possible)
  let entryIdx = candles.length > 0 ? Math.max(0, candles.length - 12) : 0;
  let reconstructionMode: SlPostMortemReport['reconstructionMode'] = signal.entryIndicatorSnapshot?.length
    ? 'STORED_SNAPSHOT'
    : 'NEAREST_LOOKBACK';

  if (candles.length > 0) {
    const firstTime = candles[0].time;
    const lastTime = candles[candles.length - 1].time;

    if (createdAt >= firstTime && createdAt <= lastTime + 60 * 60 * 1000) {
      let foundIdx = -1;
      for (let i = 0; i < candles.length; i++) {
        if (candles[i].time <= createdAt) foundIdx = i;
        else break;
      }
      if (foundIdx >= 55) {
        entryIdx = foundIdx;
        if (!signal.entryIndicatorSnapshot?.length) {
          reconstructionMode = 'EXACT_CANDLE_REPLAY';
        }
      } else if (foundIdx >= 0) {
        // Ensure minimum lookback for moving averages / indicators
        entryIdx = Math.min(candles.length - 1, Math.max(foundIdx, Math.min(65, candles.length - 1)));
      }
    } else if (candles.length >= 80) {
      // Signal is older than 500 bars: inspect closest matching window or earliest valid slice
      entryIdx = Math.min(candles.length - 2, 85);
    }
  }

  // 2. Locate SL Breach Candle Index strictly AFTER Entry timestamp
  let slIdx = candles.length > 0 ? candles.length - 1 : 0;
  let detectedBreach = false;
  let postEntryStartIdx = entryIdx;
  if (candles.length > 0) {
    const strictNextIdx = candles.findIndex((c, idx) => idx > entryIdx && c.time > createdAt);
    if (strictNextIdx !== -1) {
      postEntryStartIdx = strictNextIdx;
    } else if (entryIdx + 1 < candles.length) {
      postEntryStartIdx = entryIdx + 1;
    }
  }

  if (candles.length > 0) {
    const searchStart = Math.min(candles.length - 1, postEntryStartIdx);
    for (let i = searchStart; i < candles.length; i++) {
      const c = candles[i];
      if (signal.slHitAt && c.time > signal.slHitAt + 60_000 && detectedBreach) break;
      const breached = isLong ? c.low <= stopLoss : c.high >= stopLoss;
      if (breached) {
        slIdx = i;
        detectedBreach = true;
        break;
      }
    }

    if (!detectedBreach && signal.slHitAt) {
      let closestIdx = slIdx;
      let minDiff = Infinity;
      for (let i = searchStart; i < candles.length; i++) {
        const diff = Math.abs(candles[i].time - signal.slHitAt);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      slIdx = closestIdx;
    }
  }

  if (candles.length > entryIdx + 1 && slIdx <= entryIdx) {
    slIdx = Math.min(candles.length - 1, entryIdx + 1);
  }

  const slCandle = candles[slIdx];
  const entryCandle = candles[entryIdx];
  const slHitAt =
    signal.slHitAt ||
    (detectedBreach && slCandle ? slCandle.time : Date.now());

  const slHitPrice =
    signal.slHitPrice ||
    (detectedBreach
      ? stopLoss
      : slCandle?.close || fallbackLivePrice || stopLoss);

  // 3. Measure Price Path & Evaluate Full System Indicators at ENTRY and at SL HIT
  const windowStart = Math.min(postEntryStartIdx, slIdx);
  const windowEnd = Math.max(postEntryStartIdx, slIdx);
  const tradeWindow = candles.slice(windowStart, windowEnd + 1);

  let highestInTrade = entryPrice;
  let lowestInTrade = entryPrice;
  for (const c of tradeWindow) {
    if (c.high > highestInTrade) highestInTrade = c.high;
    if (c.low < lowestInTrade) lowestInTrade = c.low;
  }

  const mfePct = isLong
    ? Math.max(0, ((highestInTrade - entryPrice) / Math.max(entryPrice, 1e-9)) * 100)
    : Math.max(0, ((entryPrice - lowestInTrade) / Math.max(entryPrice, 1e-9)) * 100);

  const maePct = isLong
    ? Math.max(0, ((entryPrice - lowestInTrade) / Math.max(entryPrice, 1e-9)) * 100)
    : Math.max(0, ((highestInTrade - entryPrice) / Math.max(entryPrice, 1e-9)) * 100);

  const riskDistancePct = (Math.abs(entryPrice - stopLoss) / Math.max(entryPrice, 1e-9)) * 100;
  const actualLossPct = isLong
    ? ((slHitPrice - entryPrice) / Math.max(entryPrice, 1e-9)) * 100
    : ((entryPrice - slHitPrice) / Math.max(entryPrice, 1e-9)) * 100;
  const leveragedLossRoiPct = actualLossPct * leverage;

  const entrySlice = candles.slice(0, Math.max(1, entryIdx + 1));
  const slSlice = candles.slice(0, Math.max(1, slIdx + 1));

  const btcEntrySlice =
    btcCandles.length > 0
      ? btcCandles.filter((b) => !entryCandle || b.time <= entryCandle.time)
      : undefined;
  const btcSlSlice =
    btcCandles.length > 0
      ? btcCandles.filter((b) => !slCandle || b.time <= slCandle.time)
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

  const slEval =
    slSlice.length >= 35
      ? evaluateSliceAllIndicators({
          symbol,
          timeframe,
          candles: slSlice,
          btcSlice: btcSlSlice,
        })
      : null;

  const entryAtrPct = entryEval?.report.atrPct ?? 0;
  const slAtrPct = slEval?.report.atrPct ?? entryAtrPct;
  const atrExpansionRatio = entryAtrPct > 0 ? slAtrPct / entryAtrPct : 1;

  // BTC correlation move during [entryTime .. slTime]
  let btcMovePct: number | null = null;
  if (symbol !== 'BTCUSDT' && btcCandles.length > 10 && entryCandle && slCandle) {
    const bStart =
      btcCandles.find((b) => b.time >= entryCandle.time) ||
      btcCandles[Math.max(0, btcCandles.length - 10)];
    const bEnd =
      [...btcCandles].reverse().find((b) => b.time <= slCandle.time) ||
      btcCandles[btcCandles.length - 1];
    if (bStart && bEnd && bStart.close > 0) {
      btcMovePct = ((bEnd.close - bStart.close) / bStart.close) * 100;
    }
  }

  const snapshotMap = new Map<string, EvaluatedIndicatorItem>();
  for (const snap of signal.entryIndicatorSnapshot || []) {
    const mapped = mapSlPythonId(snap.id);
    snapshotMap.set(mapped, {
      id: mapped,
      name: resolveCanonicalName(mapped, snap.name),
      category: (snap.category as EvaluatedIndicatorItem['category']) || 'Confluence Checks',
      signal: snap.signal,
      badge: snap.badge,
      reading: snap.reading,
      detail: snap.reading,
    });
  }

  const slItemsListRaw = slEval?.items || entryEval?.items || Array.from(snapshotMap.values());
  const slItemsList: EvaluatedIndicatorItem[] = [];
  const seenSlIds = new Set<string>();
  for (const it of slItemsListRaw) {
    const mapped = mapSlPythonId(it.id);
    if (seenSlIds.has(mapped)) continue;
    seenSlIds.add(mapped);
    slItemsList.push({
      ...it,
      id: mapped,
      name: resolveCanonicalName(mapped, it.name),
    });
  }
  for (const [snapId, snapItem] of snapshotMap.entries()) {
    if (!seenSlIds.has(snapId)) {
      seenSlIds.add(snapId);
      slItemsList.push(snapItem);
    }
  }

  const entryReplayMap = new Map<string, EvaluatedIndicatorItem>();
  for (const item of entryEval?.items || []) {
    const mapped = mapSlPythonId(item.id);
    if (!entryReplayMap.has(mapped)) {
      entryReplayMap.set(mapped, {
        ...item,
        id: mapped,
        name: resolveCanonicalName(mapped, item.name),
      });
    }
  }

  const enabledIdSet = signal.enabledIndicatorIdsAtEntry?.length
    ? new Set(signal.enabledIndicatorIdsAtEntry.map(mapSlPythonId))
    : null;

  const candlesToSlForAudit = Math.max(1, windowEnd - windowStart + 1);

  const buildInactiveAuditItem = (params: {
    id: string;
    name: string;
    category: string;
    entryItem: EvaluatedIndicatorItem;
    slItem: EvaluatedIndicatorItem;
    overrideEntryAtrPct?: number;
    overrideSlAtrPct?: number;
    overrideAtrExp?: number;
    overrideBtcMovePct?: number | null;
    overrideMfePct?: number;
    overrideMaePct?: number;
    overrideCandlesToExit?: number;
  }): FaultyIndicatorAuditItem => {
    const resolvedName = resolveCanonicalName(params.id, params.name);
    return {
      id: params.id,
      name: resolvedName,
      category: params.category,
      classification: 'NEUTRAL',
      entrySignal: 'NEUTRAL',
      entryBadge: params.entryItem.badge || 'DISABLED',
      entryReading: params.entryItem.reading || 'Inactive / Not Triggered',
      slSignal: 'NEUTRAL',
      slBadge: params.slItem.badge || 'DISABLED',
      slReading: params.slItem.reading || 'Inactive / Not Triggered',
      auditVerdict: 'Inactive / Disabled',
      auditReason: `Indicator was inactive or disabled at Entry (${params.entryItem.badge || 'OFF'}) and SL Hit (${params.slItem.badge || 'OFF'}).`,
      breakdown: generateIndicatorAuditBreakdown({
        id: params.id,
        name: resolvedName,
        category: params.category,
        direction: signal.direction,
        outcome: 'SL',
        classification: 'NEUTRAL',
        entrySignal: 'NEUTRAL',
        entryBadge: params.entryItem.badge || 'DISABLED',
        entryReading: params.entryItem.reading || 'Inactive / Not Triggered',
        exitSignal: 'NEUTRAL',
        exitBadge: params.slItem.badge || 'DISABLED',
        exitReading: params.slItem.reading || 'Inactive / Not Triggered',
        entryAtrPct: params.overrideEntryAtrPct ?? entryAtrPct,
        exitAtrPct: params.overrideSlAtrPct ?? slAtrPct,
        atrExpansionRatio: params.overrideAtrExp ?? atrExpansionRatio,
        btcMovePct: params.overrideBtcMovePct !== undefined ? params.overrideBtcMovePct : btcMovePct,
        mfePct: params.overrideMfePct ?? mfePct,
        maePct: params.overrideMaePct ?? maePct,
        candlesToExit: params.overrideCandlesToExit ?? candlesToSlForAudit,
        entryRsiVal: entryEval?.report.rsi14,
        entryAdxVal: entryEval?.report.adx14,
        entryVolRatio: entryEval?.report.volumeRatio,
        isInactive: true,
      }),
    };
  };

  // Attempt Python FastAPI Quantitative & Pandas-TA SL Post-Mortem Engine first
  const pySlReport = await fetchPythonQuantPostMortem({
    symbol,
    mode: 'SL',
    direction: signal.direction,
    timeframe,
    entryPrice,
    stopLoss,
    originalStopLoss: signal.originalStopLoss,
    entryTimestamp: createdAt,
    hitTimestamp: slHitAt,
    hitPrice: slHitPrice,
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

  if (pySlReport) {
    if (pySlReport.updatedWeights) {
      mergeExternalHybridWeights(pySlReport.updatedWeights);
    }

    const pyMap = new Map<string, PythonQuantAuditItem>();
    for (const item of pySlReport.auditItems || []) {
      const mappedId = mapSlPythonId(item.id);
      if (pyMap.has(mappedId)) continue;
      pyMap.set(mappedId, {
        ...item,
        id: mappedId,
        name: resolveCanonicalName(mappedId, item.name),
      });
    }

    const combinedAudit: FaultyIndicatorAuditItem[] = [];
    const votesByIndicator: Record<string, IndicatorAuditVoteOutcome> = {};
    const auditedIds = new Set<string>();

    for (const [mappedId, pyItem] of pyMap.entries()) {
      auditedIds.add(mappedId);
      const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, mappedId);
      const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(mappedId) : isCurrentlyEnabled;

      if (!isCurrentlyEnabled && !wasEnabledAtEntry) {
        combinedAudit.push(
          buildInactiveAuditItem({
            id: mappedId,
            name: pyItem.name,
            category: pyItem.category,
            entryItem: {
              id: mappedId,
              name: pyItem.name,
              category: pyItem.category as EvaluatedIndicatorItem['category'],
              signal: pyItem.entrySignal,
              badge: pyItem.entryBadge,
              reading: pyItem.entryReading,
              detail: pyItem.entryReading,
            },
            slItem: {
              id: mappedId,
              name: pyItem.name,
              category: pyItem.category as EvaluatedIndicatorItem['category'],
              signal: pyItem.hitSignal,
              badge: pyItem.hitBadge,
              reading: pyItem.hitReading,
              detail: pyItem.hitReading,
            },
            overrideEntryAtrPct: pySlReport.entryAtrPct,
            overrideSlAtrPct: pySlReport.hitAtrPct,
            overrideAtrExp: pySlReport.atrExpansionRatio,
            overrideBtcMovePct: pySlReport.btcMovePct,
            overrideMfePct: pySlReport.mfePct,
            overrideMaePct: pySlReport.maePct,
            overrideCandlesToExit: pySlReport.candlesToHit,
          })
        );
        continue;
      }

      const classification: FaultyIndicatorAuditItem['classification'] =
        pyItem.classification === 'MISLEADING' || pyItem.classification === 'WARNED'
          ? pyItem.classification
          : pyItem.classification === 'CONFIRMED'
          ? 'MISLEADING'
          : pyItem.classification === 'OPPOSED'
          ? 'WARNED'
          : 'NEUTRAL';

      const resolvedName = resolveCanonicalName(mappedId, pyItem.name);
      combinedAudit.push({
        id: mappedId,
        name: resolvedName,
        category: pyItem.category,
        classification,
        entrySignal: pyItem.entrySignal,
        entryBadge: pyItem.entryBadge,
        entryReading: pyItem.entryReading,
        slSignal: pyItem.hitSignal,
        slBadge: pyItem.hitBadge,
        slReading: pyItem.hitReading,
        auditVerdict: pyItem.auditVerdict,
        auditReason: pyItem.auditReason,
        breakdown: generateIndicatorAuditBreakdown({
          id: mappedId,
          name: resolvedName,
          category: pyItem.category,
          direction: signal.direction,
          outcome: 'SL',
          classification,
          entrySignal: pyItem.entrySignal,
          entryBadge: pyItem.entryBadge,
          entryReading: pyItem.entryReading,
          exitSignal: pyItem.hitSignal,
          exitBadge: pyItem.hitBadge,
          exitReading: pyItem.hitReading,
          entryAtrPct: pySlReport.entryAtrPct,
          exitAtrPct: pySlReport.hitAtrPct,
          atrExpansionRatio: pySlReport.atrExpansionRatio,
          btcMovePct: pySlReport.btcMovePct,
          mfePct: pySlReport.mfePct,
          maePct: pySlReport.maePct,
          candlesToExit: pySlReport.candlesToHit,
          entryRsiVal: entryEval?.report.rsi14,
          entryAdxVal: entryEval?.report.adx14,
          entryVolRatio: entryEval?.report.volumeRatio,
        }),
      });

      votesByIndicator[mappedId] =
        classification === 'MISLEADING' ? 'LOSS' : classification === 'WARNED' ? 'CORRECT_VETO' : 'NEUTRAL';
    }

    // Merge all remaining TS / Orderflow / SMC / Pro / Confluence / AI indicators not returned by Python
    for (const slItem of slItemsList) {
      if (auditedIds.has(slItem.id)) continue;
      auditedIds.add(slItem.id);

      const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, slItem.id);
      const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(slItem.id) : isCurrentlyEnabled;
      const snapItem = snapshotMap.get(slItem.id);
      const replayedEntryItem = entryReplayMap.get(slItem.id);
      const entryItem =
        reconstructionMode === 'STORED_SNAPSHOT' && snapItem
          ? snapItem
          : replayedEntryItem || snapItem || slItem;

      if (!isCurrentlyEnabled && !wasEnabledAtEntry) {
        combinedAudit.push(
          buildInactiveAuditItem({
            id: slItem.id,
            name: slItem.name,
            category: slItem.category,
            entryItem,
            slItem,
            overrideEntryAtrPct: pySlReport.entryAtrPct,
            overrideSlAtrPct: pySlReport.hitAtrPct,
            overrideAtrExp: pySlReport.atrExpansionRatio,
            overrideBtcMovePct: pySlReport.btcMovePct,
            overrideMfePct: pySlReport.mfePct,
            overrideMaePct: pySlReport.maePct,
            overrideCandlesToExit: pySlReport.candlesToHit,
          })
        );
        continue;
      }

      const audited = classifyAndExplainIndicator({
        direction: signal.direction,
        entryItem,
        slItem,
        context: {
          entryAtrPct: pySlReport.entryAtrPct,
          exitAtrPct: pySlReport.hitAtrPct,
          atrExpansionRatio: pySlReport.atrExpansionRatio,
          btcMovePct: pySlReport.btcMovePct,
          mfePct: pySlReport.mfePct,
          maePct: pySlReport.maePct,
          candlesToExit: pySlReport.candlesToHit,
          entryRsiVal: entryEval?.report.rsi14,
          entryAdxVal: entryEval?.report.adx14,
          entryVolRatio: entryEval?.report.volumeRatio,
        },
      });
      combinedAudit.push(audited);
      votesByIndicator[audited.id] =
        audited.classification === 'MISLEADING'
          ? 'LOSS'
          : audited.classification === 'WARNED'
          ? 'CORRECT_VETO'
          : 'NEUTRAL';
    }

    if (Object.keys(votesByIndicator).length > 0) {
      recordTradeIndicatorsReliability({
        signalId: signal.id,
        outcome: 'SL',
        votesByIndicator,
      });
    }

    const misleadingIndicators = combinedAudit.filter((a) => a.classification === 'MISLEADING');
    const warnedIndicators = combinedAudit.filter((a) => a.classification === 'WARNED');
    const neutralIndicators = combinedAudit.filter((a) => a.classification === 'NEUTRAL');
    const activeCountPy = combinedAudit.filter((a) => a.auditVerdict !== 'Inactive / Disabled').length;

    const pyPath: SlPricePathPoint[] = (pySlReport.pricePath || []).map((p) => ({
      index: p.index,
      time: p.time,
      timeLabel: formatCompactTime(p.time),
      open: p.open,
      high: p.high,
      low: p.low,
      close: p.close,
      isEntry: p.isEntry,
      isSlBreach: p.isSlBreach,
    }));

    const pyBreachCandle = pyPath.find((p) => p.isSlBreach);
    let wickRatio = 0;
    let closedBeyond = false;
    if (pyBreachCandle) {
      const rng = Math.max(pyBreachCandle.high - pyBreachCandle.low, 1e-9);
      if (isLong) {
        wickRatio = Math.max(0, (Math.min(pyBreachCandle.open, pyBreachCandle.close) - pyBreachCandle.low) / rng);
        closedBeyond = pyBreachCandle.close <= pySlReport.stopLoss;
      } else {
        wickRatio = Math.max(0, (pyBreachCandle.high - Math.max(pyBreachCandle.open, pyBreachCandle.close)) / rng);
        closedBeyond = pyBreachCandle.close >= pySlReport.stopLoss;
      }
    }

    const pyDrivers: SlFailureDriver[] = [];
    if (wickRatio >= 0.42 && !closedBeyond) {
      pyDrivers.push({
        id: 'liquidity_sweep',
        title: isLong ? 'Liquidity Sweep Below Swing Low' : 'Liquidity Sweep Above Swing High',
        severity: 'HIGH',
        metricLabel: `${(wickRatio * 100).toFixed(0)}% Wick`,
        explanation: `Python candle scan detected a ${(wickRatio * 100).toFixed(0)}% rejection wick piercing Structural SL ($${formatSignalPrice(pySlReport.stopLoss)}) without holding close beyond SL.`,
      });
    }
    if (pySlReport.atrExpansionRatio >= 1.25 || pySlReport.hitAtrPct >= 1.8) {
      pyDrivers.push({
        id: 'volatility_spike',
        title: 'High Volatility / ATR Expansion Spike',
        severity: pySlReport.atrExpansionRatio >= 1.5 ? 'HIGH' : 'MEDIUM',
        metricLabel: `${pySlReport.atrExpansionRatio.toFixed(2)}x ATR`,
        explanation: `ATR expanded from ${pySlReport.entryAtrPct.toFixed(2)}% at Entry to ${pySlReport.hitAtrPct.toFixed(2)}% at SL Hit (${pySlReport.atrExpansionRatio.toFixed(2)}x).`,
      });
    }
    if (pySlReport.candlesToHit <= 4 || (pySlReport.mfePct < 0.25 && pySlReport.maePct >= pySlReport.riskDistancePct)) {
      pyDrivers.push({
        id: 'momentum_reversal',
        title: 'Sudden Momentum Reversal After Entry',
        severity: 'HIGH',
        metricLabel: `${pySlReport.candlesToHit} bar${pySlReport.candlesToHit === 1 ? '' : 's'} · +${pySlReport.mfePct.toFixed(2)}% MFE`,
        explanation: `Position stalled at +${pySlReport.mfePct.toFixed(2)}% MFE and reversed ${pySlReport.maePct.toFixed(2)}% into SL within ${pySlReport.candlesToHit} ${timeframe} bars.`,
      });
    }
    if (warnedIndicators.length >= 2) {
      pyDrivers.push({
        id: 'ignored_warnings',
        title: 'Ignored Pre-Entry Indicator Warnings',
        severity: warnedIndicators.length >= 4 ? 'HIGH' : 'MEDIUM',
        metricLabel: `${warnedIndicators.length} Warnings`,
        explanation: `${warnedIndicators.length} active indicators (${warnedIndicators.slice(0, 3).map((w) => w.name.split(' (')[0]).join(', ')}) already warned against this ${signal.direction} entry.`,
      });
    }
    if (pyDrivers.length === 0) {
      pyDrivers.push({
        id: 'structural_invalidation',
        title: 'Trend Structure Invalidation',
        severity: 'MEDIUM',
        metricLabel: `-${pySlReport.riskDistancePct.toFixed(2)}% SL`,
        explanation: `Price broke Structural SL ($${formatSignalPrice(pySlReport.stopLoss)}) across ${pySlReport.candlesToHit} candles while ${misleadingIndicators.length} confirming indicators lagged.`,
      });
    }

    return {
      signalId: signal.id,
      symbol,
      pairLabel,
      direction: signal.direction,
      timeframe,
      leverage,
      entryPrice: pySlReport.entryPrice,
      stopLoss: pySlReport.stopLoss,
      slHitPrice: pySlReport.hitPrice,
      createdAt,
      slHitAt: pySlReport.hitCandleTime || slHitAt,
      durationMs: Math.max(0, (pySlReport.hitCandleTime || slHitAt) - createdAt),
      candlesToSl: pySlReport.candlesToHit,
      mfePct: pySlReport.mfePct,
      maePct: pySlReport.maePct,
      actualLossPct: pySlReport.actualChangePct,
      leveragedLossRoiPct: pySlReport.leveragedRoiPct,
      riskDistancePct: pySlReport.riskDistancePct,
      entryAtrPct: pySlReport.entryAtrPct,
      slAtrPct: pySlReport.hitAtrPct,
      atrExpansionRatio: pySlReport.atrExpansionRatio,
      btcMovePct: pySlReport.btcMovePct,
      breachCandleWickRatio: wickRatio,
      closedBeyondSl: closedBeyond,
      primaryFailureTitle: pyDrivers[0].title,
      primaryFailureSummary: `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) hit SL at $${formatSignalPrice(pySlReport.hitPrice)} (${pySlReport.actualChangePct.toFixed(2)}% spot / ${pySlReport.leveragedRoiPct.toFixed(1)}% ROI at ${leverage}x) after +${pySlReport.mfePct.toFixed(2)}% MFE. ${pyDrivers[0].explanation}`,
      failureDrivers: pyDrivers,
      misleadingIndicators,
      warnedIndicators,
      neutralIndicators,
      allActiveIndicators: combinedAudit,
      activeIndicatorCount: activeCountPy,
      reconstructionMode: 'PYTHON_PANDAS_ML',
      quantEngineLabel: `Python FastAPI · Hybrid ${combinedAudit.length}-Indicator Audit`,
      dataNote: `Python Pandas-TA + full ${combinedAudit.length}-indicator suite sliced at Entry (${formatCompactTime(pySlReport.entryCandleTime)}) vs SL Hit (${formatCompactTime(pySlReport.hitCandleTime)}).`,
      pricePath: pyPath,
    };
  }

  // Liquidity sweep check: did breach candle wick through SL and close back inside?
  let breachCandleWickRatio = 0;
  let closedBeyondSl = false;
  if (slCandle) {
    const range = Math.max(slCandle.high - slCandle.low, 1e-9);
    if (isLong) {
      const lowerWick = Math.min(slCandle.open, slCandle.close) - slCandle.low;
      breachCandleWickRatio = Math.max(0, lowerWick / range);
      closedBeyondSl = slCandle.close <= stopLoss;
    } else {
      const upperWick = slCandle.high - Math.max(slCandle.open, slCandle.close);
      breachCandleWickRatio = Math.max(0, upperWick / range);
      closedBeyondSl = slCandle.close >= stopLoss;
    }
  }

  // Prior Swing High / Low check around entry
  const preEntryLookback = candles.slice(Math.max(0, entryIdx - 24), entryIdx + 1);
  const priorSwingHigh =
    preEntryLookback.length > 0
      ? Math.max(...preEntryLookback.map((c) => c.high))
      : entryPrice;
  const priorSwingLow =
    preEntryLookback.length > 0
      ? Math.min(...preEntryLookback.map((c) => c.low))
      : entryPrice;

  // 5. Cross-Reference ALL Indicators in the System (Entry Slice vs SL Hit Slice)
  const activeAuditItems: FaultyIndicatorAuditItem[] = [];
  const votesByIndicator: Record<string, IndicatorAuditVoteOutcome> = {};

  for (const slItem of slItemsList) {
    const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, slItem.id);
    const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(slItem.id) : isCurrentlyEnabled;
    const snapItem = snapshotMap.get(slItem.id);
    const replayedEntryItem = entryReplayMap.get(slItem.id);
    const entryItem =
      reconstructionMode === 'STORED_SNAPSHOT' && snapItem
        ? snapItem
        : replayedEntryItem || snapItem || slItem;

    if (!isCurrentlyEnabled && !wasEnabledAtEntry) {
      activeAuditItems.push(
        buildInactiveAuditItem({
          id: slItem.id,
          name: slItem.name,
          category: slItem.category,
          entryItem,
          slItem,
        })
      );
      continue;
    }

    const audited = classifyAndExplainIndicator({
      direction: signal.direction,
      entryItem,
      slItem,
      context: {
        entryAtrPct,
        exitAtrPct: slAtrPct,
        atrExpansionRatio,
        btcMovePct,
        mfePct,
        maePct,
        candlesToExit: candlesToSlForAudit,
        entryRsiVal: entryEval?.report.rsi14,
        entryAdxVal: entryEval?.report.adx14,
        entryVolRatio: entryEval?.report.volumeRatio,
      },
    });
    activeAuditItems.push(audited);
    votesByIndicator[audited.id] =
      audited.classification === 'MISLEADING'
        ? 'LOSS'
        : audited.classification === 'WARNED'
        ? 'CORRECT_VETO'
        : 'NEUTRAL';
  }

  const misleadingIndicators = activeAuditItems.filter(
    (a) => a.classification === 'MISLEADING'
  );
  const warnedIndicators = activeAuditItems.filter(
    (a) => a.classification === 'WARNED'
  );
  const neutralIndicators = activeAuditItems.filter(
    (a) => a.classification === 'NEUTRAL'
  );

  // Record historical win/loss/veto reliability across all audited active indicators for this SL trade
  if (Object.keys(votesByIndicator).length > 0) {
    recordTradeIndicatorsReliability({
      signalId: signal.id,
      outcome: 'SL',
      votesByIndicator,
    });
  }

  // 6. Diagnose "Why the Signal Failed" from real price action & indicator shifts
  const failureDrivers: SlFailureDriver[] = [];
  const candlesToSl = Math.max(1, windowEnd - windowStart + 1);
  const durationMs = Math.max(0, slHitAt - createdAt);

  // Detect Oversold Short-Chasing / Overbought Long-Chasing Climax Trap at Entry
  const entryRsiVal = entryEval?.report.rsi14;
  const entryAdxVal = entryEval?.report.adx14;
  const entryCciVal = entryEval?.proIndicators?.cci20;
  const entryMfiItem = activeAuditItems.find((a) => a.id === 'mfi_14');
  const entryMfiMatch = entryMfiItem?.entryBadge.match(/MFI\s+([\d.]+)/i);
  const entryMfiVal = entryMfiMatch ? parseFloat(entryMfiMatch[1]) : null;
  const entryVpvrItem = activeAuditItems.find((a) => a.id === 'vpvr_profile');
  const entryVolItem = activeAuditItems.find((a) => a.id === 'vwap_vol');
  const entryVolMatch = entryVolItem?.entryBadge.match(/([\d.]+)x/i);
  const entryVolRatio = entryVolMatch ? parseFloat(entryVolMatch[1]) : 1;

  const climaxFlags: string[] = [];
  if (!isLong) {
    if (typeof entryMfiVal === 'number' && entryMfiVal <= 28) climaxFlags.push(`MFI ${entryMfiVal.toFixed(1)} (oversold)`);
    if (typeof entryCciVal === 'number' && entryCciVal <= -115) climaxFlags.push(`CCI ${entryCciVal.toFixed(0)} (stretched)`);
    if (typeof entryRsiVal === 'number' && entryRsiVal <= 37) climaxFlags.push(`RSI ${entryRsiVal.toFixed(1)}`);
    if (typeof entryAdxVal === 'number' && entryAdxVal >= 38) climaxFlags.push(`ADX ${entryAdxVal.toFixed(1)} (late trend)`);
    if (entryVpvrItem && /BELOW VAL/i.test(entryVpvrItem.entryBadge) && entryVolRatio >= 1.75) {
      climaxFlags.push(`BELOW VAL on ${entryVolRatio.toFixed(2)}x climax vol`);
    }
  } else {
    if (typeof entryMfiVal === 'number' && entryMfiVal >= 72) climaxFlags.push(`MFI ${entryMfiVal.toFixed(1)} (overbought)`);
    if (typeof entryCciVal === 'number' && entryCciVal >= 115) climaxFlags.push(`CCI +${entryCciVal.toFixed(0)} (stretched)`);
    if (typeof entryRsiVal === 'number' && entryRsiVal >= 65) climaxFlags.push(`RSI ${entryRsiVal.toFixed(1)}`);
    if (typeof entryAdxVal === 'number' && entryAdxVal >= 38) climaxFlags.push(`ADX ${entryAdxVal.toFixed(1)} (late trend)`);
    if (entryVpvrItem && /ABOVE VAH/i.test(entryVpvrItem.entryBadge) && entryVolRatio >= 1.75) {
      climaxFlags.push(`ABOVE VAH on ${entryVolRatio.toFixed(2)}x climax vol`);
    }
  }

  if (climaxFlags.length >= 2) {
    failureDrivers.push({
      id: 'climax_exhaustion_chase',
      title: isLong
        ? 'Overbought Buying-Climax Trap (Late Long Chase)'
        : 'Oversold Selling-Climax Trap (Late Short Chase)',
      severity: 'HIGH',
      metricLabel: `${climaxFlags.length} Exhaustion Signals`,
      explanation: isLong
        ? `LONG entered into stretched overbought exhaustion (${climaxFlags.join(', ')}), triggering a sharp mean-reversion pullback into SL.`
        : `SHORT entered into stretched oversold selling climax (${climaxFlags.join(', ')}), triggering a sharp mean-reversion short squeeze back into Value Area and SL.`,
    });
  }

  const sweptLiquidity =
    (breachCandleWickRatio >= 0.42 && !closedBeyondSl) ||
    (!isLong && highestInTrade >= priorSwingHigh && !closedBeyondSl) ||
    (isLong && lowestInTrade <= priorSwingLow && !closedBeyondSl);

  if (sweptLiquidity) {
    failureDrivers.push({
      id: 'liquidity_sweep',
      title: isLong
        ? 'Liquidity Sweep Below Swing Low'
        : 'Liquidity Sweep Above Swing High',
      severity: 'HIGH',
      metricLabel: `${(breachCandleWickRatio * 100).toFixed(0)}% Wick`,
      explanation: isLong
        ? `Price pierced Swing Low ($${formatSignalPrice(priorSwingLow)}) and tagged SL ($${formatSignalPrice(stopLoss)}) with a ${(breachCandleWickRatio * 100).toFixed(0)}% rejection wick${!closedBeyondSl ? ' before closing back inside range' : ''}.`
        : `Price swept above Swing High ($${formatSignalPrice(priorSwingHigh)}) and triggered SL ($${formatSignalPrice(stopLoss)}) with a ${(breachCandleWickRatio * 100).toFixed(0)}% upper wick${!closedBeyondSl ? ' without holding a close above SL' : ''}.`,
    });
  }

  if (atrExpansionRatio >= 1.25 || slAtrPct >= 1.8) {
    failureDrivers.push({
      id: 'volatility_spike',
      title: 'High Volatility / ATR Expansion Spike',
      severity: atrExpansionRatio >= 1.5 ? 'HIGH' : 'MEDIUM',
      metricLabel: `${atrExpansionRatio.toFixed(2)}x ATR`,
      explanation: `Bar volatility jumped from ${entryAtrPct.toFixed(2)}% ATR at Entry to ${slAtrPct.toFixed(2)}% ATR at SL Hit (${atrExpansionRatio.toFixed(2)}x expansion), exceeding the ${riskDistancePct.toFixed(2)}% stop buffer.`,
    });
  }

  const fastReversal = candlesToSl <= 4 || (mfePct < 0.25 && maePct >= riskDistancePct);
  if (fastReversal) {
    failureDrivers.push({
      id: 'momentum_reversal',
      title: 'Sudden Momentum Reversal After Entry',
      severity: 'HIGH',
      metricLabel: `${candlesToSl} bar${candlesToSl === 1 ? '' : 's'} · +${mfePct.toFixed(2)}% MFE`,
      explanation: `Position saw minimal favorable follow-through (+${mfePct.toFixed(2)}% MFE) and reversed ${maePct.toFixed(2)}% into SL within ${candlesToSl} ${timeframe} candle${candlesToSl === 1 ? '' : 's'}.`,
    });
  } else if (mfePct >= 0.45) {
    failureDrivers.push({
      id: 'stalled_continuation',
      title: 'Initial Move Stalled Before TP1',
      severity: 'MEDIUM',
      metricLabel: `Peak +${mfePct.toFixed(2)}% MFE`,
      explanation: `Trade moved +${mfePct.toFixed(2)}% in favor from Entry ($${formatSignalPrice(entryPrice)}) before losing momentum and reversing through SL ($${formatSignalPrice(stopLoss)}).`,
    });
  }

  if (
    btcMovePct !== null &&
    ((isLong && btcMovePct <= -0.45) || (!isLong && btcMovePct >= 0.45))
  ) {
    failureDrivers.push({
      id: 'btc_drag',
      title: 'BTC Correlation Drag',
      severity: Math.abs(btcMovePct) >= 0.9 ? 'HIGH' : 'MEDIUM',
      metricLabel: `BTC ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}%`,
      explanation: `BTC moved ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}% against this ${signal.direction} position during the trade window, pulling ${pairLabel} through stop-loss.`,
    });
  }

  if (warnedIndicators.length >= 2) {
    failureDrivers.push({
      id: 'ignored_warnings',
      title: 'Ignored Pre-Entry Indicator Warnings',
      severity: warnedIndicators.length >= 4 ? 'HIGH' : 'MEDIUM',
      metricLabel: `${warnedIndicators.length} Warnings`,
      explanation: `${warnedIndicators.length} active indicators (${warnedIndicators
        .slice(0, 3)
        .map((w) => w.name.split(' (')[0])
        .join(', ')}) already warned against this ${signal.direction} entry.`,
    });
  }

  if (failureDrivers.length === 0) {
    failureDrivers.push({
      id: 'structural_invalidation',
      title: 'Trend Structure Invalidation',
      severity: 'MEDIUM',
      metricLabel: `-${riskDistancePct.toFixed(2)}% SL`,
      explanation: `Price broke past structural SL ($${formatSignalPrice(stopLoss)}) across ${candlesToSl} candles as ${misleadingIndicators.length} confirming indicators flipped or lagged behind orderflow.`,
    });
  }

  const topDriver = failureDrivers[0];
  const primaryFailureTitle = topDriver.title;
  const primaryFailureSummary = `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) hit SL at $${formatSignalPrice(slHitPrice)} (${actualLossPct.toFixed(2)}% spot / ${leveragedLossRoiPct.toFixed(1)}% ROI at ${leverage}x) after peaking at +${mfePct.toFixed(2)}% MFE. ${topDriver.explanation}`;

  // 7. Build Price Path for Trajectory SVG
  const pathStart = Math.max(0, windowStart - 4);
  const pathEnd = Math.min(candles.length - 1, windowEnd + 2);
  const pricePath: SlPricePathPoint[] = candles.slice(pathStart, pathEnd + 1).map((c, offset) => {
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
      isSlBreach: absIdx === slIdx,
    };
  });

  const dataNote =
    reconstructionMode === 'STORED_SNAPSHOT'
      ? `Entry values loaded from exact generation snapshot · SL Hit values evaluated live on ${candles.length} ${timeframe} candles.`
      : reconstructionMode === 'EXACT_CANDLE_REPLAY'
      ? `Replayed exact historical ${timeframe} candles at Entry (${formatCompactTime(entryCandle?.time || createdAt)}) vs. SL Hit (${formatCompactTime(slCandle?.time || slHitAt)}).`
      : `Signal predates the latest ${candles.length}-bar ${timeframe} window — analyzed against nearest available ${timeframe} structure & live SL state.`;

  return {
    signalId: signal.id,
    symbol,
    pairLabel,
    direction: signal.direction,
    timeframe,
    leverage,
    entryPrice,
    stopLoss,
    slHitPrice,
    createdAt,
    slHitAt,
    durationMs,
    candlesToSl,
    mfePct,
    maePct,
    actualLossPct,
    leveragedLossRoiPct,
    riskDistancePct,
    entryAtrPct,
    slAtrPct,
    atrExpansionRatio,
    btcMovePct,
    breachCandleWickRatio,
    closedBeyondSl,
    primaryFailureTitle,
    primaryFailureSummary,
    failureDrivers,
    misleadingIndicators,
    warnedIndicators,
    neutralIndicators,
    allActiveIndicators: activeAuditItems,
    activeIndicatorCount: activeAuditItems.filter((a) => a.auditVerdict !== 'Inactive / Disabled').length,
    reconstructionMode,
    dataNote,
    pricePath,
  };
}

/**
 * Automatically adjusts indicator vote weights based on SL Post-Mortem audit results:
 * - Reduces voting weight (-0.2x, min 0.5x) for indicators that gave false/misleading signals.
 * - Boosts voting weight (+0.2x, max 5.0x) for indicators that warned against it or were correct.
 */
export function applySlPostMortemSelfLearningWeights(report: SlPostMortemReport): void {
  try {
    const allConfigs = loadAllIndicatorConfigs();
    let updatedCount = 0;

    // 1. Reduce weight for misleading indicators (false signals)
    for (const item of report.misleadingIndicators) {
      if (!item.id) continue;
      const existing = allConfigs[item.id] || { params: {}, voteWeight: 1, updatedAt: 0 };
      const currentWeight = typeof existing.voteWeight === 'number' && Number.isFinite(existing.voteWeight) ? existing.voteWeight : 1.0;
      const nextWeight = Math.max(0.5, Number((currentWeight - 0.2).toFixed(2)));
      if (nextWeight !== currentWeight) {
        allConfigs[item.id] = {
          ...existing,
          voteWeight: nextWeight,
          updatedAt: Date.now(),
        };
        updatedCount++;
      }
    }

    // 2. Boost weight for warned / correct opposing indicators
    for (const item of report.warnedIndicators) {
      if (!item.id) continue;
      const existing = allConfigs[item.id] || { params: {}, voteWeight: 1, updatedAt: 0 };
      const currentWeight = typeof existing.voteWeight === 'number' && Number.isFinite(existing.voteWeight) ? existing.voteWeight : 1.0;
      const nextWeight = Math.min(5.0, Number((currentWeight + 0.2).toFixed(2)));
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
  } catch {
    // ignore storage errors
  }
}
