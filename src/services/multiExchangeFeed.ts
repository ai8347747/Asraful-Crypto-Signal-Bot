import { ScanCandle } from '../utils/liveMultiCoinScanner';

export type ExchangePriceSource = 'AUTO' | 'BINANCE' | 'BYBIT' | 'BITGET';

export interface ExchangeAvailability {
  binance: boolean;
  bybit: boolean;
  bitget: boolean;
  okx: boolean;
  kucoin: boolean;
}

export interface DiscoveredPair {
  symbol: string;
  baseCoin: string;
  markPrice: number;
  quoteVolume24h: number;
  change24hPct: number;
  vol: number;
  prices: {
    binance?: number;
    bybit?: number;
    bitget?: number;
    okx?: number;
  };
  exchanges: ExchangeAvailability;
  isCustom?: boolean;
}

export interface MarketDiscoverySnapshot {
  updatedAt: number;
  sourcesOnline: {
    binance: boolean;
    bybit: boolean;
    bitget: boolean;
    okx?: boolean;
  };
  totalDiscovered: number;
  pairs: DiscoveredPair[];
}

export interface ExchangeFeedHealth {
  bybit: 'OK' | 'DEGRADED';
  binance: 'OK' | 'DEGRADED';
  okx: 'OK' | 'DEGRADED';
  bitget: 'OK' | 'DEGRADED';
  summary: string;
}

const exchangeFeedHealthState: {
  bybit: 'OK' | 'DEGRADED';
  binance: 'OK' | 'DEGRADED';
  okx: 'OK' | 'DEGRADED';
  bitget: 'OK' | 'DEGRADED';
} = {
  bybit: 'OK',
  binance: 'OK',
  okx: 'OK',
  bitget: 'OK',
};

function updateSourceHealth(sourceUsed: string, ok: boolean): void {
  const s = sourceUsed.toUpperCase();
  if (s.includes('BYBIT')) exchangeFeedHealthState.bybit = ok ? 'OK' : 'DEGRADED';
  else if (s.includes('BINANCE')) exchangeFeedHealthState.binance = ok ? 'OK' : 'DEGRADED';
  else if (s.includes('OKX')) exchangeFeedHealthState.okx = ok ? 'OK' : 'DEGRADED';
  else if (s.includes('BITGET')) exchangeFeedHealthState.bitget = ok ? 'OK' : 'DEGRADED';
}

export function getExchangeFeedHealth(): ExchangeFeedHealth {
  const activeCount = Object.values(exchangeFeedHealthState).filter((v) => v === 'OK').length;
  const labels: string[] = [];
  if (exchangeFeedHealthState.bybit === 'OK') labels.push('Bybit');
  if (exchangeFeedHealthState.binance === 'OK') labels.push('Binance');
  if (exchangeFeedHealthState.okx === 'OK') labels.push('OKX');
  if (exchangeFeedHealthState.bitget === 'OK') labels.push('Bitget');
  const summary =
    activeCount >= 3
      ? `Healthy (${labels.join('/')})`
      : activeCount >= 1
      ? `Failover (${labels.join('/')})`
      : 'Degraded (Retrying)';
  return {
    ...exchangeFeedHealthState,
    summary,
  };
}

const CLIENT_KLINE_CACHE_TTL_MS = 30_000;
const clientKlineCache = new Map<
  string,
  { candles: ScanCandle[]; sourceUsed: string; cachedAt: number }
>();

const CUSTOM_PAIRS_STORAGE_KEY = 'asraful_custom_usdt_pairs_v1';

/**
 * Explicit non-crypto commodity, stock, forex, index, and stablecoin base ticker blocklist.
 * Guarantees tickers like CL/USDT (Crude Oil), XAU/USDT, TSLA/USDT, etc. can NEVER appear or generate signals.
 */
