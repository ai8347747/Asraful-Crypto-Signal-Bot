import React, { useMemo, useState } from 'react';
import {
  Search,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Flame,
} from 'lucide-react';
import {
  CORE_INDICATOR_DEFINITIONS,
  IndicatorDefinition,
  isIndicatorEnabled,
} from '../utils/indicatorRegistry';
import { TechnicalConfluenceReport } from '../utils/technicalEngine';
import { AiIndicatorSuiteResult } from '../utils/aiIndicatorsEngine';
import {
  IndicatorAccuracyStats,
  PersistedIndicatorAccuracyState,
  getIndicatorStats,
  loadIndicatorAccuracyState,
} from '../utils/indicatorPerformanceStore';
import { loadAllIndicatorConfigs } from '../utils/indicatorConfigStore';
import { CentralSignalRecord } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import { IndicatorDetailModal } from './IndicatorDetailModal';

export type IndicatorSortMode =
  | 'default'
  | 'highest_all'
  | 'highest_today'
  | 'lowest_win';

type FilterChipId =
  | 'all'
  | 'top'
  | 'Trend & Moving Averages'
  | 'Oscillators & Volatility'
  | 'Volume, VPVR & Orderflow'
  | 'SMC & Pivots'
  | 'Confluence Checks'
  | 'AI & Quantitative Suite';

export interface IndicatorsTogglePanelProps {
  report: TechnicalConfluenceReport;
  aiSuite?: AiIndicatorSuiteResult;
  enabledMap: Record<string, boolean>;
  accuracyState?: PersistedIndicatorAccuracyState;
  signals?: CentralSignalRecord[];
  livePrices?: Record<string, number>;
  discoveredPairs?: DiscoveredPair[];
  defaultSymbol?: string;
  onToggleIndicator: (id: string) => void;
  onSetAllIndicators: (ids: string[], enabled: boolean) => void;
  onSelectSignal?: (sig: CentralSignalRecord) => void;
}

const SORT_LABELS: Record<IndicatorSortMode, string> = {
  default: 'Default',
  highest_all: 'Highest All-Time Win %',
  highest_today: 'Highest Today Win %',
  lowest_win: 'Lowest Win % (Underperforming)',
};

function getWinPctColor(winPct: number | null): {
  stroke: string;
  text: string;
  glow: string;
} {
  if (winPct === null) {
    return { stroke: '#475569', text: 'text-slate-400', glow: 'rgba(148,163,184,0.15)' };
  }
  if (winPct >= 65) {
    return { stroke: '#10B981', text: 'text-emerald-400', glow: 'rgba(16,185,129,0.28)' };
  }
  if (winPct >= 50) {
    return { stroke: '#F59E0B', text: 'text-amber-400', glow: 'rgba(245,158,11,0.28)' };
  }
  return { stroke: '#F43F5E', text: 'text-rose-400', glow: 'rgba(244,63,94,0.28)' };
}

/**
 * Splits "EMA Ribbon (20 / 50 / 200)" or "ADX (14) Trend Strength (+DI / -DI)"
 * into a bold clean title + concise subtitle matching Bybit Pro / TradingView card hierarchy.
 */
function splitIndicatorTitle(name: string, category: string): {
  title: string;
  subtitle: string;
} {
  const trimmed = name.trim();
  // Pattern: "ADX (14) Trend Strength (+DI / -DI)" -> Title: "ADX (14)", Subtitle: "Trend Strength (+DI / -DI)"
  const parenMidMatch = trimmed.match(/^([^()]+\([^)]+\))\s+(.+)$/);
  if (parenMidMatch) {
    return {
      title: parenMidMatch[1].trim(),
      subtitle: parenMidMatch[2].trim(),
    };
  }
  // Pattern: "Delta River Net Delta & Slope" -> keep concise
  const parenEndMatch = trimmed.match(/^([^(]+)\(([^)]+)\)$/);
  if (parenEndMatch) {
    const base = parenEndMatch[1].trim();
    const inner = parenEndMatch[2].trim();
    // If parenthetical is short numeric parameters (like "20 / 50 / 200" or "10, 3"), keep in title
    if (/^[\d\s,/.-]+$/.test(inner)) {
      return {
        title: trimmed,
        subtitle: category.replace(' & Moving Averages', ' Alignment'),
      };
    }
    return {
      title: base,
      subtitle: inner,
    };
  }
  return {
    title: trimmed,
    subtitle: category,
  };
}

