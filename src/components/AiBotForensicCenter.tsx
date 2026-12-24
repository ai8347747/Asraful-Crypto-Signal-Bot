import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  Search,
  RefreshCw,
  Copy,
  FileJson,
  BookmarkPlus,
  History,
  AlertTriangle,
  ShieldAlert,
  TrendingUp,
  SlidersHorizontal,
  Clock,
  BarChart3,
  Trophy,
  Ban,
  CheckCircle2,
  Database,
  Sparkles,
  FileSpreadsheet,
} from 'lucide-react';
import {
  DateFilterKey,
  ForensicSignalHistoryRecord,
  ForensicTradeRecord,
  ParsedForensicQuery,
  PostmortemLogRecord,
  SUPER_TEN_INDICATORS,
  buildSlAuditAndLeaderboard,
  computeBstSessionReport,
  computeConfluenceBreakdown,
  computePairRankings,
  computeSlVsTpComparison,
  exportForensicJson,
  exportSlAuditToCsv,
  filterMatchedTrades,
  formatForensicMarkdownReport,
  matchTradesWithHistory,
  parseForensicQuery,
  runWhatIfSimulator,
} from '../utils/aiBotForensicEngine';
import {
  fetchForensicAuditDataset,
  savePostmortemLog,
} from '../services/aiBotForensicService';

type SubTab =
  | 'sl-audit'
  | 'sl-vs-tp'
  | 'what-if'
  | 'blacklist'
  | 'sessions'
  | 'history';

export interface AiBotForensicCenterProps {
  onBackToDashboard: () => void;
}

const DATE_FILTER_LABELS: Record<DateFilterKey, string> = {
  ALL_TIME: 'All Time',
  TODAY: 'Today (BST)',
  YESTERDAY: 'Yesterday (BST)',
  LAST_7_DAYS: 'Last 7 Days',
};

const EMPTY_BN_MESSAGE = 'এই ফিল্টারে কোনো সেভ করা ডেটা পাওয়া যায়নি';

