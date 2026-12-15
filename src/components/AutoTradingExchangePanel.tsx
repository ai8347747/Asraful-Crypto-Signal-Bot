import React, { useEffect, useState } from 'react';
import { Bot, ShieldCheck, CheckCircle2, AlertTriangle, RefreshCw, Activity, Lock } from 'lucide-react';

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

export const AutoTradingExchangePanel: React.FC = () => {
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

  const currentExchange = exchanges.find((e) => e.id === activeTab) || exchanges[0];

  return (
    <div className="space-y-6">
      <div className="bg-[#151A23] border border-cyan-500/30 p-6 rounded-2xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-white">Live Multi-Exchange Connectivity &amp; 24/7 Feed Hub</h2>
            <p className="text-xs text-slate-400">
              Real-time server latency diagnostics for public exchange market data feeds. Zero simulated balances or fake fills.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#0D1424] border border-slate-800 text-xs font-mono">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-slate-300">24/7 Server Worker:</span>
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
            For account security, private exchange API secrets are never stored in browser storage, and simulated balances or fake fills have been completely disabled. Live 24/7 signal generation, TP/SL wick monitoring, and Telegram delivery operate continuously on real exchange market data.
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
