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
  reconstructionMode: 'STORED_SNAPSHOT' | 'EXACT_CANDLE_REPLAY' | 'NEAREST_LOOKBACK';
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
}): FaultyIndicatorAuditItem {
  const { direction, entryItem, slItem } = params;
  const favorableSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const opposingSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BEARISH' : 'BULLISH';

  const id = slItem.id || entryItem.id;
  const flipped = entryItem.signal !== slItem.signal;

  if (entryItem.signal === favorableSignal) {
    let verdict = 'False / Misleading Signal';
    let reason = '';

    if (id === 'ema_ribbon' || id === 'supertrend' || id === 'ichimoku' || id === 'hma_trend') {
      verdict = flipped ? 'Trend Lag -> Reversed' : 'Lagged Fast Reversal';
      reason = flipped
        ? `Signaled ${entryItem.badge} at Entry, then flipped to ${slItem.badge} only after price hit SL.`
        : `Moving average structure (${entryItem.badge}) lagged behind sudden counter-move and stayed ${slItem.badge} through SL.`;
    } else if (id === 'rsi_14' || id === 'stoch_rsi' || id === 'cci_20' || id === 'williams_r' || id === 'mfi_14') {
      verdict = flipped ? 'Momentum Exhaustion / Flip' : 'False Momentum Continuation';
      reason = flipped
        ? direction === 'SHORT'
          ? `Oscillator backed SHORT (${entryItem.badge}) near stretched levels before squeezing higher to ${slItem.badge} by SL Hit.`
          : `Momentum looked supportive (${entryItem.badge}) at Entry before collapsing to ${slItem.badge} by SL Hit.`
        : `Oscillator failed to warn of reversal (${entryItem.badge} -> ${slItem.badge}) while price broke structure.`;
    } else if (id === 'rsi_macd_div' || id === 'macd_12_26_9') {
      verdict = 'False Momentum Confirmation';
      reason = `Printed ${entryItem.badge} at Entry, but histogram/momentum rolled over to ${slItem.badge} at SL Hit.`;
    } else if (id === 'vwap_vol' || id === 'vpvr_profile' || id === 'cvd_obv' || id === 'delta_river' || id === 'footprint_imbalance' || id === 'footprint_absorption') {
      verdict = flipped ? 'Orderflow / Volume Reversal' : 'Absorption Failure';
      reason = flipped
        ? `Flow favored ${direction} (${entryItem.badge}) at Entry before aggressive counter-flow flipped it to ${slItem.badge}.`
        : `Volume/POC thesis (${entryItem.badge}) failed to hold support/resistance as price swept SL (${slItem.badge}).`;
    } else if (id === 'smc_structure' || id === 'smc_zones' || id === 'daily_weekly_pivots' || id === 'price_action_sweep') {
      verdict = 'Structure Sweep / Failed Level';
      reason = `SMC/Price Action read ${entryItem.badge} at Entry, but liquidity sweep invalidated the level (${slItem.badge} at SL).`;
    } else if (id.startsWith('ai_')) {
      verdict = flipped ? 'Quant Model Flipped' : 'Model Misread Regime';
      reason = `AI/Quant score backed ${direction} (${entryItem.badge}) at Entry; shifted to ${slItem.badge} by SL Hit.`;
    } else {
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry, but failed to protect against SL move (${slItem.badge}).`;
    }

    return {
      id,
      name: slItem.name || entryItem.name,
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
      name: slItem.name || entryItem.name,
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
      name: slItem.name || entryItem.name,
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
    };
  }

  return {
    id,
    name: slItem.name || entryItem.name,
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

  // 2. Locate SL Breach Candle Index after Entry
  let slIdx = candles.length > 0 ? candles.length - 1 : 0;
  let detectedBreach = false;

  if (candles.length > 0) {
    const searchStart = Math.min(candles.length - 1, entryIdx);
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

  // 3. Measure Price Path between Entry and SL Hit (MFE, MAE, Wick vs Close, Swing Sweep)
  const windowStart = Math.min(entryIdx, slIdx);
  const windowEnd = Math.max(entryIdx, slIdx);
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

  // 4. Evaluate All Indicators at ENTRY and at SL HIT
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
  const atrExpansionRatio =
    entryAtrPct > 0 ? slAtrPct / entryAtrPct : 1;

  // BTC correlation move during [entryTime .. slTime]
  let btcMovePct: number | null = null;
  if (symbol !== 'BTCUSDT' && btcCandles.length > 10 && entryCandle && slCandle) {
    const bStart = btcCandles.find((b) => b.time >= entryCandle.time) || btcCandles[Math.max(0, btcCandles.length - 10)];
    const bEnd =
      [...btcCandles].reverse().find((b) => b.time <= slCandle.time) ||
      btcCandles[btcCandles.length - 1];
    if (bStart && bEnd && bStart.close > 0) {
      btcMovePct = ((bEnd.close - bStart.close) / bStart.close) * 100;
    }
  }

  // 5. Cross-Reference All Active Indicators (from Indicators tab enabledMap)
  const storedSnapshotMap = new Map(
    (signal.entryIndicatorSnapshot || []).map((s) => [s.id, s])
  );
  const slItemsList = slEval?.items || entryEval?.items || [];
  const entryReplayMap = new Map(
    (entryEval?.items || []).map((item) => [item.id, item])
  );

  const enabledIdSet = signal.enabledIndicatorIdsAtEntry?.length
    ? new Set(signal.enabledIndicatorIdsAtEntry)
    : null;

  const activeAuditItems: FaultyIndicatorAuditItem[] = [];
  for (const slItem of slItemsList) {
    const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, slItem.id);
    const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(slItem.id) : isCurrentlyEnabled;
    if (!isCurrentlyEnabled && !wasEnabledAtEntry) continue;

    const stored = storedSnapshotMap.get(slItem.id);
    const replayEntry = entryReplayMap.get(slItem.id);

    const entryItem: EvaluatedIndicatorItem = stored
      ? {
          id: stored.id,
          name: stored.name || slItem.name,
          category: (stored.category as EvaluatedIndicatorItem['category']) || slItem.category,
          signal: stored.signal,
          badge: stored.badge,
          reading: stored.reading,
          detail: replayEntry?.detail || slItem.detail,
        }
      : replayEntry || slItem;

    activeAuditItems.push(
      classifyAndExplainIndicator({
        direction: signal.direction,
        entryItem,
        slItem,
      })
    );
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
    activeIndicatorCount: activeAuditItems.length,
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
