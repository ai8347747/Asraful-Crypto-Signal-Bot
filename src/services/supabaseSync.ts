/**
 * Supabase Data & Realtime Service (`public.signals_history`, `public.global_portfolio_summary`, `public.indicator_weights`)
 * App: Asraful Crypto Signal
 *
 * Uses direct Supabase Realtime (`postgres_changes`) when `VITE_SUPABASE_URL` /
 * `VITE_SUPABASE_ANON_KEY` are configured, and seamlessly falls back to our server-side
 * `/api/signals` & `/api/supabase/summary` endpoints so the dashboard updates live
 * even when credentials are kept exclusively on the server.
 */

import { CentralSignalRecord, normalizeSignalRecord } from '../utils/signalCenterStore';
import {
  calculateTradeMetrics,
  computeStrictWinRatePct,
  getRoundTripFeeRate,
  isValidCryptoTicker,
} from '../utils/tradeMetrics';
import {
  getSupabaseBrowserClient,
  getSupabaseBrowserConfig,
  isSupabaseBrowserConfigured,
} from './supabaseClient';
import {
  indexTradesPortfolioRowsBySignalId,
  mapStandalonePortfolioTradeToSignal,
  overlayTradesPortfolioRowOntoSignal,
} from '../utils/tradesPortfolioSummary';

export interface SupabaseSyncFailure {
  code: string;
  message: string;
  path: string;
}

export interface SupabaseSignalsSnapshot {
  signals: CentralSignalRecord[];
  fromCache: boolean;
}

export interface SupabaseGlobalSummary {
  id: string;
  dateKey: string;
  totalCoins: number;
  gainers10Count: number;
  lossCount: number;
  beCount: number;
  pendingCount: number;
  totalSignalsAllTime: number;
  activeSignalsCount: number;
  tpHitCount: number;
  slHitCount: number;
  winRatePct: number;
  netRoiPct: number;
  sharedFeed: boolean;
  ownerId: string;
  updatedAtMs: number;
  fromCache: boolean;
}

export interface SupabaseIndicatorWeightPayload {
  indicatorId: string;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
  historicalWinRatePct: number;
  regimeFitPct: number;
  hybridWeightScore: number;
  falseVetoRatePct: number;
  needsCalibration: boolean;
  voteWeight: number;
}

const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

function getTodayBstDateKey(nowMs: number = Date.now()): string {
  const bst = new Date(nowMs + BST_OFFSET_MS);
  return `${bst.getUTCFullYear()}-${String(bst.getUTCMonth() + 1).padStart(2, '0')}-${String(
    bst.getUTCDate()
  ).padStart(2, '0')}`;
}

