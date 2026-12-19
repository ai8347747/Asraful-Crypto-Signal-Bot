export const DEFAULT_APP_BASE_URL =
  'https://ais-pre-mrstditbqaa54p4fnxsum4-348626124040.asia-east1.run.app';

export const BOT_DISPLAY_NAME = 'Asraful Crypto Signal';
export const SERVER_BOT_SOURCE_TAG = 'Source: 24/7 Server Bot';

export type TelegramAlertEventType =
  | 'NEW_SIGNAL'
  | 'TP1_HIT'
  | 'TP2_HIT'
  | 'TP3_HIT'
  | 'BE_ACTIVATED'
  | 'SL_HIT'
  | 'STALE_TRADE';

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: Array<Array<{ text: string; url: string }>>;
}

export interface TelegramTemplateInput {
  event: TelegramAlertEventType;
  id: string;
  symbol: string;
  timeframe: string;
  direction: 'LONG' | 'SHORT';
  leverage: number;
  entryPrice: number;
  stopLoss: number;
  originalStopLoss?: number;
  targetPrice?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  tp1RoiPct?: number;
  roiPct?: number;
  confidence?: number;
  signalTier?: 'SNIPER' | 'HIGH_PROBABILITY' | string;
  slTrailedToBreakeven?: boolean;
  maxFavorableExcursionPct?: number;
  formattedDhakaTime?: string;
  ageHours?: string;
  reason?: string;
  sourceLabel?: string;
  baseUrl?: string;
  deepLinkTab?: 'signals' | 'portfolio';
  telegramMessageId?: number;
  chatId?: string;
  channelUsername?: string;
}

export function escapeTelegramHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatTelegramPrice(price: number): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '0.00';
  if (n >= 1000) return n.toFixed(2);
  if (n >= 100) return n.toFixed(3);
  if (n >= 1) return n.toFixed(4);
  if (n >= 0.01) return n.toFixed(5);
  return n.toFixed(6);
}

/**
 * Resolves the canonical public base URL for clickable Telegram deep links.
 * Server reads APP_BASE_URL / APP_URL / PUBLIC_APP_URL; browser falls back to window.location.origin.
 */
export function resolveAppBaseUrl(overrideBaseUrl?: string): string {
  const explicit = (overrideBaseUrl || '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  const procEnv =
    typeof process !== 'undefined' && process && process.env
      ? process.env
      : undefined;
  const envUrl = (
    procEnv?.APP_BASE_URL ||
    procEnv?.APP_URL ||
    procEnv?.PUBLIC_APP_URL ||
    ''
  ).trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    if (/^https?:\/\//i.test(origin) && !/localhost|127\.0\.0\.1/i.test(origin)) {
      return origin.replace(/\/+$/, '');
    }
  }

  return DEFAULT_APP_BASE_URL;
}

/**
 * Generates a deterministic, compact display ID such as "#SIG-499348" or "#SIG-102"
 * from any raw Firestore/server signal ID so every alert for the same signal matches.
 */