/**
 * Circular SVG Win-Rate Progress Ring (Left of every indicator card)
 */
const WinRateRing: React.FC<{
  winPct: number | null;
  tp: number;
  sl: number;
}> = React.memo(({ winPct, tp, sl }) => {
  const size = 46;
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = winPct !== null ? Math.max(0, Math.min(100, winPct)) : 0;
  const dashOffset = circumference - (pct / 100) * circumference;
  const { stroke, text } = getWinPctColor(winPct);

  return (
    <div
      className="relative flex flex-col items-center justify-center shrink-0"
      title={`All-Time: ${winPct !== null ? `${winPct.toFixed(1)}%` : '--'} (${tp} TP / ${sl} SL)`}
    >
      <div className="relative w-[46px] h-[46px] flex items-center justify-center">
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(148,163,184,0.14)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={winPct !== null ? dashOffset : circumference}
            className="transition-all duration-300"
          />
        </svg>
        <span className={`absolute text-[11px] font-mono font-bold tabular-nums ${text}`}>
          {winPct !== null ? `${Math.round(winPct)}%` : '--'}
        </span>
      </div>
      {(tp > 0 || sl > 0) && (
        <span className="text-[9px] font-mono text-slate-500 tabular-nums leading-none mt-0.5">
          {tp}/{sl}
        </span>
      )}
    </div>
  );
});
WinRateRing.displayName = 'WinRateRing';

/**
 * Compact Mini Sparkline driven 100% by real resolved TP/SL outcomes for this indicator.
 * Renders a genuine cumulative performance curve (or a clean neutral baseline when 0 live outcomes exist yet).
 */
