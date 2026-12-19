import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Zap,
  BarChart2,
  Award,
} from 'lucide-react';
import { IndicatorDefinition } from '../utils/indicatorRegistry';
import { inferParticipatingIndicators } from '../utils/indicatorPerformanceStore';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import {
  TodayPortfolioClassification,
  formatBstDateKey,
  getBstDateInfo,
  getBstMonthInfo,
  groupSignalsByBstDate,
} from '../services/globalPortfolioSync';

export interface IndicatorHistoryDashboardProps {
  indicator: IndicatorDefinition;
  signals: CentralSignalRecord[];
  enabledMap: Record<string, boolean>;
  livePrices?: Record<string, number>;
  discoveredPairs?: DiscoveredPair[];
  onSelectSignal?: (sig: CentralSignalRecord) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_FULL = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function buildIndicatorMatchTokens(indicator: IndicatorDefinition): {
  exactIds: Set<string>;
  phraseTokens: string[];
} {
  const exactIds = new Set<string>();
  const phraseSet = new Set<string>();

  const idNorm = normalizeToken(indicator.id);
  const idCompact = compactToken(indicator.id);
  const rawNameNorm = normalizeToken(indicator.name);
  const baseName = indicator.name.replace(/\([^)]*\)/g, ' ').trim();
  const baseNameNorm = normalizeToken(baseName);

  exactIds.add(indicator.id.toLowerCase());
  exactIds.add(idCompact);
  if (idNorm) phraseSet.add(idNorm);
  if (rawNameNorm) phraseSet.add(rawNameNorm);
  if (baseNameNorm && baseNameNorm.length >= 3) phraseSet.add(baseNameNorm);

  // Strip common prefixes (check_ / ai_) for matching external metadata keys
  const strippedId = indicator.id.toLowerCase().replace(/^(check|ai)_/, '');
  if (strippedId.length >= 3) {
    exactIds.add(strippedId);
    exactIds.add(compactToken(strippedId));
    phraseSet.add(normalizeToken(strippedId));
  }

  // Known concise acronyms / aliases for popular indicators
  const aliasMap: Record<string, string[]> = {
    ema_ribbon: ['ema ribbon', 'emaribbon', 'ema 20 50 200', 'ema20'],
    hma_trend: ['hma', 'hull moving average', 'hma trend', 'hma21'],
    supertrend: ['supertrend', 'super trend'],
    adx_filter: ['adx', 'adx14', 'adx 14', 'dmi', 'adx dmi'],
    ichimoku: ['ichimoku', 'kumo cloud', 'tk cross'],
    ker_14: ['ker', 'kaufman efficiency'],
    rsi_14: ['rsi', 'rsi14', 'rsi 14', 'relative strength index'],
    stoch_rsi: ['stoch rsi', 'stochastic rsi', 'stochrsi'],
    macd_12_26_9: ['macd'],
    cci_20: ['cci', 'commodity channel index'],
    williams_r: ['williams r', 'williams %r', 'willr'],
    mfi_14: ['mfi', 'money flow index'],
    rsi_macd_div: ['divergence', 'rsi macd div'],
    ttm_squeeze: ['ttm squeeze', 'squeeze'],
    choppiness_14: ['choppiness', 'chop 14', 'chop14'],
    zscore_20: ['z score', 'zscore', 'z-score'],
    atr_sizing: ['atr', 'atr14', 'atr 14', 'average true range'],
    vwap_vol: ['vwap', 'volume vs 20 sma'],
    vpvr_profile: ['vpvr', 'volume profile', 'poc'],
    cvd_obv: ['cvd', 'obv'],
    delta_river: ['delta river', 'net delta'],
    footprint_imbalance: ['footprint imbalance', 'stacked imbalance', '300%'],
    footprint_absorption: ['orderflowabsorption', 'orderflow absorption', 'absorption', 'trapped', 'trapped traders'],
    smc_structure: ['bos', 'choch', 'market structure', 'smc structure'],
    smc_zones: ['order block', 'fair value gap', 'fvg', 'smc zones'],
    price_action_sweep: ['liquidity sweep', 'wick guard'],
    daily_weekly_pivots: ['pivots', 'institutional pivots'],
    rs_vs_btc: ['relative strength vs btc', 'rs vs btc'],
    ai_garch_liq: ['garch', 'garch liq', 'garchvolatility', 'liquidation cluster', 'ai volatility'],
    check_pdh_pdl: ['pdh pdl', 'pdh/pdl', 'pdhpdlsweepguard', 'liquidity sweep guard'],
  };

