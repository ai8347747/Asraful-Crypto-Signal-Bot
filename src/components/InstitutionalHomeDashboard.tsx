import React, { useState, useEffect, useMemo } from 'react';
import {
  Zap,
  Search,
  Bot,
  BarChart2,
  PieChart,
  BookOpen,
  Activity,
  Send,
  Crown,
  Award,
  Headphones,
  SlidersHorizontal,
  Radio,
  Trophy,
  History,
  Key,
  Percent,
} from 'lucide-react';
import { RealtimeEngineStats } from '../utils/realtimeTickEngine';
import { NewsSentinelSnapshot } from '../services/freeNewsEngine';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import { CentralSignalRecord } from '../utils/signalCenterStore';
import {
  GlobalPortfolioSummaryDoc,
  getCanonicalBstDayBounds,
} from '../services/globalPortfolioSync';
import { getSupabaseBrowserClient } from '../services/supabaseClient';
import {
  computeTodayTradesPortfolioSummary,
  type TradesPortfolioSummaryResult,
} from '../utils/tradesPortfolioSummary';
import { HomeTradingViewTerminal } from './HomeTradingViewTerminal';
import { AsrafulCommandDashboard } from './AsrafulCommandDashboard';

export interface WorkerHeartbeatSummary {
  status: 'ONLINE' | 'DEGRADED';
  wsConnected: boolean;
  lastScanAt: number;
  lastWsTickAt: number;
  scansCompleted: number;
  uptimeSec: number;
  phase10aShadowMode?: boolean;
  shadowSuppressedCount?: number;
  apiErrorCount?: number;
  rateLimitHits?: number;
  lastError?: string | null;
  lastCycleDiagnostics?: {
    pairsFetched?: number;
    pairsEvaluated?: number;
    blockedEntryQuality?: number;
    blockedHtf?: number;
    blockedBtcRegime?: number;
    blockedFunnel?: number;
    blockedPhase10Shadow?: number;
    candidatesQualified?: number;
    signalsSaved?: number;
  } | null;
}

export interface InstitutionalHomeDashboardProps {
  rtStats: RealtimeEngineStats;
  autoScanEnabled: boolean;
  onToggleAutoScan: () => void;
  discoveredPairs: DiscoveredPair[];
  newsSentinel: NewsSentinelSnapshot | null;
  signalCount: number;
  unreadSignalCount?: number;
  winRate: number;
  top20AltBreadthPct: number | null;
  onSelectTab: (tab: string) => void;
  onOpenSidebar: () => void;
  onOpenCornixSettings: () => void;
  onTriggerFullSweep: () => void;
  signals?: CentralSignalRecord[];
  livePrices?: Record<string, number>;
  globalPortfolioSummary?: GlobalPortfolioSummaryDoc | null;
  workerHeartbeat?: WorkerHeartbeatSummary | null;
  firestoreSyncStatus?: 'connecting' | 'synced' | 'error';
  onRetryFirestoreSync?: () => void;
  onOpenPortfolioFilter?: (
    filter: 'all' | 'today_all' | 'today_gainers_10' | 'today_loss' | 'today_be' | 'today_pending'
  ) => void;
  onInspectSymbol?: (symbol: string) => void;
}

interface QuickFeatureTile {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  tileBg: string;
  badge?: string;
  onClick: () => void;
}

const EMPTY_SIGNALS: CentralSignalRecord[] = [];
const EMPTY_LIVE_PRICES: Record<string, number> = {};

