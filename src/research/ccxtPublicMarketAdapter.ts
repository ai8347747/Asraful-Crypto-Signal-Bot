import ccxt from 'ccxt';

export type PublicExchangeId = 'binanceusdm' | 'bybit' | 'okx';

export interface PublicTickerLike {
  last?: number;
  quoteVolume?: number;
  percentage?: number;
  timestamp?: number;
  datetime?: string;
}

export interface PublicMarketLike {
  symbol: string;
  base: string;
  quote: string;
  settle?: string;
  swap?: boolean;
  active?: boolean;
}

export interface NormalizedPublicTicker {
  exchange: PublicExchangeId;
  symbol: string;
  marketSymbol: string;
  lastPrice: number;
  quoteVolume24h: number | null;
  priceChangePct24h: number | null;
  timestamp: number | null;
  stale: boolean;
}

interface PublicExchangeClient {
  loadMarkets(): Promise<Record<string, PublicMarketLike>>;
  fetchTickers(symbols?: string[]): Promise<Record<string, PublicTickerLike>>;
  fetchOrderBook?(symbol: string, limit?: number): Promise<{
    timestamp?: number | null;
    bids: Array<[number, number]>;
    asks: Array<[number, number]>;
  }>;
  close(): Promise<void>;
}

const MAX_TICKER_AGE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * Public-data-only CCXT adapter.
 *
 * No API keys are accepted, and no private/trading methods are exposed.
 * This adapter does not persist, qualify, or dispatch Asraful signals.
 */
export function createPublicExchangeClient(exchangeId: PublicExchangeId): PublicExchangeClient {
  const config = {
    enableRateLimit: true,
    timeout: REQUEST_TIMEOUT_MS,
    options: { defaultType: 'swap' as const },
  };

  switch (exchangeId) {
    case 'binanceusdm':
      return new ccxt.binanceusdm(config) as unknown as PublicExchangeClient;
    case 'bybit':
      return new ccxt.bybit(config) as unknown as PublicExchangeClient;
    case 'okx':
      return new ccxt.okx(config) as unknown as PublicExchangeClient;
    default: {
      const exhaustive: never = exchangeId;
      throw new Error(`Unsupported public exchange: ${exhaustive}`);
    }
  }
}

export function normalizePublicTicker(
  exchange: PublicExchangeId,
  market: PublicMarketLike,
  ticker: PublicTickerLike,
  now = Date.now(),
): NormalizedPublicTicker | null {
  if (
    !market ||
    market.swap !== true ||
    market.quote !== 'USDT' ||
    market.settle !== 'USDT' ||
    market.active === false
  ) {
    return null;
  }

  const lastPrice = Number(ticker.last);
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return null;

  const quoteVolumeRaw = Number(ticker.quoteVolume);
  const quoteVolume24h =
    Number.isFinite(quoteVolumeRaw) && quoteVolumeRaw >= 0 ? quoteVolumeRaw : null;

  const percentageRaw = Number(ticker.percentage);
  const priceChangePct24h =
    Number.isFinite(percentageRaw) ? percentageRaw : null;

  const timestampRaw = Number(ticker.timestamp);
  const timestamp =
    Number.isFinite(timestampRaw) && timestampRaw > 0 ? timestampRaw : null;

  return {
    exchange,
    symbol: `${market.base}USDT`,
    marketSymbol: market.symbol,
    lastPrice,
    quoteVolume24h,
    priceChangePct24h,
    timestamp,
    stale: timestamp === null || now - timestamp > MAX_TICKER_AGE_MS || timestamp > now + 5_000,
  };
}

/**
 * Fetches only public USDT-settled perpetual tickers.
 * Existing scanner volume/quality gates remain authoritative.
 */
export async function fetchPublicPerpetualTickers(
  exchangeId: PublicExchangeId,
  options: { now?: number; maxMarkets?: number } = {},
): Promise<NormalizedPublicTicker[]> {
  const exchange = createPublicExchangeClient(exchangeId);
  try {
    const markets = await exchange.loadMarkets();
    const symbols = Object.values(markets)
      .filter((market) =>
        market.swap === true &&
        market.quote === 'USDT' &&
        market.settle === 'USDT' &&
        market.active !== false
      )
      .map((market) => market.symbol)
      .slice(0, Math.max(1, Math.min(500, options.maxMarkets ?? 250)));

    if (symbols.length === 0) return [];

    const tickers = await exchange.fetchTickers(symbols);
    const marketBySymbol = new Map(Object.values(markets).map((market) => [market.symbol, market]));
    const normalized: NormalizedPublicTicker[] = [];

    for (const [marketSymbol, ticker] of Object.entries(tickers)) {
      const market = marketBySymbol.get(marketSymbol);
      if (!market) continue;
      const item = normalizePublicTicker(exchangeId, market, ticker, options.now);
      if (item) normalized.push(item);
    }

    return normalized;
  } finally {
    await exchange.close().catch(() => undefined);
  }
}

/**
 * Fetch a public order book snapshot for research only.
 * No order placement/cancellation API is exposed from this module.
 */
export async function fetchPublicOrderBook(
  exchangeId: PublicExchangeId,
  marketSymbol: string,
  limit = 50,
): Promise<{ timestamp: number | null; bids: Array<[number, number]>; asks: Array<[number, number]> }> {
  const exchange = createPublicExchangeClient(exchangeId);
  try {
    if (!exchange.fetchOrderBook) throw new Error(`${exchangeId} does not expose fetchOrderBook`);
    const book = await exchange.fetchOrderBook(marketSymbol, Math.max(1, Math.min(500, limit)));
    return {
      timestamp: Number.isFinite(Number(book.timestamp)) ? Number(book.timestamp) : null,
      bids: book.bids.filter(([price, amount]) =>
        Number.isFinite(price) && price > 0 && Number.isFinite(amount) && amount > 0
      ),
      asks: book.asks.filter(([price, amount]) =>
        Number.isFinite(price) && price > 0 && Number.isFinite(amount) && amount > 0
      ),
    };
  } finally {
    await exchange.close().catch(() => undefined);
  }
}
