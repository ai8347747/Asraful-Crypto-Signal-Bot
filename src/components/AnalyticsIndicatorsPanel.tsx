import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  CheckCircle2,
  Compass,
  Cpu,
  Layers,
  Sliders,
  TrendingUp,
  TrendingDown,
  XCircle,
  AlertCircle,
  Zap,
  ChevronRight,
  Search,
  Play,
  Pause,
  RefreshCw,
  Radar,
  Eye,
  Sparkles,
  ArrowUpDown,
  ShieldCheck,
  Users,
  Globe,
  Briefcase,
  Trophy,
  ShieldAlert,
  Info,
  X,
} from 'lucide-react';
import {
  HIGH_PROB_VOLUME_SPIKE_RATIO,
  TechnicalCandle,
  TechnicalConfluenceReport,
} from '../utils/technicalEngine';
import { InstitutionalIndicatorData } from '../utils/institutionalIndicators';
import { AiIndicatorSuiteResult } from '../utils/aiIndicatorsEngine';
import { SMCAnalysisResult } from '../utils/smcEngine';
import { OrderflowFootprintReport } from '../utils/orderflowFootprintEngine';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import { SlPostMortemCard } from './SlPostMortemCard';
import { TpPostMortemCard } from './TpPostMortemCard';
import {
  DiscoveredPair,
  discoverAllActiveUsdtPairs,
  fetchMultiExchangeKlines,
  fetchMultiExchangeKlinesBatch,
} from '../services/multiExchangeFeed';
import {
  EvaluatedIndicatorItem,
  IndicatorAggregateResult,
  ScannedCoinRawBundle,
  SIGNAL_CONFIDENCE_THRESHOLD,
  aggregateIndicatorsWithEnabledMap,
  analyzeCoinWithAllIndicators,
  buildEvaluatedIndicatorItems,
  evaluateMarketBreadthConflict,
  setGlobalMarketBreadthSnapshot,
  sharedMarketScanCache,
} from '../utils/indicatorEvaluator';
import { computeProIndicators } from '../utils/proIndicators';
import { evaluateFreeCryptoAgentCouncil, FreeAgentCouncilVerdict } from '../utils/freeCryptoAgentCouncil';
import {
  fetchFreeCryptoProIntel,
  getCachedFreeProIntel,
  FreeCryptoProIntel,
} from '../services/freeCryptoIntelApi';
import { NewsSentinelSnapshot } from '../services/freeNewsEngine';

export type { EvaluatedIndicatorItem };

export interface GenerateAnalyticsSignalParams {
  symbol: string;
  timeframe: string;
  direction: 'LONG' | 'SHORT';
  confidence: number;
  enabledCount: number;
  bullVotes: number;
  bearVotes: number;
  autoTriggered: boolean;
  blockedVotes?: number;
  agentVerdict?: FreeAgentCouncilVerdict;
  candles?: TechnicalCandle[];
  technicalReport?: TechnicalConfluenceReport;
  orderflowReport?: OrderflowFootprintReport;
}

export interface AnalyticsIndicatorsPanelProps {
  symbol: string;
  timeframe: string;
  report: TechnicalConfluenceReport;
  institutionalData?: InstitutionalIndicatorData;
  aiSuite?: AiIndicatorSuiteResult;
  smcResult?: SMCAnalysisResult;
  orderflowReport?: OrderflowFootprintReport;
  enabledMap: Record<string, boolean>;
  discoveredPairs: DiscoveredPair[];
  btcCandles15m?: TechnicalCandle[];
  btcCandles1h?: TechnicalCandle[];
  candles?: TechnicalCandle[];
  newsSentinel?: NewsSentinelSnapshot | null;
  activeSignalSymbols?: string[];
  activeSignalKeys?: string[];
  slHitSignals?: CentralSignalRecord[];
  selectedSlSignalId?: string | null;
  onSelectSlSignalId?: (id: string | null) => void;
  tpHitSignals?: CentralSignalRecord[];
  selectedTpSignalId?: string | null;
  onSelectTpSignalId?: (id: string | null) => void;
  onCorrectSignalToSlHit?: (signalId: string, slHitAt?: number, slHitPrice?: number) => void;
  livePrices?: Record<string, number>;
  onSelectSymbol: (symbol: string) => void;
  onSelectTimeframe: (tf: string) => void;
  onOpenIndicatorsTab: () => void;
  onOpenSignalsTab: () => void;
  onOpenPortfolioTab?: () => void;
  onGenerateAnalyticsSignal: (
    params: GenerateAnalyticsSignalParams
  ) => Promise<{ generated: boolean; message: string }>;
}

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];
const SCAN_BATCH_CONCURRENCY = 20;

