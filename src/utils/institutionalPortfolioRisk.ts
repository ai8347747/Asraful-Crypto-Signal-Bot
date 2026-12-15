/**
 * Institutional Portfolio-Level Risk Controls, Liquidity Filtering, & Scaled Profit Protection:
 * 1. Macro Volatility Circuit Breaker (BTC Shock Cooldown).
 * 2. Liquidity & Concurrent Position Cap ($30M min 24h volume, max 5 active signals).
 * 3. Scaled Partial Profit & Early Breakeven Lock (+0.8% or 50% to TP1 -> 50% partial profit + SL to Breakeven).
 * 4. Low-Liquidity Weekend / Off-Hours Guard (Sat-Sun UTC -> +5% min confluence threshold).
 */

import { CentralSignalRecord } from './signalCenterStore';
import { ScanCandle } from './liveMultiCoinScanner';

let btcShockCooldownUntil = 0;

export function checkBtcShockCooldown(btcCandles15m?: ScanCandle[]): { isCooldownActive: boolean; reason?: string } {
  const now = Date.now();
  if (now < btcShockCooldownUntil) {
    const remainingMins = Math.ceil((btcShockCooldownUntil - now) / 60000);
    return {
      isCooldownActive: true,
      reason: `Macro Volatility Circuit Breaker Active: BTC shock detected — new altcoin signals paused for ${remainingMins}m.`,
    };
  }

  if (btcCandles15m && btcCandles15m.length >= 2) {
    const closed = btcCandles15m.slice(0, -1);
    const last = closed[closed.length - 1];
    const prev = closed[closed.length - 2];
    if (last && prev && prev.close > 0) {
      const btcMovePct = ((last.close - prev.close) / prev.close) * 100;
      if (Math.abs(btcMovePct) >= 1.2) {
        btcShockCooldownUntil = now + 30 * 60 * 1000; // 30 minutes cooldown
        return {
          isCooldownActive: true,
          reason: `Macro Volatility Circuit Breaker Tripped: BTC 15m candle moved ${btcMovePct > 0 ? '+' : ''}${btcMovePct.toFixed(2)}% (>= ±1.2% threshold) — 30m high-volatility cooldown activated.`,
        };
      }
    }
  }

  return { isCooldownActive: false };
}

export function isWeekendOffHours(): boolean {
  const now = new Date();
  const day = now.getUTCDay(); // 0 = Sunday, 6 = Saturday
  return day === 0 || day === 6;
}

export function getAdjustedMinConfluence(baseThreshold: number): number {
  // Low-Liquidity Weekend / Off-Hours Guard: raise minimum required confluence by +5% on Sat-Sun UTC
  if (isWeekendOffHours()) {
    return Math.min(95, baseThreshold + 5);
  }
  return baseThreshold;
}

export function passesLiquidityFilter(quoteVolume24h: number): boolean {
  // Require 24h USDT volume >= $30M
  return quoteVolume24h >= 30_000_000;
}

export function enforceConcurrentPositionCap(activeSignals: CentralSignalRecord[]): CentralSignalRecord[] {
  // Cap maximum simultaneous active signals to 5 highest-conviction setups
  if (activeSignals.length <= 5) return activeSignals;
  const sorted = [...activeSignals].sort((a, b) => b.confidence - a.confidence);
  return sorted.slice(0, 5);
}

export function evaluateScaledPartialProfitAndBreakeven(params: {
  signal: CentralSignalRecord;
  livePrice: number;
}): { shouldLockBreakeven: boolean; shouldTakePartial: boolean; updateMessage?: string } {
  const { signal, livePrice } = params;
  const isLong = signal.direction === 'LONG';
  const entry = signal.entryPrice;
  const tp1 = signal.tp1 || (signal.tpTargets && signal.tpTargets[0]?.price) || (isLong ? entry * 1.015 : entry * 0.985);

  const priceMovePct = isLong ? ((livePrice - entry) / entry) * 100 : ((entry - livePrice) / entry) * 100;
  const tp1Distance = Math.abs(tp1 - entry);
  const currentDistance = isLong ? livePrice - entry : entry - livePrice;
  const progressToTp1Ratio = tp1Distance > 0 ? currentDistance / tp1Distance : 0;

  // Reaches +0.8% favorable spot move OR 50% of distance to TP1
  const reachedThreshold = priceMovePct >= 0.8 || progressToTp1Ratio >= 0.5;

  if (reachedThreshold && !signal.slTrailedToBreakeven) {
    return {
      shouldLockBreakeven: true,
      shouldTakePartial: true,
      updateMessage: `Scaled Profit Protection: Reached +${priceMovePct.toFixed(2)}% favorable move (${(progressToTp1Ratio * 100).toFixed(0)}% to TP1). Locked in 50% partial profit and trailed Stop Loss to Breakeven ($${entry.toFixed(2)}).`,
    };
  }

  return { shouldLockBreakeven: false, shouldTakePartial: false };
}