export const BLOCKED_NON_CRYPTO_BASES = new Set<string>([
  'CL', 'WTI', 'BRENT', 'BZ', 'USOIL', 'UKOIL', 'OIL', 'CRUDE', 'NATGAS', 'NG',
  'XAU', 'XAG', 'XPT', 'XPD', 'GOLD', 'SILVER', 'COPPER', 'PLATINUM', 'PAXG', 'XAUT',
  'SPX', 'SP500', 'NDX', 'NAS100', 'US30', 'DJI', 'RUT', 'VIX', 'DXY', 'KORU', 'EWY', 'SOXS', 'QQQ', 'SPY', 'TQQQ', 'SQQQ',
  'TSLA', 'NVDA', 'AAPL', 'AMZN', 'MSFT', 'GOOG', 'GOOGL', 'META', 'NFLX', 'AMD', 'COIN', 'MSTR', 'PLTR', 'GME', 'AMC',
  'SKHYNIX', 'SKHY', 'ANTHROPIC', 'OPENAI', 'SPACEX', 'SPCX', 'SAMSUNG', 'MRNA', 'SNDK', 'AVGO', 'MRVL', 'ORCL', 'CRWV', 'ASTS', 'SNXX', 'MU', 'NBIS', 'AXTI', 'ZHIPU', 'ZHONGJI', 'MINIMAX', 'UNITREE',
  'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNH', 'HKD', 'KRW', 'TRY', 'BRL', 'MXN', 'ZAR', 'SGD', 'AEUR',
  'BTCDOM', 'DEFI', 'ALL', 'FOOTBALL', 'BLUEBIRD',
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDD', 'USDE', 'USD1', 'PYUSD', 'USTC',
]);

export function isBlockedNonCryptoSymbol(rawSymbol: string): boolean {
  const sym = String(rawSymbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!sym || !sym.endsWith('USDT') || sym.length < 5) return true;
  if (/(UP|DOWN|BEAR|BULL)USDT$/.test(sym)) return true;
  if (sym.includes('DOMUSDT') || sym.includes('USDCUSDT') || sym.startsWith('1000000')) return true;
  const base = sym.replace(/USDT$/, '');
  if (!/^[A-Z0-9]{2,14}$/.test(base)) return true;
  return BLOCKED_NON_CRYPTO_BASES.has(base);
}

/**
 * Curated high-liquidity universal USDT perpetual/spot symbol whitelist (55+ active crypto coins)
 * used solely as a symbol bootstrap until live discovery from Binance + Bybit + Bitget + OKX returns real prices & volumes.
 * Zero hardcoded prices or synthetic volumes.
 */
export const DEFAULT_UNIVERSAL_PAIRS: DiscoveredPair[] = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'SUIUSDT', 'PEPEUSDT',
  'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'WIFUSDT', 'TONUSDT', 'ONDOUSDT', 'RENDERUSDT', 'APTUSDT',
  'ARBUSDT', 'OPUSDT', 'NEARUSDT', 'INJUSDT', 'FETUSDT', 'TIAUSDT', 'SEIUSDT', 'JUPUSDT',
  'TAOUSDT', 'WLDUSDT', 'ENAUSDT', 'PENDLEUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'UNIUSDT',
  'AAVEUSDT', 'TRXUSDT', 'FILUSDT', 'ATOMUSDT', 'ICPUSDT', 'STXUSDT', 'IMXUSDT', 'RUNEUSDT',
  'GALAUSDT', 'ETCUSDT', 'XLMUSDT', 'HBARUSDT', 'VETUSDT', 'ALGOUSDT', 'MKRUSDT', 'CRVUSDT',
  'LDOUSDT', 'ORDIUSDT', 'PYTHUSDT', 'JTOUSDT', 'BONKUSDT', 'FLOKIUSDT', 'SHIBUSDT',
].map((symbol) => ({
  symbol,
  baseCoin: symbol.replace(/USDT$/, ''),
  markPrice: 0,
  quoteVolume24h: 0,
  change24hPct: 0,
  vol: 0,
  prices: {},
  exchanges: { binance: true, bybit: true, bitget: true, okx: true, kucoin: true },
}));

// Seeded with our verified crypto pairs; replaced/updated by live Binance USDT-M Futures + Bybit/Bitget whitelist on discovery
const liveVerifiedCryptoWhitelist = new Set<string>(DEFAULT_UNIVERSAL_PAIRS.map((p) => p.symbol));
let hasLiveExchangeWhitelist = false;