const MiniIndicatorSparkline: React.FC<{
  outcomes: Array<'TP' | 'SL'>;
  winPct: number | null;
  enabled: boolean;
}> = React.memo(({ outcomes, winPct, enabled }) => {
  if (!outcomes || outcomes.length === 0) {
    return (
      <svg width="46" height="24" viewBox="0 0 46 24" className="shrink-0 opacity-70" aria-hidden="true">
        <line
          x1="2"
          y1="12"
          x2="44"
          y2="12"
          stroke={enabled ? '#475569' : '#334155'}
          strokeWidth="1.4"
          strokeDasharray="3 3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  const recent = outcomes.slice(-12);
  const cumulative: number[] = [0];
  let acc = 0;
  for (const o of recent) {
    acc += o === 'TP' ? 1 : -1;
    cumulative.push(acc);
  }

  const minVal = Math.min(...cumulative);
  const maxVal = Math.max(...cumulative);
  const span = Math.max(1, maxVal - minVal);
  const stepX = 42 / Math.max(1, cumulative.length - 1);
  const pts = cumulative.map((v, idx) => {
    const x = 2 + idx * stepX;
    const norm = (v - minVal) / span;
    const y = 20 - norm * 16;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const primaryColor = !enabled
    ? '#475569'
    : winPct !== null && winPct >= 65
    ? '#10B981'
    : winPct !== null && winPct >= 50
    ? '#F59E0B'
    : '#F43F5E';

  return (
    <svg width="46" height="24" viewBox="0 0 46 24" className="shrink-0 opacity-95" aria-hidden="true">
      <line x1="2" y1="12" x2="44" y2="12" stroke="#1E293B" strokeWidth="1" />
      <polyline
        fill="none"
        stroke={primaryColor}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(' ')}
      />
    </svg>
  );
});
MiniIndicatorSparkline.displayName = 'MiniIndicatorSparkline';

export const IndicatorsTogglePanel: React.FC<IndicatorsTogglePanelProps> = ({
  report,
  aiSuite,
  enabledMap,
  accuracyState,
  signals = [],
  livePrices,
  discoveredPairs = [],
  defaultSymbol = 'BTCUSDT',
  onToggleIndicator,
  onSetAllIndicators,
  onSelectSignal,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<IndicatorSortMode>('default');
  const [activeFilter, setActiveFilter] = useState<FilterChipId>('all');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [selectedIndicatorId, setSelectedIndicatorId] = useState<string | null>(null);
  const [configVersion, setConfigVersion] = useState(0);

  const savedConfigs = useMemo(() => {
    void configVersion;
    return loadAllIndicatorConfigs();
  }, [configVersion]);

  const resolvedAccuracyState = useMemo(
    () => accuracyState ?? loadIndicatorAccuracyState(),
    [accuracyState]
  );

  // Build complete deduplicated list of ALL indicators across core, confluence checks, and AI modules
  const allIndicators: IndicatorDefinition[] = useMemo(() => {
    const seen = new Set<string>();
    const list: IndicatorDefinition[] = [];

    for (const item of CORE_INDICATOR_DEFINITIONS) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    }

    const checks = report?.advancedTech?.checks || [];
    for (const chk of checks) {
      const id = `check_${chk.key}`;
      if (!seen.has(chk.key) && !seen.has(id)) {
        seen.add(id);
        list.push({
          id,
          name: chk.name,
          category: 'Confluence Checks',
        });
      }
    }

    const aiModules = aiSuite?.modules || [];
    for (const mod of aiModules) {
      const id = `ai_${mod.key}`;
      if (!seen.has(id)) {
        seen.add(id);
        list.push({
          id,
          name: mod.name,
          category: 'AI & Quantitative Suite',
        });
      }
    }

    return list;
  }, [report, aiSuite]);

  const recentOutcomesByIndicator = useMemo(() => {
    const map: Record<string, Array<'TP' | 'SL'>> = {};
    const entries = Object.values(resolvedAccuracyState.processedSignals || {}).sort(
      (a, b) => (a.resolvedAt || 0) - (b.resolvedAt || 0)
    );
    for (const entry of entries) {
      for (const indId of entry.indicatorIds || []) {
        if (!map[indId]) map[indId] = [];
        map[indId].push(entry.outcome);
      }
    }
    return map;
  }, [resolvedAccuracyState]);

  const enrichedIndicators = useMemo(() => {
    return allIndicators.map((ind, index) => ({
      ...ind,
      defaultIndex: index,
      stats: getIndicatorStats(resolvedAccuracyState, ind.id),
      outcomes: recentOutcomesByIndicator[ind.id] || [],
    }));
  }, [allIndicators, resolvedAccuracyState, recentOutcomesByIndicator]);

  const filterChips = useMemo(
    (): { id: FilterChipId; label: string; hot?: boolean }[] => [
      { id: 'all', label: `All (${allIndicators.length})` },
      { id: 'top', label: 'Top Performers', hot: true },
      { id: 'Trend & Moving Averages', label: 'Trend' },
      { id: 'Oscillators & Volatility', label: 'Oscillators' },
      { id: 'Volume, VPVR & Orderflow', label: 'Orderflow' },
      { id: 'SMC & Pivots', label: 'SMC' },
      { id: 'Confluence Checks', label: 'Confluence' },
      { id: 'AI & Quantitative Suite', label: 'AI Suite' },
    ],
    [allIndicators.length]
  );

  const filteredIndicators = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let base = enrichedIndicators;

    if (activeFilter === 'top') {
      const highWinners = base.filter(
        (item) => item.stats.allTimeWinPct !== null && item.stats.allTimeWinPct >= 65
      );
      if (highWinners.length > 0) {
        base = [...highWinners].sort(
          (a, b) => (b.stats.allTimeWinPct ?? -1) - (a.stats.allTimeWinPct ?? -1)
        );
      } else {
        // Fallback when few signals resolved yet: show highest win% / most triggered
        base = [...base]
          .sort((a, b) => {
            const wp = (b.stats.allTimeWinPct ?? -1) - (a.stats.allTimeWinPct ?? -1);
            if (Math.abs(wp) > 0.01) return wp;
            return b.stats.triggeredCount - a.stats.triggeredCount;
          })
          .slice(0, 15);
      }
    } else if (activeFilter !== 'all') {
      base = base.filter((item) => item.category === activeFilter);
    }

    if (q) {
      base = base.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
      );
    }

    if (sortMode === 'default') return base;

    return [...base].sort((a, b) => {
      if (sortMode === 'highest_all') {
        const aHas = a.stats.allTimeTotal > 0 ? 1 : 0;
        const bHas = b.stats.allTimeTotal > 0 ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        const diff = (b.stats.allTimeWinPct ?? -1) - (a.stats.allTimeWinPct ?? -1);
        if (Math.abs(diff) > 0.001) return diff;
        if (b.stats.allTimeTp !== a.stats.allTimeTp) return b.stats.allTimeTp - a.stats.allTimeTp;
        return b.stats.allTimeTotal - a.stats.allTimeTotal;
      }

      if (sortMode === 'highest_today') {
        const aHas = a.stats.todayTotal > 0 ? 1 : 0;
        const bHas = b.stats.todayTotal > 0 ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        const diff = (b.stats.todayWinPct ?? -1) - (a.stats.todayWinPct ?? -1);
        if (Math.abs(diff) > 0.001) return diff;
        if (b.stats.todayTp !== a.stats.todayTp) return b.stats.todayTp - a.stats.todayTp;
        return (b.stats.allTimeWinPct ?? -1) - (a.stats.allTimeWinPct ?? -1);
      }

      const aHas = a.stats.allTimeTotal > 0 ? 1 : 0;
      const bHas = b.stats.allTimeTotal > 0 ? 1 : 0;
      if (bHas !== aHas) return bHas - aHas;
      const diff = (a.stats.allTimeWinPct ?? 999) - (b.stats.allTimeWinPct ?? 999);
      if (Math.abs(diff) > 0.001) return diff;
      if (b.stats.allTimeSl !== a.stats.allTimeSl) return b.stats.allTimeSl - a.stats.allTimeSl;
      return a.defaultIndex - b.defaultIndex;
    });
  }, [enrichedIndicators, activeFilter, searchQuery, sortMode]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof filteredIndicators>();
    for (const item of filteredIndicators) {
      const existing = map.get(item.category) || [];
      existing.push(item);
      map.set(item.category, existing);
    }
    return Array.from(map.entries());
  }, [filteredIndicators]);

  const enabledCount = useMemo(
    () => allIndicators.filter((item) => isIndicatorEnabled(enabledMap, item.id)).length,
    [allIndicators, enabledMap]
  );

  const allIds = useMemo(() => allIndicators.map((i) => i.id), [allIndicators]);

  const navList = useMemo(
    () => (filteredIndicators.length > 0 ? filteredIndicators : enrichedIndicators),
    [filteredIndicators, enrichedIndicators]
  );

  const selectedIndicatorEntry = useMemo(() => {
    if (!selectedIndicatorId) return null;
    const idx = navList.findIndex((item) => item.id === selectedIndicatorId);
    if (idx >= 0) return { item: navList[idx], index: idx, list: navList };
    const fallbackIdx = enrichedIndicators.findIndex((item) => item.id === selectedIndicatorId);
    if (fallbackIdx >= 0) {
      return {
        item: enrichedIndicators[fallbackIdx],
        index: fallbackIdx,
        list: enrichedIndicators,
      };
    }
    return null;
  }, [selectedIndicatorId, navList, enrichedIndicators]);

  if (selectedIndicatorEntry) {
    const { item, index, list } = selectedIndicatorEntry;
    return (
      <IndicatorDetailModal
        indicator={item}
        indicatorIndex={index}
        totalIndicators={list.length}
        enabled={isIndicatorEnabled(enabledMap, item.id)}
        stats={item.stats}
        signals={signals}
        enabledMap={enabledMap}
        livePrices={livePrices}
        discoveredPairs={discoveredPairs}
        defaultSymbol={defaultSymbol}
        onBack={() => setSelectedIndicatorId(null)}
        onPrev={() => {
          const prevIdx = (index - 1 + list.length) % list.length;
          setSelectedIndicatorId(list[prevIdx].id);
        }}
        onNext={() => {
          const nextIdx = (index + 1) % list.length;
          setSelectedIndicatorId(list[nextIdx].id);
        }}
        onToggleIndicator={onToggleIndicator}
        onSelectSignal={onSelectSignal}
        onConfigSaved={() => setConfigVersion((v) => v + 1)}
      />
    );
  }

  const toggleCategoryAccordion = (category: string) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  const renderIndicatorCard = (
    ind: IndicatorDefinition & { stats: IndicatorAccuracyStats },
    rankNumber?: number
  ) => {
    const enabled = isIndicatorEnabled(enabledMap, ind.id);
    const voteWeight = savedConfigs[ind.id]?.voteWeight ?? 1;
    const { title, subtitle } = splitIndicatorTitle(ind.name, ind.category);
    const {
      allTimeTp,
      allTimeSl,
      allTimeWinPct,
      todayTp,
      todaySl,
      todayWinPct,
      triggeredCount,
    } = ind.stats;

    const todayPctStr = todayWinPct !== null ? `${todayWinPct.toFixed(1)}%` : '--';
    const todayColor = getWinPctColor(todayWinPct).text;

    return (
      <div
        key={ind.id}
        onClick={() => setSelectedIndicatorId(ind.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedIndicatorId(ind.id);
          }
        }}
        className={`rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 border backdrop-blur-md transition-all duration-150 cursor-pointer select-none group ${
          enabled
            ? 'bg-[#101827]/85 border-white/[0.08] hover:border-emerald-500/40 hover:bg-[#131E32]/95'
            : 'bg-[#0C121E]/75 border-white/[0.05] hover:border-white/[0.12] opacity-80'
        }`}
      >
        {/* Left: Circular SVG Win-Rate Progress Ring */}
        <WinRateRing winPct={allTimeWinPct} tp={allTimeTp} sl={allTimeSl} />

        {/* Center: Bold Name, Concise Subtitle, Single-Line Today & Triggered Stat Summary */}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            {rankNumber !== undefined && (
              <span className="text-[11px] font-mono font-bold text-slate-500 tabular-nums shrink-0">
                #{rankNumber}
              </span>
            )}
            <span
              className={`text-sm font-bold tracking-tight truncate group-hover:text-emerald-300 transition-colors ${
                enabled ? 'text-white' : 'text-slate-400'
              }`}
            >
              {title}
            </span>
            {voteWeight > 1 && (
              <span className="text-[10px] font-mono font-bold text-amber-400 tabular-nums shrink-0">
                {voteWeight}x
              </span>
            )}
          </div>

          <div className="text-[11px] text-slate-400 truncate leading-snug">{subtitle}</div>

          <div className="text-[11px] font-mono text-slate-400 tabular-nums truncate pt-0.5">
            <span>Today: </span>
            <span className={`font-semibold ${todayColor}`}>{todayPctStr}</span>
            <span className="text-slate-500">
              {' '}
              ({todayTp} TP / {todaySl} SL)
            </span>
            <span className="text-slate-600 mx-1.5">•</span>
            <span className="text-slate-400">
              Triggered: <strong className="text-slate-200">{triggeredCount}</strong>{' '}
              {triggeredCount === 1 ? 'signal' : 'signals'}
            </span>
          </div>
        </div>

        {/* Right: Mini Sparkline Preview + Sleek Isolated ON/OFF Toggle */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden xs:block sm:block">
            <MiniIndicatorSparkline
              outcomes={recentOutcomesByIndicator[ind.id] || []}
              winPct={allTimeWinPct}
              enabled={enabled}
            />
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`Toggle ${ind.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleIndicator(ind.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
              }
            }}
            className="p-1 -m-1 rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <div
              className={`relative w-11 h-6 rounded-full transition-all duration-200 ${
                enabled
                  ? 'bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.45)]'
                  : 'bg-slate-700/90'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </div>
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="space-y-4 pb-24">
      {/* Top Header: Indicators Title + Active Counter + Compact ALL ON / ALL OFF Pill */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-2xl font-extrabold text-white tracking-tight leading-tight">
              Indicators
            </h2>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              {enabledCount} of {allIndicators.length} Active
            </p>
          </div>

          {/* Compact Segmented ALL ON / ALL OFF Pill + Auto-Optimize Top 18 */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                const sorted = [...enrichedIndicators].sort((a, b) => {
                  const wpA = a.stats.allTimeWinPct ?? -1;
                  const wpB = b.stats.allTimeWinPct ?? -1;
                  if (Math.abs(wpB - wpA) > 0.001) return wpB - wpA;
                  return b.stats.triggeredCount - a.stats.triggeredCount;
                });
                const top18Ids = sorted.slice(0, 18).map((i) => i.id);
                onSetAllIndicators(allIndicators.map((i) => i.id), false);
                setTimeout(() => onSetAllIndicators(top18Ids, true), 50);
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-mono font-bold text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shadow-[0_0_12px_rgba(16,185,129,0.2)]"
              title="Automatically keep only the top 18 highest win-rate indicators active"
            >
              ⚡ Auto-Optimize Top 18
            </button>

            <div className="inline-flex items-center rounded-xl bg-[#101827]/90 border border-white/[0.1] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onSetAllIndicators(allIds, true)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  enabledCount === allIndicators.length
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                ALL ON
              </button>
              <span className="text-slate-700 text-xs select-none">/</span>
              <button
                type="button"
                onClick={() => onSetAllIndicators(allIds, false)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  enabledCount === 0
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                ALL OFF
              </button>
            </div>
          </div>
        </div>

        {/* Search Input + Win % Sorting Dropdown */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search indicator name..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[#101827]/85 border border-white/[0.08] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/60 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          <div className="relative shrink-0 sm:w-60">
            <ArrowUpDown className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as IndicatorSortMode)}
              aria-label="Sort indicators by accuracy"
              className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-[#101827]/85 border border-white/[0.08] text-xs font-mono font-semibold text-slate-200 focus:outline-none focus:border-emerald-500/60 cursor-pointer appearance-none"
            >
              {(Object.keys(SORT_LABELS) as IndicatorSortMode[]).map((mode) => (
                <option key={mode} value={mode} className="bg-[#0D1424] text-slate-100">
                  Sort: {SORT_LABELS[mode]}
                </option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500">
              ▼
            </span>
          </div>
        </div>

        {/* Horizontal Scrollable Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {filterChips.map((chip) => {
            const isActive = activeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setActiveFilter(chip.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-emerald-500/15 border-emerald-500/70 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                    : 'bg-[#101827]/80 border-white/[0.08] text-slate-300 hover:border-white/[0.18] hover:text-white'
                }`}
              >
                <span>{chip.label}</span>
                {chip.hot && <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Indicator Cards: Collapsible Category Accordions in Default Mode, or Ranked Leaderboard */}
      {filteredIndicators.length === 0 ? (
        <div className="rounded-2xl bg-[#101827]/80 border border-white/[0.08] p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-200">No indicators match your filter</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setActiveFilter('all');
              setSortMode('default');
            }}
            className="text-xs font-mono text-emerald-400 hover:text-emerald-300 cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : sortMode === 'default' && activeFilter !== 'top' ? (
        <div className="space-y-4">
          {grouped.map(([category, items]) => {
            const isCollapsed = Boolean(collapsedCategories[category]);
            const activeInCat = items.filter((i) => isIndicatorEnabled(enabledMap, i.id)).length;
            return (
              <div key={category} className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => toggleCategoryAccordion(category)}
                  aria-expanded={!isCollapsed}
                  className="w-full flex items-center justify-between gap-2 px-1 py-1 text-left group cursor-pointer"
                >
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 group-hover:text-slate-200 transition-colors font-mono tabular-nums">
                    {category.toUpperCase()} ({activeInCat}/{items.length} ON)
                  </span>
                  {isCollapsed ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 group-hover:text-slate-200 transition-colors shrink-0" />
                  ) : (
                    <ChevronUp className="w-4 h-4 text-slate-500 group-hover:text-slate-200 transition-colors shrink-0" />
                  )}
                </button>

                {!isCollapsed && (
                  <div className="space-y-2">
                    {items.map((ind) => renderIndicatorCard(ind))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 font-mono">
              {activeFilter === 'top' && sortMode === 'default'
                ? `TOP PERFORMERS (${filteredIndicators.length})`
                : `${SORT_LABELS[sortMode].toUpperCase()} (${filteredIndicators.length})`}
            </span>
            <button
              type="button"
              onClick={() => {
                setSortMode('default');
                setActiveFilter('all');
              }}
              className="text-[11px] font-mono text-slate-400 hover:text-emerald-300 cursor-pointer"
            >
              Show Categories
            </button>
          </div>
          <div className="space-y-2">
            {filteredIndicators.map((ind, idx) => renderIndicatorCard(ind, idx + 1))}
          </div>
        </div>
      )}
    </section>
  );
};
