/**
 * Supabase Data & Realtime Service (`public.acsb_signals`, `public.global_portfolio_summary`, `public.indicator_weights`)
 *
 * Replaces all Firestore `onSnapshot`, REST fallbacks, and composite-index queries.
 * Uses direct Supabase Realtime (`postgres_changes`) when `VITE_SUPABASE_URL` /
 * `VITE_SUPABASE_ANON_KEY` are configured, and seamlessly falls back to our server-side
 * `/api/acsb/signals` & `/api/supabase/summary` endpoints so the dashboard updates live
 * even when credentials are kept exclusively on the server.
 */

import { CentralSignalRecord, normalizeSignalRecord } from '../utils/signalCenterStore';
import {
  getSupabaseBrowserClient,
  getSupabaseBrowserConfig,
  isSupabaseBrowserConfigured,
} from './supabaseClient';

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
  pendingCount: number;
  totalSignalsAllTime: number;
  activeSignalsCount: number;
  tpHitCount: number;
  slHitCount: number;
  winRatePct: number;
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

function normalizeStatus(raw: unknown, slTrailed: boolean): CentralSignalRecord['signalStatus'] {
  const upper = String(raw ?? 'ACTIVE').toUpperCase().replace(/[_-]+/g, ' ').trim();
  if (upper === 'CLOSED BE TP1') return 'CLOSED_BE_TP1';
  if (upper === 'CLOSED BE' || upper === 'BE SL HIT' || upper === 'BREAK EVEN' || upper === 'BREAKEVEN') {
    return 'CLOSED_BE';
  }
  if (upper === 'TP1 SECURED') return 'TP1_SECURED';
  if (
    upper === 'TP HIT' ||
    upper === 'TPHIT' ||
    upper === 'TP1' ||
    upper === 'TP2' ||
    upper === 'TP3' ||
    upper === 'WIN' ||
    upper === 'WON'
  ) {
    return 'TP HIT';
  }
  if (
    upper === 'SL HIT' ||
    upper === 'SLHIT' ||
    upper === 'LOSS' ||
    upper === 'LOST' ||
    upper === 'STOPPED' ||
    upper === 'STOP LOSS' ||
    upper === 'LOSS SL'
  ) {
    return 'SL HIT';
  }
  if (upper === 'COMPLETED') return slTrailed ? 'ACTIVE' : 'COMPLETED';
  if (upper === 'EXPIRED' || upper === 'CLOSED') return 'EXPIRED';
  if (upper === 'REJECTED') return 'REJECTED';
  return 'ACTIVE';
}