export function mapSignalHistoryRowToRecord(
  row: Record<string, unknown>
): CentralSignalRecord | null {
  const id = String(row.id || row.signal_id || '').trim();
  const symbol = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entryPrice = Number(row.entry_price ?? row.entryPrice ?? row.entry) || 0;
  if (!id || !symbol || !isValidCryptoTicker(symbol) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return null;
  }

  const createdAtMs = Number(row.created_at_ms ?? row.createdAtMs ?? row.createdAt) || 0;
  const slTrailedToBreakeven = Boolean(row.sl_trailed_to_breakeven ?? row.slTrailedToBreakeven);
  const closeReasonRaw = row.close_reason ?? row.closeReason;
  const rawStatus = row.status ?? row.signal_status ?? row.signalStatus;
  const rawRoi10 = Boolean(row.roi_10_hit ?? row.roi10Hit ?? row.tp1_hit ?? row.tp1Hit);

  const numOrUndef = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const finiteOrUndef = (v: unknown): number | undefined => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const direction: 'LONG' | 'SHORT' =
    String(row.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const leverage = Math.min(
    50,
    Math.max(1, Number(row.recommended_leverage ?? row.recommendedLeverage ?? row.leverage) || 10)
  );
  const closedPrice = numOrUndef(row.closed_price ?? row.closedPrice ?? row.exit_price);
  const slHitPrice = numOrUndef(row.sl_hit_price ?? row.slHitPrice);
  const finalRoi = finiteOrUndef(row.final_roi_pct ?? row.finalRoiPct ?? row.net_roi_pct ?? row.netRoiPct);
  const livePx = numOrUndef(row.live_price ?? row.livePriceAtSignal);
  const highSince = numOrUndef(row.high_since_signal ?? row.highSinceSignal);
  const lowSince = numOrUndef(row.low_since_signal ?? row.lowSinceSignal);
  const closedAt = numOrUndef(row.closed_at ?? row.closedAt ?? row.closed_at_ms);

  const metrics = calculateTradeMetrics({
    entryPrice,
    currentPrice: livePx,
    direction,
    leverage,
    feeRate: getRoundTripFeeRate(),
    highSinceSignal: highSince,
    lowSinceSignal: lowSince,
    closedPrice,
    slHitPrice,
    status: rawStatus,
    closeReason: closeReasonRaw,
    slTrailedToBreakeven,
    roi10Hit: rawRoi10,
    lockedNetRoiPct: finalRoi,
    closedAt,
  });

  const signalStatus: CentralSignalRecord['signalStatus'] =
    metrics.status === 'WIN_10'
      ? 'TP HIT'
      : metrics.status === 'LOSS_5'
      ? 'SL HIT'
      : metrics.status === 'BE_SL_HIT'
      ? 'CLOSED_BE'
      : 'ACTIVE';

  const tp1 = Number(row.tp1) || metrics.tpPrice;
  const tp2 = Number(row.tp2) || tp1;
  const tp3 = Number(row.tp3) || tp2;
  const stopLoss = Number(row.stop_loss ?? row.stopLoss) || metrics.slPrice;
  const originalStopLoss = Number(row.original_stop_loss ?? row.originalStopLoss) || stopLoss;
  const tgMsgId = numOrUndef(row.telegram_message_id ?? row.telegramMessageId);
  const peakRaw = Number(row.peak_roi_pct ?? row.peakRoiPct);
  const finitePeak = Number.isFinite(peakRaw) ? peakRaw : Math.max(0, metrics.netRoiPct);

  const raw: CentralSignalRecord = {
    id,
    symbol,
    exchange: String(row.exchange || 'Binance Futures'),
    direction,
    confidence: Math.min(100, Math.max(0, Math.round(Number(row.confidence ?? row.score) || 70))),
    entryPrice,
    entry: entryPrice,
    entryZone: String(entryPrice),
    recommendedLeverage: leverage,
    marginMode:
      String(row.margin_mode ?? row.marginMode ?? 'CROSS').toUpperCase() === 'ISOLATED'
        ? 'ISOLATED'
        : 'CROSS',
    stopLoss,
    originalStopLoss: originalStopLoss > 0 ? originalStopLoss : undefined,
    slBasisLabel:
      typeof (row.sl_basis_label ?? row.slBasisLabel) === 'string'
        ? String(row.sl_basis_label ?? row.slBasisLabel)
        : undefined,
    tp1,
    tp2,
    tp3,
    tpTargets: [],
    riskRewardRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:2.0'),
    rrRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:2.0'),
    estimatedFeesUsdt: 0,
    createdAt: createdAtMs,
    formattedDhakaTime:
      typeof (row.formatted_bst_time ?? row.formattedDhakaTime) === 'string'
        ? String(row.formatted_bst_time ?? row.formattedDhakaTime)
        : undefined,
    telegramStatus:
      (String(
        row.telegram_status ??
          row.telegramStatus ??
          (row.new_alert_sent || row.newAlertSent ? 'SENT' : 'PENDING')
      ).toUpperCase() as CentralSignalRecord['telegramStatus']) || 'PENDING',
    signalStatus,
    smcReason: String(row.smc_reason ?? row.smcReason ?? 'Asraful Crypto Signal 24/7 Setup'),
    timeframe: String(row.timeframe || '15M'),
    source: String(row.source || 'CLASSIC_SCANNER') as CentralSignalRecord['source'],
    signalTier:
      String(row.signal_tier ?? row.signalTier ?? '').toUpperCase() === 'SNIPER'
        ? 'SNIPER'
        : 'HIGH_PROBABILITY',
    slTrailedToBreakeven: slTrailedToBreakeven || metrics.status === 'BE_SL_HIT',
    tp1Hit: metrics.status === 'WIN_10',
    tp1HitAt: numOrUndef(row.tp1_hit_at ?? row.tp1HitAt),
    roi10Hit: metrics.status === 'WIN_10',
    roi10HitAt: numOrUndef(row.roi_10_hit_at ?? row.roi10HitAt ?? row.tp1_hit_at),
    slHitAt: numOrUndef(row.sl_hit_at ?? row.slHitAt) ?? (metrics.status === 'LOSS_5' ? metrics.closedAt ?? undefined : undefined),
    slHitPrice: slHitPrice ?? (metrics.status === 'LOSS_5' ? metrics.closedPrice ?? undefined : undefined),
    slHitReasonSummary:
      typeof (row.sl_hit_reason_summary ?? row.slHitReasonSummary) === 'string'
        ? String(row.sl_hit_reason_summary ?? row.slHitReasonSummary)
        : undefined,
    roiPct: metrics.netRoiPct,
    peakRoiPct: finitePeak,
    finalRoiPct: metrics.lockedNetRoiPct ?? undefined,
    maxFavorableExcursionPct: finiteOrUndef(
      row.max_favorable_excursion_pct ?? row.maxFavorableExcursionPct
    ),
    highSinceSignal: highSince,
    lowSinceSignal: lowSince,
    livePriceAtSignal: livePx,
    closedAt: metrics.closedAt ?? undefined,
    closedPrice: metrics.closedPrice ?? undefined,
    closeReason: metrics.closeReason ?? undefined,
    timeStopTriggered: Boolean(row.time_stop_triggered ?? row.timeStopTriggered),
    timeStopAlertAt: numOrUndef(row.time_stop_alert_at ?? row.timeStopAlertAt),
    earlyExitReason:
      typeof (row.early_exit_reason ?? row.earlyExitReason) === 'string'
        ? String(row.early_exit_reason ?? row.earlyExitReason)
        : undefined,
    telegramMessageId: tgMsgId && Number.isInteger(tgMsgId) ? tgMsgId : undefined,
    messageId: tgMsgId && Number.isInteger(tgMsgId) ? tgMsgId : undefined,
    newAlertSent: Boolean(row.new_alert_sent ?? row.newAlertSent),
    tp1AlertSent: Boolean(row.tp1_alert_sent ?? row.tp1AlertSent),
    tp2AlertSent: Boolean(row.tp2_alert_sent ?? row.tp2AlertSent),
    beAlertSent: Boolean(row.be_alert_sent ?? row.beAlertSent),
    slAlertSent: Boolean(row.sl_alert_sent ?? row.slAlertSent),
  };

  return normalizeSignalRecord(raw);
}

export function mapPortfolioSummaryRow(row: Record<string, unknown>): SupabaseGlobalSummary {
  const totalCoins = Math.max(0, Number(row.total_coins ?? row.totalCoins) || 0);
  const gainers10Count = Math.min(
    totalCoins,
    Math.max(0, Number(row.gainers_10_count ?? row.gainers10Count) || 0)
  );
  const lossCount = Math.min(
    Math.max(0, totalCoins - gainers10Count),
    Math.max(0, Number(row.loss_count ?? row.lossCount) || 0)
  );
  const beCount = Math.min(
    Math.max(0, totalCoins - gainers10Count - lossCount),
    Math.max(0, Number(row.be_count ?? row.beCount) || 0)
  );
  const pendingCount = Math.max(0, totalCoins - gainers10Count - lossCount - beCount);
  const updatedMs = row.updated_at ? Date.parse(String(row.updated_at)) : Number(row.updatedAtMs);
  const netRoiPct = Number(row.net_roi_pct ?? row.netRoiPct ?? 0);

  return {
    id: String(row.id || 'summary'),
    dateKey: String(row.date_key ?? row.dateKey ?? getTodayBstDateKey()),
    totalCoins,
    gainers10Count,
    lossCount,
    beCount,
    pendingCount,
    totalSignalsAllTime: Math.max(
      0,
      Number(row.total_signals_all_time ?? row.totalSignalsAllTime) || 0
    ),
    activeSignalsCount: Math.max(
      0,
      Number(row.active_signals_count ?? row.activeSignalsCount) || 0
    ),
    tpHitCount: Math.max(0, Number(row.tp_hit_count ?? row.tpHitCount) || 0),
    slHitCount: Math.max(0, Number(row.sl_hit_count ?? row.slHitCount) || 0),
    winRatePct: computeStrictWinRatePct(gainers10Count, lossCount),
    netRoiPct: Number.isFinite(netRoiPct) ? Number(netRoiPct.toFixed(2)) : 0,
    sharedFeed: row.shared_feed !== false,
    ownerId: String(row.owner_id ?? row.ownerId ?? 'server_scanner_bot'),
    updatedAtMs: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
    fromCache: false,
  };
}

export const SUPABASE_FETCH_TIMEOUT_MS = 12_000;
let loggedBrowserConfigIssue = false;

export function diagnoseSupabaseFetchError(
  err: unknown,
  endpoint: string,
  httpStatus?: number,
  httpStatusText?: string
): string {
  const isOffline =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' && !navigator.onLine;
  const rawMsg =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? 'Unknown error');

  if (httpStatus && httpStatus > 0) {
    const label = httpStatusText ? `${httpStatus} ${httpStatusText}` : String(httpStatus);
    return `HTTP ${label} from ${endpoint}: ${rawMsg}`;
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return `Request timed out after ${SUPABASE_FETCH_TIMEOUT_MS / 1000}s contacting ${endpoint}.`;
  }
  if (isOffline) {
    return `Browser appears offline while contacting ${endpoint}. Check internet connection.`;
  }
  if (/failed to fetch|load failed|networkerror/i.test(rawMsg)) {
    return `Network/CORS failure reaching ${endpoint} (${rawMsg}). Check backend availability, CORS, ad-blocker, or URL/TLS configuration.`;
  }
  return `Failed contacting ${endpoint}: ${rawMsg}`;
}

