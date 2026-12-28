/**
 * 100% Real-Time Live Orderflow, Liquidation & Tri-Platform Signal Engine (Server-Side)
 *
 * Strictly indicator-free. Aggregates free public real-time exchange streams:
 *  - Binance Futures WebSocket: !forceOrder@arr (REAL forced liquidations)
 *  - Binance Futures WebSocket: !markPrice@arr@1s (REAL 1s mark prices & funding rates)
 *  - Binance Futures / Spot REST, Bybit V5, OKX V5, Hyperliquid DEX (with real wallet addresses), Deribit Options
 *  - VoLO (Volume-Order-Limit-Observation) historical L2 wall memory (ADDED / PULLED / SUSTAINED / ABSORBED)
 *  - Cross-Instrument BTCUSDT real-time correlation context
 *  - Live Tri-Platform Profit Signal Generator & Mark-Price Outcome Tracker (NO Shadow Mode)
 */

import fs from 'fs';
import path from 'path';
import {
  DEFAULT_GOSHA_PARAMS,
  runFullProSuiteAnalysis,
  type FullProSuiteAnalysis,
  type ProSuiteLiveLiquidation,
  type ProSuiteServerPayload,
  type ProSuiteVoloWallEvent,
  type ProSuiteWhaleTrade,
} from './src/utils/proOrderflowSuiteEngine.ts';
import {
  ROUND_TRIP_FEE_RATE,
  MAX_TRADE_LEVERAGE,
  TP_NET_TARGET_PCT,
  SL_NET_TARGET_PCT,
  calculateTradeMetrics,
  isValidCryptoTicker,
  roundPricePrecision,
} from './src/utils/tradeMetrics.ts';

export const PRO_SUITE_TOP_PAIRS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'BNBUSDT',
  'DOGEUSDT',
  'SUIUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'ADAUSDT',
  'NEARUSDT',
  'ARBUSDT',
] as const;

export interface LiveProSuiteSignalRecord {
  id: string;
  symbol: string;
  interval: string;
  direction: 'LONG' | 'SHORT';
  grade: 'A+ INSTITUTIONAL' | 'A HIGH CONVICTION' | 'B WATCHLIST';
  score: number;
  pillarAgreement: number;
  entryPrice: number;
  currentPrice: number;
  slPrice: number;
  tp1Price: number;
  tp2Price: number;
  tp3Price: number;
  tp3Label: string;
  leverage: number;
  feeRatePct: number;
  liveNetRoiPct: number;
  peakNetRoiPct: number;
  drawdownNetRoiPct: number;
  status: 'OPEN' | 'WIN_10' | 'LOSS_5';
  openedAt: number;
  closedAt: number | null;
  closedPrice: number | null;
  closeReason: string | null;
  pillars: {
    bookmap: { bias: string; score: number };
    coinglass: { bias: string; score: number };
    deltariver: { bias: string; score: number };
  };
  rationale: string[];
  sourcesOnline: string[];
  executionMode: 'REAL_TIME_LIVE';
}

export interface ProSuiteScreenerRow {
  symbol: string;
  markPrice: number;
  basisPct: number | null;
  oiUsd: number | null;
  oiChange1hPct: number | null;
  fundingPct: number | null;
  arbSpreadPct: number;
  whaleSpreadPct: number;
  cvdLeader: string;
  bookPressurePct: number;
  liveLiqLongUsd: number;
  liveLiqShortUsd: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  watchlistDirection: 'LONG' | 'SHORT' | null;
  grade: string;
  score: number;
  pillarAgreement: number;
  persistenceCount: number;
  guardBlockedReason: string | null;
  pillars: {
    bookmap: number;
    coinglass: number;
    deltariver: number;
  };
  updatedAt: number;
}

const SIGNAL_LEDGER_PATH = path.resolve(process.cwd(), 'data', 'pro_suite_live_signals.json');
const SIGNAL_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4h per-symbol dedup cooldown
const STREAK_MAX_GAP_MS = 12 * 60 * 1000; // max time between two consecutive sweeps of the same symbol
const UNIVERSE_REFRESH_MS = 10 * 60 * 1000; // refresh all-pair list every 10m
const MIN_PAIR_VOLUME_24H_USD = 1_000_000; // matches live Binance futures liquidity floor
const SWEEP_BATCH_SIZE = 3;
const SWEEP_BATCH_DELAY_MS = 1_200; // polite pacing (~150 pairs/min, safely under Binance REST limits)
const MAX_LIQ_BUFFER = 250;
const MAX_HL_BUFFER_PER_COIN = 40;
const MAX_VOLO_EVENTS_PER_SYMBOL = 30;
const MAX_CLOSED_SIGNALS_HISTORY = 1_000; // OPEN signals are UNLIMITED and never dropped

export class ProSuiteLiveEngine {
  private forceOrderWs: WebSocket | null = null;
  private markPriceWs: WebSocket | null = null;
  private bybitWs: WebSocket | null = null;
  private okxWs: WebSocket | null = null;
  private wsStarted = false;
  private stopped = false;
  private scanTimer: ReturnType<typeof setInterval> | null = null;
  private markPollTimer: ReturnType<typeof setInterval> | null = null;
  private markPollInFlight = false;
  private lastMarkPollAt = 0;
  private scanInFlight = false;
  private lastScanAt = 0;

  // Live caches
  public readonly proSuiteCache = new Map<string, { expiresAt: number; payload: ProSuiteServerPayload }>();
  private hyperliquidMetaCache: { expiresAt: number; map: Record<string, { markPx: number; fundingPct: number; oiUsd: number; dayVolUsd: number }> } | null = null;
  private deribitOptionsCache = new Map<string, { expiresAt: number; data: any }>();
  private hlFillBuffers = new Map<string, ProSuiteWhaleTrade[]>();

  // Real multi-exchange WebSocket + REST live state
  public readonly liveMarkPrices = new Map<string, { markPrice: number; indexPrice: number; fundingPct: number; updatedAt: number }>();
  private liveLiquidations: ProSuiteLiveLiquidation[] = [];
  private forceOrderConnected = false;
  private markPriceConnected = false;
  private bybitWsConnected = false;
  private okxWsConnected = false;

  // VoLO (Volume-Order-Limit-Observation) historical L2 wall memory
  private prevDepthWalls = new Map<string, Map<string, { price: number; side: 'BID' | 'ASK'; usdValue: number; firstSeenAt: number }>>();
  private voloEvents = new Map<string, ProSuiteVoloWallEvent[]>();

  // Cross-instrument BTC context
  private btcContext: {
    markPrice: number;
    fundingPct: number | null;
    bookPressurePct: number;
    cvdDeltaUsd: number;
    updatedAt: number;
  } | null = null;

  // Dynamic ALL-pair universe & 24/7 rolling sweep state
  private universePairs: string[] = [...PRO_SUITE_TOP_PAIRS];
  private universeUpdatedAt = 0;
  private scanCursor = 0;
  private sweepsCompleted = 0;
  private rateLimitBackoffUntil = 0;
  private streakMap = new Map<string, { direction: 'LONG' | 'SHORT'; count: number; firstSeenAt: number; lastSeenAt: number }>();

  // Screener & Live Signal Ledger
  private screenerMap = new Map<string, ProSuiteScreenerRow>();
  private signals: LiveProSuiteSignalRecord[] = [];

  constructor() {
    this.loadSignalsFromDisk();
  }

