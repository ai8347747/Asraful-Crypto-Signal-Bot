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
import { isIndicatorEnabled, loadEnabledIndicators } from './indicatorRegistry';
import { loadAllIndicatorConfigs } from './indicatorConfigStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import {
  computeProIndicators,
  evaluateClimaxExhaustionGate,
  evaluateMarketBreadthConflict,
  getGlobalMarketBreadthSnapshot,
  setGlobalMarketBreadthSnapshot,
  type MarketBreadthSnapshot,
  ProIndicatorsSnapshot,
} from './proIndicators';
import { evaluateFreeCryptoAgentCouncil, FreeAgentCouncilVerdict } from './freeCryptoAgentCouncil';
import { FreeCryptoProIntel, getCachedFreeProIntel } from '../services/freeCryptoIntelApi';
import { NewsSentinelSnapshot, getCachedNewsSentinelSnapshot } from '../services/freeNewsEngine';
import {
  HighBetaWeightingProfile,
  detectHighBetaProfile,
  getDynamicIndicatorWeightMultiplier,
} from './highBetaWeighting';
import {
  applyCorrelationClusterDeduplication,
  computeBayesianAdaptiveMultiplier,
} from './advancedMathCore';
import {
  downgradeCalibratedVetoes,
  getIndicatorHybridMetrics,
  loadHybridReliabilityState,
} from './hybridIndicatorReliability';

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
  softWarning?: boolean;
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
  highBetaProfile?: HighBetaWeightingProfile;
  warnedAgainstCount?: number;
  supertrendWarned?: boolean;
  btcGuardWarned?: boolean;
  vetoCode?: 'NO_TRADE / VETOED' | 'CLIMAX_EXHAUSTION_BLOCKED';
  vetoReason?: string;
}

export {
  setGlobalMarketBreadthSnapshot,
  getGlobalMarketBreadthSnapshot,
  evaluateMarketBreadthConflict,
  type MarketBreadthSnapshot,
};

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
  proIndicators?: ProIndicatorsSnapshot;
  agentVerdict?: FreeAgentCouncilVerdict;
  btcTrendBias?: 'BULL' | 'BEAR' | 'NEUTRAL';
  allIndicators: EvaluatedIndicatorItem[];
}

