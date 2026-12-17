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

export interface CalendarAnalyticsPanelProps {
  signals: CentralSignalRecord[];
  livePrices?: Record<string, number>;
  onSelectSignal: (sig: CentralSignalRecord) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface ComputedSignalOutcome {
  isWin: boolean;
  isLoss: boolean;
  isBreakeven: boolean;
  roiPct: number;
  outcomeLabel: string;
  sparklinePath: string;
}

function evaluateSignalOutcome(
  sig: CentralSignalRecord,
  livePrices?: Record<string, number>
): ComputedSignalOutcome {
  const entry = Number(sig.entryPrice || sig.entry || 0);
  const sl = Number(sig.stopLoss || 0);
  const lev = Math.max(1, Number(sig.recommendedLeverage || 10));
  const isLong = sig.direction === 'LONG';
  const tpTargets = Array.isArray(sig.tpTargets) ? sig.tpTargets : [];
  const hitTps = tpTargets.filter((t) => Boolean(t.hit));
  const highestHitTp = hitTps.length > 0 ? hitTps[hitTps.length - 1] : null;
  const highestTpLevel = hitTps.length > 0 ? Math.max(...hitTps.map((t) => Number(t.level) || 1)) : 0;

  const isWin = sig.signalStatus === 'TP HIT' || hitTps.length > 0;
  const isBreakeven =
    !isWin &&
    ((sig.signalStatus === 'SL HIT' && Boolean(sig.slTrailedToBreakeven)) ||
      (entry > 0 && sl > 0 && Math.abs(sl - entry) / entry < 1e-6 && sig.signalStatus === 'SL HIT'));
  const isLoss = sig.signalStatus === 'SL HIT' && !isWin && !isBreakeven;

  const sym = (sig.symbol || '').toUpperCase();
  const livePx = Number(livePrices?.[sym] || 0);

  let referenceExit = entry;
  if (isWin && highestHitTp && Number(highestHitTp.price) > 0) {
    referenceExit = Number(highestHitTp.price);
  } else if (isLoss) {
    referenceExit = Number(sig.slHitPrice || sl || entry);
  } else if (isBreakeven) {
    referenceExit = entry;
  } else if (livePx > 0) {
    referenceExit = livePx;
  }

  let rawPct = 0;
  if (entry > 0 && referenceExit > 0) {
    rawPct = isLong
      ? ((referenceExit - entry) / entry) * 100
      : ((entry - referenceExit) / entry) * 100;
  }
  const roiPct = Number((rawPct * lev).toFixed(1));

  let outcomeLabel = 'ACTIVE';
  if (isWin) {
    outcomeLabel = highestTpLevel > 0 ? `TP${highestTpLevel} HIT (Win)` : 'TP HIT (Win)';
  } else if (isBreakeven) {
    outcomeLabel = 'BREAKEVEN (BE)';
  } else if (isLoss) {
    outcomeLabel = 'SL HIT (Loss)';
  } else if (sig.signalStatus === 'EXPIRED') {
    outcomeLabel = 'EXPIRED';
  } else if (sig.signalStatus === 'REJECTED') {
    outcomeLabel = 'FILTERED';
  }

  // Deterministic sparkline trajectory based on real ROI & status (no random mock numbers)
  const sparklinePath = isLoss
    ? 'M 0 10 L 18 14 L 36 11 L 56 22 L 80 27'
    : isBreakeven
    ? 'M 0 18 L 20 12 L 42 15 L 62 16 L 80 16'
    : roiPct >= 0
    ? 'M 0 26 L 20 20 L 40 15 L 60 9 L 80 4'
    : 'M 0 12 L 22 15 L 44 18 L 62 20 L 80 22';

  return {
    isWin,
    isLoss,
    isBreakeven,
    roiPct,
    outcomeLabel,
    sparklinePath,
  };
}

export const CalendarAnalyticsPanel: React.FC<CalendarAnalyticsPanelProps> = ({
  signals,
  livePrices,
  onSelectSignal,
}) => {
  const [subTab, setSubTab] = useState<'calendar' | 'insights' | 'heatmap'>('calendar');
  const userPickedDateRef = useRef(false);

  const latestSignalDate = useMemo(() => {
    if (!signals || signals.length === 0) return new Date();
    const maxTs = signals.reduce((max, s) => {
      const ts = Number(s.createdAt) || 0;
      return ts > max ? ts : max;
    }, 0);
    return maxTs > 0 ? new Date(maxTs) : new Date();
  }, [signals]);

  const [currentDate, setCurrentDate] = useState<Date>(
    () => new Date(latestSignalDate.getFullYear(), latestSignalDate.getMonth(), 1)
  );
  const [selectedDay, setSelectedDay] = useState<number>(() => latestSignalDate.getDate());

  useEffect(() => {
    if (!userPickedDateRef.current && signals.length > 0) {
      setCurrentDate(new Date(latestSignalDate.getFullYear(), latestSignalDate.getMonth(), 1));
      setSelectedDay(latestSignalDate.getDate());
    }
  }, [signals.length, latestSignalDate]);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const prevMonthDate = new Date(year, month - 1, 1);
  const prevMonthYear = prevMonthDate.getFullYear();
  const prevMonthIdx = prevMonthDate.getMonth();
  const prevMonthShort = MONTH_NAMES[prevMonthIdx].slice(0, 3);

  const handlePrevMonth = () => {
    userPickedDateRef.current = true;
    const next = new Date(year, month - 1, 1);
    setCurrentDate(next);
    const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  const handleNextMonth = () => {
    userPickedDateRef.current = true;
    const next = new Date(year, month + 1, 1);
    setCurrentDate(next);
    const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  // Evaluate all signals using livePrices + TP/SL history
  const evaluatedSignals = useMemo(
    () =>
      signals.map((sig) => ({
        sig,
        outcome: evaluateSignalOutcome(sig, livePrices),
        dt: new Date(sig.createdAt || Date.now()),
      })),
    [signals, livePrices]
  );

  // Month-scoped signals & previous-month signals for accurate calendar summary cards
  const monthSignals = useMemo(
    () =>
      evaluatedSignals.filter(
        ({ dt }) => dt.getFullYear() === year && dt.getMonth() === month
      ),
    [evaluatedSignals, year, month]
  );

  const prevMonthSignalsCount = useMemo(
    () =>
      evaluatedSignals.filter(
        ({ dt }) => dt.getFullYear() === prevMonthYear && dt.getMonth() === prevMonthIdx
      ).length,
    [evaluatedSignals, prevMonthYear, prevMonthIdx]
  );

  // Use selected month if it has signals, otherwise fall back to overall dataset count for clarity
  const summarySource = monthSignals.length > 0 ? monthSignals : evaluatedSignals;
  const totalSignalsCount = monthSignals.length;
  const winsCount = summarySource.filter((item) => item.outcome.isWin).length;
  const lossesCount = summarySource.filter((item) => item.outcome.isLoss).length;
  const resolvedTotal = winsCount + lossesCount;
  const overallWinRate = resolvedTotal > 0 ? (winsCount / resolvedTotal) * 100 : 0;

  const monthDeltaPct = useMemo(() => {
    if (prevMonthSignalsCount === 0) {
      return totalSignalsCount > 0 ? `${totalSignalsCount} in ${MONTH_NAMES[month].slice(0, 3)}` : `0 vs ${prevMonthShort}`;
    }
    const diffPct = Math.round(((totalSignalsCount - prevMonthSignalsCount) / prevMonthSignalsCount) * 100);
    return `${diffPct >= 0 ? '+' : ''}${diffPct}% vs ${prevMonthShort}`;
  }, [totalSignalsCount, prevMonthSignalsCount, month, prevMonthShort]);

  // Days in month
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay();

  // Map signals to calendar days
  const dayStatsMap = useMemo(() => {
    const map: Record<
      number,
      {
        items: Array<{ sig: CentralSignalRecord; outcome: ComputedSignalOutcome }>;
        wins: number;
        losses: number;
      }
    > = {};
    for (let d = 1; d <= daysInMonth; d++) {
      map[d] = { items: [], wins: 0, losses: 0 };
    }

    for (const item of monthSignals) {
      const d = item.dt.getDate();
      if (map[d]) {
        map[d].items.push({ sig: item.sig, outcome: item.outcome });
        if (item.outcome.isWin) map[d].wins += 1;
        else if (item.outcome.isLoss) map[d].losses += 1;
      }
    }
    return map;
  }, [monthSignals, daysInMonth]);

  // Selected day signals
  const clampedSelectedDay = Math.min(Math.max(1, selectedDay), daysInMonth);
  const selectedDayData = dayStatsMap[clampedSelectedDay] || { items: [], wins: 0, losses: 0 };
  const selectedDayDateObj = new Date(year, month, clampedSelectedDay);
  const weekdayName = selectedDayDateObj.toLocaleDateString('en-US', { weekday: 'long' });
  const monthName = MONTH_NAMES[month];

  const selectedWins = selectedDayData.wins;
  const selectedLosses = selectedDayData.losses;
  const selectedResolved = selectedWins + selectedLosses;
  const selectedWinRate = selectedResolved > 0 ? (selectedWins / selectedResolved) * 100 : 0;

  const selectedAvgRoi = useMemo(() => {
    if (selectedDayData.items.length === 0) return '0.0%';
    const avg =
      selectedDayData.items.reduce((acc, item) => acc + item.outcome.roiPct, 0) /
      selectedDayData.items.length;
    return `${avg >= 0 ? '+' : ''}${avg.toFixed(1)}%`;
  }, [selectedDayData.items]);

  // Live Insights computations
  const insightsData = useMemo(() => {
    const longs = evaluatedSignals.filter((i) => i.sig.direction === 'LONG');
    const shorts = evaluatedSignals.filter((i) => i.sig.direction === 'SHORT');
    const longWins = longs.filter((i) => i.outcome.isWin).length;
    const longLosses = longs.filter((i) => i.outcome.isLoss).length;
    const shortWins = shorts.filter((i) => i.outcome.isWin).length;
    const shortLosses = shorts.filter((i) => i.outcome.isLoss).length;

    const grossWinRoi = evaluatedSignals
      .filter((i) => i.outcome.roiPct > 0)
      .reduce((acc, i) => acc + i.outcome.roiPct, 0);
    const grossLossRoi = Math.abs(
      evaluatedSignals
        .filter((i) => i.outcome.roiPct < 0)
        .reduce((acc, i) => acc + i.outcome.roiPct, 0)
    );
    const profitFactor = grossLossRoi > 0 ? grossWinRoi / grossLossRoi : grossWinRoi > 0 ? grossWinRoi : 0;
    const expectancy =
      evaluatedSignals.length > 0
        ? evaluatedSignals.reduce((acc, i) => acc + i.outcome.roiPct, 0) / evaluatedSignals.length
        : 0;

    // Pair performance breakdown
    const pairMap = new Map<string, { total: number; wins: number; losses: number; totalRoi: number }>();
    for (const item of evaluatedSignals) {
      const sym = item.sig.symbol;
      const cur = pairMap.get(sym) || { total: 0, wins: 0, losses: 0, totalRoi: 0 };
      cur.total += 1;
      if (item.outcome.isWin) cur.wins += 1;
      if (item.outcome.isLoss) cur.losses += 1;
      cur.totalRoi += item.outcome.roiPct;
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

  // Live Heatmap (Weekday x 4-hour bucket)
  const heatmapData = useMemo(() => {
    const hourBuckets = ['00-04', '04-08', '08-12', '12-16', '16-20', '20-24'];
    const grid: Array<Array<{ wins: number; losses: number; total: number }>> = Array.from(
      { length: 7 },
      () => Array.from({ length: 6 }, () => ({ wins: 0, losses: 0, total: 0 }))
    );

    for (const item of evaluatedSignals) {
      const wd = item.dt.getDay();
      const hb = Math.min(5, Math.floor(item.dt.getHours() / 4));
      grid[wd][hb].total += 1;
      if (item.outcome.isWin) grid[wd][hb].wins += 1;
      else if (item.outcome.isLoss) grid[wd][hb].losses += 1;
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
            </div>
            <button
              type="button"
              onClick={handleNextMonth}
              className="w-9 h-9 rounded-xl bg-[#121824] hover:bg-[#1a2333] border border-slate-800 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* 3. Top 3 Summary Cards (100% Real-Time Ledger Data) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono">
            {/* Card 1: Win Rate */}
            <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl flex items-center justify-between">
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Win Rate</span>
                </div>
                <div className="text-3xl font-black text-white tracking-tight">
                  {overallWinRate.toFixed(1)}%
                </div>
                <div className="text-[11px] text-slate-400">
                  {winsCount}/{resolvedTotal} Wins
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

            {/* Card 3: Profit / SL */}
            <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl space-y-2">
              <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-emerald-400" />
                <span>Profit / SL</span>
              </div>
              <div className="text-2xl font-black text-white tracking-tight">
                <span className="text-emerald-400">{winsCount} TP</span> / <span className="text-rose-400">{lossesCount} SL</span>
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
                const stats = dayStatsMap[dayNum] || { items: [], wins: 0, losses: 0 };
                const hasSignals = stats.items.length > 0;
                const dayResolved = stats.wins + stats.losses;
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
                    className={`h-14 sm:h-24 rounded-xl sm:rounded-2xl p-1 sm:p-2 overflow-hidden flex flex-col justify-between transition-all cursor-pointer text-left ${
                      isSelected
                        ? 'bg-[#10202E] border-2 border-emerald-400 shadow-lg shadow-emerald-500/20'
                        : hasSignals
                        ? 'bg-[#121824] hover:bg-[#172031] border border-slate-800'
                        : 'bg-[#0B0E17] border border-slate-900 opacity-60'
                    }`}
                  >
                    {/* Mobile Compact Cell Layout: Date + Single Clean Badge/Dot Only (Zero Overflow) */}
                    <div className="flex sm:hidden flex-col items-center justify-between w-full h-full py-0.5">
                      <span
                        className={`text-[11px] font-black leading-none tabular-nums ${
                          isSelected ? 'text-emerald-400' : hasSignals ? 'text-slate-100' : 'text-slate-600'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {hasSignals ? (
                        <span
                          className={`px-1 py-0.5 rounded text-[9px] font-extrabold leading-none tabular-nums max-w-full truncate ${
                            dayWr === null
                              ? 'bg-sky-500/20 text-sky-300'
                              : dayWr >= 50
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {dayWr !== null ? `${dayWr}%` : `${stats.items.length}s`}
                        </span>
                      ) : (
                        <span className="h-3" aria-hidden="true" />
                      )}
                    </div>

                    {/* Desktop / Tablet Cell Layout */}
                    <div className="hidden sm:flex items-center justify-between w-full gap-1">
                      <span
                        className={`text-xs font-black tabular-nums ${
                          isSelected ? 'text-emerald-400' : hasSignals ? 'text-slate-200' : 'text-slate-600'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {hasSignals && (
                        <span
                          className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md border tabular-nums ${
                            dayWr === null
                              ? 'text-slate-300 bg-slate-800/70 border-slate-700'
                              : dayWr >= 50
                              ? 'text-emerald-400 bg-emerald-950/60 border-emerald-500/30'
                              : 'text-rose-400 bg-rose-950/60 border-rose-500/30'
                          }`}
                        >
                          {dayWr !== null ? `${dayWr}% W/R` : '--'}
                        </span>
                      )}
                    </div>

                    {hasSignals && (
                      <div className="hidden sm:block space-y-1">
                        <div className="text-[10px] font-bold text-white flex items-center gap-1 tabular-nums">
                          <Zap className="w-3 h-3 text-sky-400 shrink-0" />
                          <span>{stats.items.length} Sig</span>
                        </div>
                        <div className="flex items-center gap-2 text-[9px] font-mono tabular-nums">
                          <span className="text-emerald-400">● {stats.wins}</span>
                          <span className="text-rose-400">● {stats.losses}</span>
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Selected Day Detailed Breakdown Panel */}
          <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-4 sm:p-6 shadow-2xl space-y-5">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
              <div>
                <h3 className="text-base sm:text-lg font-black text-white">
                  {weekdayName}, {clampedSelectedDay} {monthName} {year}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                  {clampedSelectedDay} {monthName.slice(0, 3)} {year} • Total Signals: {selectedDayData.items.length}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto font-mono text-xs tabular-nums">
                <span className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 font-bold text-center">
                  Signals: {selectedDayData.items.length}
                </span>
                <span className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 font-bold text-center">
                  Wins: {selectedWins} ({selectedWinRate.toFixed(1)}%)
                </span>
                <span className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-300 font-bold text-center">
                  Loss: {selectedLosses}
                </span>
                <span className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-sky-950/60 border border-sky-500/40 text-sky-300 font-bold text-center">
                  Avg ROI: {selectedAvgRoi}
                </span>
              </div>
            </div>

            {selectedDayData.items.length === 0 ? (
              <div className="py-12 text-center text-xs font-mono text-slate-500">
                No signals recorded on this day. Select a highlighted calendar day above to inspect live signal performance.
              </div>
            ) : (
              <div className="space-y-3">
                {selectedDayData.items.map(({ sig, outcome }) => {
                  const isLong = sig.direction === 'LONG';
                  const entry = Number(sig.entryPrice || sig.entry || 0);
                  const lev = Number(sig.recommendedLeverage || 10);
                  const d = new Date(sig.createdAt || Date.now());
                  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  const roiBadge = `${outcome.roiPct >= 0 ? '+' : ''}${outcome.roiPct.toFixed(1)}% ${outcome.isLoss ? 'SL' : 'ROI'}`;

                  return (
                    <div
                      key={sig.id}
                      onClick={() => onSelectSignal(sig)}
                      className="bg-[#121722] hover:bg-[#172031] border border-slate-800/90 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-all cursor-pointer shadow-md"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-sky-500/20 border border-slate-700/80 flex items-center justify-center text-white font-black text-sm shrink-0">
                          {sig.symbol.slice(0, 3)}
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-sm font-extrabold text-white tracking-tight truncate">
                            {sig.symbol.replace(/USDT$/, '')} • {sig.symbol}
                          </div>
                          <div className="text-xs font-mono text-slate-400 flex items-center gap-2 flex-wrap">
                            <span className={isLong ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                              {sig.direction} {lev}x
                            </span>
                            <span>•</span>
                            <span>Entry ${formatSignalPrice(entry)}</span>
                            <span>•</span>
                            <span>{timeStr}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0 w-full sm:w-auto justify-between sm:justify-end">
                        <div className="text-right font-mono">
                          <div
                            className={`text-sm font-extrabold ${
                              outcome.isWin
                                ? 'text-emerald-400'
                                : outcome.isLoss
                                ? 'text-rose-400'
                                : outcome.isBreakeven
                                ? 'text-amber-300'
                                : outcome.roiPct >= 0
                                ? 'text-sky-400'
                                : 'text-rose-300'
                            }`}
                          >
                            {roiBadge}
                          </div>
                          <div
                            className={`inline-block text-[10px] font-bold mt-1 px-2 py-0.5 rounded-md border ${
                              outcome.isWin
                                ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                                : outcome.isLoss
                                ? 'bg-rose-950/70 border-rose-500/40 text-rose-300'
                                : outcome.isBreakeven
                                ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                                : 'bg-sky-950/70 border-sky-500/40 text-sky-300'
                            }`}
                          >
                            {outcome.outcomeLabel}
                          </div>
                        </div>

                        {/* Mini SVG Sparkline */}
                        <div className="w-20 h-9 hidden sm:block">
                          <svg viewBox="0 0 80 32" className="w-full h-full">
                            <path
                              d={outcome.sparklinePath}
                              fill="none"
                              stroke={outcome.isLoss || outcome.roiPct < 0 ? '#fb7185' : '#34d399'}
                              strokeWidth="2.2"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                      </div>
                    </div>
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
              <div className="text-[11px] text-slate-400 font-sans">Profit Factor (ROI)</div>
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
              <div className="text-[11px] text-slate-500 mt-1">Average leveraged ROI</div>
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
              <h2 className="text-lg font-bold text-white">Win Rate Heatmap (Day × Session UTC/Local)</h2>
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
