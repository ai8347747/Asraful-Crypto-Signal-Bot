import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CandlestickChart,
  Grid2x2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  TableProperties,
  TrendingUp,
} from 'lucide-react';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import { CentralSignalRecord } from '../utils/signalCenterStore';

export interface HomeTradingViewTerminalProps {
  discoveredPairs: DiscoveredPair[];
  livePrices: Record<string, number>;
  signals: CentralSignalRecord[];
  onInspectSymbol?: (symbol: string) => void;
}

type TerminalViewMode = 'chart' | 'heatmap' | 'screener';
type ChartEngineMode = 'tradingview' | 'native';
type WatchlistFilter = 'all' | 'volume' | 'gainers' | 'losers' | 'signals';
type SortField = 'volume' | 'change' | 'price' | 'symbol';
type TvTimeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

interface CandlePoint {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface MarketRow {
  symbol: string;
  baseCoin: string;
  price: number;
  change24hPct: number;
  quoteVolume24h: number;
  high24h?: number;
  low24h?: number;
  tickDir?: 'up' | 'down' | null;
  activeSignal?: CentralSignalRecord;
}

interface WsTickerDatum {
  price: number;
  change24hPct: number;
  quoteVolume24h: number;
  high24h: number;
  low24h: number;
  tickDir: 'up' | 'down' | null;
}

const TV_INTERVAL_MAP: Record<TvTimeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

const TIMEFRAME_OPTIONS: { id: TvTimeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
];

function formatMarketPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '--';
  if (price >= 10000) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 100) return price.toFixed(2);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.05) return price.toFixed(5);
  return price.toFixed(6);
}

