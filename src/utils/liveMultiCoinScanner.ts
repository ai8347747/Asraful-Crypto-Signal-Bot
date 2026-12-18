/**
 * Live Multi-Coin Pure Technical Scanner
 * Fetches >= 250 real OHLCV candles per pair and evaluates strict 6-pillar Pure Technical Confluence
 * exclusively on confirmed closed candles (minimum 200 closed bars). Zero simulated/random candles.
 */
import {
  HIGH_PROB_VOLUME_SPIKE_RATIO,
  MIN_CORE_PILLARS,
  MIN_CORE_PILLARS_HIGH_PROB,
  MIN_CORE_PILLARS_SNIPER,
  MIN_PRO_SCORE_HIGH_PROB,
  MIN_PRO_SCORE_SNIPER,
  MIN_PRO_SCORE_STANDARD,
  MIN_SIGNAL_VOLUME_RATIO,
  TechnicalConfluenceReport,
  evaluatePureTechnicalConfluence,
  validateHardTechnicalGate,
} from './technicalEngine';
import {
  calculateVipSignalPackage,
  fetchLiveBinanceTelemetry,
  LiveBinanceTelemetry,
} from './signalCalculator';
import {
  CentralSignalRecord,
  formatDhakaTimestamp,
  normalizeSignalRecord,
} from './signalCenterStore';
import {
  fetchMultiExchangeKlines,
  fetchVerifiedLivePrice,
  isBlockedNonCryptoSymbol,
  isVerifiedCryptoPair,
} from '../services/multiExchangeFeed';
import {
  checkBtcShockCooldown,
  enforceConcurrentPositionCap,
  getAdjustedMinConfluence,
  passesLiquidityFilter,
} from './institutionalPortfolioRisk';
import { evaluateNewsMacroGate, getCachedNewsSentinelSnapshot } from '../services/freeNewsEngine';
import {
  analyzeOrderflowFootprint,
  fetchOrderflowSnapshot,
  type OrderflowFootprintReport,
} from './orderflowFootprintEngine';
import { loadEnabledIndicators } from './indicatorRegistry';
import {
  buildEvaluatedIndicatorItems,
  evaluateEnabledIndicatorsGate,
} from './indicatorEvaluator';
import { buildCompactEntrySnapshot } from './indicatorPerformanceStore';
import { computeAiIndicatorSuite } from './aiIndicatorsEngine';
import { calculateInstitutionalIndicators } from './institutionalIndicators';
import { analyzeSMC } from './smcEngine';
import { computeProIndicators } from './proIndicators';
import { getCachedFreeProIntel } from '../services/freeCryptoIntelApi';
import { evaluateThreeTierFunnel } from './threeTierFunnelEngine';