export const SIGNAL_CONFIDENCE_THRESHOLD = 66;
export const SNIPER_CONFIDENCE_THRESHOLD = 76;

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
  proIndicators?: ProIndicatorsSnapshot;
  preserveRawVetoes?: boolean;
}): EvaluatedIndicatorItem[] {
  const {
    report,
    institutionalData,
    aiSuite,
    smcResult,
    orderflowReport,
    proIndicators,
    preserveRawVetoes = false,
  } = params;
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
  const emaFlag = report.emaRibbonFlag;
  const emaBlocked =
    emaFlag === 'EMA20_STRETCHED_WAIT_PULLBACK' ||
    emaFlag === 'ZSCORE_ANTI_CHASE_BLOCKED' ||
    emaFlag === 'NEUTRAL_TANGLED' ||
    emaFlag === 'LOW_ADX_BLOCKED' ||
    report.emaRibbonAllowed === false;
  const emaBadge =
    emaFlag && emaFlag !== 'NONE'
      ? emaFlag
      : report.emaAlignment;
  items.push({
    id: 'ema_ribbon',
    name: 'EMA Ribbon (20 / 50 / 200)',
    category: 'Trend & Moving Averages',
    signal: emaBlocked
      ? 'NEUTRAL'
      : report.emaAlignment === 'BULLISH'
      ? 'BULLISH'
      : report.emaAlignment === 'BEARISH'
      ? 'BEARISH'
      : 'NEUTRAL',
    badge: emaBadge,
    reading:
      emaPillar?.reading ||
      `EMA20 ${formatSignalPrice(report.ema20)} · EMA50 ${formatSignalPrice(report.ema50)} · EMA200 ${formatSignalPrice(report.ema200)}`,
    detail:
      emaPillar?.detail ||
      'Trend alignment across short, medium, and macro EMAs with ATR-normalized stretch (1.8%–3.0%), Z-score (±2.0σ), gap (≥0.12%), and ADX (≥18) guards.',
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

  if (proIndicators) {
    items.push({
      id: 'hma_trend',
      name: 'Hull Moving Average (HMA 21 / 55)',
      category: 'Trend & Moving Averages',
      signal: proIndicators.hmaBias,
      badge: proIndicators.hmaBias === 'NEUTRAL' ? 'FLAT' : `${proIndicators.hmaBias} SLOPE`,
      reading: `HMA21 $${formatSignalPrice(proIndicators.hma21)} · HMA55 $${formatSignalPrice(proIndicators.hma55)}`,
      detail: 'Ultra-low-lag weighted moving average slope confirming clean institutional trend continuation.',
    });

    // Non-directional trend-efficiency metric: never mirror report.direction into a directional vote
    const kerSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
      proIndicators.ker14 < 0.16 ? 'BLOCKED' : 'NEUTRAL';
    items.push({
      id: 'ker_14',
      name: 'Kaufman Efficiency Ratio (KER 14)',
      category: 'Trend & Moving Averages',
      signal: kerSignal,
      badge: `KER ${proIndicators.ker14.toFixed(2)}`,
      reading: `Trend Purity ${(proIndicators.ker14 * 100).toFixed(0)}% (${
        proIndicators.ker14 >= 0.32 ? 'Clean Trend' : proIndicators.ker14 < 0.2 ? 'Noisy Range' : 'Developing'
      })`,
      detail: 'Non-directional regime metric measuring net travel vs total candle noise.',
    });
  }

  // 2. Oscillators & Volatility (Bidirectional + slope-aware anti-chase climax guard)
  const rsiSlope = proIndicators?.rsiSlope ?? 0;
  const rsiSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
    (rsiVal <= 22 && report.direction === 'SHORT') || (rsiVal >= 78 && report.direction === 'LONG')
      ? 'BLOCKED'
      : (rsiVal >= 51 && rsiVal <= 74 && (rsiSlope >= -1.2 || report.macdRising)) ||
        (rsiVal <= 32 && rsiSlope > 0 && report.macdRising)
      ? 'BULLISH'
      : (rsiVal <= 49 && rsiVal >= 26 && (rsiSlope <= 1.2 || report.macdFalling)) ||
        (rsiVal >= 68 && rsiSlope < 0 && report.macdFalling)
      ? 'BEARISH'
      : 'NEUTRAL';
  items.push({
    id: 'rsi_14',
    name: 'Relative Strength Index (RSI 14)',
    category: 'Oscillators & Volatility',
    signal: rsiSignal,
    badge:
      rsiVal <= 30
        ? `RSI ${rsiVal.toFixed(1)} · OVERSOLD`
        : rsiVal >= 70
        ? `RSI ${rsiVal.toFixed(1)} · OVERBOUGHT`
        : `RSI ${rsiVal.toFixed(1)}`,
    reading: report.momentumLine || `RSI(14) ${rsiVal.toFixed(1)}`,
    detail:
      rsiVal >= 78
        ? 'Extreme climax overbought zone — blocks late long entries.'
        : rsiVal <= 22
        ? 'Extreme climax oversold zone — blocks late short entries.'
        : rsiVal >= 65
        ? 'Strong bullish momentum approaching overbought territory.'
        : rsiVal <= 35
        ? 'Strong bearish momentum approaching oversold support.'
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
    const mfi = institutionalData.mfi14;
    const mfiSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED' =
      (mfi <= 18 && report.direction === 'SHORT') || (mfi >= 82 && report.direction === 'LONG')
        ? 'BLOCKED'
        : mfi >= 53 && mfi < 82 && (report.macdRising || rsiSlope >= -0.8)
        ? 'BULLISH'
        : mfi <= 47 && mfi > 18 && (report.macdFalling || rsiSlope <= 0.8)
        ? 'BEARISH'
        : 'NEUTRAL';
    items.push({
      id: 'mfi_14',
      name: 'Money Flow Index (MFI 14)',
      category: 'Oscillators & Volatility',
      signal: mfiSignal,
      badge:
        mfi <= 22
          ? `MFI ${mfi.toFixed(1)} · OVERSOLD`
          : mfi >= 78
          ? `MFI ${mfi.toFixed(1)} · OVERBOUGHT`
          : `MFI ${mfi.toFixed(1)}`,
      reading: `Volume-weighted RSI ${mfi.toFixed(1)} / 100`,
      detail:
        mfi <= 18
          ? 'Extreme oversold climax — elevated snapback risk.'
          : mfi >= 82
          ? 'Extreme overbought climax — elevated pullback risk.'
          : mfi > 50
          ? 'Net positive money inflow.'
          : 'Net negative capital outflow.',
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
    // Volatility has no directional bias — only block dead or extreme shock volatility
    signal: atrPct > 0 && atrPct < 0.08 ? 'BLOCKED' : 'NEUTRAL',
    badge: `${atrPct.toFixed(2)}% ATR`,
    reading: atrPillar?.reading || `ATR ${formatTechnicalNumber(report.atr14)} (${atrPct.toFixed(2)}% per bar)`,
    detail: 'Non-directional volatility gauge used for dynamic stop-loss placement and ATR-normalized stretch.',
  });

  if (proIndicators) {
    items.push({
      id: 'stoch_rsi',
      name: 'Stochastic RSI (14, 3, 3)',
      category: 'Oscillators & Volatility',
      signal: proIndicators.stochRsiBias,
      badge: `K ${proIndicators.stochRsiK} / D ${proIndicators.stochRsiD}`,
      reading: `StochRSI %K ${proIndicators.stochRsiK.toFixed(1)} · %D ${proIndicators.stochRsiD.toFixed(1)}`,
      detail:
        proIndicators.stochRsiBias === 'BLOCKED'
          ? 'Extreme exhaustion zone — blocks chasing overheated entries.'
          : 'Tracks precision pullback momentum crossovers inside active trends.',
    });

    items.push({
      id: 'cci_20',
      name: 'Commodity Channel Index (CCI 20)',
      category: 'Oscillators & Volatility',
      signal: proIndicators.cciBias,
      badge: `CCI ${proIndicators.cci20 >= 0 ? '+' : ''}${proIndicators.cci20.toFixed(0)}`,
      reading: `CCI(20) ${proIndicators.cci20.toFixed(1)} (${
        Math.abs(proIndicators.cci20) >= 245
          ? 'Extreme Climax'
          : Math.abs(proIndicators.cci20) >= 100
          ? 'Strong Breakout'
          : 'Balanced Momentum'
      })`,
      detail: 'Identifies institutional momentum breakouts (±100) while cautioning on extreme >=±245 climax moves.',
    });

    items.push({
      id: 'williams_r',
      name: 'Williams %R (14)',
      category: 'Oscillators & Volatility',
      signal: proIndicators.williamsBias,
      badge: `%R ${proIndicators.williamsR14.toFixed(0)}`,
      reading: `Williams %R(14) ${proIndicators.williamsR14.toFixed(1)}`,
      detail: 'Measures close location inside 14-bar range to catch high-probability continuations.',
    });

    const severeChopBlock = proIndicators.choppiness14 >= 62.5 && proIndicators.ker14 < 0.24;
    items.push({
      id: 'choppiness_14',
      name: 'Choppiness Index (CHOP 14) Chop Guard',
      category: 'Oscillators & Volatility',
      // Non-directional choppiness guard: never artificially mirrors report.direction
      signal: severeChopBlock ? 'BLOCKED' : 'NEUTRAL',
      badge: severeChopBlock ? `CHOP ${proIndicators.choppiness14} TRAP` : `CHOP ${proIndicators.choppiness14}`,
      reading: `CHOP(14) ${proIndicators.choppiness14.toFixed(1)} · ${
        severeChopBlock ? 'Sideways Range Veto' : proIndicators.choppiness14 <= 54 ? 'Trending Regime Confirmed' : 'Moderate Consolidation'
      }`,
      detail: 'Fibonacci regime filter (≥61.8 consolidation, ≥62.5 low-KER blocks sideways chop traps).',
    });

    const effectiveZVol = Math.max(volRatio, proIndicators.zScoreVolRatio || 0);
    const zPumpExhaustion = proIndicators.zScore20 > 2.2 && effectiveZVol > 4.0;
    const zDumpExhaustion = proIndicators.zScore20 < -2.2 && effectiveZVol > 4.0;
    const zBlocked = proIndicators.isOverextendedChase || zPumpExhaustion || zDumpExhaustion;
    // Anti-chase Z-Score stays NEUTRAL in healthy ranges so it never falsely chases or counter-votes trends
    items.push({
      id: 'zscore_20',
      name: 'Mean-Reversion Z-Score (20) Anti-Chase',
      category: 'Oscillators & Volatility',
      signal: zBlocked ? 'BLOCKED' : 'NEUTRAL',
      badge: `Z ${proIndicators.zScore20 >= 0 ? '+' : ''}${proIndicators.zScore20.toFixed(2)}σ · ${effectiveZVol.toFixed(1)}x`,
      reading: zPumpExhaustion
        ? `+${proIndicators.zScore20.toFixed(2)}σ · ${effectiveZVol.toFixed(1)}x Vol (Overextended Exhausted Pump Warning)`
        : zDumpExhaustion
        ? `${proIndicators.zScore20.toFixed(2)}σ · ${effectiveZVol.toFixed(1)}x Vol (Capitulation Flush Exhaustion Warning)`
        : `${proIndicators.zScore20.toFixed(2)}σ from 20-bar mean (${proIndicators.zScoreStatusLabel})`,
      detail: 'Non-chasing anti-overextension guard: stays neutral in healthy trend ranges and blocks ±2.60σ extremes or high-volume ±2.2σ exhaustion.',
    });
  }

  // 3. Volume, VPVR & Orderflow
  items.push({
    id: 'vwap_vol',
    name: 'Volume vs 20-SMA & Session VWAP',
    category: 'Volume, VPVR & Orderflow',
    signal:
      volRatio < 0.45
        ? 'BLOCKED'
        : volRatio < 0.65
        ? 'NEUTRAL'
        : report.aboveVwap
        ? 'BULLISH'
        : 'BEARISH',
    badge: `${volRatio.toFixed(2)}x · ${report.aboveVwap ? 'ABOVE VWAP' : 'BELOW VWAP'}`,
    reading: vwapVolPillar?.reading || `VWAP $${formatSignalPrice(report.vwap)} · Vol ${volRatio.toFixed(2)}x Avg`,
    detail: 'Institutional fair value VWAP bias with volume participation check.',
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
          : institutionalData.pivots.pivot > 0 &&
            Math.abs(report.closePrice - institutionalData.pivots.pivot) / institutionalData.pivots.pivot <= 0.0025
          ? 'NEUTRAL'
          : report.closePrice > institutionalData.pivots.pivot
          ? 'BULLISH'
          : report.closePrice < institutionalData.pivots.pivot
          ? 'BEARISH'
          : 'NEUTRAL',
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

  if (proIndicators) {
    items.push({
      id: 'price_action_sweep',
      name: 'Candle Liquidity Sweep & Wick Guard',
      category: 'SMC & Pivots',
      signal: proIndicators.priceActionBias,
      badge: proIndicators.priceActionLabel,
      reading: `Body ${(proIndicators.candleBodyRatio * 100).toFixed(0)}% · Upper Wick ${(
        proIndicators.upperWickRatio * 100
      ).toFixed(0)}% · Lower Wick ${(proIndicators.lowerWickRatio * 100).toFixed(0)}%`,
      detail: 'Confirms strong impulse/sweep closes and blocks extreme rejection wick exhaustion traps.',
    });

    items.push({
      id: 'rs_vs_btc',
      name: 'Relative Strength vs BTC (20-Bar Alpha)',
      category: 'Confluence Checks',
      signal: proIndicators.rsVsBtcBias,
      badge:
        proIndicators.rsVsBtcPct === null
          ? 'BTC BASE'
          : `${proIndicators.rsVsBtcPct >= 0 ? '+' : ''}${proIndicators.rsVsBtcPct.toFixed(2)}% vs BTC`,
      reading:
        proIndicators.rsVsBtcPct === null
          ? 'Benchmark pair / BTC reference'
          : `20-bar Alpha ${proIndicators.rsVsBtcPct >= 0 ? '+' : ''}${proIndicators.rsVsBtcPct.toFixed(2)}% relative to BTC`,
      detail: 'Identifies coins leading BTC on Longs and lagging BTC on Shorts for higher TP1 follow-through.',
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

  // Downgrade hard 'BLOCKED' vetoes to soft warnings for indicators with >40% False Veto Rate
  if (!preserveRawVetoes) {
    const reliabilityState = loadHybridReliabilityState();
    return downgradeCalibratedVetoes(items, reliabilityState).map((item) => {
      if (/SOFT WARN/i.test(item.badge)) {
        return { ...item, softWarning: true };
      }
      return item;
    });
  }

  return items;
}

function resolveEffectiveMarketBreadth(
  explicitBullPct?: number | null,
  explicitBearPct?: number | null
): { bullPct: number | null; bearPct: number | null } {
  if (typeof explicitBullPct === 'number' && Number.isFinite(explicitBullPct)) {
    return {
      bullPct: explicitBullPct,
      bearPct: typeof explicitBearPct === 'number' && Number.isFinite(explicitBearPct) ? explicitBearPct : null,
    };
  }
  const snap = getGlobalMarketBreadthSnapshot();
  if (snap) {
    return { bullPct: snap.bullPct, bearPct: snap.bearPct };
  }
  if (sharedMarketScanCache.size >= 10) {
    let longCount = 0;
    let shortCount = 0;
    let total = 0;
    for (const bundle of sharedMarketScanCache.values()) {
      total += 1;
      if (bundle.report?.direction === 'LONG' || bundle.report?.emaAlignment === 'BULLISH') longCount += 1;
      else if (bundle.report?.direction === 'SHORT' || bundle.report?.emaAlignment === 'BEARISH') shortCount += 1;
    }
    if (total >= 10) {
      const bullPct = Math.round((longCount / total) * 100);
      const bearPct = Math.round((shortCount / total) * 100);
      setGlobalMarketBreadthSnapshot({ bullPct, bearPct, longCount, shortCount, total });
      return { bullPct, bearPct };
    }
  }
  return { bullPct: null, bearPct: null };
}

function extractNumericFromIndicator(item: EvaluatedIndicatorItem | undefined, regex: RegExp): number | null {
  if (!item) return null;
  const hay = `${item.badge || ''} ${item.reading || ''}`;
  const m = hay.match(regex);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

function evaluateWarningAndExhaustionVetoes(params: {
  enabledIndicators: EvaluatedIndicatorItem[];
  direction: 'LONG' | 'SHORT';
  symbol?: string | null;
  candles?: TechnicalCandle[];
  volumeRatio?: number | null;
  marketBreadthBullPct?: number | null;
  marketBreadthBearPct?: number | null;
}): {
  warnedAgainstCount: number;
  supertrendWarned: boolean;
  btcGuardWarned: boolean;
  vetoCode?: 'NO_TRADE / VETOED' | 'CLIMAX_EXHAUSTION_BLOCKED';
  vetoReason?: string;
} {
  const { enabledIndicators, direction, symbol, candles } = params;
  const opposingSignal = direction === 'LONG' ? 'BEARISH' : 'BULLISH';
  const isBtcPair = (symbol || '').toUpperCase() === 'BTCUSDT';

  const warnedItems = enabledIndicators.filter(
    (ind) => ind.signal === 'BLOCKED' || ind.signal === opposingSignal
  );
  const warnedAgainstCount = warnedItems.length;

  const supertrendInd = enabledIndicators.find((ind) => ind.id === 'supertrend');
  const supertrendWarned = Boolean(
    supertrendInd && (supertrendInd.signal === 'BLOCKED' || supertrendInd.signal === opposingSignal)
  );

  const btcGuardInd = enabledIndicators.find(
    (ind) => ind.id === 'check_btc_guard' || ind.id === 'btc_guard'
  );
  const btcGuardWarned = Boolean(
    !isBtcPair &&
      btcGuardInd &&
      (btcGuardInd.signal === 'BLOCKED' || btcGuardInd.signal === opposingSignal)
  );

  // Rule 3: Climax Exhaustion Check (RSI, WR, CCI, MFI, StochRSI %K + Volume >= 2.0x)
  const rsiVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'rsi_14'),
    /RSI(?:\(14\))?\s*([\d.]+)/i
  );
  const mfiVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'mfi_14'),
    /MFI\s*([\d.]+)/i
  );
  const cciVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'cci_20'),
    /CCI(?:\(20\))?\s*([+-]?[\d.]+)/i
  );
  const wrVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'williams_r'),
    /%R(?:\(14\))?\s*([+-]?[\d.]+)/i
  );
  const stochKVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'stoch_rsi'),
    /K\s*([\d.]+)/i
  );
  const vwapVolVal = extractNumericFromIndicator(
    enabledIndicators.find((i) => i.id === 'vwap_vol'),
    /([\d.]+)x/i
  );
  const climaxCheck = evaluateClimaxExhaustionGate({
    direction,
    candles,
    rsi14: rsiVal,
    mfi14: mfiVal,
    cci20: cciVal,
    williamsR14: wrVal,
    stochRsiK: stochKVal,
    volumeRatio:
      typeof params.volumeRatio === 'number' && Number.isFinite(params.volumeRatio)
        ? params.volumeRatio
        : vwapVolVal,
  });

  if (climaxCheck.blocked) {
    return {
      warnedAgainstCount,
      supertrendWarned,
      btcGuardWarned,
      vetoCode: 'CLIMAX_EXHAUSTION_BLOCKED',
      vetoReason: climaxCheck.reason,
    };
  }

  // Rule 1: Warning Veto (Supertrend OR BTC Guard warning OR >= 3 active indicators warned against)
  if (supertrendWarned) {
    return {
      warnedAgainstCount,
      supertrendWarned,
      btcGuardWarned,
      vetoCode: 'NO_TRADE / VETOED',
      vetoReason: `NO_TRADE / VETOED: Supertrend warned against ${direction} (${supertrendInd?.badge || opposingSignal})`,
    };
  }
  if (btcGuardWarned) {
    return {
      warnedAgainstCount,
      supertrendWarned,
      btcGuardWarned,
      vetoCode: 'NO_TRADE / VETOED',
      vetoReason: `NO_TRADE / VETOED: BTC Correlation & Dominance Guard warned against ${direction} (${btcGuardInd?.badge || opposingSignal})`,
    };
  }
  const opposingVetoThreshold = Math.max(5, Math.ceil(enabledIndicators.length * 0.25));
  if (warnedAgainstCount >= opposingVetoThreshold) {
    const names = warnedItems.slice(0, 4).map((i) => i.name).join(', ');
    return {
      warnedAgainstCount,
      supertrendWarned,
      btcGuardWarned,
      vetoCode: 'NO_TRADE / VETOED',
      vetoReason: `NO_TRADE / VETOED: ${warnedAgainstCount}/${opposingVetoThreshold} active indicators warned against ${direction} (${names})`,
    };
  }

  // Rule 2: Market Breadth Conflict Guard
  const breadth = resolveEffectiveMarketBreadth(
    params.marketBreadthBullPct,
    params.marketBreadthBearPct
  );
  const breadthConflict = evaluateMarketBreadthConflict({
    direction,
    bullPct: breadth.bullPct,
    bearPct: breadth.bearPct,
  });
  if (breadthConflict.blocked) {
    return {
      warnedAgainstCount,
      supertrendWarned,
      btcGuardWarned,
      vetoCode: 'NO_TRADE / VETOED',
      vetoReason: `NO_TRADE / VETOED: ${breadthConflict.reason}`,
    };
  }

  return {
    warnedAgainstCount,
    supertrendWarned,
    btcGuardWarned,
  };
}

