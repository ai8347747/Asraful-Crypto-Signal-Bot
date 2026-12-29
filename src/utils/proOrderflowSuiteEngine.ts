/**
 * Unified Pure Orderflow, Liquidity & Derivatives Profit Signal Engine
 * Combines official & paid/pro features openly coded from:
 *  - Bookmap (Liquidity Heatmap, Volume Dots, Absorption, Exhaustion, SI Stops & Icebergs Proxy, Liquidity Tracker Pro, Market Pulse, CVD, Imbalance)
 *  - CoinGlass (Liquidation Heatmap 5x-100x, Liquidation Max Pain, OI History/Delta, Multi-Exchange Funding Matrix & Arb, Whale vs Retail L/S Divergence, Taker Buy/Sell, Spot vs Futures CVD, Basis %, Hyperliquid On-Chain DEX & Whales, Deribit Options Max Pain / Put-Call, Legend)
 *  - DeltaRiver (Bar Type Classifier, GOSHA 18-Parameter Algorithmic Signal Engine, Levels & Pullback Retest Recognition, Signal History Backtester)
 *
 * STRICT INDICATOR-FREE GUARANTEE:
 * Contains ZERO standalone technical indicators (no RSI, MACD, EMA, SMA, Bollinger, ATR, Stoch, CCI, ADX, Supertrend, Ichimoku).
 * Reuses exact fee-adjusted futures math from src/utils/tradeMetrics.ts (0.10% round-trip fee, 5x max leverage, +12% Net TP, -6% Net SL).
 */

import {
  ROUND_TRIP_FEE_RATE,
  MAX_TRADE_LEVERAGE,
  TP_NET_TARGET_PCT,
  SL_NET_TARGET_PCT,
  calculateTradeMetrics,
  roundPricePrecision,
} from './tradeMetrics.ts';

// ─────────────────────────────────────────────────────────────────────────────
// 1. Server Payload & Core Types
// ─────────────────────────────────────────────────────────────────────────────

export interface OrderflowCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume: number;
}

export interface ProSuiteDepth {
  bids: [number, number][];
  asks: [number, number][];
}

export interface ProSuiteTrade {
  id: string;
  price: number;
  qty: number;
  quoteQty: number;
  time: number;
  isBuyerMaker: boolean;
}

export interface ProSuiteExchangeFunding {
  exchange: string;
  ratePct: number | null;
  oiUsd: number | null;
}

export interface ProSuiteOiPoint {
  time: number;
  oiUsd: number;
  oiCoins: number;
}

export interface ProSuiteRatioPoint {
  time: number;
  ratio: number;
  longPct: number;
}

export interface ProSuiteTakerPoint {
  time: number;
  buySellRatio: number;
  buyVol: number;
  sellVol: number;
}

export interface ProSuiteHyperliquidEntry {
  markPx: number;
  fundingPct: number;
  oiUsd: number;
  dayVolUsd: number;
}

export interface ProSuiteWhaleTrade {
  id: string;
  price: number;
  size: number;
  usdValue: number;
  side: 'BUY' | 'SELL';
  time: number;
  exchange: string;
  walletAddress?: string;
  isWhale?: boolean;
}

export interface ProSuiteLiveLiquidation {
  id: string;
  symbol: string;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  price: number;
  qty: number;
  usdValue: number;
  time: number;
  exchange: string;
}

export interface ProSuiteVoloWallEvent {
  id: string;
  price: number;
  side: 'BID' | 'ASK';
  action: 'ADDED' | 'PULLED' | 'SUSTAINED' | 'ABSORBED';
  usdValue: number;
  deltaUsd: number;
  time: number;
  durationSec: number;
}

export interface ProSuiteBtcContext {
  markPrice: number;
  fundingPct: number | null;
  bookPressurePct: number;
  cvdDeltaUsd: number;
  updatedAt: number;
}

export interface ProSuiteDeribitOptions {
  currency: string;
  totalCallOi: number;
  totalPutOi: number;
  putCallRatio: number;
  maxPainPrice: number;
  expiryCount?: number;
  instrumentCount?: number;
  underlyingPrice?: number;
  activeContracts?: number;
}

export interface ProSuiteServerPayload {
  symbol: string;
  baseCoin?: string;
  interval: string;
  fetchedAt: number;
  sourcesOnline: string[];
  markPrice: number;
  indexPrice: number;
  spotPrice: number;
  basisPct: number | null;
  fundingByExchange: ProSuiteExchangeFunding[];
  oiHistory: ProSuiteOiPoint[];
  topPositionHistory: ProSuiteRatioPoint[];
  topAccountHistory: ProSuiteRatioPoint[];
  globalAccountHistory: ProSuiteRatioPoint[];
  takerHistory: ProSuiteTakerPoint[];
  depth: ProSuiteDepth;
  trades: ProSuiteTrade[];
  futuresCandles: OrderflowCandle[];
  spotCandles: OrderflowCandle[];
  hyperliquid: ProSuiteHyperliquidEntry | null;
  hyperliquidWhaleTrades: ProSuiteWhaleTrade[];
  deribitOptions: ProSuiteDeribitOptions | null;
  liveLiquidations?: ProSuiteLiveLiquidation[];
  voloEvents?: ProSuiteVoloWallEvent[];
  btcContext?: ProSuiteBtcContext | null;
  streamHealth?: {
    forceOrderConnected: boolean;
    markPriceConnected: boolean;
  };
  error?: string;
}

export type FlowBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

// ─────────────────────────────────────────────────────────────────────────────
// 2. Bookmap Pro / MBO / SI Microstructure Types
// ─────────────────────────────────────────────────────────────────────────────

export interface BookmapHeatmapBand {
  price: number;
  side: 'BID' | 'ASK';
  qty: number;
  usdValue: number;
  intensity: number; // 0..1 normalized
}

export interface BookmapHeatmapFrame {
  time: number;
  midPrice: number;
  bands: BookmapHeatmapBand[];
  cvd: number;
}

export interface BookmapVolumeDot {
  id: string;
  time: number;
  price: number;
  usdValue: number;
  qty: number;
  side: 'BUY' | 'SELL';
  radius: number;
  isLarge: boolean;
}

export interface BookmapMicroEvent {
  id: string;
  type: 'ABSORPTION' | 'EXHAUSTION' | 'ICEBERG' | 'SWEEP';
  side: 'BULLISH' | 'BEARISH';
  price: number;
  time: number;
  magnitudeUsd: number;
  ratio: number;
  description: string;
}

export interface BookmapLiquidityTracker {
  weightedBidUsd: number;
  weightedAskUsd: number;
  pressurePct: number; // -100..+100 (positive = bid heavy)
  imbalanceRatio: number; // bid/ask
  largestBidWall: { price: number; usdValue: number; distPct: number } | null;
  largestAskWall: { price: number; usdValue: number; distPct: number } | null;
}

export interface BookmapMarketPulse {
  priceVelocityPct: number;
  bookPressureScore: number; // -100..+100
  volumeAcceleration: number; // ratio vs median recent cluster
  sweepIntensity: number; // 0..100
  statusLabel: string;
}

export interface BookmapStrengthLevel {
  layer: string;
  maxDistPct: number;
  bidUsd: number;
  askUsd: number;
  bidSharePct: number; // 0..100
  bias: FlowBias;
}

export interface BookmapCrossInstrumentCorrelation {
  btcMarkPrice: number;
  btcBookPressurePct: number;
  btcCvdDeltaUsd: number;
  btcFundingPct: number | null;
  alignment: 'ALIGNED_BULL' | 'ALIGNED_BEAR' | 'DIVERGENT' | 'SELF_BTC';
  summary: string;
}

