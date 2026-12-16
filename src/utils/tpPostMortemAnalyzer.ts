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
  riskDistancePct: number;
  achievedRr: number;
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
  reconstructionMode: 'STORED_SNAPSHOT' | 'EXACT_CANDLE_REPLAY' | 'NEAREST_LOOKBACK';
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

function classifyAndExplainWinningIndicator(params: {
  direction: 'LONG' | 'SHORT';
  entryItem: EvaluatedIndicatorItem;
  tpItem: EvaluatedIndicatorItem;
  highestTpLevel: number;
}): WinningIndicatorAuditItem {
  const { direction, entryItem, tpItem, highestTpLevel } = params;
  const favorableSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const opposingSignal: 'BULLISH' | 'BEARISH' = direction === 'LONG' ? 'BEARISH' : 'BULLISH';

  const id = tpItem.id || entryItem.id;
  const heldDirection = tpItem.signal === favorableSignal;

  if (entryItem.signal === favorableSignal) {
    let verdict = 'Accurate Entry Confirmation';
    let reason = '';

    if (id === 'ema_ribbon' || id === 'supertrend' || id === 'ichimoku' || id === 'hma_trend') {
      verdict = heldDirection ? 'Trend Alignment Held' : 'Initial Trend Thrust -> TP';
      reason = heldDirection
        ? `Identified ${entryItem.badge} at Entry and stayed ${tpItem.badge} smoothly through TP${highestTpLevel}.`
        : `Captured initial ${direction} trend break (${entryItem.badge}) to hit TP${highestTpLevel} before cooling (${tpItem.badge}).`;
    } else if (id === 'rsi_14' || id === 'stoch_rsi' || id === 'cci_20' || id === 'williams_r' || id === 'mfi_14') {
      verdict = heldDirection ? 'Momentum Follow-Through' : 'Momentum Thrust Delivered';
      reason = heldDirection
        ? `Confirmed ${direction} momentum (${entryItem.badge}) at Entry and expanded cleanly to ${tpItem.badge} at TP${highestTpLevel}.`
        : `Provided accurate ${direction} momentum launch (${entryItem.badge}) into TP${highestTpLevel} (${tpItem.badge}).`;
    } else if (id === 'rsi_macd_div' || id === 'macd_12_26_9') {
      verdict = 'MACD Momentum Confirmed';
      reason = `Signaled ${entryItem.badge} at Entry and powered price continuation to TP${highestTpLevel} (${tpItem.badge}).`;
    } else if (
      id === 'vwap_vol' ||
      id === 'vpvr_profile' ||
      id === 'cvd_obv' ||
      id === 'delta_river' ||
      id === 'footprint_imbalance' ||
      id === 'footprint_absorption'
    ) {
      verdict = 'Orderflow / Volume Expansion';
      reason = `Orderflow backed ${direction} (${entryItem.badge}) at Entry and sustained directional flow through TP${highestTpLevel} (${tpItem.badge}).`;
    } else if (id === 'smc_structure' || id === 'smc_zones' || id === 'daily_weekly_pivots' || id === 'price_action_sweep') {
      verdict = 'SMC / Structure Target Hit';
      reason = `Detected valid ${direction} structure (${entryItem.badge}) at Entry, guiding price straight into TP${highestTpLevel} liquidity (${tpItem.badge}).`;
    } else if (id.startsWith('ai_')) {
      verdict = 'Quant Model Accurate';
      reason = `AI/Quant score aligned ${direction} (${entryItem.badge}) at Entry and tracked to ${tpItem.badge} at TP${highestTpLevel}.`;
    } else {
      reason = `Confirmed ${direction} (${entryItem.badge}) at Entry and validated the winning path to TP${highestTpLevel} (${tpItem.badge}).`;
    }

    return {
      id,
      name: tpItem.name || entryItem.name,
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
    };
  }

  if (entryItem.signal === opposingSignal || entryItem.signal === 'BLOCKED') {
    const verdict =
      entryItem.signal === 'BLOCKED'
        ? 'Over-Conservative Veto'
        : `False Counter-${direction} Read`;
    const reason =
      entryItem.signal === 'BLOCKED'
        ? `Issued a BLOCKED warning (${entryItem.badge}) at Entry, yet price still hit TP${highestTpLevel} (${tpItem.badge}).`
        : `Signaled ${entryItem.signal} (${entryItem.badge}) against the winning ${direction} move at Entry; read ${tpItem.badge} at TP${highestTpLevel}.`;

    return {
      id,
      name: tpItem.name || entryItem.name,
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
    };
  }

  return {
    id,
    name: tpItem.name || entryItem.name,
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
  const entryPrice = Number(signal.entryPrice || signal.entry || 1);
  const stopLoss = Number(signal.originalStopLoss ?? signal.stopLoss ?? entryPrice);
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

  // 1. Locate Entry Candle Index
  let entryIdx = candles.length > 0 ? Math.max(0, candles.length - 12) : 0;
  let reconstructionMode: TpPostMortemReport['reconstructionMode'] = signal.entryIndicatorSnapshot?.length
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
        entryIdx = Math.min(candles.length - 1, Math.max(foundIdx, Math.min(65, candles.length - 1)));
      }
    } else if (candles.length >= 80) {
      entryIdx = Math.min(candles.length - 2, 85);
    }
  }

  // 2. Locate TP1 Hit & Highest TP Hit Candle Indices from real candle history after Entry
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

  if (candles.length > 0) {
    const searchStart = Math.min(candles.length - 1, entryIdx);
    const orderedTps = tpTargets
      .filter((t) => Number(t.price) > 0)
      .sort((a, b) => a.level - b.level);

    for (let i = searchStart; i < candles.length; i++) {
      const c = candles[i];
      const hitTp1Here = isLong ? c.high >= tp1Price : c.low <= tp1Price;
      if (!detectedTp1 && hitTp1Here) {
        tp1Idx = i;
        detectedTp1 = true;
      }

      for (const tp of orderedTps) {
        const hitThisTp = isLong ? c.high >= Number(tp.price) : c.low <= Number(tp.price);
        if (hitThisTp && tp.level >= detectedHighestLevel) {
          detectedHighestLevel = tp.level;
          detectedHighestPrice = Number(tp.price);
          highestTpIdx = i;
          detectedHighestTimestamp = c.time;
        } else if (hitThisTp && tp.level === detectedHighestLevel && highestTpIdx === candles.length - 1 && !detectedHighestTimestamp) {
          highestTpIdx = i;
          detectedHighestTimestamp = c.time;
        }
      }
    }

    if (!detectedTp1 && tpTargets[0]?.hitTimestamp) {
      let closestIdx = tp1Idx;
      let minDiff = Infinity;
      for (let i = searchStart; i < candles.length; i++) {
        const diff = Math.abs(candles[i].time - tpTargets[0].hitTimestamp);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      tp1Idx = closestIdx;
    }

    if (highestTpIdx < tp1Idx) {
      highestTpIdx = tp1Idx;
    }
  }

  const tpCandle = candles[highestTpIdx] || candles[tp1Idx];
  const entryCandle = candles[entryIdx];
  const tpHitAt =
    detectedHighestTimestamp ||
    highestSignalTp?.hitTimestamp ||
    tpTargets[0]?.hitTimestamp ||
    (tpCandle ? tpCandle.time : Date.now());

  const highestTpPrice = Number.isFinite(detectedHighestPrice) && detectedHighestPrice > 0
    ? detectedHighestPrice
    : fallbackLivePrice || tp1Price;

  // 3. Measure Price Path between Entry and Highest TP Hit (MFE, MAE, Body Conviction)
  const windowStart = Math.min(entryIdx, highestTpIdx);
  const windowEnd = Math.max(entryIdx, highestTpIdx);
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

  const riskDistancePct = Math.max(
    0.01,
    (Math.abs(entryPrice - stopLoss) / Math.max(entryPrice, 1e-9)) * 100
  );
  const actualGainPct = isLong
    ? ((highestTpPrice - entryPrice) / Math.max(entryPrice, 1e-9)) * 100
    : ((entryPrice - highestTpPrice) / Math.max(entryPrice, 1e-9)) * 100;
  const leveragedGainRoiPct = actualGainPct * leverage;
  const achievedRr = actualGainPct / riskDistancePct;

  let breakoutCandleBodyRatio = 0;
  let closedBeyondTp = false;
  if (tpCandle) {
    const range = Math.max(tpCandle.high - tpCandle.low, 1e-9);
    const body = Math.abs(tpCandle.close - tpCandle.open);
    breakoutCandleBodyRatio = Math.min(1, Math.max(0, body / range));
    closedBeyondTp = isLong ? tpCandle.close >= tp1Price : tpCandle.close <= tp1Price;
  }

  // 4. Evaluate All Indicators at ENTRY and at TP HIT
  const entrySlice = candles.slice(0, Math.max(1, entryIdx + 1));
  const tpSlice = candles.slice(0, Math.max(1, highestTpIdx + 1));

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

  // 5. Cross-Reference All Active Indicators
  const storedSnapshotMap = new Map(
    (signal.entryIndicatorSnapshot || []).map((s) => [s.id, s])
  );
  const tpItemsList = tpEval?.items || entryEval?.items || [];
  const entryReplayMap = new Map(
    (entryEval?.items || []).map((item) => [item.id, item])
  );

  const enabledIdSet = signal.enabledIndicatorIdsAtEntry?.length
    ? new Set(signal.enabledIndicatorIdsAtEntry)
    : null;

  const activeAuditItems: WinningIndicatorAuditItem[] = [];
  for (const tpItem of tpItemsList) {
    const isCurrentlyEnabled = isIndicatorEnabled(enabledMap, tpItem.id);
    const wasEnabledAtEntry = enabledIdSet ? enabledIdSet.has(tpItem.id) : isCurrentlyEnabled;
    if (!isCurrentlyEnabled && !wasEnabledAtEntry) continue;

    const stored = storedSnapshotMap.get(tpItem.id);
    const replayEntry = entryReplayMap.get(tpItem.id);

    const entryItem: EvaluatedIndicatorItem = stored
      ? {
          id: stored.id,
          name: stored.name || tpItem.name,
          category: (stored.category as EvaluatedIndicatorItem['category']) || tpItem.category,
          signal: stored.signal,
          badge: stored.badge,
          reading: stored.reading,
          detail: replayEntry?.detail || tpItem.detail,
        }
      : replayEntry || tpItem;

    activeAuditItems.push(
      classifyAndExplainWinningIndicator({
        direction: signal.direction,
        entryItem,
        tpItem,
        highestTpLevel: detectedHighestLevel,
      })
    );
  }

  const confirmedIndicators = activeAuditItems.filter(
    (a) => a.classification === 'CONFIRMED'
  );
  const opposedIndicators = activeAuditItems.filter(
    (a) => a.classification === 'OPPOSED'
  );
  const neutralIndicators = activeAuditItems.filter(
    (a) => a.classification === 'NEUTRAL'
  );

  // 6. Diagnose "Why the Signal Won"
  const successDrivers: TpSuccessDriver[] = [];
  const candlesToTp = Math.max(1, windowEnd - windowStart + 1);
  const durationMs = Math.max(0, tpHitAt - createdAt);

  if (detectedHighestLevel >= 2) {
    successDrivers.push({
      id: 'runner_extension',
      title: `Multi-Tier Runner Extension (TP${detectedHighestLevel})`,
      impact: 'HIGH',
      metricLabel: `TP${detectedHighestLevel} · +${leveragedGainRoiPct.toFixed(1)}% ROI`,
      explanation: `Price cleared TP1 ($${formatSignalPrice(tp1Price)}) and continued running cleanly to TP${detectedHighestLevel} ($${formatSignalPrice(highestTpPrice)}), achieving ${achievedRr.toFixed(2)}R.`,
    });
  }

  if (candlesToTp <= 5) {
    successDrivers.push({
      id: 'fast_momentum_expansion',
      title: 'Immediate Impulse Expansion After Entry',
      impact: 'HIGH',
      metricLabel: `${candlesToTp} bar${candlesToTp === 1 ? '' : 's'} · +${mfePct.toFixed(2)}% MFE`,
      explanation: `Setup delivered rapid follow-through, reaching TP${detectedHighestLevel} within ${candlesToTp} ${timeframe} candle${candlesToTp === 1 ? '' : 's'} (+${actualGainPct.toFixed(2)}% spot).`,
    });
  }

  if (maePct <= Math.max(0.35, riskDistancePct * 0.3)) {
    successDrivers.push({
      id: 'precision_low_drawdown',
      title: 'Sniper Precision Entry (Minimal Drawdown)',
      impact: 'HIGH',
      metricLabel: `-${maePct.toFixed(2)}% MAE`,
      explanation: `Trade experienced only -${maePct.toFixed(2)}% adverse excursion against a ${riskDistancePct.toFixed(2)}% structural SL before accelerating into profit.`,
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
      explanation: `Price respected structural support/resistance and reached TP${detectedHighestLevel} ($${formatSignalPrice(highestTpPrice)}) over ${candlesToTp} ${timeframe} bars.`,
    });
  }

  const topDriver = successDrivers[0];
  const primaryWinTitle = topDriver.title;
  const primaryWinSummary = `${pairLabel} ${signal.direction} (${timeframe.toUpperCase()}) hit TP${detectedHighestLevel} at $${formatSignalPrice(highestTpPrice)} (+${actualGainPct.toFixed(2)}% spot / +${leveragedGainRoiPct.toFixed(1)}% ROI at ${leverage}x) with -${maePct.toFixed(2)}% max drawdown. ${topDriver.explanation}`;

  // 7. Build Price Path for Trajectory SVG
  const pathStart = Math.max(0, windowStart - 4);
  const pathEnd = Math.min(candles.length - 1, windowEnd + 2);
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
      isTp1Hit: absIdx === tp1Idx,
      isHighestTpHit: absIdx === highestTpIdx,
    };
  });

  const dataNote =
    reconstructionMode === 'STORED_SNAPSHOT'
      ? `Entry values loaded from exact generation snapshot · TP${detectedHighestLevel} Hit evaluated live on ${candles.length} ${timeframe} candles.`
      : reconstructionMode === 'EXACT_CANDLE_REPLAY'
      ? `Replayed exact historical ${timeframe} candles at Entry (${formatCompactTime(entryCandle?.time || createdAt)}) vs. TP${detectedHighestLevel} Hit (${formatCompactTime(tpCandle?.time || tpHitAt)}).`
      : `Signal predates the latest ${candles.length}-bar ${timeframe} window — analyzed against nearest available ${timeframe} structure & live TP state.`;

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
    riskDistancePct,
    achievedRr,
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
 * Automatically reinforces indicator vote weights once per winning signal:
 * - Boosts voting weight (+0.15x, max 5.0x) for indicators that confirmed the winning TP setup.
 * - Slightly trims weight (-0.1x, min 0.5x) for indicators that falsely vetoed/opposed a winning setup.
 */
export function applyTpPostMortemSelfLearningWeights(report: TpPostMortemReport): void {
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
      const nextWeight = Math.min(5.0, Number((currentWeight + 0.15).toFixed(2)));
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
      const nextWeight = Math.max(0.5, Number((currentWeight - 0.1).toFixed(2)));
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
