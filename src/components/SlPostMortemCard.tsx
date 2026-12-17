import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  CentralSignalRecord,
  formatDhakaTimestamp,
  formatSignalPrice,
} from '../utils/signalCenterStore';
import {
  FaultyIndicatorAuditItem,
  SlPostMortemReport,
  analyzeSlPostMortem,
  applySlPostMortemSelfLearningWeights,
} from '../utils/slPostMortemAnalyzer';
import { SlLiveCandlestickChart } from './SlLiveCandlestickChart';

export interface SlPostMortemCardProps {
  slHitSignals: CentralSignalRecord[];
  selectedSignalId: string | null;
  enabledMap: Record<string, boolean>;
  livePrices?: Record<string, number>;
  onSelectSignalId: (id: string | null) => void;
  onClose: () => void;
  onOpenIndicatorsTab?: () => void;
}

function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${totalSec}s`;
}

function getSignalBadgeStyle(sig: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED'): string {
  if (sig === 'BULLISH') return 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300';
  if (sig === 'BEARISH') return 'bg-rose-500/12 border-rose-500/35 text-rose-300';
  if (sig === 'BLOCKED') return 'bg-amber-500/15 border-amber-500/40 text-amber-300';
  return 'bg-slate-800/70 border-slate-700/80 text-slate-300';
}


export const SlPostMortemCard: React.FC<SlPostMortemCardProps> = ({
  slHitSignals,
  selectedSignalId,
  enabledMap,
  livePrices = {},
  onSelectSignalId,
  onClose,
  onOpenIndicatorsTab,
}) => {
  const activeSignal = useMemo(() => {
    if (slHitSignals.length === 0) return null;
    if (selectedSignalId) {
      const exact = slHitSignals.find((s) => s.id === selectedSignalId);
      if (exact) return exact;
    }
    return slHitSignals[0];
  }, [slHitSignals, selectedSignalId]);

  const [report, setReport] = useState<SlPostMortemReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [auditTab, setAuditTab] = useState<'MISLEADING' | 'WARNED' | 'NEUTRAL' | 'ALL'>('MISLEADING');
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  useEffect(() => {
    if (!activeSignal) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    const sym = activeSignal.symbol.toUpperCase();
    analyzeSlPostMortem({
      signal: activeSignal,
      enabledMap,
      fallbackLivePrice: livePrices[sym],
    })
      .then((res) => {
        if (cancelled) return;
        setReport(res);
        applySlPostMortemSelfLearningWeights(res);
        if (res.misleadingIndicators.length > 0) setAuditTab('MISLEADING');
        else if (res.warnedIndicators.length > 0) setAuditTab('WARNED');
        else setAuditTab('ALL');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || 'Unable to compute SL post-mortem analysis from live market candles.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSignal?.id, enabledMap, refreshNonce]);

  if (!activeSignal) return null;

  const pairLabel = activeSignal.symbol.endsWith('USDT')
    ? activeSignal.symbol.replace(/USDT$/, '/USDT')
    : activeSignal.symbol;

  const visibleAuditRows: FaultyIndicatorAuditItem[] = useMemo(() => {
    if (!report) return [];
    if (auditTab === 'MISLEADING') return report.misleadingIndicators;
    if (auditTab === 'WARNED') return report.warnedIndicators;
    if (auditTab === 'NEUTRAL') return report.neutralIndicators;
    return report.allActiveIndicators;
  }, [report, auditTab]);

  return (
    <section
      aria-label="SL Post-Mortem Analysis"
      className="rounded-2xl bg-[#0B111E] border border-rose-500/35 p-4 sm:p-6 space-y-5 shadow-2xl"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                SL Post-Mortem Analysis
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[10px] font-mono font-bold uppercase">
                SL HIT · {pairLabel}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                  activeSignal.direction === 'LONG'
                    ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                    : 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                }`}
              >
                {activeSignal.direction} {activeSignal.recommendedLeverage || 10}x ·{' '}
                {(activeSignal.timeframe || '15m').toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono">
              {formatDhakaTimestamp(activeSignal.createdAt).formatted}
              {report ? ` · ${report.dataNote}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(() => {
            const seenKeys = new Set<string>();
            const dedupedSlSignals = slHitSignals.filter((sig) => {
              const bucket = Math.floor((sig.createdAt || 0) / (30 * 60 * 1000));
              const key = `${sig.symbol.toUpperCase()}_${sig.direction}_${(sig.timeframe || '15m').toUpperCase()}_${bucket}`;
              if (sig.id !== activeSignal.id && (seenKeys.has(sig.id) || seenKeys.has(key))) {
                return false;
              }
              seenKeys.add(sig.id);
              seenKeys.add(key);
              return true;
            });
            return dedupedSlSignals.length > 1 ? (
              <select
                value={activeSignal.id}
                onChange={(e) => onSelectSignalId(e.target.value)}
                aria-label="Select Failed Signal"
                className="px-2.5 py-1.5 rounded-xl bg-[#070B14] border border-slate-700/80 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-400"
              >
                {dedupedSlSignals.map((sig) => (
                  <option key={sig.id} value={sig.id}>
                    {sig.symbol.replace(/USDT$/, '/USDT')} {sig.direction} ({(sig.timeframe || '15m').toUpperCase()}) · {formatDhakaTimestamp(sig.createdAt).shortTimeStr}
                  </option>
                ))}
              </select>
            ) : null;
          })()}
          <button
            type="button"
            onClick={() => setRefreshNonce((n) => n + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111A2E] hover:bg-[#17233D] border border-slate-700/80 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Re-Audit</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#070B14] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            title="Dismiss Post-Mortem Card"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Loading / Error States */}
      {loading && (
        <div className="py-10 text-center space-y-2 font-mono">
          <RefreshCw className="w-6 h-6 text-amber-400 animate-spin mx-auto" />
          <div className="text-xs text-slate-300">
            Replaying Entry vs. SL Hit candles and auditing all active indicators for {pairLabel}...
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl bg-rose-950/35 border border-rose-500/40 p-4 text-xs text-rose-300 font-mono">
          {error}
        </div>
      )}

      {!loading && !error && report && (
        <div className="space-y-5">
          {/* 1. Key Trade Execution Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Entry Price</div>
              <div className="text-sm font-bold text-white mt-0.5">
                ${formatSignalPrice(report.entryPrice)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {formatDhakaTimestamp(report.createdAt).shortTimeStr}
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-rose-300 uppercase">SL Hit Price</div>
              <div className="text-sm font-bold text-rose-400 mt-0.5">
                ${formatSignalPrice(report.slHitPrice)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                Target SL ${formatSignalPrice(report.stopLoss)}
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Loss / ROI</div>
              <div className="text-sm font-bold text-rose-400 mt-0.5">
                {report.actualLossPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-rose-300/80 mt-0.5">
                {report.leveragedLossRoiPct.toFixed(1)}% ROI ({report.leverage}x)
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Peak MFE</div>
              <div className="text-sm font-bold text-emerald-400 mt-0.5">
                +{report.mfePct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                Max favorable move
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">ATR Shift</div>
              <div className="text-sm font-bold text-amber-300 mt-0.5">
                {report.atrExpansionRatio.toFixed(2)}x
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {report.entryAtrPct.toFixed(2)}% → {report.slAtrPct.toFixed(2)}%
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Time to SL</div>
              <div className="text-sm font-bold text-white mt-0.5">
                {formatDurationCompact(report.durationMs)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {report.candlesToSl} bar{report.candlesToSl === 1 ? '' : 's'}
                {report.btcMovePct !== null
                  ? ` · BTC ${report.btcMovePct >= 0 ? '+' : ''}${report.btcMovePct.toFixed(2)}%`
                  : ''}
              </div>
            </div>
          </div>

          {/* 2. Why the Signal Failed (Price Movement Breakdown + Trajectory) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 border-t border-slate-800/70">
            <div className="lg:col-span-6 space-y-3 pt-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <h4 className="text-sm font-bold text-white">Why the Signal Failed</h4>
                </div>
                <span className="text-[11px] font-mono text-amber-300">
                  {report.primaryFailureTitle}
                </span>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                {report.primaryFailureSummary}
              </p>

              <div className="divide-y divide-slate-800/70 border border-slate-800/80 rounded-xl bg-[#070B14]">
                {report.failureDrivers.map((drv) => (
                  <div key={drv.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                            drv.severity === 'HIGH'
                              ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                              : drv.severity === 'MEDIUM'
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                              : 'bg-slate-800 border-slate-700 text-slate-300'
                          }`}
                        >
                          {drv.severity}
                        </span>
                        <span className="text-xs font-bold text-white truncate">
                          {drv.title}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-slate-300 tabular-nums shrink-0">
                        {drv.metricLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {drv.explanation}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 pt-2">
              <SlLiveCandlestickChart
                symbol={report.symbol}
                timeframe={report.timeframe}
                direction={report.direction}
                entryPrice={report.entryPrice}
                stopLoss={report.stopLoss}
                slHitPrice={report.slHitPrice}
                tpPrice={activeSignal.tpTargets?.[0]?.price ?? activeSignal.tp1}
                createdAt={report.createdAt}
                slHitAt={report.slHitAt}
              />
            </div>
          </div>

          {/* 3. Faulty Indicators Audit (Entry vs. SL Hit) */}
          <div className="space-y-3 pt-4 border-t border-slate-800/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <BarChart2 className="w-4 h-4 text-rose-400 shrink-0" />
                  <h4 className="text-sm font-bold text-white">
                    Indicators Audit ({report.allActiveIndicators.length} Total · {report.activeIndicatorCount} Active)
                  </h4>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Exact indicator readings at Entry vs. SL Hit with Bangla + English 3-part analysis across all indicators.
                </p>
              </div>

              {onOpenIndicatorsTab && (
                <button
                  type="button"
                  onClick={onOpenIndicatorsTab}
                  className="px-3 py-1.5 rounded-xl bg-[#111A2E] hover:bg-[#17233D] border border-slate-700/80 text-xs font-semibold text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Tune Indicators Tab
                </button>
              )}
            </div>

            {/* Segment Switcher */}
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <button
                type="button"
                onClick={() => setAuditTab('MISLEADING')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'MISLEADING'
                    ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                False / Misleading ({report.misleadingIndicators.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('WARNED')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'WARNED'
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Warned Against Trade ({report.warnedIndicators.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('NEUTRAL')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'NEUTRAL'
                    ? 'bg-slate-500/20 border-slate-400/60 text-slate-100'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Neutral / Other ({report.neutralIndicators.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('ALL')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'ALL'
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                All Indicators ({report.allActiveIndicators.length})
              </button>
            </div>

            {/* Audit Comparison Table */}
            {visibleAuditRows.length === 0 ? (
              <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-5 text-center text-xs font-mono text-slate-400">
                No active indicators fell into this category for {pairLabel}. Switch tabs above to inspect the full audit.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#070B14]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#0B111E] text-[10px] font-mono uppercase text-slate-400 border-b border-slate-800/80">
                    <tr>
                      <th className="py-2.5 px-3">Indicator &amp; Verdict</th>
                      <th className="py-2.5 px-3">At Entry</th>
                      <th className="py-2.5 px-3">At SL Hit</th>
                      <th className="py-2.5 px-3">Audit Finding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {visibleAuditRows.map((item) => (
                      <tr key={item.id} className="hover:bg-[#0D1526]/70 transition-colors align-top">
                        <td className="py-3 px-3 min-w-[230px]">
                          <div className="font-bold text-white leading-snug whitespace-normal break-words">
                            {item.id === 'smc_zones'
                              ? 'SMC Order Blocks & Fair Value Gaps (FVG)'
                              : item.name}
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap font-mono text-[10px]">
                            <span className="text-slate-500">{item.category}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${
                                item.classification === 'MISLEADING'
                                  ? 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                                  : item.classification === 'WARNED'
                                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                                  : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                            >
                              {item.auditVerdict}
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3 font-mono tabular-nums min-w-[170px]">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-bold ${getSignalBadgeStyle(
                              item.entrySignal
                            )}`}
                          >
                            {item.entrySignal} · {item.entryBadge}
                          </span>
                          <div className="text-[11px] text-slate-300 mt-1 leading-snug">
                            {item.entryReading}
                          </div>
                        </td>

                        <td className="py-3 px-3 font-mono tabular-nums min-w-[170px]">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-bold ${getSignalBadgeStyle(
                              item.slSignal
                            )}`}
                          >
                            {item.slSignal} · {item.slBadge}
                          </span>
                          <div className="text-[11px] text-slate-300 mt-1 leading-snug">
                            {item.slReading}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-[11px] text-slate-300 leading-relaxed min-w-[300px]">
                          <div className="rounded-lg bg-[#0B111E] border border-slate-800/80 p-2.5 space-y-1.5">
                            <div className="leading-relaxed">
                              <span className="font-bold text-sky-300 mr-1.5">কী ঘটেছিল:</span>
                              <span className="text-slate-200">
                                {item.breakdown?.whatHappened || item.auditReason}
                              </span>
                            </div>
                            {item.breakdown?.whyHappened && (
                              <div className="leading-relaxed">
                                <span className="font-bold text-amber-300 mr-1.5">কেন এমন হলো:</span>
                                <span className="text-slate-300">{item.breakdown.whyHappened}</span>
                              </div>
                            )}
                            {item.breakdown?.actionFix && (
                              <div className="leading-relaxed pt-1 border-t border-slate-800/70">
                                <span className="font-bold text-emerald-300 mr-1.5">এখন কী করা উচিত:</span>
                                <span className="text-emerald-200/90">{item.breakdown.actionFix}</span>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