// Shared live market scan cache (synced with Scanner tab)
const globalMarketScanCache = sharedMarketScanCache;

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '$0';
  if (vol >= 1e9) return `$${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `$${(vol / 1e6).toFixed(1)}M`;
  if (vol >= 1e3) return `$${(vol / 1e3).toFixed(0)}K`;
  return `$${vol.toFixed(0)}`;
}

interface RankedMarketCoin {
  symbol: string;
  pairLabel: string;
  livePrice: number;
  change24hPct: number;
  quoteVolume24h: number;
  sourceUsed: string;
  scannedAt: number;
  bundle?: ScannedCoinRawBundle;
  enabledIndicators: EvaluatedIndicatorItem[];
  aggregate: IndicatorAggregateResult;
}

interface VetoInspectData {
  symbol: string;
  pairLabel: string;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  confidence: number;
  livePrice: number;
  agentVerdict: FreeAgentCouncilVerdict;
  blockedIndicators: EvaluatedIndicatorItem[];
  opposingIndicators: EvaluatedIndicatorItem[];
}

const EMPTY_STRING_LIST: string[] = [];

export const AnalyticsIndicatorsPanel: React.FC<AnalyticsIndicatorsPanelProps> = ({
  symbol,
  timeframe,
  report,
  institutionalData,
  aiSuite,
  smcResult,
  orderflowReport,
  enabledMap,
  discoveredPairs,
  btcCandles15m,
  btcCandles1h,
  candles,
  newsSentinel,
  activeSignalSymbols = EMPTY_STRING_LIST,
  activeSignalKeys = EMPTY_STRING_LIST,
  slHitSignals = [],
  selectedSlSignalId = null,
  onSelectSlSignalId,
  tpHitSignals = [],
  selectedTpSignalId = null,
  onSelectTpSignalId,
  onCorrectSignalToSlHit,
  livePrices,
  onSelectSymbol,
  onSelectTimeframe,
  onOpenIndicatorsTab,
  onOpenSignalsTab,
  onOpenPortfolioTab,
  onGenerateAnalyticsSignal,
}) => {
  // Deep-dive inspected coin (defaults to active chart symbol, switches instantly on click)
  const [inspectedSymbol, setInspectedSymbol] = useState<string>(symbol);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [signalBiasFilter, setSignalBiasFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'NEUTRAL'>('ALL');
  const slPostMortemRef = useRef<HTMLDivElement | null>(null);
  const tpPostMortemRef = useRef<HTMLDivElement | null>(null);

  // All-market scan state
  const [scanScope, setScanScope] = useState<'TOP50' | 'TOP150' | 'ALL'>('ALL');
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [autoSignalEnabled, setAutoSignalEnabled] = useState<boolean>(false);
  const [scanTriggerVersion, setScanTriggerVersion] = useState<number>(0);
  const [cacheRevision, setCacheRevision] = useState<number>(0);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number; current: string }>({
    done: 0,
    total: 0,
    current: '',
  });
  const [analyzingSingleSymbol, setAnalyzingSingleSymbol] = useState<string | null>(null);

  // Market list filters & sorting
  const [marketSearch, setMarketSearch] = useState<string>('');
  const [marketFilter, setMarketFilter] = useState<
    'ALL' | 'OVER65' | 'LONG' | 'SHORT' | 'SQUEEZE'
  >('ALL');
  const [sortBy, setSortBy] = useState<'CONFIDENCE' | 'VOLUME' | 'CHANGE' | 'BULL' | 'BEAR'>(
    'CONFIDENCE'
  );
  const [visibleLimit, setVisibleLimit] = useState<number>(24);

  // Signal generation state
  const [generatingSymbol, setGeneratingSymbol] = useState<string | null>(null);
  const [lastDispatchNote, setLastDispatchNote] = useState<string | null>(null);
  const [dispatchedSymbols, setDispatchedSymbols] = useState<Record<string, boolean>>({});
  const [skipReasons, setSkipReasons] = useState<Record<string, string>>({});
  const [autoRetryTick, setAutoRetryTick] = useState<number>(0);
  const [vetoInspectData, setVetoInspectData] = useState<VetoInspectData | null>(null);
  const autoTriggerCooldownRef = useRef<Map<string, number>>(new Map());
  const seenActiveKeysRef = useRef<Record<string, boolean>>({});
  const inspectorRef = useRef<HTMLDivElement | null>(null);
  const [inspectedProIntel, setInspectedProIntel] = useState<FreeCryptoProIntel | null>(() =>
    getCachedFreeProIntel(symbol)
  );
  const [loadingProIntel, setLoadingProIntel] = useState<boolean>(false);

  // Close VETO modal cleanly on Escape key
  useEffect(() => {
    if (!vetoInspectData) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setVetoInspectData(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vetoInspectData]);

  // Keep inspected symbol synced if user picks a new coin globally
  useEffect(() => {
    setInspectedSymbol(symbol);
  }, [symbol]);

  // Smoothly scroll SL Post-Mortem card into view when opened from Portfolio/Signals
  useEffect(() => {
    if (!selectedSlSignalId) return;
    const timer = window.setTimeout(() => {
      slPostMortemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedSlSignalId]);

  // Smoothly scroll TP Post-Mortem card into view when opened from Portfolio/Signals
  useEffect(() => {
    if (!selectedTpSignalId) return;
    const timer = window.setTimeout(() => {
      tpPostMortemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedTpSignalId]);

  // Fetch live Free Crypto Pro Intelligence APIs (Binance Whale/Taker/OI/OBI + Bybit/OKX Funding) for inspected coin
  useEffect(() => {
    let cancelled = false;
    const cached = getCachedFreeProIntel(inspectedSymbol);
    if (cached) setInspectedProIntel(cached);
    setLoadingProIntel(true);
    fetchFreeCryptoProIntel(inspectedSymbol)
      .then((intel) => {
        if (!cancelled && intel) {
          setInspectedProIntel(intel);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingProIntel(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspectedSymbol]);

  const activeSignalKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const k of activeSignalKeys) set.add(k.toUpperCase());
    if (activeSignalKeys.length === 0) {
      for (const s of activeSignalSymbols) {
        set.add(`${s.toUpperCase()}_${timeframe.toUpperCase()}`);
      }
    }
    return set;
  }, [activeSignalKeys, activeSignalSymbols, timeframe]);

  // Auto-unlock symbol+timeframe when its active trade closes (TP or SL hit)
  useEffect(() => {
    for (const k of activeSignalKeySet) {
      seenActiveKeysRef.current[k] = true;
    }
    const closedKeys: string[] = [];
    for (const k of Object.keys(seenActiveKeysRef.current)) {
      if (!activeSignalKeySet.has(k)) {
        delete seenActiveKeysRef.current[k];
        autoTriggerCooldownRef.current.delete(`${k}_LONG`);
        autoTriggerCooldownRef.current.delete(`${k}_SHORT`);
        closedKeys.push(k);
      }
    }
    if (closedKeys.length > 0) {
      setDispatchedSymbols((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of closedKeys) {
          if (next[k]) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [activeSignalKeySet]);

  const [extraCatalogPairs, setExtraCatalogPairs] = useState<DiscoveredPair[]>([]);

  useEffect(() => {
    if (discoveredPairs.length >= 120 || extraCatalogPairs.length >= 120) return;
    let cancelled = false;
    discoverAllActiveUsdtPairs(false)
      .then((snap) => {
        if (!cancelled && snap?.pairs?.length > 0) {
          setExtraCatalogPairs(snap.pairs);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [discoveredPairs.length, extraCatalogPairs.length]);

  // Sort entire crypto market universe by 24h liquidity so high-volume coins scan first
  const sortedMarketUniverse = useMemo(() => {
    const mergedMap = new Map<string, DiscoveredPair>();
    for (const p of extraCatalogPairs) {
      if (p && p.symbol && p.symbol.endsWith('USDT')) mergedMap.set(p.symbol, p);
    }
    for (const p of discoveredPairs) {
      if (p && p.symbol && p.symbol.endsWith('USDT')) mergedMap.set(p.symbol, p);
    }
    const list = Array.from(mergedMap.values());
    list.sort((a, b) => (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0));
    return list;
  }, [discoveredPairs, extraCatalogPairs]);

  const targetScanList = useMemo(() => {
    if (scanScope === 'TOP50') return sortedMarketUniverse.slice(0, 50);
    if (scanScope === 'TOP150') return sortedMarketUniverse.slice(0, 150);
    return sortedMarketUniverse;
  }, [sortedMarketUniverse, scanScope]);

  const pairLookupRef = useRef<Map<string, DiscoveredPair>>(new Map());
  const btc15mRef = useRef<TechnicalCandle[] | undefined>(btcCandles15m);
  const btc1hRef = useRef<TechnicalCandle[] | undefined>(btcCandles1h);
  const altBreadthRef = useRef<number | null>(null);

  const top20AltBreadthPct = useMemo(() => {
    const alts = sortedMarketUniverse.filter((p) => p.symbol !== 'BTCUSDT').slice(0, 20);
    if (alts.length === 0) return null;
    const positive = alts.filter((p) => p.change24hPct > 0).length;
    return Number(((positive / alts.length) * 100).toFixed(1));
  }, [sortedMarketUniverse]);

  useEffect(() => {
    const m = new Map<string, DiscoveredPair>();
    for (const p of sortedMarketUniverse) m.set(p.symbol, p);
    pairLookupRef.current = m;
    altBreadthRef.current = top20AltBreadthPct;
  }, [sortedMarketUniverse, top20AltBreadthPct]);

  useEffect(() => {
    btc15mRef.current = btcCandles15m;
    btc1hRef.current = btcCandles1h;
  }, [btcCandles15m, btcCandles1h]);

  const targetSymbolsKey = useMemo(
    () => targetScanList.map((p) => p.symbol).join(','),
    [targetScanList]
  );

  const activeProIndicators = useMemo(() => {
    if (!candles || candles.length < 30) return undefined;
    const btcRef = btcCandles15m && btcCandles15m.length >= 25 ? btcCandles15m : btcCandles1h;
    return computeProIndicators(candles, btcRef);
  }, [candles, btcCandles15m, btcCandles1h]);

  // Build live evaluated indicators for the active App-selected coin immediately (including all 9 Pro Indicators)
  const activeSelectedEvaluated = useMemo(
    () =>
      buildEvaluatedIndicatorItems({
        report,
        institutionalData,
        aiSuite,
        smcResult,
        orderflowReport,
        proIndicators: activeProIndicators,
      }),
    [report, institutionalData, aiSuite, smcResult, orderflowReport, activeProIndicators]
  );

  // True 24/7 continuous periodic market re-scan & auto-trigger retry pulse
  useEffect(() => {
    if (!isScanning) return;
    const scanTimer = window.setInterval(() => {
      setScanTriggerVersion((v) => v + 1);
    }, 75_000);
    const retryTimer = window.setInterval(() => {
      setAutoRetryTick((t) => t + 1);
    }, 30_000);
    return () => {
      window.clearInterval(scanTimer);
      window.clearInterval(retryTimer);
    };
  }, [isScanning]);

  // Continuously scan ALL target crypto coins in fast 20-coin server batches (never aborted by live price ticks)
  useEffect(() => {
    const targetSymbols = targetSymbolsKey ? targetSymbolsKey.split(',').filter(Boolean) : [];
    if (!isScanning || targetSymbols.length === 0) return;

    let cancelled = false;
    const total = targetSymbols.length;

    const now = Date.now();
    const freshThresholdMs = 90 * 1000;
    const queue = targetSymbols.filter((sym) => {
      const existing = globalMarketScanCache.get(`${sym}_${timeframe}`);
      return !existing || now - existing.scannedAt > freshThresholdMs;
    });

    const alreadyFreshCount = total - queue.length;
    setScanProgress({
      done: alreadyFreshCount,
      total,
      current: queue[0]?.replace(/USDT$/, '') || 'Complete',
    });

    if (queue.length === 0) {
      return;
    }

    (async () => {
      let completed = alreadyFreshCount;
      for (let i = 0; i < queue.length; i += SCAN_BATCH_CONCURRENCY) {
        if (cancelled) break;
        const batchSymbols = queue.slice(i, i + SCAN_BATCH_CONCURRENCY);
        setScanProgress({
          done: completed,
          total,
          current: batchSymbols
            .slice(0, 4)
            .map((s) => s.replace(/USDT$/, ''))
            .join(', '),
        });

        try {
          const batchRes = await fetchMultiExchangeKlinesBatch(batchSymbols, timeframe, 220);
          if (cancelled) break;

          for (const sym of batchSymbols) {
            const klineEntry = batchRes[sym];
            const pair = pairLookupRef.current.get(sym);
            if (!pair || !klineEntry || klineEntry.candles.length < 60) continue;
            try {
              const bundle = analyzeCoinWithAllIndicators({
                pair,
                timeframe,
                candles: klineEntry.candles,
                sourceUsed: klineEntry.sourceUsed,
                btcCandles15m: btc15mRef.current,
                btcCandles1h: btc1hRef.current,
                altBreadthPct: altBreadthRef.current,
                newsSentinel,
              });
              globalMarketScanCache.set(`${sym}_${timeframe}`, bundle);
            } catch {
              // skip individual coin analysis failure
            }
          }
        } catch {
          // continue to next batch
        }

        completed = Math.min(total, completed + batchSymbols.length);
        if (!cancelled) {
          setScanProgress({
            done: completed,
            total,
            current:
              completed >= total
                ? 'Complete'
                : batchSymbols[batchSymbols.length - 1]?.replace(/USDT$/, '') || '',
          });
          setCacheRevision((v) => v + 1);
        }

        if (!cancelled && i + SCAN_BATCH_CONCURRENCY < queue.length) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isScanning, targetSymbolsKey, timeframe, scanTriggerVersion]);

  // On-demand single coin analysis for ANY coin searched by the user
  const analyzeSingleCoinNow = useCallback(
    async (pair: DiscoveredPair) => {
      setAnalyzingSingleSymbol(pair.symbol);
      try {
        const res = await fetchMultiExchangeKlines(
          pair.symbol,
          timeframe,
          'AUTO',
          pair.markPrice || 1,
          pair.vol || 0.03,
          220
        );
        if (res.candles && res.candles.length >= 60) {
          const bundle = analyzeCoinWithAllIndicators({
            pair,
            timeframe,
            candles: res.candles,
            sourceUsed: res.sourceUsed,
            btcCandles15m,
            btcCandles1h,
            altBreadthPct: top20AltBreadthPct,
            newsSentinel,
          });
          globalMarketScanCache.set(`${pair.symbol}_${timeframe}`, bundle);
          setCacheRevision((v) => v + 1);
          setInspectedSymbol(pair.symbol);
          onSelectSymbol(pair.symbol);
        }
      } finally {
        setAnalyzingSingleSymbol(null);
      }
    },
    [timeframe, btcCandles15m, btcCandles1h, top20AltBreadthPct, newsSentinel, onSelectSymbol]
  );

  // Build ranked list of ALL scanned coins (re-evaluates instantaneously when enabledMap changes!)
  const rankedCoins: RankedMarketCoin[] = useMemo(() => {
    void cacheRevision; // depend on live scan cache updates
    const map = new Map<string, RankedMarketCoin>();

    // 1. Seed all cached scanned coins for the active timeframe
    for (const pair of sortedMarketUniverse) {
      const bundle = globalMarketScanCache.get(`${pair.symbol}_${timeframe}`);
      if (!bundle) continue;
      const { enabledIndicators, aggregate } = aggregateIndicatorsWithEnabledMap(
        bundle.allIndicators,
        enabledMap,
        {
          symbol: pair.symbol,
          atrPct: bundle.report?.atrPct,
          candles: bundle.candles,
          volumeRatio: bundle.report?.volumeRatio,
        }
      );
      map.set(pair.symbol, {
        symbol: pair.symbol,
        pairLabel: pair.symbol.replace(/USDT$/, '/USDT'),
        livePrice: bundle.livePrice || pair.markPrice,
        change24hPct: pair.change24hPct,
        quoteVolume24h: pair.quoteVolume24h,
        sourceUsed: bundle.sourceUsed,
        scannedAt: bundle.scannedAt,
        bundle,
        enabledIndicators,
        aggregate,
      });
    }

    // 2. Always ensure the live active symbol from App is represented with freshest chart data
    const activePairMeta = sortedMarketUniverse.find((p) => p.symbol === symbol);
    const existingBundle = globalMarketScanCache.get(`${symbol}_${timeframe}`);
    const { enabledIndicators: activeEnabled, aggregate: activeAgg } =
      aggregateIndicatorsWithEnabledMap(activeSelectedEvaluated, enabledMap, {
        symbol,
        atrPct: report?.atrPct,
        candles: existingBundle?.candles,
        volumeRatio: report?.volumeRatio,
      });
    map.set(symbol, {
      symbol,
      pairLabel: symbol.replace(/USDT$/, '/USDT'),
      livePrice: report?.closePrice || activePairMeta?.markPrice || existingBundle?.livePrice || 0,
      change24hPct: activePairMeta?.change24hPct || existingBundle?.change24hPct || 0,
      quoteVolume24h: activePairMeta?.quoteVolume24h || existingBundle?.quoteVolume24h || 0,
      sourceUsed: existingBundle?.sourceUsed || 'LIVE FEED',
      scannedAt: Date.now(),
      bundle: existingBundle,
      enabledIndicators: activeEnabled,
      aggregate: activeAgg,
    });

    return Array.from(map.values());
  }, [
    cacheRevision,
    sortedMarketUniverse,
    timeframe,
    enabledMap,
    symbol,
    activeSelectedEvaluated,
    report?.closePrice,
  ]);

  // Smart Market-Wide Pulse Analytics
  const marketPulse = useMemo(() => {
    const total = rankedCoins.length;
    const longs = rankedCoins.filter((c) => c.aggregate.direction === 'LONG');
    const shorts = rankedCoins.filter((c) => c.aggregate.direction === 'SHORT');
    const over65 = rankedCoins.filter((c) => c.aggregate.qualifiesOver65);
    const over65Long = over65.filter((c) => c.aggregate.direction === 'LONG').length;
    const over65Short = over65.filter((c) => c.aggregate.direction === 'SHORT').length;
    const squeezeCount = rankedCoins.filter((c) => c.aggregate.hasSqueeze).length;

    const bullPct = total > 0 ? Math.round((longs.length / total) * 100) : 50;
    const bearPct = total > 0 ? Math.round((shorts.length / total) * 100) : 50;

    const strongestLong = [...longs].sort(
      (a, b) =>
        b.aggregate.confidence - a.aggregate.confidence ||
        b.aggregate.bullVotes - a.aggregate.bullVotes
    )[0];

    const strongestShort = [...shorts].sort(
      (a, b) =>
        b.aggregate.confidence - a.aggregate.confidence ||
        b.aggregate.bearVotes - a.aggregate.bearVotes
    )[0];

    return {
      total,
      longCount: longs.length,
      shortCount: shorts.length,
      over65Count: over65.length,
      over65Long,
      over65Short,
      squeezeCount,
      bullPct,
      bearPct,
      strongestLong,
      strongestShort,
    };
  }, [rankedCoins]);

  useEffect(() => {
    if (marketPulse.total >= 5) {
      setGlobalMarketBreadthSnapshot({
        bullPct: marketPulse.bullPct,
        bearPct: marketPulse.bearPct,
        longCount: marketPulse.longCount,
        shortCount: marketPulse.shortCount,
        total: marketPulse.total,
      });
    }
  }, [marketPulse.bullPct, marketPulse.bearPct, marketPulse.longCount, marketPulse.shortCount, marketPulse.total]);

  // Auto-generate live signal immediately whenever score >= 74% AND 6/6 Agents / 0 Veto pass
  useEffect(() => {
    if (!autoSignalEnabled) return;
    void autoRetryTick;
    const reasonUpdates: Record<string, string | null> = {};

    const candidates = rankedCoins
      .filter((c) => {
        if (!c.aggregate.qualifiesOver65 || c.aggregate.direction === 'NEUTRAL') {
          return false;
        }
        const key = `${c.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
        const alreadyActive = Boolean(dispatchedSymbols[key] || activeSignalKeySet.has(key));
        if (alreadyActive) {
          reasonUpdates[key] = null;
          return false;
        }
        if (c.aggregate.vetoCode) {
          reasonUpdates[key] = c.aggregate.vetoCode;
          return false;
        }
        const breadthGuard =
          marketPulse.total >= 5
            ? evaluateMarketBreadthConflict({
                direction: c.aggregate.direction,
                bullPct: marketPulse.bullPct,
                bearPct: marketPulse.bearPct,
              })
            : { blocked: false };
        if (breadthGuard.blocked) {
          reasonUpdates[key] = `Breadth Guard (${marketPulse.bullPct}%B/${marketPulse.bearPct}%S)`;
          return false;
        }
        if (c.quoteVolume24h > 0 && c.quoteVolume24h < 25000) {
          reasonUpdates[key] = 'Skipped: Low Volume';
          return false;
        }
        const council = c.bundle?.agentVerdict;
        if (council && council.vetoes > 0) {
          reasonUpdates[key] = `Vetoed (${council.vetoes})`;
          return false;
        }
        if (!council || council.approvals < council.totalAgents) {
          const countStr = council ? `${council.approvals}/${council.totalAgents}` : '0/6';
          reasonUpdates[key] = `Waiting: ${countStr} Agents`;
          return false;
        }
        if (!c.bundle?.candles || c.bundle.candles.length < 201) {
          reasonUpdates[key] = 'Waiting: <201 Candles';
          return false;
        }
        if (activeSignalKeySet.size >= 60) {
          reasonUpdates[key] = 'Skipped: Max Active Limit (60)';
          return false;
        }
        reasonUpdates[key] = null;
        return true;
      })
      .sort(
        (a, b) =>
          (b.bundle?.agentVerdict?.consensusScore || b.aggregate.confidence) -
          (a.bundle?.agentVerdict?.consensusScore || a.aggregate.confidence)
      )
      .slice(0, 8);

    if (Object.keys(reasonUpdates).length > 0) {
      setSkipReasons((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [k, val] of Object.entries(reasonUpdates)) {
          if (val === null) {
            if (k in next) {
              delete next[k];
              changed = true;
            }
          } else if (next[k] !== val) {
            next[k] = val;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }

    if (candidates.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const coin of candidates) {
        if (cancelled) break;
        const key = `${coin.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
        const dedupeKey = `${key}_${coin.aggregate.direction}`;
        const lastTriggered = autoTriggerCooldownRef.current.get(dedupeKey) || 0;
        const now = Date.now();
        if (now - lastTriggered < 45 * 1000) continue;

        autoTriggerCooldownRef.current.set(dedupeKey, now);
        try {
          const res = await onGenerateAnalyticsSignal({
            symbol: coin.symbol,
            timeframe,
            direction: coin.aggregate.direction as 'LONG' | 'SHORT',
            confidence: coin.aggregate.confidence,
            enabledCount: coin.aggregate.enabledCount,
            bullVotes: coin.aggregate.bullVotes,
            bearVotes: coin.aggregate.bearVotes,
            blockedVotes: coin.aggregate.blockedVotes,
            agentVerdict: coin.bundle?.agentVerdict,
            autoTriggered: true,
            candles: coin.bundle?.candles,
            technicalReport: coin.bundle?.report,
            orderflowReport: coin.bundle?.orderflowReport,
          });
          if (!cancelled && res.generated) {
            setDispatchedSymbols((prev) => ({ ...prev, [key]: true }));
            setLastDispatchNote(res.message);
          } else if (!cancelled) {
            const msg = res.message || 'Skipped: Guard Filter';
            const reason = /Active|Exists/i.test(msg)
              ? 'Skipped: Active Trade Exists'
              : /Volume/i.test(msg)
              ? 'Skipped: Low Volume'
              : /Veto|Agent/i.test(msg)
              ? `Skipped: ${msg.replace(/^Skipped:\s*/i, '').slice(0, 32)}`
              : /Slippage|Retest|Candle/i.test(msg)
              ? 'Skipped: Entry Risk Guard'
              : 'Skipped: Guard Filter';
            setSkipReasons((prev) => (prev[key] === reason ? prev : { ...prev, [key]: reason }));
          }
        } catch {
          // ignore individual auto-trigger error
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [autoSignalEnabled, autoRetryTick, rankedCoins, timeframe, activeSignalKeySet, dispatchedSymbols, onGenerateAnalyticsSignal]);

  const handleGenerateForCoin = useCallback(
    async (coin: RankedMarketCoin) => {
      if (!coin.aggregate.qualifiesOver65 || coin.aggregate.direction === 'NEUTRAL') return;
      const key = `${coin.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
      setGeneratingSymbol(coin.symbol);
      try {
        const res = await onGenerateAnalyticsSignal({
          symbol: coin.symbol,
          timeframe,
          direction: coin.aggregate.direction,
          confidence: coin.aggregate.confidence,
          enabledCount: coin.aggregate.enabledCount,
          bullVotes: coin.aggregate.bullVotes,
          bearVotes: coin.aggregate.bearVotes,
          blockedVotes: coin.aggregate.blockedVotes,
          agentVerdict: coin.bundle?.agentVerdict,
          autoTriggered: false,
          candles: coin.bundle?.candles,
          technicalReport: coin.bundle?.report,
          orderflowReport: coin.bundle?.orderflowReport,
        });
        if (res.generated) {
          setDispatchedSymbols((prev) => ({ ...prev, [key]: true }));
          setSkipReasons((prev) => {
            if (!(key in prev)) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
        } else {
          setSkipReasons((prev) => ({
            ...prev,
            [key]: /Active|Exists/i.test(res.message)
              ? 'Skipped: Active Trade Exists'
              : /Veto/i.test(res.message)
              ? `Vetoed`
              : 'Skipped: Guard Filter',
          }));
        }
        setLastDispatchNote(res.message);
      } finally {
        setGeneratingSymbol(null);
      }
    },
    [timeframe, onGenerateAnalyticsSignal]
  );

  const openVetoModalForCoin = useCallback(
    (coin: RankedMarketCoin, overrideVerdict?: FreeAgentCouncilVerdict | null) => {
      const verdict = overrideVerdict ?? coin.bundle?.agentVerdict;
      if (!verdict) return;
      const oppSig =
        coin.aggregate.direction === 'LONG'
          ? 'BEARISH'
          : coin.aggregate.direction === 'SHORT'
          ? 'BULLISH'
          : null;
      setVetoInspectData({
        symbol: coin.symbol,
        pairLabel: coin.pairLabel,
        direction: coin.aggregate.direction,
        confidence: coin.aggregate.confidence,
        livePrice: coin.livePrice,
        agentVerdict: verdict,
        blockedIndicators: coin.enabledIndicators.filter((ind) => ind.signal === 'BLOCKED'),
        opposingIndicators: oppSig
          ? coin.enabledIndicators.filter((ind) => ind.signal === oppSig)
          : [],
      });
    },
    []
  );

  // Filtered & sorted market list
  const filteredMarketCoins = useMemo(() => {
    const q = marketSearch.trim().toUpperCase().replace(/\/USDT$/, '').replace(/USDT$/, '');
    let list = rankedCoins.filter((c) => {
      if (q && !c.symbol.includes(q) && !c.pairLabel.includes(q)) return false;
      if (marketFilter === 'OVER65') return c.aggregate.qualifiesOver65;
      if (marketFilter === 'LONG') return c.aggregate.direction === 'LONG' && c.aggregate.confidence >= 55;
      if (marketFilter === 'SHORT') return c.aggregate.direction === 'SHORT' && c.aggregate.confidence >= 55;
      if (marketFilter === 'SQUEEZE') return c.aggregate.hasSqueeze;
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === 'VOLUME') return (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0);
      if (sortBy === 'CHANGE') return Math.abs(b.change24hPct || 0) - Math.abs(a.change24hPct || 0);
      if (sortBy === 'BULL') return b.aggregate.bullVotes - a.aggregate.bullVotes;
      if (sortBy === 'BEAR') return b.aggregate.bearVotes - a.aggregate.bearVotes;
      // Default: Confidence % (qualifying >65% first, then highest confidence, then volume)
      if (a.aggregate.qualifiesOver65 !== b.aggregate.qualifiesOver65) {
        return a.aggregate.qualifiesOver65 ? -1 : 1;
      }
      return (
        b.aggregate.confidence - a.aggregate.confidence ||
        (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0)
      );
    });

    return list;
  }, [rankedCoins, marketSearch, marketFilter, sortBy]);

  // If the user searches for a coin in discoveredPairs that hasn't been scanned yet, offer 1-click live analysis
  const unscannedSearchMatches = useMemo(() => {
    const q = marketSearch.trim().toUpperCase().replace(/\/USDT$/, '').replace(/USDT$/, '');
    if (!q) return [];
    const scannedSet = new Set(rankedCoins.map((c) => c.symbol));
    return sortedMarketUniverse
      .filter((p) => !scannedSet.has(p.symbol) && (p.symbol.includes(q) || p.baseCoin.includes(q)))
      .slice(0, 6);
  }, [marketSearch, rankedCoins, sortedMarketUniverse]);

  // Resolve deep-dive inspected coin
  const inspectedCoin: RankedMarketCoin = useMemo(() => {
    return (
      rankedCoins.find((c) => c.symbol === inspectedSymbol) ||
      rankedCoins.find((c) => c.symbol === symbol) ||
      rankedCoins[0]
    );
  }, [rankedCoins, inspectedSymbol, symbol]);

  // Live Free 6-Agent Consensus Council Verdict for the Deep-Dive Inspected Coin
  const inspectedAgentVerdict: FreeAgentCouncilVerdict | null = useMemo(() => {
    if (!inspectedCoin) return null;
    const coinReport = inspectedCoin.bundle?.report || (inspectedCoin.symbol === symbol ? report : undefined);
    const coinProInds =
      inspectedCoin.bundle?.proIndicators ||
      (inspectedCoin.symbol === symbol ? activeProIndicators : undefined);
    if (!coinReport || !coinProInds) return inspectedCoin.bundle?.agentVerdict ?? null;

    return evaluateFreeCryptoAgentCouncil({
      symbol: inspectedCoin.symbol,
      direction: inspectedCoin.aggregate.direction,
      indicatorConfidence: inspectedCoin.aggregate.confidence,
      bullVotes: inspectedCoin.aggregate.bullVotes,
      bearVotes: inspectedCoin.aggregate.bearVotes,
      blockedVotes: inspectedCoin.aggregate.blockedVotes,
      report: coinReport,
      proIndicators: coinProInds,
      orderflowReport: inspectedCoin.bundle?.orderflowReport || orderflowReport,
      proIntel: inspectedProIntel,
      newsSentinel,
      btcTrendBias: inspectedCoin.bundle?.btcTrendBias || 'NEUTRAL',
    });
  }, [inspectedCoin, symbol, report, activeProIndicators, orderflowReport, inspectedProIntel, newsSentinel]);

  const handleInspectCoin = useCallback(
    (coinSymbol: string) => {
      setInspectedSymbol(coinSymbol);
      onSelectSymbol(coinSymbol);
      setSelectedCategory('ALL');
      setSignalBiasFilter('ALL');
      setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    },
    [onSelectSymbol]
  );

  const handleRescanAll = () => {
    for (const pair of targetScanList) {
      globalMarketScanCache.delete(`${pair.symbol}_${timeframe}`);
    }
    setCacheRevision((v) => v + 1);
    setIsScanning(true);
    setScanTriggerVersion((v) => v + 1);
  };

  // Deep-dive inspector categories & visible indicators
  const inspectorEnabledIndicators = inspectedCoin?.enabledIndicators || [];
  const inspectorCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of inspectorEnabledIndicators) set.add(item.category);
    return ['ALL', ...Array.from(set)];
  }, [inspectorEnabledIndicators]);

  const inspectorVisibleIndicators = useMemo(() => {
    return inspectorEnabledIndicators.filter((ind) => {
      if (selectedCategory !== 'ALL' && ind.category !== selectedCategory) return false;
      if (signalBiasFilter === 'BULLISH') return ind.signal === 'BULLISH';
      if (signalBiasFilter === 'BEARISH') return ind.signal === 'BEARISH';
      if (signalBiasFilter === 'NEUTRAL')
        return ind.signal === 'NEUTRAL' || ind.signal === 'BLOCKED';
      return true;
    });
  }, [inspectorEnabledIndicators, selectedCategory, signalBiasFilter]);

  const enabledIndicatorCount = inspectedCoin?.aggregate.enabledCount ?? 0;
  const totalIndicatorCount = inspectedCoin?.aggregate.totalCount ?? activeSelectedEvaluated.length;
  const scanPct =
    scanProgress.total > 0
      ? Math.min(100, Math.round((scanProgress.done / scanProgress.total) * 100))
      : 0;

  return (
    <section className="space-y-5 pb-28 sm:pb-24">
      {/* ===================================================================== */}
      {/* 1. ALL-MARKET INDICATORS COMMAND HEADER                               */}
      {/* ===================================================================== */}
      <div className="rounded-[24px] bg-gradient-to-br from-[#0F182D] via-[#0B1222] to-[#080D1A] border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-500 to-sky-500 flex items-center justify-center text-white shadow-lg shadow-emerald-500/20 shrink-0">
              <Radar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-xl font-extrabold text-white tracking-tight">
                  All-Market Indicators Analytics
                </h2>
                <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-mono font-extrabold">
                  {sortedMarketUniverse.length} COINS
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 text-[10px] font-mono font-extrabold">
                  {timeframe.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                Running {enabledIndicatorCount}/{totalIndicatorCount} enabled indicators across the entire crypto market · Auto-signals at ≥{SIGNAL_CONFIDENCE_THRESHOLD}% confidence
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {tpHitSignals.length > 0 && onSelectTpSignalId && !selectedTpSignalId && (
              <button
                type="button"
                onClick={() => onSelectTpSignalId(tpHitSignals[0].id)}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-bold text-emerald-200 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              >
                <Trophy className="w-3.5 h-3.5 text-emerald-400" />
                <span>TP Post-Mortem ({tpHitSignals.length})</span>
              </button>
            )}
            {slHitSignals.length > 0 && onSelectSlSignalId && !selectedSlSignalId && (
              <button
                type="button"
                onClick={() => onSelectSlSignalId(slHitSignals[0].id)}
                className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-bold text-amber-200 flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              >
                <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                <span>SL Post-Mortem ({slHitSignals.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenIndicatorsTab}
              className="px-3.5 py-2 rounded-xl bg-[#141E33] hover:bg-[#1B2844] border border-slate-700/80 text-xs font-bold text-amber-300 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Indicators ({enabledIndicatorCount} ON)</span>
            </button>
            <button
              type="button"
              onClick={onOpenSignalsTab}
              className="px-3.5 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-bold text-sky-300 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <span>2. Signals Tab</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {onOpenPortfolioTab && (
              <button
                type="button"
                onClick={onOpenPortfolioTab}
                className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-bold text-emerald-300 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>3. Live Portfolio</span>
              </button>
            )}
          </div>
        </div>

        {/* Live 3-Stage Autonomous Pipeline Strip */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-[#070C18]/90 border border-slate-800/80 rounded-xl px-3 py-2">
          <span className="text-emerald-300 font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>1. Analytics ({enabledIndicatorCount} Pro Indicators + 6 Free Agents)</span>
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
          <button
            type="button"
            onClick={onOpenSignalsTab}
            className="text-sky-300 hover:text-sky-200 font-bold cursor-pointer"
          >
            2. Auto-Dispatch to Signals Tab
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
          <button
            type="button"
            onClick={() => onOpenPortfolioTab?.()}
            className="text-amber-300 hover:text-amber-200 font-bold cursor-pointer"
          >
            3. Live Real-Time Portfolio Tracking
          </button>
        </div>

        {/* Live Scan Controls: Timeframe, Market Scope, Pause/Resume, Rescan, Auto-Signal */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80 font-mono">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] text-slate-400 uppercase mr-1">TF:</span>
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  tf === timeframe
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-[#080E1B] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}

            <span className="text-[10px] text-slate-400 uppercase ml-2 mr-1">Scope:</span>
            {(
              [
                { id: 'TOP50', label: 'Top 50' },
                { id: 'TOP150', label: 'Top 150' },
                { id: 'ALL', label: `All (${sortedMarketUniverse.length})` },
              ] as const
            ).map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  setScanScope(sc.id);
                  setIsScanning(true);
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  scanScope === sc.id
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                    : 'bg-[#080E1B] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setAutoSignalEnabled((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 transition-all cursor-pointer ${
                autoSignalEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#080E1B] border-slate-800 text-slate-400'
              }`}
              title={`Automatically dispatch formatted VIP signals when any scanned coin passes ≥${SIGNAL_CONFIDENCE_THRESHOLD}% confidence and Pro Confluence`}
            >
              <Zap className="w-3 h-3" />
              <span>Auto ≥{SIGNAL_CONFIDENCE_THRESHOLD}%: {autoSignalEnabled ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsScanning((v) => !v)}
              className="px-2.5 py-1.5 rounded-xl bg-[#080E1B] hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              {isScanning ? <Pause className="w-3 h-3 text-amber-400" /> : <Play className="w-3 h-3 text-emerald-400" />}
              <span>{isScanning ? 'Pause' : 'Resume'}</span>
            </button>

            <button
              type="button"
              onClick={handleRescanAll}
              className="px-2.5 py-1.5 rounded-xl bg-[#080E1B] hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-sky-300 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isScanning && scanPct < 100 ? 'animate-spin' : ''}`} />
              <span>Rescan</span>
            </button>
          </div>
        </div>

        {/* Live Market Scan Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-slate-300 flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  isScanning && scanPct < 100
                    ? 'bg-emerald-400 animate-pulse'
                    : scanPct >= 100
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
                }`}
              />
              <span>
                {scanPct >= 100
                  ? `Market Scan Complete — ${rankedCoins.length} Crypto Coins Analyzed`
                  : isScanning
                  ? `Live Scanning: ${scanProgress.current || 'Market'} (${scanProgress.done}/${scanProgress.total} coins)`
                  : `Scan Paused (${rankedCoins.length}/${scanProgress.total} coins analyzed)`}
              </span>
            </span>
            <span className="text-emerald-400 font-bold tabular-nums">{scanPct}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-emerald-400 to-teal-400 transition-all duration-300"
              style={{ width: `${Math.max(3, scanPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 1B. DEDICATED SL & TP POST-MORTEM ANALYSIS CARDS (WHEN OPENED)        */}
      {/* ===================================================================== */}
      {selectedTpSignalId && tpHitSignals.length > 0 && (
        <div ref={tpPostMortemRef} className="scroll-mt-4">
          <TpPostMortemCard
            tpHitSignals={tpHitSignals}
            selectedSignalId={selectedTpSignalId}
            enabledMap={enabledMap}
            livePrices={livePrices}
            onSelectSignalId={(id) => onSelectTpSignalId?.(id)}
            onCorrectSignalToSlHit={onCorrectSignalToSlHit}
            onClose={() => onSelectTpSignalId?.(null)}
            onOpenIndicatorsTab={onOpenIndicatorsTab}
          />
        </div>
      )}

      {selectedSlSignalId && slHitSignals.length > 0 && (
        <div ref={slPostMortemRef} className="scroll-mt-4">
          <SlPostMortemCard
            slHitSignals={slHitSignals}
            selectedSignalId={selectedSlSignalId}
            enabledMap={enabledMap}
            livePrices={livePrices}
            onSelectSignalId={(id) => onSelectSlSignalId?.(id)}
            onClose={() => onSelectSlSignalId?.(null)}
            onOpenIndicatorsTab={onOpenIndicatorsTab}
          />
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. SMART MARKET PULSE OVERVIEW (4 LIVE KPI CARDS)                     */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: Market Breadth */}
        <div className="rounded-2xl bg-[#0D1424] border border-slate-800/80 p-3.5 sm:p-4 space-y-2">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide flex items-center justify-between">
            <span>Market Breadth</span>
            <span className="font-mono text-slate-500">{marketPulse.total} coins</span>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg sm:text-xl font-extrabold text-emerald-400">
              {marketPulse.bullPct}% Bull
            </span>
            <span className="text-sm font-bold text-rose-400">
              {marketPulse.bearPct}% Bear
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-rose-500/40 overflow-hidden flex">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${marketPulse.bullPct}%` }}
            />
          </div>
        </div>

        {/* Card 2: >65% Ready Signals */}
        <button
          type="button"
          onClick={() => setMarketFilter(marketFilter === 'OVER65' ? 'ALL' : 'OVER65')}
          className={`text-left rounded-2xl border p-3.5 sm:p-4 space-y-1.5 transition-all cursor-pointer ${
            marketFilter === 'OVER65'
              ? 'bg-emerald-950/40 border-emerald-500/60'
              : 'bg-[#0D1424] border-slate-800/80 hover:border-emerald-500/40'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide flex items-center justify-between">
            <span>≥{SIGNAL_CONFIDENCE_THRESHOLD}% Signal Ready</span>
            <Zap className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-2xl font-mono font-extrabold text-white tabular-nums">
            {marketPulse.over65Count}
          </div>
          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
            <span className="text-emerald-400 font-bold">{marketPulse.over65Long} LONG</span>
            <span>·</span>
            <span className="text-rose-400 font-bold">{marketPulse.over65Short} SHORT</span>
          </div>
        </button>

        {/* Card 3: Strongest LONG */}
        <button
          type="button"
          disabled={!marketPulse.strongestLong}
          onClick={() =>
            marketPulse.strongestLong && handleInspectCoin(marketPulse.strongestLong.symbol)
          }
          className="text-left rounded-2xl bg-[#0D1424] hover:bg-[#111B30] border border-emerald-500/25 hover:border-emerald-500/50 p-3.5 sm:p-4 space-y-1 transition-all cursor-pointer disabled:opacity-50"
        >
          <div className="text-[11px] font-bold text-emerald-400 uppercase tracking-wide flex items-center justify-between">
            <span>Top Bullish Coin</span>
            <TrendingUp className="w-3.5 h-3.5" />
          </div>
          {marketPulse.strongestLong ? (
            <>
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <span className="text-base sm:text-lg font-extrabold text-white truncate">
                  {marketPulse.strongestLong.pairLabel}
                </span>
                <span className="text-base font-extrabold text-emerald-400 tabular-nums">
                  {marketPulse.strongestLong.aggregate.confidence}%
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {marketPulse.strongestLong.aggregate.bullVotes} Bull · ${formatSignalPrice(marketPulse.strongestLong.livePrice)}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500 pt-1">Scanning market...</div>
          )}
        </button>

        {/* Card 4: Strongest SHORT */}
        <button
          type="button"
          disabled={!marketPulse.strongestShort}
          onClick={() =>
            marketPulse.strongestShort && handleInspectCoin(marketPulse.strongestShort.symbol)
          }
          className="text-left rounded-2xl bg-[#0D1424] hover:bg-[#111B30] border border-rose-500/25 hover:border-rose-500/50 p-3.5 sm:p-4 space-y-1 transition-all cursor-pointer disabled:opacity-50"
        >
          <div className="text-[11px] font-bold text-rose-400 uppercase tracking-wide flex items-center justify-between">
            <span>Top Bearish Coin</span>
            <TrendingDown className="w-3.5 h-3.5" />
          </div>
          {marketPulse.strongestShort ? (
            <>
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <span className="text-base sm:text-lg font-extrabold text-white truncate">
                  {marketPulse.strongestShort.pairLabel}
                </span>
                <span className="text-base font-extrabold text-rose-400 tabular-nums">
                  {marketPulse.strongestShort.aggregate.confidence}%
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {marketPulse.strongestShort.aggregate.bearVotes} Bear · ${formatSignalPrice(marketPulse.strongestShort.livePrice)}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500 pt-1">Scanning market...</div>
          )}
        </button>
      </div>

      {/* Dispatch Status Toast */}
      {lastDispatchNote && (
        <div className="rounded-2xl bg-[#0B1528] border border-sky-500/40 px-4 py-3 text-xs font-mono text-sky-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{lastDispatchNote}</span>
          </span>
          <button
            type="button"
            onClick={() => setLastDispatchNote(null)}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 3. SMART ALL-COIN INDICATORS MATRIX (SEARCH + FILTERS + CARDS)        */}
      {/* ===================================================================== */}
      {enabledIndicatorCount === 0 ? (
        <div className="rounded-2xl bg-[#0D1424] border border-slate-800/80 p-8 text-center space-y-3">
          <p className="text-sm font-bold text-white">All indicators are currently switched OFF.</p>
          <p className="text-xs text-slate-400">
            Turn ON at least one indicator in the Indicators tab to analyze all crypto coins and generate ≥{SIGNAL_CONFIDENCE_THRESHOLD}% signals.
          </p>
          <button
            type="button"
            onClick={onOpenIndicatorsTab}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
          >
            Go to Indicators Tab
          </button>
        </div>
      ) : (
        <div className="rounded-[24px] bg-[#0D1424] border border-slate-800/80 p-4 sm:p-5 space-y-4">
          {/* Search + Filter + Sort Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={marketSearch}
                onChange={(e) => {
                  setMarketSearch(e.target.value);
                  setVisibleLimit(24);
                }}
                placeholder={`Search all ${sortedMarketUniverse.length} crypto coins (e.g. BTC, SOL, PEPE, SUI)...`}
                className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-[#070C18] border border-slate-800 focus:border-sky-500/60 focus:outline-none text-xs text-white placeholder:text-slate-500 font-mono"
              />
              {marketSearch && (
                <button
                  type="button"
                  onClick={() => setMarketSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 bg-[#070C18] border border-slate-800 rounded-xl p-1 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'ALL', label: `All (${marketPulse.total})` },
                    { id: 'OVER65', label: `≥${SIGNAL_CONFIDENCE_THRESHOLD}% Ready (${marketPulse.over65Count})` },
                    { id: 'LONG', label: `LONG (${marketPulse.longCount})` },
                    { id: 'SHORT', label: `SHORT (${marketPulse.shortCount})` },
                    { id: 'SQUEEZE', label: `Squeeze (${marketPulse.squeezeCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setMarketFilter(tab.id);
                      setVisibleLimit(24);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                      marketFilter === tab.id
                        ? tab.id === 'OVER65'
                          ? 'bg-emerald-600 text-white'
                          : tab.id === 'SHORT'
                          ? 'bg-rose-600 text-white'
                          : 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 bg-[#070C18] border border-slate-800 rounded-xl px-2.5 py-1.5">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="bg-transparent text-[11px] font-bold text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="CONFIDENCE" className="bg-[#0D1424]">Sort: Confidence %</option>
                  <option value="VOLUME" className="bg-[#0D1424]">Sort: 24h Volume</option>
                  <option value="CHANGE" className="bg-[#0D1424]">Sort: 24h Volatility</option>
                  <option value="BULL" className="bg-[#0D1424]">Sort: Bull Votes</option>
                  <option value="BEAR" className="bg-[#0D1424]">Sort: Bear Votes</option>
                </select>
              </div>
            </div>
          </div>

          {/* Instant On-Demand Analysis for Unscanned Search Matches */}
          {unscannedSearchMatches.length > 0 && (
            <div className="rounded-xl bg-[#080E1C] border border-sky-500/30 p-3 space-y-2">
              <div className="text-[11px] font-bold text-sky-300">
                Analyze instantly from full market catalog:
              </div>
              <div className="flex flex-wrap gap-2">
                {unscannedSearchMatches.map((pair) => (
                  <button
                    key={pair.symbol}
                    type="button"
                    disabled={analyzingSingleSymbol === pair.symbol}
                    onClick={() => analyzeSingleCoinNow(pair)}
                    className="px-3 py-1.5 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-mono font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>{pair.symbol.replace(/USDT$/, '/USDT')}</span>
                    <span className="text-[10px] text-sky-300">
                      {analyzingSingleSymbol === pair.symbol ? 'Analyzing...' : 'Analyze Now →'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Smart All-Coin Analysis Cards Grid */}
          {filteredMarketCoins.length === 0 ? (
            <div className="rounded-2xl bg-[#070C18] border border-slate-800/80 p-8 text-center text-xs text-slate-400">
              No scanned coins match this filter yet. Live scanner is still analyzing the market...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {filteredMarketCoins.slice(0, visibleLimit).map((coin) => {
                  const isLong = coin.aggregate.direction === 'LONG';
                  const isShort = coin.aggregate.direction === 'SHORT';
                  const over65 = coin.aggregate.qualifiesOver65;
                  const isInspected = coin.symbol === inspectedCoin?.symbol;
                  const coinKey = `${coin.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
                  const alreadyInSignals =
                    Boolean(dispatchedSymbols[coinKey] || activeSignalKeySet.has(coinKey));

                  return (
                    <div
                      key={coin.symbol}
                      className={`rounded-2xl p-4 border transition-all space-y-3 ${
                        isInspected
                          ? 'bg-[#101A30] border-sky-400/70 shadow-lg shadow-sky-500/10'
                          : over65
                          ? isLong
                            ? 'bg-[#0A1424] border-emerald-500/40 hover:border-emerald-400/70'
                            : 'bg-[#140E1D] border-rose-500/40 hover:border-rose-400/70'
                          : 'bg-[#080E1C] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      {/* Row 1: Symbol, Price, 24h Change, Confidence */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-extrabold text-white tracking-tight">
                              {coin.pairLabel}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-extrabold ${
                                isLong
                                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                  : isShort
                                  ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                  : 'bg-slate-800 text-slate-400 border border-slate-700'
                              }`}
                            >
                              {coin.aggregate.direction}
                            </span>
                            {over65 && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[9px] font-mono font-extrabold">
                                ≥{SIGNAL_CONFIDENCE_THRESHOLD}% SIGNAL
                              </span>
                            )}
                            {coin.bundle?.agentVerdict && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openVetoModalForCoin(coin);
                                }}
                                title={
                                  coin.bundle.agentVerdict.vetoes > 0
                                    ? 'Click to see exactly which Agent / Rule gave VETO and why'
                                    : 'Click to inspect all 6 Agents verdict breakdown'
                                }
                                className={`px-1.5 py-0.5 rounded-md text-[9px] font-mono font-extrabold border inline-flex items-center gap-1 transition-all cursor-pointer ${
                                  coin.bundle.agentVerdict.approved
                                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/40 text-emerald-300'
                                    : coin.bundle.agentVerdict.vetoes > 0
                                    ? 'bg-rose-500/15 hover:bg-rose-500/30 border-rose-500/50 text-rose-200 underline decoration-rose-400/60 underline-offset-2'
                                    : 'bg-slate-800/80 hover:bg-slate-700/80 border-slate-700 text-slate-300'
                                }`}
                              >
                                <span>
                                  {coin.bundle.agentVerdict.approved
                                    ? `${coin.bundle.agentVerdict.approvals}/6 AGENTS ✓`
                                    : coin.bundle.agentVerdict.vetoes > 0
                                    ? `${coin.bundle.agentVerdict.vetoes} VETO`
                                    : `${coin.bundle.agentVerdict.approvals}/6 AGENTS`}
                                </span>
                                <Info className="w-2.5 h-2.5 opacity-80" />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                            <span className="text-slate-200 font-bold">
                              ${formatSignalPrice(coin.livePrice)}
                            </span>
                            <span
                              className={
                                coin.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {coin.change24hPct >= 0 ? '+' : ''}
                              {coin.change24hPct.toFixed(2)}%
                            </span>
                            <span>· {formatCompactVolume(coin.quoteVolume24h)}</span>
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div
                            className={`text-xl font-extrabold leading-none ${
                              over65
                                ? isLong
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                                : 'text-white'
                            }`}
                          >
                            {coin.aggregate.confidence}%
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {coin.aggregate.bullVotes}B / {coin.aggregate.bearVotes}S
                          </div>
                        </div>
                      </div>

                      {/* Row 2: Confidence Bar with 65% Gate */}
                      <div className="relative w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            over65
                              ? isLong
                                ? 'bg-emerald-400'
                                : 'bg-rose-400'
                              : 'bg-sky-500'
                          }`}
                          style={{ width: `${Math.min(100, coin.aggregate.confidence)}%` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-amber-300/90"
                          style={{ left: `${SIGNAL_CONFIDENCE_THRESHOLD}%` }}
                        />
                      </div>

                      {/* Row 3: 6-Category Mini Consensus Heatmap */}
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 font-mono">
                        {coin.aggregate.categorySummary.map((cat) => (
                          <div
                            key={cat.category}
                            title={`${cat.category}: ${cat.bull} Bull, ${cat.bear} Bear, ${cat.neutral} Neutral`}
                            className={`rounded-lg px-1.5 py-1 text-center border text-[9px] font-bold ${
                              cat.bias === 'BULLISH'
                                ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-300'
                                : cat.bias === 'BEARISH'
                                ? 'bg-rose-950/50 border-rose-500/35 text-rose-300'
                                : 'bg-slate-900/70 border-slate-800 text-slate-400'
                            }`}
                          >
                            <div className="truncate">{cat.shortLabel}</div>
                            <div className="text-[8px] opacity-80">
                              {cat.bull}/{cat.bear}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Row 4: Top Active Drivers */}
                      {coin.aggregate.topDrivers.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap font-mono">
                          {coin.aggregate.topDrivers.slice(0, 2).map((drv) => (
                            <span
                              key={drv.id}
                              className="px-2 py-0.5 rounded-md bg-[#0D1629] border border-slate-800 text-[10px] text-slate-300 truncate max-w-[175px]"
                            >
                              {drv.name.split(' ')[0]}: {drv.badge}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Row 5: Smart Action Buttons */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                        <button
                          type="button"
                          onClick={() => handleInspectCoin(coin.symbol)}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                            isInspected
                              ? 'bg-sky-600 text-white'
                              : 'bg-[#121C32] hover:bg-[#192746] text-sky-300 border border-slate-700/70'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{isInspected ? 'Inspecting Below' : `All ${coin.aggregate.enabledCount} Indicators`}</span>
                        </button>

                        <div className="flex items-center gap-1.5">
                          {skipReasons[coinKey] && !alreadyInSignals && (
                            <button
                              type="button"
                              onClick={() => openVetoModalForCoin(coin)}
                              className="text-[9px] font-mono text-amber-300 hover:text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 px-2 py-0.5 rounded-md inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>{skipReasons[coinKey]}</span>
                              {coin.bundle?.agentVerdict && <Info className="w-2.5 h-2.5" />}
                            </button>
                          )}
                          {over65 ? (
                            <button
                              type="button"
                              disabled={generatingSymbol === coin.symbol}
                              onClick={() => handleGenerateForCoin(coin)}
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                                alreadyInSignals
                                  ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                                  : isLong
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-rose-600 hover:bg-rose-500 text-white'
                              }`}
                            >
                              <Zap className="w-3 h-3" />
                              <span>
                                {generatingSymbol === coin.symbol
                                  ? 'Sending...'
                                  : alreadyInSignals
                                  ? 'Signal Active ✓'
                                  : 'Generate Signal'}
                              </span>
                            </button>
                          ) : (
                            <span className="text-[10px] font-mono text-slate-500">
                              Need ≥{SIGNAL_CONFIDENCE_THRESHOLD}%
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredMarketCoins.length > visibleLimit && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((v) => v + 24)}
                    className="px-5 py-2.5 rounded-xl bg-[#131E36] hover:bg-[#1A294A] border border-slate-700/80 text-xs font-bold text-sky-300 cursor-pointer transition-all"
                  >
                    Show More Coins ({filteredMarketCoins.length - visibleLimit} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. DEEP-DIVE SINGLE-COIN INDICATOR BREAKDOWN INSPECTOR                */}
      {/* ===================================================================== */}
      {inspectedCoin && enabledIndicatorCount > 0 && (
        <div ref={inspectorRef} className="space-y-4 scroll-mt-4">
          {/* Inspected Coin >65% Confidence Signal Banner */}
          <div
            className={`rounded-[24px] border p-4 sm:p-5 space-y-4 ${
              inspectedCoin.aggregate.qualifiesOver65
                ? inspectedCoin.aggregate.direction === 'LONG'
                  ? 'bg-gradient-to-br from-emerald-950/60 via-[#0D1424] to-[#081021] border-emerald-500/40'
                  : 'bg-gradient-to-br from-rose-950/50 via-[#0D1424] to-[#081021] border-rose-500/40'
                : 'bg-[#0D1424] border-slate-800/80'
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-sm sm:text-base font-extrabold text-white">
                    {inspectedCoin.pairLabel} Deep-Dive Analysis
                  </span>
                  <span className="text-xs font-mono text-sky-400 font-bold">
                    ${formatSignalPrice(inspectedCoin.livePrice)}
                  </span>
                  <span
                    className={`text-xs font-mono font-extrabold ${
                      inspectedCoin.aggregate.qualifiesOver65
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {inspectedCoin.aggregate.qualifiesOver65
                      ? `THRESHOLD PASSED (≥${SIGNAL_CONFIDENCE_THRESHOLD}%)`
                      : `WAITING FOR ≥${SIGNAL_CONFIDENCE_THRESHOLD}%`}
                  </span>
                </div>

                <div className="flex items-baseline gap-3 font-mono tabular-nums flex-wrap">
                  <span
                    className={`text-3xl sm:text-4xl font-extrabold ${
                      inspectedCoin.aggregate.qualifiesOver65
                        ? inspectedCoin.aggregate.direction === 'LONG'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                        : 'text-white'
                    }`}
                  >
                    {inspectedCoin.aggregate.confidence}%
                  </span>
                  <span
                    className={`text-sm font-extrabold ${
                      inspectedCoin.aggregate.direction === 'LONG'
                        ? 'text-emerald-400'
                        : inspectedCoin.aggregate.direction === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {inspectedCoin.aggregate.direction}
                  </span>
                  <span className="text-xs text-slate-400">
                    ({inspectedCoin.aggregate.bullVotes} Bull · {inspectedCoin.aggregate.bearVotes} Bear ·{' '}
                    {inspectedCoin.aggregate.neutralVotes} Neutral
                    {inspectedCoin.aggregate.blockedVotes > 0
                      ? ` · ${inspectedCoin.aggregate.blockedVotes} Blocked`
                      : ''}
                    )
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {(() => {
                  const inspKey = `${inspectedCoin.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
                  const inspActive = Boolean(dispatchedSymbols[inspKey] || activeSignalKeySet.has(inspKey));
                  return (
                    <button
                      type="button"
                      disabled={
                        !inspectedCoin.aggregate.qualifiesOver65 ||
                        generatingSymbol === inspectedCoin.symbol
                      }
                      onClick={() => handleGenerateForCoin(inspectedCoin)}
                      className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        inspActive
                          ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                          : inspectedCoin.aggregate.qualifiesOver65
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25'
                          : 'bg-[#141E33] text-slate-400 border border-slate-700'
                      }`}
                    >
                      <Zap className="w-4 h-4" />
                      <span>
                        {generatingSymbol === inspectedCoin.symbol
                          ? 'Generating Signal...'
                          : inspActive
                          ? 'Signal Active ✓'
                          : inspectedCoin.aggregate.qualifiesOver65
                          ? `Generate ${inspectedCoin.pairLabel} ${inspectedCoin.aggregate.direction} Signal (${inspectedCoin.aggregate.confidence}%)`
                          : `Needs ≥${SIGNAL_CONFIDENCE_THRESHOLD}% Confidence`}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </div>

            {/* Category Breakdown Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono">
              {inspectedCoin.aggregate.categorySummary.map((cat) => (
                <button
                  key={cat.category}
                  type="button"
                  onClick={() =>
                    setSelectedCategory(
                      selectedCategory === cat.category ? 'ALL' : cat.category
                    )
                  }
                  className={`rounded-xl p-2.5 border text-left transition-all cursor-pointer ${
                    selectedCategory === cat.category
                      ? 'ring-1 ring-sky-400 border-sky-400/60 bg-sky-950/30'
                      : cat.bias === 'BULLISH'
                      ? 'bg-emerald-950/30 border-emerald-500/30'
                      : cat.bias === 'BEARISH'
                      ? 'bg-rose-950/30 border-rose-500/30'
                      : 'bg-[#080E1B] border-slate-800'
                  }`}
                >
                  <div className="text-[10px] font-bold text-slate-300 truncate">
                    {cat.shortLabel}
                  </div>
                  <div className="text-xs font-extrabold mt-0.5 flex items-center justify-between">
                    <span
                      className={
                        cat.bias === 'BULLISH'
                          ? 'text-emerald-400'
                          : cat.bias === 'BEARISH'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }
                    >
                      {cat.bias}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {cat.bull}B/{cat.bear}S
                    </span>
                  </div>
                </button>
              ))}
            </div>

            {/* Free 6-Agent Quantitative Consensus Council & Live Free Crypto Intelligence APIs */}
            {inspectedAgentVerdict && inspectedAgentVerdict.agents.length > 0 && (
              <div className="pt-4 border-t border-slate-800/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-400" />
                    <span className="text-xs font-extrabold text-white tracking-tight">
                      Free 6-Agent Quantitative Council
                    </span>
                    <button
                      type="button"
                      onClick={() => openVetoModalForCoin(inspectedCoin, inspectedAgentVerdict)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold border inline-flex items-center gap-1 cursor-pointer transition-all ${
                        inspectedAgentVerdict.approved
                          ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                          : inspectedAgentVerdict.vetoes > 0
                          ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-300'
                          : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      <span>{inspectedAgentVerdict.summary}</span>
                      <Info className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                    <Globe className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      {loadingProIntel
                        ? 'Syncing Binance/Bybit/OKX Free APIs...'
                        : inspectedProIntel
                        ? `Live Free APIs: ${inspectedProIntel.sourcesOnline.join(' · ') || 'Binance Futures'}`
                        : '100% Free Public Crypto APIs'}
                    </span>
                  </div>
                </div>

                {/* Live Free Crypto Derivatives & Whale API Strip */}
                {inspectedProIntel && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono text-[10px]">
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">Whale L/S</div>
                      <div
                        className={`font-extrabold mt-0.5 ${
                          (inspectedProIntel.whaleLongShortRatio ?? 1) >= 1.05
                            ? 'text-emerald-400'
                            : (inspectedProIntel.whaleLongShortRatio ?? 1) <= 0.95
                            ? 'text-rose-400'
                            : 'text-slate-200'
                        }`}
                      >
                        {inspectedProIntel.whaleLongShortRatio !== null
                          ? `${inspectedProIntel.whaleLongShortRatio.toFixed(2)} (${inspectedProIntel.whaleTrend})`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">Taker B/S</div>
                      <div
                        className={`font-extrabold mt-0.5 ${
                          (inspectedProIntel.takerBuySellRatio ?? 1) >= 1.03
                            ? 'text-emerald-400'
                            : (inspectedProIntel.takerBuySellRatio ?? 1) <= 0.97
                            ? 'text-rose-400'
                            : 'text-slate-200'
                        }`}
                      >
                        {inspectedProIntel.takerBuySellRatio !== null
                          ? `${inspectedProIntel.takerBuySellRatio.toFixed(2)}x`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">OI 15m / 1H</div>
                      <div className="font-extrabold text-sky-300 mt-0.5">
                        {inspectedProIntel.oiChange15mPct !== null
                          ? `${inspectedProIntel.oiChange15mPct >= 0 ? '+' : ''}${inspectedProIntel.oiChange15mPct.toFixed(2)}%`
                          : '—'}{' '}
                        /{' '}
                        {inspectedProIntel.oiChange1hPct !== null
                          ? `${inspectedProIntel.oiChange1hPct >= 0 ? '+' : ''}${inspectedProIntel.oiChange1hPct.toFixed(2)}%`
                          : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">Avg Funding</div>
                      <div
                        className={`font-extrabold mt-0.5 ${
                          (inspectedProIntel.fundingRatePct ?? 0) >= 0.05
                            ? 'text-amber-300'
                            : (inspectedProIntel.fundingRatePct ?? 0) <= -0.05
                            ? 'text-sky-300'
                            : 'text-slate-200'
                        }`}
                      >
                        {inspectedProIntel.fundingRatePct !== null
                          ? `${inspectedProIntel.fundingRatePct >= 0 ? '+' : ''}${inspectedProIntel.fundingRatePct.toFixed(4)}%`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">Orderbook OBI</div>
                      <div
                        className={`font-extrabold mt-0.5 ${
                          (inspectedProIntel.obiPct ?? 0) >= 5
                            ? 'text-emerald-400'
                            : (inspectedProIntel.obiPct ?? 0) <= -5
                            ? 'text-rose-400'
                            : 'text-slate-200'
                        }`}
                      >
                        {inspectedProIntel.obiPct !== null
                          ? `${inspectedProIntel.obiPct >= 0 ? '+' : ''}${inspectedProIntel.obiPct.toFixed(1)}%`
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#070C18] border border-slate-800 px-2.5 py-2">
                      <div className="text-slate-500 uppercase">Mark Basis</div>
                      <div className="font-extrabold text-slate-200 mt-0.5">
                        {inspectedProIntel.basisPct !== null
                          ? `${inspectedProIntel.basisPct >= 0 ? '+' : ''}${inspectedProIntel.basisPct.toFixed(3)}%`
                          : 'N/A'}
                      </div>
                    </div>
                  </div>
                )}

                {/* 6 Free Quantitative Agents Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {inspectedAgentVerdict.agents.map((ag) => (
                    <div
                      key={ag.id}
                      className={`rounded-xl p-3 border text-xs space-y-1 ${
                        ag.verdict === 'APPROVE'
                          ? 'bg-emerald-950/25 border-emerald-500/30'
                          : ag.verdict === 'VETO'
                          ? 'bg-rose-950/30 border-rose-500/40'
                          : 'bg-[#070C18] border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white truncate">{ag.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold shrink-0 ${
                            ag.verdict === 'APPROVE'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : ag.verdict === 'VETO'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {ag.verdict} · {ag.score}%
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 leading-snug">{ag.reason}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Category & Signal Bias Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {inspectorCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-sky-600 text-white shadow'
                      : 'bg-[#0D1424] text-slate-400 hover:text-white border border-slate-800/80'
                  }`}
                >
                  {cat === 'ALL' ? `All Enabled (${inspectorEnabledIndicators.length})` : cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-[#0D1424] border border-slate-800/80 rounded-xl p-1">
              {(['ALL', 'BULLISH', 'BEARISH', 'NEUTRAL'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setSignalBiasFilter(b)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold cursor-pointer transition-all ${
                    signalBiasFilter === b
                      ? b === 'BULLISH'
                        ? 'bg-emerald-600 text-white'
                        : b === 'BEARISH'
                        ? 'bg-rose-600 text-white'
                        : 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          {/* Every Enabled Indicator Live Analysis Cards for Inspected Coin */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 font-mono">
            {inspectorVisibleIndicators.map((ind) => {
              const Icon =
                ind.category === 'Trend & Moving Averages'
                  ? TrendingUp
                  : ind.category === 'Oscillators & Volatility'
                  ? Activity
                  : ind.category === 'Volume, VPVR & Orderflow'
                  ? BarChart2
                  : ind.category === 'SMC & Pivots'
                  ? Compass
                  : ind.category === 'AI & Quantitative Suite'
                  ? Cpu
                  : Layers;

              return (
                <div
                  key={ind.id}
                  className={`rounded-2xl p-4 border space-y-2 transition-colors ${
                    ind.signal === 'BULLISH'
                      ? 'bg-[#0D1424] border-emerald-500/30'
                      : ind.signal === 'BEARISH'
                      ? 'bg-[#0D1424] border-rose-500/30'
                      : ind.signal === 'BLOCKED'
                      ? 'bg-rose-950/20 border-rose-500/40'
                      : 'bg-[#0D1424] border-slate-800/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 text-sky-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-white text-xs truncate font-sans">
                          {ind.name}
                        </div>
                        <div className="text-[10px] text-slate-500 font-sans truncate">
                          {ind.category}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {ind.signal === 'BULLISH' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : ind.signal === 'BEARISH' || ind.signal === 'BLOCKED' ? (
                        <XCircle className="w-3.5 h-3.5 text-rose-400" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      <span
                        className={`text-[10px] font-extrabold ${
                          ind.signal === 'BULLISH'
                            ? 'text-emerald-400'
                            : ind.signal === 'BEARISH' || ind.signal === 'BLOCKED'
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {ind.badge}
                      </span>
                    </div>
                  </div>

                  <div className="text-[11px] text-sky-300 tabular-nums break-words">
                    {ind.reading}
                  </div>
                  <div className="text-[11px] text-slate-400 font-sans leading-relaxed">
                    {ind.detail}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 5. CLICKABLE VETO & 6-AGENT COUNCIL DETAILS MODAL                     */}
      {/* ===================================================================== */}
      {vetoInspectData && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setVetoInspectData(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-[24px] bg-[#0B1222] border border-slate-700/80 shadow-2xl p-4 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <ShieldAlert
                    className={`w-5 h-5 ${
                      vetoInspectData.agentVerdict.vetoes > 0 ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  />
                  <h3 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                    {vetoInspectData.pairLabel} — Veto &amp; Agent Verdict Breakdown
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold border ${
                      vetoInspectData.direction === 'LONG'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : vetoInspectData.direction === 'SHORT'
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : 'bg-slate-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    {vetoInspectData.direction} · {vetoInspectData.confidence}%
                  </span>
                </div>
                <p className="text-xs font-mono text-slate-400">
                  {timeframe.toUpperCase()} · Live ${formatSignalPrice(vetoInspectData.livePrice)} ·{' '}
                  {vetoInspectData.agentVerdict.approvals}/6 Approved ·{' '}
                  {vetoInspectData.agentVerdict.vetoes} Vetoed
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVetoInspectData(null)}
                className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close veto breakdown"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Who Triggered Veto & Exact Reasons */}
            {vetoInspectData.agentVerdict.vetoes > 0 ? (
              <div className="rounded-2xl bg-rose-950/35 border border-rose-500/45 p-3.5 space-y-2">
                <div className="text-xs font-extrabold text-rose-300 uppercase tracking-wide flex items-center gap-1.5">
                  <XCircle className="w-4 h-4 text-rose-400" />
                  <span>
                    Blocking Veto Agents ({vetoInspectData.agentVerdict.vetoes})
                  </span>
                </div>
                <div className="space-y-2">
                  {vetoInspectData.agentVerdict.agents
                    .filter((a) => a.verdict === 'VETO')
                    .map((ag) => (
                      <div
                        key={ag.id}
                        className="rounded-xl bg-[#120A14] border border-rose-500/40 px-3 py-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-extrabold text-white">{ag.name}</span>
                            <span className="text-[10px] font-mono text-rose-300/80 ml-2">
                              ({ag.role})
                            </span>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-rose-500/25 text-rose-200 text-[10px] font-mono font-extrabold">
                            VETO · {ag.score}%
                          </span>
                        </div>
                        <div className="text-xs text-rose-100/90 leading-relaxed">{ag.reason}</div>
                      </div>
                    ))}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-emerald-950/30 border border-emerald-500/40 p-3 text-xs font-mono text-emerald-200">
                ✓ Zero hard VETO blocks active ({vetoInspectData.agentVerdict.summary})
              </div>
            )}

            {/* Blocked / Hard Safety Indicator Triggers */}
            {vetoInspectData.blockedIndicators.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-extrabold text-amber-300 uppercase tracking-wide">
                  Blocked Indicators ({vetoInspectData.blockedIndicators.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {vetoInspectData.blockedIndicators.map((ind) => (
                    <div
                      key={ind.id}
                      className="rounded-xl bg-rose-950/20 border border-rose-500/35 p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">{ind.name}</span>
                        <span className="text-[10px] font-mono font-extrabold text-rose-300 shrink-0">
                          {ind.badge}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-sky-300">{ind.reading}</div>
                      <div className="text-[11px] text-slate-400 leading-snug">{ind.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* All 6 Council Agents Status */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-300 uppercase tracking-wide">
                Full 6-Agent Council Votes
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[...vetoInspectData.agentVerdict.agents]
                  .sort((a, b) => {
                    const rank = (v: string) => (v === 'VETO' ? 0 : v === 'NEUTRAL' ? 1 : 2);
                    return rank(a.verdict) - rank(b.verdict);
                  })
                  .map((ag) => (
                    <div
                      key={ag.id}
                      className={`rounded-xl p-2.5 border text-xs space-y-1 ${
                        ag.verdict === 'VETO'
                          ? 'bg-rose-950/30 border-rose-500/45'
                          : ag.verdict === 'NEUTRAL'
                          ? 'bg-amber-950/20 border-amber-500/35'
                          : 'bg-emerald-950/20 border-emerald-500/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white truncate">{ag.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold shrink-0 ${
                            ag.verdict === 'VETO'
                              ? 'bg-rose-500/25 text-rose-200'
                              : ag.verdict === 'NEUTRAL'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {ag.verdict} · {ag.score}%
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-300 leading-snug">{ag.reason}</div>
                    </div>
                  ))}
              </div>
            </div>

            {/* Opposing Indicators Summary */}
            {vetoInspectData.opposingIndicators.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Opposing Indicators vs {vetoInspectData.direction} ({vetoInspectData.opposingIndicators.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {vetoInspectData.opposingIndicators.slice(0, 10).map((ind) => (
                    <span
                      key={ind.id}
                      className="px-2 py-1 rounded-lg bg-[#070C18] border border-slate-800 text-[10px] font-mono text-slate-300"
                    >
                      {ind.name.split('(')[0].trim()}: <strong className="text-rose-300">{ind.badge}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const sym = vetoInspectData.symbol;
                  setVetoInspectData(null);
                  handleInspectCoin(sym);
                }}
                className="px-3.5 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-bold text-sky-300 cursor-pointer"
              >
                Inspect All Indicators
              </button>
              <button
                type="button"
                onClick={() => {
                  setVetoInspectData(null);
                  onOpenIndicatorsTab();
                }}
                className="px-3.5 py-2 rounded-xl bg-[#141E33] hover:bg-[#1B2844] border border-slate-700 text-xs font-bold text-amber-300 cursor-pointer"
              >
                Open Indicators Settings
              </button>
              <button
                type="button"
                onClick={() => setVetoInspectData(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
