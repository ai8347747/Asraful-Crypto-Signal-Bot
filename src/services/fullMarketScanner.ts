/**
 * Full-Market Dynamic Pair Discovery & Tiered Scanner (`src/services/fullMarketScanner.ts`)
 *
 * - Discovers ALL active TRADING USDT pairs (150–350+ live crypto coins) across:
 *   Binance USDT-M Futures (exchangeInfo + ticker/24hr), Bybit Linear Perpetuals,
 *   Bitget USDT-Futures, and OKX SWAP, refreshing catalog every 15 minutes.
 * - Filters out non-crypto/delisted symbols and sorts by 24h USDT Quote Volume & Volatility Momentum.
 * - Partitions coverage into:
 *   • Tier 1 (Top 60 High-Volume Leaders): continuously scanned every 15s cycle
 *   • Tier 2 (Next 150+ Mid-Cap & Trending Movers): rotated in batches of 30 pairs per cycle
 *     so the entire 200+ coin market completes a full sweep every ~60–90 seconds safely.
 * - Computes live Market-Wide Scan Telemetry, Top Movers, and Top 3 Closest Live Market Setups.
 */
import {
  DEFAULT_UNIVERSAL_PAIRS,
  DiscoveredPair,
  ExchangeAvailability,
  ExchangePriceSource,
  MarketDiscoverySnapshot,
  discoverAllActiveUsdtPairs,
  fetchMultiExchangeKlines,
  isBlockedNonCryptoSymbol,
  isVerifiedCryptoPair,
  resolveAggregatedPrice,
  updateVerifiedCryptoWhitelist,
} from './multiExchangeFeed';
import { PairEvaluationSummary } from '../utils/liveMultiCoinScanner';
import {
  HIGH_PROB_VOLUME_SPIKE_RATIO,
  MIN_CORE_PILLARS,
  MIN_CORE_PILLARS_HIGH_PROB,
  MIN_CORE_PILLARS_SNIPER,
  MIN_PRO_SCORE_HIGH_PROB,
  MIN_PRO_SCORE_SNIPER,
  MIN_PRO_SCORE_STANDARD,
  MIN_SIGNAL_VOLUME_RATIO,
  evaluatePureTechnicalConfluence,
  validateHardTechnicalGate,
} from '../utils/technicalEngine';
import { getCachedNewsSentinelSnapshot } from './freeNewsEngine';
import { getCachedFreeProIntel } from './freeCryptoIntelApi';
import { loadEnabledIndicators } from '../utils/indicatorRegistry';
import {
  buildEvaluatedIndicatorItems,
  evaluateEnabledIndicatorsGate,
} from '../utils/indicatorEvaluator';
import { computeAiIndicatorSuite } from '../utils/aiIndicatorsEngine';
import { calculateInstitutionalIndicators } from '../utils/institutionalIndicators';
import { analyzeSMC } from '../utils/smcEngine';
import { computeProIndicators } from '../utils/proIndicators';

export type ScanCoverageMode = 'TOP_50' | 'TOP_100' | 'ALL_MARKET';
export const MULTI_SIGNAL_TIMEFRAMES = ['15m', '1h'] as const;

export const TIER_1_LEADER_COUNT = 100;
export const TIER_2_BATCH_SIZE = 15;
export const STAGGERED_BATCH_SIZE = 15;
export const FULL_DISCOVERY_REFRESH_MS = 15 * 60 * 1000; // 15-minute catalog refresh

export interface TopMoverEntry {
  symbol: string;
  baseCoin: string;
  markPrice: number;
  change24hPct: number;
  quoteVolume24h: number;
}

export interface ClosestMarketSetup {
  symbol: string;
  timeframe?: string;
  signalTier?: 'SNIPER' | 'HIGH_PROBABILITY';
  baseCoin: string;
  price: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  passedCount: number;
  corePillarsPassed: number;
  totalPillars: number;
  confidence: number;
  weightedProScore: number;
  pendingFilter: string;
  exchanges: ExchangeAvailability;
  change24hPct: number;
  quoteVolume24h: number;
}

