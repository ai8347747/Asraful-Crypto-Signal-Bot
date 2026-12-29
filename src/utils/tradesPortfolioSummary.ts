/**
 * Shared pure calculation for "Today's Portfolio Summary" strictly from
 * real `public.trades_portfolio` rows (BST UTC+6 day window) using the
 * single canonical `classifyTradeOutcomeBucket()` function.
 *
 * Rules:
 * - Deduplicate strictly by `signal_id || id`, and also prevent displaying duplicate
 *   entries for the same symbol opened within 4 hours of each other.
 * - Filter out non-crypto TradFi/commodity/pre-IPO tickers.
 * - `WIN_10` (`gainers12Count`): +12% fee-adjusted Net ROI target hit.
 * - `BE_SL_HIT` (`beCount`): Fee-adjusted break-even close (Net ROI in [-0.2%, +0.2%]).
 * - `LOSS` (`lossCount`): SL hit or closed with negative Net ROI (< -0.2%).
 * - `PENDING` (`pendingCount`): Still open / unclosed.
 * - NO mock data and NO live WebSocket tick re-evaluation.
 */

import {
  calculateTradeMetrics,
  classifyTradeOutcomeBucket,
  DUPLICATE_SYMBOL_WINDOW_MS,
  isValidCryptoTicker,
  ROUND_TRIP_FEE_RATE,
  SL_NET_TARGET_PCT,
  TP_NET_TARGET_PCT,
  type SharedTradeOutcomeBucket,
} from './tradeMetrics.ts';

const BST_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TradesPortfolioSummaryResult {
  dateKey: string;
  totalCoinsToday: number;
  gainers10Count: number;
  lossCount: number;
  pendingCount: number;
  beCount: number;
  source: 'trades_portfolio';
  updatedAtMs: number;
}

export function getTradesPortfolioBstBounds(nowMs: number = Date.now()): {
  dateKey: string;
  dayStartMs: number;
  dayEndMs: number;
} {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bst = new Date(safeMs + BST_OFFSET_MS);
  const year = bst.getUTCFullYear();
  const month = bst.getUTCMonth();
  const day = bst.getUTCDate();
  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dayStartMs = Date.UTC(year, month, day) - BST_OFFSET_MS;
  const dayEndMs = dayStartMs + DAY_MS;
  return { dateKey, dayStartMs, dayEndMs };
}

function rowTimestampMs(row: Record<string, unknown>): number {
  const updated = row.updated_at ? Date.parse(String(row.updated_at)) : NaN;
  if (Number.isFinite(updated) && updated > 0) return updated;
  const closed = Number(row.closed_at_ms ?? row.closed_at);
  if (Number.isFinite(closed) && closed > 0) return closed;
  const created = Number(row.created_at_ms);
  if (Number.isFinite(created) && created > 0) return created;
  return 0;
}

function rowCreatedAtMs(row: Record<string, unknown>): number {
  const created = Number(row.created_at_ms ?? row.createdAt);
  if (Number.isFinite(created) && created > 0) return created;
  const createdIso = row.created_at ? Date.parse(String(row.created_at)) : NaN;
  return Number.isFinite(createdIso) && createdIso > 0 ? createdIso : 0;
}

function isRowForToday(
  row: Record<string, unknown>,
  dateKey: string,
  dayStartMs: number,
  dayEndMs: number
): boolean {
  const rowDateKey = typeof row.date_key === 'string' ? row.date_key.trim() : '';
  if (rowDateKey) {
    return rowDateKey === dateKey;
  }
  const createdMs = rowCreatedAtMs(row);
  if (createdMs > 0) {
    return createdMs >= dayStartMs && createdMs < dayEndMs;
  }
  return false;
}

function parseFiniteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function classifyPortfolioRowBucket(row: Record<string, unknown>): SharedTradeOutcomeBucket {
  const closedAtMs = parseFiniteOrNull(row.closed_at_ms ?? row.closed_at);
  return classifyTradeOutcomeBucket({
    hit10PctRoi: row.hit_10_pct_roi === true,
    roi10Hit: row.roi_10_hit === true,
    tp1Hit: row.tp1_hit === true,
    slHitBefore10: row.sl_hit_before_10 === true,
    status: row.status ?? row.signal_status ?? row.summary_bucket,
    closeReason: row.close_reason,
    slTrailedToBreakeven: row.sl_trailed_to_breakeven === true,
    finalRoiPct: parseFiniteOrNull(row.final_roi_pct ?? row.net_roi_pct),
    closedAtMs,
    isClosed: closedAtMs !== null && closedAtMs > 0,
  });
}

function bucketPriority(bucket: SharedTradeOutcomeBucket): number {
  if (bucket === 'WIN_10') return 4;
  if (bucket === 'LOSS') return 3;
  if (bucket === 'BE_SL_HIT') return 2;
  return 1;
}

/**
 * Deduplicates displayed Portfolio signals so the same symbol cannot appear multiple times
 * if entries were created within the 4-hour deduplication window.
 */
export function deduplicateSignalsBySymbolWindow<
  T extends { id?: string; symbol?: string; createdAt?: number; updatedAt?: number; signalStatus?: unknown; closeReason?: unknown; finalRoiPct?: number | null; tp1Hit?: boolean; roi10Hit?: boolean; closedAt?: number | null }
>(items: T[], windowMs: number = DUPLICATE_SYMBOL_WINDOW_MS): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const id = String(item?.id || '').trim();
    if (!id) continue;
    const prev = byId.get(id);
    if (!prev || (Number(item.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
      byId.set(id, item);
    }
  }

  // Walk newest-first, collapsing duplicate entries for the same symbol within `windowMs`
  const ordered = Array.from(byId.values()).sort(
    (a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
  );
  const kept: T[] = [];
  const lastSeenBySymbol = new Map<string, number>();

  for (const item of ordered) {
    const sym = String(item.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const created = Number(item.createdAt) || 0;
    if (!sym || created <= 0) {
      kept.push(item);
      continue;
    }
    const lastKeptTs = lastSeenBySymbol.get(sym);
    if (lastKeptTs !== undefined && Math.abs(lastKeptTs - created) < windowMs) {
      continue;
    }
    lastSeenBySymbol.set(sym, created);
    kept.push(item);
  }
  return kept;
}

/**
 * Deduplicates Portfolio signals strictly by `signal_id || id` (preserving every
 * distinct trade counted by Home Dashboard's `public.trades_portfolio` summary).
 */
export function deduplicateTradesBySignalId<
  T extends { id?: string; signal_id?: string; updatedAt?: number; portfolioBucket?: SharedTradeOutcomeBucket }
>(items: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const key = String(item?.signal_id || item?.id || '').trim();
    if (!key) continue;
    const prev = byId.get(key);
    if (!prev) {
      byId.set(key, item);
      continue;
    }
    const nextPri = item.portfolioBucket ? bucketPriority(item.portfolioBucket) : 0;
    const prevPri = prev.portfolioBucket ? bucketPriority(prev.portfolioBucket) : 0;
    if (nextPri > prevPri || (nextPri === prevPri && (Number(item.updatedAt) || 0) >= (Number(prev.updatedAt) || 0))) {
      byId.set(key, item);
    }
  }
  return Array.from(byId.values());
}

/**
 * Indexes `public.trades_portfolio` rows strictly by `signal_id || id`, keeping the
 * highest-priority / freshest row when duplicates exist.
 */
export function indexTradesPortfolioRowsBySignalId(
  rows: Record<string, unknown>[]
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const sym = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (sym && !isValidCryptoTicker(sym)) continue;
    const key = String(row.signal_id || row.id || '').trim();
    if (!key) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, row);
      continue;
    }
    const nextPri = bucketPriority(classifyPortfolioRowBucket(row));
    const prevPri = bucketPriority(classifyPortfolioRowBucket(prev));
    if (nextPri > prevPri || (nextPri === prevPri && rowTimestampMs(row) >= rowTimestampMs(prev))) {
      map.set(key, row);
    }
  }
  return map;
}

