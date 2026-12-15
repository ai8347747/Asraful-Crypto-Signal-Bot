/**
 * 100% Free Keyless Multi-Source Crypto Market Intelligence Client
 * Fetches live derivatives, whale positioning, aggressive taker buy/sell flow,
 * orderbook imbalance, and cross-exchange funding from our free server aggregator
 * (/api/market/pro-intel/:symbol) with automatic direct public Binance Futures fallback.
 */

export interface FreeCryptoProIntel {
  symbol: string;
  fetchedAt: number;
  sourcesOnline: string[];
  markPrice: number | null;
  indexPrice: number | null;
  bybitPrice: number | null;
  crossExchangeSpreadPct: number | null;
  basisPct: number | null;
  fundingRatePct: number | null;
  binanceFundingPct: number | null;
  bybitFundingPct: number | null;
  okxFundingPct: number | null;
  oiUsd: number | null;
  oiChange15mPct: number | null;
  oiChange1hPct: number | null;
  whaleLongShortRatio: number | null;
  whaleLongPct: number | null;
  whaleTrend: 'ACCUMULATING' | 'DISTRIBUTING' | 'NEUTRAL';
  retailLongPct: number | null;
  takerBuySellRatio: number | null;
  takerRatioAvg4: number | null;
  obiPct: number | null;
}

const clientIntelCache = new Map<string, { expiresAt: number; data: FreeCryptoProIntel }>();

export function getCachedFreeProIntel(symbol: string): FreeCryptoProIntel | null {
  const sym = symbol.toUpperCase();
  const hit = clientIntelCache.get(sym);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  return null;
}

export async function fetchFreeCryptoProIntel(
  symbol: string,
  forceRefresh = false
): Promise<FreeCryptoProIntel | null> {
  const sym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!sym.endsWith('USDT')) return null;

  const now = Date.now();
  if (!forceRefresh) {
    const cached = clientIntelCache.get(sym);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`/api/market/pro-intel/${encodeURIComponent(sym)}`, {
      signal: ctrl.signal,
    }).finally(() => window.clearTimeout(timer));

    if (res.ok) {
      const data = (await res.json()) as FreeCryptoProIntel;
      if (data && data.symbol) {
        if (clientIntelCache.size > 150) {
          const oldest = clientIntelCache.keys().next().value;
          if (oldest) clientIntelCache.delete(oldest);
        }
        clientIntelCache.set(sym, { expiresAt: now + 20_000, data });
        return data;
      }
    }
  } catch {
    // Fall through to direct public Binance Futures fallback
  }

  // Direct free public Binance Futures fallback (useful in standalone APK/offline proxy environments)
  try {
    const [premRes, takerRes, topRes] = await Promise.allSettled([
      fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(sym)}`),
      fetch(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(sym)}&period=15m&limit=4`),
      fetch(`https://fapi.binance.com/futures/data/topLongShortPositionRatio?symbol=${encodeURIComponent(sym)}&period=15m&limit=2`),
    ]);

    let markPrice: number | null = null;
    let indexPrice: number | null = null;
    let basisPct: number | null = null;
    let fundingRatePct: number | null = null;
    const sourcesOnline: string[] = [];

    if (premRes.status === 'fulfilled' && premRes.value.ok) {
      const p: any = await premRes.value.json();
      const mk = parseFloat(p?.markPrice);
      const ix = parseFloat(p?.indexPrice);
      const fr = parseFloat(p?.lastFundingRate);
      if (Number.isFinite(mk) && mk > 0) markPrice = mk;
      if (Number.isFinite(ix) && ix > 0) indexPrice = ix;
      if (markPrice && indexPrice) basisPct = Number((((markPrice - indexPrice) / indexPrice) * 100).toFixed(4));
      if (Number.isFinite(fr)) {
        fundingRatePct = Number((fr * 100).toFixed(4));
        sourcesOnline.push('Binance Futures Direct');
      }
    }

    let takerBuySellRatio: number | null = null;
    let takerRatioAvg4: number | null = null;
    if (takerRes.status === 'fulfilled' && takerRes.value.ok) {
      const arr: any = await takerRes.value.json();
      if (Array.isArray(arr) && arr.length > 0) {
        const vals = arr
          .map((x: any) => parseFloat(x?.buySellRatio))
          .filter((v: number) => Number.isFinite(v) && v > 0);
        if (vals.length > 0) {
          takerBuySellRatio = Number(vals[vals.length - 1].toFixed(3));
          takerRatioAvg4 = Number((vals.reduce((a: number, b: number) => a + b, 0) / vals.length).toFixed(3));
        }
      }
    }

    let whaleLongShortRatio: number | null = null;
    let whaleLongPct: number | null = null;
    let whaleTrend: 'ACCUMULATING' | 'DISTRIBUTING' | 'NEUTRAL' = 'NEUTRAL';
    if (topRes.status === 'fulfilled' && topRes.value.ok) {
      const arr: any = await topRes.value.json();
      if (Array.isArray(arr) && arr.length > 0) {
        const cur = arr[arr.length - 1];
        const prev = arr.length >= 2 ? arr[arr.length - 2] : null;
        const r = parseFloat(cur?.longShortRatio);
        const lp = parseFloat(cur?.longAccount);
        if (Number.isFinite(r) && r > 0) whaleLongShortRatio = Number(r.toFixed(3));
        if (Number.isFinite(lp)) whaleLongPct = Number((lp * 100).toFixed(1));
        const prevR = prev ? parseFloat(prev?.longShortRatio) : NaN;
        if (Number.isFinite(r) && Number.isFinite(prevR)) {
          if (r > prevR * 1.015) whaleTrend = 'ACCUMULATING';
          else if (r < prevR * 0.985) whaleTrend = 'DISTRIBUTING';
        }
      }
    }

    const fallbackData: FreeCryptoProIntel = {
      symbol: sym,
      fetchedAt: now,
      sourcesOnline,
      markPrice,
      indexPrice,
      bybitPrice: null,
      crossExchangeSpreadPct: null,
      basisPct,
      fundingRatePct,
      binanceFundingPct: fundingRatePct,
      bybitFundingPct: null,
      okxFundingPct: null,
      oiUsd: null,
      oiChange15mPct: null,
      oiChange1hPct: null,
      whaleLongShortRatio,
      whaleLongPct,
      whaleTrend,
      retailLongPct: null,
      takerBuySellRatio,
      takerRatioAvg4,
      obiPct: null,
    };

    clientIntelCache.set(sym, { expiresAt: now + 20_000, data: fallbackData });
    return fallbackData;
  } catch {
    return null;
  }
}
