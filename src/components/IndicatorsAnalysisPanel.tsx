import React, { useMemo, useState } from 'react';
import {
  Activity,
  Sliders,
  TrendingUp,
  CheckCircle2,
  XCircle,
  AlertCircle,
  BarChart2,
  Compass,
  Layers,
  Filter,
  Cpu,
  Radio,
  Search,
} from 'lucide-react';
import {
  TechnicalConfluenceReport,
  formatTechnicalNumber,
} from '../utils/technicalEngine';
import { InstitutionalIndicatorData } from '../utils/institutionalIndicators';
import { NewsSentinelSnapshot } from '../services/freeNewsEngine';
import { formatSignalPrice } from '../utils/signalCenterStore';
import { AiIndicatorSuiteResult } from '../utils/aiIndicatorsEngine';
import { SMCAnalysisResult } from '../utils/smcEngine';
import { OrderflowFootprintReport } from '../utils/orderflowFootprintEngine';

interface IndicatorsAnalysisPanelProps {
  symbol: string;
  timeframe: string;
  report: TechnicalConfluenceReport;
  institutionalData?: InstitutionalIndicatorData;
  aiSuite?: AiIndicatorSuiteResult;
  smcResult?: SMCAnalysisResult;
  orderflowReport?: OrderflowFootprintReport;
  newsSentinel: NewsSentinelSnapshot | null;
  currentSignal?: any;
  onSelectSymbol?: (symbol: string) => void;
  onSelectTimeframe?: (tf: string) => void;
  quickPairs?: string[];
}

