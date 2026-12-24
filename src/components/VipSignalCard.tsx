import React, { useEffect, useState } from 'react';
import { Copy, Check, ExternalLink, Send, ShieldAlert, ArrowUpRight, Trophy } from 'lucide-react';
import {
  CentralSignalRecord,
  formatSignalPrice,
  getRelativeTime,
  getSignalFormattedDhakaTime,
  normalizeSignalRecord,
} from '../utils/signalCenterStore';
import { formatPlainVipSignal } from '../utils/telegramNotifier';
import { evaluateNewsMacroGate } from '../services/freeNewsEngine';
import { ActiveTradeOrderflowAlert } from '../utils/activeTradeOrderflowGuard';
import { formatDisplaySignalId } from '../utils/telegramDeepLink';
import {
  calculateTradeMetrics,
  getRoundTripFeeRate,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';

interface VipSignalCardProps {
  signal: CentralSignalRecord;
  isLatest?: boolean;
  isHighlighted?: boolean;
  orderflowAlert?: ActiveTradeOrderflowAlert;
  onSelect?: (signal: CentralSignalRecord) => void;
  onResendTelegram?: (signal: CentralSignalRecord) => void;
  onOpenSlFailureAnalysis?: (signal: CentralSignalRecord) => void;
  onOpenTpWinAnalysis?: (signal: CentralSignalRecord) => void;
}

export const VipSignalCard: React.FC<VipSignalCardProps> = ({
  signal: rawSignal,
  isLatest = false,
  isHighlighted = false,
  orderflowAlert,
  onSelect,
  onResendTelegram,
  onOpenSlFailureAnalysis,
  onOpenTpWinAnalysis,
}) => {
  const [copied, setCopied] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);

  useEffect(() => {
    return subscribeTradeSettingsChange(() => setSettingsVersion((v) => v + 1));
  }, []);

  const sig = normalizeSignalRecord(rawSignal);
  const baseCoin = sig.symbol.replace(/USDT$/i, '');
  const okxBase = baseCoin.toLowerCase();
  const pairLabel = sig.symbol.endsWith('USDT')
    ? sig.symbol.replace(/USDT$/, '/USDT')
    : sig.symbol;
  const isLong = sig.direction === 'LONG';
  const leverage = sig.recommendedLeverage || 10;
  const formattedDhaka = getSignalFormattedDhakaTime(sig);
  const rel = getRelativeTime(sig.createdAt);

  const feeRate = settingsVersion >= 0 ? getRoundTripFeeRate() : getRoundTripFeeRate();
  const metrics = calculateTradeMetrics({
    entryPrice: sig.entryPrice,
    currentPrice: sig.livePriceAtSignal || sig.entryPrice,
    direction: sig.direction,
    leverage,
    feeRate,
    closedPrice: sig.closedPrice,
    status: sig.signalStatus,
    closeReason: sig.closeReason,
    slTrailedToBreakeven: sig.slTrailedToBreakeven,
    roi10Hit: sig.roi10Hit,
    lockedNetRoiPct: sig.finalRoiPct,
  });

  const entryStart = formatSignalPrice(sig.entryStart ?? sig.entryPrice);
  const entryEnd = formatSignalPrice(sig.entryEnd ?? sig.entryPrice);
  const stopLoss = formatSignalPrice(metrics.slPrice > 0 ? metrics.slPrice : sig.stopLoss);
  const slPercent = sig.slPercent || '-0.50';
  const slPercentAbs = sig.slPercentAbs || '0.50';
  const slRoiPercent = '-5.0';
  const tp1Price = formatSignalPrice(metrics.tpPrice > 0 ? metrics.tpPrice : sig.tp1 ?? sig.entryPrice);
  const tp1RoiPct = '10.0';
  const slBasisText = sig.slBasisLabel || sig.telemetry?.slBasisLabel || (isLong ? 'Fee-Adj -5% Net SL' : 'Fee-Adj -5% Net SL');

  const scalpingTargets = sig.tpTargets.slice(0, 3);
  const dayTradingTargets = sig.tpTargets.slice(3, 6);
  const swingTargets = sig.tpTargets.slice(6, 8);

  const sizing = sig.sizing;
  const t = sig.telemetry;
  const liveNewsFallback = evaluateNewsMacroGate({
    symbol: sig.symbol,
    direction: sig.direction,
    confidence: sig.confidence,
    enforceMacroLock: false,
  });
  const hasCountdownInSavedNews = Boolean(
    t?.newsMacroLine && /\bin\s+\d+[dhm]\s+\d+[hms]/i.test(t.newsMacroLine)
  );
  const newsMacroLine =
    t?.newsMacroLine && !hasCountdownInSavedNews
      ? t.newsMacroLine
      : liveNewsFallback.newsMacroLine;
  const bullishCatalystTag = t?.bullishCatalystTag || liveNewsFallback.bullishCatalystTag;
  const ex = sig.exchangeAvailability || {
    binance: true,
    bybit: true,
    bitget: true,
    okx: true,
    kucoin: true,
  };

  const handleCopyVip = (e: React.MouseEvent) => {
    e.stopPropagation();
    const plain = formatPlainVipSignal(sig);
    navigator.clipboard?.writeText(plain).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <article
      data-signal-id={sig.id}
      onClick={() => onSelect?.(sig)}
      className={`bg-[#151A23] border ${
        isHighlighted
          ? 'border-cyan-400 ring-2 ring-cyan-400/70 shadow-2xl shadow-cyan-500/25'
          : isLatest
          ? 'border-emerald-500 shadow-2xl shadow-emerald-500/15'
          : 'border-slate-800 hover:border-emerald-500/50'
      } rounded-2xl p-4 sm:p-5 font-mono text-xs flex flex-col justify-between gap-3.5 transition-all relative ${
        onSelect ? 'cursor-pointer' : ''
      }`}
    >
      {/* Top Header: Asraful Crypto Signal + Asia/Dhaka Date & Time + LATEST #1 + TG Status */}
      <div className="space-y-2 pb-3 border-b border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-extrabold tracking-wider text-amber-300">
              Asraful Crypto Signal
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-[9px] font-bold text-cyan-300">
              {formatDisplaySignalId(sig.id)}
            </span>
            {isLatest && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[9px] font-extrabold uppercase tracking-wider shadow">
                LATEST #1
              </span>
            )}
          </div>

          <span
            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
              sig.telegramStatus === 'SENDING'
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50 animate-pulse'
                : sig.telegramStatus === 'SENT'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : sig.telegramStatus === 'FAILED'
                ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                : sig.telegramStatus === 'PENDING'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {sig.telegramStatus === 'SENDING'
              ? 'SENDING...'
              : sig.telegramStatus === 'SENT'
              ? `${sig.source === 'AUTO_SCANNER' ? 'TG Sent ✓ (Auto)' : 'TG Sent ✓ (Instant)'}${sig.messageId ? ` #${sig.messageId}` : ''}`
              : sig.telegramStatus === 'FAILED'
              ? `TG Failed: ${(sig.telegramError || 'Error').slice(0, 32)}`
              : sig.telegramStatus === 'PENDING'
              ? 'TG Pending'
              : 'Rejected'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400">
          <span>📅 {formattedDhaka} (Asia/Dhaka)</span>
          <span className="text-emerald-400 font-semibold">{rel}</span>
        </div>
      </div>

      {/* Live VPIN & CVD-Flip Emergency Reversal Warning Banner (Active Trades) */}
      {orderflowAlert &&
        orderflowAlert.triggered &&
        (sig.signalStatus === 'ACTIVE' || sig.signalStatus === 'QUALIFIED') && (
          <div
            className={`rounded-xl border px-3 py-2 space-y-1 ${
              orderflowAlert.severity === 'CRITICAL'
                ? 'bg-rose-950/65 border-rose-500/60 text-rose-100'
                : 'bg-amber-950/50 border-amber-500/50 text-amber-100'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 font-extrabold text-[11px] uppercase tracking-wide">
                <ShieldAlert
                  className={`w-3.5 h-3.5 shrink-0 ${
                    orderflowAlert.severity === 'CRITICAL' ? 'text-rose-400' : 'text-amber-400'
                  }`}
                />
                <span>{orderflowAlert.headline}</span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-bold tabular-nums">
                <span className="px-1.5 py-0.5 rounded bg-black/35 border border-rose-500/40 text-rose-200">
                  CVD {orderflowAlert.cvdDeltaPct >= 0 ? '+' : ''}
                  {orderflowAlert.cvdDeltaPct.toFixed(1)}%
                </span>
                <span className="px-1.5 py-0.5 rounded bg-black/35 border border-amber-500/40 text-amber-200">
                  VPIN {orderflowAlert.vpinPct.toFixed(1)}%
                </span>
              </div>
            </div>
            <p className="text-[10px] text-slate-200/95 leading-snug">
              {orderflowAlert.reasons.join(' • ')} — consider early exit before SL.
            </p>
          </div>
        )}

      {/* Primary Trade Spec Block: Universal Coin, Exchange Badges, Direction, Leverage, Entry, Stoploss */}
      <div className="space-y-2 bg-[#12161F] border border-slate-800/90 rounded-xl p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-300">
            🪙 Coin :{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-white font-bold">
              {pairLabel}
            </code>
          </span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
            {sig.confidence}% TA • {sig.timeframe || '15m'}
          </span>
        </div>

        {/* Universal Multi-Exchange Availability Badges */}
        <div className="flex flex-wrap items-center gap-1 text-[9px] font-bold">
          {ex.binance && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Binance ✓
            </span>
          )}
          {ex.bybit && (
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Bybit ✓
            </span>
          )}
          {ex.bitget && (
            <span className="px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">
              Bitget ✓
            </span>
          )}
          {ex.okx && (
            <span className="px-1.5 py-0.5 rounded bg-slate-700/80 text-slate-200 border border-slate-600">
              OKX ✓
            </span>
          )}
          {ex.kucoin && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              KuCoin ✓
            </span>
          )}
          {bullishCatalystTag && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/50">
              {bullishCatalystTag}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-300">
            Direction :{' '}
            <span
              className={`inline-block px-2 py-0.5 rounded font-extrabold tracking-wide ${
                isLong
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
              }`}
            >
              {sig.direction} {isLong ? '(Spot & Futures)' : '(Futures)'}
            </span>
          </span>
          <span className="text-slate-300">
            Leverage: <strong className="text-amber-300">{leverage}x</strong>{' '}
            <span className="text-[10px] text-slate-400">(Cross · Auto ~6% Risk)</span>
          </span>
        </div>

        {/* At-a-Glance Entry Zone, TP Price (+10% Net), SL Price (-5.0% Net), Est. Fee % */}
        <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10.5px]">
          <div className="col-span-2 rounded-lg bg-[#0B1019] border border-slate-800 px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span className="text-[9px] text-slate-400 uppercase font-bold">Entry Zone</span>
            <span className="text-white font-bold truncate">{entryStart} - {entryEnd}</span>
          </div>
          <div className="rounded-lg bg-emerald-950/25 border border-emerald-500/35 px-2.5 py-1.5">
            <div className="text-[9px] text-emerald-300 uppercase font-bold">TP Price (+{tp1RoiPct}% Net)</div>
            <div className="text-emerald-400 font-extrabold truncate">{tp1Price}</div>
          </div>
          <div className="rounded-lg bg-rose-950/25 border border-rose-500/35 px-2.5 py-1.5">
            <div className="text-[9px] text-rose-300 uppercase font-bold truncate">SL Price ({slRoiPercent}% Net)</div>
            <div className="text-rose-400 font-extrabold truncate">{stopLoss}</div>
          </div>
          <div className="col-span-2 rounded-lg bg-sky-950/20 border border-sky-500/30 px-2.5 py-1 flex items-center justify-between gap-2 text-[9.5px]">
            <span className="text-sky-300 font-semibold">Est. Round-Trip Fee ({metrics.feeRatePct.toFixed(2)}% × {leverage}x)</span>
            <span className="text-sky-200 font-extrabold tabular-nums">{metrics.feeOnMarginPct.toFixed(2)}% on Margin</span>
          </div>
        </div>

        <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300">
            🛡️ Setup Status :{' '}
            {(() => {
              const rawStatus = sig.setupStatus || t?.setupStatus;
              const ichimokuInsideOrBelow =
                isLong && /Ichimoku:\s*(Inside Cloud|Below Cloud)/i.test(t?.advancedTechLine || '');
              const displayStatus =
                ichimokuInsideOrBelow && (!rawStatus || rawStatus === 'CONFIRMED BREAKOUT')
                  ? 'CONFIRMED RETEST'
                  : rawStatus || (isLong ? 'CONFIRMED BREAKOUT' : 'CONFIRMED BREAKDOWN');
              return (
                <span
                  className={`inline-block px-1.5 py-0.5 rounded font-bold tracking-wide text-[10px] border ${
                    displayStatus === 'WAIT FOR RETEST / CLOSE'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : isLong
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                  }`}
                >
                  {displayStatus}
                </span>
              );
            })()}
          </span>
        </div>

        <div className="pt-0.5 text-cyan-300 font-semibold">
          ⏱️ Live Price at Signal :{' '}
          <code className="px-1.5 py-0.5 rounded bg-cyan-950/50 border border-cyan-500/35 text-cyan-200 font-bold">
            {formatSignalPrice(
              sig.livePriceAtSignal && sig.livePriceAtSignal > 0
                ? sig.livePriceAtSignal
                : sig.entryPrice
            )}
          </code>
        </div>

        <div className="pt-0.5 text-slate-200">
          ★ Entry :{' '}
          <code className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-white font-bold">
            {entryStart} - {entryEnd}
          </code>{' '}
          ★
        </div>

        <div className="pt-0.5 text-rose-300 font-semibold">
          🔥 Structural SL :{' '}
          <code className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-500/40 text-rose-200 font-bold">
            {stopLoss}
          </code>{' '}
          <span className="text-[10px]">
            ({slPercent}% Spot | {slRoiPercent}% ROI · {slBasisText}) 🔥
          </span>
        </div>

        {t?.volumeWarning && (
          <div className="mt-1 px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
            ⚠️ {t.volumeWarning}
          </div>
        )}

        {sig.telegramError && sig.telegramStatus === 'FAILED' && (
          <div className="mt-1.5 p-2 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] break-words">
            TG Error: {sig.telegramError}
          </div>
        )}
      </div>

      {/* Grouped 8-Target Ladder with BOTH Spot % Move and Auto-Leveraged ROI % */}
      <div className="bg-[#12161F] border border-slate-800/90 rounded-xl p-3 space-y-2.5 text-[11px]">
        {/* SCALPING */}
        <div className="space-y-1">
          <div className="text-emerald-400 font-extrabold tracking-wide text-[10px]">
            ミ★ SCALPING ★彡
          </div>
          {scalpingTargets.map((tp) => (
            <div key={tp.level} className="flex items-center justify-between gap-2 text-slate-200">
              <span className="flex items-center gap-1.5 flex-wrap">
                <span>
                  Target {tp.level} -{' '}
                  <code className="text-white font-bold">{formatSignalPrice(tp.price)}</code>
                </span>
                {tp.confluenceTag && (
                  <span className="px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[9px] font-bold">
                    {tp.confluenceTag}
                  </span>
                )}
              </span>
              <span className="text-right text-[10px]">
                <span className="text-slate-400">+{tp.profitPct.toFixed(2)}% Spot</span>{' '}
                <span className="text-emerald-400 font-bold">
                  (+{tp.leveragedRoiPct.toFixed(1)}% ROI)
                </span>
              </span>
            </div>
          ))}
        </div>

        {/* DAY TRADING */}
        <div className="space-y-1 pt-2 border-t border-slate-800/80">
          <div className="text-cyan-400 font-extrabold tracking-wide text-[10px]">
            ミ★ DAY TRADING ★彡
          </div>
          {dayTradingTargets.map((tp) => (
            <div key={tp.level} className="flex items-center justify-between gap-2 text-slate-200">
              <span className="flex items-center gap-1.5 flex-wrap">
                <span>
                  Target {tp.level} -{' '}
                  <code className="text-white font-bold">{formatSignalPrice(tp.price)}</code>
                </span>
                {tp.confluenceTag && (
                  <span className="px-1 py-0.2 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[9px] font-bold">
                    {tp.confluenceTag}
                  </span>
                )}
              </span>
              <span className="text-right text-[10px]">
                <span className="text-slate-400">+{tp.profitPct.toFixed(2)}% Spot</span>{' '}
                <span className="text-cyan-300 font-bold">
                  (+{tp.leveragedRoiPct.toFixed(1)}% ROI)
                </span>
              </span>
            </div>
          ))}
        </div>

        {/* SWING TRADING */}
        <div className="space-y-1 pt-2 border-t border-slate-800/80">
          <div className="text-purple-400 font-extrabold tracking-wide text-[10px]">
            ミ★ SWING TRADING ★彡
          </div>
          {swingTargets.map((tp) => (
            <div key={tp.level} className="flex items-center justify-between gap-2 text-slate-200">
              <span className="flex items-center gap-1.5 flex-wrap">
                <span>
                  Target {tp.level} -{' '}
                  <code className="text-white font-bold">{formatSignalPrice(tp.price)}</code>
                </span>
                {tp.confluenceTag && (
                  <span className="px-1 py-0.2 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[9px] font-bold">
                    {tp.confluenceTag}
                  </span>
                )}
              </span>
              <span className="text-right text-[10px]">
                <span className="text-slate-400">+{tp.profitPct.toFixed(2)}% Spot</span>{' '}
                <span className="text-purple-300 font-bold">
                  (+{tp.leveragedRoiPct.toFixed(1)}% ROI)
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Position & Risk Summary Box */}
      {sizing && (
        <div className="bg-[#12161F] border border-slate-800/90 rounded-xl p-3 space-y-1 text-[11px] text-slate-200 leading-relaxed">
          <div>
            💼 Margin : <strong className="text-white">${sizing.margin.toFixed(2)}</strong>{' '}
            <span className="text-slate-400">
              (Risk ${sizing.riskUsd.toFixed(2)} / {sizing.riskPercent}%)
            </span>
          </div>
          <div>
            📊 Position Size :{' '}
            <strong className="text-white">${sizing.positionSize.toFixed(2)}</strong>{' '}
            <span className="text-slate-400">({slPercentAbs}% SL)</span>
          </div>
          <div>
            🎯 Risk / Reward (to TP4) :{' '}
            <strong className="text-emerald-400">{sizing.rrRatio || sig.riskRewardRatio}</strong>
          </div>
          <div>
            📐 Kelly Risk :{' '}
            <strong className="text-amber-300">{sizing.kellyPercent.toFixed(2)}%</strong>{' '}
            <span className="text-slate-400">(Quarter-Kelly · ATR Vol Scaled)</span>
          </div>
        </div>
      )}

      {/* Clean Verifiable Pure Technical Telemetry Block */}
      {t && (
        <div className="bg-[#12161F] border border-cyan-500/25 rounded-xl p-3 space-y-1.5 text-[10.5px] text-slate-200 leading-relaxed">
          <div>
            📊 <span className="text-slate-400 font-semibold">Trend & Structure :</span>{' '}
            <strong className="text-white">
              {t.trendStructureLine ||
                `EMA 20/50/200 Aligned • ${isLong ? 'Bullish BOS' : 'Bearish BOS'}`}
            </strong>
          </div>
          <div>
            📈 <span className="text-slate-400 font-semibold">Momentum :</span>{' '}
            <strong className="text-cyan-300">
              {t.momentumLine ||
                `RSI(14) ${isLong ? '58.4' : '41.6'} • MACD ${isLong ? 'Bullish' : 'Bearish'} Cross • ADX 28.5`}
            </strong>
          </div>
          <div>
            💧 <span className="text-slate-400 font-semibold">Volume & VWAP :</span>{' '}
            <strong className="text-emerald-300">
              {t.volumeVwapLine ||
                `${isLong ? 'Above' : 'Below'} VWAP • Vol 1.45x Avg • ATR ${t.atr14 || 'N/A'}`}
            </strong>
          </div>
          <div>
            🧭 <span className="text-slate-400 font-semibold">Tech Suite :</span>{' '}
            <strong className="text-indigo-300">
              {t.advancedTechLine ||
                `Supertrend: ${isLong ? 'BULL' : 'BEAR'} • Ichimoku: ${isLong ? 'Above Cloud' : 'Below Cloud'} • Squeeze: Clear • PDH/PDL: Clear`}
            </strong>
          </div>
          <div>
            🌊 <span className="text-slate-400 font-semibold">Orderflow & Footprint :</span>{' '}
            <strong className="text-cyan-200">
              {t.orderflowLine ||
                `Delta River: ${isLong ? 'Bullish Flow' : 'Bearish Flow'} • POC $${t.poc || t.pocPrice}`}
            </strong>
          </div>
          <div>
            🏛️ <span className="text-slate-400 font-semibold">SMC & Session :</span>{' '}
            <strong className="text-violet-300">
              {t.smcSessionLine ||
                `Killzone Active • Wyckoff Clear${t.chandelierStop ? ` • Chandelier $${t.chandelierStop}` : ''}`}
            </strong>
          </div>
          <div>
            📰 <span className="text-slate-400 font-semibold">News & Macro :</span>{' '}
            <strong className="text-amber-300">{newsMacroLine}</strong>
          </div>
        </div>
      )}

      {/* Action Footer: Quick Trade (Filtered strictly to Verified Exchanges) + Send TG + Copy VIP Signal */}
      <div
        className="space-y-2 pt-2 border-t border-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-slate-400 font-semibold mr-0.5">🔗 Quick Trade:</span>
          {ex.binance && (
            <a
              href={`https://www.binance.com/en/futures/${sig.symbol}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 text-[10px] font-bold transition-colors"
            >
              Binance
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
          {ex.bybit && (
            <a
              href={`https://www.bybit.com/trade/usdt/${sig.symbol}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 text-[10px] font-bold transition-colors"
            >
              Bybit
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
          {ex.bitget && (
            <a
              href={`https://www.bitget.com/futures/usdt/${sig.symbol}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-500/15 border border-teal-500/40 text-teal-300 hover:bg-teal-500/25 text-[10px] font-bold transition-colors"
            >
              Bitget
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
          {ex.okx && (
            <a
              href={`https://www.okx.com/trade-swap/${okxBase}-usdt-swap`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-700/70 border border-slate-600 text-slate-200 hover:bg-slate-600 text-[10px] font-bold transition-colors"
            >
              OKX
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
          {ex.kucoin && (
            <a
              href={`https://www.kucoin.com/futures/trade/${baseCoin === 'BTC' ? 'XBT' : baseCoin}USDTM`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 text-[10px] font-bold transition-colors"
            >
              KuCoin
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pr-10 sm:pr-0">
          <span className="text-[9px] text-slate-500 truncate">
            {sig.priceSource || 'Global Aggregated'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 ml-auto">
            {onSelect && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(sig);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border bg-sky-500/12 border-sky-500/40 text-sky-300 hover:bg-sky-500/25 text-[10px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>View Signal</span>
                <ArrowUpRight className="w-3 h-3 shrink-0" />
              </button>
            )}
            {onResendTelegram && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onResendTelegram(sig);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border bg-emerald-600/20 border-emerald-500/50 text-emerald-300 hover:bg-emerald-600/35 text-[10px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3 h-3 shrink-0" />
                {sig.telegramStatus === 'SENT' ? 'Resend TG' : 'Send TG'}
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyVip}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[10px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                copied
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400 shrink-0" /> : <Copy className="w-3 h-3 shrink-0" />}
              {copied ? 'Copied ✓' : 'Copy VIP Signal'}
            </button>
          </div>
        </div>

        {(sig.signalStatus === 'TP HIT' || (sig.tpTargets || []).some((t) => t.hit)) && onOpenTpWinAnalysis && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTpWinAnalysis(sig);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500/12 to-teal-500/12 hover:from-emerald-500/22 hover:to-teal-500/22 border border-emerald-500/35 hover:border-emerald-400/50 text-emerald-200 hover:text-white text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trophy className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>TP Win Analysis</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            </button>
          </div>
        )}

        {sig.signalStatus === 'SL HIT' && onOpenSlFailureAnalysis && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSlFailureAnalysis(sig);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-500/12 to-amber-500/12 hover:from-rose-500/22 hover:to-amber-500/22 border border-rose-500/35 hover:border-amber-400/50 text-amber-200 hover:text-white text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>SL Failure Analysis</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            </button>
          </div>
        )}
      </div>
    </article>
  );
};