export function updateVerifiedCryptoWhitelist(symbols: string[]): void {
  const cleaned = symbols
    .map((s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((s) => s.length >= 5 && !isBlockedNonCryptoSymbol(s));
  if (cleaned.length > 0) {
    liveVerifiedCryptoWhitelist.clear();
    for (const s of cleaned) liveVerifiedCryptoWhitelist.add(s);
    hasLiveExchangeWhitelist = true;
  }
}

export function getVerifiedCryptoWhitelist(): Set<string> {
  return new Set(liveVerifiedCryptoWhitelist);
}

/**
 * Returns true ONLY if the symbol is a valid crypto USDT pair (not a commodity/stock/forex ticker like CLUSDT)
 * AND verified against the active Binance USDT-M Futures + Bybit/Bitget whitelist.
 */
export function isVerifiedCryptoPair(rawSymbol: string): boolean {
  const sym = normalizeUsdtSymbol(rawSymbol);
  if (!sym || isBlockedNonCryptoSymbol(sym)) return false;
  if (hasLiveExchangeWhitelist) {
    return liveVerifiedCryptoWhitelist.has(sym);
  }
  return liveVerifiedCryptoWhitelist.has(sym);
}

export function normalizeUsdtSymbol(input: string): string {
  const cleaned = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';
  if (cleaned.endsWith('USDT')) return cleaned;
  return `${cleaned}USDT`;
}

export function loadCustomTrackedSymbols(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PAIRS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Immediately purge CLUSDT or any non-crypto/unverified ticker from localStorage
    const valid = parsed
      .filter((s): s is string => typeof s === 'string')
      .map((s) => normalizeUsdtSymbol(s))
      .filter((s) => !isBlockedNonCryptoSymbol(s) && isVerifiedCryptoPair(s));
    if (valid.length !== parsed.length) {
      localStorage.setItem(CUSTOM_PAIRS_STORAGE_KEY, JSON.stringify(Array.from(new Set(valid))));
    }
    return Array.from(new Set(valid));
  } catch {
    return [];
  }
}

export function saveCustomTrackedSymbols(symbols: string[]): void {
  try {
    const valid = symbols
      .map((s) => normalizeUsdtSymbol(s))
      .filter((s) => !isBlockedNonCryptoSymbol(s) && isVerifiedCryptoPair(s));
    localStorage.setItem(CUSTOM_PAIRS_STORAGE_KEY, JSON.stringify(Array.from(new Set(valid))));
  } catch {
    // ignore storage errors
  }
}

export function buildCustomDiscoveredPair(symbolInput: string, knownCatalog: DiscoveredPair[] = []): DiscoveredPair | null {
  const symbol = normalizeUsdtSymbol(symbolInput);
  if (!symbol || symbol.length < 5 || isBlockedNonCryptoSymbol(symbol)) return null;
  if (!isVerifiedCryptoPair(symbol)) return null;
  const existing = knownCatalog.find((p) => p.symbol === symbol);
  if (existing) return { ...existing, isCustom: true };
  return {
    symbol,
    baseCoin: symbol.replace(/USDT$/, ''),
    markPrice: 0,
    quoteVolume24h: 50_000_000,
    change24hPct: 0,
    vol: 0.038,
    prices: {},
    exchanges: { binance: true, bybit: true, bitget: true, okx: true, kucoin: true },
    isCustom: true,
  };
}

export interface VerifiedLivePriceResult {
  symbol: string;
  price: number;
  source: 'BINANCE_FUTURES' | 'BINANCE_SPOT' | 'BYBIT_V5' | string;
  timestamp: number;
}

/**
 * Strictly verifies the real-time live market price from:
 *   1. https://api.binance.com/api/v3/ticker/price?symbol=${symbol} (via proxy + direct)
 *   2. https://api.bybit.com/v5/market/tickers?category=linear&symbol=${symbol} (backup)
 * Returns null if live price cannot be verified — NEVER returns a mock or hardcoded fallback price.
 */
export async function fetchVerifiedLivePrice(rawSymbol: string): Promise<VerifiedLivePriceResult | null> {
  const symbol = normalizeUsdtSymbol(rawSymbol);
  if (!symbol || isBlockedNonCryptoSymbol(symbol)) return null;

  // 1. Server proxy (/api/market/ticker — executes Binance Spot then Bybit V5 with zero CORS issues)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(symbol)}`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.price);
      if (Number.isFinite(price) && price > 0) {
        return {
          symbol,
          price,
          source: String(data?.source || 'BINANCE_SPOT'),
          timestamp: Number(data.timestamp) || Date.now(),
        };
      }
    }
  } catch {
    // Fall through to direct exchange public ticker endpoints
  }

  // 2a. Direct Binance USDT-M Futures ticker price (primary for Perpetual contracts)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(`https://fapi.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(symbol)}`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const price = parseFloat(data?.price);
      if (Number.isFinite(price) && price > 0) {
        return { symbol, price, source: 'BINANCE_FUTURES', timestamp: Date.now() };
      }
    }
  } catch {
    // Try Binance Spot
  }

  // 2b. Direct Binance Spot ticker price
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const price = parseFloat(data?.price);
      if (Number.isFinite(price) && price > 0) {
        return { symbol, price, source: 'BINANCE_SPOT', timestamp: Date.now() };
      }
    }
  } catch {
    // Try Bybit V5 backup
  }

  // 3. Direct Bybit V5 linear ticker backup
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(
      `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`,
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const item = data?.result?.list?.[0];
      const price = parseFloat(item?.lastPrice || item?.markPrice);
      if (Number.isFinite(price) && price > 0) {
        return { symbol, price, source: 'BYBIT_V5', timestamp: Date.now() };
      }
    }
  } catch {
    // Try OKX V5 swap fallback
  }

  // 4. Direct OKX V5 USDT-SWAP fallback
  try {
    const is1000Contract = /^1000[A-Z]/.test(symbol);
    const baseCoin = symbol.replace(/USDT$/, '').replace(/^1000/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const res = await fetch(
      `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(baseCoin)}-USDT-SWAP`,
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const rawPrice = parseFloat(data?.data?.[0]?.last);
      const price = is1000Contract ? rawPrice * 1000 : rawPrice;
      if (Number.isFinite(price) && price > 0) {
        return { symbol, price, source: 'OKX_SWAP', timestamp: Date.now() };
      }
    }
  } catch {
    // All exchanges failed
  }

  return null;
}