  for (const alias of aliasMap[indicator.id] || []) {
    phraseSet.add(normalizeToken(alias));
    exactIds.add(compactToken(alias));
  }

  return {
    exactIds,
    phraseTokens: Array.from(phraseSet).filter((p) => p.length >= 3),
  };
}

function matchesIndicatorText(
  candidate: unknown,
  tokens: { exactIds: Set<string>; phraseTokens: string[] }
): boolean {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  const compact = compactToken(trimmed);
  if (tokens.exactIds.has(lower) || tokens.exactIds.has(compact)) {
    return true;
  }

  const normalized = normalizeToken(trimmed);
  if (!normalized) return false;
  const padded = ` ${normalized} `;
  return tokens.phraseTokens.some((phrase) => padded.includes(` ${phrase} `));
}

function isVoteAligned(voteRaw: unknown, targetVote: 'BULLISH' | 'BEARISH'): boolean {
  if (voteRaw === true) return true;
  if (voteRaw === false || voteRaw == null) return false;
  if (typeof voteRaw === 'number') {
    return targetVote === 'BULLISH' ? voteRaw > 0 : voteRaw < 0;
  }
  if (typeof voteRaw === 'string') {
    const v = voteRaw.toUpperCase();
    if (
      v === 'BLOCKED' ||
      v === 'GUARD_BLOCK' ||
      v === 'HIGH_VOL_CLUSTER' ||
      v === 'NEUTRAL_TANGLED' ||
      v === 'SKIP' ||
      v === 'FAIL' ||
      v === 'REJECTED'
    ) {
      return false;
    }
    if (/GUARD_PASS|PASS|CLEAR|NEUTRAL|NORMAL|COMPRESSION|NONE/.test(v)) {
      return true;
    }
    if (targetVote === 'BULLISH') {
      return /BULL|LONG|BUY|CONFIRM|ALIGN|UP|TRUE/.test(v);
    }
    return /BEAR|SHORT|SELL|CONFIRM|ALIGN|DOWN|TRUE/.test(v);
  }
  if (typeof voteRaw === 'object') {
    const obj = voteRaw as Record<string, unknown>;
    if (obj.isAllowed === false || obj.blocked === true || obj.passed === false) return false;
    const dir = obj.vote ?? obj.signal ?? obj.direction ?? obj.bias ?? obj.status ?? obj.classification ?? obj.state;
    if (dir !== undefined) return isVoteAligned(dir, targetVote);
    if (obj.confirmed === true || obj.passed === true || obj.aligned === true) return true;
  }
  return false;
}

function checkMetadataCollection(
  source: unknown,
  tokens: { exactIds: Set<string>; phraseTokens: string[] },
  targetVote: 'BULLISH' | 'BEARISH',
  requireAlignment: boolean
): { hasData: boolean; matched: boolean } {
  if (!source) return { hasData: false, matched: false };

  if (Array.isArray(source)) {
    if (source.length === 0) return { hasData: false, matched: false };
    let matched = false;
    for (const item of source) {
      if (typeof item === 'string') {
        if (matchesIndicatorText(item, tokens)) {
          matched = true;
          break;
        }
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const keyHit =
          matchesIndicatorText(rec.id, tokens) ||
          matchesIndicatorText(rec.key, tokens) ||
          matchesIndicatorText(rec.indicatorId, tokens) ||
          matchesIndicatorText(rec.name, tokens) ||
          matchesIndicatorText(rec.label, tokens);
        if (keyHit) {
          if (!requireAlignment) {
            matched = true;
            break;
          }
          const hasExplicitVote =
            rec.signal !== undefined ||
            rec.vote !== undefined ||
            rec.direction !== undefined ||
            rec.status !== undefined ||
            rec.classification !== undefined ||
            rec.passed !== undefined ||
            rec.confirmed !== undefined ||
            rec.aligned !== undefined;
          if (!hasExplicitVote || isVoteAligned(rec, targetVote)) {
            matched = true;
            break;
          }
        }
      }
    }
    return { hasData: true, matched };
  }

  if (typeof source === 'object') {
    const entries = Object.entries(source as Record<string, unknown>);
    if (entries.length === 0) return { hasData: false, matched: false };
    let matched = false;
    for (const [k, v] of entries) {
      if (matchesIndicatorText(k, tokens)) {
        if (!requireAlignment || isVoteAligned(v, targetVote)) {
          matched = true;
          break;
        }
      }
    }
    return { hasData: true, matched };
  }

  return { hasData: false, matched: false };
}