export async function postSignalAutoClose(params: {
  signalId: string;
  status: 'WIN_10' | 'LOSS_5';
  closeReason: 'NET_TP_10' | 'NET_SL_5' | 'NET_TP_12' | 'NET_SL_6';
  netRoiPct: number;
  closedPrice: number;
  closedAtMs?: number;
}): Promise<{ ok: boolean; persisted?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/signals/auto-close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        signalId: params.signalId,
        status: params.status,
        closeReason: params.closeReason,
        netRoiPct: Number(params.netRoiPct.toFixed(2)),
        closedPrice: params.closedPrice,
        closedAtMs: params.closedAtMs ?? Date.now(),
      }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, error: `Non-JSON response (HTTP ${res.status})` };
    }
    const payload = await res.json();
    if (!res.ok || !payload?.ok) {
      return { ok: false, error: String(payload?.error || `HTTP ${res.status}`) };
    }
    return { ok: true, persisted: Boolean(payload.persisted) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchSignalsFromSupabaseProxy(
  limit = 1000
): Promise<{ configured: boolean; signals: CentralSignalRecord[]; todaySummary?: unknown }> {
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));
  const endpoint = `/api/signals?limit=${encodeURIComponent(String(safeLimit))}`;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 650));
    }
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), SUPABASE_FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const msg = `Server proxy returned non-JSON (${contentType || 'unknown content-type'}, HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}) at ${endpoint}. Backend API may not be running at this origin.`;
        throw new Error(msg);
      }

      const payload = await res.json();
      if (!res.ok) {
        const serverMsg = String(payload?.error || `HTTP ${res.status}`);
        const msg = diagnoseSupabaseFetchError(serverMsg, endpoint, res.status, res.statusText);
        if (attempt === 0 && res.status >= 500) {
          lastError = new Error(msg);
          continue;
        }
        console.error('[Supabase Proxy Error]', msg, payload);
        throw new Error(msg);
      }

      if (!payload?.configured) {
        return { configured: false, signals: [] };
      }
      if (!payload?.ok || !Array.isArray(payload.signals)) {
        const msg = diagnoseSupabaseFetchError(
          String(payload?.error || 'Malformed response from /api/signals.'),
          endpoint,
          res.status,
          res.statusText
        );
        console.error('[Supabase Proxy Error]', msg, payload);
        throw new Error(msg);
      }

      return {
        configured: true,
        signals: (payload.signals as CentralSignalRecord[])
          .map(normalizeSignalRecord)
          .filter((s) => isValidCryptoTicker(s.symbol)),
        todaySummary: payload.todaySummary,
      };
    } catch (err) {
      const msg =
        err instanceof Error &&
        (err.message.startsWith('HTTP ') || err.message.startsWith('Server proxy returned non-JSON'))
          ? err.message
          : diagnoseSupabaseFetchError(err, endpoint);
      lastError = new Error(msg);
      if (attempt === 0 && !msg.includes('non-JSON')) {
        continue;
      }
      console.error('[Supabase Proxy Fetch Failed]', { endpoint, attempt, error: err, diagnostic: msg });
      throw lastError;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  throw lastError ?? new Error(`Failed contacting ${endpoint}`);
}

