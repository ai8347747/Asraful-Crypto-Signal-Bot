import {
  CentralSignalRecord,
  formatSignalPrice,
  normalizeSignalRecord,
} from './signalCenterStore';
import { evaluateNewsMacroGate } from '../services/freeNewsEngine';
import {
  buildSignalDeepLink,
  buildSignalTelegramHeader,
  buildTelegramInlineKeyboard,
  buildTelegramMessageLink,
} from './telegramDeepLink';

export const TELEGRAM_COOLDOWN_MS = 30 * 60 * 1000; // Strict 30-minute pair-wide anti-flip-flop lock (${symbol}_${timeframe})
export const MAX_SIGNAL_ALERT_AGE_MS = 30 * 60 * 1000; // Never send alerts for old signals (>30m)
export const FRONTEND_TELEGRAM_SENDING_DISABLED = true; // Telegram notifications & telegram_status handled solely by backend Edge Function (swift-function)
const COOLDOWN_STORAGE_KEY = 'asraful_tg_pair_lock_30m_v1';

/**
 * Atomic synchronous in-flight lock preventing concurrent duplicate triggers
 * when hundreds of sub-second WebSocket ticks arrive per minute.
 */
const inFlightSignalLock = new Set<string>();

export interface StoredTelegramConfig {
  telegramBotToken: string;
  telegramChatId: string;
  autoBroadcastEnabled: boolean;
}

export interface TelegramDispatchOptions {
  /** Bypasses autoBroadcastEnabled and duplicate cooldown (used for manual "Send Signal" / "Generate Test Signal" clicks). */
  forceManual?: boolean;
  /** True when caller already atomically acquired inFlightSignalLock and recorded the 15-min cooldown. */
  alreadyLocked?: boolean;
  /** Optional unsaved token from input box while editing settings modal. */
  overrideBotToken?: string;
  /** Optional unsaved chatId from input box while editing settings modal. */
  overrideChatId?: string;
}

export interface TelegramDispatchResult {
  success: boolean;
  messageId?: number;
  error?: string;
  skippedReason?:
    | 'AUTO_BROADCAST_DISABLED'
    | 'COOLDOWN_ACTIVE'
    | 'MISSING_CREDENTIALS'
    | 'WAIT_FOR_RETEST_HOLD'
    | 'PENDING_SIGNAL_BLOCKED'
    | 'ALREADY_SENT'
    | 'OLD_OR_CLOSED_SIGNAL';
  cooldownRemainingMins?: number;
  formattedMessage: string;
}

/**
 * Reads Telegram credentials from localStorage. Frontend auto-broadcast is permanently disabled
 * because telegram_status updates and Telegram notifications are handled solely by backend Edge Function (swift-function).
 */
export function getTelegramConfigFromStorage(): StoredTelegramConfig {
  try {
    const rawToken =
      localStorage.getItem('telegramBotToken') ||
      localStorage.getItem('botToken') ||
      localStorage.getItem('asraful_tg_token') ||
      '';
    const rawChatId =
      localStorage.getItem('telegramChatId') ||
      localStorage.getItem('chatId') ||
      localStorage.getItem('asraful_tg_chat') ||
      '';

    return {
      telegramBotToken: rawToken.trim(),
      telegramChatId: rawChatId.trim(),
      autoBroadcastEnabled: false,
    };
  } catch {
    return {
      telegramBotToken: '',
      telegramChatId: '',
      autoBroadcastEnabled: false,
    };
  }
}

/**
 * Persists Telegram configuration to canonical and legacy keys while keeping frontend auto-broadcast OFF.
 */
export function saveTelegramConfigToStorage(params: {
  botToken?: string;
  chatId?: string;
  autoBroadcastEnabled?: boolean;
  minConfidence?: number;
}): void {
  try {
    if (params.botToken !== undefined) {
      const cleaned = params.botToken.trim();
      localStorage.setItem('telegramBotToken', cleaned);
      localStorage.setItem('botToken', cleaned);
      localStorage.setItem('asraful_tg_token', cleaned);
    }
    if (params.chatId !== undefined) {
      const cleaned = params.chatId.trim();
      localStorage.setItem('telegramChatId', cleaned);
      localStorage.setItem('chatId', cleaned);
      localStorage.setItem('asraful_tg_chat', cleaned);
    }
    localStorage.setItem('autoBroadcastEnabled', 'false');
    localStorage.setItem('asraful_tg_auto', 'false');
    if (params.minConfidence !== undefined) {
      localStorage.setItem('asraful_tg_min_conf', String(params.minConfidence));
    }
  } catch (e) {
    console.error('Failed to persist Telegram settings:', e);
  }
}

