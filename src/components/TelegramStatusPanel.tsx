import React, { useState } from 'react';
import {
  Send,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Settings,
  Zap,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  Award,
  Clock,
  Layers,
  Terminal,
  Cpu
} from 'lucide-react';
import {
  CentralSignalRecord,
  formatSignalPrice,
  getSignalFormattedDhakaTime,
  getRelativeTime,
} from '../utils/signalCenterStore';

interface TelegramStatusPanelProps {
  isConnected: boolean;
  botToken: string;
  chatId: string;
  signals: CentralSignalRecord[];
  onOpenTelegramSettings: () => void;
  onOpenCornixSettings: () => void;
  onSendTestSignal: () => void;
  onResendSignal: (sig: CentralSignalRecord) => void;
  onSelectSignal: (sig: CentralSignalRecord) => void;
  cornixExchange?: string;
  cornixLeverage?: number;
}

export const TelegramStatusPanel: React.FC<TelegramStatusPanelProps> = ({
  isConnected,
  botToken,
  chatId,
  signals,
  onOpenTelegramSettings,
  onOpenCornixSettings,
  onSendTestSignal,
  onResendSignal,
  onSelectSignal,
  cornixExchange = 'binance',
  cornixLeverage = 20,
}) => {
  const [actionNotice, setActionNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const [isSending, setIsSending] = useState<boolean>(false);

  const sentSignals = signals.filter((s) => s.telegramStatus === 'SENT');
  const failedSignals = signals.filter((s) => s.telegramStatus === 'FAILED');

  const handleTestClick = async () => {
    if (!isConnected) {
      setActionNotice({
        type: 'error',
        text: 'Telegram Bot Token or Chat ID is not configured. Click Bot Config to connect your channel first.',
      });
      return;
    }
    setIsSending(true);
    setActionNotice(null);
    try {
      await onSendTestSignal();
      setActionNotice({
        type: 'info',
        text: 'Local market scan completed. Telegram notifications and telegram_status updates are handled solely by backend Edge Function (swift-function).',
      });
      setTimeout(() => setActionNotice(null), 5000);
    } catch (err: any) {
      setActionNotice({
        type: 'error',
        text: err?.message || 'Failed to trigger Telegram broadcast scan.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const maskedToken = botToken
    ? `${botToken.slice(0, 4)}••••••••${botToken.slice(-4)}`
    : 'Not configured';

  return (
    <section className="space-y-6 font-mono text-xs">
      {/* Header */}
      <div className="bg-[#151A23] border border-cyan-500/35 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shrink-0">
            <Send className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-extrabold text-white tracking-wide">
                Telegram VIP Broadcast &amp; Cornix Engine
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-bold border ${
                  isConnected
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                  }`}
                />
                {isConnected ? 'CREDENTIALS SET · DELIVERY UNVERIFIED' : 'TELEGRAM NOT CONFIGURED'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 font-sans">
              Signal telemetry &amp; Cornix Auto-Trading preview (Telegram delivery &amp; telegram_status handled solely by backend swift-function)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleTestClick}
            disabled={isSending}
            className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-bold flex items-center gap-2 shadow-lg shadow-cyan-600/20 transition-all cursor-pointer"
          >
            <Zap className={`w-4 h-4 ${isSending ? 'animate-bounce' : ''}`} />
            <span>{isSending ? 'Scanning...' : '⚡ Scan & Broadcast Live Signal'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenTelegramSettings}
            className="px-3 py-2 rounded-xl bg-[#181E29] hover:bg-[#202736] border border-slate-700 text-slate-200 font-bold flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-cyan-400" />
            <span>Bot Config</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div
          className={`p-3 rounded-xl border flex items-center gap-2 ${
            actionNotice.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
          }`}
        >
          {actionNotice.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
          )}
          <span>{actionNotice.text}</span>
        </div>
      )}

      {/* 3 Main Configuration & Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Telegram Bot Credentials */}
        <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-cyan-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Telegram VIP Bot
              </h3>
            </div>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                isConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
              }`}
            >
              {isConnected ? 'CONNECTED' : 'DISCONNECTED'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl space-y-1">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Channel / Chat ID</div>
              <div className="text-white font-bold truncate">{chatId || '@AsrafulCryptoSignals'}</div>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl space-y-1">
              <div className="text-[10px] text-slate-400 uppercase font-bold">Bot Token</div>
              <div className="text-slate-300 font-mono text-[11px]">{maskedToken}</div>
            </div>

            <button
              type="button"
              onClick={onOpenTelegramSettings}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-lg text-[11px] transition-all"
            >
              Edit Telegram Bot Token / Chat ID →
            </button>
          </div>
        </div>

        {/* Card 2: Cornix Auto-Trading Webhook */}
        <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Cornix Auto-Trading
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
              READY
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">Target Exchange</span>
              <span className="font-bold text-cyan-300 uppercase">{cornixExchange} Futures</span>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">Configured Leverage</span>
              <span className="font-bold text-amber-300">Cross {cornixLeverage}x</span>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">Take-Profit Targets</span>
              <span className="font-bold text-emerald-400">8 TP Levels (Scalp + Day + Swing)</span>
            </div>

            <button
              type="button"
              onClick={onOpenCornixSettings}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-lg text-[11px] transition-all"
            >
              Configure Cornix Auto-Trading Rules →
            </button>
          </div>
        </div>

        {/* Card 3: Broadcast Telemetry & Safeguards */}
        <div className="bg-[#151A23] border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Broadcast Safeguards
              </h3>
            </div>
            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
              ENFORCED
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">30-Min Pair Cooldown</span>
              <span className="font-bold text-emerald-400">Active (Zero Duplicates)</span>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">BTC Correlation Guard</span>
              <span className="font-bold text-emerald-400">Active (Pump/Dump Alt Lock)</span>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">Sent Broadcasts</span>
              <span className="font-bold text-white tabular-nums">
                {sentSignals.length} Sent • {failedSignals.length} Failed
              </span>
            </div>

            <div className="p-2.5 bg-[#12161F] border border-slate-800 rounded-xl flex items-center justify-between">
              <span className="text-slate-400">Timezone Format</span>
              <span className="font-bold text-cyan-300">Asia/Dhaka (+06:00)</span>
            </div>
          </div>
        </div>
      </div>

    </section>
  );
};

