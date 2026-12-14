import {
  TechnicalCandle,
  TechnicalConfluenceReport,
  evaluatePureTechnicalConfluence,
  formatTechnicalNumber,
} from './technicalEngine';
import {
  InstitutionalIndicatorData,
  calculateInstitutionalIndicators,
} from './institutionalIndicators';
import {
  AiIndicatorSuiteResult,
  computeAiIndicatorSuite,
} from './aiIndicatorsEngine';
import { SMCAnalysisResult, analyzeSMC } from './smcEngine';
import {
  OrderflowFootprintReport,
  analyzeOrderflowFootprint,
} from './orderflowFootprintEngine';
import { formatSignalPrice } from './signalCenterStore';
import { isIndicatorEnabled } from './indicatorRegistry';
import { DiscoveredPair } from '../services/multiExchangeFeed';

export type IndicatorCategoryName =
  | 'Trend & Moving Averages'
  | 'Oscillators & Volatility'
  | 'Volume, VPVR & Orderflow'
  | 'SMC & Pivots'
  | 'Confluence Checks'
  | 'AI & Quantitative Suite';

export const INDICATOR_CATEGORY_SHORT: Record<IndicatorCategoryName, string> = {
  'Trend & Moving Averages': 'Trend',
  'Oscillators & Volatility': 'Osc',
  'Volume, VPVR & Orderflow': 'Vol/OF',
  'SMC & Pivots': 'SMC',
  'Confluence Checks': 'Conf',
  'AI & Quantitative Suite': 'AI/ML',
};

export const INDICATOR_CATEGORY_ORDER: IndicatorCategoryName[] = [
  'Trend & Moving Averages',
  'Oscillators & Volatility',
  'Volume, VPVR & Orderflow',
  'SMC & Pivots',
  'Confluence Checks',
  'AI & Quantitative Suite',
];

export interface EvaluatedIndicatorItem {
  id: string;
  name: string;
  category: IndicatorCategoryName;
  signal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  badge: string;
  reading: string;
  detail: string;
}

