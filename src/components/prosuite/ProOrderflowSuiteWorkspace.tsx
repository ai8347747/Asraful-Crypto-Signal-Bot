import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Flame,
  Layers,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Target,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import {
  DEFAULT_GOSHA_PARAMS,
  PRO_SUITE_FEATURE_CATALOG,
  runFullProSuiteAnalysis,
  type BookmapHeatmapFrame,
  type Gosha18Params,
  type ProSuiteServerPayload,
  type TriPlatformProfitSignal,
} from '../../utils/proOrderflowSuiteEngine';
import { roundPricePrecision } from '../../utils/tradeMetrics';
import { BookmapHeatmapCanvas } from './BookmapHeatmapCanvas';
import { CoinGlassProPanel } from './CoinGlassProPanel';

type ProSuiteTab = 'signals' | 'bookmap' | 'coinglass' | 'gosha' | 'features';

interface LiveSignalRecord {
  id: string;
  symbol: string;
  interval: string;
  direction: 'LONG' | 'SHORT';
  grade: string;
  score: number;
  pillarAgreement: number;
  entryPrice: number;
  currentPrice: number;
  slPrice: number;
  tp1Price: number;
  tp2Price: number;
  tp3Price: number;
  tp3Label: string;
  leverage: number;
  feeRatePct: number;
  liveNetRoiPct: number;
  peakNetRoiPct: number;
  status: 'OPEN' | 'WIN_10' | 'LOSS_5';
  openedAt: number;
  closedAt: number | null;
  rationale: string[];
  executionMode: 'REAL_TIME_LIVE';
}

interface LiveSignalsSummary {
  mode: 'REAL_TIME_LIVE';
  strictMode?: '3/3_UNANIMOUS_58_42';
  maxOpenTrades?: 'UNLIMITED';
  total: number;
  open: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  netRoiPct: number;
  lastScanAt: number;
  health?: {
    universeCount?: number;
    scanCursor?: number;
    sweepsCompleted?: number;
    activeStreaksCount?: number;
    screenerPairsReady?: number;
  };
  signals: LiveSignalRecord[];
}

interface ScreenerRow {
  symbol: string;
  markPrice: number;
  basisPct: number | null;
  oiUsd: number | null;
  oiChange1hPct: number | null;
  fundingPct: number | null;
  arbSpreadPct: number;
  whaleSpreadPct: number;
  cvdLeader: string;
  bookPressurePct: number;
  liveLiqLongUsd: number;
  liveLiqShortUsd: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  watchlistDirection?: 'LONG' | 'SHORT' | null;
  grade: string;
  score: number;
  pillarAgreement: number;
  persistenceCount?: number;
  guardBlockedReason?: string | null;
  pillars?: {
    bookmap: number;
    coinglass: number;
    deltariver: number;
  };
  updatedAt: number;
}

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
const GOSHA_PARAMS_STORAGE_KEY = 'pro_suite_gosha_18_params_v2';

interface ProOrderflowSuiteWorkspaceProps {
  discoveredPairs: { symbol: string }[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  allIndicatorsStopped: boolean;
  onStopAllIndicators: () => void;
  onRestoreIndicators: () => void;
  onOpenDeltaRiverCluster: () => void;
  onBackToDashboard: () => void;
}

function loadGoshaParams(): Gosha18Params {
  try {
    const raw = localStorage.getItem(GOSHA_PARAMS_STORAGE_KEY);
    if (!raw) return DEFAULT_GOSHA_PARAMS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_GOSHA_PARAMS, ...(parsed || {}) };
  } catch {
    return DEFAULT_GOSHA_PARAMS;
  }
}

function fmtUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(1)}K`;
  return `${v < 0 ? '-' : ''}$${abs.toFixed(0)}`;
}

function formatCopySignal(sig: TriPlatformProfitSignal): string {
  return [
    `[REAL-TIME LIVE ORDERFLOW SIGNAL — INDICATOR-FREE]`,
    `${sig.symbol} (${sig.interval}) | ${sig.direction} | ${sig.grade}`,
    `Conviction: ${sig.score}/100 | Pillars: ${sig.pillarAgreement}/3`,
    `Entry: ${sig.entryPrice} (Zone ${sig.entryZoneLow} – ${sig.entryZoneHigh})`,
    `Leverage: ${sig.leverage}x (Fee ${sig.feeRatePct}% RT)`,
    `SL: ${sig.slPrice} (${sig.slNetPct}% Net cap)`,
    `TP1: ${sig.tp1Price} (+${sig.tp1NetPct}% Net)`,
    `TP2: ${sig.tp2Price} (+${sig.tp2NetPct}% Net | R:R 1:${sig.rrToTp2})`,
    `TP3: ${sig.tp3Price} (${sig.tp3Label})`,
    `Bookmap: ${sig.pillars.bookmap.bias} (${sig.pillars.bookmap.score}) | CoinGlass: ${sig.pillars.coinglass.bias} (${sig.pillars.coinglass.score}) | DeltaRiver: ${sig.pillars.deltariver.bias} (${sig.pillars.deltariver.score})`,
    ...sig.rationale,
  ].join('\n');
}

export const ProOrderflowSuiteWorkspace: React.FC<ProOrderflowSuiteWorkspaceProps> = ({
  selectedSymbol,
  onSelectSymbol,
  allIndicatorsStopped,
  onStopAllIndicators,
  onRestoreIndicators,
  onOpenDeltaRiverCluster,
  onBackToDashboard,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<ProSuiteTab>('signals');
  const [interval, setIntervalTf] = useState<string>('15m');
  const [symbolInput, setSymbolInput] = useState(selectedSymbol || 'BTCUSDT');
  const [goshaParams, setGoshaParams] = useState<Gosha18Params>(() => loadGoshaParams());
  const goshaParamsRef = useRef<Gosha18Params>(goshaParams);
  goshaParamsRef.current = goshaParams;

  const [payload, setPayload] = useState<ProSuiteServerPayload | null>(null);
  const [liveSignalsSummary, setLiveSignalsSummary] = useState<LiveSignalsSummary | null>(null);
  const [screenerRows, setScreenerRows] = useState<ScreenerRow[]>([]);
  const [screenerFilter, setScreenerFilter] = useState<'ALL' | 'LIVE3' | 'WATCH2'>('ALL');
  const [screenerHealth, setScreenerHealth] = useState<LiveSignalsSummary['health'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [generatingLive, setGeneratingLive] = useState(false);
  const [scanningScreener, setScanningScreener] = useState(false);
  const [sseState, setSseState] = useState<'LIVE' | 'CONNECTING' | 'FALLBACK'>('CONNECTING');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const historyMapRef = useRef<Record<string, BookmapHeatmapFrame[]>>({});
  const [historyTick, setHistoryTick] = useState(0);

  useEffect(() => {
    setSymbolInput(selectedSymbol || 'BTCUSDT');
  }, [selectedSymbol]);

  const updateGoshaParam = <K extends keyof Gosha18Params>(key: K, value: Gosha18Params[K]) => {
    setGoshaParams((prev) => {
      const next = { ...prev, [key]: value };
      try {
        localStorage.setItem(GOSHA_PARAMS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const resetGoshaParams = () => {
    setGoshaParams(DEFAULT_GOSHA_PARAMS);
    try {
      localStorage.setItem(GOSHA_PARAMS_STORAGE_KEY, JSON.stringify(DEFAULT_GOSHA_PARAMS));
    } catch {
      // ignore
    }
    setFeedbackMsg('Reset all 18 GOSHA parameters to defaults.');
  };

  const ingestLivePayload = useCallback((data: ProSuiteServerPayload) => {
    setPayload(data);
    setErrorMsg(null);
    setLoading(false);
    const computed = runFullProSuiteAnalysis(data, goshaParamsRef.current);
    const key = `${data.symbol.toUpperCase()}_${data.interval}`;
    const prevFrames = historyMapRef.current[key] || [];
    const nextFrame: BookmapHeatmapFrame = {
      time: data.fetchedAt,
      midPrice: computed.bookmap.midPrice,
      bands: computed.bookmap.heatmapBands,
      cvd: computed.bookmap.cvdDeltaUsd,
    };
    historyMapRef.current[key] = [...prevFrames.slice(-59), nextFrame];
    setHistoryTick((t) => t + 1);
  }, []);

  // 100% Real-Time 2.5s SSE Stream (no slow 20s polling, zero stale-closure on GOSHA edits!)
  useEffect(() => {
    const cleanSym = (selectedSymbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
    setLoading(true);
    setSseState('CONNECTING');
    let closed = false;
    let fallbackTimer: number | null = null;
    let es: EventSource | null = null;

    const restFetch = async () => {
      try {
        const res = await fetch(`/api/market/pro-suite/${encodeURIComponent(cleanSym)}?interval=${encodeURIComponent(interval)}`);
        const data = (await res.json()) as ProSuiteServerPayload;
        if (!closed && res.ok && !data.error) ingestLivePayload(data);
      } catch (err: any) {
        if (!closed) setErrorMsg(err?.message || 'Feed error');
      }
    };

    try {
      es = new EventSource(`/api/market/pro-suite/stream/${encodeURIComponent(cleanSym)}?interval=${encodeURIComponent(interval)}`);
      es.onopen = () => {
        if (!closed) setSseState('LIVE');
      };
      es.onmessage = (evt) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(evt.data);
          if (parsed?.payload) {
            setSseState('LIVE');
            ingestLivePayload(parsed.payload as ProSuiteServerPayload);
          }
          if (parsed?.liveSignals) {
            setLiveSignalsSummary(parsed.liveSignals as LiveSignalsSummary);
          }
        } catch {
          // ignore malformed SSE frame
        }
      };
      es.onerror = () => {
        if (closed) return;
        setSseState('FALLBACK');
        if (fallbackTimer === null) {
          void restFetch();
          fallbackTimer = window.setInterval(() => void restFetch(), 4_000);
        }
      };
    } catch {
      setSseState('FALLBACK');
      void restFetch();
      fallbackTimer = window.setInterval(() => void restFetch(), 4_000);
    }

    return () => {
      closed = true;
      es?.close();
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
    };
  }, [selectedSymbol, interval, ingestLivePayload]);

  // Load real-time 12-pair screener matrix
  const fetchScreener = useCallback(
    async (refresh = false) => {
      setScanningScreener(refresh);
      try {
        const res = await fetch(`/api/market/pro-suite-screener?interval=${encodeURIComponent(interval)}${refresh ? '&refresh=1' : ''}`);
        if (!res.ok) return;
        const json = await res.json();
        if (Array.isArray(json?.rows)) setScreenerRows(json.rows);
        if (json?.health) setScreenerHealth(json.health);
      } catch {
        // silent background retry
      } finally {
        setScanningScreener(false);
      }
    },
    [interval]
  );

  useEffect(() => {
    void fetchScreener(false);
    const id = window.setInterval(() => void fetchScreener(false), 12_000);
    return () => window.clearInterval(id);
  }, [fetchScreener]);

  useEffect(() => {
    if (!feedbackMsg) return;
    const t = window.setTimeout(() => setFeedbackMsg(null), 4000);
    return () => window.clearTimeout(t);
  }, [feedbackMsg]);

  const analysis = useMemo(() => {
    if (!payload) return null;
    return runFullProSuiteAnalysis(payload, goshaParams);
  }, [payload, goshaParams]);

  const activeHistoryFrames = useMemo(() => {
    const key = `${(selectedSymbol || 'BTCUSDT').toUpperCase()}_${interval}`;
    return historyMapRef.current[key] || [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol, interval, historyTick]);

  const handleCopySignal = async (sig: TriPlatformProfitSignal) => {
    try {
      await navigator.clipboard.writeText(formatCopySignal(sig));
      setFeedbackMsg(`Copied ${sig.symbol} ${sig.direction} live signal.`);
    } catch {
      setFeedbackMsg('Clipboard unavailable in this browser context.');
    }
  };

  const handleCaptureLiveSignalNow = async () => {
    const cleanSym = (selectedSymbol || 'BTCUSDT').toUpperCase();
    setGeneratingLive(true);
    try {
      const res = await fetch('/api/market/pro-suite/generate-signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: cleanSym, interval }),
      });
      const data = await res.json();
      if (data?.summary) setLiveSignalsSummary(data.summary);
      if (data?.created) {
        setFeedbackMsg(`LIVE signal recorded: ${data.created.symbol} ${data.created.direction} (${data.created.grade}).`);
      } else {
        setFeedbackMsg(
          data?.signal?.direction === 'WAIT'
            ? `${cleanSym} is currently WAIT — requires 2+ aligned pillars & score >= 55.`
            : `${cleanSym} already has an active signal or is within 4h dedup cooldown.`
        );
      }
    } catch {
      setFeedbackMsg('Failed to trigger live signal check.');
    } finally {
      setGeneratingLive(false);
    }
  };

  const handleManualRefresh = async () => {
    const cleanSym = (selectedSymbol || 'BTCUSDT').toUpperCase();
    setLoading(true);
    try {
      const res = await fetch(`/api/market/pro-suite/${encodeURIComponent(cleanSym)}?interval=${encodeURIComponent(interval)}`);
      const data = (await res.json()) as ProSuiteServerPayload;
      if (res.ok && !data.error) ingestLivePayload(data);
    } finally {
      setLoading(false);
    }
  };

  const handleSymbolSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = symbolInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    onSelectSymbol(cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`);
  };

  const sig = analysis?.signal;

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-4 space-y-4">
      {/* Header Toolbar */}
      <div className="bg-[#111622] border border-slate-800 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Home
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold text-white tracking-tight">
                Bookmap · CoinGlass · DeltaRiver Real-Time Live Suite
              </h1>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                  sseState === 'LIVE' ? 'text-emerald-400' : sseState === 'FALLBACK' ? 'text-amber-300' : 'text-sky-300'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                {sseState === 'LIVE' ? 'LIVE SSE 2.5s' : sseState === 'FALLBACK' ? 'REST LIVE' : 'CONNECTING'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              All paid & pro features unlocked · 100% real-time exchange orderflow, liquidations & live signals (zero shadow mode)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleSymbolSubmit} className="flex items-center gap-1">
            <input
              type="text"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              className="w-28 bg-[#0b101b] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white tabular-nums uppercase"
              placeholder="BTCUSDT"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700 cursor-pointer"
            >
              Load
            </button>
          </form>

          <select
            value={interval}
            onChange={(e) => setIntervalTf(e.target.value)}
            className="bg-[#0b101b] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 tabular-nums"
          >
            {TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={allIndicatorsStopped ? onRestoreIndicators : onStopAllIndicators}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium cursor-pointer ${
              allIndicatorsStopped
                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/60 bg-amber-500/10 text-amber-300'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {allIndicatorsStopped ? 'Indicators: STOPPED' : 'Stop All Indicators'}
          </button>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0b101b] hover:bg-slate-800 text-xs text-slate-200 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Live Feeds & Feedback Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-2.5">
          <span>Live Feeds:</span>
          {payload?.sourcesOnline?.length ? (
            payload.sourcesOnline.map((s) => (
              <span key={s} className="text-emerald-300">{s}</span>
            ))
          ) : (
            <span>Connecting...</span>
          )}
        </div>
        {feedbackMsg && <span className="text-emerald-300 font-medium">{feedbackMsg}</span>}
        {errorMsg && (
          <span className="text-rose-400 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" />
            {errorMsg}
          </span>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-2">
        {[
          { id: 'signals', label: 'Signal Desk & Live Feed', icon: Target },
          { id: 'bookmap', label: 'Bookmap Heatmap', icon: Layers },
          { id: 'coinglass', label: 'CoinGlass Pro', icon: Flame },
          { id: 'gosha', label: 'DeltaRiver & GOSHA (18P)', icon: Sliders },
          { id: 'features', label: 'Unlocked Feature Matrix', icon: CheckCircle2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id as ProSuiteTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                active
                  ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-[#111622] text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onOpenDeltaRiverCluster}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-slate-700 bg-[#0b101b] text-slate-300 hover:text-white sm:ml-auto cursor-pointer"
        >
          <Activity className="w-3.5 h-3.5 text-sky-400" />
          Open Cluster Footprint & DOM
        </button>
      </div>

      {!analysis && loading && (
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-8 text-center text-sm text-slate-400">
          Connecting live Bookmap, CoinGlass (Binance WS, Bybit, OKX, Hyperliquid, Deribit) & DeltaRiver orderflow streams...
        </div>
      )}

      {/* TAB 1: Real-Time Signal Desk, Live Signal Ledger & Multiview Screener */}
      {activeSubTab === 'signals' && analysis && sig && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Primary Real-Time Signal Card */}
            <div className="lg:col-span-7 bg-[#111622] border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xl font-bold text-white tabular-nums">{sig.symbol}</span>
                    <span className="text-xs text-slate-400">{sig.interval}</span>
                    <span
                      className={`text-sm font-bold px-2.5 py-0.5 rounded border ${
                        sig.direction === 'LONG'
                          ? 'text-emerald-300 border-emerald-500/50 bg-emerald-500/15'
                          : sig.direction === 'SHORT'
                          ? 'text-rose-300 border-rose-500/50 bg-rose-500/15'
                          : 'text-slate-300 border-slate-700 bg-slate-800/60'
                      }`}
                    >
                      {sig.direction}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    Grade: <strong className="text-slate-200">{sig.grade}</strong> · Pillars:{' '}
                    <strong className="text-sky-300 tabular-nums">{sig.pillarAgreement}/3</strong> ·{' '}
                    <span className="text-emerald-400">REAL-TIME LIVE</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Live Conviction</div>
                  <div className="text-3xl font-bold text-white tabular-nums">
                    {sig.score}
                    <span className="text-sm text-slate-500">/100</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-[#0b101b] border border-slate-800 rounded p-2.5">
                  <div className="text-[10px] text-slate-400">Live Entry</div>
                  <div className="text-sm font-semibold text-white tabular-nums mt-0.5">{sig.entryPrice}</div>
                  <div className="text-[10px] text-slate-500 tabular-nums">{sig.leverage}x · {sig.feeRatePct}% fee</div>
                </div>
                <div className="bg-[#0b101b] border border-slate-800 rounded p-2.5">
                  <div className="text-[10px] text-rose-400">Stop Loss ({sig.slNetPct}%)</div>
                  <div className="text-sm font-semibold text-rose-300 tabular-nums mt-0.5">{sig.slPrice}</div>
                  <div className="text-[10px] text-slate-500">Fee-adjusted cap</div>
                </div>
                <div className="bg-[#0b101b] border border-slate-800 rounded p-2.5">
                  <div className="text-[10px] text-emerald-400">TP1 (+{sig.tp1NetPct}% Net)</div>
                  <div className="text-sm font-semibold text-emerald-300 tabular-nums mt-0.5">{sig.tp1Price}</div>
                  <div className="text-[10px] text-slate-500">Scale / protect</div>
                </div>
                <div className="bg-[#0b101b] border border-slate-800 rounded p-2.5">
                  <div className="text-[10px] text-emerald-400">TP2 (+{sig.tp2NetPct}% Net)</div>
                  <div className="text-sm font-semibold text-emerald-300 tabular-nums mt-0.5">{sig.tp2Price}</div>
                  <div className="text-[10px] text-slate-500 tabular-nums">R:R 1:{sig.rrToTp2}</div>
                </div>
                <div className="bg-[#0b101b] border border-slate-800 rounded p-2.5 col-span-2 sm:col-span-1">
                  <div className="text-[10px] text-amber-300">TP3 Magnet</div>
                  <div className="text-sm font-semibold text-amber-200 tabular-nums mt-0.5">{sig.tp3Price}</div>
                  <div className="text-[10px] text-slate-500 truncate">{sig.tp3Label}</div>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-slate-800 pt-3">
                <div className="text-[11px] font-medium text-slate-300">Live Tri-Platform Trigger Evidence</div>
                {sig.rationale.map((line, i) => (
                  <p key={i} className="text-xs text-slate-400 leading-relaxed">• {line}</p>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCaptureLiveSignalNow()}
                  disabled={generatingLive}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  {generatingLive ? 'Evaluating...' : 'Capture Live Signal Now'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopySignal(sig)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-slate-700 bg-[#0b101b] hover:bg-slate-800 text-xs font-medium text-slate-100 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Signal
                </button>
                <span className="text-[11px] text-slate-500 ml-auto">
                  Auto-scanner runs every 30s on backend
                </span>
              </div>
            </div>

            {/* 3-Pillar Score Card */}
            <div className="lg:col-span-5 bg-[#111622] border border-slate-800 rounded-lg p-5 space-y-3.5">
              <div className="text-sm font-semibold text-white">3-Platform Live Orderflow Pillars</div>
              {[
                {
                  name: 'Bookmap Pro, Strength & SI',
                  sub: `ICE ${sig.bookmapEventsCount.icebergs} · ABS ${sig.bookmapEventsCount.absorptions} · SWP ${sig.bookmapEventsCount.sweeps} · VoLO ${analysis.bookmap.voloEvents.length}`,
                  bias: sig.pillars.bookmap.bias,
                  score: sig.pillars.bookmap.score,
                  onClick: () => setActiveSubTab('bookmap'),
                },
                {
                  name: 'CoinGlass Pro, WS Liqs & DEX',
                  sub: `Agg OI ${fmtUsd(analysis.coinglass.aggregatedOiUsd)} · CVD: ${analysis.coinglass.cvdLeader.replace(/_/g, ' ')}`,
                  bias: sig.pillars.coinglass.bias,
                  score: sig.pillars.coinglass.score,
                  onClick: () => setActiveSubTab('coinglass'),
                },
                {
                  name: 'DeltaRiver GOSHA (18 Params)',
                  sub: `Backtest WR ${analysis.gosha.backtest.winRatePct}% (${analysis.gosha.backtest.wins}W/${analysis.gosha.backtest.losses}L) · PF ${analysis.gosha.backtest.profitFactor}`,
                  bias: sig.pillars.deltariver.bias,
                  score: sig.pillars.deltariver.score,
                  onClick: () => setActiveSubTab('gosha'),
                },
              ].map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={p.onClick}
                  className="w-full text-left bg-[#0b101b] border border-slate-800 hover:border-slate-600 rounded-lg p-3 space-y-1.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-100">{p.name}</span>
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        p.bias === 'BULLISH' ? 'text-emerald-400' : p.bias === 'BEARISH' ? 'text-rose-400' : 'text-slate-400'
                      }`}
                    >
                      {p.bias} ({p.score}/100)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${p.bias === 'BULLISH' ? 'bg-emerald-400' : p.bias === 'BEARISH' ? 'bg-rose-400' : 'bg-slate-500'}`}
                      style={{ width: `${p.score}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-400">{p.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Autonomous Live Generated Signals Ledger (Strict 3/3 58/42 · All Pairs · Unlimited Open) */}
          <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">Autonomous Real-Time Live Signals Feed (Strict 3/3 · 58/42 · Unlimited Open)</div>
                <div className="text-[11px] text-slate-400">
                  All-pair 24/7 sweep · Requires Bookmap + CoinGlass + GOSHA unanimous ≥58 (L) or ≤42 (S), anti-chase/wall/BTC guards & 2-scan persistence · +10% Net TP / -5% Net SL @ 5x
                </div>
              </div>
              {liveSignalsSummary && (
                <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                  <span className="text-sky-300">Open: <strong>{liveSignalsSummary.open}</strong> / ∞</span>
                  <span className="text-emerald-400">Wins: <strong>{liveSignalsSummary.wins}</strong></span>
                  <span className="text-rose-400">Losses: <strong>{liveSignalsSummary.losses}</strong></span>
                  <span className="text-white">WR: <strong>{liveSignalsSummary.winRatePct}%</strong></span>
                  <span className="text-amber-300">PF: <strong>{liveSignalsSummary.profitFactor.toFixed(2)}</strong></span>
                </div>
              )}
            </div>
            {!liveSignalsSummary || liveSignalsSummary.signals.length === 0 ? (
              <div className="px-4 py-6 text-xs text-slate-400">
                Scanning all liquid USDT futures pairs 24/7. Live signals open automatically once all 3 pillars hit ≥58 (LONG) or ≤42 (SHORT) on 2 consecutive scans.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-800/80">
                      <th className="px-3 py-2 font-medium">Pair</th>
                      <th className="px-3 py-2 font-medium">Dir</th>
                      <th className="px-3 py-2 font-medium">Grade</th>
                      <th className="px-3 py-2 font-medium text-right">Entry</th>
                      <th className="px-3 py-2 font-medium text-right">Mark</th>
                      <th className="px-3 py-2 font-medium text-right">SL / TP2</th>
                      <th className="px-3 py-2 font-medium text-right">Live Net ROI</th>
                      <th className="px-3 py-2 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {liveSignalsSummary.signals.slice(0, 60).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2 font-semibold text-white">{s.symbol}</td>
                        <td className={`px-3 py-2 font-semibold ${s.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>{s.direction}</td>
                        <td className="px-3 py-2 text-slate-300">{s.grade}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-200">{s.entryPrice}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-200">{s.currentPrice}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-400">{s.slPrice} / {s.tp2Price}</td>
                        <td className={`px-3 py-2 text-right tabular-nums font-semibold ${s.liveNetRoiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {s.liveNetRoiPct >= 0 ? '+' : ''}{s.liveNetRoiPct}%
                        </td>
                        <td className={`px-3 py-2 text-right font-semibold ${s.status === 'WIN_10' ? 'text-emerald-400' : s.status === 'LOSS_5' ? 'text-rose-400' : 'text-sky-300'}`}>
                          {s.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Multiview Live All-Pair Orderflow Screener */}
          <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">
                  All-Pair 24/7 Orderflow Screener ({screenerRows.length} / {screenerHealth?.universeCount ?? screenerRows.length} pairs · Sweep #{(screenerHealth?.sweepsCompleted ?? 0) + 1})
                </div>
                <div className="text-[11px] text-slate-400">
                  Strict 3/3 (58/42) fires LIVE on 2/2 persistence · 2/3 aligned shown as Watchlist · Active streaks: {screenerHealth?.activeStreaksCount ?? 0}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['ALL', 'LIVE3', 'WATCH2'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setScreenerFilter(mode)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                      screenerFilter === mode
                        ? 'bg-slate-700 border-slate-500 text-white'
                        : 'bg-[#0b101b] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode === 'ALL' ? 'All Scanned' : mode === 'LIVE3' ? '3/3 Confirmed' : '2/3 Watchlist'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void fetchScreener(true)}
                  disabled={scanningScreener}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {scanningScreener ? 'Scanning...' : 'Scan Top Batch Now'}
                </button>
              </div>
            </div>
            {screenerRows.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">Loading all-pair live Bookmap + CoinGlass + GOSHA matrix...</div>
            ) : (
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-800/80">
                      <th className="px-3 py-2 font-medium">Pair</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">B / C / G</th>
                      <th className="px-3 py-2 font-medium text-right">Score</th>
                      <th className="px-3 py-2 font-medium text-right">Book %</th>
                      <th className="px-3 py-2 font-medium text-right">OI USD</th>
                      <th className="px-3 py-2 font-medium text-right">Funding</th>
                      <th className="px-3 py-2 font-medium">CVD Leader</th>
                      <th className="px-3 py-2 font-medium text-right">View</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {screenerRows
                      .filter((r) => {
                        if (screenerFilter === 'LIVE3') return r.direction !== 'WAIT';
                        if (screenerFilter === 'WATCH2') return r.direction === 'WAIT' && Boolean(r.watchlistDirection);
                        return true;
                      })
                      .slice(0, 120)
                      .map((r) => (
                      <tr key={r.symbol} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2 font-semibold text-white">{r.symbol}</td>
                        <td className="px-3 py-2">
                          {r.direction !== 'WAIT' ? (
                            <span className={`font-semibold ${r.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {r.direction} 3/3 ({Math.min(2, r.persistenceCount ?? 1)}/2)
                            </span>
                          ) : r.watchlistDirection ? (
                            <span className="font-medium text-amber-300" title={r.guardBlockedReason || 'Waiting for 3rd pillar'}>
                              {r.watchlistDirection} {r.guardBlockedReason ? 'VETO' : '2/3 WATCH'}
                            </span>
                          ) : (
                            <span className="text-slate-500">WAIT ({r.pillarAgreement}/3)</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                          {r.pillars ? `${r.pillars.bookmap}/${r.pillars.coinglass}/${r.pillars.deltariver}` : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-white">{r.score}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${r.bookPressurePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {r.bookPressurePct >= 0 ? '+' : ''}{r.bookPressurePct}%
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">{fmtUsd(r.oiUsd)}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${(r.fundingPct ?? 0) <= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                          {r.fundingPct !== null ? `${r.fundingPct >= 0 ? '+' : ''}${r.fundingPct.toFixed(4)}%` : '—'}
                        </td>
                        <td className="px-3 py-2 text-sky-300 text-[11px]">{r.cvdLeader.replace(/_/g, ' ')}</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(r.symbol)}
                            className="px-2 py-0.5 rounded border border-slate-700 hover:border-sky-400 text-[11px] text-slate-200 cursor-pointer"
                          >
                            Open
                          </button>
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

      {activeSubTab === 'bookmap' && analysis && (
        <BookmapHeatmapCanvas symbol={analysis.symbol} bookmap={analysis.bookmap} historyFrames={activeHistoryFrames} />
      )}

      {activeSubTab === 'coinglass' && analysis && payload && (
        <CoinGlassProPanel payload={payload} coinglass={analysis.coinglass} />
      )}

      {activeSubTab === 'gosha' && analysis && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">GOSHA Backtest WR</div>
              <div className="text-lg font-semibold text-emerald-400 tabular-nums mt-0.5">{analysis.gosha.backtest.winRatePct}%</div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {analysis.gosha.backtest.wins}W / {analysis.gosha.backtest.losses}L ({analysis.gosha.backtest.openCount} Open)
              </div>
            </div>
            <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Profit Factor</div>
              <div className="text-lg font-semibold text-sky-300 tabular-nums mt-0.5">{analysis.gosha.backtest.profitFactor.toFixed(2)}</div>
              <div className="text-[11px] text-slate-400">+10% Net TP / -5% Net SL @ 5x</div>
            </div>
            <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Net Backtest ROI</div>
              <div className={`text-lg font-semibold tabular-nums mt-0.5 ${analysis.gosha.backtest.netRoiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {analysis.gosha.backtest.netRoiPct >= 0 ? '+' : ''}{analysis.gosha.backtest.netRoiPct}%
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">Avg {analysis.gosha.backtest.avgRoiPct}% / trade</div>
            </div>
            <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Latest Bar Type</div>
              <div className="text-sm font-semibold text-white mt-1 truncate">
                {analysis.gosha.latestBar ? analysis.gosha.latestBar.barType.replace(/_/g, ' ') : '—'}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {analysis.gosha.latestBar ? `Delta ${analysis.gosha.latestBar.deltaPct}%` : ''}
              </div>
            </div>
            <div className="bg-[#111622] border border-slate-800 rounded-lg p-3 col-span-2 md:col-span-1">
              <div className="text-[11px] text-slate-400">Price-vs-CVD Divergence</div>
              <div className={`text-lg font-semibold mt-0.5 ${analysis.gosha.cvdDivergence === 'BULLISH' ? 'text-emerald-400' : analysis.gosha.cvdDivergence === 'BEARISH' ? 'text-rose-400' : 'text-slate-300'}`}>
                {analysis.gosha.cvdDivergence}
              </div>
              <div className="text-[11px] text-slate-400">Pure Delta (no RSI/MACD)</div>
            </div>
          </div>

          <div className="bg-[#111622] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-white">GOSHA 18-Parameter Live Engine (Instant Re-Score)</div>
              <button type="button" onClick={resetGoshaParams} className="px-2.5 py-1 rounded border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer">
                Reset 18 Defaults
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              {(
                [
                  ['minDepthUsd', '1. Min Depth USD', 1000],
                  ['imbalanceRatioPct', '2. Imbalance %', 10],
                  ['stackedMinCount', '3. Stacked Min', 1],
                  ['bigTradeUsd', '4. Big Trade USD', 1000],
                  ['deltaThresholdUsd', '5. Delta Thresh USD', 5000],
                  ['absorptionRatio', '6. Absorption Mult', 0.1],
                  ['icebergReloadMult', '7. Iceberg Reload', 0.1],
                  ['sweepVelocityLevels', '8. Sweep Levels', 1],
                  ['liqMagnetMaxDistPct', '9. Liq Max Dist %', 0.5],
                  ['fundingSqueezePct', '10. Funding Sqz %', 0.005],
                  ['oiSurgePct', '11. OI Surge %', 0.2],
                  ['whaleRetailSpreadPct', '12. Whale Spread %', 0.5],
                  ['cvdDivLookbackBars', '14. CVD Div Bars', 1],
                  ['volSpikeMult', '15. Vol Spike Mult', 0.1],
                  ['retestTolerancePct', '16. Retest Tol %', 0.05],
                  ['minConfluencePillars', '17. Min Pillars (1-3)', 1],
                  ['cooldownBars', '18. Cooldown Bars', 1],
                ] as const
              ).map(([key, label, step]) => (
                <label key={key} className="space-y-1">
                  <span className="text-[10px] text-slate-400 block truncate">{label}</span>
                  <input
                    type="number"
                    step={step}
                    value={goshaParams[key]}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) updateGoshaParam(key, key === 'minConfluencePillars' ? Math.max(1, Math.min(3, Math.round(n))) : n);
                    }}
                    className="w-full bg-[#0b101b] border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 tabular-nums"
                  />
                </label>
              ))}
              <label className="space-y-1 flex flex-col justify-end">
                <span className="text-[10px] text-slate-400">13. Spot CVD Align</span>
                <button
                  type="button"
                  onClick={() => updateGoshaParam('requireSpotFuturesCvdAlign', !goshaParams.requireSpotFuturesCvdAlign)}
                  className={`w-full px-2 py-1 rounded border text-xs font-medium cursor-pointer ${
                    goshaParams.requireSpotFuturesCvdAlign
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-[#0b101b] text-slate-400'
                  }`}
                >
                  {goshaParams.requireSpotFuturesCvdAlign ? 'Required' : 'Optional'}
                </button>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 text-sm font-medium text-white">Active GOSHA Levels & Pullback Retests</div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-800/80">
                      <th className="px-3 py-2 font-medium">Type</th>
                      <th className="px-3 py-2 font-medium">Dir</th>
                      <th className="px-3 py-2 font-medium text-right">Level</th>
                      <th className="px-3 py-2 font-medium text-right">Delta</th>
                      <th className="px-3 py-2 font-medium text-center">Retest</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {analysis.gosha.activeLevels.length === 0 ? (
                      <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No active levels within ±4%</td></tr>
                    ) : (
                      analysis.gosha.activeLevels.map((lvl) => (
                        <tr key={lvl.id}>
                          <td className="px-3 py-1.5 text-slate-200">{lvl.sourceType.replace(/_/g, ' ')}</td>
                          <td className={`px-3 py-1.5 font-medium ${lvl.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>{lvl.direction}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-white">{lvl.price}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{lvl.deltaPct}%</td>
                          <td className="px-3 py-1.5 text-center">
                            {lvl.retested ? <span className="text-amber-300 font-medium">RETESTED</span> : <span className="text-slate-500">Fresh</span>}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 text-sm font-medium text-white">GOSHA Signal History Backtest Ledger</div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-800/80">
                      <th className="px-3 py-2 font-medium">Trigger</th>
                      <th className="px-3 py-2 font-medium">Dir</th>
                      <th className="px-3 py-2 font-medium text-right">Entry</th>
                      <th className="px-3 py-2 font-medium text-right">Outcome</th>
                      <th className="px-3 py-2 font-medium text-right">Net ROI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {analysis.gosha.backtest.ledger.length === 0 ? (
                      <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No historical GOSHA setups triggered</td></tr>
                    ) : (
                      analysis.gosha.backtest.ledger.map((tr, i) => (
                        <tr key={`${tr.entryTime}_${i}`}>
                          <td className="px-3 py-1.5 text-slate-300">{tr.triggerType}</td>
                          <td className={`px-3 py-1.5 font-medium ${tr.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>{tr.direction}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{roundPricePrecision(tr.entryPrice)}</td>
                          <td className={`px-3 py-1.5 text-right font-medium ${tr.outcome === 'WIN_10' ? 'text-emerald-400' : tr.outcome === 'LOSS_5' ? 'text-rose-400' : 'text-slate-400'}`}>
                            {tr.outcome}
                          </td>
                          <td className={`px-3 py-1.5 text-right tabular-nums font-medium ${tr.netRoiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {tr.netRoiPct >= 0 ? '+' : ''}{tr.netRoiPct}%
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'features' && (
        <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800">
            <div className="text-sm font-semibold text-white">
              Official & Paid Feature Matrix — Bookmap · CoinGlass · DeltaRiver ({PRO_SUITE_FEATURE_CATALOG.length} Features Unlocked)
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Zero paywalls and zero shadow mode. PROXY marks models derived from live public L2/tape/OI where exchanges keep raw private positions/CME MBO IDs proprietary.
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-800/80">
                  <th className="px-4 py-2 font-medium">Platform</th>
                  <th className="px-4 py-2 font-medium">Official Tier</th>
                  <th className="px-4 py-2 font-medium">Feature</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Module</th>
                  <th className="px-4 py-2 font-medium">Implementation Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {PRO_SUITE_FEATURE_CATALOG.map((f) => (
                  <tr key={`${f.platform}_${f.feature}`} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2 font-semibold text-white">{f.platform}</td>
                    <td className="px-4 py-2 text-slate-400">{f.tier}</td>
                    <td className="px-4 py-2 text-slate-200 font-medium">{f.feature}</td>
                    <td className={`px-4 py-2 font-semibold ${f.status === 'LIVE' ? 'text-emerald-400' : 'text-amber-300'}`}>{f.status}</td>
                    <td className="px-4 py-2 text-sky-300">{f.module}</td>
                    <td className="px-4 py-2 text-slate-400">{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </main>
  );
};