export async function fetchSignalsFromSupabase(limit = 1000): Promise<SupabaseSignalsSnapshot> {
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));
  const cfg = getSupabaseBrowserConfig();
  if (!cfg.configured && cfg.issue && !loggedBrowserConfigIssue) {
    loggedBrowserConfigIssue = true;
    console.info(`[Supabase Config] ${cfg.issue}`);
  }

  const client = getSupabaseBrowserClient();
  let directErrorMessage = '';
  if (client && cfg.url) {
    const restEndpoint = `${cfg.url}/rest/v1/acsb_signals`;
    try {
      const [acsbRes, historyRes, portfolioRes] = await Promise.all([
        client
          .from('acsb_signals')
          .select('*')
          .order('created_at_ms', { ascending: false })
          .limit(safeLimit),
        client
          .from('signals_history')
          .select('*')
          .order('created_at_ms', { ascending: false })
          .limit(safeLimit),
        client
          .from('trades_portfolio')
          .select('*')
          .order('created_at_ms', { ascending: false })
          .limit(Math.max(safeLimit, 5000)),
      ]);

      if (acsbRes.error && historyRes.error) {
        const error = acsbRes.error || historyRes.error;
        const status = acsbRes.status || historyRes.status;
        const statusText = acsbRes.statusText || historyRes.statusText;
        const parts = [error.message];
        if (error.code) parts.push(`code=${error.code}`);
        if (error.hint) parts.push(`hint=${error.hint}`);
        if (error.details) parts.push(`details=${error.details}`);
        directErrorMessage = diagnoseSupabaseFetchError(
          parts.join(' | '),
          restEndpoint,
          status || undefined,
          statusText || undefined
        );
        console.error('[Supabase Direct Read Error]', {
          endpoint: restEndpoint,
          status,
          statusText,
          error,
        });
      } else {
        const portfolioById =
          !portfolioRes.error && Array.isArray(portfolioRes.data)
            ? indexTradesPortfolioRowsBySignalId(portfolioRes.data as Record<string, unknown>[])
            : new Map<string, Record<string, unknown>>();
        const mergedRawById = new Map<string, Record<string, unknown>>();
        for (const row of (!historyRes.error && Array.isArray(historyRes.data) ? historyRes.data : []) as Record<string, unknown>[]) {
          const rid = String(row.id || row.signal_id || '').trim();
          if (rid) mergedRawById.set(rid, row);
        }
        for (const row of (!acsbRes.error && Array.isArray(acsbRes.data) ? acsbRes.data : []) as Record<string, unknown>[]) {
          const rid = String(row.id || row.signal_id || '').trim();
          if (rid) {
            const prev = mergedRawById.get(rid);
            mergedRawById.set(rid, prev ? { ...prev, ...row } : row);
          }
        }

        const seenIds = new Set<string>();
        const merged: CentralSignalRecord[] = [];
        for (const row of mergedRawById.values()) {
          const base = mapSignalHistoryRowToRecord(row);
          if (!base) continue;
          seenIds.add(base.id);
          const tradeRow = portfolioById.get(base.id);
          if (tradeRow) {
            const overlaid = overlayTradesPortfolioRowOntoSignal(
              base as unknown as Record<string, unknown>,
              tradeRow,
              { apiFormat: false }
            ) as unknown as CentralSignalRecord;
            merged.push(normalizeSignalRecord(overlaid));
          } else {
            merged.push(base);
          }
        }
        for (const [sid, tradeRow] of portfolioById.entries()) {
          if (seenIds.has(sid)) continue;
          const standalone = mapStandalonePortfolioTradeToSignal(tradeRow, { apiFormat: false });
          if (!standalone) continue;
          merged.push(normalizeSignalRecord(standalone as unknown as CentralSignalRecord));
        }
        merged.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
        return { signals: merged, fromCache: false };
      }
    } catch (err) {
      directErrorMessage = diagnoseSupabaseFetchError(err, restEndpoint);
      console.error('[Supabase Direct Read Exception]', {
        endpoint: restEndpoint,
        error: err,
        diagnostic: directErrorMessage,
      });
    }
  }

  try {
    const proxyRes = await fetchSignalsFromSupabaseProxy(safeLimit);
    if (!proxyRes.configured) {
      if (directErrorMessage) {
        throw new Error(directErrorMessage);
      }
      return { signals: [], fromCache: false };
    }
    return {
      signals: proxyRes.signals,
      fromCache: false,
    };
  } catch (proxyErr) {
    const proxyMsg = proxyErr instanceof Error ? proxyErr.message : String(proxyErr);
    if (directErrorMessage) {
      throw new Error(`Direct read failed (${directErrorMessage}); proxy fallback failed (${proxyMsg})`);
    }
    throw new Error(proxyMsg);
  }
}