/**
 * Resolves the active mark price according to the selected Exchange Price Source
 * ('AUTO' = global median/average across Binance, Bybit, Bitget; or single-exchange with automatic failover).
 */
export function resolveAggregatedPrice(
  pair: Pick<DiscoveredPair, 'markPrice' | 'prices'>,
  source: ExchangePriceSource
): number {
  const b = pair.prices.binance;
  const y = pair.prices.bybit;
  const g = pair.prices.bitget;
  const o = pair.prices.okx;

  if (source === 'BINANCE' && b && b > 0) return b;
  if (source === 'BYBIT' && y && y > 0) return y;
  if (source === 'BITGET' && g && g > 0) return g;

  const list = [b, y, g, o].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (list.length === 0) return pair.markPrice;
  if (list.length >= 3) {
    list.sort((a, c) => a - c);
    return list[Math.floor(list.length / 2)];
  }
  return list.reduce((acc, v) => acc + v, 0) / list.length;
}

export interface SpotTicker24hr {
  symbol: string;
  baseCoin: string;
  lastPrice: number;
  change24hPct: number;
  quoteVolume24h: number;
  source: 'BINANCE_SPOT' | 'BYBIT_SPOT' | 'OKX_SWAP';
}

/**
 * Fetches real-time 24hr spot ticker prices & % changes strictly from:
 *   1. https://api.binance.com/api/v3/ticker/24hr (primary)
 *   2. https://api.bybit.com/v5/market/tickers?category=spot (automatic fallback if Binance is rate-limited/blocked)
 *   3. /api/market/spot-tickers (server-side proxy executing the same Binance -> Bybit chain)
 */