export interface FullMarketTelemetry {
  coverageMode: ScanCoverageMode;
  analyzedCount: number;
  totalTargetCoins: number;
  totalDiscoveredMarketCoins: number;
  tier1Count: number;
  tier2Cursor: number;
  tier2Total: number;
  fullSweepCount: number;
  lastSweepDurationMs: number;
  topMovers: TopMoverEntry[];
  closestSetups: ClosestMarketSetup[];
  lastDiscoveryAt: number;
}

export interface TieredScanPartition {
  scopedPairs: DiscoveredPair[];
  tier1Pairs: DiscoveredPair[];
  tier2Pairs: DiscoveredPair[];
}

export interface CachedCatalogState {
  snapshot: MarketDiscoverySnapshot;
  discoveredAt: number;
}

let cachedCatalog: CachedCatalogState | null = null;

/**
 * Formats 24h USDT quote volume concisely (e.g. $18.5B, $420M, $9.4M).
 */
export function formatCompactVolume(quoteVolume24h: number): string {
  if (!Number.isFinite(quoteVolume24h) || quoteVolume24h <= 0) return '$0';
  if (quoteVolume24h >= 1_000_000_000) return `$${(quoteVolume24h / 1_000_000_000).toFixed(1)}B`;
  if (quoteVolume24h >= 1_000_000) return `$${(quoteVolume24h / 1_000_000).toFixed(1)}M`;
  if (quoteVolume24h >= 1_000) return `$${(quoteVolume24h / 1_000).toFixed(0)}K`;
  return `$${Math.round(quoteVolume24h)}`;
}

/**
 * Composite Liquidity + Volatility Momentum ranking score.
 * Ensures High-Volume Leaders anchor Tier 1 while active trending coins rise rapidly in Tier 2.
 */
export function computeVolumeMomentumScore(pair: Pick<DiscoveredPair, 'quoteVolume24h' | 'change24hPct'>): number {
  const qv = Math.max(0, Number(pair.quoteVolume24h) || 0);
  const absChg = Math.min(25, Math.abs(Number(pair.change24hPct) || 0));
  return qv * (1 + absChg / 15);
}

/**
 * Direct browser fallback across Binance USDT-M Futures, Bybit Linear, Bitget USDT-Futures & OKX SWAP
 * when server `/api/market/discover` is unreachable or cold.
 */