export function subscribeSignalsRealtime(
  onSignalsUpdate: (signals: CentralSignalRecord[]) => void,
  onError?: (err: SupabaseSyncFailure) => void,
  onSingleChange?: (record: CentralSignalRecord) => void,
  onDeleteId?: (deletedId: string) => void
): () => void {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return () => {};
  }

  let disposed = false;

  const loadFullList = async () => {
    try {
      const { signals } = await fetchSignalsFromSupabase(1000);
      if (!disposed) onSignalsUpdate(signals);
    } catch (err) {
      if (!disposed && onError) {
        onError({
          code: 'supabase-read-error',
          message: err instanceof Error ? err.message : String(err),
          path: 'public.acsb_signals',
        });
      }
    }
  };

  void loadFullList();

  const handleRowChange = (payload: {
    eventType: string;
    old?: Record<string, unknown>;
    new?: Record<string, unknown>;
  }) => {
    if (disposed) return;
    if (payload.eventType === 'DELETE') {
      const deletedId = String(payload.old?.id || payload.old?.signal_id || '').trim();
      if (deletedId && onDeleteId) {
        onDeleteId(deletedId);
        return;
      }
      void loadFullList();
      return;
    }
    const nextRow = payload.new;
    if (nextRow && typeof nextRow === 'object' && onSingleChange) {
      const mapped = mapSignalHistoryRowToRecord(nextRow);
      if (mapped) {
        onSingleChange(mapped);
        return;
      }
    }
    void loadFullList();
  };

  const channel = client
    .channel('acsb_signals_realtime_feed')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'acsb_signals' },
      (payload) => handleRowChange(payload as { eventType: string; old?: Record<string, unknown>; new?: Record<string, unknown> })
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'signals_history' },
      (payload) => handleRowChange(payload as { eventType: string; old?: Record<string, unknown>; new?: Record<string, unknown> })
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'trades_portfolio' },
      () => {
        if (disposed) return;
        void loadFullList();
      }
    )
    .subscribe((status, err) => {
      if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !disposed && onError) {
        const reason = err?.message ? ` (${err.message})` : '';
        console.warn(`[Supabase Realtime] ${status} on public.acsb_signals${reason}`);
        onError({
          code: 'supabase-realtime-error',
          message: `Supabase Realtime ${status} on public.acsb_signals${reason}.`,
          path: 'public.acsb_signals',
        });
      }
    });

  return () => {
    disposed = true;
    void client.removeChannel(channel);
  };
}