export const AiBotForensicCenter: React.FC<AiBotForensicCenterProps> = ({
  onBackToDashboard,
}) => {
  const [loading, setLoading] = useState(true);
  const [trades, setTrades] = useState<ForensicTradeRecord[]>([]);
  const [signalsHistory, setSignalsHistory] = useState<ForensicSignalHistoryRecord[]>([]);
  const [postmortemLogs, setPostmortemLogs] = useState<PostmortemLogRecord[]>([]);
  const [dataSource, setDataSource] = useState<'DEDICATED_TABLES' | 'SIGNALS_HISTORY_FALLBACK' | 'EMPTY'>('EMPTY');
  const [schemaWarning, setSchemaWarning] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Global controls & NLP search
  const [dateFilter, setDateFilter] = useState<DateFilterKey>('ALL_TIME');
  const [queryInput, setQueryInput] = useState('');
  const [activeParsedQuery, setActiveParsedQuery] = useState<ParsedForensicQuery | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<SubTab>('sl-audit');

  // What-If simulator state
  const [excludedIndicators, setExcludedIndicators] = useState<string[]>([]);
  const [requireAdxAbove25, setRequireAdxAbove25] = useState(false);
  const [excludeOverboughtRsi, setExcludeOverboughtRsi] = useState(false);
  const [minConfluenceScore, setMinConfluenceScore] = useState(60);

  // Feedback state
  const [toast, setToast] = useState<string | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [selectedHistoryLog, setSelectedHistoryLog] = useState<PostmortemLogRecord | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  const loadDataset = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await fetchForensicAuditDataset();
    if (!res.ok && res.error) {
      setLoadError(res.error);
    }
    setTrades(res.trades);
    setSignalsHistory(res.signalsHistory);
    setPostmortemLogs(res.postmortemLogs);
    setDataSource(res.dataSource);
    setSchemaWarning(res.warning || null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadDataset();
  }, [loadDataset]);

  // Match all saved trades with saved signals_history snapshots (read-only offline join)
  const matchedAll = useMemo(
    () => matchTradesWithHistory(trades, signalsHistory),
    [trades, signalsHistory]
  );

  // Effective filters (global dropdown + optional pair/indicator from parsed NL query)
  const activePairSymbol = activeParsedQuery?.pairSymbol ?? null;
  const activeIndicatorKey = activeParsedQuery?.indicatorKey ?? null;

  const filteredTrades = useMemo(
    () => filterMatchedTrades(matchedAll, dateFilter, activePairSymbol),
    [matchedAll, dateFilter, activePairSymbol]
  );

  const summaryStats = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let pending = 0;
    for (const m of filteredTrades) {
      if (m.outcome === 'WIN') wins += 1;
      else if (m.outcome === 'LOSS') losses += 1;
      else pending += 1;
    }
    const resolved = wins + losses;
    const winRatePct = resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : 0;
    return { total: filteredTrades.length, wins, losses, pending, resolved, winRatePct };
  }, [filteredTrades]);

  const { slTrades, leaderboard, rows: slAuditRows } = useMemo(
    () => buildSlAuditAndLeaderboard(filteredTrades, activeIndicatorKey),
    [filteredTrades, activeIndicatorKey]
  );

  const slVsTpRows = useMemo(
    () => computeSlVsTpComparison(filteredTrades),
    [filteredTrades]
  );

  const availableIndicatorsForWhatIf = useMemo(() => {
    const keys = new Map<string, string>();
    for (const ind of SUPER_TEN_INDICATORS) {
      keys.set(ind.key, ind.name);
    }
    for (const r of slVsTpRows) {
      if (!keys.has(r.key)) keys.set(r.key, r.name);
    }
    return Array.from(keys.entries()).map(([key, name]) => ({ key, name }));
  }, [slVsTpRows]);

  const whatIfResult = useMemo(
    () =>
      runWhatIfSimulator(filteredTrades, {
        excludedIndicatorKeys: excludedIndicators,
        requireAdxAbove25,
        excludeOverboughtRsi,
        minConfluenceScore,
      }),
    [filteredTrades, excludedIndicators, requireAdxAbove25, excludeOverboughtRsi, minConfluenceScore]
  );

  const confluenceBuckets = useMemo(
    () => computeConfluenceBreakdown(filteredTrades),
    [filteredTrades]
  );

  const pairRankings = useMemo(
    () => computePairRankings(filteredTrades),
    [filteredTrades]
  );

  const sessionRows = useMemo(
    () => computeBstSessionReport(filteredTrades),
    [filteredTrades]
  );

  const activeReportTitle = useMemo(() => {
    if (activeParsedQuery?.pair) {
      return `${activeParsedQuery.pair} Forensic Post-Mortem Audit`;
    }
    if (activeParsedQuery?.intent === 'INDICATOR_BLAME') {
      return 'SUPER TEN Indicator Blame & Culprit Audit';
    }
    if (activeParsedQuery?.intent === 'SESSION_REPORT') {
      return 'Bangladesh Time (Asia/Dhaka) Session Report';
    }
    if (activeParsedQuery?.intent === 'PAIR_RANKING') {
      return 'Pair Performance & Blacklist Audit';
    }
    return 'All SL Forensic Audit Report';
  }, [activeParsedQuery]);

  const markdownReport = useMemo(
    () =>
      formatForensicMarkdownReport({
        title: activeReportTitle,
        dateFilter,
        totalTrades: summaryStats.total,
        winCount: summaryStats.wins,
        lossCount: summaryStats.losses,
        pendingCount: summaryStats.pending,
        leaderboard,
        rows: slAuditRows,
        sessions: sessionRows,
        blacklist: pairRankings.blacklist,
      }),
    [
      activeReportTitle,
      dateFilter,
      summaryStats,
      leaderboard,
      slAuditRows,
      sessionRows,
      pairRankings.blacklist,
    ]
  );

  const handleRunSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parsed = parseForensicQuery(queryInput, dateFilter);
    setActiveParsedQuery(parsed);
    setDateFilter(parsed.dateFilter);

    if (parsed.intent === 'SESSION_REPORT') {
      setActiveSubTab('sessions');
    } else if (parsed.intent === 'PAIR_RANKING') {
      setActiveSubTab('blacklist');
    } else if (parsed.intent === 'INDICATOR_BLAME') {
      setActiveSubTab('sl-vs-tp');
    } else {
      setActiveSubTab('sl-audit');
    }
  };

  const handleGenerateAllSlAudit = () => {
    setQueryInput('');
    setActiveParsedQuery({
      raw: 'All SL Report',
      intent: 'ALL_SL_AUDIT',
      pair: null,
      pairSymbol: null,
      dateFilter,
      indicatorKey: null,
      confidenceLabel: 'Global SL Audit',
    });
    setActiveSubTab('sl-audit');
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied! ✅');
    } catch {
      showToast('কপি করা যায়নি — ম্যানুয়ালি সিলেক্ট করুন');
    }
  };

  const handleExportCsv = () => {
    if (slAuditRows.length === 0) {
      showToast(EMPTY_BN_MESSAGE);
      return;
    }
    exportSlAuditToCsv(slAuditRows, `asraful_sl_audit_${dateFilter.toLowerCase()}.csv`);
    showToast('CSV ডাউনলোড হয়েছে ✅');
  };

  const handleExportJson = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      timezone: 'Asia/Dhaka (UTC+6)',
      dateFilter,
      dataSource,
      summary: summaryStats,
      leaderboard,
      slAuditRows,
      slVsTpComparison: slVsTpRows,
      confluenceBreakdown: confluenceBuckets,
      pairRankings,
      bstSessions: sessionRows,
    };
    exportForensicJson(payload, `asraful_forensic_audit_${dateFilter.toLowerCase()}.json`);
    showToast('JSON ডাউনলোড হয়েছে ✅');
  };

  const handleSaveReport = async () => {
    if (filteredTrades.length === 0) {
      showToast(EMPTY_BN_MESSAGE);
      return;
    }
    setSavingReport(true);
    const topCulprit = leaderboard[0]
      ? `${leaderboard[0].name} (${leaderboard[0].wrongCount} বার ভুল)`
      : 'No SL culprit in selected range';
    const res = await savePostmortemLog({
      symbol: activeParsedQuery?.pair || 'ALL_PAIRS',
      outcome: `${summaryStats.wins} WIN / ${summaryStats.losses} SL`,
      root_cause: topCulprit,
      full_report: markdownReport,
      intent: activeParsedQuery?.intent || 'ALL_SL_AUDIT',
      date_filter: dateFilter,
    });
    setSavingReport(false);

    if (res.ok && res.log) {
      setPostmortemLogs((prev) => [res.log!, ...prev]);
      showToast('Supabase postmortem_logs-এ সেভ হয়েছে ✅');
    } else {
      showToast(res.error || 'রিপোর্ট সেভ করা যায়নি');
    }
  };

  const toggleExcludedIndicator = (key: string) => {
    setExcludedIndicators((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const quickChips: Array<{ id: string; label: string; onClick: () => void; active: boolean }> = [
    {
      id: 'all-sl',
      label: 'All SL Report',
      active: activeSubTab === 'sl-audit',
      onClick: handleGenerateAllSlAudit,
    },
    {
      id: 'sl-vs-tp',
      label: 'SL vs TP Compare',
      active: activeSubTab === 'sl-vs-tp',
      onClick: () => setActiveSubTab('sl-vs-tp'),
    },
    {
      id: 'what-if',
      label: 'What-If Simulator',
      active: activeSubTab === 'what-if',
      onClick: () => setActiveSubTab('what-if'),
    },
    {
      id: 'blacklist',
      label: 'Blacklist Pairs',
      active: activeSubTab === 'blacklist',
      onClick: () => setActiveSubTab('blacklist'),
    },
    {
      id: 'sessions',
      label: 'Session Heatmap',
      active: activeSubTab === 'sessions',
      onClick: () => setActiveSubTab('sessions'),
    },
    {
      id: 'history',
      label: `Saved History (${postmortemLogs.length})`,
      active: activeSubTab === 'history',
      onClick: () => setActiveSubTab('history'),
    },
  ];

  const sourceBadgeLabel =
    dataSource === 'DEDICATED_TABLES'
      ? 'trades_portfolio + signals_history'
      : dataSource === 'SIGNALS_HISTORY_FALLBACK'
      ? 'signals_history (read-only)'
      : 'No Supabase Data';

  return (
    <main className="flex-1 p-4 lg:p-6 max-w-[1600px] mx-auto w-full space-y-5 text-slate-200">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shadow-2xl border border-emerald-400/50 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#161C28] hover:bg-[#1E2536] text-xs text-emerald-400 font-bold border border-slate-700/80 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Dashboard</span>
          </button>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400" />
              <span>AIBot • Forensic Audit &amp; Performance Analytics</span>
            </h1>
            <p className="text-[11px] text-slate-400">
              ASRAFUL CRYPTO SIGNAL — 100% Offline Saved Supabase Analytics (No Live Price / No Telegram)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111621] border border-slate-700/80 text-[11px] font-mono text-cyan-300">
            <Database className="w-3.5 h-3.5" />
            <span>{sourceBadgeLabel}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadDataset()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh DB</span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {schemaWarning && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{schemaWarning}</span>
        </div>
      )}
      {loadError && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-200 text-xs flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>Supabase read error: {loadError}</span>
        </div>
      )}

      {/* 1. Multilingual Natural Language Search + Global Controls */}
      <section className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl">
        <form onSubmit={handleRunSearch} className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder='লিখুন: "ajke sob sl report" • "trx/usd keno sl hit korlo" • "kon indicator beshi vul diche" • "kon somoy beshi sl hit hoy"'
              className="w-full bg-[#0B1019] border border-slate-700 focus:border-violet-500 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          <select
            aria-label="Date Filter (Asia/Dhaka BST)"
            value={dateFilter}
            onChange={(e) => {
              const next = e.target.value as DateFilterKey;
              setDateFilter(next);
              setActiveParsedQuery((prev) => (prev ? { ...prev, dateFilter: next } : prev));
            }}
            className="bg-[#0B1019] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-cyan-500 cursor-pointer"
          >
            <option value="ALL_TIME">All Time</option>
            <option value="TODAY">Today (BST)</option>
            <option value="YESTERDAY">Yesterday (BST)</option>
            <option value="LAST_7_DAYS">Last 7 Days</option>
          </select>

          <button
            type="submit"
            className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs transition-colors cursor-pointer shrink-0"
          >
            Analyze Query
          </button>

          <button
            type="button"
            onClick={handleGenerateAllSlAudit}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-600 hover:brightness-110 text-white font-bold text-xs transition-all cursor-pointer shrink-0 flex items-center justify-center gap-1.5"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Generate All SL Audit Report</span>
          </button>
        </form>

        {/* Parsed NLP Intent Preview */}
        {activeParsedQuery && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-[#0B1019] border border-slate-800 rounded-xl px-3 py-2">
            <span className="text-slate-400">Parsed:</span>
            <span className="px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30 font-bold">
              Intent: {activeParsedQuery.intent}
            </span>
            <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Date: {DATE_FILTER_LABELS[dateFilter]}
            </span>
            {activeParsedQuery.pair && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Pair: {activeParsedQuery.pair}
              </span>
            )}
            {activeParsedQuery.indicatorKey && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                Indicator: {activeParsedQuery.indicatorKey}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveParsedQuery(null);
                setQueryInput('');
              }}
              className="ml-auto text-slate-400 hover:text-white cursor-pointer"
            >
              Clear Filter
            </button>
          </div>
        )}

        {/* Quick Action Chips */}
        <div className="flex flex-wrap gap-2">
          {quickChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onClick}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                chip.active
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                  : 'bg-[#0B1019] border-slate-700/80 text-slate-300 hover:border-slate-500 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {/* Summary KPI Strip (Locked 10%+ ROI Policy) */}
      <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-[#151A23] border border-slate-800 rounded-xl p-3.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Total Trades</div>
          <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">{summaryStats.total}</div>
          <div className="text-[10px] text-slate-500">{DATE_FILTER_LABELS[dateFilter]}</div>
        </div>
        <div className="bg-[#151A23] border border-emerald-500/25 rounded-xl p-3.5">
          <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">10%+ ROI (WIN)</div>
          <div className="text-xl font-extrabold text-emerald-300 tabular-nums mt-0.5">{summaryStats.wins}</div>
          <div className="text-[10px] text-slate-500">Locked permanently</div>
        </div>
        <div className="bg-[#151A23] border border-rose-500/25 rounded-xl p-3.5">
          <div className="text-[10px] uppercase tracking-wider text-rose-400 font-semibold">SL Hit (LOSS)</div>
          <div className="text-xl font-extrabold text-rose-300 tabular-nums mt-0.5">{summaryStats.losses}</div>
          <div className="text-[10px] text-slate-500">SL before +10% ROI</div>
        </div>
        <div className="bg-[#151A23] border border-amber-500/25 rounded-xl p-3.5">
          <div className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">Pending</div>
          <div className="text-xl font-extrabold text-amber-300 tabular-nums mt-0.5">{summaryStats.pending}</div>
          <div className="text-[10px] text-slate-500">Neither 10% nor SL</div>
        </div>
        <div className="bg-[#151A23] border border-cyan-500/25 rounded-xl p-3.5 col-span-2 sm:col-span-1">
          <div className="text-[10px] uppercase tracking-wider text-cyan-400 font-semibold">Win Rate</div>
          <div className="text-xl font-extrabold text-cyan-300 tabular-nums mt-0.5">{summaryStats.winRatePct}%</div>
          <div className="text-[10px] text-slate-500">{summaryStats.resolved} resolved</div>
        </div>
      </section>

      {/* Report Action Toolbar (Copy / CSV / JSON / Save Report) */}
      {activeSubTab !== 'history' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111621] border border-slate-800 rounded-xl px-4 py-2.5">
          <div className="text-xs font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-violet-400" />
            <span>{activeReportTitle}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyText(markdownReport)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Full Report</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 text-cyan-400" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              disabled={savingReport}
              onClick={() => void handleSaveReport()}
              className="px-3 py-1.5 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 text-violet-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>{savingReport ? 'Saving...' : 'Save Report'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Loading / Empty Guard */}
      {loading && (
        <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-400">
          Supabase থেকে সেভ করা ডেটা লোড হচ্ছে...
        </div>
      )}

      {/* SUB-TAB 1: CORE SL FORENSIC AUDIT */}
      {!loading && activeSubTab === 'sl-audit' && (
        <div className="space-y-5">
          {filteredTrades.length === 0 ? (
            <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
              <div className="text-sm font-bold text-white">{EMPTY_BN_MESSAGE}</div>
              <p className="text-xs text-slate-400">
                Date Filter বা Pair পরিবর্তন করুন অথবা নিশ্চিত করুন Supabase টেবিলে ডেটা সেভ আছে।
              </p>
            </div>
          ) : (
            <>
              {/* Top Culprit Leaderboard */}
              <section className="bg-[#151A23] border border-rose-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-400" />
                    <span>Top Culprit Leaderboard (সবচেয়ে বেশি ভুল সিগন্যাল দেওয়া SUPER TEN ইন্ডিকেটর)</span>
                  </h2>
                  <span className="text-[11px] font-mono text-rose-300">
                    {slTrades.length} SL Trade{slTrades.length === 1 ? '' : 's'}
                  </span>
                </div>

                {leaderboard.length === 0 ? (
                  <p className="text-xs text-emerald-300">
                    এই ফিল্টারে কোনো SL-Hit ট্রেড নেই — সব সিগন্যাল নিরাপদ বা 10%+ ROI হিট করেছে!
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {leaderboard.map((item, idx) => (
                      <div
                        key={item.key}
                        className="bg-[#0B1019] border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            <span className="text-rose-400 mr-1.5">#{idx + 1}</span>
                            {item.name}
                          </div>
                          <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
                            Pairs: {item.examplePairs.join(', ')}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-extrabold text-rose-300 tabular-nums">
                            {item.wrongCount}x
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums">
                            {item.blameSharePct}% of SL
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Row-by-Row SL Audit Table (exact 6 required columns) */}
              <section className="bg-[#151A23] border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white">
                    Row-by-Row SL Audit Table ({slAuditRows.length} rows)
                  </h2>
                </div>

                {slAuditRows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">{EMPTY_BN_MESSAGE}</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#0B1019] border-b border-slate-800 text-[11px] text-slate-300">
                          <th className="py-3 px-3.5 font-bold whitespace-nowrap">Indicator Name</th>
                          <th className="py-3 px-3 font-bold whitespace-nowrap">Pair (USDT)</th>
                          <th className="py-3 px-3 font-bold whitespace-nowrap">তার Decision (S/L)</th>
                          <th className="py-3 px-3 font-bold whitespace-nowrap">কিন্তু হয়েছে (S/L)</th>
                          <th className="py-3 px-3.5 font-bold min-w-[200px]">সে এই জন্য দিয়েছিল</th>
                          <th className="py-3 px-3.5 font-bold min-w-[240px]">কিন্তু আসলে এটা হয়েছে</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {slAuditRows.map((row, idx) => (
                          <tr key={`${row.tradeId}-${row.indicatorKey}-${idx}`} className="hover:bg-[#111621]/70">
                            <td className="py-3 px-3.5 font-semibold text-white whitespace-nowrap">
                              {row.indicatorName}
                            </td>
                            <td className="py-3 px-3 font-mono font-bold text-cyan-300 whitespace-nowrap">
                              {row.pairUsdt}
                              <div className="text-[10px] text-slate-500 font-normal">{row.dateKey}</div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                                  row.decision === 'LONG'
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                }`}
                              >
                                {row.decision}
                              </span>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded text-[10.5px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/40">
                                {row.actualOutcome}
                              </span>
                            </td>
                            <td className="py-3 px-3.5 text-slate-300 leading-relaxed">
                              {row.entryReason}
                            </td>
                            <td className="py-3 px-3.5 text-amber-200 leading-relaxed">
                              {row.actualRootCause}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 2: SL vs TP SIDE-BY-SIDE + CONFLUENCE BREAKDOWN */}
      {!loading && activeSubTab === 'sl-vs-tp' && (
        <div className="space-y-5">
          {filteredTrades.length === 0 ? (
            <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-10 text-center text-sm font-bold text-white">
              {EMPTY_BN_MESSAGE}
            </div>
          ) : (
            <>
              <section className="bg-[#151A23] border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <span>SL vs TP Side-by-Side Comparison (প্রতিটি SUPER TEN ইন্ডিকেটর)</span>
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0B1019] border-b border-slate-800 text-[11px] text-slate-300">
                        <th className="py-3 px-4 font-bold">Indicator Name</th>
                        <th className="py-3 px-3 font-bold text-emerald-400">10%+ ROI Wins</th>
                        <th className="py-3 px-3 font-bold text-rose-400">SL Losses</th>
                        <th className="py-3 px-3 font-bold text-cyan-400">Win Rate %</th>
                        <th className="py-3 px-4 font-bold">Winning Entry Metric</th>
                        <th className="py-3 px-4 font-bold">Losing Entry Metric</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {slVsTpRows.map((row) => (
                        <tr key={row.key} className="hover:bg-[#111621]/70">
                          <td className="py-3 px-4 font-semibold text-white">{row.name}</td>
                          <td className="py-3 px-3 font-mono font-bold text-emerald-300 tabular-nums">{row.winCount}</td>
                          <td className="py-3 px-3 font-mono font-bold text-rose-300 tabular-nums">{row.lossCount}</td>
                          <td className="py-3 px-3 font-mono font-bold tabular-nums">
                            <span className={row.winRatePct >= 55 ? 'text-emerald-300' : row.winRatePct >= 40 ? 'text-amber-300' : 'text-rose-300'}>
                              {row.winRatePct}%
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-300 font-mono text-[11px]">{row.winMetricSummary}</td>
                          <td className="py-3 px-4 text-slate-300 font-mono text-[11px]">{row.lossMetricSummary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Confluence Score Breakdown */}
              <section className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-extrabold text-white">
                  Confluence Score Breakdown (Score Bucket অনুযায়ী Win Rate)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {confluenceBuckets.map((b) => (
                    <div key={b.label} className="bg-[#0B1019] border border-slate-800 rounded-xl p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-white">{b.label}</span>
                        <span className="text-xs font-mono font-bold text-cyan-300 tabular-nums">
                          {b.winRatePct}% WR
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                        <span>Trades: {b.totalTrades}</span>
                        <span>
                          <span className="text-emerald-400 font-bold">{b.winCount}W</span> /{' '}
                          <span className="text-rose-400 font-bold">{b.lossCount}L</span>
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                          style={{ width: `${Math.min(100, Math.max(0, b.winRatePct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 3: WHAT-IF BACKTEST SIMULATOR */}
      {!loading && activeSubTab === 'what-if' && (
        <section className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
              <span>&ldquo;What-If&rdquo; Backtest Simulator (সেভ করা ডেটায় লাইভ রিক্যালকুলেশন)</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setExcludedIndicators([]);
                setRequireAdxAbove25(false);
                setExcludeOverboughtRsi(false);
                setMinConfluenceScore(60);
              }}
              className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              Reset Rules
            </button>
          </div>

          {filteredTrades.length === 0 ? (
            <div className="p-8 text-center text-sm font-bold text-white">{EMPTY_BN_MESSAGE}</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="flex items-center gap-2.5 bg-[#0B1019] border border-slate-800 rounded-xl px-3.5 py-3 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireAdxAbove25}
                    onChange={(e) => setRequireAdxAbove25(e.target.checked)}
                    className="accent-cyan-500 w-4 h-4"
                  />
                  <span>Require ADX &gt; 25 (Skip choppy trades)</span>
                </label>

                <label className="flex items-center gap-2.5 bg-[#0B1019] border border-slate-800 rounded-xl px-3.5 py-3 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeOverboughtRsi}
                    onChange={(e) => setExcludeOverboughtRsi(e.target.checked)}
                    className="accent-cyan-500 w-4 h-4"
                  />
                  <span>Exclude Overbought/Oversold RSI (≥65 / ≤35)</span>
                </label>

                <div className="bg-[#0B1019] border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Min Confluence Score</span>
                    <span className="font-mono font-bold text-cyan-300">{minConfluenceScore}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={5}
                    value={minConfluenceScore}
                    onChange={(e) => setMinConfluenceScore(Number(e.target.value))}
                    className="w-full accent-cyan-500"
                  />
                </div>
              </div>

              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold mb-2">
                  Exclude Indicators (চেক করুন বাদ দিতে)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {availableIndicatorsForWhatIf.map((ind) => (
                    <label
                      key={ind.key}
                      className="flex items-center gap-2 bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2 text-xs cursor-pointer hover:border-slate-600"
                    >
                      <input
                        type="checkbox"
                        checked={excludedIndicators.includes(ind.key)}
                        onChange={() => toggleExcludedIndicator(ind.key)}
                        className="accent-rose-500 w-3.5 h-3.5"
                      />
                      <span className="truncate">Exclude {ind.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
                <div className="bg-[#0B1019] border border-emerald-500/30 rounded-xl p-4">
                  <div className="text-[10px] uppercase text-emerald-400 font-bold">SL Hits Avoided</div>
                  <div className="text-2xl font-extrabold text-emerald-300 tabular-nums mt-1">
                    {whatIfResult.slAvoided}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {whatIfResult.originalSlCount} → {whatIfResult.remainingSlCount} SL
                  </div>
                </div>
                <div className="bg-[#0B1019] border border-cyan-500/30 rounded-xl p-4">
                  <div className="text-[10px] uppercase text-cyan-400 font-bold">10%+ Wins Remaining</div>
                  <div className="text-2xl font-extrabold text-cyan-300 tabular-nums mt-1">
                    {whatIfResult.remainingWinCount}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {whatIfResult.winsLost} wins filtered out
                  </div>
                </div>
                <div className="bg-[#0B1019] border border-violet-500/30 rounded-xl p-4">
                  <div className="text-[10px] uppercase text-violet-400 font-bold">Simulated Win Rate</div>
                  <div className="text-2xl font-extrabold text-violet-300 tabular-nums mt-1">
                    {whatIfResult.simulatedWinRatePct}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Original: {whatIfResult.originalWinRatePct}%
                  </div>
                </div>
                <div className="bg-[#0B1019] border border-slate-700 rounded-xl p-4">
                  <div className="text-[10px] uppercase text-slate-400 font-bold">Simulated Net ROI</div>
                  <div className={`text-2xl font-extrabold tabular-nums mt-1 ${whatIfResult.simulatedNetRoiPct >= whatIfResult.originalNetRoiPct ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {whatIfResult.simulatedNetRoiPct >= 0 ? '+' : ''}{whatIfResult.simulatedNetRoiPct}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Original: {whatIfResult.originalNetRoiPct >= 0 ? '+' : ''}{whatIfResult.originalNetRoiPct}%
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* SUB-TAB 4: WORST & BEST PAIR BLACKLIST */}
      {!loading && activeSubTab === 'blacklist' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredTrades.length === 0 ? (
            <div className="lg:col-span-2 bg-[#151A23] border border-slate-800 rounded-2xl p-10 text-center text-sm font-bold text-white">
              {EMPTY_BN_MESSAGE}
            </div>
          ) : (
            <>
              <section className="bg-[#151A23] border border-rose-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Ban className="w-4 h-4 text-rose-400" />
                  <span>Avoid / Blacklist Coins (≥ 2 SL Losses)</span>
                </h2>
                {pairRankings.blacklist.length === 0 ? (
                  <p className="text-xs text-emerald-300">এই ফিল্টারে কোনো পেয়ারের ২ বা তার বেশি SL হিট নেই।</p>
                ) : (
                  <div className="space-y-2">
                    {pairRankings.blacklist.map((p) => (
                      <div key={p.symbol} className="bg-[#0B1019] border border-rose-500/25 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-white font-mono">{p.pairDisplay}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {p.lossCount} SL • {p.winCount} WIN • WR {p.winRatePct}%
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[11px] font-bold">
                          AVOID
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="bg-[#151A23] border border-emerald-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-emerald-400" />
                  <span>Top Performer Coins (সর্বোচ্চ 10%+ ROI Wins)</span>
                </h2>
                {pairRankings.topPerformers.length === 0 ? (
                  <p className="text-xs text-slate-400">{EMPTY_BN_MESSAGE}</p>
                ) : (
                  <div className="space-y-2">
                    {pairRankings.topPerformers.slice(0, 12).map((p) => (
                      <div key={p.symbol} className="bg-[#0B1019] border border-emerald-500/25 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-white font-mono">{p.pairDisplay}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {p.winCount} WIN • {p.lossCount} SL • Net {p.netRoiPct >= 0 ? '+' : ''}{p.netRoiPct}%
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold tabular-nums">
                          {p.winRatePct}% WR
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 5: BANGLADESH TIME (ASIA/DHAKA) SESSION REPORT */}
      {!loading && activeSubTab === 'sessions' && (
        <section className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-cyan-400" />
            <span>Bangladesh Time (Asia/Dhaka • UTC+6) Session Report</span>
          </h2>
          {filteredTrades.length === 0 ? (
            <div className="p-8 text-center text-sm font-bold text-white">{EMPTY_BN_MESSAGE}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {sessionRows.map((s) => (
                <div key={s.key} className="bg-[#0B1019] border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <div>
                    <div className="text-sm font-bold text-white">{s.labelBn}</div>
                    <div className="text-[11px] font-mono text-slate-400">{s.rangeLabel}</div>
                  </div>
                  <div className="flex items-end justify-between tabular-nums">
                    <div>
                      <span className="text-emerald-300 font-extrabold text-lg">{s.winCount}</span>
                      <span className="text-[10px] text-slate-400 ml-1">WIN</span>
                      <span className="text-slate-600 mx-1.5">/</span>
                      <span className="text-rose-300 font-extrabold text-lg">{s.lossCount}</span>
                      <span className="text-[10px] text-slate-400 ml-1">SL</span>
                    </div>
                    <div className={`text-sm font-extrabold ${s.winRatePct >= 55 ? 'text-emerald-300' : s.winRatePct >= 40 ? 'text-amber-300' : 'text-rose-300'}`}>
                      {s.winRatePct}%
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                      style={{ width: `${Math.min(100, Math.max(0, s.winRatePct))}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-slate-500 tabular-nums">
                    Total Trades: {s.totalTrades} (Pending: {s.pendingCount})
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 6: SAVED POSTMORTEM HISTORY */}
      {!loading && activeSubTab === 'history' && (
        <section className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-violet-400" />
              <span>Saved Audit History (public.postmortem_logs)</span>
            </h2>
            <button
              type="button"
              onClick={() => void loadDataset()}
              className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reload</span>
            </button>
          </div>

          {postmortemLogs.length === 0 ? (
            <div className="p-8 text-center text-sm font-bold text-white">{EMPTY_BN_MESSAGE}</div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="space-y-2 lg:col-span-1">
                {postmortemLogs.map((log) => (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => setSelectedHistoryLog(log)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                      selectedHistoryLog?.id === log.id
                        ? 'bg-violet-500/15 border-violet-400/60'
                        : 'bg-[#0B1019] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-xs text-cyan-300">{log.symbol}</span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {new Date(log.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' })}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-white mt-0.5">{log.outcome}</div>
                    <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{log.root_cause}</div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-2 bg-[#0B1019] border border-slate-800 rounded-xl p-4 space-y-3">
                {!selectedHistoryLog ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    বাম পাশ থেকে যেকোনো সেভ করা রিপোর্ট সিলেক্ট করুন।
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                      <div>
                        <div className="text-sm font-bold text-white font-mono">
                          {selectedHistoryLog.symbol} — {selectedHistoryLog.outcome}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {selectedHistoryLog.root_cause}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(selectedHistoryLog.full_report)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Report</span>
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap text-xs text-slate-200 font-mono leading-relaxed max-h-[420px] overflow-y-auto">
                      {selectedHistoryLog.full_report}
                    </pre>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  );
};
