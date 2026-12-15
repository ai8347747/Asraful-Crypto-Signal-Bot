import { fetchMultiExchangeKlines } from '../services/multiExchangeFeed';
import { TechnicalCandle, calculateCvdAndObv } from './technicalEngine';
import { CentralSignalRecord } from './signalCenterStore';

export interface ActiveTradeOrderflowAlert {
  signalId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  cvdDeltaPct: number;
  prevCvdDeltaPct: number;
  vpinPct: number;
  vpinDominantSide: 'BUYING' | 'SELLING' | 'BALANCED';
  cvdTriggered: boolean;
  cvdFlippedFromSupporting: boolean;
  vpinTriggered: boolean;
  triggered: boolean;
  severity: 'CRITICAL' | 'WARNING' | 'SAFE';
  headline: string;
  reasons: string[];
  updatedAt: number;
}

export const CVD_FLIP_THRESHOLD_PCT = 10;
export const VPIN_TOXIC_THRESHOLD_PCT = 58;

interface CachedSymbolOrderflow {
  cvdDeltaPct: number;
  prevCvdDeltaPct: number;
  vpinPct: number;
  vpinDominantSide: 'BUYING' | 'SELLING' | 'BALANCED';
  fetchedAt: number;
}

const symbolOrderflowCache = new Map<string, CachedSymbolOrderflow>();
const CACHE_TTL_MS = 15_000;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes live CVD % (current vs prior window) and 20-bar VPIN % strictly from real exchange candles.
 */
export function computeLiveCvdAndVpinFromCandles(candles: TechnicalCandle[]): {
  cvdDeltaPct: number;
  prevCvdDeltaPct: number;
  vpinPct: number;
  vpinDominantSide: 'BUYING' | 'SELLING' | 'BALANCED';
} {
  if (!candles || candles.length < 12) {
    return {
      cvdDeltaPct: 0,
      prevCvdDeltaPct: 0,
      vpinPct: 0,
      vpinDominantSide: 'BALANCED',
    };
  }

  // Include live forming candle for real-time emergency responsiveness
  const currentCvd = calculateCvdAndObv(candles);
  const priorSlice = candles.slice(0, Math.max(8, candles.length - 3));
  const priorCvd = calculateCvdAndObv(priorSlice);

  // Live 20-bar VPIN (Volume-Synchronized Probability of Informed Trading)
  const recent = candles.slice(-20);
  let imbSum = 0;
  let volSum = 0;
  let recentBuyVol = 0;
  let recentSellVol = 0;
  const recentDirStart = Math.max(0, recent.length - 6);

  recent.forEach((c, idx) => {
    const rng = Math.max(1e-9, c.high - c.low);
    const buyRatio = clamp((c.close - c.low) / rng, 0.05, 0.95);
    const buyV = c.volume * buyRatio;
    const sellV = c.volume * (1 - buyRatio);
    imbSum += Math.abs(buyV - sellV);
    volSum += c.volume;
    if (idx >= recentDirStart) {
      recentBuyVol += buyV;
      recentSellVol += sellV;
    }
  });

  const vpinPct = Number(
    clamp(volSum > 0 ? (imbSum / volSum) * 100 : 0, 10, 95).toFixed(1)
  );
  const recentTotal = recentBuyVol + recentSellVol;
  const buyShare = recentTotal > 0 ? recentBuyVol / recentTotal : 0.5;
  const vpinDominantSide: 'BUYING' | 'SELLING' | 'BALANCED' =
    buyShare >= 0.525 ? 'BUYING' : buyShare <= 0.475 ? 'SELLING' : 'BALANCED';

  return {
    cvdDeltaPct: currentCvd.cvdDeltaPct,
    prevCvdDeltaPct: priorCvd.cvdDeltaPct,
    vpinPct,
    vpinDominantSide,
  };
}

/**
 * Extracts initial entry CVD % from the signal's stored entryIndicatorSnapshot if present.
 */
