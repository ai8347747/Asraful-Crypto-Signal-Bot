/**
 * DeltaRiver Official Native Order-Flow & Cluster Engine (Indicator-Free Edition)
 *
 * Strictly zero standalone technical indicators (no RSI, MACD, CCI, ATR, Stoch, MA, BB).
 * Implements pure order-flow, cluster footprint, volume profile, DOM analytics,
 * graphical objects, shadow order risk calculations, alert scheduling, and templates.
 */

import type { AggTradeTick, OrderflowCandleInput } from './orderflowFootprintEngine';

export type DeltaRiverLanguage = 'EN' | 'RU' | 'BN';
export type ChartRenderStyle = 'CLUSTER' | 'CANDLESTICK' | 'CLUSTERLESS' | 'BAR' | 'LINE';
export type ClusterDisplayMode =
  | 'FULL_VOLUME'
  | 'BUY_SELL'
  | 'DELTA'
  | 'VOLUME_BALANCE'
  | 'VOLUME_DELTA';

export type TimeDisplayMode = 'UTC' | 'BST_GMT6' | 'LOCAL';
export type VolumeDivider = 1 | 1000 | 10000 | 100000 | 1000000;
export type FilterConditionOp = 'ALL' | 'GTE' | 'LTE';
export type VolumeFilterSide = 'ALL' | 'BUY' | 'SELL';

export interface OrderflowCandleWithTaker extends OrderflowCandleInput {
  takerBuyVolume?: number;
}

export interface ClusterConfig {
  renderStyle: ChartRenderStyle;
  clusterMode: ClusterDisplayMode;
  clusterMultiplier: number; // 1, 2, 5, 10, 25
  showBodyAndShadow: boolean;
  showImbalances: boolean;
  imbalanceRatioPct: number; // e.g., 300 = 3.0x
  imbalanceMinCellUsd: number;
  stackedMinCount: number;
  highlightMaxDelta: boolean;
  highlightBarPoc: boolean;
  buyColor: string;
  sellColor: string;
  pocColor: string;
  imbalanceBuyColor: string;
  imbalanceSellColor: string;
  backgroundColor: string;
  clusterAlpha: number; // 0.15..1
  numberScale: number; // 0.8..1.35
  priceDecimalsOverride: number | null; // null = auto
  volumeDivider: VolumeDivider;
  volumeDecimals: number; // 0..4
  volumeAutoMode: boolean;
  volumeFilterMinOrderUsd: number;
  volumeFilterMaxOrderUsd: number | null;
  volumeFilterSide: VolumeFilterSide;
  volumeFilterCondition: FilterConditionOp;
  bigTradeMinUsd: number;
  showBigTrades: boolean;
  showCumulativeDeltaPane: boolean;
  showVolumeByTime: boolean;
  showAutoProfile: boolean;
  showLocalProfile: boolean;
  showHistoricalPoc: boolean;
  showD1Poc: boolean;
  showW1Poc: boolean;
  showImpulseFvg: boolean;
  showPriceDeltaDivergence: boolean;
  profileWidthPct: number; // 10..42
  localProfileCommonCandles: number; // e.g. 24
  showSessions: boolean;
  timeDisplayMode: TimeDisplayMode;
}

export interface ClusterCell {
  price: number;
  bidVolUsd: number;
  askVolUsd: number;
  totalVolUsd: number;
  netDeltaUsd: number;
  balancePct: number; // ask share 0..100
  isBarPoc: boolean;
  isMaxPosDelta: boolean;
  isMaxNegDelta: boolean;
  imbalance: 'BUY' | 'SELL' | 'NONE';
  imbalanceRatio: number;
  passesVolumeFilter: boolean;
}

export interface BigTradeBubble {
  id: string;
  time: number;
  price: number;
  quoteQty: number;
  side: 'BUY' | 'SELL';
}

export interface ClusterCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  totalVolumeUsd: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  netDeltaUsd: number;
  cvdUsd: number;
  barPocPrice: number;
  maxCellDeltaUsd: number;
  fromLiveAggTrades: boolean;
  cells: ClusterCell[];
  stackedBuyPrices: number[];
  stackedSellPrices: number[];
}

export interface ImpulseFvgZone {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  startTime: number;
  lowPrice: number;
  highPrice: number;
  midPrice: number;
  volumeUsd: number;
}

export interface VolumeProfileBin {
  price: number;
  buyVolUsd: number;
  sellVolUsd: number;
  totalVolUsd: number;
  isPoc: boolean;
  inValueArea: boolean;
  concentration: 'HVN' | 'NORMAL' | 'LVN';
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  totalVolUsd: number;
  hvnLevels: number[];
  lvnLevels: number[];
  startTime: number;
  endTime: number;
}

export interface HistoricalPocLevel {
  period: 'SESSION' | 'D1' | 'W1';
  label: string;
  price: number;
  startTime: number;
  volumeUsd: number;
}

export interface DeltaRiverChartBundle {
  tickSize: number;
  candles: ClusterCandle[];
  bigTrades: BigTradeBubble[];
  impulseZones: ImpulseFvgZone[];
  autoProfile: VolumeProfileResult | null;
  localProfile: VolumeProfileResult | null;
  historicalPocs: HistoricalPocLevel[];
  divergenceEvent: {
    type: 'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE';
    detail: string;
    time: number;
    price: number;
  };
  dataIntegrity: {
    validCandles: number;
    droppedCandles: number;
    liveAggTradeBars: number;
    hasRealTicks: boolean;
  };
}

// ============================================================================
// DOM & Depth Analytics (Real-Time + Session Buffer Only)
// ============================================================================

export interface DomConfig {
  depthLevels: number; // 5..20
  minLevelUsd: number;
  wallMultiplier: number; // e.g., 2.5x average
  customWallUsd: number;
  showHeatmap: boolean;
  autoCenterSpread: boolean;
}

export interface DomAnalyzedLevel {
  side: 'BID' | 'ASK';
  price: number;
  qty: number;
  usdValue: number;
  cumulativeUsd: number;
  pctOfMax: number;
  isWall: boolean;
  passesFilter: boolean;
}

export interface DomAnalysisResult {
  bids: DomAnalyzedLevel[];
  asks: DomAnalyzedLevel[];
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadPct: number;
  totalBidUsd: number;
  totalAskUsd: number;
  avgBidUsd: number;
  avgAskUsd: number;
  avgTotalUsd: number;
  obiPct: number;
  bidWalls: DomAnalyzedLevel[];
  askWalls: DomAnalyzedLevel[];
}

export interface SessionDomSnapshot {
  timestamp: number;
  bestBid: number;
  bestAsk: number;
  bids: [number, number][];
  asks: [number, number][];
}

// ============================================================================
// Graphical Editor Types
// ============================================================================

export type DrawingToolType =
  | 'SELECT'
  | 'HORIZONTAL_LEVEL'
  | 'PRICE_LEVEL'
  | 'TRENDLINE'
  | 'RECTANGLE'
  | 'TEXT';

export interface DrawingObject {
  id: string;
  symbol: string;
  type: Exclude<DrawingToolType, 'SELECT'>;
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  text: string;
  color: string;
  alpha: number; // 0.15..1
  lineWidth: number;
  createdAt: number;
  sharedAcrossViews: boolean;
}

// ============================================================================
// Shadow Mode Order Management Types (Zero Live Exchange Execution)
// ============================================================================

export type ShadowOrderSide = 'BUY' | 'SELL';

export interface ShadowOrder {
  id: string;
  symbol: string;
  side: ShadowOrderSide;
  entryPrice: number;
  qty: number;
  initialQty: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  trailingStopDistance: number | null;
  bestFavorablePrice: number;
  breakEvenMoved: boolean;
  realizedPnlUsd: number;
  openedAt: number;
  closedAt: number | null;
  closePrice: number | null;
  closeReason: string | null;
  status: 'OPEN' | 'CLOSED';
  shadowMode: true; // Strictly Shadow Mode
}

