import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Activity,
  Lock,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { CentralSignalRecord, formatSignalPrice } from '../utils/signalCenterStore';
import {
  calculateTradeMetrics,
  getDefaultLeverage,
  getRoundTripFeeRate,
  isValidCryptoTicker,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';
import { postSignalAutoClose } from '../services/supabaseSync';
import { MultiExchangeAutoTradingManager } from './MultiExchangeAutoTradingManager';

export interface AutoTradingExchangePanelProps {
  signals?: CentralSignalRecord[];
  livePrices?: Record<string, number>;
  onSignalAutoClosed?: (updated: CentralSignalRecord) => void;
}

interface LiveExchangeProbe {
  id: string;
  name: string;
  probeMatch: string;
  status: 'ONLINE' | 'DISCONNECTED' | 'CHECKING';
  latencyMs: number;
  lastChecked: number | null;
}

const SUPPORTED_EXCHANGES: Array<{ id: string; name: string; probeMatch: string }> = [
  { id: 'binance', name: 'Binance Futures & Spot', probeMatch: 'binance' },
  { id: 'bybit', name: 'Bybit V5 Derivatives', probeMatch: 'bybit' },
  { id: 'okx', name: 'OKX SWAP & Spot', probeMatch: 'okx' },
];

export const AutoTradingExchangePanel: React.FC<AutoTradingExchangePanelProps> = ({
  signals = [],
  livePrices = {},
  onSignalAutoClosed,
}) => {
  const [exchanges, setExchanges] = useState<LiveExchangeProbe[]>(() =>
    SUPPORTED_EXCHANGES.map((ex) => ({
      ...ex,
      status: 'CHECKING',
      latencyMs: 0,
      lastChecked: null,
    }))
  );
  const [activeTab, setActiveTab] = useState<string>('binance');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; success: boolean; message: string } | null>(null);
  const [workerMeta, setWorkerMeta] = useState<{
    scansCompleted: number;
    activeSignalsCount: number;
    uptimeSec: number;
  } | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [closingIds, setClosingIds] = useState<Record<string, boolean>>({});
  const [autoCloseLog, setAutoCloseLog] = useState<string[]>([]);

  useEffect(() => {
    return subscribeTradeSettingsChange(() => setSettingsVersion((v) => v + 1));
  }, []);

  // Clean up any legacy browser-stored exchange secrets from earlier builds
  useEffect(() => {
    try {
      localStorage.removeItem('asraful_auto_trading_keys_v1');
      localStorage.removeItem('asraful_ex_key');
      localStorage.removeItem('asraful_ex_sec');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const probeLiveExchanges = async (targetId?: string) => {
    if (targetId) {
      setTestingId(targetId);
      setTestResult(null);
    }
    try {
      const res = await fetch('/api/system/live-health', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const probed: Array<{ name: string; status: string; latencyMs: number }> = Array.isArray(data?.exchanges)
        ? data.exchanges
        : [];
      const checkedAt = Date.now();

      const updated: LiveExchangeProbe[] = SUPPORTED_EXCHANGES.map((ex) => {
        const match = probed.find((p) => String(p.name || '').toLowerCase().includes(ex.probeMatch));
        return {
          ...ex,
          status: match?.status === 'ONLINE' ? 'ONLINE' : 'DISCONNECTED',
          latencyMs: Number(match?.latencyMs) || 0,
          lastChecked: checkedAt,
        };
      });
      setExchanges(updated);

      if (data?.scanner) {
        setWorkerMeta({
          scansCompleted: Number(data.scanner.scansCompleted) || 0,
          activeSignalsCount: Number(data.scanner.activeSignalsCount) || 0,
          uptimeSec: Number(data.uptimeSec) || 0,
        });
      }

      if (targetId) {
        const found = updated.find((u) => u.id === targetId);
        if (found?.status === 'ONLINE') {
          setTestResult({
            id: targetId,
            success: true,
            message: `${found.name} live public market feed verified (${found.latencyMs}ms real latency).`,
          });
        } else {
          setTestResult({
            id: targetId,
            success: false,
            message: `${found?.name || targetId} did not respond to the live server health probe.`,
          });
        }
      }
    } catch (err) {
      if (targetId) {
        setTestResult({
          id: targetId,
          success: false,
          message: err instanceof Error ? err.message : 'Unable to reach /api/system/live-health.',
        });
      }
    } finally {
      setTestingId(null);
    }
  };

  useEffect(() => {
    void probeLiveExchanges();
  }, []);

  const evaluatedPositions = useMemo(() => {
    const feeRate = getRoundTripFeeRate();
    const defaultLev = getDefaultLeverage();
    return signals
      .filter((s) => isValidCryptoTicker(s.symbol))
      .slice(0, 30)
      .map((sig) => {
        const sym = sig.symbol.toUpperCase();
        const livePx =
          livePrices[sym] ||
          sig.livePriceAtSignal ||
          sig.closedPrice ||
          sig.entryPrice;
        const metrics = calculateTradeMetrics({
          entryPrice: sig.entryPrice || sig.entry || 0,
          currentPrice: livePx,
          direction: sig.direction,
          leverage: sig.recommendedLeverage || defaultLev,
          feeRate,
          highSinceSignal: sig.highSinceSignal,
          lowSinceSignal: sig.lowSinceSignal,
          closedPrice: sig.closedPrice,
          slHitPrice: sig.slHitPrice,
          status: sig.signalStatus,
          closeReason: sig.closeReason,
          slTrailedToBreakeven: Boolean(sig.slTrailedToBreakeven),
          roi10Hit: Boolean(sig.roi10Hit || sig.tp1Hit),
          lockedNetRoiPct: sig.finalRoiPct,
          closedAt: sig.closedAt,
        });
        return { sig, livePx, metrics };
      });
  }, [signals, livePrices, settingsVersion]);

  // Enforce immediate auto-close when netRoiPct >=  +12.0% (WIN_10 / NET_TP_12) or <= -6.0% (LOSS_5 / NET_SL_6)
  useEffect(() => {
    const toClose = evaluatedPositions.filter(
      ({ sig, metrics }) =>
        metrics.autoCloseAction !== null &&
        (sig.signalStatus === 'ACTIVE' || sig.signalStatus === 'QUALIFIED') &&
        !closingIds[sig.id]
    );
    if (toClose.length === 0) return;

    toClose.forEach(({ sig, livePx, metrics }) => {
      const action = metrics.autoCloseAction;
      if (!action) return;
      const closeReason: 'NET_TP_12' | 'NET_SL_6' =
        action === 'WIN_10' ? 'NET_TP_12' : 'NET_SL_6';
      const closedAtMs = Date.now();
      setClosingIds((prev) => ({ ...prev, [sig.id]: true }));
      void postSignalAutoClose({
        signalId: sig.id,
        status: action,
        closeReason,
        netRoiPct: metrics.netRoiPct,
        closedPrice: livePx,
        closedAtMs,
      }).then((res) => {
        if (res.ok) {
          const updatedRecord: CentralSignalRecord = {
            ...sig,
            signalStatus: action === 'WIN_10' ? 'TP HIT' : 'SL HIT',
            closeReason,
            finalRoiPct: Number(metrics.netRoiPct.toFixed(2)),
            roiPct: Number(metrics.netRoiPct.toFixed(2)),
            closedPrice: livePx,
            closedAt: closedAtMs,
            roi10Hit: action === 'WIN_10' ? true : sig.roi10Hit,
            tp1Hit: action === 'WIN_10' ? true : sig.tp1Hit,
            slHitAt: action === 'LOSS_5' ? closedAtMs : sig.slHitAt,
            slHitPrice: action === 'LOSS_5' ? livePx : sig.slHitPrice,
          };
          onSignalAutoClosed?.(updatedRecord);
          setAutoCloseLog((prev) => [
            `${new Date().toLocaleTimeString()} • ${sig.symbol} ${action} (${closeReason}) locked @ ${metrics.netRoiPct >= 0 ? '+' : ''}${metrics.netRoiPct.toFixed(2)}% Net ROI`,
            ...prev.slice(0, 7),
          ]);
        }
      });
    });
  }, [evaluatedPositions, closingIds, onSignalAutoClosed]);

  const currentExchange = exchanges.find((e) => e.id === activeTab) || exchanges[0];
  const activeFeePct = Number((getRoundTripFeeRate() * 100).toFixed(2));

  return (
    <div className="space-y-6">
      <MultiExchangeAutoTradingManager />

      <div className="bg-[#151A23] border border-cyan-500/30 p-6 rounded-2xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-white">Auto Trading &amp; Live Fee-Adjusted Monitor</h2>
            <p className="text-xs text-slate-400">
              Immediate auto-close at  +12.0% Net TP (<span className="text-emerald-400 font-mono">NET_TP_12</span>) and -6.0% Net SL (<span className="text-rose-400 font-mono">NET_SL_6</span>) after {activeFeePct.toFixed(2)}% round-trip fee &amp; slippage.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#0D1424] border border-slate-800 text-xs font-mono">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-slate-300">24/7 Worker:</span>
            <span className="text-emerald-400 font-bold">
              {workerMeta ? `${workerMeta.scansCompleted} scans • ${workerMeta.activeSignalsCount} tracked` : 'LIVE'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void probeLiveExchanges(activeTab)}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white transition-all cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testingId ? 'animate-spin' : ''}`} />
            <span>Re-Probe</span>
          </button>
        </div>
      </div>

      {/* Live Fee-Adjusted Futures Positions Monitor */}
      <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-white">
              Live Fee-Deducted Futures Auto-Close Monitor ({evaluatedPositions.length})
            </h3>
            <p className="text-[11px] text-slate-400">
              Rules sync directly from Settings via <span className="font-mono text-cyan-300">calculateTradeMetrics()</span>.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-mono font-bold">
            Fee {activeFeePct.toFixed(2)}% • TP  +12% Net • SL -6% Net
          </span>
        </div>

        {autoCloseLog.length > 0 && (
          <div className="rounded-xl bg-[#0B111E] border border-cyan-500/35 p-3 space-y-1 font-mono text-[11px]">
            <div className="text-cyan-300 font-bold uppercase text-[10px]">Recent Immediate Auto-Closes</div>
            {autoCloseLog.map((line, idx) => (
              <div key={idx} className="text-slate-200">{line}</div>
            ))}
          </div>
        )}

        {evaluatedPositions.length === 0 ? (
          <div className="py-6 text-center text-xs font-mono text-slate-500">
            No active or recent crypto signals in `signals_history` yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B111E]">
            <table className="w-full text-left text-[11px] font-mono tabular-nums">
              <thead className="bg-[#0F172A] text-slate-400 uppercase text-[10px] border-b border-slate-800">
                <tr>
                  <th className="p-2.5">Pair / Side</th>
                  <th className="p-2.5">Entry</th>
                  <th className="p-2.5">Live / Exit</th>
                  <th className="p-2.5">Lev / Fee %</th>
                  <th className="p-2.5">TP ( +12% Net)</th>
                  <th className="p-2.5">SL (-6% Net)</th>
                  <th className="p-2.5">Net ROI %</th>
                  <th className="p-2.5">Status / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {evaluatedPositions.slice(0, 20).map(({ sig, livePx, metrics }) => {
                  const isLong = metrics.direction === 'LONG';
                  const isPos = metrics.netRoiPct >= 0;
                  return (
                    <tr key={sig.id} className="hover:bg-[#111B30]">
                      <td className="p-2.5 whitespace-nowrap">
                        <span className="font-bold text-white">{sig.symbol.replace(/USDT$/, '/USDT')}</span>{' '}
                        <span className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${isLong ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isLong ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                          {metrics.direction}
                        </span>
                      </td>
                      <td className="p-2.5 text-slate-200">${formatSignalPrice(metrics.entryPrice)}</td>
                      <td className="p-2.5 text-white">${formatSignalPrice(metrics.closedPrice ?? livePx)}</td>
                      <td className="p-2.5 text-amber-300">
                        {metrics.leverage}x · {metrics.feeOnMarginPct.toFixed(2)}%
                      </td>
                      <td className="p-2.5 text-emerald-400">${formatSignalPrice(metrics.tpPrice)}</td>
                      <td className="p-2.5 text-rose-400">${formatSignalPrice(metrics.slPrice)}</td>
                      <td className={`p-2.5 font-bold ${isPos ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {isPos ? '+' : ''}{metrics.netRoiPct.toFixed(2)}%
                      </td>
                      <td className="p-2.5 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                            metrics.status === 'WIN_10'
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : metrics.status === 'LOSS_5'
                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                              : metrics.status === 'BE_SL_HIT'
                              ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                              : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {metrics.status}
                          {metrics.closeReason ? ` (${metrics.closeReason})` : ''}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Exchange Feed Probes */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {exchanges.map((ex) => {
          const isOnline = ex.status === 'ONLINE';
          return (
            <button
              key={ex.id}
              type="button"
              onClick={() => setActiveTab(ex.id)}
              className={`px-4 py-3 rounded-2xl text-xs font-bold flex items-center gap-2.5 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === ex.id
                  ? 'bg-cyan-600 text-white shadow-lg shadow-cyan-600/25'
                  : 'bg-[#151A23] hover:bg-[#1C2433] text-slate-300 border border-slate-800'
              }`}
            >
              <div
                className={`w-2 h-2 rounded-full ${
                  isOnline ? 'bg-emerald-400 animate-pulse' : ex.status === 'CHECKING' ? 'bg-amber-400' : 'bg-rose-500'
                }`}
              />
              <span>{ex.name}</span>
              {isOnline && (
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded font-mono">
                  {ex.latencyMs}ms
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-extrabold text-white">{currentExchange.name}</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Live public market candles, orderbooks, funding rates, and open interest are fetched directly from exchange APIs 24/7.
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono">
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                currentExchange.status === 'ONLINE'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
              }`}
            >
              Market Feed: {currentExchange.status}
            </span>
            {currentExchange.latencyMs > 0 && (
              <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                Latency: {currentExchange.latencyMs}ms
              </span>
            )}
          </div>
        </div>

        {testResult && testResult.id === activeTab && (
          <div
            className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 ${
              testResult.success
                ? 'bg-emerald-950/40 border border-emerald-500/40 text-emerald-300'
                : 'bg-rose-950/40 border border-rose-500/40 text-rose-300'
            }`}
          >
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}

        <div className="p-4 rounded-xl bg-[#0C1017] border border-slate-800 space-y-2 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-bold text-amber-300">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Private Order Execution Requires Server-Side Signed Credentials</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            For account security, private exchange API secrets are never stored in browser storage, and simulated balances or fake fills are disabled. Live 24/7 signal generation, Net +10% TP / -5% SL monitoring, and Telegram delivery operate continuously on real exchange market data.
          </p>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            disabled={testingId === activeTab}
            onClick={() => void probeLiveExchanges(activeTab)}
            className="px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {testingId === activeTab ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            <span>Test Live Exchange Feed</span>
          </button>
          <span className="text-xs text-slate-500 font-mono flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            {currentExchange.lastChecked
              ? `Verified ${new Date(currentExchange.lastChecked).toLocaleTimeString()}`
              : 'Checking live latency...'}
          </span>
        </div>
      </div>
    </div>
  );
};
