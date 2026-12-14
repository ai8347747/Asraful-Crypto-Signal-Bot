import React, { useMemo, useState } from 'react';
import { Sliders, Search } from 'lucide-react';
import {
  CORE_INDICATOR_DEFINITIONS,
  IndicatorDefinition,
  isIndicatorEnabled,
} from '../utils/indicatorRegistry';
import { TechnicalConfluenceReport } from '../utils/technicalEngine';
import { AiIndicatorSuiteResult } from '../utils/aiIndicatorsEngine';

export interface IndicatorsTogglePanelProps {
  report: TechnicalConfluenceReport;
  aiSuite?: AiIndicatorSuiteResult;
  enabledMap: Record<string, boolean>;
  onToggleIndicator: (id: string) => void;
  onSetAllIndicators: (ids: string[], enabled: boolean) => void;
}

export const IndicatorsTogglePanel: React.FC<IndicatorsTogglePanelProps> = ({
  report,
  aiSuite,
  enabledMap,
  onToggleIndicator,
  onSetAllIndicators,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  // Build complete deduplicated list of ALL indicators across core, 18+ checks, and 25 AI modules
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

  const filteredIndicators = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allIndicators;
    return allIndicators.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [allIndicators, searchQuery]);

  const grouped = useMemo(() => {
    const map = new Map<string, IndicatorDefinition[]>();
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

  return (
    <section className="space-y-4 pb-8">
      {/* Compact Header with Search & All ON/OFF Controls */}
      <div className="rounded-[22px] bg-[#0D1424] border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center text-white shadow-lg shadow-orange-500/20 shrink-0">
              <Sliders className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                Indicators
              </h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {enabledCount} of {allIndicators.length} Active
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSetAllIndicators(allIds, true)}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-bold transition-all cursor-pointer"
            >
              All ON
            </button>
            <button
              type="button"
              onClick={() => onSetAllIndicators(allIds, false)}
              className="px-3 py-1.5 rounded-xl bg-[#080E1B] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold transition-all cursor-pointer"
            >
              All OFF
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search indicator name..."
            className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[#080E1B] border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Pure Name + ON/OFF Toggle List Grouped by Category */}
      <div className="space-y-4">
        {grouped.map(([category, items]) => (
          <div
            key={category}
            className="rounded-[22px] bg-[#0D1424] border border-slate-800/80 overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#090F1D] border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                {category}
              </h3>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {items.filter((i) => isIndicatorEnabled(enabledMap, i.id)).length}/{items.length} ON
              </span>
            </div>

            <div className="divide-y divide-slate-800/60">
              {items.map((ind) => {
                const enabled = isIndicatorEnabled(enabledMap, ind.id);
                return (
                  <div
                    key={ind.id}
                    onClick={() => onToggleIndicator(ind.id)}
                    role="switch"
                    aria-checked={enabled}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggleIndicator(ind.id);
                      }
                    }}
                    className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#121C32] transition-colors cursor-pointer select-none min-h-[54px]"
                  >
                    <span
                      className={`text-sm font-semibold truncate ${
                        enabled ? 'text-white' : 'text-slate-500'
                      }`}
                    >
                      {ind.name}
                    </span>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`text-[11px] font-bold font-mono w-7 text-right ${
                          enabled ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      >
                        {enabled ? 'ON' : 'OFF'}
                      </span>
                      <div
                        className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
                          enabled ? 'bg-emerald-500' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
                            enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