export async function fetchSpotTickers24hr(): Promise<Map<string, SpotTicker24hr>> {
  const result = new Map<string, SpotTicker24hr>();

  const fetchJsonWithTimeout = async (url: string, timeoutMs = 4500) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  // 1. Primary: Direct Binance Spot 24hr Ticker API
  const binanceSpot = await fetchJsonWithTimeout('https://api.binance.com/api/v3/ticker/24hr', 5000);
  if (Array.isArray(binanceSpot) && binanceSpot.length > 0) {
    for (const row of binanceSpot) {
      const sym = String(row?.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!sym || isBlockedNonCryptoSymbol(sym)) continue;
      const lastPrice = parseFloat(row?.lastPrice);
      const change24hPct = parseFloat(row?.priceChangePercent);
      const quoteVolume24h = parseFloat(row?.quoteVolume);
      if (Number.isFinite(lastPrice) && lastPrice > 0) {
        result.set(sym, {
          symbol: sym,
          baseCoin: sym.replace(/USDT$/, ''),
          lastPrice,
          change24hPct: Number.isFinite(change24hPct) ? Number(change24hPct.toFixed(2)) : 0,
          quoteVolume24h: Number.isFinite(quoteVolume24h) ? Math.round(quoteVolume24h) : 0,
          source: 'BINANCE_SPOT',
        });
      }
    }
    if (result.size > 0) return result;
  }

  // 2. Automatic Fallback: Bybit V5 Spot Tickers if Binance is rate-limited/blocked
  const bybitSpot = await fetchJsonWithTimeout('https://api.bybit.com/v5/market/tickers?category=spot', 5000);
  const bybitList = bybitSpot?.result?.list;
  if (Array.isArray(bybitList) && bybitList.length > 0) {
    for (const row of bybitList) {
      const sym = String(row?.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!sym || isBlockedNonCryptoSymbol(sym)) continue;
      const lastPrice = parseFloat(row?.lastPrice);
      const change24hPct = parseFloat(row?.price24hPcnt) * 100;
      const quoteVolume24h = parseFloat(row?.turnover24h);
      if (Number.isFinite(lastPrice) && lastPrice > 0) {
        result.set(sym, {
          symbol: sym,
          baseCoin: sym.replace(/USDT$/, ''),
          lastPrice,
          change24hPct: Number.isFinite(change24hPct) ? Number(change24hPct.toFixed(2)) : 0,
          quoteVolume24h: Number.isFinite(quoteVolume24h) ? Math.round(quoteVolume24h) : 0,
          source: 'BYBIT_SPOT',
        });
      }
    }
    if (result.size > 0) return result;
  }

  // 3. Server-side CORS-safe proxy fallback (Binance Spot -> Bybit Spot -> OKX Swap)
  const proxySpot = await fetchJsonWithTimeout('/api/market/spot-tickers', 5500);
  if (Array.isArray(proxySpot?.tickers)) {
    for (const row of proxySpot.tickers) {
      const sym = String(row?.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const lastPrice = Number(row?.lastPrice);
      if (!sym || isBlockedNonCryptoSymbol(sym) || !Number.isFinite(lastPrice) || lastPrice <= 0) continue;
      result.set(sym, {
        symbol: sym,
        baseCoin: sym.replace(/USDT$/, ''),
        lastPrice,
        change24hPct: Number(row?.change24hPct) || 0,
        quoteVolume24h: Number(row?.quoteVolume24h) || 0,
        source:
          row?.source === 'BYBIT_SPOT'
            ? 'BYBIT_SPOT'
            : row?.source === 'OKX_SWAP'
            ? 'OKX_SWAP'
            : 'BINANCE_SPOT',
      });
    }
    if (result.size > 0) return result;
  }

  // 4. Direct OKX V5 USDT-SWAP fallback
  const okxSwap = await fetchJsonWithTimeout('https://www.okx.com/api/v5/market/tickers?instType=SWAP', 5000);
  const okxList = okxSwap?.data;
  if (Array.isArray(okxList) && okxList.length > 0) {
    for (const row of okxList) {
      const instId = String(row?.instId || '').toUpperCase();
      if (!instId.endsWith('-USDT-SWAP')) continue;
      const base = instId.replace(/-USDT-SWAP$/, '').replace(/[^A-Z0-9]/g, '');
      const sym = `${base}USDT`;
      if (!sym || isBlockedNonCryptoSymbol(sym)) continue;
      const lastPrice = parseFloat(row?.last);
      const open24 = parseFloat(row?.open24h || row?.sodUtc0);
      const change24hPct =
        Number.isFinite(open24) && open24 > 0 && Number.isFinite(lastPrice)
          ? ((lastPrice - open24) / open24) * 100
          : 0;
      const quoteVolume24h = parseFloat(row?.volCcy24h) * (Number.isFinite(lastPrice) ? lastPrice : 0);
      if (Number.isFinite(lastPrice) && lastPrice > 0) {
        result.set(sym, {
          symbol: sym,
          baseCoin: base,
          lastPrice,
          change24hPct: Number.isFinite(change24hPct) ? Number(change24hPct.toFixed(2)) : 0,
          quoteVolume24h: Number.isFinite(quoteVolume24h) ? Math.round(quoteVolume24h) : 0,
          source: 'OKX_SWAP',
        });
      }
    }
  }

  return result;
}

/**
 * Dynamically discovers the top 60+ active high-liquidity USDT Perpetual & Spot pairs
 * across Binance Futures, Bybit V5, and Bitget V2 via our server-side aggregator,
 * backed by direct Binance Spot /api/v3/ticker/24hr and Bybit Spot fallbacks.
 */
export async function discoverAllActiveUsdtPairs(forceRefresh = false): Promise<MarketDiscoverySnapshot> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(`/api/market/discover${forceRefresh ? '?refresh=1' : ''}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.pairs) && data.pairs.length > 0) {
        if (Array.isArray(data?.verifiedCryptoSymbols) && data.verifiedCryptoSymbols.length > 0) {
          updateVerifiedCryptoWhitelist(data.verifiedCryptoSymbols);
        } else {
          updateVerifiedCryptoWhitelist(data.pairs.map((p: any) => String(p.symbol || '')));
        }

        const binanceIsOnline = data.sourcesOnline?.binance !== false;
        const discovered: DiscoveredPair[] = data.pairs
          .map((p: any) => ({
            symbol: String(p.symbol),
            baseCoin: String(p.baseCoin || String(p.symbol).replace(/USDT$/, '')),
            markPrice: Number(p.markPrice) || 0,
            quoteVolume24h: Number(p.quoteVolume24h) || 0,
            change24hPct: Number(p.change24hPct) || 0,
            vol: Math.min(0.06, Math.max(0.015, Math.abs(Number(p.change24hPct) || 2.5) / 100 + 0.015)),
            prices: p.prices || {},
            exchanges: p.exchanges || { binance: true, bybit: true, bitget: true, okx: true, kucoin: true },
          }))
          .filter(
            (p: DiscoveredPair) =>
              !isBlockedNonCryptoSymbol(p.symbol) &&
              p.markPrice > 0 &&
              (!binanceIsOnline || p.exchanges.binance) &&
              (p.exchanges.bybit || p.exchanges.bitget || p.exchanges.okx)
          );

        const map = new Map<string, DiscoveredPair>();
        for (const item of discovered) map.set(item.symbol, item);

        // Merge only verified custom user-added coins (purging CLUSDT or unverified tickers automatically)
        const customSyms = loadCustomTrackedSymbols();
        for (const sym of customSyms) {
          if (map.has(sym)) {
            const found = map.get(sym)!;
            found.isCustom = true;
          }
        }

        const merged = Array.from(map.values()).sort((a, b) => {
          if (a.isCustom && !b.isCustom) return -1;
          if (!a.isCustom && b.isCustom) return 1;
          const scoreA = a.quoteVolume24h * (1 + Math.min(1.5, Math.abs(a.change24hPct) / 15));
          const scoreB = b.quoteVolume24h * (1 + Math.min(1.5, Math.abs(b.change24hPct) / 15));
          return scoreB - scoreA;
        });

        if (merged.length > 0) {
          const online = data.sourcesOnline || { binance: true, bybit: true, bitget: true, okx: true };
          exchangeFeedHealthState.binance = online.binance ? 'OK' : 'DEGRADED';
          exchangeFeedHealthState.bybit = online.bybit ? 'OK' : 'DEGRADED';
          exchangeFeedHealthState.bitget = online.bitget ? 'OK' : 'DEGRADED';
          exchangeFeedHealthState.okx = online.okx !== false ? 'OK' : 'DEGRADED';
          return {
            updatedAt: Number(data.updatedAt) || Date.now(),
            sourcesOnline: online,
            totalDiscovered: Number(data.totalDiscovered) || merged.length,
            pairs: merged,
          };
        }
      }
    }
  } catch {
    // Fall back to direct Binance Spot /api/v3/ticker/24hr -> Bybit Spot fallback below
  }

  const spotMap = await fetchSpotTickers24hr();
  if (spotMap.size > 0) {
    const hydratedPairs: DiscoveredPair[] = DEFAULT_UNIVERSAL_PAIRS.map((p) => {
      const live = spotMap.get(p.symbol);
      if (!live) return p;
      return {
        ...p,
        markPrice: live.lastPrice,
        change24hPct: live.change24hPct,
        quoteVolume24h: live.quoteVolume24h || p.quoteVolume24h,
        prices:
          live.source === 'BINANCE_SPOT'
            ? { binance: live.lastPrice }
            : live.source === 'OKX_SWAP'
            ? { okx: live.lastPrice }
            : { bybit: live.lastPrice },
      };
    });
    return {
      updatedAt: Date.now(),
      sourcesOnline: {
        binance: Array.from(spotMap.values()).some((t) => t.source === 'BINANCE_SPOT'),
        bybit: Array.from(spotMap.values()).some((t) => t.source === 'BYBIT_SPOT'),
        bitget: false,
        okx: Array.from(spotMap.values()).some((t) => t.source === 'OKX_SWAP'),
      },
      totalDiscovered: hydratedPairs.length,
      pairs: hydratedPairs,
    };
  }

  return {
    updatedAt: Date.now(),
    sourcesOnline: { binance: false, bybit: false, bitget: false },
    totalDiscovered: DEFAULT_UNIVERSAL_PAIRS.length,
    pairs: DEFAULT_UNIVERSAL_PAIRS,
  };
}

/**
 * Fetches real OHLCV candles from our multi-exchange proxy (Binance / Bybit V5 / Bitget V2)
 * with automatic failover across real exchanges. Never returns synthetic/random candles.
 */
export async function fetchMultiExchangeKlines(
  symbol: string,
  timeframe: string,
  source: ExchangePriceSource = 'AUTO',
  _fallbackBase = 100,
  _fallbackVol = 0.03,
  limit = 600
): Promise<{ candles: ScanCandle[]; sourceUsed: string; fallback: boolean }> {
  const safeLimit = Math.min(1000, Math.max(201, Math.round(limit || 600)));
  const cleanSymbol = normalizeUsdtSymbol(symbol);
  if (!cleanSymbol || isBlockedNonCryptoSymbol(cleanSymbol)) {
    return { candles: [], sourceUsed: 'BLOCKED', fallback: true };
  }

  const binanceMap: Record<string, string> = {
    '1m': '1m',
    '3m': '3m',
    '5m': '5m',
    '15m': '15m',
    '30m': '30m',
    '1h': '1h',
    '2h': '2h',
    '4h': '4h',
    '1d': '1d',
  };
  const bybitMap: Record<string, string> = {
    '1m': '1',
    '3m': '3',
    '5m': '5',
    '15m': '15',
    '30m': '30',
    '1h': '60',
    '2h': '120',
    '4h': '240',
    '1d': 'D',
  };
  const okxMap: Record<string, string> = {
    '1m': '1m',
    '3m': '3m',
    '5m': '5m',
    '15m': '15m',
    '30m': '30m',
    '1h': '1H',
    '2h': '2H',
    '4h': '4H',
    '1d': '1D',
  };
  const tf = binanceMap[timeframe] ? timeframe : '15m';
  const baseCoin = cleanSymbol.replace(/USDT$/, '').replace(/^1000/, '');
  const okxInstId = `${baseCoin}-USDT-SWAP`;

  const cacheKey = `${cleanSymbol}_${tf}_${source}_${safeLimit}`;
  const cachedHit = clientKlineCache.get(cacheKey);
  if (cachedHit && Date.now() - cachedHit.cachedAt < CLIENT_KLINE_CACHE_TTL_MS && cachedHit.candles.length >= 20) {
    return { candles: cachedHit.candles, sourceUsed: cachedHit.sourceUsed, fallback: false };
  }

  const storeKlineCache = (candles: ScanCandle[], sourceUsed: string) => {
    updateSourceHealth(sourceUsed, true);
    clientKlineCache.set(cacheKey, { candles, sourceUsed, cachedAt: Date.now() });
    if (clientKlineCache.size > 500) {
      const oldestKey = clientKlineCache.keys().next().value;
      if (oldestKey) clientKlineCache.delete(oldestKey);
    }
  };

  const sortValidCandles = (rows: ScanCandle[]): ScanCandle[] =>
    rows
      .filter(
        (c) =>
          Number.isFinite(c.time) &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close) &&
          c.close > 0
      )
      .sort((a, b) => a.time - b.time);

  // 1. Server-side multi-exchange proxy (Bybit V5 -> Binance -> OKX -> Bitget)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const res = await fetch(
      `/api/market/klines?symbol=${encodeURIComponent(cleanSymbol)}&interval=${encodeURIComponent(tf)}&source=${encodeURIComponent(source)}&limit=${safeLimit}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.candles) && data.candles.length >= 20) {
        const sorted = sortValidCandles(data.candles);
        if (sorted.length >= 20) {
          const used = String(data.source || source);
          storeKlineCache(sorted, used);
          return {
            candles: sorted,
            sourceUsed: used,
            fallback: false,
          };
        }
      }
    }
  } catch {
    // Fall through to direct browser exchange APIs
  }

  // 2. Direct Binance Futures & Binance Spot klines
  const directBinanceUrls = [
    `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(cleanSymbol)}&interval=${encodeURIComponent(binanceMap[tf])}&limit=${safeLimit}`,
    `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(cleanSymbol)}&interval=${encodeURIComponent(binanceMap[tf])}&limit=${safeLimit}`,
  ];
  if (source !== 'BYBIT' && source !== 'BITGET') {
    for (const url of directBinanceUrls) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const raw = await res.json();
          if (Array.isArray(raw) && raw.length >= 20) {
            const sorted = sortValidCandles(
              raw.map((k: any) => ({
                time: Number(k[0]),
                open: parseFloat(k[1]),
                high: parseFloat(k[2]),
                low: parseFloat(k[3]),
                close: parseFloat(k[4]),
                volume: parseFloat(k[5]),
              }))
            );
            if (sorted.length >= 20) {
              storeKlineCache(sorted, 'BINANCE');
              return { candles: sorted, sourceUsed: 'BINANCE', fallback: false };
            }
          }
        }
      } catch {
        updateSourceHealth('BINANCE', false);
      }
    }
  }

  // 3. Direct Bybit v5 Linear Klines fallback
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(cleanSymbol)}&interval=${encodeURIComponent(bybitMap[tf])}&limit=${safeLimit}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const list = data?.result?.list;
      if (Array.isArray(list) && list.length >= 20) {
        const sorted = sortValidCandles(
          list.map((k: any) => ({
            time: Number(k[0]),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
          }))
        );
        if (sorted.length >= 20) {
          storeKlineCache(sorted, 'BYBIT');
          return { candles: sorted, sourceUsed: 'BYBIT', fallback: false };
        }
      }
    }
  } catch {
    updateSourceHealth('BYBIT', false);
  }

  // 4. Direct OKX Public Candles fallback
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(okxInstId)}&bar=${encodeURIComponent(okxMap[tf])}&limit=${Math.min(300, safeLimit)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const list = data?.data;
      if (Array.isArray(list) && list.length >= 20) {
        const sorted = sortValidCandles(
          list.map((k: any) => ({
            time: Number(k[0]),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
          }))
        );
        if (sorted.length >= 20) {
          storeKlineCache(sorted, 'OKX');
          return { candles: sorted, sourceUsed: 'OKX', fallback: false };
        }
      }
    }
  } catch {
    updateSourceHealth('OKX', false);
  }

  // Zero simulated/random fallback candles — return empty so signal engine strictly waits for real exchange OHLCV
  return {
    candles: [],
    sourceUsed: 'UNAVAILABLE',
    fallback: true,
  };
}

