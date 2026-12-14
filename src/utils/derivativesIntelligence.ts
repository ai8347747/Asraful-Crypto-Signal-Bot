export interface LiveDerivativesTelemetryInput {
  livePrice?: number | null;
  openInterestContracts?: number | null;
  openInterestUsd?: number | null;
  oiChange24hPct?: number | null;
  oiChange15mPct?: number | null;
  topTraderLongRatio?: number | null;
  topTraderShortRatio?: number | null;
  retailLongRatio?: number | null;
  retailShortRatio?: number | null;
  fundingRatePct?: number | null;
  nextFundingTimeMs?: number | null;
}

export interface DerivativesIntelligenceData {
  openInterestTotal: number;
  openInterestChange24h: number;
  hasLiveOi: boolean;
  oiInterpretation: string;
  nearestLongLiq: number;
  nearestShortLiq: number;
  longLiqDistancePercent: number;
  shortLiqDistancePercent: number;
  topTraderLongRatio: number;
  topTraderShortRatio: number;
  retailLongRatio: number;
  retailShortRatio: number;
  hasLiveLs: boolean;
  fundingRate: number;
  fundingCountdown: string;
  squeezeRisk: 'SHORT SQUEEZE RISK' | 'LONG SQUEEZE RISK' | 'BALANCED';
  optionsMaxPain: number;
  putCallRatio: number;
}

export function formatFundingCountdown(nextFundingTimeMs?: number | null, nowMs = Date.now()): string {
  let target = typeof nextFundingTimeMs === 'number' && Number.isFinite(nextFundingTimeMs) && nextFundingTimeMs > nowMs
    ? nextFundingTimeMs
    : 0;

  // Deterministic 8-hour Binance Futures settlement schedule (00:00, 08:00, 16:00 UTC) if timestamp not yet loaded
  if (!target) {
    const now = new Date(nowMs);
    const utcHour = now.getUTCHours();
    const nextSlotHour = utcHour < 8 ? 8 : utcHour < 16 ? 16 : 24;
    const nextDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), nextSlotHour, 0, 0, 0)
    );
    target = nextDate.getTime();
  }

  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Fetches live Binance Futures Open Interest, Top Trader & Retail L/S Ratios, Funding Rate,
 * and 24h OI change via our CORS-safe server proxy with direct Binance Futures fallback.
 */
