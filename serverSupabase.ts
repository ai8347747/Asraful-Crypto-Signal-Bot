/**
 * Server-Side Supabase Client & Helpers (Service Role Key — NEVER import in browser code!)
 * App: Asraful Crypto Signal (`public.signals_history`)
 *
 * Uses `process.env.SUPABASE_URL` and `process.env.SUPABASE_SERVICE_ROLE_KEY`.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  calculateTradeMetrics,
  computeStrictWinRatePct,
  DEFAULT_LEVERAGE,
  DUPLICATE_SYMBOL_WINDOW_MS,
  isValidCryptoTicker,
  MAX_TRADE_LEVERAGE,
  normalizeCanonicalStatus,
  ROUND_TRIP_FEE_RATE,
} from './src/utils/tradeMetrics.ts';
import {
  computeTodayTradesPortfolioSummary,
  type TradesPortfolioSummaryResult,
} from './src/utils/tradesPortfolioSummary.ts';
import {
  clampExchangeLeverage,
  clampPositionSizeUsdt,
  decryptExchangeSecret,
  encryptExchangeSecret,
  EXCHANGE_REGISTRY,
  maskSecretHint,
  normalizeExchangeMode,
  SUPPORTED_EXCHANGE_IDS,
  type ConnectionStatus,
  type ExchangeCredentials,
  type ExchangeMode,
  type SupportedExchangeId,
} from './serverExchangeAdapter.ts';

export const BST_OFFSET_MS = 6 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = '';

function validateSupabaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isServerSupabaseConfigured(): boolean {
  const url = validateSupabaseUrl(String(process.env.SUPABASE_URL || ''));
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return Boolean(url && key);
}

const SERVER_SUPABASE_FETCH_TIMEOUT_MS = 10_000;

export function isValidCryptoUsdtSymbol(symbol: unknown): boolean {
  return isValidCryptoTicker(symbol);
}

function createBoundedSupabaseFetch(timeoutMs = SERVER_SUPABASE_FETCH_TIMEOUT_MS): typeof fetch {
  return async (input, init) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const parentSignal = init?.signal;
    const onParentAbort = () => ctrl.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        clearTimeout(timer);
        ctrl.abort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    try {
      return await fetch(input, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  };
}

export function getServerSupabaseClient(): SupabaseClient | null {
  const rawUrl = String(process.env.SUPABASE_URL || '');
  const origin = validateSupabaseUrl(rawUrl);
  const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!origin || !serviceRoleKey) {
    return null;
  }

  const keySignature = `${origin}|${serviceRoleKey.slice(0, 12)}|${serviceRoleKey.length}`;
  if (cachedClient && cachedConfigKey === keySignature) {
    return cachedClient;
  }

  cachedClient = createClient(origin, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      fetch: createBoundedSupabaseFetch(SERVER_SUPABASE_FETCH_TIMEOUT_MS),
    },
  });
  cachedConfigKey = keySignature;
  return cachedClient;
}

export function getBstDayBoundsServer(nowMs: number = Date.now()): {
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

export function computeBstDateKey(tsMs: number): string {
  return getBstDayBoundsServer(tsMs).dateKey;
}

export function normalizeSignalStatus(
  raw: unknown,
  slTrailed = false,
  closeReason?: unknown,
  roi10Hit?: boolean
): 'WIN_10' | 'LOSS_5' | 'BE_SL_HIT' | 'PENDING' {
  return normalizeCanonicalStatus(raw, closeReason, slTrailed, roi10Hit);
}

export function mapSignalRowToApiSignal(row: Record<string, unknown>): Record<string, unknown> | null {
  const id = String(row.id || row.signal_id || '').trim();
  const symbol = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entryPrice = Number(row.entry_price ?? row.entryPrice) || 0;
  if (!id || !symbol || !isValidCryptoUsdtSymbol(symbol) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return null;
  }

  const createdAtMs = Number(row.created_at_ms ?? row.createdAtMs) || 0;
  const slTrailedToBreakeven = Boolean(row.sl_trailed_to_breakeven ?? row.slTrailedToBreakeven);
  const closeReasonRaw = row.close_reason ?? row.closeReason;
  const direction = String(row.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const leverage = Math.min(125, Math.max(1, Number(row.recommended_leverage ?? row.recommendedLeverage ?? row.leverage) || DEFAULT_LEVERAGE));

  const liveVal = Number(row.live_price ?? row.livePriceAtSignal);
  const closedPxVal = Number(row.closed_price ?? row.closedPrice ?? row.exit_price);
  const slHitPxVal = Number(row.sl_hit_price ?? row.slHitPrice);
  const highVal = Number(row.high_since_signal ?? row.highSinceSignal);
  const lowVal = Number(row.low_since_signal ?? row.lowSinceSignal);
  const closedAtRaw = Number(row.closed_at ?? row.closedAt ?? row.closed_at_ms);
  const finalRoiRaw = row.final_roi_pct ?? row.finalRoiPct ?? row.net_roi_pct ?? row.netRoiPct;
  const finalRoiVal = finalRoiRaw !== null && finalRoiRaw !== undefined ? Number(finalRoiRaw) : NaN;
  const rawStatus = row.status ?? row.signal_status ?? row.signalStatus;
  const rawRoi10 = Boolean(row.roi_10_hit ?? row.roi10Hit ?? row.tp1_hit ?? row.tp1Hit);

  const metrics = calculateTradeMetrics({
    entryPrice,
    currentPrice: Number.isFinite(liveVal) && liveVal > 0 ? liveVal : undefined,
    direction,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
    highSinceSignal: Number.isFinite(highVal) && highVal > 0 ? highVal : undefined,
    lowSinceSignal: Number.isFinite(lowVal) && lowVal > 0 ? lowVal : undefined,
    closedPrice: Number.isFinite(closedPxVal) && closedPxVal > 0 ? closedPxVal : undefined,
    slHitPrice: Number.isFinite(slHitPxVal) && slHitPxVal > 0 ? slHitPxVal : undefined,
    status: rawStatus,
    closeReason: closeReasonRaw,
    slTrailedToBreakeven,
    roi10Hit: rawRoi10,
    lockedNetRoiPct: Number.isFinite(finalRoiVal) ? finalRoiVal : undefined,
    closedAt: Number.isFinite(closedAtRaw) && closedAtRaw > 0 ? closedAtRaw : undefined,
  });

  const isWin10 = metrics.status === 'WIN_10';
  const isLoss5 = metrics.status === 'LOSS_5';
  const isBe = metrics.status === 'BE_SL_HIT';

  const uiSignalStatus = isWin10 ? 'WIN_10' : isLoss5 ? 'LOSS_5' : isBe ? 'BE_SL_HIT' : 'PENDING';

  const tp1HitAtRaw = Number(row.tp1_hit_at ?? row.tp1HitAt);
  const roi10HitAtRaw = Number(row.roi_10_hit_at ?? row.roi10HitAt);
  const slHitAtRaw = Number(row.sl_hit_at ?? row.slHitAt);
  const timeStopAlertAtRaw = Number(row.time_stop_alert_at ?? row.timeStopAlertAt);
  const tp1 = Number(row.tp1) || metrics.tpPrice;
  const tp2 = Number(row.tp2) || tp1;
  const tp3 = Number(row.tp3) || tp2;
  const rawStopLoss = Number(row.stop_loss ?? row.stopLoss) || metrics.slPrice;
  const rawIsLong = direction === 'LONG';
  const isRawSlWider =
    metrics.slPrice > 0 &&
    rawStopLoss > 0 &&
    (rawIsLong ? rawStopLoss < metrics.slPrice : rawStopLoss > metrics.slPrice);
  const stopLoss = isRawSlWider ? metrics.slPrice : rawStopLoss;
  const rawOrigSl = Number(row.original_stop_loss ?? row.originalStopLoss) || stopLoss;
  const isOrigSlWider =
    metrics.slPrice > 0 &&
    rawOrigSl > 0 &&
    (rawIsLong ? rawOrigSl < metrics.slPrice : rawOrigSl > metrics.slPrice);
  const originalStopLoss = isOrigSlWider ? metrics.slPrice : rawOrigSl;
  const peakRoiRaw = Number(row.peak_roi_pct ?? row.peakRoiPct);
  const mfeVal = Number(row.max_favorable_excursion_pct ?? row.maxFavorableExcursionPct);
  const tgMsgId = Number(row.telegram_message_id ?? row.telegramMessageId);
  const tpLevelsHit = Array.isArray(row.tp_levels_hit)
    ? row.tp_levels_hit.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n >= 1)
    : [];

  return {
    id,
    symbol,
    exchange: String(row.exchange || 'Binance Futures'),
    direction,
    confidence: Math.min(100, Math.max(0, Math.round(Number(row.confidence ?? row.score) || 70))),
    entryPrice,
    entry: entryPrice,
    recommendedLeverage: leverage,
    marginMode: String(row.margin_mode ?? row.marginMode ?? 'CROSS').toUpperCase() === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
    stopLoss,
    originalStopLoss: originalStopLoss > 0 ? originalStopLoss : stopLoss,
    slBasisLabel: typeof row.sl_basis_label === 'string' && row.sl_basis_label ? row.sl_basis_label : undefined,
    tp1,
    tp2,
    tp3,
    tpPrice: metrics.tpPrice,
    slPrice: metrics.slPrice,
    feeOnMarginPct: metrics.feeOnMarginPct,
    netRoiPct: metrics.netRoiPct,
    rawRoiPct: metrics.rawRoiPct,
    tpLevelsHit,
    slDistancePct: Number(row.sl_distance_pct ?? row.slDistancePct) || 0,
    tp1RoiPct: Number(row.tp1_roi_pct ?? row.tp1RoiPct) || 10,
    riskRewardRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:2.0'),
    rrRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:2.0'),
    signalTier: String(row.signal_tier ?? row.signalTier ?? '').toUpperCase() === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
    signalStatus: uiSignalStatus,
    status: metrics.status,
    telegramStatus: String(row.telegram_status ?? row.telegramStatus ?? 'PENDING').toUpperCase(),
    telegramMessageId: Number.isInteger(tgMsgId) && tgMsgId > 0 ? tgMsgId : undefined,
    messageId: Number.isInteger(tgMsgId) && tgMsgId > 0 ? tgMsgId : undefined,
    newAlertSent: Boolean(row.new_alert_sent ?? row.newAlertSent),
    tp1AlertSent: Boolean(row.tp1_alert_sent ?? row.tp1AlertSent),
    tp2AlertSent: Boolean(row.tp2_alert_sent ?? row.tp2AlertSent),
    beAlertSent: Boolean(row.be_alert_sent ?? row.beAlertSent),
    slAlertSent: Boolean(row.sl_alert_sent ?? row.slAlertSent),
    slTrailedToBreakeven: slTrailedToBreakeven || isBe,
    tp1Hit: isWin10,
    tp1HitAt: Number.isFinite(tp1HitAtRaw) && tp1HitAtRaw > 0 ? tp1HitAtRaw : undefined,
    roi10Hit: isWin10,
    roi10HitAt: Number.isFinite(roi10HitAtRaw) && roi10HitAtRaw > 0 ? roi10HitAtRaw : undefined,
    slHitAt: Number.isFinite(slHitAtRaw) && slHitAtRaw > 0 ? slHitAtRaw : isLoss5 && metrics.closedAt ? metrics.closedAt : undefined,
    slHitPrice: Number.isFinite(slHitPxVal) && slHitPxVal > 0 ? slHitPxVal : isLoss5 && metrics.closedPrice ? metrics.closedPrice : undefined,
    slHitReasonSummary: typeof row.sl_hit_reason_summary === 'string' && row.sl_hit_reason_summary ? row.sl_hit_reason_summary : undefined,
    timeStopTriggered: Boolean(row.time_stop_triggered),
    timeStopAlertAt: Number.isFinite(timeStopAlertAtRaw) && timeStopAlertAtRaw > 0 ? timeStopAlertAtRaw : undefined,
    earlyExitReason: typeof row.early_exit_reason === 'string' && row.early_exit_reason ? row.early_exit_reason : undefined,
    roiPct: metrics.netRoiPct,
    peakRoiPct: Number.isFinite(peakRoiRaw) ? peakRoiRaw : Math.max(0, metrics.netRoiPct),
    finalRoiPct: metrics.lockedNetRoiPct ?? undefined,
    maxFavorableExcursionPct: Number.isFinite(mfeVal) ? mfeVal : 0,
    highSinceSignal: Number.isFinite(highVal) && highVal > 0 ? highVal : entryPrice,
    lowSinceSignal: Number.isFinite(lowVal) && lowVal > 0 ? lowVal : entryPrice,
    livePriceAtSignal: Number.isFinite(liveVal) && liveVal > 0 ? liveVal : entryPrice,
    closedPrice: metrics.closedPrice ?? undefined,
    closedAt: metrics.closedAt ?? undefined,
    closeReason: metrics.closeReason ?? undefined,
    timeframe: String(row.timeframe || '15M'),
    smcReason: String(row.smc_reason || 'Asraful Crypto Signal 24/7 Setup'),
    formattedDhakaTime: String(row.formatted_bst_time || ''),
    source: String(row.source || 'CLASSIC_SCANNER'),
    dateKey: typeof row.date_key === 'string' && row.date_key ? row.date_key : computeBstDateKey(createdAtMs),
    createdAt: createdAtMs,
    created_at_ms: createdAtMs,
    updatedAt: row.updated_at ? Date.parse(String(row.updated_at)) || createdAtMs : createdAtMs,
  };
}

export function mapPortfolioSummaryRow(row: Record<string, unknown>): Record<string, unknown> {
  const totalCoins = Math.max(0, Number(row.total_coins ?? row.totalCoins) || 0);
  const gainers10Count = Math.min(totalCoins, Math.max(0, Number(row.gainers_10_count ?? row.gainers10Count) || 0));
  const lossCount = Math.min(Math.max(0, totalCoins - gainers10Count), Math.max(0, Number(row.loss_count ?? row.lossCount) || 0));
  const beCount = Math.min(Math.max(0, totalCoins - gainers10Count - lossCount), Math.max(0, Number(row.be_count ?? row.beCount) || 0));
  const pendingCount = Math.max(0, totalCoins - gainers10Count - lossCount - beCount);
  const updatedMs = row.updated_at ? Date.parse(String(row.updated_at)) : NaN;
  const netRoiPct = Number(row.net_roi_pct ?? row.netRoiPct ?? 0);

  return {
    id: String(row.id || 'summary'),
    dateKey: String(row.date_key ?? row.dateKey ?? getBstDayBoundsServer().dateKey),
    totalCoins,
    gainers10Count,
    lossCount,
    beCount,
    pendingCount,
    totalSignalsAllTime: Math.max(0, Number(row.total_signals_all_time ?? row.totalSignalsAllTime) || 0),
    activeSignalsCount: Math.max(0, Number(row.active_signals_count ?? row.activeSignalsCount) || 0),
    tpHitCount: Math.max(0, Number(row.tp_hit_count ?? row.tpHitCount) || 0),
    slHitCount: Math.max(0, Number(row.sl_hit_count ?? row.slHitCount) || 0),
    beHitCount: Math.max(0, Number(row.be_hit_count ?? row.beHitCount) || 0),
    winRatePct: computeStrictWinRatePct(gainers10Count, lossCount),
    netRoiPct: Number.isFinite(netRoiPct) ? Number(netRoiPct.toFixed(2)) : 0,
    sharedFeed: row.shared_feed !== false,
    ownerId: String(row.owner_id ?? row.ownerId ?? 'server_scanner_bot'),
    updatedAtMs: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
    fromCache: false,
  };
}

const MIGRATION_PATH_HINT = 'supabase/migrations/20261223000000_signals_history_unified.sql';
const warnedSchemaKeys = new Set<string>();

export function isMissingSupabaseSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42703' ||
    code === '42883' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    (msg.includes('column') && msg.includes('does not exist')) ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

export function warnOnceSchemaMissing(key: string, detail: string): void {
  if (warnedSchemaKeys.has(key)) return;
  warnedSchemaKeys.add(key);
  console.warn(`[ServerSupabase] ${detail} Run ${MIGRATION_PATH_HINT} in Supabase SQL Editor to enable full schema & Realtime sync.`);
}

export const SIGNAL_SYNC_TABLES = ['acsb_signals', 'signals_history'] as const;

const EXTENDED_SIGNAL_COLUMNS = [
  'sl_basis_label',
  'tp_levels_hit',
  'sl_hit_at',
  'sl_hit_price',
  'sl_hit_reason_summary',
  'time_stop_triggered',
  'time_stop_alert_at',
  'early_exit_reason',
  'source',
  'owner_id',
  'shared_feed',
  'date_key',
  'net_roi_pct',
  'status',
  'roi_10_hit_at',
  'telegram_message_id',
  'new_alert_sent',
  'tp1_alert_sent',
  'tp2_alert_sent',
  'be_alert_sent',
  'sl_alert_sent',
  'indicators_snapshot',
  'regime',
  'score',
  'rsi14',
  'adx14',
  'volume_ratio',
  'ema20_stretch_pct',
  'htf_bias',
  'tp2_hit',
  'tp3_hit',
  'sl_roi_pct',
  'data_quality_count',
] as const;

const cachedMissingTables = new Set<string>();
const cachedMissingTableColumns = new Map<string, Set<string>>();
const cachedAllowedTableColumns = new Map<string, Set<string>>();
const allowedTableColumnsInFlight = new Map<string, Promise<Set<string> | null>>();

export function isMissingSupabaseTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

export async function getAllowedTableColumns(
  supabase: SupabaseClient,
  tableName: string
): Promise<Set<string> | null> {
  if (cachedMissingTables.has(tableName)) return null;
  const cached = cachedAllowedTableColumns.get(tableName);
  if (cached && cached.size > 0) {
    return cached;
  }
  const existingFlight = allowedTableColumnsInFlight.get(tableName);
  if (existingFlight) return existingFlight;

  const flight = Promise.resolve(
    supabase.from(tableName).select('*').limit(1)
  )
    .then((res) => {
      if (res.error && isMissingSupabaseTableError(res.error)) {
        cachedMissingTables.add(tableName);
        return null;
      }
      if (!res.error && Array.isArray(res.data) && res.data.length > 0 && res.data[0]) {
        const cols = new Set(Object.keys(res.data[0] as Record<string, unknown>));
        if (cols.size > 0) {
          cachedAllowedTableColumns.set(tableName, cols);
          return cols;
        }
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      allowedTableColumnsInFlight.delete(tableName);
    });
  allowedTableColumnsInFlight.set(tableName, flight);
  return flight;
}

export async function getAllowedSignalsHistoryColumns(
  supabase: SupabaseClient
): Promise<Set<string> | null> {
  return getAllowedTableColumns(supabase, 'signals_history');
}

export function extractMissingSupabaseColumnName(error: unknown): string | null {
  const msg =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : String(error || '');
  const match = msg.match(/Could not find the '([^']+)' column/i);
  if (match && match[1]) return match[1];
  const pgMatch = msg.match(/column\s+"?([a-zA-Z0-9_]+)"?\s+of relation\s+"?[a-zA-Z0-9_]+"?\s+does not exist/i);
  if (pgMatch && pgMatch[1]) return pgMatch[1];
  return null;
}

export function rememberMissingTableColumn(tableName: string, column: string): void {
  if (!tableName || !column) return;
  let missingSet = cachedMissingTableColumns.get(tableName);
  if (!missingSet) {
    missingSet = new Set<string>();
    cachedMissingTableColumns.set(tableName, missingSet);
  }
  missingSet.add(column);
  const allowed = cachedAllowedTableColumns.get(tableName);
  if (allowed) allowed.delete(column);
}

export function rememberMissingSignalColumn(column: string): void {
  rememberMissingTableColumn('signals_history', column);
}

export function stripKnownMissingTableColumns(
  tableName: string,
  row: Record<string, unknown>
): Record<string, unknown> {
  const missingSet = cachedMissingTableColumns.get(tableName);
  const allowedSet = cachedAllowedTableColumns.get(tableName);
  if ((!missingSet || missingSet.size === 0) && !allowedSet) return row;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (missingSet?.has(key)) continue;
    if (allowedSet && !allowedSet.has(key)) continue;
    copy[key] = value;
  }
  return copy;
}

export function stripKnownMissingSignalColumns(row: Record<string, unknown>): Record<string, unknown> {
  return stripKnownMissingTableColumns('signals_history', row);
}

export async function filterRowToTableColumns(
  supabase: SupabaseClient,
  tableName: string,
  row: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const allowed = await getAllowedTableColumns(supabase, tableName);
  const missingSet = cachedMissingTableColumns.get(tableName);
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (missingSet?.has(key)) continue;
    if (allowed && !allowed.has(key)) continue;
    filtered[key] = value;
  }
  return filtered;
}

export async function filterRowToSignalsHistoryColumns(
  supabase: SupabaseClient,
  row: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return filterRowToTableColumns(supabase, 'signals_history', row);
}

export function stripExtendedSignalColumns(row: Record<string, unknown>, tableName = 'signals_history'): Record<string, unknown> {
  const copy = { ...row };
  for (const col of EXTENDED_SIGNAL_COLUMNS) {
    delete copy[col];
  }
  const missingSet = cachedMissingTableColumns.get(tableName);
  if (missingSet) {
    for (const col of missingSet) {
      delete copy[col];
    }
  }
  return copy;
}

export async function upsertSignalToTable(
  supabase: SupabaseClient,
  tableName: string,
  row: Record<string, unknown>,
  options: { updateOnly?: boolean; insertOnlyIgnoreDuplicates?: boolean; signalId?: string } = {}
): Promise<{
  ok: boolean;
  tableMissing?: boolean;
  duplicateKey?: boolean;
  row?: Record<string, unknown> | null;
  error?: string;
}> {
  if (cachedMissingTables.has(tableName)) {
    return { ok: false, tableMissing: true, error: `Table public.${tableName} is not created.` };
  }

  const docId = String(options.signalId || row.id || '').trim();
  if (!docId) {
    return { ok: false, error: 'Missing signal id' };
  }

  let candidateRow = await filterRowToTableColumns(supabase, tableName, row);
  if (options.updateOnly) {
    const updatePayload = { ...candidateRow };
    delete updatePayload.id;
    delete updatePayload.source;
    delete updatePayload.owner_id;
    delete updatePayload.recommended_leverage;
    candidateRow = updatePayload;
  } else if (!candidateRow.id) {
    candidateRow.id = docId;
  }

  let lastError: { message: string; code?: string } | null = null;
  let resultRow: Record<string, unknown> | null = null;

  for (let attempt = 0; attempt < 40; attempt += 1) {
    candidateRow = stripKnownMissingTableColumns(tableName, candidateRow);
    if (Object.keys(candidateRow).length === 0) {
      return { ok: true, row: null };
    }

    const res = options.updateOnly
      ? await supabase
          .from(tableName)
          .update(candidateRow)
          .eq('id', docId)
          .select('*')
          .maybeSingle()
      : options.insertOnlyIgnoreDuplicates === true
      ? await supabase.from(tableName).insert(candidateRow)
      : options.insertOnlyIgnoreDuplicates === false
      ? await supabase.from(tableName).upsert(candidateRow, { onConflict: 'id', ignoreDuplicates: true })
      : await supabase.from(tableName).upsert(candidateRow, { onConflict: 'id' });

    lastError = res.error;
    resultRow = (res.data as Record<string, unknown> | null) ?? null;

    if (!lastError) {
      return { ok: true, row: resultRow };
    }
    if (lastError.code === '23505' || /duplicate key/i.test(lastError.message || '')) {
      return { ok: false, duplicateKey: true, error: lastError.message };
    }
    if (isMissingSupabaseTableError(lastError)) {
      cachedMissingTables.add(tableName);
      warnOnceSchemaMissing(`${tableName}_missing`, `Table public.${tableName} is not in Supabase yet (${lastError.message}).`);
      return { ok: false, tableMissing: true, error: lastError.message };
    }
    if (!isMissingSupabaseSchemaError(lastError)) {
      break;
    }

    const missingCol = extractMissingSupabaseColumnName(lastError);
    if (missingCol && missingCol in candidateRow) {
      rememberMissingTableColumn(tableName, missingCol);
      warnOnceSchemaMissing(
        `${tableName}_col_${missingCol}`,
        `Column '${missingCol}' missing on public.${tableName}. Skipping it automatically.`
      );
      const nextRow = { ...candidateRow };
      delete nextRow[missingCol];
      candidateRow = nextRow;
      continue;
    }

    const coreRow = stripExtendedSignalColumns(candidateRow, tableName);
    if (Object.keys(coreRow).length < Object.keys(candidateRow).length) {
      warnOnceSchemaMissing(
        `${tableName}_ext_cols`,
        `Extended columns missing on public.${tableName} (${lastError.message}). Falling back to core columns.`
      );
      candidateRow = coreRow;
      continue;
    }
    break;
  }

  return {
    ok: false,
    error: lastError ? lastError.message : `Unknown upsert error on ${tableName}`,
  };
}

export function computeSummaryFromSignalRows(
  rows: Record<string, unknown>[],
  nowMs: number = Date.now()
): Record<string, unknown> {
  const { dateKey: todayKey } = getBstDayBoundsServer(nowMs);
  let totalAllCrypto = 0;
  let totalCoins = 0;
  let gainers10Count = 0;
  let lossCount = 0;
  let beCount = 0;
  let pendingCount = 0;
  let tpHitCount = 0;
  let slHitCount = 0;
  let beHitCount = 0;
  let activeSignalsCount = 0;
  let cumulativeNetRoiPct = 0;

  for (const s of rows) {
    const symbol = String(s.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!isValidCryptoUsdtSymbol(symbol)) continue;
    const entryPrice = Number(s.entry_price ?? s.entryPrice) || 0;
    if (entryPrice <= 0) continue;
    totalAllCrypto += 1;

    const slTrailed = Boolean(s.sl_trailed_to_breakeven ?? s.slTrailedToBreakeven);
    const closeReason = s.close_reason ?? s.closeReason;
    const rawRoi10 = Boolean(s.roi_10_hit ?? s.roi10Hit ?? s.tp1_hit ?? s.tp1Hit);
    const finalRoiRaw = s.final_roi_pct ?? s.finalRoiPct ?? s.net_roi_pct ?? s.netRoiPct;
    const finalRoiVal = finalRoiRaw !== null && finalRoiRaw !== undefined ? Number(finalRoiRaw) : NaN;
    const liveVal = Number(s.live_price ?? s.livePriceAtSignal);
    const closedPxVal = Number(s.closed_price ?? s.closedPrice ?? s.exit_price);
    const highVal = Number(s.high_since_signal ?? s.highSinceSignal);
    const lowVal = Number(s.low_since_signal ?? s.lowSinceSignal);

    const metrics = calculateTradeMetrics({
      entryPrice,
      currentPrice: Number.isFinite(liveVal) && liveVal > 0 ? liveVal : undefined,
      direction: s.direction || 'LONG',
      leverage: Number(s.recommended_leverage ?? s.recommendedLeverage ?? s.leverage) || DEFAULT_LEVERAGE,
      feeRate: ROUND_TRIP_FEE_RATE,
      highSinceSignal: Number.isFinite(highVal) && highVal > 0 ? highVal : undefined,
      lowSinceSignal: Number.isFinite(lowVal) && lowVal > 0 ? lowVal : undefined,
      closedPrice: Number.isFinite(closedPxVal) && closedPxVal > 0 ? closedPxVal : undefined,
      status: s.status ?? s.signal_status ?? s.signalStatus,
      closeReason,
      slTrailedToBreakeven: slTrailed,
      roi10Hit: rawRoi10,
      lockedNetRoiPct: Number.isFinite(finalRoiVal) ? finalRoiVal : undefined,
    });

    if (metrics.status === 'WIN_10') {
      tpHitCount += 1;
      cumulativeNetRoiPct += Number.isFinite(finalRoiVal) ? finalRoiVal : metrics.netRoiPct;
    } else if (metrics.status === 'LOSS_5') {
      slHitCount += 1;
      cumulativeNetRoiPct += metrics.netRoiPct;
    } else if (metrics.status === 'BE_SL_HIT') {
      beHitCount += 1;
      // BE_SL_HIT excluded from Win Rate denominator, INCLUDED in cumulative Net ROI (after fees)
      cumulativeNetRoiPct += Number.isFinite(finalRoiVal) ? finalRoiVal : metrics.netRoiPct;
    } else {
      activeSignalsCount += 1;
    }

    const createdAtMs = Number(s.created_at_ms ?? s.createdAtMs) || 0;
    if (createdAtMs <= 0) continue;
    const dk =
      typeof s.date_key === 'string' && s.date_key
        ? s.date_key
        : computeBstDateKey(createdAtMs);
    if (dk !== todayKey) continue;

    totalCoins += 1;
    if (metrics.status === 'WIN_10') gainers10Count += 1;
    else if (metrics.status === 'LOSS_5') lossCount += 1;
    else if (metrics.status === 'BE_SL_HIT') beCount += 1;
    else pendingCount += 1;
  }

  return {
    id: 'summary',
    dateKey: todayKey,
    totalCoins,
    gainers10Count,
    lossCount,
    beCount,
    pendingCount,
    totalSignalsAllTime: totalAllCrypto,
    activeSignalsCount,
    tpHitCount,
    slHitCount,
    beHitCount,
    winRatePct: computeStrictWinRatePct(gainers10Count, lossCount),
    netRoiPct: Number(cumulativeNetRoiPct.toFixed(2)),
    sharedFeed: true,
    ownerId: 'classic_scanner_bot',
    updatedAtMs: Date.now(),
    fromCache: false,
  };
}

export async function autoCloseSignalInSupabase(params: {
  signalId: string;
  status: 'WIN_10' | 'LOSS_5';
  closeReason: 'NET_TP_10' | 'NET_SL_5';
  netRoiPct: number;
  closedPrice: number;
  closedAtMs?: number;
}): Promise<{ ok: boolean; error?: string; row?: Record<string, unknown> }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return { ok: false, error: 'Supabase is not configured on the server.' };
  const nowMs = params.closedAtMs && Number.isFinite(params.closedAtMs) ? params.closedAtMs : Date.now();
  const isWin = params.status === 'WIN_10';
  const lockedRoi = isWin
    ? Number(Math.max(10.0, params.netRoiPct).toFixed(2))
    : -5.0;
  const patch: Record<string, unknown> = {
    signal_status: params.status,
    status: params.status,
    close_reason: params.closeReason,
    sl_trailed_to_breakeven: false,
    roi_pct: lockedRoi,
    final_roi_pct: lockedRoi,
    net_roi_pct: lockedRoi,
    closed_price: params.closedPrice,
    closed_at: nowMs,
    tp1_hit: isWin,
    roi_10_hit: isWin,
    ...(isWin ? { tp1_hit_at: nowMs, roi_10_hit_at: nowMs } : { sl_hit_at: nowMs, sl_hit_price: params.closedPrice }),
    updated_at: new Date().toISOString(),
  };

  const [acsbRes, historyRes] = await Promise.all([
    upsertSignalToTable(supabase, 'acsb_signals', patch, {
      updateOnly: true,
      signalId: params.signalId,
    }),
    upsertSignalToTable(supabase, 'signals_history', patch, {
      updateOnly: true,
      signalId: params.signalId,
    }),
  ]);

  if (!acsbRes.ok && !acsbRes.tableMissing && !historyRes.ok && !historyRes.tableMissing) {
    return { ok: false, error: acsbRes.error || historyRes.error };
  }
  const data = acsbRes.row || historyRes.row || null;

  // Also sync closed outcome immediately to public.trades_portfolio so legacy external workers
  // cannot later close the row at a wider stop_loss (-9.5% to -11.5% SL_HIT).
  const portfolioPatch: Record<string, unknown> = {
    hit_10_pct_roi: isWin,
    sl_hit_before_10: !isWin,
    summary_bucket: isWin ? 'WIN' : 'LOSS',
    exit_price: params.closedPrice,
    roi_pct: lockedRoi,
    final_roi_pct: lockedRoi,
    close_reason: params.closeReason,
    closed_at_ms: nowMs,
    updated_at: new Date().toISOString(),
    ...(!isWin ? { stop_loss: params.closedPrice } : {}),
  };
  let tpPatch = { ...portfolioPatch };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (Object.keys(tpPatch).length === 0) break;
    const tpRes = await supabase
      .from('trades_portfolio')
      .update(tpPatch)
      .eq('signal_id', params.signalId);
    if (!tpRes.error) break;
    if (!isMissingSupabaseSchemaError(tpRes.error)) break;
    const missingCol = extractMissingSupabaseColumnName(tpRes.error);
    if (missingCol && missingCol in tpPatch) {
      delete tpPatch[missingCol];
      continue;
    }
    break;
  }

  return { ok: true, row: data || undefined };
}

export interface SupabaseClaimAcquireResult {
  acquired: boolean;
  reason: string;
  signalId: string;
  ownerSource?: string;
  fenceToken?: number;
  dbError?: string;
}

export interface SupabaseClaimDispatchOutcome {
  mode: 'CLAIM_FIRST' | 'SHADOW';
  dispatched: boolean;
  outcomeStatus?: 'SENT' | 'FAILED' | 'PENDING';
  telegramMessageId?: number;
  telegramError?: string | null;
  claimResult: SupabaseClaimAcquireResult;
  finalized?: boolean;
  finalizeReason?: string;
}

export function validateClassicScannerWrite(params: {
  signalId?: string;
  symbol?: string;
  ownerSource?: string;
  source?: string;
  ownerId?: string;
  recommendedLeverage?: number;
  slTrailedToBreakeven?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  const cleanId = String(params.signalId || '').trim().toLowerCase();
  const cleanSource = String(params.source || params.ownerSource || '').trim().toUpperCase();
  const cleanOwnerSource = String(params.ownerSource || '').trim().toUpperCase();
  const cleanOwnerId = String(params.ownerId || '').trim().toLowerCase();
  const cleanSymbol = String(params.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (
    cleanSource === 'CLOUD_SCANNER' ||
    cleanOwnerSource === 'CLOUD_SCANNER' ||
    cleanOwnerId === 'cloud_scanner_bot' ||
    cleanId.startsWith('cloud_')
  ) {
    return { ok: false, reason: 'CLOUD_SCANNER_DISABLED' };
  }

  if (
    cleanSource === 'AUTO_SCANNER' ||
    cleanOwnerSource === 'AUTO_SCANNER' ||
    cleanSource === 'LIVE_SCANNER' ||
    cleanOwnerSource === 'LIVE_SCANNER'
  ) {
    return { ok: false, reason: 'LEGACY_CLIENT_SCANNER_DISABLED' };
  }

  if (cleanSymbol && !isValidCryptoTicker(cleanSymbol)) {
    return { ok: false, reason: 'TRADFI_OR_NON_CRYPTO_BLOCKED' };
  }

  if (
    typeof params.recommendedLeverage === 'number' &&
    Number.isFinite(params.recommendedLeverage) &&
    params.recommendedLeverage > MAX_TRADE_LEVERAGE
  ) {
    return { ok: false, reason: 'LEVERAGE_EXCEEDS_5X_CAP' };
  }

  if (params.slTrailedToBreakeven === true) {
    return { ok: false, reason: 'BREAKEVEN_TRAILING_DISABLED' };
  }

  return { ok: true };
}

export async function acquireSupabaseClaim(params: {
  supabase: SupabaseClient;
  signalId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  ownerSource: string;
  claimTtlMs?: number;
  failedRetryCooldownMs?: number;
  nowMs?: number;
}): Promise<SupabaseClaimAcquireResult> {
  const {
    supabase,
    signalId,
    symbol,
    direction,
    ownerSource,
    claimTtlMs = 120_000,
    failedRetryCooldownMs = 60_000,
    nowMs = Date.now(),
  } = params;

  const policyCheck = validateClassicScannerWrite({ signalId, symbol, ownerSource });
  if (!policyCheck.ok) {
    return {
      acquired: false,
      reason: policyCheck.reason,
      signalId,
      ownerSource,
    };
  }

  const { data, error } = await supabase.rpc('acquire_signal_dispatch_claim', {
    p_signal_id: signalId,
    p_symbol: symbol,
    p_direction: direction,
    p_owner_source: ownerSource,
    p_now_ms: nowMs,
    p_claim_ttl_ms: claimTtlMs,
    p_failed_retry_cooldown_ms: failedRetryCooldownMs,
  });

  if (!error && data && typeof data === 'object') {
    const res = data as Record<string, unknown>;
    return {
      acquired: Boolean(res.acquired),
      reason: String(res.reason || (res.acquired ? 'NEW_CLAIM' : 'SKIPPED')),
      signalId,
      ownerSource: typeof res.ownerSource === 'string' ? res.ownerSource : ownerSource,
      fenceToken: typeof res.fenceToken === 'number' ? res.fenceToken : 1,
    };
  }

  if (error) {
    const isMissingRpc =
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      /acquire_signal_dispatch_claim/i.test(error.message || '');
    if (!isMissingRpc) {
      return {
        acquired: false,
        reason: 'DB_ERROR',
        signalId,
        dbError: error.message,
      };
    }

    const { error: insErr } = await supabase.from('signal_dispatch_claims').insert({
      signal_id: signalId,
      symbol: symbol.toUpperCase(),
      direction: direction.toUpperCase(),
      owner_source: ownerSource.toUpperCase(),
      claim_status: 'SENDING',
      acquired_at_ms: nowMs,
      updated_at_ms: nowMs,
      expires_at_ms: nowMs + claimTtlMs,
      fence_token: 1,
    });
    if (insErr) {
      if (insErr.code === '23505' || /duplicate key/i.test(insErr.message || '')) {
        return { acquired: false, reason: 'ALREADY_CLAIMED', signalId };
      }
      if (isMissingSupabaseSchemaError(insErr)) {
        warnOnceSchemaMissing(
          'signal_dispatch_claims_missing',
          `Table public.signal_dispatch_claims is not in Supabase yet (${insErr.message}). Falling back to signals_history primary-key deduplication.`
        );
        return { acquired: true, reason: 'PK_FALLBACK', signalId, ownerSource, fenceToken: 1 };
      }
      return { acquired: false, reason: 'DB_ERROR', signalId, dbError: insErr.message };
    }
    return { acquired: true, reason: 'NEW_CLAIM_FALLBACK', signalId, ownerSource, fenceToken: 1 };
  }

  return { acquired: false, reason: 'DB_ERROR', signalId, dbError: 'Empty RPC response' };
}

export async function finalizeSupabaseClaim(params: {
  supabase: SupabaseClient;
  signalId: string;
  ownerSource: string;
  fenceToken: number;
  outcomeStatus: 'SENT' | 'FAILED' | 'PENDING';
  telegramMessageId?: number;
  nowMs?: number;
}): Promise<{ finalized: boolean; reason?: string }> {
  const { supabase, signalId, ownerSource, fenceToken, outcomeStatus, telegramMessageId, nowMs = Date.now() } = params;
  const { data, error } = await supabase.rpc('finalize_signal_dispatch_claim', {
    p_signal_id: signalId,
    p_owner_source: ownerSource,
    p_fence_token: fenceToken,
    p_outcome_status: outcomeStatus,
    p_telegram_message_id: telegramMessageId ?? null,
    p_now_ms: nowMs,
  });

  if (!error && data && typeof data === 'object') {
    const res = data as Record<string, unknown>;
    return {
      finalized: Boolean(res.finalized),
      reason: typeof res.reason === 'string' ? res.reason : undefined,
    };
  }

  if (error) {
    const { error: upErr } = await supabase
      .from('signal_dispatch_claims')
      .update({
        claim_status: outcomeStatus,
        telegram_message_id: telegramMessageId ?? null,
        updated_at_ms: nowMs,
        updated_at: new Date().toISOString(),
      })
      .eq('signal_id', signalId)
      .eq('owner_source', ownerSource.toUpperCase());
    if (upErr) {
      return { finalized: false, reason: upErr.message };
    }
    return { finalized: true, reason: 'DIRECT_UPDATE_FALLBACK' };
  }
  return { finalized: false, reason: 'EMPTY_RPC_RESPONSE' };
}

export async function hasRecentOrOpenSymbolTradeInSupabase(params: {
  supabase: SupabaseClient;
  symbol: string;
  windowMs?: number;
  nowMs?: number;
}): Promise<{ blocked: boolean; reason: string }> {
  const { supabase, symbol, windowMs = DUPLICATE_SYMBOL_WINDOW_MS, nowMs = Date.now() } = params;
  const normalized = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized) return { blocked: true, reason: 'INVALID_SYMBOL' };
  const cutoffMs = nowMs - Math.max(0, windowMs);

  // 1) Check acsb_signals and signals_history for any trade created within the last 4 hours OR still open/active
  for (const tableName of SIGNAL_SYNC_TABLES) {
    if (cachedMissingTables.has(tableName)) continue;
    try {
      const recentSig = await supabase
        .from(tableName)
        .select('id,created_at_ms')
        .eq('symbol', normalized)
        .gte('created_at_ms', cutoffMs)
        .limit(1);
      if (!recentSig.error && Array.isArray(recentSig.data) && recentSig.data.length > 0) {
        return { blocked: true, reason: 'RECENT_SIGNAL_4H' };
      }

      const openSig = await supabase
        .from(tableName)
        .select('id,signal_status')
        .eq('symbol', normalized)
        .in('signal_status', ['ACTIVE', 'PENDING'])
        .limit(1);
      if (!openSig.error && Array.isArray(openSig.data) && openSig.data.length > 0) {
        return { blocked: true, reason: 'OPEN_SIGNAL_EXISTS' };
      }
    } catch {
      // Continue to next table / trades_portfolio check
    }
  }

  // 2) Check trades_portfolio for any trade created within the last 4 hours OR still open/unclosed
  try {
    const recentTrade = await supabase
      .from('trades_portfolio')
      .select('id,created_at_ms')
      .eq('symbol', normalized)
      .gte('created_at_ms', cutoffMs)
      .limit(1);
    if (!recentTrade.error && Array.isArray(recentTrade.data) && recentTrade.data.length > 0) {
      return { blocked: true, reason: 'RECENT_PORTFOLIO_TRADE_4H' };
    }

    const openTrade = await supabase
      .from('trades_portfolio')
      .select('id')
      .eq('symbol', normalized)
      .eq('hit_10_pct_roi', false)
      .eq('sl_hit_before_10', false)
      .is('closed_at_ms', null)
      .limit(1);
    if (!openTrade.error && Array.isArray(openTrade.data) && openTrade.data.length > 0) {
      return { blocked: true, reason: 'OPEN_PORTFOLIO_TRADE_EXISTS' };
    }
  } catch {
    // Table may not exist in older schemas
  }

  return { blocked: false, reason: 'CLEAR' };
}

export async function executeSupabaseClaimFirstDispatch(params: {
  supabase: SupabaseClient;
  signalId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  ownerSource: string;
  signalRow: Record<string, unknown>;
  claimTtlMs?: number;
  failedRetryCooldownMs?: number;
  shadowMode?: boolean;
  sendTelegram: () => Promise<{ status: 'SENT' | 'FAILED' | 'PENDING'; messageId?: number }>;
}): Promise<SupabaseClaimDispatchOutcome> {
  const {
    supabase,
    signalId,
    symbol,
    direction,
    ownerSource,
    signalRow,
    claimTtlMs,
    failedRetryCooldownMs,
    shadowMode = false,
    sendTelegram,
  } = params;

  if (shadowMode) {
    return {
      mode: 'SHADOW',
      dispatched: false,
      claimResult: { acquired: false, reason: 'SHADOW_MODE', signalId, ownerSource },
    };
  }

  const rowPolicy = validateClassicScannerWrite({
    signalId,
    symbol,
    ownerSource,
    source: typeof signalRow.source === 'string' ? signalRow.source : undefined,
    ownerId: typeof signalRow.owner_id === 'string' ? signalRow.owner_id : undefined,
    recommendedLeverage: Number(signalRow.recommended_leverage),
    slTrailedToBreakeven: Boolean(signalRow.sl_trailed_to_breakeven),
  });
  if (!rowPolicy.ok) {
    return {
      mode: 'CLAIM_FIRST',
      dispatched: false,
      claimResult: { acquired: false, reason: rowPolicy.reason, signalId, ownerSource },
    };
  }

  const dupCheck = await hasRecentOrOpenSymbolTradeInSupabase({ supabase, symbol });
  if (dupCheck.blocked) {
    return {
      mode: 'CLAIM_FIRST',
      dispatched: false,
      claimResult: { acquired: false, reason: dupCheck.reason, signalId, ownerSource },
    };
  }

  const claimResult = await acquireSupabaseClaim({
    supabase,
    signalId,
    symbol,
    direction,
    ownerSource,
    claimTtlMs,
    failedRetryCooldownMs,
  });

  if (!claimResult.acquired) {
    return {
      mode: 'CLAIM_FIRST',
      dispatched: false,
      claimResult,
    };
  }

  const usePkFallbackInsert = claimResult.reason === 'PK_FALLBACK';

  const [acsbIns, historyIns] = await Promise.all([
    upsertSignalToTable(supabase, 'acsb_signals', signalRow, {
      insertOnlyIgnoreDuplicates: usePkFallbackInsert,
      signalId,
    }),
    upsertSignalToTable(supabase, 'signals_history', signalRow, {
      insertOnlyIgnoreDuplicates: usePkFallbackInsert,
      signalId,
    }),
  ]);

  const anyInsertedOk = acsbIns.ok || historyIns.ok;
  const anyDuplicateKey = Boolean(acsbIns.duplicateKey || historyIns.duplicateKey);

  if (!anyInsertedOk) {
    if (usePkFallbackInsert && anyDuplicateKey) {
      return {
        mode: 'CLAIM_FIRST',
        dispatched: false,
        claimResult: { ...claimResult, acquired: false, reason: 'ALREADY_CLAIMED_BY_PK' },
      };
    }
    const errMsg = acsbIns.error || historyIns.error || 'acsb_signals / signals_history insert failed';
    if (!usePkFallbackInsert) {
      await finalizeSupabaseClaim({
        supabase,
        signalId,
        ownerSource,
        fenceToken: claimResult.fenceToken ?? 1,
        outcomeStatus: 'FAILED',
      });
    }
    return {
      mode: 'CLAIM_FIRST',
      dispatched: false,
      outcomeStatus: 'FAILED',
      telegramError: `acsb_signals insert error: ${errMsg}`,
      claimResult: { ...claimResult, dbError: errMsg },
      finalized: false,
      finalizeReason: errMsg,
    };
  }

  let outcomeStatus: 'SENT' | 'FAILED' | 'PENDING' = 'FAILED';
  let telegramMessageId: number | undefined;
  let telegramError: string | null = null;
  try {
    const tg = await sendTelegram();
    outcomeStatus = tg.status;
    telegramMessageId = tg.messageId;
  } catch (err) {
    outcomeStatus = 'FAILED';
    telegramError = err instanceof Error ? err.message : String(err);
  }

  if (outcomeStatus !== 'PENDING') {
    const tgPatch = {
      telegram_status: outcomeStatus,
      telegram_message_id: telegramMessageId ?? null,
      new_alert_sent: outcomeStatus === 'SENT',
      updated_at: new Date().toISOString(),
    };
    await Promise.all([
      upsertSignalToTable(supabase, 'acsb_signals', tgPatch, { updateOnly: true, signalId }),
      upsertSignalToTable(supabase, 'signals_history', tgPatch, { updateOnly: true, signalId }),
    ]);
  }

  const finalize = usePkFallbackInsert
    ? { finalized: true, reason: 'PK_FALLBACK' }
    : await finalizeSupabaseClaim({
        supabase,
        signalId,
        ownerSource,
        fenceToken: claimResult.fenceToken ?? 1,
        outcomeStatus,
        telegramMessageId,
      });

  return {
    mode: 'CLAIM_FIRST',
    dispatched: outcomeStatus === 'SENT',
    outcomeStatus,
    telegramMessageId,
    telegramError,
    claimResult,
    finalized: finalize.finalized,
    finalizeReason: finalize.reason,
  };
}

export async function fetchWeightsFromSupabase(): Promise<Record<string, Record<string, unknown>>> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('indicator_weights')
    .select('*')
    .eq('shared_feed', true)
    .limit(100);
  if (error) {
    if (isMissingSupabaseSchemaError(error)) {
      warnOnceSchemaMissing('indicator_weights_missing', `Table public.indicator_weights is not in Supabase yet (${error.message}).`);
      return {};
    }
    console.error('[ServerSupabase] Failed to fetch indicator_weights:', error.message);
    return {};
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const row of data || []) {
    const id = String(row.indicator_id || '');
    if (!id) continue;
    out[id] = {
      indicatorId: id,
      wins: Number(row.wins) || 0,
      losses: Number(row.losses) || 0,
      falseVetoes: Number(row.false_vetoes) || 0,
      correctVetoes: Number(row.correct_vetoes) || 0,
      historicalWinRatePct: Number(row.historical_win_rate_pct) || 65,
      regimeFitPct: Number(row.regime_fit_pct) || 68,
      hybridWeightScore: Number(row.hybrid_weight_score) || 66,
      falseVetoRatePct: Number(row.false_veto_rate_pct) || 0,
      needsCalibration: Boolean(row.needs_calibration),
      voteWeight: Number(row.vote_weight) || 1.0,
    };
  }
  return out;
}

export async function upsertWeightsToSupabase(
  weightsMap: Record<string, Record<string, unknown>>
): Promise<{ synced: number; error?: string }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return { synced: 0 };

  const rows = Object.entries(weightsMap)
    .slice(0, 100)
    .map(([key, item]) => {
      const id = String(item.indicatorId || key).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      return {
        indicator_id: id,
        wins: Math.min(1_000_000, Math.max(0, Math.round(Number(item.wins) || 0))),
        losses: Math.min(1_000_000, Math.max(0, Math.round(Number(item.losses) || 0))),
        false_vetoes: Math.min(1_000_000, Math.max(0, Math.round(Number(item.falseVetoes) || 0))),
        correct_vetoes: Math.min(1_000_000, Math.max(0, Math.round(Number(item.correctVetoes) || 0))),
        historical_win_rate_pct: Math.min(100, Math.max(0, Number(item.historicalWinRatePct) || 65)),
        regime_fit_pct: Math.min(100, Math.max(0, Number(item.regimeFitPct) || 68)),
        hybrid_weight_score: Math.min(100, Math.max(0, Number(item.hybridWeightScore) || 66)),
        false_veto_rate_pct: Math.min(100, Math.max(0, Number(item.falseVetoRatePct) || 0)),
        needs_calibration: Boolean(item.needsCalibration),
        vote_weight: Math.min(5.0, Math.max(0.5, Number(item.voteWeight) || 1.0)),
        shared_feed: true,
        owner_id: 'server_scanner_bot',
        updated_at: new Date().toISOString(),
      };
    });

  if (!rows.length) return { synced: 0 };
  const { error } = await supabase.from('indicator_weights').upsert(rows, { onConflict: 'indicator_id' });
  if (error) {
    if (isMissingSupabaseSchemaError(error)) {
      warnOnceSchemaMissing('indicator_weights_missing', `Table public.indicator_weights is not in Supabase yet (${error.message}).`);
      return { synced: 0 };
    }
    console.error('[ServerSupabase] Failed to upsert indicator_weights:', error.message);
    return { synced: 0, error: error.message };
  }
  return { synced: rows.length };
}

export async function saveDeviceTokenToSupabase(params: {
  id: string;
  token: string;
  enabled: boolean;
  platform?: string;
  userAgent?: string;
  ownerId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return { ok: false, error: 'Supabase is not configured on the server.' };
  const { error } = await supabase.from('device_tokens').upsert(
    {
      id: params.id,
      token: params.token,
      enabled: params.enabled,
      platform: (params.platform || 'Web Push').slice(0, 64),
      user_agent: (params.userAgent || '').slice(0, 240),
      owner_id: (params.ownerId || 'browser').slice(0, 128),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) {
    console.error('[ServerSupabase] Failed to upsert device_tokens:', error.message);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

function deriveBstHour(tsMs: number): number {
  const safe = Number.isFinite(tsMs) && tsMs > 0 ? tsMs : Date.now();
  return new Date(safe + BST_OFFSET_MS).getUTCHours();
}

function buildSnapshotFromSignalRow(row: Record<string, unknown>): Record<string, unknown> {
  const dir = String(row.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const entryPrice = Number(row.entry_price) || 0;
  const rsi14 = Number(row.rsi14);
  const adx14 = Number(row.adx14);
  const volumeRatio = Number(row.volume_ratio);
  const ema20Stretch = Number(row.ema20_stretch_pct);
  const htfBias = typeof row.htf_bias === 'string' && row.htf_bias ? row.htf_bias : dir;
  const regime = typeof row.regime === 'string' && row.regime ? row.regime : 'TRENDING';
  const smcReason = typeof row.smc_reason === 'string' ? row.smc_reason : '';

  const snapshot: Record<string, unknown> = {};
  if (
    row.indicators_snapshot &&
    typeof row.indicators_snapshot === 'object' &&
    !Array.isArray(row.indicators_snapshot)
  ) {
    Object.assign(snapshot, row.indicators_snapshot as Record<string, unknown>);
  }
  if (!snapshot.rsi_14 && Number.isFinite(rsi14) && rsi14 > 0) {
    snapshot.rsi_14 = {
      name: 'RSI (14)',
      decision: rsi14 > 65 ? (dir === 'LONG' ? 'LONG' : 'SHORT') : rsi14 < 35 ? (dir === 'SHORT' ? 'SHORT' : 'LONG') : dir,
      value: `RSI ${rsi14.toFixed(1)}`,
      reason: `Entry RSI(14) = ${rsi14.toFixed(1)} (${regime})`,
    };
  }
  if (!snapshot.adx_filter && Number.isFinite(adx14) && adx14 > 0) {
    snapshot.adx_filter = {
      name: 'ADX (14) Trend Strength',
      decision: dir,
      value: `ADX ${adx14.toFixed(1)}`,
      reason: `ADX(14) = ${adx14.toFixed(1)} (${adx14 >= 25 ? 'Strong trend' : 'Weak/ranging trend'})`,
    };
  }
  if (!snapshot.vwap_vol && Number.isFinite(volumeRatio) && volumeRatio > 0) {
    snapshot.vwap_vol = {
      name: 'Volume / VWAP Ratio',
      decision: dir,
      value: `${volumeRatio.toFixed(2)}x`,
      reason: `Volume Ratio ${volumeRatio.toFixed(2)}x avg 20-SMA`,
    };
  }
  if (!snapshot.ema_ribbon && Number.isFinite(ema20Stretch)) {
    snapshot.ema_ribbon = {
      name: 'EMA Ribbon (20 / 50 / 200)',
      decision: htfBias === 'BULLISH' ? 'LONG' : htfBias === 'BEARISH' ? 'SHORT' : dir,
      value: `EMA20 stretch ${ema20Stretch.toFixed(2)}%`,
      reason: `HTF Bias ${htfBias}, EMA20 stretch ${ema20Stretch.toFixed(2)}%`,
    };
  }
  if (!snapshot.supertrend) {
    snapshot.supertrend = {
      name: 'Supertrend (10, 3)',
      decision: dir,
      value: regime,
      reason: smcReason ? smcReason.slice(0, 120) : `${regime} trend alignment @ ${entryPrice}`,
    };
  }
  if (!snapshot.smc_structure) {
    snapshot.smc_structure = {
      name: 'SMC Structure (BOS / CHoCH)',
      decision: dir,
      value: `HTF ${htfBias}`,
      reason: smcReason ? smcReason.slice(0, 120) : `Saved signal structure (${dir}, ${htfBias})`,
    };
  }
  return snapshot;
}

function mapSignalRowToForensicPair(row: Record<string, unknown>): {
  trade: Record<string, unknown>;
  signal: Record<string, unknown>;
} | null {
  const id = String(row.id || row.signal_id || '');
  const symbol = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!id || !isValidCryptoUsdtSymbol(symbol)) return null;
  const direction = String(row.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const entryPrice = Number(row.entry_price) || 0;
  const stopLoss = Number(row.stop_loss) || 0;
  const tp1 = Number(row.tp1) || 0;
  const leverage = Number(row.recommended_leverage ?? row.leverage) || 5;
  const confidence = Number(row.score ?? row.confidence) || 0;
  const createdAtMs = Number(row.created_at_ms) || 0;
  const closedAtMs = Number(row.closed_at ?? row.closed_at_ms) || null;
  const dateKey =
    typeof row.date_key === 'string' && row.date_key
      ? row.date_key
      : computeBstDateKey(createdAtMs);
  const peakRoi = Number(row.peak_roi_pct) || 0;
  const slTrailed = Boolean(row.sl_trailed_to_breakeven);
  const finalRoiRaw = row.final_roi_pct ?? row.net_roi_pct;
  const finalRoiVal = finalRoiRaw !== null && finalRoiRaw !== undefined ? Number(finalRoiRaw) : NaN;

  const metrics = calculateTradeMetrics({
    entryPrice,
    currentPrice: Number(row.live_price) > 0 ? Number(row.live_price) : undefined,
    direction,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
    closedPrice: Number(row.closed_price) > 0 ? Number(row.closed_price) : undefined,
    status: row.status ?? row.signal_status,
    closeReason: row.close_reason,
    slTrailedToBreakeven: slTrailed,
    roi10Hit: Boolean(row.roi_10_hit ?? row.hit_10_pct_roi ?? row.tp1_hit),
    lockedNetRoiPct: Number.isFinite(finalRoiVal) ? finalRoiVal : undefined,
  });

  const hit10 = metrics.status === 'WIN_10';
  const slBefore10 = metrics.status === 'LOSS_5';
  const summaryBucket = hit10 ? 'WIN' : slBefore10 ? 'LOSS' : metrics.status === 'BE_SL_HIT' ? 'BE' : 'PENDING';
  const snapshot = buildSnapshotFromSignalRow(row);

  const signal: Record<string, unknown> = {
    id,
    signal_id: id,
    symbol,
    direction,
    timeframe: String(row.timeframe || '15M'),
    entry_price: entryPrice,
    stop_loss: stopLoss,
    tp1,
    recommended_leverage: leverage,
    confluence_score: confidence,
    smc_reason: typeof row.smc_reason === 'string' ? row.smc_reason : null,
    adx14: row.adx14 !== null && row.adx14 !== undefined ? Number(row.adx14) : null,
    rsi14: row.rsi14 !== null && row.rsi14 !== undefined ? Number(row.rsi14) : null,
    volume_ratio: row.volume_ratio !== null && row.volume_ratio !== undefined ? Number(row.volume_ratio) : null,
    ema20_stretch_pct: row.ema20_stretch_pct !== null && row.ema20_stretch_pct !== undefined ? Number(row.ema20_stretch_pct) : null,
    htf_bias: typeof row.htf_bias === 'string' ? row.htf_bias : null,
    regime: typeof row.regime === 'string' ? row.regime : null,
    indicators_snapshot: snapshot,
    date_key: dateKey,
    entry_hour_bst: deriveBstHour(createdAtMs),
    created_at_ms: createdAtMs,
  };

  const trade: Record<string, unknown> = {
    id,
    signal_id: id,
    symbol,
    direction,
    entry_price: entryPrice,
    exit_price: metrics.closedPrice,
    stop_loss: stopLoss,
    recommended_leverage: leverage,
    confluence_score: confidence,
    hit_10_pct_roi: hit10,
    sl_hit_before_10: slBefore10,
    summary_bucket: summaryBucket,
    roi_pct: metrics.netRoiPct,
    peak_roi_pct: peakRoi,
    final_roi_pct: metrics.lockedNetRoiPct,
    close_reason: metrics.closeReason,
    root_cause: typeof row.sl_hit_reason_summary === 'string' ? row.sl_hit_reason_summary : null,
    date_key: dateKey,
    created_at_ms: createdAtMs,
    closed_at_ms: closedAtMs,
  };

  return { trade, signal };
}

export async function fetchForensicAuditFromSupabase(): Promise<{
  configured: boolean;
  ok: boolean;
  dataSource: 'DEDICATED_TABLES' | 'SIGNALS_HISTORY_FALLBACK' | 'EMPTY';
  schemaMissing: boolean;
  trades: Record<string, unknown>[];
  signalsHistory: Record<string, unknown>[];
  postmortemLogs: Record<string, unknown>[];
  warning?: string;
  error?: string;
}> {
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return {
      configured: false,
      ok: false,
      dataSource: 'EMPTY',
      schemaMissing: false,
      trades: [],
      signalsHistory: [],
      postmortemLogs: [],
      error: 'Supabase is not configured on the server.',
    };
  }

  let schemaMissing = false;
  let warning: string | undefined;

  const [tradesRes, acsbRes, historyRes, logsRes] = await Promise.all([
    supabase.from('trades_portfolio').select('*').order('created_at_ms', { ascending: false }).limit(2000),
    supabase.from('acsb_signals').select('*').order('created_at_ms', { ascending: false }).limit(2000),
    supabase.from('signals_history').select('*').order('created_at_ms', { ascending: false }).limit(2000),
    supabase.from('postmortem_logs').select('*').order('created_at', { ascending: false }).limit(200),
  ]);

  const tradesMissing = Boolean(tradesRes.error && isMissingSupabaseSchemaError(tradesRes.error));
  const acsbMissing = Boolean(acsbRes.error && isMissingSupabaseSchemaError(acsbRes.error));
  const historyMissing = Boolean(historyRes.error && isMissingSupabaseSchemaError(historyRes.error));
  const logsMissing = Boolean(logsRes.error && isMissingSupabaseSchemaError(logsRes.error));

  if (tradesMissing || (acsbMissing && historyMissing) || logsMissing) {
    schemaMissing = true;
    warning =
      'Some forensic tables are missing; run supabase/migrations/20261223000000_signals_history_unified.sql in Supabase SQL Editor.';
    warnOnceSchemaMissing('aibot_forensic_tables', warning);
  }

  const postmortemLogs = !logsRes.error && Array.isArray(logsRes.data)
    ? (logsRes.data as Record<string, unknown>[])
    : [];

  const dedicatedTrades = !tradesRes.error && Array.isArray(tradesRes.data)
    ? (tradesRes.data as Record<string, unknown>[])
    : [];

  // Merge acsb_signals + signals_history by id (acsb_signals primary)
  const mergedHistoryMap = new Map<string, Record<string, unknown>>();
  for (const row of (!historyRes.error && Array.isArray(historyRes.data) ? historyRes.data : []) as Record<string, unknown>[]) {
    const rid = String(row.id || row.signal_id || '').trim();
    if (rid) mergedHistoryMap.set(rid, row);
  }
  for (const row of (!acsbRes.error && Array.isArray(acsbRes.data) ? acsbRes.data : []) as Record<string, unknown>[]) {
    const rid = String(row.id || row.signal_id || '').trim();
    if (rid) {
      const existing = mergedHistoryMap.get(rid);
      mergedHistoryMap.set(rid, existing ? { ...existing, ...row } : row);
    }
  }
  const dedicatedHistory = Array.from(mergedHistoryMap.values()).sort(
    (a, b) => (Number(b.created_at_ms) || 0) - (Number(a.created_at_ms) || 0)
  );

  if (!tradesMissing && (!acsbMissing || !historyMissing) && dedicatedTrades.length > 0) {
    return {
      configured: true,
      ok: true,
      dataSource: 'DEDICATED_TABLES',
      schemaMissing,
      trades: dedicatedTrades,
      signalsHistory: dedicatedHistory,
      postmortemLogs,
      warning,
    };
  }

  if (acsbRes.error && historyRes.error) {
    return {
      configured: true,
      ok: false,
      dataSource: 'EMPTY',
      schemaMissing,
      trades: [],
      signalsHistory: [],
      postmortemLogs,
      warning,
      error: acsbRes.error.message || historyRes.error.message,
    };
  }

  const mappedTrades: Record<string, unknown>[] = [];
  const mappedHistory: Record<string, unknown>[] = [];
  for (const r of dedicatedHistory) {
    const pair = mapSignalRowToForensicPair(r);
    if (!pair) continue;
    mappedTrades.push(pair.trade);
    mappedHistory.push(pair.signal);
  }

  return {
    configured: true,
    ok: true,
    dataSource: mappedTrades.length > 0 ? 'SIGNALS_HISTORY_FALLBACK' : 'EMPTY',
    schemaMissing,
    trades: mappedTrades,
    signalsHistory: mappedHistory,
    postmortemLogs,
    warning:
      warning ||
      (mappedTrades.length > 0 && dedicatedTrades.length === 0
        ? 'Showing read-only forensic data mapped from public.acsb_signals / public.signals_history.'
        : undefined),
  };
}

export async function fetchPostmortemLogsFromSupabase(): Promise<{
  ok: boolean;
  logs: Record<string, unknown>[];
  schemaMissing?: boolean;
  error?: string;
}> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return { ok: false, logs: [], error: 'Supabase is not configured on the server.' };
  const { data, error } = await supabase
    .from('postmortem_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    if (isMissingSupabaseSchemaError(error)) {
      warnOnceSchemaMissing('postmortem_logs_missing', `Table public.postmortem_logs is missing (${error.message}).`);
      return { ok: true, logs: [], schemaMissing: true };
    }
    return { ok: false, logs: [], error: error.message };
  }
  return { ok: true, logs: (data || []) as Record<string, unknown>[] };
}

export async function savePostmortemLogToSupabase(params: {
  symbol: string;
  outcome: string;
  root_cause: string;
  full_report: string;
  intent?: string;
  date_filter?: string;
  created_at?: string;
}): Promise<{ ok: boolean; log?: Record<string, unknown>; schemaMissing?: boolean; error?: string }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return { ok: false, error: 'Supabase is not configured on the server.' };

  const row = {
    id: `pm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    symbol: String(params.symbol || 'ALL_SL').trim().slice(0, 64),
    outcome: String(params.outcome || 'SL_AUDIT').trim().slice(0, 64),
    root_cause: String(params.root_cause || '').trim().slice(0, 1000),
    full_report: String(params.full_report || '').trim().slice(0, 100000),
    intent: params.intent ? String(params.intent).slice(0, 64) : null,
    date_filter: params.date_filter ? String(params.date_filter).slice(0, 32) : null,
    created_at: params.created_at || new Date().toISOString(),
  };

  if (!row.symbol || !row.full_report) {
    return { ok: false, error: 'symbol and full_report are required.' };
  }

  const { data, error } = await supabase.from('postmortem_logs').insert(row).select('*').single();
  if (error) {
    if (isMissingSupabaseSchemaError(error)) {
      return {
        ok: false,
        schemaMissing: true,
        error:
          'Table public.postmortem_logs does not exist yet. Run supabase/migrations/20261223000000_signals_history_unified.sql in Supabase SQL Editor.',
      };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true, log: data as Record<string, unknown> };
}

export async function fetchTodayTradesPortfolioSummary(
  nowMs: number = Date.now()
): Promise<{
  configured: boolean;
  ok: boolean;
  schemaMissing?: boolean;
  summary: TradesPortfolioSummaryResult;
  error?: string;
}> {
  const empty = computeTodayTradesPortfolioSummary([], nowMs);
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return {
      configured: false,
      ok: false,
      summary: empty,
      error: 'Supabase is not configured on the server.',
    };
  }

  const { dateKey, dayStartMs } = getBstDayBoundsServer(nowMs);
  const { data, error } = await supabase
    .from('trades_portfolio')
    .select('id,signal_id,symbol,hit_10_pct_roi,sl_hit_before_10,final_roi_pct,closed_at_ms,created_at_ms,date_key,updated_at')
    .or(`date_key.eq.${dateKey},created_at_ms.gte.${dayStartMs}`)
    .order('created_at_ms', { ascending: false })
    .limit(5000);

  if (error) {
    const schemaMissing = isMissingSupabaseSchemaError(error);
    if (schemaMissing) {
      warnOnceSchemaMissing('trades_portfolio_summary', 'Table public.trades_portfolio is missing.');
    }
    return {
      configured: true,
      ok: false,
      schemaMissing,
      summary: empty,
      error: error.message,
    };
  }

  const summary = computeTodayTradesPortfolioSummary(
    Array.isArray(data) ? (data as Record<string, unknown>[]) : [],
    nowMs
  );
  return {
    configured: true,
    ok: true,
    summary,
  };
}

// ============================================================================
// Multi-Exchange Auto-Trading Configs (public.exchange_configs) — Server Only
// Never returns raw or encrypted API secrets to API consumers.
// ============================================================================

const EXCHANGE_CONFIGS_MIGRATION_HINT = 'supabase/migrations/20261224000000_exchange_configs.sql';
const GLOBAL_MASTER_KEY = '__global__';

export interface MaskedExchangeConfigDto {
  exchange: SupportedExchangeId;
  label: string;
  requiresPassphrase: boolean;
  marketType: 'FUTURES';
  isEnabled: boolean;
  mode: ExchangeMode;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  hasPassphrase: boolean;
  apiKeyHint: string | null;
  positionSizeUsdt: number;
  maxLeverage: number;
  connectionStatus: ConnectionStatus;
  lastBalanceUsdt: number | null;
  lastError: string | null;
  lastTestedAt: string | null;
  updatedAt: string | null;
}

export interface ExchangeConfigsBundleResult {
  configured: boolean;
  ok: boolean;
  schemaMissing: boolean;
  masterEnabled: boolean;
  configs: MaskedExchangeConfigDto[];
  warning?: string;
  error?: string;
}

function buildDefaultMaskedExchangeConfig(exchange: SupportedExchangeId): MaskedExchangeConfigDto {
  const meta = EXCHANGE_REGISTRY[exchange];
  return {
    exchange,
    label: meta.label,
    requiresPassphrase: meta.requiresPassphrase,
    marketType: 'FUTURES',
    isEnabled: false,
    mode: 'TESTNET',
    hasApiKey: false,
    hasApiSecret: false,
    hasPassphrase: false,
    apiKeyHint: null,
    positionSizeUsdt: 50,
    maxLeverage: 5,
    connectionStatus: 'DISCONNECTED',
    lastBalanceUsdt: null,
    lastError: null,
    lastTestedAt: null,
    updatedAt: null,
  };
}

function mapRawExchangeConfigRow(
  exchange: SupportedExchangeId,
  row: Record<string, unknown> | undefined
): MaskedExchangeConfigDto {
  const base = buildDefaultMaskedExchangeConfig(exchange);
  if (!row) return base;
  const rawStatus = String(row.connection_status || 'DISCONNECTED').toUpperCase();
  const connectionStatus: ConnectionStatus =
    rawStatus === 'CONNECTED' ? 'CONNECTED' : rawStatus === 'ERROR' ? 'ERROR' : 'DISCONNECTED';
  const lastBal = row.last_balance_usdt !== null && row.last_balance_usdt !== undefined
    ? Number(row.last_balance_usdt)
    : NaN;
  return {
    ...base,
    isEnabled: Boolean(row.is_enabled),
    mode: normalizeExchangeMode(row.mode),
    hasApiKey: Boolean(row.api_key_encrypted),
    hasApiSecret: Boolean(row.api_secret_encrypted),
    hasPassphrase: Boolean(row.passphrase_encrypted),
    apiKeyHint: typeof row.api_key_hint === 'string' && row.api_key_hint ? row.api_key_hint : null,
    positionSizeUsdt: clampPositionSizeUsdt(row.position_size_usdt),
    maxLeverage: clampExchangeLeverage(row.max_leverage),
    connectionStatus,
    lastBalanceUsdt: Number.isFinite(lastBal) ? Number(lastBal.toFixed(2)) : null,
    lastError: typeof row.last_error === 'string' && row.last_error ? row.last_error : null,
    lastTestedAt: typeof row.last_tested_at === 'string' ? row.last_tested_at : null,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
  };
}

export async function fetchExchangeConfigsMasked(): Promise<ExchangeConfigsBundleResult> {
  const defaults = SUPPORTED_EXCHANGE_IDS.map((ex) => buildDefaultMaskedExchangeConfig(ex));
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return {
      configured: false,
      ok: false,
      schemaMissing: false,
      masterEnabled: false,
      configs: defaults,
      error: 'Supabase is not configured on the server.',
    };
  }

  const { data, error } = await supabase
    .from('exchange_configs')
    .select(
      'exchange,is_enabled,master_enabled,mode,api_key_encrypted,api_secret_encrypted,passphrase_encrypted,api_key_hint,position_size_usdt,max_leverage,connection_status,last_balance_usdt,last_error,last_tested_at,updated_at'
    )
    .limit(20);

  if (error) {
    const schemaMissing = isMissingSupabaseSchemaError(error);
    if (schemaMissing) {
      return {
        configured: true,
        ok: true,
        schemaMissing: true,
        masterEnabled: false,
        configs: defaults,
        warning: `Table public.exchange_configs is not created yet. Run ${EXCHANGE_CONFIGS_MIGRATION_HINT} in Supabase SQL Editor to persist encrypted exchange configs.`,
      };
    }
    return {
      configured: true,
      ok: false,
      schemaMissing: false,
      masterEnabled: false,
      configs: defaults,
      error: error.message,
    };
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const row of (data || []) as Record<string, unknown>[]) {
    const id = String(row.exchange || '');
    if (id) byId.set(id, row);
  }
  const masterRow = byId.get(GLOBAL_MASTER_KEY);
  const masterEnabled = Boolean(masterRow?.master_enabled);

  return {
    configured: true,
    ok: true,
    schemaMissing: false,
    masterEnabled,
    configs: SUPPORTED_EXCHANGE_IDS.map((ex) => mapRawExchangeConfigRow(ex, byId.get(ex))),
  };
}

export async function setGlobalAutoTradingMasterSwitch(
  enabled: boolean
): Promise<{ ok: boolean; masterEnabled: boolean; schemaMissing?: boolean; error?: string }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return { ok: false, masterEnabled: false, error: 'Supabase is not configured on the server.' };
  }
  const { error } = await supabase.from('exchange_configs').upsert(
    {
      exchange: GLOBAL_MASTER_KEY,
      is_enabled: false,
      master_enabled: Boolean(enabled),
      mode: 'TESTNET',
      position_size_usdt: 50,
      max_leverage: 5,
      connection_status: 'DISCONNECTED',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'exchange' }
  );
  if (error) {
    const schemaMissing = isMissingSupabaseSchemaError(error);
    return {
      ok: false,
      masterEnabled: false,
      schemaMissing,
      error: schemaMissing
        ? `Run ${EXCHANGE_CONFIGS_MIGRATION_HINT} in Supabase SQL Editor first.`
        : error.message,
    };
  }
  return { ok: true, masterEnabled: Boolean(enabled) };
}

export async function getExchangeRuntimeConfigFromSupabase(exchange: SupportedExchangeId): Promise<{
  isEnabled: boolean;
  mode: ExchangeMode;
  positionSizeUsdt: number;
  maxLeverage: number;
  credentials: ExchangeCredentials | null;
} | null> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('exchange_configs')
    .select('*')
    .eq('exchange', exchange)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const apiKey = decryptExchangeSecret(row.api_key_encrypted as string | null);
  const apiSecret = decryptExchangeSecret(row.api_secret_encrypted as string | null);
  const passphrase = decryptExchangeSecret(row.passphrase_encrypted as string | null);
  return {
    isEnabled: Boolean(row.is_enabled),
    mode: normalizeExchangeMode(row.mode),
    positionSizeUsdt: clampPositionSizeUsdt(row.position_size_usdt),
    maxLeverage: clampExchangeLeverage(row.max_leverage),
    credentials: apiKey && apiSecret ? { apiKey, apiSecret, passphrase: passphrase || undefined } : null,
  };
}

export async function upsertExchangeConfigInSupabase(params: {
  exchange: SupportedExchangeId;
  isEnabled?: boolean;
  mode?: ExchangeMode;
  apiKey?: string;
  apiSecret?: string;
  passphrase?: string;
  positionSizeUsdt?: number;
  maxLeverage?: number;
  clearCredentials?: boolean;
}): Promise<{ ok: boolean; config?: MaskedExchangeConfigDto; schemaMissing?: boolean; error?: string }> {
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured on the server.' };
  }

  const { data: existingData, error: readErr } = await supabase
    .from('exchange_configs')
    .select('*')
    .eq('exchange', params.exchange)
    .maybeSingle();

  if (readErr) {
    const schemaMissing = isMissingSupabaseSchemaError(readErr);
    return {
      ok: false,
      schemaMissing,
      error: schemaMissing
        ? `Table public.exchange_configs is missing. Run ${EXCHANGE_CONFIGS_MIGRATION_HINT} in Supabase SQL Editor.`
        : readErr.message,
    };
  }

  const existing = (existingData || {}) as Record<string, unknown>;
  const nextApiKeyEnc = params.clearCredentials
    ? null
    : typeof params.apiKey === 'string' && params.apiKey.trim()
      ? encryptExchangeSecret(params.apiKey.trim())
      : (existing.api_key_encrypted as string | null) ?? null;

  const nextApiKeyHint = params.clearCredentials
    ? null
    : typeof params.apiKey === 'string' && params.apiKey.trim()
      ? maskSecretHint(params.apiKey.trim())
      : (existing.api_key_hint as string | null) ?? null;

  const nextApiSecretEnc = params.clearCredentials
    ? null
    : typeof params.apiSecret === 'string' && params.apiSecret.trim()
      ? encryptExchangeSecret(params.apiSecret.trim())
      : (existing.api_secret_encrypted as string | null) ?? null;

  const requiresPass = EXCHANGE_REGISTRY[params.exchange].requiresPassphrase;
  const nextPassphraseEnc = !requiresPass || params.clearCredentials
    ? null
    : typeof params.passphrase === 'string' && params.passphrase.trim()
      ? encryptExchangeSecret(params.passphrase.trim())
      : (existing.passphrase_encrypted as string | null) ?? null;

  const upsertRow = {
    exchange: params.exchange,
    is_enabled:
      typeof params.isEnabled === 'boolean' ? params.isEnabled : Boolean(existing.is_enabled),
    master_enabled: false,
    mode: params.mode ? normalizeExchangeMode(params.mode) : normalizeExchangeMode(existing.mode),
    api_key_encrypted: nextApiKeyEnc,
    api_secret_encrypted: nextApiSecretEnc,
    passphrase_encrypted: nextPassphraseEnc,
    api_key_hint: nextApiKeyHint,
    position_size_usdt:
      params.positionSizeUsdt !== undefined
        ? clampPositionSizeUsdt(params.positionSizeUsdt)
        : clampPositionSizeUsdt(existing.position_size_usdt),
    max_leverage:
      params.maxLeverage !== undefined
        ? clampExchangeLeverage(params.maxLeverage)
        : clampExchangeLeverage(existing.max_leverage),
    connection_status: params.clearCredentials
      ? 'DISCONNECTED'
      : String(existing.connection_status || 'DISCONNECTED'),
    last_balance_usdt: params.clearCredentials
      ? null
      : (existing.last_balance_usdt as number | null) ?? null,
    last_error: params.clearCredentials ? null : (existing.last_error as string | null) ?? null,
    last_tested_at: (existing.last_tested_at as string | null) ?? null,
    updated_at: new Date().toISOString(),
  };

  const { data: saved, error: saveErr } = await supabase
    .from('exchange_configs')
    .upsert(upsertRow, { onConflict: 'exchange' })
    .select(
      'exchange,is_enabled,mode,api_key_encrypted,api_secret_encrypted,passphrase_encrypted,api_key_hint,position_size_usdt,max_leverage,connection_status,last_balance_usdt,last_error,last_tested_at,updated_at'
    )
    .single();

  if (saveErr) {
    const schemaMissing = isMissingSupabaseSchemaError(saveErr);
    return {
      ok: false,
      schemaMissing,
      error: schemaMissing
        ? `Table public.exchange_configs is missing. Run ${EXCHANGE_CONFIGS_MIGRATION_HINT} in Supabase SQL Editor.`
        : saveErr.message,
    };
  }

  return {
    ok: true,
    config: mapRawExchangeConfigRow(params.exchange, saved as Record<string, unknown>),
  };
}

export async function updateExchangeConnectionTestResult(params: {
  exchange: SupportedExchangeId;
  status: ConnectionStatus;
  balanceUsdt: number | null;
  error?: string | null;
}): Promise<void> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return;
  await supabase
    .from('exchange_configs')
    .upsert(
      {
        exchange: params.exchange,
        connection_status: params.status,
        last_balance_usdt: params.balanceUsdt,
        last_error: params.error ? String(params.error).slice(0, 240) : null,
        last_tested_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'exchange' }
    );
}

export async function isGlobalAutoTradingMasterEnabled(): Promise<boolean> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('exchange_configs')
    .select('master_enabled')
    .eq('exchange', GLOBAL_MASTER_KEY)
    .maybeSingle();
  if (error || !data) return false;
  return Boolean((data as Record<string, unknown>).master_enabled);
}

export async function hasOpenTradeForSymbolInPortfolio(symbol: string): Promise<boolean> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return true; // Fail closed when DB unavailable (safety first)
  const normalized = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized) return true;
  const { data, error } = await supabase
    .from('trades_portfolio')
    .select('id')
    .eq('symbol', normalized)
    .eq('hit_10_pct_roi', false)
    .eq('sl_hit_before_10', false)
    .is('closed_at_ms', null)
    .limit(1);
  if (error) {
    // Fail closed if table cannot be queried
    return true;
  }
  return Array.isArray(data) && data.length > 0;
}


