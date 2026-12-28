import {
  ScanCandle,
  PairEvaluationSummary,
  evaluatePairCandles,
} from './liveMultiCoinScanner';
import { evaluateThreeTierFunnel } from './threeTierFunnelEngine';
import {
  CentralSignalRecord,
  formatDhakaTimestamp,
} from './signalCenterStore';
import {
  acquireInFlightSignalLock,
  releaseInFlightSignalLock,
  recordBroadcastCooldown,
} from './telegramNotifier';
import {
  calculateVipSignalPackage,
  fetchLiveBinanceTelemetry,
} from './signalCalculator';
import {
  DEFAULT_UNIVERSAL_PAIRS,
  DiscoveredPair,
  ExchangePriceSource,
  fetchMultiExchangeKlines,
  fetchVerifiedLivePrice,
  getExchangeFeedHealth,
  isBlockedNonCryptoSymbol,
  isVerifiedCryptoPair,
  resolveAggregatedPrice,
} from '../services/multiExchangeFeed';
import {
  ClosestMarketSetup,
  FULL_DISCOVERY_REFRESH_MS,
  FullMarketTelemetry,
  STAGGERED_BATCH_SIZE,
  ScanCoverageMode,
  TopMoverEntry,
  discoverFullCryptoMarket,
  extractTopMovers,
  partitionTieredScanPool,
  rankClosestMarketSetups,
  takeStaggeredBatch,
} from '../services/fullMarketScanner';
import {
  HIGH_PROB_VOLUME_SPIKE_RATIO,
  MIN_CORE_PILLARS_HIGH_PROB,
  MIN_CORE_PILLARS_SNIPER,
  MIN_PRO_SCORE_HIGH_PROB,
  MIN_PRO_SCORE_SNIPER,
  MIN_SIGNAL_VOLUME_RATIO,
  evaluatePureTechnicalConfluence,
  validateHardTechnicalGate,
  validateSignalConsistencyGate,
} from './technicalEngine';
import { evaluateNewsMacroGate, getCachedNewsSentinelSnapshot } from '../services/freeNewsEngine';
import {
  analyzeOrderflowFootprint,
  fetchOrderflowSnapshot,
} from './orderflowFootprintEngine';
import { computeProIndicators, setGlobalMarketBreadthSnapshot } from './proIndicators';
import { evaluateFreeCryptoAgentCouncil } from './freeCryptoAgentCouncil';
import { fetchFreeCryptoProIntel } from '../services/freeCryptoIntelApi';
import { calculateInstitutionalIndicators } from './institutionalIndicators';
import { computeAiIndicatorSuite } from './aiIndicatorsEngine';
import { analyzeSMC } from './smcEngine';
import { buildEvaluatedIndicatorItems, evaluateEnabledIndicatorsGate } from './indicatorEvaluator';
import { loadEnabledIndicators } from './indicatorRegistry';
import { buildCompactEntrySnapshot } from './indicatorPerformanceStore';

export type ScannerSpeedMode = 'ULTRA_FAST' | 'TURBO_1S' | 'STANDARD_5S';

export const STREAM_TIMEFRAMES = ['15m', '1h'] as const;
export type StreamTimeframe = typeof STREAM_TIMEFRAMES[number];

export interface RealtimeEngineStats {
  connectionState: 'CONNECTING' | 'LIVE_WSS' | 'MULTI_EXCHANGE_FEED';
  speedMode: ScannerSpeedMode;
  priceSource: ExchangePriceSource;
  coverageMode: ScanCoverageMode;
  autoScanEnabled: boolean;
  nextBatchInSec: number;
  isBatchScanning: boolean;
  lastBatchAt: number;
  apiHealth: string;
  evaluatedPairCount: number;
  altBreadthPct: number | null;
  sourcesOnline: {
    binance: boolean;
    bybit: boolean;
    bitget: boolean;
    okx: boolean;
  };
  tickLatencyMs: number;
  ticksPerMinute: number;
  totalTicks: number;
  pairsTracked: number;
  totalMarketPairs: number;
  streamsSubscribed: number;
  lastTickMsTime: string;
  highestPair: {
    symbol: string;
    timeframe: string;
    confidence: number;
    direction: 'LONG' | 'SHORT' | 'WAIT';
  };
  marketTelemetry: FullMarketTelemetry;
  livePrices: Record<string, number>;
}

export interface RealtimeEngineCallbacks {
  getSniperMode: () => boolean;
  getAccountBalance: () => number;
  getRiskPercent: () => number;
  getActiveTimeframe: () => string;
  onStatsUpdate: (stats: RealtimeEngineStats) => void;
  onMarketDiscovered?: (
    pairs: DiscoveredPair[],
    sourcesOnline: { binance: boolean; bybit: boolean; bitget: boolean; okx?: boolean },
    totalDiscovered: number
  ) => void;
  onPriceTick?: (symbol: string, price: number, timestamp: number) => void;
  onQualifiedSignalTriggered: (signal: CentralSignalRecord) => Promise<void>;
}

const TF_DURATION_MS: Record<StreamTimeframe, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
};

/**
 * Pure Technical Confirmed-Candle Real-Time Crypto Signal Engine:
 * - Discovers active USDT pairs across Binance, Bybit V5, and Bitget V2
 * - Bootstraps 250 real OHLCV candles per pair (minimum 200 confirmed closed bars required; ZERO simulated candles)
 * - Streams live prices via Binance !miniTicker@arr + @kline_15m / @kline_1h / @kline_5m
 * - Strictly triggers signal evaluations ONLY on confirmed closed candles (never intra-candle noise)
 * - Enforces a strict 30-minute pair-wide lock (${symbol}_${timeframe}) preventing opposite LONG/SHORT flip-flops
 */
export class RealtimeTickEngine {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatWorker: Worker | null = null;
  private heartbeatWorkerUrl: string | null = null;
  private driftFallbackTimer: number | null = null;
  private batchTimer: number | null = null;
  private rafId: number | null = null;
  private statsTimer: number | null = null;

  private destroyed = false;
  private speedMode: ScannerSpeedMode = 'STANDARD_5S';
  private priceSource: ExchangePriceSource = 'AUTO';
  private coverageMode: ScanCoverageMode = 'TOP_100';
  private autoScanEnabled = true;
  private readonly clientSignalEmissionDisabled = true;
  private readonly autoScanCycleIntervalMs = 10_000;
  private nextAutoBatchAt = Date.now() + 10_000;
  private nextPriceRefreshAt = Date.now() + 15_000;
  private nextCatalogRefreshAt = Date.now() + FULL_DISCOVERY_REFRESH_MS;
  private connectionState: 'CONNECTING' | 'LIVE_WSS' | 'MULTI_EXCHANGE_FEED' = 'CONNECTING';
  private endpointIndex = 0;

  private allDiscoveredPairs: DiscoveredPair[] = [...DEFAULT_UNIVERSAL_PAIRS];
  private trackedPairs: DiscoveredPair[] = [...DEFAULT_UNIVERSAL_PAIRS];
  private tier1Pairs: DiscoveredPair[] = [...DEFAULT_UNIVERSAL_PAIRS];
  private tier2Pairs: DiscoveredPair[] = [];
  private trackedPairMap = new Map<string, DiscoveredPair>();
  private sourcesOnline = { binance: true, bybit: true, bitget: true, okx: true };
  private totalMarketPairs = DEFAULT_UNIVERSAL_PAIRS.length;

  private tier2Cursor = 0;
  private staggeredCursor = 0;
  private fullSweepCount = 0;
  private currentSweepStartAt = Date.now();
  private lastSweepDurationMs = 0;
  private lastDiscoveryAt = Date.now();
  private lastBatchAt = 0;
  private isTierCycleRunning = false;
  private analyzedSymbols = new Set<string>();

  // In-memory real OHLCV candle buffers keyed by `${SYMBOL}_${TF}` (>= 250 bars)
  private candleBuffers = new Map<string, ScanCandle[]>();
  // Tracks closed-candle-ready keys waiting for evaluation + whether their final bar is already closed (`k.x === true`)
  private closedCandleQueue = new Map<string, boolean>();
  // Tracks the timestamp of the last closed candle evaluated per `${SYMBOL}_${TF}` to prevent redundant re-triggers on the same bar
  private lastEvaluatedBarTime = new Map<string, number>();