type IndicatorSectionFilter =
  | 'ALL'
  | 'TREND_OSC'
  | 'VOLUME_FLOW'
  | 'SMC_PIVOTS'
  | 'AI_QUANT'
  | 'MATH_CHECKS';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const IndicatorsAnalysisPanel: React.FC<IndicatorsAnalysisPanelProps> = ({
  symbol,
  timeframe,
  report,
  institutionalData,
  aiSuite,
  smcResult,
  orderflowReport,
  newsSentinel,
  onSelectSymbol,
  onSelectTimeframe,
  quickPairs = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'DOGEUSDT'],
}) => {
  const [sectionFilter, setSectionFilter] = useState<IndicatorSectionFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'BLOCKED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const pairLabel = symbol.replace(/USDT$/, '/USDT');
  const checks = report?.advancedTech?.checks || [];
  const pillars = report?.pillars || [];
  const aiModules = aiSuite?.modules || [];
  const activeSmcZones = useMemo(
    () => (smcResult?.zones || []).filter((z) => !z.mitigated).slice(0, 8),
    [smcResult]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const bullishCount = checks.filter((c) => c.status === 'bullish').length;
  const bearishCount = checks.filter((c) => c.status === 'bearish').length;
  const blockedCount = checks.filter((c) => c.status === 'blocked').length;
  const neutralCount = checks.filter((c) => c.status === 'neutral').length;

  const filteredChecks = useMemo(() => {
    return checks.filter((chk) => {
      if (statusFilter === 'BULLISH' && chk.status !== 'bullish') return false;
      if (statusFilter === 'BEARISH' && chk.status !== 'bearish') return false;
      if (statusFilter === 'BLOCKED' && chk.status !== 'blocked') return false;
      if (normalizedQuery) {
        return (
          chk.name.toLowerCase().includes(normalizedQuery) ||
          chk.reading.toLowerCase().includes(normalizedQuery) ||
          chk.detail.toLowerCase().includes(normalizedQuery)
        );
      }
      return true;
    });
  }, [checks, statusFilter, normalizedQuery]);

  const filteredAiModules = useMemo(() => {
    return aiModules.filter((mod) => {
      if (statusFilter === 'BULLISH' && mod.vote !== 'BULL') return false;
      if (statusFilter === 'BEARISH' && mod.vote !== 'BEAR') return false;
      if (statusFilter === 'BLOCKED' && mod.active) return false;
      if (normalizedQuery) {
        return (
          mod.name.toLowerCase().includes(normalizedQuery) ||
          mod.shortName.toLowerCase().includes(normalizedQuery) ||
          mod.category.toLowerCase().includes(normalizedQuery) ||
          mod.reading.toLowerCase().includes(normalizedQuery) ||
          mod.detail.toLowerCase().includes(normalizedQuery)
        );
      }
      return true;
    });
  }, [aiModules, statusFilter, normalizedQuery]);

  // Exact live checks from report.advancedTech.checks
  const supertrendCheck = checks.find((c) => c.key === 'supertrend');
  const ichimokuCheck = checks.find((c) => c.key === 'ichimoku');
  const squeezeCheck = checks.find((c) => c.key === 'ttm_squeeze');
  const rsiMacdDivCheck = checks.find((c) => c.key === 'rsi_macd_div');
  const cvdObvCheck = checks.find((c) => c.key === 'cvd_obv');
  const pivotsCheck = checks.find((c) => c.key === 'daily_weekly_pivots');

  // Exact live 6-pillar metrics
  const emaPillar = pillars.find((p) => p.key === 'ema_ribbon');
  const adxPillar = pillars.find((p) => p.key === 'adx_filter');
  const vwapVolPillar = pillars.find((p) => p.key === 'vwap_vol');
  const atrPillar = pillars.find((p) => p.key === 'atr_sizing');

  const rsiValue = Number.isFinite(report?.rsi14) ? report.rsi14 : 50;
  const adxValue = Number.isFinite(report?.adx14) ? report.adx14 : 0;
  const volRatio = Number.isFinite(report?.volumeRatio) ? report.volumeRatio : 0;
  const atrValue = Number.isFinite(report?.atr14) ? report.atr14 : 0;
  const atrPct = Number.isFinite(report?.atrPct) ? report.atrPct : 0;

  const totalIndicatorCount =
    pillars.length + checks.length + aiModules.length + (institutionalData ? 6 : 0) + (orderflowReport ? 6 : 0) + (smcResult ? 3 : 0);

  const showSection = (sec: IndicatorSectionFilter) => sectionFilter === 'ALL' || sectionFilter === sec;

  return (
    <section className="space-y-5 font-mono text-xs pb-8">
      {/* Top Header, Pair Switcher, Timeframe Switcher & Search */}
      <div className="bg-[#0D1424] border border-slate-800/80 rounded-[24px] p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center text-white shadow-lg shadow-orange-500/20 shrink-0">
              <Sliders className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-extrabold text-white tracking-tight font-sans">{pairLabel}</h2>
                <span className="text-[11px] font-bold text-emerald-400">
                  {timeframe} Closed
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-[11px] font-bold text-sky-400 tabular-nums">
                  {report.corePillarsPassed}/{report.totalPillars} Pillars ({report.weightedProScore}%)
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-[11px] font-bold text-amber-300 tabular-nums">
                  {totalIndicatorCount} Live Indicators
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 font-sans">
                Unified Institutional Indicator Suite — Trend, Oscillators, VPVR, Orderflow, SMC, Pivots &amp; 25 AI Quant Modules
              </p>
            </div>
          </div>

          {/* Search Indicator Input */}
          <div className="relative w-full lg:w-72 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search RSI, Kalman, FVG, VWAP..."
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#080E1B] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Pair + Timeframe Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
          {onSelectSymbol && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] text-slate-400 uppercase tracking-wider mr-1">Pair:</span>
              {quickPairs.map((p) => {
                const active = p === symbol;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onSelectSymbol(p)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                        : 'bg-[#080E1B] border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                    }`}
                  >
                    {p.replace(/USDT$/, '')}
                  </button>
                );
              })}
            </div>
          )}

          {onSelectTimeframe && (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-slate-400 uppercase tracking-wider mr-1">TF:</span>
              {TIMEFRAMES.map((tf) => {
                const active = tf === timeframe;
                return (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onSelectTimeframe(tf)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                        : 'bg-[#080E1B] border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                    }`}
                  >
                    {tf}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Indicator Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
          {(
            [
              { id: 'ALL', label: `All Indicators (${totalIndicatorCount})` },
              { id: 'TREND_OSC', label: 'Trend & Oscillators' },
              { id: 'VOLUME_FLOW', label: 'Volume, VPVR & Orderflow' },
              { id: 'SMC_PIVOTS', label: 'SMC & Pivots' },
              { id: 'AI_QUANT', label: `25 AI Quant (${aiModules.length})` },
              { id: 'MATH_CHECKS', label: `18+ Confluence Checks (${checks.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionFilter(tab.id)}
              className={`px-3 py-2 rounded-xl text-[11px] font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                sectionFilter === tab.id
                  ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                  : 'bg-[#080E1B] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Indicator Overview & Consensus Scorecard */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-[#0D1424] border border-slate-800/80 p-4 rounded-2xl space-y-1">
          <div className="text-slate-400 text-[10px] uppercase font-bold">Technical Consensus</div>
          <div className="text-2xl font-extrabold text-amber-400 tabular-nums">
            {report.weightedProScore}%
          </div>
          <div className="text-[11px] font-bold text-slate-300">
            {report.direction === 'LONG' ? 'BULLISH ALIGNMENT' : report.direction === 'SHORT' ? 'BEARISH PRESSURE' : 'NEUTRAL / RANGING'}
          </div>
        </div>

        <div className="bg-[#0D1424] border border-slate-800/80 p-4 rounded-2xl space-y-1">
          <div className="text-slate-400 text-[10px] uppercase font-bold">25-Module AI Consensus</div>
          <div className="text-2xl font-extrabold text-purple-400 tabular-nums">
            {aiSuite ? `${aiSuite.aiConsensusScore}%` : '--'}
          </div>
          <div className="text-[11px] text-slate-300 tabular-nums truncate">
            {aiSuite ? `${aiSuite.bullVotes} Bull · ${aiSuite.bearVotes} Bear · ${aiSuite.aiConsensusDirection}` : 'Computing AI suite...'}
          </div>
        </div>

        <div className="bg-[#0D1424] border border-slate-800/80 p-4 rounded-2xl space-y-1">
          <div className="text-slate-400 text-[10px] uppercase font-bold">RSI (14) &amp; MFI (14)</div>
          <div className="text-2xl font-extrabold text-sky-400 tabular-nums">
            {rsiValue.toFixed(1)}
            {institutionalData && (
              <span className="text-xs text-slate-400 font-semibold ml-2">
                MFI {institutionalData.mfi14.toFixed(1)}
              </span>
            )}
          </div>
          <div className="text-[11px] font-bold">
            {rsiValue >= 70 ? (
              <span className="text-amber-400">Overbought Zone</span>
            ) : rsiValue <= 30 ? (
              <span className="text-sky-400">Oversold Zone</span>
            ) : (
              <span className="text-emerald-400">Healthy Momentum</span>
            )}
          </div>
        </div>

        <div className="bg-[#0D1424] border border-slate-800/80 p-4 rounded-2xl space-y-1">
          <div className="text-slate-400 text-[10px] uppercase font-bold">Math &amp; Macro Tally</div>
          <div className="text-xl font-extrabold flex items-center gap-2 tabular-nums">
            <span className="text-emerald-400">+{bullishCount}</span>
            <span className="text-slate-600">/</span>
            <span className="text-rose-400">-{bearishCount}</span>
            <span className="text-xs text-slate-400 font-medium">({neutralCount}N · {blockedCount}B)</span>
          </div>
          <div className="text-[11px] text-amber-300 font-semibold truncate">
            F&amp;G {newsSentinel?.fng ? `${newsSentinel.fng.score}/100 · ${newsSentinel.fng.label}` : 'Loading...'}
          </div>
        </div>
      </div>

      {/* Core 6 Institutional Pillars Bar */}
      {showSection('TREND_OSC') && pillars.length > 0 && (
        <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Core 6 Technical Confluence Pillars ({report.corePillarsPassed}/{report.totalPillars} Passed)
              </h3>
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Close ${formatSignalPrice(report.closePrice)}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {pillars.map((pillar) => (
              <div
                key={pillar.key}
                className={`p-3 rounded-xl border space-y-1 ${
                  pillar.passed
                    ? 'bg-[#080E1B] border-emerald-500/30'
                    : 'bg-[#080E1B] border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white text-xs truncate">{pillar.name}</span>
                  <span
                    className={`text-[10px] font-bold shrink-0 ${
                      pillar.passed ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {pillar.passed ? 'PASS ✓' : 'WAIT'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 truncate">{pillar.reading}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Categorized Technical Indicators (Trend, Oscillators, Volume/Orderflow, Volatility/Pivots) */}
      {(showSection('TREND_OSC') || showSection('VOLUME_FLOW') || showSection('SMC_PIVOTS')) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Category 1: Trend & Moving Averages */}
          {showSection('TREND_OSC') && (
            <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800/80">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                    Trend &amp; Moving Average Suite
                  </h3>
                </div>
                <span className={`text-[10.5px] font-bold ${report.isTrending ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {report.isTrending ? 'TRENDING' : 'RANGE / CHOP'}
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">Supertrend (10, 3)</div>
                    <div className="text-[10.5px] text-slate-400 truncate">
                      {supertrendCheck?.reading ||
                        (institutionalData
                          ? `${institutionalData.supertrendDirection} @ $${formatSignalPrice(institutionalData.supertrendLevel)}`
                          : 'ATR Trailing Stop')}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      supertrendCheck?.status === 'bullish'
                        ? 'text-emerald-400'
                        : supertrendCheck?.status === 'bearish'
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {supertrendCheck?.badge || institutionalData?.supertrendDirection || 'WAIT'}
                  </span>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">EMA Ribbon (20 / 50 / 200)</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {emaPillar?.reading ||
                        `EMA20 ${formatSignalPrice(report.ema20)} · EMA50 ${formatSignalPrice(report.ema50)} · EMA200 ${formatSignalPrice(report.ema200)}`}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      report.emaRibbonFlag && report.emaRibbonFlag !== 'NONE'
                        ? 'text-amber-300'
                        : report.emaAlignment === 'BULLISH'
                        ? 'text-emerald-400'
                        : report.emaAlignment === 'BEARISH'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {report.emaRibbonFlag && report.emaRibbonFlag !== 'NONE'
                      ? report.emaRibbonFlag
                      : report.emaAlignment}
                  </span>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">ADX (14) Trend Strength</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {adxPillar?.reading ||
                        `ADX ${adxValue.toFixed(1)} · +DI ${report.diPlus14.toFixed(1)} / -DI ${report.diMinus14.toFixed(1)}`}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 tabular-nums ${
                      adxValue >= 25 ? 'text-emerald-400' : adxValue >= 18 ? 'text-sky-400' : 'text-rose-400'
                    }`}
                  >
                    {adxValue >= 25 ? `STRONG ${adxValue.toFixed(1)}` : adxValue >= 18 ? `ACTIVE ${adxValue.toFixed(1)}` : `CHOP ${adxValue.toFixed(1)}`}
                  </span>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">Ichimoku Kumo Cloud &amp; TK Cross</div>
                    <div className="text-[10.5px] text-slate-400 truncate">
                      {ichimokuCheck?.reading ||
                        (institutionalData
                          ? `Cloud ${institutionalData.ichimokuStatus} · TK ${institutionalData.tkCross}`
                          : 'Tenkan-sen / Kijun-sen')}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      ichimokuCheck?.status === 'bullish'
                        ? 'text-emerald-400'
                        : ichimokuCheck?.status === 'bearish'
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {ichimokuCheck?.badge || institutionalData?.ichimokuStatus || 'IN CLOUD'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Category 2: Momentum & Oscillators */}
          {showSection('TREND_OSC') && (
            <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800/80">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-sky-400" />
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                    Momentum, Volatility &amp; Oscillators
                  </h3>
                </div>
                <span className="text-[10.5px] font-bold text-sky-400 tabular-nums">
                  ATR {atrPct.toFixed(2)}%
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-200">Relative Strength Index (RSI 14)</div>
                      <div className="text-[10.5px] text-slate-400 truncate">
                        {report.momentumLine || `RSI(14) ${rsiValue.toFixed(1)}`}
                      </div>
                    </div>
                    <span className="text-sky-400 font-bold tabular-nums text-sm shrink-0">
                      {rsiValue.toFixed(1)}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        rsiValue >= 70 ? 'bg-amber-400' : rsiValue <= 30 ? 'bg-sky-400' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, rsiValue))}%` }}
                    />
                  </div>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">MACD (12, 26, 9)</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      Hist {formatTechnicalNumber(report.macdHistogram)} · {report.macdStateLabel}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      report.macdRising && report.macdHistogram >= 0
                        ? 'text-emerald-400'
                        : report.macdFalling && report.macdHistogram <= 0
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {report.macdStateLabel || 'NEUTRAL'}
                  </span>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">TTM Squeeze &amp; ATR (14)</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {squeezeCheck?.reading || atrPillar?.reading || `ATR ${formatTechnicalNumber(atrValue)} (${atrPct.toFixed(2)}%)`}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      squeezeCheck?.status === 'bullish'
                        ? 'text-emerald-400'
                        : squeezeCheck?.status === 'bearish'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {squeezeCheck?.badge || (institutionalData?.ttmSqueeze ? 'SQUEEZE ON' : 'CLEAR')}
                  </span>
                </div>

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">RSI / MACD Divergence &amp; MFI (14)</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {rsiMacdDivCheck?.reading ||
                        (institutionalData ? `MFI ${institutionalData.mfi14.toFixed(1)} · ${institutionalData.divergence}` : 'No Divergence')}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      rsiMacdDivCheck?.status === 'bullish'
                        ? 'text-emerald-400'
                        : rsiMacdDivCheck?.status === 'bearish'
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {rsiMacdDivCheck?.badge || 'CLEAR'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Category 3: Volume, VPVR & Orderflow Indicators */}
          {showSection('VOLUME_FLOW') && (
            <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800/80">
                <div className="flex items-center gap-2">
                  <BarChart2 className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                    Volume, VWAP, VPVR &amp; Orderflow
                  </h3>
                </div>
                <span
                  className={`text-[10.5px] font-bold ${
                    orderflowReport?.bias === 'BULLISH'
                      ? 'text-emerald-400'
                      : orderflowReport?.bias === 'BEARISH'
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  {orderflowReport?.bias || 'LIVE FLOW'}
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">Volume vs 20-SMA &amp; VWAP</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {vwapVolPillar?.reading || `Vol ${volRatio.toFixed(2)}x · VWAP $${formatSignalPrice(report.vwap)}`}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 tabular-nums ${
                      report.lowVolumeWarning || volRatio < 0.85
                        ? 'text-rose-400'
                        : report.aboveVwap
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {volRatio.toFixed(2)}x · {report.aboveVwap ? 'ABOVE' : 'BELOW'}
                  </span>
                </div>

                {institutionalData && (
                  <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-200">Volume Profile (VPVR)</div>
                      <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                        POC ${formatSignalPrice(institutionalData.poc)} · VAH ${formatSignalPrice(institutionalData.vah)} · VAL ${formatSignalPrice(institutionalData.val)}
                      </div>
                    </div>
                    <span className="text-[10.5px] font-bold text-indigo-400 shrink-0">
                      {orderflowReport?.priceLocationInVa?.replace(/_/g, ' ') || 'VPVR'}
                    </span>
                  </div>
                )}

                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-200">CVD / OBV &amp; Delta River</div>
                    <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                      {orderflowReport
                        ? `Delta ${orderflowReport.latestCandleDeltaFormatted} (${orderflowReport.deltaRiverSlope}) · ${orderflowReport.stackedImbalanceType.replace(/_/g, ' ')}`
                        : cvdObvCheck?.reading || 'Cumulative Volume Delta'}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-bold shrink-0 ${
                      orderflowReport?.deltaRiverSlope === 'BULLISH' || cvdObvCheck?.status === 'bullish'
                        ? 'text-emerald-400'
                        : orderflowReport?.deltaRiverSlope === 'BEARISH' || cvdObvCheck?.status === 'bearish'
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {orderflowReport?.deltaRiverSlope || cvdObvCheck?.badge || 'NEUTRAL'}
                  </span>
                </div>

                {orderflowReport && (
                  <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-200">Footprint Absorption, Trapped &amp; Basis</div>
                      <div className="text-[10.5px] text-slate-400 truncate tabular-nums">
                        Abs: {orderflowReport.absorptionSignal.replace(/_/g, ' ')} · Trapped: {orderflowReport.trappedTraders.replace(/_/g, ' ')}
                        {typeof orderflowReport.basisPct === 'number' ? ` · Basis ${orderflowReport.basisPct.toFixed(3)}%` : ''}
                      </div>
                    </div>
                    <span className="text-[10.5px] font-bold text-sky-400 shrink-0">
                      {orderflowReport.dataMode === 'LIVE_AGG_TRADES' ? 'LIVE TICKS' : 'OHLCV'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Category 4: SMC Structure, Order Blocks, FVGs & Pivot Ladder */}
          {showSection('SMC_PIVOTS') && (
            <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800/80">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-purple-400" />
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                    SMC Structure, Order Blocks &amp; Pivots
                  </h3>
                </div>
                <span
                  className={`text-[10.5px] font-bold ${
                    smcResult?.marketTrend === 'BULLISH'
                      ? 'text-emerald-400'
                      : smcResult?.marketTrend === 'BEARISH'
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  {smcResult ? `${smcResult.marketTrend} · ${smcResult.recentEvent}` : 'SMC'}
                </span>
              </div>

              <div className="space-y-2.5">
                {/* Daily Pivot Ladder */}
                {institutionalData && (
                  <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-200">Daily Pivot Ladder</span>
                      <span className="text-[10px] text-amber-300 font-bold">
                        {pivotsCheck?.badge || 'PIVOTS'}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 text-center tabular-nums text-[10px]">
                      <div className="p-1.5 rounded-lg bg-[#0D1424] border border-rose-500/20">
                        <div className="text-slate-500">R2</div>
                        <div className="text-rose-400 font-bold">{formatSignalPrice(institutionalData.pivots.r2)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-[#0D1424] border border-rose-500/20">
                        <div className="text-slate-500">R1</div>
                        <div className="text-rose-300 font-bold">{formatSignalPrice(institutionalData.pivots.r1)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-[#0D1424] border border-amber-500/30">
                        <div className="text-slate-500">P</div>
                        <div className="text-amber-300 font-bold">{formatSignalPrice(institutionalData.pivots.pivot)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-[#0D1424] border border-emerald-500/20">
                        <div className="text-slate-500">S1</div>
                        <div className="text-emerald-300 font-bold">{formatSignalPrice(institutionalData.pivots.s1)}</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-[#0D1424] border border-emerald-500/20">
                        <div className="text-slate-500">S2</div>
                        <div className="text-emerald-400 font-bold">{formatSignalPrice(institutionalData.pivots.s2)}</div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Active Unmitigated SMC Zones (OBs & FVGs) */}
                <div className="p-3 bg-[#080E1B] border border-slate-800/80 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-200">
                      Unmitigated Order Blocks &amp; FVGs ({activeSmcZones.length})
                    </span>
                    <span className="text-[10px] text-purple-400 font-bold">
                      {smcResult?.chochDetected ? 'CHoCH' : smcResult?.bosDetected ? 'BOS' : 'ACTIVE'}
                    </span>
                  </div>
                  {activeSmcZones.length === 0 ? (
                    <div className="text-[10.5px] text-slate-500">
                      No unmitigated SMC Order Blocks or Fair Value Gaps on current lookback.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 tabular-nums">
                      {activeSmcZones.slice(0, 6).map((z) => {
                        const isBull = z.type.startsWith('bullish');
                        const label = z.type.replace('_', ' ').toUpperCase();
                        return (
                          <div
                            key={z.id}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0D1424] border border-slate-800 flex items-center justify-between gap-2 text-[10px]"
                          >
                            <span className={`font-bold ${isBull ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {label}
                            </span>
                            <span className="text-slate-300">
                              {formatSignalPrice(z.bottom)} – {formatSignalPrice(z.top)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 25-Module AI & Quantitative Indicator Suite */}
      {showSection('AI_QUANT') && aiSuite && (
        <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <div className="flex items-center gap-2 min-w-0">
              <Cpu className="w-4 h-4 text-purple-400 shrink-0" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
                25-Module AI &amp; Quantitative Indicator Suite ({filteredAiModules.length}/{aiModules.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
              <span className="text-purple-300 font-bold">{aiSuite.consensusVoteSummary}</span>
              <span className="text-slate-600">·</span>
              <span
                className={`font-bold ${
                  aiSuite.manipulationShieldStatus === 'Clear' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                Shield: {aiSuite.manipulationShieldStatus}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredAiModules.map((mod) => (
              <div
                key={`ai_mod_${mod.id}_${mod.key}`}
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  mod.vote === 'BULL'
                    ? 'bg-[#080E1B] border-emerald-500/25'
                    : mod.vote === 'BEAR'
                    ? 'bg-[#080E1B] border-rose-500/25'
                    : 'bg-[#080E1B] border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white truncate">
                    #{mod.id} {mod.name}
                  </span>
                  <span
                    className={`text-[10px] font-extrabold shrink-0 tabular-nums ${
                      mod.vote === 'BULL'
                        ? 'text-emerald-400'
                        : mod.vote === 'BEAR'
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {mod.vote} {mod.score}%
                  </span>
                </div>
                <div className="text-[11px] text-sky-300 truncate">{mod.reading}</div>
                <div className="text-[10px] text-slate-400 font-sans line-clamp-2">{mod.detail}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All 18+ Mathematical & SMC Confluence Checks */}
      {showSection('MATH_CHECKS') && (
        <div className="bg-[#0D1424] border border-slate-800/80 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-amber-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                All 18+ Mathematical &amp; Confluence Indicator Checks ({filteredChecks.length})
              </h3>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(['ALL', 'BULLISH', 'BEARISH', 'BLOCKED'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setStatusFilter(cat)}
                  className={`px-2.5 py-1 rounded-xl text-[10.5px] font-bold border transition-all cursor-pointer ${
                    statusFilter === cat
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                      : 'bg-[#080E1B] border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredChecks.map((chk) => (
              <div
                key={chk.key}
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  chk.status === 'blocked'
                    ? 'bg-rose-500/10 border-rose-500/40'
                    : chk.status === 'bullish'
                    ? 'bg-[#080E1B] border-emerald-500/30'
                    : chk.status === 'bearish'
                    ? 'bg-[#080E1B] border-rose-500/30'
                    : 'bg-[#080E1B] border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white flex items-center gap-1.5 truncate">
                    {chk.status === 'bullish' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : chk.status === 'blocked' || chk.status === 'bearish' ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    <span className="truncate">{chk.name}</span>
                  </span>
                  <span
                    className={`text-[10px] font-bold shrink-0 ${
                      chk.status === 'blocked' || chk.status === 'bearish'
                        ? 'text-rose-400'
                        : chk.status === 'bullish'
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {chk.badge}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 font-mono">{chk.reading}</div>
                <div className="text-[10px] text-slate-400 font-sans">{chk.detail}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
