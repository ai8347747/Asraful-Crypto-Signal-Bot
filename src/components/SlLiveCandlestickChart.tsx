import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, RefreshCw } from 'lucide-react';
import { formatDhakaTimestamp, formatSignalPrice } from '../utils/signalCenterStore';

export interface SlLiveCandlestickChartProps {
  symbol: string;
  timeframe: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  slHitPrice: number;
  tpPrice?: number;
  createdAt: number;
  slHitAt: number;
}

interface OhlcPoint {
  timeSec: UTCTimestamp;
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface HoveredCandleInfo {
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  changePct: number;
}

const TIMEFRAME_MS_MAP: Record<string, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
};

function normalizeTimeframe(tf: string): string {
  const lower = (tf || '15m').toLowerCase().trim();
  return TIMEFRAME_MS_MAP[lower] ? lower : '15m';
}

function inferPricePrecision(price: number): { precision: number; minMove: number } {
  if (!Number.isFinite(price) || price <= 0) return { precision: 4, minMove: 0.0001 };
  if (price < 0.001) return { precision: 7, minMove: 0.0000001 };
  if (price < 0.01) return { precision: 6, minMove: 0.000001 };
  if (price < 0.1) return { precision: 5, minMove: 0.00001 };
  if (price < 10) return { precision: 4, minMove: 0.0001 };
  if (price < 1000) return { precision: 3, minMove: 0.001 };
  return { precision: 2, minMove: 0.01 };
}

function formatAxisTimeDhaka(timeSec: number): string {
  const ms = timeSec * 1000;
  try {
    const d = new Date(ms);
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return new Date(ms).toLocaleTimeString();
  }
}