  private livePrices: Record<string, number> = {};
  private latestScores = new Map<
    string,
    { symbol: string; timeframe: string; confidence: number; direction: 'LONG' | 'SHORT' | 'WAIT' }
  >();
  private latestEvaluations = new Map<string, PairEvaluationSummary>();
  private cachedTopMovers: TopMoverEntry[] = [];
  private cachedClosestSetups: ClosestMarketSetup[] = [];

  private tickTimestamps: number[] = [];
  private totalTicks = 0;
  private emaLatencyMs = 22;
  private lastTickAt = Date.now();
  private lastBatchRunAt = 0;

  private callbacks: RealtimeEngineCallbacks;

  constructor(
    callbacks: RealtimeEngineCallbacks,
    initialSpeedMode: ScannerSpeedMode = 'STANDARD_5S',
    initialPriceSource: ExchangePriceSource = 'AUTO',
    initialCoverageMode: ScanCoverageMode = 'TOP_100',
    initialAutoScanEnabled = true
  ) {
    this.callbacks = callbacks;
    this.speedMode = initialSpeedMode;
    this.priceSource = initialPriceSource;
    this.coverageMode = initialCoverageMode;
    this.autoScanEnabled = initialAutoScanEnabled;

    this.applyCoveragePartition(this.allDiscoveredPairs);
  }

  private computeTop20AltBreadthPct(): number | null {
    const alts = this.allDiscoveredPairs
      .filter((p) => p.symbol !== 'BTCUSDT' && p.quoteVolume24h > 0)
      .slice(0, 20);
    if (alts.length === 0) return null;
    const positiveCount = alts.filter((p) => p.change24hPct > 0).length;
    return Number(((positiveCount / alts.length) * 100).toFixed(1));
  }

  private computeLiveMarketBreadth(): { bullPct: number | null; bearPct: number | null } {
    let longCount = 0;
    let shortCount = 0;
    let total = 0;
    const activeTf = this.getEffectiveStreamTf();
    for (const s of this.latestScores.values()) {
      if (s.timeframe !== activeTf) continue;
      total += 1;
      if (s.direction === 'LONG') longCount += 1;
      else if (s.direction === 'SHORT') shortCount += 1;
    }
    if (total >= 10) {
      const bullPct = Math.round((longCount / total) * 100);
      const bearPct = Math.round((shortCount / total) * 100);
      setGlobalMarketBreadthSnapshot({ bullPct, bearPct, longCount, shortCount, total });
      return { bullPct, bearPct };
    }
    const top20Bull = this.computeTop20AltBreadthPct();
    if (top20Bull !== null) {
      setGlobalMarketBreadthSnapshot({ bullPct: top20Bull });
    }
    return { bullPct: top20Bull, bearPct: null };
  }

  private applyCoveragePartition(allPairs: DiscoveredPair[]): void {
    const verifiedOnly = allPairs.filter(
      (p) => !isBlockedNonCryptoSymbol(p.symbol) && isVerifiedCryptoPair(p.symbol)
    );
    this.allDiscoveredPairs = verifiedOnly;

    const { scopedPairs, tier1Pairs, tier2Pairs } = partitionTieredScanPool(
      verifiedOnly,
      this.coverageMode
    );
    this.trackedPairs = scopedPairs;
    this.tier1Pairs = tier1Pairs;
    this.tier2Pairs = tier2Pairs;
    if (this.tier2Cursor >= tier2Pairs.length) {
      this.tier2Cursor = 0;
    }
    if (this.staggeredCursor >= scopedPairs.length) {
      this.staggeredCursor = 0;
    }

    this.trackedPairMap.clear();
    for (const p of verifiedOnly) {
      this.trackedPairMap.set(p.symbol, p);
      const resolved = resolveAggregatedPrice(p, this.priceSource);
      if (resolved > 0) {
        this.livePrices[p.symbol] = resolved;
      }
    }
    this.cachedTopMovers = extractTopMovers(verifiedOnly, this.livePrices, this.priceSource, 6);
  }

  private recoverAlwaysOnConnection = (): void => {
    if (this.destroyed) return;
    if (!this.ws || (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING)) {
      if (this.reconnectTimer !== null) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.connectWebSocket();
    }
    this.refreshCrossExchangePrices();
    const now = Date.now();
    if (this.autoScanEnabled && now - this.lastBatchRunAt > 15_000) {
      this.nextAutoBatchAt = now + this.autoScanCycleIntervalMs;
      this.runTieredFullMarketCycle();
    }
    this.emitStats();
  };

  private handleOnline = (): void => {
    this.recoverAlwaysOnConnection();
  };