export async function fetchGlobalPortfolioSummaryFromSupabase(): Promise<SupabaseGlobalSummary | null> {
  const client = getSupabaseBrowserClient();
  if (client) {
    const { data, error } = await client
      .from('global_portfolio_summary')
      .select('*')
      .eq('id', 'summary')
      .maybeSingle();

    if (error) {
      console.warn('[Supabase Summary] Direct read skipped:', error.message);
      return null;
    }
    if (!data) return null;
    return mapPortfolioSummaryRow(data as Record<string, unknown>);
  }

  try {
    const res = await fetch('/api/supabase/summary', { cache: 'no-store' });
    if (!res.ok) return null;
    const payload = await res.json();
    if (!payload?.configured || !payload?.summary) return null;
    return mapPortfolioSummaryRow(payload.summary as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function subscribeGlobalPortfolioSummaryRealtime(
  onSummaryReceived: (summary: SupabaseGlobalSummary | null) => void,
  onError?: (err: SupabaseSyncFailure) => void
): () => void {
  let disposed = false;
  const client = getSupabaseBrowserClient();

  void fetchGlobalPortfolioSummaryFromSupabase().then((summary) => {
    if (!disposed) onSummaryReceived(summary);
  });

  if (!client) {
    return () => {
      disposed = true;
    };
  }

  const channel = client
    .channel('global_portfolio_summary_realtime')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'global_portfolio_summary',
        filter: 'id=eq.summary',
      },
      (payload) => {
        if (disposed) return;
        if (payload.new && typeof payload.new === 'object') {
          onSummaryReceived(mapPortfolioSummaryRow(payload.new as Record<string, unknown>));
        }
      }
    )
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' && !disposed && onError) {
        onError({
          code: 'supabase-realtime-error',
          message: 'Supabase Realtime error on public.global_portfolio_summary.',
          path: 'public.global_portfolio_summary',
        });
      }
    });

  return () => {
    disposed = true;
    void client.removeChannel(channel);
  };
}

