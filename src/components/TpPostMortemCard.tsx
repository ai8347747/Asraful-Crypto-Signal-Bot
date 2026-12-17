import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import {
  CentralSignalRecord,
  formatDhakaTimestamp,
  formatSignalPrice,
} from '../utils/signalCenterStore';
import {
  TpPostMortemReport,
  TpPricePathPoint,
  WinningIndicatorAuditItem,
  analyzeTpPostMortem,
  applyTpPostMortemSelfLearningWeights,
} from '../utils/tpPostMortemAnalyzer';

export interface TpPostMortemCardProps {
  tpHitSignals: CentralSignalRecord[];
  selectedSignalId: string | null;
  enabledMap: Record<string, boolean>;
  livePrices?: Record<string, number>;
  onSelectSignalId: (id: string | null) => void;
  onCorrectSignalToSlHit?: (signalId: string, slHitAt?: number, slHitPrice?: number) => void;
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

function getReliabilityBadgeStyle(pct: number): string {
  if (pct >= 70) return 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300';
  if (pct >= 50) return 'bg-sky-500/12 border-sky-500/35 text-sky-300';
  return 'bg-rose-500/12 border-rose-500/35 text-rose-300';
}

const TpTrajectoryChart: React.FC<{
  path: TpPricePathPoint[];
  entryPrice: number;
  tp1Price: number;
  highestTpPrice: number;
  highestTpLevel: number;
  direction: 'LONG' | 'SHORT';
}> = ({ path, entryPrice, tp1Price, highestTpPrice, highestTpLevel, direction }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (path.length < 2) {
    return (
      <div className="h-44 flex items-center justify-center text-xs font-mono text-slate-500 border border-slate-800/70 rounded-xl bg-[#070B14]">
        Insufficient price bars between Entry and TP Hit to render trajectory.
      </div>
    );
  }

  const width = 640;
  const height = 180;
  const padX = 16;
  const padY = 18;

  const allValues = [
    entryPrice,
    tp1Price,
    highestTpPrice,
    ...path.flatMap((p) => [p.high, p.low, p.close]),
  ].filter((v) => Number.isFinite(v) && v > 0);
  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const span = Math.max(maxVal - minVal, maxVal * 0.002, 1e-8);

  const toX = (idx: number) =>
    padX + (idx / Math.max(1, path.length - 1)) * (width - padX * 2);
  const toY = (val: number) =>
    height - padY - ((val - minVal) / span) * (height - padY * 2);

  const entryY = toY(entryPrice);
  const tpY = toY(highestTpPrice);

  const linePoints = path.map((pt, i) => `${toX(i).toFixed(1)},${toY(pt.close).toFixed(1)}`).join(' ');
  const activeHover = hoverIdx !== null ? path[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
        <div className="flex items-center gap-3">
          <span className="text-slate-300 font-semibold">Entry → TP{highestTpLevel} Price Trajectory</span>
          <span className="text-sky-400">Entry ${formatSignalPrice(entryPrice)}</span>
          <span className="text-emerald-400">TP{highestTpLevel} ${formatSignalPrice(highestTpPrice)}</span>
        </div>
        {activeHover ? (
          <div className="text-slate-200 tabular-nums">
            {activeHover.timeLabel} · Close ${formatSignalPrice(activeHover.close)} ·{' '}
            {direction === 'LONG' ? `High $${formatSignalPrice(activeHover.high)}` : `Low $${formatSignalPrice(activeHover.low)}`}
          </div>
        ) : (
          <div className="text-slate-500">Hover bars for exact candle price</div>
        )}
      </div>

      <div className="rounded-xl bg-[#070B14] border border-slate-800/70 p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-44 overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <line
            x1={padX}
            x2={width - padX}
            y1={entryY}
            y2={entryY}
            stroke="#38bdf8"
            strokeDasharray="4 4"
            strokeWidth="1.2"
            opacity="0.75"
          />
          <line
            x1={padX}
            x2={width - padX}
            y1={tpY}
            y2={tpY}
            stroke="#10b981"
            strokeDasharray="4 4"
            strokeWidth="1.4"
            opacity="0.85"
          />

          {path.map((pt, i) => {
            const x = toX(i);
            const yHigh = toY(pt.high);
            const yLow = toY(pt.low);
            return (
              <line
                key={`wick_${pt.index}`}
                x1={x}
                x2={x}
                y1={yHigh}
                y2={yLow}
                stroke={
                  pt.isSlBreach
                    ? '#f43f5e'
                    : pt.isHighestTpHit || pt.isTp1Hit
                    ? '#10b981'
                    : pt.isEntry
                    ? '#38bdf8'
                    : '#334155'
                }
                strokeWidth={pt.isHighestTpHit || pt.isEntry || pt.isSlBreach ? 2 : 1.2}
                opacity={pt.isHighestTpHit || pt.isEntry || pt.isSlBreach ? 0.95 : 0.7}
              />
            );
          })}

          <polyline
            fill="none"
            stroke="#cbd5e1"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={linePoints}
          />

          {path.map((pt, i) => {
            const x = toX(i);
            const y = toY(pt.close);
            const tpMarkerY = toY(direction === 'LONG' ? pt.high : pt.low);
            return (
              <g key={`pt_${pt.index}`}>
                {pt.isEntry && (
                  <>
                    <circle cx={x} cy={y} r={5} fill="#38bdf8" stroke="#070B14" strokeWidth="2" />
                    <text
                      x={x}
                      y={Math.min(height - 4, y + 14)}
                      textAnchor="middle"
                      fill="#7dd3fc"
                      fontSize="10"
                      fontFamily="monospace"
                      fontWeight="700"
                    >
                      ENTRY
                    </text>
                  </>
                )}
                {pt.isHighestTpHit && (
                  <>
                    <circle
                      cx={x}
                      cy={tpMarkerY}
                      r={5.5}
                      fill="#10b981"
                      stroke="#070B14"
                      strokeWidth="2"
                    />
                    <text
                      x={x}
                      y={Math.max(12, tpMarkerY - 9)}
                      textAnchor="middle"
                      fill="#6ee7b7"
                      fontSize="10"
                      fontFamily="monospace"
                      fontWeight="700"
                    >
                      TP{highestTpLevel} HIT
                    </text>
                  </>
                )}
                <rect
                  x={x - 10}
                  y={0}
                  width={20}
                  height={height}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIdx(i)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

export const TpPostMortemCard: React.FC<TpPostMortemCardProps> = ({
  tpHitSignals,
  selectedSignalId,
  enabledMap,
  livePrices = {},
  onSelectSignalId,
  onCorrectSignalToSlHit,
  onClose,
  onOpenIndicatorsTab,
}) => {
  // Deduplicate selector options strictly by unique signal ID AND (symbol + direction + timeframe + timestamp bucket)
  const dedupedSignals = useMemo(() => {
    const seenIds = new Set<string>();
    const seenFingerprints = new Set<string>();
    const result: CentralSignalRecord[] = [];

    // Ensure currently selected signal (if valid) is preserved first in case of fingerprint collision
    const ordered = selectedSignalId
      ? [
          ...tpHitSignals.filter((s) => s.id === selectedSignalId),
          ...tpHitSignals.filter((s) => s.id !== selectedSignalId),
        ]
      : tpHitSignals;

    for (const sig of ordered) {
      if (!sig?.id || seenIds.has(sig.id)) continue;
      const tf = (sig.timeframe || '15m').toLowerCase();
      const tsSec = Math.round((sig.createdAt || 0) / 1000);
      const fp = `${sig.symbol.toUpperCase()}_${sig.direction}_${tf}_${tsSec}`;
      if (seenFingerprints.has(fp)) continue;

      seenIds.add(sig.id);
      seenFingerprints.add(fp);
      result.push(sig);
    }

    return result.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [tpHitSignals, selectedSignalId]);

  const activeSignal = useMemo(() => {
    if (dedupedSignals.length === 0) return null;
    if (selectedSignalId) {
      const exact = dedupedSignals.find((s) => s.id === selectedSignalId);
      if (exact) return exact;
    }
    return dedupedSignals[0];
  }, [dedupedSignals, selectedSignalId]);

  const [report, setReport] = useState<TpPostMortemReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [auditTab, setAuditTab] = useState<'CONFIRMED' | 'OPPOSED' | 'ALL'>('CONFIRMED');
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const correctedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!activeSignal) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    const sym = activeSignal.symbol.toUpperCase();
    analyzeTpPostMortem({
      signal: activeSignal,
      enabledMap,
      fallbackLivePrice: livePrices[sym],
    })
      .then((res) => {
        if (cancelled) return;
        setReport(res);
        applyTpPostMortemSelfLearningWeights(res);
        if (res.slBreachedBeforeTp1 && onCorrectSignalToSlHit && !correctedIdsRef.current.has(activeSignal.id)) {
          correctedIdsRef.current.add(activeSignal.id);
          onCorrectSignalToSlHit(activeSignal.id, res.slBreachAt, res.slBreachPrice);
        }
        if (res.confirmedIndicators.length > 0) setAuditTab('CONFIRMED');
        else if (res.opposedIndicators.length > 0) setAuditTab('OPPOSED');
        else setAuditTab('ALL');
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || 'Unable to compute TP post-mortem analysis from live market candles.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSignal?.id, enabledMap, refreshNonce]);

  const visibleAuditRows: WinningIndicatorAuditItem[] = useMemo(() => {
    if (!report) return [];
    if (auditTab === 'CONFIRMED') return report.confirmedIndicators;
    if (auditTab === 'OPPOSED') return report.opposedIndicators;
    return report.allActiveIndicators;
  }, [report, auditTab]);

  if (!activeSignal) return null;

  const pairLabel = activeSignal.symbol.endsWith('USDT')
    ? activeSignal.symbol.replace(/USDT$/, '/USDT')
    : activeSignal.symbol;

  const hitTps = (activeSignal.tpTargets || []).filter((t) => Boolean(t.hit));
  const badgeTpLevel = hitTps.length > 0 ? Math.max(...hitTps.map((t) => Number(t.level) || 1)) : 1;

  return (
    <section
      aria-label="TP Post-Mortem Analysis"
      className="rounded-2xl bg-[#0B111E] border border-emerald-500/35 p-4 sm:p-6 space-y-5 shadow-2xl"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
            <Trophy className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                TP Post-Mortem Analysis
              </h3>
              <span
                className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                  report?.slBreachedBeforeTp1
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                }`}
              >
                {report?.slBreachedBeforeTp1 ? 'SL HIT FIRST' : `TP${report?.highestTpLevel || badgeTpLevel} HIT`} · {pairLabel}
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
          {dedupedSignals.length > 1 && (
            <select
              value={activeSignal.id}
              onChange={(e) => onSelectSignalId(e.target.value)}
              aria-label="Select Winning Signal"
              className="px-2.5 py-1.5 rounded-xl bg-[#070B14] border border-slate-700/80 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-400 max-w-[260px]"
            >
              {dedupedSignals.map((sig) => {
                const maxHitLevel = Math.max(
                  1,
                  ...(sig.tpTargets || []).filter((t) => Boolean(t.hit)).map((t) => Number(t.level) || 1)
                );
                return (
                  <option key={sig.id} value={sig.id}>
                    {sig.symbol.replace(/USDT$/, '/USDT')} {sig.direction} ({(sig.timeframe || '15m').toUpperCase()}) · TP{maxHitLevel} · {formatDhakaTimestamp(sig.createdAt).shortTimeStr}
                  </option>
                );
              })}
            </select>
          )}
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
            title="Dismiss TP Post-Mortem Card"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Loading / Error States */}
      {loading && (
        <div className="py-10 text-center space-y-2 font-mono">
          <RefreshCw className="w-6 h-6 text-emerald-400 animate-spin mx-auto" />
          <div className="text-xs text-slate-300">
            Replaying post-entry candles and running hybrid indicator audit for {pairLabel}...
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
          {report.slBreachedBeforeTp1 && (
            <div className="rounded-xl bg-rose-950/40 border border-rose-500/50 p-3.5 flex items-start gap-3 text-xs font-mono text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-rose-300">
                  Chronological SL Breach Detected Prior to TP1 — Marked as SL HIT
                </div>
                <p className="text-rose-200/80 mt-0.5">
                  Strict post-entry candle verification confirmed price touched Structural SL ($
                  {formatSignalPrice(report.stopLoss)}) before hitting TP1 ($
                  {formatSignalPrice(report.tp1Price)}).
                </p>
              </div>
            </div>
          )}

          {/* 1. Key Trade Execution Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Entry &amp; SL</div>
              <div className="text-sm font-bold text-white mt-0.5">
                ${formatSignalPrice(report.entryPrice)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                SL ${formatSignalPrice(report.stopLoss)} (-{report.riskDistancePct.toFixed(2)}%)
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-emerald-300 uppercase">
                TP{report.highestTpLevel} / MFE
              </div>
              <div className="text-sm font-bold text-emerald-400 mt-0.5">
                ${formatSignalPrice(report.highestTpPrice)}
              </div>
              <div className="text-[10px] text-emerald-300/85 mt-0.5">
                MFE +{report.mfePct.toFixed(2)}% · TP1 ${formatSignalPrice(report.tp1Price)}
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Gross vs Net ROI</div>
              <div className="text-sm font-bold text-emerald-400 mt-0.5">
                {report.actualGainPct >= 0 ? '+' : ''}
                {report.actualGainPct.toFixed(2)}% ({report.leveragedGainRoiPct >= 0 ? '+' : ''}
                {report.leveragedGainRoiPct.toFixed(1)}%)
              </div>
              <div className="text-[10px] text-sky-300 mt-0.5">
                Net ROI: {report.netLeveragedRoiPct >= 0 ? '+' : ''}
                {report.netLeveragedRoiPct.toFixed(1)}% (after ~0.1% fees/slippage)
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Drawdown &amp; Edge</div>
              <div className="text-sm font-bold text-amber-300 mt-0.5">
                -{report.maePct.toFixed(2)}% MAE · {report.achievedRr.toFixed(2)}R
              </div>
              <div className="mt-1">
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/35 text-[10px] font-bold text-emerald-300">
                  Edge Ratio (MFE/MAE): {report.edgeRatio.toFixed(2)}x
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Impulse Velocity</div>
              <div className="text-sm font-bold text-white mt-0.5 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{report.impulseVelocity.toFixed(2)}</span>
              </div>
              <div className="mt-1">
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                    report.velocityClass === 'FAST_IMPULSE'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-sky-500/12 border-sky-500/35 text-sky-300'
                  }`}
                >
                  {report.velocityLabel}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-3">
              <div className="text-[10px] text-slate-400 uppercase">Time &amp; ATR Shift</div>
              <div className="text-sm font-bold text-white mt-0.5">
                {formatDurationCompact(report.durationMs)} · {report.candlesToTp} bar
                {report.candlesToTp === 1 ? '' : 's'}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                ATR {report.atrExpansionRatio.toFixed(2)}x
                {report.btcMovePct !== null
                  ? ` · BTC ${report.btcMovePct >= 0 ? '+' : ''}${report.btcMovePct.toFixed(2)}%`
                  : ''}
              </div>
            </div>
          </div>

          {/* 2. Why the Signal Won (Success Drivers + Trajectory) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 border-t border-slate-800/70">
            <div className="lg:col-span-6 space-y-3 pt-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h4 className="text-sm font-bold text-white">Why the Signal Won</h4>
                </div>
                <span className="text-[11px] font-mono text-emerald-300">
                  {report.primaryWinTitle}
                </span>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                {report.primaryWinSummary}
              </p>

              <div className="divide-y divide-slate-800/70 border border-slate-800/80 rounded-xl bg-[#070B14]">
                {report.successDrivers.map((drv) => (
                  <div key={drv.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                            drv.impact === 'HIGH'
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                              : drv.impact === 'MEDIUM'
                              ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                              : 'bg-slate-800 border-slate-700 text-slate-300'
                          }`}
                        >
                          {drv.impact}
                        </span>
                        <span className="text-xs font-bold text-white truncate">
                          {drv.title}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-emerald-300 tabular-nums shrink-0">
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
              <TpTrajectoryChart
                path={report.pricePath}
                entryPrice={report.entryPrice}
                tp1Price={report.tp1Price}
                highestTpPrice={report.highestTpPrice}
                highestTpLevel={report.highestTpLevel}
                direction={report.direction}
              />
            </div>
          </div>

          {/* 3. Hybrid Quantitative Indicator Audit (Entry vs. TP Hit) */}
          <div className="space-y-3 pt-4 border-t border-slate-800/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <BarChart2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h4 className="text-sm font-bold text-white">
                    Hybrid Quantitative Indicator Audit ({report.activeIndicatorCount} Active Indicators)
                  </h4>
                  {report.needsCalibrationCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-mono font-bold">
                      <ShieldAlert className="w-3 h-3" />
                      {report.needsCalibrationCount} Needs Calibration (Soft Warning)
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Hybrid Weight = (0.6 × Historical Accuracy) + (0.4 × Regime Fit) · Indicators with &gt;40% False Veto rate convert to soft warnings.
                </p>
              </div>

              {onOpenIndicatorsTab && (
                <button
                  type="button"
                  onClick={onOpenIndicatorsTab}
                  className="px-3 py-1.5 rounded-xl bg-[#111A2E] hover:bg-[#17233D] border border-slate-700/80 text-xs font-semibold text-emerald-300 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Tune Indicators Tab
                </button>
              )}
            </div>

            {/* Segment Switcher */}
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <button
                type="button"
                onClick={() => setAuditTab('CONFIRMED')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'CONFIRMED'
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Confirmed Win ({report.confirmedIndicators.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('OPPOSED')}
                className={`px-3 py-1.5 rounded-xl border font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  auditTab === 'OPPOSED'
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                Opposed / False Veto ({report.opposedIndicators.length})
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
                All Active ({report.allActiveIndicators.length})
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
                      <th className="py-2.5 px-3">Indicator &amp; Reliability</th>
                      <th className="py-2.5 px-3">At Entry</th>
                      <th className="py-2.5 px-3">At Exit</th>
                      <th className="py-2.5 px-3">Audit Finding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {visibleAuditRows.map((item) => (
                      <tr key={item.id} className="hover:bg-[#0D1526]/70 transition-colors align-top">
                        <td className="py-3 px-3 min-w-[240px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-white leading-snug whitespace-normal break-words">
                              {item.id === 'smc_zones'
                                ? 'SMC Order Blocks & Fair Value Gaps (FVG)'
                                : item.name}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold tabular-nums ${getReliabilityBadgeStyle(
                                item.reliabilityPct
                              )}`}
                              title={`Historical: ${item.historicalAccuracyPct}% (${item.wins + item.correctVetoes}W/${item.losses + item.falseVetoes}L) · Regime Fit: ${item.currentRegimeFitPct}% · Hybrid Weight: ${item.hybridWeightScorePct}%`}
                            >
                              Reliability {item.reliabilityPct}%
                            </span>
                            {item.needsCalibration && (
                              <span
                                className="px-1.5 py-0.5 rounded border bg-amber-500/15 border-amber-500/45 text-amber-300 font-mono text-[10px] font-bold"
                                title={`False Veto Rate: ${item.falseVetoRatePct}% (>40% threshold). Hard veto converted to soft warning.`}
                              >
                                Needs Calibration
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap font-mono text-[10px]">
                            <span className="text-slate-500">{item.category}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${
                                item.classification === 'CONFIRMED'
                                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                                  : item.classification === 'OPPOSED'
                                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                                  : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                            >
                              {item.auditVerdict}
                            </span>
                            <span className="text-slate-400 tabular-nums">
                              Wt {item.hybridWeightScorePct.toFixed(0)}%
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
                              item.tpSignal
                            )}`}
                          >
                            {item.tpSignal} · {item.tpBadge}
                          </span>
                          <div className="text-[11px] text-slate-300 mt-1 leading-snug">
                            {item.tpReading}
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