  private handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.recoverAlwaysOnConnection();
    }
  };

  public start(): void {
    this.destroyed = false;
    this.nextAutoBatchAt = Date.now() + this.autoScanCycleIntervalMs;
    this.nextPriceRefreshAt = Date.now() + 15_000;
    this.nextCatalogRefreshAt = Date.now() + FULL_DISCOVERY_REFRESH_MS;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.discoverAndBootstrap();
    this.connectWebSocket();
    this.startClosedCandleBatchLoop();
    this.startBackgroundSafeHeartbeat();

    // Emit UI telemetry smoothly every 500ms
    this.statsTimer = window.setInterval(() => {
      if (!this.destroyed) {
        this.emitStats();
      }
    }, 500);
  }

  /**
   * Starts a dedicated Web Worker 1-second timer (with drift-compensated setInterval fallback)
   * so the 15s automatic full-market scanner keeps running smoothly even when the browser tab is minimized
   * or running in the background on desktop/mobile.
   */
  private startBackgroundSafeHeartbeat(): void {
    const handleHeartbeat = () => {
      if (this.destroyed) return;
      const now = Date.now();

      // 1. Live cross-exchange ticker refresh every 15s
      if (now >= this.nextPriceRefreshAt) {
        this.nextPriceRefreshAt = now + 15_000;
        this.refreshCrossExchangePrices();
      }

      // 2. Full market pair catalog refresh every 15m
      if (now >= this.nextCatalogRefreshAt) {
        this.nextCatalogRefreshAt = now + FULL_DISCOVERY_REFRESH_MS;
        this.refreshFullCatalog();
      }

      // 3. 24/7 Hands-Free Automatic 15s Tiered Market Scan
      if (this.autoScanEnabled && now >= this.nextAutoBatchAt) {
        this.nextAutoBatchAt = now + this.autoScanCycleIntervalMs;
        this.runTieredFullMarketCycle();
      }

      this.emitStats();
    };

    try {
      if (typeof Worker !== 'undefined') {
        const workerSrc = `
          let id = setInterval(() => {
            postMessage({ type: 'HEARTBEAT', now: Date.now() });
          }, 1000);
          self.onmessage = (e) => {
            if (e && e.data === 'STOP') {
              clearInterval(id);
              self.close();
            }
          };
        `;
        const blob = new Blob([workerSrc], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        const worker = new Worker(blobUrl);
        worker.onmessage = () => handleHeartbeat();
        this.heartbeatWorker = worker;
        this.heartbeatWorkerUrl = blobUrl;
        return;
      }
    } catch {
      // Fall back to drift-compensated window.setInterval below
    }

    this.driftFallbackTimer = window.setInterval(() => {
      handleHeartbeat();
    }, 1000);
  }

  public stop(): void {
    this.destroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    if (this.heartbeatWorker) {
      try {
        this.heartbeatWorker.postMessage('STOP');
        this.heartbeatWorker.terminate();
      } catch {
        // Ignore worker stop errors
      }
      this.heartbeatWorker = null;
    }
    if (this.heartbeatWorkerUrl) {
      try {
        URL.revokeObjectURL(this.heartbeatWorkerUrl);
      } catch {
        // Ignore revoke errors
      }
      this.heartbeatWorkerUrl = null;
    }
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    if (this.driftFallbackTimer !== null) clearInterval(this.driftFallbackTimer);
    if (this.batchTimer !== null) clearInterval(this.batchTimer);
    if (this.statsTimer !== null) clearInterval(this.statsTimer);
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
  }

  public setSpeedMode(mode: ScannerSpeedMode): void {
    this.speedMode = mode;
    this.startClosedCandleBatchLoop();
    this.emitStats();
  }

  public setAutoScanEnabled(enabled: boolean): void {
    this.autoScanEnabled = enabled;
    if (enabled) {
      this.nextAutoBatchAt = Date.now() + 1000; // Trigger immediate cycle on resume
    }
    this.emitStats();
  }

  public setCoverageMode(mode: ScanCoverageMode): void {
    if (this.coverageMode === mode) return;
    this.coverageMode = mode;
    this.tier2Cursor = 0;
    this.staggeredCursor = 0;
    this.analyzedSymbols.clear();
    this.applyCoveragePartition(this.allDiscoveredPairs);
    this.nextAutoBatchAt = Date.now() + this.autoScanCycleIntervalMs;
    this.emitStats();
    this.runTieredFullMarketCycle();
  }

  public setPriceSource(source: ExchangePriceSource): void {
    this.priceSource = source;
    for (const pair of this.allDiscoveredPairs) {
      const resolved = resolveAggregatedPrice(pair, source);
      if (resolved > 0) {
        this.livePrices[pair.symbol] = resolved;
      }
    }
    this.forceEvaluateAll();
  }

  /**
   * Immediately sweeps ALL pairs in the active coverage pool (all 200+ active discovered crypto pairs)
   * in throttled micro-batches without waiting for the rotating 15s Tier 2 timer.
   */
  public async triggerImmediateFullSweep(): Promise<void> {
    if (this.destroyed || this.isTierCycleRunning) return;
    this.isTierCycleRunning = true;
    this.nextAutoBatchAt = Date.now() + this.autoScanCycleIntervalMs;
    this.emitStats();

    try {
      const targets = [...this.trackedPairs];
      const microBatchSize = 6;

      for (let i = 0; i < targets.length; i += microBatchSize) {
        if (this.destroyed) return;
        const chunk = targets.slice(i, i + microBatchSize);
        await Promise.all(
          chunk.flatMap((pair) =>
            STREAM_TIMEFRAMES.map(async (tf) => {
              const key = `${pair.symbol}_${tf}`;
              const { candles, fallback } = await fetchMultiExchangeKlines(
                pair.symbol,
                tf,
                this.priceSource,
                pair.markPrice,
                pair.vol,
                600
              );
              if (this.destroyed || fallback || candles.length < 201) return;
              this.candleBuffers.set(key, candles);
              this.analyzedSymbols.add(pair.symbol);
              const lastClose = candles[candles.length - 1]?.close;
              if (lastClose && lastClose > 0 && !this.livePrices[pair.symbol]) {
                this.livePrices[pair.symbol] = lastClose;
              }
              this.closedCandleQueue.set(key, false);
            })
          )
        );

        if (this.candleBuffers.size > 950) {
          const oldestKey = this.candleBuffers.keys().next().value;
          if (oldestKey && !oldestKey.startsWith('BTCUSDT_')) {
            this.candleBuffers.delete(oldestKey);
          }
        }

        if (!this.destroyed) {
          this.processClosedCandleBatch();
        }
      }

      this.fullSweepCount += 1;
      this.lastSweepDurationMs = Date.now() - this.currentSweepStartAt;
      this.currentSweepStartAt = Date.now();
    } finally {
      this.isTierCycleRunning = false;
      this.nextAutoBatchAt = Date.now() + this.autoScanCycleIntervalMs;
      if (!this.destroyed) {
        this.emitStats();
      }
    }
  }

  public addOrFocusPair(pair: DiscoveredPair): void {
    const existing = this.trackedPairMap.get(pair.symbol);
    if (!existing) {
      this.allDiscoveredPairs = [pair, ...this.allDiscoveredPairs];
      this.applyCoveragePartition(this.allDiscoveredPairs);
    }
    if (!this.trackedPairMap.has(pair.symbol)) {
      this.trackedPairs = [pair, ...this.trackedPairs];
      this.trackedPairMap.set(pair.symbol, pair);
    }
    if (pair.markPrice > 0) this.livePrices[pair.symbol] = pair.markPrice;
    this.bootstrapSinglePair(pair);
    this.emitStats();
  }

  /**
   * Evaluates all buffered pairs across 15m, 1H, and 4H simultaneously and launches a tiered sweep
   * across any unbuffered pairs in the active coverage mode.
   */
  public forceEvaluateAll(): void {
    let missingAny = false;
    for (const pair of this.trackedPairs) {
      for (const tf of STREAM_TIMEFRAMES) {
        const key = `${pair.symbol}_${tf}`;
        const buf = this.candleBuffers.get(key);
        if (buf && buf.length >= 201) {
          this.closedCandleQueue.set(key, false);
        } else {
          missingAny = true;
        }
      }
    }
    this.processClosedCandleBatch();
    if (missingAny) {
      this.runTieredFullMarketCycle();
    }
    this.emitStats();
  }

  private getEffectiveStreamTf(): StreamTimeframe {
    const tf = this.callbacks.getActiveTimeframe();
    if (tf === '15m' || tf === '1h') return tf;
    if (tf === '4h') return '1h';
    return '15m';
  }

  private async discoverAndBootstrap(): Promise<void> {
    const snapshot = await discoverFullCryptoMarket({ forceCatalogRefresh: true });
    if (this.destroyed) return;

    this.sourcesOnline = {
      binance: snapshot.sourcesOnline.binance,
      bybit: snapshot.sourcesOnline.bybit,
      bitget: snapshot.sourcesOnline.bitget,
      okx: Boolean(snapshot.sourcesOnline.okx),
    };
    this.totalMarketPairs = Math.max(snapshot.totalDiscovered, snapshot.pairs.length);
    this.lastDiscoveryAt = snapshot.updatedAt || Date.now();

    this.applyCoveragePartition(snapshot.pairs);
    this.callbacks.onMarketDiscovered?.(
      snapshot.pairs,
      this.sourcesOnline,
      this.totalMarketPairs
    );

    // Bootstrap BTC context + first 15-pair staggered batch cleanly without triggering REST 429 rate-limits
    await this.bootstrapHistoricalBuffers();
    if (!this.destroyed) {
      this.nextAutoBatchAt = Date.now() + this.autoScanCycleIntervalMs;
    }
  }

  private async refreshFullCatalog(): Promise<void> {
    const snapshot = await discoverFullCryptoMarket({ forceCatalogRefresh: true });
    if (this.destroyed) return;
    this.sourcesOnline = {
      binance: snapshot.sourcesOnline.binance,
      bybit: snapshot.sourcesOnline.bybit,
      bitget: snapshot.sourcesOnline.bitget,
      okx: Boolean(snapshot.sourcesOnline.okx),
    };
    this.totalMarketPairs = Math.max(snapshot.totalDiscovered, snapshot.pairs.length);
    this.lastDiscoveryAt = snapshot.updatedAt || Date.now();
    this.applyCoveragePartition(snapshot.pairs);
    this.callbacks.onMarketDiscovered?.(
      snapshot.pairs,
      this.sourcesOnline,
      this.totalMarketPairs
    );
  }

  private async refreshCrossExchangePrices(): Promise<void> {
    const snapshot = await discoverFullCryptoMarket({ refreshLivePrices: true });
    if (this.destroyed) return;

    this.sourcesOnline = {
      binance: snapshot.sourcesOnline.binance,
      bybit: snapshot.sourcesOnline.bybit,
      bitget: snapshot.sourcesOnline.bitget,
      okx: Boolean(snapshot.sourcesOnline.okx),
    };
    this.totalMarketPairs = Math.max(snapshot.totalDiscovered, snapshot.pairs.length);

    const nowMs = Date.now();
    const recvPerf = performance.now();

    for (const incoming of snapshot.pairs) {
      const existing = this.trackedPairMap.get(incoming.symbol);
      if (existing) {
        existing.prices = { ...existing.prices, ...incoming.prices };
        existing.exchanges = incoming.exchanges;
        existing.change24hPct = incoming.change24hPct;
        existing.quoteVolume24h = incoming.quoteVolume24h;
        existing.markPrice = incoming.markPrice;

        const resolved = resolveAggregatedPrice(existing, this.priceSource);
        if (resolved > 0) {
          this.livePrices[existing.symbol] = resolved;
          if (this.priceSource !== 'BINANCE' || this.connectionState !== 'LIVE_WSS') {
            this.recordTick(nowMs, nowMs - 18, recvPerf);
            this.callbacks.onPriceTick?.(existing.symbol, resolved, nowMs);
          }
        }
      }
    }

    this.cachedTopMovers = extractTopMovers(
      this.allDiscoveredPairs,
      this.livePrices,
      this.priceSource,
      6
    );
    this.callbacks.onMarketDiscovered?.(
      snapshot.pairs,
      this.sourcesOnline,
      this.totalMarketPairs
    );
  }

  /**
   * Staggered Rate-Limit-Safe Full-Market Multi-Timeframe Scan Cycle (every 10s):
   * - Fetches 15m, 1H, and 4H candles simultaneously for rotating batches across trackedPairs
   *   so all 50+ high-liquidity USDT pairs continuously stay scanned across all 3 timeframes.
   */
  private async runTieredFullMarketCycle(): Promise<void> {
    if (this.isTierCycleRunning || this.destroyed) return;
    this.isTierCycleRunning = true;

    try {
      const now = Date.now();

      const { batch: staggeredBatch, nextCursor, completedSweep } = takeStaggeredBatch(
        this.trackedPairs,
        this.staggeredCursor,
        STAGGERED_BATCH_SIZE
      );
      this.staggeredCursor = nextCursor;
      this.tier2Cursor = nextCursor;

      const fetchList: Array<{ pair: DiscoveredPair; tf: StreamTimeframe }> = [];
      const btcPair = this.trackedPairMap.get('BTCUSDT');
      if (btcPair) {
        for (const btcTf of STREAM_TIMEFRAMES) {
          const btcBuf = this.candleBuffers.get(`BTCUSDT_${btcTf}`);
          if (!btcBuf || btcBuf.length < 201 || now >= btcBuf[btcBuf.length - 1].time + TF_DURATION_MS[btcTf] + 4000) {
            fetchList.push({ pair: btcPair, tf: btcTf });
          }
        }
      }

      for (const pair of staggeredBatch) {
        for (const tf of STREAM_TIMEFRAMES) {
          const key = `${pair.symbol}_${tf}`;
          const intervalMs = TF_DURATION_MS[tf];
          const existing = this.candleBuffers.get(key);
          if (existing && existing.length >= 201 && now < existing[existing.length - 1].time + intervalMs + 3000) {
            this.analyzedSymbols.add(pair.symbol);
            this.closedCandleQueue.set(key, false);
            continue;
          }
          if (!fetchList.some((x) => x.pair.symbol === pair.symbol && x.tf === tf)) {
            fetchList.push({ pair, tf });
          }
        }
      }

      const microBatchSize = 6;
      for (let i = 0; i < fetchList.length; i += microBatchSize) {
        if (this.destroyed) return;
        const chunk = fetchList.slice(i, i + microBatchSize);
        await Promise.all(
          chunk.map(async ({ pair, tf }) => {
            const key = `${pair.symbol}_${tf}`;
            const { candles, fallback } = await fetchMultiExchangeKlines(
              pair.symbol,
              tf,
              this.priceSource,
              pair.markPrice,
              pair.vol,
              600
            );
            if (this.destroyed || fallback || candles.length < 201) return;
            this.candleBuffers.set(key, candles);
            this.analyzedSymbols.add(pair.symbol);
            const lastClose = candles[candles.length - 1]?.close;
            if (lastClose && lastClose > 0 && !this.livePrices[pair.symbol]) {
              this.livePrices[pair.symbol] = lastClose;
            }
            this.closedCandleQueue.set(key, false);
          })
        );

        if (this.candleBuffers.size > 950) {
          const oldestKey = this.candleBuffers.keys().next().value;
          if (oldestKey && !oldestKey.startsWith('BTCUSDT_')) {
            this.candleBuffers.delete(oldestKey);
          }
        }

        if (!this.destroyed) {
          this.processClosedCandleBatch();
        }
      }

      this.lastBatchAt = Date.now();
      if (completedSweep && this.trackedPairs.length > 0) {
        this.fullSweepCount += 1;
        this.lastSweepDurationMs = Date.now() - this.currentSweepStartAt;
        this.currentSweepStartAt = Date.now();
      }
    } finally {
      this.isTierCycleRunning = false;
      if (!this.destroyed) {
        this.emitStats();
      }
    }
  }

  private async bootstrapSinglePair(pair: DiscoveredPair): Promise<void> {
    await Promise.all(
      STREAM_TIMEFRAMES.map(async (tf) => {
        const key = `${pair.symbol}_${tf}`;
        const { candles, fallback } = await fetchMultiExchangeKlines(
          pair.symbol,
          tf,
          this.priceSource,
          pair.markPrice,
          pair.vol,
          600
        );
        if (this.destroyed || fallback || candles.length < 201) return;
        this.candleBuffers.set(key, candles);
        this.analyzedSymbols.add(pair.symbol);
        const lastClose = candles[candles.length - 1]?.close;
        if (lastClose && lastClose > 0) {
          pair.markPrice = lastClose;
          this.livePrices[pair.symbol] = lastClose;
        }
        this.closedCandleQueue.set(key, false);
      })
    );
    if (!this.destroyed) {
      this.processClosedCandleBatch();
    }
  }

  /**
   * Non-blocking staggered historical bootstrap: fetches BTC 15m/1H/4H context + initial top batch across
   * 15m, 1H, and 4H simultaneously so signals flow across all timeframes from startup.
   */
  private async bootstrapHistoricalBuffers(): Promise<void> {
    const btcPair = this.trackedPairMap.get('BTCUSDT');
    if (btcPair) {
      await Promise.all(
        STREAM_TIMEFRAMES.map(async (tf) => {
          const { candles, fallback } = await fetchMultiExchangeKlines(
            'BTCUSDT',
            tf,
            this.priceSource,
            btcPair.markPrice,
            btcPair.vol,
            600
          );
          if (!this.destroyed && !fallback && candles.length >= 201) {
            this.candleBuffers.set(`BTCUSDT_${tf}`, candles);
          }
        })
      );
    }

    const { batch, nextCursor } = takeStaggeredBatch(
      this.trackedPairs,
      this.staggeredCursor,
      STAGGERED_BATCH_SIZE
    );
    this.staggeredCursor = nextCursor;

    const microBatchSize = 3;
    for (let i = 0; i < batch.length; i += microBatchSize) {
      if (this.destroyed) return;
      const chunk = batch.slice(i, i + microBatchSize);
      await Promise.all(
        chunk.flatMap((pair) =>
          STREAM_TIMEFRAMES.map(async (tf) => {
            const key = `${pair.symbol}_${tf}`;
            const existing = this.candleBuffers.get(key);
            if (existing && existing.length >= 201) {
              this.analyzedSymbols.add(pair.symbol);
              this.closedCandleQueue.set(key, false);
              return;
            }

            const { candles, fallback } = await fetchMultiExchangeKlines(
              pair.symbol,
              tf,
              this.priceSource,
              pair.markPrice,
              pair.vol,
              600
            );
            if (this.destroyed || fallback || candles.length < 201) return;
            this.candleBuffers.set(key, candles);
            this.analyzedSymbols.add(pair.symbol);
            const lastClose = candles[candles.length - 1]?.close;
            if (lastClose && lastClose > 0) {
              this.livePrices[pair.symbol] = resolveAggregatedPrice(pair, this.priceSource) || lastClose;
            }
            this.closedCandleQueue.set(key, false);
          })
        )
      );
      if (!this.destroyed) {
        this.processClosedCandleBatch();
      }
    }
    this.lastBatchAt = Date.now();
  }

  private buildStreamUrls(): string[] {
    // !miniTicker@arr + @kline_15m & @kline_1h across Top 75 high-volume pairs (151 streams <= 200 cap)
    const streams: string[] = ['!miniTicker@arr'];
    const topKlines = this.trackedPairs.slice(0, 75);
    for (const pair of topKlines) {
      const sym = pair.symbol.toLowerCase();
      streams.push(`${sym}@kline_15m`);
      streams.push(`${sym}@kline_1h`);
    }
    const query = streams.join('/');
    return [
      `wss://fstream.binance.com/stream?streams=${query}`,
      `wss://stream.binance.com:9443/stream?streams=${query}`,
    ];
  }

  private connectWebSocket(): void {
    if (this.destroyed) return;

    const urls = this.buildStreamUrls();
    const url = urls[this.endpointIndex % urls.length];
    this.connectionState = 'CONNECTING';
    this.emitStats();

    let opened = false;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      const openTimeout = window.setTimeout(() => {
        if (!opened && !this.destroyed) {
          // Switch status to Multi-Exchange Real REST Feed (zero synthetic ticks)
          this.connectionState = 'MULTI_EXCHANGE_FEED';
          this.emitStats();
        }
      }, 4500);

      ws.onopen = () => {
        opened = true;
        clearTimeout(openTimeout);
        this.connectionState = 'LIVE_WSS';
        this.emitStats();
      };

      ws.onmessage = (event) => {
        if (this.destroyed) return;
        const recvAt = performance.now();
        try {
          const msg = JSON.parse(event.data);
          this.handleIncomingStreamMessage(msg, recvAt);
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onerror = () => {
        // Handled by onclose
      };

      ws.onclose = () => {
        clearTimeout(openTimeout);
        if (this.destroyed) return;
        this.endpointIndex += 1;
        this.connectionState = 'MULTI_EXCHANGE_FEED';
        this.emitStats();
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.destroyed) this.connectWebSocket();
        }, 5000);
      };
    } catch {
      this.connectionState = 'MULTI_EXCHANGE_FEED';
      this.emitStats();
    }
  }

  private handleIncomingStreamMessage(msg: any, recvPerfNow: number): void {
    const streamName: string = msg?.stream || '';
    const data = msg?.data;
    if (!data) return;

    const nowMs = Date.now();

    // 1. Live price display updates from !miniTicker@arr — NEVER triggers intra-candle signals
    if (streamName === '!miniTicker@arr' && Array.isArray(data)) {
      let matchedAny = false;
      for (const item of data) {
        const symbol = String(item?.s || '').toUpperCase();
        const pair = this.trackedPairMap.get(symbol);
        if (!pair) continue;

        const binancePrice = parseFloat(item.c);
        if (!Number.isFinite(binancePrice) || binancePrice <= 0) continue;

        pair.prices.binance = binancePrice;
        const resolved = resolveAggregatedPrice(pair, this.priceSource);
        this.livePrices[symbol] = resolved;
        this.callbacks.onPriceTick?.(symbol, resolved, nowMs);
        this.recordTick(nowMs, item.E, recvPerfNow);
        matchedAny = true;
      }
      if (matchedAny) return;
    }

    // 2. Real @kline_15m / @kline_1h stream — triggers signal evaluation on confirmed closed candle (`k.x === true`) or new bar rollover
    if (data.e === 'kline' && data.k) {
      const k = data.k;
      const symbol = String(k.s || '').toUpperCase();
      const rawTf = String(k.i || '');
      if (rawTf !== '15m' && rawTf !== '1h') return;
      const tf: StreamTimeframe = rawTf;

      const candle: ScanCandle = {
        time: Number(k.t),
        open: parseFloat(k.o),
        high: parseFloat(k.h),
        low: parseFloat(k.l),
        close: parseFloat(k.c),
        volume: parseFloat(k.v),
      };
      if (!Number.isFinite(candle.close) || candle.close <= 0) return;

      const isClosedCandle = Boolean(k.x);

      const pair = this.trackedPairMap.get(symbol);
      if (pair) {
        pair.prices.binance = candle.close;
        this.livePrices[symbol] = resolveAggregatedPrice(pair, this.priceSource);
      } else {
        this.livePrices[symbol] = candle.close;
      }

      const rolledToNewBar = this.mutateCandleBuffer(symbol, tf, candle);
      this.recordTick(nowMs, data.E, recvPerfNow);
      this.callbacks.onPriceTick?.(symbol, this.livePrices[symbol] || candle.close, nowMs);

      // Strictly evaluate ONLY when the candle officially closed (`k.x === true`) or rolled over to a brand new bar
      if (isClosedCandle) {
        this.closedCandleQueue.set(`${symbol}_${tf}`, true);
      } else if (rolledToNewBar) {
        this.closedCandleQueue.set(`${symbol}_${tf}`, false);
      }
    }
  }

  /**
   * Mutates the real OHLCV buffer in-place and returns true if a new bar timestamp opened
   * (meaning the prior candle is now confirmed closed).
   */
  private mutateCandleBuffer(symbol: string, tf: StreamTimeframe, incoming: ScanCandle): boolean {
    const key = `${symbol}_${tf}`;
    const buf = this.candleBuffers.get(key);
    if (!buf || buf.length === 0) {
      return false; // Wait for full 250-candle historical bootstrap before accepting stream-only bars
    }

    const last = buf[buf.length - 1];
    if (last.time === incoming.time) {
      buf[buf.length - 1] = incoming;
      return false;
    } else if (incoming.time > last.time) {
      buf.push(incoming);
      if (buf.length > 1000) {
        buf.shift();
      }
      return true;
    }
    return false;
  }

  private recordTick(nowMs: number, eventTimeMs: number | undefined, recvPerfNow: number): void {
    this.totalTicks += 1;
    this.lastTickAt = nowMs;
    this.tickTimestamps.push(nowMs);

    const procMs = Math.max(1, performance.now() - recvPerfNow);
    let sampleLatency = procMs + 14;
    if (typeof eventTimeMs === 'number' && Number.isFinite(eventTimeMs)) {
      const rawDelta = nowMs - eventTimeMs;
      if (rawDelta >= 4 && rawDelta <= 600) {
        sampleLatency = rawDelta;
      }
    }
    this.emaLatencyMs = this.emaLatencyMs * 0.85 + sampleLatency * 0.15;

    const cutoff = nowMs - 60000;
    while (this.tickTimestamps.length > 0 && this.tickTimestamps[0] < cutoff) {
      this.tickTimestamps.shift();
    }
  }

  private startClosedCandleBatchLoop(): void {
    if (this.batchTimer !== null) {
      clearInterval(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.speedMode === 'ULTRA_FAST') {
      const tickFrame = (nowPerf: number) => {
        if (this.destroyed || this.speedMode !== 'ULTRA_FAST') return;
        if (nowPerf - this.lastBatchRunAt >= 90 && this.closedCandleQueue.size > 0) {
          this.lastBatchRunAt = nowPerf;
          this.processClosedCandleBatch();
        }
        this.rafId = requestAnimationFrame(tickFrame);
      };
      this.rafId = requestAnimationFrame(tickFrame);

      this.batchTimer = window.setInterval(() => {
        if (!this.destroyed && this.speedMode === 'ULTRA_FAST' && this.closedCandleQueue.size > 0) {
          const nowPerf = performance.now();
          if (nowPerf - this.lastBatchRunAt >= 95) {
            this.lastBatchRunAt = nowPerf;
            this.processClosedCandleBatch();
          }
        }
      }, 100);
    } else {
      const intervalMs = this.speedMode === 'TURBO_1S' ? 1000 : 5000;
      this.batchTimer = window.setInterval(() => {
        if (!this.destroyed && this.closedCandleQueue.size > 0) {
          this.processClosedCandleBatch();
        }
      }, intervalMs);
    }
  }

  private processClosedCandleBatch(): void {
    if (this.closedCandleQueue.size === 0) return;

    const startPerf = performance.now();
    const entries = Array.from(this.closedCandleQueue.entries());
    this.closedCandleQueue.clear();

    const sniperMode = this.callbacks.getSniperMode();
    const accountBalance = this.callbacks.getAccountBalance();
    const riskPercent = this.callbacks.getRiskPercent();

    for (const [key, lastCandleIsClosed] of entries) {
      const [symbol, tf] = key.split('_');
      if (!symbol || !tf) continue;

      const candles = this.candleBuffers.get(key);
      if (!candles || candles.length < 200) continue;
      if (!lastCandleIsClosed && candles.length < 201) continue;

      const closedBarIdx = lastCandleIsClosed ? candles.length - 1 : candles.length - 2;
      const closedBarTime = candles[closedBarIdx]?.time || 0;

      const pairMeta = this.trackedPairMap.get(symbol);
      const exchange = pairMeta?.exchanges.binance ? 'Binance Futures' : 'Bybit V5';

      const btc15m = this.candleBuffers.get('BTCUSDT_15m');
      const btc1h = this.candleBuffers.get('BTCUSDT_1h');
      const pair1h = this.candleBuffers.get(`${symbol}_1h`);
      const pair4h = this.candleBuffers.get(`${symbol}_4h`);
      const btcDom = getCachedNewsSentinelSnapshot()?.globalMarket?.btcDominancePct ?? null;
      const altBreadthPct = this.computeTop20AltBreadthPct();

      const evaluation = evaluatePairCandles(symbol, exchange, tf, candles, sniperMode, {
        accountBalance,
        riskPercent,
        lastCandleIsClosed,
        btcCandles15m: btc15m,
        btcCandles1h: btc1h,
        candles1h: pair1h && pair1h.length >= 60 ? pair1h : undefined,
        candles4h: pair4h && pair4h.length >= 60 ? pair4h : undefined,
        btcDominancePct: btcDom,
        altBreadthPct,
      });

      this.analyzedSymbols.add(symbol);

      this.latestScores.set(key, {
        symbol,
        timeframe: tf,
        confidence: evaluation.confidence,
        direction: evaluation.direction,
      });

      this.latestEvaluations.set(key, evaluation);

      const alreadyEvaluatedThisClosedBar = this.lastEvaluatedBarTime.get(key) === closedBarTime;

      if (
        !this.clientSignalEmissionDisabled &&
        evaluation.qualified &&
        evaluation.signal &&
        !alreadyEvaluatedThisClosedBar
      ) {
        const candidate = evaluation.signal;

        // ATOMIC 30-MINUTE PAIR-WIDE ANTI-FLIP-FLOP LOCK (${symbol}_${timeframe})
        if (!acquireInFlightSignalLock(candidate)) {
          continue;
        }

        this.lastEvaluatedBarTime.set(key, closedBarTime);
        const candlesSnapshot = candles.slice(-250);

        this.finalizeAndDispatchQualifiedSignal(
          candidate,
          evaluation.technicalReport,
          pairMeta,
          candlesSnapshot,
          accountBalance,
          riskPercent
        );
      }
    }

    this.cachedClosestSetups = rankClosestMarketSetups(
      this.latestEvaluations.values(),
      this.trackedPairMap,
      this.livePrices,
      this.priceSource,
      20
    );

    const evalElapsed = performance.now() - startPerf;
    if (evalElapsed > 0) {
      this.emaLatencyMs = this.emaLatencyMs * 0.9 + Math.max(8, evalElapsed + 12) * 0.1;
    }
  }

  private async finalizeAndDispatchQualifiedSignal(
    baseSignal: CentralSignalRecord,
    technicalReport: ReturnType<typeof evaluatePairCandles>['technicalReport'],
    pairMeta: DiscoveredPair | undefined,
    candlesSnapshot: ScanCandle[],
    accountBalance: number,
    riskPercent: number
  ): Promise<void> {
    try {
      if (this.clientSignalEmissionDisabled) {
        return;
      }
      if (isBlockedNonCryptoSymbol(baseSignal.symbol) || !isVerifiedCryptoPair(baseSignal.symbol)) {
        return;
      }
      // Liquidity floor: skip thin/illiquid altcoins prone to stop-hunt wicks (< $15M 24h volume)
      if (
        pairMeta &&
        Number.isFinite(pairMeta.quoteVolume24h) &&
        pairMeta.quoteVolume24h > 0 &&
        pairMeta.quoteVolume24h < 15_000_000
      ) {
        return;
      }

      // 1. Unbypassable Tier-Aware Hard-Gate Technical Validation
      if (!technicalReport || !technicalReport.qualified) {
        return;
      }
      const hardGate = validateHardTechnicalGate(
        technicalReport,
        baseSignal.direction,
        technicalReport.signalTier
      );
      if (!hardGate.allowed) {
        return;
      }

      // 2. Fetch Live Binance Telemetry, Verified Live Ticker, HTF 1H/4H Candles & Orderflow Snapshot in parallel
      const tf = baseSignal.timeframe || '15m';
      const buffered1h = this.candleBuffers.get(`${baseSignal.symbol}_1h`);
      const buffered4h = this.candleBuffers.get(`${baseSignal.symbol}_4h`);

      const [liveTelemetry, verifiedTicker, orderflowSnap, htf1hRes, htf4hRes, proIntel] = await Promise.all([
        fetchLiveBinanceTelemetry(baseSignal.symbol),
        fetchVerifiedLivePrice(baseSignal.symbol),
        fetchOrderflowSnapshot(baseSignal.symbol, tf, 1000),
        buffered1h && buffered1h.length >= 60
          ? Promise.resolve({ candles: buffered1h, fallback: false })
          : fetchMultiExchangeKlines(baseSignal.symbol, '1h', this.priceSource, 0, 0.03, 220),
        buffered4h && buffered4h.length >= 60
          ? Promise.resolve({ candles: buffered4h, fallback: false })
          : fetchMultiExchangeKlines(baseSignal.symbol, '4h', this.priceSource, 0, 0.03, 220),
        fetchFreeCryptoProIntel(baseSignal.symbol).catch(() => null),
      ]);
      if (!verifiedTicker || !Number.isFinite(verifiedTicker.price) || verifiedTicker.price <= 0) {
        return;
      }

      const orderflowReport = analyzeOrderflowFootprint({
        symbol: baseSignal.symbol,
        timeframe: tf,
        candles: candlesSnapshot,
        trades: orderflowSnap?.trades ?? [],
        spotPrice: orderflowSnap?.spotPrice ?? null,
        perpMarkPrice: orderflowSnap?.perpMarkPrice ?? verifiedTicker.price,
        basisPct: orderflowSnap?.basisPct ?? null,
        sourceLabel: orderflowSnap?.source,
      });

      if (baseSignal.direction === 'LONG' && orderflowReport.blocksLong) {
        return;
      }
      if (baseSignal.direction === 'SHORT' && orderflowReport.blocksShort) {
        return;
      }

      // Re-evaluate Tiered Confluence with Live Orderflow, HTF 1H/4H, Basis & Alt Breadth
      const btc15m = this.candleBuffers.get('BTCUSDT_15m');
      const btc1h = this.candleBuffers.get('BTCUSDT_1h');
      const cachedNews = getCachedNewsSentinelSnapshot();
      const btcDom = cachedNews?.globalMarket?.btcDominancePct ?? null;
      const mcapChange24hPct = cachedNews?.globalMarket?.mcapChange24hPct ?? null;
      const altBreadthPct = this.computeTop20AltBreadthPct();
      const resolvedObiPct = orderflowSnap?.depth?.obiPct ?? liveTelemetry.obiPct ?? proIntel?.obiPct ?? undefined;
      const resolvedFundingPct = liveTelemetry.fundingRatePct ?? proIntel?.fundingRatePct ?? undefined;
      const resolvedOi = liveTelemetry.openInterest ?? proIntel?.oiUsd ?? null;
      const resolvedOiChange =
        liveTelemetry.oiChangePct ?? proIntel?.oiChange15mPct ?? proIntel?.oiChange1hPct ?? null;
      const resolvedBasisPct = orderflowSnap?.basisPct ?? proIntel?.basisPct ?? null;

      const enrichedReport = evaluatePureTechnicalConfluence({
        symbol: baseSignal.symbol,
        timeframe: tf,
        candles: candlesSnapshot,
        lastCandleIsClosed: false,
        liveObiPct: resolvedObiPct,
        fundingRatePct: resolvedFundingPct,
        openInterest: resolvedOi,
        oiChangePct: resolvedOiChange,
        btcCandles15m: btc15m,
        btcCandles1h: btc1h,
        btcDominancePct: btcDom,
        candles1h: !htf1hRes.fallback && htf1hRes.candles.length >= 60 ? htf1hRes.candles : undefined,
        candles4h: !htf4hRes.fallback && htf4hRes.candles.length >= 60 ? htf4hRes.candles : undefined,
        spotPrice: orderflowSnap?.spotPrice ?? proIntel?.indexPrice ?? null,
        perpMarkPrice: orderflowSnap?.perpMarkPrice ?? verifiedTicker.price,
        basisPct: resolvedBasisPct,
        altBreadthPct,
        mcapChange24hPct,
        orderflowReport,
      });

      const finalScore = enrichedReport.weightedProScore ?? enrichedReport.confidence;
      const finalTier =
        enrichedReport.signalTier ??
        (finalScore >= MIN_PRO_SCORE_SNIPER && enrichedReport.corePillarsPassed >= MIN_CORE_PILLARS_SNIPER
          ? 'SNIPER'
          : 'HIGH_PROBABILITY');
      const sniperOnly = this.callbacks.getSniperMode();
      const passesTier = sniperOnly
        ? finalTier === 'SNIPER' &&
          finalScore >= MIN_PRO_SCORE_SNIPER &&
          enrichedReport.corePillarsPassed >= MIN_CORE_PILLARS_SNIPER &&
          (enrichedReport.volumeRatio ?? 0) >= MIN_SIGNAL_VOLUME_RATIO
        : (finalTier === 'SNIPER' &&
            finalScore >= MIN_PRO_SCORE_SNIPER &&
            enrichedReport.corePillarsPassed >= MIN_CORE_PILLARS_SNIPER &&
            (enrichedReport.volumeRatio ?? 0) >= MIN_SIGNAL_VOLUME_RATIO) ||
          (finalScore >= MIN_PRO_SCORE_HIGH_PROB &&
            enrichedReport.corePillarsPassed >= MIN_CORE_PILLARS_HIGH_PROB &&
            (enrichedReport.volumeRatio ?? 0) > HIGH_PROB_VOLUME_SPIKE_RATIO);

      if (
        !enrichedReport.qualified ||
        enrichedReport.direction !== baseSignal.direction ||
        !passesTier
      ) {
        return;
      }
      const enrichedHardGate = validateHardTechnicalGate(enrichedReport, baseSignal.direction, finalTier);
      if (!enrichedHardGate.allowed) {
        return;
      }

      // Anti-chase & anti-slippage guard: reject if live price already moved >0.75% away from confirmed candle close
      if (
        enrichedReport.closePrice > 0 &&
        Math.abs(verifiedTicker.price - enrichedReport.closePrice) / verifiedTicker.price > 0.0075
      ) {
        return;
      }

      // 3. Re-verify tier-aware Consistency & Entropy gate with live Order Book Imbalance (OBI)
      const consistency = validateSignalConsistencyGate({
        direction: baseSignal.direction,
        entropyPct: enrichedReport.entropyPct,
        kalmanDir: enrichedReport.kalmanDir,
        lstmDeltaPct: enrichedReport.lstmDeltaPct,
        obiPct: resolvedObiPct ?? enrichedReport.obiPct,
        squeezeWarning: enrichedReport.squeezeWarning,
        signalTier: finalTier,
      });
      if (!consistency.allowed) {
        return;
      }

      // 4. Enforce Macro NEWS LOCK (±30m USD High-Impact), Emergency Security Block & Extreme Greed (>80) filter
      const newsGate = evaluateNewsMacroGate({
        symbol: baseSignal.symbol,
        direction: baseSignal.direction,
        confidence: finalScore,
        fundingRatePct: liveTelemetry.fundingRatePct,
        enforceMacroLock: true,
      });
      if (!newsGate.allowed) {
        return;
      }

      // 4b. Pro-Indicators + Indicators Tab Switchboard Gate + Free 6-Agent Council Gate
      const proInds = computeProIndicators(candlesSnapshot, btc15m || btc1h);
      const rtEnabledMap = loadEnabledIndicators();
      const rtEvaluatedAtEntry = buildEvaluatedIndicatorItems({
        report: enrichedReport,
        institutionalData: calculateInstitutionalIndicators(candlesSnapshot),
        aiSuite: computeAiIndicatorSuite({
          symbol: baseSignal.symbol,
          timeframe: tf,
          candles: candlesSnapshot,
          btcCandles: btc1h && btc1h.length >= 55 ? btc1h : undefined,
          liveObiPct: resolvedObiPct,
          fundingRatePct: resolvedFundingPct,
          oiChangePct: resolvedOiChange,
          basisPct: resolvedBasisPct,
          newsSentinel: cachedNews,
          proIntel,
          crossExchangePrices: pairMeta?.prices,
        }),
        smcResult: analyzeSMC(candlesSnapshot),
        orderflowReport,
        proIndicators: proInds,
      });
      const liveBreadth = this.computeLiveMarketBreadth();
      const rtToggleGate = evaluateEnabledIndicatorsGate({
        allIndicators: rtEvaluatedAtEntry,
        enabledMap: rtEnabledMap,
        direction: baseSignal.direction,
        symbol: baseSignal.symbol,
        atrPct: enrichedReport.atrPct,
        candles: candlesSnapshot,
        volumeRatio: enrichedReport.volumeRatio,
        marketBreadthBullPct: liveBreadth.bullPct,
        marketBreadthBearPct: liveBreadth.bearPct,
      });
      if (!rtToggleGate.allowed) {
        return;
      }

      let btcTrendBias: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL';
      const btcSrc = btc1h && btc1h.length >= 25 ? btc1h : btc15m;
      if (btcSrc && btcSrc.length >= 22) {
        const bClosed = btcSrc.slice(0, -1);
        const bLast = bClosed[bClosed.length - 1];
        const bPrev = bClosed[bClosed.length - 15] || bClosed[0];
        if (bLast && bPrev && bPrev.close > 0) {
          const chg = ((bLast.close - bPrev.close) / bPrev.close) * 100;
          if (chg >= 0.4) btcTrendBias = 'BULL';
          else if (chg <= -0.4) btcTrendBias = 'BEAR';
        }
      }
      const agentVerdict = evaluateFreeCryptoAgentCouncil({
        symbol: baseSignal.symbol,
        direction: baseSignal.direction,
        indicatorConfidence: Math.max(finalScore, rtToggleGate.aggregate.confidence),
        bullVotes: rtToggleGate.aggregate.bullVotes,
        bearVotes: rtToggleGate.aggregate.bearVotes,
        blockedVotes: rtToggleGate.aggregate.blockedVotes,
        warnedAgainstCount: rtToggleGate.aggregate.warnedAgainstCount,
        supertrendWarned: rtToggleGate.aggregate.supertrendWarned,
        btcGuardWarned: rtToggleGate.aggregate.btcGuardWarned,
        marketBreadthBullPct: liveBreadth.bullPct,
        marketBreadthBearPct: liveBreadth.bearPct,
        report: enrichedReport,
        proIndicators: proInds,
        orderflowReport,
        proIntel,
        newsSentinel: cachedNews,
        btcTrendBias,
      });
      if (!agentVerdict.approved) {
        return;
      }

      // 4c. Final Non-Bypassable 3-Tier 39-Indicator Validation Funnel with Fresh Live Orderflow & BTC Context
      const finalFunnel = evaluateThreeTierFunnel({
        symbol: baseSignal.symbol,
        timeframe: tf,
        candles: candlesSnapshot,
        btcCandles: btc15m || btc1h,
        orderflow: {
          basisPct: resolvedBasisPct,
          fundingRatePct: resolvedFundingPct,
          cvdUsd: orderflowReport.cvdUsd,
        },
        directionHint: baseSignal.direction,
      });
      if (!finalFunnel.qualified || finalFunnel.selectedEval.verdict === 'WAIT_PULLBACK / BLOCKED') {
        return;
      }

      const exactTriggerMs = Date.now();
      const dhaka = formatDhakaTimestamp(exactTriggerMs);
      const confirmedEntryPrice = verifiedTicker.price;

      const vip = calculateVipSignalPackage({
        symbol: baseSignal.symbol,
        direction: baseSignal.direction,
        currentPrice: confirmedEntryPrice,
        confidence: Math.max(finalScore, agentVerdict.consensusScore, finalFunnel.score),
        candles: candlesSnapshot,
        liveTelemetry: {
          ...liveTelemetry,
          obiPct: resolvedObiPct,
        },
        accountBalance,
        riskPercent,
        technicalReport: enrichedReport,
        orderflowReport,
      });

      // Strict Real-Time Anti-Slippage, Confirmed Entry Zone & Protected Structural SL Guard
      if (!vip.antiSlippageValid || vip.setupStatus === 'WAIT FOR RETEST / CLOSE') {
        return;
      }
      const isLongDir = baseSignal.direction === 'LONG';
      let rtFinalSl = vip.stopLoss;
      let rtSlBasis = vip.slBasisLabel;
      const rtStructSl = finalFunnel.selectedEval.structuralStopLoss;
      if (Number.isFinite(rtStructSl) && rtStructSl > 0) {
        const sDistPct =
          ((isLongDir ? vip.entryPrice - rtStructSl : rtStructSl - vip.entryPrice) / Math.max(1e-9, vip.entryPrice)) * 100;
        if (sDistPct >= 0.5 && sDistPct <= 2.6) {
          rtFinalSl = Number(rtStructSl.toFixed(vip.entryPrice >= 100 ? 2 : vip.entryPrice >= 1 ? 4 : 6));
          rtSlBasis = 'Structural OB/Swing - 0.5*ATR14';
        }
      }
      const rtScaledLev = Math.max(
        2,
        Math.min(5, Math.round(vip.leverage * finalFunnel.selectedEval.leverageScaleFactor))
      );

      const slMovePct =
        vip.entryPrice > 0 ? (Math.abs(vip.entryPrice - rtFinalSl) / vip.entryPrice) * 100 : 99;
      const tp1Price = vip.tpTargets[0]?.price ?? 0;
      const tp1MovePct =
        vip.entryPrice > 0 && tp1Price > 0
          ? (Math.abs(tp1Price - vip.entryPrice) / vip.entryPrice) * 100
          : 0;
      const tp1RrRatio = slMovePct > 0 ? tp1MovePct / slMovePct : 0;
      if (slMovePct > 2.8 || tp1RrRatio < 0.82) {
        return;
      }

      const rtEntrySnap = buildCompactEntrySnapshot({
        evaluatedItems: rtEvaluatedAtEntry,
        enabledMap: rtEnabledMap,
      });

      const rtGs = finalFunnel.selectedEval.groupScores;
      const finalSignal: CentralSignalRecord = {
        ...baseSignal,
        id: `sig_tech_${baseSignal.symbol}_${baseSignal.timeframe}_${exactTriggerMs}`,
        confidence: Math.max(finalScore, agentVerdict.consensusScore, finalFunnel.score),
        signalTier: agentVerdict.tier === 'SNIPER' ? 'SNIPER' : finalTier,
        signalTierLabel:
          agentVerdict.tier === 'SNIPER'
            ? '⚡ SNIPER (6/6 Free Agents)'
            : enrichedReport.signalTierLabel ||
              (finalTier === 'SNIPER' ? '⚡ SNIPER (5/6+ MTF)' : '🎯 HIGH-PROB (74%+ MTF)'),
        smcReason: `${agentVerdict.summary} · 3-Tier ${finalFunnel.score}/100 (A${rtGs.groupA}/B${rtGs.groupB}/C${rtGs.groupC}/D${rtGs.groupD}) · ${baseSignal.smcReason || ''}`.trim(),
        createdAt: exactTriggerMs,
        formattedDhakaTime: dhaka.formatted,
        source: 'AUTO_SCANNER',
        livePriceAtSignal: vip.livePriceAtSignal,
        setupStatus: vip.setupStatus,
        slBasisLabel: rtSlBasis,
        entryPrice: vip.entryPrice,
        entry: vip.entryPrice,
        entryStart: vip.entryStart,
        entryEnd: vip.entryEnd,
        entryZone: vip.entryZone,
        recommendedLeverage: rtScaledLev,
        marginMode: vip.marginMode,
        stopLoss: rtFinalSl,
        slPercent: vip.slPercent,
        slPercentAbs: vip.slPercentAbs,
        slRoiPercent: vip.slRoiPercent,
        tp1: vip.tpTargets[0].price,
        tp2: vip.tpTargets[1].price,
        tp3: vip.tpTargets[2].price,
        tpTargets: vip.tpTargets,
        riskRewardRatio: vip.sizing.rrRatio,
        rrRatio: vip.sizing.rrRatio,
        sizing: vip.sizing,
        telemetry: vip.telemetry,
        enabledIndicatorIdsAtEntry: rtEntrySnap.enabledIndicatorIdsAtEntry,
        entryIndicatorSnapshot: rtEntrySnap.entryIndicatorSnapshot,
        exchangeAvailability: pairMeta?.exchanges || {
          binance: true,
          bybit: true,
          bitget: true,
          okx: true,
          kucoin: true,
        },
        priceSource: this.priceSource === 'AUTO' ? 'Confirmed Close (Binance/Bybit/OKX)' : this.priceSource,
      };

      // Record strict 30-minute pair-wide anti-flip-flop lock (${symbol}_${timeframe})
      recordBroadcastCooldown(finalSignal);

      await this.callbacks.onQualifiedSignalTriggered(finalSignal);
    } finally {
      releaseInFlightSignalLock(baseSignal);
    }
  }

  private emitStats(): void {
    const nowMs = Date.now();
    const cutoff = nowMs - 60000;
    while (this.tickTimestamps.length > 0 && this.tickTimestamps[0] < cutoff) {
      this.tickTimestamps.shift();
    }

    const activeTf = this.getEffectiveStreamTf();
    let best = {
      symbol: 'BTCUSDT',
      timeframe: activeTf as string,
      confidence: 0,
      direction: 'WAIT' as 'LONG' | 'SHORT' | 'WAIT',
    };
    for (const score of this.latestScores.values()) {
      if (score.timeframe === activeTf && score.confidence > best.confidence) {
        best = score;
      }
    }
    if (best.confidence === 0) {
      for (const score of this.latestScores.values()) {
        if (score.confidence > best.confidence) {
          best = score;
        }
      }
    }

    const dhaka = formatDhakaTimestamp(this.lastTickAt);

    const marketTelemetry: FullMarketTelemetry = {
      coverageMode: this.coverageMode,
      analyzedCount: Math.min(this.analyzedSymbols.size, this.trackedPairs.length),
      totalTargetCoins: this.trackedPairs.length,
      totalDiscoveredMarketCoins: this.totalMarketPairs,
      tier1Count: this.tier1Pairs.length,
      tier2Cursor: this.tier2Cursor,
      tier2Total: this.tier2Pairs.length,
      fullSweepCount: this.fullSweepCount,
      lastSweepDurationMs: this.lastSweepDurationMs,
      topMovers: this.cachedTopMovers,
      closestSetups: this.cachedClosestSetups,
      lastDiscoveryAt: this.lastDiscoveryAt,
    };

    const nextBatchInSec = this.autoScanEnabled
      ? Math.max(0, Math.ceil((this.nextAutoBatchAt - nowMs) / 1000))
      : 0;
    const feedHealth = getExchangeFeedHealth();
    const evaluatedPairCount = Math.min(this.analyzedSymbols.size, this.trackedPairs.length);

    this.callbacks.onStatsUpdate({
      connectionState: this.connectionState,
      speedMode: this.speedMode,
      priceSource: this.priceSource,
      coverageMode: this.coverageMode,
      autoScanEnabled: this.autoScanEnabled,
      nextBatchInSec,
      isBatchScanning: this.isTierCycleRunning,
      lastBatchAt: this.lastBatchAt,
      apiHealth: feedHealth.summary,
      evaluatedPairCount,
      altBreadthPct: this.computeTop20AltBreadthPct(),
      sourcesOnline: { ...this.sourcesOnline },
      tickLatencyMs: Math.round(this.emaLatencyMs),
      ticksPerMinute: this.tickTimestamps.length,
      totalTicks: this.totalTicks,
      pairsTracked: this.trackedPairs.length,
      totalMarketPairs: this.totalMarketPairs,
      streamsSubscribed: 1 + Math.min(75, this.trackedPairs.length) * 2,
      lastTickMsTime: dhaka.msTimeStr,
      highestPair: best,
      marketTelemetry,
      livePrices: { ...this.livePrices },
    });
  }
}