/**
 * Checks whether a real Firestore signal was triggered/confirmed by `indicator`.
 * Prioritizes explicit generation-time metadata (`entryIndicatorSnapshot`,
 * `confirmedIndicators`, `indicators`, `indicatorVotes`, `audit`), then falls back
 * to deterministic inference for legacy/server signals without explicit snapshots.
 */
function doesSignalMatchIndicator(
  signal: CentralSignalRecord,
  indicator: IndicatorDefinition,
  enabledMap: Record<string, boolean>,
  tokens: { exactIds: Set<string>; phraseTokens: string[] }
): boolean {
  const targetVote: 'BULLISH' | 'BEARISH' = signal.direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const raw = signal as unknown as Record<string, unknown>;

  const isGuardIndicator =
    indicator.id === 'ai_garch_liq' ||
    indicator.id === 'check_pdh_pdl' ||
    indicator.id === 'footprint_absorption';

  let sawFullSnapshot = false;
  let explicitlyPresentAndRejected = false;

  // 1. Canonical generation-time snapshot stored on CentralSignalRecord
  if (Array.isArray(signal.entryIndicatorSnapshot) && signal.entryIndicatorSnapshot.length > 0) {
    sawFullSnapshot = true;
    const enabledSet = signal.enabledIndicatorIdsAtEntry?.length
      ? new Set(signal.enabledIndicatorIdsAtEntry)
      : null;
    for (const item of signal.entryIndicatorSnapshot) {
      const keyHit =
        matchesIndicatorText(item.id, tokens) || matchesIndicatorText(item.name, tokens);
      if (keyHit) {
        const wasEnabled = enabledSet ? enabledSet.has(item.id) : true;
        if (wasEnabled && (item.signal === targetVote || (isGuardIndicator && item.signal !== 'BLOCKED'))) {
          return true;
        }
        explicitlyPresentAndRejected = true;
      }
    }
  }

  // 2. Explicit `confirmedIndicators`, `indicators`, `indicatorVotes` fields (if present in Firestore doc)
  const confirmedCheck = checkMetadataCollection(raw.confirmedIndicators, tokens, targetVote, false);
  if (confirmedCheck.hasData && confirmedCheck.matched) return true;

  const indicatorsCheck = checkMetadataCollection(raw.indicators, tokens, targetVote, true);
  if (indicatorsCheck.hasData) {
    if (indicatorsCheck.matched) return true;
    if (checkMetadataCollection(raw.indicators, tokens, targetVote, false).matched) {
      explicitlyPresentAndRejected = true;
    }
  }

  const votesCheck = checkMetadataCollection(raw.indicatorVotes, tokens, targetVote, true);
  if (votesCheck.hasData) {
    if (votesCheck.matched) return true;
    if (checkMetadataCollection(raw.indicatorVotes, tokens, targetVote, false).matched) {
      explicitlyPresentAndRejected = true;
    }
  }

  // 3. Explicit `audit` object (e.g., post-mortem / entry audit metadata)
  if (raw.audit && typeof raw.audit === 'object') {
    const audit = raw.audit as Record<string, unknown>;
    const auditConfirmed = checkMetadataCollection(audit.confirmedIndicators, tokens, targetVote, false);
    const auditIndicators = checkMetadataCollection(audit.indicators, tokens, targetVote, true);
    const auditVotes = checkMetadataCollection(audit.indicatorVotes, tokens, targetVote, true);
    if (auditConfirmed.matched || auditIndicators.matched || auditVotes.matched) {
      return true;
    }
  }

  // Only short-circuit when a full entry snapshot existed or this specific indicator was explicitly recorded as blocked/non-aligned
  if (sawFullSnapshot || explicitlyPresentAndRejected) {
    return false;
  }

  // 4. Special handling for scanner.js ADX/DMI audit metadata saved directly on Firestore signal docs
  if (indicator.id === 'adx_filter') {
    const entryAdx = Number(raw.entryAdx);
    const plusDi = Number(raw.entryPlusDI);
    const minusDi = Number(raw.entryMinusDI);
    const threshold = Number(raw.adxThresholdUsed) || 22;
    if (Number.isFinite(entryAdx) && entryAdx > 0) {
      const dirOk =
        Number.isFinite(plusDi) && Number.isFinite(minusDi)
          ? signal.direction === 'LONG'
            ? plusDi > minusDi
            : minusDi > plusDi
          : true;
      return entryAdx >= threshold && dirOk;
    }
  }

  // 5. Fallback deterministic reconstruction for legacy/server signals
  const inferred = inferParticipatingIndicators(signal, enabledMap);
  return inferred.includes(indicator.id);
}