function parseBinanceRawKlines(raw: unknown[]): OhlcPoint[] {
  const out: OhlcPoint[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timeMs = Number(row[0]);
    const open = parseFloat(String(row[1]));
    const high = parseFloat(String(row[2]));
    const low = parseFloat(String(row[3]));
    const close = parseFloat(String(row[4]));
    const volume = parseFloat(String(row[5]));
    if (
      !Number.isFinite(timeMs) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      continue;
    }
    out.push({
      timeSec: Math.floor(timeMs / 1000) as UTCTimestamp,
      timeMs,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }
  return out;
}

async function fetchBinanceRangeKlines(
  baseUrl: string,
  symbol: string,
  interval: string,
  startTime: number,
  endTime: number,
  tfMs: number
): Promise<OhlcPoint[]> {
  const collected: OhlcPoint[] = [];
  let cursor = startTime;

  // Up to 2 paginated batches (up to 2,000 bars) so buffer before Entry through latest live candle is complete
  for (let batch = 0; batch < 2; batch++) {
    const url = `${baseUrl}?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(
      interval
    )}&startTime=${Math.floor(cursor)}&endTime=${Math.floor(endTime)}&limit=1000`;

    const ctrl = new AbortController();
    const timeoutId = window.setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) break;
      const json = await res.json();
      if (!Array.isArray(json) || json.length === 0) break;
      const parsed = parseBinanceRawKlines(json);
      if (parsed.length === 0) break;
      collected.push(...parsed);

      if (json.length < 1000) break;
      const lastOpenMs = parsed[parsed.length - 1].timeMs;
      if (lastOpenMs + tfMs >= endTime) break;
      cursor = lastOpenMs + tfMs;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  return collected;
}

async function loadRealBinanceCandles(params: {
  symbol: string;
  interval: string;
  createdAt: number;
  tfMs: number;
}): Promise<{ candles: OhlcPoint[]; source: 'BINANCE_FUTURES' | 'BINANCE_SPOT' | 'PROXY' }> {
  const { symbol, interval, createdAt, tfMs } = params;
  const nowMs = Date.now();
  const bufferBeforeEntry = 60 * tfMs;
  const rawStart = Math.max(0, createdAt - bufferBeforeEntry);
  // Ensure at least 180 bars when trade is very fresh
  const minLookbackStart = nowMs - 180 * tfMs;
  const startTime = Math.min(rawStart, minLookbackStart);

  const dedupeAndSort = (list: OhlcPoint[]): OhlcPoint[] => {
    const bySec = new Map<number, OhlcPoint>();
    for (const pt of list) {
      bySec.set(pt.timeSec, pt);
    }
    return Array.from(bySec.values()).sort((a, b) => a.timeSec - b.timeSec);
  };

  // 1. Primary: Binance Public Futures API
  try {
    const fapiCandles = await fetchBinanceRangeKlines(
      'https://fapi.binance.com/fapi/v1/klines',
      symbol,
      interval,
      startTime,
      nowMs,
      tfMs
    );
    const cleaned = dedupeAndSort(fapiCandles);
    if (cleaned.length >= 10) {
      return { candles: cleaned, source: 'BINANCE_FUTURES' };
    }
  } catch {
    // fallback to Spot API below
  }

  // 2. Fallback: Binance Public Spot API
  try {
    const spotCandles = await fetchBinanceRangeKlines(
      'https://api.binance.com/api/v3/klines',
      symbol,
      interval,
      startTime,
      nowMs,
      tfMs
    );
    const cleaned = dedupeAndSort(spotCandles);
    if (cleaned.length >= 10) {
      return { candles: cleaned, source: 'BINANCE_SPOT' };
    }
  } catch {
    // fallback to Express proxy below
  }

  // 3. Final Fallback: Local backend proxy
  const res = await fetch(
    `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(
      interval
    )}&limit=300`
  );
  if (!res.ok) {
    throw new Error(`Unable to fetch live Binance candles for ${symbol} (${interval}).`);
  }
  const payload = await res.json();
  const rows = Array.isArray(payload?.candles) ? payload.candles : [];
  const mapped: OhlcPoint[] = rows
    .map((c: Record<string, unknown>) => {
      const timeMs = Number(c.time);
      const open = Number(c.open);
      const high = Number(c.high);
      const low = Number(c.low);
      const close = Number(c.close);
      const volume = Number(c.volume || 0);
      return {
        timeSec: Math.floor(timeMs / 1000) as UTCTimestamp,
        timeMs,
        open,
        high,
        low,
        close,
        volume,
      };
    })
    .filter(
      (c: OhlcPoint) =>
        Number.isFinite(c.timeMs) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.close > 0
    );

  const cleaned = dedupeAndSort(mapped);
  if (cleaned.length === 0) {
    throw new Error(`No OHLCV candlesticks returned for ${symbol}.`);
  }
  return { candles: cleaned, source: 'PROXY' };
}

export const SlLiveCandlestickChart: React.FC<SlLiveCandlestickChartProps> = ({
  symbol,
  timeframe,
  direction,
  entryPrice,
  stopLoss,
  slHitPrice,
  tpPrice,
  createdAt,
  slHitAt,
}) => {
  const cleanSymbol = symbol.toUpperCase();
  const tf = normalizeTimeframe(timeframe);
  const tfMs = TIMEFRAME_MS_MAP[tf] || 900_000;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const candlesRef = useRef<OhlcPoint[]>([]);
  const fitTradeRangeRef = useRef<{ fromIdx: number; toIdx: number } | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<HoveredCandleInfo | null>(null);
  const [latestCandle, setLatestCandle] = useState<HoveredCandleInfo | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const precisionSpec = useMemo(() => inferPricePrecision(entryPrice), [entryPrice]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let pollTimer: number | null = null;
    let resizeObserver: ResizeObserver | null = null;

    setLoading(true);
    setError(null);
    setHoveredCandle(null);

    const chart = createChart(container, {
      width: Math.max(280, container.clientWidth),
      height: 310,
      layout: {
        background: { type: ColorType.Solid, color: '#070B14' },
        textColor: '#94a3b8',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.45)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.45)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(148, 163, 184, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e293b',
        },
        horzLine: {
          color: 'rgba(148, 163, 184, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e293b',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(51, 65, 85, 0.7)',
        scaleMargins: { top: 0.12, bottom: 0.14 },
      },
      timeScale: {
        borderColor: 'rgba(51, 65, 85, 0.7)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        tickMarkFormatter: (time: Time) => {
          if (typeof time === 'number') {
            return formatDhakaTimestamp(time * 1000).shortTimeStr;
          }
          return '';
        },
      },
      localization: {
        timeFormatter: (time: Time) => {
          if (typeof time === 'number') {
            return formatAxisTimeDhaka(time);
          }
          return '';
        },
        priceFormatter: (price: number) => `$${formatSignalPrice(price)}`,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: true,
      borderUpColor: '#10b981',
      borderDownColor: '#f43f5e',
      wickUpColor: '#34d399',
      wickDownColor: '#fb7185',
      priceFormat: {
        type: 'price',
        precision: precisionSpec.precision,
        minMove: precisionSpec.minMove,
      },
    });

    chartRef.current = chart;
    seriesRef.current = candleSeries;

    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
        }
      }
    });
    resizeObserver.observe(container);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoveredCandle(null);
        return;
      }
      const datum = param.seriesData.get(candleSeries) as CandlestickData<Time> | undefined;
      if (!datum) {
        setHoveredCandle(null);
        return;
      }
      const timeSec = typeof param.time === 'number' ? param.time : 0;
      const changePct = datum.open > 0 ? ((datum.close - datum.open) / datum.open) * 100 : 0;
      setHoveredCandle({
        timeMs: timeSec * 1000,
        open: datum.open,
        high: datum.high,
        low: datum.low,
        close: datum.close,
        changePct,
      });
    });

    (async () => {
      try {
        const { candles, source } = await loadRealBinanceCandles({
          symbol: cleanSymbol,
          interval: tf,
          createdAt,
          tfMs,
        });
        if (cancelled) return;

        candlesRef.current = candles;

        const chartData: CandlestickData<UTCTimestamp>[] = candles.map((c) => ({
          time: c.timeSec,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }));
        candleSeries.setData(chartData);

        const last = candles[candles.length - 1];
        if (last) {
          setLatestCandle({
            timeMs: last.timeMs,
            open: last.open,
            high: last.high,
            low: last.low,
            close: last.close,
            changePct: last.open > 0 ? ((last.close - last.open) / last.open) * 100 : 0,
          });
        }

        // Exact Horizontal Price Lines: ENTRY, SL, and TP (if applicable)
        if (Number.isFinite(entryPrice) && entryPrice > 0) {
          candleSeries.createPriceLine({
            price: entryPrice,
            color: '#38bdf8',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'ENTRY',
          });
        }

        if (Number.isFinite(stopLoss) && stopLoss > 0) {
          candleSeries.createPriceLine({
            price: stopLoss,
            color: '#f43f5e',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'SL',
          });
        }

        if (typeof tpPrice === 'number' && Number.isFinite(tpPrice) && tpPrice > 0) {
          candleSeries.createPriceLine({
            price: tpPrice,
            color: '#10b981',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'TP1',
          });
        }

        // Locate exact Entry and SL Hit candles in real OHLCV history for exact timestamp markers
        let entryIdx = 0;
        let minEntryDiff = Infinity;
        for (let i = 0; i < candles.length; i++) {
          const barStart = candles[i].timeMs;
          const barEnd = barStart + tfMs;
          if (createdAt >= barStart && createdAt < barEnd) {
            entryIdx = i;
            minEntryDiff = 0;
            break;
          }
          const diff = Math.abs(barStart - createdAt);
          if (diff < minEntryDiff) {
            minEntryDiff = diff;
            entryIdx = i;
          }
        }

        const isLong = direction === 'LONG';
        let slIdx = -1;
        // Prefer actual SL breach candle near/after Entry if within real history
        if (Number.isFinite(stopLoss) && stopLoss > 0) {
          for (let i = Math.min(candles.length - 1, entryIdx + 1); i < candles.length; i++) {
            const c = candles[i];
            if (slHitAt && c.timeMs > slHitAt + 2 * tfMs && slIdx !== -1) break;
            const breached = isLong ? c.low <= stopLoss : c.high >= stopLoss;
            if (breached) {
              slIdx = i;
              break;
            }
          }
        }
        // Fallback to nearest candle to recorded slHitAt
        if (slIdx === -1) {
          let bestIdx = Math.min(candles.length - 1, entryIdx + 1);
          let bestDiff = Infinity;
          for (let i = Math.min(candles.length - 1, entryIdx); i < candles.length; i++) {
            const diff = Math.abs(candles[i].timeMs - slHitAt);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestIdx = i;
            }
          }
          slIdx = bestIdx;
        }

        const markers: SeriesMarker<Time>[] = [];
        const entryCandle = candles[entryIdx];
        const slCandle = candles[slIdx];

        if (entryCandle) {
          markers.push({
            time: entryCandle.timeSec,
            position: isLong ? 'belowBar' : 'aboveBar',
            shape: isLong ? 'arrowUp' : 'arrowDown',
            color: '#38bdf8',
            text: `ENTRY $${formatSignalPrice(entryPrice)}`,
            size: 1.5,
          });
        }

        if (slCandle) {
          const sameBarAsEntry = entryCandle && slCandle.timeSec === entryCandle.timeSec;
          markers.push({
            time: slCandle.timeSec,
            position: sameBarAsEntry
              ? isLong
                ? 'aboveBar'
                : 'belowBar'
              : isLong
              ? 'belowBar'
              : 'aboveBar',
            shape: isLong ? 'arrowDown' : 'arrowUp',
            color: '#f43f5e',
            text: `SL HIT $${formatSignalPrice(slHitPrice || stopLoss)}`,
            size: 1.6,
          });
        }

        markers.sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
        markersPluginRef.current = createSeriesMarkers(candleSeries, markers);

        // Frame cleanly around Entry -> SL Hit -> Live candles while leaving full history scrollable
        const focusStart = Math.max(0, entryIdx - 18);
        const focusEnd = Math.min(candles.length - 1, Math.max(slIdx + 14, candles.length - 1));
        fitTradeRangeRef.current = { fromIdx: focusStart, toIdx: focusEnd };

        if (candles.length > 0 && candles.length > focusEnd - focusStart + 10) {
          chart.timeScale().setVisibleLogicalRange({
            from: focusStart,
            to: focusEnd + 3,
          });
        } else {
          chart.timeScale().fitContent();
        }

        setLoading(false);

        // Connect Real-Time Binance Kline WebSocket for live latest candle ticks
        const wsEndpoint =
          source === 'BINANCE_SPOT'
            ? `wss://stream.binance.com:9443/ws/${cleanSymbol.toLowerCase()}@kline_${tf}`
            : `wss://fstream.binance.com/ws/${cleanSymbol.toLowerCase()}@kline_${tf}`;

        const applyLiveKline = (k: { t: number; o: number; h: number; l: number; c: number }) => {
          if (cancelled) return;
          const timeSec = Math.floor(k.t / 1000) as UTCTimestamp;
          if (!Number.isFinite(timeSec) || !Number.isFinite(k.c) || k.c <= 0) return;
          candleSeries.update({
            time: timeSec,
            open: k.o,
            high: k.h,
            low: k.l,
            close: k.c,
          });
          setLatestCandle({
            timeMs: k.t,
            open: k.o,
            high: k.h,
            low: k.l,
            close: k.c,
            changePct: k.o > 0 ? ((k.c - k.o) / k.o) * 100 : 0,
          });
        };

        try {
          ws = new WebSocket(wsEndpoint);
          ws.onmessage = (evt) => {
            if (cancelled) return;
            try {
              const msg = JSON.parse(evt.data);
              const k = msg?.k;
              if (!k) return;
              applyLiveKline({
                t: Number(k.t),
                o: parseFloat(k.o),
                h: parseFloat(k.h),
                l: parseFloat(k.l),
                c: parseFloat(k.c),
              });
            } catch {
              // ignore malformed frame
            }
          };
        } catch {
          // fallback poll handles live ticks
        }

        // Backup 8s live kline poll if WebSocket is blocked or drops
        const pollUrl =
          source === 'BINANCE_SPOT'
            ? `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(
                cleanSymbol
              )}&interval=${encodeURIComponent(tf)}&limit=3`
            : `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(
                cleanSymbol
              )}&interval=${encodeURIComponent(tf)}&limit=3`;

        pollTimer = window.setInterval(async () => {
          if (cancelled) return;
          if (ws && ws.readyState === WebSocket.OPEN) return;
          try {
            let latest: { timeMs: number; open: number; high: number; low: number; close: number } | undefined;
            if (source !== 'PROXY') {
              const r = await fetch(pollUrl);
              if (r.ok) {
                const raw = await r.json();
                const parsed = Array.isArray(raw) ? parseBinanceRawKlines(raw) : [];
                latest = parsed[parsed.length - 1];
              }
            }
            if (!latest) {
              const proxyRes = await fetch(
                `/api/market/klines?symbol=${encodeURIComponent(cleanSymbol)}&interval=${encodeURIComponent(tf)}&limit=5`
              );
              if (proxyRes.ok) {
                const payload = await proxyRes.json();
                const rows = Array.isArray(payload?.candles) ? payload.candles : [];
                const lastRow = rows[rows.length - 1];
                if (lastRow && Number.isFinite(Number(lastRow.time)) && Number.isFinite(Number(lastRow.close))) {
                  latest = {
                    timeMs: Number(lastRow.time),
                    open: Number(lastRow.open),
                    high: Number(lastRow.high),
                    low: Number(lastRow.low),
                    close: Number(lastRow.close),
                  };
                }
              }
            }
            if (latest) {
              applyLiveKline({
                t: latest.timeMs,
                o: latest.open,
                h: latest.high,
                l: latest.low,
                c: latest.close,
              });
            }
          } catch {
            // ignore transient network failure
          }
        }, 8000);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : `Failed to load real Binance OHLCV candlesticks for ${cleanSymbol}.`
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      if (resizeObserver) resizeObserver.disconnect();
      markersPluginRef.current = null;
      seriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, [
    cleanSymbol,
    tf,
    tfMs,
    direction,
    entryPrice,
    stopLoss,
    slHitPrice,
    tpPrice,
    createdAt,
    slHitAt,
    precisionSpec.precision,
    precisionSpec.minMove,
    reloadNonce,
  ]);

  const activeOhlc = hoveredCandle || latestCandle;

  const handleFitTrade = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const range = fitTradeRangeRef.current;
    if (range) {
      chart.timeScale().setVisibleLogicalRange({
        from: range.fromIdx,
        to: range.toIdx + 3,
      });
    } else {
      chart.timeScale().fitContent();
    }
  };

  return (
    <div className="space-y-2">
      {/* Header Legend & Chart Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-slate-200 font-bold">
            {cleanSymbol.replace(/USDT$/, '/USDT')} · {tf.toUpperCase()} Candlesticks
          </span>
          <span className="text-sky-400">ENTRY ${formatSignalPrice(entryPrice)}</span>
          <span className="text-rose-400">SL ${formatSignalPrice(stopLoss)}</span>
          {typeof tpPrice === 'number' && tpPrice > 0 && (
            <span className="text-emerald-400">TP1 ${formatSignalPrice(tpPrice)}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleFitTrade}
            title="Fit Entry to SL Hit range"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#111A2E] hover:bg-[#17233D] border border-slate-700/80 text-[10px] text-slate-300 hover:text-white cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit Trade</span>
          </button>

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload Binance candles"
            className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#111A2E] hover:bg-[#17233D] border border-slate-700/80 text-[10px] text-slate-300 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Interactive OHLCV Hover Inspection Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#070B14] border border-slate-800/80 text-[10px] font-mono tabular-nums">
        {activeOhlc ? (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-slate-400">
                {formatDhakaTimestamp(activeOhlc.timeMs).dateStr}{' '}
                {formatDhakaTimestamp(activeOhlc.timeMs).shortTimeStr}
              </span>
              <span className="text-slate-400">
                O <span className="text-slate-200">${formatSignalPrice(activeOhlc.open)}</span>
              </span>
              <span className="text-slate-400">
                H <span className="text-emerald-300">${formatSignalPrice(activeOhlc.high)}</span>
              </span>
              <span className="text-slate-400">
                L <span className="text-rose-300">${formatSignalPrice(activeOhlc.low)}</span>
              </span>
              <span className="text-slate-400">
                C{' '}
                <span
                  className={
                    activeOhlc.close >= activeOhlc.open
                      ? 'text-emerald-400 font-bold'
                      : 'text-rose-400 font-bold'
                  }
                >
                  ${formatSignalPrice(activeOhlc.close)}
                </span>
              </span>
            </div>
            <span
              className={`font-bold ${
                activeOhlc.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {activeOhlc.changePct >= 0 ? '+' : ''}
              {activeOhlc.changePct.toFixed(2)}%
            </span>
          </>
        ) : (
          <span className="text-slate-500">
            Scroll to zoom · Drag to pan · Hover candles for OHLCV
          </span>
        )}
      </div>

      {/* Candlestick Canvas Container */}
      <div className="relative rounded-xl bg-[#070B14] border border-slate-800/80 overflow-hidden">
        <div ref={containerRef} className="w-full h-[310px]" />

        {loading && (
          <div className="absolute inset-0 bg-[#070B14]/85 flex flex-col items-center justify-center gap-2 font-mono text-xs text-slate-300 z-10">
            <RefreshCw className="w-5 h-5 text-sky-400 animate-spin" />
            <span>
              Loading real {cleanSymbol} ({tf.toUpperCase()}) Binance candlesticks...
            </span>
          </div>
        )}

        {!loading && error && (
          <div className="absolute inset-0 bg-[#070B14]/95 flex flex-col items-center justify-center gap-2 p-4 text-center font-mono text-xs text-rose-300 z-10">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="px-3 py-1 rounded-lg bg-[#111A2E] border border-slate-700 text-slate-200 hover:text-white cursor-pointer"
            >
              Retry Binance Fetch
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
