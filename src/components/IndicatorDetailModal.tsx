import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Play,
  Check,
  TrendingUp,
  TrendingDown,
  Search,
  ChevronDown,
  Info,
  Eye,
  EyeOff,
} from 'lucide-react';
import { IndicatorDefinition } from '../utils/indicatorRegistry';
import {
  IndicatorAccuracyStats,
} from '../utils/indicatorPerformanceStore';
import {
  getDefaultParamsForIndicator,
  getIndicatorSpec,
  getSavedIndicatorConfig,
  resetIndicatorConfig,
  saveIndicatorConfig,
} from '../utils/indicatorConfigStore';
import {
  SingleIndicatorBacktestResult,
  computeIndicatorChartData,
  runSingleIndicatorBacktest,
} from '../utils/indicatorChartEngine';
import { TechnicalCandle } from '../utils/technicalEngine';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import { IndicatorDetailChartCanvas } from './IndicatorDetailChartCanvas';
import { IndicatorHistoryDashboard } from './IndicatorHistoryDashboard';
import {
  CHART_HISTORY_RANGES,
  ChartHistoryRange,
  fetchPaginatedHistoricalKlines,
  isOrderflowApproximationIndicator,
  mergeTailCandles,
  resolveTargetCandleCount,
} from '../utils/historicalKlinesFetcher';

export type DetailTimeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
type DetailSubTab = 'logic' | 'tune' | 'backtest';

export interface IndicatorDetailModalProps {
  indicator: IndicatorDefinition;
  indicatorIndex: number;
  totalIndicators: number;
  enabled: boolean;
  stats: IndicatorAccuracyStats;
  signals: CentralSignalRecord[];
  enabledMap: Record<string, boolean>;
  livePrices?: Record<string, number>;
  discoveredPairs: DiscoveredPair[];
  defaultSymbol?: string;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleIndicator: (id: string) => void;
  onSelectSignal?: (sig: CentralSignalRecord) => void;
  onConfigSaved?: () => void;
}

const TIMEFRAMES: { id: DetailTimeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '4h', label: '4h' },
  { id: '1d', label: '1D' },
];

const QUICK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'FARTCOINUSDT', 'XRPUSDT', 'DOGEUSDT'];

function formatPairDisplay(sym: string): string {
  const upper = sym.toUpperCase();
  return upper.endsWith('USDT') ? `${upper.slice(0, -4)}/USDT` : upper;
}

function getWinPctPalette(winPct: number | null): {
  stroke: string;
  text: string;
  border: string;
} {
  if (winPct === null) {
    return { stroke: '#64748b', text: 'text-slate-300', border: 'border-white/[0.1]' };
  }
  if (winPct >= 65) {
    return { stroke: '#10B981', text: 'text-emerald-400', border: 'border-emerald-500/45' };
  }
  if (winPct >= 50) {
    return { stroke: '#F59E0B', text: 'text-amber-400', border: 'border-amber-500/45' };
  }
  return { stroke: '#F43F5E', text: 'text-rose-400', border: 'border-rose-500/45' };
}

function splitNameAndSubtitle(name: string, fallback: string): {
  title: string;
  subtitle: string;
} {
  const trimmed = name.trim();
  const parenMid = trimmed.match(/^([^()]+\([^)]+\))\s+(.+)$/);
  if (parenMid) return { title: parenMid[1].trim(), subtitle: parenMid[2].trim() };
  const parenEnd = trimmed.match(/^([^(]+)\(([^)]+)\)$/);
  if (parenEnd && !/^[\d\s,/.-]+$/.test(parenEnd[2].trim())) {
    return { title: parenEnd[1].trim(), subtitle: parenEnd[2].trim() };
  }
  return { title: trimmed, subtitle: fallback };
}

const MiniBentoRing: React.FC<{ winPct: number | null }> = React.memo(({ winPct }) => {
  const size = 28;
  const strokeWidth = 3;
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const pct = winPct !== null ? Math.max(0, Math.min(100, winPct)) : 0;
  const offset = circ - (pct / 100) * circ;
  const { stroke } = getWinPctPalette(winPct);

  return (
    <svg width={size} height={size} className="-rotate-90 shrink-0" aria-hidden="true">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="rgba(148,163,184,0.16)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={winPct !== null ? offset : circ}
      />
    </svg>
  );
});
MiniBentoRing.displayName = 'MiniBentoRing';