async function discoverDirectPublicExchanges(): Promise<MarketDiscoverySnapshot | null> {
  const fetchJson = async (url: string, timeoutMs = 6000) => {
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

  const [exInfo, binance24h, bybitLinear, bitgetMix, okxSwap] = await Promise.all([
    fetchJson('https://fapi.binance.com/fapi/v1/exchangeInfo', 6500),
    fetchJson('https://fapi.binance.com/fapi/v1/ticker/24hr', 6500),
    fetchJson('https://api.bybit.com/v5/market/tickers?category=linear', 6500),
    fetchJson('https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES', 6500),
    fetchJson('https://www.okx.com/api/v5/market/tickers?instType=SWAP', 6500),
  ]);

  const binanceTrading = new Set<string>();
  if (Array.isArray(exInfo?.symbols)) {
    for (const s of exInfo.symbols) {
      const sym = String(s?.symbol || '').toUpperCase();
      if (
        String(s?.status || '').toUpperCase() === 'TRADING' &&
        String(s?.quoteAsset || '').toUpperCase() === 'USDT' &&
        String(s?.contractType || '').toUpperCase() === 'PERPETUAL' &&
        String(s?.underlyingType || 'COIN').toUpperCase() === 'COIN' &&
        !isBlockedNonCryptoSymbol(sym)
      ) {
        binanceTrading.add(sym);
      }
    }
  }

  const pairMap = new Map<string, DiscoveredPair>();
  const ensure = (sym: string): DiscoveredPair | null => {
    const clean = sym.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (isBlockedNonCryptoSymbol(clean)) return null;
    if (binanceTrading.size > 0 && !binanceTrading.has(clean)) return null;
    let p = pairMap.get(clean);
    if (!p) {
      p = {
        symbol: clean,
        baseCoin: clean.replace(/USDT$/, ''),
        markPrice: 0,
        quoteVolume24h: 0,
        change24hPct: 0,
        vol: 0.03,
        prices: {},
        exchanges: { binance: false, bybit: false, bitget: false, okx: false, kucoin: false },
      };
      pairMap.set(clean, p);
    }
    return p;
  };

  let binanceOnline = false;
  if (Array.isArray(binance24h)) {
    binanceOnline = true;
    for (const row of binance24h) {
      const entry = ensure(String(row?.symbol || ''));
      if (!entry) continue;
      const lp = parseFloat(row?.lastPrice);
      const qv = parseFloat(row?.quoteVolume);
      const chg = parseFloat(row?.priceChangePercent);
      if (Number.isFinite(lp) && lp > 0) {
        entry.prices.binance = lp;
        entry.exchanges.binance = true;
        if (Number.isFinite(qv) && qv > entry.quoteVolume24h) entry.quoteVolume24h = qv;
        if (Number.isFinite(chg)) entry.change24hPct = Number(chg.toFixed(2));
      }
    }
  }

  let bybitOnline = false;
  const bybitList = bybitLinear?.result?.list;
  if (Array.isArray(bybitList)) {
    bybitOnline = true;
    for (const row of bybitList) {
      const entry = ensure(String(row?.symbol || ''));
      if (!entry) continue;
      const lp = parseFloat(row?.markPrice || row?.lastPrice);
      const qv = parseFloat(row?.turnover24h);
      const chg = parseFloat(row?.price24hPcnt) * 100;
      if (Number.isFinite(lp) && lp > 0) {
        entry.prices.bybit = lp;
        entry.exchanges.bybit = true;
        if (Number.isFinite(qv) && qv > entry.quoteVolume24h) entry.quoteVolume24h = qv;
        if (!entry.exchanges.binance && Number.isFinite(chg)) entry.change24hPct = Number(chg.toFixed(2));
      }
    }
  }

  let bitgetOnline = false;
  const bitgetList = bitgetMix?.data;
  if (Array.isArray(bitgetList)) {
    bitgetOnline = true;
    for (const row of bitgetList) {
      const entry = ensure(String(row?.symbol || ''));
      if (!entry) continue;
      const lp = parseFloat(row?.markPrice || row?.lastPr);
      const qv = parseFloat(row?.usdtVolume || row?.quoteVolume);
      const chg = parseFloat(row?.change24h) * 100;
      if (Number.isFinite(lp) && lp > 0) {
        entry.prices.bitget = lp;
        entry.exchanges.bitget = true;
        if (Number.isFinite(qv) && qv > entry.quoteVolume24h) entry.quoteVolume24h = qv;
        if (!entry.exchanges.binance && !entry.exchanges.bybit && Number.isFinite(chg)) {
          entry.change24hPct = Number(chg.toFixed(2));
        }
      }
    }
  }

  let okxOnline = false;
  const okxList = okxSwap?.data;
  if (Array.isArray(okxList)) {
    okxOnline = true;
    for (const row of okxList) {
      const instId = String(row?.instId || '').toUpperCase();
      if (!instId.endsWith('-USDT-SWAP')) continue;
      const base = instId.replace(/-USDT-SWAP$/, '').replace(/[^A-Z0-9]/g, '');
      if (!base) continue;
      const entry = pairMap.get(`${base}USDT`) || pairMap.get(`1000${base}USDT`) || ensure(`${base}USDT`);
      if (!entry) continue;
      const lp = parseFloat(row?.last);
      const open24 = parseFloat(row?.open24h || row?.sodUtc0);
      const qv = parseFloat(row?.volCcy24h) * (Number.isFinite(lp) ? lp : 0);
      if (Number.isFinite(lp) && lp > 0) {
        entry.prices.okx = lp;
        entry.exchanges.okx = true;
        if (Number.isFinite(qv) && qv > entry.quoteVolume24h) entry.quoteVolume24h = qv;
        if (
          !entry.exchanges.binance &&
          !entry.exchanges.bybit &&
          !entry.exchanges.bitget &&
          Number.isFinite(open24) &&
          open24 > 0
        ) {
          entry.change24hPct = Number((((lp - open24) / open24) * 100).toFixed(2));
        }
      }
    }
  }

  const pairs: DiscoveredPair[] = [];
  for (const entry of pairMap.values()) {
    if (binanceOnline && !entry.exchanges.binance) continue;
    const prices = [
      entry.prices.binance,
      entry.prices.bybit,
      entry.prices.bitget,
      entry.prices.okx,
    ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (prices.length === 0) continue;
    prices.sort((a, b) => a - b);
    entry.markPrice = prices[Math.floor(prices.length / 2)];
    entry.vol = Math.min(0.06, Math.max(0.015, Math.abs(entry.change24hPct) / 100 + 0.015));
    const count =
      (entry.exchanges.binance ? 1 : 0) +
      (entry.exchanges.bybit ? 1 : 0) +
      (entry.exchanges.bitget ? 1 : 0) +
      (entry.exchanges.okx ? 1 : 0);
    if (!okxOnline) entry.exchanges.okx = count >= 2 || entry.quoteVolume24h >= 20_000_000;
    entry.exchanges.kucoin = count >= 2 || entry.quoteVolume24h >= 15_000_000;
    pairs.push(entry);
  }

  if (pairs.length === 0) return null;

  pairs.sort((a, b) => computeVolumeMomentumScore(b) - computeVolumeMomentumScore(a));
  updateVerifiedCryptoWhitelist(pairs.map((p) => p.symbol));

  return {
    updatedAt: Date.now(),
    sourcesOnline: {
      binance: binanceOnline,
      bybit: bybitOnline,
      bitget: bitgetOnline,
      okx: okxOnline,
    },
    totalDiscovered: pairs.length,
    pairs: pairs.slice(0, 350),
  };
}

/**
 * Full-market discovery with a 15-minute catalog cadence (plus live ticker refresh support).
 */
export async function discoverFullCryptoMarket(options: {
  forceCatalogRefresh?: boolean;
  refreshLivePrices?: boolean;
} = {}): Promise<MarketDiscoverySnapshot> {
  const now = Date.now();
  if (
    cachedCatalog &&
    !options.forceCatalogRefresh &&
    !options.refreshLivePrices &&
    now - cachedCatalog.discoveredAt < FULL_DISCOVERY_REFRESH_MS &&
    cachedCatalog.snapshot.pairs.length >= 60
  ) {
    return cachedCatalog.snapshot;
  }

  const primary = await discoverAllActiveUsdtPairs(Boolean(options.forceCatalogRefresh || options.refreshLivePrices));
  if (primary.pairs.length >= 60) {
    const sorted = [...primary.pairs].sort(
      (a, b) => computeVolumeMomentumScore(b) - computeVolumeMomentumScore(a)
    );
    const snapshot: MarketDiscoverySnapshot = {
      ...primary,
      pairs: sorted,
      totalDiscovered: Math.max(primary.totalDiscovered, sorted.length),
    };
    cachedCatalog = { snapshot, discoveredAt: now };
    return snapshot;
  }

  // Fallback directly to exchange REST endpoints if backend proxy only had partial data
  const direct = await discoverDirectPublicExchanges();
  if (direct && direct.pairs.length > primary.pairs.length) {
    cachedCatalog = { snapshot: direct, discoveredAt: now };
    return direct;
  }

  return primary;
}

/**
 * Slices discovered pairs according to the selected Scan Coverage mode:
 * - TOP_50: Top 50 coins
 * - TOP_100: Top 100 coins
 * - ALL_MARKET: Entire active market (200–350+ coins)
 */
export function getCoveragePool(
  allPairs: DiscoveredPair[],
  coverageMode: ScanCoverageMode
): DiscoveredPair[] {
  const verified = allPairs.filter(
    (p) => !isBlockedNonCryptoSymbol(p.symbol) && isVerifiedCryptoPair(p.symbol)
  );
  if (coverageMode === 'TOP_50') return verified.slice(0, 65);
  if (coverageMode === 'TOP_100') return verified.slice(0, 100);
  return verified;
}

/**
 * Partitions any coverage pool into:
 * - Tier 1: Top 60 High-Volume Leaders (scanned every 15s cycle)
 * - Tier 2: Next 150+ Mid-Cap & Trending Movers (scanned in rotating batches of 30)
 */
export function partitionTieredScanPool(
  allPairs: DiscoveredPair[],
  coverageMode: ScanCoverageMode
): TieredScanPartition {
  const scopedPairs = getCoveragePool(allPairs, coverageMode);
  const tier1Pairs = scopedPairs.slice(0, TIER_1_LEADER_COUNT);
  const tier2Pairs = scopedPairs.slice(TIER_1_LEADER_COUNT);
  return { scopedPairs, tier1Pairs, tier2Pairs };
}

/**
 * Extracts a rotating batch of `batchSize` (default 30) Tier 2 pairs and returns the next cursor.
 */
export function takeTier2Batch(
  tier2Pairs: DiscoveredPair[],
  cursor: number,
  batchSize = TIER_2_BATCH_SIZE
): { batch: DiscoveredPair[]; nextCursor: number; completedSweep: boolean } {
  if (tier2Pairs.length === 0) {
    return { batch: [], nextCursor: 0, completedSweep: true };
  }
  const safeCursor = cursor >= tier2Pairs.length ? 0 : Math.max(0, cursor);
  const batch: DiscoveredPair[] = [];
  for (let i = 0; i < Math.min(batchSize, tier2Pairs.length); i++) {
    const idx = (safeCursor + i) % tier2Pairs.length;
    batch.push(tier2Pairs[idx]);
  }
  const rawNext = safeCursor + Math.min(batchSize, tier2Pairs.length);
  const completedSweep = rawNext >= tier2Pairs.length;
  return {
    batch,
    nextCursor: completedSweep ? 0 : rawNext,
    completedSweep,
  };
}

/**
 * Extracts a staggered 15-pair rotation batch from the full active pool so the scanner
 * cycles smoothly across 100+ coins without hitting exchange REST rate limits.
 */
export function takeStaggeredBatch(
  allPairs: DiscoveredPair[],
  cursor: number,
  batchSize = STAGGERED_BATCH_SIZE
): { batch: DiscoveredPair[]; nextCursor: number; completedSweep: boolean } {
  return takeTier2Batch(allPairs, cursor, batchSize);
}

/**
 * Top 24h Movers across the entire discovered market (sorted by |change24hPct| among liquid pairs).
 */
export function extractTopMovers(
  pairs: DiscoveredPair[],
  livePrices: Record<string, number> = {},
  priceSource: ExchangePriceSource = 'AUTO',
  count = 6
): TopMoverEntry[] {
  return [...pairs]
    .filter((p) => p.quoteVolume24h >= 5_000_000)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, count)
    .map((p) => ({
      symbol: p.symbol,
      baseCoin: p.baseCoin,
      markPrice: livePrices[p.symbol] || resolveAggregatedPrice(p, priceSource) || p.markPrice,
      change24hPct: p.change24hPct,
      quoteVolume24h: p.quoteVolume24h,
    }));
}

/**
 * Builds the ranked Top 3 Closest Live Market Setups from evaluated pairs that haven't passed 6/6 yet,
 * highlighting exact live price, pillar score (e.g. 5/6), and the specific pending filter.
 */
export function rankClosestMarketSetups(
  evaluations: Iterable<PairEvaluationSummary>,
  pairLookup: Map<string, DiscoveredPair>,
  livePrices: Record<string, number>,
  priceSource: ExchangePriceSource = 'AUTO',
  limit = 20
): ClosestMarketSetup[] {
  const candidates: ClosestMarketSetup[] = [];

  for (const ev of evaluations) {
    if (ev.qualified) continue;
    const report = ev.technicalReport;
    if (!report) continue;
    const meta = pairLookup.get(ev.symbol);
    const livePx =
      livePrices[ev.symbol] ||
      (meta ? resolveAggregatedPrice(meta, priceSource) : 0) ||
      ev.price ||
      report.closePrice;
    if (!Number.isFinite(livePx) || livePx <= 0) continue;

    const failedPillars = report.pillars.filter((p) => !p.passed);
    const coreCount = report.corePillarsPassed ?? report.passedCount;
    const proScore = report.weightedProScore ?? report.confidence;
    const pendingFilter =
      coreCount >= 4 && report.blockedReason
        ? report.blockedReason
        : failedPillars.length > 0
        ? failedPillars.map((p) => `${p.name}: ${p.reading}`).slice(0, 2).join(' · ')
        : report.blockedReason || ev.smcReason || 'Awaiting 68%+ Pro Score';

    candidates.push({
      symbol: ev.symbol,
      timeframe: ev.timeframe || report.timeframe,
      signalTier: report.signalTier,
      baseCoin: meta?.baseCoin || ev.symbol.replace(/USDT$/, ''),
      price: livePx,
      direction: report.direction,
      passedCount: coreCount,
      corePillarsPassed: coreCount,
      totalPillars: report.pillars.length || 6,
      confidence: proScore,
      weightedProScore: proScore,
      pendingFilter,
      exchanges: meta?.exchanges || {
        binance: true,
        bybit: true,
        bitget: true,
        okx: true,
        kucoin: true,
      },
      change24hPct: meta?.change24hPct ?? 0,
      quoteVolume24h: meta?.quoteVolume24h ?? 0,
    });
  }

  candidates.sort((a, b) => {
    if (b.corePillarsPassed !== a.corePillarsPassed) return b.corePillarsPassed - a.corePillarsPassed;
    if (b.weightedProScore !== a.weightedProScore) return b.weightedProScore - a.weightedProScore;
    return b.quoteVolume24h - a.quoteVolume24h;
  });

  const uniqueBySymbol: ClosestMarketSetup[] = [];
  const seenSymbols = new Set<string>();
  for (const item of candidates) {
    if (seenSymbols.has(item.symbol)) continue;
    seenSymbols.add(item.symbol);
    uniqueBySymbol.push(item);
    if (uniqueBySymbol.length >= limit) break;
  }

  return uniqueBySymbol;
}

/**
 * Manual multi-timeframe market scan helper used by the Dashboard / Signal Center "Scan / Generate" button.
 * Simultaneously scans 55+ high-liquidity USDT pairs across 15m, 1H, and 4H timeframes under the tiered
 * SNIPER (≥75% + 5/6 MTF) and HIGH-PROBABILITY (≥66% + 4/6 + >1.3x Vol) engine.
 */
export async function scanMarketPoolForCandidates(params: {
  pairs: DiscoveredPair[];
  coverageMode: ScanCoverageMode;
  selectedSymbol: string;
  timeframe: string;
  timeframes?: string[];
  priceSource: ExchangePriceSource;
  sniperMode?: boolean;
  btcCandles15m?: any[];
  btcCandles1h?: any[];
  altBreadthPct?: number | null;
  onProgress?: (scanned: number, total: number) => void;
}) {
  const scoped = getCoveragePool(
    params.pairs.length > 0 ? params.pairs : DEFAULT_UNIVERSAL_PAIRS,
    params.coverageMode
  );
  const prioritizedAll = [
    ...scoped.filter((p) => p.symbol === params.selectedSymbol),
    ...scoped.filter((p) => p.symbol !== params.selectedSymbol),
  ];
  // Scan 65-70 top high-volume USDT pairs simultaneously on 15m and 1H without saturating rate limits
  const mtfTargetPairs = prioritizedAll.slice(0, Math.min(prioritizedAll.length, 70));
  const scanTimeframes =
    params.timeframes && params.timeframes.length > 0
      ? params.timeframes
      : [...MULTI_SIGNAL_TIMEFRAMES];

  const pairLookup = new Map(mtfTargetPairs.map((p) => [p.symbol, p]));
  const cachedNews = getCachedNewsSentinelSnapshot();
  const btcDom = cachedNews?.globalMarket?.btcDominancePct ?? null;
  const mcapChange24hPct = cachedNews?.globalMarket?.mcapChange24hPct ?? null;
  const enabledMap = loadEnabledIndicators();

  const top20Alts = mtfTargetPairs.filter((p) => p.symbol !== 'BTCUSDT').slice(0, 20);
  const computedAltBreadth =
    params.altBreadthPct !== undefined
      ? params.altBreadthPct
      : top20Alts.length > 0
      ? Number(((top20Alts.filter((p) => p.change24hPct > 0).length / top20Alts.length) * 100).toFixed(1))
      : null;

  interface QualifiedCandidate {
    pair: DiscoveredPair;
    timeframe: string;
    candles: any[];
    candles1h?: any[];
    candles4h?: any[];
    sourceUsed: string;
    tech: ReturnType<typeof evaluatePureTechnicalConfluence>;
  }

  const qualifiedCandidates: QualifiedCandidate[] = [];
  const evaluations: PairEvaluationSummary[] = [];

  const concurrency = 4;
  for (let i = 0; i < mtfTargetPairs.length; i += concurrency) {
    const chunk = mtfTargetPairs.slice(i, i + concurrency);
    const pairBundles = await Promise.all(
      chunk.map(async (pair) => {
        const fetchedMap = new Map<string, { candles: any[]; sourceUsed: string }>();
        await Promise.all(
          scanTimeframes.map(async (tf) => {
            const { candles, sourceUsed, fallback } = await fetchMultiExchangeKlines(
              pair.symbol,
              tf,
              params.priceSource,
              0,
              pair.vol,
              250
            );
            if (!fallback && candles.length >= 201) {
              fetchedMap.set(tf, { candles, sourceUsed });
            }
          })
        );

        const c1h = fetchedMap.get('1h')?.candles;
        const c4h = fetchedMap.get('4h')?.candles;
        const tfItems: QualifiedCandidate[] = [];
        const cachedIntel = getCachedFreeProIntel(pair.symbol);

        for (const tf of scanTimeframes) {
          const hit = fetchedMap.get(tf);
          if (!hit) continue;
          const tech = evaluatePureTechnicalConfluence({
            symbol: pair.symbol,
            timeframe: tf,
            candles: hit.candles,
            lastCandleIsClosed: false,
            liveObiPct: cachedIntel?.obiPct ?? undefined,
            fundingRatePct:
              cachedIntel?.fundingRatePct ??
              cachedNews?.fundingBySymbol?.[pair.symbol.toUpperCase()]?.fundingRatePct ??
              undefined,
            openInterest: cachedIntel?.oiUsd ?? undefined,
            oiChangePct: cachedIntel?.oiChange15mPct ?? cachedIntel?.oiChange1hPct ?? undefined,
            spotPrice: cachedIntel?.indexPrice ?? undefined,
            perpMarkPrice: cachedIntel?.markPrice ?? pair.markPrice,
            basisPct: cachedIntel?.basisPct ?? undefined,
            btcCandles15m: params.btcCandles15m && params.btcCandles15m.length >= 55 ? params.btcCandles15m : undefined,
            btcCandles1h: params.btcCandles1h && params.btcCandles1h.length >= 55 ? params.btcCandles1h : undefined,
            candles1h: c1h && c1h.length >= 60 ? c1h : undefined,
            candles4h: c4h && c4h.length >= 60 ? c4h : undefined,
            btcDominancePct: btcDom,
            altBreadthPct: computedAltBreadth,
            mcapChange24hPct,
          });
          tfItems.push({
            pair,
            timeframe: tf,
            candles: hit.candles,
            candles1h: c1h,
            candles4h: c4h,
            sourceUsed: hit.sourceUsed,
            tech,
          });
        }
        return tfItems;
      })
    );

    for (const item of pairBundles.flat()) {
      const { pair, timeframe: tf, tech } = item;
      const score = tech.weightedProScore ?? tech.confidence;
      const pillars = tech.corePillarsPassed ?? tech.passedCount;
      const vol = tech.volumeRatio ?? 0;

      evaluations.push({
        symbol: pair.symbol,
        timeframe: tf,
        price: tech.closePrice || pair.markPrice,
        direction: tech.direction,
        confidence: score,
        qualified: tech.qualified,
        smcReason: tech.blockedReason || tech.trendStructureLine,
        technicalReport: tech,
      });

      const detectedTier =
        tech.signalTier ??
        (score >= MIN_PRO_SCORE_SNIPER && pillars >= MIN_CORE_PILLARS_SNIPER
          ? 'SNIPER'
          : 'HIGH_PROBABILITY');

      const tierOk = params.sniperMode
        ? detectedTier === 'SNIPER' &&
          score >= MIN_PRO_SCORE_SNIPER &&
          pillars >= MIN_CORE_PILLARS_SNIPER &&
          vol >= MIN_SIGNAL_VOLUME_RATIO
        : (detectedTier === 'SNIPER' &&
            score >= MIN_PRO_SCORE_SNIPER &&
            pillars >= MIN_CORE_PILLARS_SNIPER &&
            vol >= MIN_SIGNAL_VOLUME_RATIO) ||
          (score >= MIN_PRO_SCORE_HIGH_PROB &&
            pillars >= MIN_CORE_PILLARS_HIGH_PROB &&
            vol > HIGH_PROB_VOLUME_SPIKE_RATIO);

      const setupConfirmed = tech.setupStatus !== 'WAIT FOR RETEST / CLOSE';
      if (tech.qualified && tierOk && setupConfirmed && (tech.direction === 'LONG' || tech.direction === 'SHORT')) {
        const hardCheck = validateHardTechnicalGate(tech, tech.direction, detectedTier);
        if (hardCheck.allowed) {
          const cachedIntel = getCachedFreeProIntel(pair.symbol);
          const btcRef =
            params.btcCandles15m && params.btcCandles15m.length >= 25
              ? params.btcCandles15m
              : params.btcCandles1h && params.btcCandles1h.length >= 25
              ? params.btcCandles1h
              : undefined;
          const evaluatedAtCand = buildEvaluatedIndicatorItems({
            report: tech,
            institutionalData: calculateInstitutionalIndicators(item.candles),
            aiSuite: computeAiIndicatorSuite({
              symbol: pair.symbol,
              timeframe: tf,
              candles: item.candles,
              btcCandles: params.btcCandles1h && params.btcCandles1h.length >= 55 ? params.btcCandles1h : undefined,
              liveObiPct: cachedIntel?.obiPct ?? undefined,
              fundingRatePct: cachedIntel?.fundingRatePct ?? undefined,
              oiChangePct: cachedIntel?.oiChange15mPct ?? cachedIntel?.oiChange1hPct ?? undefined,
              basisPct: cachedIntel?.basisPct ?? undefined,
              newsSentinel: cachedNews,
              proIntel: cachedIntel,
              crossExchangePrices: pair.prices,
            }),
            smcResult: analyzeSMC(item.candles),
            proIndicators: computeProIndicators(item.candles, btcRef),
          });
          const toggleGate = evaluateEnabledIndicatorsGate({
            allIndicators: evaluatedAtCand,
            enabledMap,
            direction: tech.direction,
            symbol: pair.symbol,
            atrPct: tech.atrPct,
            candles: item.candles,
            volumeRatio: tech.volumeRatio,
            marketBreadthBullPct: computedAltBreadth,
          });
          if (toggleGate.allowed) {
            qualifiedCandidates.push(item);
          }
        }
      }
    }

    params.onProgress?.(Math.min(i + chunk.length, mtfTargetPairs.length), mtfTargetPairs.length);
  }

  qualifiedCandidates.sort((a, b) => {
    const aSniper = a.tech.signalTier === 'SNIPER' ? 1 : 0;
    const bSniper = b.tech.signalTier === 'SNIPER' ? 1 : 0;
    if (bSniper !== aSniper) return bSniper - aSniper;
    const scoreA = a.tech.weightedProScore ?? a.tech.confidence;
    const scoreB = b.tech.weightedProScore ?? b.tech.confidence;
    return scoreB - scoreA;
  });

  const closestSetups = rankClosestMarketSetups(evaluations, pairLookup, {}, params.priceSource, 20);

  return {
    totalScanned: mtfTargetPairs.length,
    qualifiedCandidates,
    closestSetups,
  };
}
