/**
 * Read-only Supabase data access service for AIBot Forensic Audit Center.
 *
 * Strictly NO live exchange price API calls and NO Telegram calls.
 * Reads `trades_portfolio`, `signals_history`, and `postmortem_logs` via the backend
 * proxy (`/api/aibot/forensic-data`) or direct Supabase anon SELECT when configured.
 */

import {
  ForensicSignalHistoryRecord,
  ForensicTradeRecord,
  PostmortemLogRecord,
} from '../utils/aiBotForensicEngine';
import { getSupabaseBrowserClient } from './supabaseClient';

export interface ForensicAuditDataset {
  configured: boolean;
  ok: boolean;
  dataSource: 'DEDICATED_TABLES' | 'SIGNALS_HISTORY_FALLBACK' | 'EMPTY';
  schemaMissing: boolean;
  trades: ForensicTradeRecord[];
  signalsHistory: ForensicSignalHistoryRecord[];
  postmortemLogs: PostmortemLogRecord[];
  warning?: string;
  error?: string;
}

function normalizeTradeRow(r: Record<string, unknown>): ForensicTradeRecord {
  const hit10 = Boolean(r.hit_10_pct_roi);
  const bucketRaw = String(r.summary_bucket || '').toUpperCase();
  const slBefore10 = Boolean(r.sl_hit_before_10);
  const summary_bucket: 'WIN' | 'LOSS' | 'PENDING' =
    hit10 || bucketRaw === 'WIN'
      ? 'WIN'
      : slBefore10 || bucketRaw === 'LOSS'
      ? 'LOSS'
      : 'PENDING';
  return {
    id: String(r.id || r.signal_id || ''),
    signal_id: String(r.signal_id || r.id || ''),
    symbol: String(r.symbol || '').toUpperCase(),
    direction: String(r.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG',
    entry_price: Number(r.entry_price) || 0,
    exit_price: r.exit_price !== null && r.exit_price !== undefined ? Number(r.exit_price) : null,
    stop_loss: r.stop_loss !== null && r.stop_loss !== undefined ? Number(r.stop_loss) : null,
    recommended_leverage: Number(r.recommended_leverage) || 10,
    confluence_score: Number(r.confluence_score) || 0,
    hit_10_pct_roi: hit10,
    sl_hit_before_10: slBefore10,
    summary_bucket,
    roi_pct: Number(r.roi_pct) || 0,
    peak_roi_pct: Number(r.peak_roi_pct) || 0,
    final_roi_pct: r.final_roi_pct !== null && r.final_roi_pct !== undefined ? Number(r.final_roi_pct) : null,
    close_reason: typeof r.close_reason === 'string' ? r.close_reason : null,
    root_cause: typeof r.root_cause === 'string' ? r.root_cause : null,
    date_key: String(r.date_key || ''),
    created_at_ms: Number(r.created_at_ms) || (r.created_at ? Date.parse(String(r.created_at)) || 0 : 0),
    closed_at_ms: r.closed_at_ms !== null && r.closed_at_ms !== undefined ? Number(r.closed_at_ms) : null,
  };
}

function normalizeHistoryRow(r: Record<string, unknown>): ForensicSignalHistoryRecord {
  const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    id: String(r.id || r.signal_id || ''),
    signal_id: String(r.signal_id || r.id || ''),
    symbol: String(r.symbol || '').toUpperCase(),
    direction: String(r.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG',
    timeframe: String(r.timeframe || '15M'),
    entry_price: Number(r.entry_price) || 0,
    stop_loss: Number(r.stop_loss) || 0,
    tp1: Number(r.tp1) || 0,
    recommended_leverage: Number(r.recommended_leverage) || 10,
    confluence_score: Number(r.confluence_score) || 0,
    smc_reason: typeof r.smc_reason === 'string' ? r.smc_reason : null,
    adx14: numOrNull(r.adx14),
    rsi14: numOrNull(r.rsi14),
    volume_ratio: numOrNull(r.volume_ratio),
    ema20_stretch_pct: numOrNull(r.ema20_stretch_pct),
    htf_bias: typeof r.htf_bias === 'string' ? r.htf_bias : null,
    regime: typeof r.regime === 'string' ? r.regime : null,
    indicators_snapshot:
      r.indicators_snapshot && typeof r.indicators_snapshot === 'object' && !Array.isArray(r.indicators_snapshot)
        ? (r.indicators_snapshot as Record<string, unknown>)
        : {},
    date_key: String(r.date_key || ''),
    entry_hour_bst: Number(r.entry_hour_bst) || 0,
    created_at_ms: Number(r.created_at_ms) || (r.created_at ? Date.parse(String(r.created_at)) || 0 : 0),
  };
}

function normalizeLogRow(r: Record<string, unknown>): PostmortemLogRecord {
  return {
    id: String(r.id || ''),
    symbol: String(r.symbol || 'ALL_SL'),
    outcome: String(r.outcome || 'SL_AUDIT'),
    root_cause: String(r.root_cause || ''),
    full_report: String(r.full_report || ''),
    intent: typeof r.intent === 'string' ? r.intent : null,
    date_filter: typeof r.date_filter === 'string' ? r.date_filter : null,
    created_at: String(r.created_at || new Date().toISOString()),
  };
}

export async function fetchForensicAuditDataset(): Promise<ForensicAuditDataset> {
  // Prefer direct browser Supabase read-only SELECT if VITE_SUPABASE_* is configured
  const client = getSupabaseBrowserClient();
  if (client) {
    try {
      const [tradesRes, historyRes, logsRes] = await Promise.all([
        client.from('trades_portfolio').select('*').order('created_at_ms', { ascending: false }).limit(2000),
        client.from('signals_history').select('*').order('created_at_ms', { ascending: false }).limit(2000),
        client.from('postmortem_logs').select('*').order('created_at', { ascending: false }).limit(200),
      ]);
      if (!tradesRes.error && !historyRes.error && Array.isArray(tradesRes.data) && tradesRes.data.length > 0) {
        return {
          configured: true,
          ok: true,
          dataSource: 'DEDICATED_TABLES',
          schemaMissing: Boolean(logsRes.error),
          trades: (tradesRes.data as Record<string, unknown>[]).map(normalizeTradeRow),
          signalsHistory: ((historyRes.data || []) as Record<string, unknown>[]).map(normalizeHistoryRow),
          postmortemLogs: ((logsRes.data || []) as Record<string, unknown>[]).map(normalizeLogRow),
        };
      }
    } catch {
      // Fall through cleanly to server proxy
    }
  }

  try {
    const res = await fetch('/api/aibot/forensic-data', { cache: 'no-store' });
    const data = await res.json();
    return {
      configured: Boolean(data?.configured),
      ok: Boolean(data?.ok),
      dataSource: data?.dataSource || 'EMPTY',
      schemaMissing: Boolean(data?.schemaMissing),
      trades: Array.isArray(data?.trades) ? (data.trades as Record<string, unknown>[]).map(normalizeTradeRow) : [],
      signalsHistory: Array.isArray(data?.signalsHistory)
        ? (data.signalsHistory as Record<string, unknown>[]).map(normalizeHistoryRow)
        : [],
      postmortemLogs: Array.isArray(data?.postmortemLogs)
        ? (data.postmortemLogs as Record<string, unknown>[]).map(normalizeLogRow)
        : [],
      warning: typeof data?.warning === 'string' ? data.warning : undefined,
      error: typeof data?.error === 'string' ? data.error : undefined,
    };
  } catch (err) {
    return {
      configured: false,
      ok: false,
      dataSource: 'EMPTY',
      schemaMissing: false,
      trades: [],
      signalsHistory: [],
      postmortemLogs: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function savePostmortemLog(params: {
  symbol: string;
  outcome: string;
  root_cause: string;
  full_report: string;
  intent?: string;
  date_filter?: string;
}): Promise<{ ok: boolean; log?: PostmortemLogRecord; error?: string }> {
  // Always persist via backend endpoint first so service_role handles writes cleanly
  try {
    const res = await fetch('/api/aibot/postmortem-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        created_at: new Date().toISOString(),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data?.log) {
      return { ok: true, log: normalizeLogRow(data.log as Record<string, unknown>) };
    }
    return { ok: false, error: data?.error || `HTTP ${res.status}` };
  } catch (err) {
    // Optional direct client insert fallback if VITE_SUPABASE_* is configured
    const client = getSupabaseBrowserClient();
    if (client) {
      const { data, error } = await client
        .from('postmortem_logs')
        .insert({
          symbol: params.symbol,
          outcome: params.outcome,
          root_cause: params.root_cause,
          full_report: params.full_report,
          intent: params.intent || null,
          date_filter: params.date_filter || null,
        })
        .select('*')
        .single();
      if (!error && data) {
        return { ok: true, log: normalizeLogRow(data as Record<string, unknown>) };
      }
      return { ok: false, error: error?.message || 'Failed to save report.' };
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