export async function fetchLiveDerivativesSnapshot(rawSymbol: string): Promise<LiveDerivativesTelemetryInput | null> {
  const symbol = String(rawSymbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!symbol || !symbol.endsWith('USDT')) return null;

  const fetchJson = async (url: string, timeoutMs = 4500) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.json();
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  // 1. Primary: CORS-safe server proxy (/api/binance/futures/:symbol)
  const proxyData = await fetchJson(`/api/binance/futures/${encodeURIComponent(symbol)}`, 5000);
  if (proxyData && typeof proxyData === 'object' && !proxyData.error) {
    const oiContracts =
      typeof proxyData.openInterest === 'number' && proxyData.openInterest > 0
        ? proxyData.openInterest
        : null;
    const markPrice =
      typeof proxyData.markPrice === 'number' && proxyData.markPrice > 0
        ? proxyData.markPrice
        : null;
    return {
      livePrice: markPrice,
      openInterestContracts: oiContracts,
      openInterestUsd: oiContracts && markPrice ? oiContracts * markPrice : null,
      oiChange24hPct:
        typeof proxyData.oiChange24hPct === 'number' ? proxyData.oiChange24hPct : null,
      oiChange15mPct:
        typeof proxyData.oiChangePct === 'number' ? proxyData.oiChangePct : null,
      topTraderLongRatio:
        typeof proxyData.topTraderLongRatio === 'number' ? proxyData.topTraderLongRatio : null,
      topTraderShortRatio:
        typeof proxyData.topTraderShortRatio === 'number' ? proxyData.topTraderShortRatio : null,
      retailLongRatio:
        typeof proxyData.retailLongRatio === 'number' ? proxyData.retailLongRatio : null,
      retailShortRatio:
        typeof proxyData.retailShortRatio === 'number' ? proxyData.retailShortRatio : null,
      fundingRatePct:
        typeof proxyData.fundingRate === 'number' ? Number((proxyData.fundingRate * 100).toFixed(4)) : null,
      nextFundingTimeMs:
        typeof proxyData.nextFundingTime === 'number' ? proxyData.nextFundingTime : null,
    };
  }

  // 2. Direct Binance Futures browser fallback
  const [premium, oi, oiHist24h, topLs, globalLs] = await Promise.all([
    fetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`),
    fetchJson(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`),
    fetchJson(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=1h&limit=25`),
    fetchJson(`https://fapi.binance.com/futures/data/topLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=15m&limit=1`),
    fetchJson(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=15m&limit=1`),
  ]);

  const oiContracts = parseFloat(oi?.openInterest);
  const markPrice = parseFloat(premium?.markPrice);
  const fundingRaw = parseFloat(premium?.lastFundingRate);
  const nextFundingTimeMs = Number(premium?.nextFundingTime);

  let oiChange24hPct: number | null = null;
  if (Array.isArray(oiHist24h) && oiHist24h.length >= 2) {
    const prev = parseFloat(oiHist24h[0]?.sumOpenInterest);
    const curr = Number.isFinite(oiContracts) && oiContracts > 0
      ? oiContracts
      : parseFloat(oiHist24h[oiHist24h.length - 1]?.sumOpenInterest);
    if (Number.isFinite(prev) && prev > 0 && Number.isFinite(curr) && curr > 0) {
      oiChange24hPct = Number((((curr - prev) / prev) * 100).toFixed(2));
    }
  }

  const topLongAcc = Array.isArray(topLs) && topLs[0] ? parseFloat(topLs[0].longAccount) : NaN;
  const retailLongAcc = Array.isArray(globalLs) && globalLs[0] ? parseFloat(globalLs[0].longAccount) : NaN;

  const validOi = Number.isFinite(oiContracts) && oiContracts > 0 ? oiContracts : null;
  const validMark = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : null;

  if (!validOi && !Number.isFinite(topLongAcc) && !Number.isFinite(retailLongAcc)) {
    return null;
  }

  const topLongPct = Number.isFinite(topLongAcc) ? Number((topLongAcc * 100).toFixed(1)) : null;
  const retailLongPct = Number.isFinite(retailLongAcc) ? Number((retailLongAcc * 100).toFixed(1)) : null;

  return {
    livePrice: validMark,
    openInterestContracts: validOi,
    openInterestUsd: validOi && validMark ? validOi * validMark : null,
    oiChange24hPct,
    topTraderLongRatio: topLongPct,
    topTraderShortRatio: topLongPct !== null ? Number((100 - topLongPct).toFixed(1)) : null,
    retailLongRatio: retailLongPct,
    retailShortRatio: retailLongPct !== null ? Number((100 - retailLongPct).toFixed(1)) : null,
    fundingRatePct: Number.isFinite(fundingRaw) ? Number((fundingRaw * 100).toFixed(4)) : null,
    nextFundingTimeMs: Number.isFinite(nextFundingTimeMs) && nextFundingTimeMs > 0 ? nextFundingTimeMs : null,
  };
}

/**
 * Computes Options Max Pain dynamically by rounding the live market price
 * to the nearest major option strike increment (no hardcoded $45,800/$46,458 values).
 */
function computeDynamicStrikeMaxPain(symbol: string, livePrice: number): number {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return 0;
  if (symbol === 'BTCUSDT' || livePrice >= 10000) {
    return Math.round(livePrice / 500) * 500;
  }
  if (symbol === 'ETHUSDT' || livePrice >= 500) {
    return Math.round(livePrice / 50) * 50;
  }
  if (livePrice >= 100) return Math.round(livePrice / 5) * 5;
  if (livePrice >= 10) return Math.round(livePrice);
  if (livePrice >= 1) return Number((Math.round(livePrice * 10) / 10).toFixed(2));
  return Number(livePrice.toPrecision(3));
}

export function calculateDerivativesIntelligence(
  symbol: string,
  livePrice: number,
  candles: { high: number; low: number; close: number; volume: number }[],
  liveInput: LiveDerivativesTelemetryInput = {},
  nowMs = Date.now()
): DerivativesIntelligenceData {
  const safePrice =
    typeof liveInput.livePrice === 'number' && Number.isFinite(liveInput.livePrice) && liveInput.livePrice > 0
      ? liveInput.livePrice
      : Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : candles[candles.length - 1]?.close || 0;

  // 1. Real USD Open Interest = live fapi/v1/openInterest contracts * livePrice
  const liveOiContracts =
    typeof liveInput.openInterestContracts === 'number' &&
    Number.isFinite(liveInput.openInterestContracts) &&
    liveInput.openInterestContracts > 0
      ? liveInput.openInterestContracts
      : null;

  const openInterestTotal =
    typeof liveInput.openInterestUsd === 'number' && Number.isFinite(liveInput.openInterestUsd) && liveInput.openInterestUsd > 0
      ? liveInput.openInterestUsd
      : liveOiContracts !== null && safePrice > 0
      ? liveOiContracts * safePrice
      : 0;

  const hasLiveOi = openInterestTotal > 0;

  const oiChange =
    typeof liveInput.oiChange24hPct === 'number' && Number.isFinite(liveInput.oiChange24hPct)
      ? liveInput.oiChange24hPct
      : typeof liveInput.oiChange15mPct === 'number' && Number.isFinite(liveInput.oiChange15mPct)
      ? liveInput.oiChange15mPct
      : 0;

  const recentPriceDeltaPct =
    candles.length >= 20 && candles[candles.length - 20].close > 0 && safePrice > 0
      ? ((safePrice - candles[candles.length - 20].close) / candles[candles.length - 20].close) * 100
      : 0;

  let oiInterpretation = 'Syncing live Binance Futures Open Interest...';
  if (hasLiveOi) {
    if (oiChange > 1.5 && recentPriceDeltaPct >= 0) {
      oiInterpretation = 'New Long Positions Entering - Bullish Trend Continuation';
    } else if (oiChange > 1.5 && recentPriceDeltaPct < 0) {
      oiInterpretation = 'New Short Positions Building - Downside Pressure';
    } else if (oiChange < -1.5 && recentPriceDeltaPct >= 0) {
      oiInterpretation = 'Short Covering Rally - Caution on Chasing';
    } else if (oiChange < -1.5 && recentPriceDeltaPct < 0) {
      oiInterpretation = 'Long Unwinding / Liquidation Flush Active';
    } else {
      oiInterpretation = 'Balanced Open Interest - Awaiting Expansion';
    }
  }

  // 2. Dynamic Liquidation Clusters anchored to live market price & ATR liquidity pool
  let atrPct = 0.012;
  if (candles.length >= 15 && safePrice > 0) {
    let trSum = 0;
    const start = Math.max(1, candles.length - 14);
    for (let i = start; i < candles.length; i++) {
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
      trSum += tr;
    }
    const atr = trSum / Math.max(1, candles.length - start);
    atrPct = Math.min(0.025, Math.max(0.008, atr / safePrice));
  }

  // ~25x–30x high-leverage liquidity pool (~3.5% or 2.8x ATR clamped between 2.4% and 5.2%)
  const liqBandPct = Math.min(0.052, Math.max(0.024, Math.max(0.035, atrPct * 2.8)));
  const nearestLongLiq = safePrice > 0 ? safePrice * (1 - liqBandPct) : 0;
  const nearestShortLiq = safePrice > 0 ? safePrice * (1 + liqBandPct) : 0;
  const longLiqDistancePercent =
    safePrice > 0 ? Number((((safePrice - nearestLongLiq) / safePrice) * 100).toFixed(2)) : 3.5;
  const shortLiqDistancePercent =
    safePrice > 0 ? Number((((nearestShortLiq - safePrice) / safePrice) * 100).toFixed(2)) : 3.5;

  // 3. Live Top Trader vs Retail Long/Short Ratios from Binance Futures
  const hasTopLs =
    typeof liveInput.topTraderLongRatio === 'number' && Number.isFinite(liveInput.topTraderLongRatio);
  const hasRetailLs =
    typeof liveInput.retailLongRatio === 'number' && Number.isFinite(liveInput.retailLongRatio);
  const hasLiveLs = hasTopLs || hasRetailLs;

  const topTraderLongRatio = hasTopLs ? Number(liveInput.topTraderLongRatio!.toFixed(1)) : 50.0;
  const topTraderShortRatio = hasTopLs ? Number((100 - topTraderLongRatio).toFixed(1)) : 50.0;

  const retailLongRatio = hasRetailLs ? Number(liveInput.retailLongRatio!.toFixed(1)) : 50.0;
  const retailShortRatio = hasRetailLs ? Number((100 - retailLongRatio).toFixed(1)) : 50.0;

  // 4. Live Funding Rate, Countdown & Squeeze Risk
  const fundingRate =
    typeof liveInput.fundingRatePct === 'number' && Number.isFinite(liveInput.fundingRatePct)
      ? Number(liveInput.fundingRatePct.toFixed(4))
      : 0;

  let squeezeRisk: 'SHORT SQUEEZE RISK' | 'LONG SQUEEZE RISK' | 'BALANCED' = 'BALANCED';
  if (fundingRate >= 0.035 || (hasRetailLs && retailLongRatio >= 68 && fundingRate >= 0.015)) {
    squeezeRisk = 'LONG SQUEEZE RISK';
  } else if (fundingRate <= -0.02 || (hasRetailLs && retailShortRatio >= 65 && fundingRate <= 0)) {
    squeezeRisk = 'SHORT SQUEEZE RISK';
  }

  // 5. Dynamic Options Max Pain Strike & Positioning P/C Skew
  const optionsMaxPain = computeDynamicStrikeMaxPain(symbol, safePrice);
  const skewDenominator = Math.max(20, topTraderLongRatio);
  const putCallRatio = hasLiveLs
    ? Number(Math.min(1.8, Math.max(0.35, topTraderShortRatio / skewDenominator)).toFixed(2))
    : 1.0;

  return {
    openInterestTotal,
    openInterestChange24h: Number(oiChange.toFixed(2)),
    hasLiveOi,
    oiInterpretation,
    nearestLongLiq,
    nearestShortLiq,
    longLiqDistancePercent,
    shortLiqDistancePercent,
    topTraderLongRatio,
    topTraderShortRatio,
    retailLongRatio,
    retailShortRatio,
    hasLiveLs,
    fundingRate,
    fundingCountdown: formatFundingCountdown(liveInput.nextFundingTimeMs, nowMs),
    squeezeRisk,
    optionsMaxPain,
    putCallRatio,
  };
}
