import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Power,
  Save,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';

type SupportedExchangeId =
  | 'bybit'
  | 'binance'
  | 'okx'
  | 'bitget'
  | 'gateio'
  | 'kucoin'
  | 'mexc';

type ExchangeMode = 'TESTNET' | 'LIVE';
type ConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'ERROR';

interface MaskedExchangeConfig {
  exchange: SupportedExchangeId;
  label: string;
  requiresPassphrase: boolean;
  marketType: 'FUTURES';
  isEnabled: boolean;
  mode: ExchangeMode;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  hasPassphrase: boolean;
  apiKeyHint: string | null;
  positionSizeUsdt: number;
  maxLeverage: number;
  connectionStatus: ConnectionStatus;
  lastBalanceUsdt: number | null;
  lastError: string | null;
  lastTestedAt: string | null;
  updatedAt: string | null;
}

interface ConfigsApiPayload {
  configured: boolean;
  ok: boolean;
  schemaMissing: boolean;
  masterEnabled: boolean;
  signalLockActive: boolean;
  summary: {
    connectedCount: number;
    testnetActiveCount: number;
    liveActiveCount: number;
    totalPositionSizeUsdt: number;
  };
  configs: MaskedExchangeConfig[];
  warning?: string;
  error?: string;
}

interface CardDraft {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
  positionSizeUsdt: string;
  maxLeverage: number;
  showKey: boolean;
  showSecret: boolean;
  showPassphrase: boolean;
  expanded: boolean;
}

interface CardFeedback {
  type: 'success' | 'error';
  message: string;
}

const DEFAULT_EXCHANGES: MaskedExchangeConfig[] = [
  { exchange: 'bybit', label: 'Bybit', requiresPassphrase: false },
  { exchange: 'binance', label: 'Binance', requiresPassphrase: false },
  { exchange: 'okx', label: 'OKX', requiresPassphrase: true },
  { exchange: 'bitget', label: 'Bitget', requiresPassphrase: true },
  { exchange: 'gateio', label: 'Gate.io', requiresPassphrase: false },
  { exchange: 'kucoin', label: 'KuCoin', requiresPassphrase: true },
  { exchange: 'mexc', label: 'MEXC', requiresPassphrase: false },
].map((meta) => ({
  ...meta,
  exchange: meta.exchange as SupportedExchangeId,
  marketType: 'FUTURES' as const,
  isEnabled: false,
  mode: 'TESTNET' as const,
  hasApiKey: false,
  hasApiSecret: false,
  hasPassphrase: false,
  apiKeyHint: null,
  positionSizeUsdt: 50,
  maxLeverage: 5,
  connectionStatus: 'DISCONNECTED' as const,
  lastBalanceUsdt: null,
  lastError: null,
  lastTestedAt: null,
  updatedAt: null,
}));

function formatUsd(val: number): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function buildInitialDraft(cfg: MaskedExchangeConfig): CardDraft {
  return {
    apiKey: '',
    apiSecret: '',
    passphrase: '',
    positionSizeUsdt: String(cfg.positionSizeUsdt || 50),
    maxLeverage: Math.min(10, Math.max(1, Math.round(cfg.maxLeverage || 5))),
    showKey: false,
    showSecret: false,
    showPassphrase: false,
    expanded: false,
  };
}