export interface ShadowAccountState {
  balanceUsd: number;
  hideBalance: boolean;
  leverage: number;
  orders: ShadowOrder[];
}

// ============================================================================
// Alerts, Screenshots, Workspace & Templates
// ============================================================================

export type OrderflowAlertType =
  | 'VOLUME_SPIKE'
  | 'BIG_TRADE'
  | 'IMPULSE_LEVEL'
  | 'CVD_THRESHOLD';

export interface OrderflowAlertRule {
  id: string;
  name: string;
  type: OrderflowAlertType;
  enabled: boolean;
  thresholdValue: number; // USD for trade/vol/CVD, count for impulse
  directionFilter: 'BOTH' | 'BUY' | 'SELL';
  allowedTimeframes: string[];
  cooldownSec: number;
}

export interface NotificationScheduleConfig {
  respectWorkingHours: boolean;
  startHour: number; // 0..23
  endHour: number; // 0..23
  activeDays: number[]; // 0=Sun..6=Sat
  soundEnabled: boolean;
  desktopNotifyEnabled: boolean;
}

export interface OrderflowNotificationItem {
  id: string;
  ruleId: string;
  type: OrderflowAlertType;
  symbol: string;
  timeframe: string;
  side: 'BUY' | 'SELL' | 'NEUTRAL';
  price: number;
  title: string;
  detail: string;
  createdAt: number;
  read: boolean;
}

export interface ScreenshotJournalEntry {
  id: string;
  symbol: string;
  timeframe: string;
  price: number;
  dataUrl: string;
  createdAt: number;
  trigger: 'MANUAL' | 'TRADE_OPEN' | 'TRADE_CLOSE' | 'SIGNAL';
  signal?: {
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    stopLoss?: number;
    takeProfit?: number;
    description: string;
    publishedToLocalFeed: boolean;
    comments: { id: string; text: string; createdAt: number }[];
  };
}

export interface HotkeyBindings {
  addLevelKey: string; // default 'Space'
  deleteSelectedKey: string; // default 'Backspace'
  selectLastObjectKey: string; // default 'l'
  screenshotKey: string; // default 's'
}

export interface TemplateAuthorMeta {
  authorName: string;
  authorBio: string;
  authorLinks: string[];
}

export interface DeltaRiverWorkspaceTemplate {
  schemaVersion: '1.0.0';
  id: string;
  name: string;
  exportedAt: number;
  author: TemplateAuthorMeta;
  language: DeltaRiverLanguage;
  clusterConfig: ClusterConfig;
  domConfig: DomConfig;
  hotkeys: HotkeyBindings;
  tickerOverrides: Record<string, Partial<ClusterConfig>>;
}

// ============================================================================
// Defaults & Localization
// ============================================================================

export const DEFAULT_CLUSTER_CONFIG: ClusterConfig = {
  renderStyle: 'CLUSTER',
  clusterMode: 'BUY_SELL',
  clusterMultiplier: 2,
  showBodyAndShadow: true,
  showImbalances: true,
  imbalanceRatioPct: 300,
  imbalanceMinCellUsd: 500,
  stackedMinCount: 3,
  highlightMaxDelta: true,
  highlightBarPoc: true,
  buyColor: '#10b981',
  sellColor: '#f43f5e',
  pocColor: '#f59e0b',
  imbalanceBuyColor: '#34d399',
  imbalanceSellColor: '#fb7185',
  backgroundColor: '#0b101b',
  clusterAlpha: 0.85,
  numberScale: 1.0,
  priceDecimalsOverride: null,
  volumeDivider: 1,
  volumeDecimals: 1,
  volumeAutoMode: true,
  volumeFilterMinOrderUsd: 0,
  volumeFilterMaxOrderUsd: null,
  volumeFilterSide: 'ALL',
  volumeFilterCondition: 'ALL',
  bigTradeMinUsd: 25000,
  showBigTrades: true,
  showCumulativeDeltaPane: true,
  showVolumeByTime: true,
  showAutoProfile: true,
  showLocalProfile: false,
  showHistoricalPoc: true,
  showD1Poc: true,
  showW1Poc: true,
  showImpulseFvg: true,
  showPriceDeltaDivergence: true,
  profileWidthPct: 18,
  localProfileCommonCandles: 24,
  showSessions: true,
  timeDisplayMode: 'UTC',
};

export const DEFAULT_DOM_CONFIG: DomConfig = {
  depthLevels: 20,
  minLevelUsd: 0,
  wallMultiplier: 2.5,
  customWallUsd: 100000,
  showHeatmap: true,
  autoCenterSpread: true,
};

export const DEFAULT_HOTKEYS: HotkeyBindings = {
  addLevelKey: ' ',
  deleteSelectedKey: 'Backspace',
  selectLastObjectKey: 'l',
  screenshotKey: 's',
};

export const DEFAULT_NOTIFICATION_SCHEDULE: NotificationScheduleConfig = {
  respectWorkingHours: false,
  startHour: 8,
  endHour: 22,
  activeDays: [0, 1, 2, 3, 4, 5, 6],
  soundEnabled: false,
  desktopNotifyEnabled: false,
};

export const DEFAULT_ALERT_RULES: OrderflowAlertRule[] = [
  {
    id: 'rule_big_trade',
    name: 'Large Market Print (Big Trade)',
    type: 'BIG_TRADE',
    enabled: true,
    thresholdValue: 50000,
    directionFilter: 'BOTH',
    allowedTimeframes: ['1m', '5m', '15m', '1h', '4h'],
    cooldownSec: 45,
  },
  {
    id: 'rule_impulse_fvg',
    name: 'Impulse Imbalance / FVG Zone',
    type: 'IMPULSE_LEVEL',
    enabled: true,
    thresholdValue: 1,
    directionFilter: 'BOTH',
    allowedTimeframes: ['5m', '15m', '1h'],
    cooldownSec: 90,
  },
  {
    id: 'rule_cvd_shift',
    name: 'Cumulative Delta Surge',
    type: 'CVD_THRESHOLD',
    enabled: true,
    thresholdValue: 250000,
    directionFilter: 'BOTH',
    allowedTimeframes: ['5m', '15m', '1h'],
    cooldownSec: 120,
  },
];

export const DELTARIVER_TRANSLATIONS: Record<
  DeltaRiverLanguage,
  {
    terminalTitle: string;
    shadowBadge: string;
    domTitle: string;
    tradingTitle: string;
    journalTitle: string;
    alertsTitle: string;
    calendarTitle: string;
    settingsTitle: string;
    auditTitle: string;
    goshaTitle: string;
    buyMarket: string;
    sellMarket: string;
    breakEven: string;
    trailingStop: string;
    closeAll: string;
    scrollNow: string;
    screenshot: string;
  }