export function formatDisplaySignalId(rawId: string): string {
  const cleaned = String(rawId || '').trim();
  if (!cleaned) return '#SIG-000';
  const alreadyMatch = cleaned.match(/^#?SIG-([A-Za-z0-9]+)$/i);
  if (alreadyMatch) {
    return `#SIG-${alreadyMatch[1].toUpperCase()}`;
  }
  const trailingDigits = cleaned.match(/(\d{3,8})$/);
  if (trailingDigits) {
    return `#SIG-${trailingDigits[1]}`;
  }
  let hash = 0;
  for (let i = 0; i < cleaned.length; i++) {
    hash = (hash * 31 + cleaned.charCodeAt(i)) % 900000;
  }
  return `#SIG-${100000 + Math.abs(hash)}`;
}

/**
 * Builds the direct deep-link URL opening a specific signal inside the web app.
 * Example: https://.../ ?tab=signals&signalId=cloud_C98USDT_LONG_499348
 */
export function buildSignalDeepLink(
  signalId: string,
  options?: { tab?: 'signals' | 'portfolio'; baseUrl?: string }
): string {
  const baseUrl = resolveAppBaseUrl(options?.baseUrl);
  const tab = options?.tab || 'signals';
  const encodedId = encodeURIComponent(String(signalId || '').trim());
  return `${baseUrl}/?tab=${tab}&signalId=${encodedId}`;
}

/**
 * Builds a direct jump URL to the original "New Signal" message inside Telegram.
 * - Public channel (@username or username): https://t.me/<username>/<messageId>
 * - Private channel/supergroup (-100xxxxxxxxxx): https://t.me/c/<cleanId>/<messageId>
 */
export function buildTelegramMessageLink(params: {
  telegramMessageId?: number | null;
  chatId?: string | null;
  channelUsername?: string | null;
}): string | null {
  const msgId = Number(params.telegramMessageId);
  if (!Number.isInteger(msgId) || msgId <= 0) return null;

  const procEnv =
    typeof process !== 'undefined' && process && process.env
      ? process.env
      : undefined;

  const rawUsername = String(
    params.channelUsername ?? procEnv?.TELEGRAM_CHANNEL_USERNAME ?? ''
  ).trim();
  if (rawUsername) {
    const cleanUser = rawUsername.replace(/^@/, '').trim();
    if (/^[A-Za-z0-9_]{3,}$/.test(cleanUser)) {
      return `https://t.me/${cleanUser}/${msgId}`;
    }
  }

  const rawChatId = String(
    params.chatId ?? procEnv?.TELEGRAM_CHAT_ID ?? ''
  ).trim();
  if (!rawChatId) return null;

  if (rawChatId.startsWith('@')) {
    const cleanUser = rawChatId.slice(1).trim();
    if (/^[A-Za-z0-9_]{3,}$/.test(cleanUser)) {
      return `https://t.me/${cleanUser}/${msgId}`;
    }
  }

  if (/^-100\d+$/.test(rawChatId)) {
    const cleanChatId = rawChatId.slice(4);
    if (cleanChatId.length > 0) {
      return `https://t.me/c/${cleanChatId}/${msgId}`;
    }
  }

  // Also support plain public channel usernames passed via TELEGRAM_CHAT_ID without '@'
  if (/^[A-Za-z][A-Za-z0-9_]{3,}$/.test(rawChatId)) {
    return `https://t.me/${rawChatId}/${msgId}`;
  }

  return null;
}

export function buildTelegramInlineKeyboard(
  signalUrl: string,
  buttonText = '📊 Open Signal in App',
  telegramMsgUrl?: string | null
): TelegramInlineKeyboardMarkup {
  const rows: Array<Array<{ text: string; url: string }>> = [];
  if (telegramMsgUrl) {
    rows.push([{ text: '🔼 View Original Signal in Telegram', url: telegramMsgUrl }]);
  }
  if (signalUrl) {
    rows.push([{ text: buttonText, url: signalUrl }]);
  }
  return { inline_keyboard: rows };
}

export function buildSignalTelegramHeader(params: {
  signalId: string;
  signalUrl: string;
  sourceLabel?: string;
  linkLabel?: string;
}): string {
  const displayId = escapeTelegramHtml(
    params.linkLabel || formatDisplaySignalId(params.signalId)
  );
  const sourceText = escapeTelegramHtml(params.sourceLabel || SERVER_BOT_SOURCE_TAG);
  const safeUrl = escapeTelegramHtml(params.signalUrl);
  return (
    `🤖 <b>${BOT_DISPLAY_NAME}</b>\n` +
    `📡 ${sourceText} | Signal: <a href="${safeUrl}"><b>${displayId}</b></a>\n` +
    `━━━━━━━━━━━━━━━━`
  );
}

/**
 * Builds standardized HTML Telegram messages + inline deep-link button for all
 * 24/7 Server Bot alert lifecycle events (New Signal, TP1, TP2, TP3, BE, SL, Stale).
 */
export function formatServerBotTelegramMessage(input: TelegramTemplateInput): {
  html: string;
  signalUrl: string;
  telegramMsgUrl: string | null;
  displayId: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
} {
  const pairLabel = escapeTelegramHtml(
    input.symbol.endsWith('USDT') ? input.symbol.replace(/USDT$/, '/USDT') : input.symbol
  );
  const tf = escapeTelegramHtml(String(input.timeframe || '15m'));
  const dir = input.direction === 'SHORT' ? 'SHORT' : 'LONG';
  const dirBadge = dir === 'LONG' ? '🟢 LONG' : '🔴 SHORT';
  const lev = Math.max(1, Math.round(Number(input.leverage) || 1));
  const entryStr = formatTelegramPrice(input.entryPrice);
  const slStr = formatTelegramPrice(input.stopLoss);
  const defaultTab =
    input.deepLinkTab ||
    (input.event === 'SL_HIT' || input.event === 'STALE_TRADE' ? 'portfolio' : 'signals');
  const signalUrl = buildSignalDeepLink(input.id, {
    tab: defaultTab,
    baseUrl: input.baseUrl,
  });
  const isFollowUp = input.event !== 'NEW_SIGNAL';
  const telegramMsgUrl = isFollowUp
    ? buildTelegramMessageLink({
        telegramMessageId: input.telegramMessageId,
        chatId: input.chatId,
        channelUsername: input.channelUsername,
      })
    : null;
  const displayId = formatDisplaySignalId(input.id);
  const cleanRawId = String(input.id || '').trim().replace(/^#/, '');
  const header = buildSignalTelegramHeader({
    signalId: input.id,
    signalUrl: telegramMsgUrl || signalUrl,
    sourceLabel: input.sourceLabel || SERVER_BOT_SOURCE_TAG,
    linkLabel: telegramMsgUrl ? `#${cleanRawId}` : displayId,
  });

  const beSuffix = input.slTrailedToBreakeven ? ' (Moved to BE ✓)' : '';
  let body = '';

  switch (input.event) {
    case 'NEW_SIGNAL': {
      const tierLabel = input.signalTier === 'SNIPER' ? '⚡ SNIPER' : '🎯 HIGH-PROB';
      const tp1Val = input.tp1 ?? input.targetPrice ?? input.entryPrice;
      const tp2Val = input.tp2 ?? tp1Val;
      const tp1Roi = Number.isFinite(input.tp1RoiPct) ? Number(input.tp1RoiPct) : 10;
      const conf = Math.round(Number(input.confidence) || 0);
      body =
        `🚀 <b>NEW SIGNAL — ${pairLabel}</b> (${tf} • ${dir} ${lev}x)\n` +
        `${dirBadge} | ${tierLabel} | Confidence: <b>${conf}%</b>\n` +
        `📍 Original Entry: <code>$${entryStr}</code>\n` +
        `🎯 TP1 (+${tp1Roi.toFixed(1)}% ROI): <code>$${formatTelegramPrice(tp1Val)}</code>\n` +
        `💰 TP2: <code>$${formatTelegramPrice(tp2Val)}</code>\n` +
        `🛡 Stop Loss: <code>$${slStr}</code>` +
        (input.formattedDhakaTime
          ? `\n🕒 Time: ${escapeTelegramHtml(input.formattedDhakaTime)} (BST)`
          : '');
      break;
    }
    case 'TP1_HIT':
    case 'TP2_HIT':
    case 'TP3_HIT': {
      const tpNum = input.event === 'TP1_HIT' ? 1 : input.event === 'TP2_HIT' ? 2 : 3;
      const px =
        input.targetPrice ??
        (tpNum === 1 ? input.tp1 : tpNum === 2 ? input.tp2 : input.tp3) ??
        input.entryPrice;
      const computedRoi =
        Number.isFinite(input.roiPct)
          ? Number(input.roiPct)
          : Math.abs(((px - input.entryPrice) / Math.max(1e-9, input.entryPrice)) * 100 * lev);
      body =
        `🎯 <b>TP${tpNum} HIT! — ${pairLabel}</b> (${tf} • ${dir} ${lev}x)\n` +
        `📍 Original Entry: <code>$${entryStr}</code>\n` +
        `💰 Target Price: <code>$${formatTelegramPrice(px)}</code> (<b>+${Math.abs(computedRoi).toFixed(1)}% ROI</b>)\n` +
        `🛡 Stop Loss: <code>$${slStr}</code>${beSuffix || ' (Moved to BE ✓)'}`;
      break;
    }
    case 'BE_ACTIVATED': {
      const mfe = Number(input.maxFavorableExcursionPct ?? 0);
      body =
        `🛡 <b>BREAKEVEN SL ACTIVATED — ${pairLabel}</b> (${tf} • ${dir} ${lev}x)\n` +
        `📍 Original Entry: <code>$${entryStr}</code>\n` +
        `✅ Status: <b>0.0% Risk Locked (Moved to BE ✓)</b>\n` +
        `🛡 Active Stop Loss: <code>$${slStr}</code>\n` +
        `📈 Peak MFE: <b>+${mfe.toFixed(2)}%</b>`;
      break;
    }
    case 'SL_HIT': {
      const hitPx = input.targetPrice ?? input.stopLoss;
      const roiLoss = Number.isFinite(input.roiPct)
        ? -Math.abs(Number(input.roiPct))
        : -Math.abs(((hitPx - input.entryPrice) / Math.max(1e-9, input.entryPrice)) * 100 * lev);
      const mfe = Number(input.maxFavorableExcursionPct ?? 0);
      body =
        `🛑 <b>SL HIT — ${pairLabel}</b> (${tf} • ${dir} ${lev}x)\n` +
        `📍 Original Entry: <code>$${entryStr}</code>\n` +
        `💥 SL Hit Price: <code>$${formatTelegramPrice(hitPx)}</code> (<b>${roiLoss.toFixed(1)}% ROI</b>)\n` +
        `🛡 Stop Loss: <code>$${slStr}</code>${beSuffix}\n` +
        `📊 Peak MFE: +${mfe.toFixed(2)}% • Post-Mortem Recorded`;
      break;
    }
    case 'STALE_TRADE': {
      const ageLabel = escapeTelegramHtml(input.ageHours || '6.0');
      const reasonText = escapeTelegramHtml(input.reason || 'EARLY_EXIT / STALE_TRADE');
      body =
        `⏳ <b>EARLY EXIT / STALE TRADE — ${pairLabel}</b> (${tf} • ${dir} ${lev}x)\n` +
        `📍 Original Entry: <code>$${entryStr}</code>\n` +
        `⏱ Open Time: <b>${ageLabel}h</b> (> 24 bars without TP1)\n` +
        `🛡 Tightened SL: <code>$${slStr}</code>${beSuffix}\n` +
        `📌 Status: <code>${reasonText}</code>`;
      break;
    }
  }

  return {
    html: `${header}\n${body}`,
    signalUrl,
    telegramMsgUrl,
    displayId,
    replyMarkup: buildTelegramInlineKeyboard(
      signalUrl,
      '📊 Open Signal in App',
      telegramMsgUrl
    ),
  };
}

export interface ParsedDeepLinkParams {
  tab: string | null;
  signalId: string | null;
}

export function extractUrlDeepLinkParams(search: string): ParsedDeepLinkParams {
  try {
    const params = new URLSearchParams(search || '');
    const rawTab = (params.get('tab') || '').trim().toLowerCase();
    const rawSignalId = (params.get('signalId') || params.get('signal') || '').trim();
    return {
      tab: rawTab || null,
      signalId: rawSignalId || null,
    };
  } catch {
    return { tab: null, signalId: null };
  }
}

export function matchesDeepLinkSignalId(candidateId: string, requestedId: string): boolean {
  const cand = String(candidateId || '').trim();
  const req = String(requestedId || '').trim();
  if (!cand || !req) return false;
  if (cand === req || cand.toLowerCase() === req.toLowerCase()) return true;
  if (formatDisplaySignalId(cand).toLowerCase() === req.toLowerCase()) return true;
  if (formatDisplaySignalId(cand).replace(/^#/, '').toLowerCase() === req.replace(/^#/, '').toLowerCase()) {
    return true;
  }
  return false;
}
