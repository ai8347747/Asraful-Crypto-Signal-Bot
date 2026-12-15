/**
 * Per-Coin Adaptive Performance Memory & Confluence Thresholds
 * Tracks win rate per trading pair over its last 5 closed signals.
 * If win rate drops below 40%, automatically raises the required confluence threshold to 85% until recovery.
 */

import { CentralSignalRecord } from './signalCenterStore';

export const PER_COIN_PERFORMANCE_STORAGE_KEY = 'asraful_per_coin_performance_v1';

export interface PerCoinStats {
  symbol: string;
  totalClosed: number;
  tpHits: number;
  slHits: number;
  winRatePct: number;
  recentOutcomes: ('TP' | 'SL')[];
}

export function loadPerCoinStats(): Record<string, ('TP' | 'SL')[]> {
  try {
    const raw = localStorage.getItem(PER_COIN_PERFORMANCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ('TP' | 'SL')[]>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function savePerCoinStats(map: Record<string, ('TP' | 'SL')[]>): void {
  try {
    localStorage.setItem(PER_COIN_PERFORMANCE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/**
 * Reconciles and updates per-coin outcomes from active/closed signal records.
 */
export function updatePerCoinMemoryWithSignals(signals: CentralSignalRecord[]): void {
  const map: Record<string, ('TP' | 'SL')[]> = {};

  // Sort signals chronologically
  const sorted = [...signals].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const sig of sorted) {
    if (!sig.symbol) continue;
    const sym = sig.symbol.toUpperCase();
    const hitTps = (sig.tpTargets || []).filter((t) => Boolean(t.hit)).length;
    let outcome: 'TP' | 'SL' | null = null;
    if (sig.signalStatus === 'TP HIT' || hitTps > 0) outcome = 'TP';
    else if (sig.signalStatus === 'SL HIT') outcome = 'SL';

    if (!outcome) continue;
    if (!map[sym]) map[sym] = [];
    // Keep last 10 outcomes
    map[sym].push(outcome);
    if (map[sym].length > 10) {
      map[sym].shift();
    }
  }

  savePerCoinStats(map);
}

/**
 * Returns required confluence threshold for a specific symbol based on its last 5 closed signals.
 * If win rate < 40% over last 5 closed signals, returns 85%. Otherwise returns defaultThreshold (e.g. 74 or 80).
 */
export function getPerCoinRequiredConfluence(symbol: string, defaultThreshold = 80): {
  requiredConfluence: number;
  winRatePct: number | null;
  recentOutcomesCount: number;
  isPenaltyActive: boolean;
} {
  const sym = symbol.toUpperCase();
  const historyMap = loadPerCoinStats();
  const outcomes = historyMap[sym] || [];

  if (outcomes.length === 0) {
    return {
      requiredConfluence: defaultThreshold,
      winRatePct: null,
      recentOutcomesCount: 0,
      isPenaltyActive: false,
    };
  }

  const last5 = outcomes.slice(-5);
  const total = last5.length;
  const tpCount = last5.filter((o) => o === 'TP').length;
  const winRatePct = total > 0 ? (tpCount / total) * 100 : 50;

  // If total closed >= 3 and win rate < 40%, enforce 85% confluence threshold
  const isPenaltyActive = total >= 3 && winRatePct < 40.0;
  const requiredConfluence = isPenaltyActive ? 85 : defaultThreshold;

  return {
    requiredConfluence,
    winRatePct: Number(winRatePct.toFixed(1)),
    recentOutcomesCount: total,
    isPenaltyActive,
  };
}