> = {
  EN: {
    terminalTitle: 'DeltaRiver Native Order-Flow Terminal',
    shadowBadge: 'Shadow Mode Active · Zero Live Orders',
    domTitle: 'Depth of Market (DOM) & Heatmap',
    tradingTitle: 'Shadow Order Management',
    journalTitle: 'Screenshot Journal & Signal Composer',
    alertsTitle: 'Order-Flow Alerts & Schedule',
    calendarTitle: 'Economic Calendar & News',
    settingsTitle: 'Templates, Cluster & Backup Settings',
    auditTitle: 'v0.9.3.8 Complete Audit Matrix',
    goshaTitle: 'GOSHA Module (Subscription Required)',
    buyMarket: 'Shadow Buy Market',
    sellMarket: 'Shadow Sell Market',
    breakEven: 'Move SL to BE',
    trailingStop: 'Trailing Stop',
    closeAll: 'Close All Shadow',
    scrollNow: 'Scroll to Now',
    screenshot: 'Capture PNG',
  },
  RU: {
    terminalTitle: 'Терминал кластерного анализа DeltaRiver',
    shadowBadge: 'Режим Shadow · Без реальных ордеров',
    domTitle: 'Стакан цен (DOM) и тепловая карта',
    tradingTitle: 'Панель управления ордерами (Shadow)',
    journalTitle: 'Журнал скриншотов и сигналы',
    alertsTitle: 'Оповещения потока ордеров',
    calendarTitle: 'Экономический календарь и новости',
    settingsTitle: 'Шаблоны, настройки кластеров и резерв',
    auditTitle: 'Аудит функций v0.9.3.8',
    goshaTitle: 'Модуль GOSHA (требуется подписка)',
    buyMarket: 'Shadow Покупка',
    sellMarket: 'Shadow Продажа',
    breakEven: 'В безубыток',
    trailingStop: 'Трейлинг-стоп',
    closeAll: 'Закрыть все',
    scrollNow: 'К текущему бару',
    screenshot: 'Скриншот PNG',
  },
  BN: {
    terminalTitle: 'DeltaRiver অর্ডার-ফ্লো এবং ক্লাস্টার টার্মিনাল',
    shadowBadge: 'Shadow মোড চালু · লাইভ অর্ডার বন্ধ',
    domTitle: 'মার্কেট ডেপথ (DOM) ও হিটম্যাপ',
    tradingTitle: 'শ্যাডো ট্রেডিং প্যানেল',
    journalTitle: 'স্ক্রিনশট জার্নাল ও সিগন্যাল',
    alertsTitle: 'অর্ডার-ফ্লো অ্যালার্ট সেন্টার',
    calendarTitle: 'ইকোনমিক ক্যালেন্ডার ও নিউজ',
    settingsTitle: 'ক্লাস্টার, টেমপ্লেট ও ব্যাকআপ',
    auditTitle: 'v0.9.3.8 অডিট রিপোর্ট',
    goshaTitle: 'GOSHA মডিউল (সাবস্ক্রিপশন প্রয়োজন)',
    buyMarket: 'শ্যাডো বাই',
    sellMarket: 'শ্যাডো সেল',
    breakEven: 'ব্রেক-ইভেন SL',
    trailingStop: 'ট্রেইলিং স্টপ',
    closeAll: 'সব ক্লোজ করুন',
    scrollNow: 'সর্বশেষ ক্যান্ডেল',
    screenshot: 'স্ক্রিনশট PNG',
  },
};

// ============================================================================
// Pure Utility & Math Helpers
// ============================================================================

export function getTimeframeDurationMs(tf: string): number {
  const map: Record<string, number> = {
    '1m': 60_000,
    '3m': 180_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
    '2h': 7_200_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
    '1w': 604_800_000,
  };
  return map[String(tf || '15m').toLowerCase()] || 900_000;
}

export function inferTickSize(price: number, multiplier = 1): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  const raw = price * 0.00045;
  const pow10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / pow10;
  const step = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  const mult = Math.max(1, Math.min(25, Math.round(multiplier || 1)));
  return Number((step * pow10 * mult).toPrecision(5));
}

export function snapPriceToStep(price: number, step: number): number {
  if (!Number.isFinite(price) || step <= 0) return price;
  const snapped = Math.round(price / step) * step;
  const decimals = step < 1 ? Math.min(8, Math.ceil(-Math.log10(step)) + 1) : 2;
  return Number(snapped.toFixed(decimals));
}

export function formatClusterPrice(price: number, decimalsOverride: number | null = null): string {
  if (!Number.isFinite(price) || price <= 0) return '--';
  if (decimalsOverride !== null && decimalsOverride >= 0 && decimalsOverride <= 8) {
    return price.toFixed(decimalsOverride);
  }
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.05) return price.toFixed(5);
  return price.toFixed(6);
}