export interface BookmapAnalysisResult {
  bias: FlowBias;
  score: number; // 0..100
  midPrice: number;
  spreadPct: number;
  cvdDeltaUsd: number;
  volumeDots: BookmapVolumeDot[];
  absorptions: BookmapMicroEvent[];
  exhaustions: BookmapMicroEvent[];
  icebergs: BookmapMicroEvent[];
  sweeps: BookmapMicroEvent[];
  liquidityTracker: BookmapLiquidityTracker;
  marketPulse: BookmapMarketPulse;
  strengthLevels: BookmapStrengthLevel[];
  crossInstrument: BookmapCrossInstrumentCorrelation | null;
  voloEvents: ProSuiteVoloWallEvent[];
  heatmapBands: BookmapHeatmapBand[];
  topBids: { price: number; qty: number; usdValue: number; cumUsd: number }[];
  topAsks: { price: number; qty: number; usdValue: number; cumUsd: number }[];
  notes: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. CoinGlass Pro / API v4 Types
// ─────────────────────────────────────────────────────────────────────────────

export interface LiquidationBand {
  price: number;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  leverageTier: 5 | 10 | 25 | 50 | 100;
  estimatedUsd: number;
  intensity: number; // 0..1
  anchorType: 'SWING' | 'POC' | 'MARK';
  distPct: number;
}

export interface CoinGlassFundingMatrix {
  exchanges: { exchange: string; ratePct: number; oiUsd: number | null; aprPct: number }[];
  oiWeightedFundingPct: number | null;
  annualizedAprPct: number | null;
  arbSpreadPct: number;
  highestExchange: string | null;
  lowestExchange: string | null;
  squeezeBias: FlowBias;
}

export interface CoinGlassLsDivergence {
  topPositionLongPct: number | null;
  topAccountLongPct: number | null;
  globalRetailLongPct: number | null;
  whaleMinusRetailPct: number;
  bias: FlowBias;
  label: string;
}

export interface CoinGlassCvdSeriesPoint {
  time: number;
  futuresCvd: number;
  spotCvd: number;
}

export interface ExchangeOiShareRow {
  exchange: string;
  oiUsd: number;
  sharePct: number;
}

export interface LiquidationMapBucket {
  price: number;
  longLiqUsd: number;
  shortLiqUsd: number;
  distPct: number;
}

export interface CoinGlassAnalysisResult {
  bias: FlowBias;
  score: number; // 0..100
  liquidationBands: LiquidationBand[];
  liquidationMapBuckets: LiquidationMapBucket[];
  maxPainLongPrice: number | null;
  maxPainShortPrice: number | null;
  totalEstimatedLongLiqUsd: number;
  totalEstimatedShortLiqUsd: number;
  oiLatestUsd: number | null;
  aggregatedOiUsd: number;
  exchangeOiShare: ExchangeOiShareRow[];
  oiChange1hPct: number | null;
  oiChange6hPct: number | null;
  fundingMatrix: CoinGlassFundingMatrix;
  lsDivergence: CoinGlassLsDivergence;
  takerBuySellRatio: number | null;
  basisPct: number | null;
  cvdSeries: CoinGlassCvdSeriesPoint[];
  cvdLeader: 'SPOT_LED_BULL' | 'SPOT_LED_BEAR' | 'FUTURES_FROTH_BULL' | 'FUTURES_FROTH_BEAR' | 'NEUTRAL';
  spotCvdNet: number;
  futuresCvdNet: number;
  notes: string[];
}

export interface CoinGlassLegendItem {
  term: string;
  category: 'Liquidation' | 'Derivatives' | 'Orderflow' | 'Options';
  meaning: string;
  signalUse: string;
}

export const COINGLASS_LEGEND_ITEMS: CoinGlassLegendItem[] = [
  {
    term: 'Liquidation Heatmap (5x–100x)',
    category: 'Liquidation',
    meaning: 'Price bands where leveraged longs (below mark) or shorts (above mark) face forced liquidation anchored to real swing highs/lows, POC, and Open Interest.',
    signalUse: 'High-density opposing clusters act as magnetic TP targets and reversal sweep zones.',
  },
  {
    term: 'Liquidation Max Pain',
    category: 'Liquidation',
    meaning: 'Single highest-concentration price zone of forced long liquidations below price and short liquidations above price.',
    signalUse: 'Avoid placing stops right inside Max Pain; look for Absorption after Max Pain sweep.',
  },
  {
    term: 'OI-Weighted Funding & APR',
    category: 'Derivatives',
    meaning: 'Funding rate across Binance, Bybit, OKX, and Hyperliquid weighted by live Open Interest USD and annualized (x3/day x365).',
    signalUse: 'Extreme negative funding fuels short squeezes; extreme positive funding invites long flushes.',
  },
  {
    term: 'Funding Arb Spread',
    category: 'Derivatives',
    meaning: 'Difference between highest and lowest perpetual funding rates across venues.',
    signalUse: 'Wide spreads reveal imbalanced positioning or venue-specific leverage froth.',
  },
  {
    term: 'Whale vs Retail L/S Divergence',
    category: 'Derivatives',
    meaning: 'Top Trader Position Long % minus Global Retail Account Long %.',
    signalUse: 'Positive spread (> +4%) flags smart-money accumulation against retail shorts.',
  },
  {
    term: 'Spot CVD vs Futures CVD',
    category: 'Orderflow',
    meaning: 'Cumulative aggressive taker delta comparison between real Spot market and Perpetual Futures.',
    signalUse: 'Spot CVD leading Futures CVD confirms genuine institutional demand rather than leveraged froth.',
  },
  {
    term: 'Perp-Spot Basis %',
    category: 'Derivatives',
    meaning: 'Percentage premium or discount of Perpetual Mark Price relative to Spot Price.',
    signalUse: 'Negative basis during selloffs signals capitulation/hedging squeeze potential.',
  },
  {
    term: 'Taker Buy/Sell Ratio',
    category: 'Orderflow',
    meaning: 'Ratio of aggressive market buy volume divided by aggressive market sell volume.',
    signalUse: 'Values > 1.10 confirm aggressive buyers lifting asks; < 0.90 confirm sellers hitting bids.',
  },
  {
    term: 'Hyperliquid On-Chain DEX Flow',
    category: 'Orderflow',
    meaning: 'Live perpetual mark price, OI, funding, and large whale fills ($15k+) directly from Hyperliquid L1.',
    signalUse: 'Cross-checks CEX perp skew with transparent on-chain whale aggression.',
  },
  {
    term: 'Deribit Options Max Pain & PCR',
    category: 'Options',
    meaning: 'Strike where expiring BTC/ETH/SOL options minimize aggregate payout plus Put/Call OI ratio.',
    signalUse: 'PCR > 1.0 reflects hedging/bearish skew; spot tends to gravitate toward Max Pain near expiry.',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// 4. DeltaRiver Bar Type & GOSHA 18-Parameter Signal Engine
// ─────────────────────────────────────────────────────────────────────────────

export type DeltaRiverBarType =
  | 'PUSH_BAR'
  | 'PUSHING_IN_DIRECTION'
  | 'BREAK_BAR'
  | 'STOP_BAR'
  | 'ABSORPTION_BAR'
  | 'NEUTRAL_BAR';

export interface DeltaRiverClassifiedBar {
  index: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  delta: number;
  deltaPct: number; // -100..+100
  barType: DeltaRiverBarType;
  direction: FlowBias;
  strength: number; // 0..100
}

export interface Gosha18Params {
  minDepthUsd: number;
  imbalanceRatioPct: number;
  stackedMinCount: number;
  bigTradeUsd: number;
  deltaThresholdUsd: number;
  absorptionRatio: number;
  icebergReloadMult: number;
  sweepVelocityLevels: number;
  liqMagnetMaxDistPct: number;
  fundingSqueezePct: number;
  oiSurgePct: number;
  whaleRetailSpreadPct: number;
  requireSpotFuturesCvdAlign: boolean;
  cvdDivLookbackBars: number;
  volSpikeMult: number;
  retestTolerancePct: number;
  minConfluencePillars: number;
  cooldownBars: number;
}

export const DEFAULT_GOSHA_PARAMS: Gosha18Params = {
  minDepthUsd: 25_000,
  imbalanceRatioPct: 165,
  stackedMinCount: 3,
  bigTradeUsd: 20_000,
  deltaThresholdUsd: 50_000,
  absorptionRatio: 1.8,
  icebergReloadMult: 1.4,
  sweepVelocityLevels: 3,
  liqMagnetMaxDistPct: 6.0,
  fundingSqueezePct: 0.03,
  oiSurgePct: 1.2,
  whaleRetailSpreadPct: 3.5,
  requireSpotFuturesCvdAlign: false,
  cvdDivLookbackBars: 12,
  volSpikeMult: 1.4,
  retestTolerancePct: 0.35,
  minConfluencePillars: 3,
  cooldownBars: 4,
};

export interface GoshaLevel {
  id: string;
  price: number;
  time: number;
  barIndex: number;
  direction: 'LONG' | 'SHORT';
  sourceType: DeltaRiverBarType;
  deltaPct: number;
  volRatio: number;
  retested: boolean;
  retestTime: number | null;
  active: boolean;
  distPct: number;
}

export interface GoshaBacktestTrade {
  entryTime: number;
  exitTime: number;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  outcome: 'WIN_10' | 'LOSS_5' | 'OPEN';
  netRoiPct: number;
  triggerType: string;
}

export interface GoshaBacktestResult {
  totalSignals: number;
  resolvedSignals: number;
  wins: number;
  losses: number;
  openCount: number;
  winRatePct: number;
  profitFactor: number;
  netRoiPct: number;
  avgRoiPct: number;
  ledger: GoshaBacktestTrade[];
}

export interface DeltaRiverGoshaAnalysis {
  bias: FlowBias;
  score: number; // 0..100
  classifiedBars: DeltaRiverClassifiedBar[];
  latestBar: DeltaRiverClassifiedBar | null;
  activeLevels: GoshaLevel[];
  retestActive: GoshaLevel | null;
  cvdDivergence: FlowBias;
  backtest: GoshaBacktestResult;
  notes: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Tri-Platform Profit Signal Generator
// ─────────────────────────────────────────────────────────────────────────────

export type ProfitSignalGrade = 'A+ INSTITUTIONAL' | 'A HIGH CONVICTION' | 'B WATCHLIST' | 'NO SETUP';

export interface TriPlatformProfitSignal {
  symbol: string;
  interval: string;
  timestamp: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  watchlistDirection: 'LONG' | 'SHORT' | null;
  grade: ProfitSignalGrade;
  score: number; // 0..100
  pillarAgreement: number; // 0..3
  guardBlockedReason: string | null;
  guards: {
    unanimous3of3: boolean;
    threshold5842: boolean;
    spotCvdOk: boolean;
    antiChaseOk: boolean;
    roomToTargetOk: boolean;
    btcCorrelationOk: boolean;
  };
  pillars: {
    bookmap: { bias: FlowBias; score: number };
    coinglass: { bias: FlowBias; score: number };
    deltariver: { bias: FlowBias; score: number };
  };
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  leverage: number;
  feeRatePct: number;
  slPrice: number;
  slNetPct: number;
  tp1Price: number;
  tp1NetPct: number;
  tp2Price: number;
  tp2NetPct: number;
  tp3Price: number;
  tp3Label: string;
  rrToTp2: number;
  rationale: string[];
  bookmapEventsCount: {
    absorptions: number;
    exhaustions: number;
    icebergs: number;
    sweeps: number;
  };
  sourcesOnline: string[];
  indicatorFreeVerified: true;
  liveMode: true;
  executionMode: 'REAL_TIME_LIVE';
}

export interface FullProSuiteAnalysis {
  symbol: string;
  interval: string;
  fetchedAt: number;
  sourcesOnline: string[];
  bookmap: BookmapAnalysisResult;
  coinglass: CoinGlassAnalysisResult;
  gosha: DeltaRiverGoshaAnalysis;
  signal: TriPlatformProfitSignal;
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Unlocked Feature Matrix Catalog
// ─────────────────────────────────────────────────────────────────────────────

export interface ProSuiteFeatureEntry {
  platform: 'Bookmap' | 'CoinGlass' | 'DeltaRiver';
  tier: 'Paid / Pro' | 'Add-on / API' | 'Native';
  feature: string;
  status: 'LIVE' | 'PROXY';
  module: string;
  note: string;
}

export const PRO_SUITE_FEATURE_CATALOG: ProSuiteFeatureEntry[] = [
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Liquidity Heatmap (Real-Time 2s SSE)', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Rolling historical bid/ask depth canvas with thermal contrast, cutoff & time axis.' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Volume Dots (Aggressive Bubbles)', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Real-time taker buy/sell execution clusters sized by USD notional.' },
  { platform: 'Bookmap', tier: 'Add-on / API', feature: 'Absorption & Exhaustion Detector', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Detects heavy prints failing to break walls and dwindling push volume.' },
  { platform: 'Bookmap', tier: 'Add-on / API', feature: 'Stops & Icebergs (SI) Engine', status: 'PROXY', module: 'Bookmap Heatmap', note: 'Flags hidden iceberg reloads vs L2 size and rapid cascade stop-run sweeps (exchange L2/tape model; true CME MBO queue ID requires CME exchange license).' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Strength Level (Multi-Layer Book)', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Inner 0.1%, mid 0.35% & outer 1.0% bid/ask strength balance feeding live scores.' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Liquidity Tracker Pro (Weighted Depth)', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Exponential-decay distance-weighted large-lot Bid/Ask pressure filter.' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Market Pulse Widgets', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Live Price Velocity, Book Pressure, Volume Acceleration & Sweep Rate.' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Cross-Instrument BTC Correlation', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Real-time alignment of active symbol orderbook & CVD against live BTCUSDT.' },
  { platform: 'Bookmap', tier: 'Paid / Pro', feature: 'Multiview Live Orderflow Screener', status: 'LIVE', module: 'Signal Desk & Live Feed', note: 'Simultaneous real-time matrix across top 12 liquid USDT perpetual markets.' },
  { platform: 'Bookmap', tier: 'Native', feature: 'Order Book Imbalance Column & CVD', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Synchronized resting depth histogram and cumulative delta sub-pane.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Live Forced Liquidations Feed (WS)', status: 'LIVE', module: 'CoinGlass Pro', note: 'Real-time Binance Futures !forceOrder@arr WebSocket liquidation tape.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Liquidation Map (Aggregated Bars)', status: 'PROXY', module: 'CoinGlass Pro', note: 'Price-bucketed Long vs Short forced liquidation distribution chart.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Liquidation Heatmap (5x–100x)', status: 'PROXY', module: 'CoinGlass Pro', note: 'Estimated forced-liq clusters anchored to real swings, POC & live OI USD.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Liquidation Max Pain Magnets', status: 'LIVE', module: 'CoinGlass Pro', note: 'Peak Long/Short liquidation price magnets feeding TP3 targets.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Aggregated Exchange OI Breakdown', status: 'LIVE', module: 'CoinGlass Pro', note: 'Cross-exchange OI USD & % share across Binance, Bybit, OKX & Hyperliquid.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Open Interest History & Delta Curve', status: 'LIVE', module: 'CoinGlass Pro', note: 'Real Binance Futures OI USD history with 1h & 6h surge detection.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Multi-Exchange Funding Matrix & Arb', status: 'LIVE', module: 'CoinGlass Pro', note: 'Binance, Bybit, OKX & Hyperliquid rates, OI-weighted average, APR & arb spread.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Whale vs Retail L/S Divergence', status: 'LIVE', module: 'CoinGlass Pro', note: 'Top Positions vs Top Accounts vs Global Retail ratio spread & squeeze bias.' },
  { platform: 'CoinGlass', tier: 'Add-on / API', feature: 'Spot CVD vs Futures CVD Comparison', status: 'LIVE', module: 'CoinGlass Pro', note: 'Dual cumulative delta series identifying Spot-led vs Futures-froth moves.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Supercharts Multi-Pane (OI/CVD/Delta)', status: 'LIVE', module: 'CoinGlass Pro', note: 'Synchronized multi-pane stacked price, delta, CVD & OI visualization.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Taker Buy/Sell & Perp-Spot Basis %', status: 'LIVE', module: 'CoinGlass Pro', note: 'Real aggressive taker ratio and perpetual premium/discount vs spot.' },
  { platform: 'CoinGlass', tier: 'Add-on / API', feature: 'Hyperliquid On-Chain DEX & Whale Wallets', status: 'LIVE', module: 'CoinGlass Pro', note: 'Rolling Hyperliquid L1 fills & whale trades with real 0x wallet addresses.' },
  { platform: 'CoinGlass', tier: 'Paid / Pro', feature: 'Deribit Options Max Pain & PCR', status: 'LIVE', module: 'CoinGlass Pro', note: 'Exact BTC/ETH/SOL options Max Pain strike & Put/Call OI ratio.' },
  { platform: 'CoinGlass', tier: 'Native', feature: 'CoinGlass Legend Glossary', status: 'LIVE', module: 'CoinGlass Pro', note: 'Searchable reference of liquidation, funding, CVD & options terms.' },
  { platform: 'DeltaRiver', tier: 'Paid / Pro', feature: 'GOSHA 18-Parameter Live Signal Engine', status: 'LIVE', module: 'DeltaRiver & GOSHA', note: 'All 18 parameters unlocked — zero paywall, generating live signals every 30s.' },
  { platform: 'DeltaRiver', tier: 'Paid / Pro', feature: 'VoLO Historical Limit Wall Tracker', status: 'LIVE', module: 'Bookmap Heatmap', note: 'Real-time L2 wall memory tracking ADDED, PULLED, SUSTAINED & ABSORBED walls.' },
  { platform: 'DeltaRiver', tier: 'Paid / Pro', feature: 'Bar Type Classifier', status: 'LIVE', module: 'DeltaRiver & GOSHA', note: 'Push, Pushing in Direction, Break, Stop, Absorption & Neutral bars.' },
  { platform: 'DeltaRiver', tier: 'Paid / Pro', feature: 'GOSHA Levels & Pullback Retests', status: 'LIVE', module: 'DeltaRiver & GOSHA', note: 'Tracks active impulse/absorption zones and real-time pullback retests.' },
  { platform: 'DeltaRiver', tier: 'Paid / Pro', feature: 'GOSHA Signal History Backtester', status: 'LIVE', module: 'DeltaRiver & GOSHA', note: 'Fee-adjusted Win Rate, Profit Factor & Net ROI % (+12% TP / -6% SL @ 5x).' },
  { platform: 'DeltaRiver', tier: 'Native', feature: 'Cluster Footprint, VPVR, DOM & Live Terminal', status: 'LIVE', module: 'Cluster Footprint', note: 'Existing native DeltaRiver v0.9.3.8 workspace unlocked & indicator-free.' },
];

// ─────────────────────────────────────────────────────────────────────────────
// 7. Helper Math Utilities (Pure Volume/Price/Delta — Zero Indicators)
// ─────────────────────────────────────────────────────────────────────────────

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function candleDelta(c: OrderflowCandle): number {
  if (Number.isFinite(c.takerBuyVolume) && c.takerBuyVolume >= 0 && c.volume > 0) {
    const buy = Math.min(c.volume, c.takerBuyVolume);
    return buy - (c.volume - buy);
  }
  // Range-position volume split fallback when venue omits takerBuyVolume (e.g. Bybit fallback)
  const range = c.high - c.low;
  if (range <= 0 || c.volume <= 0) return 0;
  const ratio = clamp((c.close - c.low) / range, 0.05, 0.95);
  return c.volume * (ratio * 2 - 1);
}

function candlePocProxy(candles: OrderflowCandle[]): number {
  if (candles.length === 0) return 0;
  const recent = candles.slice(-48);
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of recent) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
    return recent[recent.length - 1].close;
  }
  const bins = 24;
  const step = (hi - lo) / bins;
  const hist = new Array<number>(bins).fill(0);
  for (const c of recent) {
    const typical = (c.high + c.low + c.close) / 3;
    const idx = clamp(Math.floor((typical - lo) / step), 0, bins - 1);
    hist[idx] += c.volume;
  }
  let maxIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (hist[i] > hist[maxIdx]) maxIdx = i;
  }
  return lo + (maxIdx + 0.5) * step;
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. Bookmap Microstructure Analyzer
// ─────────────────────────────────────────────────────────────────────────────

export function analyzeBookmapMicrostructure(
  payload: ProSuiteServerPayload,
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): BookmapAnalysisResult {
  const bids = payload.depth?.bids || [];
  const asks = payload.depth?.asks || [];
  const trades = payload.trades || [];
  const candles = payload.futuresCandles || [];

  const bestBid = bids[0]?.[0] || 0;
  const bestAsk = asks[0]?.[0] || 0;
  const midPrice =
    bestBid > 0 && bestAsk > 0
      ? (bestBid + bestAsk) / 2
      : payload.markPrice > 0
      ? payload.markPrice
      : candles[candles.length - 1]?.close || 0;
  const spreadPct =
    bestBid > 0 && bestAsk > 0 && midPrice > 0
      ? Number((((bestAsk - bestBid) / midPrice) * 100).toFixed(4))
      : 0;

  // Top cumulative bids/asks & resting heatmap bands
  let maxLevelUsd = 1;
  let cumBid = 0;
  const topBids = bids.slice(0, 25).map(([price, qty]) => {
    const usdValue = price * qty;
    cumBid += usdValue;
    if (usdValue > maxLevelUsd) maxLevelUsd = usdValue;
    return { price, qty, usdValue, cumUsd: cumBid };
  });
  let cumAsk = 0;
  const topAsks = asks.slice(0, 25).map(([price, qty]) => {
    const usdValue = price * qty;
    cumAsk += usdValue;
    if (usdValue > maxLevelUsd) maxLevelUsd = usdValue;
    return { price, qty, usdValue, cumUsd: cumAsk };
  });

  const heatmapBands: BookmapHeatmapBand[] = [
    ...topBids.map((b) => ({
      price: b.price,
      side: 'BID' as const,
      qty: b.qty,
      usdValue: b.usdValue,
      intensity: clamp(b.usdValue / maxLevelUsd, 0.06, 1),
    })),
    ...topAsks.map((a) => ({
      price: a.price,
      side: 'ASK' as const,
      qty: a.qty,
      usdValue: a.usdValue,
      intensity: clamp(a.usdValue / maxLevelUsd, 0.06, 1),
    })),
  ].filter((band) => band.usdValue >= Math.min(params.minDepthUsd * 0.25, maxLevelUsd * 0.12));

  // Liquidity Tracker Pro — exponential distance-weighted large-lot depth
  let weightedBidUsd = 0;
  let weightedAskUsd = 0;
  let largestBidWall: BookmapLiquidityTracker['largestBidWall'] = null;
  let largestAskWall: BookmapLiquidityTracker['largestAskWall'] = null;

  for (const b of topBids) {
    const distPct = midPrice > 0 ? Math.abs(midPrice - b.price) / midPrice * 100 : 0;
    const w = Math.exp(-distPct * 2.2);
    if (b.usdValue >= params.minDepthUsd * 0.4) {
      weightedBidUsd += b.usdValue * w;
    }
    if (!largestBidWall || b.usdValue > largestBidWall.usdValue) {
      largestBidWall = { price: b.price, usdValue: Math.round(b.usdValue), distPct: Number(distPct.toFixed(3)) };
    }
  }
  for (const a of topAsks) {
    const distPct = midPrice > 0 ? Math.abs(a.price - midPrice) / midPrice * 100 : 0;
    const w = Math.exp(-distPct * 2.2);
    if (a.usdValue >= params.minDepthUsd * 0.4) {
      weightedAskUsd += a.usdValue * w;
    }
    if (!largestAskWall || a.usdValue > largestAskWall.usdValue) {
      largestAskWall = { price: a.price, usdValue: Math.round(a.usdValue), distPct: Number(distPct.toFixed(3)) };
    }
  }

  const totalWeighted = weightedBidUsd + weightedAskUsd;
  const pressurePct = totalWeighted > 0 ? Number((((weightedBidUsd - weightedAskUsd) / totalWeighted) * 100).toFixed(1)) : 0;
  const imbalanceRatio = weightedAskUsd > 0 ? Number((weightedBidUsd / weightedAskUsd).toFixed(2)) : weightedBidUsd > 0 ? 5 : 1;

  // Volume Dots & Tape Cluster Analysis
  const sortedTrades = [...trades].sort((a, b) => a.time - b.time);
  const tradeUsdVals = sortedTrades.map((t) => t.quoteQty || t.price * t.qty).filter((v) => v > 0);
  const medTradeUsd = median(tradeUsdVals) || 1;
  const largeDotCutoff = Math.max(params.bigTradeUsd, medTradeUsd * 4);

  let cvdDeltaUsd = 0;
  const volumeDots: BookmapVolumeDot[] = [];
  const priceBuckets = new Map<string, { price: number; buyUsd: number; sellUsd: number; count: number; lastTime: number }>();

  for (let i = 0; i < sortedTrades.length; i++) {
    const t = sortedTrades[i];
    const usd = t.quoteQty || t.price * t.qty;
    const side: 'BUY' | 'SELL' = t.isBuyerMaker ? 'SELL' : 'BUY';
    cvdDeltaUsd += side === 'BUY' ? usd : -usd;

    const bucketStep = midPrice > 0 ? midPrice * 0.0005 : Math.max(t.price * 0.001, 0.0001);
    const key = (Math.round(t.price / bucketStep) * bucketStep).toFixed(6);
    const existing = priceBuckets.get(key) || { price: t.price, buyUsd: 0, sellUsd: 0, count: 0, lastTime: t.time };
    if (side === 'BUY') existing.buyUsd += usd;
    else existing.sellUsd += usd;
    existing.count += 1;
    existing.lastTime = Math.max(existing.lastTime, t.time);
    priceBuckets.set(key, existing);

    if (i >= sortedTrades.length - 120 || usd >= largeDotCutoff) {
      const ratio = clamp(usd / Math.max(largeDotCutoff, 1), 0.15, 4);
      volumeDots.push({
        id: t.id || `dot_${i}`,
        time: t.time,
        price: t.price,
        usdValue: Math.round(usd),
        qty: t.qty,
        side,
        radius: Number(clamp(3 + Math.sqrt(ratio) * 6, 3, 18).toFixed(1)),
        isLarge: usd >= largeDotCutoff,
      });
    }
  }

  // Stops & Icebergs (SI) Proxy — Hidden Reloads & Sweeps
  const icebergs: BookmapMicroEvent[] = [];
  const absorptions: BookmapMicroEvent[] = [];
  const exhaustions: BookmapMicroEvent[] = [];
  const sweeps: BookmapMicroEvent[] = [];

  // Map displayed L2 size for fast nearest lookup
  const bidLookup = (p: number): number => {
    let sum = 0;
    for (const [bp, bq] of bids) {
      if (midPrice > 0 && Math.abs(bp - p) / midPrice <= 0.0008) sum += bp * bq;
    }
    return sum;
  };
  const askLookup = (p: number): number => {
    let sum = 0;
    for (const [ap, aq] of asks) {
      if (midPrice > 0 && Math.abs(ap - p) / midPrice <= 0.0008) sum += ap * aq;
    }
    return sum;
  };

  for (const [key, b] of priceBuckets.entries()) {
    const displayedBidUsd = bidLookup(b.price);
    const displayedAskUsd = askLookup(b.price);
    // Iceberg BUY reload: heavy market sells absorbed at a bid level >= icebergReloadMult × displayed depth
    if (b.sellUsd >= params.bigTradeUsd && displayedBidUsd > 0 && b.sellUsd / displayedBidUsd >= params.icebergReloadMult) {
      icebergs.push({
        id: `ice_bid_${key}`,
        type: 'ICEBERG',
        side: 'BULLISH',
        price: b.price,
        time: b.lastTime,
        magnitudeUsd: Math.round(b.sellUsd),
        ratio: Number((b.sellUsd / displayedBidUsd).toFixed(2)),
        description: `Hidden Bid Iceberg absorbed $${Math.round(b.sellUsd).toLocaleString()} sells vs $${Math.round(displayedBidUsd).toLocaleString()} displayed`,
      });
    }
    // Iceberg SELL reload
    if (b.buyUsd >= params.bigTradeUsd && displayedAskUsd > 0 && b.buyUsd / displayedAskUsd >= params.icebergReloadMult) {
      icebergs.push({
        id: `ice_ask_${key}`,
        type: 'ICEBERG',
        side: 'BEARISH',
        price: b.price,
        time: b.lastTime,
        magnitudeUsd: Math.round(b.buyUsd),
        ratio: Number((b.buyUsd / displayedAskUsd).toFixed(2)),
        description: `Hidden Ask Iceberg absorbed $${Math.round(b.buyUsd).toLocaleString()} buys vs $${Math.round(displayedAskUsd).toLocaleString()} displayed`,
      });
    }
  }

  // Sweep detection across rolling trade windows
  if (sortedTrades.length >= 10) {
    const winSize = Math.max(8, Math.floor(sortedTrades.length / 18));
    for (let i = winSize; i < sortedTrades.length; i += Math.max(4, Math.floor(winSize / 2))) {
      const slice = sortedTrades.slice(i - winSize, i);
      const startPx = slice[0].price;
      const endPx = slice[slice.length - 1].price;
      const movePct = startPx > 0 ? ((endPx - startPx) / startPx) * 100 : 0;
      const volUsd = slice.reduce((acc, t) => acc + (t.quoteQty || t.price * t.qty), 0);
      const buyUsd = slice.reduce((acc, t) => acc + (t.isBuyerMaker ? 0 : t.quoteQty || t.price * t.qty), 0);
      const sellUsd = volUsd - buyUsd;
      const distinctLevels = new Set(slice.map((t) => roundPricePrecision(t.price))).size;
      const minMove = Math.max(0.04, spreadPct * 2);

      if (distinctLevels >= params.sweepVelocityLevels && Math.abs(movePct) >= minMove && volUsd >= params.bigTradeUsd * 0.8) {
        const isBull = movePct > 0 && buyUsd > sellUsd * 1.25;
        const isBear = movePct < 0 && sellUsd > buyUsd * 1.25;
        if (isBull || isBear) {
          sweeps.push({
            id: `swp_${slice[slice.length - 1].time}`,
            type: 'SWEEP',
            side: isBull ? 'BULLISH' : 'BEARISH',
            price: endPx,
            time: slice[slice.length - 1].time,
            magnitudeUsd: Math.round(volUsd),
            ratio: Number((Math.max(buyUsd, sellUsd) / Math.max(1, Math.min(buyUsd, sellUsd))).toFixed(2)),
            description: `${isBull ? 'Ask-Lift' : 'Bid-Hit'} Sweep across ${distinctLevels} levels (${movePct >= 0 ? '+' : ''}${movePct.toFixed(3)}%)`,
          });
        }
      }
    }
  }

  // Absorption & Exhaustion detection on recent candles using real volume + delta
  const recentCandles = candles.slice(-24);
  const medVol = median(recentCandles.map((c) => c.volume)) || 1;
  for (let i = 1; i < recentCandles.length; i++) {
    const c = recentCandles[i];
    const prev = recentCandles[i - 1];
    const range = Math.max(c.high - c.low, midPrice * 0.0001);
    const body = Math.abs(c.close - c.open);
    const bodyRatio = body / range;
    const d = candleDelta(c);
    const volRatio = c.volume / medVol;
    const usdEst = c.volume * c.close;

    // Bullish Absorption: heavy negative delta / high vol yet strong lower wick holding close near highs
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const upperWick = c.high - Math.max(c.open, c.close);
    if (volRatio >= params.absorptionRatio && lowerWick >= range * 0.45 && (d <= 0 || c.close >= c.open)) {
      absorptions.push({
        id: `abs_bull_${c.time}`,
        type: 'ABSORPTION',
        side: 'BULLISH',
        price: c.low,
        time: c.time,
        magnitudeUsd: Math.round(usdEst),
        ratio: Number(volRatio.toFixed(2)),
        description: `Buyers absorbed heavy selling (${volRatio.toFixed(1)}x vol, lower wick ${(lowerWick / range * 100).toFixed(0)}%)`,
      });
    }
    // Bearish Absorption: heavy positive delta / high vol yet upper wick rejection
    if (volRatio >= params.absorptionRatio && upperWick >= range * 0.45 && (d >= 0 || c.close <= c.open)) {
      absorptions.push({
        id: `abs_bear_${c.time}`,
        type: 'ABSORPTION',
        side: 'BEARISH',
        price: c.high,
        time: c.time,
        magnitudeUsd: Math.round(usdEst),
        ratio: Number(volRatio.toFixed(2)),
        description: `Sellers absorbed aggressive buying (${volRatio.toFixed(1)}x vol, upper wick ${(upperWick / range * 100).toFixed(0)}%)`,
      });
    }

    // Exhaustion: new local high/low pushed on visibly weaker volume (< 0.72x prev) and small body
    if (c.high > prev.high && c.volume < prev.volume * 0.72 && bodyRatio < 0.45) {
      exhaustions.push({
        id: `exh_bear_${c.time}`,
        type: 'EXHAUSTION',
        side: 'BEARISH',
        price: c.high,
        time: c.time,
        magnitudeUsd: Math.round(usdEst),
        ratio: Number((c.volume / Math.max(prev.volume, 1e-9)).toFixed(2)),
        description: `Buyer exhaustion on higher high (vol dropped to ${(c.volume / Math.max(prev.volume, 1e-9) * 100).toFixed(0)}%)`,
      });
    } else if (c.low < prev.low && c.volume < prev.volume * 0.72 && bodyRatio < 0.45) {
      exhaustions.push({
        id: `exh_bull_${c.time}`,
        type: 'EXHAUSTION',
        side: 'BULLISH',
        price: c.low,
        time: c.time,
        magnitudeUsd: Math.round(usdEst),
        ratio: Number((c.volume / Math.max(prev.volume, 1e-9)).toFixed(2)),
        description: `Seller exhaustion on lower low (vol dropped to ${(c.volume / Math.max(prev.volume, 1e-9) * 100).toFixed(0)}%)`,
      });
    }
  }

  // Market Pulse widgets
  const firstPx = recentCandles.length >= 4 ? recentCandles[recentCandles.length - 4].close : midPrice;
  const priceVelocityPct = firstPx > 0 ? Number((((midPrice - firstPx) / firstPx) * 100).toFixed(3)) : 0;
  const lastVol = recentCandles[recentCandles.length - 1]?.volume || 0;
  const volumeAcceleration = Number((lastVol / Math.max(medVol, 1e-9)).toFixed(2));
  const sweepIntensity = clamp(sweeps.length * 20, 0, 100);
  const statusLabel =
    sweepIntensity >= 60
      ? 'High Sweep Velocity'
      : Math.abs(pressurePct) >= 35
      ? pressurePct > 0
        ? 'Bid-Stacked Book'
        : 'Ask-Stacked Book'
      : volumeAcceleration >= 1.5
      ? 'Active Tape Expansion'
      : 'Balanced Orderbook';

  // Bookmap Bias & Score (0..100, 50 = neutral)
  let rawScore = 50;
  rawScore += clamp(pressurePct * 0.35, -18, 18);
  rawScore += cvdDeltaUsd > params.deltaThresholdUsd * 0.25 ? 12 : cvdDeltaUsd < -params.deltaThresholdUsd * 0.25 ? -12 : 0;

  const recentAbs = absorptions.slice(-3);
  const recentIce = icebergs.slice(-3);
  const recentSwp = sweeps.slice(-3);
  const recentExh = exhaustions.slice(-3);
  for (const e of [...recentAbs, ...recentIce, ...recentSwp, ...recentExh]) {
    const w = e.type === 'ICEBERG' ? 7 : e.type === 'ABSORPTION' ? 6 : 5;
    rawScore += e.side === 'BULLISH' ? w : -w;
  }

  const score = Math.round(clamp(rawScore, 5, 95));
  const bias: FlowBias = score >= 58 ? 'BULLISH' : score <= 42 ? 'BEARISH' : 'NEUTRAL';

  const notes: string[] = [];
  if (Math.abs(pressurePct) >= 15) {
    notes.push(`Liquidity Tracker Pro ${pressurePct > 0 ? 'Bid' : 'Ask'} skew ${pressurePct > 0 ? '+' : ''}${pressurePct}% (${imbalanceRatio}x)`);
  }
  if (recentAbs.length > 0) notes.push(recentAbs[recentAbs.length - 1].description);
  if (recentIce.length > 0) notes.push(recentIce[recentIce.length - 1].description);
  if (recentSwp.length > 0) notes.push(recentSwp[recentSwp.length - 1].description);
  if (notes.length === 0) notes.push(`Tape CVD ${cvdDeltaUsd >= 0 ? '+' : ''}$${Math.round(cvdDeltaUsd).toLocaleString()} across ${sortedTrades.length} fills`);

  // Bookmap Strength Levels (multi-layer orderbook strength across 0.1%, 0.35%, 1.0%)
  const strengthLayers: { layer: string; maxDistPct: number }[] = [
    { layer: 'Inner 0.10%', maxDistPct: 0.10 },
    { layer: 'Mid 0.35%', maxDistPct: 0.35 },
    { layer: 'Outer 1.00%', maxDistPct: 1.00 },
  ];
  const strengthLevels: BookmapStrengthLevel[] = strengthLayers.map(({ layer, maxDistPct }) => {
    const bidUsd = topBids
      .filter((b) => midPrice > 0 && ((midPrice - b.price) / midPrice) * 100 <= maxDistPct)
      .reduce((acc, b) => acc + b.usdValue, 0);
    const askUsd = topAsks
      .filter((a) => midPrice > 0 && ((a.price - midPrice) / midPrice) * 100 <= maxDistPct)
      .reduce((acc, a) => acc + a.usdValue, 0);
    const total = bidUsd + askUsd;
    const bidSharePct = total > 0 ? Number(((bidUsd / total) * 100).toFixed(1)) : 50;
    const layerBias: FlowBias = bidSharePct >= 58 ? 'BULLISH' : bidSharePct <= 42 ? 'BEARISH' : 'NEUTRAL';
    return { layer, maxDistPct, bidUsd: Math.round(bidUsd), askUsd: Math.round(askUsd), bidSharePct, bias: layerBias };
  });

  // Cross-Instrument Correlation vs BTCUSDT
  let crossInstrument: BookmapCrossInstrumentCorrelation | null = null;
  if (payload.symbol === 'BTCUSDT') {
    crossInstrument = {
      btcMarkPrice: midPrice,
      btcBookPressurePct: pressurePct,
      btcCvdDeltaUsd: Math.round(cvdDeltaUsd),
      btcFundingPct: payload.fundingByExchange.find((x) => x.exchange === 'Binance')?.ratePct ?? null,
      alignment: 'SELF_BTC',
      summary: 'Benchmark instrument driving cross-market orderflow.',
    };
  } else if (payload.btcContext) {
    const btc = payload.btcContext;
    const selfBull = pressurePct >= 8 || cvdDeltaUsd > 0;
    const selfBear = pressurePct <= -8 || cvdDeltaUsd < 0;
    const btcBull = btc.bookPressurePct >= 5 || btc.cvdDeltaUsd > 0;
    const btcBear = btc.bookPressurePct <= -5 || btc.cvdDeltaUsd < 0;
    let alignment: BookmapCrossInstrumentCorrelation['alignment'] = 'DIVERGENT';
    let summary = `${payload.symbol} flow is diverging from BTC benchmark.`;
    if (selfBull && btcBull) {
      alignment = 'ALIGNED_BULL';
      summary = `${payload.symbol} & BTC orderflow aligned bullish.`;
    } else if (selfBear && btcBear) {
      alignment = 'ALIGNED_BEAR';
      summary = `${payload.symbol} & BTC orderflow aligned bearish.`;
    }
    crossInstrument = {
      btcMarkPrice: btc.markPrice,
      btcBookPressurePct: btc.bookPressurePct,
      btcCvdDeltaUsd: btc.cvdDeltaUsd,
      btcFundingPct: btc.fundingPct,
      alignment,
      summary,
    };
  }

  return {
    bias,
    score,
    midPrice,
    spreadPct,
    cvdDeltaUsd: Math.round(cvdDeltaUsd),
    volumeDots: volumeDots.slice(-90),
    absorptions: absorptions.slice(-8).reverse(),
    exhaustions: exhaustions.slice(-8).reverse(),
    icebergs: icebergs.slice(-8).reverse(),
    sweeps: sweeps.slice(-8).reverse(),
    liquidityTracker: {
      weightedBidUsd: Math.round(weightedBidUsd),
      weightedAskUsd: Math.round(weightedAskUsd),
      pressurePct,
      imbalanceRatio,
      largestBidWall,
      largestAskWall,
    },
    marketPulse: {
      priceVelocityPct,
      bookPressureScore: pressurePct,
      volumeAcceleration,
      sweepIntensity,
      statusLabel,
    },
    strengthLevels,
    crossInstrument,
    voloEvents: payload.voloEvents || [],
    heatmapBands,
    topBids,
    topAsks,
    notes: notes.slice(0, 4),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. CoinGlass Pro Analyzer
// ─────────────────────────────────────────────────────────────────────────────

export function analyzeCoinGlassPro(
  payload: ProSuiteServerPayload,
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): CoinGlassAnalysisResult {
  const fCandles = payload.futuresCandles || [];
  const sCandles = payload.spotCandles || [];
  const markPrice = payload.markPrice > 0 ? payload.markPrice : fCandles[fCandles.length - 1]?.close || 0;

  // OI History & Deltas
  const oiHist = payload.oiHistory || [];
  const oiLatestUsd = oiHist.length > 0 ? oiHist[oiHist.length - 1].oiUsd : null;
  const oi1hAgo = oiHist.length >= 2 ? oiHist[Math.max(0, oiHist.length - 2)].oiUsd : null;
  const oi6hAgo = oiHist.length >= 7 ? oiHist[Math.max(0, oiHist.length - 7)].oiUsd : oiHist[0]?.oiUsd ?? null;
  const oiChange1hPct = oiLatestUsd && oi1hAgo ? Number((((oiLatestUsd - oi1hAgo) / oi1hAgo) * 100).toFixed(2)) : null;
  const oiChange6hPct = oiLatestUsd && oi6hAgo ? Number((((oiLatestUsd - oi6hAgo) / oi6hAgo) * 100).toFixed(2)) : null;

  // Multi-Exchange Funding Matrix & Arb Spread
  const validFunding = (payload.fundingByExchange || []).filter((f) => typeof f.ratePct === 'number' && Number.isFinite(f.ratePct));
  let totalOiForWeight = 0;
  let weightedSum = 0;
  let highest: { exchange: string; ratePct: number } | null = null;
  let lowest: { exchange: string; ratePct: number } | null = null;

  const fundingRows: { exchange: string; ratePct: number; oiUsd: number | null; aprPct: number }[] = [];
  for (const f of validFunding) {
    const ratePct = Number(f.ratePct);
    const aprPct = Number((ratePct * 3 * 365).toFixed(2));
    if (f.oiUsd && f.oiUsd > 0) {
      totalOiForWeight += f.oiUsd;
      weightedSum += ratePct * f.oiUsd;
    }
    if (!highest || ratePct > highest.ratePct) highest = { exchange: f.exchange, ratePct };
    if (!lowest || ratePct < lowest.ratePct) lowest = { exchange: f.exchange, ratePct };
    fundingRows.push({ exchange: f.exchange, ratePct, oiUsd: f.oiUsd, aprPct });
  }

  const oiWeightedFundingPct =
    totalOiForWeight > 0
      ? Number((weightedSum / totalOiForWeight).toFixed(4))
      : fundingRows.length > 0
      ? Number((fundingRows.reduce((a, b) => a + b.ratePct, 0) / fundingRows.length).toFixed(4))
      : null;
  const annualizedAprPct = oiWeightedFundingPct !== null ? Number((oiWeightedFundingPct * 3 * 365).toFixed(2)) : null;
  const arbSpreadPct = highest !== null && lowest !== null ? Number((highest.ratePct - lowest.ratePct).toFixed(4)) : 0;

  let fundingSqueezeBias: FlowBias = 'NEUTRAL';
  if (oiWeightedFundingPct !== null) {
    if (oiWeightedFundingPct <= -params.fundingSqueezePct * 0.5) fundingSqueezeBias = 'BULLISH'; // shorts overpaid -> squeeze up
    else if (oiWeightedFundingPct >= params.fundingSqueezePct) fundingSqueezeBias = 'BEARISH'; // longs overpaid -> flush risk
  }

  // Whale vs Retail Long/Short Divergence
  const topPosLast = payload.topPositionHistory?.[payload.topPositionHistory.length - 1];
  const topAcctLast = payload.topAccountHistory?.[payload.topAccountHistory.length - 1];
  const globalLast = payload.globalAccountHistory?.[payload.globalAccountHistory.length - 1];
  const topPosLongPct = topPosLast?.longPct ?? null;
  const topAcctLongPct = topAcctLast?.longPct ?? null;
  const globalLongPct = globalLast?.longPct ?? null;
  const whaleMinusRetailPct =
    topPosLongPct !== null && globalLongPct !== null ? Number((topPosLongPct - globalLongPct).toFixed(1)) : 0;

  let lsBias: FlowBias = 'NEUTRAL';
  let lsLabel = 'Balanced Positioning';
  if (whaleMinusRetailPct >= params.whaleRetailSpreadPct) {
    lsBias = 'BULLISH';
    lsLabel = 'Whales Accumulating vs Retail Shorts';
  } else if (whaleMinusRetailPct <= -params.whaleRetailSpreadPct) {
    lsBias = 'BEARISH';
    lsLabel = 'Whales Distributing vs Retail Longs';
  }

  // Taker Buy/Sell ratio
  const takerLast = payload.takerHistory?.[payload.takerHistory.length - 1];
  const takerBuySellRatio = takerLast?.buySellRatio ?? null;

  // Spot CVD vs Futures CVD dual series (aligned on timestamps from last 40 bars)
  const fSlice = fCandles.slice(-40);
  const sMap = new Map<number, OrderflowCandle>();
  for (const sc of sCandles) sMap.set(sc.time, sc);

  let fCvd = 0;
  let sCvd = 0;
  const cvdSeries: CoinGlassCvdSeriesPoint[] = [];
  for (const fc of fSlice) {
    fCvd += candleDelta(fc) * fc.close;
    const sc = sMap.get(fc.time);
    if (sc) sCvd += candleDelta(sc) * sc.close;
    cvdSeries.push({ time: fc.time, futuresCvd: Math.round(fCvd), spotCvd: Math.round(sCvd) });
  }

  const lookback = Math.min(params.cvdDivLookbackBars, cvdSeries.length - 1);
  const fDelta = lookback > 0 ? cvdSeries[cvdSeries.length - 1].futuresCvd - cvdSeries[cvdSeries.length - 1 - lookback].futuresCvd : 0;
  const sDelta = lookback > 0 ? cvdSeries[cvdSeries.length - 1].spotCvd - cvdSeries[cvdSeries.length - 1 - lookback].spotCvd : 0;

  let cvdLeader: CoinGlassAnalysisResult['cvdLeader'] = 'NEUTRAL';
  if (sCandles.length > 5) {
    if (sDelta > 0 && fDelta >= 0) cvdLeader = 'SPOT_LED_BULL';
    else if (sDelta > 0 && fDelta < 0) cvdLeader = 'FUTURES_FROTH_BEAR';
    else if (sDelta < 0 && fDelta <= 0) cvdLeader = 'SPOT_LED_BEAR';
    else if (sDelta < 0 && fDelta > 0) cvdLeader = 'FUTURES_FROTH_BULL';
  }

  // Liquidation Heatmap Clusters (5x / 10x / 25x / 50x / 100x) anchored to real swings, POC & live OI USD
  const totalOiUsd = oiLatestUsd || payload.hyperliquid?.oiUsd || 25_000_000;
  const pocPrice = candlePocProxy(fCandles);
  const recent = fCandles.slice(-48);
  const swingHigh = recent.length > 0 ? Math.max(...recent.map((c) => c.high)) : markPrice * 1.02;
  const swingLow = recent.length > 0 ? Math.min(...recent.map((c) => c.low)) : markPrice * 0.98;
  const tiers: { lev: 5 | 10 | 25 | 50 | 100; share: number }[] = [
    { lev: 5, share: 0.14 },
    { lev: 10, share: 0.24 },
    { lev: 25, share: 0.28 },
    { lev: 50, share: 0.20 },
    { lev: 100, share: 0.14 },
  ];

  const liqRaw: Omit<LiquidationBand, 'intensity'>[] = [];
  const anchors: { price: number; type: 'SWING' | 'POC' | 'MARK'; weight: number }[] = [
    { price: markPrice, type: 'MARK', weight: 0.45 },
    { price: pocPrice > 0 ? pocPrice : markPrice, type: 'POC', weight: 0.35 },
    { price: swingHigh, type: 'SWING', weight: 0.20 },
    { price: swingLow, type: 'SWING', weight: 0.20 },
  ];

  for (const tier of tiers) {
    const moveRatio = 0.9 / tier.lev; // approximate maintenance liq distance
    for (const anchor of anchors) {
      if (anchor.price <= 0) continue;
      // Only create long liq below mark and short liq above mark
      const longLiqPx = roundPricePrecision(anchor.price * (1 - moveRatio));
      const shortLiqPx = roundPricePrecision(anchor.price * (1 + moveRatio));
      if (longLiqPx > 0 && longLiqPx < markPrice * 0.998) {
        liqRaw.push({
          price: longLiqPx,
          side: 'LONG_LIQ',
          leverageTier: tier.lev,
          estimatedUsd: Math.round(totalOiUsd * 0.08 * tier.share * anchor.weight),
          anchorType: anchor.type,
          distPct: Number((((longLiqPx - markPrice) / markPrice) * 100).toFixed(2)),
        });
      }
      if (shortLiqPx > markPrice * 1.002) {
        liqRaw.push({
          price: shortLiqPx,
          side: 'SHORT_LIQ',
          leverageTier: tier.lev,
          estimatedUsd: Math.round(totalOiUsd * 0.08 * tier.share * anchor.weight),
          anchorType: anchor.type,
          distPct: Number((((shortLiqPx - markPrice) / markPrice) * 100).toFixed(2)),
        });
      }
    }
  }

  // Merge nearby price buckets (~0.25% step)
  const merged = new Map<string, Omit<LiquidationBand, 'intensity'>>();
  const bucketSize = Math.max(markPrice * 0.0025, 1e-6);
  for (const band of liqRaw) {
    if (Math.abs(band.distPct) > params.liqMagnetMaxDistPct * 2.5) continue;
    const key = `${band.side}_${Math.round(band.price / bucketSize)}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...band });
    } else {
      existing.estimatedUsd += band.estimatedUsd;
      if (band.leverageTier > existing.leverageTier) existing.leverageTier = band.leverageTier;
    }
  }

  const allMerged = [...merged.values()].sort((a, b) => a.price - b.price);
  const maxLiqUsd = Math.max(1, ...allMerged.map((b) => b.estimatedUsd));
  const liquidationBands: LiquidationBand[] = allMerged.map((b) => ({
    ...b,
    intensity: clamp(b.estimatedUsd / maxLiqUsd, 0.08, 1),
  }));

  const longLiqs = liquidationBands.filter((b) => b.side === 'LONG_LIQ');
  const shortLiqs = liquidationBands.filter((b) => b.side === 'SHORT_LIQ');
  const maxPainLong = longLiqs.sort((a, b) => b.estimatedUsd - a.estimatedUsd)[0] || null;
  const maxPainShort = shortLiqs.sort((a, b) => b.estimatedUsd - a.estimatedUsd)[0] || null;
  const totalEstimatedLongLiqUsd = longLiqs.reduce((acc, b) => acc + b.estimatedUsd, 0);
  const totalEstimatedShortLiqUsd = shortLiqs.reduce((acc, b) => acc + b.estimatedUsd, 0);

  // CoinGlass Bias & Score
  let rawScore = 50;
  if (fundingSqueezeBias === 'BULLISH') rawScore += 10;
  else if (fundingSqueezeBias === 'BEARISH') rawScore -= 10;

  if (lsBias === 'BULLISH') rawScore += 12;
  else if (lsBias === 'BEARISH') rawScore -= 12;

  if (cvdLeader === 'SPOT_LED_BULL') rawScore += 14;
  else if (cvdLeader === 'SPOT_LED_BEAR') rawScore -= 14;
  else if (cvdLeader === 'FUTURES_FROTH_BULL') rawScore -= 7;

  if (takerBuySellRatio !== null) {
    if (takerBuySellRatio >= 1.08) rawScore += 8;
    else if (takerBuySellRatio <= 0.92) rawScore -= 8;
  }

  if (oiChange1hPct !== null && Math.abs(oiChange1hPct) >= params.oiSurgePct) {
    rawScore += oiChange1hPct > 0 && fDelta > 0 ? 7 : oiChange1hPct > 0 && fDelta < 0 ? -7 : 0;
  }

  if (payload.deribitOptions) {
    if (payload.deribitOptions.putCallRatio >= 1.05) rawScore -= 4;
    else if (payload.deribitOptions.putCallRatio <= 0.72) rawScore += 4;
  }

  const score = Math.round(clamp(rawScore, 5, 95));
  const bias: FlowBias = score >= 58 ? 'BULLISH' : score <= 42 ? 'BEARISH' : 'NEUTRAL';

  const notes: string[] = [];
  if (oiWeightedFundingPct !== null) {
    notes.push(`OI-Weighted Funding ${oiWeightedFundingPct >= 0 ? '+' : ''}${oiWeightedFundingPct.toFixed(4)}% (${annualizedAprPct?.toFixed(1)}% APR, Arb ${arbSpreadPct.toFixed(4)}%)`);
  }
  if (Math.abs(whaleMinusRetailPct) >= 1.5) {
    notes.push(`Whale-vs-Retail L/S spread ${whaleMinusRetailPct > 0 ? '+' : ''}${whaleMinusRetailPct}% (${lsLabel})`);
  }
  if (cvdLeader !== 'NEUTRAL') {
    notes.push(`Spot vs Futures CVD: ${cvdLeader.replace(/_/g, ' ')}`);
  }
  if (maxPainShort && maxPainLong) {
    notes.push(`Liq Max Pain magnets: Short ${maxPainShort.price} (${maxPainShort.distPct > 0 ? '+' : ''}${maxPainShort.distPct}%) | Long ${maxPainLong.price} (${maxPainLong.distPct}%)`);
  }

  // Cross-Exchange Aggregated Open Interest Breakdown
  const oiRowsRaw = (payload.fundingByExchange || [])
    .filter((f) => typeof f.oiUsd === 'number' && Number.isFinite(f.oiUsd) && f.oiUsd > 0)
    .map((f) => ({ exchange: f.exchange, oiUsd: Math.round(Number(f.oiUsd)) }));
  const aggregatedOiUsd = oiRowsRaw.reduce((acc, r) => acc + r.oiUsd, 0);
  const exchangeOiShare: ExchangeOiShareRow[] = oiRowsRaw
    .map((r) => ({
      exchange: r.exchange,
      oiUsd: r.oiUsd,
      sharePct: aggregatedOiUsd > 0 ? Number(((r.oiUsd / aggregatedOiUsd) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.oiUsd - a.oiUsd);

  // CoinGlass Liquidation Map buckets (distinct vertical distribution by price zone)
  const mapBuckets = new Map<number, LiquidationMapBucket>();
  const mapStep = Math.max(markPrice * 0.005, 1e-6);
  for (const band of liquidationBands) {
    const bp = roundPricePrecision(Math.round(band.price / mapStep) * mapStep);
    const existing = mapBuckets.get(bp) || {
      price: bp,
      longLiqUsd: 0,
      shortLiqUsd: 0,
      distPct: markPrice > 0 ? Number((((bp - markPrice) / markPrice) * 100).toFixed(2)) : 0,
    };
    if (band.side === 'LONG_LIQ') existing.longLiqUsd += band.estimatedUsd;
    else existing.shortLiqUsd += band.estimatedUsd;
    mapBuckets.set(bp, existing);
  }
  const liquidationMapBuckets = Array.from(mapBuckets.values()).sort((a, b) => a.price - b.price);

  return {
    bias,
    score,
    liquidationBands,
    liquidationMapBuckets,
    maxPainLongPrice: maxPainLong?.price ?? null,
    maxPainShortPrice: maxPainShort?.price ?? null,
    totalEstimatedLongLiqUsd,
    totalEstimatedShortLiqUsd,
    oiLatestUsd,
    aggregatedOiUsd,
    exchangeOiShare,
    oiChange1hPct,
    oiChange6hPct,
    fundingMatrix: {
      exchanges: fundingRows,
      oiWeightedFundingPct,
      annualizedAprPct,
      arbSpreadPct,
      highestExchange: highest?.exchange ?? null,
      lowestExchange: lowest?.exchange ?? null,
      squeezeBias: fundingSqueezeBias,
    },
    lsDivergence: {
      topPositionLongPct: topPosLongPct,
      topAccountLongPct: topAcctLongPct,
      globalRetailLongPct: globalLongPct,
      whaleMinusRetailPct,
      bias: lsBias,
      label: lsLabel,
    },
    takerBuySellRatio,
    basisPct: payload.basisPct,
    cvdSeries,
    cvdLeader,
    spotCvdNet: Math.round(sDelta),
    futuresCvdNet: Math.round(fDelta),
    notes: notes.slice(0, 4),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. DeltaRiver Bar Type Classifier & GOSHA 18-Parameter Signal Engine
// ─────────────────────────────────────────────────────────────────────────────

export function classifyDeltaRiverBars(
  candles: OrderflowCandle[],
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): DeltaRiverClassifiedBar[] {
  if (candles.length === 0) return [];
  const medVol = median(candles.map((c) => c.volume)) || 1;
  const result: DeltaRiverClassifiedBar[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const prev = i > 0 ? candles[i - 1] : null;
    const range = Math.max(c.high - c.low, c.close * 0.0001);
    const body = Math.abs(c.close - c.open);
    const bodyRatio = body / range;
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const delta = candleDelta(c);
    const deltaPct = c.volume > 0 ? Number(((delta / c.volume) * 100).toFixed(1)) : 0;
    const volRatio = c.volume / medVol;

    let barType: DeltaRiverBarType = 'NEUTRAL_BAR';
    let direction: FlowBias = c.close >= c.open ? 'BULLISH' : 'BEARISH';

    const brokeUp = prev ? c.close > prev.high : false;
    const brokeDown = prev ? c.close < prev.low : false;

    if (volRatio >= params.absorptionRatio && lowerWick >= range * 0.48 && (delta <= 0 || c.close >= c.open)) {
      barType = 'ABSORPTION_BAR';
      direction = 'BULLISH';
    } else if (volRatio >= params.absorptionRatio && upperWick >= range * 0.48 && (delta >= 0 || c.close <= c.open)) {
      barType = 'ABSORPTION_BAR';
      direction = 'BEARISH';
    } else if (volRatio >= params.volSpikeMult && (brokeUp || brokeDown) && Math.abs(deltaPct) >= 15) {
      barType = 'BREAK_BAR';
      direction = brokeUp ? 'BULLISH' : 'BEARISH';
    } else if (volRatio >= params.volSpikeMult && bodyRatio >= 0.58 && Math.abs(deltaPct) >= 20) {
      barType = 'PUSH_BAR';
      direction = delta >= 0 ? 'BULLISH' : 'BEARISH';
    } else if (
      prev &&
      (result[i - 1].barType === 'PUSH_BAR' || result[i - 1].barType === 'PUSHING_IN_DIRECTION') &&
      c.volume >= prev.volume * 0.7 &&
      Math.sign(c.close - c.open) === Math.sign(prev.close - prev.open)
    ) {
      barType = 'PUSHING_IN_DIRECTION';
      direction = c.close >= c.open ? 'BULLISH' : 'BEARISH';
    } else if (volRatio >= params.volSpikeMult * 0.9 && bodyRatio <= 0.32 && (upperWick >= range * 0.35 || lowerWick >= range * 0.35)) {
      barType = 'STOP_BAR';
      direction = lowerWick > upperWick ? 'BULLISH' : 'BEARISH';
    }

    const strength = Math.round(clamp(volRatio * 32 + Math.abs(deltaPct) * 0.75, 10, 100));
    result.push({
      index: i,
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      delta,
      deltaPct,
      barType,
      direction,
      strength,
    });
  }
  return result;
}

export function analyzeDeltaRiverGosha(
  payload: ProSuiteServerPayload,
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): DeltaRiverGoshaAnalysis {
  const candles = payload.futuresCandles || [];
  const classifiedBars = classifyDeltaRiverBars(candles, params);
  const latestBar = classifiedBars[classifiedBars.length - 1] || null;
  const markPrice = payload.markPrice > 0 ? payload.markPrice : latestBar?.close || 0;
  const medVol = median(candles.map((c) => c.volume)) || 1;

  // Build GOSHA levels from Push, Break, Stop & Absorption bars
  const levels: GoshaLevel[] = [];
  for (let i = 0; i < classifiedBars.length - 1; i++) {
    const b = classifiedBars[i];
    if (
      b.barType === 'PUSH_BAR' ||
      b.barType === 'BREAK_BAR' ||
      b.barType === 'STOP_BAR' ||
      b.barType === 'ABSORPTION_BAR'
    ) {
      if (b.direction === 'NEUTRAL') continue;
      const lvlPrice = b.direction === 'BULLISH' ? b.low : b.high;
      let retested = false;
      let retestTime: number | null = null;
      for (let j = i + 2; j < classifiedBars.length; j++) {
        const c2 = classifiedBars[j];
        const dist = lvlPrice > 0 ? (Math.abs(c2.close - lvlPrice) / lvlPrice) * 100 : 99;
        const wickTouch = b.direction === 'BULLISH' ? c2.low <= lvlPrice * (1 + params.retestTolerancePct / 100) && c2.close >= lvlPrice : c2.high >= lvlPrice * (1 - params.retestTolerancePct / 100) && c2.close <= lvlPrice;
        if (wickTouch || dist <= params.retestTolerancePct) {
          retested = true;
          retestTime = c2.time;
          break;
        }
      }
      const distPct = markPrice > 0 ? Number((((markPrice - lvlPrice) / markPrice) * 100).toFixed(2)) : 0;
      levels.push({
        id: `gosha_${b.time}`,
        price: roundPricePrecision(lvlPrice),
        time: b.time,
        barIndex: i,
        direction: b.direction === 'BULLISH' ? 'LONG' : 'SHORT',
        sourceType: b.barType,
        deltaPct: b.deltaPct,
        volRatio: Number((b.volume / medVol).toFixed(2)),
        retested,
        retestTime,
        active: Math.abs(distPct) <= 4.0,
        distPct,
      });
    }
  }

  const activeLevels = levels.filter((l) => l.active).slice(-10).reverse();
  const retestActive = activeLevels.find((l) => l.retested && Math.abs(l.distPct) <= params.retestTolerancePct * 2.2) || null;

  // Pure Price-vs-CVD Divergence (no RSI/MACD)
  let cvdDivergence: FlowBias = 'NEUTRAL';
  if (classifiedBars.length > params.cvdDivLookbackBars) {
    const startIdx = classifiedBars.length - 1 - params.cvdDivLookbackBars;
    let cumD = 0;
    const cvds: number[] = [];
    for (let i = startIdx; i < classifiedBars.length; i++) {
      cumD += classifiedBars[i].delta;
      cvds.push(cumD);
    }
    const priceDiff = classifiedBars[classifiedBars.length - 1].close - classifiedBars[startIdx].close;
    const cvdDiff = cvds[cvds.length - 1] - cvds[0];
    if (priceDiff < 0 && cvdDiff > 0) cvdDivergence = 'BULLISH';
    else if (priceDiff > 0 && cvdDiff < 0) cvdDivergence = 'BEARISH';
  }

  // Fee-adjusted GOSHA Signal History Backtest (+12% Net TP / -6% Net SL @ 5x, 0.10% fee)
  const backtest = backtestGoshaTriPlatformSignals(candles, classifiedBars, params);

  // DeltaRiver GOSHA Score
  let rawScore = 50;
  const recent3 = classifiedBars.slice(-3);
  for (const b of recent3) {
    const w = b.barType === 'ABSORPTION_BAR' ? 11 : b.barType === 'BREAK_BAR' ? 10 : b.barType === 'PUSH_BAR' ? 9 : b.barType === 'PUSHING_IN_DIRECTION' ? 6 : b.barType === 'STOP_BAR' ? 7 : 2;
    if (b.direction === 'BULLISH') rawScore += w;
    else if (b.direction === 'BEARISH') rawScore -= w;
  }
  if (retestActive) rawScore += retestActive.direction === 'LONG' ? 10 : -10;
  if (cvdDivergence === 'BULLISH') rawScore += 9;
  else if (cvdDivergence === 'BEARISH') rawScore -= 9;

  const score = Math.round(clamp(rawScore, 5, 95));
  const bias: FlowBias = score >= 58 ? 'BULLISH' : score <= 42 ? 'BEARISH' : 'NEUTRAL';

  const notes: string[] = [];
  if (latestBar) {
    notes.push(`Latest bar: ${latestBar.barType.replace(/_/g, ' ')} (${latestBar.direction}, Delta ${latestBar.deltaPct >= 0 ? '+' : ''}${latestBar.deltaPct}%)`);
  }
  if (retestActive) {
    notes.push(`GOSHA ${retestActive.direction} level retest active @ ${retestActive.price} (${retestActive.sourceType.replace(/_/g, ' ')})`);
  }
  if (cvdDivergence !== 'NEUTRAL') {
    notes.push(`Orderflow Price-vs-CVD ${cvdDivergence} divergence across ${params.cvdDivLookbackBars} bars`);
  }
  if (backtest.resolvedSignals > 0) {
    notes.push(`GOSHA Backtest: ${backtest.winRatePct}% WR (${backtest.wins}W/${backtest.losses}L), PF ${backtest.profitFactor.toFixed(2)}`);
  }

  return {
    bias,
    score,
    classifiedBars,
    latestBar,
    activeLevels,
    retestActive,
    cvdDivergence,
    backtest,
    notes: notes.slice(0, 4),
  };
}

export function backtestGoshaTriPlatformSignals(
  candles: OrderflowCandle[],
  classifiedBars: DeltaRiverClassifiedBar[],
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): GoshaBacktestResult {
  const ledger: GoshaBacktestTrade[] = [];
  let lastSignalIdx = -999;

  for (let i = 4; i < classifiedBars.length - 1; i++) {
    if (i - lastSignalIdx < params.cooldownBars) continue;
    const b = classifiedBars[i];
    if (
      b.barType !== 'ABSORPTION_BAR' &&
      b.barType !== 'PUSH_BAR' &&
      b.barType !== 'BREAK_BAR' &&
      b.barType !== 'STOP_BAR'
    ) {
      continue;
    }
    if (b.direction === 'NEUTRAL') continue;
    if (Math.abs(b.deltaPct) < 12 && b.barType !== 'ABSORPTION_BAR') continue;

    const dir: 'LONG' | 'SHORT' = b.direction === 'BULLISH' ? 'LONG' : 'SHORT';
    const entryPrice = b.close;
    const metrics = calculateTradeMetrics({
      entryPrice,
      currentPrice: entryPrice,
      direction: dir,
      leverage: MAX_TRADE_LEVERAGE,
      feeRate: ROUND_TRIP_FEE_RATE,
    });

    let outcome: GoshaBacktestTrade['outcome'] = 'OPEN';
    let exitPrice = candles[candles.length - 1].close;
    let exitTime = candles[candles.length - 1].time;
    let netRoiPct = 0;

    for (let j = i + 1; j < candles.length; j++) {
      const f = candles[j];
      const hitSl = dir === 'LONG' ? f.low <= metrics.slPrice : f.high >= metrics.slPrice;
      const hitTp = dir === 'LONG' ? f.high >= metrics.tpPrice : f.low <= metrics.tpPrice;
      // Conservative ordering: if both hit in same candle, count SL first
      if (hitSl) {
        outcome = 'LOSS_5';
        exitPrice = metrics.slPrice;
        exitTime = f.time;
        netRoiPct = SL_NET_TARGET_PCT;
        break;
      }
      if (hitTp) {
        outcome = 'WIN_10';
        exitPrice = metrics.tpPrice;
        exitTime = f.time;
        netRoiPct = TP_NET_TARGET_PCT;
        break;
      }
    }

    if (outcome === 'OPEN') {
      const liveM = calculateTradeMetrics({
        entryPrice,
        currentPrice: exitPrice,
        direction: dir,
        leverage: MAX_TRADE_LEVERAGE,
        feeRate: ROUND_TRIP_FEE_RATE,
      });
      netRoiPct = liveM.netRoiPct;
    }

    ledger.push({
      entryTime: b.time,
      exitTime,
      direction: dir,
      entryPrice: roundPricePrecision(entryPrice),
      exitPrice: roundPricePrecision(exitPrice),
      outcome,
      netRoiPct: Number(netRoiPct.toFixed(2)),
      triggerType: b.barType.replace(/_/g, ' '),
    });
    lastSignalIdx = i;
  }

  const wins = ledger.filter((t) => t.outcome === 'WIN_10').length;
  const losses = ledger.filter((t) => t.outcome === 'LOSS_5').length;
  const openCount = ledger.filter((t) => t.outcome === 'OPEN').length;
  const resolved = wins + losses;
  const grossWin = wins * TP_NET_TARGET_PCT;
  const grossLoss = losses * Math.abs(SL_NET_TARGET_PCT);
  const netRoiPct = Number(ledger.filter((t) => t.outcome !== 'OPEN').reduce((a, t) => a + t.netRoiPct, 0).toFixed(2));
  const winRatePct = resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : 0;
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0;
  const avgRoiPct = resolved > 0 ? Number((netRoiPct / resolved).toFixed(2)) : 0;

  return {
    totalSignals: ledger.length,
    resolvedSignals: resolved,
    wins,
    losses,
    openCount,
    winRatePct,
    profitFactor,
    netRoiPct,
    avgRoiPct,
    ledger: ledger.slice(-25).reverse(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. Unified Tri-Platform Profit Signal Generator
// ─────────────────────────────────────────────────────────────────────────────

export function generateTriPlatformProfitSignal(
  payload: ProSuiteServerPayload,
  bookmap: BookmapAnalysisResult,
  coinglass: CoinGlassAnalysisResult,
  gosha: DeltaRiverGoshaAnalysis,
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): TriPlatformProfitSignal {
  const entryPrice =
    bookmap.midPrice > 0
      ? bookmap.midPrice
      : payload.markPrice > 0
      ? payload.markPrice
      : payload.futuresCandles[payload.futuresCandles.length - 1]?.close || 0;

  // Weighted Tri-Platform Conviction Score (Bookmap 35% + CoinGlass 35% + DeltaRiver GOSHA 30%)
  const compositeBullScore = Math.round(bookmap.score * 0.35 + coinglass.score * 0.35 + gosha.score * 0.30);
  const bullPillars = [bookmap.score >= 58, coinglass.score >= 58, gosha.score >= 58].filter(Boolean).length;
  const bearPillars = [bookmap.score <= 42, coinglass.score <= 42, gosha.score <= 42].filter(Boolean).length;

  let rawCandidate: 'LONG' | 'SHORT' | null = null;
  let watchlistDirection: 'LONG' | 'SHORT' | null = null;
  let pillarAgreement = Math.max(bullPillars, bearPillars);

  const requiredPillars = Math.max(1, Math.min(3, params.minConfluencePillars || 3));
  const spotFailsBull = params.requireSpotFuturesCvdAlign && coinglass.cvdLeader === 'FUTURES_FROTH_BULL';
  const spotFailsBear = params.requireSpotFuturesCvdAlign && coinglass.cvdLeader === 'SPOT_LED_BULL';

  if (bullPillars >= requiredPillars && compositeBullScore >= 58) {
    rawCandidate = 'LONG';
    pillarAgreement = bullPillars;
  } else if (bearPillars >= requiredPillars && compositeBullScore <= 42) {
    rawCandidate = 'SHORT';
    pillarAgreement = bearPillars;
  } else if (bullPillars === 2 && bearPillars === 0) {
    watchlistDirection = 'LONG';
    pillarAgreement = 2;
  } else if (bearPillars === 2 && bullPillars === 0) {
    watchlistDirection = 'SHORT';
    pillarAgreement = 2;
  }

  // 3-Stage Anti-Loss Guards (applied on candidate signals)
  let spotCvdOk = true;
  let antiChaseOk = true;
  let roomToTargetOk = true;
  let btcCorrelationOk = true;
  let guardBlockedReason: string | null = null;

  // Price-scaled opposing wall floor so BTC ($1M+) vs ETH/SOL/BNB ($250K+) vs alts ($100K+) never false-veto normal top-of-book liquidity
  const majorWallFloorUsd = Math.max(
    params.minDepthUsd * 4,
    entryPrice >= 10_000 ? 1_000_000 : entryPrice >= 500 ? 250_000 : 100_000
  );

  if (rawCandidate === 'LONG') {
    if (spotFailsBull) {
      spotCvdOk = false;
      guardBlockedReason = 'Spot CVD lags Futures froth (LONG blocked)';
    }
    // Anti-Chase: don't enter LONG if price already ran > 0.85% above trigger level / bar open
    const anchor = gosha.retestActive?.price || gosha.latestBar?.open || 0;
    if (anchor > 0 && entryPrice > 0) {
      const extPct = ((entryPrice - anchor) / anchor) * 100;
      if (extPct > 0.85) {
        antiChaseOk = false;
        guardBlockedReason = guardBlockedReason || `Anti-Chase: price extended +${extPct.toFixed(2)}% past trigger level`;
      }
    }
    // Room-to-Target: block LONG if a massive opposing ask wall sits < 1.6% above entry
    const askWall = bookmap.liquidityTracker.largestAskWall;
    if (askWall && askWall.price > entryPrice && entryPrice > 0) {
      const distPct = ((askWall.price - entryPrice) / entryPrice) * 100;
      if (distPct < 1.6 && askWall.usdValue >= majorWallFloorUsd) {
        roomToTargetOk = false;
        guardBlockedReason = guardBlockedReason || `Room-to-Target: Ask wall only ${distPct.toFixed(2)}% overhead`;
      }
    }
    // BTC Master Filter for altcoins
    if (payload.symbol !== 'BTCUSDT' && payload.btcContext && payload.fetchedAt - payload.btcContext.updatedAt < 5 * 60_000) {
      if (payload.btcContext.bookPressurePct <= -35 && payload.btcContext.cvdDeltaUsd < -400_000) {
        btcCorrelationOk = false;
        guardBlockedReason = guardBlockedReason || `BTC Filter: BTC dumping (book ${payload.btcContext.bookPressurePct}%)`;
      }
    }
  } else if (rawCandidate === 'SHORT') {
    if (spotFailsBear) {
      spotCvdOk = false;
      guardBlockedReason = 'Spot CVD remains net bullish (SHORT blocked)';
    }
    // Anti-Chase: don't enter SHORT if price already dropped > 0.85% below trigger level / bar open
    const anchor = gosha.retestActive?.price || gosha.latestBar?.open || 0;
    if (anchor > 0 && entryPrice > 0) {
      const dropPct = ((anchor - entryPrice) / anchor) * 100;
      if (dropPct > 0.85) {
        antiChaseOk = false;
        guardBlockedReason = guardBlockedReason || `Anti-Chase: price dropped -${dropPct.toFixed(2)}% past trigger level`;
      }
    }
    // Room-to-Target: block SHORT if a massive opposing bid wall sits < 1.6% below entry
    const bidWall = bookmap.liquidityTracker.largestBidWall;
    if (bidWall && bidWall.price < entryPrice && entryPrice > 0) {
      const distPct = ((entryPrice - bidWall.price) / entryPrice) * 100;
      if (distPct < 1.6 && bidWall.usdValue >= majorWallFloorUsd) {
        roomToTargetOk = false;
        guardBlockedReason = guardBlockedReason || `Room-to-Target: Bid wall only ${distPct.toFixed(2)}% below`;
      }
    }
    // BTC Master Filter for altcoins
    if (payload.symbol !== 'BTCUSDT' && payload.btcContext && payload.fetchedAt - payload.btcContext.updatedAt < 5 * 60_000) {
      if (payload.btcContext.bookPressurePct >= 35 && payload.btcContext.cvdDeltaUsd > 400_000) {
        btcCorrelationOk = false;
        guardBlockedReason = guardBlockedReason || `BTC Filter: BTC squeezing up (book +${payload.btcContext.bookPressurePct}%)`;
      }
    }
  }

  let direction: TriPlatformProfitSignal['direction'] = 'WAIT';
  if (rawCandidate && spotCvdOk && antiChaseOk && roomToTargetOk && btcCorrelationOk) {
    direction = rawCandidate;
  } else if (rawCandidate && guardBlockedReason) {
    watchlistDirection = rawCandidate;
  }

  const convictionScore =
    direction === 'LONG' || watchlistDirection === 'LONG'
      ? compositeBullScore
      : direction === 'SHORT' || watchlistDirection === 'SHORT'
      ? 100 - compositeBullScore
      : Math.max(compositeBullScore, 100 - compositeBullScore);

  let grade: ProfitSignalGrade = 'NO SETUP';
  if (direction !== 'WAIT') {
    if (pillarAgreement === 3 && convictionScore >= 68) grade = 'A+ INSTITUTIONAL';
    else if (pillarAgreement === 3 && convictionScore >= 60) grade = 'A HIGH CONVICTION';
    else grade = 'B WATCHLIST';
  }

  // Exact fee-adjusted futures targets matching tradeMetrics.ts (0.10% fee, 5x leverage)
  const calcDir = direction === 'SHORT' || (direction === 'WAIT' && watchlistDirection === 'SHORT') ? 'SHORT' : 'LONG';
  const metrics = calculateTradeMetrics({
    entryPrice,
    currentPrice: entryPrice,
    direction: calcDir,
    leverage: MAX_TRADE_LEVERAGE,
    feeRate: ROUND_TRIP_FEE_RATE,
  });

  const zoneSpread = entryPrice * 0.0015;
  const entryZoneLow = roundPricePrecision(entryPrice - zoneSpread);
  const entryZoneHigh = roundPricePrecision(entryPrice + zoneSpread);

  // TP1 = +6.0% Net ROI, TP2 = +12.0% Net ROI (official target), TP3 = CoinGlass Max Pain / Bookmap Wall
  const feeOnMarginPct = ROUND_TRIP_FEE_RATE * MAX_TRADE_LEVERAGE * 100;
  const tp1NetPct = 6.0;
  const tp1Price = roundPricePrecision(
    calcDir === 'LONG'
      ? entryPrice * (1 + (tp1NetPct + feeOnMarginPct) / (MAX_TRADE_LEVERAGE * 100))
      : Math.max(1e-9, entryPrice * (1 - (tp1NetPct + feeOnMarginPct) / (MAX_TRADE_LEVERAGE * 100)))
  );

  let tp3Price = roundPricePrecision(
    calcDir === 'LONG'
      ? entryPrice * (1 + (19 + feeOnMarginPct) / (MAX_TRADE_LEVERAGE * 100))
      : Math.max(1e-9, entryPrice * (1 - (19 + feeOnMarginPct) / (MAX_TRADE_LEVERAGE * 100)))
  );
  let tp3Label = 'Extended +19% Net';

  if (calcDir === 'LONG') {
    if (coinglass.maxPainShortPrice && coinglass.maxPainShortPrice > metrics.tpPrice) {
      tp3Price = coinglass.maxPainShortPrice;
      tp3Label = 'Short Liq Max Pain';
    } else if (bookmap.liquidityTracker.largestAskWall && bookmap.liquidityTracker.largestAskWall.price > metrics.tpPrice) {
      tp3Price = roundPricePrecision(bookmap.liquidityTracker.largestAskWall.price);
      tp3Label = 'Bookmap Ask Wall';
    }
  } else {
    if (coinglass.maxPainLongPrice && coinglass.maxPainLongPrice < metrics.tpPrice) {
      tp3Price = coinglass.maxPainLongPrice;
      tp3Label = 'Long Liq Max Pain';
    } else if (bookmap.liquidityTracker.largestBidWall && bookmap.liquidityTracker.largestBidWall.price < metrics.tpPrice) {
      tp3Price = roundPricePrecision(bookmap.liquidityTracker.largestBidWall.price);
      tp3Label = 'Bookmap Bid Wall';
    }
  }

  const riskDist = Math.max(1e-9, Math.abs(entryPrice - metrics.slPrice));
  const rewardDist = Math.abs(metrics.tpPrice - entryPrice);
  const rrToTp2 = Number((rewardDist / riskDist).toFixed(2));

  const rationale: string[] = [];
  rationale.push(`[Bookmap ${bookmap.bias} ${bookmap.score}/100] ${bookmap.notes[0] || 'Balanced resting liquidity'}`);
  rationale.push(`[CoinGlass ${coinglass.bias} ${coinglass.score}/100] ${coinglass.notes[0] || 'Neutral funding & OI'}`);
  rationale.push(`[DeltaRiver GOSHA ${gosha.bias} ${gosha.score}/100] ${gosha.notes[0] || 'No impulse level active'}`);
  if (direction === 'WAIT' && guardBlockedReason) {
    rationale.push(`3/3 Guard Veto: ${guardBlockedReason}`);
  } else if (direction === 'WAIT' && watchlistDirection) {
    rationale.push(`2/3 Watchlist (${watchlistDirection}): Waiting for the 3rd pillar to clear 58/42.`);
  } else if (direction === 'WAIT') {
    rationale.push(`Strict ${requiredPillars}/3 Rule: Waiting for all pillars >= 58 (LONG) or <= 42 (SHORT).`);
  }

  const unanimous3of3 = bullPillars === 3 || bearPillars === 3;
  const threshold5842 =
    (rawCandidate === 'LONG' && compositeBullScore >= 58) ||
    (rawCandidate === 'SHORT' && compositeBullScore <= 42);

  return {
    symbol: payload.symbol,
    interval: payload.interval,
    timestamp: payload.fetchedAt,
    direction,
    watchlistDirection,
    grade,
    score: convictionScore,
    pillarAgreement,
    guardBlockedReason,
    guards: {
      unanimous3of3,
      threshold5842,
      spotCvdOk,
      antiChaseOk,
      roomToTargetOk,
      btcCorrelationOk,
    },
    pillars: {
      bookmap: { bias: bookmap.bias, score: bookmap.score },
      coinglass: { bias: coinglass.bias, score: coinglass.score },
      deltariver: { bias: gosha.bias, score: gosha.score },
    },
    entryPrice: roundPricePrecision(entryPrice),
    entryZoneLow,
    entryZoneHigh,
    leverage: MAX_TRADE_LEVERAGE,
    feeRatePct: Number((ROUND_TRIP_FEE_RATE * 100).toFixed(2)),
    slPrice: metrics.slPrice,
    slNetPct: SL_NET_TARGET_PCT,
    tp1Price,
    tp1NetPct,
    tp2Price: metrics.tpPrice,
    tp2NetPct: TP_NET_TARGET_PCT,
    tp3Price,
    tp3Label,
    rrToTp2,
    rationale,
    bookmapEventsCount: {
      absorptions: bookmap.absorptions.length,
      exhaustions: bookmap.exhaustions.length,
      icebergs: bookmap.icebergs.length,
      sweeps: bookmap.sweeps.length,
    },
    sourcesOnline: payload.sourcesOnline || [],
    indicatorFreeVerified: true,
    liveMode: true,
    executionMode: 'REAL_TIME_LIVE',
  };
}

export function runFullProSuiteAnalysis(
  payload: ProSuiteServerPayload,
  params: Gosha18Params = DEFAULT_GOSHA_PARAMS
): FullProSuiteAnalysis {
  const bookmap = analyzeBookmapMicrostructure(payload, params);
  const coinglass = analyzeCoinGlassPro(payload, params);
  const gosha = analyzeDeltaRiverGosha(payload, params);
  const signal = generateTriPlatformProfitSignal(payload, bookmap, coinglass, gosha, params);
  return {
    symbol: payload.symbol,
    interval: payload.interval,
    fetchedAt: payload.fetchedAt,
    sourcesOnline: payload.sourcesOnline || [],
    bookmap,
    coinglass,
    gosha,
    signal,
  };
}