function formatCompactUsd(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '--';
  if (vol >= 1_000_000_000) return `$${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `$${(vol / 1_000_000).toFixed(1)}M`;
  if (vol >= 1_000) return `$${(vol / 1_000).toFixed(0)}K`;
  return `$${Math.round(vol)}`;
}

function computeEmaSeries(closes: number[], period: number): number[] {
  if (!closes.length) return [];
  const k = 2 / (period + 1);
  const out = new Array<number>(closes.length);
  let ema = closes[0];
  out[0] = ema;
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * Official TradingView Advanced Real-Time Chart Embed
 */
const TradingViewEmbedWidget: React.FC<{
  symbol: string;
  timeframe: TvTimeframe;
  expanded: boolean;
}> = React.memo(({ symbol, timeframe, expanded }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = '';

    const widgetWrap = document.createElement('div');
    widgetWrap.className = 'tradingview-widget-container__widget';
    widgetWrap.style.height = '100%';
    widgetWrap.style.width = '100%';
    container.appendChild(widgetWrap);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    const cleanSymbol = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTCUSDT';
    script.textContent = JSON.stringify({
      autosize: true,
      symbol: `BINANCE:${cleanSymbol}.P`,
      interval: TV_INTERVAL_MAP[timeframe] || '15',
      timezone: 'Asia/Dhaka',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: '#0B111E',
      gridColor: 'rgba(148, 163, 184, 0.08)',
      allow_symbol_change: true,
      calendar: false,
      hide_side_toolbar: false,
      hide_top_toolbar: false,
      withdateranges: true,
      save_image: false,
      studies: ['STD;EMA'],
      support_host: 'https://www.tradingview.com',
    });
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [symbol, timeframe, expanded]);

  return (
    <div
      ref={containerRef}
      className="tradingview-widget-container w-full h-full bg-[#0B111E]"
    />
  );
});

TradingViewEmbedWidget.displayName = 'TradingViewEmbedWidget';

/**
 * Native High-Speed Interactive Candlestick Chart (Canvas) with EMA 20/50, Volume, Crosshair & Active Signal Overlays
 */
const NativeCandlestickChart: React.FC<{
  symbol: string;
  timeframe: TvTimeframe;
  livePrice: number;
  activeSignal?: CentralSignalRecord;
}> = ({ symbol, timeframe, livePrice, activeSignal }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 460 });

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    setLoading(true);
    setErrorMsg(null);

    const fetchKlines = async () => {
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(timeframe)}&limit=120`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const raw: CandlePoint[] = Array.isArray(data?.candles) ? data.candles : [];
        if (!active) return;
        if (raw.length < 5) {
          setErrorMsg('Live candle feed temporarily unavailable for this pair.');
          setCandles([]);
        } else {
          setCandles(raw.slice(-90));
        }
      } catch {
        if (active) {
          setErrorMsg('Unable to load live exchange klines right now.');
          setCandles([]);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchKlines();

    // Direct real-time Binance Futures candlestick stream (tick-by-tick live candle updates)
    try {
      const wsSym = symbol.toLowerCase();
      ws = new WebSocket(`wss://fstream.binance.com/ws/${wsSym}@kline_${timeframe}`);
      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(evt.data);
          const k = parsed?.k;
          if (!k) return;
          const bar: CandlePoint = {
            time: Number(k.t),
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
          };
          if (!Number.isFinite(bar.close) || bar.close <= 0) return;
          setCandles((prev) => {
            if (!prev.length) return prev;
            const last = prev[prev.length - 1];
            if (last.time === bar.time) {
              const next = prev.slice();
              next[next.length - 1] = bar;
              return next;
            }
            if (bar.time > last.time) {
              return [...prev.slice(-89), bar];
            }
            return prev;
          });
        } catch {
          // Ignore malformed frame
        }
      };
    } catch {
      // Fall back silently to REST refresh interval below
    }

    const timer = window.setInterval(fetchKlines, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(280, Math.floor(entry.contentRect.width));
        const h = Math.max(340, Math.floor(entry.contentRect.height));
        setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const mergedCandles = useMemo(() => {
    if (!candles.length) return candles;
    if (!Number.isFinite(livePrice) || livePrice <= 0) return candles;
    const copy = candles.slice();
    const last = { ...copy[copy.length - 1] };
    last.close = livePrice;
    last.high = Math.max(last.high, livePrice);
    last.low = Math.min(last.low, livePrice);
    copy[copy.length - 1] = last;
    return copy;
  }, [candles, livePrice]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mergedCandles.length) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvasSize;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padLeft = 10;
    const padRight = 76;
    const padTop = 26;
    const padBottom = 30;
    const volHeight = 56;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(120, height - padTop - padBottom - volHeight - 10);
    const volTop = padTop + plotH + 10;

    // Background
    ctx.fillStyle = '#0B111E';
    ctx.fillRect(0, 0, width, height);

    const closes = mergedCandles.map((c) => c.close);
    const ema20 = computeEmaSeries(closes, 20);
    const ema50 = computeEmaSeries(closes, 50);

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;
    for (const c of mergedCandles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
    }

    if (activeSignal) {
      const tp1Val = activeSignal.tp1 ?? activeSignal.tpTargets?.[0]?.price ?? 0;
      const levels = [activeSignal.entryPrice, tp1Val, activeSignal.stopLoss].filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
      );
      for (const lv of levels) {
        if (lv > minP * 0.85 && lv < maxP * 1.15) {
          minP = Math.min(minP, lv);
          maxP = Math.max(maxP, lv);
        }
      }
    }

    const range = Math.max(maxP - minP, maxP * 0.002 || 1e-6);
    minP -= range * 0.08;
    maxP += range * 0.08;
    const span = maxP - minP;

    const yForPrice = (p: number) => padTop + ((maxP - p) / span) * plotH;
    const stepX = plotW / mergedCandles.length;
    const bodyW = Math.max(2, Math.min(11, stepX * 0.65));

    // Horizontal grid & price axis labels
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    const gridRows = 5;
    for (let i = 0; i <= gridRows; i++) {
      const y = padTop + (plotH / gridRows) * i;
      const priceVal = maxP - (span / gridRows) * i;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();
      ctx.fillText(formatMarketPrice(priceVal), padLeft + plotW + 6, y + 4);
    }

    // Volume histogram
    for (let i = 0; i < mergedCandles.length; i++) {
      const c = mergedCandles[i];
      const cx = padLeft + i * stepX + stepX / 2;
      const isUp = c.close >= c.open;
      const vh = maxVol > 0 ? (c.volume / maxVol) * volHeight : 0;
      ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
      ctx.fillRect(cx - bodyW / 2, volTop + volHeight - vh, bodyW, vh);
    }

    // Candlesticks
    for (let i = 0; i < mergedCandles.length; i++) {
      const c = mergedCandles[i];
      const cx = padLeft + i * stepX + stepX / 2;
      const isUp = c.close >= c.open;
      const color = isUp ? '#10b981' : '#f43f5e';
      const yHigh = yForPrice(c.high);
      const yLow = yForPrice(c.low);
      const yOpen = yForPrice(c.open);
      const yClose = yForPrice(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const top = Math.min(yOpen, yClose);
      const h = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, top, bodyW, h);
    }

    // EMA 20 (Sky) & EMA 50 (Amber)
    const drawLine = (vals: number[], stroke: string) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < vals.length; i++) {
        const x = padLeft + i * stepX + stepX / 2;
        const y = yForPrice(vals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawLine(ema20, '#38bdf8');
    drawLine(ema50, '#f59e0b');

    // Active Signal Overlay Lines (Entry, TP1, SL)
    const drawLevelLine = (price: number, label: string, color: string) => {
      if (!Number.isFinite(price) || price <= minP || price >= maxP) return;
      const y = yForPrice(price);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = color;
      ctx.fillRect(padLeft + plotW + 2, y - 9, padRight - 4, 18);
      ctx.fillStyle = '#060A13';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(label, padLeft + plotW + 6, y + 3);
    };

    if (activeSignal) {
      const tp1Val = activeSignal.tp1 ?? activeSignal.tpTargets?.[0]?.price ?? 0;
      drawLevelLine(tp1Val, 'TP1', '#10b981');
      drawLevelLine(activeSignal.entryPrice, 'ENTRY', '#38bdf8');
      drawLevelLine(activeSignal.stopLoss, 'SL', '#f43f5e');
    }

    // Current live price line
    const lastCandle = mergedCandles[mergedCandles.length - 1];
    if (lastCandle) {
      const yLast = yForPrice(lastCandle.close);
      const isUp = lastCandle.close >= lastCandle.open;
      const tagColor = isUp ? '#10b981' : '#f43f5e';
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = tagColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, yLast);
      ctx.lineTo(padLeft + plotW, yLast);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = tagColor;
      ctx.fillRect(padLeft + plotW + 2, yLast - 9, padRight - 4, 18);
      ctx.fillStyle = '#060A13';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.fillText(formatMarketPrice(lastCandle.close), padLeft + plotW + 5, yLast + 3);
    }

    // Time axis labels
    ctx.fillStyle = '#64748b';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const timeTicks = 5;
    for (let i = 0; i < timeTicks; i++) {
      const idx = Math.min(
        mergedCandles.length - 1,
        Math.floor((i / Math.max(1, timeTicks - 1)) * (mergedCandles.length - 1))
      );
      const x = padLeft + idx * stepX + stepX / 2;
      const d = new Date(mergedCandles[idx].time);
      const label =
        timeframe === '1d'
          ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      ctx.fillText(label, x, height - 10);
    }

    // Crosshair on hover
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < mergedCandles.length) {
      const c = mergedCandles[hoverIdx];
      const cx = padLeft + hoverIdx * stepX + stepX / 2;
      const cy = yForPrice(c.close);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, volTop + volHeight);
      ctx.moveTo(padLeft, cy);
      ctx.lineTo(padLeft + plotW, cy);
      ctx.stroke();
      ctx.restore();
    }
  }, [mergedCandles, canvasSize, hoverIdx, activeSignal, timeframe]);

  const activeBar =
    hoverIdx !== null && mergedCandles[hoverIdx]
      ? mergedCandles[hoverIdx]
      : mergedCandles[mergedCandles.length - 1];

  return (
    <div
      ref={wrapperRef}
      className="relative w-full h-full bg-[#0B111E] select-none overflow-hidden"
      onMouseMove={(e) => {
        if (!mergedCandles.length || !wrapperRef.current) return;
        const rect = wrapperRef.current.getBoundingClientRect();
        const relX = e.clientX - rect.left - 10;
        const plotW = Math.max(100, rect.width - 86);
        const idx = Math.floor((relX / plotW) * mergedCandles.length);
        if (idx >= 0 && idx < mergedCandles.length) setHoverIdx(idx);
        else setHoverIdx(null);
      }}
      onMouseLeave={() => setHoverIdx(null)}
    >
      {/* OHLCV Readout Bar */}
      {activeBar && (
        <div className="absolute top-2 left-3 right-20 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums pointer-events-none">
          <span className="text-slate-400">
            O <strong className="text-slate-100">{formatMarketPrice(activeBar.open)}</strong>
          </span>
          <span className="text-slate-400">
            H <strong className="text-emerald-400">{formatMarketPrice(activeBar.high)}</strong>
          </span>
          <span className="text-slate-400">
            L <strong className="text-rose-400">{formatMarketPrice(activeBar.low)}</strong>
          </span>
          <span className="text-slate-400">
            C{' '}
            <strong className={activeBar.close >= activeBar.open ? 'text-emerald-400' : 'text-rose-400'}>
              {formatMarketPrice(activeBar.close)}
            </strong>
          </span>
          <span className="text-sky-400">EMA20</span>
          <span className="text-amber-400">EMA50</span>
        </div>
      )}

      {loading && !mergedCandles.length ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
          <RefreshCw className="w-5 h-5 animate-spin text-sky-400" />
          <span>Loading live candles for {symbol}...</span>
        </div>
      ) : errorMsg ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs px-6 text-center">
          <span>{errorMsg}</span>
        </div>
      ) : (
        <canvas ref={canvasRef} className="absolute inset-0 block w-full h-full cursor-crosshair" />
      )}
    </div>
  );
};