export function formatClusterVolume(
  valueUsd: number,
  config: Pick<ClusterConfig, 'volumeDivider' | 'volumeDecimals' | 'volumeAutoMode'>,
  signed = false
): string {
  if (!Number.isFinite(valueUsd)) return '0';
  const sign = signed && valueUsd > 0 ? '+' : valueUsd < 0 ? '-' : '';
  const abs = Math.abs(valueUsd);
  const decimals = Math.min(4, Math.max(0, Math.round(config.volumeDecimals)));

  if (config.volumeAutoMode) {
    if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(Math.max(1, decimals))}B`;
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(Math.max(1, decimals))}M`;
    if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(decimals)}K`;
    return `${sign}${abs.toFixed(0)}`;
  }

  const divider = Math.max(1, config.volumeDivider || 1);
  const scaled = abs / divider;
  const suffix =
    divider === 1_000_000
      ? 'M'
      : divider === 100_000
      ? 'x100K'
      : divider === 10_000
      ? 'x10K'
      : divider === 1_000
      ? 'K'
      : '';
  return `${sign}${scaled.toFixed(decimals)}${suffix}`;
}

export function formatAxisTimestamp(timeMs: number, mode: TimeDisplayMode): string {
  const offsetMs = mode === 'BST_GMT6' ? 6 * 3_600_000 : 0;
  const d = mode === 'LOCAL' ? new Date(timeMs) : new Date(timeMs + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (mode === 'LOCAL') {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function matchesVolumeCondition(
  quoteQty: number,
  isBuyerMaker: boolean,
  minOrderUsd: number,
  maxOrderUsd: number | null,
  side: VolumeFilterSide,
  op: FilterConditionOp
): boolean {
  if (side === 'BUY' && isBuyerMaker) return false;
  if (side === 'SELL' && !isBuyerMaker) return false;
  if (op === 'LTE' && maxOrderUsd !== null && maxOrderUsd > 0) {
    return quoteQty <= maxOrderUsd && quoteQty >= minOrderUsd;
  }
  if (op === 'GTE') {
    return quoteQty >= minOrderUsd && (maxOrderUsd === null || maxOrderUsd <= 0 || quoteQty <= maxOrderUsd);
  }
  return quoteQty >= minOrderUsd && (maxOrderUsd === null || maxOrderUsd <= 0 || quoteQty <= maxOrderUsd);
}

// ============================================================================
// Volume Profile Calculator (Auto, Local, Session, D1, W1)
// ============================================================================

export function computeVolumeProfile(
  candles: readonly ClusterCandle[],
  numBins = 36
): VolumeProfileResult | null {
  if (!candles.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;

  const binsCount = Math.max(8, Math.min(72, numBins));
  const step = Math.max(1e-9, (hi - lo) / binsCount);
  const buyBins = new Array<number>(binsCount).fill(0);
  const sellBins = new Array<number>(binsCount).fill(0);
  let totalVolUsd = 0;

  for (const c of candles) {
    if (c.cells.length > 0) {
      for (const cell of c.cells) {
        const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((cell.price - lo) / step)));
        buyBins[idx] += cell.askVolUsd;
        sellBins[idx] += cell.bidVolUsd;
        totalVolUsd += cell.totalVolUsd;
      }
    } else {
      const tp = (c.high + c.low + c.close) / 3;
      const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((tp - lo) / step)));
      buyBins[idx] += c.buyVolumeUsd;
      sellBins[idx] += c.sellVolumeUsd;
      totalVolUsd += c.totalVolumeUsd;
    }
  }

  if (totalVolUsd <= 0) return null;
  const totals = buyBins.map((b, i) => b + sellBins[i]);
  let pocIdx = 0;
  for (let i = 1; i < binsCount; i++) {
    if (totals[i] > totals[pocIdx]) pocIdx = i;
  }

  // 70% Value Area expansion around POC
  let vaVol = totals[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  const targetVa = totalVolUsd * 0.7;
  while (vaVol < targetVa && (lowIdx > 0 || highIdx < binsCount - 1)) {
    const leftVol = lowIdx > 0 ? totals[lowIdx - 1] : -1;
    const rightVol = highIdx < binsCount - 1 ? totals[highIdx + 1] : -1;
    if (rightVol >= leftVol && highIdx < binsCount - 1) {
      highIdx += 1;
      vaVol += totals[highIdx];
    } else if (lowIdx > 0) {
      lowIdx -= 1;
      vaVol += totals[lowIdx];
    } else {
      break;
    }
  }

  const avgBin = totalVolUsd / binsCount;
  const hvnLevels: number[] = [];
  const lvnLevels: number[] = [];
  const bins: VolumeProfileBin[] = totals.map((tot, i) => {
    const price = lo + (i + 0.5) * step;
    const isPoc = i === pocIdx;
    const inValueArea = i >= lowIdx && i <= highIdx;
    let concentration: 'HVN' | 'NORMAL' | 'LVN' = 'NORMAL';
    if (tot >= avgBin * 1.55) {
      concentration = 'HVN';
      hvnLevels.push(price);
    } else if (i > 0 && i < binsCount - 1 && tot > 0 && tot <= avgBin * 0.5 && tot < totals[i - 1] && tot < totals[i + 1]) {
      concentration = 'LVN';
      lvnLevels.push(price);
    }
    return {
      price,
      buyVolUsd: buyBins[i],
      sellVolUsd: sellBins[i],
      totalVolUsd: tot,
      isPoc,
      inValueArea,
      concentration,
    };
  });

  return {
    bins,
    pocPrice: lo + (pocIdx + 0.5) * step,
    vahPrice: lo + (highIdx + 1) * step,
    valPrice: lo + lowIdx * step,
    totalVolUsd,
    hvnLevels,
    lvnLevels,
    startTime: candles[0].time,
    endTime: candles[candles.length - 1].time,
  };
}

// ============================================================================
// Core Footprint Cluster & Orderflow Bundle Builder
// ============================================================================

export function buildClusterChartBundle(params: {
  rawCandles: readonly OrderflowCandleWithTaker[];
  timeframe: string;
  trades?: readonly AggTradeTick[];
  d1Candles?: readonly OrderflowCandleInput[];
  w1Candles?: readonly OrderflowCandleInput[];
  config: ClusterConfig;
  visibleStartIdx?: number;
  visibleEndIdx?: number;
  localRangeStartIdx?: number | null;
  localRangeEndIdx?: number | null;
}): DeltaRiverChartBundle {
  const {
    rawCandles,
    timeframe,
    trades = [],
    d1Candles = [],
    w1Candles = [],
    config,
    visibleStartIdx,
    visibleEndIdx,
    localRangeStartIdx,
    localRangeEndIdx,
  } = params;

  let droppedCandles = 0;
  const cleanCandles: OrderflowCandleWithTaker[] = [];
  for (const c of rawCandles) {
    if (
      !c ||
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.close <= 0 ||
      c.high < c.low
    ) {
      droppedCandles += 1;
      continue;
    }
    cleanCandles.push(c);
  }
  cleanCandles.sort((a, b) => a.time - b.time);

  const lastClose = cleanCandles.length ? cleanCandles[cleanCandles.length - 1].close : 1;
  const tickSize = inferTickSize(lastClose, config.clusterMultiplier);
  const tfMs = getTimeframeDurationMs(timeframe);

  // Bucket real aggTrades by candle timestamp and collect Big Trades
  const tradeBuckets = new Map<number, AggTradeTick[]>();
  const bigTrades: BigTradeBubble[] = [];

  for (const t of trades) {
    if (!Number.isFinite(t.price) || t.price <= 0 || !Number.isFinite(t.quoteQty) || t.quoteQty <= 0) {
      continue;
    }
    if (
      !matchesVolumeCondition(
        t.quoteQty,
        t.isBuyerMaker,
        config.volumeFilterMinOrderUsd,
        config.volumeFilterMaxOrderUsd,
        config.volumeFilterSide,
        config.volumeFilterCondition
      )
    ) {
      continue;
    }
    const bucketTs = Math.floor(t.time / tfMs) * tfMs;
    const arr = tradeBuckets.get(bucketTs);
    if (arr) arr.push(t);
    else tradeBuckets.set(bucketTs, [t]);

    if (config.showBigTrades && t.quoteQty >= config.bigTradeMinUsd) {
      bigTrades.push({
        id: t.id,
        time: t.time,
        price: t.price,
        quoteQty: t.quoteQty,
        side: t.isBuyerMaker ? 'SELL' : 'BUY',
      });
    }
  }

  const imbalanceFactor = Math.max(1.2, (config.imbalanceRatioPct || 300) / 100);
  const stackedThreshold = Math.max(2, config.stackedMinCount || 3);

  let runningCvd = 0;
  let liveAggTradeBars = 0;
  const clusterCandles: ClusterCandle[] = cleanCandles.map((c) => {
    const bucketTs = Math.floor(c.time / tfMs) * tfMs;
    const barTrades = tradeBuckets.get(bucketTs);
    const cellMap = new Map<number, { askVolUsd: number; bidVolUsd: number }>();

    let buyVolumeUsd = 0;
    let sellVolumeUsd = 0;
    let fromLiveAggTrades = false;

    if (barTrades && barTrades.length >= 3) {
      fromLiveAggTrades = true;
      liveAggTradeBars += 1;
      for (const t of barTrades) {
        const px = snapPriceToStep(t.price, tickSize);
        const slot = cellMap.get(px) || { askVolUsd: 0, bidVolUsd: 0 };
        if (t.isBuyerMaker) {
          slot.bidVolUsd += t.quoteQty;
          sellVolumeUsd += t.quoteQty;
        } else {
          slot.askVolUsd += t.quoteQty;
          buyVolumeUsd += t.quoteQty;
        }
        cellMap.set(px, slot);
      }
    } else {
      // Deterministic bar distribution using real Binance takerBuyVolume when available, else OHLCV close location
      const totalQuote = Math.max(0, c.volume * c.close);
      let buyFrac = 0.5;
      if (typeof c.takerBuyVolume === 'number' && Number.isFinite(c.takerBuyVolume) && c.volume > 0) {
        buyFrac = Math.min(0.95, Math.max(0.05, c.takerBuyVolume / c.volume));
      } else {
        const rng = Math.max(1e-9, c.high - c.low);
        buyFrac = Math.min(0.88, Math.max(0.12, (c.close - c.low) / rng));
      }
      buyVolumeUsd = totalQuote * buyFrac;
      sellVolumeUsd = totalQuote * (1 - buyFrac);

      const lowSnap = snapPriceToStep(c.low, tickSize);
      const highSnap = snapPriceToStep(c.high, tickSize);
      const rawSteps = Math.max(1, Math.round((highSnap - lowSnap) / tickSize) + 1);
      const steps = Math.min(18, rawSteps);
      const stepStride = steps > 1 ? (highSnap - lowSnap) / (steps - 1) : 0;

      // Triangular weighting centered on (open+close)/2 for realistic OHLC cell allocation
      const mid = (c.open + c.close) / 2;
      const weights: number[] = [];
      let wSum = 0;
      const prices: number[] = [];
      for (let s = 0; s < steps; s++) {
        const px = snapPriceToStep(lowSnap + s * stepStride, tickSize);
        prices.push(px);
        const dist = Math.abs(px - mid) / Math.max(tickSize, c.high - c.low);
        const w = Math.max(0.25, 1.3 - dist);
        weights.push(w);
        wSum += w;
      }

      for (let s = 0; s < prices.length; s++) {
        const share = wSum > 0 ? weights[s] / wSum : 1 / prices.length;
        const px = prices[s];
        const prev = cellMap.get(px) || { askVolUsd: 0, bidVolUsd: 0 };
        const cellAsk = buyVolumeUsd * share;
        const cellBid = sellVolumeUsd * share;
        prev.askVolUsd += cellAsk;
        prev.bidVolUsd += cellBid;
        cellMap.set(px, prev);
      }
    }

    const netDeltaUsd = buyVolumeUsd - sellVolumeUsd;
    runningCvd += netDeltaUsd;

    const sortedPrices = Array.from(cellMap.keys()).sort((a, b) => a - b);
    let barPocPrice = c.close;
    let barPocVol = -1;
    let maxPosDelta = -Infinity;
    let maxNegDelta = Infinity;
    let maxPosPrice = c.close;
    let maxNegPrice = c.close;
    let maxAbsCellDelta = 0;

    const cells: ClusterCell[] = sortedPrices.map((price) => {
      const slot = cellMap.get(price)!;
      const totalVolUsd = slot.askVolUsd + slot.bidVolUsd;
      const cellDelta = slot.askVolUsd - slot.bidVolUsd;
      if (totalVolUsd > barPocVol) {
        barPocVol = totalVolUsd;
        barPocPrice = price;
      }
      if (cellDelta > maxPosDelta) {
        maxPosDelta = cellDelta;
        maxPosPrice = price;
      }
      if (cellDelta < maxNegDelta) {
        maxNegDelta = cellDelta;
        maxNegPrice = price;
      }
      if (Math.abs(cellDelta) > maxAbsCellDelta) {
        maxAbsCellDelta = Math.abs(cellDelta);
      }
      return {
        price,
        bidVolUsd: slot.bidVolUsd,
        askVolUsd: slot.askVolUsd,
        totalVolUsd,
        netDeltaUsd: cellDelta,
        balancePct: totalVolUsd > 0 ? (slot.askVolUsd / totalVolUsd) * 100 : 50,
        isBarPoc: false,
        isMaxPosDelta: false,
        isMaxNegDelta: false,
        imbalance: 'NONE',
        imbalanceRatio: 1,
        passesVolumeFilter:
          totalVolUsd >= config.volumeFilterMinOrderUsd &&
          (config.volumeFilterMaxOrderUsd === null || config.volumeFilterMaxOrderUsd <= 0 || totalVolUsd <= config.volumeFilterMaxOrderUsd),
      };
    });

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell.price === barPocPrice) cell.isBarPoc = true;
      if (maxPosDelta > 0 && cell.price === maxPosPrice) cell.isMaxPosDelta = true;
      if (maxNegDelta < 0 && cell.price === maxNegPrice) cell.isMaxNegDelta = true;

      const lowerBid = i > 0 ? cells[i - 1].bidVolUsd : cell.bidVolUsd;
      const upperAsk = i < cells.length - 1 ? cells[i + 1].askVolUsd : cell.askVolUsd;
      const buyRatio = cell.askVolUsd / Math.max(1, lowerBid);
      const sellRatio = cell.bidVolUsd / Math.max(1, upperAsk);

      if (
        config.showImbalances &&
        buyRatio >= imbalanceFactor &&
        cell.askVolUsd >= config.imbalanceMinCellUsd &&
        cell.askVolUsd > cell.bidVolUsd * 1.4
      ) {
        cell.imbalance = 'BUY';
        cell.imbalanceRatio = Number(Math.min(99, buyRatio).toFixed(2));
      } else if (
        config.showImbalances &&
        sellRatio >= imbalanceFactor &&
        cell.bidVolUsd >= config.imbalanceMinCellUsd &&
        cell.bidVolUsd > cell.askVolUsd * 1.4
      ) {
        cell.imbalance = 'SELL';
        cell.imbalanceRatio = Number(Math.min(99, sellRatio).toFixed(2));
      }
    }

    // Stacked imbalance detection (>= stackedThreshold contiguous levels)
    const stackedBuyPrices: number[] = [];
    const stackedSellPrices: number[] = [];
    let buyRun: number[] = [];
    let sellRun: number[] = [];
    for (const cell of cells) {
      if (cell.imbalance === 'BUY') {
        buyRun.push(cell.price);
        if (sellRun.length >= stackedThreshold) stackedSellPrices.push(...sellRun);
        sellRun = [];
      } else if (cell.imbalance === 'SELL') {
        sellRun.push(cell.price);
        if (buyRun.length >= stackedThreshold) stackedBuyPrices.push(...buyRun);
        buyRun = [];
      } else {
        if (buyRun.length >= stackedThreshold) stackedBuyPrices.push(...buyRun);
        if (sellRun.length >= stackedThreshold) stackedSellPrices.push(...sellRun);
        buyRun = [];
        sellRun = [];
      }
    }
    if (buyRun.length >= stackedThreshold) stackedBuyPrices.push(...buyRun);
    if (sellRun.length >= stackedThreshold) stackedSellPrices.push(...sellRun);

    return {
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      totalVolumeUsd: buyVolumeUsd + sellVolumeUsd,
      buyVolumeUsd,
      sellVolumeUsd,
      netDeltaUsd,
      cvdUsd: runningCvd,
      barPocPrice,
      maxCellDeltaUsd: maxAbsCellDelta,
      fromLiveAggTrades,
      cells,
      stackedBuyPrices,
      stackedSellPrices,
    };
  });

  // Impulse Levels / Imbalance FVGs (pure 3-bar price gap + orderflow volume displacement)
  const impulseZones: ImpulseFvgZone[] = [];
  if (config.showImpulseFvg && clusterCandles.length >= 3) {
    const startIdx = Math.max(2, clusterCandles.length - 60);
    for (let i = startIdx; i < clusterCandles.length; i++) {
      const c0 = clusterCandles[i - 2];
      const c1 = clusterCandles[i - 1];
      const c2 = clusterCandles[i];
      if (c2.low > c0.high && c1.netDeltaUsd >= 0) {
        impulseZones.push({
          id: `fvg_bull_${c1.time}`,
          direction: 'BULLISH',
          startTime: c1.time,
          lowPrice: c0.high,
          highPrice: c2.low,
          midPrice: (c0.high + c2.low) / 2,
          volumeUsd: c1.totalVolumeUsd,
        });
      } else if (c2.high < c0.low && c1.netDeltaUsd <= 0) {
        impulseZones.push({
          id: `fvg_bear_${c1.time}`,
          direction: 'BEARISH',
          startTime: c1.time,
          lowPrice: c2.high,
          highPrice: c0.low,
          midPrice: (c2.high + c0.low) / 2,
          volumeUsd: c1.totalVolumeUsd,
        });
      }
    }
  }

  // Visible Auto Profile
  const vStart = Math.max(0, visibleStartIdx ?? Math.max(0, clusterCandles.length - 60));
  const vEnd = Math.min(clusterCandles.length, visibleEndIdx ?? clusterCandles.length);
  const autoProfile =
    config.showAutoProfile && vEnd > vStart
      ? computeVolumeProfile(clusterCandles.slice(vStart, vEnd), 36)
      : null;

  // Local Profile (manual selected range or commonCandleCount fallback)
  let localProfile: VolumeProfileResult | null = null;
  if (config.showLocalProfile && clusterCandles.length > 0) {
    const hasManual =
      typeof localRangeStartIdx === 'number' &&
      typeof localRangeEndIdx === 'number' &&
      localRangeEndIdx > localRangeStartIdx;
    const lStart = hasManual
      ? Math.max(0, localRangeStartIdx)
      : Math.max(0, clusterCandles.length - Math.max(4, config.localProfileCommonCandles || 24));
    const lEnd = hasManual
      ? Math.min(clusterCandles.length, localRangeEndIdx + 1)
      : clusterCandles.length;
    localProfile = computeVolumeProfile(clusterCandles.slice(lStart, lEnd), 28);
  }

  // Historical POC Levels (prior UTC sessions + D1 + W1)
  const historicalPocs: HistoricalPocLevel[] = [];
  if (config.showHistoricalPoc && clusterCandles.length > 0) {
    const byUtcDay = new Map<string, ClusterCandle[]>();
    for (const c of clusterCandles) {
      const day = new Date(c.time).toISOString().slice(0, 10);
      const bucket = byUtcDay.get(day);
      if (bucket) bucket.push(c);
      else byUtcDay.set(day, [c]);
    }
    const dayKeys = Array.from(byUtcDay.keys()).sort();
    for (const dk of dayKeys.slice(-4, -1)) {
      const prof = computeVolumeProfile(byUtcDay.get(dk)!, 24);
      if (prof) {
        historicalPocs.push({
          period: 'SESSION',
          label: `POC ${dk.slice(5)}`,
          price: prof.pocPrice,
          startTime: prof.startTime,
          volumeUsd: prof.totalVolUsd,
        });
      }
    }
  }

  if (config.showD1Poc && d1Candles.length >= 2) {
    const prevD1 = d1Candles[d1Candles.length - 2];
    const tp = (prevD1.high + prevD1.low + prevD1.close) / 3;
    historicalPocs.push({
      period: 'D1',
      label: 'Prev D1 POC',
      price: snapPriceToStep(tp, tickSize),
      startTime: prevD1.time,
      volumeUsd: prevD1.volume * tp,
    });
  }

  if (config.showW1Poc && w1Candles.length >= 2) {
    const prevW1 = w1Candles[w1Candles.length - 2];
    const tp = (prevW1.high + prevW1.low + prevW1.close) / 3;
    historicalPocs.push({
      period: 'W1',
      label: 'Prev W1 POC',
      price: snapPriceToStep(tp, tickSize),
      startTime: prevW1.time,
      volumeUsd: prevW1.volume * tp,
    });
  }

  // Order-Flow Volume & Price Divergence (strictly price vs CVD — zero technical indicators)
  let divergenceEvent: DeltaRiverChartBundle['divergenceEvent'] = {
    type: 'NONE',
    detail: 'Aligned order-flow',
    time: 0,
    price: lastClose,
  };
  if (config.showPriceDeltaDivergence && clusterCandles.length >= 16) {
    const recent = clusterCandles.slice(-8);
    const prior = clusterCandles.slice(-16, -8);
    const rHigh = Math.max(...recent.map((c) => c.high));
    const pHigh = Math.max(...prior.map((c) => c.high));
    const rLow = Math.min(...recent.map((c) => c.low));
    const pLow = Math.min(...prior.map((c) => c.low));
    const rCvdEnd = recent[recent.length - 1].cvdUsd;
    const pCvdEnd = prior[prior.length - 1].cvdUsd;
    const lastBar = recent[recent.length - 1];

    if (rHigh > pHigh && rCvdEnd < pCvdEnd) {
      divergenceEvent = {
        type: 'BEARISH_DIV',
        detail: `Bearish Price/CVD Divergence (Higher High without CVD confirmation)`,
        time: lastBar.time,
        price: lastBar.high,
      };
    } else if (rLow < pLow && rCvdEnd > pCvdEnd) {
      divergenceEvent = {
        type: 'BULLISH_DIV',
        detail: `Bullish Price/CVD Divergence (Lower Low while CVD rising)`,
        time: lastBar.time,
        price: lastBar.low,
      };
    }
  }

  return {
    tickSize,
    candles: clusterCandles,
    bigTrades,
    impulseZones: impulseZones.slice(-8),
    autoProfile,
    localProfile,
    historicalPocs,
    divergenceEvent,
    dataIntegrity: {
      validCandles: cleanCandles.length,
      droppedCandles,
      liveAggTradeBars,
      hasRealTicks: trades.length > 0,
    },
  };
}

// ============================================================================
// DOM Analysis Helpers
// ============================================================================

export function analyzeDomOrderBook(
  rawBids: readonly [number, number][],
  rawAsks: readonly [number, number][],
  domConfig: DomConfig
): DomAnalysisResult {
  const depthCap = Math.max(5, Math.min(25, Math.round(domConfig.depthLevels || 20)));
  const bidsSlice = rawBids.filter(([p, q]) => p > 0 && q > 0).slice(0, depthCap);
  const asksSlice = rawAsks.filter(([p, q]) => p > 0 && q > 0).slice(0, depthCap);

  const bidUsdList = bidsSlice.map(([p, q]) => p * q);
  const askUsdList = asksSlice.map(([p, q]) => p * q);
  const totalBidUsd = bidUsdList.reduce((a, b) => a + b, 0);
  const totalAskUsd = askUsdList.reduce((a, b) => a + b, 0);
  const totalCount = bidsSlice.length + asksSlice.length;

  const avgBidUsd = bidsSlice.length ? totalBidUsd / bidsSlice.length : 0;
  const avgAskUsd = asksSlice.length ? totalAskUsd / asksSlice.length : 0;
  const avgTotalUsd = totalCount ? (totalBidUsd + totalAskUsd) / totalCount : 0;

  const wallThreshold = Math.max(
    domConfig.customWallUsd || 0,
    avgTotalUsd * Math.max(1.2, domConfig.wallMultiplier || 2.5)
  );
  const maxSingle = Math.max(1, ...bidUsdList, ...askUsdList);

  let cumBid = 0;
  const bids: DomAnalyzedLevel[] = bidsSlice.map(([price, qty]) => {
    const usdValue = price * qty;
    cumBid += usdValue;
    return {
      side: 'BID',
      price,
      qty,
      usdValue,
      cumulativeUsd: cumBid,
      pctOfMax: Math.min(100, (usdValue / maxSingle) * 100),
      isWall: usdValue >= wallThreshold && wallThreshold > 0,
      passesFilter: usdValue >= (domConfig.minLevelUsd || 0),
    };
  });

  let cumAsk = 0;
  const asks: DomAnalyzedLevel[] = asksSlice.map(([price, qty]) => {
    const usdValue = price * qty;
    cumAsk += usdValue;
    return {
      side: 'ASK',
      price,
      qty,
      usdValue,
      cumulativeUsd: cumAsk,
      pctOfMax: Math.min(100, (usdValue / maxSingle) * 100),
      isWall: usdValue >= wallThreshold && wallThreshold > 0,
      passesFilter: usdValue >= (domConfig.minLevelUsd || 0),
    };
  });

  const bestBid = bids[0]?.price || 0;
  const bestAsk = asks[0]?.price || 0;
  const spread = bestBid > 0 && bestAsk > bestBid ? bestAsk - bestBid : 0;
  const spreadPct = bestBid > 0 ? (spread / bestBid) * 100 : 0;
  const totalDepth = totalBidUsd + totalAskUsd;
  const obiPct = totalDepth > 0 ? ((totalBidUsd - totalAskUsd) / totalDepth) * 100 : 0;

  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spread,
    spreadPct,
    totalBidUsd,
    totalAskUsd,
    avgBidUsd,
    avgAskUsd,
    avgTotalUsd,
    obiPct,
    bidWalls: bids.filter((b) => b.isWall),
    askWalls: asks.filter((a) => a.isWall),
  };
}

// ============================================================================
// Shadow Mode Order Math (Zero Live Exchange Calls)
// ============================================================================

export function calculateRiskBasedLot(params: {
  balanceUsd: number;
  riskPct: number;
  entryPrice: number;
  stopLossPrice: number;
}): number {
  const { balanceUsd, riskPct, entryPrice, stopLossPrice } = params;
  if (balanceUsd <= 0 || riskPct <= 0 || entryPrice <= 0) return 0;
  const riskUsd = balanceUsd * (Math.min(25, riskPct) / 100);
  const priceDiff = Math.abs(entryPrice - stopLossPrice);
  if (priceDiff <= 1e-9) return 0;
  const qty = riskUsd / priceDiff;
  return Number(Math.max(0, qty).toFixed(5));
}

export function resolveNearbyLevelSl(params: {
  side: ShadowOrderSide;
  entryPrice: number;
  tickSize: number;
  candidateLevels: readonly number[];
  fallbackTicks?: number;
}): number {
  const { side, entryPrice, tickSize, candidateLevels, fallbackTicks = 15 } = params;
  const pad = Math.max(tickSize, entryPrice * 0.0012);
  if (side === 'BUY') {
    const below = candidateLevels.filter((lvl) => lvl > 0 && lvl < entryPrice - tickSize).sort((a, b) => b - a);
    if (below.length > 0) return snapPriceToStep(below[0] - tickSize, tickSize);
    return snapPriceToStep(Math.max(1e-8, entryPrice - Math.max(pad, tickSize * fallbackTicks)), tickSize);
  }
  const above = candidateLevels.filter((lvl) => lvl > entryPrice + tickSize).sort((a, b) => a - b);
  if (above.length > 0) return snapPriceToStep(above[0] + tickSize, tickSize);
  return snapPriceToStep(entryPrice + Math.max(pad, tickSize * fallbackTicks), tickSize);
}

export function calculateRrTakeProfit(params: {
  side: ShadowOrderSide;
  entryPrice: number;
  stopLossPrice: number;
  rrRatio: number;
  tickSize: number;
}): number {
  const risk = Math.abs(params.entryPrice - params.stopLossPrice);
  if (risk <= 0 || params.rrRatio <= 0) return params.entryPrice;
  const target =
    params.side === 'BUY'
      ? params.entryPrice + risk * params.rrRatio
      : Math.max(1e-8, params.entryPrice - risk * params.rrRatio);
  return snapPriceToStep(target, params.tickSize);
}

export function calculateSafeTakeProfit(params: {
  side: ShadowOrderSide;
  entryPrice: number;
  rawTakeProfit: number;
  tickSize: number;
  opposingObstacles: readonly number[];
}): number {
  const { side, entryPrice, rawTakeProfit, tickSize, opposingObstacles } = params;
  if (side === 'BUY') {
    const blockers = opposingObstacles
      .filter((p) => p > entryPrice + tickSize * 2 && p < rawTakeProfit)
      .sort((a, b) => a - b);
    if (blockers.length > 0) {
      return snapPriceToStep(Math.max(entryPrice + tickSize, blockers[0] - tickSize * 2), tickSize);
    }
    return snapPriceToStep(rawTakeProfit, tickSize);
  }
  const blockers = opposingObstacles
    .filter((p) => p < entryPrice - tickSize * 2 && p > rawTakeProfit)
    .sort((a, b) => b - a);
  if (blockers.length > 0) {
    return snapPriceToStep(Math.min(entryPrice - tickSize, blockers[0] + tickSize * 2), tickSize);
  }
  return snapPriceToStep(rawTakeProfit, tickSize);
}

export function evaluateShadowOrderPnl(order: ShadowOrder, markPrice: number): {
  unrealizedPnlUsd: number;
  roePct: number;
} {
  if (order.status === 'CLOSED' && order.closePrice !== null) {
    const diff = order.side === 'BUY' ? order.closePrice - order.entryPrice : order.entryPrice - order.closePrice;
    const totalPnl = order.realizedPnlUsd + diff * order.qty;
    const margin = (order.entryPrice * order.initialQty) / Math.max(1, order.leverage);
    return {
      unrealizedPnlUsd: Number(totalPnl.toFixed(2)),
      roePct: margin > 0 ? Number(((totalPnl / margin) * 100).toFixed(2)) : 0,
    };
  }
  if (!Number.isFinite(markPrice) || markPrice <= 0) {
    return { unrealizedPnlUsd: 0, roePct: 0 };
  }
  const diff = order.side === 'BUY' ? markPrice - order.entryPrice : order.entryPrice - markPrice;
  const openPnl = diff * order.qty;
  const margin = (order.entryPrice * order.qty) / Math.max(1, order.leverage);
  return {
    unrealizedPnlUsd: Number(openPnl.toFixed(2)),
    roePct: margin > 0 ? Number(((openPnl / margin) * 100).toFixed(2)) : 0,
  };
}

export function applyShadowTrailingAndSlTp(
  order: ShadowOrder,
  livePrice: number,
  tickSize: number
): ShadowOrder {
  if (order.status !== 'OPEN' || !Number.isFinite(livePrice) || livePrice <= 0) return order;

  let updated = { ...order };
  if (updated.side === 'BUY') {
    updated.bestFavorablePrice = Math.max(updated.bestFavorablePrice, livePrice);
    if (updated.trailingStopDistance && updated.trailingStopDistance > 0) {
      const candidateSl = snapPriceToStep(updated.bestFavorablePrice - updated.trailingStopDistance, tickSize);
      if (updated.stopLoss === null || candidateSl > updated.stopLoss) {
        updated.stopLoss = candidateSl;
      }
    }
    if (updated.takeProfit !== null && livePrice >= updated.takeProfit) {
      const diff = updated.takeProfit - updated.entryPrice;
      updated.realizedPnlUsd = Number((updated.realizedPnlUsd + diff * updated.qty).toFixed(2));
      updated.status = 'CLOSED';
      updated.closePrice = updated.takeProfit;
      updated.closedAt = Date.now();
      updated.closeReason = 'SHADOW_TP_HIT';
    } else if (updated.stopLoss !== null && livePrice <= updated.stopLoss) {
      const diff = updated.stopLoss - updated.entryPrice;
      updated.realizedPnlUsd = Number((updated.realizedPnlUsd + diff * updated.qty).toFixed(2));
      updated.status = 'CLOSED';
      updated.closePrice = updated.stopLoss;
      updated.closedAt = Date.now();
      updated.closeReason = updated.breakEvenMoved ? 'SHADOW_BE_HIT' : 'SHADOW_SL_HIT';
    }
  } else {
    updated.bestFavorablePrice = Math.min(updated.bestFavorablePrice, livePrice);
    if (updated.trailingStopDistance && updated.trailingStopDistance > 0) {
      const candidateSl = snapPriceToStep(updated.bestFavorablePrice + updated.trailingStopDistance, tickSize);
      if (updated.stopLoss === null || candidateSl < updated.stopLoss) {
        updated.stopLoss = candidateSl;
      }
    }
    if (updated.takeProfit !== null && livePrice <= updated.takeProfit) {
      const diff = updated.entryPrice - updated.takeProfit;
      updated.realizedPnlUsd = Number((updated.realizedPnlUsd + diff * updated.qty).toFixed(2));
      updated.status = 'CLOSED';
      updated.closePrice = updated.takeProfit;
      updated.closedAt = Date.now();
      updated.closeReason = 'SHADOW_TP_HIT';
    } else if (updated.stopLoss !== null && livePrice >= updated.stopLoss) {
      const diff = updated.entryPrice - updated.stopLoss;
      updated.realizedPnlUsd = Number((updated.realizedPnlUsd + diff * updated.qty).toFixed(2));
      updated.status = 'CLOSED';
      updated.closePrice = updated.stopLoss;
      updated.closedAt = Date.now();
      updated.closeReason = updated.breakEvenMoved ? 'SHADOW_BE_HIT' : 'SHADOW_SL_HIT';
    }
  }
  return updated;
}

export function partialCloseShadowOrder(
  order: ShadowOrder,
  closeFraction: number, // 0.25, 0.5, 0.75, 1.0
  markPrice: number
): { updatedOrder: ShadowOrder; realizedDeltaUsd: number } {
  if (order.status !== 'OPEN' || order.qty <= 0 || markPrice <= 0) {
    return { updatedOrder: order, realizedDeltaUsd: 0 };
  }
  const frac = Math.min(1, Math.max(0.05, closeFraction));
  const closeQty = frac >= 0.999 ? order.qty : Number((order.qty * frac).toFixed(5));
  const diff = order.side === 'BUY' ? markPrice - order.entryPrice : order.entryPrice - markPrice;
  const realizedDeltaUsd = Number((diff * closeQty).toFixed(2));
  const remainingQty = Number(Math.max(0, order.qty - closeQty).toFixed(5));

  if (remainingQty <= 1e-6) {
    return {
      realizedDeltaUsd,
      updatedOrder: {
        ...order,
        qty: 0,
        realizedPnlUsd: Number((order.realizedPnlUsd + realizedDeltaUsd).toFixed(2)),
        status: 'CLOSED',
        closePrice: markPrice,
        closedAt: Date.now(),
        closeReason: 'SHADOW_MANUAL_CLOSE',
      },
    };
  }
  return {
    realizedDeltaUsd,
    updatedOrder: {
      ...order,
      qty: remainingQty,
      realizedPnlUsd: Number((order.realizedPnlUsd + realizedDeltaUsd).toFixed(2)),
    },
  };
}

// ============================================================================
// Notification Schedule & Alert Evaluator
// ============================================================================

export function isWithinNotificationSchedule(
  schedule: NotificationScheduleConfig,
  date: Date = new Date()
): boolean {
  if (!schedule.respectWorkingHours) return true;
  const day = date.getDay();
  if (!schedule.activeDays.includes(day)) return false;
  const hour = date.getHours();
  if (schedule.startHour <= schedule.endHour) {
    return hour >= schedule.startHour && hour <= schedule.endHour;
  }
  // Overnight wrap e.g. 20..6
  return hour >= schedule.startHour || hour <= schedule.endHour;
}

export function evaluateOrderflowAlertRules(params: {
  symbol: string;
  timeframe: string;
  bundle: DeltaRiverChartBundle;
  rules: readonly OrderflowAlertRule[];
  schedule: NotificationScheduleConfig;
  lastTriggeredAtMap: Record<string, number>;
  nowMs?: number;
}): OrderflowNotificationItem[] {
  const { symbol, timeframe, bundle, rules, schedule, lastTriggeredAtMap, nowMs = Date.now() } = params;
  if (!isWithinNotificationSchedule(schedule, new Date(nowMs))) return [];
  if (!bundle.candles.length) return [];

  const lastCandle = bundle.candles[bundle.candles.length - 1];
  const avgVol =
    bundle.candles.slice(-20).reduce((s, c) => s + c.totalVolumeUsd, 0) /
    Math.max(1, Math.min(20, bundle.candles.length));

  const out: OrderflowNotificationItem[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.allowedTimeframes.length > 0 && !rule.allowedTimeframes.includes(timeframe)) continue;
    const ruleKey = `${rule.id}_${symbol}_${timeframe}`;
    const prevAt = lastTriggeredAtMap[ruleKey] || 0;
    if (nowMs - prevAt < rule.cooldownSec * 1000) continue;

    if (rule.type === 'BIG_TRADE') {
      const match = bundle.bigTrades
        .slice()
        .reverse()
        .find(
          (bt) =>
            bt.quoteQty >= rule.thresholdValue &&
            (rule.directionFilter === 'BOTH' || rule.directionFilter === bt.side)
        );
      if (match) {
        out.push({
          id: `notif_${ruleKey}_${nowMs}`,
          ruleId: rule.id,
          type: rule.type,
          symbol,
          timeframe,
          side: match.side,
          price: match.price,
          title: `Big Trade ${match.side} on ${symbol}`,
          detail: `$${Math.round(match.quoteQty).toLocaleString()} print @ ${formatClusterPrice(match.price)} (${timeframe})`,
          createdAt: nowMs,
          read: false,
        });
      }
    } else if (rule.type === 'VOLUME_SPIKE') {
      const side: 'BUY' | 'SELL' = lastCandle.netDeltaUsd >= 0 ? 'BUY' : 'SELL';
      if (
        (rule.directionFilter === 'BOTH' || rule.directionFilter === side) &&
        lastCandle.totalVolumeUsd >= Math.max(rule.thresholdValue, avgVol * 1.8)
      ) {
        out.push({
          id: `notif_${ruleKey}_${nowMs}`,
          ruleId: rule.id,
          type: rule.type,
          symbol,
          timeframe,
          side,
          price: lastCandle.close,
          title: `Volume Spike (${side}) on ${symbol}`,
          detail: `Bar vol $${Math.round(lastCandle.totalVolumeUsd).toLocaleString()} @ ${formatClusterPrice(lastCandle.close)} (${timeframe})`,
          createdAt: nowMs,
          read: false,
        });
      }
    } else if (rule.type === 'IMPULSE_LEVEL') {
      const latestImpulse = bundle.impulseZones[bundle.impulseZones.length - 1];
      if (latestImpulse && nowMs - latestImpulse.startTime <= getTimeframeDurationMs(timeframe) * 3) {
        const side: 'BUY' | 'SELL' = latestImpulse.direction === 'BULLISH' ? 'BUY' : 'SELL';
        if (rule.directionFilter === 'BOTH' || rule.directionFilter === side) {
          out.push({
            id: `notif_${ruleKey}_${nowMs}`,
            ruleId: rule.id,
            type: rule.type,
            symbol,
            timeframe,
            side,
            price: latestImpulse.midPrice,
            title: `Impulse FVG (${side}) on ${symbol}`,
            detail: `Zone ${formatClusterPrice(latestImpulse.lowPrice)}–${formatClusterPrice(latestImpulse.highPrice)} (${timeframe})`,
            createdAt: nowMs,
            read: false,
          });
        }
      }
    } else if (rule.type === 'CVD_THRESHOLD') {
      const side: 'BUY' | 'SELL' = lastCandle.netDeltaUsd >= 0 ? 'BUY' : 'SELL';
      if (
        (rule.directionFilter === 'BOTH' || rule.directionFilter === side) &&
        Math.abs(lastCandle.netDeltaUsd) >= rule.thresholdValue
      ) {
        out.push({
          id: `notif_${ruleKey}_${nowMs}`,
          ruleId: rule.id,
          type: rule.type,
          symbol,
          timeframe,
          side,
          price: lastCandle.close,
          title: `Delta Surge (${side}) on ${symbol}`,
          detail: `Bar Delta ${lastCandle.netDeltaUsd >= 0 ? '+' : '-'}$${Math.round(Math.abs(lastCandle.netDeltaUsd)).toLocaleString()} @ ${formatClusterPrice(lastCandle.close)}`,
          createdAt: nowMs,
          read: false,
        });
      }
    }
  }

  return out;
}

// ============================================================================
// Template Serialization & Safe URL Validation
// ============================================================================

export function sanitizeAuthorLink(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^t\.me\//i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

export function serializeWorkspaceTemplate(tpl: DeltaRiverWorkspaceTemplate): string {
  const cleanLinks = tpl.author.authorLinks
    .map(sanitizeAuthorLink)
    .filter((u): u is string => u !== null);
  return JSON.stringify(
    {
      ...tpl,
      author: {
        ...tpl.author,
        authorLinks: cleanLinks,
      },
    },
    null,
    2
  );
}

export function parseWorkspaceTemplate(jsonText: string): DeltaRiverWorkspaceTemplate | null {
  try {
    const parsed = JSON.parse(jsonText) as Partial<DeltaRiverWorkspaceTemplate>;
    if (!parsed || typeof parsed !== 'object' || !parsed.clusterConfig) return null;
    return {
      schemaVersion: '1.0.0',
      id: String(parsed.id || `tpl_${Date.now()}`),
      name: String(parsed.name || 'Imported Template').slice(0, 60),
      exportedAt: Number(parsed.exportedAt) || Date.now(),
      author: {
        authorName: String(parsed.author?.authorName || 'Community Trader').slice(0, 60),
        authorBio: String(parsed.author?.authorBio || '').slice(0, 240),
        authorLinks: Array.isArray(parsed.author?.authorLinks)
          ? parsed.author.authorLinks.map(sanitizeAuthorLink).filter((u): u is string => u !== null)
          : [],
      },
      language: parsed.language === 'RU' || parsed.language === 'BN' ? parsed.language : 'EN',
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, ...parsed.clusterConfig },
      domConfig: { ...DEFAULT_DOM_CONFIG, ...(parsed.domConfig || {}) },
      hotkeys: { ...DEFAULT_HOTKEYS, ...(parsed.hotkeys || {}) },
      tickerOverrides: parsed.tickerOverrides && typeof parsed.tickerOverrides === 'object' ? parsed.tickerOverrides : {},
    };
  } catch {
    return null;
  }
}