export interface CategoryConsensus {
  category: IndicatorCategoryName;
  shortLabel: string;
  bull: number;
  bear: number;
  neutral: number;
  blocked: number;
  total: number;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface IndicatorAggregateResult {
  bullVotes: number;
  bearVotes: number;
  neutralVotes: number;
  blockedVotes: number;
  enabledCount: number;
  totalCount: number;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  confidence: number;
  qualifiesOver65: boolean;
  tier?: 'SNIPER' | 'HIGH_PROBABILITY' | 'WAIT';
  hasSqueeze: boolean;
  categorySummary: CategoryConsensus[];
  topDrivers: EvaluatedIndicatorItem[];
}

export interface ScannedCoinRawBundle {
  symbol: string;
  timeframe: string;
  scannedAt: number;
  sourceUsed: string;
  livePrice: number;
  change24hPct: number;
  quoteVolume24h: number;
  candles: TechnicalCandle[];
  report: TechnicalConfluenceReport;
  institutionalData: InstitutionalIndicatorData;
  aiSuite: AiIndicatorSuiteResult;
  smcResult: SMCAnalysisResult;
  orderflowReport: OrderflowFootprintReport;
  allIndicators: EvaluatedIndicatorItem[];
}

export const SIGNAL_CONFIDENCE_THRESHOLD = 66;
export const SNIPER_CONFIDENCE_THRESHOLD = 75;

/**
 * Shared live scan cache keyed by `${symbol}_${timeframe}` so Scanner and Analytics tabs
 * share real-time analyzed coins and recalculate instantly when Indicators ON/OFF change.
 */
export const sharedMarketScanCache = new Map<string, ScannedCoinRawBundle>();

export function buildEvaluatedIndicatorItems(params: {
  report: TechnicalConfluenceReport;
  institutionalData?: InstitutionalIndicatorData;
  aiSuite?: AiIndicatorSuiteResult;
  smcResult?: SMCAnalysisResult;
  orderflowReport?: OrderflowFootprintReport;
}): EvaluatedIndicatorItem[] {
  const { report, institutionalData, aiSuite, smcResult, orderflowReport } = params;
  const items: EvaluatedIndicatorItem[] = [];
  const checks = report?.advancedTech?.checks || [];
  const pillars = report?.pillars || [];

  const supertrendCheck = checks.find((c) => c.key === 'supertrend');
  const ichimokuCheck = checks.find((c) => c.key === 'ichimoku');
  const squeezeCheck = checks.find((c) => c.key === 'ttm_squeeze');
  const rsiMacdDivCheck = checks.find((c) => c.key === 'rsi_macd_div');
  const cvdObvCheck = checks.find((c) => c.key === 'cvd_obv');
  const pivotsCheck = checks.find((c) => c.key === 'daily_weekly_pivots');

  const emaPillar = pillars.find((p) => p.key === 'ema_ribbon');
  const adxPillar = pillars.find((p) => p.key === 'adx_filter');
  const vwapVolPillar = pillars.find((p) => p.key === 'vwap_vol');
  const atrPillar = pillars.find((p) => p.key === 'atr_sizing');

  const rsiVal = Number.isFinite(report?.rsi14) ? report.rsi14 : 50;
  const adxVal = Number.isFinite(report?.adx14) ? report.adx14 : 0;
  const volRatio = Number.isFinite(report?.volumeRatio) ? report.volumeRatio : 0;
  const atrPct = Number.isFinite(report?.atrPct) ? report.atrPct : 0;

  // 1. Trend & Moving Averages
  items.push({
    id: 'ema_ribbon',
    name: 'EMA Ribbon (20 / 50 / 200)',
    category: 'Trend & Moving Averages',
    signal:
      report.emaAlignment === 'BULLISH'
        ? 'BULLISH'
        : report.emaAlignment === 'BEARISH'
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: report.emaAlignment,
    reading:
      emaPillar?.reading ||
      `EMA20 ${formatSignalPrice(report.ema20)} · EMA50 ${formatSignalPrice(report.ema50)} · EMA200 ${formatSignalPrice(report.ema200)}`,
    detail: 'Trend alignment across short, medium, and macro exponential moving averages.',
  });

  items.push({
    id: 'supertrend',
    name: 'Supertrend (10, 3)',
    category: 'Trend & Moving Averages',
    signal:
      supertrendCheck?.status === 'bullish' || institutionalData?.supertrendDirection === 'BULLISH'
        ? 'BULLISH'
        : supertrendCheck?.status === 'bearish' || institutionalData?.supertrendDirection === 'BEARISH'
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: supertrendCheck?.badge || institutionalData?.supertrendDirection || 'WAIT',
    reading:
      supertrendCheck?.reading ||
      (institutionalData
        ? `${institutionalData.supertrendDirection} @ $${formatSignalPrice(institutionalData.supertrendLevel)}`
        : 'ATR Trailing Trend'),
    detail: 'Volatility-adjusted trend direction and trailing stop flip level.',
  });

  items.push({
    id: 'adx_filter',
    name: 'ADX (14) Trend Strength (+DI / -DI)',
    category: 'Trend & Moving Averages',
    signal:
      adxVal >= 20
        ? report.diPlus14 > report.diMinus14
          ? 'BULLISH'
          : 'BEARISH'
        : 'NEUTRAL',
    badge: `ADX ${adxVal.toFixed(1)}`,
    reading:
      adxPillar?.reading ||
      `ADX ${adxVal.toFixed(1)} · +DI ${report.diPlus14.toFixed(1)} / -DI ${report.diMinus14.toFixed(1)}`,
    detail:
      adxVal >= 25
        ? 'Strong directional trend confirmed.'
        : adxVal >= 18
        ? 'Active developing trend.'
        : 'Low trend strength / chop zone.',
  });

  items.push({
    id: 'ichimoku',
    name: 'Ichimoku Kumo Cloud & TK Cross',
    category: 'Trend & Moving Averages',
    signal:
      ichimokuCheck?.status === 'bullish' || institutionalData?.ichimokuStatus === 'BULLISH'
        ? 'BULLISH'
        : ichimokuCheck?.status === 'bearish' || institutionalData?.ichimokuStatus === 'BEARISH'
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: ichimokuCheck?.badge || institutionalData?.ichimokuStatus || 'IN CLOUD',
    reading:
      ichimokuCheck?.reading ||
      (institutionalData
        ? `Cloud ${institutionalData.ichimokuStatus} · TK ${institutionalData.tkCross}`
        : 'Kumo Equilibrium'),
    detail: 'Price position relative to Senkou Span A/B Kumo cloud and Tenkan/Kijun cross.',
  });

  // 2. Oscillators & Volatility (Bidirectional: momentum + oversold bounce / overbought rejection)
  const rsiSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    (rsiVal >= 51 && rsiVal <= 74) || (rsiVal <= 38 && (report.direction === 'LONG' || report.macdRising))
      ? 'BULLISH'
      : (rsiVal <= 49 && rsiVal >= 24) || (rsiVal >= 62 && (report.direction === 'SHORT' || report.macdFalling))
      ? 'BEARISH'
      : 'NEUTRAL';
  items.push({
    id: 'rsi_14',
    name: 'Relative Strength Index (RSI 14)',
    category: 'Oscillators & Volatility',
    signal: rsiSignal,
    badge: `RSI ${rsiVal.toFixed(1)}`,
    reading: report.momentumLine || `RSI(14) ${rsiVal.toFixed(1)}`,
    detail:
      rsiVal >= 62
        ? 'Overbought resistance rejection zone.'
        : rsiVal <= 38
        ? 'Oversold support bounce zone.'
        : 'Balanced directional momentum.',
  });

  items.push({
    id: 'macd_12_26_9',
    name: 'MACD (12, 26, 9)',
    category: 'Oscillators & Volatility',
    signal:
      report.macdHistogram > 0 && report.macdRising
        ? 'BULLISH'
        : report.macdHistogram < 0 && report.macdFalling
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: report.macdStateLabel || 'NEUTRAL',
    reading: `Hist ${formatTechnicalNumber(report.macdHistogram)} · ${report.macdStateLabel}`,
    detail: 'MACD line vs Signal crossover and histogram expansion slope.',
  });

  if (institutionalData) {
    items.push({
      id: 'mfi_14',
      name: 'Money Flow Index (MFI 14)',
      category: 'Oscillators & Volatility',
      signal:
        institutionalData.mfi14 >= 55
          ? 'BULLISH'
          : institutionalData.mfi14 <= 45
          ? 'BEARISH'
          : 'NEUTRAL',
      badge: `MFI ${institutionalData.mfi14.toFixed(1)}`,
      reading: `Volume-weighted RSI ${institutionalData.mfi14.toFixed(1)} / 100`,
      detail: institutionalData.mfi14 > 50 ? 'Net positive money inflow.' : 'Net negative capital outflow.',
    });
  }

  items.push({
    id: 'rsi_macd_div',
    name: 'RSI / MACD Divergence Detector',
    category: 'Oscillators & Volatility',
    signal:
      rsiMacdDivCheck?.status === 'bullish'
        ? 'BULLISH'
        : rsiMacdDivCheck?.status === 'bearish'
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: rsiMacdDivCheck?.badge || 'CLEAR',
    reading: rsiMacdDivCheck?.reading || 'Scanning swing pivots for divergence',
    detail: rsiMacdDivCheck?.detail || 'Checks hidden & regular momentum divergences across recent pivots.',
  });

  items.push({
    id: 'ttm_squeeze',
    name: 'TTM Squeeze (BB 20,2 vs KC)',
    category: 'Oscillators & Volatility',
    signal:
      squeezeCheck?.status === 'bullish'
        ? 'BULLISH'
        : squeezeCheck?.status === 'bearish'
        ? 'BEARISH'
        : squeezeCheck?.status === 'blocked'
        ? 'BLOCKED'
        : 'NEUTRAL',
    badge: squeezeCheck?.badge || (institutionalData?.ttmSqueeze ? 'SQUEEZE' : 'CLEAR'),
    reading: squeezeCheck?.reading || 'Bollinger Band / Keltner Channel volatility compression',
    detail: squeezeCheck?.detail || 'Identifies volatility coiling prior to directional expansion.',
  });

  items.push({
    id: 'atr_sizing',
    name: 'Average True Range (ATR 14)',
    category: 'Oscillators & Volatility',
    signal:
      atrPct >= 0.25 && atrPct <= 4.5
        ? report.direction === 'SHORT'
          ? 'BEARISH'
          : report.direction === 'LONG'
          ? 'BULLISH'
          : 'NEUTRAL'
        : 'NEUTRAL',
    badge: `${atrPct.toFixed(2)}% ATR`,
    reading: atrPillar?.reading || `ATR ${formatTechnicalNumber(report.atr14)} (${atrPct.toFixed(2)}% per bar)`,
    detail: 'Volatility range used for dynamic stop-loss placement and target scaling.',
  });

  // 3. Volume, VPVR & Orderflow
  items.push({
    id: 'vwap_vol',
    name: 'Volume vs 20-SMA & Session VWAP',
    category: 'Volume, VPVR & Orderflow',
    signal: volRatio < 0.85 ? 'BLOCKED' : report.aboveVwap ? 'BULLISH' : 'BEARISH',
    badge: `${volRatio.toFixed(2)}x · ${report.aboveVwap ? 'ABOVE VWAP' : 'BELOW VWAP'}`,
    reading: vwapVolPillar?.reading || `VWAP $${formatSignalPrice(report.vwap)} · Vol ${volRatio.toFixed(2)}x Avg`,
    detail: 'Institutional fair value VWAP bias with minimum 0.85x volume confirmation gate.',
  });

  if (institutionalData) {
    items.push({
      id: 'vpvr_profile',
      name: 'Volume Profile (VPVR POC / VAH / VAL)',
      category: 'Volume, VPVR & Orderflow',
      signal:
        report.closePrice > institutionalData.poc
          ? 'BULLISH'
          : report.closePrice < institutionalData.poc
          ? 'BEARISH'
          : 'NEUTRAL',
      badge: orderflowReport?.priceLocationInVa?.replace(/_/g, ' ') || 'VPVR',
      reading: `POC $${formatSignalPrice(institutionalData.poc)} · VAH $${formatSignalPrice(institutionalData.vah)} · VAL $${formatSignalPrice(institutionalData.val)}`,
      detail: 'High-volume Point of Control and Value Area High/Low support/resistance.',
    });
  }

  items.push({
    id: 'cvd_obv',
    name: 'CVD / OBV Aggressive Flow',
    category: 'Volume, VPVR & Orderflow',
    signal:
      cvdObvCheck?.status === 'bullish'
        ? 'BULLISH'
        : cvdObvCheck?.status === 'bearish'
        ? 'BEARISH'
        : 'NEUTRAL',
    badge: cvdObvCheck?.badge || 'NEUTRAL',
    reading: cvdObvCheck?.reading || 'Cumulative Volume Delta & OBV slope',
    detail: cvdObvCheck?.detail || 'Tracks aggressive market buy vs sell participation.',
  });

  if (orderflowReport) {
    items.push({
      id: 'delta_river',
      name: 'Delta River Net Delta & Slope',
      category: 'Volume, VPVR & Orderflow',
      signal:
        orderflowReport.deltaRiverSlope === 'BULLISH'
          ? 'BULLISH'
          : orderflowReport.deltaRiverSlope === 'BEARISH'
          ? 'BEARISH'
          : 'NEUTRAL',
      badge: orderflowReport.deltaRiverSlope,
      reading: `Latest Delta ${orderflowReport.latestCandleDeltaFormatted} · ${
        orderflowReport.dataMode === 'LIVE_AGG_TRADES' ? 'Live AggTrades' : 'Hybrid OHLCV'
      }`,
      detail: orderflowReport.summaryLine,
    });

    items.push({
      id: 'footprint_imbalance',
      name: 'Footprint 300% Stacked Imbalance',
      category: 'Volume, VPVR & Orderflow',
      signal:
        orderflowReport.stackedImbalanceType === 'STACKED_BUY'
          ? 'BULLISH'
          : orderflowReport.stackedImbalanceType === 'STACKED_SELL'
          ? 'BEARISH'
          : 'NEUTRAL',
      badge: orderflowReport.stackedImbalanceType.replace(/_/g, ' '),
      reading: `Max Ratio ${orderflowReport.maxImbalanceRatio.toFixed(1)}x · POC $${formatSignalPrice(
        orderflowReport.footprintPocPrice
      )}`,
      detail: 'Detects 3x+ stacked aggressive bid/ask walls in the footprint cluster.',
    });

    items.push({
      id: 'footprint_absorption',
      name: 'Orderflow Absorption & Trapped Traders',
      category: 'Volume, VPVR & Orderflow',
      signal:
        orderflowReport.absorptionSignal === 'BULLISH_ABSORPTION' ||
        orderflowReport.trappedTraders === 'TRAPPED_SHORTS'
          ? 'BULLISH'
          : orderflowReport.absorptionSignal === 'BEARISH_ABSORPTION' ||
            orderflowReport.trappedTraders === 'TRAPPED_LONGS'
          ? 'BEARISH'
          : 'NEUTRAL',
      badge:
        orderflowReport.absorptionSignal !== 'CLEAR'
          ? orderflowReport.absorptionSignal.replace(/_/g, ' ')
          : orderflowReport.trappedTraders.replace(/_/g, ' '),
      reading: `${orderflowReport.absorptionDetail} · ${orderflowReport.trappedDetail}`,
      detail: 'Identifies limit absorption walls and trapped breakout traders.',
    });
  }

  // 4. SMC & Pivots
  if (smcResult) {
    items.push({
      id: 'smc_structure',
      name: 'SMC Market Structure (BOS / CHoCH)',
      category: 'SMC & Pivots',
      signal:
        smcResult.marketTrend === 'BULLISH'
          ? 'BULLISH'
          : smcResult.marketTrend === 'BEARISH'
          ? 'BEARISH'
          : 'NEUTRAL',
      badge: `${smcResult.marketTrend} · ${smcResult.recentEvent}`,
      reading: `Market Structure ${smcResult.marketTrend} · Latest Break: ${smcResult.recentEvent}`,
      detail: 'Institutional Break of Structure (BOS) and Change of Character (CHoCH) detection.',
    });

    const unmitigated = smcResult.zones.filter((z) => !z.mitigated);
    const bullZones = unmitigated.filter((z) => z.type.startsWith('bullish')).length;
    const bearZones = unmitigated.filter((z) => z.type.startsWith('bearish')).length;
    items.push({
      id: 'smc_zones',
      name: 'SMC Order Blocks & Fair Value Gaps (FVG)',
      category: 'SMC & Pivots',
      signal: bullZones > bearZones ? 'BULLISH' : bearZones > bullZones ? 'BEARISH' : 'NEUTRAL',
      badge: `${unmitigated.length} Active Zones`,
      reading: `${bullZones} Bullish OB/FVG · ${bearZones} Bearish OB/FVG unmitigated`,
      detail: 'Active institutional demand/supply Order Blocks and imbalance Fair Value Gaps.',
    });
  }

  if (institutionalData) {
    items.push({
      id: 'daily_weekly_pivots',
      name: 'Daily & Weekly Institutional Pivots',
      category: 'SMC & Pivots',
      signal:
        pivotsCheck?.status === 'bullish'
          ? 'BULLISH'
          : pivotsCheck?.status === 'bearish'
          ? 'BEARISH'
          : report.closePrice >= institutionalData.pivots.pivot
          ? 'BULLISH'
          : 'BEARISH',
      badge:
        pivotsCheck?.badge ||
        (report.closePrice >= institutionalData.pivots.pivot ? 'ABOVE PIVOT' : 'BELOW PIVOT'),
      reading: `P $${formatSignalPrice(institutionalData.pivots.pivot)} · R1 $${formatSignalPrice(
        institutionalData.pivots.r1
      )} · S1 $${formatSignalPrice(institutionalData.pivots.s1)}`,
      detail: `R2 $${formatSignalPrice(institutionalData.pivots.r2)} / S2 $${formatSignalPrice(
        institutionalData.pivots.s2
      )} institutional pivot targets.`,
    });
  }

  // 5. Additional Confluence Checks
  const coreIds = new Set(items.map((i) => i.id));
  for (const chk of checks) {
    if (coreIds.has(chk.key)) continue;
    items.push({
      id: `check_${chk.key}`,
      name: chk.name,
      category: 'Confluence Checks',
      signal:
        chk.status === 'bullish'
          ? 'BULLISH'
          : chk.status === 'bearish'
          ? 'BEARISH'
          : chk.status === 'blocked'
          ? 'BLOCKED'
          : 'NEUTRAL',
      badge: chk.badge,
      reading: chk.reading,
      detail: chk.detail,
    });
  }

  // 6. AI & Quantitative Suite
  for (const mod of aiSuite?.modules || []) {
    items.push({
      id: `ai_${mod.key}`,
      name: mod.name,
      category: 'AI & Quantitative Suite',
      signal: mod.vote === 'BULL' ? 'BULLISH' : mod.vote === 'BEAR' ? 'BEARISH' : 'NEUTRAL',
      badge: `${mod.vote} ${mod.score}%`,
      reading: mod.reading,
      detail: mod.detail,
    });
  }

  return items;
}

export function aggregateIndicatorsWithEnabledMap(
  allIndicators: EvaluatedIndicatorItem[],
  enabledMap: Record<string, boolean>
): {
  enabledIndicators: EvaluatedIndicatorItem[];
  aggregate: IndicatorAggregateResult;
} {
  const enabledIndicators = allIndicators.filter((item) => isIndicatorEnabled(enabledMap, item.id));
  const bullVotes = enabledIndicators.filter((i) => i.signal === 'BULLISH').length;
  const bearVotes = enabledIndicators.filter((i) => i.signal === 'BEARISH').length;
  const blockedVotes = enabledIndicators.filter((i) => i.signal === 'BLOCKED').length;
  const neutralVotes = enabledIndicators.filter((i) => i.signal === 'NEUTRAL').length;
  const directionalTotal = bullVotes + bearVotes;

  let direction: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let confidence = 0;

  if (enabledIndicators.length > 0 && directionalTotal > 0) {
    const majority = Math.max(bullVotes, bearVotes);
    direction = bullVotes >= bearVotes ? 'LONG' : 'SHORT';
    const dominancePct = (majority / directionalTotal) * 100;
    const participationFactor = Math.min(
      1,
      directionalTotal / Math.max(3, enabledIndicators.length * 0.45)
    );
    const rawScore = dominancePct * (0.7 + 0.3 * participationFactor);
    const blockedPenalty = Math.min(15, blockedVotes * 4);
    confidence = Math.max(0, Math.min(98, Math.round(rawScore - blockedPenalty)));
  }

  const voteLead = Math.abs(bullVotes - bearVotes);
  const isSniperTier =
    confidence >= SNIPER_CONFIDENCE_THRESHOLD &&
    voteLead >= 3 &&
    blockedVotes <= 2 &&
    (direction === 'LONG' || direction === 'SHORT') &&
    enabledIndicators.length > 0;
  const isHighProbTier =
    confidence >= SIGNAL_CONFIDENCE_THRESHOLD &&
    voteLead >= 2 &&
    blockedVotes <= 2 &&
    (direction === 'LONG' || direction === 'SHORT') &&
    enabledIndicators.length > 0;
  const qualifiesOver65 = isSniperTier || isHighProbTier;
  const tier: 'SNIPER' | 'HIGH_PROBABILITY' | 'WAIT' = isSniperTier
    ? 'SNIPER'
    : isHighProbTier
    ? 'HIGH_PROBABILITY'
    : 'WAIT';

  const categorySummary: CategoryConsensus[] = INDICATOR_CATEGORY_ORDER.map((category) => {
    const subset = enabledIndicators.filter((i) => i.category === category);
    const bull = subset.filter((i) => i.signal === 'BULLISH').length;
    const bear = subset.filter((i) => i.signal === 'BEARISH').length;
    const neutral = subset.filter((i) => i.signal === 'NEUTRAL').length;
    const blocked = subset.filter((i) => i.signal === 'BLOCKED').length;
    const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
      bull > bear && bull >= 1 ? 'BULLISH' : bear > bull && bear >= 1 ? 'BEARISH' : 'NEUTRAL';

    return {
      category,
      shortLabel: INDICATOR_CATEGORY_SHORT[category],
      bull,
      bear,
      neutral,
      blocked,
      total: subset.length,
      bias,
    };
  }).filter((c) => c.total > 0);

  const squeezeInd = enabledIndicators.find((i) => i.id === 'ttm_squeeze');
  const hasSqueeze = Boolean(
    squeezeInd &&
      (/SQUEEZE|COIL|FIRE/i.test(squeezeInd.badge) || /squeeze/i.test(squeezeInd.reading))
  );

  const targetSig = direction === 'SHORT' ? 'BEARISH' : 'BULLISH';
  const topDrivers = enabledIndicators
    .filter((i) => i.signal === targetSig)
    .slice(0, 3);

  return {
    enabledIndicators,
    aggregate: {
      bullVotes,
      bearVotes,
      neutralVotes,
      blockedVotes,
      enabledCount: enabledIndicators.length,
      totalCount: allIndicators.length,
      direction,
      confidence,
      qualifiesOver65,
      tier,
      hasSqueeze,
      categorySummary,
      topDrivers,
    },
  };
}

/**
 * Runs ALL institutional, technical, SMC, orderflow, and AI quantitative engines on real OHLCV candles
 * for any crypto coin in the market.
 */
export function analyzeCoinWithAllIndicators(params: {
  pair: DiscoveredPair;
  timeframe: string;
  candles: TechnicalCandle[];
  sourceUsed: string;
  btcCandles15m?: TechnicalCandle[];
  btcCandles1h?: TechnicalCandle[];
  candles1h?: TechnicalCandle[];
  candles4h?: TechnicalCandle[];
}): ScannedCoinRawBundle {
  const { pair, timeframe, candles, sourceUsed, btcCandles15m, btcCandles1h, candles1h, candles4h } = params;
  const lastCandle = candles[candles.length - 1];
  const livePrice = lastCandle?.close || pair.markPrice || 0;

  const orderflowReport = analyzeOrderflowFootprint({
    symbol: pair.symbol,
    timeframe,
    candles,
    perpMarkPrice: livePrice,
    sourceLabel: sourceUsed,
  });

  const report = evaluatePureTechnicalConfluence({
    symbol: pair.symbol,
    timeframe,
    candles,
    btcCandles15m: btcCandles15m && btcCandles15m.length >= 55 ? btcCandles15m : undefined,
    btcCandles1h: btcCandles1h && btcCandles1h.length >= 55 ? btcCandles1h : undefined,
    candles1h: candles1h && candles1h.length >= 55 ? candles1h : undefined,
    candles4h: candles4h && candles4h.length >= 55 ? candles4h : undefined,
    perpMarkPrice: livePrice,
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
    symbol: pair.symbol,
    timeframe,
    candles,
    btcCandles: btcCandles1h && btcCandles1h.length >= 55 ? btcCandles1h : undefined,
    crossExchangePrices: pair.prices,
  });

  const allIndicators = buildEvaluatedIndicatorItems({
    report,
    institutionalData,
    aiSuite,
    smcResult,
    orderflowReport,
  });

  return {
    symbol: pair.symbol,
    timeframe,
    scannedAt: Date.now(),
    sourceUsed,
    livePrice,
    change24hPct: pair.change24hPct,
    quoteVolume24h: pair.quoteVolume24h,
    candles,
    report,
    institutionalData,
    aiSuite,
    smcResult,
    orderflowReport,
    allIndicators,
  };
}