function extractEntryCvdPct(signal: CentralSignalRecord): number | null {
  const cvdSnap = signal.entryIndicatorSnapshot?.find((item) => item.id === 'cvd_obv');
  if (!cvdSnap) return null;
  const match = cvdSnap.reading.match(/\(([+-]?\d+(?:\.\d+)?)%\)/);
  if (!match) return null;
  const val = parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Evaluates emergency CVD-Flip & Toxic VPIN warning for a single active trade.
 */
export function evaluateActiveTradeOrderflowAlert(params: {
  signal: CentralSignalRecord;
  cvdDeltaPct: number;
  prevCvdDeltaPct: number;
  vpinPct: number;
  vpinDominantSide: 'BUYING' | 'SELLING' | 'BALANCED';
  updatedAt?: number;
}): ActiveTradeOrderflowAlert {
  const {
    signal,
    cvdDeltaPct,
    prevCvdDeltaPct,
    vpinPct,
    vpinDominantSide,
    updatedAt = Date.now(),
  } = params;

  const isShort = signal.direction === 'SHORT';
  const isLong = signal.direction === 'LONG';
  const entryCvd = extractEntryCvdPct(signal);
  const refPrevCvd =
    entryCvd !== null && ((isShort && entryCvd < 0) || (!isShort && entryCvd > 0))
      ? entryCvd
      : prevCvdDeltaPct;

  // 1. CVD-Flip / Opposing Flow Check:
  const cvdTriggered = isShort
    ? cvdDeltaPct > CVD_FLIP_THRESHOLD_PCT
    : cvdDeltaPct < -CVD_FLIP_THRESHOLD_PCT;

  const cvdFlippedFromSupporting = isShort
    ? refPrevCvd <= 0 && cvdDeltaPct > CVD_FLIP_THRESHOLD_PCT
    : refPrevCvd >= 0 && cvdDeltaPct < -CVD_FLIP_THRESHOLD_PCT;

  // 2. Toxic VPIN Check (> 58% toxic opposing pressure):
  const vpinOpposingFlow = isShort
    ? vpinDominantSide === 'BUYING' || cvdDeltaPct > 0
    : vpinDominantSide === 'SELLING' || cvdDeltaPct < 0;
  const vpinTriggered = vpinPct > VPIN_TOXIC_THRESHOLD_PCT && vpinOpposingFlow;

  // 3. Active LONG Dump Protection (Basis backwardation < -0.05% or BTC drop < -1.0%)
  const basisStr = signal.telemetry?.basisPct;
  const basisNum = basisStr ? parseFloat(basisStr) : null;
  const basisBackwardation = isLong && typeof basisNum === 'number' && Number.isFinite(basisNum) && basisNum < -0.05;

  const btcLine = signal.telemetry?.btcDominance || '';
  const btcDropMatch = btcLine.match(/(-?[\d.]+)%/);
  const btcChangeNum = btcDropMatch ? parseFloat(btcDropMatch[1]) : 0;
  const btcDumpActive = isLong && btcChangeNum <= -1.0;

  const dumpProtectionTriggered = isLong && (basisBackwardation || btcDumpActive);

  const triggered = cvdTriggered || vpinTriggered || dumpProtectionTriggered;
  const reasons: string[] = [];

  if (cvdTriggered) {
    if (isShort) {
      reasons.push(
        cvdFlippedFromSupporting
          ? `CVD flipped ${refPrevCvd.toFixed(1)}% → +${cvdDeltaPct.toFixed(1)}% (> +${CVD_FLIP_THRESHOLD_PCT}% aggressive buying)`
          : `CVD surged to +${cvdDeltaPct.toFixed(1)}% (> +${CVD_FLIP_THRESHOLD_PCT}% against SHORT)`
      );
    } else {
      reasons.push(
        cvdFlippedFromSupporting
          ? `CVD flipped +${refPrevCvd.toFixed(1)}% → ${cvdDeltaPct.toFixed(1)}% (< -${CVD_FLIP_THRESHOLD_PCT}% aggressive selling)`
          : `CVD dropped to ${cvdDeltaPct.toFixed(1)}% (< -${CVD_FLIP_THRESHOLD_PCT}% against LONG)`
      );
    }
  }

  if (vpinTriggered) {
    reasons.push(
      isShort
        ? `VPIN ${vpinPct.toFixed(1)}% (> ${VPIN_TOXIC_THRESHOLD_PCT}% toxic buying pressure)`
        : `VPIN ${vpinPct.toFixed(1)}% (> ${VPIN_TOXIC_THRESHOLD_PCT}% toxic selling pressure)`
    );
  }

  if (dumpProtectionTriggered) {
    if (basisBackwardation) {
      reasons.push(`Spot-Perp basis flipped into Backwardation (${basisNum!.toFixed(3)}% < -0.05%)`);
    }
    if (btcDumpActive) {
      reasons.push(`BTC dropped ${btcChangeNum.toFixed(1)}% (< -1.0%) during active trade window`);
    }
  }

  const headline = dumpProtectionTriggered ? 'Early Exit / Reversal Alert' : 'CVD/VPIN Reversal Warning';
  const severity: 'CRITICAL' | 'WARNING' | 'SAFE' =
    dumpProtectionTriggered || (cvdTriggered && vpinTriggered)
      ? 'CRITICAL'
      : triggered
      ? Math.abs(cvdDeltaPct) >= 20 || vpinPct >= 68
        ? 'CRITICAL'
        : 'WARNING'
      : 'SAFE';

  return {
    signalId: signal.id,
    symbol: signal.symbol.toUpperCase(),
    direction: signal.direction,
    cvdDeltaPct,
    prevCvdDeltaPct: refPrevCvd,
    vpinPct,
    vpinDominantSide,
    cvdTriggered,
    cvdFlippedFromSupporting,
    vpinTriggered,
    triggered,
    severity,
    headline,
    reasons,
    updatedAt,
  };
}

/**
 * Fetches live 15m exchange candles (deduplicated & cached for 15s) and evaluates
 * CVD/VPIN emergency warnings for all currently active open trades.
 */
export async function pollActiveTradesOrderflowAlerts(
  activeSignals: CentralSignalRecord[]
): Promise<Record<string, ActiveTradeOrderflowAlert>> {
  const results: Record<string, ActiveTradeOrderflowAlert> = {};
  if (!activeSignals.length) return results;

  // Deduplicate exchange candle requests by symbol + timeframe (cap to 12 most recent active signals)
  const capped = activeSignals.slice(0, 12);
  const uniqueKeys = new Map<string, { symbol: string; timeframe: string }>();
  for (const sig of capped) {
    const sym = sig.symbol.toUpperCase();
    const tf = sig.timeframe || '15m';
    const key = `${sym}_${tf}`;
    if (!uniqueKeys.has(key)) {
      uniqueKeys.set(key, { symbol: sym, timeframe: tf });
    }
  }

  const now = Date.now();
  await Promise.all(
    Array.from(uniqueKeys.entries()).map(async ([key, { symbol, timeframe }]) => {
      const cached = symbolOrderflowCache.get(key);
      if (cached && now - cached.fetchedAt < CACHE_TTL_MS) return;

      try {
        const res = await fetchMultiExchangeKlines(symbol, timeframe, 'AUTO', undefined, 0.03, 45);
        if (res.candles && res.candles.length >= 12) {
          const metrics = computeLiveCvdAndVpinFromCandles(res.candles);
          symbolOrderflowCache.set(key, {
            ...metrics,
            fetchedAt: Date.now(),
          });
        }
      } catch {
        // Keep previous cached reading if transient network hiccup occurs
      }
    })
  );

  for (const sig of capped) {
    const sym = sig.symbol.toUpperCase();
    const tf = sig.timeframe || '15m';
    const key = `${sym}_${tf}`;
    const metrics = symbolOrderflowCache.get(key);
    if (!metrics) continue;

    results[sig.id] = evaluateActiveTradeOrderflowAlert({
      signal: sig,
      cvdDeltaPct: metrics.cvdDeltaPct,
      prevCvdDeltaPct: metrics.prevCvdDeltaPct,
      vpinPct: metrics.vpinPct,
      vpinDominantSide: metrics.vpinDominantSide,
      updatedAt: metrics.fetchedAt,
    });
  }

  return results;
}
