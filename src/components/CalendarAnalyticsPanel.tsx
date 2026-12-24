import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Zap,
  BarChart2,
  PieChart,
  Award,
} from 'lucide-react';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import {
  DayCoinExtremum,
  DirectionWinBreakdown,
  formatBstDateKey,
  getBstDateInfo,
  getBstMonthInfo,
  groupSignalsByBstDate,
} from '../services/globalPortfolioSync';
import {
  computeStrictWinRatePct,
  getRoundTripFeePct,
  getRoundTripFeeRate,
  isValidCryptoTicker,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';

export interface CalendarAnalyticsPanelProps {
  signals: CentralSignalRecord[];
  livePrices?: Record<string, number>;
  discoveredPairs?: DiscoveredPair[];
  onSelectSignal: (sig: CentralSignalRecord) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export const CalendarAnalyticsPanel: React.FC<CalendarAnalyticsPanelProps> = ({
  signals,
  livePrices,
  discoveredPairs = [],
  onSelectSignal,
}) => {
  const [subTab, setSubTab] = useState<'calendar' | 'insights' | 'heatmap'>('calendar');
  const [settingsVersion, setSettingsVersion] = useState(0);
  const userPickedDateRef = useRef(false);

  useEffect(() => {
    return subscribeTradeSettingsChange(() => setSettingsVersion((v) => v + 1));
  }, []);

  const activeFeePct = getRoundTripFeePct();
  const activeFeeRate = getRoundTripFeeRate();
  const cryptoSignals = useMemo(
    () => (signals || []).filter((s) => isValidCryptoTicker(s.symbol)),
    [signals]
  );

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

  // Anchor default view to the latest signal date in canonical Asia/Dhaka (BST, UTC+6)
  const latestSignalBst = useMemo(() => {
    if (!signals || signals.length === 0) return getBstDateInfo(Date.now());
    const maxTs = signals.reduce((max, s) => {
      const ts = Number(s.createdAt) || 0;
      return ts > max ? ts : max;
    }, 0);
    return getBstDateInfo(maxTs > 0 ? maxTs : Date.now());
  }, [signals]);

  const [selectedYearMonth, setSelectedYearMonth] = useState<{ year: number; month: number }>(() => ({
    year: latestSignalBst.year,
    month: latestSignalBst.month,
  }));
  const [selectedDay, setSelectedDay] = useState<number>(() => latestSignalBst.day);

  useEffect(() => {
    if (!userPickedDateRef.current && signals.length > 0) {
      setSelectedYearMonth({
        year: latestSignalBst.year,
        month: latestSignalBst.month,
      });
      setSelectedDay(latestSignalBst.day);
    }
  }, [signals.length, latestSignalBst]);

  const { year, month } = selectedYearMonth;
  const prevMonthNormalized = new Date(Date.UTC(year, month - 1, 1));
  const prevMonthYear = prevMonthNormalized.getUTCFullYear();
  const prevMonthIdx = prevMonthNormalized.getUTCMonth();
  const prevMonthShort = MONTH_NAMES[prevMonthIdx].slice(0, 3);

  const handlePrevMonth = () => {
    userPickedDateRef.current = true;
    const prev = new Date(Date.UTC(year, month - 1, 1));
    const nextYear = prev.getUTCFullYear();
    const nextMonth = prev.getUTCMonth();
    setSelectedYearMonth({ year: nextYear, month: nextMonth });
    const { daysInMonth: maxDay } = getBstMonthInfo(nextYear, nextMonth);
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  const handleNextMonth = () => {
    userPickedDateRef.current = true;
    const next = new Date(Date.UTC(year, month + 1, 1));
    const nextYear = next.getUTCFullYear();
    const nextMonth = next.getUTCMonth();
    setSelectedYearMonth({ year: nextYear, month: nextMonth });
    const { daysInMonth: maxDay } = getBstMonthInfo(nextYear, nextMonth);
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  // Single Source of Truth grouping strictly by sig.createdAt in Asia/Dhaka (BST, UTC+6)
  const groupedSignals = useMemo(
    () =>
      groupSignalsByBstDate(cryptoSignals, {
        livePrices,
        discoveredPriceMap,
        feeRateOverride: activeFeeRate,
      }),
    [cryptoSignals, livePrices, discoveredPriceMap, activeFeeRate, settingsVersion]
  );

  const evaluatedSignals = groupedSignals.evaluated;

  // Month-scoped signals & previous-month signals in BST
  const monthSignals = useMemo(
    () =>
      evaluatedSignals.filter(
        ({ bst }) => bst.year === year && bst.month === month
      ),
    [evaluatedSignals, year, month]
  );

  const prevMonthSignalsCount = useMemo(
    () =>
      evaluatedSignals.filter(
        ({ bst }) => bst.year === prevMonthYear && bst.month === prevMonthIdx
      ).length,
    [evaluatedSignals, prevMonthYear, prevMonthIdx]
  );

  // Month summary cards using the exact same WIN_10 / LOSS / BE_SL_HIT / PENDING buckets
  const summarySource = monthSignals.length > 0 ? monthSignals : evaluatedSignals;
  const totalSignalsCount = monthSignals.length;
  const winsCount = summarySource.filter((item) => item.info.bucket === 'WIN_10').length;
  const lossesCount = summarySource.filter((item) => item.info.bucket === 'LOSS').length;
  const beCount = summarySource.filter((item) => item.info.bucket === 'BE_SL_HIT').length;
  const pendingCount = summarySource.filter((item) => item.info.bucket === 'PENDING').length;
  const resolvedTotal = winsCount + lossesCount;
  const overallWinRate = computeStrictWinRatePct(winsCount, lossesCount);
  const cumulativeNetRoiPct = Number(
    summarySource.reduce((acc, item) => acc + item.info.displayRoiPct, 0).toFixed(2)
  );

  const monthDeltaPct = useMemo(() => {
    if (prevMonthSignalsCount === 0) {
      return totalSignalsCount > 0 ? `${totalSignalsCount} in ${MONTH_NAMES[month].slice(0, 3)}` : `0 vs ${prevMonthShort}`;
    }
    const diffPct = Math.round(((totalSignalsCount - prevMonthSignalsCount) / prevMonthSignalsCount) * 100);
    return `${diffPct >= 0 ? '+' : ''}${diffPct}% vs ${prevMonthShort}`;
  }, [totalSignalsCount, prevMonthSignalsCount, month, prevMonthShort]);

  // Days in BST month (independent of browser local timezone)
  const { daysInMonth, firstDayOfWeek } = useMemo(
    () => getBstMonthInfo(year, month),
    [year, month]
  );

  // Map canonical BST daily stats directly to calendar day cells
  const dayStatsMap = useMemo(() => {
    const emptyDir: DirectionWinBreakdown = { wins: 0, losses: 0, beCount: 0, pending: 0, resolved: 0, total: 0 };
    const map: Record<
      number,
      {
        dateKey: string;
        items: Array<{
          sig: CentralSignalRecord;
          info: (typeof evaluatedSignals)[number]['info'];
          bst: (typeof evaluatedSignals)[number]['bst'];
        }>;
        total: number;
        wins: number;
        losses: number;
        pending: number;
        resolvedCount: number;
        winRatePct: number;
        netRoiPct: number;
        avgRoiPct: number;
        breakevenEarlyExitCount: number;
        beTrailedCount: number;
        staleTradeCount: number;
        longBreakdown: DirectionWinBreakdown;
        shortBreakdown: DirectionWinBreakdown;
        bestCoin: DayCoinExtremum | null;
        worstCoin: DayCoinExtremum | null;
      }
    > = {};

    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = formatBstDateKey(year, month, d);
      const dayStats = groupedSignals.byDate[dateKey];
      const items = dayStats
        ? dayStats.signals.map((sig) => ({
            sig,
            info: groupedSignals.classifications[sig.id],
            bst: getBstDateInfo(Number(sig.createdAt) || Date.now()),
          }))
        : [];
      map[d] = {
        dateKey,
        items,
        total: dayStats?.total ?? 0,
        wins: dayStats?.wins ?? 0,
        losses: dayStats?.losses ?? 0,
        pending: dayStats?.pending ?? 0,
        resolvedCount: dayStats?.resolvedCount ?? 0,
        winRatePct: dayStats?.winRatePct ?? 0,
        netRoiPct: dayStats?.netRoiPct ?? 0,
        avgRoiPct: dayStats?.avgRoiPct ?? 0,
        breakevenEarlyExitCount: dayStats?.breakevenEarlyExitCount ?? 0,
        beTrailedCount: dayStats?.beTrailedCount ?? 0,
        staleTradeCount: dayStats?.staleTradeCount ?? 0,
        longBreakdown: dayStats?.longBreakdown ?? emptyDir,
        shortBreakdown: dayStats?.shortBreakdown ?? emptyDir,
        bestCoin: dayStats?.bestCoin ?? null,
        worstCoin: dayStats?.worstCoin ?? null,
      };
    }
    return map;
  }, [groupedSignals, year, month, daysInMonth]);

  // Selected day stats (100% synced with Home Summary when viewing Today)
  const clampedSelectedDay = Math.min(Math.max(1, selectedDay), daysInMonth);
  const selectedDayData = dayStatsMap[clampedSelectedDay] || {
    dateKey: formatBstDateKey(year, month, clampedSelectedDay),
    items: [],
    total: 0,
    wins: 0,
    losses: 0,
    pending: 0,
    resolvedCount: 0,
    winRatePct: 0,
    netRoiPct: 0,
    avgRoiPct: 0,
    breakevenEarlyExitCount: 0,
    beTrailedCount: 0,
    staleTradeCount: 0,
    longBreakdown: { wins: 0, losses: 0, beCount: 0, pending: 0, resolved: 0, total: 0 },
    shortBreakdown: { wins: 0, losses: 0, beCount: 0, pending: 0, resolved: 0, total: 0 },
    bestCoin: null,
    worstCoin: null,
  };
  const weekdayIdx = new Date(Date.UTC(year, month, clampedSelectedDay)).getUTCDay();
  const weekdayName = WEEKDAYS_FULL[weekdayIdx];
  const monthName = MONTH_NAMES[month];

  const selectedWins = selectedDayData.wins;
  const selectedLosses = selectedDayData.losses;
  const selectedPending = selectedDayData.pending;
  const selectedResolved = selectedDayData.resolvedCount;
  const selectedWinRate = selectedDayData.winRatePct;
  const selectedNetRoi = `${selectedDayData.netRoiPct >= 0 ? '+' : ''}${selectedDayData.netRoiPct.toFixed(1)}%`;
  const selectedAvgRoi = `${selectedDayData.avgRoiPct >= 0 ? '+' : ''}${selectedDayData.avgRoiPct.toFixed(1)}%`;
  const formatDirRatio = (b: DirectionWinBreakdown) =>
    `${b.wins}/${b.resolved}${b.pending > 0 ? ` (${b.pending} open)` : ''}`;
  const selectedBestSignal = selectedDayData.bestCoin
    ? selectedDayData.items.find((i) => i.sig.id === selectedDayData.bestCoin?.id)?.sig ?? null
    : null;
  const selectedWorstSignal = selectedDayData.worstCoin
    ? selectedDayData.items.find((i) => i.sig.id === selectedDayData.worstCoin?.id)?.sig ?? null
    : null;

  // Live Insights computations using unified classification & displayRoiPct
  const insightsData = useMemo(() => {
    const longs = evaluatedSignals.filter((i) => i.sig.direction === 'LONG');
    const shorts = evaluatedSignals.filter((i) => i.sig.direction === 'SHORT');
    const longWins = longs.filter((i) => i.info.bucket === 'WIN_10').length;
    const longLosses = longs.filter((i) => i.info.bucket === 'LOSS').length;
    const shortWins = shorts.filter((i) => i.info.bucket === 'WIN_10').length;
    const shortLosses = shorts.filter((i) => i.info.bucket === 'LOSS').length;

    const grossWinRoi = evaluatedSignals
      .filter((i) => i.info.displayRoiPct > 0)
      .reduce((acc, i) => acc + i.info.displayRoiPct, 0);
    const grossLossRoi = Math.abs(
      evaluatedSignals
        .filter((i) => i.info.displayRoiPct < 0)
        .reduce((acc, i) => acc + i.info.displayRoiPct, 0)
    );
    const profitFactor = grossLossRoi > 0 ? grossWinRoi / grossLossRoi : grossWinRoi > 0 ? grossWinRoi : 0;
    const expectancy =
      evaluatedSignals.length > 0
        ? evaluatedSignals.reduce((acc, i) => acc + i.info.displayRoiPct, 0) / evaluatedSignals.length
        : 0;

    // Pair performance breakdown
    const pairMap = new Map<string, { total: number; wins: number; losses: number; totalRoi: number }>();
    for (const item of evaluatedSignals) {
      const sym = item.sig.symbol;
      const cur = pairMap.get(sym) || { total: 0, wins: 0, losses: 0, totalRoi: 0 };
      cur.total += 1;
      if (item.info.bucket === 'WIN_10') cur.wins += 1;
      if (item.info.bucket === 'LOSS') cur.losses += 1;
      cur.totalRoi += item.info.displayRoiPct;
      pairMap.set(sym, cur);
    }
    const topPairs = Array.from(pairMap.entries())
      .map(([symbol, stats]) => ({
        symbol,
        ...stats,
        winRate: stats.wins + stats.losses > 0 ? (stats.wins / (stats.wins + stats.losses)) * 100 : 0,
      }))
      .sort((a, b) => b.totalRoi - a.totalRoi)
      .slice(0, 6);

    return {
      total: evaluatedSignals.length,
      longCount: longs.length,
      longWinRate: longWins + longLosses > 0 ? (longWins / (longWins + longLosses)) * 100 : 0,
      shortCount: shorts.length,
      shortWinRate: shortWins + shortLosses > 0 ? (shortWins / (shortWins + shortLosses)) * 100 : 0,
      profitFactor,
      expectancy,
      topPairs,
    };
  }, [evaluatedSignals]);

  // Live Heatmap (Weekday x 4-hour bucket in canonical Asia/Dhaka BST UTC+6)
  const heatmapData = useMemo(() => {
    const hourBuckets = ['00-04', '04-08', '08-12', '12-16', '16-20', '20-24'];
    const grid: Array<Array<{ wins: number; losses: number; total: number }>> = Array.from(
      { length: 7 },
      () => Array.from({ length: 6 }, () => ({ wins: 0, losses: 0, total: 0 }))
    );

    for (const item of evaluatedSignals) {
      const wd = item.bst.weekday;
      const hb = Math.min(5, Math.floor(item.bst.hour / 4));
      grid[wd][hb].total += 1;
      if (item.info.bucket === 'WIN_10') grid[wd][hb].wins += 1;
      else if (item.info.bucket === 'LOSS') grid[wd][hb].losses += 1;
    }

    return { hourBuckets, grid };
  }, [evaluatedSignals]);

  const winBarPercent =
    resolvedTotal > 0 ? Math.max(0, Math.min(100, (winsCount / resolvedTotal) * 100)) : 0;

  return (
    <div className="space-y-6 pb-28 text-slate-100 font-sans">
      {/* 1. Header & Sub-Navigation Tabs */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">Analytics</h1>
        <div className="w-full sm:w-auto overflow-x-auto scrollbar-none">
          <div className="inline-flex sm:flex items-center gap-1 p-1 rounded-2xl bg-[#111726] border border-slate-800 min-w-full sm:min-w-0">
            <button
              type="button"
              onClick={() => setSubTab('calendar')}
              className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center ${
                subTab === 'calendar'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span className="sm:hidden">Calendar</span>
              <span className="hidden sm:inline">Calendar View</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('insights')}
              className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center ${
                subTab === 'insights'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span className="sm:hidden">Insights</span>
              <span className="hidden sm:inline">Analytics Insights</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('heatmap')}
              className={`flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center ${
                subTab === 'heatmap'
                  ? 'bg-sky-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span className="sm:hidden">Heatmap</span>
              <span className="hidden sm:inline">Win Rate Heatmap</span>
            </button>
          </div>
        </div>
      </div>

      {subTab === 'calendar' ? (
        <>
          {/* 2. Month Selector Header */}
          <div className="flex items-center justify-between px-2">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="w-9 h-9 rounded-xl bg-[#121824] hover:bg-[#1a2333] border border-slate-800 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-lg font-black text-white tracking-wide">
              <CalendarIcon className="w-5 h-5 text-emerald-400" />
              <span>{monthName} {year}</span>
              <span className="text-[10px] font-mono text-slate-400 font-semibold">(BST)</span>
            </div>
            <button
              type="button"
              onClick={handleNextMonth}
              className="w-9 h-9 rounded-xl bg-[#121824] hover:bg-[#1a2333] border border-slate-800 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* 3. Top 3 Summary Cards (100% Synced with Home & Portfolio) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono">
            {/* Card 1: Win Rate */}
            <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl flex items-center justify-between">
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Win Rate (10%+ ROI)</span>
                </div>
                <div className="text-3xl font-black text-white tracking-tight">
                  {overallWinRate.toFixed(1)}%
                </div>
                <div className="text-[11px] text-slate-400">
                  {winsCount}/{resolvedTotal} Resolved Wins
                </div>
              </div>
              <div className="relative w-12 h-12 flex items-center justify-center">
                <svg className="w-12 h-12 transform -rotate-90">
                  <circle cx="24" cy="24" r="20" stroke="#1e293b" strokeWidth="4" fill="none" />
                  <circle
                    cx="24"
                    cy="24"
                    r="20"
                    stroke="#34d399"
                    strokeWidth="4"
                    fill="none"
                    strokeDasharray={125.6}
                    strokeDashoffset={125.6 - (125.6 * overallWinRate) / 100}
                    strokeLinecap="round"
                  />
                </svg>
              </div>
            </div>

            {/* Card 2: Signals */}
            <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl flex items-center justify-between">
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-sky-400" />
                  <span>Signals</span>
                </div>
                <div className="text-3xl font-black text-white tracking-tight">
                  {totalSignalsCount} <span className="text-xs font-normal text-slate-400">Total</span>
                </div>
                <div className="text-[11px] text-emerald-400 font-bold">
                  {monthDeltaPct}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
                <BarChart2 className="w-5 h-5" />
              </div>
            </div>

            {/* Card 3: 10%+ Net Win / -5% Net Loss / BE / Pending */}
            <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 font-sans">
                <span className="flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Cumulative Net ROI</span>
                </span>
                <span className={`font-mono font-bold ${cumulativeNetRoiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {cumulativeNetRoiPct >= 0 ? '+' : ''}{cumulativeNetRoiPct.toFixed(2)}%
                </span>
              </div>
              <div className="text-base sm:text-xl font-black text-white tracking-tight tabular-nums">
                <span className="text-emerald-400">{winsCount} Win</span>{' '}
                <span className="text-slate-600">/</span>{' '}
                <span className="text-rose-400">{lossesCount} Loss</span>{' '}
                <span className="text-slate-600">/</span>{' '}
                <span className="text-sky-300">{beCount} BE</span>{' '}
                <span className="text-slate-600">/</span>{' '}
                <span className="text-amber-400">{pendingCount} Open</span>
              </div>
              {/* Dual progress bar */}
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
                {resolvedTotal > 0 ? (
                  <>
                    <div
                      className="bg-emerald-400 h-full transition-all"
                      style={{ width: `${winBarPercent}%` }}
                    />
                    <div
                      className="bg-rose-500 h-full flex-1 transition-all"
                    />
                  </>
                ) : (
                  <div className="bg-slate-700 h-full w-full" />
                )}
              </div>
            </div>
          </div>

          {/* 4. Calendar Grid */}
          <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-2.5 sm:p-6 shadow-2xl space-y-3 sm:space-y-4">
            {/* Weekdays header */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] sm:text-xs font-bold text-slate-400 pb-2 border-b border-slate-800/60">
              {WEEKDAYS.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            {/* Days grid */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {/* Empty padding for first day offset */}
              {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                <div key={`pad_${i}`} className="h-14 sm:h-24 opacity-25 rounded-xl sm:rounded-2xl bg-[#111722]/40" />
              ))}

              {Array.from({ length: daysInMonth }).map((_, i) => {
                const dayNum = i + 1;
                const stats = dayStatsMap[dayNum];
                const hasSignals = Boolean(stats && stats.total > 0);
                const dayResolved = stats ? stats.wins + stats.losses : 0;
                const dayWr = dayResolved > 0 ? Math.round((stats.wins / dayResolved) * 100) : null;
                const isSelected = clampedSelectedDay === dayNum;

                return (
                  <button
                    key={`day_${dayNum}`}
                    type="button"
                    onClick={() => {
                      userPickedDateRef.current = true;
                      setSelectedDay(dayNum);
                    }}
                    className={`h-14 sm:h-20 rounded-xl sm:rounded-2xl p-1.5 sm:p-3 overflow-hidden flex flex-col justify-between transition-all cursor-pointer text-left ${
                      isSelected
                        ? 'bg-[#10202E] border-2 border-emerald-400 shadow-lg shadow-emerald-500/20'
                        : hasSignals
                        ? 'bg-[#121824] hover:bg-[#172031] border border-slate-800'
                        : 'bg-[#0B0E17] border border-slate-900 opacity-60'
                    }`}
                  >
                    {/* Date Number */}
                    <span
                      className={`text-xs sm:text-sm font-black leading-none tabular-nums ${
                        isSelected ? 'text-emerald-400' : hasSignals ? 'text-slate-100' : 'text-slate-600'
                      }`}
                    >
                      {dayNum}
                    </span>

                    {/* Clean Win Rate % Indicator Only */}
                    {hasSignals ? (
                      <div className="w-full flex items-baseline justify-between gap-1 font-mono tabular-nums">
                        <span
                          className={`text-[11px] sm:text-sm font-extrabold leading-none truncate ${
                            dayWr === null
                              ? 'text-amber-300'
                              : dayWr >= 50
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {dayWr !== null ? `${dayWr}%` : 'Open'}
                        </span>
                        <span className="hidden sm:inline text-[10px] text-slate-500 font-semibold">
                          {dayWr !== null ? 'WR' : ''}
                        </span>
                      </div>
                    ) : (
                      <span className="h-3" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Selected Day Detailed Summary Card */}
          <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-4 sm:p-6 shadow-2xl space-y-5">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-slate-800/80">
              <div>
                <h3 className="text-base sm:text-lg font-black text-white">
                  {weekdayName}, {clampedSelectedDay} {monthName} {year}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                  {selectedDayData.dateKey} (BST / UTC+6) · Strict 24h Creation Window
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-300">
                <span className="text-slate-400">Win Rate (excl. pending):</span>{' '}
                <strong className={selectedResolved === 0 ? 'text-slate-300' : selectedWinRate >= 50 ? 'text-emerald-400' : 'text-rose-400'}>
                  {selectedResolved > 0 ? `${selectedWinRate.toFixed(1)}%` : '--'}
                </strong>
                <span className="text-slate-600 mx-1.5" aria-hidden="true">·</span>
                <span className="text-slate-400">{selectedWins}/{selectedResolved} Resolved</span>
              </div>
            </div>

            {/* Primary 6-Metric Grid (Clean Flat Hairline Surface, Tabular Numerals) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-slate-800/70 border border-slate-800/80 rounded-2xl overflow-hidden font-mono tabular-nums">
              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">Total Dispatched</div>
                <div className="text-xl font-black text-white">{selectedDayData.total}</div>
                <div className="text-[11px] text-slate-500">Parsed Signals</div>
              </div>

              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">TP1 Hit (10%+ ROI)</div>
                <div className="text-xl font-black text-emerald-400">{selectedWins}</div>
                <div className="text-[11px] text-slate-500">Target Reached</div>
              </div>

              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">Direct SL Hit</div>
                <div className="text-xl font-black text-rose-400">{selectedLosses}</div>
                <div className="text-[11px] text-slate-500">Hit SL Before TP1</div>
              </div>

              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">Running / Pending</div>
                <div className="text-xl font-black text-amber-400">{selectedPending}</div>
                <div className="text-[11px] text-slate-500">Open Positions</div>
              </div>

              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">BE / Early Exit</div>
                <div className="text-xl font-black text-sky-300">{selectedDayData.breakevenEarlyExitCount}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {selectedDayData.beTrailedCount} BE · {selectedDayData.staleTradeCount} Stale
                </div>
              </div>

              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">Net / Avg ROI</div>
                <div className={`text-xl font-black ${selectedDayData.netRoiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {selectedDayData.total > 0 ? selectedNetRoi : '--'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Avg {selectedDayData.total > 0 ? selectedAvgRoi : '--'}
                </div>
              </div>
            </div>

            {/* Secondary 3-Column Strip: LONG vs SHORT Breakdown, Best Coin, Worst Coin */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-slate-800/70 border border-slate-800/80 rounded-2xl overflow-hidden font-mono tabular-nums">
              <div className="bg-[#111724] p-3.5 space-y-1">
                <div className="text-[11px] font-sans text-slate-400">Direction Win Breakdown</div>
                <div className="text-sm font-bold text-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-emerald-400">LONG: {formatDirRatio(selectedDayData.longBreakdown)}</span>
                  <span className="text-slate-600" aria-hidden="true">|</span>
                  <span className="text-rose-400">SHORT: {formatDirRatio(selectedDayData.shortBreakdown)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={!selectedBestSignal}
                onClick={() => {
                  if (selectedBestSignal) onSelectSignal(selectedBestSignal);
                }}
                className={`bg-[#111724] p-3.5 space-y-1 text-left transition-colors ${
                  selectedBestSignal ? 'hover:bg-[#161F31] cursor-pointer' : 'cursor-default'
                }`}
              >
                <div className="text-[11px] font-sans text-slate-400">Best Coin of Day</div>
                {selectedDayData.bestCoin ? (
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-white truncate">
                      {selectedDayData.bestCoin.symbol.replace(/USDT$/, '/USDT')}{' '}
                      <span className="text-xs font-normal text-slate-400">{selectedDayData.bestCoin.direction}</span>
                    </span>
                    <span className="text-sm font-black text-emerald-400 shrink-0">
                      {selectedDayData.bestCoin.roiPct >= 0 ? '+' : ''}
                      {selectedDayData.bestCoin.roiPct.toFixed(1)}%
                    </span>
                  </div>
                ) : (
                  <div className="text-sm font-bold text-slate-500">--</div>
                )}
              </button>

              <button
                type="button"
                disabled={!selectedWorstSignal}
                onClick={() => {
                  if (selectedWorstSignal) onSelectSignal(selectedWorstSignal);
                }}
                className={`bg-[#111724] p-3.5 space-y-1 text-left transition-colors ${
                  selectedWorstSignal ? 'hover:bg-[#161F31] cursor-pointer' : 'cursor-default'
                }`}
              >
                <div className="text-[11px] font-sans text-slate-400">Worst Coin of Day</div>
                {selectedDayData.worstCoin ? (
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-white truncate">
                      {selectedDayData.worstCoin.symbol.replace(/USDT$/, '/USDT')}{' '}
                      <span className="text-xs font-normal text-slate-400">{selectedDayData.worstCoin.direction}</span>
                    </span>
                    <span className={`text-sm font-black shrink-0 ${selectedDayData.worstCoin.roiPct >= 0 ? 'text-sky-300' : 'text-rose-400'}`}>
                      {selectedDayData.worstCoin.roiPct >= 0 ? '+' : ''}
                      {selectedDayData.worstCoin.roiPct.toFixed(1)}%
                    </span>
                  </div>
                ) : (
                  <div className="text-sm font-bold text-slate-500">--</div>
                )}
              </button>
            </div>

            {selectedDayData.items.length === 0 ? (
              <div className="py-10 text-center text-xs font-mono text-slate-500 border-t border-slate-800/70">
                No signals created on {selectedDayData.dateKey} (BST). Select a highlighted calendar day above to inspect daily metrics.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70 border-t border-slate-800/80 pt-1">
                {selectedDayData.items.map(({ sig, info, bst }) => {
                  const isLong = sig.direction === 'LONG';
                  const entry = Number(sig.entryPrice || sig.entry || 0);
                  const lev = Number(sig.recommendedLeverage || 10);
                  const timeStr = `${bst.formattedTime} BST`;
                  const isWin = info.bucket === 'WIN_10';
                  const isLoss = info.bucket === 'LOSS';
                  const isStale =
                    Boolean(sig.timeStopTriggered) ||
                    /STALE_TRADE|EARLY_EXIT/i.test(String(sig.earlyExitReason || ''));
                  const roiDisplay = `${info.displayRoiPct >= 0 ? '+' : ''}${info.displayRoiPct.toFixed(1)}% ${isLoss ? 'SL' : 'ROI'}`;
                  const outcomeDisplay = isStale && !isWin && !isLoss
                    ? 'STALE_TRADE (Early Exit)'
                    : info.outcomeLabel;

                  return (
                    <button
                      key={sig.id}
                      type="button"
                      onClick={() => onSelectSignal(sig)}
                      className="w-full text-left py-3.5 px-2 hover:bg-[#121826] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#131B2C] border border-slate-800 flex items-center justify-center text-white font-black text-xs shrink-0">
                          {sig.symbol.slice(0, 3)}
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-bold text-white tracking-tight truncate">
                            {sig.symbol.replace(/USDT$/, '/USDT')}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-400 flex items-center gap-1.5 flex-wrap">
                            <span className={isLong ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                              {sig.direction} {lev}x
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Entry ${formatSignalPrice(entry)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{timeStr}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0 w-full sm:w-auto justify-between sm:justify-end">
                        <div className="text-right font-mono tabular-nums">
                          <div
                            className={`text-sm font-extrabold ${
                              isWin
                                ? 'text-emerald-400'
                                : isLoss
                                ? 'text-rose-400'
                                : info.isBreakeven || isStale
                                ? 'text-amber-300'
                                : info.displayRoiPct >= 0
                                ? 'text-sky-400'
                                : 'text-rose-300'
                            }`}
                          >
                            {roiDisplay}
                          </div>
                          <div
                            className={`text-[11px] font-semibold mt-0.5 ${
                              isWin
                                ? 'text-emerald-300/90'
                                : isLoss
                                ? 'text-rose-300/90'
                                : info.isBreakeven || isStale
                                ? 'text-amber-300/90'
                                : 'text-slate-400'
                            }`}
                          >
                            {outcomeDisplay}
                          </div>
                        </div>

                        {/* Mini SVG Sparkline */}
                        <div className="w-20 h-9 hidden sm:block">
                          <svg viewBox="0 0 80 32" className="w-full h-full">
                            <path
                              d={info.sparklinePath}
                              fill="none"
                              stroke={isLoss || info.displayRoiPct < 0 ? '#fb7185' : '#34d399'}
                              strokeWidth="2.2"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : subTab === 'insights' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono">
            <div className="bg-[#121722] border border-slate-800 p-5 rounded-2xl">
              <div className="text-[11px] text-slate-400 font-sans">Profit Factor (NET ROI)</div>
              <div className="text-2xl font-black text-emerald-400 mt-1">
                {insightsData.profitFactor.toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{insightsData.total} recorded signals</div>
            </div>
            <div className="bg-[#121722] border border-slate-800 p-5 rounded-2xl">
              <div className="text-[11px] text-slate-400 font-sans">Expectancy / Signal</div>
              <div className={`text-2xl font-black mt-1 ${insightsData.expectancy >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {insightsData.expectancy >= 0 ? '+' : ''}{insightsData.expectancy.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Average leveraged NET ROI ({activeFeePct.toFixed(2)}% fee)</div>
            </div>
            <div className="bg-[#121722] border border-slate-800 p-5 rounded-2xl">
              <div className="text-[11px] text-slate-400 font-sans">LONG Win Rate</div>
              <div className="text-2xl font-black text-emerald-400 mt-1">
                {insightsData.longWinRate.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{insightsData.longCount} LONG setups</div>
            </div>
            <div className="bg-[#121722] border border-slate-800 p-5 rounded-2xl">
              <div className="text-[11px] text-slate-400 font-sans">SHORT Win Rate</div>
              <div className="text-2xl font-black text-rose-400 mt-1">
                {insightsData.shortWinRate.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{insightsData.shortCount} SHORT setups</div>
            </div>
          </div>

          <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <PieChart className="w-5 h-5 text-sky-400" />
              <h2 className="text-lg font-bold text-white">Top Performing Pairs (Live Ledger)</h2>
            </div>
            {insightsData.topPairs.length === 0 ? (
              <div className="py-10 text-center text-xs font-mono text-slate-500">
                No signal records yet to compute pair breakdown.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 font-mono">
                {insightsData.topPairs.map((pair) => (
                  <div key={pair.symbol} className="bg-[#121722] border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
                    <div>
                      <div className="text-sm font-black text-white">{pair.symbol}</div>
                      <div className="text-[11px] text-slate-400">
                        {pair.total} signals • {pair.wins}W / {pair.losses}L ({pair.winRate.toFixed(0)}%)
                      </div>
                    </div>
                    <div className={`text-sm font-black ${pair.totalRoi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {pair.totalRoi >= 0 ? '+' : ''}{pair.totalRoi.toFixed(1)}%
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-emerald-400" />
              <h2 className="text-lg font-bold text-white">Win Rate Heatmap (Day × Session BST UTC+6)</h2>
            </div>
            <span className="text-xs font-mono text-slate-400">
              Computed from {evaluatedSignals.length} live signals
            </span>
          </div>

          <div className="overflow-x-auto">
            <div className="min-w-[540px] space-y-2 font-mono text-xs">
              <div className="grid grid-cols-7 gap-2 text-center text-slate-400 font-bold">
                <div className="text-left">Day</div>
                {heatmapData.hourBuckets.map((hb) => (
                  <div key={hb}>{hb}</div>
                ))}
              </div>
              {WEEKDAYS.map((dayLabel, wdIdx) => (
                <div key={dayLabel} className="grid grid-cols-7 gap-2 items-center">
                  <div className="font-bold text-slate-300">{dayLabel}</div>
                  {heatmapData.grid[wdIdx].map((cell, hbIdx) => {
                    const resolved = cell.wins + cell.losses;
                    const wr = resolved > 0 ? Math.round((cell.wins / resolved) * 100) : null;
                    const toneClass =
                      wr === null
                        ? 'bg-[#121722] border-slate-800 text-slate-600'
                        : wr >= 70
                        ? 'bg-emerald-500/25 border-emerald-500/50 text-emerald-300'
                        : wr >= 50
                        ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                        : 'bg-rose-500/20 border-rose-500/40 text-rose-300';
                    return (
                      <div
                        key={`${wdIdx}_${hbIdx}`}
                        className={`rounded-xl border p-2.5 text-center ${toneClass}`}
                      >
                        <div className="font-black text-xs">{wr !== null ? `${wr}%` : '--'}</div>
                        <div className="text-[10px] opacity-80">{cell.total} sig</div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