export interface ScanCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const TRACKED_SCAN_PAIRS: { symbol: string; basePrice: number; vol: number; exchange: 'Binance Futures' | 'Bybit V5' }[] = [
  { symbol: 'BTCUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'ETHUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'SOLUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'BNBUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'XRPUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'ADAUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'DOGEUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
  { symbol: 'AVAXUSDT', basePrice: 0, vol: 0, exchange: 'Bybit V5' },
  { symbol: 'LINKUSDT', basePrice: 0, vol: 0, exchange: 'Bybit V5' },
  { symbol: 'TONUSDT', basePrice: 0, vol: 0, exchange: 'Bybit V5' },
  { symbol: 'ONDOUSDT', basePrice: 0, vol: 0, exchange: 'Binance Futures' },
];

export const SIGNAL_TIMEFRAMES = ['15m', '1h'] as const;

export interface PairEvaluationSummary {
  symbol: string;
  timeframe?: string;
  price: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  confidence: number;
  qualified: boolean;
  smcReason: string;
  technicalReport?: TechnicalConfluenceReport;
  signal?: CentralSignalRecord;
}

export interface MultiCoinScanReport {
  scannedAt: number;
  scannedAtShortDhaka: string;
  scannedAtFullDhaka: string;
  timeframe: string;
  pairsScanned: number;
  thresholdUsed: number;
  sniperMode: boolean;
  highestPair: {
    symbol: string;
    confidence: number;
    direction: 'LONG' | 'SHORT' | 'WAIT';
  };
  qualifiedSignals: CentralSignalRecord[];
  allEvaluations: PairEvaluationSummary[];
  usedFallbackData: boolean;
}

/**
 * Fetches 250 real OHLCV candles from our multi-exchange proxy or direct Binance public API.
 * Strictly NEVER generates simulated or random fallback candles.
 */
export async function fetchLiveKlinesForPair(
  symbol: string,
  timeframe: string
): Promise<{ candles: ScanCandle[]; fallback: boolean }> {
  const { candles, fallback } = await fetchMultiExchangeKlines(symbol, timeframe, 'AUTO', 0, 0.03, 600);
  if (fallback || candles.length < 201) {
    return { candles: [], fallback: true };
  }
  return { candles, fallback: false };
}

/**
 * Evaluates a single coin strictly on confirmed closed candles (>= 200 bars)
 * using the Pure Technical Analysis & Price Action Confluence Engine (`technicalEngine.ts`).
 */
export function evaluatePairCandles(
  symbol: string,
  exchange: 'Binance Futures' | 'Bybit V5',
  timeframe: string,
  candles: ScanCandle[],
  sniperMode: boolean,
  options: {
    accountBalance?: number;
    riskPercent?: number;
    liveTelemetry?: LiveBinanceTelemetry;
    lastCandleIsClosed?: boolean;
    btcCandles15m?: ScanCandle[];
    btcCandles1h?: ScanCandle[];
    btcDominancePct?: number | null;
    candles1h?: ScanCandle[];
    candles4h?: ScanCandle[];
    spotPrice?: number | null;
    perpMarkPrice?: number | null;
    basisPct?: number | null;
    altBreadthPct?: number | null;
    orderflowReport?: OrderflowFootprintReport;
    verifiedLivePrice?: number;
  } = {}
): PairEvaluationSummary {
  const threshold = sniperMode ? MIN_PRO_SCORE_SNIPER : MIN_PRO_SCORE_STANDARD;

  // Strict Live Crypto Exchange Whitelist Guard (blocks CLUSDT and any non-crypto/unverified ticker)
  if (isBlockedNonCryptoSymbol(symbol) || !isVerifiedCryptoPair(symbol)) {
    return {
      symbol,
      price: candles[candles.length - 1]?.close || 0,
      direction: 'WAIT',
      confidence: 0,
      qualified: false,
      smcReason: `Blocked unverified/non-crypto ticker (${symbol})`,
    };
  }

  const cachedNews = getCachedNewsSentinelSnapshot();
  const cachedGlobal = cachedNews?.globalMarket;
  const cachedIntel = getCachedFreeProIntel(symbol);
  const btcDom = options.btcDominancePct ?? cachedGlobal?.btcDominancePct ?? null;
  const mcapChange24hPct = cachedGlobal?.mcapChange24hPct ?? null;
  const resolvedFunding = options.liveTelemetry?.fundingRatePct ?? cachedIntel?.fundingRatePct ?? undefined;
  const resolvedObi = options.liveTelemetry?.obiPct ?? cachedIntel?.obiPct ?? undefined;
  const resolvedOi = options.liveTelemetry?.openInterest ?? cachedIntel?.oiUsd ?? undefined;
  const resolvedOiChange =
    options.liveTelemetry?.oiChangePct ?? cachedIntel?.oiChange15mPct ?? cachedIntel?.oiChange1hPct ?? undefined;
  const resolvedBasis = options.basisPct ?? cachedIntel?.basisPct ?? null;

  const tech = evaluatePureTechnicalConfluence({
    symbol,
    timeframe,
    candles,
    lastCandleIsClosed: options.lastCandleIsClosed ?? false,
    liveObiPct: resolvedObi,
    fundingRatePct: resolvedFunding,
    openInterest: resolvedOi,
    oiChangePct: resolvedOiChange,
    btcCandles15m: options.btcCandles15m,
    btcCandles1h: options.btcCandles1h,
    btcDominancePct: btcDom,
    candles1h: options.candles1h,
    candles4h: options.candles4h,
    spotPrice: options.spotPrice ?? cachedIntel?.indexPrice ?? null,
    perpMarkPrice: options.perpMarkPrice ?? cachedIntel?.markPrice ?? null,
    basisPct: resolvedBasis,
    altBreadthPct: options.altBreadthPct,
    mcapChange24hPct,
    orderflowReport: options.orderflowReport,
  });

  const currentPrice = tech.closePrice || candles[candles.length - 1]?.close || 0;
  const effectiveScore = tech.weightedProScore ?? tech.confidence;
  const coreCount = tech.corePillarsPassed ?? tech.passedCount;
  const volRatio = tech.volumeRatio ?? 0;
  const detectedTier =
    tech.signalTier ??
    (effectiveScore >= MIN_PRO_SCORE_SNIPER && coreCount >= MIN_CORE_PILLARS_SNIPER
      ? 'SNIPER'
      : 'HIGH_PROBABILITY');

  const passesTierRules = sniperMode
    ? detectedTier === 'SNIPER' &&
      effectiveScore >= MIN_PRO_SCORE_SNIPER &&
      coreCount >= MIN_CORE_PILLARS_SNIPER &&
      volRatio >= MIN_SIGNAL_VOLUME_RATIO
    : (detectedTier === 'SNIPER' &&
        effectiveScore >= MIN_PRO_SCORE_SNIPER &&
        coreCount >= MIN_CORE_PILLARS_SNIPER &&
        volRatio >= MIN_SIGNAL_VOLUME_RATIO) ||
      (effectiveScore >= MIN_PRO_SCORE_HIGH_PROB &&
        coreCount >= MIN_CORE_PILLARS_HIGH_PROB &&
        volRatio > HIGH_PROB_VOLUME_SPIKE_RATIO);

  const smcReason = tech.qualified
    ? `${tech.signalTierLabel || detectedTier} • ${tech.trendStructureLine} • Score ${effectiveScore}% (${coreCount}/6)`
    : tech.blockedReason || `Waiting for ≥${MIN_CORE_PILLARS}/6 Pillars & ${threshold}% Pro Score`;

  if (!tech.qualified || tech.direction === 'WAIT' || !passesTierRules || currentPrice <= 0) {
    return {
      symbol,
      timeframe,
      price: currentPrice,
      direction: tech.direction,
      confidence: effectiveScore,
      qualified: false,
      smcReason,
      technicalReport: tech,
    };
  }

  // Unbypassable Tier-Aware Hard-Gate Technical Validation
  const hardGate = validateHardTechnicalGate(tech, tech.direction, detectedTier);
  if (!hardGate.allowed) {
    return {
      symbol,
      timeframe,
      price: currentPrice,
      direction: 'WAIT',
      confidence: tech.confidence,
      qualified: false,
      smcReason: hardGate.reason || 'Blocked by Hard-Gate Technical Validation',
      technicalReport: tech,
    };
  }

  // Enforce Keyless Free News, Macro Calendar NEWS LOCK (±30m), Emergency Security Block & F&G > 80 filter
  const newsGate = evaluateNewsMacroGate({
    symbol,
    direction: tech.direction,
    confidence: tech.confidence,
    fundingRatePct: options.liveTelemetry?.fundingRatePct,
    enforceMacroLock: true,
  });
  if (!newsGate.allowed) {
    return {
      symbol,
      price: currentPrice,
      direction: 'WAIT',
      confidence: tech.confidence,
      qualified: false,
      smcReason: newsGate.blockedReason || 'Blocked by News & Macro Sentinel',
      technicalReport: tech,
    };
  }

  const enabledMap = loadEnabledIndicators();
  const btcRef =
    options.btcCandles15m && options.btcCandles15m.length >= 25
      ? options.btcCandles15m
      : options.btcCandles1h && options.btcCandles1h.length >= 25
      ? options.btcCandles1h
      : undefined;
  const evaluatedAtEntry = buildEvaluatedIndicatorItems({
    report: tech,
    institutionalData: calculateInstitutionalIndicators(candles),
    aiSuite: computeAiIndicatorSuite({
      symbol,
      timeframe,
      candles,
      btcCandles: options.btcCandles1h && options.btcCandles1h.length >= 55 ? options.btcCandles1h : undefined,
      liveObiPct: resolvedObi,
      fundingRatePct: resolvedFunding,
      oiChangePct: resolvedOiChange,
      basisPct: resolvedBasis,
      newsSentinel: cachedNews,
      proIntel: cachedIntel,
    }),
    smcResult: analyzeSMC(candles),
    orderflowReport: options.orderflowReport,
    proIndicators: computeProIndicators(candles, btcRef),
  });
  const toggleGate = evaluateEnabledIndicatorsGate({
    allIndicators: evaluatedAtEntry,
    enabledMap,
    direction: tech.direction,
    symbol,
    atrPct: tech.atrPct,
    candles,
    volumeRatio: tech.volumeRatio,
    marketBreadthBullPct: options.altBreadthPct,
  });
  if (!toggleGate.allowed) {
    return {
      symbol,
      timeframe,
      price: currentPrice,
      direction: 'WAIT',
      confidence: toggleGate.aggregate.confidence,
      qualified: false,
      smcReason: toggleGate.reason || 'Blocked by Indicators tab switchboard',
      technicalReport: tech,
    };
  }
  const entrySnap = buildCompactEntrySnapshot({
    evaluatedItems: evaluatedAtEntry,
    enabledMap,
  });

  // Strict Non-Bypassable 3-Tier 39-Indicator Funnel Validation Gate
  const closedSlice = options.lastCandleIsClosed ? candles : candles.slice(0, -1);
  const funnelInput = closedSlice.length >= 50 ? closedSlice : candles;
  const funnel = evaluateThreeTierFunnel({
    symbol,
    timeframe,
    candles: funnelInput,
    btcCandles: btcRef,
    orderflow: {
      basisPct: resolvedBasis,
      fundingRatePct: resolvedFunding,
      cvdUsd: options.orderflowReport?.cvdUsd,
    },
    directionHint: tech.direction,
  });
  if (!funnel.qualified || funnel.selectedEval.verdict === 'WAIT_PULLBACK / BLOCKED') {
    return {
      symbol,
      timeframe,
      price: currentPrice,
      direction: 'WAIT',
      confidence: funnel.score,
      qualified: false,
      smcReason:
        funnel.selectedEval.blockReasons[0] ||
        'WAIT_PULLBACK / BLOCKED by 3-Tier 39-Indicator Funnel',
      technicalReport: tech,
    };
  }

  const executionLivePrice =
    options.verifiedLivePrice && options.verifiedLivePrice > 0 ? options.verifiedLivePrice : currentPrice;

  const vip = calculateVipSignalPackage({
    symbol,
    direction: tech.direction,
    currentPrice: executionLivePrice,
    confidence: Math.round(0.55 * effectiveScore + 0.45 * funnel.score),
    candles,
    liveTelemetry: options.liveTelemetry,
    accountBalance: options.accountBalance ?? 10000,
    riskPercent: options.riskPercent ?? 2,
    technicalReport: tech,
    orderflowReport: options.orderflowReport,
  });

  if (!vip.antiSlippageValid || vip.setupStatus === 'WAIT FOR RETEST / CLOSE') {
    return {
      symbol,
      price: executionLivePrice,
      direction: 'WAIT',
      confidence: tech.confidence,
      qualified: false,
      smcReason:
        vip.setupStatus === 'WAIT FOR RETEST / CLOSE'
          ? 'Waiting for 15m candle close inside confirmed breakout/retest zone'
          : vip.antiSlippageReason || 'Aborted by Anti-Slippage Entry/SL Guard',
      technicalReport: tech,
    };
  }

  // Structural SL & Sharpe Leverage Calibration from 3-Tier Funnel
  const isLong = tech.direction === 'LONG';
  const structSl = funnel.selectedEval.structuralStopLoss;
  let finalStopLoss = vip.stopLoss;
  let finalSlBasis = vip.slBasisLabel;
  if (Number.isFinite(structSl) && structSl > 0) {
    const structDistPct =
      ((isLong ? vip.entryPrice - structSl : structSl - vip.entryPrice) / Math.max(1e-9, vip.entryPrice)) * 100;
    if (structDistPct >= 0.5 && structDistPct <= 2.6) {
      finalStopLoss = Number(structSl.toFixed(vip.entryPrice >= 100 ? 2 : vip.entryPrice >= 1 ? 4 : 6));
      finalSlBasis = 'Structural OB/Swing - 0.5*ATR14';
    }
  }
  const scaledLev = Math.max(
    2,
    Math.min(20, Math.round(vip.leverage * funnel.selectedEval.leverageScaleFactor))
  );
  const gs = funnel.selectedEval.groupScores;
  const funnelReason = `${smcReason} • 3-Tier ${funnel.score}/100 (A${gs.groupA}/B${gs.groupB}/C${gs.groupC}/D${gs.groupD})`;

  const createdAt = Date.now();
  const dhaka = formatDhakaTimestamp(createdAt);

  const signal: CentralSignalRecord = normalizeSignalRecord({
    id: `sig_tech_${symbol}_${timeframe}_${createdAt}`,
    symbol,
    exchange,
    timeframe,
    direction: tech.direction,
    confidence: Math.round(0.55 * effectiveScore + 0.45 * funnel.score),
    livePriceAtSignal: vip.livePriceAtSignal,
    setupStatus: vip.setupStatus,
    slBasisLabel: finalSlBasis,
    signalTier: tech.signalTier ?? detectedTier,
    signalTierLabel:
      tech.signalTierLabel ||
      ((tech.signalTier ?? detectedTier) === 'SNIPER'
        ? '⚡ SNIPER (5/6+ MTF)'
        : '🎯 HIGH-PROB (66%+)'),
    entryPrice: vip.entryPrice,
    entry: vip.entryPrice,
    entryStart: vip.entryStart,
    entryEnd: vip.entryEnd,
    entryZone: vip.entryZone,
    recommendedLeverage: scaledLev,
    marginMode: vip.marginMode,
    stopLoss: finalStopLoss,
    slPercent: vip.slPercent,
    slPercentAbs: vip.slPercentAbs,
    slRoiPercent: vip.slRoiPercent,
    tp1: vip.tpTargets[0].price,
    tp2: vip.tpTargets[1].price,
    tp3: vip.tpTargets[2].price,
    tpTargets: vip.tpTargets,
    riskRewardRatio: vip.sizing.rrRatio,
    rrRatio: vip.sizing.rrRatio,
    estimatedFeesUsdt: Number((vip.entryPrice * 0.0004).toFixed(2)),
    createdAt,
    formattedDhakaTime: dhaka.formatted,
    telegramStatus: 'PENDING',
    signalStatus: 'ACTIVE',
    smcReason: funnelReason,
    source: 'LIVE_SCANNER',
    sizing: vip.sizing,
    telemetry: vip.telemetry,
    enabledIndicatorIdsAtEntry: entrySnap.enabledIndicatorIdsAtEntry,
    entryIndicatorSnapshot: entrySnap.entryIndicatorSnapshot,
  });

  return {
    symbol,
    timeframe,
    price: vip.entryPrice,
    direction: tech.direction,
    confidence: Math.round(0.55 * effectiveScore + 0.45 * funnel.score),
    qualified: true,
    smcReason: funnelReason,
    technicalReport: tech,
    signal,
  };
}

/**
 * Scans all tracked pairs across 15m, 1H, and 4H timeframes simultaneously using real 250-candle OHLCV arrays.
 */
export async function runLiveMultiCoinScan(
  timeframe: string,
  sniperMode: boolean,
  accountBalance = 10000,
  riskPercent = 2
): Promise<MultiCoinScanReport> {
  const baseThreshold = sniperMode ? MIN_PRO_SCORE_SNIPER : MIN_PRO_SCORE_HIGH_PROB;
  const thresholdUsed = getAdjustedMinConfluence(baseThreshold);
  let usedFallbackData = false;

  // Fetch live BTCUSDT 15m & 1h context once for the BTC Correlation & Dominance Guard
  const [btc15mRes, btc1hRes] = await Promise.all([
    fetchLiveKlinesForPair('BTCUSDT', '15m'),
    fetchLiveKlinesForPair('BTCUSDT', '1h'),
  ]);
  const btcCandles15m = btc15mRes.candles;
  const btcCandles1h = btc1hRes.candles;
  const btcDominancePct = getCachedNewsSentinelSnapshot()?.globalMarket?.btcDominancePct ?? null;

  // Macro Volatility Circuit Breaker Check (BTC Shock Cooldown)
  const shockCheck = checkBtcShockCooldown(btcCandles15m);
  if (shockCheck.isCooldownActive) {
    const scannedAt = Date.now();
    const dhaka = formatDhakaTimestamp(scannedAt);
    return {
      scannedAt,
      scannedAtShortDhaka: dhaka.shortTimeStr,
      scannedAtFullDhaka: dhaka.formatted,
      timeframe: timeframe || '15m+1h+4h',
      pairsScanned: 0,
      thresholdUsed,
      sniperMode,
      highestPair: { symbol: 'BTCUSDT', confidence: 0, direction: 'WAIT' },
      qualifiedSignals: [],
      allEvaluations: [],
      usedFallbackData: false,
    };
  }

  const evalBatches = await Promise.all(
    TRACKED_SCAN_PAIRS.map(async (pair) => {
      const [tf15Res, tf1hRes, tf4hRes] = await Promise.all([
        fetchLiveKlinesForPair(pair.symbol, '15m'),
        fetchLiveKlinesForPair(pair.symbol, '1h'),
        fetchLiveKlinesForPair(pair.symbol, '4h'),
      ]);

      const tfMap: Array<{ tf: string; candles: ScanCandle[]; fallback: boolean }> = [
        { tf: '15m', candles: tf15Res.candles, fallback: tf15Res.fallback },
        { tf: '1h', candles: tf1hRes.candles, fallback: tf1hRes.fallback },
        { tf: '4h', candles: tf4hRes.candles, fallback: tf4hRes.fallback },
      ];

      const pairEvals: PairEvaluationSummary[] = [];
      for (const entry of tfMap) {
        if (entry.fallback || entry.candles.length < 201) {
          usedFallbackData = true;
          pairEvals.push({
            symbol: pair.symbol,
            timeframe: entry.tf,
            price: 0,
            direction: 'WAIT',
            confidence: 0,
            qualified: false,
            smcReason: `Waiting for ≥ 200 live ${entry.tf} candles`,
          });
          continue;
        }

        const prelim = evaluatePairCandles(pair.symbol, pair.exchange, entry.tf, entry.candles, sniperMode, {
          accountBalance,
          riskPercent,
          lastCandleIsClosed: false,
          btcCandles15m,
          btcCandles1h,
          btcDominancePct,
          candles1h: tf1hRes.candles.length >= 60 ? tf1hRes.candles : undefined,
          candles4h: tf4hRes.candles.length >= 60 ? tf4hRes.candles : undefined,
        });

        if (prelim.qualified) {
          const [liveTelemetry, verifiedTicker, ofSnap] = await Promise.all([
            fetchLiveBinanceTelemetry(pair.symbol),
            fetchVerifiedLivePrice(pair.symbol),
            fetchOrderflowSnapshot(pair.symbol, entry.tf, 800),
          ]);
          if (!verifiedTicker || verifiedTicker.price <= 0) {
            pairEvals.push({
              symbol: pair.symbol,
              timeframe: entry.tf,
              price: 0,
              direction: 'WAIT',
              confidence: 0,
              qualified: false,
              smcReason: 'Aborted: unable to verify live Binance/Bybit ticker price',
            });
            continue;
          }
          if (Math.abs(verifiedTicker.price - prelim.price) / verifiedTicker.price > 0.05) {
            pairEvals.push({
              symbol: pair.symbol,
              timeframe: entry.tf,
              price: verifiedTicker.price,
              direction: 'WAIT',
              confidence: 0,
              qualified: false,
              smcReason: 'Aborted: candle close diverged >5% from live verified ticker price',
            });
            continue;
          }
          const orderflowReport = analyzeOrderflowFootprint({
            symbol: pair.symbol,
            timeframe: entry.tf,
            candles: entry.candles,
            trades: ofSnap?.trades || [],
            spotPrice: ofSnap?.spotPrice ?? null,
            perpMarkPrice: ofSnap?.perpMarkPrice ?? verifiedTicker.price,
            basisPct: ofSnap?.basisPct ?? null,
            sourceLabel: ofSnap?.source || 'BINANCE_FUTURES_AGG',
          });
          pairEvals.push(
            evaluatePairCandles(pair.symbol, pair.exchange, entry.tf, entry.candles, sniperMode, {
              accountBalance,
              riskPercent,
              liveTelemetry: {
                ...liveTelemetry,
                obiPct: ofSnap?.depth?.obiPct ?? liveTelemetry.obiPct,
              },
              lastCandleIsClosed: false,
              btcCandles15m,
              btcCandles1h,
              btcDominancePct,
              candles1h: tf1hRes.candles.length >= 60 ? tf1hRes.candles : undefined,
              candles4h: tf4hRes.candles.length >= 60 ? tf4hRes.candles : undefined,
              spotPrice: ofSnap?.spotPrice ?? null,
              perpMarkPrice: ofSnap?.perpMarkPrice ?? verifiedTicker.price,
              basisPct: ofSnap?.basisPct ?? null,
              orderflowReport,
              verifiedLivePrice: verifiedTicker.price,
            })
          );
        } else {
          pairEvals.push(prelim);
        }
      }
      return pairEvals;
    })
  );

  const evaluations = evalBatches.flat();
  const sortedByConf = [...evaluations].sort((a, b) => b.confidence - a.confidence);
  const top = sortedByConf[0] || { symbol: 'BTCUSDT', confidence: 0, direction: 'WAIT' as const };
  const rawQualified = sortedByConf
    .filter((e) => e.qualified && e.signal)
    .map((e) => e.signal as CentralSignalRecord);

  // Cap maximum simultaneous active signals to 5 highest-conviction setups
  const qualifiedSignals = enforceConcurrentPositionCap(rawQualified);

  const scannedAt = Date.now();
  const dhaka = formatDhakaTimestamp(scannedAt);

  return {
    scannedAt,
    scannedAtShortDhaka: dhaka.shortTimeStr,
    scannedAtFullDhaka: dhaka.formatted,
    timeframe: timeframe || '15m+1h+4h',
    pairsScanned: evaluations.length,
    thresholdUsed,
    sniperMode,
    highestPair: {
      symbol: top.symbol,
      confidence: top.confidence,
      direction: top.direction,
    },
    qualifiedSignals,
    allEvaluations: sortedByConf,
    usedFallbackData,
  };
}