export function aggregateIndicatorsWithEnabledMap(
  allIndicators: EvaluatedIndicatorItem[],
  enabledMap: Record<string, boolean>,
  dynamicContext?: {
    symbol?: string | null;
    atrPct?: number | null;
    candles?: TechnicalCandle[];
    volumeRatio?: number | null;
    marketBreadthBullPct?: number | null;
    marketBreadthBearPct?: number | null;
  }
): {
  enabledIndicators: EvaluatedIndicatorItem[];
  aggregate: IndicatorAggregateResult;
} {
  const enabledIndicators = allIndicators.filter((item) => isIndicatorEnabled(enabledMap, item.id));
  const savedConfigs = loadAllIndicatorConfigs();

  // Resolve 15M ATR % from explicit context or directly from the live ATR indicator item
  let resolvedAtrPct =
    typeof dynamicContext?.atrPct === 'number' && Number.isFinite(dynamicContext.atrPct)
      ? dynamicContext.atrPct
      : null;
  if (resolvedAtrPct === null) {
    const atrItem = allIndicators.find((i) => i.id === 'atr_sizing');
    const atrMatch = atrItem?.badge.match(/([\d.]+)%\s*ATR/i);
    if (atrMatch) {
      const parsed = parseFloat(atrMatch[1]);
      if (Number.isFinite(parsed)) resolvedAtrPct = parsed;
    }
  }

  const highBetaProfile = detectHighBetaProfile({
    symbol: dynamicContext?.symbol,
    atr15mPct: resolvedAtrPct,
  });

  const reliabilityState = loadHybridReliabilityState();
  const indCategoryMap = new Map(enabledIndicators.map((i) => [i.id, i.category]));

  const weightOf = (id: string): number => {
    const w = savedConfigs[id]?.voteWeight;
    const baseWeight = typeof w === 'number' && Number.isFinite(w) ? Math.max(1, Math.min(5, Math.round(w))) : 1;
    const dynMult = getDynamicIndicatorWeightMultiplier(id, highBetaProfile);
    const hybridMetrics = getIndicatorHybridMetrics({
      indicatorId: id,
      category: indCategoryMap.get(id),
      regimeContext: { atrPct: resolvedAtrPct },
      stateOverride: reliabilityState,
    });
    const bayesMult = computeBayesianAdaptiveMultiplier({
      indicatorId: id,
      historicalWinRate: hybridMetrics.historicalAccuracyPct / 100,
      volatilityRegimeFactor: resolvedAtrPct ? Math.max(0.7, resolvedAtrPct / 1.1) : 1.0,
    });
    return Number((baseWeight * dynMult * bayesMult * hybridMetrics.hybridWeightMultiplier).toFixed(2));
  };

  const deduplicated = applyCorrelationClusterDeduplication(enabledIndicators, weightOf);
  const weightedBull = deduplicated.adjustedBullVotes;
  const weightedBear = deduplicated.adjustedBearVotes;

  let bullVotes = 0;
  let bearVotes = 0;
  let blockedVotes = 0;
  let neutralVotes = 0;

  for (const ind of enabledIndicators) {
    if (ind.signal === 'BULLISH') bullVotes += 1;
    else if (ind.signal === 'BEARISH') bearVotes += 1;
    else if (ind.signal === 'BLOCKED') blockedVotes += 1;
    else neutralVotes += 1;
  }

  const directionalTotal = bullVotes + bearVotes;
  const weightedDirectionalTotal = weightedBull + weightedBear;

  let direction: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let confidence = 0;

  if (enabledIndicators.length > 0 && weightedDirectionalTotal > 0) {
    const majority = Math.max(weightedBull, weightedBear);
    direction = weightedBull >= weightedBear ? 'LONG' : 'SHORT';
    const dominancePct = (majority / weightedDirectionalTotal) * 100;
    const participationFactor = Math.min(
      1,
      directionalTotal / Math.max(3, enabledIndicators.length * 0.45)
    );
    const rawScore = dominancePct * (0.7 + 0.3 * participationFactor);
    const blockedPenalty = Math.min(15, blockedVotes * 4);
    confidence = Math.max(0, Math.min(98, Math.round(rawScore - blockedPenalty)));
  }

  const vetoEval =
    direction === 'LONG' || direction === 'SHORT'
      ? evaluateWarningAndExhaustionVetoes({
          enabledIndicators,
          direction,
          symbol: dynamicContext?.symbol,
          candles: dynamicContext?.candles,
          volumeRatio: dynamicContext?.volumeRatio,
          marketBreadthBullPct: dynamicContext?.marketBreadthBullPct,
          marketBreadthBearPct: dynamicContext?.marketBreadthBearPct,
        })
      : { warnedAgainstCount: 0, supertrendWarned: false, btcGuardWarned: false };

  const voteLead = Math.abs(weightedBull - weightedBear);
  const hardVetoActive = Boolean(vetoEval.vetoCode);
  const isSniperTier =
    !hardVetoActive &&
    confidence >= SNIPER_CONFIDENCE_THRESHOLD &&
    voteLead >= 2.5 &&
    blockedVotes <= 2 &&
    (direction === 'LONG' || direction === 'SHORT') &&
    enabledIndicators.length > 0;
  const isHighProbTier =
    !hardVetoActive &&
    confidence >= SIGNAL_CONFIDENCE_THRESHOLD &&
    voteLead >= 1.5 &&
    blockedVotes <= 3 &&
    (direction === 'LONG' || direction === 'SHORT') &&
    enabledIndicators.length > 0;
  const qualifiesOver65 = !hardVetoActive && (isSniperTier || isHighProbTier);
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
      highBetaProfile,
      warnedAgainstCount: vetoEval.warnedAgainstCount,
      supertrendWarned: vetoEval.supertrendWarned,
      btcGuardWarned: vetoEval.btcGuardWarned,
      vetoCode: vetoEval.vetoCode,
      vetoReason: vetoEval.vetoReason,
    },
  };
}