/**
 * Overlays authoritative outcome fields from `public.trades_portfolio` onto a signal
 * record so `/api/signals`, `supabaseSync`, and Portfolio tab match Home Dashboard 100%.
 */
export function overlayTradesPortfolioRowOntoSignal(
  sig: Record<string, unknown>,
  tradeRow: Record<string, unknown>,
  options: { apiFormat?: boolean } = {}
): Record<string, unknown> {
  const apiFormat = Boolean(options.apiFormat);
  const bucket = classifyPortfolioRowBucket(tradeRow);
  const closedAtMs = parseFiniteOrNull(tradeRow.closed_at_ms ?? tradeRow.closed_at);
  const exitPrice = parseFiniteOrNull(tradeRow.exit_price ?? tradeRow.closed_price);
  const finalRoiRaw = parseFiniteOrNull(tradeRow.final_roi_pct ?? tradeRow.net_roi_pct);
  const tradeLev = parseFiniteOrNull(tradeRow.recommended_leverage ?? tradeRow.leverage);
  const tradeSl = parseFiniteOrNull(tradeRow.stop_loss);
  const entryPx = Number(tradeRow.entry_price ?? sig.entryPrice ?? sig.entry) || 0;
  const directionStr = String(tradeRow.direction ?? sig.direction ?? 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const isLong = directionStr === 'LONG';
  const resolvedLeverage =
    tradeLev !== null && tradeLev >= 1
      ? Math.round(tradeLev)
      : Math.max(1, Math.round(Number(sig.recommendedLeverage) || 5));
  const netMetrics = calculateTradeMetrics({
    entryPrice: entryPx,
    direction: directionStr,
    leverage: resolvedLeverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  const canonicalSlPrice = netMetrics.slPrice;
  const tradeDateKey = typeof tradeRow.date_key === 'string' && tradeRow.date_key.trim()
    ? tradeRow.date_key.trim()
    : undefined;
  const closeReasonRaw = typeof tradeRow.close_reason === 'string' && tradeRow.close_reason.trim()
    ? tradeRow.close_reason.trim()
    : undefined;
  const createdMs = rowCreatedAtMs(tradeRow) || Number(sig.createdAt ?? sig.created_at_ms) || 0;
  const dateKey = tradeDateKey || (createdMs > 0 ? getTradesPortfolioBstBounds(createdMs).dateKey : (typeof sig.dateKey === 'string' ? sig.dateKey : undefined));

  const nextStatus =
    bucket === 'WIN_10'
      ? 'WIN_10'
      : bucket === 'LOSS'
      ? 'LOSS_5'
      : bucket === 'BE_SL_HIT'
      ? 'BE_SL_HIT'
      : 'PENDING';

  const nextSignalStatus = apiFormat
    ? nextStatus
    : bucket === 'WIN_10'
    ? 'TP HIT'
    : bucket === 'LOSS'
    ? 'SL HIT'
    : bucket === 'BE_SL_HIT'
    ? 'CLOSED_BE'
    : 'ACTIVE';

  // Enforce fee-adjusted -6.0% Net SL price (never let legacy wider stop_loss override it)
  const rawSlCandidate =
    tradeSl !== null && tradeSl > 0
      ? tradeSl
      : typeof sig.stopLoss === 'number' && sig.stopLoss > 0
      ? sig.stopLoss
      : canonicalSlPrice;
  const isSlWider =
    canonicalSlPrice > 0 &&
    rawSlCandidate > 0 &&
    (isLong ? rawSlCandidate < canonicalSlPrice : rawSlCandidate > canonicalSlPrice);
  const effectiveStopLoss =
    bucket === 'BE_SL_HIT'
      ? (typeof sig.stopLoss === 'number' && sig.stopLoss > 0 ? sig.stopLoss : canonicalSlPrice)
      : isSlWider || rawSlCandidate <= 0
      ? canonicalSlPrice
      : rawSlCandidate;

  const rawExit =
    exitPrice !== null && exitPrice > 0
      ? exitPrice
      : typeof sig.closedPrice === 'number' && sig.closedPrice > 0
      ? sig.closedPrice
      : undefined;
  const isLossExitWider =
    bucket === 'LOSS' &&
    canonicalSlPrice > 0 &&
    rawExit !== undefined &&
    (isLong ? rawExit < canonicalSlPrice : rawExit > canonicalSlPrice);
  const resolvedExit =
    bucket === 'LOSS'
      ? (isLossExitWider || rawExit === undefined ? (canonicalSlPrice > 0 ? canonicalSlPrice : rawExit) : rawExit)
      : rawExit;
  const resolvedClosedAt =
    closedAtMs !== null && closedAtMs > 0
      ? closedAtMs
      : typeof sig.closedAt === 'number' && sig.closedAt > 0
      ? sig.closedAt
      : undefined;

  const cappedFinalRoi =
    bucket === 'LOSS' && finalRoiRaw !== null && finalRoiRaw < SL_NET_TARGET_PCT
      ? SL_NET_TARGET_PCT
      : bucket === 'LOSS' && finalRoiRaw === null
      ? SL_NET_TARGET_PCT
      : finalRoiRaw;
  const normalizedCloseReason =
    bucket === 'WIN_10'
      ? 'NET_TP_10'
      : bucket === 'LOSS'
      ? (!closeReasonRaw || closeReasonRaw.toUpperCase() === 'SL_HIT' || isLossExitWider || (finalRoiRaw !== null && finalRoiRaw < SL_NET_TARGET_PCT)
          ? 'NET_SL_6'
          : closeReasonRaw)
      : bucket === 'BE_SL_HIT'
      ? closeReasonRaw ?? 'BE_SL_HIT'
      : closeReasonRaw ?? sig.closeReason;

  return {
    ...sig,
    hit_10_pct_roi: bucket === 'WIN_10' || tradeRow.hit_10_pct_roi === true,
    sl_hit_before_10: bucket === 'LOSS' || tradeRow.sl_hit_before_10 === true,
    portfolioBucket: bucket,
    portfolioSource: 'trades_portfolio',
    dateKey: dateKey ?? sig.dateKey,
    status: nextStatus,
    signalStatus: nextSignalStatus,
    recommendedLeverage: resolvedLeverage,
    stopLoss: effectiveStopLoss > 0 ? effectiveStopLoss : sig.stopLoss,
    originalStopLoss: effectiveStopLoss > 0 ? effectiveStopLoss : sig.originalStopLoss,
    tp1Hit: bucket === 'WIN_10',
    roi10Hit: bucket === 'WIN_10',
    slTrailedToBreakeven: bucket === 'BE_SL_HIT',
    closedAt: bucket === 'PENDING' ? sig.closedAt : resolvedClosedAt,
    closedPrice: bucket === 'PENDING' ? sig.closedPrice : resolvedExit,
    slHitAt: bucket === 'LOSS' ? resolvedClosedAt : sig.slHitAt,
    slHitPrice: bucket === 'LOSS' ? resolvedExit : sig.slHitPrice,
    closeReason: normalizedCloseReason,
    finalRoiPct: cappedFinalRoi !== null ? cappedFinalRoi : sig.finalRoiPct,
    roiPct: cappedFinalRoi !== null ? cappedFinalRoi : sig.roiPct,
  };
}

/**
 * Converts a standalone `public.trades_portfolio` row (not present in `signals_history`)
 * into a compatible API/UI signal object so zero real portfolio trades are dropped.
 */
export function mapStandalonePortfolioTradeToSignal(
  tradeRow: Record<string, unknown>,
  options: { apiFormat?: boolean } = {}
): Record<string, unknown> | null {
  const id = String(tradeRow.signal_id || tradeRow.id || '').trim();
  const symbol = String(tradeRow.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entryPrice = Number(tradeRow.entry_price) || 0;
  if (!id || !symbol || !isValidCryptoTicker(symbol) || entryPrice <= 0) return null;

  const createdAtMs = rowCreatedAtMs(tradeRow);
  const direction = String(tradeRow.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const leverage = Math.min(125, Math.max(1, Math.round(Number(tradeRow.recommended_leverage ?? tradeRow.leverage) || 5)));
  const feeOnMarginPct = ROUND_TRIP_FEE_RATE * leverage * 100;
  const isLong = direction === 'LONG';
  const defaultSl = isLong
    ? entryPrice * (1 - Math.max(0.05, Math.abs(SL_NET_TARGET_PCT) - feeOnMarginPct) / (leverage * 100))
    : entryPrice * (1 + Math.max(0.05, 5 - feeOnMarginPct) / (leverage * 100));
  const defaultTp = isLong
    ? entryPrice * (1 + (TP_NET_TARGET_PCT + feeOnMarginPct) / (leverage * 100))
    : entryPrice * (1 - (10 + feeOnMarginPct) / (leverage * 100));
  const stopLoss = Number(tradeRow.stop_loss) > 0 ? Number(tradeRow.stop_loss) : defaultSl;

  const base: Record<string, unknown> = {
    id,
    symbol,
    exchange: 'Binance Futures',
    direction,
    confidence: Math.min(100, Math.max(0, Math.round(Number(tradeRow.confluence_score) || 70))),
    entryPrice,
    entry: entryPrice,
    recommendedLeverage: leverage,
    marginMode: 'CROSS',
    stopLoss,
    originalStopLoss: stopLoss,
    tp1: defaultTp,
    tp2: defaultTp,
    tp3: defaultTp,
    riskRewardRatio: '1:2.0',
    rrRatio: '1:2.0',
    signalTier: 'HIGH_PROBABILITY',
    timeframe: '15M',
    smcReason: 'Synced from trades_portfolio',
    source: 'CLASSIC_SCANNER',
    createdAt: createdAtMs,
    created_at_ms: createdAtMs,
    updatedAt: rowTimestampMs(tradeRow) || createdAtMs,
  };

  return overlayTradesPortfolioRowOntoSignal(base, tradeRow, options);
}

export function computeTodayTradesPortfolioSummary(
  rows: Record<string, unknown>[],
  nowMs: number = Date.now()
): TradesPortfolioSummaryResult {
  const { dateKey, dayStartMs, dayEndMs } = getTradesPortfolioBstBounds(nowMs);
  const deduped = new Map<string, Record<string, unknown>>();

  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const symbol = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (symbol && !isValidCryptoTicker(symbol)) continue;
    if (!isRowForToday(row, dateKey, dayStartMs, dayEndMs)) continue;

    const dedupeKey = String(row.signal_id || row.id || '').trim();
    if (!dedupeKey) continue;

    const existing = deduped.get(dedupeKey);
    if (!existing) {
      deduped.set(dedupeKey, row);
      continue;
    }

    const nextPri = bucketPriority(classifyPortfolioRowBucket(row));
    const prevPri = bucketPriority(classifyPortfolioRowBucket(existing));
    if (nextPri > prevPri || (nextPri === prevPri && rowTimestampMs(row) >= rowTimestampMs(existing))) {
      deduped.set(dedupeKey, row);
    }
  }

  let gainers10Count = 0;
  let lossCount = 0;
  let beCount = 0;
  let pendingCount = 0;

  for (const row of deduped.values()) {
    const bucket = classifyPortfolioRowBucket(row);
    if (bucket === 'WIN_10') {
      gainers10Count += 1;
    } else if (bucket === 'LOSS') {
      lossCount += 1;
    } else if (bucket === 'BE_SL_HIT') {
      beCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  return {
    dateKey,
    totalCoinsToday: gainers10Count + lossCount + beCount + pendingCount,
    gainers10Count,
    lossCount,
    pendingCount,
    beCount,
    source: 'trades_portfolio',
    updatedAtMs: Date.now(),
  };
}
