import React, { useState, useEffect, useCallback } from 'react';
import {
  Send,
  Cloud,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Eye,
  EyeOff,
  Terminal,
  ShieldCheck,
  Clock,
  Smartphone,
  BellRing,
  KeyRound,
  LogIn,
  LogOut,
  Activity,
  RefreshCw,
} from 'lucide-react';
import { TelegramTestResult } from '../utils/telegramLiveTest';
import { DEFAULT_FIREBASE_VAPID_KEY } from '../services/pushNotificationService';
import {
  DEFAULT_LEVERAGE,
  ROUND_TRIP_FEE_RATE,
  calculateTradeMetrics,
  getDefaultLeverage,
  getRoundTripFeeRate,
  setDefaultLeverage,
  setRoundTripFeeRate,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';

export interface CloudAutomationSettingsCardProps {
  botToken: string;
  chatId: string;
  onChangeBotToken: (val: string) => void;
  onChangeChatId: (val: string) => void;
  onSendTestAlert: () => Promise<void>;
  onSaveCredentials?: () => void;
  testStatus?: string | null;
  testReport?: TelegramTestResult | null;
  pushEnabled?: boolean;
  pushLoading?: boolean;
  pushStatusMessage?: string | null;
  pushNeedsVapidKey?: boolean;
  pushTokenPreview?: string;
  vapidKey?: string;
  onChangeVapidKey?: (val: string) => void;
  onTogglePushNotifications?: () => Promise<void> | void;
  firebaseUserEmail?: string | null;
  onSignInGoogle?: () => Promise<void> | void;
  onSignOutGoogle?: () => Promise<void> | void;
}

export const CloudAutomationSettingsCard: React.FC<CloudAutomationSettingsCardProps> = ({
  botToken,
  chatId,
  onChangeBotToken,
  onChangeChatId,
  onSendTestAlert,
  onSaveCredentials,
  testStatus,
  testReport,
  pushEnabled = false,
  pushLoading = false,
  pushStatusMessage,
  pushNeedsVapidKey = false,
  pushTokenPreview,
  vapidKey = '',
  onChangeVapidKey,
  onTogglePushNotifications,
  firebaseUserEmail,
  onSignInGoogle,
  onSignOutGoogle,
}) => {
  const [showToken, setShowToken] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [serverBotStats, setServerBotStats] = useState<{
    scannerStatus: string;
    exchangeConnectivity: string;
    scansCompleted: number;
    pairsAnalyzed: number;
    activeSignalsCount: number;
    tpHits: number;
    slHits: number;
    lastSuccessfulScan: number;
    isScanning: boolean;
    wsConnected: boolean;
    wsSymbolsTracked: number;
    lastWsTickAt: number;
    postMortemsCount: number;
    uptimeSec: number;
    telegramConfigured: boolean;
  } | null>(null);
  const [isTriggeringServerScan, setIsTriggeringServerScan] = useState(false);
  const [serverScanNotice, setServerScanNotice] = useState<string | null>(null);
  const [feePctInput, setFeePctInput] = useState<string>(() => (getRoundTripFeeRate() * 100).toFixed(2));
  const [defaultLevInput, setDefaultLevInput] = useState<number>(() => getDefaultLeverage());
  const [tradeRuleSavedMsg, setTradeRuleSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    return subscribeTradeSettingsChange(() => {
      setFeePctInput((getRoundTripFeeRate() * 100).toFixed(2));
      setDefaultLevInput(getDefaultLeverage());
    });
  }, []);

  const previewMetrics = calculateTradeMetrics({
    entryPrice: 100,
    currentPrice: 100,
    direction: 'LONG',
    leverage: defaultLevInput,
    feeRate: Math.max(0, (Number(feePctInput) || 0) / 100),
  });

  const handleSaveTradeRules = () => {
    const parsedFeePct = Number(feePctInput);
    const savedRate = setRoundTripFeeRate(Number.isFinite(parsedFeePct) ? parsedFeePct / 100 : ROUND_TRIP_FEE_RATE);
    const savedLev = setDefaultLeverage(defaultLevInput);
    setFeePctInput((savedRate * 100).toFixed(2));
    setDefaultLevInput(savedLev);
    setTradeRuleSavedMsg(
      `Saved: ${(savedRate * 100).toFixed(2)}% round-trip fee (${(savedRate * savedLev * 100).toFixed(2)}% on margin) & ${savedLev}x default leverage.`
    );
    window.setTimeout(() => setTradeRuleSavedMsg(null), 3500);
  };

  const handleResetTradeRules = () => {
    setRoundTripFeeRate(ROUND_TRIP_FEE_RATE);
    setDefaultLeverage(DEFAULT_LEVERAGE);
    setFeePctInput((ROUND_TRIP_FEE_RATE * 100).toFixed(2));
    setDefaultLevInput(DEFAULT_LEVERAGE);
    setTradeRuleSavedMsg('Reset to default 0.12% fee & 10x leverage.');
    window.setTimeout(() => setTradeRuleSavedMsg(null), 3000);
  };

  const loadServerBotStatus = useCallback(async () => {
    try {
      const [statusRes, hbRes] = await Promise.allSettled([
        fetch('/api/scanner/status', { cache: 'no-store' }),
        fetch('/api/worker/heartbeat', { cache: 'no-store' }),
      ]);
      const data =
        statusRes.status === 'fulfilled' && statusRes.value.ok
          ? await statusRes.value.json().catch(() => null)
          : null;
      const hb =
        hbRes.status === 'fulfilled' && hbRes.value.ok
          ? await hbRes.value.json().catch(() => null)
          : null;

      if (data && typeof data.scansCompleted === 'number') {
        setServerBotStats({
          scannerStatus: String(data.scannerStatus || 'ACTIVE (24/7 SERVER BOT)'),
          exchangeConnectivity: String(data.exchangeConnectivity || 'BINANCE FUTURES & BYBIT V5'),
          scansCompleted: Number(data.scansCompleted) || 0,
          pairsAnalyzed: Number(data.pairsAnalyzed) || 0,
          activeSignalsCount: Number(data.activeSignalsCount) || 0,
          tpHits: Number(data.tpHits) || 0,
          slHits: Number(data.slHits) || 0,
          lastSuccessfulScan: Number(hb?.lastScanAt ?? data.lastSuccessfulScan) || 0,
          isScanning: Boolean(hb?.isScanning ?? data.isScanning),
          wsConnected: Boolean(hb?.wsConnected ?? data.wsConnected),
          wsSymbolsTracked: Number(hb?.wsSymbolsTracked ?? data.wsSymbolsTracked) || 0,
          lastWsTickAt: Number(hb?.lastWsTickAt ?? data.lastWsTickAt) || 0,
          postMortemsCount: Number(hb?.postMortemsCount ?? data.postMortemsCount) || 0,
          uptimeSec: Number(hb?.uptimeSec ?? data.uptime) || 0,
          telegramConfigured: Boolean(hb?.telegramConfigured ?? data.telegramConfigured),
        });
      }
    } catch {
      // Offline APK or unreachable backend
    }
  }, []);

  useEffect(() => {
    void loadServerBotStatus();
    const timer = window.setInterval(() => {
      void loadServerBotStatus();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadServerBotStatus]);

  const handleTriggerServerScan = async () => {
    setIsTriggeringServerScan(true);
    setServerScanNotice(null);
    try {
      const res = await fetch('/api/scanner/trigger-scan', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setServerScanNotice(data.message || '24/7 server market scan completed.');
        await loadServerBotStatus();
      } else {
        setServerScanNotice(data?.error || 'Server scan could not complete.');
      }
    } catch {
      setServerScanNotice('Server scan unavailable while offline.');
    } finally {
      setIsTriggeringServerScan(false);
    }
  };

  const handleTestClick = async () => {
    setIsTesting(true);
    try {
      await onSendTestAlert();
    } finally {
      setIsTesting(false);
    }
  };

  const handleCopyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCmd(key);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const gitPushCommands = `git add .\ngit commit -m "Enable 24/7 Dual-Channel Push & Telegram Scanner"\ngit push origin main`;

  return (
    <div className="bg-[#151A23] border border-cyan-500/35 rounded-2xl p-5 sm:p-6 shadow-xl space-y-5 font-mono text-xs">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 to-emerald-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shrink-0">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-white tracking-wide">
              24/7 Mobile Push, Telegram &amp; Cloud Automation
            </h3>
            <p className="text-[11px] text-slate-400 font-sans">
              Dual-channel alerts via Supabase Edge Function &amp; 24/7 server worker: saves signals to Supabase Postgres, sends Telegram HTML alerts, and pushes optional FCM notifications even when the browser is closed.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-bold self-start sm:self-auto">
          <Clock className="w-3 h-3" />
          60s Server + 15m Cron
        </span>
      </div>

      {/* Editable Fee-Adjusted Futures Trade Rules */}
      <div className="bg-[#111621] border border-emerald-500/35 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-extrabold text-white uppercase tracking-wider">
              Futures Fee &amp; Leverage Rules (Synced Across All Tabs)
            </h4>
            <p className="text-[11px] text-slate-400 font-sans">
              Applies to Home, Signals, Scanner, Auto Trading, Portfolio, and Analytics immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetTradeRules}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10px] font-bold self-start sm:self-auto cursor-pointer"
          >
            Reset (0.12% / 10x)
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] text-slate-300 block mb-1 font-semibold">
              Round-Trip Fee + Slippage % (Default 0.12%)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="2"
              value={feePctInput}
              onChange={(e) => setFeePctInput(e.target.value)}
              className="w-full bg-[#0B1019] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-300 block mb-1 font-semibold">
              Default Leverage (1x–50x · Default 10x)
            </label>
            <input
              type="number"
              min="1"
              max="50"
              step="1"
              value={defaultLevInput}
              onChange={(e) => setDefaultLevInput(Math.min(50, Math.max(1, Math.round(Number(e.target.value) || 10))))}
              className="w-full bg-[#0B1019] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[10.5px] bg-[#0B1019] border border-slate-800 rounded-lg p-2.5">
          <div>
            <span className="text-slate-400 block">Margin Fee Impact</span>
            <span className="text-amber-300 font-bold">{previewMetrics.feeOnMarginPct.toFixed(2)}%</span>
          </div>
          <div>
            <span className="text-slate-400 block">LONG TP (+10% Net)</span>
            <span className="text-emerald-400 font-bold">+{((previewMetrics.tpPrice - 100) / 100 * 100).toFixed(2)}% spot</span>
          </div>
          <div>
            <span className="text-slate-400 block">LONG SL (-5% Net)</span>
            <span className="text-rose-400 font-bold">{((previewMetrics.slPrice - 100) / 100 * 100).toFixed(2)}% spot</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleSaveTradeRules}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer"
          >
            Save Trade Fee &amp; Leverage Rules
          </button>
          {tradeRuleSavedMsg && (
            <span className="text-[11px] text-emerald-300 font-sans">{tradeRuleSavedMsg}</span>
          )}
        </div>
      </div>

      {/* Live 24/7 Server-Side Autonomous Scanner Bot */}
      <div className="bg-[#111621] border border-cyan-500/30 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span className="text-xs font-bold text-white uppercase tracking-wider">
                24/7 Server-Side Autonomous Crypto Bot
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold border bg-emerald-500/15 text-emerald-300 border-emerald-500/35">
                {serverBotStats ? 'RUNNING 24/7' : 'CONNECTING'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-sans">
              Continuously analyzes verified crypto USDT perpetuals every 60 seconds on the server and automatically syncs discovered setups and TP1/SL outcomes.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTriggerServerScan}
            disabled={isTriggeringServerScan}
            className="px-3.5 py-2 rounded-xl bg-cyan-600/25 hover:bg-cyan-600/35 border border-cyan-400/50 text-cyan-200 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 self-start sm:self-auto shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTriggeringServerScan ? 'animate-spin' : ''}`} />
            <span>{isTriggeringServerScan ? 'Scanning Market...' : 'Run 24/7 Scan Now'}</span>
          </button>
        </div>

        {serverBotStats && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px]">
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Scans Completed</div>
                <div className="text-white font-bold text-xs">{serverBotStats.scansCompleted}</div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Pairs Analyzed</div>
                <div className="text-cyan-300 font-bold text-xs">{serverBotStats.pairsAnalyzed} Crypto USDT</div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Active Server Signals</div>
                <div className="text-emerald-300 font-bold text-xs">{serverBotStats.activeSignalsCount}</div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">TP1 / SL Tracked</div>
                <div className="text-white font-bold text-xs">
                  <span className="text-emerald-400">{serverBotStats.tpHits} TP</span> /{' '}
                  <span className="text-rose-400">{serverBotStats.slHits} SL</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px]">
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Binance Futures WS</div>
                <div className={`font-bold text-xs ${serverBotStats.wsConnected ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {serverBotStats.wsConnected
                    ? `LIVE (${serverBotStats.wsSymbolsTracked} pairs)`
                    : 'Reconnecting...'}
                </div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Last Scan</div>
                <div className="text-white font-bold text-xs">
                  {serverBotStats.lastSuccessfulScan > 0
                    ? `${Math.max(0, Math.round((Date.now() - serverBotStats.lastSuccessfulScan) / 1000))}s ago`
                    : 'Running...'}
                </div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Server Post-Mortems</div>
                <div className="text-cyan-300 font-bold text-xs">{serverBotStats.postMortemsCount} Audited</div>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-slate-400">Worker Uptime</div>
                <div className="text-slate-200 font-bold text-xs">
                  {serverBotStats.uptimeSec >= 3600
                    ? `${(serverBotStats.uptimeSec / 3600).toFixed(1)}h`
                    : `${Math.max(1, Math.round(serverBotStats.uptimeSec / 60))}m`}
                  {serverBotStats.telegramConfigured ? ' · TG Ready' : ''}
                </div>
              </div>
            </div>
          </div>
        )}

        {serverScanNotice && (
          <div className="p-2.5 rounded-xl border bg-cyan-500/10 border-cyan-500/35 text-cyan-200 text-[11px] font-sans">
            {serverScanNotice}
          </div>
        )}
      </div>

      {/* Mobile Push Notifications (FCM + Service Worker + Supabase device_tokens) */}
      <div className="bg-[#111621] border border-emerald-500/30 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-white uppercase tracking-wider">
                24/7 Mobile Push Notifications (FCM)
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                  pushEnabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {pushEnabled ? 'ACTIVE IN SUPABASE' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-sans">
              Registers this device&apos;s FCM token into Supabase (<code className="text-cyan-300">device_tokens</code>) and listens in background via <code className="text-cyan-300">/firebase-messaging-sw.js</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {firebaseUserEmail ? (
              <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0B1019] border border-slate-700 text-[10px] text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="truncate max-w-[150px]">{firebaseUserEmail}</span>
                {onSignOutGoogle && (
                  <button
                    type="button"
                    onClick={() => onSignOutGoogle()}
                    className="text-slate-400 hover:text-white cursor-pointer"
                    title="Sign out Google Sync"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              onSignInGoogle && (
                <button
                  type="button"
                  onClick={() => onSignInGoogle()}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Sign in with Google</span>
                </button>
              )
            )}

            {onTogglePushNotifications && (
              <button
                type="button"
                disabled={pushLoading}
                onClick={() => onTogglePushNotifications()}
                className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${
                  pushEnabled
                    ? 'bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/50 text-emerald-200'
                    : 'bg-gradient-to-r from-emerald-600 to-cyan-600 hover:brightness-110 text-white shadow-lg shadow-emerald-600/20'
                }`}
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>
                  {pushLoading
                    ? 'Configuring Push...'
                    : pushEnabled
                    ? '24/7 Mobile Push Enabled (Click to Pause)'
                    : 'Enable 24/7 Mobile Push Notifications'}
                </span>
              </button>
            )}
          </div>
        </div>

        {onChangeVapidKey && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-[11px] text-slate-300 font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                <span>Firebase Web Push VAPID Public Key (Default Pre-Configured)</span>
              </label>
              {vapidKey.trim() !== DEFAULT_FIREBASE_VAPID_KEY && (
                <button
                  type="button"
                  onClick={() => onChangeVapidKey(DEFAULT_FIREBASE_VAPID_KEY)}
                  className="text-[10px] text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer"
                >
                  Reset Default
                </button>
              )}
            </div>
            <input
              type="text"
              placeholder={DEFAULT_FIREBASE_VAPID_KEY}
              value={vapidKey}
              onChange={(e) => onChangeVapidKey(e.target.value)}
              className="w-full bg-[#0B1019] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500 text-[11px]"
            />
          </div>
        )}

        {pushTokenPreview && pushEnabled && (
          <div className="text-[10.5px] text-slate-400 font-mono bg-[#0B1019] border border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
            <span className="truncate">
              Saved FCM Token: <span className="text-emerald-300">{pushTokenPreview.slice(0, 28)}...{pushTokenPreview.slice(-10)}</span>
            </span>
            <button
              type="button"
              onClick={() => handleCopyText(pushTokenPreview, 'fcm')}
              className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
            >
              {copiedCmd === 'fcm' ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}

        {pushStatusMessage && (
          <div
            className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
              pushStatusMessage.toLowerCase().includes('fail') ||
              pushStatusMessage.toLowerCase().includes('error') ||
              pushStatusMessage.toLowerCase().includes('blocked') ||
              pushStatusMessage.toLowerCase().includes('required')
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
            }`}
          >
            {pushStatusMessage.toLowerCase().includes('enabled') ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            )}
            <span className="font-sans">{pushStatusMessage}</span>
          </div>
        )}
      </div>

      {/* Telegram Bot Token & Chat ID Tester */}
      <div className="bg-[#111621] border border-slate-800 rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-emerald-400" />
            Telegram Alert Credentials &amp; Live Tester
          </span>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
              botToken.trim() && chatId.trim()
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
            }`}
          >
            {botToken.trim() && chatId.trim() ? 'READY' : 'ENTER CREDENTIALS'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] text-slate-300 block mb-1 font-semibold">
              TELEGRAM_BOT_TOKEN
            </label>
            <div className="relative">
              <input
                type={showToken ? 'text' : 'password'}
                placeholder="123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ"
                value={botToken}
                onChange={(e) => onChangeBotToken(e.target.value)}
                className="w-full bg-[#0B1019] border border-slate-700 rounded-lg px-3 py-2 text-white pr-9 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Toggle Bot Token visibility"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] text-slate-300 block mb-1 font-semibold">
              TELEGRAM_CHAT_ID
            </label>
            <input
              type="text"
              placeholder="-100123456789 or @your_channel"
              value={chatId}
              onChange={(e) => onChangeChatId(e.target.value)}
              className="w-full bg-[#0B1019] border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleTestClick}
            disabled={isTesting}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-600 hover:brightness-110 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-cyan-600/20 transition-all cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isTesting ? 'Sending Test Alert...' : 'Send Test Alert'}</span>
          </button>

          {onSaveCredentials && (
            <button
              type="button"
              onClick={onSaveCredentials}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs transition-all cursor-pointer"
            >
              Save Bot Settings
            </button>
          )}
        </div>

        {testStatus && (
          <div
            className={`p-3 rounded-xl border text-[11px] space-y-1.5 ${
              testStatus.startsWith('Error:') || testStatus.includes('FAILED')
                ? 'bg-rose-500/15 border-rose-500/45 text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2">
              {testStatus.startsWith('Error:') || testStatus.includes('FAILED') ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <span>{testStatus}</span>
            </div>

            {testReport && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-[10px]">
                <div>
                  Token:{' '}
                  <strong className={testReport.tokenVerified ? 'text-emerald-400' : 'text-rose-400'}>
                    {testReport.tokenVerified ? 'PASS' : 'FAIL'}
                  </strong>
                </div>
                <div>
                  Chat ID:{' '}
                  <strong className={testReport.chatIdVerified ? 'text-emerald-400' : 'text-rose-400'}>
                    {testReport.chatIdVerified ? 'PASS' : 'FAIL'}
                  </strong>
                </div>
                <div>
                  Admin Post:{' '}
                  <strong className={testReport.permissionsVerified ? 'text-emerald-400' : 'text-rose-400'}>
                    {testReport.permissionsVerified ? 'PASS' : 'FAIL'}
                  </strong>
                </div>
                <div>
                  Status:{' '}
                  <strong className={testReport.deliveryStatus === 'SUCCESS' ? 'text-emerald-400' : 'text-rose-400'}>
                    {testReport.deliveryStatus}
                  </strong>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step-by-Step GitHub Actions Cloud Setup Instructions */}
      <div className="bg-[#111621] border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5" />
            Step-by-Step GitHub Cloud Automation Guide
          </span>
          <span className="text-[10px] text-slate-400 font-sans">Runs free 24/7 even when browser is closed</span>
        </div>

        <ol className="space-y-2.5 text-[11px] font-sans text-slate-300 list-decimal list-inside">
          <li>
            <strong className="text-white">Push the repository to GitHub:</strong> Ensure{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300 font-mono">scanner.js</code>,{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300 font-mono">scanner/package.json</code>, and{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300 font-mono">.github/workflows/scanner.yml</code> are pushed to your GitHub repo.
            <div className="mt-1.5 relative bg-[#0B1019] border border-slate-800 rounded-lg p-2.5 font-mono text-[10.5px] text-emerald-300 whitespace-pre">
              {gitPushCommands}
              <button
                type="button"
                onClick={() => handleCopyText(gitPushCommands, 'git')}
                className="absolute right-2 top-2 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] flex items-center gap-1 cursor-pointer"
              >
                {copiedCmd === 'git' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedCmd === 'git' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </li>

          <li>
            <strong className="text-white">Add GitHub Repository Secrets:</strong> In GitHub open{' '}
            <span className="text-cyan-300 font-semibold">Settings → Secrets and variables → Actions → New repository secret</span> and add:
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[10.5px]">
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-2.5 py-2 flex items-center justify-between">
                <span className="text-amber-300 font-bold truncate">FIREBASE_SERVICE_ACCOUNT</span>
                <button
                  type="button"
                  onClick={() => handleCopyText('FIREBASE_SERVICE_ACCOUNT', 'fsa')}
                  className="text-slate-400 hover:text-white text-[10px] cursor-pointer ml-1"
                >
                  {copiedCmd === 'fsa' ? '✓' : 'Copy'}
                </button>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-2.5 py-2 flex items-center justify-between">
                <span className="text-amber-300 font-bold truncate">TELEGRAM_BOT_TOKEN</span>
                <button
                  type="button"
                  onClick={() => handleCopyText('TELEGRAM_BOT_TOKEN', 'tok')}
                  className="text-slate-400 hover:text-white text-[10px] cursor-pointer ml-1"
                >
                  {copiedCmd === 'tok' ? '✓' : 'Copy'}
                </button>
              </div>
              <div className="bg-[#0B1019] border border-slate-800 rounded-lg px-2.5 py-2 flex items-center justify-between">
                <span className="text-amber-300 font-bold truncate">TELEGRAM_CHAT_ID</span>
                <button
                  type="button"
                  onClick={() => handleCopyText('TELEGRAM_CHAT_ID', 'cid')}
                  className="text-slate-400 hover:text-white text-[10px] cursor-pointer ml-1"
                >
                  {copiedCmd === 'cid' ? '✓' : 'Copy'}
                </button>
              </div>
            </div>
            <p className="mt-1.5 text-[10.5px] text-slate-400">
              Note: The built-in Express server worker (<code className="text-cyan-300 font-mono">serverScannerWorker</code>) and Supabase Edge Function (<code className="text-cyan-300 font-mono">asraful_crypto_scanner</code>) write directly to Supabase Postgres using <code className="text-amber-300 font-mono">SUPABASE_URL</code> and <code className="text-amber-300 font-mono">SUPABASE_SERVICE_ROLE_KEY</code>, alongside <code className="text-amber-300 font-mono">TELEGRAM_BOT_TOKEN</code> and <code className="text-amber-300 font-mono">TELEGRAM_CHAT_ID</code>.
            </p>
          </li>

          <li>
            <strong className="text-white">Verify &amp; Trigger Workflow:</strong> Open the{' '}
            <span className="text-cyan-300 font-semibold">Actions</span> tab in your GitHub repository, click{' '}
            <span className="text-white font-semibold">24/7 Crypto Signal Cloud Scanner</span>, and click{' '}
            <span className="text-emerald-400 font-semibold">Run workflow</span> to test immediately. Every triggered setup saves to Supabase, sends a Telegram HTML alert, and can dispatch optional mobile push notifications.
          </li>
        </ol>

        <div className="pt-2 border-t border-slate-800/80 flex items-center gap-2 text-[10.5px] text-slate-400 font-sans">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            Cloud alerts include Entry, Auto-Leverage (3x–20x from 1.4x ATR SL), TP1 (+10% ROI), Structural SL, and exact Bangladesh Time (BST / UTC+6).
          </span>
        </div>
      </div>
    </div>
  );
};
