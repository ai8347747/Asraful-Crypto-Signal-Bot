/**
 * Paginated Historical Klines Fetcher for Indicator Detail Chart & Backtest
 * Supports ranges: 100 | 500 | 1000 | 1M | 3M | 1Y across Binance Futures & OKX Swap,
 * with clean fallback to the existing /api/market/klines backend endpoint.
 */

import { TechnicalCandle } from './technicalEngine';

export type ChartHistoryRange = '100' | '500' | '1000' | '1M' | '3M' | '1Y';

export const CHART_HISTORY_RANGES: { id: ChartHistoryRange; label: string }[] = [
  { id: '100', label: '100' },
  { id: '500', label: '500' },
  { id: '1000', label: '1000' },
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '1Y', label: '1Y' },
];

const INTERVAL_MS_MAP: Record<string, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

const OKX_BAR_MAP: Record<string, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1D',
};

const MAX_BARS_CAP = 5000;

export function resolveTargetCandleCount(
  range: ChartHistoryRange,
  timeframe: string
): { targetCount: number; capped: boolean } {
  if (range === '100') return { targetCount: 100, capped: false };
  if (range === '500') return { targetCount: 500, capped: false };
  if (range === '1000') return { targetCount: 1000, capped: false };

  const days = range === '1M' ? 30 : range === '3M' ? 90 : 365;
  const intervalMs = INTERVAL_MS_MAP[timeframe] || 15 * 60_000;
  const exact = Math.ceil((days * 24 * 60 * 60_000) / intervalMs);
  if (exact > MAX_BARS_CAP) {
    return { targetCount: MAX_BARS_CAP, capped: true };
  }
  return { targetCount: Math.max(30, exact), capped: false };
}

export function isOrderflowApproximationIndicator(
  indicatorId: string,
  indicatorName: string,
  category: string
): boolean {
  const haystack = `${indicatorId} ${indicatorName} ${category}`.toLowerCase();
  return /orderflow|footprint|cvd|delta_river|net delta|stacked imbalance|absorption|trapped|liquidation|order book|heatmap|depth|spoof/.test(
    haystack
  );
}