  private loadSignalsFromDisk(): void {
    try {
      if (fs.existsSync(SIGNAL_LEDGER_PATH)) {
        const raw = fs.readFileSync(SIGNAL_LEDGER_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.signals = parsed;
        }
      }
    } catch {
      this.signals = [];
    }
  }

  private saveSignalsToDisk(): void {
    try {
      const dir = path.dirname(SIGNAL_LEDGER_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      // Never drop OPEN trades (unlimited open trades); cap only closed history
      const openRows = this.signals.filter((s) => s.status === 'OPEN');
      const closedRows = this.signals.filter((s) => s.status !== 'OPEN').slice(0, MAX_CLOSED_SIGNALS_HISTORY);
      this.signals = [...openRows, ...closedRows].sort((a, b) => b.openedAt - a.openedAt);
      fs.writeFileSync(SIGNAL_LEDGER_PATH, JSON.stringify(this.signals, null, 2));
    } catch {
      // non-fatal
    }
  }

  private async refreshUniversePairs(force = false): Promise<string[]> {
    const now = Date.now();
    if (!force && this.universeUpdatedAt > 0 && now - this.universeUpdatedAt < UNIVERSE_REFRESH_MS && this.universePairs.length > PRO_SUITE_TOP_PAIRS.length) {
      return this.universePairs;
    }
    const tickers = await this.fetchJson('https://fapi.binance.com/fapi/v1/ticker/24hr', undefined, 6_000);
    if (Array.isArray(tickers) && tickers.length > 0) {
      const valid = tickers
        .filter((t: any) => {
          const sym = String(t?.symbol || '').toUpperCase();
          if (!sym.endsWith('USDT')) return false;
          if (!isValidCryptoTicker(sym)) return false;
          const vol = parseFloat(t?.quoteVolume);
          return Number.isFinite(vol) && vol >= MIN_PAIR_VOLUME_24H_USD;
        })
        .sort((a: any, b: any) => (parseFloat(b.quoteVolume) || 0) - (parseFloat(a.quoteVolume) || 0))
        .map((t: any) => String(t.symbol).toUpperCase());

      if (valid.length >= 12) {
        const merged = Array.from(new Set([...PRO_SUITE_TOP_PAIRS, ...valid]));
        this.universePairs = merged;
        this.universeUpdatedAt = now;
        if (this.scanCursor >= this.universePairs.length) this.scanCursor = 0;
        return this.universePairs;
      }
    }
    return this.universePairs;
  }

  public start(): void {
    if (this.wsStarted) return;
    this.wsStarted = true;
    this.stopped = false;
    this.connectForceOrderWs();
    this.connectMarkPriceWs();
    this.connectBybitWs();
    this.connectOkxWs();

    // Immediate live mark-price sync + 2.5s real-time poller (tracks ALL ~922+ USDT pairs + open signal TP/SL)
    void this.pollBinanceMarkPrices();
    this.markPollTimer = setInterval(() => {
      if (!this.stopped) void this.pollBinanceMarkPrices();
    }, 2_500);

    // Discover all liquid crypto USDT futures pairs & start continuous 24/7 rolling sweep
    setTimeout(() => {
      if (!this.stopped) {
        void this.refreshUniversePairs(true).then(() => this.runScreenerAndSignalCycle());
      }
    }, 2_500);
    this.scanTimer = setInterval(() => {
      if (!this.stopped) void this.runScreenerAndSignalCycle();
    }, 2_500);
  }

  public stop(): void {
    this.stopped = true;
    if (this.scanTimer) clearInterval(this.scanTimer);
    if (this.markPollTimer) clearInterval(this.markPollTimer);
    try { this.forceOrderWs?.close(); } catch { /* ignore */ }
    try { this.markPriceWs?.close(); } catch { /* ignore */ }
    try { this.bybitWs?.close(); } catch { /* ignore */ }
    try { this.okxWs?.close(); } catch { /* ignore */ }
  }

  public getStreamHealth() {
    const markFresh = this.lastMarkPollAt > 0 && Date.now() - this.lastMarkPollAt < 12_000;
    return {
      forceOrderConnected: this.forceOrderConnected || this.bybitWsConnected || this.okxWsConnected,
      markPriceConnected: this.markPriceConnected || markFresh || this.bybitWsConnected,
      liveMarkSymbolsTracked: this.liveMarkPrices.size,
      liveLiquidationsBuffered: this.liveLiquidations.length,
      lastScanAt: this.lastScanAt,
      screenerPairsReady: this.screenerMap.size,
      universeCount: this.universePairs.length,
      scanCursor: this.scanCursor,
      sweepsCompleted: this.sweepsCompleted,
      activeStreaksCount: this.streakMap.size,
      strictMode: '3/3_UNANIMOUS_58_42' as const,
      maxOpenTrades: 'UNLIMITED' as const,
      openLiveSignals: this.signals.filter((s) => s.status === 'OPEN').length,
      totalLiveSignals: this.signals.length,
    };
  }

  private evaluateOpenSignals(now: number): void {
    let updatedSignals = false;
    for (const sig of this.signals) {
      if (sig.status !== 'OPEN') continue;
      const live = this.liveMarkPrices.get(sig.symbol);
      if (!live) continue;
      const m = calculateTradeMetrics({
        entryPrice: sig.entryPrice,
        currentPrice: live.markPrice,
        direction: sig.direction,
        leverage: sig.leverage,
        feeRate: ROUND_TRIP_FEE_RATE,
      });
      sig.currentPrice = roundPricePrecision(live.markPrice);
      sig.liveNetRoiPct = m.netRoiPct;
      sig.peakNetRoiPct = Math.max(sig.peakNetRoiPct, m.netRoiPct);
      sig.drawdownNetRoiPct = Math.min(sig.drawdownNetRoiPct, m.netRoiPct);

      if (m.autoCloseAction === 'WIN_10') {
        sig.status = 'WIN_10';
        sig.closedAt = now;
        sig.closedPrice = roundPricePrecision(m.closedPrice ?? live.markPrice);
        sig.liveNetRoiPct = Math.max(TP_NET_TARGET_PCT, m.netRoiPct);
        sig.closeReason = 'NET_TP_10';
        updatedSignals = true;
      } else if (m.autoCloseAction === 'LOSS_5') {
        sig.status = 'LOSS_5';
        sig.closedAt = now;
        sig.closedPrice = roundPricePrecision(m.closedPrice ?? sig.slPrice);
        sig.liveNetRoiPct = SL_NET_TARGET_PCT;
        sig.closeReason = 'NET_SL_5';
        updatedSignals = true;
      }
    }
    if (updatedSignals) this.saveSignalsToDisk();
  }

  private pushLiquidation(entry: ProSuiteLiveLiquidation): void {
    if (this.liveLiquidations.some((l) => l.id === entry.id)) return;
    this.liveLiquidations.unshift(entry);
    if (this.liveLiquidations.length > MAX_LIQ_BUFFER) {
      this.liveLiquidations.length = MAX_LIQ_BUFFER;
    }
  }

  private async pollBinanceMarkPrices(): Promise<void> {
    if (this.markPollInFlight || this.stopped) return;
    this.markPollInFlight = true;
    try {
      const arr = await this.fetchJson('https://fapi.binance.com/fapi/v1/premiumIndex', undefined, 4000);
      if (!Array.isArray(arr) || arr.length === 0) return;
      const now = Date.now();
      for (const item of arr) {
        const sym = String(item.symbol || '').toUpperCase();
        if (!sym.endsWith('USDT')) continue;
        const mp = parseFloat(item.markPrice);
        const ip = parseFloat(item.indexPrice);
        const fr = parseFloat(item.lastFundingRate);
        if (!Number.isFinite(mp) || mp <= 0) continue;
        this.liveMarkPrices.set(sym, {
          markPrice: mp,
          indexPrice: Number.isFinite(ip) && ip > 0 ? ip : mp,
          fundingPct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : 0,
          updatedAt: now,
        });
        if (sym === 'BTCUSDT') {
          this.btcContext = {
            markPrice: mp,
            fundingPct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : null,
            bookPressurePct: this.btcContext?.bookPressurePct ?? 0,
            cvdDeltaUsd: this.btcContext?.cvdDeltaUsd ?? 0,
            updatedAt: now,
          };
        }
      }
      this.lastMarkPollAt = now;
      this.evaluateOpenSignals(now);
    } finally {
      this.markPollInFlight = false;
    }
  }

  private connectBybitWs(): void {
    if (this.stopped || typeof globalThis.WebSocket !== 'function') return;
    try {
      const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
      this.bybitWs = ws;
      ws.addEventListener('open', () => {
        this.bybitWsConnected = true;
        const args = [
          ...PRO_SUITE_TOP_PAIRS.map((s) => `allLiquidation.${s}`),
          ...PRO_SUITE_TOP_PAIRS.map((s) => `tickers.${s}`),
        ];
        ws.send(JSON.stringify({ op: 'subscribe', args }));
      });
      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data));
          const topic = String(msg?.topic || '');
          const now = Date.now();
          if (topic.startsWith('allLiquidation.')) {
            const rows = Array.isArray(msg.data) ? msg.data : msg.data ? [msg.data] : [];
            for (const row of rows) {
              const sym = String(row.s || row.symbol || topic.replace('allLiquidation.', '')).toUpperCase();
              const price = parseFloat(row.p || row.price) || 0;
              const qty = parseFloat(row.v || row.size) || 0;
              if (price <= 0 || qty <= 0) continue;
              const usdValue = Math.round(price * qty);
              // Bybit allLiquidation: S === 'Buy' means short liquidated (buy-to-cover), 'Sell' means long liquidated
              const sideRaw = String(row.S || row.side || '').toUpperCase();
              const side: 'LONG_LIQ' | 'SHORT_LIQ' = sideRaw === 'SELL' ? 'LONG_LIQ' : 'SHORT_LIQ';
              const ts = Number(row.T || row.updatedTime) || now;
              this.pushLiquidation({
                id: `bybit_liq_${sym}_${ts}_${usdValue}`,
                symbol: sym,
                side,
                price,
                qty,
                usdValue,
                time: ts,
                exchange: 'Bybit',
              });
            }
          } else if (topic.startsWith('tickers.') && msg.data) {
            const d = msg.data;
            const sym = String(d.symbol || topic.replace('tickers.', '')).toUpperCase();
            const mp = parseFloat(d.markPrice || d.lastPrice);
            if (Number.isFinite(mp) && mp > 0) {
              const prev = this.liveMarkPrices.get(sym);
              const ip = parseFloat(d.indexPrice);
              const fr = parseFloat(d.fundingRate);
              this.liveMarkPrices.set(sym, {
                markPrice: mp,
                indexPrice: Number.isFinite(ip) && ip > 0 ? ip : prev?.indexPrice ?? mp,
                fundingPct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : prev?.fundingPct ?? 0,
                updatedAt: now,
              });
              this.lastMarkPollAt = now;
              this.evaluateOpenSignals(now);
            }
          }
        } catch {
          // ignore malformed tick
        }
      });
      ws.addEventListener('close', () => {
        this.bybitWsConnected = false;
        if (!this.stopped) setTimeout(() => this.connectBybitWs(), 5_000);
      });
      ws.addEventListener('error', () => {
        this.bybitWsConnected = false;
      });
    } catch {
      this.bybitWsConnected = false;
      if (!this.stopped) setTimeout(() => this.connectBybitWs(), 10_000);
    }
  }

  private connectOkxWs(): void {
    if (this.stopped || typeof globalThis.WebSocket !== 'function') return;
    try {
      const ws = new WebSocket('wss://ws.okx.com/ws/v5/public');
      this.okxWs = ws;
      ws.addEventListener('open', () => {
        this.okxWsConnected = true;
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] }));
      });
      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data));
          if (msg?.arg?.channel !== 'liquidation-orders' || !Array.isArray(msg.data)) return;
          const now = Date.now();
          for (const item of msg.data) {
            const instId = String(item.instId || '');
            if (!instId.endsWith('-USDT-SWAP')) continue;
            const sym = instId.replace('-USDT-SWAP', 'USDT').toUpperCase();
            const details = Array.isArray(item.details) ? item.details : [];
            for (const det of details) {
              const price = parseFloat(det.bkPx) || 0;
              const sz = parseFloat(det.sz) || 0;
              if (price <= 0 || sz <= 0) continue;
              const side: 'LONG_LIQ' | 'SHORT_LIQ' = String(det.posSide || det.side || '').toLowerCase().includes('long') ? 'LONG_LIQ' : 'SHORT_LIQ';
              const usdValue = Math.round(price * sz);
              const ts = Number(det.ts) || now;
              this.pushLiquidation({
                id: `okx_liq_${sym}_${ts}_${usdValue}`,
                symbol: sym,
                side,
                price,
                qty: sz,
                usdValue,
                time: ts,
                exchange: 'OKX',
              });
            }
          }
        } catch {
          // ignore malformed tick
        }
      });
      ws.addEventListener('close', () => {
        this.okxWsConnected = false;
        if (!this.stopped) setTimeout(() => this.connectOkxWs(), 6_000);
      });
      ws.addEventListener('error', () => {
        this.okxWsConnected = false;
      });
    } catch {
      this.okxWsConnected = false;
      if (!this.stopped) setTimeout(() => this.connectOkxWs(), 10_000);
    }
  }

  private connectForceOrderWs(): void {
    if (this.stopped || typeof globalThis.WebSocket !== 'function') return;
    try {
      const ws = new WebSocket('wss://fstream.binance.com/ws/!forceOrder@arr');
      this.forceOrderWs = ws;
      ws.addEventListener('open', () => {
        this.forceOrderConnected = true;
      });
      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data));
          const o = msg?.o;
          if (!o || !o.s) return;
          const symbol = String(o.s).toUpperCase();
          if (!symbol.endsWith('USDT')) return;
          const price = parseFloat(o.ap) || parseFloat(o.p) || 0;
          const qty = parseFloat(o.q) || parseFloat(o.z) || 0;
          if (price <= 0 || qty <= 0) return;
          const usdValue = Math.round(price * qty);
          // Binance forceOrder side: SELL = long liquidated, BUY = short liquidated
          const side: 'LONG_LIQ' | 'SHORT_LIQ' = String(o.S).toUpperCase() === 'SELL' ? 'LONG_LIQ' : 'SHORT_LIQ';
          const entry: ProSuiteLiveLiquidation = {
            id: `liq_${symbol}_${o.T || Date.now()}_${usdValue}`,
            symbol,
            side,
            price,
            qty,
            usdValue,
            time: Number(o.T) || Date.now(),
            exchange: 'Binance',
          };
          this.liveLiquidations.unshift(entry);
          if (this.liveLiquidations.length > MAX_LIQ_BUFFER) {
            this.liveLiquidations.length = MAX_LIQ_BUFFER;
          }
        } catch {
          // ignore malformed tick
        }
      });
      ws.addEventListener('close', () => {
        this.forceOrderConnected = false;
        if (!this.stopped) setTimeout(() => this.connectForceOrderWs(), 5_000);
      });
      ws.addEventListener('error', () => {
        this.forceOrderConnected = false;
      });
    } catch {
      this.forceOrderConnected = false;
      if (!this.stopped) setTimeout(() => this.connectForceOrderWs(), 10_000);
    }
  }

  private connectMarkPriceWs(): void {
    if (this.stopped || typeof globalThis.WebSocket !== 'function') return;
    try {
      const ws = new WebSocket('wss://fstream.binance.com/ws/!markPrice@arr@1s');
      this.markPriceWs = ws;
      ws.addEventListener('open', () => {
        this.markPriceConnected = true;
      });
      ws.addEventListener('message', (evt) => {
        try {
          const arr = JSON.parse(String(evt.data));
          if (!Array.isArray(arr)) return;
          const now = Date.now();
          let updatedSignals = false;
          for (const item of arr) {
            const sym = String(item.s || '').toUpperCase();
            if (!sym.endsWith('USDT')) continue;
            const mp = parseFloat(item.p);
            const ip = parseFloat(item.i);
            const fr = parseFloat(item.r);
            if (!Number.isFinite(mp) || mp <= 0) continue;
            this.liveMarkPrices.set(sym, {
              markPrice: mp,
              indexPrice: Number.isFinite(ip) && ip > 0 ? ip : mp,
              fundingPct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : 0,
              updatedAt: now,
            });
            if (sym === 'BTCUSDT') {
              this.btcContext = {
                markPrice: mp,
                fundingPct: Number.isFinite(fr) ? Number((fr * 100).toFixed(4)) : null,
                bookPressurePct: this.btcContext?.bookPressurePct ?? 0,
                cvdDeltaUsd: this.btcContext?.cvdDeltaUsd ?? 0,
                updatedAt: now,
              };
            }
          }
          this.evaluateOpenSignals(now);
        } catch {
          // ignore malformed tick
        }
      });
      ws.addEventListener('close', () => {
        this.markPriceConnected = false;
        if (!this.stopped) setTimeout(() => this.connectMarkPriceWs(), 5_000);
      });
      ws.addEventListener('error', () => {
        this.markPriceConnected = false;
      });
    } catch {
      this.markPriceConnected = false;
      if (!this.stopped) setTimeout(() => this.connectMarkPriceWs(), 10_000);
    }
  }

  public getLiveLiquidationsForSymbol(symbol: string): ProSuiteLiveLiquidation[] {
    const clean = symbol.toUpperCase();
    const symOnly = this.liveLiquidations.filter((l) => l.symbol === clean);
    return symOnly.length >= 4 ? symOnly.slice(0, 40) : this.liveLiquidations.slice(0, 40);
  }

  private getSymbolLiqTotals1h(symbol: string): { longUsd: number; shortUsd: number } {
    const cutoff = Date.now() - 3_600_000;
    let longUsd = 0;
    let shortUsd = 0;
    for (const l of this.liveLiquidations) {
      if (l.symbol === symbol && l.time >= cutoff) {
        if (l.side === 'LONG_LIQ') longUsd += l.usdValue;
        else shortUsd += l.usdValue;
      }
    }
    return { longUsd, shortUsd };
  }

  private trackVoloWalls(symbol: string, bids: [number, number][], asks: [number, number][], midPrice: number): ProSuiteVoloWallEvent[] {
    const now = Date.now();
    const current = new Map<string, { price: number; side: 'BID' | 'ASK'; usdValue: number; firstSeenAt: number }>();
    const prev = this.prevDepthWalls.get(symbol) || new Map();
    const events = [...(this.voloEvents.get(symbol) || [])];

    const step = midPrice > 0 ? midPrice * 0.001 : 1;
    const minWallUsd = midPrice >= 1000 ? 120_000 : 25_000;

    const processSide = (levels: [number, number][], side: 'BID' | 'ASK') => {
      for (const [p, q] of levels.slice(0, 30)) {
        const usd = p * q;
        if (usd < minWallUsd) continue;
        const bucket = `${side}_${Math.round(p / step)}`;
        const existing = current.get(bucket);
        if (existing) {
          existing.usdValue += usd;
        } else {
          const old = prev.get(bucket);
          current.set(bucket, {
            price: p,
            side,
            usdValue: usd,
            firstSeenAt: old ? old.firstSeenAt : now,
          });
        }
      }
    };
    processSide(bids, 'BID');
    processSide(asks, 'ASK');

    if (prev.size > 0) {
      // Newly added or significantly enlarged walls
      for (const [key, w] of current.entries()) {
        const old = prev.get(key);
        if (!old) {
          events.unshift({
            id: `volo_add_${key}_${now}`,
            price: roundPricePrecision(w.price),
            side: w.side,
            action: 'ADDED',
            usdValue: Math.round(w.usdValue),
            deltaUsd: Math.round(w.usdValue),
            time: now,
            durationSec: 0,
          });
        } else if (now - w.firstSeenAt >= 15_000 && w.usdValue >= old.usdValue * 0.85) {
          const dupRecent = events.some((e) => e.price === roundPricePrecision(w.price) && e.action === 'SUSTAINED' && now - e.time < 20_000);
          if (!dupRecent) {
            events.unshift({
              id: `volo_sus_${key}_${now}`,
              price: roundPricePrecision(w.price),
              side: w.side,
              action: 'SUSTAINED',
              usdValue: Math.round(w.usdValue),
              deltaUsd: Math.round(w.usdValue - old.usdValue),
              time: now,
              durationSec: Math.round((now - w.firstSeenAt) / 1000),
            });
          }
        }
      }
      // Pulled / Absorbed walls
      for (const [key, old] of prev.entries()) {
        const nowWall = current.get(key);
        if (!nowWall) {
          const priceCrossed = old.side === 'BID' ? midPrice <= old.price * 1.0005 : midPrice >= old.price * 0.9995;
          events.unshift({
            id: `volo_rm_${key}_${now}`,
            price: roundPricePrecision(old.price),
            side: old.side,
            action: priceCrossed ? 'ABSORBED' : 'PULLED',
            usdValue: Math.round(old.usdValue),
            deltaUsd: -Math.round(old.usdValue),
            time: now,
            durationSec: Math.round((now - old.firstSeenAt) / 1000),
          });
        }
      }
    }

    const trimmed = events.slice(0, MAX_VOLO_EVENTS_PER_SYMBOL);
    this.prevDepthWalls.set(symbol, current);
    this.voloEvents.set(symbol, trimmed);
    return trimmed;
  }

  private async fetchJson(url: string, init?: RequestInit, ms = 5000): Promise<any | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, {
        ...init,
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'AsrafulOrderflowProSuite/2.0',
          ...(init?.headers || {}),
        },
      });
      if (r.status === 429 || r.status === 418) {
        this.rateLimitBackoffUntil = Date.now() + 25_000;
        return null;
      }
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadHyperliquidMap(now: number) {
    if (this.hyperliquidMetaCache && this.hyperliquidMetaCache.expiresAt > now) {
      return this.hyperliquidMetaCache.map;
    }
    const hl = await this.fetchJson(
      'https://api.hyperliquid.xyz/info',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
      },
      5000
    );
    const map: Record<string, { markPx: number; fundingPct: number; oiUsd: number; dayVolUsd: number }> = {};
    if (Array.isArray(hl) && hl.length >= 2 && Array.isArray(hl[0]?.universe) && Array.isArray(hl[1])) {
      hl[0].universe.forEach((meta: any, idx: number) => {
        const ctx = hl[1][idx];
        const coin = String(meta?.name || '').toUpperCase();
        if (!coin || !ctx) return;
        const markPx = parseFloat(ctx.markPx);
        const oiCoins = parseFloat(ctx.openInterest);
        const funding = parseFloat(ctx.funding);
        const dayVol = parseFloat(ctx.dayNtlVlm);
        if (Number.isFinite(markPx) && markPx > 0) {
          map[coin] = {
            markPx,
            fundingPct: Number.isFinite(funding) ? Number((funding * 100 * 8).toFixed(4)) : 0,
            oiUsd: Number.isFinite(oiCoins) ? Math.round(oiCoins * markPx) : 0,
            dayVolUsd: Number.isFinite(dayVol) ? Math.round(dayVol) : 0,
          };
        }
      });
      this.hyperliquidMetaCache = { expiresAt: now + 15_000, map };
    }
    return map;
  }

  private async loadDeribitOptions(currency: string, now: number) {
    if (!['BTC', 'ETH', 'SOL'].includes(currency)) return null;
    const cHit = this.deribitOptionsCache.get(currency);
    if (cHit && cHit.expiresAt > now) return cHit.data;
    const dJson = await this.fetchJson(
      `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`,
      undefined,
      5000
    );
    const rows = Array.isArray(dJson?.result) ? dJson.result : [];
    if (!rows.length) return null;
    let callOi = 0;
    let putOi = 0;
    const strikes = new Map<number, { callOi: number; putOi: number }>();
    let refSpot = 0;
    for (const r of rows) {
      const name = String(r.instrument_name || '');
      const parts = name.split('-');
      if (parts.length < 4) continue;
      const strike = parseFloat(parts[2]);
      const isCall = parts[3] === 'C';
      const oi = parseFloat(r.open_interest) || 0;
      const und = parseFloat(r.underlying_price) || 0;
      if (und > 0 && refSpot === 0) refSpot = und;
      if (!Number.isFinite(strike) || strike <= 0 || oi <= 0) continue;
      if (isCall) callOi += oi;
      else putOi += oi;
      const bucket = strikes.get(strike) || { callOi: 0, putOi: 0 };
      if (isCall) bucket.callOi += oi;
      else bucket.putOi += oi;
      strikes.set(strike, bucket);
    }
    const strikeList = Array.from(strikes.keys()).sort((a, b) => a - b);
    let maxPainStrike = refSpot;
    let minLoss = Infinity;
    const activeStrikes =
      strikeList.length > 80
        ? strikeList.filter((s) => refSpot <= 0 || Math.abs(s - refSpot) / refSpot <= 0.45)
        : strikeList;
    for (const candidate of activeStrikes) {
      let totalIntrinsicLoss = 0;
      for (const [k, v] of strikes.entries()) {
        if (candidate > k) totalIntrinsicLoss += (candidate - k) * v.callOi;
        if (candidate < k) totalIntrinsicLoss += (k - candidate) * v.putOi;
      }
      if (totalIntrinsicLoss < minLoss) {
        minLoss = totalIntrinsicLoss;
        maxPainStrike = candidate;
      }
    }
    const data = {
      currency,
      totalCallOi: Number(callOi.toFixed(1)),
      totalPutOi: Number(putOi.toFixed(1)),
      putCallRatio: callOi > 0 ? Number((putOi / callOi).toFixed(3)) : 0,
      maxPainPrice: Math.round(maxPainStrike),
      underlyingPrice: Number(refSpot.toFixed(2)),
      activeContracts: rows.length,
    };
    this.deribitOptionsCache.set(currency, { expiresAt: now + 90_000, data });
    return data;
  }

  public async fetchProSuitePayload(
    rawSymbol: string,
    rawInterval = '15m',
    forceFresh = false
  ): Promise<ProSuiteServerPayload> {
    const symbol = String(rawSymbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const interval = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'].includes(rawInterval.toLowerCase())
      ? rawInterval.toLowerCase()
      : '15m';
    const cacheKey = `${symbol}_${interval}`;
    const now = Date.now();
    const cached = this.proSuiteCache.get(cacheKey);
    if (!forceFresh && cached && cached.expiresAt > now) {
      // Refresh live mark price, liquidations & true stream health on every serve
      const liveM = this.liveMarkPrices.get(symbol);
      const h = this.getStreamHealth();
      return {
        ...cached.payload,
        markPrice: liveM?.markPrice || cached.payload.markPrice,
        liveLiquidations: this.getLiveLiquidationsForSymbol(symbol),
        btcContext: this.btcContext,
        streamHealth: {
          forceOrderConnected: h.forceOrderConnected,
          markPriceConnected: h.markPriceConnected,
        },
      };
    }

    const baseCoin = symbol.replace(/USDT$/, '').replace(/^1000/, '');
    const scaleFactor = /^1000[A-Z]/.test(symbol) ? 1000 : 1;
    const okxInstId = `${baseCoin}-USDT-SWAP`;
    const binanceOiPeriod = ['1m', '5m'].includes(interval)
      ? '5m'
      : ['1h', '4h', '1d'].includes(interval)
      ? '1h'
      : '15m';

    const cachedLiveMark = this.liveMarkPrices.get(symbol);
    const hasFreshMark = Boolean(cachedLiveMark && now - cachedLiveMark.updatedAt < 12_000);

    const [
      premium,
      oiHist,
      topPosHist,
      topAcctHist,
      globalAcctHist,
      takerHist,
      fDepth,
      fAggTrades,
      fKlines,
      sKlines,
      sTicker,
      bybitTicker,
      okxFunding,
      okxOi,
      hlMap,
      hlTrades,
      deribitOptions,
    ] = await Promise.all([
      hasFreshMark ? Promise.resolve(null) : this.fetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`),
      this.fetchJson(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=${binanceOiPeriod}&limit=24`),
      this.fetchJson(`https://fapi.binance.com/futures/data/topLongShortPositionRatio?symbol=${encodeURIComponent(symbol)}&period=${binanceOiPeriod}&limit=12`),
      this.fetchJson(`https://fapi.binance.com/futures/data/topLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=${binanceOiPeriod}&limit=12`),
      this.fetchJson(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(symbol)}&period=${binanceOiPeriod}&limit=12`),
      this.fetchJson(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(symbol)}&period=${binanceOiPeriod}&limit=16`),
      this.fetchJson(`https://fapi.binance.com/fapi/v1/depth?symbol=${encodeURIComponent(symbol)}&limit=50`),
      this.fetchJson(`https://fapi.binance.com/fapi/v1/aggTrades?symbol=${encodeURIComponent(symbol)}&limit=500`),
      this.fetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=100`),
      this.fetchJson(`https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=100`),
      this.fetchJson(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`),
      this.fetchJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`),
      this.fetchJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(okxInstId)}`),
      this.fetchJson(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(okxInstId)}`),
      this.loadHyperliquidMap(now),
      this.fetchJson('https://api.hyperliquid.xyz/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'recentTrades', coin: baseCoin }),
      }),
      this.loadDeribitOptions(baseCoin, now),
    ]);

    const sourcesOnline: string[] = [];
    const liveWsMark = this.liveMarkPrices.get(symbol);
    let markPrice = liveWsMark?.markPrice || parseFloat(premium?.markPrice) || 0;
    const indexPrice = liveWsMark?.indexPrice || parseFloat(premium?.indexPrice) || 0;
    const binanceFundingPct =
      Number.isFinite(parseFloat(premium?.lastFundingRate))
        ? Number((parseFloat(premium.lastFundingRate) * 100).toFixed(4))
        : liveWsMark?.fundingPct ?? null;
    if (binanceFundingPct !== null) sourcesOnline.push('Binance Futures');
    if (this.forceOrderConnected) sourcesOnline.push('Binance Liq WS');

    const bybitItem = bybitTicker?.result?.list?.[0];
    if (markPrice <= 0 && bybitItem) {
      markPrice = parseFloat(bybitItem.markPrice || bybitItem.lastPrice) || 0;
    }
    const bybitFundingPct =
      bybitItem && Number.isFinite(parseFloat(bybitItem.fundingRate))
        ? Number((parseFloat(bybitItem.fundingRate) * 100).toFixed(4))
        : null;
    const bybitOiUsd = bybitItem ? Math.round(parseFloat(bybitItem.openInterestValue) || 0) : null;
    if (bybitItem) sourcesOnline.push('Bybit V5');

    const okxFundItem = okxFunding?.data?.[0];
    const okxFundingPct =
      okxFundItem && Number.isFinite(parseFloat(okxFundItem.fundingRate))
        ? Number((parseFloat(okxFundItem.fundingRate) * 100).toFixed(4))
        : null;
    const okxOiItem = okxOi?.data?.[0];
    const okxOiUsd =
      okxOiItem && markPrice > 0
        ? Math.round((parseFloat(okxOiItem.oiCcy) || 0) * markPrice)
        : null;
    if (okxFundItem) sourcesOnline.push('OKX V5');

    const hlEntry = hlMap[baseCoin] || null;
    if (hlEntry) {
      sourcesOnline.push('Hyperliquid DEX');
      if (markPrice <= 0) markPrice = hlEntry.markPx * scaleFactor;
    }

    const spotPrice = parseFloat(sTicker?.price) || 0;
    if (spotPrice > 0) sourcesOnline.push('Binance Spot');
    if (deribitOptions) sourcesOnline.push('Deribit Options');

    // Depth (Binance -> Bybit fallback)
    let bids: [number, number][] = [];
    let asks: [number, number][] = [];
    if (Array.isArray(fDepth?.bids) && Array.isArray(fDepth?.asks)) {
      bids = fDepth.bids.slice(0, 50).map((x: any) => [parseFloat(x[0]), parseFloat(x[1])] as [number, number]).filter(([p, q]: [number, number]) => p > 0 && q > 0);
      asks = fDepth.asks.slice(0, 50).map((x: any) => [parseFloat(x[0]), parseFloat(x[1])] as [number, number]).filter(([p, q]: [number, number]) => p > 0 && q > 0);
    } else {
      const bOb = await this.fetchJson(`https://api.bybit.com/v5/market/orderbook?category=linear&symbol=${encodeURIComponent(symbol)}&limit=50`);
      if (Array.isArray(bOb?.result?.b) && Array.isArray(bOb?.result?.a)) {
        bids = bOb.result.b.slice(0, 50).map((x: any) => [parseFloat(x[0]), parseFloat(x[1])] as [number, number]).filter(([p, q]: [number, number]) => p > 0 && q > 0);
        asks = bOb.result.a.slice(0, 50).map((x: any) => [parseFloat(x[0]), parseFloat(x[1])] as [number, number]).filter(([p, q]: [number, number]) => p > 0 && q > 0);
      }
    }

    // Trades (Binance -> Bybit fallback)
    let trades: { id: string; price: number; qty: number; quoteQty: number; time: number; isBuyerMaker: boolean }[] = [];
    if (Array.isArray(fAggTrades) && fAggTrades.length > 0) {
      trades = fAggTrades
        .map((t: any) => {
          const p = parseFloat(t.p);
          const q = parseFloat(t.q);
          return {
            id: String(t.a ?? `${t.T}_${p}`),
            price: p,
            qty: q,
            quoteQty: p * q,
            time: Number(t.T) || now,
            isBuyerMaker: Boolean(t.m),
          };
        })
        .filter((t: any) => t.price > 0 && t.qty > 0);
    } else {
      const bTr = await this.fetchJson(`https://api.bybit.com/v5/market/recent-trade?category=linear&symbol=${encodeURIComponent(symbol)}&limit=300`);
      if (Array.isArray(bTr?.result?.list)) {
        trades = bTr.result.list
          .map((t: any, i: number) => {
            const p = parseFloat(t.price);
            const q = parseFloat(t.size);
            return {
              id: String(t.execId ?? `${t.time}_${i}`),
              price: p,
              qty: q,
              quoteQty: p * q,
              time: Number(t.time) || now,
              isBuyerMaker: String(t.side || '').toUpperCase() === 'SELL',
            };
          })
          .filter((t: any) => t.price > 0 && t.qty > 0)
          .sort((a: any, b: any) => a.time - b.time);
      }
    }

    const parseKlines = (raw: any) => {
      if (!Array.isArray(raw)) return [];
      return raw
        .map((k: any) => ({
          time: Number(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          volume: parseFloat(k[5]),
          takerBuyVolume: parseFloat(k[9]),
        }))
        .filter((c: any) => Number.isFinite(c.time) && c.close > 0 && c.high >= c.low);
    };

    let futuresCandles = parseKlines(fKlines);
    const spotCandles = parseKlines(sKlines);
    if (futuresCandles.length === 0) {
      const bybitInterval = interval === '1d' ? 'D' : interval === '4h' ? '240' : interval === '1h' ? '60' : interval === '30m' ? '30' : interval === '5m' ? '5' : interval === '1m' ? '1' : '15';
      const bybitK = await this.fetchJson(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${bybitInterval}&limit=100`);
      if (Array.isArray(bybitK?.result?.list)) {
        futuresCandles = bybitK.result.list
          .map((k: any) => ({
            time: Number(k[0]),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
            takerBuyVolume: NaN,
          }))
          .filter((c: any) => Number.isFinite(c.time) && c.close > 0)
          .sort((a: any, b: any) => a.time - b.time);
      }
    }

    if (markPrice <= 0 && futuresCandles.length > 0) {
      markPrice = futuresCandles[futuresCandles.length - 1].close;
    }

    // Rolling Hyperliquid On-Chain Trade & Whale Wallet Buffer (>= $1,000 shown, >= $15k flagged whale)
    const prevHlBuf = this.hlFillBuffers.get(baseCoin) || [];
    const seenIds = new Set(prevHlBuf.map((x) => x.id));
    if (Array.isArray(hlTrades)) {
      for (let i = 0; i < hlTrades.length; i++) {
        const t = hlTrades[i];
        const px = parseFloat(t.px) * scaleFactor;
        const sz = parseFloat(t.sz);
        const usdValue = Math.round(px * sz);
        const id = String(t.tid ?? `hl_${t.time}_${i}`);
        if (px <= 0 || usdValue < 500 || seenIds.has(id)) continue;
        seenIds.add(id);
        const side: 'BUY' | 'SELL' = String(t.side || '').toUpperCase() === 'B' ? 'BUY' : 'SELL';
        const users: string[] = Array.isArray(t.users) ? t.users : [];
        prevHlBuf.unshift({
          id,
          price: px,
          size: sz,
          usdValue,
          side,
          time: Number(t.time) || now,
          exchange: 'Hyperliquid',
          walletAddress: users[0] ? `${String(users[0]).slice(0, 6)}...${String(users[0]).slice(-4)}` : undefined,
          isWhale: usdValue >= 15_000,
        });
      }
    }
    const mergedHlTrades = prevHlBuf
      .sort((a, b) => b.time - a.time)
      .slice(0, MAX_HL_BUFFER_PER_COIN);
    this.hlFillBuffers.set(baseCoin, mergedHlTrades);

    const oiHistory = Array.isArray(oiHist)
      ? oiHist
          .map((x: any) => ({
            time: Number(x.timestamp) || now,
            oiUsd: Math.round(parseFloat(x.sumOpenInterestValue) || 0),
            oiCoins: Number((parseFloat(x.sumOpenInterest) || 0).toFixed(2)),
          }))
          .filter((x) => x.oiUsd > 0)
      : [];

    const topPositionHistory = Array.isArray(topPosHist)
      ? topPosHist.map((x: any) => ({
          time: Number(x.timestamp) || now,
          ratio: Number((parseFloat(x.longShortRatio) || 1).toFixed(3)),
          longPct: Number(((parseFloat(x.longAccount) || 0.5) * 100).toFixed(1)),
        }))
      : [];

    const topAccountHistory = Array.isArray(topAcctHist)
      ? topAcctHist.map((x: any) => ({
          time: Number(x.timestamp) || now,
          ratio: Number((parseFloat(x.longShortRatio) || 1).toFixed(3)),
          longPct: Number(((parseFloat(x.longAccount) || 0.5) * 100).toFixed(1)),
        }))
      : [];

    const globalAccountHistory = Array.isArray(globalAcctHist)
      ? globalAcctHist.map((x: any) => ({
          time: Number(x.timestamp) || now,
          ratio: Number((parseFloat(x.longShortRatio) || 1).toFixed(3)),
          longPct: Number(((parseFloat(x.longAccount) || 0.5) * 100).toFixed(1)),
        }))
      : [];

    const takerHistory = Array.isArray(takerHist)
      ? takerHist.map((x: any) => ({
          time: Number(x.timestamp) || now,
          buySellRatio: Number((parseFloat(x.buySellRatio) || 1).toFixed(3)),
          buyVol: Math.round(parseFloat(x.buyVol) || 0),
          sellVol: Math.round(parseFloat(x.sellVol) || 0),
        }))
      : [];

    const basisPct =
      spotPrice > 0 && markPrice > 0
        ? Number((((markPrice - spotPrice) / spotPrice) * 100).toFixed(4))
        : indexPrice > 0 && markPrice > 0
        ? Number((((markPrice - indexPrice) / indexPrice) * 100).toFixed(4))
        : null;

    // Track real-time VoLO wall changes
    const voloEvents = this.trackVoloWalls(symbol, bids, asks, markPrice);

    const payload: ProSuiteServerPayload = {
      symbol,
      baseCoin,
      interval,
      fetchedAt: now,
      sourcesOnline,
      markPrice,
      indexPrice,
      spotPrice,
      basisPct,
      fundingByExchange: [
        { exchange: 'Binance', ratePct: binanceFundingPct, oiUsd: oiHistory[oiHistory.length - 1]?.oiUsd ?? null },
        { exchange: 'Bybit', ratePct: bybitFundingPct, oiUsd: bybitOiUsd },
        { exchange: 'OKX', ratePct: okxFundingPct, oiUsd: okxOiUsd },
        { exchange: 'Hyperliquid', ratePct: hlEntry ? hlEntry.fundingPct : null, oiUsd: hlEntry ? hlEntry.oiUsd : null },
      ].filter((row) => row.ratePct !== null || row.oiUsd !== null),
      oiHistory,
      topPositionHistory,
      topAccountHistory,
      globalAccountHistory,
      takerHistory,
      depth: { bids, asks },
      trades,
      futuresCandles,
      spotCandles,
      hyperliquid: hlEntry,
      hyperliquidWhaleTrades: mergedHlTrades,
      deribitOptions,
      liveLiquidations: this.getLiveLiquidationsForSymbol(symbol),
      voloEvents,
      btcContext: this.btcContext,
      streamHealth: {
        forceOrderConnected: this.forceOrderConnected,
        markPriceConnected: this.markPriceConnected,
      },
    };

    // Update BTC cross-instrument correlation snapshot
    if (symbol === 'BTCUSDT' && bids.length > 0 && asks.length > 0) {
      const bUsd = bids.slice(0, 15).reduce((a, [p, q]) => a + p * q, 0);
      const aUsd = asks.slice(0, 15).reduce((a, [p, q]) => a + p * q, 0);
      const pressure = bUsd + aUsd > 0 ? Number((((bUsd - aUsd) / (bUsd + aUsd)) * 100).toFixed(1)) : 0;
      const cvd = trades.reduce((a, t) => a + (t.isBuyerMaker ? -t.quoteQty : t.quoteQty), 0);
      this.btcContext = {
        markPrice,
        fundingPct: binanceFundingPct,
        bookPressurePct: pressure,
        cvdDeltaUsd: Math.round(cvd),
        updatedAt: now,
      };
    }

    if (this.proSuiteCache.size > 120) {
      const firstKey = this.proSuiteCache.keys().next().value;
      if (firstKey) this.proSuiteCache.delete(firstKey);
    }
    this.proSuiteCache.set(cacheKey, { expiresAt: now + 2_200, payload });
    return payload;
  }

  public recordLiveSignalFromAnalysis(
    analysis: FullProSuiteAnalysis,
    forceMinScore = 58,
    requirePersistence = false
  ): LiveProSuiteSignalRecord | null {
    const sig = analysis.signal;
    if (sig.direction === 'WAIT' || sig.entryPrice <= 0) return null;
    // Strict 3/3 unanimous (58/42) enforcement
    if (sig.pillarAgreement < 3 || sig.score < forceMinScore) return null;
    const allLong58 = sig.direction === 'LONG' && sig.pillars.bookmap.score >= 58 && sig.pillars.coinglass.score >= 58 && sig.pillars.deltariver.score >= 58;
    const allShort42 = sig.direction === 'SHORT' && sig.pillars.bookmap.score <= 42 && sig.pillars.coinglass.score <= 42 && sig.pillars.deltariver.score <= 42;
    if (!allLong58 && !allShort42) return null;

    if (requirePersistence) {
      const st = this.streakMap.get(sig.symbol);
      if (!st || st.direction !== sig.direction || st.count < 2) return null;
    }

    const now = Date.now();
    // UNLIMITED open trades across distinct pairs! Only deduplicate the SAME symbol while OPEN or within 4h cooldown.
    const dup = this.signals.find(
      (s) => s.symbol === sig.symbol && (s.status === 'OPEN' || now - s.openedAt < SIGNAL_COOLDOWN_MS)
    );
    if (dup) return null;

    const rec: LiveProSuiteSignalRecord = {
      id: `live_pro_${sig.symbol}_${now}`,
      symbol: sig.symbol,
      interval: sig.interval,
      direction: sig.direction,
      grade: sig.grade === 'NO SETUP' ? 'A HIGH CONVICTION' : sig.grade,
      score: sig.score,
      pillarAgreement: 3,
      entryPrice: sig.entryPrice,
      currentPrice: sig.entryPrice,
      slPrice: sig.slPrice,
      tp1Price: sig.tp1Price,
      tp2Price: sig.tp2Price,
      tp3Price: sig.tp3Price,
      tp3Label: sig.tp3Label,
      leverage: MAX_TRADE_LEVERAGE,
      feeRatePct: Number((ROUND_TRIP_FEE_RATE * 100).toFixed(2)),
      liveNetRoiPct: Number((-(ROUND_TRIP_FEE_RATE * MAX_TRADE_LEVERAGE * 100)).toFixed(2)),
      peakNetRoiPct: 0,
      drawdownNetRoiPct: 0,
      status: 'OPEN',
      openedAt: now,
      closedAt: null,
      closedPrice: null,
      closeReason: null,
      pillars: sig.pillars,
      rationale: sig.rationale,
      sourcesOnline: sig.sourcesOnline,
      executionMode: 'REAL_TIME_LIVE',
    };
    this.signals.unshift(rec);
    this.saveSignalsToDisk();
    return rec;
  }

  private updateStreak(symbol: string, direction: 'LONG' | 'SHORT' | 'WAIT', pillarAgreement: number, now: number): number {
    if (direction === 'WAIT' || pillarAgreement < 3) {
      this.streakMap.delete(symbol);
      return 0;
    }
    const prev = this.streakMap.get(symbol);
    if (prev && prev.direction === direction && now - prev.lastSeenAt <= STREAK_MAX_GAP_MS) {
      prev.count += 1;
      prev.lastSeenAt = now;
      return prev.count;
    }
    this.streakMap.set(symbol, { direction, count: 1, firstSeenAt: now, lastSeenAt: now });
    return 1;
  }

  public async runScreenerAndSignalCycle(interval = '15m', forceFullRefresh = false): Promise<void> {
    if (this.scanInFlight || this.stopped) return;
    const nowStart = Date.now();
    if (!forceFullRefresh && nowStart < this.rateLimitBackoffUntil) return;
    this.scanInFlight = true;
    try {
      await this.refreshUniversePairs(forceFullRefresh);
      const universe = this.universePairs;
      if (!universe.length) return;

      // On manual refresh, scan top 12 immediately; otherwise continuously rotate across ALL pairs
      const batchSymbols: string[] = [];
      if (forceFullRefresh) {
        batchSymbols.push(...universe.slice(0, Math.min(12, universe.length)));
      } else {
        // Advance through 2 polite batches per tick (~6 pairs) so full 200+ universe rotates cleanly 24/7
        const count = Math.min(SWEEP_BATCH_SIZE, universe.length);
        for (let k = 0; k < count; k++) {
          batchSymbols.push(universe[this.scanCursor % universe.length]);
          this.scanCursor = (this.scanCursor + 1) % universe.length;
          if (this.scanCursor === 0) this.sweepsCompleted += 1;
        }
      }

      for (let i = 0; i < batchSymbols.length; i += SWEEP_BATCH_SIZE) {
        if (this.stopped || (!forceFullRefresh && Date.now() < this.rateLimitBackoffUntil)) break;
        const batch = batchSymbols.slice(i, i + SWEEP_BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (sym) => {
            try {
              const payload = await this.fetchProSuitePayload(sym, interval, true);
              if (!payload.futuresCandles?.length) return null;
              return { payload, analysis: runFullProSuiteAnalysis(payload, DEFAULT_GOSHA_PARAMS) };
            } catch {
              return null;
            }
          })
        );
        const now = Date.now();
        for (const item of batchResults) {
          if (!item) continue;
          const { payload, analysis } = item;
          const liqTotals = this.getSymbolLiqTotals1h(payload.symbol);
          const persistenceCount = this.updateStreak(
            payload.symbol,
            analysis.signal.direction,
            analysis.signal.pillarAgreement,
            now
          );
          this.screenerMap.set(payload.symbol, {
            symbol: payload.symbol,
            markPrice: payload.markPrice,
            basisPct: payload.basisPct,
            oiUsd: analysis.coinglass.oiLatestUsd,
            oiChange1hPct: analysis.coinglass.oiChange1hPct,
            fundingPct: analysis.coinglass.fundingMatrix.oiWeightedFundingPct,
            arbSpreadPct: analysis.coinglass.fundingMatrix.arbSpreadPct,
            whaleSpreadPct: analysis.coinglass.lsDivergence.whaleMinusRetailPct,
            cvdLeader: analysis.coinglass.cvdLeader,
            bookPressurePct: analysis.bookmap.liquidityTracker.pressurePct,
            liveLiqLongUsd: liqTotals.longUsd,
            liveLiqShortUsd: liqTotals.shortUsd,
            direction: analysis.signal.direction,
            watchlistDirection: analysis.signal.watchlistDirection,
            grade: analysis.signal.grade,
            score: analysis.signal.score,
            pillarAgreement: analysis.signal.pillarAgreement,
            persistenceCount,
            guardBlockedReason: analysis.signal.guardBlockedReason,
            pillars: {
              bookmap: analysis.signal.pillars.bookmap.score,
              coinglass: analysis.signal.pillars.coinglass.score,
              deltariver: analysis.signal.pillars.deltariver.score,
            },
            updatedAt: now,
          });
          // Strict 3/3 (58/42) + 2-scan anti-spoof persistence + UNLIMITED open trades!
          if (persistenceCount >= 2) {
            this.recordLiveSignalFromAnalysis(analysis, 58, true);
          }
        }
        if (i + SWEEP_BATCH_SIZE < batchSymbols.length) {
          await new Promise((r) => setTimeout(r, SWEEP_BATCH_DELAY_MS));
        }
      }
      this.lastScanAt = Date.now();
    } finally {
      this.scanInFlight = false;
    }
  }

  public getScreenerRows(): ProSuiteScreenerRow[] {
    return Array.from(this.screenerMap.values()).sort((a, b) => {
      const rank = (r: ProSuiteScreenerRow) =>
        r.direction !== 'WAIT' ? 3 : r.watchlistDirection ? 2 : r.pillarAgreement >= 2 ? 1 : 0;
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return rb - ra;
      if (a.persistenceCount !== b.persistenceCount) return b.persistenceCount - a.persistenceCount;
      return b.score - a.score;
    });
  }

  public getLiveSignalsSummary() {
    const wins = this.signals.filter((s) => s.status === 'WIN_10').length;
    const losses = this.signals.filter((s) => s.status === 'LOSS_5').length;
    const open = this.signals.filter((s) => s.status === 'OPEN').length;
    const resolved = wins + losses;
    const winRatePct = resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : 0;
    const grossWin = wins * TP_NET_TARGET_PCT;
    const grossLoss = losses * Math.abs(SL_NET_TARGET_PCT);
    const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0;
    const netRoiPct = Number(
      this.signals
        .filter((s) => s.status !== 'OPEN')
        .reduce((acc, s) => acc + s.liveNetRoiPct, 0)
        .toFixed(2)
    );
    return {
      mode: 'REAL_TIME_LIVE' as const,
      strictMode: '3/3_UNANIMOUS_58_42' as const,
      maxOpenTrades: 'UNLIMITED' as const,
      total: this.signals.length,
      open,
      wins,
      losses,
      winRatePct,
      profitFactor,
      netRoiPct,
      lastScanAt: this.lastScanAt,
      health: this.getStreamHealth(),
      signals: this.signals,
    };
  }
}
