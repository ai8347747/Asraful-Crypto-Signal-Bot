import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar,
  Search,
  Play,
  Pause,
  RefreshCw,
  Sliders,
  Zap,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Download,
  LayoutGrid,
  Table as TableIcon,
  TrendingUp,
  TrendingDown,
  ArrowUpDown,
  Eye,
  Sparkles,
  CheckCircle2,
  XCircle,
  Info,
  ShieldAlert,
  X,
} from 'lucide-react';
import { FreeAgentCouncilVerdict } from '../utils/freeCryptoAgentCouncil';
import { TechnicalCandle } from '../utils/technicalEngine';
import { formatSignalPrice } from '../utils/signalCenterStore';
import {
  DiscoveredPair,
  discoverAllActiveUsdtPairs,
  fetchMultiExchangeKlines,
  fetchMultiExchangeKlinesBatch,
} from '../services/multiExchangeFeed';
import {
  CategoryConsensus,
  EvaluatedIndicatorItem,
  IndicatorAggregateResult,
  SIGNAL_CONFIDENCE_THRESHOLD,
  ScannedCoinRawBundle,
  aggregateIndicatorsWithEnabledMap,
  analyzeCoinWithAllIndicators,
  sharedMarketScanCache,
} from '../utils/indicatorEvaluator';
import { GenerateAnalyticsSignalParams } from './AnalyticsIndicatorsPanel';
import {
  calculateTradeMetrics,
  getDefaultLeverage,
  getRoundTripFeeRate,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';

export interface Top100MarketScannerPanelProps {
  timeframe: string;
  enabledMap: Record<string, boolean>;
  discoveredPairs: DiscoveredPair[];
  btcCandles15m?: TechnicalCandle[];
  btcCandles1h?: TechnicalCandle[];
  activeSignalSymbols?: string[];
  activeSignalKeys?: string[];
  onSelectTimeframe: (tf: string) => void;
  onInspectInAnalytics: (symbol: string) => void;
  onOpenIndicatorsTab: () => void;
  onOpenSignalsTab: () => void;
  onGenerateSignal: (
    params: GenerateAnalyticsSignalParams
  ) => Promise<{ generated: boolean; message: string }>;
}

interface ScannerPercentageRow {
  symbol: string;
  pairLabel: string;
  baseCoin: string;
  livePrice: number;
  change24hPct: number;
  quoteVolume24h: number;
  sourceUsed: string;
  scannedAt: number;
  bundle: ScannedCoinRawBundle;
  enabledIndicators: EvaluatedIndicatorItem[];
  aggregate: IndicatorAggregateResult;
  bullPct: number;
  bearPct: number;
  neutralPct: number;
  verdict: 'STRONG BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG SELL';
  categoryPcts: Array<{
    shortLabel: string;
    category: CategoryConsensus['category'];
    pct: number;
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    bull: number;
    bear: number;
    total: number;
  }>;
}

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];
const BATCH_CONCURRENCY = 20;

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '$0';
  if (vol >= 1e9) return `$${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `$${(vol / 1e6).toFixed(1)}M`;
  if (vol >= 1e3) return `$${(vol / 1e3).toFixed(0)}K`;
  return `$${vol.toFixed(0)}`;
}

function getVerdict(agg: IndicatorAggregateResult): ScannerPercentageRow['verdict'] {
  if (agg.direction === 'LONG') {
    if (agg.confidence >= 75) return 'STRONG BUY';
    if (agg.confidence >= 66) return 'BUY';
  }
  if (agg.direction === 'SHORT') {
    if (agg.confidence >= 75) return 'STRONG SELL';
    if (agg.confidence >= 66) return 'SELL';
  }
  return 'NEUTRAL';
}

const EMPTY_STRING_LIST: string[] = [];

export const Top100MarketScannerPanel: React.FC<Top100MarketScannerPanelProps> = ({
  timeframe,
  enabledMap,
  discoveredPairs,
  btcCandles15m,
  btcCandles1h,
  activeSignalSymbols = EMPTY_STRING_LIST,
  activeSignalKeys = EMPTY_STRING_LIST,
  onSelectTimeframe,
  onInspectInAnalytics,
  onOpenIndicatorsTab,
  onOpenSignalsTab,
  onGenerateSignal,
}) => {
  // Default to Top 120+ crypto coins so "top 100+" is always exceeded immediately
  const [scanScope, setScanScope] = useState<'TOP120' | 'TOP200' | 'ALL'>('TOP120');
  const [viewMode, setViewMode] = useState<'TABLE' | 'CARDS'>('TABLE');
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [scanTriggerVersion, setScanTriggerVersion] = useState<number>(0);
  const [cacheRevision, setCacheRevision] = useState<number>(0);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number; current: string }>({
    done: 0,
    total: 0,
    current: '',
  });

  // Filters, search, sorting, expansion
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMode, setFilterMode] = useState<
    'ALL' | 'LONG' | 'SHORT' | 'OVER65' | 'STRONG_BUY' | 'STRONG_SELL'
  >('ALL');
  const [sortBy, setSortBy] = useState<
    'CONFIDENCE' | 'BULL_PCT' | 'BEAR_PCT' | 'VOLUME' | 'CHANGE'
  >('CONFIDENCE');
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(150);
  const [analyzingSingle, setAnalyzingSingle] = useState<string | null>(null);
  const [extraCatalogPairs, setExtraCatalogPairs] = useState<DiscoveredPair[]>([]);

  // Signal dispatch feedback (keyed by SYMBOL_TIMEFRAME)
  const [generatingSymbol, setGeneratingSymbol] = useState<string | null>(null);
  const [dispatchedSymbols, setDispatchedSymbols] = useState<Record<string, boolean>>({});
  const [dispatchToast, setDispatchToast] = useState<string | null>(null);
  const [vetoInspectRow, setVetoInspectRow] = useState<{
    pairLabel: string;
    symbol: string;
    direction: 'LONG' | 'SHORT' | 'NEUTRAL';
    confidence: number;
    livePrice: number;
    agentVerdict: FreeAgentCouncilVerdict;
    blockedIndicators: EvaluatedIndicatorItem[];
  } | null>(null);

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



  // If App's discoveredPairs hasn't hydrated beyond seed list yet, trigger live discovery directly so 100+ coins always load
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

  // Full crypto universe ranked by 24h liquidity (merges App live pairs + discovered catalog)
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

  const targetPairs = useMemo(() => {
    if (scanScope === 'TOP120') return sortedMarketUniverse.slice(0, 120);
    if (scanScope === 'TOP200') return sortedMarketUniverse.slice(0, 200);
    return sortedMarketUniverse;
  }, [sortedMarketUniverse, scanScope]);

  // Stable refs so WebSocket price ticks NEVER abort an active 100+ coin scan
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
    () => targetPairs.map((p) => p.symbol).join(','),
    [targetPairs]
  );

  const [tradeSettingsVersion, setTradeSettingsVersion] = useState(0);
  useEffect(() => {
    return subscribeTradeSettingsChange(() => setTradeSettingsVersion((v) => v + 1));
  }, []);

  // 24/7 periodic background refresh every 75s when scanning is active
  useEffect(() => {
    void tradeSettingsVersion;
    if (!isScanning) return;
    const timer = window.setInterval(() => {
      setScanTriggerVersion((v) => v + 1);
    }, 75_000);
    return () => window.clearInterval(timer);
  }, [isScanning, tradeSettingsVersion]);

  // High-speed continuous scan for Top 100+ coins via load-balanced 20-coin server batches
  useEffect(() => {
    const targetSymbols = targetSymbolsKey ? targetSymbolsKey.split(',').filter(Boolean) : [];
    if (!isScanning || targetSymbols.length === 0) return;

    let cancelled = false;
    const total = targetSymbols.length;
    const now = Date.now();
    const freshMs = 90 * 1000;

    const queue = targetSymbols.filter((sym) => {
      const cached = sharedMarketScanCache.get(`${sym}_${timeframe}`);
      return !cached || now - cached.scannedAt > freshMs;
    });

    const alreadyDone = total - queue.length;
    setScanProgress({
      done: alreadyDone,
      total,
      current: queue[0]?.replace(/USDT$/, '') || 'Complete',
    });

    if (queue.length === 0) return;

    (async () => {
      let completed = alreadyDone;
      for (let i = 0; i < queue.length; i += BATCH_CONCURRENCY) {
        if (cancelled) break;
        const batchSymbols = queue.slice(i, i + BATCH_CONCURRENCY);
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
            const entry = batchRes[sym];
            const pair = pairLookupRef.current.get(sym);
            if (!pair || !entry || entry.candles.length < 60) continue;
            try {
              const bundle = analyzeCoinWithAllIndicators({
                pair,
                timeframe,
                candles: entry.candles,
                sourceUsed: entry.sourceUsed,
                btcCandles15m: btc15mRef.current,
                btcCandles1h: btc1hRef.current,
                altBreadthPct: altBreadthRef.current,
              });
              sharedMarketScanCache.set(`${sym}_${timeframe}`, bundle);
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

        if (!cancelled && i + BATCH_CONCURRENCY < queue.length) {
          await new Promise((r) => setTimeout(r, 60));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isScanning, targetSymbolsKey, timeframe, scanTriggerVersion]);

  // Build percentage report rows for all scanned coins in the target scope
  const reportRows: ScannerPercentageRow[] = useMemo(() => {
    void cacheRevision;
    const rows: ScannerPercentageRow[] = [];

    for (const pair of targetPairs) {
      const bundle = sharedMarketScanCache.get(`${pair.symbol}_${timeframe}`);
      if (!bundle) continue;

      const { enabledIndicators, aggregate } = aggregateIndicatorsWithEnabledMap(
        bundle.allIndicators,
        enabledMap,
        { symbol: pair.symbol, atrPct: bundle.report?.atrPct }
      );
      const totalEnabled = Math.max(1, aggregate.enabledCount);
      const bullPct = Math.round((aggregate.bullVotes / totalEnabled) * 100);
      const bearPct = Math.round((aggregate.bearVotes / totalEnabled) * 100);
      const neutralPct = Math.max(0, 100 - bullPct - bearPct);

      const categoryPcts = aggregate.categorySummary.map((cat) => {
        const denom = Math.max(1, cat.total);
        const dominantCount =
          cat.bias === 'BULLISH'
            ? cat.bull
            : cat.bias === 'BEARISH'
            ? cat.bear
            : Math.max(cat.bull, cat.bear, cat.neutral);
        const pct = Math.round((dominantCount / denom) * 100);
        return {
          shortLabel: cat.shortLabel,
          category: cat.category,
          pct,
          bias: cat.bias,
          bull: cat.bull,
          bear: cat.bear,
          total: cat.total,
        };
      });

      rows.push({
        symbol: pair.symbol,
        pairLabel: pair.symbol.replace(/USDT$/, '/USDT'),
        baseCoin: pair.baseCoin || pair.symbol.replace(/USDT$/, ''),
        livePrice: bundle.livePrice || pair.markPrice,
        change24hPct: pair.change24hPct,
        quoteVolume24h: pair.quoteVolume24h,
        sourceUsed: bundle.sourceUsed,
        scannedAt: bundle.scannedAt,
        bundle,
        enabledIndicators,
        aggregate,
        bullPct,
        bearPct,
        neutralPct,
        verdict: getVerdict(aggregate),
        categoryPcts,
      });
    }

    return rows;
  }, [cacheRevision, targetPairs, timeframe, enabledMap]);

  const [skipReasons, setSkipReasons] = useState<Record<string, string>>({});
  const autoTriggeredRef = useRef<Record<string, boolean>>({});
  const seenActiveKeysRef = useRef<Record<string, boolean>>({});

  // Automatically unlock symbol+timeframe once an active signal closes (hits TP or SL)
  useEffect(() => {
    for (const k of activeSignalKeySet) {
      seenActiveKeysRef.current[k] = true;
    }
    const closedKeys: string[] = [];
    for (const k of Object.keys(seenActiveKeysRef.current)) {
      if (!activeSignalKeySet.has(k)) {
        delete seenActiveKeysRef.current[k];
        delete autoTriggeredRef.current[k];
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

  useEffect(() => {
    if (reportRows.length === 0) return;

    const reasonUpdates: Record<string, string | null> = {};

    for (const row of reportRows) {
      if (row.aggregate.confidence < SIGNAL_CONFIDENCE_THRESHOLD || row.aggregate.direction === 'NEUTRAL') {
        continue;
      }
      const sym = row.symbol;
      const key = `${sym.toUpperCase()}_${timeframe.toUpperCase()}`;
      const alreadyActive = Boolean(dispatchedSymbols[key] || activeSignalKeySet.has(key));
      if (alreadyActive) {
        reasonUpdates[key] = null;
        continue;
      }
      if (autoTriggeredRef.current[key]) {
        continue;
      }

      // Check volume minimum ($25K)
      if (row.quoteVolume24h > 0 && row.quoteVolume24h < 25000) {
        reasonUpdates[key] = 'Skipped: Low Volume';
        continue;
      }

      // Enforce 6/6 Agents & 0 Veto before auto-triggering
      const agentV = row.bundle.agentVerdict;
      if (agentV && agentV.vetoes > 0) {
        reasonUpdates[key] = `Vetoed (${agentV.vetoes})`;
        continue;
      }
      if (!agentV || agentV.approvals < agentV.totalAgents) {
        const countStr = agentV ? `${agentV.approvals}/${agentV.totalAgents}` : '0/6';
        reasonUpdates[key] = `Waiting: ${countStr} Agents`;
        continue;
      }

      // Check max active signals limit
      if (activeSignalKeySet.size >= 60) {
        reasonUpdates[key] = 'Skipped: Max Active Limit';
        continue;
      }

      const dir = row.aggregate.direction;
      if (dir !== 'LONG' && dir !== 'SHORT') continue;

      // Mark as auto-triggered in progress
      autoTriggeredRef.current[key] = true;
      reasonUpdates[key] = null;

      // Execute auto generation immediately
      (async () => {
        setGeneratingSymbol(sym);
        try {
          const res = await onGenerateSignal({
            symbol: sym,
            timeframe,
            direction: dir,
            confidence: row.aggregate.confidence,
            enabledCount: row.aggregate.enabledCount,
            bullVotes: row.aggregate.bullVotes,
            bearVotes: row.aggregate.bearVotes,
            blockedVotes: row.aggregate.blockedVotes,
            agentVerdict: agentV,
            autoTriggered: true,
            candles: row.bundle.candles,
            technicalReport: row.bundle.report,
            orderflowReport: row.bundle.orderflowReport,
          });
          if (res.generated) {
            setDispatchedSymbols((prev) => ({ ...prev, [key]: true }));
            setDispatchToast(`Auto-generated signal for ${sym.replace(/USDT$/, '/USDT')} (${timeframe} · ${row.aggregate.confidence}% · 6/6 Agents)`);
          } else {
            delete autoTriggeredRef.current[key];
            const msg = res.message || '';
            const reason = /Active|Exists/i.test(msg)
              ? 'Skipped: Active Trade Exists'
              : /Volume/i.test(msg)
              ? 'Skipped: Low Volume'
              : /Veto|Agent/i.test(msg)
              ? 'Skipped: Agent Check'
              : /Slippage|Retest|Candle/i.test(msg)
              ? 'Skipped: Entry Guard'
              : 'Skipped: Guard Filter';
            setSkipReasons((prev) => (prev[key] === reason ? prev : { ...prev, [key]: reason }));
          }
        } catch {
          delete autoTriggeredRef.current[key];
          setSkipReasons((prev) => ({ ...prev, [key]: 'Skipped: Execution Error' }));
        } finally {
          setGeneratingSymbol((cur) => (cur === sym ? null : cur));
        }
      })();
    }

    const keysToApply = Object.keys(reasonUpdates);
    if (keysToApply.length > 0) {
      setSkipReasons((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of keysToApply) {
          const val = reasonUpdates[k];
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
  }, [reportRows, timeframe, activeSignalKeySet, dispatchedSymbols, onGenerateSignal]);

  // Executive Percentage Summary KPIs across Top 100+ Market
  const summaryStats = useMemo(() => {
    const count = reportRows.length;
    if (count === 0) {
      return {
        count: 0,
        longCount: 0,
        shortCount: 0,
        avgBullPct: 50,
        avgBearPct: 50,
        avgNeutralPct: 0,
        over65Count: 0,
        over65Long: 0,
        over65Short: 0,
        strongBuyCount: 0,
        strongSellCount: 0,
        bull60Count: 0,
        bear60Count: 0,
        top3: [] as ScannerPercentageRow[],
        enabledCount: 0,
        totalIndicatorsCount: 0,
      };
    }

    const longCount = reportRows.filter((r) => r.aggregate.direction === 'LONG').length;
    const shortCount = reportRows.filter((r) => r.aggregate.direction === 'SHORT').length;
    const avgBullPct = Math.round(
      reportRows.reduce((acc, r) => acc + r.bullPct, 0) / count
    );
    const avgBearPct = Math.round(
      reportRows.reduce((acc, r) => acc + r.bearPct, 0) / count
    );
    const avgNeutralPct = Math.max(0, 100 - avgBullPct - avgBearPct);

    const over65 = reportRows.filter((r) => r.aggregate.qualifiesOver65);
    const over65Long = over65.filter((r) => r.aggregate.direction === 'LONG').length;
    const over65Short = over65.filter((r) => r.aggregate.direction === 'SHORT').length;
    const strongBuyCount = reportRows.filter((r) => r.verdict === 'STRONG BUY').length;
    const strongSellCount = reportRows.filter((r) => r.verdict === 'STRONG SELL').length;
    const bull60Count = reportRows.filter((r) => r.bullPct >= 60).length;
    const bear60Count = reportRows.filter((r) => r.bearPct >= 60).length;

    const top3 = [...reportRows]
      .sort(
        (a, b) =>
          b.aggregate.confidence - a.aggregate.confidence ||
          Math.max(b.bullPct, b.bearPct) - Math.max(a.bullPct, a.bearPct) ||
          b.quoteVolume24h - a.quoteVolume24h
      )
      .slice(0, 3);

    return {
      count,
      longCount,
      shortCount,
      avgBullPct,
      avgBearPct,
      avgNeutralPct,
      over65Count: over65.length,
      over65Long,
      over65Short,
      strongBuyCount,
      strongSellCount,
      bull60Count,
      bear60Count,
      top3,
      enabledCount: reportRows[0].aggregate.enabledCount,
      totalIndicatorsCount: reportRows[0].aggregate.totalCount,
    };
  }, [reportRows]);

  // Filtered & sorted rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace(/\/USDT$/, '').replace(/USDT$/, '');
    let list = reportRows.filter((r) => {
      if (q && !r.symbol.includes(q) && !r.baseCoin.includes(q)) return false;
      if (filterMode === 'LONG') return r.aggregate.direction === 'LONG';
      if (filterMode === 'SHORT') return r.aggregate.direction === 'SHORT';
      if (filterMode === 'OVER65') return r.aggregate.qualifiesOver65;
      if (filterMode === 'STRONG_BUY') return r.verdict === 'STRONG BUY';
      if (filterMode === 'STRONG_SELL') return r.verdict === 'STRONG SELL';
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === 'BULL_PCT') return b.bullPct - a.bullPct || b.aggregate.confidence - a.aggregate.confidence;
      if (sortBy === 'BEAR_PCT') return b.bearPct - a.bearPct || b.aggregate.confidence - a.aggregate.confidence;
      if (sortBy === 'VOLUME') return (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0);
      if (sortBy === 'CHANGE') return Math.abs(b.change24hPct || 0) - Math.abs(a.change24hPct || 0);
      return (
        b.aggregate.confidence - a.aggregate.confidence ||
        Math.max(b.bullPct, b.bearPct) - Math.max(a.bullPct, a.bearPct) ||
        (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0)
      );
    });

    return list;
  }, [reportRows, searchQuery, filterMode, sortBy]);

  // Unscanned matches for instant search analysis
  const unscannedMatches = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace(/\/USDT$/, '').replace(/USDT$/, '');
    if (!q) return [];
    const scannedSet = new Set(reportRows.map((r) => r.symbol));
    return sortedMarketUniverse
      .filter((p) => !scannedSet.has(p.symbol) && (p.symbol.includes(q) || p.baseCoin.includes(q)))
      .slice(0, 6);
  }, [searchQuery, reportRows, sortedMarketUniverse]);

  const analyzeSingleNow = useCallback(
    async (pair: DiscoveredPair) => {
      setAnalyzingSingle(pair.symbol);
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
          });
          sharedMarketScanCache.set(`${pair.symbol}_${timeframe}`, bundle);
          setCacheRevision((v) => v + 1);
          setExpandedSymbol(pair.symbol);
        }
      } finally {
        setAnalyzingSingle(null);
      }
    },
    [timeframe, btcCandles15m, btcCandles1h]
  );

  const handleGenerateForRow = useCallback(
    async (row: ScannerPercentageRow) => {
      if (!row.aggregate.qualifiesOver65 || row.aggregate.direction === 'NEUTRAL') return;
      const key = `${row.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
      setGeneratingSymbol(row.symbol);
      try {
        const res = await onGenerateSignal({
          symbol: row.symbol,
          timeframe,
          direction: row.aggregate.direction,
          confidence: row.aggregate.confidence,
          enabledCount: row.aggregate.enabledCount,
          bullVotes: row.aggregate.bullVotes,
          bearVotes: row.aggregate.bearVotes,
          blockedVotes: row.aggregate.blockedVotes,
          agentVerdict: row.bundle.agentVerdict,
          autoTriggered: false,
          candles: row.bundle.candles,
          technicalReport: row.bundle.report,
          orderflowReport: row.bundle.orderflowReport,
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
            [key]: /Active|Exists/i.test(res.message) ? 'Skipped: Active Trade Exists' : 'Skipped: Guard Filter',
          }));
        }
        setDispatchToast(res.message);
      } finally {
        setGeneratingSymbol(null);
      }
    },
    [timeframe, onGenerateSignal]
  );

  const handleRescan = () => {
    for (const pair of targetPairs) {
      sharedMarketScanCache.delete(`${pair.symbol}_${timeframe}`);
    }
    setCacheRevision((v) => v + 1);
    setIsScanning(true);
    setScanTriggerVersion((v) => v + 1);
  };

  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;
    const headers = [
      'Rank',
      'Pair',
      'Price',
      '24h_Change_%',
      '24h_Volume_USD',
      'Direction',
      'Confidence_%',
      'Verdict',
      'Bullish_%',
      'Bearish_%',
      'Neutral_%',
      'Bull_Votes',
      'Bear_Votes',
      'Enabled_Indicators',
    ];
    const lines = [headers.join(',')];
    filteredRows.forEach((r, idx) => {
      lines.push(
        [
          idx + 1,
          r.pairLabel,
          r.livePrice,
          r.change24hPct.toFixed(2),
          Math.round(r.quoteVolume24h || 0),
          r.aggregate.direction,
          r.aggregate.confidence,
          `"${r.verdict}"`,
          r.bullPct,
          r.bearPct,
          r.neutralPct,
          r.aggregate.bullVotes,
          r.aggregate.bearVotes,
          r.aggregate.enabledCount,
        ].join(',')
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `top_${filteredRows.length}_crypto_indicators_report_${timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const scanPct =
    scanProgress.total > 0
      ? Math.min(100, Math.round((scanProgress.done / scanProgress.total) * 100))
      : 0;

  return (
    <section className="space-y-5 pb-10">
      {/* ===================================================================== */}
      {/* 1. TOP 100+ CRYPTO MARKET PERCENTAGE SCANNER HEADER                   */}
      {/* ===================================================================== */}
      <div className="rounded-[24px] bg-gradient-to-br from-[#0F182D] via-[#0B1222] to-[#080D1A] border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-sky-500/20 shrink-0">
              <Radar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-xl font-extrabold text-white tracking-tight">
                  Top 100+ Crypto Market Scanner Report
                </h2>
                <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 text-[10px] font-mono font-extrabold">
                  {targetPairs.length} COINS
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-mono font-extrabold">
                  {timeframe.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                All-indicators percentage report across Top {targetPairs.length} crypto coins · Live Bull% / Bear% / Neutral% &amp; 6-Suite Consensus
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRows.length === 0}
              className="px-3 py-2 rounded-xl bg-[#141E33] hover:bg-[#1B2844] border border-slate-700/80 text-xs font-bold text-slate-200 flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={onOpenIndicatorsTab}
              className="px-3 py-2 rounded-xl bg-[#141E33] hover:bg-[#1B2844] border border-slate-700/80 text-xs font-bold text-amber-300 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Indicators ({summaryStats.enabledCount || 'All'} ON)</span>
            </button>
            <button
              type="button"
              onClick={onOpenSignalsTab}
              className="px-3 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-bold text-sky-300 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <span>Signals</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Scanner Controls Bar */}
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

            <span className="text-[10px] text-slate-400 uppercase ml-2 mr-1">Depth:</span>
            {(
              [
                { id: 'TOP120', label: `Top 120` },
                { id: 'TOP200', label: `Top 200` },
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
            {/* Smart View Switcher (Table / Cards) */}
            <div className="flex items-center bg-[#080E1B] border border-slate-800 rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('TABLE')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-all ${
                  viewMode === 'TABLE' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <TableIcon className="w-3 h-3" />
                <span>Smart Table</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('CARDS')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-all ${
                  viewMode === 'CARDS' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Smart Cards</span>
              </button>
            </div>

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
              onClick={handleRescan}
              className="px-2.5 py-1.5 rounded-xl bg-[#080E1B] hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-sky-300 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isScanning && scanPct < 100 ? 'animate-spin' : ''}`} />
              <span>Rescan</span>
            </button>
          </div>
        </div>

        {/* Live Scan Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-slate-300 flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  isScanning && scanPct < 100
                    ? 'bg-sky-400 animate-pulse'
                    : scanPct >= 100
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
                }`}
              />
              <span>
                {scanPct >= 100
                  ? `Top ${reportRows.length} Market Percentage Report Ready`
                  : isScanning
                  ? `Analyzing Top ${scanProgress.total} Market: ${scanProgress.current} (${scanProgress.done}/${scanProgress.total})`
                  : `Paused (${reportRows.length}/${scanProgress.total} analyzed)`}
              </span>
            </span>
            <span className="text-sky-400 font-bold tabular-nums">{scanPct}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.max(3, scanPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 2. EXECUTIVE PERCENTAGE SUMMARY KPI STRIP                             */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Market-Wide Avg Bull% vs Bear% */}
        <div className="rounded-2xl bg-[#0D1424] border border-slate-800/80 p-4 space-y-2">
          <div className="text-[11px] font-bold text-slate-400 uppercase flex items-center justify-between">
            <span>Avg Indicator Split</span>
            <span className="font-mono text-slate-500">{summaryStats.count} coins</span>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg font-extrabold text-emerald-400">
              {summaryStats.avgBullPct}% Bull
            </span>
            <span className="text-sm font-bold text-rose-400">
              {summaryStats.avgBearPct}% Bear
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
            <div className="h-full bg-emerald-400" style={{ width: `${summaryStats.avgBullPct}%` }} />
            <div className="h-full bg-slate-600" style={{ width: `${summaryStats.avgNeutralPct}%` }} />
            <div className="h-full bg-rose-500" style={{ width: `${summaryStats.avgBearPct}%` }} />
          </div>
        </div>

        {/* >65% Ready Signals */}
        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'OVER65' ? 'ALL' : 'OVER65')}
          className={`text-left rounded-2xl border p-4 space-y-1.5 transition-all cursor-pointer ${
            filterMode === 'OVER65'
              ? 'bg-emerald-950/40 border-emerald-500/60'
              : 'bg-[#0D1424] border-slate-800/80 hover:border-emerald-500/40'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-400 uppercase flex items-center justify-between">
            <span>≥{SIGNAL_CONFIDENCE_THRESHOLD}% Signal Ready</span>
            <Zap className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-2xl font-mono font-extrabold text-white tabular-nums">
            {summaryStats.over65Count}
          </div>
          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
            <span className="text-emerald-400 font-bold">{summaryStats.over65Long} LONG</span>
            <span>·</span>
            <span className="text-rose-400 font-bold">{summaryStats.over65Short} SHORT</span>
          </div>
        </button>

        {/* Strong Buy (>=75%) */}
        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'STRONG_BUY' ? 'ALL' : 'STRONG_BUY')}
          className={`text-left rounded-2xl border p-4 space-y-1.5 transition-all cursor-pointer ${
            filterMode === 'STRONG_BUY'
              ? 'bg-emerald-950/50 border-emerald-400/60'
              : 'bg-[#0D1424] border-emerald-500/20 hover:border-emerald-500/50'
          }`}
        >
          <div className="text-[11px] font-bold text-emerald-400 uppercase flex items-center justify-between">
            <span>Strong Buy (≥75%)</span>
            <TrendingUp className="w-3.5 h-3.5" />
          </div>
          <div className="text-2xl font-mono font-extrabold text-emerald-400 tabular-nums">
            {summaryStats.strongBuyCount}
          </div>
          <div className="text-[11px] font-mono text-slate-400">
            {summaryStats.bull60Count} coins with Bull% ≥ 60%
          </div>
        </button>

        {/* Strong Sell (>=75%) */}
        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'STRONG_SELL' ? 'ALL' : 'STRONG_SELL')}
          className={`text-left rounded-2xl border p-4 space-y-1.5 transition-all cursor-pointer ${
            filterMode === 'STRONG_SELL'
              ? 'bg-rose-950/50 border-rose-400/60'
              : 'bg-[#0D1424] border-rose-500/20 hover:border-rose-500/50'
          }`}
        >
          <div className="text-[11px] font-bold text-rose-400 uppercase flex items-center justify-between">
            <span>Strong Sell (≥75%)</span>
            <TrendingDown className="w-3.5 h-3.5" />
          </div>
          <div className="text-2xl font-mono font-extrabold text-rose-400 tabular-nums">
            {summaryStats.strongSellCount}
          </div>
          <div className="text-[11px] font-mono text-slate-400">
            {summaryStats.bear60Count} coins with Bear% ≥ 60%
          </div>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* 3. TOP 3 HIGHEST-PERCENTAGE LIVE OPPORTUNITIES PODIUM                 */}
      {/* ===================================================================== */}
      {summaryStats.top3.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {summaryStats.top3.map((row, idx) => {
            const isLong = row.aggregate.direction === 'LONG';
            const isShort = row.aggregate.direction === 'SHORT';
            const rowKey = `${row.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
            const alreadySent =
              Boolean(dispatchedSymbols[rowKey] || activeSignalKeySet.has(rowKey));

            return (
              <div
                key={row.symbol}
                className={`rounded-2xl p-4 border relative overflow-hidden space-y-3 ${
                  isLong
                    ? 'bg-gradient-to-br from-emerald-950/40 via-[#0D1424] to-[#080E1C] border-emerald-500/40'
                    : isShort
                    ? 'bg-gradient-to-br from-rose-950/40 via-[#0D1424] to-[#080E1C] border-rose-500/40'
                    : 'bg-[#0D1424] border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center font-mono text-xs font-black shrink-0 ${
                        idx === 0
                          ? 'bg-amber-400/20 border border-amber-400/50 text-amber-300'
                          : 'bg-sky-500/15 border border-sky-500/35 text-sky-300'
                      }`}
                    >
                      #{idx + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-extrabold text-white truncate">
                          {row.pairLabel}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold ${
                            isLong
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : isShort
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {row.verdict}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                        ${formatSignalPrice(row.livePrice)} ·{' '}
                        <span className={row.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {row.change24hPct >= 0 ? '+' : ''}
                          {row.change24hPct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div
                      className={`text-2xl font-extrabold leading-none ${
                        isLong ? 'text-emerald-400' : isShort ? 'text-rose-400' : 'text-white'
                      }`}
                    >
                      {row.aggregate.confidence}%
                    </div>
                    <div className="text-[9px] text-slate-400 uppercase mt-0.5">Confidence</div>
                  </div>
                </div>

                {/* Bull% / Neutral% / Bear% Split Bar */}
                <div className="space-y-1 font-mono">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-emerald-400 font-bold">Bull {row.bullPct}%</span>
                    <span className="text-slate-400">Neu {row.neutralPct}%</span>
                    <span className="text-rose-400 font-bold">Bear {row.bearPct}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
                    <div className="h-full bg-emerald-400" style={{ width: `${row.bullPct}%` }} />
                    <div className="h-full bg-slate-600" style={{ width: `${row.neutralPct}%` }} />
                    <div className="h-full bg-rose-500" style={{ width: `${row.bearPct}%` }} />
                  </div>
                </div>

                {/* 6 Category Percentages */}
                <div className="grid grid-cols-6 gap-1 font-mono">
                  {row.categoryPcts.map((c) => (
                    <div
                      key={c.category}
                      className={`rounded-lg py-1 text-center border text-[9px] font-bold ${
                        c.bias === 'BULLISH'
                          ? 'bg-emerald-950/45 border-emerald-500/35 text-emerald-300'
                          : c.bias === 'BEARISH'
                          ? 'bg-rose-950/45 border-rose-500/35 text-rose-300'
                          : 'bg-slate-900/70 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="truncate px-0.5">{c.shortLabel}</div>
                      <div>{c.pct}%</div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectInAnalytics(row.symbol)}
                    className="flex-1 py-2 rounded-xl bg-[#121C32] hover:bg-[#192746] border border-slate-700/80 text-[11px] font-bold text-sky-300 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Inspect</span>
                  </button>

                  {row.aggregate.qualifiesOver65 && (
                    <button
                      type="button"
                      disabled={generatingSymbol === row.symbol}
                      onClick={() => handleGenerateForRow(row)}
                      className={`flex-1 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                        alreadySent
                          ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                          : isLong
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          : 'bg-rose-600 hover:bg-rose-500 text-white'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>
                        {generatingSymbol === row.symbol
                          ? 'Sending...'
                          : alreadySent
                          ? 'Signal Active ✓'
                          : 'Generate Signal'}
                      </span>
                    </button>
                  )}
                  {skipReasons[rowKey] && !alreadySent && (
                    <span className="text-[9px] font-mono text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-1 rounded-lg">
                      {skipReasons[rowKey]}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dispatch Status Toast */}
      {dispatchToast && (
        <div className="rounded-2xl bg-[#0B1528] border border-sky-500/40 px-4 py-3 text-xs font-mono text-sky-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{dispatchToast}</span>
          </span>
          <button
            type="button"
            onClick={() => setDispatchToast(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. SMART REPORT TOOLBAR + TOP 100+ TABLE / CARDS VIEW                 */}
      {/* ===================================================================== */}
      <div className="rounded-[24px] bg-[#0D1424] border border-slate-800/80 p-4 sm:p-5 space-y-4">
        {/* Search, Filter Tabs & Sort */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search Top ${targetPairs.length}+ crypto coins (BTC, ETH, SOL, PEPE...)`}
              className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-[#070C18] border border-slate-800 focus:border-sky-500/60 focus:outline-none text-xs text-white placeholder:text-slate-500 font-mono"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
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
                  { id: 'ALL', label: `All (${summaryStats.count})` },
                  { id: 'LONG', label: `LONG (${summaryStats.longCount})` },
                  { id: 'SHORT', label: `SHORT (${summaryStats.shortCount})` },
                  { id: 'OVER65', label: `≥${SIGNAL_CONFIDENCE_THRESHOLD}% (${summaryStats.over65Count})` },
                  { id: 'STRONG_BUY', label: `Strong Buy (${summaryStats.strongBuyCount})` },
                  { id: 'STRONG_SELL', label: `Strong Sell (${summaryStats.strongSellCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                    filterMode === tab.id
                      ? tab.id === 'SHORT' || tab.id === 'STRONG_SELL'
                        ? 'bg-rose-600 text-white'
                        : tab.id === 'LONG' || tab.id === 'STRONG_BUY' || tab.id === 'OVER65'
                        ? 'bg-emerald-600 text-white'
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
                <option value="BULL_PCT" className="bg-[#0D1424]">Sort: Bullish %</option>
                <option value="BEAR_PCT" className="bg-[#0D1424]">Sort: Bearish %</option>
                <option value="VOLUME" className="bg-[#0D1424]">Sort: 24h Volume</option>
                <option value="CHANGE" className="bg-[#0D1424]">Sort: 24h Move %</option>
              </select>
            </div>
          </div>
        </div>

        {/* On-demand analysis for searched coins not scanned yet */}
        {unscannedMatches.length > 0 && (
          <div className="rounded-xl bg-[#080E1C] border border-sky-500/30 p-3 flex items-center justify-between flex-wrap gap-2">
            <span className="text-[11px] font-bold text-sky-300">
              Analyze immediately from full market catalog:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {unscannedMatches.map((pair) => (
                <button
                  key={pair.symbol}
                  type="button"
                  disabled={analyzingSingle === pair.symbol}
                  onClick={() => analyzeSingleNow(pair)}
                  className="px-2.5 py-1 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-mono font-bold text-white cursor-pointer"
                >
                  {pair.baseCoin}/USDT {analyzingSingle === pair.symbol ? '...' : '→'}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* EMPTY / LOADING STATE */}
        {filteredRows.length === 0 ? (
          <div className="rounded-2xl bg-[#070C18] border border-slate-800/80 p-10 text-center space-y-2">
            <div className="text-sm font-bold text-white">
              {reportRows.length === 0
                ? 'Scanning Top 100+ Crypto Coins with All Indicators...'
                : 'No coins match this percentage filter yet.'}
            </div>
            <p className="text-xs text-slate-400">
              Live percentage results stream in automatically as each batch completes.
            </p>
          </div>
        ) : viewMode === 'TABLE' ? (
          /* ================= SMART PERCENTAGE REPORT TABLE ================= */
          <div className="overflow-x-auto rounded-2xl border border-slate-800/80 bg-[#070C18]">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#0B1222] text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3">#</th>
                  <th className="py-3 px-3">Crypto Coin</th>
                  <th className="py-3 px-3">Live Price / 24h</th>
                  <th className="py-3 px-3">LONG / SHORT</th>
                  <th className="py-3 px-3">Confidence %</th>
                  <th className="py-3 px-3 min-w-[155px]">Bull% / Neu% / Bear%</th>
                  <th className="py-3 px-3 hidden xl:table-cell">6-Suite % Breakdown</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredRows.slice(0, visibleCount).map((row, idx) => {
                  const isLong = row.aggregate.direction === 'LONG';
                  const isShort = row.aggregate.direction === 'SHORT';
                  const isExpanded = expandedSymbol === row.symbol;
                  const rowKey = `${row.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
                  const alreadySent =
                    Boolean(dispatchedSymbols[rowKey] || activeSignalKeySet.has(rowKey));

                  return (
                    <React.Fragment key={row.symbol}>
                      <tr
                        onClick={() => setExpandedSymbol(isExpanded ? null : row.symbol)}
                        className={`cursor-pointer transition-colors ${
                          isExpanded ? 'bg-[#101A30]' : 'hover:bg-[#0D1628]'
                        }`}
                      >
                        <td className="py-3 px-3 text-slate-500 font-bold tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <div>
                              <div className="font-extrabold text-white text-xs">
                                {row.pairLabel}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                Vol {formatCompactVolume(row.quoteVolume24h)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          {(() => {
                            const scannerMetrics = calculateTradeMetrics({
                              entryPrice: row.livePrice,
                              currentPrice: row.livePrice,
                              direction: isShort ? 'SHORT' : 'LONG',
                              leverage: getDefaultLeverage(),
                              feeRate: getRoundTripFeeRate(),
                            });
                            return (
                              <div className="space-y-0.5">
                                <div className="text-slate-100 font-bold">
                                  ${formatSignalPrice(row.livePrice)}
                                </div>
                                <div
                                  className={`text-[10px] font-bold ${
                                    row.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {row.change24hPct >= 0 ? '+' : ''}
                                  {row.change24hPct.toFixed(2)}%
                                </div>
                                <div className="text-[9px] text-slate-400 whitespace-nowrap">
                                  <span className="text-emerald-400">TP ${formatSignalPrice(scannerMetrics.tpPrice)}</span>{' '}
                                  · <span className="text-rose-400">SL ${formatSignalPrice(scannerMetrics.slPrice)}</span>{' '}
                                  · <span className="text-sky-300">Fee {scannerMetrics.feeOnMarginPct.toFixed(2)}%</span>
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold tracking-wide whitespace-nowrap border ${
                                isLong
                                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                                  : isShort
                                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                                  : 'bg-slate-800/80 border-slate-700 text-slate-400'
                              }`}
                            >
                              {isLong ? '▲ LONG' : isShort ? '▼ SHORT' : 'NEUTRAL'}
                            </span>
                            <span className="text-[9px] text-slate-400 font-bold">
                              {row.verdict}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div
                            className={`text-sm font-extrabold ${
                              row.aggregate.qualifiesOver65
                                ? isLong
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                                : 'text-slate-200'
                            }`}
                          >
                            {row.aggregate.confidence}%
                          </div>
                          <div className="relative w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden mt-1">
                            <div
                              className={`h-full ${
                                isLong ? 'bg-emerald-400' : isShort ? 'bg-rose-400' : 'bg-sky-500'
                              }`}
                              style={{ width: `${Math.min(100, row.aggregate.confidence)}%` }}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-amber-300"
                              style={{ left: `${SIGNAL_CONFIDENCE_THRESHOLD}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[10px] tabular-nums">
                              <span className="text-emerald-400 font-bold">{row.bullPct}%</span>
                              <span className="text-slate-500">{row.neutralPct}%</span>
                              <span className="text-rose-400 font-bold">{row.bearPct}%</span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden flex">
                              <div
                                className="h-full bg-emerald-400"
                                style={{ width: `${row.bullPct}%` }}
                              />
                              <div
                                className="h-full bg-slate-600"
                                style={{ width: `${row.neutralPct}%` }}
                              />
                              <div
                                className="h-full bg-rose-500"
                                style={{ width: `${row.bearPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 hidden xl:table-cell">
                          <div className="flex items-center gap-1">
                            {row.categoryPcts.map((c) => (
                              <span
                                key={c.category}
                                title={`${c.category}: ${c.pct}% ${c.bias} (${c.bull}B / ${c.bear}S)`}
                                className={`px-1.5 py-0.5 rounded border text-[9px] font-bold tabular-nums ${
                                  c.bias === 'BULLISH'
                                    ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-300'
                                    : c.bias === 'BEARISH'
                                    ? 'bg-rose-950/50 border-rose-500/35 text-rose-300'
                                    : 'bg-slate-900 border-slate-800 text-slate-400'
                                }`}
                              >
                                {c.shortLabel} {c.pct}%
                              </span>
                            ))}
                          </div>
                        </td>
                        <td
                          className="py-3 px-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectInAnalytics(row.symbol)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#121C32] hover:bg-[#1A2948] border border-slate-700/80 text-[10px] font-bold text-sky-300 cursor-pointer"
                            >
                              Analytics
                            </button>
                            {row.bundle.agentVerdict && (
                              <button
                                type="button"
                                onClick={() =>
                                  setVetoInspectRow({
                                    pairLabel: row.pairLabel,
                                    symbol: row.symbol,
                                    direction: row.aggregate.direction,
                                    confidence: row.aggregate.confidence,
                                    livePrice: row.livePrice,
                                    agentVerdict: row.bundle.agentVerdict!,
                                    blockedIndicators: row.enabledIndicators.filter((i) => i.signal === 'BLOCKED'),
                                  })
                                }
                                className={`px-2 py-1 rounded-lg text-[9px] font-mono font-extrabold border inline-flex items-center gap-1 cursor-pointer ${
                                  row.bundle.agentVerdict.vetoes > 0
                                    ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/45 text-rose-200 underline decoration-rose-400/60 underline-offset-2'
                                    : row.bundle.agentVerdict.approved
                                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                                }`}
                              >
                                <span>
                                  {row.bundle.agentVerdict.vetoes > 0
                                    ? `${row.bundle.agentVerdict.vetoes} VETO`
                                    : `${row.bundle.agentVerdict.approvals}/6`}
                                </span>
                                <Info className="w-2.5 h-2.5" />
                              </button>
                            )}
                            {skipReasons[rowKey] && !alreadySent && (
                              <span className="text-[9px] font-mono text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded">
                                {skipReasons[rowKey]}
                              </span>
                            )}
                            {row.aggregate.qualifiesOver65 && (
                              <button
                                type="button"
                                disabled={generatingSymbol === row.symbol}
                                onClick={() => handleGenerateForRow(row)}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                                  alreadySent
                                    ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                                    : isLong
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                    : 'bg-rose-600 hover:bg-rose-500 text-white'
                                }`}
                              >
                                <Zap className="w-3 h-3" />
                                <span>
                                  {generatingSymbol === row.symbol
                                    ? '...'
                                    : alreadySent
                                    ? 'Signal Active ✓'
                                    : 'Generate Signal'}
                                </span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Inline Expandable All-Indicators Percentage Breakdown */}
                      {isExpanded && (
                        <tr className="bg-[#091121]">
                          <td colSpan={8} className="p-4 space-y-3 border-t border-sky-500/20">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-sans font-bold text-white">
                                {row.pairLabel} — All {row.aggregate.enabledCount} Active Indicators Breakdown
                              </div>
                              <div className="text-[11px] text-slate-400">
                                Bullish: <span className="text-emerald-400 font-bold">{row.bullPct}% ({row.aggregate.bullVotes})</span> ·
                                Bearish: <span className="text-rose-400 font-bold">{row.bearPct}% ({row.aggregate.bearVotes})</span> ·
                                Neutral: <span className="text-slate-300 font-bold">{row.neutralPct}% ({row.aggregate.neutralVotes})</span>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                              {row.categoryPcts.map((cat) => (
                                <div
                                  key={cat.category}
                                  className={`rounded-xl p-2.5 border ${
                                    cat.bias === 'BULLISH'
                                      ? 'bg-emerald-950/35 border-emerald-500/35'
                                      : cat.bias === 'BEARISH'
                                      ? 'bg-rose-950/35 border-rose-500/35'
                                      : 'bg-[#0D1424] border-slate-800'
                                  }`}
                                >
                                  <div className="text-[10px] text-slate-300 font-sans font-bold truncate">
                                    {cat.category}
                                  </div>
                                  <div className="flex items-baseline justify-between mt-1">
                                    <span
                                      className={`text-sm font-extrabold ${
                                        cat.bias === 'BULLISH'
                                          ? 'text-emerald-400'
                                          : cat.bias === 'BEARISH'
                                          ? 'text-rose-400'
                                          : 'text-slate-400'
                                      }`}
                                    >
                                      {cat.pct}% {cat.bias === 'BULLISH' ? 'BULL' : cat.bias === 'BEARISH' ? 'BEAR' : 'NEU'}
                                    </span>
                                    <span className="text-[10px] text-slate-500">
                                      {cat.bull}B/{cat.bear}S
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Top Directional Indicators */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                              {row.enabledIndicators
                                .filter((ind) => ind.signal === 'BULLISH' || ind.signal === 'BEARISH')
                                .slice(0, 8)
                                .map((ind) => (
                                  <div
                                    key={ind.id}
                                    className="rounded-xl bg-[#0D1424] border border-slate-800/80 px-3 py-2 flex items-center justify-between gap-2"
                                  >
                                    <span className="text-[11px] font-sans text-slate-200 truncate">
                                      {ind.name}
                                    </span>
                                    <span
                                      className={`text-[10px] font-extrabold shrink-0 flex items-center gap-1 ${
                                        ind.signal === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'
                                      }`}
                                    >
                                      {ind.signal === 'BULLISH' ? (
                                        <CheckCircle2 className="w-3 h-3" />
                                      ) : (
                                        <XCircle className="w-3 h-3" />
                                      )}
                                      {ind.badge}
                                    </span>
                                  </div>
                                ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* ================= SMART PERCENTAGE REPORT CARDS ================= */
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredRows.slice(0, visibleCount).map((row, idx) => {
              const isLong = row.aggregate.direction === 'LONG';
              const isShort = row.aggregate.direction === 'SHORT';
              const rowKey = `${row.symbol.toUpperCase()}_${timeframe.toUpperCase()}`;
              const alreadySent =
                Boolean(dispatchedSymbols[rowKey] || activeSignalKeySet.has(rowKey));

              return (
                <div
                  key={row.symbol}
                  className={`rounded-2xl p-4 border space-y-3 transition-all ${
                    row.aggregate.qualifiesOver65
                      ? isLong
                        ? 'bg-[#0A1424] border-emerald-500/40'
                        : 'bg-[#140E1D] border-rose-500/40'
                      : 'bg-[#080E1C] border-slate-800/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-slate-500 font-bold">
                          #{idx + 1}
                        </span>
                        <span className="text-sm font-extrabold text-white">{row.pairLabel}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-extrabold border ${
                            isLong
                              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                              : isShort
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          {isLong ? '▲ LONG' : isShort ? '▼ SHORT' : 'NEUTRAL'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                        ${formatSignalPrice(row.livePrice)} ·{' '}
                        <span className={row.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {row.change24hPct >= 0 ? '+' : ''}
                          {row.change24hPct.toFixed(2)}%
                        </span>{' '}
                        · {formatCompactVolume(row.quoteVolume24h)}
                      </div>
                      {(() => {
                        const cardScanMetrics = calculateTradeMetrics({
                          entryPrice: row.livePrice,
                          currentPrice: row.livePrice,
                          direction: isShort ? 'SHORT' : 'LONG',
                          leverage: getDefaultLeverage(),
                          feeRate: getRoundTripFeeRate(),
                        });
                        return (
                          <div className="text-[9.5px] font-mono text-slate-400 mt-1 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-emerald-400 font-bold">TP(+10% Net): ${formatSignalPrice(cardScanMetrics.tpPrice)}</span>
                            <span className="text-rose-400 font-bold">SL(-5% Net): ${formatSignalPrice(cardScanMetrics.slPrice)}</span>
                            <span className="text-sky-300">Fee: {cardScanMetrics.feeOnMarginPct.toFixed(2)}% ({cardScanMetrics.leverage}x)</span>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <div
                        className={`text-xl font-extrabold leading-none ${
                          row.aggregate.qualifiesOver65
                            ? isLong
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                            : 'text-white'
                        }`}
                      >
                        {row.aggregate.confidence}%
                      </div>
                      <div className="text-[9px] text-slate-500 mt-0.5">CONFIDENCE</div>
                    </div>
                  </div>

                  {/* Bull / Neutral / Bear Percentage Bar */}
                  <div className="space-y-1 font-mono">
                    <div className="flex items-center justify-between text-[10px] tabular-nums">
                      <span className="text-emerald-400 font-bold">Bull {row.bullPct}%</span>
                      <span className="text-slate-500">Neu {row.neutralPct}%</span>
                      <span className="text-rose-400 font-bold">Bear {row.bearPct}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
                      <div className="h-full bg-emerald-400" style={{ width: `${row.bullPct}%` }} />
                      <div className="h-full bg-slate-600" style={{ width: `${row.neutralPct}%` }} />
                      <div className="h-full bg-rose-500" style={{ width: `${row.bearPct}%` }} />
                    </div>
                  </div>

                  {/* 6-Suite Percentage Strip */}
                  <div className="grid grid-cols-6 gap-1 font-mono">
                    {row.categoryPcts.map((c) => (
                      <div
                        key={c.category}
                        className={`rounded-lg py-1 text-center border text-[9px] font-bold ${
                          c.bias === 'BULLISH'
                            ? 'bg-emerald-950/45 border-emerald-500/35 text-emerald-300'
                            : c.bias === 'BEARISH'
                            ? 'bg-rose-950/45 border-rose-500/35 text-rose-300'
                            : 'bg-slate-900 border-slate-800 text-slate-400'
                        }`}
                      >
                        <div className="truncate px-0.5">{c.shortLabel}</div>
                        <div>{c.pct}%</div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                    <button
                      type="button"
                      onClick={() => onInspectInAnalytics(row.symbol)}
                      className="px-3 py-1.5 rounded-xl bg-[#121C32] hover:bg-[#192746] border border-slate-700/80 text-[11px] font-bold text-sky-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Full Analytics</span>
                    </button>

                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {row.bundle.agentVerdict && (
                        <button
                          type="button"
                          onClick={() =>
                            setVetoInspectRow({
                              pairLabel: row.pairLabel,
                              symbol: row.symbol,
                              direction: row.aggregate.direction,
                              confidence: row.aggregate.confidence,
                              livePrice: row.livePrice,
                              agentVerdict: row.bundle.agentVerdict!,
                              blockedIndicators: row.enabledIndicators.filter((i) => i.signal === 'BLOCKED'),
                            })
                          }
                          className={`px-2 py-1 rounded-lg text-[9px] font-mono font-extrabold border inline-flex items-center gap-1 cursor-pointer ${
                            row.bundle.agentVerdict.vetoes > 0
                              ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/45 text-rose-200 underline decoration-rose-400/60 underline-offset-2'
                              : row.bundle.agentVerdict.approved
                              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                              : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                          }`}
                        >
                          <span>
                            {row.bundle.agentVerdict.vetoes > 0
                              ? `${row.bundle.agentVerdict.vetoes} VETO`
                              : `${row.bundle.agentVerdict.approvals}/6`}
                          </span>
                          <Info className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {skipReasons[rowKey] && !alreadySent && (
                        <span className="text-[9px] font-mono text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-md">
                          {skipReasons[rowKey]}
                        </span>
                      )}
                      {row.aggregate.qualifiesOver65 ? (
                        <button
                          type="button"
                          disabled={generatingSymbol === row.symbol}
                          onClick={() => handleGenerateForRow(row)}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                            alreadySent
                              ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                              : isLong
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'bg-rose-600 hover:bg-rose-500 text-white'
                          }`}
                        >
                          <Zap className="w-3 h-3" />
                          <span>
                            {generatingSymbol === row.symbol
                              ? 'Sending...'
                              : alreadySent
                              ? 'Signal Active ✓'
                              : 'Generate Signal'}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono text-slate-500">Need ≥{SIGNAL_CONFIDENCE_THRESHOLD}%</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Load More Pagination */}
        {filteredRows.length > visibleCount && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleCount((v) => v + 50)}
              className="px-5 py-2.5 rounded-xl bg-[#131E36] hover:bg-[#1A294A] border border-slate-700/80 text-xs font-bold text-sky-300 cursor-pointer"
            >
              Show More ({filteredRows.length - visibleCount} more coins)
            </button>
          </div>
        )}
      </div>

      {/* Clickable Veto / Agent Breakdown Modal */}
      {vetoInspectRow && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setVetoInspectRow(null)}
        >
          <div
            className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-[24px] bg-[#0B1222] border border-slate-700/80 shadow-2xl p-4 sm:p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className={`w-4 h-4 ${
                      vetoInspectRow.agentVerdict.vetoes > 0 ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  />
                  <h3 className="text-base font-extrabold text-white">
                    {vetoInspectRow.pairLabel} — Agent Veto &amp; Confluence
                  </h3>
                </div>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {vetoInspectRow.direction} · {vetoInspectRow.confidence}% · $
                  {formatSignalPrice(vetoInspectRow.livePrice)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVetoInspectRow(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {[...vetoInspectRow.agentVerdict.agents]
                .sort((a, b) => {
                  const rank = (v: string) => (v === 'VETO' ? 0 : v === 'NEUTRAL' ? 1 : 2);
                  return rank(a.verdict) - rank(b.verdict);
                })
                .map((ag) => (
                  <div
                    key={ag.id}
                    className={`rounded-xl p-3 border text-xs space-y-1 ${
                      ag.verdict === 'VETO'
                        ? 'bg-rose-950/35 border-rose-500/45'
                        : ag.verdict === 'NEUTRAL'
                        ? 'bg-amber-950/20 border-amber-500/35'
                        : 'bg-emerald-950/20 border-emerald-500/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{ag.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-extrabold ${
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
                    <div className="text-[11px] text-slate-300">{ag.reason}</div>
                  </div>
                ))}
            </div>

            {vetoInspectRow.blockedIndicators.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-rose-300 uppercase">
                  Blocked Indicators ({vetoInspectRow.blockedIndicators.length})
                </div>
                <div className="space-y-1.5">
                  {vetoInspectRow.blockedIndicators.map((ind) => (
                    <div
                      key={ind.id}
                      className="rounded-xl bg-rose-950/20 border border-rose-500/35 p-2 text-[11px]"
                    >
                      <div className="flex justify-between font-bold text-white">
                        <span>{ind.name}</span>
                        <span className="text-rose-300 font-mono">{ind.badge}</span>
                      </div>
                      <div className="text-slate-400 font-mono text-[10px]">{ind.reading}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const s = vetoInspectRow.symbol;
                  setVetoInspectRow(null);
                  onInspectInAnalytics(s);
                }}
                className="px-3.5 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-bold text-sky-300 cursor-pointer"
              >
                Open in Analytics
              </button>
              <button
                type="button"
                onClick={() => setVetoInspectRow(null)}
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