function normalizeCandles(rows: TechnicalCandle[]): TechnicalCandle[] {
  const byTime = new Map<number, TechnicalCandle>();
  for (const r of rows) {
    if (
      !Number.isFinite(r.time) ||
      r.time <= 0 ||
      !Number.isFinite(r.open) ||
      !Number.isFinite(r.high) ||
      !Number.isFinite(r.low) ||
      !Number.isFinite(r.close) ||
      r.close <= 0
    ) {
      continue;
    }
    byTime.set(r.time, {
      time: r.time,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: Number.isFinite(r.volume) && r.volume >= 0 ? r.volume : 0,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

async function fetchBackendKlines(
  symbol: string,
  interval: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ candles: TechnicalCandle[]; source: string } | null> {
  try {
    const safeLimit = Math.min(1000, Math.max(20, Math.round(limit)));
    const res = await fetch(
      `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${safeLimit}`,
      { signal }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const raw: TechnicalCandle[] = Array.isArray(data?.candles)
      ? data.candles.map((c: any) => ({
          time: Number(c.time),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
          volume: Number(c.volume),
        }))
      : [];
    const normalized = normalizeCandles(raw);
    if (normalized.length < 10) return null;
    return { candles: normalized, source: String(data?.source || 'API') };
  } catch {
    return null;
  }
}

async function fetchBinancePaginated(
  symbol: string,
  interval: string,
  targetCount: number,
  signal?: AbortSignal
): Promise<{ candles: TechnicalCandle[]; source: string } | null> {
  try {
    const all: TechnicalCandle[] = [];
    let endTime: number | undefined;
    const maxBatches = Math.min(6, Math.ceil(targetCount / 1000));

    for (let b = 0; b < maxBatches; b++) {
      if (signal?.aborted) return null;
      const remaining = targetCount - all.length;
      if (remaining <= 0) break;
      const batchLimit = Math.min(1000, remaining);
      const url =
        `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}` +
        `&interval=${encodeURIComponent(interval)}&limit=${batchLimit}` +
        (endTime !== undefined ? `&endTime=${endTime}` : '');

      const res = await fetch(url, { signal });
      if (!res.ok) break;
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) break;

      const parsed: TechnicalCandle[] = rows.map((k: any) => ({
        time: Number(k[0]),
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));
      all.push(...parsed);

      const earliestTime = Number(rows[0][0]);
      if (!Number.isFinite(earliestTime) || rows.length < batchLimit) break;
      endTime = earliestTime - 1;
    }

    const normalized = normalizeCandles(all);
    if (normalized.length < 10) return null;
    return {
      candles: normalized.length > targetCount ? normalized.slice(-targetCount) : normalized,
      source: 'BINANCE_FAPI',
    };
  } catch {
    return null;
  }
}

async function fetchOkxPaginated(
  symbol: string,
  interval: string,
  targetCount: number,
  signal?: AbortSignal
): Promise<{ candles: TechnicalCandle[]; source: string } | null> {
  try {
    const baseCoin = symbol.toUpperCase().replace(/USDT$/, '').replace(/^1000/, '');
    const instId = `${baseCoin}-USDT-SWAP`;
    const bar = OKX_BAR_MAP[interval] || '15m';
    const is1000Contract = symbol.toUpperCase().startsWith('1000');
    const mult = is1000Contract ? 1000 : 1;

    const all: TechnicalCandle[] = [];
    let afterCursor: string | undefined;
    const maxBatches = Math.min(18, Math.ceil(targetCount / 100));

    for (let b = 0; b < maxBatches; b++) {
      if (signal?.aborted) return null;
      const remaining = targetCount - all.length;
      if (remaining <= 0) break;
      const batchLimit = Math.min(100, remaining);
      const endpoint = b === 0 ? 'candles' : 'history-candles';
      const url =
        `https://www.okx.com/api/v5/market/${endpoint}?instId=${encodeURIComponent(instId)}` +
        `&bar=${encodeURIComponent(bar)}&limit=${batchLimit}` +
        (afterCursor ? `&after=${encodeURIComponent(afterCursor)}` : '');

      const res = await fetch(url, { signal });
      if (!res.ok) break;
      const json = await res.json();
      const rows = json?.data;
      if (!Array.isArray(rows) || rows.length === 0) break;

      const parsed: TechnicalCandle[] = rows.map((k: any) => ({
        time: Number(k[0]),
        open: parseFloat(k[1]) * mult,
        high: parseFloat(k[2]) * mult,
        low: parseFloat(k[3]) * mult,
        close: parseFloat(k[4]) * mult,
        volume: parseFloat(k[5]),
      }));
      all.push(...parsed);

      const oldestTs = String(rows[rows.length - 1]?.[0] || '');
      if (!oldestTs || rows.length < batchLimit) break;
      afterCursor = oldestTs;
    }

    const normalized = normalizeCandles(all);
    if (normalized.length < 10) return null;
    return {
      candles: normalized.length > targetCount ? normalized.slice(-targetCount) : normalized,
      source: 'OKX_SWAP',
    };
  } catch {
    return null;
  }
}

export async function fetchPaginatedHistoricalKlines(
  symbol: string,
  timeframe: string,
  range: ChartHistoryRange,
  signal?: AbortSignal
): Promise<{ candles: TechnicalCandle[]; source: string; capped: boolean }> {
  const { targetCount, capped } = resolveTargetCandleCount(range, timeframe);

  // Fast path: <= 1000 candles via existing backend multi-exchange proxy
  if (targetCount <= 1000) {
    const backend = await fetchBackendKlines(symbol, timeframe, targetCount, signal);
    if (backend && backend.candles.length >= Math.min(targetCount, 20)) {
      return {
        candles: backend.candles.length > targetCount ? backend.candles.slice(-targetCount) : backend.candles,
        source: backend.source,
        capped,
      };
    }
  }

  // Paginated path for 1M / 3M / 1Y (or backend fallback): Binance Futures -> OKX Swap -> backend 1000
  const binance = await fetchBinancePaginated(symbol, timeframe, targetCount, signal);
  if (binance && binance.candles.length >= 20) {
    return { candles: binance.candles, source: binance.source, capped };
  }

  const okx = await fetchOkxPaginated(symbol, timeframe, targetCount, signal);
  if (okx && okx.candles.length >= 20) {
    return { candles: okx.candles, source: okx.source, capped };
  }

  const fallback = await fetchBackendKlines(symbol, timeframe, Math.min(1000, targetCount), signal);
  if (fallback) {
    return {
      candles: fallback.candles,
      source: fallback.source,
      capped: targetCount > fallback.candles.length || capped,
    };
  }

  return { candles: [], source: 'UNAVAILABLE', capped };
}

export function mergeTailCandles(
  existing: TechnicalCandle[],
  incoming: TechnicalCandle[],
  maxKeep: number
): TechnicalCandle[] {
  if (existing.length === 0) return normalizeCandles(incoming).slice(-maxKeep);
  if (incoming.length === 0) return existing;
  const merged = normalizeCandles([...existing, ...incoming]);
  return merged.length > maxKeep ? merged.slice(-maxKeep) : merged;
}
