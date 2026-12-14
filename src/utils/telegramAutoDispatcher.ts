export interface TelegramSignalMessageParams {
  signalId: string;
  symbol: string;
  exchange: 'BINANCE' | 'BYBIT';
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entryMin: number;
  entryMax: number;
  stopLoss: number;
  marginMode: 'ISOLATED' | 'CROSS';
  leverage: number; // 1x - 5x
  tpTargets: { level: number; price: number; profitPct: number; leveragedRoiPct: number; netProfitUsdt: number }[];
  riskRewardRatio: string;
  estimatedFeesUsdt: number;
  estimatedRiskUsdt: number;
  estimatedProfitUsdt: number;
  aiConsensus: string;
  confidence: number;
  timestamp: number;
}

export interface TelegramQueueItem {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  confidence: number;
  message: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  retryCount: number;
  lastAttemptTimestamp?: number;
  error?: string;
  createdAt: number;
}

export function formatBrandedTelegramSignal(params: TelegramSignalMessageParams): string {
  const {
    signalId,
    symbol,
    exchange,
    direction,
    timeframe,
    entryMin,
    entryMax,
    stopLoss,
    marginMode,
    leverage,
    tpTargets,
    riskRewardRatio,
    estimatedFeesUsdt,
    estimatedRiskUsdt,
    estimatedProfitUsdt,
    aiConsensus,
    confidence,
    timestamp,
  } = params;

  const tpsFormatted = tpTargets.map(tp => 
    `🎯 <b>TP${tp.level}:</b> <code>$${tp.price.toFixed(3)}</code>\n` +
    `• Profit: <code>+${tp.profitPct}%</code> | ROI: <code>+${tp.leveragedRoiPct}%</code>`
  ).join('\n\n');

  return (
    `━━━━━━━━━━━━━━━━━━\n` +
    `<b>ASRAFUL CRYPTO SIGNAL BOT</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n\n` +
    `🪙 <b>PAIR:</b> <code>${symbol}</code>\n` +
    `📊 <b>EXCHANGE:</b> ${exchange}\n` +
    `📈 <b>DIRECTION:</b> <b>${direction}</b>\n` +
    `⏱ <b>TIMEFRAME:</b> ${timeframe}\n\n` +
    `💰 <b>ENTRY ZONE:</b>\n` +
    `<code>$${entryMin.toFixed(2)} – $${entryMax.toFixed(2)}</code>\n\n` +
    `⚙️ <b>MARGIN:</b> ${marginMode}\n` +
    `🚀 <b>RECOMMENDED LEVERAGE:</b> ${leverage}x\n\n` +
    `🛑 <b>STOP LOSS:</b>\n` +
    `<code>$${stopLoss.toFixed(3)}</code>\n\n` +
    `🎯 <b>TAKE PROFIT TARGETS:</b>\n\n` +
    `${tpsFormatted}\n\n` +
    `📊 <b>RISK METRICS:</b>\n` +
    `• Risk/Reward Ratio: <b>${riskRewardRatio}</b>\n` +
    `• Estimated Fees: <b>$${estimatedFeesUsdt.toFixed(2)}</b>\n` +
    `• Estimated Risk: <b>$${estimatedRiskUsdt.toFixed(2)}</b>\n` +
    `• Estimated Profit: <b>$${estimatedProfitUsdt.toFixed(2)}</b>\n` +
    `• Signal Confidence: <b>${confidence}%</b>\n` +
    `• AI Consensus: <b>${aiConsensus}</b>\n\n` +
    `🧠 <b>MARKET ANALYSIS:</b>\n` +
    `• Multi-Agent SMC & Quant Confluence Confirmed\n\n` +
    `⏳ <b>SIGNAL ID:</b> <code>${signalId}</code>\n` +
    `🕒 <b>Timestamp:</b> <code>${new Date(timestamp).toUTCString()}</code>\n` +
    `━━━━━━━━━━━━━━━━━━`
  );
}

export async function dispatchTelegramQueueItem(item: TelegramQueueItem, botToken: string, chatId: string): Promise<{ success: boolean; error?: string; data?: any }> {
  if (!botToken || !chatId) {
    return { success: false, error: 'Telegram Bot Token or Chat ID is not configured.' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: item.message,
        parse_mode: 'HTML',
      }),
    });

    const data = await res.json();
    if (!data.ok) {
      return { success: false, error: data.description || 'Telegram API error response.' };
    }

    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error connecting to Telegram API.' };
  }
}

export async function dispatchTelegramSignal(params: TelegramSignalMessageParams, botToken: string, chatId: string): Promise<{ success: boolean; error?: string; data?: any }> {
  if (!botToken || !chatId || botToken.trim() === '' || chatId.trim() === '') {
    return { success: false, error: 'Telegram Bot Token or Chat ID is not configured.' };
  }

  // 1. Validate confidence >= 80%
  if (params.confidence < 80) {
    return { success: false, error: `Signal rejected: Confidence ${params.confidence}% is below 80% minimum threshold.` };
  }

  // 2. Validate leverage <= 5x
  if (params.leverage > 5) {
    return { success: false, error: `Signal rejected: Leverage ${params.leverage}x exceeds absolute 5x hard limit.` };
  }

  const message = formatBrandedTelegramSignal(params);
  const queueItem: TelegramQueueItem = {
    id: params.signalId,
    symbol: params.symbol,
    direction: params.direction,
    confidence: params.confidence,
    message,
    status: 'PENDING',
    retryCount: 0,
    createdAt: params.timestamp,
  };

  return await dispatchTelegramQueueItem(queueItem, botToken, chatId);
}