export const IndicatorDetailModal: React.FC<IndicatorDetailModalProps> = ({
  indicator,
  indicatorIndex,
  totalIndicators,
  enabled,
  stats,
  signals,
  enabledMap,
  livePrices,
  discoveredPairs,
  defaultSymbol = 'BTCUSDT',
  onBack,
  onPrev,
  onNext,
  onToggleIndicator,
  onSelectSignal,
  onConfigSaved,
}) => {
  const spec = useMemo(
    () => getIndicatorSpec(indicator.id, indicator.name, indicator.category),
    [indicator.id, indicator.name, indicator.category]
  );

  const { title: indTitle, subtitle: indSubtitle } = useMemo(
    () => splitNameAndSubtitle(indicator.name, indicator.category),
    [indicator.name, indicator.category]
  );

  // Coin, Timeframe & Segmented Tab state
  const [symbol, setSymbol] = useState<string>(() => (defaultSymbol || 'BTCUSDT').toUpperCase());
  const [timeframe, setTimeframe] = useState<DetailTimeframe>('15m');
  const [activeSubTab, setActiveSubTab] = useState<DetailSubTab>('tune');
  const [coinMenuOpen, setCoinMenuOpen] = useState(false);
  const [coinSearch, setCoinSearch] = useState('');

  // Live OHLCV candles + Multi-Range History & Signal Marker Controls
  const [candles, setCandles] = useState<TechnicalCandle[]>([]);
  const [loadingCandles, setLoadingCandles] = useState<boolean>(true);
  const [candleError, setCandleError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [historyRange, setHistoryRange] = useState<ChartHistoryRange>('500');
  const [rangeCapped, setRangeCapped] = useState<boolean>(false);
  const [showSignals, setShowSignals] = useState<boolean>(true);
  const [focusCandleIndex, setFocusCandleIndex] = useState<number | null>(null);
  const [focusNonce, setFocusNonce] = useState<number>(0);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  const isOrderflowApprox = useMemo(
    () => isOrderflowApproximationIndicator(indicator.id, indicator.name, indicator.category),
    [indicator.id, indicator.name, indicator.category]
  );

  // Live Parameter & Vote Weight state
  const [draftParams, setDraftParams] = useState<Record<string, number>>(
    () => getSavedIndicatorConfig(indicator.id, indicator.name, indicator.category).params
  );
  const [draftWeight, setDraftWeight] = useState<number>(
    () => getSavedIndicatorConfig(indicator.id, indicator.name, indicator.category).voteWeight
  );
  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Range Backtest state
  const [backtestResult, setBacktestResult] = useState<SingleIndicatorBacktestResult | null>(null);

  useEffect(() => {
    const saved = getSavedIndicatorConfig(indicator.id, indicator.name, indicator.category);
    setDraftParams(saved.params);
    setDraftWeight(saved.voteWeight);
    setBacktestResult(null);
    setSaveToast(null);
    setFocusCandleIndex(null);
  }, [indicator.id, indicator.name, indicator.category]);

  useEffect(() => {
    setBacktestResult(null);
    setFocusCandleIndex(null);
  }, [symbol, timeframe, historyRange]);

  const availableCoins = useMemo(() => {
    const seen = new Set<string>();
    const list: { symbol: string; price?: number; change24hPct?: number }[] = [];
    for (const s of QUICK_SYMBOLS) {
      seen.add(s);
      const found = discoveredPairs.find((p) => p.symbol.toUpperCase() === s);
      list.push({ symbol: s, price: found?.markPrice, change24hPct: found?.change24hPct });
    }
    for (const p of discoveredPairs) {
      const sym = p.symbol.toUpperCase();
      if (!seen.has(sym)) {
        seen.add(sym);
        list.push({ symbol: sym, price: p.markPrice, change24hPct: p.change24hPct });
      }
    }
    return list;
  }, [discoveredPairs]);

  const filteredCoins = useMemo(() => {
    const q = coinSearch.trim().toUpperCase().replace('/', '');
    if (!q) return availableCoins.slice(0, 60);
    return availableCoins.filter((c) => c.symbol.includes(q)).slice(0, 60);
  }, [availableCoins, coinSearch]);

  const selectedPairInfo = useMemo(
    () => availableCoins.find((c) => c.symbol === symbol),
    [availableCoins, symbol]
  );

  // Paginated historical OHLCV fetch + Binance Futures WebSocket live stream
  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    const controller = new AbortController();
    const { targetCount } = resolveTargetCandleCount(historyRange, timeframe);
    const maxBuffer = Math.max(180, targetCount);

    setLoadingCandles(true);
    setCandleError(null);

    const fetchInitialRange = async () => {
      try {
        const result = await fetchPaginatedHistoricalKlines(
          symbol,
          timeframe,
          historyRange,
          controller.signal
        );
        if (!active) return;
        if (result.candles.length < 10) {
          setCandleError(`Live candle feed unavailable for ${formatPairDisplay(symbol)}.`);
          setCandles([]);
          setRangeCapped(false);
        } else {
          setCandles(result.candles);
          setRangeCapped(result.capped);
          setCandleError(null);
        }
      } catch {
        if (active && !controller.signal.aborted) {
          setCandleError(`Unable to fetch live ${formatPairDisplay(symbol)} candles right now.`);
          setCandles([]);
        }
      } finally {
        if (active) setLoadingCandles(false);
      }
    };

    const pollLatestTail = async () => {
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(timeframe)}&limit=100`,
          { signal: controller.signal }
        );
        if (!res.ok || !active) return;
        const data = await res.json();
        const incoming: TechnicalCandle[] = Array.isArray(data?.candles)
          ? data.candles.map((c: any) => ({
              time: Number(c.time),
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: Number(c.volume),
            }))
          : [];
        if (incoming.length > 0 && active) {
          setCandles((prev) => mergeTailCandles(prev, incoming, maxBuffer));
        }
      } catch {
        // silent poll failure
      }
    };

    void fetchInitialRange();

    try {
      const wsSym = symbol.toLowerCase();
      ws = new WebSocket(`wss://fstream.binance.com/ws/${wsSym}@kline_${timeframe}`);
      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(evt.data);
          const k = parsed?.k;
          if (!k) return;
          const bar: TechnicalCandle = {
            time: Number(k.t),
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
          };
          if (!Number.isFinite(bar.close) || bar.close <= 0) return;
          setCandles((prev) => {
            if (prev.length < 5) return prev;
            const last = prev[prev.length - 1];
            if (last.time === bar.time) {
              const next = prev.slice();
              next[next.length - 1] = bar;
              return next;
            }
            if (bar.time > last.time) {
              return prev.length >= maxBuffer
                ? [...prev.slice(-(maxBuffer - 1)), bar]
                : [...prev, bar];
            }
            return prev;
          });
        } catch {
          // ignore malformed WS frame
        }
      };
    } catch {
      // silent REST fallback
    }

    const poll = window.setInterval(() => {
      void pollLatestTail();
    }, 20000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(poll);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [symbol, timeframe, historyRange, reloadNonce]);

  const chartData = useMemo(
    () =>
      computeIndicatorChartData({
        indicatorId: indicator.id,
        indicatorName: indicator.name,
        category: indicator.category,
        candles,
        userParams: draftParams,
      }),
    [indicator.id, indicator.name, indicator.category, candles, draftParams]
  );

  // Dynamic backtest matching the full selected history range
  const previewBacktest = useMemo(() => {
    if (backtestResult) return backtestResult;
    if (candles.length < 20) return null;
    return runSingleIndicatorBacktest({
      candles,
      markers: chartData.markers,
      lookbackCandles: candles.length,
    });
  }, [backtestResult, candles, chartData.markers]);

  // Map each trigger candle index to its simulated WIN / LOSS outcome for chart marker dots
  const markerOutcomes = useMemo(() => {
    const map: Record<number, 'WIN' | 'LOSS' | 'OPEN'> = {};
    if (!previewBacktest) return map;
    for (const t of previewBacktest.trades) {
      map[t.entryIndex] = t.pnlPct > 0 ? 'WIN' : 'LOSS';
    }
    return map;
  }, [previewBacktest]);

  const handleSaveAndApply = useCallback(() => {
    saveIndicatorConfig(indicator.id, draftParams, draftWeight);
    setSaveToast(`Saved · ${draftWeight}x vote weight active`);
    onConfigSaved?.();
    window.setTimeout(() => setSaveToast(null), 2600);
  }, [indicator.id, draftParams, draftWeight, onConfigSaved]);

  const handleResetDefaults = useCallback(() => {
    const defaults = getDefaultParamsForIndicator(indicator.id, indicator.name, indicator.category);
    setDraftParams(defaults);
    setDraftWeight(1);
    resetIndicatorConfig(indicator.id);
    setSaveToast('Defaults restored (1x)');
    onConfigSaved?.();
    window.setTimeout(() => setSaveToast(null), 2400);
  }, [indicator.id, indicator.name, indicator.category, onConfigSaved]);

  const handleRunBacktest = useCallback(() => {
    const res = runSingleIndicatorBacktest({
      candles,
      markers: chartData.markers,
      lookbackCandles: candles.length,
    });
    setBacktestResult(res);
    setActiveSubTab('backtest');
  }, [candles, chartData.markers]);

  const handleJumpToTradeCandle = useCallback((entryIndex: number) => {
    setShowSignals(true);
    setFocusCandleIndex(entryIndex);
    setFocusNonce((n) => n + 1);
    chartContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const latestClose = candles.length > 0 ? candles[candles.length - 1].close : selectedPairInfo?.price || 0;
  const priceChangePct =
    typeof selectedPairInfo?.change24hPct === 'number'
      ? selectedPairInfo.change24hPct
      : candles.length >= 2 && candles[0].close > 0
      ? ((candles[candles.length - 1].close - candles[0].close) / candles[0].close) * 100
      : 0;

  const liveSignalCardStyle =
    chartData.currentVote === 'BULLISH'
      ? 'bg-emerald-500/[0.09] border-emerald-500/45 text-emerald-400'
      : chartData.currentVote === 'BEARISH'
      ? 'bg-rose-500/[0.09] border-rose-500/45 text-rose-400'
      : chartData.currentVote === 'BLOCKED'
      ? 'bg-amber-500/[0.09] border-amber-500/45 text-amber-400'
      : 'bg-[#101827]/85 border-white/[0.1] text-slate-300';

  const liveSignalLabel =
    chartData.currentVote === 'BULLISH'
      ? 'BULLISH ↑'
      : chartData.currentVote === 'BEARISH'
      ? 'BEARISH ↓'
      : chartData.currentVote === 'BLOCKED'
      ? 'BLOCKED'
      : 'NEUTRAL';

  const winPalette = getWinPctPalette(stats.allTimeWinPct);
  const allPctStr = stats.allTimeWinPct !== null ? `${stats.allTimeWinPct.toFixed(1)}%` : '--';

  return (
    <section className="space-y-3.5 pb-24">
      {/* 1. Sticky Top Bar + Chart Terminal Container */}
      <div className="rounded-2xl bg-[#0D1320]/95 backdrop-blur-xl border border-white/[0.08] overflow-visible">
        {/* Top Row: ← Back to Indicators + < Prev / Next > */}
        <div className="px-3.5 sm:px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 border-b border-white/[0.06]">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Indicators</span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onPrev}
              className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-[#131B2C] hover:bg-[#19243A] border border-white/[0.09] text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
              title={`Previous Indicator (${indicatorIndex + 1}/${totalIndicators})`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              onClick={onNext}
              className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-[#131B2C] hover:bg-[#19243A] border border-white/[0.09] text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
              title={`Next Indicator (${indicatorIndex + 1}/${totalIndicators})`}
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Title Row + ON/OFF Switch */}
        <div className="px-3.5 sm:px-4 pt-3 pb-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight truncate">
              {indTitle}
            </h2>
            <p className="text-xs text-slate-400 truncate">
              {indSubtitle} · {indicatorIndex + 1} of {totalIndicators}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => onToggleIndicator(indicator.id)}
            className={`relative inline-flex items-center w-14 h-7 rounded-full px-1.5 transition-all duration-200 cursor-pointer shrink-0 ${
              enabled
                ? 'bg-emerald-500 shadow-[0_0_14px_rgba(16,185,129,0.45)]'
                : 'bg-slate-700'
            }`}
          >
            <span
              className={`text-[10px] font-mono font-extrabold tracking-tight ${
                enabled ? 'text-slate-950 ml-0.5' : 'text-slate-300 ml-auto mr-0.5'
              }`}
            >
              {enabled ? 'ON' : 'OFF'}
            </span>
            <span
              className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
                enabled ? 'translate-x-7' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Live Ticker Info + Coin Selector + Timeframe Pills (1m, 5m, 15m, 1h, 4h, 1D) */}
        <div className="px-3.5 sm:px-4 pb-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Clickable Coin Selector Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCoinMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-200 hover:text-white cursor-pointer"
              >
                <span className="font-bold text-white">{formatPairDisplay(symbol)}</span>
                <span className="text-slate-400 uppercase">{timeframe}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                <span className="text-slate-600">·</span>
                <span className="text-slate-400 hidden xs:inline">Binance Perp</span>
                <span className="text-slate-600 hidden xs:inline">·</span>
                <span className={priceChangePct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                  ${latestClose > 0 ? formatSignalPrice(latestClose) : '--'} (
                  {priceChangePct >= 0 ? '+' : ''}
                  {priceChangePct.toFixed(2)}%)
                </span>
              </button>

              {coinMenuOpen && (
                <div className="absolute left-0 mt-2 w-64 rounded-xl bg-[#0D1424] border border-white/[0.12] shadow-2xl z-40 p-2 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={coinSearch}
                      onChange={(e) => setCoinSearch(e.target.value)}
                      placeholder="Search BTC, ETH, SOL, FARTCOIN..."
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#090D16] border border-white/[0.08] text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'FARTCOINUSDT'].map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          setSymbol(sym);
                          setCoinMenuOpen(false);
                          setCoinSearch('');
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                          symbol === sym
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-[#131C2E] text-slate-300 hover:text-white'
                        }`}
                      >
                        {sym.replace('USDT', '')}
                      </button>
                    ))}
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.05]">
                    {filteredCoins.map((c) => (
                      <button
                        key={c.symbol}
                        type="button"
                        onClick={() => {
                          setSymbol(c.symbol);
                          setCoinMenuOpen(false);
                          setCoinSearch('');
                        }}
                        className={`w-full px-2.5 py-2 flex items-center justify-between text-xs font-mono hover:bg-white/[0.05] transition-colors cursor-pointer ${
                          c.symbol === symbol ? 'text-emerald-400 font-bold' : 'text-slate-200'
                        }`}
                      >
                        <span>{formatPairDisplay(c.symbol)}</span>
                        {typeof c.change24hPct === 'number' && (
                          <span
                            className={`tabular-nums ${
                              c.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {c.change24hPct >= 0 ? '+' : ''}
                            {c.change24hPct.toFixed(1)}%
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Timeframe Pills (1m, 5m, 15m, 1h, 4h, 1D) */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090D16] border border-white/[0.08]">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTimeframe(tf.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    timeframe === tf.id
                      ? 'bg-[#263248] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          </div>

          {/* History Range Selector (100 | 500 | 1000 | 1M | 3M | 1Y) & Show Signals Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#090D16] border border-white/[0.08] overflow-x-auto">
              {CHART_HISTORY_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setHistoryRange(r.id)}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-mono font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    historyRange === r.id
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {candles.length > 0 && (
                <span className="hidden sm:inline text-[10px] font-mono text-slate-500 tabular-nums">
                  {candles.length.toLocaleString()} bars{rangeCapped ? ' (max)' : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowSignals((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10.5px] font-mono font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  showSignals
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#090D16] border-white/[0.1] text-slate-400 hover:text-slate-200'
                }`}
              >
                {showSignals ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                <span>Show Signals: {showSignals ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </div>

          {isOrderflowApprox && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/[0.08] border border-amber-500/25 text-[10.5px] text-amber-200/90">
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Historical orderflow/footprint tick data is not served over long ranges — showing OHLCV candle-based approximation.
              </span>
            </div>
          )}

          {/* Interactive Candlestick Chart Canvas */}
          <div ref={chartContainerRef}>
            <IndicatorDetailChartCanvas
              symbol={symbol}
              timeframe={timeframe}
              candles={candles}
              chartData={chartData}
              loading={loadingCandles}
              errorMsg={candleError}
              onRetry={() => setReloadNonce((n) => n + 1)}
              showSignals={showSignals}
              markerOutcomes={markerOutcomes}
              focusCandleIndex={focusCandleIndex}
              focusNonce={focusNonce}
            />
          </div>
        </div>
      </div>

      {/* 2. 3-Card Bento Summary Bar (LIVE SIGNAL | WIN RATE + Mini Ring | VOTE WEIGHT) */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className={`rounded-xl px-3 py-2.5 border backdrop-blur-md ${liveSignalCardStyle}`}>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            LIVE SIGNAL:
          </div>
          <div className="text-sm sm:text-base font-extrabold tracking-tight mt-0.5 whitespace-nowrap">
            {liveSignalLabel}
          </div>
        </div>

        <div
          className={`rounded-xl px-3 py-2.5 border bg-[#101827]/85 backdrop-blur-md flex items-center justify-between gap-2 ${winPalette.border}`}
        >
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 truncate">
              WIN RATE:
            </div>
            <div className={`text-sm sm:text-base font-mono font-extrabold tabular-nums mt-0.5 ${winPalette.text}`}>
              {allPctStr}
            </div>
          </div>
          <MiniBentoRing winPct={stats.allTimeWinPct} />
        </div>

        <div className="rounded-xl px-3 py-2.5 border border-white/[0.1] bg-[#101827]/85 backdrop-blur-md">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 truncate">
            VOTE WEIGHT:
          </div>
          <div className="text-sm sm:text-base font-mono font-extrabold text-white tabular-nums mt-0.5">
            {draftWeight}x
          </div>
        </div>
      </div>

      {/* 3. Segmented Control Tabs (Logic & Live Signal | Tune & Weight | Backtest & History) */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0D1320] border border-white/[0.08]">
        {(
          [
            { id: 'logic', label: 'Logic & Live Signal' },
            { id: 'tune', label: 'Tune & Weight' },
            { id: 'backtest', label: 'Backtest & History' },
          ] as { id: DetailSubTab; label: string }[]
        ).map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap truncate cursor-pointer ${
                active
                  ? 'bg-[#263248] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 4. Active Tab Content */}
      {activeSubTab === 'tune' && (
        <div className="space-y-3">
          <div className="rounded-2xl bg-[#101827]/85 backdrop-blur-md border border-white/[0.08] p-4 sm:p-5 space-y-5">
            {/* Parameter Tuning Section */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-white tracking-tight">Parameter Tuning</h3>

              {spec.params.map((p) => {
                const val = draftParams[p.key] ?? p.defaultValue;
                const pct =
                  p.max > p.min ? Math.max(0, Math.min(100, ((val - p.min) / (p.max - p.min)) * 100)) : 50;
                return (
                  <div key={p.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`tune_${indicator.id}_${p.key}`}
                        className="text-xs text-slate-300 font-medium"
                      >
                        {p.label}
                      </label>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 space-y-1">
                        <input
                          type="range"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          value={val}
                          onChange={(e) => {
                            const nextVal = parseFloat(e.target.value);
                            if (!Number.isFinite(nextVal)) return;
                            setDraftParams((prev) => ({ ...prev, [p.key]: nextVal }));
                          }}
                          style={{
                            background: `linear-gradient(to right, #10B981 0%, #10B981 ${pct}%, #1E293B ${pct}%, #1E293B 100%)`,
                          }}
                          className="w-full terminal-slider"
                        />
                        <div className="flex justify-between px-0.5 text-[7px] text-slate-700 select-none">
                          {Array.from({ length: 13 }).map((_, idx) => (
                            <span key={idx}>|</span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center rounded-lg bg-[#0A0F1A] border border-white/[0.1] px-2.5 py-1.5 shrink-0 min-w-[64px] justify-center">
                        <input
                          id={`tune_${indicator.id}_${p.key}`}
                          type="number"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          value={val}
                          onChange={(e) => {
                            const nextVal = parseFloat(e.target.value);
                            if (!Number.isFinite(nextVal)) return;
                            const clamped = Math.max(p.min, Math.min(p.max, nextVal));
                            setDraftParams((prev) => ({ ...prev, [p.key]: clamped }));
                          }}
                          className="w-11 bg-transparent text-center text-xs font-mono font-bold text-white tabular-nums focus:outline-none"
                        />
                        {p.unit && (
                          <span className="text-[11px] font-mono text-slate-400">{p.unit}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Vote Influence Weight (1x to 5x) */}
            <div className="pt-4 border-t border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-white tracking-tight">
                  Vote Influence Weight
                </h3>
                <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                  {draftWeight}x
                </span>
              </div>

              <div className="space-y-1.5">
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  value={draftWeight}
                  onChange={(e) => setDraftWeight(Math.max(1, Math.min(5, Number(e.target.value))))}
                  style={{
                    background: `linear-gradient(to right, #10B981 0%, #10B981 ${
                      ((draftWeight - 1) / 4) * 100
                    }%, #1E293B ${((draftWeight - 1) / 4) * 100}%, #1E293B 100%)`,
                  }}
                  className="w-full terminal-slider"
                />
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums pt-0.5">
                  {[1, 2, 3, 4, 5].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setDraftWeight(w)}
                      className={`cursor-pointer transition-colors ${
                        draftWeight === w ? 'text-white font-bold' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {w}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Save & Apply + Reset Action Row */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={handleSaveAndApply}
                className="py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-slate-950 text-xs sm:text-sm font-extrabold transition-all shadow-[0_0_20px_rgba(16,185,129,0.28)] cursor-pointer"
              >
                Save &amp; Apply
              </button>
              <button
                type="button"
                onClick={handleResetDefaults}
                className="py-2.5 px-4 rounded-xl bg-[#161F31] hover:bg-[#1E2A40] border border-white/[0.1] text-slate-200 text-xs sm:text-sm font-bold transition-all cursor-pointer"
              >
                Reset
              </button>
            </div>

            {saveToast && (
              <div className="flex items-center justify-center gap-1.5 text-xs font-mono text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                <span>{saveToast}</span>
              </div>
            )}
          </div>

          {/* Bottom Quick 100-Candle Backtest Bar (matching right screen footer strip) */}
          <div className="rounded-2xl bg-[#101827]/85 backdrop-blur-md border border-white/[0.08] p-3.5 space-y-2">
            <button
              type="button"
              onClick={handleRunBacktest}
              disabled={candles.length < 15}
              className="w-full py-2.5 px-4 rounded-xl bg-[#182235] hover:bg-[#202D45] border border-white/[0.1] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              Run {historyRange} Range Backtest ({candles.length.toLocaleString()} Bars)
            </button>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                Win Rate:{' '}
                <strong className="text-emerald-400">
                  {previewBacktest && previewBacktest.totalTrades > 0
                    ? `${previewBacktest.winRatePct.toFixed(1)}%`
                    : '--'}
                </strong>
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Net PnL:{' '}
                <strong
                  className={
                    previewBacktest && previewBacktest.netPnlPct >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {previewBacktest
                    ? `${previewBacktest.netPnlPct >= 0 ? '+' : ''}${previewBacktest.netPnlPct.toFixed(1)}%`
                    : '--'}
                </strong>
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Max Drawdown:{' '}
                <strong className="text-rose-400">
                  {previewBacktest ? `-${previewBacktest.maxDrawdownPct.toFixed(1)}%` : '--'}
                </strong>
              </span>
            </div>
          </div>

          {/* Quick Jump to Indicator Performance & History Calendar */}
          <button
            type="button"
            onClick={() => setActiveSubTab('backtest')}
            className="w-full rounded-2xl bg-[#101827]/85 hover:bg-[#152034] border border-white/[0.08] hover:border-emerald-500/35 px-4 py-3 flex items-center justify-between gap-2 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            <span>Indicator Performance &amp; Calendar History</span>
            <span className="text-emerald-400 font-mono">Open →</span>
          </button>
        </div>
      )}

      {activeSubTab === 'logic' && (
        <div className="rounded-2xl bg-[#101827]/85 backdrop-blur-md border border-white/[0.08] p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">How {indTitle} Works</h3>
              <span className="text-[11px] font-mono text-slate-400">{spec.visualLabel}</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{spec.summary}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.07]">
            <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-500/30 p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-emerald-400">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>LONG Trigger Rule</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{spec.longRule}</p>
            </div>

            <div className="rounded-xl bg-rose-500/[0.07] border border-rose-500/30 p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-mono font-bold text-rose-400">
                <TrendingDown className="w-3.5 h-3.5" />
                <span>SHORT Trigger Rule</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{spec.shortRule}</p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0A0F1A] border border-white/[0.07] p-3.5 space-y-1 font-mono">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">
                Live Value ({formatPairDisplay(symbol)} · {timeframe.toUpperCase()})
              </span>
              <span
                className={`font-bold ${
                  chartData.currentVote === 'BULLISH'
                    ? 'text-emerald-400'
                    : chartData.currentVote === 'BEARISH'
                    ? 'text-rose-400'
                    : chartData.currentVote === 'BLOCKED'
                    ? 'text-amber-400'
                    : 'text-slate-400'
                }`}
              >
                {liveSignalLabel}
              </span>
            </div>
            <div className="text-xs sm:text-sm font-bold text-white tabular-nums">
              {chartData.currentReading}
            </div>
            <p className="text-[11px] font-sans text-slate-400">{chartData.currentDetail}</p>
          </div>
        </div>
      )}

      {activeSubTab === 'backtest' && (
        <div className="space-y-3.5">
          {/* Range-Matched Backtest Runner & Full Interactive Trade History */}
          <div className="rounded-2xl bg-[#101827]/85 backdrop-blur-md border border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-white">
                  {historyRange} Range Backtest ({candles.length.toLocaleString()} Bars)
                </h3>
                <p className="text-xs text-slate-400">
                  Simulates {indTitle} signals across {formatPairDisplay(symbol)} ({timeframe.toUpperCase()}). Tap any trade row to jump the chart to that candle.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunBacktest}
                disabled={candles.length < 15}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Refresh Backtest</span>
              </button>
            </div>

            {previewBacktest && (
              <div className="space-y-3 pt-3 border-t border-white/[0.07]">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono tabular-nums">
                  <div className="p-3 rounded-xl bg-[#0A0F1A] border border-white/[0.07]">
                    <div className="text-[10px] text-slate-400">TOTAL SIGNALS</div>
                    <div className="text-base font-extrabold text-white mt-0.5">
                      {previewBacktest.totalTrades}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {previewBacktest.wins}W / {previewBacktest.losses}L
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0A0F1A] border border-white/[0.07]">
                    <div className="text-[10px] text-slate-400">WIN RATE</div>
                    <div className="text-base font-extrabold text-emerald-400 mt-0.5">
                      {previewBacktest.totalTrades > 0
                        ? `${previewBacktest.winRatePct.toFixed(1)}%`
                        : '--'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {previewBacktest.wins} Wins / {previewBacktest.losses} Losses
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0A0F1A] border border-white/[0.07]">
                    <div className="text-[10px] text-slate-400">NET PNL</div>
                    <div
                      className={`text-base font-extrabold mt-0.5 ${
                        previewBacktest.netPnlPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {previewBacktest.netPnlPct >= 0 ? '+' : ''}
                      {previewBacktest.netPnlPct.toFixed(2)}%
                    </div>
                    <div className="text-[10px] text-slate-500">Net of 0.08% fees</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0A0F1A] border border-white/[0.07]">
                    <div className="text-[10px] text-slate-400">PROFIT FACTOR</div>
                    <div className="text-base font-extrabold text-amber-400 mt-0.5">
                      {previewBacktest.profitFactor.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-500">1.8R Target / 1.35 ATR</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0A0F1A] border border-white/[0.07]">
                    <div className="text-[10px] text-slate-400">MAX DRAWDOWN</div>
                    <div className="text-base font-extrabold text-rose-400 mt-0.5">
                      -{previewBacktest.maxDrawdownPct.toFixed(2)}%
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {previewBacktest.candlesTested.toLocaleString()} bars
                    </div>
                  </div>
                </div>

                {previewBacktest.trades.length > 0 ? (
                  <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-white/[0.06] bg-[#0A0F1A]/70">
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#0D1320] text-slate-500 border-b border-white/[0.07] z-10">
                        <tr>
                          <th className="py-2 pl-3 pr-2 font-semibold">Timestamp</th>
                          <th className="py-2 px-2 font-semibold">Direction</th>
                          <th className="py-2 px-2 font-semibold">Entry</th>
                          <th className="py-2 px-2 font-semibold">Outcome</th>
                          <th className="py-2 pl-2 pr-3 text-right font-semibold">Return</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {previewBacktest.trades.map((t, idx) => {
                          const isWin = t.pnlPct > 0;
                          const isFocused = focusCandleIndex === t.entryIndex;
                          const dt = new Date(t.entryTime);
                          const tsLabel = dt.toLocaleString('en-GB', {
                            month: 'short',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          });
                          return (
                            <tr
                              key={`${t.entryIndex}_${idx}`}
                              onClick={() => handleJumpToTradeCandle(t.entryIndex)}
                              className={`cursor-pointer transition-colors ${
                                isFocused
                                  ? 'bg-amber-500/15 text-white'
                                  : 'text-slate-300 hover:bg-white/[0.05]'
                              }`}
                              title="Tap to jump chart to this signal candle"
                            >
                              <td className="py-2 pl-3 pr-2 text-slate-400 whitespace-nowrap">
                                {tsLabel}
                              </td>
                              <td
                                className={`py-2 px-2 font-bold whitespace-nowrap ${
                                  t.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {t.direction === 'LONG' ? '▲ BUY' : '▼ SELL'}
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                ${formatSignalPrice(t.entryPrice)}
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                    isWin
                                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                      : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                                  }`}
                                >
                                  {isWin ? 'WIN ✓' : 'LOSS ×'}
                                </span>
                              </td>
                              <td
                                className={`py-2 pl-2 pr-3 text-right font-bold whitespace-nowrap ${
                                  isWin ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {t.pnlPct >= 0 ? '+' : ''}
                                {t.pnlPct.toFixed(2)}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[#0A0F1A] border border-white/[0.06] text-xs text-slate-400 text-center">
                    No signals triggered in the selected {historyRange} range. Try a larger range or adjust parameters.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Indicator Performance & History Dashboard (Matches Main History/Analytics Calendar View) */}
          <IndicatorHistoryDashboard
            indicator={indicator}
            signals={signals}
            enabledMap={enabledMap}
            livePrices={livePrices}
            discoveredPairs={discoveredPairs}
            onSelectSignal={onSelectSignal}
          />
        </div>
      )}
    </section>
  );
};
