/**
 * Single Source of Truth for Fee-Adjusted Futures Trade Math, Leverage Bounds,
 * Strict Win Rate, TradFi Ticker Filtering, and Editable User Trade Settings.
 *
 * Core Rules:
 * - Default round-trip fee rate: 0.001 (0.10% total: Entry + Exit)
 * - Max leverage cap: 5x (~1.10% price breathing room before -6.0% Net SL)
 * - Take Profit auto-close: Net ROI >= +12.0% -> WIN_10 / NET_TP_10
 * - Stop Loss auto-close:   Net ROI <= -6.0%  -> LOSS_5 / NET_SL_5
 * - Legacy BE_SL_HIT rows remain readable & excluded from Win Rate denominator.
 */

export const ROUND_TRIP_FEE_RATE = 0.001; // 0.10% round-trip (0.001 * leverage on margin)
export const MIN_TRADE_LEVERAGE = 1;
export const MAX_TRADE_LEVERAGE = 5;
export const DEFAULT_LEVERAGE = 5;
export const MIN_FEE_PCT = 0;
export const MAX_FEE_PCT = 2.0;
export const TP_NET_TARGET_PCT = 12.0;
export const SL_NET_TARGET_PCT = -6.0;
export const BREAK_EVEN_ROI_TOLERANCE_PCT = 0.2; // Net ROI in [-0.2%, +0.2%] qualifies as fee-adjusted Break-Even
export const DUPLICATE_SYMBOL_WINDOW_MS = 4 * 60 * 60 * 1000; // 4-hour cooldown per symbol

export const STORAGE_KEY_FEE_RATE = 'asraful_round_trip_fee_rate_v1';
export const STORAGE_KEY_DEFAULT_LEVERAGE = 'asraful_default_leverage_v1';
export const TRADE_SETTINGS_EVENT = 'asraful:trade-settings-changed';

export type TradeDirection = 'LONG' | 'SHORT';
export type CanonicalTradeStatus = 'PENDING' | 'WIN_10' | 'LOSS_5' | 'BE_SL_HIT';

export const TRADFI_AND_NON_CRYPTO_BASES = new Set<string>([
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDD', 'USDE', 'USD1', 'PYUSD', 'USTC', 'AEUR',
  'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNH', 'HKD', 'KRW', 'TRY', 'BRL', 'MXN', 'ZAR', 'SGD',
  'PAXG', 'XAUT', 'CL', 'WTI', 'BRENT', 'BZ', 'USOIL', 'UKOIL', 'OIL', 'CRUDE', 'NATGAS', 'NG',
  'XAU', 'XAG', 'XPT', 'XPD', 'GOLD', 'SILVER', 'COPPER', 'PLATINUM',
  'SPX', 'SP500', 'NDX', 'NAS100', 'US30', 'DJI', 'RUT', 'VIX', 'DXY', 'BTCDOM', 'DEFI', 'ALL',
  'FOOTBALL', 'BLUEBIRD', 'KORU', 'SKHYNIX', 'SKHY',
  'TSLA', 'NVDA', 'AAPL', 'AMZN', 'GOOG', 'GOOGL', 'META', 'MSFT', 'NFLX', 'AMD',
  'COIN', 'MSTR', 'HOOD', 'SPY', 'QQQ', 'TQQQ', 'SQQQ', 'PLTR', 'GME', 'AMC',
  'INTC', 'CRML', 'USAR', 'CRCL', 'RKLB', 'BABA',
  'ANTHROPIC', 'OPENAI', 'SPACEX', 'SPCX', 'SAMSUNG', 'MRNA', 'SOXS', 'SNDK', 'AVGO',
  'MRVL', 'ORCL', 'CRWV', 'ASTS', 'SNXX', 'MU', 'EWY', 'NBIS', 'AXTI', 'ZHIPU', 'ZHONGJI', 'MINIMAX', 'UNITREE',
]);