export async function fetchIndicatorWeightsFromSupabase(): Promise<
  Record<string, SupabaseIndicatorWeightPayload>
> {
  const client = getSupabaseBrowserClient();
  if (client) {
    const { data, error } = await client
      .from('indicator_weights')
      .select('*')
      .eq('shared_feed', true)
      .limit(100);
    if (error) {
      console.warn('[Supabase Weights] Read skipped:', error.message);
      return {};
    }
    const out: Record<string, SupabaseIndicatorWeightPayload> = {};
    for (const row of data || []) {
      const r = row as Record<string, unknown>;
      const id = String(r.indicator_id || '');
      if (!id) continue;
      out[id] = {
        indicatorId: id,
        wins: Math.max(0, Number(r.wins) || 0),
        losses: Math.max(0, Number(r.losses) || 0),
        falseVetoes: Math.max(0, Number(r.false_vetoes) || 0),
        correctVetoes: Math.max(0, Number(r.correct_vetoes) || 0),
        historicalWinRatePct: Math.min(100, Math.max(0, Number(r.historical_win_rate_pct) || 65)),
        regimeFitPct: Math.min(100, Math.max(0, Number(r.regime_fit_pct) || 68)),
        hybridWeightScore: Math.min(100, Math.max(0, Number(r.hybrid_weight_score) || 66)),
        falseVetoRatePct: Math.min(100, Math.max(0, Number(r.false_veto_rate_pct) || 0)),
        needsCalibration: Boolean(r.needs_calibration),
        voteWeight: Math.min(5, Math.max(0.5, Number(r.vote_weight) || 1.0)),
      };
    }
    return out;
  }

  try {
    const res = await fetch('/api/supabase/weights', { cache: 'no-store' });
    if (!res.ok) return {};
    const payload = await res.json();
    if (!payload?.weights || typeof payload.weights !== 'object') return {};
    return payload.weights as Record<string, SupabaseIndicatorWeightPayload>;
  } catch {
    return {};
  }
}

export { isSupabaseBrowserConfigured };
