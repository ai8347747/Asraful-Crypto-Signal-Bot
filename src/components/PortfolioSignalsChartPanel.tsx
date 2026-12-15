import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  PieChart,
  Radio,
  RefreshCw,
  Clock,
  ArrowUpRight,
  Target,
  BarChart2,
  X,
} from 'lucide-react';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import { getCanonicalBstDayBounds } from '../services/globalPortfolioSync';

export type PortfolioFilterMode = 'all' | 'today_all' | 'today_gainers_10' | 'today_loss';

export interface PortfolioSignalsChartPanelProps {
  signals: CentralSignalRecord[];
  discoveredPairs: DiscoveredPair[];
  livePrices?: Record<string, number>;
  activeFilter?: PortfolioFilterMode;
  onFilterChange?: (filter: PortfolioFilterMode) => void;
  onSelectSignalDetail: (sig: CentralSignalRecord) => void;
  onOpenSignalsTab: () => void;
  onOpenAnalyticsTab: () => void;
  getRelativeTime: (ts: number) => string;
}

interface MiniCandlePoint {
  timeLabel: string;
  price: number;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export const PortfolioSignalsChartPanel: React.FC<PortfolioSignalsChartPanelProps> = ({
  signals,
  discoveredPairs,
  livePrices = {},
  activeFilter,
  onFilterChange,
  onSelectSignalDetail,
  onOpenSignalsTab,
  onOpenAnalyticsTab,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [wsPrices, setWsPrices] = useState<Record<string, number>>({});
  const [extremesMap, setExtremesMap] = useState<Record<string, { high: number; low: number }>>({});
  const [chartSignalId, setChartSignalId] = useState<string | null>(null);
  const [chartSeries, setChartSeries] = useState<MiniCandlePoint[]>([]);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [localFilter, setLocalFilter] = useState<PortfolioFilterMode>('all');
  const currentFilter = activeFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const wsRef = useRef<WebSocket | null>(null);

  // Live 1-second timer for Period: Xh Ym Zs counters
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Build unique symbol list from generated signals
  const signalSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const s of signals) {
      if (s.symbol) set.add(s.symbol.toUpperCase());
    }
    return Array.from(set);
  }, [signals]);

  // Seed / update prices from discoveredPairs whenever scanner refreshes
  const discoveredPriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of discoveredPairs) {
      const liveMark =
        p.markPrice || p.prices?.binance || p.prices?.bybit || p.prices?.okx || p.prices?.bitget || 0;
      if (Number.isFinite(liveMark) && liveMark > 0) {
        map[p.symbol.toUpperCase()] = liveMark;
      }
    }
    return map;
  }, [discoveredPairs]);

  // Real-time Binance Futures WebSocket live price feed for tracked signals
  useEffect(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close error
      }
      wsRef.current = null;
    }

    if (signalSymbols.length === 0) {
      setWsConnected(false);
      return;
    }

    const streams = signalSymbols
      .slice(0, 40)
      .map((sym) => `${sym.toLowerCase()}@miniTicker`)
      .join('/');

    let active = true;
    try {
      const ws = new WebSocket(`wss://fstream.binance.com/stream?streams=${streams}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (active) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const payload = JSON.parse(event.data);
          const d = payload?.data;
          const sym = typeof d?.s === 'string' ? d.s.toUpperCase() : null;
          const closePrice = Number(d?.c);
          if (sym && Number.isFinite(closePrice) && closePrice > 0) {
            setWsPrices((prev) => (prev[sym] === closePrice ? prev : { ...prev, [sym]: closePrice }));
            setExtremesMap((prev) => {
              const cur = prev[sym];
              if (!cur) return { ...prev, [sym]: { high: closePrice, low: closePrice } };
              const nextHigh = Math.max(cur.high, closePrice);
              const nextLow = Math.min(cur.low, closePrice);
              if (nextHigh === cur.high && nextLow === cur.low) return prev;
              return { ...prev, [sym]: { high: nextHigh, low: nextLow } };
            });
          }
        } catch {
          // ignore malformed tick
        }
      };

      ws.onerror = () => {
        if (active) setWsConnected(false);
      };

      ws.onclose = () => {
        if (active) setWsConnected(false);
      };
    } catch {
      setWsConnected(false);
    }

    return () => {
      active = false;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [signalSymbols.join(',')]);

  // Manual Reset / Sync handler — fetches exact live ticker prices via /api/market/ticker for all signals
  const handleSyncPrices = useCallback(async () => {
    if (signalSymbols.length === 0) return;
    setIsSyncing(true);
    try {
      const results = await Promise.all(
        signalSymbols.slice(0, 20).map(async (sym) => {
          try {
            const res = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(sym)}`);
            if (!res.ok) return null;
            const json = await res.json();
            const price = Number(json?.price || json?.markPrice || json?.lastPrice);
            return Number.isFinite(price) && price > 0 ? { sym, price } : null;
          } catch {
            return null;
          }
        })
      );
      const updated: Record<string, number> = {};
      for (const item of results) {
        if (item) updated[item.sym] = item.price;
      }
      if (Object.keys(updated).length > 0) {
        setWsPrices((prev) => ({ ...prev, ...updated }));
        setExtremesMap((prev) => {
          const next = { ...prev };
          for (const [sym, price] of Object.entries(updated)) {
            const cur = next[sym];
            next[sym] = cur
              ? { high: Math.max(cur.high, price), low: Math.min(cur.low, price) }
              : { high: price, low: price };
          }
          return next;
        });
      }
    } finally {
      setIsSyncing(false);
    }
  }, [signalSymbols]);

  // Classify today's signals using canonical BST (UTC+6) day boundary so Web Preview & Android APK match 100%
  const filterStats = useMemo(() => {
    const { dayStartMs: todayStart } = getCanonicalBstDayBounds();
    const todaySignals: CentralSignalRecord[] = [];
    const todayGainers10: CentralSignalRecord[] = [];
    const todayLoss: CentralSignalRecord[] = [];

    for (const sig of signals) {
      if ((sig.createdAt || 0) < todayStart) continue;
      todaySignals.push(sig);
      const sym = sig.symbol.toUpperCase();
      const entry = sig.entryPrice || sig.entry || 1;
      const livePrice =
        wsPrices[sym] ||
        livePrices[sym] ||
        discoveredPriceMap[sym] ||
        sig.livePriceAtSignal ||
        entry;
      const isLong = sig.direction === 'LONG';
      const leverage = sig.recommendedLeverage || 10;
      const trackedExtreme = extremesMap[sym];
      const highSinceSignal = Math.max(entry, sig.livePriceAtSignal || entry, livePrice, trackedExtreme?.high || livePrice);
      const lowSinceSignal = Math.min(entry, sig.livePriceAtSignal || entry, livePrice, trackedExtreme?.low || livePrice);
      const spotDeltaRatio = entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
      const roiPct = spotDeltaRatio * leverage * 100;
      const anyTpHit = sig.signalStatus === 'TP HIT' || (sig.tpTargets || []).some((t) => Boolean(t.hit));
      const slHit =
        sig.signalStatus === 'SL HIT' ||
        (!anyTpHit && !sig.slTrailedToBreakeven && (isLong ? lowSinceSignal <= sig.stopLoss : highSinceSignal >= sig.stopLoss));

      if (roiPct >= 10 || anyTpHit) {
        todayGainers10.push(sig);
      } else if (!anyTpHit && !sig.slTrailedToBreakeven && (roiPct < 0 || slHit)) {
        todayLoss.push(sig);
      }
    }

    return { todaySignals, todayGainers10, todayLoss };
  }, [signals, wsPrices, livePrices, discoveredPriceMap, extremesMap]);

  const filteredSignals = useMemo(() => {
    if (currentFilter === 'today_all') return filterStats.todaySignals;
    if (currentFilter === 'today_gainers_10') return filterStats.todayGainers10;
    if (currentFilter === 'today_loss') return filterStats.todayLoss;
    return signals;
  }, [currentFilter, signals, filterStats]);

  // Fetch live klines when a user opens the inline EP/TP/SL chart for a specific signal
  const chartSignal = useMemo(
    () => signals.find((s) => s.id === chartSignalId) || null,
    [signals, chartSignalId]
  );

  useEffect(() => {
    if (!chartSignal) {
      setChartSeries([]);
      return;
    }
    let cancelled = false;
    setChartLoading(true);
    (async () => {
      try {
        const tf = chartSignal.timeframe || '15m';
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(chartSignal.symbol)}&interval=${encodeURIComponent(tf)}&limit=40`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const raw: any[] = Array.isArray(json?.candles) ? json.candles : [];
        if (!cancelled && raw.length > 0) {
          setChartSeries(
            raw.map((c) => {
              const d = new Date(c.time);
              return {
                timeLabel: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
                price: Number(c.close),
              };
            })
          );
        }
      } catch {
        if (!cancelled) {
          const sym = chartSignal.symbol.toUpperCase();
          const live = wsPrices[sym] || livePrices[sym] || discoveredPriceMap[sym] || chartSignal.entryPrice;
          setChartSeries([
            { timeLabel: 'Entry', price: chartSignal.entryPrice },
            { timeLabel: 'Live', price: live },
          ]);
        }
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chartSignal?.id, chartSignal?.symbol, chartSignal?.timeframe]);

  return (
    <section className="space-y-5 pb-10">
      {/* 1. Top Header — Real-Time Portfolio + LIVE WS Pill */}
      <div className="flex items-start justify-between gap-3 pt-1">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5">
            <PieChart className="w-7 h-7 text-emerald-400 shrink-0 stroke-[2.2]" />
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight truncate">
              Real-Time Portfolio
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-400">
            Live Signal Monitor • Binance WS &amp; Exact ROI Math
          </p>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border font-mono text-xs font-extrabold tracking-wider shrink-0 ${
            wsConnected || discoveredPairs.length > 0
              ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-400'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              wsConnected || discoveredPairs.length > 0
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                : 'bg-slate-500'
            }`}
          />
          <span>{wsConnected ? 'LIVE WS' : 'LIVE FEED'}</span>
        </div>
      </div>

      {/* 2. Sub-Header — Live Trade Monitor (N) + Reset / Sync */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2 min-w-0">
          <Radio className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="text-sm sm:text-base font-extrabold text-white tracking-tight truncate">
            Live Trade Monitor ({filteredSignals.length})
          </h3>
        </div>

        <button
          type="button"
          onClick={handleSyncPrices}
          disabled={isSyncing || signals.length === 0}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-mono text-slate-300 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-emerald-400' : ''}`} />
          <span>Reset / Sync</span>
        </button>
      </div>

      {/* Filter Pills for Quick Navigation from Home Summary Cards */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'all'
              ? 'bg-sky-500/20 text-sky-300 border-sky-400/50'
              : 'bg-[#0B111E] text-slate-400 hover:text-white border-slate-800'
          }`}
        >
          All Signals ({signals.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_all'
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
              : 'bg-[#0B111E] text-slate-400 hover:text-white border-slate-800'
          }`}
        >
          Today's Coins ({filterStats.todaySignals.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_gainers_10')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_gainers_10'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
              : 'bg-[#0B111E] text-emerald-400/80 hover:text-emerald-300 border-slate-800'
          }`}
        >
          10%+ ROI Today ({filterStats.todayGainers10.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_loss')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_loss'
              ? 'bg-rose-500/20 text-rose-300 border-rose-400/50'
              : 'bg-[#0B111E] text-rose-400/80 hover:text-rose-300 border-slate-800'
          }`}
        >
          Loss Coins Today ({filterStats.todayLoss.length})
        </button>
      </div>

      {/* 3. Empty State if no signals generated yet or filter empty */}
      {signals.length === 0 ? (
        <div className="rounded-[24px] bg-[#0B111E] border border-slate-800/90 p-8 text-center space-y-3">
          <Target className="w-8 h-8 text-emerald-400 mx-auto" />
          <h3 className="text-base font-extrabold text-white">No Live Trades Monitored Yet</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Generated signals from Analytics (≥66% High-Prob / ≥75% Sniper) or the 24/7 scanner automatically stream here with real-time Binance WS prices, exact ROI math, TP1–TP8, and Breakeven Stop Loss alerts.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={onOpenAnalyticsTab}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              Open Analytics (≥66%)
            </button>
            <button
              type="button"
              onClick={onOpenSignalsTab}
              className="px-4 py-2 rounded-xl bg-[#111A2E] hover:bg-[#192540] border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            >
              Open Signals Tab
            </button>
          </div>
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="rounded-[24px] bg-[#0B111E] border border-slate-800/90 p-8 text-center space-y-3">
          <Target className="w-8 h-8 text-cyan-400 mx-auto" />
          <h3 className="text-base font-extrabold text-white">
            {currentFilter === 'today_gainers_10'
              ? 'No Coins Reached 10%+ ROI Today'
              : currentFilter === 'today_loss'
              ? 'No Loss Coins Today'
              : 'No Coins Added Today'}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Switch filter to view all tracked live portfolio signals.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
            >
              Show All Signals ({signals.length})
            </button>
          </div>
        </div>
      ) : (
        /* 4. Real-Time Portfolio Trade Monitor Cards Grid */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {filteredSignals.map((sig) => {
            const sym = sig.symbol.toUpperCase();
            const pairLabel = sym.replace(/USDT$/, '/USDT');
            const isLong = sig.direction === 'LONG';
            const leverage = sig.recommendedLeverage || 10;
            const entry = sig.entryPrice;
            const stopLoss = sig.stopLoss;
            const livePrice =
              wsPrices[sym] ||
              livePrices[sym] ||
              discoveredPriceMap[sym] ||
              sig.livePriceAtSignal ||
              entry;

            const trackedExtreme = extremesMap[sym];
            const highSinceSignal = Math.max(
              entry,
              sig.livePriceAtSignal || entry,
              livePrice,
              trackedExtreme?.high || livePrice
            );
            const lowSinceSignal = Math.min(
              entry,
              sig.livePriceAtSignal || entry,
              livePrice,
              trackedExtreme?.low || livePrice
            );

            // Exact ROI & PnL Math
            const spotDeltaRatio =
              entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
            const roiPct = spotDeltaRatio * leverage * 100;
            const marginUsd =
              sig.sizing?.margin && sig.sizing.margin > 0 ? sig.sizing.margin : 50;
            const positionSizeUsd = marginUsd * leverage;
            const pnlUsd = (marginUsd * roiPct) / 100;

            // Evaluate TP1-TP8 and SL Hit States
            const tpList = (sig.tpTargets || []).slice(0, 8).map((tp, idx) => {
              const targetRoiPct =
                entry > 0 ? (Math.abs(tp.price - entry) / entry) * leverage * 100 : 0;
              const hit =
                Boolean(tp.hit) ||
                (sig.signalStatus === 'TP HIT' && idx === 0) ||
                (sig.signalStatus !== 'SL HIT' &&
                  (isLong ? highSinceSignal >= tp.price : lowSinceSignal <= tp.price));
              return {
                level: tp.level || idx + 1,
                price: tp.price,
                roiPct: targetRoiPct,
                hit,
              };
            });

            const slRoiPct =
              entry > 0 ? -Math.abs(((stopLoss - entry) / entry) * leverage * 100) : 0;
            const highestTpHit = tpList.filter((t) => t.hit).reduce((max, t) => Math.max(max, t.level), 0);
            const slHit =
              sig.signalStatus === 'SL HIT' ||
              (sig.signalStatus !== 'TP HIT' &&
                !sig.slTrailedToBreakeven &&
                highestTpHit === 0 &&
                (isLong ? lowSinceSignal <= stopLoss : highSinceSignal >= stopLoss));

            const entryZoneStart = sig.entryStart || entry * 0.997;
            const entryZoneEnd = sig.entryEnd || entry * 1.003;
            const entryHit =
              sig.signalStatus === 'ACTIVE' &&
              (isLong
                ? lowSinceSignal <= Math.max(entry, entryZoneEnd) && highSinceSignal >= Math.min(entry, entryZoneStart)
                : highSinceSignal >= Math.min(entry, entryZoneStart) && lowSinceSignal <= Math.max(entry, entryZoneEnd));

            const statusLabel = slHit
              ? 'SL HIT'
              : highestTpHit > 0
              ? `TP${highestTpHit} HIT`
              : entryHit
              ? '✅ ENTRY HIT'
              : 'MONITORING';

            const statusBadgeClass = slHit
              ? 'bg-rose-950/70 border-rose-500/50 text-rose-400'
              : highestTpHit > 0
              ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-400'
              : entryHit
              ? 'bg-emerald-950/60 border-emerald-400/60 text-emerald-300 font-extrabold animate-pulse'
              : 'bg-blue-950/60 border-blue-500/50 text-sky-400';

            const periodStr = formatDuration(nowMs - (sig.createdAt || nowMs));
            const isChartOpen = chartSignalId === sig.id;
            const isPositive = roiPct >= 0;

            return (
              <article
                key={sig.id}
                className="rounded-[24px] bg-[#0B111E] border border-slate-800/90 p-4 sm:p-5 space-y-3.5 shadow-xl"
              >
                {/* Card Header: Pair + Direction/Leverage + TF + Status Pill */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <h4 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                      {pairLabel}
                    </h4>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-mono font-extrabold tracking-wide uppercase ${
                        isLong
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-400'
                          : 'bg-rose-500/15 border-rose-500/45 text-rose-400'
                      }`}
                    >
                      {sig.direction} • Leverage: {leverage}x
                    </span>
                    <span className="text-xs font-mono text-slate-400 uppercase">
                      {(sig.timeframe || '15m').toUpperCase()}
                    </span>
                    {sig.signalTier && (
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                          sig.signalTier === 'SNIPER'
                            ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                            : 'bg-cyan-500/15 border-cyan-500/45 text-cyan-300'
                        }`}
                      >
                        {sig.signalTier === 'SNIPER' ? '⚡ SNIPER' : '🎯 HIGH-PROB'}
                      </span>
                    )}
                  </div>

                  <span
                    className={`px-3.5 py-1 rounded-full border text-[11px] font-mono font-extrabold tracking-wider uppercase shrink-0 ${statusBadgeClass}`}
                  >
                    {statusLabel}
                  </span>
                </div>

                {/* Feed Source + Live Ticking Period Pill */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-mono text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                    <span>Asraful Bot Live Feed</span>
                  </div>

                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#101C33] border border-blue-500/35 text-sky-300 text-xs font-mono font-semibold tabular-nums">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>Period: {periodStr}</span>
                  </div>
                </div>

                {/* Inner Live Price & Exact ROI / PnL Panel */}
                <div className="rounded-2xl bg-[#070B14] border border-slate-800/90 p-4 space-y-3">
                  {/* Top Row: LIVE PRICE (BINANCE) + Entry / High Since Signal */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                      <span className="text-[11px] font-mono font-extrabold text-rose-400 tracking-wider uppercase">
                        Live Price (Binance)
                      </span>
                    </div>

                    <div className="text-right text-[11px] sm:text-xs font-mono text-slate-400 tabular-nums space-y-0.5">
                      <div>
                        Entry: <span className="text-slate-200">${formatSignalPrice(entry)}</span>
                      </div>
                      <div>
                        {isLong ? 'High' : 'Low'} Since Signal:{' '}
                        <span className="text-slate-200">
                          ${formatSignalPrice(isLong ? highSinceSignal : lowSinceSignal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Middle Row: Big Live Price + Big ROI% / PnL$ */}
                  <div className="flex items-end justify-between gap-3">
                    <div className="text-2xl sm:text-3xl font-extrabold font-mono text-white tabular-nums tracking-tight">
                      ${formatSignalPrice(livePrice)}
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <div
                        className={`text-xl sm:text-2xl font-extrabold leading-tight ${
                          isPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isPositive ? '+' : ''}
                        {roiPct.toFixed(2)}% ROI
                      </div>
                      <div
                        className={`text-sm sm:text-base font-bold ${
                          isPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnlUsd >= 0 ? '+' : '-'}${Math.abs(pnlUsd).toFixed(2)} PnL
                      </div>
                    </div>
                  </div>

                  {/* Bottom Formula + Margin Bar */}
                  <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="truncate">
                      ROI = (({formatSignalPrice(isLong ? livePrice : entry)} -{' '}
                      {formatSignalPrice(isLong ? entry : livePrice)}) / {formatSignalPrice(entry)}) × {leverage}x
                    </span>
                    <span className="text-slate-200 font-bold shrink-0">
                      Margin: ${marginUsd.toFixed(0)}
                    </span>
                  </div>

                  {/* Quick Signal Summary Strip: Leverage, Entry, TP1 (+10% ROI), Structural SL */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/60 text-[10px] font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block">Leverage</span>
                      <span className="text-amber-300 font-bold">Leverage: {leverage}x</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Entry</span>
                      <span className="text-white font-bold">${formatSignalPrice(entry)}</span>
                    </div>
                    <div>
                      <span className="text-emerald-300 block">TP1 (+10% ROI)</span>
                      <span className="text-emerald-400 font-bold">${formatSignalPrice(tpList[0]?.price ?? entry)}</span>
                    </div>
                    <div>
                      <span className="text-rose-300 block truncate">{sig.slTrailedToBreakeven ? 'SL (BE ✓)' : (sig.slBasisLabel || 'Structural SL')}</span>
                      <span className={sig.slTrailedToBreakeven ? 'text-sky-300 font-bold' : 'text-rose-400 font-bold'}>
                        ${formatSignalPrice(stopLoss)} ({sig.slTrailedToBreakeven ? '0.0%' : `${slRoiPct.toFixed(1)}%`})
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3x3 Take Profit (TP1-TP8) + Stop Loss Grid */}
                <div className="rounded-2xl bg-[#070B14] border border-slate-800/80 p-3 grid grid-cols-3 gap-2 font-mono tabular-nums">
                  {tpList.map((tp) => (
                    <div
                      key={`${sig.id}_tp_${tp.level}`}
                      className={`rounded-xl border px-2 py-2 text-center space-y-0.5 transition-colors ${
                        tp.hit
                          ? 'bg-emerald-950/35 border-emerald-500/60'
                          : 'bg-[#0D1322] border-slate-800/90'
                      }`}
                    >
                      <div className="text-[10px] text-slate-400 font-semibold">
                        {tp.level === 1 ? 'TP1 (10%)' : `TP${tp.level}`}
                        {tp.hit ? ' ✓' : ''}
                      </div>
                      <div className="text-xs font-extrabold text-emerald-400 truncate">
                        ${formatSignalPrice(tp.price)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        +{tp.roiPct.toFixed(1)}%
                      </div>
                    </div>
                  ))}

                  {/* 9th Tile: Stop Loss (with automatic Breakeven Trail badge after TP1) */}
                  <div
                    className={`rounded-xl border px-2 py-2 text-center space-y-0.5 ${
                      slHit
                        ? 'bg-rose-950/60 border-rose-500/80'
                        : sig.slTrailedToBreakeven
                        ? 'bg-sky-950/35 border-sky-500/55'
                        : 'bg-rose-950/25 border-rose-500/45'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-semibold ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-300'
                      }`}
                    >
                      {sig.slTrailedToBreakeven
                        ? 'SL (BE ✓)'
                        : `Stop Loss${slHit ? ' ✕' : ''}`}
                    </div>
                    <div
                      className={`text-xs font-extrabold truncate ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-400'
                      }`}
                    >
                      ${formatSignalPrice(stopLoss)}
                    </div>
                    <div
                      className={`text-[10px] ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-400'
                      }`}
                    >
                      {sig.slTrailedToBreakeven ? '0.0% Risk' : `${slRoiPct.toFixed(1)}%`}
                    </div>
                  </div>
                </div>

                {/* Optional Inline EP / TP / SL Price Chart Drawer (toggleable per card) */}
                {isChartOpen && (
                  <div className="rounded-2xl bg-[#070B14] border border-slate-800/90 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>Live EP / TP / SL Price Chart ({pairLabel})</span>
                      <button
                        type="button"
                        onClick={() => setChartSignalId(null)}
                        className="text-slate-400 hover:text-white cursor-pointer p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="h-[220px] w-full">
                      {chartLoading && chartSeries.length === 0 ? (
                        <div className="w-full h-full flex items-center justify-center text-xs font-mono text-slate-500">
                          Loading chart...
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={chartSeries} margin={{ top: 10, right: 56, left: 2, bottom: 4 }}>
                            <defs>
                              <linearGradient id={`grad_${sig.id}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                                <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                              </linearGradient>
                            </defs>
                            <XAxis dataKey="timeLabel" stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                            <YAxis
                              domain={['auto', 'auto']}
                              orientation="right"
                              stroke="#64748b"
                              fontSize={9}
                              tickLine={false}
                              axisLine={false}
                              tickFormatter={(v) => formatSignalPrice(Number(v))}
                              width={54}
                            />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: '#0B111E',
                                border: '1px solid #334155',
                                borderRadius: '10px',
                                fontSize: '11px',
                                fontFamily: 'JetBrains Mono, monospace',
                              }}
                              formatter={(val: any) => [`$${formatSignalPrice(Number(val))}`, 'Price']}
                            />
                            <ReferenceLine y={stopLoss} stroke="#f43f5e" strokeDasharray="4 4" label={{ value: 'SL', fill: '#fb7185', fontSize: 9, position: 'insideTopLeft' }} />
                            <ReferenceLine y={entry} stroke="#38bdf8" strokeWidth={1.8} label={{ value: 'EP', fill: '#38bdf8', fontSize: 9, position: 'insideTopLeft' }} />
                            {tpList.slice(0, 3).map((tp) => (
                              <ReferenceLine
                                key={`line_${tp.level}`}
                                y={tp.price}
                                stroke="#10b981"
                                strokeDasharray="3 3"
                                label={{ value: `TP${tp.level}`, fill: '#34d399', fontSize: 9, position: 'insideTopLeft' }}
                              />
                            ))}
                            <Area type="monotone" dataKey="price" stroke="#10b981" strokeWidth={2} fill={`url(#grad_${sig.id})`} isAnimationActive={false} />
                            <Line type="monotone" dataKey="price" stroke="#e2e8f0" strokeWidth={1.2} dot={false} isAnimationActive={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>
                )}

                {/* Card Footer: Margin • Size + Chart Toggle + View Signal Card ↗ */}
                <div className="pt-1 flex items-center justify-between gap-3">
                  <div className="text-xs font-mono text-slate-400 tabular-nums leading-snug">
                    Margin: ${marginUsd.toFixed(2)} • Size:{' '}
                    <span className="text-slate-300">
                      ${positionSizeUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setChartSignalId(isChartOpen ? null : sig.id)}
                      className={`inline-flex items-center gap-1 text-xs font-bold transition-colors cursor-pointer ${
                        isChartOpen ? 'text-emerald-400' : 'text-slate-400 hover:text-white'
                      }`}
                      title="Toggle EP / TP / SL Price Chart"
                    >
                      <BarChart2 className="w-3.5 h-3.5" />
                      <span>Chart</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectSignalDetail(sig)}
                      className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
                    >
                      <span>View Signal Card</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