export function isValidCryptoTicker(rawSymbol: unknown): boolean {
  const sym = String(rawSymbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!sym || !sym.endsWith('USDT')) return false;
  if (/(UP|DOWN|BEAR|BULL)USDT$/.test(sym)) return false;
  const base = sym.slice(0, -4);
  if (!base || TRADFI_AND_NON_CRYPTO_BASES.has(base)) return false;
  return /^[A-Z0-9]{2,14}USDT$/.test(sym);
}

export function clampFeeRate(rawRate: unknown): number {
  const n = Number(rawRate);
  if (!Number.isFinite(n) || n < MIN_FEE_PCT / 100) return ROUND_TRIP_FEE_RATE;
  return Math.min(MAX_FEE_PCT / 100, Math.max(MIN_FEE_PCT / 100, n));
}

export function clampLeverage(rawLev: unknown): number {
  const n = Number(rawLev);
  if (!Number.isFinite(n) || n < MIN_TRADE_LEVERAGE) return DEFAULT_LEVERAGE;
  return Math.min(MAX_TRADE_LEVERAGE, Math.max(MIN_TRADE_LEVERAGE, Math.round(n)));
}

/**
 * Preserves a trade's exact recorded leverage (e.g., legacy 6x or 10x rows)
 * for accurate fee-adjusted ROI and SL/TP price calculation.
 * Only new signal generation and user default settings clamp to MAX_TRADE_LEVERAGE (5x).
 */
export function resolveTradeLeverage(rawLev: unknown): number {
  const n = Number(rawLev);
  if (!Number.isFinite(n) || n < MIN_TRADE_LEVERAGE) return DEFAULT_LEVERAGE;
  return Math.min(125, Math.max(MIN_TRADE_LEVERAGE, Math.round(n)));
}

function hasBrowserStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function emitTradeSettingsChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(TRADE_SETTINGS_EVENT));
  }
}

export function getRoundTripFeeRate(): number {
  if (!hasBrowserStorage()) return ROUND_TRIP_FEE_RATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_FEE_RATE);
    if (raw === null || raw.trim() === '') return ROUND_TRIP_FEE_RATE;
    return clampFeeRate(Number(raw));
  } catch {
    return ROUND_TRIP_FEE_RATE;
  }
}

export function getRoundTripFeePct(): number {
  return Number((getRoundTripFeeRate() * 100).toFixed(4));
}

export function setRoundTripFeeRate(rate: number): number {
  const clamped = clampFeeRate(rate);
  if (hasBrowserStorage()) {
    try {
      window.localStorage.setItem(STORAGE_KEY_FEE_RATE, String(clamped));
    } catch {
      // Ignore storage quota errors
    }
    emitTradeSettingsChanged();
  }
  return clamped;
}

export function getDefaultLeverage(): number {
  if (!hasBrowserStorage()) return DEFAULT_LEVERAGE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_DEFAULT_LEVERAGE);
    if (raw === null || raw.trim() === '') return DEFAULT_LEVERAGE;
    return clampLeverage(Number(raw));
  } catch {
    return DEFAULT_LEVERAGE;
  }
}

export function setDefaultLeverage(leverage: number): number {
  const clamped = clampLeverage(leverage);
  if (hasBrowserStorage()) {
    try {
      window.localStorage.setItem(STORAGE_KEY_DEFAULT_LEVERAGE, String(clamped));
    } catch {
      // Ignore storage quota errors
    }
    emitTradeSettingsChanged();
  }
  return clamped;
}

