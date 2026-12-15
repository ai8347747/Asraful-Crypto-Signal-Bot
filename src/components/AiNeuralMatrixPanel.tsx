import React, { useState } from 'react';
import { Cpu, Sparkles, ShieldAlert, ShieldCheck, RefreshCw, Activity } from 'lucide-react';
import {
  AiIndicatorSuiteResult,
  AiModuleCategory,
  AiVote,
} from '../utils/aiIndicatorsEngine';

interface AiNeuralMatrixPanelProps {
  suite: AiIndicatorSuiteResult;
  onRunGeminiCrossCheck: () => void;
  isGeminiRunning: boolean;
}

type CategoryTab = 'ALL' | AiModuleCategory;

function getVoteBadge(vote: AiVote) {
  if (vote === 'BULL') {
    return (
      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-bold text-[10px] whitespace-nowrap">
        🟢 BULL
      </span>
    );
  }
  if (vote === 'BEAR') {
    return (
      <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/50 text-rose-300 font-bold text-[10px] whitespace-nowrap">
        🔴 BEAR
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-300 font-bold text-[10px] whitespace-nowrap">
      🟡 NEUTRAL
    </span>
  );
}

const CATEGORY_TABS: { id: CategoryTab; label: string }[] = [
  { id: 'ALL', label: 'All 25' },
  { id: 'DEEP_VISION', label: 'Deep Learning & Vision' },
  { id: 'ORDER_DERIV', label: 'Order Flow & Derivatives' },
  { id: 'SELF_OPT_GUARDS', label: 'Self-Optimizing & Guards' },
];

export const AiNeuralMatrixPanel: React.FC<AiNeuralMatrixPanelProps> = ({
  suite,
  onRunGeminiCrossCheck,
  isGeminiRunning,
}) => {
  const [activeCategory, setActiveCategory] = useState<CategoryTab>('ALL');

  const visibleModules =
    activeCategory === 'ALL'
      ? suite.modules
      : suite.modules.filter((m) => m.category === activeCategory);

  const dirColor =
    suite.aiConsensusDirection === 'LONG'
      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
      : suite.aiConsensusDirection === 'SHORT'
      ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
      : 'bg-amber-500/20 border-amber-500/50 text-amber-300';

  const adv = suite.advanced;
  const inst = suite.institutional;
  const shieldBlocked = inst.manipulationGuard.blocksTrapEntry;

  return (
    <section className="bg-[#151A23] border border-cyan-500/35 rounded-2xl p-5 shadow-xl space-y-4 font-mono">
      {/* Matrix Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
            <Cpu className="w-4 h-4 text-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">
                AI Neural Indicator Matrix ({suite.activeModulesCount}/25 Active AI Modules)
              </h3>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">
                LIVE ON EVERY TICK • {suite.symbol.replace(/USDT$/, '/USDT')} ({suite.timeframe})
              </span>
              {adv.deepLob.isLiveDepth && (
                <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 text-[10px] font-bold">
                  @depth20@100ms LIVE
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${
                  shieldBlocked
                    ? 'bg-rose-500/20 border-rose-500/60 text-rose-200 animate-pulse'
                    : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {shieldBlocked ? (
                  <ShieldAlert className="w-3 h-3" />
                ) : (
                  <ShieldCheck className="w-3 h-3" />
                )}
                Manipulation Shield: {suite.manipulationShieldStatus}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 mt-1.5 font-semibold">
              {suite.consensusVoteSummary}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap items-center gap-3">
              <span>🟢 {suite.bullVotes} BULL</span>
              <span>🔴 {suite.bearVotes} BEAR</span>
              <span>🟡 {suite.neutralVotes} NEUTRAL</span>
              <span className="text-cyan-300">
                HMM: <strong>{suite.hmmRegime.state}</strong>
              </span>
              <span className="text-amber-300">
                Hurst H: <strong>{adv.hurst.h.toFixed(2)}</strong> ({adv.hurst.mode})
              </span>
              <span className="text-purple-300">
                Sharpe Rec: <strong>{adv.dqnRisk.recommendedLeverage}x</strong>
              </span>
              {(suite.hmmRegime.blocksLong ||
                suite.hmmRegime.blocksShort ||
                adv.finbertGuard.blocksFomoLong ||
                adv.finbertGuard.blocksFomoShort ||
                shieldBlocked) && (
                <span className="inline-flex items-center gap-1 text-rose-300 font-bold">
                  <ShieldAlert className="w-3 h-3" />
                  Guard Active (
                  {shieldBlocked
                    ? `Isolation Forest ${inst.manipulationGuard.maxZScore.toFixed(1)}σ`
                    : adv.finbertGuard.status !== 'CLEAR'
                    ? adv.finbertGuard.status
                    : 'HMM Counter-Regime Block'}
                  )
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-2 ${dirColor}`}>
            <Activity className="w-3.5 h-3.5" />
            <span>AI Consensus: {suite.aiConsensusScore}% ({suite.aiConsensusDirection})</span>
          </div>
          <button
            type="button"
            onClick={onRunGeminiCrossCheck}
            disabled={isGeminiRunning}
            className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-white text-[11px] font-bold flex items-center gap-1.5 transition-all shadow-lg shadow-purple-600/20"
          >
            {isGeminiRunning ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {isGeminiRunning ? 'Cross-Checking Gemini...' : 'Run Gemini Deep Cross-Check'}
          </button>
        </div>
      </div>

      {/* Category Filter Tabs + Key Institutional Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const count =
              tab.id === 'ALL'
                ? suite.modules.length
                : suite.modules.filter((m) => m.category === tab.id).length;
            const isActive = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                  isActive
                    ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200 shadow shadow-cyan-500/10'
                    : 'bg-[#12161F] border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-300">
          <span className="px-2 py-1 rounded bg-[#12161F] border border-slate-800">
            GA: <strong className="text-emerald-300">{inst.geneticOpt.paramLabel}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-[#12161F] border border-slate-800">
            Session: <strong className="text-cyan-300">{inst.tftSession.sessionName}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-[#12161F] border border-slate-800">
            Basis: <strong className="text-amber-300">{inst.spotPerpBasis.backingLabel}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-[#12161F] border border-slate-800">
            LOB: <strong className="text-cyan-300">{adv.deepLob.wallLabel}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-[#12161F] border border-slate-800">
            Hawkes: <strong className="text-purple-300">{inst.hawkesCluster.burstState}</strong>
          </span>
        </div>
      </div>

      {/* 25-Module Matrix Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
        {visibleModules.map((mod) => {
          const barColor =
            mod.vote === 'BULL'
              ? 'bg-emerald-500'
              : mod.vote === 'BEAR'
              ? 'bg-rose-500'
              : 'bg-amber-400';

          return (
            <div
              key={mod.key}
              className="bg-[#12161F] border border-slate-800 hover:border-slate-700 rounded-xl p-3 flex flex-col justify-between gap-2 transition-all"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <div className="text-[10px] text-cyan-400 font-bold">
                      #{String(mod.id).padStart(2, '0')} · {mod.weightPct}% WT
                    </div>
                    <div className="text-xs font-bold text-white leading-snug truncate" title={mod.name}>
                      {mod.shortName}
                    </div>
                  </div>
                  {getVoteBadge(mod.vote)}
                </div>

                <div className="text-[11px] font-extrabold text-slate-100 break-words">
                  {mod.reading}
                </div>
                <div className="text-[10px] text-slate-400 leading-snug break-words">
                  {mod.detail}
                </div>
              </div>

              <div className="space-y-1 pt-1.5 border-t border-slate-800/80">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-500">Conviction</span>
                  <span className="text-slate-200 font-bold">{mod.score}%</span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${Math.min(100, Math.max(8, mod.score))}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live MTF Ensemble & Gemini Cross-Check Verdict Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
        <div className="bg-[#12161F] border border-slate-800 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-400 font-bold">MTF Neural Ensemble Votes:</span>
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                ['5m', suite.mtfEnsemble.votes.tf5m],
                ['15m', suite.mtfEnsemble.votes.tf15m],
                ['1h', suite.mtfEnsemble.votes.tf1h],
                ['4h', suite.mtfEnsemble.votes.tf4h],
              ] as [string, AiVote][]
            ).map(([tf, v]) => (
              <span
                key={tf}
                className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                  v === 'BULL'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : v === 'BEAR'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                }`}
              >
                {tf}: {v}
              </span>
            ))}
          </div>
        </div>

        <div
          className={`rounded-xl px-3.5 py-2.5 border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            suite.geminiCrossCheck.status === 'ERROR'
              ? 'bg-rose-500/10 border-rose-500/40 text-rose-300'
              : suite.geminiCrossCheck.status === 'VERIFIED'
              ? 'bg-purple-500/10 border-purple-500/40 text-purple-200'
              : 'bg-[#12161F] border-slate-800 text-slate-300'
          }`}
        >
          <span className="font-bold">
            🧠 Gemini Cross-Check ({suite.geminiCrossCheck.verdict}):
          </span>
          <span className="truncate max-w-full">
            {suite.geminiCrossCheck.status === 'ERROR'
              ? suite.geminiCrossCheck.errorMessage
              : suite.geminiCrossCheck.summaryLine}
          </span>
        </div>
      </div>
    </section>
  );
};