export const InstitutionalHomeDashboard: React.FC<InstitutionalHomeDashboardProps> = ({
  rtStats,
  autoScanEnabled,
  onToggleAutoScan,
  discoveredPairs,
  newsSentinel,
  signalCount,
  unreadSignalCount = 0,
  winRate,
  top20AltBreadthPct,
  onSelectTab,
  onOpenSidebar,
  onOpenCornixSettings,
  onTriggerFullSweep,
  signals = EMPTY_SIGNALS,
  livePrices = EMPTY_LIVE_PRICES,
  globalPortfolioSummary = null,
  workerHeartbeat = null,
  firestoreSyncStatus = 'synced',
  onRetryFirestoreSync,
  onOpenPortfolioFilter,
  onInspectSymbol,
}) => {
  // Compute real-time exchange count (Binance, Bybit, Bitget, OKX + KuCoin active futures)
  const liveExchangeCount = useMemo(() => {
    const coreOnline = [
      rtStats.sourcesOnline.binance,
      rtStats.sourcesOnline.bybit,
      rtStats.sourcesOnline.bitget,
      rtStats.sourcesOnline.okx,
    ].filter(Boolean).length;
    const hasKucoinVerified = discoveredPairs.some((p) => p.exchanges?.kucoin);
    return Math.max(1, coreOnline + (hasKucoinVerified ? 1 : 0));
  }, [rtStats.sourcesOnline, discoveredPairs]);

  // Compute live coin count from real discovered pairs & real-time engine
  const totalMonitoredCoins = useMemo(() => {
    return Math.max(
      rtStats.totalMarketPairs || 0,
      discoveredPairs.length || 0,
      rtStats.marketTelemetry.totalTargetCoins || 0
    );
  }, [rtStats.totalMarketPairs, discoveredPairs.length, rtStats.marketTelemetry.totalTargetCoins]);

  // Compute real live market sentiment from discoveredPairs 24h change (or top-20 alt breadth fallback)
  const marketSentiment = useMemo(() => {
    if (discoveredPairs.length > 0) {
      let gainers = 0;
      for (const pair of discoveredPairs) {
        if ((pair.change24hPct ?? 0) >= 0) gainers += 1;
      }
      const total = discoveredPairs.length;
      const bullishPct = Math.round((gainers / total) * 100);
      const isBullish = bullishPct >= 50;
      return {
        label: isBullish ? `Bullish ${bullishPct}%` : `Bearish ${100 - bullishPct}%`,
        isBullish,
        gainers,
        losers: total - gainers,
      };
    }
    if (typeof top20AltBreadthPct === 'number') {
      const isBullish = top20AltBreadthPct >= 50;
      return {
        label: isBullish ? `Bullish ${top20AltBreadthPct}%` : `Bearish ${100 - top20AltBreadthPct}%`,
        isBullish,
        gainers: Math.round((top20AltBreadthPct / 100) * 20),
        losers: 20 - Math.round((top20AltBreadthPct / 100) * 20),
      };
    }
    return {
      label: 'Scanning...',
      isBullish: true,
      gainers: 0,
      losers: 0,
    };
  }, [discoveredPairs, top20AltBreadthPct]);

  // Live Fear & Greed Index
  const fngScore = newsSentinel?.fng?.score;
  const fngLabel = newsSentinel?.fng?.label || 'Loading live index...';
  const fngColorClass =
    typeof fngScore !== 'number'
      ? 'text-slate-300'
      : fngScore >= 55
      ? 'text-emerald-400'
      : fngScore >= 40
      ? 'text-amber-400'
      : 'text-rose-400';

  // Quick Features 12-tile institutional launcher mapped 1:1 to real modules
  const quickFeatures: QuickFeatureTile[] = useMemo(
    () => [
      {
        id: 'signals',
        label: 'Signals',
        icon: Zap,
        tileBg: 'bg-gradient-to-br from-amber-400 to-amber-500 shadow-amber-500/25',
        badge: unreadSignalCount > 0 ? String(unreadSignalCount) : undefined,
        onClick: () => onSelectTab('signal-center'),
      },
      {
        id: 'scanner',
        label: 'Scanner',
        icon: Search,
        tileBg: 'bg-gradient-to-br from-sky-400 to-blue-600 shadow-blue-500/25',
        onClick: () => onSelectTab('scanner'),
      },
      {
        id: 'ai-bot',
        label: 'AI Bot',
        icon: Bot,
        tileBg: 'bg-gradient-to-br from-violet-500 to-purple-600 shadow-purple-500/25',
        onClick: () => onSelectTab('gemini-analyst'),
      },
      {
        id: 'analytics',
        label: 'Analytics',
        icon: BarChart2,
        tileBg: 'bg-gradient-to-br from-emerald-400 to-teal-500 shadow-emerald-500/25',
        onClick: () => onSelectTab('technical-analysis'),
      },
      {
        id: 'portfolio',
        label: 'Portfolio',
        icon: PieChart,
        tileBg: 'bg-gradient-to-br from-pink-500 to-rose-500 shadow-pink-500/25',
        onClick: () => onSelectTab('portfolio-overview'),
      },
      {
        id: 'auto-trading',
        label: 'Auto Trading',
        icon: Bot,
        tileBg: 'bg-gradient-to-br from-cyan-500 to-blue-600 shadow-cyan-500/25',
        onClick: () => onSelectTab('auto-trading'),
      },
      {
        id: 'indicators',
        label: 'Indicators',
        icon: Activity,
        tileBg: 'bg-gradient-to-br from-orange-500 to-amber-600 shadow-orange-500/25',
        onClick: () => onSelectTab('indicators'),
      },
      {
        id: 'telegram',
        label: 'Add API',
        icon: Key,
        tileBg: 'bg-gradient-to-br from-sky-400 via-indigo-500 to-blue-600 shadow-sky-500/25 animate-pulse',
        onClick: () => onSelectTab('telegram-status'),
      },
      {
        id: 'vip-pro',
        label: 'History',
        icon: History,
        tileBg: 'bg-gradient-to-br from-cyan-400 to-blue-600 shadow-cyan-500/25 animate-pulse',
        onClick: () => onSelectTab('history'),
      },
      {
        id: 'rankings',
        label: 'ROI',
        icon: Trophy,
        tileBg: 'bg-gradient-to-br from-amber-400 to-yellow-600 shadow-amber-500/25',
        onClick: () => onSelectTab('rankings'),
      },
      {
        id: 'support',
        label: 'W/R (Win Ratio)',
        icon: Percent,
        tileBg: 'bg-gradient-to-br from-purple-500 via-indigo-600 to-fuchsia-600 shadow-purple-500/25 animate-pulse',
        onClick: () => onSelectTab('system-monitoring'),
      },
      {
        id: 'settings',
        label: 'Settings',
        icon: SlidersHorizontal,
        tileBg: 'bg-gradient-to-br from-slate-600 to-slate-700 shadow-slate-900/40',
        onClick: () => onSelectTab('settings'),
      },
    ],
    [unreadSignalCount, onSelectTab]
  );

  // Build discoveredPairs price lookup map (matches PortfolioSignalsChartPanel)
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

  // Strict source of truth: real rows from public.trades_portfolio deduplicated by signal_id || id.
  // Never re-evaluates or double-counts live WebSocket price ticks.
  const [bstMinuteNowMs, setBstMinuteNowMs] = useState<number>(() => Date.now());
  const [tradesPortfolioSummary, setTradesPortfolioSummary] = useState<TradesPortfolioSummaryResult | null>(null);

  useEffect(() => {
    let active = true;
    let refreshTimer: number | null = null;

    const loadTradesPortfolioSummary = async () => {
      const nowMs = Date.now();
      const { dateKey, dayStartMs } = getCanonicalBstDayBounds(nowMs);

      const client = getSupabaseBrowserClient();
      if (client) {
        try {
          const { data, error } = await client
            .from('trades_portfolio')
            .select('id,signal_id,symbol,hit_10_pct_roi,sl_hit_before_10,final_roi_pct,closed_at_ms,created_at_ms,date_key,updated_at')
            .or(`date_key.eq.${dateKey},created_at_ms.gte.${dayStartMs}`)
            .order('created_at_ms', { ascending: false })
            .limit(5000);
          if (!error && Array.isArray(data) && active) {
            setTradesPortfolioSummary(
              computeTodayTradesPortfolioSummary(data as Record<string, unknown>[], nowMs)
            );
            return;
          }
        } catch {
          // Fall through cleanly to server API proxy
        }
      }

      try {
        const res = await fetch('/api/trades-portfolio/today-summary', { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        if (active && json && json.ok === true && json.source === 'trades_portfolio') {
          const gainers10Count = Math.max(0, Number(json.gainers10Count) || 0);
          const lossCount = Math.max(0, Number(json.lossCount) || 0);
          const beCount = Math.max(0, Number(json.beCount) || 0);
          const pendingCount = Math.max(0, Number(json.pendingCount) || 0);
          setTradesPortfolioSummary({
            dateKey: typeof json.dateKey === 'string' && json.dateKey ? json.dateKey : dateKey,
            totalCoinsToday: Math.max(0, Number(json.totalCoinsToday ?? json.totalCoins) || gainers10Count + lossCount + beCount + pendingCount),
            gainers10Count,
            lossCount,
            pendingCount,
            beCount,
            source: 'trades_portfolio',
            updatedAtMs: Number(json.updatedAtMs) || nowMs,
          });
        }
      } catch {
        // Keep last verified trades_portfolio snapshot (never substitute mock counts)
      }
    };

    void loadTradesPortfolioSummary();
    const timer = window.setInterval(() => {
      setBstMinuteNowMs(Date.now());
      void loadTradesPortfolioSummary();
    }, 15_000);

    const scheduleRealtimeRefresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void loadTradesPortfolioSummary();
      }, 400);
    };

    const client = getSupabaseBrowserClient();
    const channel = client
      ? client
          .channel('home_trades_portfolio_summary')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'trades_portfolio' },
            scheduleRealtimeRefresh
          )
          .subscribe()
      : null;

    return () => {
      active = false;
      window.clearInterval(timer);
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      if (client && channel) {
        void client.removeChannel(channel);
      }
    };
  }, []);

  const todayPortfolioSummary = useMemo(() => {
    const { dateKey: todayDateKey } = getCanonicalBstDayBounds(bstMinuteNowMs);
    if (tradesPortfolioSummary && tradesPortfolioSummary.dateKey === todayDateKey) {
      return tradesPortfolioSummary;
    }
    return {
      dateKey: todayDateKey,
      totalCoinsToday: 0,
      gainers10Count: 0,
      lossCount: 0,
      beCount: 0,
      pendingCount: 0,
      source: 'trades_portfolio' as const,
      updatedAtMs: bstMinuteNowMs,
    };
  }, [tradesPortfolioSummary, bstMinuteNowMs]);

  const handleSummaryCardClick = (
    filter: 'today_all' | 'today_gainers_10' | 'today_loss' | 'today_be' | 'today_pending'
  ) => {
    if (onOpenPortfolioFilter) {
      onOpenPortfolioFilter(filter);
    } else {
      onSelectTab('portfolio-overview');
    }
  };

  return (
    <main className="flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-28 space-y-6">
      <AsrafulCommandDashboard pairs={discoveredPairs} signals={signals} livePrices={livePrices} stats={rtStats} heartbeat={workerHeartbeat} onSelectTab={onSelectTab} onInspectSymbol={onInspectSymbol} />
      {/* TODAY'S PORTFOLIO SUMMARY (Strictly synced to public.trades_portfolio) */}
      <section className="rounded-[22px] bg-gradient-to-br from-[#121B31] via-[#0B1324] to-[#070D1A] border border-cyan-500/30 p-3 sm:p-6 shadow-2xl space-y-4 font-mono">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shrink-0">
              <PieChart className="w-4 h-4 animate-pulse" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-wide">
                Today's Portfolio Summary & Live Coin Performance
              </h2>
              <p className="text-[11px] text-slate-400 font-sans">
                Today only ({todayPortfolioSummary.dateKey} · BST UTC+6 · trades_portfolio) · Tap any card to view in Portfolio
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {workerHeartbeat ? (
              <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    workerHeartbeat.wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                24/7 Server {workerHeartbeat.status}
                {workerHeartbeat.lastScanAt > 0
                  ? ` · Scan ${Math.max(0, Math.round((Date.now() - workerHeartbeat.lastScanAt) / 1000))}s ago`
                  : ''}
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-slate-800/80 text-slate-400 border border-slate-700 text-[10px] font-bold">
                24/7 Server Connecting...
              </span>
            )}
            {firestoreSyncStatus === 'error' ? (
              <button
                type="button"
                onClick={onRetryFirestoreSync}
                className="px-2.5 py-0.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                Cloud Sync Error · Retry
              </button>
            ) : firestoreSyncStatus === 'connecting' ? (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                Syncing Cloud...
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Real-Time Synced
              </span>
            )}
          </div>
        </div>

        {/* 1. Summary Cards (Top Row - 5 Interactive Columns Opening Filtered Portfolio Tab) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => handleSummaryCardClick('today_all')}
            className="text-left bg-[#151D30] hover:bg-[#1B253D] border border-slate-800/90 hover:border-slate-600 rounded-xl p-3 space-y-1 shadow-lg transition-all active:scale-[0.97] cursor-pointer group"
          >
            <div className="text-[10px] text-slate-400 uppercase tracking-wider font-bold truncate">Total Coins</div>
            <div className="text-lg sm:text-2xl font-black text-white tabular-nums">{todayPortfolioSummary.totalCoinsToday}</div>
            <div className="text-[9px] text-slate-400 group-hover:text-sky-300 font-sans truncate transition-colors">
              View Portfolio →
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSummaryCardClick('today_gainers_10')}
            className="text-left bg-[#151D30] hover:bg-[#18292B] border border-emerald-500/30 hover:border-emerald-400/70 rounded-xl p-3 space-y-1 shadow-lg transition-all active:scale-[0.97] cursor-pointer group"
          >
            <div className="text-[10px] text-emerald-400 uppercase tracking-wider font-bold truncate">10%+ ROI</div>
            <div className="text-lg sm:text-2xl font-black text-emerald-400 tabular-nums">{todayPortfolioSummary.gainers10Count}</div>
            <div className="text-[9px] text-emerald-300/80 group-hover:text-emerald-300 font-sans truncate transition-colors">
              View Details →
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSummaryCardClick('today_loss')}
            className="text-left bg-[#151D30] hover:bg-[#291823] border border-rose-500/30 hover:border-rose-400/70 rounded-xl p-3 space-y-1 shadow-lg transition-all active:scale-[0.97] cursor-pointer group"
          >
            <div className="text-[10px] text-rose-400 uppercase tracking-wider font-bold truncate">Loss Coins</div>
            <div className="text-lg sm:text-2xl font-black text-rose-400 tabular-nums">{todayPortfolioSummary.lossCount}</div>
            <div className="text-[9px] text-rose-300/80 group-hover:text-rose-300 font-sans truncate transition-colors">
              View Details →
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSummaryCardClick('today_be')}
            className="text-left bg-[#151D30] hover:bg-[#162536] border border-sky-500/30 hover:border-sky-400/70 rounded-xl p-3 space-y-1 shadow-lg transition-all active:scale-[0.97] cursor-pointer group"
          >
            <div className="text-[10px] text-sky-400 uppercase tracking-wider font-bold truncate">Break-Even</div>
            <div className="text-lg sm:text-2xl font-black text-sky-400 tabular-nums">{todayPortfolioSummary.beCount}</div>
            <div className="text-[9px] text-sky-300/80 group-hover:text-sky-300 font-sans truncate transition-colors">
              View Details →
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSummaryCardClick('today_pending')}
            className="text-left bg-[#151D30] hover:bg-[#262115] border border-amber-500/30 hover:border-amber-400/70 rounded-xl p-3 space-y-1 shadow-lg transition-all active:scale-[0.97] cursor-pointer group"
          >
            <div className="text-[10px] text-amber-400 uppercase tracking-wider font-bold truncate">Pending</div>
            <div className="text-lg sm:text-2xl font-black text-amber-400 tabular-nums">{todayPortfolioSummary.pendingCount}</div>
            <div className="text-[9px] text-amber-300/80 group-hover:text-amber-300 font-sans truncate transition-colors">
              View Active →
            </div>
          </button>
        </div>

        {todayPortfolioSummary.totalCoinsToday === 0 &&
          (workerHeartbeat?.phase10aShadowMode ||
            (workerHeartbeat?.shadowSuppressedCount ?? 0) > 0 ||
            workerHeartbeat?.lastError ||
            (workerHeartbeat?.rateLimitHits ?? 0) > 0) && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-[11px] font-sans text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                {workerHeartbeat?.phase10aShadowMode
                  ? `Phase 10A Shadow Mode is active — qualified signals are logged without saving or sending alerts (${workerHeartbeat.shadowSuppressedCount ?? 0} suppressed).`
                  : null}
                {workerHeartbeat?.lastError ? ` Scanner notice: ${workerHeartbeat.lastError}` : null}
                {(workerHeartbeat?.rateLimitHits ?? 0) > 0
                  ? ` (${workerHeartbeat?.rateLimitHits ?? 0} exchange rate-limit hit${(workerHeartbeat?.rateLimitHits ?? 0) === 1 ? '' : 's'}).`
                  : null}
              </span>
              {workerHeartbeat?.lastCycleDiagnostics ? (
                <span className="font-mono text-[10px] text-amber-300/90">
                  Eval {workerHeartbeat.lastCycleDiagnostics.pairsEvaluated ?? 0} · Qual {workerHeartbeat.lastCycleDiagnostics.candidatesQualified ?? 0} · Saved {workerHeartbeat.lastCycleDiagnostics.signalsSaved ?? 0}
                </span>
              ) : null}
            </div>
          )}
      </section>

      {/* LIVE TRADINGVIEW CRYPTO MARKET TERMINAL (All-Market Glance: Chart, Heatmap, Screener & Watchlist) */}
      <HomeTradingViewTerminal
        discoveredPairs={discoveredPairs}
        livePrices={livePrices}
        signals={signals}
        onInspectSymbol={onInspectSymbol}
      />

      {/* CORE TRADING TOOLS & TABS GRID */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between px-0.5">
          <h3 className="text-sm sm:text-base font-extrabold tracking-wide text-white uppercase">
            Core Trading Tools &amp; Tabs
          </h3>
          <span className="text-xs text-slate-400">1-Click Module Switcher</span>
        </div>

        <div className="grid grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
          {quickFeatures.map((feat) => {
            const Icon = feat.icon;
            return (
              <button
                key={feat.id}
                type="button"
                onClick={feat.onClick}
                className="relative group rounded-[20px] bg-[#0D1424] hover:bg-[#121C32] border border-slate-800/80 hover:border-slate-700 p-3 sm:p-4 flex flex-col items-center justify-center gap-2.5 transition-all duration-150 active:scale-[0.96] cursor-pointer min-h-[96px]"
              >
                {feat.badge && (
                  <span className="absolute top-2 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-extrabold flex items-center justify-center tabular-nums shadow">
                    {feat.badge}
                  </span>
                )}
                <div
                  className={`w-12 h-12 rounded-[16px] ${feat.tileBg} shadow-lg flex items-center justify-center text-white group-hover:scale-105 transition-transform duration-150`}
                >
                  <Icon className="w-6 h-6 stroke-[2.2]" />
                </div>
                <span className="text-[11.5px] sm:text-xs font-semibold text-slate-300 group-hover:text-white truncate max-w-full">
                  {feat.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. LIVE MARKET SENTIMENT & MACRO SNAPSHOT CARDS */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Fear & Greed Index */}
        <button
          type="button"
          onClick={() => onSelectTab('news')}
          className="text-left rounded-[22px] bg-[#0D1424] hover:bg-[#121C32] border border-slate-800/80 hover:border-slate-700 p-4 sm:p-5 transition-all cursor-pointer space-y-1.5"
        >
          <div className="text-xs sm:text-sm font-medium text-slate-400 truncate">
            Fear &amp; Greed Index
          </div>
          <div className={`text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight ${fngColorClass}`}>
            {typeof fngScore === 'number' ? `${fngScore} / 100` : '-- / 100'}
          </div>
          <div className="text-[11px] font-semibold text-slate-400 truncate">
            {fngLabel}
          </div>
        </button>

        {/* Market Sentiment */}
        <button
          type="button"
          onClick={() => onSelectTab('technical-analysis')}
          className="text-left rounded-[22px] bg-[#0D1424] hover:bg-[#121C32] border border-slate-800/80 hover:border-slate-700 p-4 sm:p-5 transition-all cursor-pointer space-y-1.5"
        >
          <div className="text-xs sm:text-sm font-medium text-slate-400 truncate">
            Market Sentiment
          </div>
          <div
            className={`text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight ${
              marketSentiment.isBullish ? 'text-sky-400' : 'text-rose-400'
            }`}
          >
            {marketSentiment.label}
          </div>
          <div className="text-[11px] font-semibold text-slate-400 tabular-nums truncate">
            {marketSentiment.gainers} Green · {marketSentiment.losers} Red
          </div>
        </button>

        {/* Live Signals Summary (links to Signals feature) */}
        <button
          type="button"
          onClick={() => onSelectTab('signal-center')}
          className="hidden lg:block text-left rounded-[22px] bg-[#0D1424] hover:bg-[#121C32] border border-slate-800/80 hover:border-slate-700 p-4 sm:p-5 transition-all cursor-pointer space-y-1.5"
        >
          <div className="text-xs sm:text-sm font-medium text-slate-400 truncate">
            Active VIP Signals
          </div>
          <div className="text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight text-emerald-400">
            {signalCount} Live
          </div>
          <div className="text-[11px] font-semibold text-slate-400 tabular-nums truncate">
            Win Rate {winRate}% · {rtStats.tickLatencyMs}ms
          </div>
        </button>

        {/* BTC Dominance (links to News & Macro feature) */}
        <button
          type="button"
          onClick={() => onSelectTab('news')}
          className="hidden lg:block text-left rounded-[22px] bg-[#0D1424] hover:bg-[#121C32] border border-slate-800/80 hover:border-slate-700 p-4 sm:p-5 transition-all cursor-pointer space-y-1.5"
        >
          <div className="text-xs sm:text-sm font-medium text-slate-400 truncate">
            BTC Dominance
          </div>
          <div className="text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight text-indigo-400">
            {newsSentinel?.globalMarket
              ? `${newsSentinel.globalMarket.btcDominancePct.toFixed(1)}%`
              : '--%'}
          </div>
          <div className="text-[11px] font-semibold text-slate-400 truncate">
            {newsSentinel?.globalMarket?.regime || 'Syncing global regime...'}
          </div>
        </button>
      </section>
    </main>
  );
};