export function subscribeTradeSettingsChange(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY_FEE_RATE || e.key === STORAGE_KEY_DEFAULT_LEVERAGE) {
      listener();
    }
  };
  window.addEventListener(TRADE_SETTINGS_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(TRADE_SETTINGS_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function roundPricePrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  if (price >= 0.05) return Number(price.toFixed(5));
  if (price >= 0.005) return Number(price.toFixed(6));
  return Number(price.toFixed(8));
}

export function normalizeDirection(rawDir: unknown): TradeDirection {
  return String(rawDir || 'LONG').toUpperCase().trim() === 'SHORT' ? 'SHORT' : 'LONG';
}

export function normalizeCanonicalStatus(
  rawStatus: unknown,
  closeReason?: unknown,
  slTrailed = false,
  roi10Hit = false
): CanonicalTradeStatus {
  const statusNorm = String(rawStatus || '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();
  const reasonNorm = String(closeReason || '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();

  // Win statuses (strict +12% Net ROI)
  if (
    statusNorm === 'WIN 10' ||
    statusNorm === 'ROI 10 PLUS' ||
    statusNorm === 'TP HIT' ||
    statusNorm === 'TP1 SECURED' ||
    statusNorm === 'CLOSED BE TP1' ||
    reasonNorm === 'NET TP 10' ||
    reasonNorm === 'BE SL HIT AFTER TP1' ||
    roi10Hit
  ) {
    return 'WIN_10';
  }

  // Legacy break-even rows (read-only compatibility; excluded from Win Rate denominator)
  if (
    statusNorm === 'BE SL HIT' ||
    statusNorm === 'CLOSED BE' ||
    reasonNorm === 'BE SL HIT' ||
    (slTrailed && (statusNorm === 'SL HIT' || statusNorm === 'LOSS 5' || statusNorm === 'SL 5 NET'))
  ) {
    return 'BE_SL_HIT';
  }

  // Loss statuses (strict -6% Net ROI)
  if (
    statusNorm === 'LOSS 5' ||
    statusNorm === 'SL 5 NET' ||
    statusNorm === 'SL HIT' ||
    reasonNorm === 'NET SL 5' ||
    reasonNorm === 'SL HIT'
  ) {
    return 'LOSS_5';
  }

  return 'PENDING';
}

export interface CalculateTradeMetricsInput {
  entryPrice: number;
  currentPrice?: number | null;
  direction: unknown;
  leverage?: number | null;
  feeRate?: number | null;
  highSinceSignal?: number | null;
  lowSinceSignal?: number | null;
  closedPrice?: number | null;
  slHitPrice?: number | null;
  status?: unknown;
  closeReason?: unknown;
  slTrailedToBreakeven?: boolean;
  roi10Hit?: boolean;
  lockedNetRoiPct?: number | null;
  closedAt?: number | null;
  nowMs?: number;
}

export interface TradeMetricsResult {
  direction: TradeDirection;
  entryPrice: number;
  currentPrice: number;
  leverage: number;
  feeRate: number;
  feeRatePct: number;
  feeOnMarginPct: number;
  rawRoiPct: number;
  netRoiPct: number;
  tpPrice: number;
  slPrice: number;
  tpNetTargetPct: number;
  slNetTargetPct: number;
  tpCrossed: boolean;
  slCrossed: boolean;
  autoCloseAction: 'WIN_10' | 'LOSS_5' | null;
  status: CanonicalTradeStatus;
  closeReason: string | null;
  lockedNetRoiPct: number | null;
  closedPrice: number | null;
  closedAt: number | null;
  isResolvedWin: boolean;
  isResolvedLoss: boolean;
  isBreakEven: boolean;
  isPending: boolean;
}

/**
 * Computes exact fee-adjusted futures ROI, auto-close targets (+12% Net / -6% Net),
 * and immediate auto-close trigger transitions from a single shared rule set.
 */
export function calculateTradeMetrics(input: CalculateTradeMetricsInput): TradeMetricsResult {
  const direction = normalizeDirection(input.direction);
  const isLong = direction === 'LONG';
  const entryPrice = Number(input.entryPrice) > 0 ? Number(input.entryPrice) : 0;
  const leverage = resolveTradeLeverage(input.leverage ?? DEFAULT_LEVERAGE);
  const feeRate =
    typeof input.feeRate === 'number' && Number.isFinite(input.feeRate) && input.feeRate >= 0
      ? clampFeeRate(input.feeRate)
      : ROUND_TRIP_FEE_RATE;
  const feeRatePct = Number((feeRate * 100).toFixed(4));
  const feeOnMarginPct = Number((feeRate * leverage * 100).toFixed(4));

  const safeNum = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const safeFinite = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const closedPriceIn = safeNum(input.closedPrice) ?? safeNum(input.slHitPrice);
  const livePriceIn = safeNum(input.currentPrice);
  const currentPrice = livePriceIn ?? closedPriceIn ?? entryPrice;

  const tpPrice =
    entryPrice > 0
      ? roundPricePrecision(
          isLong
            ? entryPrice * (1 + (TP_NET_TARGET_PCT + feeOnMarginPct) / (leverage * 100))
            : Math.max(1e-9, entryPrice * (1 - (TP_NET_TARGET_PCT + feeOnMarginPct) / (leverage * 100)))
        )
      : 0;

  const slDistanceFromEntry = Math.max(0.05, Math.abs(SL_NET_TARGET_PCT) - feeOnMarginPct);
  const slPrice =
    entryPrice > 0
      ? roundPricePrecision(
          isLong
            ? Math.max(1e-9, entryPrice * (1 - slDistanceFromEntry / (leverage * 100)))
            : entryPrice * (1 + slDistanceFromEntry / (leverage * 100))
        )
      : 0;

  const priorStatus = normalizeCanonicalStatus(
    input.status,
    input.closeReason,
    Boolean(input.slTrailedToBreakeven),
    Boolean(input.roi10Hit)
  );

  const lockedIn = safeFinite(input.lockedNetRoiPct);
  const closedAtIn = safeNum(input.closedAt);

  const evalPrice =
    (priorStatus === 'WIN_10' || priorStatus === 'LOSS_5' || priorStatus === 'BE_SL_HIT') &&
    closedPriceIn !== null
      ? closedPriceIn
      : currentPrice;

  const rawRoiPct =
    entryPrice > 0 && evalPrice > 0
      ? Number(
          (((isLong ? evalPrice - entryPrice : entryPrice - evalPrice) / entryPrice) * leverage * 100).toFixed(4)
        )
      : 0;
  const computedNetRoiPct = Number((rawRoiPct - feeOnMarginPct).toFixed(2));

  // Price cross check (uses live price only; never fabricates wins from corrupted historical spikes)
  const tpCrossed =
    entryPrice > 0 &&
    tpPrice > 0 &&
    (livePriceIn !== null && (isLong ? livePriceIn >= tpPrice : livePriceIn <= tpPrice));
  const slCrossed =
    entryPrice > 0 &&
    slPrice > 0 &&
    (livePriceIn !== null && (isLong ? livePriceIn <= slPrice : livePriceIn >= slPrice));

  let status: CanonicalTradeStatus = priorStatus;
  let autoCloseAction: 'WIN_10' | 'LOSS_5' | null = null;
  let closeReason: string | null =
    typeof input.closeReason === 'string' && input.closeReason.trim()
      ? input.closeReason.trim()
      : null;
  let lockedNetRoiPct: number | null = lockedIn;
  let closedPrice: number | null = closedPriceIn;
  let closedAt: number | null = closedAtIn;

  if (status === 'PENDING') {
    if (computedNetRoiPct >= TP_NET_TARGET_PCT || tpCrossed) {
      status = 'WIN_10';
      autoCloseAction = 'WIN_10';
      closeReason = 'NET_TP_10';
      lockedNetRoiPct = Number(Math.max(TP_NET_TARGET_PCT, computedNetRoiPct).toFixed(2));
      closedPrice = livePriceIn ?? tpPrice;
      closedAt = closedAtIn ?? (input.nowMs || Date.now());
    } else if (computedNetRoiPct <= SL_NET_TARGET_PCT || slCrossed) {
      status = 'LOSS_5';
      autoCloseAction = 'LOSS_5';
      closeReason = 'NET_SL_5';
      // Close cleanly at the fee-adjusted -5.0% Net SL price (avoids poll-interval overshoot to -8%+)
      lockedNetRoiPct = SL_NET_TARGET_PCT;
      closedPrice = slPrice > 0 ? slPrice : livePriceIn ?? entryPrice;
      closedAt = closedAtIn ?? (input.nowMs || Date.now());
    }
  } else if (status === 'WIN_10') {
    // Once +12% Net ROI is reached, permanently lock WIN_10 / NET_TP_10 >= +10.0%
    // (rescues legacy BE_SL_HIT_AFTER_TP1 rows that recorded ~-0.01% breakeven exits)
    closeReason = 'NET_TP_10';
    if (lockedNetRoiPct === null || lockedNetRoiPct < TP_NET_TARGET_PCT) {
      lockedNetRoiPct = Number(Math.max(TP_NET_TARGET_PCT, computedNetRoiPct).toFixed(2));
    }
    if (closedPrice === null && tpPrice > 0) {
      closedPrice = tpPrice;
    }
  } else if (status === 'LOSS_5') {
    closeReason = closeReason || 'NET_SL_5';
    if (lockedNetRoiPct === null) {
      lockedNetRoiPct = closedPriceIn !== null ? computedNetRoiPct : SL_NET_TARGET_PCT;
    }
    if (closedPrice === null && slPrice > 0) {
      closedPrice = slPrice;
    }
  } else if (status === 'BE_SL_HIT') {
    closeReason = closeReason || 'BE_SL_HIT';
    if (lockedNetRoiPct === null) {
      lockedNetRoiPct = computedNetRoiPct;
    }
  }

  const netRoiPct =
    status !== 'PENDING' && lockedNetRoiPct !== null ? lockedNetRoiPct : computedNetRoiPct;

  return {
    direction,
    entryPrice,
    currentPrice,
    leverage,
    feeRate,
    feeRatePct,
    feeOnMarginPct,
    rawRoiPct,
    netRoiPct,
    tpPrice,
    slPrice,
    tpNetTargetPct: TP_NET_TARGET_PCT,
    slNetTargetPct: SL_NET_TARGET_PCT,
    tpCrossed,
    slCrossed,
    autoCloseAction,
    status,
    closeReason,
    lockedNetRoiPct,
    closedPrice,
    closedAt,
    isResolvedWin: status === 'WIN_10',
    isResolvedLoss: status === 'LOSS_5',
    isBreakEven: status === 'BE_SL_HIT',
    isPending: status === 'PENDING',
  };
}

/**
 * Strict Win Rate formula: WIN_10 / (WIN_10 + LOSS_5) * 100
 * Legacy BE_SL_HIT and PENDING trades are excluded from denominator.
 */
export function computeStrictWinRatePct(win10Count: number, loss5Count: number): number {
  const wins = Math.max(0, Number(win10Count) || 0);
  const losses = Math.max(0, Number(loss5Count) || 0);
  const denom = wins + losses;
  if (denom <= 0) return 0;
  return Number(((wins / denom) * 100).toFixed(1));
}

/**
 * Exact fee-adjusted break-even exit price where Net ROI after round-trip fees ≈ 0.0%.
 * LONG:  entry * (1 + feeRate)
 * SHORT: entry * (1 - feeRate)
 */
export function computeBreakEvenPrice(
  entryPrice: number,
  direction: unknown,
  feeRate: number = ROUND_TRIP_FEE_RATE
): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0;
  const isLong = normalizeDirection(direction) === 'LONG';
  const rate = clampFeeRate(feeRate);
  return roundPricePrecision(isLong ? entryPrice * (1 + rate) : Math.max(1e-9, entryPrice * (1 - rate)));
}

export function isBreakEvenNetRoi(netRoiPct: number | null | undefined): boolean {
  return (
    typeof netRoiPct === 'number' &&
    Number.isFinite(netRoiPct) &&
    netRoiPct >= -BREAK_EVEN_ROI_TOLERANCE_PCT &&
    netRoiPct <= BREAK_EVEN_ROI_TOLERANCE_PCT
  );
}

export type SharedTradeOutcomeBucket = 'WIN_10' | 'LOSS' | 'BE_SL_HIT' | 'PENDING';

export interface SharedOutcomeClassificationInput {
  hit10PctRoi?: boolean;
  roi10Hit?: boolean;
  tp1Hit?: boolean;
  slHitBefore10?: boolean;
  status?: unknown;
  closeReason?: unknown;
  slTrailedToBreakeven?: boolean;
  finalRoiPct?: number | null;
  closedAtMs?: number | null;
  isClosed?: boolean;
}

/**
 * Single shared outcome classifier used across Home summary cards, Portfolio filter tabs,
 * Calendar analytics, server worker, and Telegram alerts:
 * - WIN_10:    +10% fee-adjusted Net ROI target hit
 * - BE_SL_HIT: Closed at fee-adjusted break-even (Net ROI within [-0.2%, +0.2%])
 * - LOSS:      Hit SL or closed with negative fee-adjusted Net ROI (< -0.2%)
 * - PENDING:   Still open / unclosed
 */
export function classifyTradeOutcomeBucket(
  input: SharedOutcomeClassificationInput
): SharedTradeOutcomeBucket {
  const statusNorm = String(input.status || '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();
  const reasonNorm = String(input.closeReason || '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();

  const roiVal =
    input.finalRoiPct !== null && input.finalRoiPct !== undefined && Number.isFinite(Number(input.finalRoiPct))
      ? Number(input.finalRoiPct)
      : null;
  const closedFlag =
    Boolean(input.isClosed) ||
    (typeof input.closedAtMs === 'number' && Number.isFinite(input.closedAtMs) && input.closedAtMs > 0);

  // 1. WIN_10 (+12% Net ROI locked)
  const isWin =
    input.hit10PctRoi === true ||
    input.roi10Hit === true ||
    input.tp1Hit === true ||
    statusNorm === 'WIN 10' ||
    statusNorm === 'ROI 10 PLUS' ||
    statusNorm === 'TP HIT' ||
    statusNorm === 'TP1 SECURED' ||
    statusNorm === 'CLOSED BE TP1' ||
    statusNorm === 'WIN' ||
    statusNorm === 'WON' ||
    reasonNorm === 'NET TP 10' ||
    reasonNorm === 'BE SL HIT AFTER TP1';
  if (isWin) return 'WIN_10';

  // 2. Explicit Break-Even close or closed trade within fee-adjusted 0% tolerance [-0.2%, +0.2%]
  const explicitBe =
    statusNorm === 'BE SL HIT' ||
    statusNorm === 'CLOSED BE' ||
    statusNorm === 'BREAK EVEN' ||
    statusNorm === 'BREAKEVEN' ||
    reasonNorm === 'BE SL HIT' ||
    reasonNorm === 'BREAK EVEN' ||
    reasonNorm === 'BE';
  if (explicitBe && (roiVal === null || isBreakEvenNetRoi(roiVal))) {
    return 'BE_SL_HIT';
  }
  if (closedFlag && roiVal !== null && isBreakEvenNetRoi(roiVal) && !input.slHitBefore10) {
    return 'BE_SL_HIT';
  }

  // 3. LOSS (any SL hit OR closed with negative fee-adjusted Net ROI < -0.2%)
  const explicitLoss =
    input.slHitBefore10 === true ||
    statusNorm === 'LOSS 5' ||
    statusNorm === 'SL 5 NET' ||
    statusNorm === 'SL HIT' ||
    statusNorm === 'LOSS' ||
    statusNorm === 'LOST' ||
    statusNorm === 'STOPPED' ||
    reasonNorm === 'NET SL 5' ||
    reasonNorm === 'SL HIT' ||
    reasonNorm === 'SL 5 NET';
  if (explicitLoss) return 'LOSS';
  if (roiVal !== null && roiVal < -BREAK_EVEN_ROI_TOLERANCE_PCT && (closedFlag || statusNorm === 'CLOSED')) {
    return 'LOSS';
  }
  if (roiVal !== null && roiVal < -BREAK_EVEN_ROI_TOLERANCE_PCT && !input.slTrailedToBreakeven && statusNorm === '') {
    return 'LOSS';
  }

  return 'PENDING';
}