/**
 * Fetches real multi-exchange OHLCV candles for up to 25 coins in a single load-balanced
 * parallel server request (Binance Futures + Bybit V5 + Bitget V2 + OKX V5).
 */
export async function fetchMultiExchangeKlinesBatch(
  symbols: string[],
  timeframe: string,
  limit = 600
): Promise<Record<string, { candles: ScanCandle[]; sourceUsed: string }>> {
  const cleaned = Array.from(
    new Set(
      symbols
        .map((s) => normalizeUsdtSymbol(s))
        .filter((s) => s.length >= 5 && !isBlockedNonCryptoSymbol(s))
    )
  ).slice(0, 25);

  if (cleaned.length === 0) return {};

  const safeLimit = Math.min(1000, Math.max(60, Math.round(limit || 600)));
  const out: Record<string, { candles: ScanCandle[]; sourceUsed: string }> = {};
  const missing: string[] = [];
  const now = Date.now();

  for (const sym of cleaned) {
    const cacheKey = `${sym}_${timeframe}_AUTO_${safeLimit}`;
    const hit = clientKlineCache.get(cacheKey);
    if (hit && now - hit.cachedAt < CLIENT_KLINE_CACHE_TTL_MS && hit.candles.length >= 60) {
      out[sym] = { candles: hit.candles, sourceUsed: hit.sourceUsed };
    } else {
      missing.push(sym);
    }
  }

  if (missing.length === 0) return out;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    const res = await fetch('/api/market/klines-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: missing, interval: timeframe, limit: safeLimit }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const map = data?.results || {};
      for (const sym of missing) {
        const entry = map[sym];
        if (entry && Array.isArray(entry.candles) && entry.candles.length >= 60) {
          const sourceUsed = String(entry.source || 'AUTO');
          out[sym] = { candles: entry.candles, sourceUsed };
          clientKlineCache.set(`${sym}_${timeframe}_AUTO_${safeLimit}`, {
            candles: entry.candles,
            sourceUsed,
            cachedAt: Date.now(),
          });
        }
      }
      return out;
    }
  } catch {
    // Fallback below
  }

  // Fallback: fetch individually in small parallel wave
  await Promise.all(
    missing.slice(0, 8).map(async (sym) => {
      const single = await fetchMultiExchangeKlines(sym, timeframe, 'AUTO', 1, 0.03, safeLimit);
      if (single.candles.length >= 60) {
        out[sym] = { candles: single.candles, sourceUsed: single.sourceUsed };
      }
    })
  );

  return out;
}

