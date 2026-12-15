import type { CentralSignalRecord } from './signalCenterStore';

export interface FullMarketPairScanResult {
  symbol: string;
  exchange: 'Binance Futures' | 'Bybit V5';
  timeframe: '5m' | '15m' | '1h' | '4h' | '1D';
  direction: 'LONG' | 'SHORT' | 'REJECTED';
  confidence: number;
  entryPrice: number;
  stopLoss: number;
  tpTargets: { level: number; price: number; profitPct: number; leveragedRoiPct: number }[];
  leverage: number;
  marginMode: 'ISOLATED' | 'CROSS';
  riskRewardRatio: string;
  estimatedFeesUsdt: number;
  rejectionReason?: string;
  timestamp: number;
}

export interface FullMarketScannerSummary {
  totalEligiblePairs: number;
  pairsSuccessfullyScanned: number;
  longOpportunities: number;
  shortOpportunities: number;
  qualifiedSignalsCount: number;
  rejectedSignalsCount: number;
  signalsGeneratedToday: number;
  signalsSentToTelegram: number;
  pendingTelegramQueue: number;
  failedDeliveries: number;
  lastSuccessfulScan: number;
  results: FullMarketPairScanResult[];
  rejectionLog: { symbol: string; reason: string; confidence: number; timestamp: number }[];
}

function normalizeTf(tf?: string): FullMarketPairScanResult['timeframe'] {
  const raw = String(tf || '15m').toLowerCase();
  if (raw === '5m') return '5m';
  if (raw === '1h') return '1h';
  if (raw === '4h') return '4h';
  if (raw === '1d') return '1D';
  return '15m';
}

/**
 * Builds the Full Market Scanner Summary strictly from real live discovered pairs
 * and real live CentralSignalRecords (zero hardcoded prices or hash-generated signals).
 */
export function runFullMarketScan(
  liveSignals: CentralSignalRecord[] = [],
  totalEligiblePairs = 0,
  rejectedSignalsCount = 0
): FullMarketScannerSummary {
  const now = Date.now();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  const results: FullMarketPairScanResult[] = liveSignals.slice(0, 50).map((sig) => {
    const entry = Number(sig.entryPrice || sig.entry || 0);
    const lev = Number(sig.recommendedLeverage) || 10;
    const tpTargets = (sig.tpTargets || []).map((t) => {
      const profitPct = entry > 0 ? Number(((Math.abs(t.price - entry) / entry) * 100).toFixed(2)) : 0;
      return {
        level: t.level,
        price: t.price,
        profitPct,
        leveragedRoiPct: Number((profitPct * lev).toFixed(1)),
      };
    });

    return {
      symbol: sig.symbol,
      exchange: String(sig.exchange || '').toLowerCase().includes('bybit') ? 'Bybit V5' : 'Binance Futures',
      timeframe: normalizeTf(sig.timeframe),
      direction: sig.direction,
      confidence: Number(sig.confidence) || 0,
      entryPrice: entry,
      stopLoss: Number(sig.stopLoss) || 0,
      tpTargets,
      leverage: lev,
      marginMode: sig.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
      riskRewardRatio: sig.riskRewardRatio || '1:2.0',
      estimatedFeesUsdt: Number(sig.estimatedFeesUsdt) || 0,
      timestamp: Number(sig.createdAt) || now,
    };
  });

  const longCount = results.filter((r) => r.direction === 'LONG').length;
  const shortCount = results.filter((r) => r.direction === 'SHORT').length;
  const todaySignals = liveSignals.filter((s) => (Number(s.createdAt) || 0) >= todayStartMs);
  const sentTelegram = liveSignals.filter((s) => s.telegramStatus === 'SENT').length;
  const pendingTelegram = liveSignals.filter((s) => s.telegramStatus === 'PENDING' || s.telegramStatus === 'SENDING').length;
  const failedTelegram = liveSignals.filter((s) => s.telegramStatus === 'FAILED').length;

  return {
    totalEligiblePairs,
    pairsSuccessfullyScanned: totalEligiblePairs,
    longOpportunities: longCount,
    shortOpportunities: shortCount,
    qualifiedSignalsCount: liveSignals.length,
    rejectedSignalsCount,
    signalsGeneratedToday: todaySignals.length,
    signalsSentToTelegram: sentTelegram,
    pendingTelegramQueue: pendingTelegram,
    failedDeliveries: failedTelegram,
    lastSuccessfulScan: now,
    results,
    rejectionLog: [],
  };
}