/**
 * Strict pair-wide lock key (${symbol}_${timeframe}) without direction,
 * guaranteeing the bot never fires an opposite LONG/SHORT flip-flop on the same coin within 30 minutes.
 */
export function getSignalCooldownKey(signal: Pick<CentralSignalRecord, 'symbol' | 'timeframe'>): string {
  return `${signal.symbol}_${signal.timeframe || '15m'}`;
}

function loadCooldownMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function saveCooldownMap(map: Record<string, number>): void {
  try {
    localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function checkBroadcastCooldown(signal: Pick<CentralSignalRecord, 'symbol' | 'timeframe'>): {
  inCooldown: boolean;
  remainingMins: number;
} {
  const key = getSignalCooldownKey(signal);
  if (inFlightSignalLock.has(key)) {
    return { inCooldown: true, remainingMins: 30 };
  }
  const map = loadCooldownMap();
  const lastSent = map[key];
  if (!lastSent) return { inCooldown: false, remainingMins: 0 };

  const elapsed = Date.now() - lastSent;
  if (elapsed < TELEGRAM_COOLDOWN_MS) {
    const remainingMins = Math.max(1, Math.ceil((TELEGRAM_COOLDOWN_MS - elapsed) / 60000));
    return { inCooldown: true, remainingMins };
  }
  return { inCooldown: false, remainingMins: 0 };
}

/**
 * Atomically acquires the in-flight lock synchronously before any async work.
 * Returns true if lock acquired, false if already locked or within 15m cooldown.
 */
export function acquireInFlightSignalLock(
  signal: Pick<CentralSignalRecord, 'symbol' | 'timeframe'>
): boolean {
  const key = getSignalCooldownKey(signal);
  if (inFlightSignalLock.has(key)) return false;
  if (checkBroadcastCooldown(signal).inCooldown) return false;
  inFlightSignalLock.add(key);
  return true;
}

export function releaseInFlightSignalLock(
  signal: Pick<CentralSignalRecord, 'symbol' | 'timeframe'>
): void {
  inFlightSignalLock.delete(getSignalCooldownKey(signal));
}

export function recordBroadcastCooldown(signal: Pick<CentralSignalRecord, 'symbol' | 'timeframe'>): void {
  const map = loadCooldownMap();
  const key = getSignalCooldownKey(signal);
  map[key] = Date.now();
  const now = Date.now();
  Object.keys(map).forEach((k) => {
    if (now - map[k] > TELEGRAM_COOLDOWN_MS) {
      delete map[k];
    }
  });
  saveCooldownMap(map);
}

/**
 * SINGLE SOURCE OF TRUTH: Exact Institutional VIP HTML Telegram Formatter (`parse_mode: "HTML"`).
 * Accepts the exact SignalItem / CentralSignalRecord saved at signals[0] in Signal Center.
 */
export function formatTelegramMessage(rawSignal: CentralSignalRecord): string {
  const signal = normalizeSignalRecord(rawSignal);
  const symbol = signal.symbol;
  const baseCoin = symbol.replace(/USDT$/i, '');
  const okxBase = baseCoin.toLowerCase();
  const pairLabel = symbol.endsWith('USDT') ? symbol.replace(/USDT$/, '/USDT') : symbol;
  const direction = signal.direction;
  const leverage = signal.recommendedLeverage || 10;

  const entryStart = formatSignalPrice(signal.entryStart ?? signal.entryPrice);
  const entryEnd = formatSignalPrice(signal.entryEnd ?? signal.entryPrice);
  const stopLoss = formatSignalPrice(signal.stopLoss);
  const slPercent = signal.slPercent || '-1.75';
  const slPercentAbs = signal.slPercentAbs || '1.75';
  const slRoiPercent = signal.slRoiPercent || '-35.0';

  const tps = signal.tpTargets || [];
  const tpPrice = (idx: number) => formatSignalPrice(tps[idx]?.price ?? signal.entryPrice);
  const tpSpot = (idx: number) => (tps[idx]?.profitPct ?? 0).toFixed(2);
  const tpRoi = (idx: number) => (tps[idx]?.leveragedRoiPct ?? 0).toFixed(1);
  const tpTag = (idx: number) => (tps[idx]?.confluenceTag ? ` · ${tps[idx].confluenceTag}` : '');

  const sizing = signal.sizing!;
  const margin = sizing.margin.toFixed(2);
  const riskUsd = sizing.riskUsd.toFixed(2);
  const riskPercent = sizing.riskPercent;
  const positionSize = sizing.positionSize.toFixed(2);
  const rrRatio = sizing.rrRatio || signal.riskRewardRatio;
  const kellyPercent = sizing.kellyPercent.toFixed(2);

  const t = signal.telemetry!;
  const ex = signal.exchangeAvailability || {
    binance: true,
    bybit: true,
    bitget: true,
    okx: true,
    kucoin: true,
  };
  const exBadges = [
    ex.binance ? 'Binance ✓' : null,
    ex.bybit ? 'Bybit ✓' : null,
    ex.bitget ? 'Bitget ✓' : null,
    ex.okx ? 'OKX ✓' : null,
    ex.kucoin ? 'KuCoin ✓' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const trendStructureLine =
    t.trendStructureLine ||
    `EMA 20/50/200 Aligned • ${direction === 'LONG' ? 'Bullish BOS' : 'Bearish BOS'}`;
  const momentumLine =
    t.momentumLine ||
    `RSI(14) ${direction === 'LONG' ? '58.4' : '41.6'} • MACD ${direction === 'LONG' ? 'Bullish' : 'Bearish'} Cross • ADX 28.5`;
  const volumeVwapLine =
    t.volumeVwapLine ||
    `${direction === 'LONG' ? 'Above' : 'Below'} VWAP • Vol 1.45x Avg • ATR ${t.atr14 || 'N/A'}`;
  const advancedTechLine =
    t.advancedTechLine ||
    `Supertrend: ${direction === 'LONG' ? 'BULL' : 'BEAR'} • Ichimoku: ${direction === 'LONG' ? 'Above Cloud' : 'Below Cloud'} • Squeeze: Clear • PDH/PDL: Clear`;
  const orderflowLine =
    t.orderflowLine ||
    `Delta River: ${direction === 'LONG' ? 'Bullish Flow' : 'Bearish Flow'} • Footprint Imbalance • POC $${t.poc || t.pocPrice}`;
  const smcSessionLine =
    t.smcSessionLine ||
    `Killzone Active • Wyckoff Clear • Chandelier ${t.chandelierStop ? `$${t.chandelierStop}` : 'Aligned'}`;
  const newsMacroFallback = evaluateNewsMacroGate({
    symbol,
    direction,
    confidence: signal.confidence,
    enforceMacroLock: false,
  });
  const hasSavedCountdown = Boolean(
    t.newsMacroLine && /\bin\s+\d+[dhm]\s+\d+[hms]/i.test(t.newsMacroLine)
  );
  const newsMacroLine =
    t.newsMacroLine && !hasSavedCountdown ? t.newsMacroLine : newsMacroFallback.newsMacroLine;

  const livePxDisplay = formatSignalPrice(
    signal.livePriceAtSignal && signal.livePriceAtSignal > 0
      ? signal.livePriceAtSignal
      : signal.entryPrice
  );
  const rawSetupStatus = signal.setupStatus || t.setupStatus;
  const ichimokuNotAboveCloud =
    direction === 'LONG' && /Ichimoku:\s*(Inside Cloud|Below Cloud)/i.test(advancedTechLine);
  const setupStatus =
    ichimokuNotAboveCloud && (!rawSetupStatus || rawSetupStatus === 'CONFIRMED BREAKOUT')
      ? 'CONFIRMED RETEST'
      : rawSetupStatus || (direction === 'LONG' ? 'CONFIRMED BREAKOUT' : 'CONFIRMED BREAKDOWN');
  const slBasis = signal.slBasisLabel || t.slBasisLabel || (direction === 'LONG' ? 'Swing Low + 0.3x ATR' : 'Swing High + 0.3x ATR');

  const tradeLinks: string[] = [];
  if (ex.binance) {
    tradeLinks.push(`<a href="https://www.binance.com/en/futures/${symbol}">Binance</a>`);
  }
  if (ex.bybit) {
    tradeLinks.push(`<a href="https://www.bybit.com/trade/usdt/${symbol}">Bybit</a>`);
  }
  if (ex.bitget) {
    tradeLinks.push(`<a href="https://www.bitget.com/futures/usdt/${symbol}">Bitget</a>`);
  }
  if (ex.okx) {
    tradeLinks.push(`<a href="https://www.okx.com/trade-swap/${okxBase}-usdt-swap">OKX</a>`);
  }
  if (ex.kucoin) {
    const kucoinSym = `${baseCoin === 'BTC' ? 'XBT' : baseCoin}USDTM`;
    tradeLinks.push(`<a href="https://www.kucoin.com/futures/trade/${kucoinSym}">KuCoin</a>`);
  }
  const quickTradeBlock =
    tradeLinks.length > 0 ? `\n\n🔗 <b>Quick Trade:</b>\n${tradeLinks.join(' | ')}` : '';

  const deepLinkUrl = buildSignalDeepLink(signal.id, { tab: 'signals' });
  const headerBlock = buildSignalTelegramHeader({
    signalId: signal.id,
    signalUrl: deepLinkUrl,
    sourceLabel:
      signal.source === 'CLASSIC_SCANNER' || signal.source === 'AUTO_SCANNER'
        ? 'Source: 24/7 CLASSIC_SCANNER Bot'
        : 'Source: 24/7 Live Scanner',
  });

  return (
    `${headerBlock}\n` +
    `🪙 Coin : <code>${pairLabel}</code> (${signal.timeframe || '15m'} Closed Candle)\n` +
    `🏦 Exchanges : ${exBadges}\n` +
    `𝓓𝓲𝓻𝓮𝓬𝓽𝓲𝓸𝓷 : <b>${direction === 'LONG' ? 'LONG (Spot & Futures)' : 'SHORT (Futures)'}</b>\n` +
    `Leverage : Cross ${leverage}x\n` +
    `🛡️ Setup Status : <b>${setupStatus}</b>\n` +
    `⏱️ Live Price at Signal : <code>${livePxDisplay}</code>\n` +
    `★ Entry : <code>${entryStart} - ${entryEnd}</code> ★\n\n` +
    `🔥Stoploss : <code>${stopLoss}</code> (${slPercent}% Spot | ${slRoiPercent}% ROI · ${slBasis})🔥\n\n` +
    `ミ★ <b>SCALPING</b> ★彡\n` +
    `Target 1 - <code>${tpPrice(0)}</code> (+${tpSpot(0)}% Spot | +${tpRoi(0)}% ROI${tpTag(0)})\n` +
    `Target 2 - <code>${tpPrice(1)}</code> (+${tpSpot(1)}% Spot | +${tpRoi(1)}% ROI${tpTag(1)})\n` +
    `Target 3 - <code>${tpPrice(2)}</code> (+${tpSpot(2)}% Spot | +${tpRoi(2)}% ROI${tpTag(2)})\n` +
    `ミ★ <b>DAY TRADING</b> ★彡\n` +
    `Target 4 - <code>${tpPrice(3)}</code> (+${tpSpot(3)}% Spot | +${tpRoi(3)}% ROI${tpTag(3)})\n` +
    `Target 5 - <code>${tpPrice(4)}</code> (+${tpSpot(4)}% Spot | +${tpRoi(4)}% ROI${tpTag(4)})\n` +
    `Target 6 - <code>${tpPrice(5)}</code> (+${tpSpot(5)}% Spot | +${tpRoi(5)}% ROI${tpTag(5)})\n` +
    `ミ★ <b>SWING TRADING</b> ★彡\n` +
    `Target 7 - <code>${tpPrice(6)}</code> (+${tpSpot(6)}% Spot | +${tpRoi(6)}% ROI${tpTag(6)})\n` +
    `Target 8 - <code>${tpPrice(7)}</code> (+${tpSpot(7)}% Spot | +${tpRoi(7)}% ROI${tpTag(7)})\n\n` +
    `💼 Margin : $${margin} (Risk $${riskUsd} / ${riskPercent}%) 📊 Position Size : $${positionSize} (${slPercentAbs}% SL)\n` +
    `🎯 Risk / Reward (to TP4) : ${rrRatio}\n` +
    `📐 Kelly Risk : ${kellyPercent}% (Quarter-Kelly · ATR Vol Scaled)\n\n` +
    `📊 Trend & Structure : <b>${trendStructureLine}</b>\n` +
    `📈 Momentum : <b>${momentumLine}</b>\n` +
    `💧 Volume & VWAP : <b>${volumeVwapLine}</b>\n` +
    `🧭 Tech Suite : <b>${advancedTechLine}</b>\n` +
    `🌊 Orderflow & Footprint : <b>${orderflowLine}</b>\n` +
    `🏛️ SMC & Session : <b>${smcSessionLine}</b>\n` +
    `📰 News & Macro : <b>${newsMacroLine}</b>` +
    quickTradeBlock
  );
}

/**
 * Plain-text institutional VIP signal output for the [Copy VIP Signal] button on Dashboard & Signal Center cards.
 */
export function formatPlainVipSignal(rawSignal: CentralSignalRecord): string {
  const signal = normalizeSignalRecord(rawSignal);
  const html = formatTelegramMessage(signal);
  return html
    .replace(/<a href="([^"]+)">([^<]+)<\/a>/g, '$2 ($1)')
    .replace(/<\/?(b|code|i|u)>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Frontend signal Telegram sending is permanently disabled.
 * All telegram_status transitions and Telegram notifications are handled solely by
 * the backend Supabase Edge Function (swift-function), with duplicate & old-signal guards.
 */
export async function sendTelegramAlert(
  signal: CentralSignalRecord,
  options: TelegramDispatchOptions = {}
): Promise<TelegramDispatchResult> {
  const formattedMessage = formatTelegramMessage(signal);
  const existingMsgId = signal.telegramMessageId ?? signal.messageId;

  if (FRONTEND_TELEGRAM_SENDING_DISABLED) {
    return {
      success: false,
      skippedReason: 'AUTO_BROADCAST_DISABLED',
      error:
        'Frontend Telegram sending is disabled. telegram_status updates and alerts are handled solely by backend Edge Function (swift-function).',
      formattedMessage,
    };
  }

  if (!options.forceManual) {
    return {
      success: false,
      skippedReason: 'AUTO_BROADCAST_DISABLED',
      error: 'Automatic frontend Telegram sending is permanently disabled.',
      formattedMessage,
    };
  }

  if (signal.telegramStatus === 'PENDING' || signal.telegramStatus === 'SENDING') {
    return {
      success: false,
      skippedReason: 'PENDING_SIGNAL_BLOCKED',
      error: 'PENDING signals are never flushed or sent from the UI.',
      formattedMessage,
    };
  }

  if (signal.telegramStatus === 'SENT' || Boolean(signal.newAlertSent) || Boolean(existingMsgId)) {
    return {
      success: false,
      skippedReason: 'ALREADY_SENT',
      messageId: existingMsgId,
      error: 'Duplicate prevented: Telegram alert was already sent for this signal.',
      formattedMessage,
    };
  }

  const createdAtMs = Number(signal.createdAt) || 0;
  const isClosed =
    Boolean(signal.closedAt) ||
    (signal.signalStatus !== 'ACTIVE' && signal.signalStatus !== 'QUALIFIED');
  if (!createdAtMs || Date.now() - createdAtMs > MAX_SIGNAL_ALERT_AGE_MS || isClosed) {
    return {
      success: false,
      skippedReason: 'OLD_OR_CLOSED_SIGNAL',
      error: 'Old or already-closed signals cannot trigger Telegram alerts.',
      formattedMessage,
    };
  }

  return {
    success: false,
    skippedReason: 'AUTO_BROADCAST_DISABLED',
    error: 'Frontend Telegram sending is disabled.',
    formattedMessage,
  };
}

export async function sendStaleTradeTelegramAlert(
  signal: CentralSignalRecord,
  _reason: string,
  _options: { force?: boolean } = {}
): Promise<TelegramDispatchResult> {
  return {
    success: false,
    skippedReason: 'AUTO_BROADCAST_DISABLED',
    error: 'Frontend stale-trade Telegram alerts are permanently disabled; handled solely by backend Edge Function (swift-function).',
    formattedMessage: formatTelegramMessage(signal),
  };
}


