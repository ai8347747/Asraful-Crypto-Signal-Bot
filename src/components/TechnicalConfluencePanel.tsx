import React from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Lock,
  Layers,
} from 'lucide-react';
import {
  TechnicalConfluenceReport,
  formatTechnicalNumber,
} from '../utils/technicalEngine';

interface TechnicalConfluencePanelProps {
  report: TechnicalConfluenceReport;
  pairLockActive?: boolean;
  pairLockRemainingMins?: number;
}

export const TechnicalConfluencePanel: React.FC<TechnicalConfluencePanelProps> = ({
  report,
  pairLockActive = false,
  pairLockRemainingMins = 0,
}) => {
  const dirStyle =
    report.direction === 'LONG'
      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
      : report.direction === 'SHORT'
      ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
      : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

  const pairLabel = report.symbol.replace(/USDT$/, '/USDT');

  return (
    <section className="bg-[#151A23] border border-cyan-500/35 rounded-2xl p-5 shadow-xl space-y-4 font-mono">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
            <Layers className="w-4 h-4 text-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">
                Adaptive Balanced Pro Gate ({report.corePillarsPassed}/{report.totalPillars} Core Pillars · Score {report.weightedProScore}%)
              </h3>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">
                CONFIRMED CLOSED CANDLES • {pairLabel} ({report.timeframe})
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-bold">
                {report.closedCandleCount} Real Closed Bars (Min 200)
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${
                  pairLockActive
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                }`}
              >
                <Lock className="w-3 h-3" />
                {pairLockActive
                  ? `30m Pair Lock Active (${pairLockRemainingMins}m left)`
                  : '30m Anti-Flip-Flop Lock Ready'}
              </span>
            </div>

            <div className="text-[11px] text-slate-400 mt-1.5 flex flex-wrap items-center gap-3">
              <span>
                📊 <strong className="text-slate-200">{report.trendStructureLine}</strong>
              </span>
              <span>
                📈 <strong className="text-cyan-300">{report.momentumLine}</strong>
              </span>
              <span>
                💧 <strong className="text-emerald-300">{report.volumeVwapLine}</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-2 ${dirStyle}`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>
              {report.qualified
                ? `QUALIFIED ${report.direction} (${report.weightedProScore}%)`
                : `WAIT • ${report.corePillarsPassed}/6 Pillars (${report.weightedProScore}%)`}
            </span>
          </div>
        </div>
      </div>

      {/* Filter Gate Status Banner */}
      {!report.qualified && report.blockedReason && (
        <div className="px-3.5 py-2 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] text-amber-300 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            Adaptive Balanced Pro Gate: {report.blockedReason}
          </span>
          <span className="text-slate-400 text-[10px]">
            Requires ≥ 4/6 Core Pillars + Weighted Pro Score ≥ 68% + Hard Safety Guards
          </span>
        </div>
      )}

      {/* 6 Strict Pure Technical Pillars Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {report.pillars.map((pillar) => {
          const borderClass = pillar.passed
            ? 'border-emerald-500/40 bg-emerald-500/5'
            : 'border-slate-800 bg-[#12161F]';
          const biasBadge =
            pillar.bias === 'LONG'
              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
              : pillar.bias === 'SHORT'
              ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
              : 'bg-slate-800 border-slate-700 text-slate-400';

          return (
            <div
              key={pillar.key}
              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2 transition-all ${borderClass}`}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-cyan-400 font-bold">
                      RULE #{pillar.id}
                    </div>
                    <div className="text-xs font-extrabold text-white leading-snug">
                      {pillar.name}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${biasBadge}`}>
                      {pillar.bias}
                    </span>
                    {pillar.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <XCircle className="w-4 h-4 text-slate-600" />
                    )}
                  </div>
                </div>

                <div className="text-[11px] font-bold text-slate-100 break-words">
                  {pillar.reading}
                </div>
                <div className="text-[10px] text-slate-400 leading-snug break-words">
                  {pillar.detail}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 18 Verifiable Math-Based Technical, SMC & Session Modules Matrix */}
      {report.advancedTech && report.advancedTech.checks.length > 0 && (
        <div className="pt-2 border-t border-slate-800/90 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-300">
                18-Module Math, SMC & Session Suite (Live OHLCV + Orderflow + Multi-TF)
              </span>
              <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/40 text-indigo-300 text-[10px] font-bold">
                {report.advancedTech.checks.filter((c) => c.passed).length}/{report.advancedTech.checks.length} ALIGNED
              </span>
            </div>
            <div className="text-[10.5px] text-slate-300 font-semibold">
              🧭 {report.advancedTechLine}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-slate-300 bg-[#12161F] border border-slate-800/80 rounded-xl px-3 py-2">
            <span>
              🏛️ <strong className="text-violet-300">{report.smcSessionLine}</strong>
            </span>
            {report.orderflowSummaryLine && (
              <span>
                🌊 <strong className="text-cyan-300">{report.orderflowSummaryLine}</strong>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
            {report.advancedTech.checks.map((chk) => {
              const cardBorder =
                chk.status === 'blocked'
                  ? 'border-rose-500/50 bg-rose-500/10'
                  : chk.status === 'bullish'
                  ? 'border-emerald-500/35 bg-emerald-500/5'
                  : chk.status === 'bearish'
                  ? 'border-rose-500/30 bg-rose-500/5'
                  : 'border-slate-800 bg-[#12161F]';
              const badgeCls =
                chk.status === 'blocked'
                  ? 'bg-rose-500/25 border-rose-500/60 text-rose-200'
                  : chk.status === 'bullish'
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                  : chk.status === 'bearish'
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300';

              return (
                <div
                  key={chk.key}
                  className={`rounded-xl border p-3 flex flex-col justify-between gap-1.5 ${cardBorder}`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="text-[9px] text-indigo-400 font-bold">MOD #{chk.id}</div>
                      <div className="text-[11px] font-extrabold text-white leading-tight">
                        {chk.name}
                      </div>
                    </div>
                    <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold shrink-0 ${badgeCls}`}>
                      {chk.badge}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-bold text-slate-100 break-words leading-snug">
                    {chk.reading}
                  </div>
                  <div className="text-[9.5px] text-slate-400 leading-snug break-words">
                    {chk.detail}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Numeric Verification Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1 text-[10px]">
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">Closed Price</div>
          <div className="text-white font-bold">{formatTechnicalNumber(report.closePrice)}</div>
        </div>
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">EMA 20 / 50 / 200</div>
          <div className="text-cyan-300 font-bold truncate" title={`${formatTechnicalNumber(report.ema20)} / ${formatTechnicalNumber(report.ema50)} / ${formatTechnicalNumber(report.ema200)}`}>
            {formatTechnicalNumber(report.ema20)} / {formatTechnicalNumber(report.ema50)}
          </div>
        </div>
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">ADX (14) Filter</div>
          <div className={report.isTrending ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
            {report.adx14.toFixed(1)} ({report.isTrending ? '≥ 18 OK' : '< 18 CHOP'})
          </div>
        </div>
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">RSI (14)</div>
          <div className="text-amber-300 font-bold">{report.rsi14.toFixed(1)}</div>
        </div>
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">Volume / SMA(20)</div>
          <div className={report.volumeConfirmed ? 'text-emerald-300 font-bold' : 'text-slate-300 font-bold'}>
            {report.volumeRatio.toFixed(2)}x ({report.volumeConfirmed ? '≥ 1.15x' : 'Low'})
          </div>
        </div>
        <div className="bg-[#12161F] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="text-slate-500">ATR (14) · 1.5x SL</div>
          <div className="text-purple-300 font-bold">
            {formatTechnicalNumber(report.atr14)} ({report.atrPct.toFixed(2)}%)
          </div>
        </div>
      </div>
    </section>
  );
};