export const MultiExchangeAutoTradingManager: React.FC = () => {
  const [configs, setConfigs] = useState<MaskedExchangeConfig[]>(DEFAULT_EXCHANGES);
  const [drafts, setDrafts] = useState<Record<string, CardDraft>>(() =>
    Object.fromEntries(DEFAULT_EXCHANGES.map((c) => [c.exchange, buildInitialDraft(c)]))
  );
  const [masterEnabled, setMasterEnabled] = useState(false);
  const [masterBusy, setMasterBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [testingMap, setTestingMap] = useState<Record<string, boolean>>({});
  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({});
  const [togglingMap, setTogglingMap] = useState<Record<string, boolean>>({});
  const [feedbackMap, setFeedbackMap] = useState<Record<string, CardFeedback | null>>({});

  // Red confirmation modal state before switching an exchange from TESTNET -> LIVE
  const [pendingLiveSwitch, setPendingLiveSwitch] = useState<MaskedExchangeConfig | null>(null);

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const res = await fetch('/api/auto-trading/configs', { cache: 'no-store' });
      const data = (await res.json()) as ConfigsApiPayload;
      if (Array.isArray(data.configs) && data.configs.length > 0) {
        setConfigs(data.configs);
        setDrafts((prev) => {
          const next = { ...prev };
          for (const cfg of data.configs) {
            const existing = prev[cfg.exchange];
            next[cfg.exchange] = existing
              ? {
                  ...existing,
                  positionSizeUsdt: String(cfg.positionSizeUsdt || 50),
                  maxLeverage: Math.min(10, Math.max(1, Math.round(cfg.maxLeverage || 5))),
                }
              : buildInitialDraft(cfg);
          }
          return next;
        });
      }
      setMasterEnabled(Boolean(data.masterEnabled));
      setSchemaMissing(Boolean(data.schemaMissing));
      setBannerWarning(data.warning || null);
      if (!data.ok && data.error) {
        setBannerError(data.error);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load exchange configurations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfigs();
  }, [loadConfigs]);

  const summary = useMemo(() => {
    const connectedCount = configs.filter((c) => c.connectionStatus === 'CONNECTED').length;
    const testnetActiveCount = configs.filter((c) => c.isEnabled && c.mode === 'TESTNET').length;
    const totalPositionSizeUsdt = configs
      .filter((c) => c.isEnabled)
      .reduce((acc, c) => acc + (Number(c.positionSizeUsdt) || 0), 0);
    return {
      connectedCount,
      testnetActiveCount,
      totalPositionSizeUsdt: Number(totalPositionSizeUsdt.toFixed(2)),
    };
  }, [configs]);

  const updateDraft = (exchange: SupportedExchangeId, patch: Partial<CardDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [exchange]: {
        ...(prev[exchange] || buildInitialDraft(DEFAULT_EXCHANGES[0])),
        ...patch,
      },
    }));
  };

  const handleToggleMaster = async () => {
    const nextEnabled = !masterEnabled;
    setMasterBusy(true);
    setBannerError(null);
    try {
      const res = await fetch('/api/auto-trading/master', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setBannerError(data.error || 'Could not update Master Kill Switch.');
        if (data.schemaMissing) setSchemaMissing(true);
        return;
      }
      setMasterEnabled(Boolean(data.masterEnabled));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to toggle Master Kill Switch.');
    } finally {
      setMasterBusy(false);
    }
  };

  const patchExchangeConfig = async (
    exchange: SupportedExchangeId,
    payload: Record<string, unknown>
  ): Promise<{ ok: boolean; config?: MaskedExchangeConfig; error?: string }> => {
    const res = await fetch(`/api/auto-trading/configs/${exchange}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (data.schemaMissing) setSchemaMissing(true);
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    const updated = data.config as MaskedExchangeConfig;
    setConfigs((prev) => prev.map((c) => (c.exchange === exchange ? updated : c)));
    return { ok: true, config: updated };
  };

  const handleToggleExchange = async (cfg: MaskedExchangeConfig) => {
    setTogglingMap((prev) => ({ ...prev, [cfg.exchange]: true }));
    setFeedbackMap((prev) => ({ ...prev, [cfg.exchange]: null }));
    try {
      const nextEnabled = !cfg.isEnabled;
      const result = await patchExchangeConfig(cfg.exchange, { isEnabled: nextEnabled });
      if (!result.ok) {
        setFeedbackMap((prev) => ({
          ...prev,
          [cfg.exchange]: { type: 'error', message: result.error || 'Failed to update toggle.' },
        }));
      }
    } finally {
      setTogglingMap((prev) => ({ ...prev, [cfg.exchange]: false }));
    }
  };

  const handleSelectMode = async (cfg: MaskedExchangeConfig, targetMode: ExchangeMode) => {
    if (cfg.mode === targetMode) return;
    if (targetMode === 'LIVE') {
      setPendingLiveSwitch(cfg);
      return;
    }
    setTogglingMap((prev) => ({ ...prev, [cfg.exchange]: true }));
    setFeedbackMap((prev) => ({ ...prev, [cfg.exchange]: null }));
    try {
      const result = await patchExchangeConfig(cfg.exchange, { mode: 'TESTNET' });
      if (!result.ok) {
        setFeedbackMap((prev) => ({
          ...prev,
          [cfg.exchange]: { type: 'error', message: result.error || 'Failed to switch to TESTNET.' },
        }));
      } else {
        setFeedbackMap((prev) => ({
          ...prev,
          [cfg.exchange]: { type: 'success', message: 'Switched to TESTNET environment.' },
        }));
      }
    } finally {
      setTogglingMap((prev) => ({ ...prev, [cfg.exchange]: false }));
    }
  };

  const handleConfirmLiveSwitch = async () => {
    if (!pendingLiveSwitch) return;
    const target = pendingLiveSwitch;
    setPendingLiveSwitch(null);
    setTogglingMap((prev) => ({ ...prev, [target.exchange]: true }));
    setFeedbackMap((prev) => ({ ...prev, [target.exchange]: null }));
    try {
      const result = await patchExchangeConfig(target.exchange, { mode: 'LIVE' });
      if (!result.ok) {
        setFeedbackMap((prev) => ({
          ...prev,
          [target.exchange]: { type: 'error', message: result.error || 'Failed to switch to LIVE.' },
        }));
      } else {
        setFeedbackMap((prev) => ({
          ...prev,
          [target.exchange]: {
            type: 'success',
            message: `${target.label} switched to LIVE Futures mode.`,
          },
        }));
      }
    } finally {
      setTogglingMap((prev) => ({ ...prev, [target.exchange]: false }));
    }
  };

  const handleSaveConfig = async (cfg: MaskedExchangeConfig) => {
    const draft = drafts[cfg.exchange];
    if (!draft) return;
    const posSize = Number(draft.positionSizeUsdt);
    if (!Number.isFinite(posSize) || posSize < 1) {
      setFeedbackMap((prev) => ({
        ...prev,
        [cfg.exchange]: { type: 'error', message: 'Enter a valid Position Size (>= 1 USDT).' },
      }));
      return;
    }

    setSavingMap((prev) => ({ ...prev, [cfg.exchange]: true }));
    setFeedbackMap((prev) => ({ ...prev, [cfg.exchange]: null }));
    try {
      const payload: Record<string, unknown> = {
        mode: cfg.mode,
        isEnabled: cfg.isEnabled,
        positionSizeUsdt: posSize,
        maxLeverage: draft.maxLeverage,
      };
      if (draft.apiKey.trim()) payload.apiKey = draft.apiKey.trim();
      if (draft.apiSecret.trim()) payload.apiSecret = draft.apiSecret.trim();
      if (cfg.requiresPassphrase && draft.passphrase.trim()) {
        payload.passphrase = draft.passphrase.trim();
      }

      const result = await patchExchangeConfig(cfg.exchange, payload);
      if (!result.ok) {
        setFeedbackMap((prev) => ({
          ...prev,
          [cfg.exchange]: { type: 'error', message: result.error || 'Save failed.' },
        }));
        return;
      }

      // Immediately wipe raw secret inputs from React state & DOM after persisting server-side
      updateDraft(cfg.exchange, {
        apiKey: '',
        apiSecret: '',
        passphrase: '',
        showKey: false,
        showSecret: false,
        showPassphrase: false,
        positionSizeUsdt: String(result.config?.positionSizeUsdt ?? posSize),
        maxLeverage: result.config?.maxLeverage ?? draft.maxLeverage,
      });

      setFeedbackMap((prev) => ({
        ...prev,
        [cfg.exchange]: {
          type: 'success',
          message: `${cfg.label} config saved securely in Supabase (secrets encrypted & masked).`,
        },
      }));
    } finally {
      setSavingMap((prev) => ({ ...prev, [cfg.exchange]: false }));
    }
  };

  const handleTestConnection = async (cfg: MaskedExchangeConfig) => {
    const draft = drafts[cfg.exchange];
    setTestingMap((prev) => ({ ...prev, [cfg.exchange]: true }));
    setFeedbackMap((prev) => ({ ...prev, [cfg.exchange]: null }));
    try {
      const res = await fetch(`/api/auto-trading/configs/${cfg.exchange}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: cfg.mode,
          apiKey: draft?.apiKey.trim() || undefined,
          apiSecret: draft?.apiSecret.trim() || undefined,
          passphrase: cfg.requiresPassphrase ? draft?.passphrase.trim() || undefined : undefined,
        }),
      });
      const data = await res.json();
      const status: ConnectionStatus = data.ok ? 'CONNECTED' : 'ERROR';
      const balanceVal =
        typeof data.balanceUsdt === 'number' && Number.isFinite(data.balanceUsdt)
          ? data.balanceUsdt
          : null;

      setConfigs((prev) =>
        prev.map((c) =>
          c.exchange === cfg.exchange
            ? {
                ...c,
                connectionStatus: status,
                lastBalanceUsdt: balanceVal,
                lastError: data.ok ? null : data.error || data.message || 'Connection failed',
                lastTestedAt: new Date().toISOString(),
              }
            : c
        )
      );

      setFeedbackMap((prev) => ({
        ...prev,
        [cfg.exchange]: {
          type: data.ok ? 'success' : 'error',
          message:
            data.message ||
            (data.ok && balanceVal !== null
              ? `Connected • Balance: $${formatUsd(balanceVal)} USDT`
              : data.error || 'Connection test failed.'),
        },
      }));
    } catch (err) {
      setFeedbackMap((prev) => ({
        ...prev,
        [cfg.exchange]: {
          type: 'error',
          message: err instanceof Error ? err.message : 'Unable to reach connection test endpoint.',
        },
      }));
    } finally {
      setTestingMap((prev) => ({ ...prev, [cfg.exchange]: false }));
    }
  };

  return (
    <section className="space-y-5">
      {/* 1. Top Control Bar (Global Safety Header) */}
      <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                Multi-Exchange Auto-Trading Manager
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[10px] font-mono font-bold uppercase tracking-wider">
                Futures Only
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Unified futures adapter • Immediate auto-close at{' '}
              <span className="text-emerald-400 font-mono">+10.0% Net TP</span> /{' '}
              <span className="text-rose-400 font-mono">-5.0% Net SL</span> (no breakeven fallback).
            </p>
          </div>

          {/* Master Kill Switch */}
          <button
            type="button"
            disabled={masterBusy || loading}
            onClick={() => void handleToggleMaster()}
            aria-pressed={masterEnabled}
            className={`px-4 py-2.5 rounded-xl border text-xs font-extrabold tracking-wide flex items-center gap-3 transition-all cursor-pointer shrink-0 disabled:opacity-60 ${
              masterEnabled
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 shadow-[0_0_24px_rgba(16,185,129,0.25)] hover:bg-emerald-500/25'
                : 'bg-rose-500/15 border-rose-500/50 text-rose-300 shadow-[0_0_20px_rgba(244,63,94,0.2)] hover:bg-rose-500/25'
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                masterEnabled
                  ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse'
                  : 'bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.85)]'
              }`}
            />
            {masterBusy ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Power className="w-4 h-4 shrink-0" />
            )}
            <span className="whitespace-nowrap">
              {masterEnabled ? 'ALL AUTO-TRADING ACTIVE' : 'PAUSED'}
            </span>
          </button>
        </div>

        {/* Summary Badges + Deduplication Pill */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-800/80 text-xs font-mono tabular-nums">
          <div className="px-3 py-1.5 rounded-xl bg-[#0D1424] border border-slate-800 text-slate-300 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>Connected:</span>
            <span className="text-white font-bold">{summary.connectedCount}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-[#0D1424] border border-slate-800 text-slate-300 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            <span>Testnet Active:</span>
            <span className="text-amber-300 font-bold">{summary.testnetActiveCount}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-[#0D1424] border border-slate-800 text-slate-300 flex items-center gap-2">
            <span>Total Position Size:</span>
            <span className="text-cyan-300 font-bold">${formatUsd(summary.totalPositionSizeUsdt)}</span>
          </div>
          <div className="sm:ml-auto px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-300 flex items-center gap-1.5 font-sans font-semibold text-[11px]">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Signal Lock Active (No Double Entry)</span>
          </div>
        </div>

        {schemaMissing && bannerWarning && (
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">Supabase migration required to save configs</div>
              <div className="text-amber-200/85 font-mono text-[11px]">{bannerWarning}</div>
            </div>
          </div>
        )}

        {bannerError && (
          <div className="p-3 rounded-xl bg-rose-950/35 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{bannerError}</span>
          </div>
        )}
      </div>

      {/* 2. Exchange Cards Grid (Responsive 1–2 Columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {configs.map((cfg) => {
          const draft = drafts[cfg.exchange] || buildInitialDraft(cfg);
          const isTesting = Boolean(testingMap[cfg.exchange]);
          const isSaving = Boolean(savingMap[cfg.exchange]);
          const isToggling = Boolean(togglingMap[cfg.exchange]);
          const feedback = feedbackMap[cfg.exchange];
          const isConnected = cfg.connectionStatus === 'CONNECTED';
          const isError = cfg.connectionStatus === 'ERROR';

          const statusDotClass = isConnected
            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
            : isError
              ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
              : 'bg-slate-500';
          const statusLabel = isConnected ? 'Connected' : isError ? 'Error' : 'Disconnected';
          const statusTextClass = isConnected
            ? 'text-emerald-400'
            : isError
              ? 'text-rose-400'
              : 'text-slate-400';

          return (
            <div
              key={cfg.exchange}
              className={`bg-[#151A23] border rounded-2xl transition-colors flex flex-col ${
                cfg.isEnabled && cfg.mode === 'LIVE'
                  ? 'border-rose-500/45'
                  : cfg.isEnabled
                    ? 'border-cyan-500/40'
                    : 'border-slate-800'
              }`}
            >
              {/* Card Header */}
              <div className="p-4 flex items-center justify-between gap-3 border-b border-slate-800/80">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#0D1424] border border-slate-700/80 flex items-center justify-center text-xs font-extrabold text-white shrink-0">
                    {cfg.label.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-extrabold text-white truncate">{cfg.label}</h3>
                      <span className="text-[10px] font-mono text-slate-400 uppercase">USDT-M</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono mt-0.5">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
                      <span className={statusTextClass}>{statusLabel}</span>
                      {cfg.lastBalanceUsdt !== null && isConnected && (
                        <span className="text-slate-400 tabular-nums">
                          • ${formatUsd(cfg.lastBalanceUsdt)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Individual ON/OFF Toggle Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={cfg.isEnabled}
                  aria-label={`Toggle ${cfg.label} auto-trading`}
                  disabled={isToggling}
                  onClick={() => void handleToggleExchange(cfg)}
                  className={`relative w-12 h-6 rounded-full border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                    cfg.isEnabled
                      ? 'bg-emerald-500/30 border-emerald-500/60'
                      : 'bg-[#0B111E] border-slate-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4.5 h-4.5 rounded-full transition-transform ${
                      cfg.isEnabled
                        ? 'left-6.5 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                        : 'left-0.5 bg-slate-500'
                    }`}
                  />
                </button>
              </div>

              {/* Environment Segmented Toggle + Quick Metrics + Expand Button */}
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex p-0.5 rounded-lg bg-[#0B111E] border border-slate-800">
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => void handleSelectMode(cfg, 'TESTNET')}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold tracking-wider transition-colors cursor-pointer ${
                      cfg.mode === 'TESTNET'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    TESTNET
                  </button>
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => void handleSelectMode(cfg, 'LIVE')}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-bold tracking-wider transition-colors cursor-pointer ${
                      cfg.mode === 'LIVE'
                        ? 'bg-rose-500/25 text-rose-300 border border-rose-500/50'
                        : 'text-slate-400 hover:text-rose-300 border border-transparent'
                    }`}
                  >
                    LIVE
                  </button>
                </div>

                <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-300">
                  <span>
                    Size: <strong className="text-white">${formatUsd(cfg.positionSizeUsdt)}</strong>
                  </span>
                  <span>
                    Max Lev: <strong className="text-cyan-300">{cfg.maxLeverage}x</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => updateDraft(cfg.exchange, { expanded: !draft.expanded })}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0D1424] hover:bg-[#192338] border border-slate-700/80 text-slate-200 text-[11px] font-sans font-semibold cursor-pointer"
                  >
                    <span>Configure</span>
                    {draft.expanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Saved credential hint strip when collapsed */}
              {!draft.expanded && cfg.hasApiKey && (
                <div className="px-4 pb-3 flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                  <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>API Key saved ({cfg.apiKeyHint || '••••'}) • Secret encrypted server-side</span>
                </div>
              )}

              {/* Collapsible Config Form */}
              {draft.expanded && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-800/70 space-y-3">
                  {/* API Key */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label className="font-semibold text-slate-300">API Key</label>
                      {cfg.hasApiKey && (
                        <span className="font-mono text-emerald-400 text-[10px]">
                          Saved {cfg.apiKeyHint || '••••'}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={draft.showKey ? 'text' : 'password'}
                        value={draft.apiKey}
                        onChange={(e) => updateDraft(cfg.exchange, { apiKey: e.target.value })}
                        placeholder={cfg.hasApiKey ? 'Leave blank to keep saved key' : `Enter ${cfg.label} API Key`}
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#0B111E] border border-slate-700/80 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                      />
                      <button
                        type="button"
                        aria-label={draft.showKey ? 'Hide API Key' : 'Show API Key'}
                        onClick={() => updateDraft(cfg.exchange, { showKey: !draft.showKey })}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {draft.showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* API Secret */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label className="font-semibold text-slate-300">API Secret</label>
                      {cfg.hasApiSecret && (
                        <span className="font-mono text-emerald-400 text-[10px]">Saved (encrypted)</span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={draft.showSecret ? 'text' : 'password'}
                        value={draft.apiSecret}
                        onChange={(e) => updateDraft(cfg.exchange, { apiSecret: e.target.value })}
                        placeholder={cfg.hasApiSecret ? 'Leave blank to keep saved secret' : `Enter ${cfg.label} API Secret`}
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#0B111E] border border-slate-700/80 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                      />
                      <button
                        type="button"
                        aria-label={draft.showSecret ? 'Hide API Secret' : 'Show API Secret'}
                        onClick={() => updateDraft(cfg.exchange, { showSecret: !draft.showSecret })}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {draft.showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Passphrase — shown ONLY for OKX, Bitget, and KuCoin */}
                  {cfg.requiresPassphrase && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label className="font-semibold text-slate-300">Passphrase</label>
                        {cfg.hasPassphrase && (
                          <span className="font-mono text-emerald-400 text-[10px]">Saved (encrypted)</span>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={draft.showPassphrase ? 'text' : 'password'}
                          value={draft.passphrase}
                          onChange={(e) => updateDraft(cfg.exchange, { passphrase: e.target.value })}
                          placeholder={cfg.hasPassphrase ? 'Leave blank to keep saved passphrase' : `Enter ${cfg.label} API Passphrase`}
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#0B111E] border border-slate-700/80 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                        />
                        <button
                          type="button"
                          aria-label={draft.showPassphrase ? 'Hide Passphrase' : 'Show Passphrase'}
                          onClick={() => updateDraft(cfg.exchange, { showPassphrase: !draft.showPassphrase })}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {draft.showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Position Size & Max Leverage */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-300 block">
                        Position Size (USDT)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={1000000}
                        step="1"
                        value={draft.positionSizeUsdt}
                        onChange={(e) => updateDraft(cfg.exchange, { positionSizeUsdt: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#0B111E] border border-slate-700/80 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label className="font-semibold text-slate-300">Max Leverage</label>
                        <span className="font-mono font-bold tabular-nums text-cyan-300">
                          {draft.maxLeverage}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        step={1}
                        value={draft.maxLeverage}
                        onChange={(e) =>
                          updateDraft(cfg.exchange, { maxLeverage: Number(e.target.value) })
                        }
                        className="w-full accent-cyan-500 mt-2 cursor-pointer"
                      />
                      <div className="flex justify-between text-[10px] font-mono text-slate-500">
                        <span>1x</span>
                        <span>5x</span>
                        <span>10x</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Live Feedback Message */}
              {feedback && (
                <div
                  className={`mx-4 mb-3 p-2.5 rounded-xl text-[11px] font-mono flex items-start gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-emerald-950/35 border border-emerald-500/35 text-emerald-300'
                      : 'bg-rose-950/35 border border-rose-500/35 text-rose-300'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <span className="break-words">{feedback.message}</span>
                </div>
              )}

              {/* Action Footer */}
              <div className="mt-auto px-4 py-3 border-t border-slate-800/80 flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  disabled={isTesting}
                  onClick={() => void handleTestConnection(cfg)}
                  className="px-3.5 py-2 rounded-xl bg-[#0D1424] hover:bg-[#192338] border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isTesting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                  )}
                  <span>Test Connection</span>
                </button>

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSaveConfig(cfg)}
                  className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Config</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Red Confirmation Modal before Switching to LIVE */}
      {pendingLiveSwitch && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-live-title"
        >
          <div className="w-full max-w-md bg-[#151A23] border border-rose-500/60 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/45 flex items-center justify-center text-rose-400 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="confirm-live-title" className="text-base font-extrabold text-white">
                    Switch {pendingLiveSwitch.label} to LIVE?
                  </h3>
                  <p className="text-[11px] font-mono text-rose-300 uppercase tracking-wider">
                    Real Futures Capital Warning
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setPendingLiveSwitch(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Switching <strong>{pendingLiveSwitch.label}</strong> from <span className="text-amber-300 font-mono">TESTNET</span> to{' '}
              <span className="text-rose-400 font-mono">LIVE</span> enables real USDT-margined futures orders when the Master Kill Switch is ON. Verify your API key has <strong>Futures Trading</strong> enabled and <strong>Withdrawals disabled</strong>.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingLiveSwitch(null)}
                className="px-4 py-2 rounded-xl bg-[#0D1424] hover:bg-[#1A2438] border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Stay on Testnet
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmLiveSwitch()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-extrabold text-white cursor-pointer shadow-lg shadow-rose-900/40"
              >
                Confirm LIVE Mode
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