export function mapAcsbRowToSignalRecord(row: Record<string, unknown>): CentralSignalRecord | null {
  const id = String(row.id || '').trim();
  const symbol = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entryPrice = Number(row.entry_price ?? row.entryPrice ?? row.entry) || 0;
  if (!id || !symbol || !Number.isFinite(entryPrice) || entryPrice <= 0) return null;

  const createdAtMs = Number(row.created_at_ms ?? row.createdAtMs ?? row.createdAt) || 0;
  const slTrailedToBreakeven = Boolean(row.sl_trailed_to_breakeven ?? row.slTrailedToBreakeven);
  const signalStatus = normalizeStatus(row.signal_status ?? row.signalStatus, slTrailedToBreakeven);
  const peakRaw = Number(row.peak_roi_pct ?? row.peakRoiPct);
  const finitePeak = Number.isFinite(peakRaw) ? peakRaw : 0;
  const tp1Hit =
    Boolean(row.tp1_hit ?? row.tp1Hit) ||
    signalStatus === 'TP HIT' ||
    signalStatus === 'CLOSED_BE_TP1' ||
    signalStatus === 'TP1_SECURED';
  const roi10Hit = Boolean(row.roi_10_hit ?? row.roi10Hit) || tp1Hit;

  const numOrUndef = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const finiteOrUndef = (v: unknown): number | undefined => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const tp1 = Number(row.tp1) || entryPrice;
  const tp2 = Number(row.tp2) || tp1;
  const tp3 = Number(row.tp3) || tp2;
  const stopLoss = Number(row.stop_loss ?? row.stopLoss) || 0;
  const originalStopLoss = Number(row.original_stop_loss ?? row.originalStopLoss) || stopLoss;
  const direction: 'LONG' | 'SHORT' =
    String(row.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
  const leverage = Math.min(
    50,
    Math.max(1, Number(row.recommended_leverage ?? row.recommendedLeverage) || 10)
  );
  const tgMsgId = numOrUndef(row.telegram_message_id ?? row.telegramMessageId);
  const closedPrice = numOrUndef(row.closed_price ?? row.closedPrice);

  const raw: CentralSignalRecord = {
    id,
    symbol,
    exchange: String(row.exchange || 'Binance Futures'),
    direction,
    confidence: Math.min(100, Math.max(0, Math.round(Number(row.confidence) || 70))),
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
    riskRewardRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:1.67'),
    rrRatio: String(row.risk_reward_ratio ?? row.riskRewardRatio ?? '1:1.67'),
    estimatedFeesUsdt: 0,
    createdAt: createdAtMs,
    formattedDhakaTime:
      typeof (row.formatted_bst_time ?? row.formattedDhakaTime) === 'string'
        ? String(row.formatted_bst_time ?? row.formattedDhakaTime)
        : undefined,
    telegramStatus: (String(
      row.telegram_status ?? row.telegramStatus ?? 'SENT'
    ).toUpperCase() as CentralSignalRecord['telegramStatus']) || 'SENT',
    signalStatus,
    smcReason: String(row.smc_reason ?? row.smcReason ?? 'Supabase 24/7 Scanner Setup'),
    timeframe: String(row.timeframe || '15M'),
    source: (String(row.source || 'CLOUD_SCANNER') as CentralSignalRecord['source']),
    signalTier:
      String(row.signal_tier ?? row.signalTier ?? '').toUpperCase() === 'SNIPER'
        ? 'SNIPER'
        : 'HIGH_PROBABILITY',
    slTrailedToBreakeven,
    tp1Hit,
    tp1HitAt: numOrUndef(row.tp1_hit_at ?? row.tp1HitAt),
    roi10Hit,
    roi10HitAt: numOrUndef(row.roi_10_hit_at ?? row.roi10HitAt ?? row.tp1_hit_at),
    slHitAt: numOrUndef(row.sl_hit_at ?? row.slHitAt),
    slHitPrice:
      numOrUndef(row.sl_hit_price ?? row.slHitPrice) ??
      (signalStatus === 'SL HIT' ? closedPrice : undefined),
    slHitReasonSummary:
      typeof (row.sl_hit_reason_summary ?? row.slHitReasonSummary) === 'string'
        ? String(row.sl_hit_reason_summary ?? row.slHitReasonSummary)
        : undefined,
    roiPct: finiteOrUndef(row.roi_pct ?? row.roiPct),
    peakRoiPct: finitePeak,
    finalRoiPct: finiteOrUndef(row.final_roi_pct ?? row.finalRoiPct),
    maxFavorableExcursionPct: finiteOrUndef(
      row.max_favorable_excursion_pct ?? row.maxFavorableExcursionPct
    ),
    highSinceSignal: numOrUndef(row.high_since_signal ?? row.highSinceSignal),
    lowSinceSignal: numOrUndef(row.low_since_signal ?? row.lowSinceSignal),
    livePriceAtSignal: numOrUndef(row.live_price ?? row.livePriceAtSignal),
    closedAt: numOrUndef(row.closed_at ?? row.closedAt),
    closedPrice,
    closeReason:
      typeof (row.close_reason ?? row.closeReason) === 'string'
        ? String(row.close_reason ?? row.closeReason)
        : undefined,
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
  const pendingCount = Math.max(0, totalCoins - gainers10Count - lossCount);
  const updatedMs = row.updated_at ? Date.parse(String(row.updated_at)) : Number(row.updatedAtMs);

  return {
    id: String(row.id || 'summary'),
    dateKey: String(row.date_key ?? row.dateKey ?? getTodayBstDateKey()),
    totalCoins,
    gainers10Count,
    lossCount,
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
    winRatePct: Math.min(100, Math.max(0, Number(row.win_rate_pct ?? row.winRatePct) || 0)),
    sharedFeed: row.shared_feed !== false,
    ownerId: String(row.owner_id ?? row.ownerId ?? 'server_scanner_bot'),
    updatedAtMs: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
    fromCache: false,
  };
}

const SUPABASE_FETCH_TIMEOUT_MS = 12_000;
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

export async function fetchSignalsFromSupabaseProxy(
  limit = 1000
): Promise<{ configured: boolean; signals: CentralSignalRecord[]; todaySummary?: unknown }> {
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));
  const endpoint = `/api/acsb/signals?limit=${encodeURIComponent(String(safeLimit))}`;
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
      console.error('[Supabase Proxy Error]', msg);
      throw new Error(msg);
    }

    const payload = await res.json();
    if (!res.ok) {
      const serverMsg = String(payload?.error || `HTTP ${res.status}`);
      const msg = diagnoseSupabaseFetchError(serverMsg, endpoint, res.status, res.statusText);
      console.error('[Supabase Proxy Error]', msg, payload);
      throw new Error(msg);
    }

    if (!payload?.configured) {
      return { configured: false, signals: [] };
    }
    if (!payload?.ok || !Array.isArray(payload.signals)) {
      const msg = diagnoseSupabaseFetchError(
        String(payload?.error || 'Malformed response from /api/acsb/signals.'),
        endpoint,
        res.status,
        res.statusText
      );
      console.error('[Supabase Proxy Error]', msg, payload);
      throw new Error(msg);
    }

    return {
      configured: true,
      signals: (payload.signals as CentralSignalRecord[]).map(normalizeSignalRecord),
      todaySummary: payload.todaySummary,
    };
  } catch (err) {
    const msg =
      err instanceof Error &&
      (err.message.startsWith('HTTP ') || err.message.startsWith('Server proxy returned non-JSON'))
        ? err.message
        : diagnoseSupabaseFetchError(err, endpoint);
    console.error('[Supabase Proxy Fetch Failed]', { endpoint, error: err, diagnostic: msg });
    throw new Error(msg);
  } finally {
    globalThis.clearTimeout(timer);
  }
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
      const { data, error, status, statusText } = await client
        .from('acsb_signals')
        .select('*')
        .order('created_at_ms', { ascending: false })
        .limit(safeLimit);

      if (error) {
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
        const mapped = (data || [])
          .map((row) => mapAcsbRowToSignalRecord(row as Record<string, unknown>))
          .filter((s): s is CentralSignalRecord => s !== null);
        return { signals: mapped, fromCache: false };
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

  // Fallback to server-side Supabase proxy endpoint (`/api/acsb/signals`)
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
  onSingleChange?: (record: CentralSignalRecord) => void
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

  const channel = client
    .channel('acsb_signals_realtime_feed')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'acsb_signals' },
      (payload) => {
        if (disposed) return;
        const nextRow = payload.new as Record<string, unknown> | undefined;
        if (nextRow && typeof nextRow === 'object' && onSingleChange) {
          const mapped = mapAcsbRowToSignalRecord(nextRow);
          if (mapped) {
            onSingleChange(mapped);
            return;
          }
        }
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
