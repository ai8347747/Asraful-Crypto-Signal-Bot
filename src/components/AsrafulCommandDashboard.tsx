import React, { useMemo } from 'react';
import { Activity, Bot, CandlestickChart, CheckCircle2, CircleDashed, ShieldCheck, Signal, TrendingDown, TrendingUp, Wifi } from 'lucide-react';
import type { DiscoveredPair } from '../services/multiExchangeFeed';
import type { CentralSignalRecord } from '../utils/signalCenterStore';
import type { RealtimeEngineStats } from '../utils/realtimeTickEngine';
import type { WorkerHeartbeatSummary } from './InstitutionalHomeDashboard';

interface Props {
  pairs: DiscoveredPair[];
  signals: CentralSignalRecord[];
  livePrices: Record<string, number>;
  stats: RealtimeEngineStats;
  heartbeat: WorkerHeartbeatSummary | null;
  onSelectTab: (tab: string) => void;
  onInspectSymbol?: (symbol: string) => void;
}

const money = (value: number) => value >= 1e9 ? `$${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `$${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `$${(value / 1e3).toFixed(0)}K` : `$${Math.max(0, value).toFixed(0)}`;
const price = (value: number) => value > 0 ? value.toLocaleString(undefined, { maximumFractionDigits: value < 1 ? 6 : 2 }) : '—';

export const AsrafulCommandDashboard: React.FC<Props> = ({ pairs, signals, livePrices, stats, heartbeat, onSelectTab, onInspectSymbol }) => {
  const candidates = useMemo(() => [...pairs].filter(p => p.symbol?.endsWith('USDT')).sort((a,b) => (b.quoteVolume24h || 0) - (a.quoteVolume24h || 0)).slice(0, 8), [pairs]);
  const activeSignals = useMemo(() => signals.filter(s => s.signalStatus === 'ACTIVE').slice(0, 6), [signals]);
  const online = heartbeat?.status === 'ONLINE';
  const diagnostics = heartbeat?.lastCycleDiagnostics;
  const agents = [
    { name: 'Market Scout', detail: heartbeat ? `${diagnostics?.pairsFetched ?? stats.totalMarketPairs ?? 0} markets received` : 'Waiting for scanner heartbeat', ready: !!heartbeat && online },
    { name: 'Liquidity & Volatility', detail: heartbeat ? `${diagnostics?.pairsEvaluated ?? 0} pairs evaluated` : 'Awaiting live scan', ready: !!heartbeat && (diagnostics?.pairsEvaluated ?? 0) > 0 },
    { name: 'Risk Gate', detail: 'Existing hard risk filters remain authoritative', ready: true },
    { name: 'Signal Verdict', detail: `${diagnostics?.candidatesQualified ?? 0} candidates qualified in last cycle`, ready: !!heartbeat },
  ];
  const checks = [
    ['CVD / Order Flow', stats.sourcesOnline.binance || stats.sourcesOnline.bybit],
    ['Exchange Feeds', Object.values(stats.sourcesOnline).some(Boolean)],
    ['BTC Macro Gate', !!heartbeat],
    ['Funding & OI', !!heartbeat],
    ['ATR / SL Distance', true],
  ] as const;
  return <section className="asraful-command-dashboard space-y-4 rounded-2xl bg-[#f4f7fb] p-3 text-slate-900 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div><div className="text-xs font-bold uppercase tracking-[.22em] text-indigo-600">ASRAFUL CRYPTO</div><h2 className="text-xl font-black tracking-tight">AI Trading Command Center</h2><p className="text-xs text-slate-500">Live market intelligence · Multi-agent research · Risk-first signals</p></div>
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold"><span className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 ${online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}><Wifi size={13}/>{online ? 'SCANNER ONLINE' : 'SCANNER STATUS UNKNOWN'}</span><span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">15m + 1H · 80/100</span><span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-600">SHORT ONLY</span><span className="rounded-full bg-amber-100 px-3 py-1.5 text-amber-800">PAPER / SHADOW</span></div>
    </header>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[
        ['Markets monitored', String(stats.totalMarketPairs || pairs.length || 0), 'Live universe'],
        ['Active signals', String(activeSignals.length), 'Verified active records'],
        ['Qualified this cycle', String(diagnostics?.candidatesQualified ?? '—'), 'Latest worker cycle'],
        ['Feed latency', stats.tickLatencyMs > 0 ? `${stats.tickLatencyMs} ms` : '—', 'Realtime engine'],
      ].map(([label,value,sub]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className="mt-1 text-2xl font-black tabular-nums">{value}</div><div className="text-[10px] text-slate-400">{sub}</div></div>)}
    </div>
    <div className="grid gap-3 xl:grid-cols-12">
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm xl:col-span-4">
        <div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-extrabold"><Activity size={16}/> Market Candidates</h3><button onClick={() => onSelectTab('scanner')} className="text-xs font-bold text-indigo-600">Open scanner ↗</button></div>
        <div className="space-y-1">{candidates.map(p => { const px = livePrices[p.symbol] || p.markPrice || p.prices?.binance || 0; const up = (p.change24hPct || 0) >= 0; return <button key={p.symbol} onClick={() => onInspectSymbol?.(p.symbol)} className="grid w-full grid-cols-[1fr_auto_auto] items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-slate-50"><span><b className="block text-xs">{p.symbol.replace('USDT','')}</b><small className="text-[10px] text-slate-400">{money(p.quoteVolume24h || 0)} vol</small></span><span className="text-xs font-semibold tabular-nums">{price(px)}</span><span className={`text-xs font-bold tabular-nums ${up ? 'text-emerald-600' : 'text-rose-600'}`}>{up ? '+' : ''}{(p.change24hPct || 0).toFixed(2)}%</span></button>; })}{candidates.length === 0 && <p className="py-8 text-center text-xs text-slate-400">Waiting for real exchange market data…</p>}</div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm xl:col-span-4">
        <div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-extrabold"><Bot size={16}/> Agent Workflow</h3><span className="text-[10px] font-bold text-slate-400">LIVE DIAGNOSTICS</span></div>
        <div className="space-y-3">{agents.map((a,i) => <div key={a.name} className="flex items-center gap-3"><div className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${a.ready ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400'}`}>{a.ready ? <CheckCircle2 size={16}/> : <CircleDashed size={16}/>}</div><div className="min-w-0 flex-1"><div className="flex justify-between gap-2 text-xs font-bold"><span>{a.name}</span><span className="text-[9px] text-slate-400">STEP 0{i+1}</span></div><p className="truncate text-[10px] text-slate-500">{a.detail}</p></div></div>)}</div>
        <div className="mt-4 rounded-lg bg-indigo-50 px-3 py-2 text-[10px] text-indigo-800">No agent can bypass the existing confidence, macro, liquidity or risk gates.</div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm xl:col-span-4">
        <div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-extrabold"><ShieldCheck size={16}/> Safety & Feed Checks</h3><span className="text-[9px] font-bold text-slate-400">OBSERVED STATE</span></div>
        <div className="space-y-2">{checks.map(([name,ok]) => <div key={name} className="flex items-center justify-between border-b border-slate-100 pb-2 text-xs"><span className="text-slate-600">{name}</span><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${ok ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{ok ? 'FEED / GATE PRESENT' : 'NO LIVE DATA'}</span></div>)}</div>
        <div className="mt-3 flex items-center justify-between rounded-lg bg-rose-50 px-3 py-2"><span className="text-[10px] font-bold text-rose-700">Live order execution</span><b className="text-[10px] text-rose-700">DISABLED</b></div>
      </div>
    </div>
    <div className="grid gap-3 xl:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><div className="mb-2 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-extrabold"><Signal size={16}/> Active Signal Watch</h3><button onClick={() => onSelectTab('signal-center')} className="text-xs font-bold text-indigo-600">All signals ↗</button></div>{activeSignals.length ? activeSignals.map(s => <div key={s.id} className="flex items-center justify-between border-t border-slate-100 py-2 text-xs"><b>{s.symbol}</b><span className={s.direction === 'LONG' ? 'font-bold text-emerald-600' : 'font-bold text-rose-600'}>{s.direction}</span><span className="text-slate-500">{s.timeframe}</span><span className="font-bold">{s.confidence}%</span></div>) : <p className="py-6 text-center text-xs text-slate-400">No verified active signals in the current dataset.</p>}</div>
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><div className="mb-2 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-extrabold"><CandlestickChart size={16}/> Scanner Diagnostics</h3><button onClick={() => onSelectTab('system-monitoring')} className="text-xs font-bold text-indigo-600">System health ↗</button></div><div className="grid grid-cols-2 gap-2 text-xs">{[['Pairs evaluated',diagnostics?.pairsEvaluated ?? '—'],['Entry quality blocks',diagnostics?.blockedEntryQuality ?? '—'],['HTF blocks',diagnostics?.blockedHtf ?? '—'],['BTC regime blocks',diagnostics?.blockedBtcRegime ?? '—'],['Shadow suppressed',heartbeat?.shadowSuppressedCount ?? '—'],['Last scan',heartbeat?.lastScanAt ? new Date(heartbeat.lastScanAt).toLocaleTimeString() : '—']].map(([k,v]) => <div key={String(k)} className="rounded-lg bg-slate-50 p-2"><div className="text-[10px] text-slate-500">{k}</div><b className="tabular-nums">{v}</b></div>)}</div></div>
    </div>
  </section>;
};