/**
 * Enforces the user's live Indicators tab ON/OFF switchboard + Warning/Breadth/Exhaustion vetoes in all signal pipelines.
 */
export function evaluateEnabledIndicatorsGate(params: {
  allIndicators: EvaluatedIndicatorItem[];
  enabledMap: Record<string, boolean>;
  direction: 'LONG' | 'SHORT';
  minConfidence?: number;
  symbol?: string;
  atrPct?: number;
  candles?: TechnicalCandle[];
  volumeRatio?: number | null;
  marketBreadthBullPct?: number | null;
  marketBreadthBearPct?: number | null;
}): {
  allowed: boolean;
  reason?: string;
  aggregate: IndicatorAggregateResult;
} {
  const {
    allIndicators,
    enabledMap,
    direction,
    minConfidence = 58,
    symbol,
    atrPct,
    candles,
    volumeRatio,
    marketBreadthBullPct,
    marketBreadthBearPct,
  } = params;
  const { enabledIndicators, aggregate } = aggregateIndicatorsWithEnabledMap(allIndicators, enabledMap, {
    symbol,
    atrPct,
    candles,
    volumeRatio,
    marketBreadthBullPct,
    marketBreadthBearPct,
  });

  if (aggregate.enabledCount === 0) {
    return {
      allowed: false,
      aggregate,
      reason: 'All indicators are toggled OFF in Indicators tab',
    };
  }

  const dirVetoes = evaluateWarningAndExhaustionVetoes({
    enabledIndicators,
    direction,
    symbol,
    candles,
    volumeRatio,
    marketBreadthBullPct,
    marketBreadthBearPct,
  });
  if (dirVetoes.vetoCode) {
    return {
      allowed: false,
      aggregate: {
        ...aggregate,
        qualifiesOver65: false,
        tier: 'WAIT',
        warnedAgainstCount: dirVetoes.warnedAgainstCount,
        supertrendWarned: dirVetoes.supertrendWarned,
        btcGuardWarned: dirVetoes.btcGuardWarned,
        vetoCode: dirVetoes.vetoCode,
        vetoReason: dirVetoes.vetoReason,
      },
      reason: dirVetoes.vetoReason || dirVetoes.vetoCode,
    };
  }

  if (aggregate.direction !== direction || aggregate.confidence < minConfidence) {
    return {
      allowed: false,
      aggregate,
      reason: `Active Indicators tab gate blocked ${direction} (${aggregate.direction} ${aggregate.confidence}% · ${aggregate.bullVotes}B/${aggregate.bearVotes}S across ${aggregate.enabledCount} active)`,
    };
  }

  return { allowed: true, aggregate };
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
  altBreadthPct?: number | null;
  liveObiPct?: number | null;
  fundingRatePct?: number;
  openInterest?: number | null;
  oiChangePct?: number | null;
  spotPrice?: number | null;
  basisPct?: number | null;
  proIntel?: FreeCryptoProIntel | null;
  newsSentinel?: NewsSentinelSnapshot | null;
  enabledMap?: Record<string, boolean>;
}): ScannedCoinRawBundle {
  const {
    pair,
    timeframe,
    candles,
    sourceUsed,
    btcCandles15m,
    btcCandles1h,
    candles1h,
    candles4h,
    altBreadthPct,
    liveObiPct,
    fundingRatePct,
    openInterest,
    oiChangePct,
    spotPrice,
    basisPct,
    proIntel,
    newsSentinel,
    enabledMap,
  } = params;
  const lastCandle = candles[candles.length - 1];
  const livePrice = lastCandle?.close || pair.markPrice || 0;
  const resolvedNews = newsSentinel ?? getCachedNewsSentinelSnapshot();
  const resolvedIntel = proIntel ?? getCachedFreeProIntel(pair.symbol);
  const symUpper = pair.symbol.toUpperCase();
  const resolvedFunding =
    typeof fundingRatePct === 'number' && Number.isFinite(fundingRatePct)
      ? fundingRatePct
      : resolvedIntel?.fundingRatePct ??
        resolvedNews?.fundingBySymbol?.[symUpper]?.fundingRatePct ??
        undefined;
  const resolvedObi = liveObiPct ?? resolvedIntel?.obiPct ?? undefined;
  const resolvedOi = openInterest ?? resolvedIntel?.oiUsd ?? null;
  const resolvedOiChange =
    oiChangePct ?? resolvedIntel?.oiChange15mPct ?? resolvedIntel?.oiChange1hPct ?? null;
  const resolvedSpot = spotPrice ?? resolvedIntel?.indexPrice ?? null;
  const resolvedBasis = basisPct ?? resolvedIntel?.basisPct ?? null;
  const resolvedBtcDom = resolvedNews?.globalMarket?.btcDominancePct ?? null;
  const resolvedMcapChange = resolvedNews?.globalMarket?.mcapChange24hPct ?? null;

  const orderflowReport = analyzeOrderflowFootprint({
    symbol: pair.symbol,
    timeframe,
    candles,
    spotPrice: resolvedSpot,
    perpMarkPrice: resolvedIntel?.markPrice ?? livePrice,
    basisPct: resolvedBasis,
    sourceLabel: sourceUsed,
  });

  const report = evaluatePureTechnicalConfluence({
    symbol: pair.symbol,
    timeframe,
    candles,
    liveObiPct: resolvedObi,
    fundingRatePct: resolvedFunding,
    openInterest: resolvedOi,
    oiChangePct: resolvedOiChange,
    btcCandles15m: btcCandles15m && btcCandles15m.length >= 55 ? btcCandles15m : undefined,
    btcCandles1h: btcCandles1h && btcCandles1h.length >= 55 ? btcCandles1h : undefined,
    btcDominancePct: resolvedBtcDom,
    candles1h: candles1h && candles1h.length >= 55 ? candles1h : undefined,
    candles4h: candles4h && candles4h.length >= 55 ? candles4h : undefined,
    spotPrice: resolvedSpot ?? orderflowReport.spotPrice,
    perpMarkPrice: resolvedIntel?.markPrice ?? livePrice,
    basisPct: resolvedBasis ?? orderflowReport.basisPct,
    altBreadthPct,
    mcapChange24hPct: resolvedMcapChange,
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
    liveObiPct: resolvedObi,
    fundingRatePct: resolvedFunding,
    oiChangePct: resolvedOiChange,
    basisPct: resolvedBasis ?? orderflowReport.basisPct,
    newsSentinel: resolvedNews,
    proIntel: resolvedIntel,
    crossExchangePrices: pair.prices,
  });

  const btcRef =
    btcCandles15m && btcCandles15m.length >= 25
      ? btcCandles15m
      : btcCandles1h && btcCandles1h.length >= 25
      ? btcCandles1h
      : undefined;
  const proIndicators = computeProIndicators(candles, btcRef);

  // Derive live BTC regime bias from 1H or 15m BTC candles (±0.9% meaningful trend swing)
  let btcTrendBias: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL';
  const btcTrendSrc = btcCandles1h && btcCandles1h.length >= 25 ? btcCandles1h : btcCandles15m;
  if (btcTrendSrc && btcTrendSrc.length >= 22) {
    const bClosed = btcTrendSrc.slice(0, -1);
    const bLast = bClosed[bClosed.length - 1];
    const bPrev = bClosed[bClosed.length - 15] || bClosed[0];
    if (bLast && bPrev && bPrev.close > 0) {
      const chg = ((bLast.close - bPrev.close) / bPrev.close) * 100;
      if (chg >= 0.9) btcTrendBias = 'BULL';
      else if (chg <= -0.9) btcTrendBias = 'BEAR';
    }
  }

  const allIndicators = buildEvaluatedIndicatorItems({
    report,
    institutionalData,
    aiSuite,
    smcResult,
    orderflowReport,
    proIndicators,
  });

  const activeEnabledMap = enabledMap ?? loadEnabledIndicators();
  const breadthResolved = resolveEffectiveMarketBreadth(altBreadthPct);
  const { aggregate } = aggregateIndicatorsWithEnabledMap(allIndicators, activeEnabledMap, {
    symbol: pair.symbol,
    atrPct: report.atrPct,
    candles,
    volumeRatio: report.volumeRatio,
    marketBreadthBullPct: breadthResolved.bullPct,
    marketBreadthBearPct: breadthResolved.bearPct,
  });
  const agentVerdict = evaluateFreeCryptoAgentCouncil({
    symbol: pair.symbol,
    direction: aggregate.direction,
    indicatorConfidence: aggregate.confidence,
    bullVotes: aggregate.bullVotes,
    bearVotes: aggregate.bearVotes,
    blockedVotes: aggregate.blockedVotes,
    warnedAgainstCount: aggregate.warnedAgainstCount,
    supertrendWarned: aggregate.supertrendWarned,
    btcGuardWarned: aggregate.btcGuardWarned,
    marketBreadthBullPct: breadthResolved.bullPct,
    marketBreadthBearPct: breadthResolved.bearPct,
    report,
    proIndicators,
    orderflowReport,
    proIntel: resolvedIntel ?? null,
    newsSentinel: resolvedNews ?? null,
    btcTrendBias,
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
    proIndicators,
    agentVerdict,
    btcTrendBias,
    allIndicators,
  };
}