function formatPairDisplay(sym: string): string {
  const upper = sym.toUpperCase();
  return upper.endsWith('USDT') ? `${upper.slice(0, -4)}/USDT` : upper;
}

export const IndicatorHistoryDashboard: React.FC<IndicatorHistoryDashboardProps> = ({
  indicator,
  signals,
  enabledMap,
  livePrices,
  discoveredPairs = [],
  onSelectSignal,
}) => {
  const userPickedDateRef = useRef(false);

  const matchTokens = useMemo(() => buildIndicatorMatchTokens(indicator), [indicator]);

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

  // Filter real Firestore signals strictly for this indicator
  const matchedSignals = useMemo(() => {
    if (!signals || signals.length === 0) return [];
    return signals.filter((sig) =>
      doesSignalMatchIndicator(sig, indicator, enabledMap, matchTokens)
    );
  }, [signals, indicator, enabledMap, matchTokens]);

  // Canonical BST grouping & WIN_10 / LOSS / PENDING classification (identical to main CalendarAnalyticsPanel)
  const groupedSignals = useMemo(
    () =>
      groupSignalsByBstDate(matchedSignals, {
        livePrices,
        discoveredPriceMap,
      }),
    [matchedSignals, livePrices, discoveredPriceMap]
  );

  const evaluatedSignals = groupedSignals.evaluated;

  // Anchor default month/day to the latest matching signal in canonical Asia/Dhaka (BST, UTC+6)
  const latestSignalBst = useMemo(() => {
    if (evaluatedSignals.length === 0) return getBstDateInfo(Date.now());
    const maxTs = evaluatedSignals.reduce((max, item) => {
      const ts = Number(item.sig.createdAt) || 0;
      return ts > max ? ts : max;
    }, 0);
    return getBstDateInfo(maxTs > 0 ? maxTs : Date.now());
  }, [evaluatedSignals]);

  const [selectedYearMonth, setSelectedYearMonth] = useState<{ year: number; month: number }>(() => ({
    year: latestSignalBst.year,
    month: latestSignalBst.month,
  }));
  const [selectedDay, setSelectedDay] = useState<number>(() => latestSignalBst.day);

  // Reset to latest signal date when switching indicators
  useEffect(() => {
    userPickedDateRef.current = false;
    setSelectedYearMonth({
      year: latestSignalBst.year,
      month: latestSignalBst.month,
    });
    setSelectedDay(latestSignalBst.day);
  }, [indicator.id, latestSignalBst.year, latestSignalBst.month, latestSignalBst.day]);

  const { year, month } = selectedYearMonth;
  const monthName = MONTH_NAMES[month];
  const monthShort = monthName.slice(0, 3);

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

  // Month-scoped signals for this indicator
  const monthSignals = useMemo(
    () => evaluatedSignals.filter(({ bst }) => bst.year === year && bst.month === month),
    [evaluatedSignals, year, month]
  );

  // Accurate live stats strictly for this indicator
  const totalSignals = evaluatedSignals.length;
  const monthSignalsCount = monthSignals.length;
  const wins10Pct = monthSignals.filter((item) => item.info.bucket === 'WIN_10').length;
  const losses = monthSignals.filter((item) => item.info.bucket === 'LOSS').length;
  const openSignals = monthSignals.filter((item) => item.info.bucket === 'PENDING').length;
  const resolvedWins = wins10Pct + losses;
  const winRatePct = resolvedWins > 0 ? (wins10Pct / resolvedWins) * 100 : 0;

  // Horizontal green / red / yellow progress bar shares
  const barTotal = wins10Pct + losses + openSignals;
  const winBarPct = barTotal > 0 ? (wins10Pct / barTotal) * 100 : 0;
  const lossBarPct = barTotal > 0 ? (losses / barTotal) * 100 : 0;
  const openBarPct = barTotal > 0 ? (openSignals / barTotal) * 100 : 0;

  const { daysInMonth, firstDayOfWeek } = useMemo(
    () => getBstMonthInfo(year, month),
    [year, month]
  );

  const dayStatsMap = useMemo(() => {
    const map: Record<
      number,
      {
        dateKey: string;
        items: Array<{
          sig: CentralSignalRecord;
          info: TodayPortfolioClassification;
          bst: ReturnType<typeof getBstDateInfo>;
        }>;
        total: number;
        wins: number;
        losses: number;
        pending: number;
        resolvedCount: number;
      }
    > = {};

    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = formatBstDateKey(year, month, d);
      const dayStats = groupedSignals.byDate[dateKey];
      const items = dayStats
        ? dayStats.signals
            .slice()
            .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
            .map((sig) => ({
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
      };
    }
    return map;
  }, [groupedSignals, year, month, daysInMonth]);

  const clampedSelectedDay = Math.min(Math.max(1, selectedDay), daysInMonth);
  const selectedDayData = dayStatsMap[clampedSelectedDay] || {
    dateKey: formatBstDateKey(year, month, clampedSelectedDay),
    items: [],
    total: 0,
    wins: 0,
    losses: 0,
    pending: 0,
    resolvedCount: 0,
  };
  const weekdayIdx = new Date(Date.UTC(year, month, clampedSelectedDay)).getUTCDay();
  const weekdayName = WEEKDAYS_FULL[weekdayIdx];
  const selectedDayWr =
    selectedDayData.resolvedCount > 0
      ? (selectedDayData.wins / selectedDayData.resolvedCount) * 100
      : null;

  return (
    <div className="space-y-4 text-slate-100 font-sans">
      {/* 1. Month Selector Header (Exact match to main CalendarAnalyticsPanel) */}
      <div className="flex items-center justify-between px-1">
        <button
          type="button"
          onClick={handlePrevMonth}
          aria-label="Previous month"
          className="w-9 h-9 rounded-xl bg-[#121824] hover:bg-[#1a2333] border border-slate-800 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-base sm:text-lg font-black text-white tracking-wide">
          <CalendarIcon className="w-5 h-5 text-emerald-400" />
          <span>
            {monthName} {year}
          </span>
          <span className="text-[10px] font-mono text-slate-400 font-semibold">(BST)</span>
        </div>
        <button
          type="button"
          onClick={handleNextMonth}
          aria-label="Next month"
          className="w-9 h-9 rounded-xl bg-[#121824] hover:bg-[#1a2333] border border-slate-800 text-slate-300 flex items-center justify-center transition-all cursor-pointer"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* 2. Top 3 Summary Cards (Exact match to History/Analytics View) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 font-mono">
        {/* Card 1 — Win Rate (10%+ ROI) */}
        <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">Win Rate (10%+ ROI)</span>
            </div>
            <div className="text-3xl font-black text-white tracking-tight tabular-nums">
              {winRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {wins10Pct}/{resolvedWins} Resolved Wins
            </div>
          </div>
          <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
            <svg className="w-12 h-12 transform -rotate-90" aria-hidden="true">
              <circle cx="24" cy="24" r="20" stroke="#1e293b" strokeWidth="4" fill="none" />
              <circle
                cx="24"
                cy="24"
                r="20"
                stroke="#34d399"
                strokeWidth="4"
                fill="none"
                strokeDasharray={125.6}
                strokeDashoffset={125.6 - (125.6 * Math.max(0, Math.min(100, winRatePct))) / 100}
                strokeLinecap="round"
                className="transition-all duration-300"
              />
            </svg>
          </div>
        </div>

        {/* Card 2 — Signals */}
        <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Signals</span>
            </div>
            <div className="text-3xl font-black text-white tracking-tight tabular-nums">
              {totalSignals} <span className="text-xs font-normal text-slate-400">Total</span>
            </div>
            <div className="text-[11px] text-emerald-400 font-bold tabular-nums">
              {monthSignalsCount} in {monthShort}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
            <BarChart2 className="w-5 h-5" />
          </div>
        </div>

        {/* Card 3 — 10%+ ROI / Loss / Pending */}
        <div className="bg-[#121722] border border-slate-800/90 p-5 rounded-2xl shadow-xl space-y-2.5 flex flex-col justify-between">
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400 font-sans flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">10%+ ROI / Loss / Pending</span>
            </div>
            <div className="text-lg sm:text-xl font-black text-white tracking-tight tabular-nums">
              <span className="text-emerald-400">{wins10Pct} Win</span>{' '}
              <span className="text-slate-600">/</span>{' '}
              <span className="text-rose-400">{losses} Loss</span>{' '}
              <span className="text-slate-600">/</span>{' '}
              <span className="text-amber-400">{openSignals} Open</span>
            </div>
          </div>
          {/* Horizontal Green / Red / Yellow Progress Bar */}
          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
            {barTotal > 0 ? (
              <>
                {winBarPct > 0 && (
                  <div
                    className="bg-emerald-400 h-full transition-all duration-300"
                    style={{ width: `${winBarPct}%` }}
                  />
                )}
                {lossBarPct > 0 && (
                  <div
                    className="bg-rose-500 h-full transition-all duration-300"
                    style={{ width: `${lossBarPct}%` }}
                  />
                )}
                {openBarPct > 0 && (
                  <div
                    className="bg-amber-400 h-full transition-all duration-300"
                    style={{ width: `${openBarPct}%` }}
                  />
                )}
              </>
            ) : (
              <div className="bg-slate-700/70 h-full w-full" />
            )}
          </div>
        </div>
      </div>

      {/* 3. Monthly Calendar Grid (Sun–Sat) */}
      <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-2.5 sm:p-5 shadow-2xl space-y-3">
        {/* Weekdays header */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-[11px] sm:text-xs font-bold text-slate-400 pb-2 border-b border-slate-800/60">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        {/* Days grid */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {Array.from({ length: firstDayOfWeek }).map((_, i) => (
            <div
              key={`pad_${i}`}
              className="h-14 sm:h-20 opacity-25 rounded-xl sm:rounded-2xl bg-[#111722]/40"
            />
          ))}

          {Array.from({ length: daysInMonth }).map((_, i) => {
            const dayNum = i + 1;
            const dStats = dayStatsMap[dayNum];
            const hasSignals = Boolean(dStats && dStats.total > 0);
            const dayResolved = dStats ? dStats.wins + dStats.losses : 0;
            const dayWr = dayResolved > 0 ? Math.round((dStats.wins / dayResolved) * 100) : null;
            const isSelected = clampedSelectedDay === dayNum;

            return (
              <button
                key={`day_${dayNum}`}
                type="button"
                onClick={() => {
                  userPickedDateRef.current = true;
                  setSelectedDay(dayNum);
                }}
                className={`h-14 sm:h-20 rounded-xl sm:rounded-2xl p-1.5 sm:p-2.5 overflow-hidden flex flex-col justify-between transition-all cursor-pointer text-left ${
                  isSelected
                    ? 'bg-[#10202E] border-2 border-emerald-400 shadow-lg shadow-emerald-500/20'
                    : dayResolved > 0
                    ? 'bg-[#121824] hover:bg-[#172031] border border-emerald-500/25'
                    : hasSignals
                    ? 'bg-[#121824] hover:bg-[#172031] border border-slate-800'
                    : 'bg-[#0B0E17] border border-slate-900 opacity-60 hover:opacity-85'
                }`}
              >
                <span
                  className={`text-xs sm:text-sm font-black leading-none tabular-nums ${
                    isSelected
                      ? 'text-emerald-400'
                      : hasSignals
                      ? 'text-slate-100'
                      : 'text-slate-600'
                  }`}
                >
                  {dayNum}
                </span>

                {hasSignals ? (
                  <div className="w-full flex items-baseline justify-between gap-1 font-mono tabular-nums">
                    <span
                      className={`text-[10px] sm:text-xs font-extrabold leading-none truncate ${
                        dayWr === null
                          ? 'text-amber-300'
                          : dayWr >= 50
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {dayWr !== null ? `${dayWr}%` : 'Open'}
                    </span>
                    <span className="hidden sm:inline text-[9px] text-slate-500 font-semibold">
                      {dStats.total}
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

      {/* 4. Selected Date Signal List (Compact list: pair, LONG/SHORT, outcome badge) */}
      <div className="bg-[#0D121D] border border-slate-800/90 rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 pb-3 border-b border-slate-800/80">
          <div>
            <h4 className="text-sm sm:text-base font-black text-white">
              {weekdayName}, {clampedSelectedDay} {monthName} {year}
            </h4>
            <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
              {selectedDayData.dateKey} (BST) · {selectedDayData.total}{' '}
              {selectedDayData.total === 1 ? 'signal' : 'signals'}
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-300">
            <span className="text-slate-400">Day Win Rate:</span>{' '}
            <strong
              className={
                selectedDayWr === null
                  ? 'text-slate-400'
                  : selectedDayWr >= 50
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              {selectedDayWr !== null ? `${selectedDayWr.toFixed(0)}%` : '--'}
            </strong>
            <span className="text-slate-600 mx-1.5" aria-hidden="true">·</span>
            <span className="text-slate-400">
              {selectedDayData.wins}/{selectedDayData.resolvedCount} Resolved
            </span>
          </div>
        </div>

        {selectedDayData.items.length === 0 ? (
          <div className="py-6 text-center text-xs font-mono text-slate-500">
            No signals confirmed by {indicator.name} on {selectedDayData.dateKey} (BST).
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {selectedDayData.items.map(({ sig, info, bst }) => {
              const isLong = sig.direction === 'LONG';
              const entry = Number(sig.entryPrice || sig.entry || 0);
              const lev = Number(sig.recommendedLeverage || 10);
              const isWin = info.bucket === 'WIN_10';
              const isLoss = info.bucket === 'LOSS';
              const badgeLabel = isWin ? '10%+ TP' : isLoss ? 'SL HIT' : 'OPEN';
              const badgeStyle = isWin
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : isLoss
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

              return (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => onSelectSignal?.(sig)}
                  className="w-full text-left py-2.5 px-2 hover:bg-[#121826] rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#131B2C] border border-slate-800 flex items-center justify-center text-white font-black text-[11px] shrink-0">
                      {sig.symbol.slice(0, 3)}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs sm:text-sm font-bold text-white truncate">
                        {formatPairDisplay(sig.symbol)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-1.5 flex-wrap">
                        <span className={isLong ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                          {sig.direction}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{lev}x</span>
                        <span aria-hidden="true">·</span>
                        <span>${formatSignalPrice(entry)}</span>
                        <span aria-hidden="true" className="hidden xs:inline">·</span>
                        <span className="hidden xs:inline">{bst.formattedTime} BST</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                    <span
                      className={`hidden sm:inline text-xs font-bold ${
                        isWin
                          ? 'text-emerald-400'
                          : isLoss
                          ? 'text-rose-400'
                          : info.displayRoiPct >= 0
                          ? 'text-sky-400'
                          : 'text-rose-300'
                      }`}
                    >
                      {info.displayRoiPct >= 0 ? '+' : ''}
                      {info.displayRoiPct.toFixed(1)}%
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold tracking-wide whitespace-nowrap ${badgeStyle}`}
                    >
                      {badgeLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