export const HomeTradingViewTerminal: React.FC<HomeTradingViewTerminalProps> = ({
  discoveredPairs,
  livePrices,
  signals,
  onInspectSymbol,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<TvTimeframe>('15m');
  const [viewMode, setViewMode] = useState<TerminalViewMode>('chart');
  const [chartEngine, setChartEngine] = useState<ChartEngineMode>('tradingview');
  const [watchlistFilter, setWatchlistFilter] = useState<WatchlistFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortField, setSortField] = useState<SortField>('volume');
  const [sortDesc, setSortDesc] = useState<boolean>(true);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [wsTickers, setWsTickers] = useState<Record<string, WsTickerDatum>>({});
  const [fetchedPairs, setFetchedPairs] = useState<DiscoveredPair[]>([]);
  const [feedState, setFeedState] = useState<'connecting' | 'ws_live' | 'rest_live'>('connecting');
  const wsBufferRef = useRef<Record<string, WsTickerDatum>>({});
  const wsDirtyRef = useRef<boolean>(false);

  // Immediate live multi-exchange discovery bootstrap (zero hardcoded/mock pairs)
  useEffect(() => {
    let active = true;
    const loadLiveMarket = async () => {
      try {
        const res = await fetch('/api/market/discover');
        if (!res.ok) return;
        const data = await res.json();
        if (active && Array.isArray(data?.pairs) && data.pairs.length > 0) {
          setFetchedPairs(data.pairs);
          setFeedState((prev) => (prev === 'ws_live' ? 'ws_live' : 'rest_live'));
        }
      } catch {
        // Keep existing live stream if temporary fetch hiccup occurs
      }
    };
    void loadLiveMarket();
    const poll = window.setInterval(loadLiveMarket, 12000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, []);

  // Direct sub-second Binance Futures All-Market WebSocket (!ticker@arr) with automatic spot WS failover
  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let endpointIdx = 0;
    const endpoints = [
      'wss://fstream.binance.com/ws/!ticker@arr',
      'wss://stream.binance.com:9443/ws/!ticker@arr',
    ];

    const connect = () => {
      if (!active) return;
      const url = endpoints[endpointIdx % endpoints.length];
      try {
        ws = new WebSocket(url);
        ws.onopen = () => {
          if (active) setFeedState('ws_live');
        };
        ws.onmessage = (evt) => {
          if (!active) return;
          try {
            const arr = JSON.parse(evt.data);
            if (!Array.isArray(arr)) return;
            const buf = wsBufferRef.current;
            for (const t of arr) {
              const sym = typeof t?.s === 'string' ? t.s.toUpperCase() : '';
              if (!sym.endsWith('USDT')) continue;
              const price = parseFloat(t.c);
              if (!Number.isFinite(price) || price <= 0) continue;
              const change24hPct = parseFloat(t.P);
              const quoteVolume24h = parseFloat(t.q);
              const high24h = parseFloat(t.h);
              const low24h = parseFloat(t.l);
              const prevPrice = buf[sym]?.price;
              const tickDir: 'up' | 'down' | null =
                typeof prevPrice === 'number' && prevPrice > 0 && price !== prevPrice
                  ? price > prevPrice
                    ? 'up'
                    : 'down'
                  : buf[sym]?.tickDir ?? null;
              buf[sym] = {
                price,
                change24hPct: Number.isFinite(change24hPct) ? change24hPct : 0,
                quoteVolume24h: Number.isFinite(quoteVolume24h) ? quoteVolume24h : 0,
                high24h: Number.isFinite(high24h) ? high24h : 0,
                low24h: Number.isFinite(low24h) ? low24h : 0,
                tickDir,
              };
              wsDirtyRef.current = true;
            }
          } catch {
            // Ignore malformed WS frame
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {
            // Ignore close error
          }
        };
        ws.onclose = () => {
          if (!active) return;
          endpointIdx += 1;
          reconnectTimer = window.setTimeout(connect, 3000);
        };
      } catch {
        endpointIdx += 1;
        reconnectTimer = window.setTimeout(connect, 4000);
      }
    };

    connect();

    // Smooth 500ms batched flush keeps UI silky smooth while displaying real-time sub-second ticks
    const flushTimer = window.setInterval(() => {
      if (!active || !wsDirtyRef.current) return;
      wsDirtyRef.current = false;
      setWsTickers({ ...wsBufferRef.current });
    }, 500);

    return () => {
      active = false;
      window.clearInterval(flushTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
      }
    };
  }, []);

  // Map active signals by symbol so watchlist & chart can surface live trade levels
  const activeSignalBySymbol = useMemo(() => {
    const map = new Map<string, CentralSignalRecord>();
    for (const sig of signals) {
      if (sig.signalStatus === 'SL HIT') continue;
      const sym = sig.symbol.toUpperCase();
      const existing = map.get(sym);
      if (!existing || sig.createdAt > existing.createdAt) {
        map.set(sym, sig);
      }
    }
    return map;
  }, [signals]);

  // Unified 100% live real-time market table (verified exchange pairs merged with live !ticker@arr WebSocket)
  const marketRows: MarketRow[] = useMemo(() => {
    const sourcePairs = discoveredPairs.length > 0 ? discoveredPairs : fetchedPairs;
    if (sourcePairs.length > 0) {
      return sourcePairs.map((pair) => {
        const sym = pair.symbol.toUpperCase();
        const wsLive = wsTickers[sym];
        const appWsPrice = livePrices[sym];
        const restPrice =
          pair.markPrice || pair.prices?.binance || pair.prices?.bybit || pair.prices?.okx || pair.prices?.bitget || 0;
        const resolvedPrice =
          wsLive && wsLive.price > 0
            ? wsLive.price
            : Number.isFinite(appWsPrice) && appWsPrice > 0
            ? appWsPrice
            : restPrice;
        return {
          symbol: sym,
          baseCoin: pair.baseCoin || sym.replace(/USDT$/, ''),
          price: resolvedPrice,
          change24hPct:
            wsLive && Number.isFinite(wsLive.change24hPct)
              ? wsLive.change24hPct
              : Number.isFinite(pair.change24hPct)
              ? pair.change24hPct
              : 0,
          quoteVolume24h:
            wsLive && wsLive.quoteVolume24h > 0
              ? wsLive.quoteVolume24h
              : Number.isFinite(pair.quoteVolume24h)
              ? pair.quoteVolume24h
              : 0,
          high24h: wsLive?.high24h,
          low24h: wsLive?.low24h,
          tickDir: wsLive?.tickDir ?? null,
          activeSignal: activeSignalBySymbol.get(sym),
        };
      });
    }

    // If WebSocket arrived even before /api/market/discover finished, build strictly from real WS ticks
    const wsEntries = Object.entries(wsTickers);
    if (wsEntries.length > 0) {
      return wsEntries
        .filter(([sym, v]) => /^[A-Z0-9]{2,14}USDT$/.test(sym) && v.price > 0 && v.quoteVolume24h >= 1_000_000)
        .map(([sym, v]) => ({
          symbol: sym,
          baseCoin: sym.replace(/USDT$/, ''),
          price: v.price,
          change24hPct: v.change24hPct,
          quoteVolume24h: v.quoteVolume24h,
          high24h: v.high24h,
          low24h: v.low24h,
          tickDir: v.tickDir,
          activeSignal: activeSignalBySymbol.get(sym),
        }));
    }

    return [];
  }, [discoveredPairs, fetchedPairs, wsTickers, livePrices, activeSignalBySymbol]);

  const selectedRow = useMemo(() => {
    const upper = selectedSymbol.toUpperCase();
    const matched = marketRows.find((r) => r.symbol === upper);
    if (matched) return matched;
    const wsLive = wsTickers[upper];
    return {
      symbol: upper,
      baseCoin: upper.replace(/USDT$/, ''),
      price: wsLive?.price || livePrices[upper] || 0,
      change24hPct: wsLive?.change24hPct || 0,
      quoteVolume24h: wsLive?.quoteVolume24h || 0,
      high24h: wsLive?.high24h,
      low24h: wsLive?.low24h,
      tickDir: wsLive?.tickDir ?? null,
      activeSignal: activeSignalBySymbol.get(upper),
    };
  }, [marketRows, selectedSymbol, wsTickers, livePrices, activeSignalBySymbol]);

  // Top marquee strip: major benchmarks + highest volume active coins
  const tickerStripRows = useMemo(() => {
    const priority = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'];
    const bySym = new Map(marketRows.map((r) => [r.symbol, r]));
    const picked: MarketRow[] = [];
    const seen = new Set<string>();

    for (const sym of priority) {
      const row = bySym.get(sym);
      if (row) {
        picked.push(row);
        seen.add(sym);
      }
    }
    const rest = marketRows
      .filter((r) => !seen.has(r.symbol))
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
      .slice(0, Math.max(0, 14 - picked.length));

    return [...picked, ...rest];
  }, [marketRows]);

  // Filtered + sorted rows for Watchlist & Screener
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    let list = marketRows.filter((row) => {
      if (q && !row.symbol.includes(q) && !row.baseCoin.includes(q)) return false;
      if (watchlistFilter === 'gainers') return row.change24hPct > 0;
      if (watchlistFilter === 'losers') return row.change24hPct < 0;
      if (watchlistFilter === 'signals') return Boolean(row.activeSignal);
      return true;
    });

    list = [...list].sort((a, b) => {
      if (watchlistFilter === 'gainers') return b.change24hPct - a.change24hPct;
      if (watchlistFilter === 'losers') return a.change24hPct - b.change24hPct;
      if (watchlistFilter === 'volume') return b.quoteVolume24h - a.quoteVolume24h;

      let cmp = 0;
      if (sortField === 'symbol') cmp = a.symbol.localeCompare(b.symbol);
      else if (sortField === 'price') cmp = a.price - b.price;
      else if (sortField === 'change') cmp = a.change24hPct - b.change24hPct;
      else cmp = a.quoteVolume24h - b.quoteVolume24h;

      return sortDesc ? -cmp : cmp;
    });

    return list;
  }, [marketRows, searchQuery, watchlistFilter, sortField, sortDesc]);

  // Top 36 liquid coins for the At-a-Glance Crypto Market Heatmap
  const heatmapRows = useMemo(() => {
    return [...marketRows]
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
      .slice(0, 36);
  }, [marketRows]);

  // Global market breadth metrics
  const breadthStats = useMemo(() => {
    const total = marketRows.length;
    let advancers = 0;
    let totalVol = 0;
    for (const r of marketRows) {
      if (r.change24hPct >= 0) advancers += 1;
      totalVol += r.quoteVolume24h;
    }
    return {
      total,
      advancers,
      decliners: total - advancers,
      totalVol,
    };
  }, [marketRows]);

  const handleSelectCoin = (sym: string, switchToChart = true) => {
    setSelectedSymbol(sym);
    if (switchToChart) {
      setViewMode('chart');
    }
  };

  const handleToggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDesc((prev) => !prev);
    } else {
      setSortField(field);
      setSortDesc(true);
    }
  };

  const getHeatmapTileClasses = (pct: number) => {
    if (pct >= 5) return 'bg-emerald-600/85 hover:bg-emerald-500/90 text-white border-emerald-400/40';
    if (pct >= 2) return 'bg-emerald-700/70 hover:bg-emerald-600/80 text-emerald-50 border-emerald-500/30';
    if (pct > 0) return 'bg-emerald-900/55 hover:bg-emerald-800/70 text-emerald-100 border-emerald-700/40';
    if (pct === 0) return 'bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border-slate-700';
    if (pct > -2) return 'bg-rose-900/55 hover:bg-rose-800/70 text-rose-100 border-rose-700/40';
    if (pct > -5) return 'bg-rose-700/70 hover:bg-rose-600/80 text-rose-50 border-rose-500/30';
    return 'bg-rose-600/85 hover:bg-rose-500/90 text-white border-rose-400/40';
  };

  const isSelectedUp = selectedRow.change24hPct >= 0;

  return (
    <section
      aria-label="Crypto Market Terminal"
      className={
        isExpanded
          ? 'fixed inset-0 z-50 bg-[#070C17] flex flex-col overflow-hidden'
          : 'rounded-2xl bg-[#0B111E] border border-slate-800/90 overflow-hidden shadow-2xl'
      }
    >
      {/* 1. Top Market Ticker Strip (All-Market Glance) */}
      <div className="border-b border-slate-800/90 bg-[#080D18] px-3 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 pr-3 border-r border-slate-800 shrink-0 text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
          <CandlestickChart className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="font-semibold text-slate-100 font-sans">Market Terminal</span>
          <span aria-hidden="true">·</span>
          <span className={feedState === 'ws_live' ? 'text-emerald-400' : 'text-sky-400'}>
            {feedState === 'ws_live'
              ? 'Binance WS Live'
              : feedState === 'rest_live'
              ? 'Exchange Live'
              : 'Connecting...'}
          </span>
          {breadthStats.total > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{breadthStats.total} Pairs</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400">{breadthStats.advancers} Up</span>
              <span aria-hidden="true">/</span>
              <span className="text-rose-400">{breadthStats.decliners} Down</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {tickerStripRows.length === 0 ? (
            <span className="text-xs text-slate-500 font-mono px-2 py-1 whitespace-nowrap">
              Streaming live Binance / Bybit / OKX perpetual tickers...
            </span>
          ) : (
            tickerStripRows.map((row) => {
              const active = row.symbol === selectedRow.symbol;
              const up = row.change24hPct >= 0;
              return (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => handleSelectCoin(row.symbol, true)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 text-white border border-sky-500/50'
                      : 'bg-[#0F1729] hover:bg-[#162138] text-slate-300 border border-slate-800/80'
                  }`}
                >
                  <span className="font-semibold">{row.baseCoin}</span>
                  <span
                    className={
                      row.tickDir === 'up'
                        ? 'text-emerald-300'
                        : row.tickDir === 'down'
                        ? 'text-rose-300'
                        : 'text-slate-200'
                    }
                  >
                    ${formatMarketPrice(row.price)}
                  </span>
                  <span className={up ? 'text-emerald-400' : 'text-rose-400'}>
                    {up ? '+' : ''}
                    {row.change24hPct.toFixed(2)}%
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 2. Terminal Control Bar */}
      <div className="border-b border-slate-800/90 bg-[#0D1424] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Selected Instrument Header (Clean unboxed metadata) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-white tracking-tight font-mono whitespace-nowrap">
              {selectedRow.symbol}
            </h2>
            <span className="text-xs text-slate-400 whitespace-nowrap">Binance Perp</span>
          </div>
          <span className="text-slate-700 hidden sm:inline" aria-hidden="true">
            |
          </span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-xs sm:text-sm">
            <span
              className={`font-bold transition-colors ${
                selectedRow.tickDir === 'up'
                  ? 'text-emerald-300'
                  : selectedRow.tickDir === 'down'
                  ? 'text-rose-300'
                  : 'text-white'
              }`}
            >
              ${formatMarketPrice(selectedRow.price)}
            </span>
            <span
              className={`inline-flex items-center gap-0.5 font-semibold ${
                isSelectedUp ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {isSelectedUp ? (
                <ArrowUpRight className="w-3.5 h-3.5" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5" />
              )}
              {isSelectedUp ? '+' : ''}
              {selectedRow.change24hPct.toFixed(2)}%
            </span>
            <span className="text-slate-600 hidden md:inline" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-slate-400 hidden md:inline whitespace-nowrap">
              24h Vol {formatCompactUsd(selectedRow.quoteVolume24h)}
            </span>
            {typeof selectedRow.high24h === 'number' &&
              selectedRow.high24h > 0 &&
              typeof selectedRow.low24h === 'number' &&
              selectedRow.low24h > 0 && (
                <>
                  <span className="text-slate-600 hidden xl:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-slate-400 hidden xl:inline whitespace-nowrap">
                    H ${formatMarketPrice(selectedRow.high24h)} / L ${formatMarketPrice(selectedRow.low24h)}
                  </span>
                </>
              )}
          </div>
        </div>

        {/* Interactive View Mode, Timeframe & Engine Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary View Mode Switcher */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080D18] border border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('chart')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'chart'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5" />
              <span>Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('heatmap')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'heatmap'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
              <span>Heatmap</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('screener')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'screener'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <TableProperties className="w-3.5 h-3.5" />
              <span>Screener</span>
            </button>
          </div>

          {/* Timeframe Selector (Chart Mode) */}
          {viewMode === 'chart' && (
            <>
              <div className="flex items-center gap-0.5 p-1 rounded-lg bg-[#080D18] border border-slate-800">
                {TIMEFRAME_OPTIONS.map((tf) => (
                  <button
                    key={tf.id}
                    type="button"
                    onClick={() => setTimeframe(tf.id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      timeframe === tf.id
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>

              {/* TradingView Embed vs Native Signal-Overlay Engine */}
              <div className="flex items-center gap-0.5 p-1 rounded-lg bg-[#080D18] border border-slate-800">
                <button
                  type="button"
                  onClick={() => setChartEngine('tradingview')}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    chartEngine === 'tradingview'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  TradingView
                </button>
                <button
                  type="button"
                  onClick={() => setChartEngine('native')}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    chartEngine === 'native'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Signal Levels
                </button>
              </div>
            </>
          )}

          {onInspectSymbol && (
            <button
              type="button"
              onClick={() => onInspectSymbol(selectedRow.symbol)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Analyze</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-label={isExpanded ? 'Exit fullscreen terminal' : 'Expand terminal'}
            title={isExpanded ? 'Exit fullscreen' : 'Expand terminal'}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* 3. Main Terminal Split Body (Left: Chart / Heatmap / Screener · Right: Live Watchlist) */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-[1fr_320px] items-stretch ${
          isExpanded ? 'flex-1 min-h-0' : ''
        }`}
      >
        {/* Left Primary Viewport */}
        <div
          className={`border-b lg:border-b-0 lg:border-r border-slate-800/90 bg-[#0B111E] flex flex-col min-w-0 ${
            isExpanded ? 'h-full min-h-0' : 'h-[440px] sm:h-[520px]'
          }`}
        >
          {viewMode === 'chart' && (
            <div className="flex-1 min-h-0 w-full">
              {chartEngine === 'tradingview' ? (
                <TradingViewEmbedWidget
                  symbol={selectedRow.symbol}
                  timeframe={timeframe}
                  expanded={isExpanded}
                />
              ) : (
                <NativeCandlestickChart
                  symbol={selectedRow.symbol}
                  timeframe={timeframe}
                  livePrice={selectedRow.price}
                  activeSignal={selectedRow.activeSignal}
                />
              )}
            </div>
          )}

          {viewMode === 'heatmap' && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  Top {heatmapRows.length} Crypto Futures by 24h Volume · Click any block to open live chart
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  Total Vol {formatCompactUsd(breadthStats.totalVol)}
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-1.5">
                {heatmapRows.map((row, idx) => {
                  const isHeroTile = idx < 2;
                  const up = row.change24hPct >= 0;
                  return (
                    <button
                      key={row.symbol}
                      type="button"
                      onClick={() => handleSelectCoin(row.symbol, true)}
                      className={`text-left rounded-lg border p-2.5 flex flex-col justify-between transition-transform duration-150 active:scale-[0.98] cursor-pointer ${getHeatmapTileClasses(
                        row.change24hPct
                      )} ${isHeroTile ? 'col-span-2 sm:col-span-2 min-h-[96px]' : 'min-h-[82px]'}`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs sm:text-sm font-bold tracking-tight truncate">
                          {row.baseCoin}
                        </span>
                        {row.activeSignal && (
                          <span className="text-[10px] font-mono font-bold opacity-90">
                            {row.activeSignal.direction}
                          </span>
                        )}
                      </div>
                      <div className="font-mono tabular-nums space-y-0.5">
                        <div className="text-xs sm:text-sm font-extrabold">
                          {up ? '+' : ''}
                          {row.change24hPct.toFixed(2)}%
                        </div>
                        <div className="text-[10px] opacity-85 truncate">
                          ${formatMarketPrice(row.price)} · {formatCompactUsd(row.quoteVolume24h)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {viewMode === 'screener' && (
            <div className="flex-1 overflow-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-[#0D1424] border-b border-slate-800 text-[11px] text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('symbol')}
                        className="hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        Pair {sortField === 'symbol' ? (sortDesc ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-semibold">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('price')}
                        className="hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        Last Price {sortField === 'price' ? (sortDesc ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-semibold">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('change')}
                        className="hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        24h Change {sortField === 'change' ? (sortDesc ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-semibold hidden sm:table-cell">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('volume')}
                        className="hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        24h Volume {sortField === 'volume' ? (sortDesc ? '↓' : '↑') : ''}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs font-mono tabular-nums">
                  {filteredRows.slice(0, 80).map((row) => {
                    const up = row.change24hPct >= 0;
                    const isSelected = row.symbol === selectedRow.symbol;
                    return (
                      <tr
                        key={row.symbol}
                        onClick={() => handleSelectCoin(row.symbol, true)}
                        className={`h-10 transition-colors cursor-pointer ${
                          isSelected ? 'bg-sky-500/10' : 'hover:bg-[#121B30]'
                        }`}
                      >
                        <td className="px-3 font-semibold text-slate-100 whitespace-nowrap">
                          <span>{row.baseCoin}</span>
                          <span className="text-slate-500">/USDT</span>
                          {row.activeSignal && (
                            <span
                              className={`ml-2 text-[10px] font-bold ${
                                row.activeSignal.direction === 'LONG'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {row.activeSignal.direction}
                            </span>
                          )}
                        </td>
                        <td className="px-3 text-right text-slate-100 whitespace-nowrap">
                          ${formatMarketPrice(row.price)}
                        </td>
                        <td
                          className={`px-3 text-right font-semibold whitespace-nowrap ${
                            up ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {up ? '+' : ''}
                          {row.change24hPct.toFixed(2)}%
                        </td>
                        <td className="px-3 text-right text-slate-400 hidden sm:table-cell whitespace-nowrap">
                          {formatCompactUsd(row.quoteVolume24h)}
                        </td>
                        <td className="px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectCoin(row.symbol, true);
                            }}
                            className="text-sky-400 hover:text-sky-300 font-sans font-semibold text-[11px] cursor-pointer"
                          >
                            Chart
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-400 font-sans">
                        No crypto pairs match your current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Docked Watchlist Sidebar (TradingView Style) */}
        <aside
          aria-label="Crypto Market Watchlist"
          className={`bg-[#090F1C] flex flex-col min-w-0 ${
            isExpanded ? 'h-full min-h-0' : 'h-[360px] lg:h-[520px]'
          }`}
        >
          {/* Search Input + Category Filter Tabs */}
          <div className="p-2.5 border-b border-slate-800/90 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search coin (BTC, ETH, SOL)..."
                className="w-full bg-[#0F172A] border border-slate-800 focus:border-sky-500/60 focus:outline-none rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'volume', label: 'Top Vol' },
                  { id: 'gainers', label: 'Gainers' },
                  { id: 'losers', label: 'Losers' },
                  { id: 'signals', label: 'Signals' },
                ] as { id: WatchlistFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWatchlistFilter(tab.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    watchlistFilter === tab.id
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Column Headers */}
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 px-3 py-1.5 border-b border-slate-800/70 text-[10px] text-slate-500 font-semibold">
            <span>Symbol</span>
            <span className="text-right">Last</span>
            <span className="text-right w-16">24h %</span>
          </div>

          {/* Scrollable Watchlist Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40">
            {filteredRows.slice(0, 100).map((row) => {
              const active = row.symbol === selectedRow.symbol;
              const up = row.change24hPct >= 0;
              return (
                <button
                  key={row.symbol}
                  type="button"
                  onClick={() => handleSelectCoin(row.symbol, viewMode !== 'screener')}
                  className={`w-full grid grid-cols-[1fr_auto_auto] items-center gap-2 px-3 py-2 text-left transition-colors cursor-pointer ${
                    active ? 'bg-sky-500/15' : 'hover:bg-[#111B30]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-bold font-mono truncate ${
                          active ? 'text-sky-300' : 'text-slate-100'
                        }`}
                      >
                        {row.baseCoin}
                      </span>
                      {row.activeSignal && (
                        <span
                          className={`text-[9px] font-mono font-bold ${
                            row.activeSignal.direction === 'LONG'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {row.activeSignal.direction === 'LONG' ? 'LONG' : 'SHORT'}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono tabular-nums truncate">
                      Vol {formatCompactUsd(row.quoteVolume24h)}
                    </div>
                  </div>

                  <div
                    className={`text-xs font-mono tabular-nums text-right whitespace-nowrap ${
                      row.tickDir === 'up'
                        ? 'text-emerald-300'
                        : row.tickDir === 'down'
                        ? 'text-rose-300'
                        : 'text-slate-200'
                    }`}
                  >
                    ${formatMarketPrice(row.price)}
                  </div>

                  <div
                    className={`w-16 text-right text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${
                      up ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {up ? '+' : ''}
                    {row.change24hPct.toFixed(2)}%
                  </div>
                </button>
              );
            })}

            {filteredRows.length === 0 && marketRows.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-sky-400" />
                <span>Connecting to live Binance Futures stream...</span>
              </div>
            )}

            {filteredRows.length === 0 && marketRows.length > 0 && (
              <div className="p-6 text-center text-xs text-slate-400 space-y-2">
                <p>No coins matched &ldquo;{searchQuery || watchlistFilter}&rdquo;.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setWatchlistFilter('all');
                  }}
                  className="text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
                >
                  Reset filters
                </button>
              </div>
            )}
          </div>

          {/* Active Signal / Quick Detail Footer for Selected Coin */}
          {selectedRow.activeSignal && (
            <div className="border-t border-slate-800/90 bg-[#0D1527] px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-sky-400" />
                  Active {selectedRow.activeSignal.direction} Signal
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  {selectedRow.activeSignal.recommendedLeverage}x · {selectedRow.activeSignal.confidence}%
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-500">Entry</div>
                  <div className="text-sky-300 font-semibold">
                    ${formatMarketPrice(selectedRow.activeSignal.entryPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">TP1</div>
                  <div className="text-emerald-400 font-semibold">
                    ${formatMarketPrice(selectedRow.activeSignal.tp1 ?? selectedRow.activeSignal.tpTargets?.[0]?.price ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">SL</div>
                  <div className="text-rose-400 font-semibold">
                    ${formatMarketPrice(selectedRow.activeSignal.stopLoss)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
};
