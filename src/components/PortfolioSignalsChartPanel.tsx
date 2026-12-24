import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PieChart,
  Radio,
  RefreshCw,
  Clock,
  ArrowUpRight,
  Target,
  BarChart2,
  X,
  CheckCircle2,
  Crosshair,
  ShieldAlert,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { CentralSignalRecord, formatDhakaTimestamp, formatSignalPrice } from '../utils/signalCenterStore';
import { DiscoveredPair } from '../services/multiExchangeFeed';
import {
  computeNetRoiPct,
  partitionTodayPortfolioSignals,
  TodayPortfolioClassification,
} from '../services/globalPortfolioSync';
import {
  calculateTradeMetrics,
  getRoundTripFeeRate,
  isValidCryptoTicker,
  subscribeTradeSettingsChange,
} from '../utils/tradeMetrics';
import { ActiveTradeOrderflowAlert } from '../utils/activeTradeOrderflowGuard';

export type PortfolioFilterMode =
  | 'all'
  | 'today_all'
  | 'today_gainers_10'
  | 'today_loss'
  | 'today_be'
  | 'today_pending'
  | 'entry_hit';

export interface PortfolioSignalsChartPanelProps {
  signals: CentralSignalRecord[];
  discoveredPairs: DiscoveredPair[];
  livePrices?: Record<string, number>;
  orderflowAlerts?: Record<string, ActiveTradeOrderflowAlert>;
  activeFilter?: PortfolioFilterMode;
  onFilterChange?: (filter: PortfolioFilterMode) => void;
  onSelectSignalDetail: (sig: CentralSignalRecord) => void;
  onOpenSignalsTab: () => void;
  onOpenAnalyticsTab: () => void;
  onOpenSlFailureAnalysis?: (sig: CentralSignalRecord) => void;
  onOpenTpWinAnalysis?: (sig: CentralSignalRecord) => void;
  getRelativeTime: (ts: number) => string;
  highlightedSignalId?: string | null;
  autoOpenChartSignalId?: string | null;
}

interface MiniCandlePoint {
  timeLabel: string;
  price: number;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

interface EntryHitRecord {
  hitAt: number;
  hitPrice: number;
}

const ENTRY_HIT_STORAGE_KEY = 'asraful_portfolio_entry_hits_v1';

function readStoredEntryHits(): Record<string, EntryHitRecord> {
  try {
    const raw = localStorage.getItem(ENTRY_HIT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStoredEntryHits(map: Record<string, EntryHitRecord>): void {
  try {
    const keys = Object.keys(map);
    const trimmed: Record<string, EntryHitRecord> = {};
    for (const k of keys.slice(-250)) {
      trimmed[k] = map[k];
    }
    localStorage.setItem(ENTRY_HIT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

function formatEntryHitTimeBst(ts: number): { timeOnly: string; dateOnly: string } {
  const d = formatDhakaTimestamp(ts);
  return { timeOnly: d.shortTimeStr, dateOnly: d.dateStr };
}

const EMPTY_LIVE_PRICES: Record<string, number> = {};

const PortfolioLevelsChart: React.FC<{
  chartId: string;
  series: MiniCandlePoint[];
  entry: number;
  stopLoss: number;
  isBreakeven?: boolean;
  tpLevels: { level: number; price: number }[];
}> = React.memo(({ chartId, series, entry, stopLoss, isBreakeven, tpLevels }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (series.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center text-xs font-mono text-slate-500">
        Waiting for live candle data...
      </div>
    );
  }

  const entryNum = Number(entry);
  const stopLossNum = Number(stopLoss);

  const width = 560;
  const height = 220;
  const padLeft = 10;
  const padRight = 68;
  const padTop = 14;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const prices = series.map((p) => Number(p.price)).filter((v) => Number.isFinite(v) && v > 0);
  const refValues = [entryNum, stopLossNum, ...tpLevels.map((t) => Number(t.price))].filter(
    (v) => Number.isFinite(v) && v > 0
  );
  const allVals = [...prices, ...refValues];
  let rawMin = allVals.length > 0 ? Math.min(...allVals) : entryNum * 0.99;
  let rawMax = allVals.length > 0 ? Math.max(...allVals) : entryNum * 1.01;
  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || rawMin === rawMax) {
    rawMin = entryNum * 0.99 || 1;
    rawMax = entryNum * 1.01 || 2;
  }
  const span = rawMax - rawMin;
  const minP = Math.min(rawMin * 0.998, rawMin - span * 0.08);
  const maxP = Math.max(rawMax * 1.002, rawMax + span * 0.08);

  const toX = (i: number) =>
    series.length <= 1 ? padLeft + plotW / 2 : padLeft + (i / (series.length - 1)) * plotW;
  const toY = (price: number) => padTop + ((maxP - Number(price)) / (maxP - minP)) * plotH;

  const linePoints = series.map((pt, i) => `${toX(i).toFixed(1)},${toY(pt.price).toFixed(1)}`).join(' ');
  const firstX = toX(0).toFixed(1);
  const lastX = toX(series.length - 1).toFixed(1);
  const baseY = (padTop + plotH).toFixed(1);
  const areaPath = `M ${firstX},${baseY} L ${linePoints.replace(/ /g, ' L ')} L ${lastX},${baseY} Z`;

  const gridPrices = [0, 0.33, 0.66, 1].map((t) => maxP - t * (maxP - minP));
  const xTickIndices =
    series.length <= 4
      ? series.map((_, i) => i)
      : [0, Math.floor(series.length * 0.33), Math.floor(series.length * 0.66), series.length - 1];

  const activePoint = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;
  const safeGradId = `pf_grad_${chartId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const renderLevel = (yVal: number, label: string, color: string, dashed: boolean) => {
    if (!Number.isFinite(yVal) || yVal <= 0) return null;
    const y = toY(yVal);
    if (y < padTop - 4 || y > padTop + plotH + 4) return null;
    return (
      <g key={label}>
        <line
          x1={padLeft}
          y1={y}
          x2={padLeft + plotW}
          y2={y}
          stroke={color}
          strokeWidth={dashed ? 1.1 : 1.6}
          strokeDasharray={dashed ? '4 3' : undefined}
        />
        <text x={padLeft + 4} y={Math.max(padTop + 9, y - 3)} fill={color} fontSize="9" fontWeight="700">
          {label}
        </text>
      </g>
    );
  };

  return (
    <div className="relative w-full h-full select-none">
      {activePoint && (
        <div className="absolute top-1 right-16 z-10 px-2 py-0.5 rounded-md bg-[#0B111E]/95 border border-slate-700 text-[10px] font-mono text-slate-200 pointer-events-none tabular-nums">
          {activePoint.timeLabel} · <span className="text-emerald-400 font-bold">${formatSignalPrice(activePoint.price)}</span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-full block"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const relX = ((e.clientX - rect.left) / rect.width) * width - padLeft;
          const idx = Math.round((relX / plotW) * (series.length - 1));
          if (idx >= 0 && idx < series.length) setHoverIdx(idx);
          else setHoverIdx(null);
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={safeGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
          </linearGradient>
        </defs>

        {gridPrices.map((gp, i) => {
          const y = toY(gp);
          return (
            <g key={`grid_${i}`}>
              <line x1={padLeft} y1={y} x2={padLeft + plotW} y2={y} stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
              <text x={padLeft + plotW + 5} y={y + 3} fill="#64748b" fontSize="9" fontFamily="monospace">
                {formatSignalPrice(gp)}
              </text>
            </g>
          );
        })}

        {Boolean(isBreakeven) || (entryNum > 0 && Math.abs(stopLossNum - entryNum) / entryNum < 1e-6) ? (
          renderLevel(entryNum, 'EP / SL (BE)', '#38bdf8', false)
        ) : (
          <>
            {renderLevel(stopLossNum, 'SL', '#fb7185', true)}
            {renderLevel(entryNum, 'EP', '#38bdf8', false)}
          </>
        )}
        {tpLevels.map((tp) => renderLevel(Number(tp.price), `TP${tp.level}`, '#34d399', true))}

        <path d={areaPath} fill={`url(#${safeGradId})`} />
        <polyline fill="none" stroke="#10b981" strokeWidth="2" points={linePoints} />

        {hoverIdx !== null && series[hoverIdx] && (
          <g>
            <line
              x1={toX(hoverIdx)}
              y1={padTop}
              x2={toX(hoverIdx)}
              y2={padTop + plotH}
              stroke="rgba(148,163,184,0.35)"
              strokeDasharray="3 3"
            />
            <circle cx={toX(hoverIdx)} cy={toY(series[hoverIdx].price)} r="3.5" fill="#10b981" stroke="#0B111E" strokeWidth="1.5" />
          </g>
        )}

        {xTickIndices.map((idx) => (
          <text
            key={`xt_${idx}`}
            x={toX(idx)}
            y={height - 6}
            textAnchor={idx === 0 ? 'start' : idx === series.length - 1 ? 'end' : 'middle'}
            fill="#64748b"
            fontSize="9"
            fontFamily="monospace"
          >
            {series[idx]?.timeLabel || ''}
          </text>
        ))}
      </svg>
    </div>
  );
});
PortfolioLevelsChart.displayName = 'PortfolioLevelsChart';

export const PortfolioSignalsChartPanel: React.FC<PortfolioSignalsChartPanelProps> = ({
  signals,
  discoveredPairs,
  livePrices = EMPTY_LIVE_PRICES,
  orderflowAlerts,
  activeFilter,
  onFilterChange,
  onSelectSignalDetail,
  onOpenSignalsTab,
  onOpenAnalyticsTab,
  onOpenSlFailureAnalysis,
  onOpenTpWinAnalysis,
  highlightedSignalId,
  autoOpenChartSignalId,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [wsPrices, setWsPrices] = useState<Record<string, number>>({});
  const [extremesMap, setExtremesMap] = useState<Record<string, { high: number; low: number }>>({});
  const [signalExtremesMap, setSignalExtremesMap] = useState<Record<string, { high: number; low: number }>>({});
  const [entryHitMap, setEntryHitMap] = useState<Record<string, EntryHitRecord>>(() => readStoredEntryHits());
  const [chartSignalId, setChartSignalId] = useState<string | null>(autoOpenChartSignalId || null);

  useEffect(() => {
    if (autoOpenChartSignalId) {
      setChartSignalId(autoOpenChartSignalId);
    }
  }, [autoOpenChartSignalId]);
  const [chartSeries, setChartSeries] = useState<MiniCandlePoint[]>([]);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [localFilter, setLocalFilter] = useState<PortfolioFilterMode>('all');
  const currentFilter = activeFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const wsRef = useRef<WebSocket | null>(null);
  const wsPricesBufRef = useRef<Record<string, number>>({});
  const extremesBufRef = useRef<Record<string, { high: number; low: number }>>({});
  const wsDirtyRef = useRef<boolean>(false);

  const [settingsVersion, setSettingsVersion] = useState<number>(0);

  // Live 1-second timer for Period & Entry Hit elapsed counters + settings listener
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    const unsubSettings = subscribeTradeSettingsChange(() => setSettingsVersion((v) => v + 1));
    return () => {
      window.clearInterval(timer);
      unsubSettings();
    };
  }, []);

  const cryptoSignals = useMemo(
    () => signals.filter((s) => isValidCryptoTicker(s.symbol)),
    [signals]
  );

  // Build unique symbol list from generated signals
  const signalSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const s of signals) {
      if (s.symbol) set.add(s.symbol.toUpperCase());
    }
    return Array.from(set);
  }, [signals]);

  // Seed / update prices from discoveredPairs whenever scanner refreshes
  const discoveredPriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of discoveredPairs) {
      const liveMark =
        p.markPrice || p.prices?.binance || p.prices?.bybit || p.prices?.okx || p.prices?.bitget || 0;
      if (Number.isFinite(liveMark) && liveMark > 0) {
        map[p.symbol.toUpperCase()] = liveMark;
      }
    }
    return map;
  }, [discoveredPairs]);

  const signalSymbolsKey = useMemo(() => signalSymbols.join(','), [signalSymbols]);

  // Real-time Binance Futures WebSocket live price feed for tracked signals (batched 500ms flushes)
  useEffect(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close error
      }
      wsRef.current = null;
    }

    if (!signalSymbolsKey) {
      setWsConnected(false);
      return;
    }

    const symbolsList = signalSymbolsKey.split(',').filter(Boolean);
    const streams = symbolsList
      .slice(0, 40)
      .map((sym) => `${sym.toLowerCase()}@miniTicker`)
      .join('/');

    let active = true;
    try {
      const ws = new WebSocket(`wss://fstream.binance.com/stream?streams=${streams}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (active) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const payload = JSON.parse(event.data);
          const d = payload?.data;
          const sym = typeof d?.s === 'string' ? d.s.toUpperCase() : null;
          const closePrice = Number(d?.c);
          if (sym && Number.isFinite(closePrice) && closePrice > 0) {
            if (wsPricesBufRef.current[sym] !== closePrice) {
              wsPricesBufRef.current[sym] = closePrice;
              wsDirtyRef.current = true;
            }
            const cur = extremesBufRef.current[sym];
            if (!cur) {
              extremesBufRef.current[sym] = { high: closePrice, low: closePrice };
              wsDirtyRef.current = true;
            } else {
              const nextHigh = Math.max(cur.high, closePrice);
              const nextLow = Math.min(cur.low, closePrice);
              if (nextHigh !== cur.high || nextLow !== cur.low) {
                extremesBufRef.current[sym] = { high: nextHigh, low: nextLow };
                wsDirtyRef.current = true;
              }
            }
          }
        } catch {
          // ignore malformed tick
        }
      };

      ws.onerror = () => {
        if (active) setWsConnected(false);
      };

      ws.onclose = () => {
        if (active) setWsConnected(false);
      };
    } catch {
      setWsConnected(false);
    }

    const flushTimer = window.setInterval(() => {
      if (!active || !wsDirtyRef.current) return;
      wsDirtyRef.current = false;
      setWsPrices({ ...wsPricesBufRef.current });
      setExtremesMap({ ...extremesBufRef.current });
    }, 500);

    return () => {
      active = false;
      window.clearInterval(flushTimer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [signalSymbolsKey]);

  // Manual Reset / Sync handler — fetches exact live ticker prices via /api/market/ticker for all signals
  const handleSyncPrices = useCallback(async () => {
    if (signalSymbols.length === 0) return;
    setIsSyncing(true);
    try {
      const results = await Promise.all(
        signalSymbols.slice(0, 20).map(async (sym) => {
          try {
            const res = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(sym)}`);
            if (!res.ok) return null;
            const json = await res.json();
            const price = Number(json?.price || json?.markPrice || json?.lastPrice);
            return Number.isFinite(price) && price > 0 ? { sym, price } : null;
          } catch {
            return null;
          }
        })
      );
      const updated: Record<string, number> = {};
      for (const item of results) {
        if (item) updated[item.sym] = item.price;
      }
      if (Object.keys(updated).length > 0) {
        setWsPrices((prev) => ({ ...prev, ...updated }));
        setExtremesMap((prev) => {
          const next = { ...prev };
          for (const [sym, price] of Object.entries(updated)) {
            const cur = next[sym];
            next[sym] = cur
              ? { high: Math.max(cur.high, price), low: Math.min(cur.low, price) }
              : { high: price, low: price };
          }
          return next;
        });
      }
    } finally {
      setIsSyncing(false);
    }
  }, [signalSymbols]);

  // Automatic 12s live ticker poll via /api/market/ticker whenever Binance WebSocket is blocked/disconnected
  useEffect(() => {
    if (wsConnected || signalSymbols.length === 0) return;
    void handleSyncPrices();
    const timer = window.setInterval(() => {
      void handleSyncPrices();
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [wsConnected, signalSymbols.length, handleSyncPrices]);

  // Record exact real-time timestamp the first moment live price touches or crosses a signal's Entry Point
  useEffect(() => {
    if (signals.length === 0) return;
    setEntryHitMap((prev) => {
      let changed = false;
      const next = { ...prev };

      for (const sig of signals) {
        if (next[sig.id]) continue;
        const sym = sig.symbol.toUpperCase();
        const entry = sig.entryPrice || sig.entry || 0;
        if (entry <= 0) continue;

        const livePrice = wsPrices[sym] || livePrices[sym] || discoveredPriceMap[sym] || 0;
        const tracked = extremesMap[sym];
        const entryLow = Math.min(entry, sig.entryStart ?? entry * 0.9985);
        const entryHigh = Math.max(entry, sig.entryEnd ?? entry * 1.0015);
        const alreadyResolved =
          sig.signalStatus === 'TP HIT' ||
          sig.signalStatus === 'SL HIT' ||
          (sig.tpTargets || []).some((t) => Boolean(t.hit));

        const liveTouched =
          livePrice > 0 &&
          ((livePrice >= entryLow && livePrice <= entryHigh) ||
            (tracked !== undefined && tracked.low <= entryHigh && tracked.high >= entryLow));

        const initialMarketFill =
          typeof sig.livePriceAtSignal === 'number' &&
          sig.livePriceAtSignal > 0 &&
          Math.abs(sig.livePriceAtSignal - entry) / entry <= 0.0025;

        if (alreadyResolved || initialMarketFill) {
          next[sig.id] = {
            hitAt: sig.createdAt || Date.now(),
            hitPrice: sig.livePriceAtSignal || entry,
          };
          changed = true;
        } else if (liveTouched) {
          next[sig.id] = {
            hitAt: Date.now(),
            hitPrice: livePrice,
          };
          changed = true;
        }
      }

      if (changed) {
        saveStoredEntryHits(next);
        return next;
      }
      return prev;
    });
  }, [signals, wsPrices, livePrices, discoveredPriceMap, extremesMap]);

  const mergedLivePrices = useMemo(
    () => ({ ...livePrices, ...wsPrices }),
    [livePrices, wsPrices]
  );

  const minuteBucketNowMs = Math.floor(nowMs / 60000) * 60000;

  // Classify today's signals using the exact shared helper from globalPortfolioSync
  // so Home Summary card numbers and Portfolio filtered lists always match 100%.
  const filterStats = useMemo(() => {
    void settingsVersion;
    const partition = partitionTodayPortfolioSignals(
      cryptoSignals,
      {
        livePrices: mergedLivePrices,
        discoveredPriceMap,
      },
      minuteBucketNowMs
    );
    const entryHitSignals: CentralSignalRecord[] = [];
    const allBeSignals: CentralSignalRecord[] = [];

    for (const sig of cryptoSignals) {
      const info = partition.classifications[sig.id];
      const anyTpHit = Boolean(info?.tp10Hit) || (sig.tpTargets || []).some((t) => Boolean(t.hit));
      if (entryHitMap[sig.id] || anyTpHit || info?.slHit || Boolean(sig.slTrailedToBreakeven)) {
        entryHitSignals.push(sig);
      }
      if (info?.bucket === 'BE_SL_HIT') {
        allBeSignals.push(sig);
      }
    }

    return {
      todaySignals: partition.todaySignals,
      todayGainers10: partition.gainers10,
      todayLoss: partition.lossCoins,
      todayBe: partition.beCoins.length > 0 ? partition.beCoins : allBeSignals,
      todayPending: partition.pendingCoins,
      classifications: partition.classifications as Record<string, TodayPortfolioClassification>,
      entryHitSignals,
    };
  }, [cryptoSignals, mergedLivePrices, discoveredPriceMap, entryHitMap, minuteBucketNowMs, settingsVersion]);

  const filteredSignals = useMemo(() => {
    if (currentFilter === 'today_all') return filterStats.todaySignals;
    if (currentFilter === 'today_gainers_10') return filterStats.todayGainers10;
    if (currentFilter === 'today_loss') return filterStats.todayLoss;
    if (currentFilter === 'today_be') return filterStats.todayBe;
    if (currentFilter === 'today_pending') return filterStats.todayPending;
    if (currentFilter === 'entry_hit') return filterStats.entryHitSignals;
    return cryptoSignals;
  }, [currentFilter, cryptoSignals, filterStats]);

  // Fetch live klines when a user opens the inline EP/TP/SL chart for a specific signal
  const chartSignal = useMemo(
    () => signals.find((s) => s.id === chartSignalId) || null,
    [signals, chartSignalId]
  );

  useEffect(() => {
    if (!chartSignal) {
      setChartSeries([]);
      setChartLoading(false);
      return;
    }
    let cancelled = false;
    setChartLoading(true);
    const sigId = chartSignal.id;
    const sym = chartSignal.symbol.toUpperCase();
    const startTime = Number(chartSignal.createdAt) || (Date.now() - 86400000);
    const endTime = Date.now();
    const tf = (chartSignal.timeframe || '15m').toLowerCase();
    const entryPx = Number(chartSignal.entryPrice) || 0;
    let chartWs: WebSocket | null = null;

    const formatPtTime = (ms: number) => {
      const d = new Date(ms);
      return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };

    const applyCandlesAndExtremes = (pts: MiniCandlePoint[], histHigh: number, histLow: number) => {
      if (cancelled) return;
      if (Number.isFinite(histHigh) && Number.isFinite(histLow) && histHigh > 0 && histLow > 0) {
        setSignalExtremesMap((prev) => ({
          ...prev,
          [sigId]: { high: histHigh, low: histLow },
        }));
      }
      setChartSeries(pts);
    };

    (async () => {
      let loadedPts: MiniCandlePoint[] = [];
      let histHigh = entryPx;
      let histLow = entryPx > 0 ? entryPx : Number.POSITIVE_INFINITY;

      try {
        const res = await fetch(
          `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&startTime=${startTime}&endTime=${endTime}&limit=500`
        );
        let raw = res.ok ? await res.json() : [];
        if (!Array.isArray(raw) || raw.length < 2) {
          const fallbackRes = await fetch(
            `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=1m&startTime=${startTime}&endTime=${endTime}&limit=500`
          );
          if (fallbackRes.ok) {
            const raw1m = await fallbackRes.json();
            if (Array.isArray(raw1m) && raw1m.length > 0) {
              raw = raw1m;
            }
          }
        }
        if (Array.isArray(raw) && raw.length > 0) {
          loadedPts = raw.map((c: any) => {
            const timeMs = Number(c[0]);
            const high = Number(c[2]);
            const low = Number(c[3]);
            const close = Number(c[4]);
            if (Number.isFinite(high) && high > histHigh) histHigh = high;
            if (Number.isFinite(low) && low > 0 && low < histLow) histLow = low;
            return {
              timeLabel: formatPtTime(timeMs),
              price: close,
            };
          });
        }
      } catch {
        // Handled by proxy fallback below
      }

      if (loadedPts.length === 0) {
        try {
          const res2 = await fetch(
            `/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&limit=100`
          );
          if (res2.ok) {
            const json2 = await res2.json();
            const raw2 = Array.isArray(json2?.candles) ? json2.candles : [];
            const filtered2 = raw2.filter((c: any) => Number(c.time) >= startTime - 900000);
            const src2 = filtered2.length > 0 ? filtered2 : raw2;
            loadedPts = src2.map((c: any) => {
              const high = Number(c.high);
              const low = Number(c.low);
              const close = Number(c.close);
              if (Number.isFinite(high) && high > histHigh) histHigh = high;
              if (Number.isFinite(low) && low > 0 && low < histLow) histLow = low;
              return {
                timeLabel: formatPtTime(Number(c.time)),
                price: close,
              };
            });
          }
        } catch {
          // fallback below
        }
      }

      if (!cancelled) {
        const live = Number(wsPrices[sym] || livePrices[sym] || discoveredPriceMap[sym] || entryPx);
        if (loadedPts.length === 0) {
          loadedPts = [
            { timeLabel: formatPtTime(startTime), price: entryPx > 0 ? entryPx : live },
            { timeLabel: 'Now', price: live },
          ];
          histHigh = Math.max(entryPx, live);
          histLow = Math.min(entryPx > 0 ? entryPx : live, live);
        } else if (loadedPts.length === 1) {
          loadedPts.push({ timeLabel: 'Now', price: live });
        }
        applyCandlesAndExtremes(loadedPts, histHigh, histLow);
        setChartLoading(false);
      }

      if (cancelled) return;

      try {
        chartWs = new WebSocket(`wss://fstream.binance.com/ws/${sym.toLowerCase()}@markPrice@1s`);
        chartWs.onmessage = (event) => {
          if (cancelled) return;
          try {
            const data = JSON.parse(event.data);
            const p = Number(data?.p);
            if (Number.isFinite(p) && p > 0) {
              setSignalExtremesMap((prev) => {
                const cur = prev[sigId];
                const nextHigh = cur ? Math.max(cur.high, p) : Math.max(entryPx, p);
                const nextLow = cur ? Math.min(cur.low, p) : Math.min(entryPx > 0 ? entryPx : p, p);
                if (cur && cur.high === nextHigh && cur.low === nextLow) return prev;
                return { ...prev, [sigId]: { high: nextHigh, low: nextLow } };
              });
              setChartSeries((prev) => {
                if (prev.length === 0) return [{ timeLabel: 'Now', price: p }];
                const next = [...prev];
                const nowD = new Date();
                const timeLabel = `${String(nowD.getHours()).padStart(2, '0')}:${String(nowD.getMinutes()).padStart(2, '0')}:${String(nowD.getSeconds()).padStart(2, '0')}`;
                if (next.length === 1) {
                  next.push({ timeLabel, price: p });
                } else {
                  next[next.length - 1] = { timeLabel, price: p };
                }
                return next;
              });
            }
          } catch {
            // ignore
          }
        };
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
      if (chartWs) {
        try {
          chartWs.close();
        } catch {
          // ignore
        }
      }
    };
  }, [chartSignal?.id, chartSignal?.symbol, chartSignal?.timeframe, chartSignal?.createdAt, chartSignal?.entryPrice]);

  return (
    <section className="space-y-5 pb-28 sm:pb-24">
      {/* 1. Top Header — Real-Time Portfolio + LIVE WS Pill */}
      <div className="flex items-start justify-between gap-3 pt-1">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5">
            <PieChart className="w-7 h-7 text-emerald-400 shrink-0 stroke-[2.2]" />
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight truncate">
              Real-Time Portfolio
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-400">
            Live Signal Monitor • Binance WS &amp; Exact ROI Math
          </p>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border font-mono text-xs font-extrabold tracking-wider shrink-0 ${
            wsConnected || discoveredPairs.length > 0
              ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-400'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              wsConnected || discoveredPairs.length > 0
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                : 'bg-slate-500'
            }`}
          />
          <span>{wsConnected ? 'LIVE WS' : 'LIVE FEED'}</span>
        </div>
      </div>

      {/* 2. Sub-Header — Live Trade Monitor (N) + Reset / Sync */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2 min-w-0">
          <Radio className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="text-sm sm:text-base font-extrabold text-white tracking-tight truncate">
            Live Trade Monitor ({filteredSignals.length})
          </h3>
        </div>

        <button
          type="button"
          onClick={handleSyncPrices}
          disabled={isSyncing || signals.length === 0}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-mono text-slate-300 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-emerald-400' : ''}`} />
          <span>Reset / Sync</span>
        </button>
      </div>

      {/* Filter Pills for Quick Navigation from Home Summary Cards */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'all'
              ? 'bg-sky-500/20 text-sky-300 border-sky-400/50'
              : 'bg-[#0B111E] text-slate-400 hover:text-white border-slate-800'
          }`}
        >
          All ({cryptoSignals.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_pending')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_pending'
              ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
              : 'bg-[#0B111E] text-amber-400/80 hover:text-amber-300 border-slate-800'
          }`}
        >
          Pending ({filterStats.todayPending.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_gainers_10')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_gainers_10'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
              : 'bg-[#0B111E] text-emerald-400/80 hover:text-emerald-300 border-slate-800'
          }`}
        >
          10%+ Net Win ({filterStats.todayGainers10.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_loss')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_loss'
              ? 'bg-rose-500/20 text-rose-300 border-rose-400/50'
              : 'bg-[#0B111E] text-rose-400/80 hover:text-rose-300 border-slate-800'
          }`}
        >
          -5% Net Loss ({filterStats.todayLoss.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_be')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_be'
              ? 'bg-sky-500/20 text-sky-300 border-sky-400/50'
              : 'bg-[#0B111E] text-sky-400/80 hover:text-sky-300 border-slate-800'
          }`}
        >
          Break-Even (BE_SL_HIT) ({filterStats.todayBe.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('today_all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
            currentFilter === 'today_all'
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
              : 'bg-[#0B111E] text-slate-400 hover:text-white border-slate-800'
          }`}
        >
          Today BST ({filterStats.todaySignals.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('entry_hit')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border inline-flex items-center gap-1.5 ${
            currentFilter === 'entry_hit'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
              : 'bg-[#0B111E] text-emerald-400/85 hover:text-emerald-300 border-slate-800'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Entry Hit ({filterStats.entryHitSignals.length})</span>
        </button>
      </div>

      {/* 3. Empty State if no signals generated yet or filter empty */}
      {signals.length === 0 ? (
        <div className="rounded-[24px] bg-[#0B111E] border border-slate-800/90 p-8 text-center space-y-3">
          <Target className="w-8 h-8 text-emerald-400 mx-auto" />
          <h3 className="text-base font-extrabold text-white">No Live Trades Monitored Yet</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Generated signals from Analytics (≥66% High-Prob / ≥75% Sniper) or the 24/7 scanner automatically stream here with real-time Binance WS prices, exact ROI math, TP1–TP8, and Breakeven Stop Loss alerts.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={onOpenAnalyticsTab}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              Open Analytics (≥66%)
            </button>
            <button
              type="button"
              onClick={onOpenSignalsTab}
              className="px-4 py-2 rounded-xl bg-[#111A2E] hover:bg-[#192540] border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            >
              Open Signals Tab
            </button>
          </div>
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="rounded-[24px] bg-[#0B111E] border border-slate-800/90 p-8 text-center space-y-3">
          <Target className="w-8 h-8 text-cyan-400 mx-auto" />
          <h3 className="text-base font-extrabold text-white">
            {currentFilter === 'entry_hit'
              ? 'No Signals Have Hit Entry Point Yet'
              : currentFilter === 'today_gainers_10'
              ? 'No Coins Reached 10%+ ROI Today'
              : currentFilter === 'today_loss'
              ? 'No Closed / SL Loss Coins Today'
              : currentFilter === 'today_pending'
              ? 'No Pending Signals Today'
              : 'No Coins Added Today'}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Switch filter to view all tracked live portfolio signals.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
            >
              Show All Signals ({signals.length})
            </button>
          </div>
        </div>
      ) : (
        /* 4. Real-Time Portfolio Trade Monitor Cards Grid */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {filteredSignals.map((sig) => {
            const sym = sig.symbol.toUpperCase();
            const pairLabel = sym.replace(/USDT$/, '/USDT');
            const isLong = sig.direction === 'LONG';
            const leverage = Number(sig.recommendedLeverage || 10);
            const entry = Number(sig.entryPrice);
            const stopLoss = Number(sig.stopLoss);
            const livePrice = Number(
              wsPrices[sym] ||
              livePrices[sym] ||
              discoveredPriceMap[sym] ||
              sig.livePriceAtSignal ||
              entry
            );

            const trackedExtreme = signalExtremesMap[sig.id] ?? extremesMap[sym];
            const highSinceSignal = Math.max(
              entry,
              Number(sig.highSinceSignal) || entry,
              Number(sig.livePriceAtSignal) || entry,
              livePrice,
              trackedExtreme?.high || livePrice
            );
            const lowSinceSignal = Math.min(
              entry,
              Number(sig.lowSinceSignal) > 0 ? Number(sig.lowSinceSignal) : entry,
              Number(sig.livePriceAtSignal) > 0 ? Number(sig.livePriceAtSignal) : entry,
              livePrice,
              trackedExtreme?.low > 0 ? trackedExtreme.low : livePrice
            );

            // Evaluate TP1-TP8 and SL / BE Closure Hit States
            const normalizedStatus = String(sig.signalStatus || '').toUpperCase().replace(/[_-]+/g, ' ').trim();
            const closeReasonUpper = String(sig.closeReason || '').toUpperCase();
            const isClosedBeOnly =
              normalizedStatus === 'CLOSED BE' ||
              normalizedStatus === 'BE SL HIT' ||
              closeReasonUpper === 'BE_SL_HIT';
            const isClosedBeTp1 =
              normalizedStatus === 'CLOSED BE TP1' || normalizedStatus === 'TP1 SECURED';
            const canonicalInfo = filterStats.classifications[sig.id];
            const slHit =
              !isClosedBeOnly &&
              (Boolean(canonicalInfo?.slHit) ||
                normalizedStatus === 'SL HIT' ||
                normalizedStatus === 'STOPPED');
            const isClosedNonWin =
              !slHit &&
              !isClosedBeTp1 &&
              !isClosedBeOnly &&
              Boolean(canonicalInfo?.isClosedLoss);
            const isClosedSignal =
              isClosedBeTp1 || isClosedBeOnly || slHit || isClosedNonWin || normalizedStatus === 'EXPIRED';

            const tpList = (sig.tpTargets || []).slice(0, 8).map((tp, idx) => {
              const tpPrice = Number(tp.price);
              const targetRoiPct =
                entry > 0 ? computeNetRoiPct(Math.abs(tpPrice - entry) / entry, leverage) : 0;
              const hit =
                Boolean(tp.hit) ||
                ((normalizedStatus === 'TP HIT' || isClosedBeTp1 || Boolean(sig.tp1Hit)) && idx === 0) ||
                (!slHit &&
                  !isClosedSignal &&
                  tpPrice > 0 &&
                  (isLong ? highSinceSignal >= tpPrice : lowSinceSignal <= tpPrice));
              return {
                level: tp.level || idx + 1,
                price: tpPrice,
                roiPct: targetRoiPct,
                hit,
              };
            });

            // Shared single-source-of-truth fee-adjusted trade metrics
            const cardMetrics = calculateTradeMetrics({
              entryPrice: entry,
              currentPrice: livePrice,
              direction: sig.direction,
              leverage,
              feeRate: getRoundTripFeeRate(),
              highSinceSignal,
              lowSinceSignal,
              closedPrice: sig.closedPrice,
              slHitPrice: sig.slHitPrice,
              status: sig.signalStatus,
              closeReason: sig.closeReason,
              slTrailedToBreakeven: sig.slTrailedToBreakeven,
              roi10Hit: sig.roi10Hit,
              lockedNetRoiPct: sig.finalRoiPct,
              closedAt: sig.closedAt,
            });
            const marginUsd =
              sig.sizing?.margin && Number(sig.sizing.margin) > 0 ? Number(sig.sizing.margin) : 50;
            const positionSizeUsd = marginUsd * leverage;
            const displayPriceForRoi =
              isClosedSignal && typeof sig.closedPrice === 'number' && sig.closedPrice > 0
                ? sig.closedPrice
                : slHit && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
                ? sig.slHitPrice
                : livePrice;
            const roiPct = cardMetrics.netRoiPct;
            const pnlUsd = (marginUsd * roiPct) / 100;
            const slRoiPct = -5.0;
            const highestTpHit = tpList.filter((t) => t.hit).reduce((max, t) => Math.max(max, t.level), 0);

            const entryZoneStart = Math.min(entry, sig.entryStart ?? entry * 0.9985);
            const entryZoneEnd = Math.max(entry, sig.entryEnd ?? entry * 1.0015);
            const storedEntryHit = entryHitMap[sig.id];
            const liveTouchedEntry =
              (livePrice >= entryZoneStart && livePrice <= entryZoneEnd) ||
              (trackedExtreme !== undefined &&
                trackedExtreme.low <= entryZoneEnd &&
                trackedExtreme.high >= entryZoneStart);

            const entryHit =
              Boolean(storedEntryHit) ||
              Boolean(sig.slTrailedToBreakeven) ||
              isClosedBeTp1 ||
              highestTpHit > 0 ||
              slHit ||
              isClosedNonWin ||
              liveTouchedEntry;
            const entryHitAt = storedEntryHit?.hitAt ?? (entryHit ? sig.createdAt || nowMs : null);
            const entryHitPrice = storedEntryHit?.hitPrice ?? (entryHit ? sig.livePriceAtSignal || entry : null);
            const entryHitTimeFmt = entryHitAt ? formatEntryHitTimeBst(entryHitAt) : null;
            const entryHitElapsedStr = entryHitAt ? formatDuration(nowMs - entryHitAt) : null;
            const distanceToEntryPct =
              entry > 0 ? Math.abs(((livePrice - entry) / entry) * 100) : 0;

            const statusLabel = isClosedBeTp1
              ? normalizedStatus === 'TP1 SECURED'
                ? 'TP1 SECURED'
                : 'CLOSED (BE/TP1)'
              : isClosedBeOnly
              ? 'CLOSED (BE)'
              : slHit
              ? 'SL HIT'
              : isClosedNonWin
              ? normalizedStatus === 'EXPIRED'
                ? 'EXPIRED'
                : 'CLOSED'
              : highestTpHit > 0
              ? `TP${highestTpHit} HIT`
              : entryHit
              ? 'ENTRY HIT'
              : 'WAITING ENTRY';

            const statusBadgeClass =
              slHit || isClosedNonWin
                ? 'bg-rose-950/70 border-rose-500/50 text-rose-400'
                : isClosedBeTp1 || isClosedBeOnly
                ? 'bg-sky-950/70 border-sky-400/60 text-sky-300'
                : highestTpHit > 0
                ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-400'
                : entryHit
                ? 'bg-emerald-950/65 border-emerald-400/55 text-emerald-300'
                : 'bg-amber-950/50 border-amber-500/45 text-amber-300';

            const periodStr = formatDuration(
              (isClosedSignal && sig.closedAt ? sig.closedAt : nowMs) - (sig.createdAt || nowMs)
            );
            const isChartOpen = chartSignalId === sig.id;
            const isPositive = roiPct >= 0;

            const isHighlighted = Boolean(highlightedSignalId && highlightedSignalId === sig.id);
            return (
              <article
                key={sig.id}
                data-signal-id={sig.id}
                className={`rounded-[24px] bg-[#0B111E] border p-4 sm:p-5 space-y-3.5 shadow-xl transition-all ${
                  isHighlighted
                    ? 'border-cyan-400 ring-2 ring-cyan-400/70 shadow-cyan-500/25'
                    : 'border-slate-800/90'
                }`}
              >
                {/* Card Header: Pair + Direction/Leverage + TF + Status Pill */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <h4 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                      {pairLabel}
                    </h4>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-mono font-extrabold tracking-wide uppercase ${
                        isLong
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-400'
                          : 'bg-rose-500/15 border-rose-500/45 text-rose-400'
                      }`}
                    >
                      {sig.direction} • Leverage: {leverage}x
                    </span>
                    <span className="text-xs font-mono text-slate-400 uppercase">
                      {(sig.timeframe || '15m').toUpperCase()}
                    </span>
                    {sig.signalTier && (
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                          sig.signalTier === 'SNIPER'
                            ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                            : 'bg-cyan-500/15 border-cyan-500/45 text-cyan-300'
                        }`}
                      >
                        {sig.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH-PROB'}
                      </span>
                    )}
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono font-extrabold tracking-wider uppercase shrink-0 whitespace-nowrap ${statusBadgeClass}`}
                  >
                    {slHit ? (
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    ) : entryHit || highestTpHit > 0 ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Crosshair className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{statusLabel}</span>
                  </span>
                </div>

                {/* Feed Source + Live Ticking Period */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-mono text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                    <span>Asraful Crypto Signal Live Feed</span>
                  </div>

                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#101C33] border border-blue-500/35 text-sky-300 text-xs font-mono font-semibold tabular-nums">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>Period: {periodStr}</span>
                  </div>
                </div>

                {/* Entry Point Execution Status Banner (Icon + Exact Hit Time + 3-Stage Lifecycle Rail) */}
                {entryHit && entryHitTimeFmt ? (
                  <div className="rounded-2xl bg-gradient-to-r from-emerald-500/12 via-teal-500/8 to-[#091221] border border-emerald-500/35 px-3.5 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0">
                          <CheckCircle2 className="w-5 h-5 stroke-[2.2]" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-emerald-300 leading-tight truncate">
                            Entry Point Hit
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-300 truncate">
                            Filled @ <span className="text-white font-semibold">${formatSignalPrice(entryHitPrice ?? entry)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="inline-flex items-center justify-end gap-1.5 text-xs font-bold text-white">
                          <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{entryHitTimeFmt.timeOnly}</span>
                        </div>
                        <div className="text-[10px] text-emerald-300/80">
                          {entryHitTimeFmt.dateOnly} · {entryHitElapsedStr} ago
                        </div>
                      </div>
                    </div>

                    {/* 3-Step Execution Lifecycle Bar */}
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-emerald-500/15 text-[10px] font-mono tabular-nums">
                      <div className="flex items-center gap-1.5 text-emerald-300 min-w-0">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span className="truncate font-semibold">1. Entry Filled</span>
                      </div>
                      <div className="flex items-center justify-center gap-1.5 text-sky-300 min-w-0">
                        <TrendingUp className="w-3 h-3 shrink-0" />
                        <span className="truncate font-semibold">
                          {highestTpHit > 0
                            ? `2. TP${highestTpHit} Reached`
                            : slHit
                            ? '2. Closed at SL'
                            : '2. Position Live'}
                        </span>
                      </div>
                      <div
                        className={`flex items-center justify-end gap-1.5 min-w-0 ${
                          highestTpHit > 0
                            ? 'text-emerald-400'
                            : slHit
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        <Target className="w-3 h-3 shrink-0" />
                        <span className="truncate font-semibold">
                          {highestTpHit > 0
                            ? '3. +10% Locked'
                            : slHit
                            ? '3. SL Hit'
                            : '3. Target TP1'}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-[#09101E] border border-slate-800/90 px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                        <Crosshair className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-amber-200 leading-tight truncate">
                          Waiting for Entry Point
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                          {distanceToEntryPct.toFixed(2)}% away from{' '}
                          <span className="text-slate-200 font-semibold">${formatSignalPrice(entry)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-[10px] text-slate-400">Entry Zone</div>
                      <div className="text-[11px] font-semibold text-sky-300">
                        ${formatSignalPrice(entryZoneStart)} – ${formatSignalPrice(entryZoneEnd)}
                      </div>
                    </div>
                  </div>
                )}

                {/* VPIN & CVD-Flip Emergency Reversal Alert (Active Open Trades Only) */}
                {(() => {
                  const ofAlert = orderflowAlerts?.[sig.id];
                  const isStillOpen =
                    !isClosedSignal &&
                    !slHit &&
                    sig.signalStatus !== 'SL HIT' &&
                    sig.signalStatus !== 'SL_HIT' &&
                    sig.signalStatus !== 'CLOSED_BE_TP1' &&
                    sig.signalStatus !== 'TP1_SECURED' &&
                    sig.signalStatus !== 'COMPLETED' &&
                    sig.signalStatus !== 'EXPIRED';
                  if (!isStillOpen || !ofAlert || !ofAlert.triggered) return null;
                  const isCrit = ofAlert.severity === 'CRITICAL';
                  return (
                    <div
                      className={`rounded-2xl border px-3.5 py-2.5 space-y-1.5 ${
                        isCrit
                          ? 'bg-gradient-to-r from-rose-950/70 via-rose-950/45 to-amber-950/45 border-rose-500/60 shadow-[0_0_20px_rgba(244,63,94,0.18)]'
                          : 'bg-gradient-to-r from-amber-950/55 via-amber-950/35 to-rose-950/35 border-amber-500/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full animate-pulse shrink-0 ${
                              isCrit ? 'bg-rose-400' : 'bg-amber-400'
                            }`}
                          />
                          <ShieldAlert
                            className={`w-4 h-4 shrink-0 ${
                              isCrit ? 'text-rose-400' : 'text-amber-400'
                            }`}
                          />
                          <span
                            className={`text-xs font-extrabold tracking-wide uppercase ${
                              isCrit ? 'text-rose-200' : 'text-amber-200'
                            }`}
                          >
                            {ofAlert.headline}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold ${
                              ofAlert.cvdTriggered
                                ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                                : 'bg-slate-900/80 border-slate-700 text-slate-300'
                            }`}
                          >
                            CVD {ofAlert.cvdDeltaPct >= 0 ? '+' : ''}
                            {ofAlert.cvdDeltaPct.toFixed(1)}%
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold ${
                              ofAlert.vpinTriggered
                                ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                                : 'bg-slate-900/80 border-slate-700 text-slate-300'
                            }`}
                          >
                            VPIN {ofAlert.vpinPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono text-slate-200/95 leading-snug">
                        {ofAlert.reasons.join(' • ')}
                      </div>
                      <div className="text-[10px] font-mono text-amber-300/90">
                        {isLong
                          ? 'Aggressive selling orderflow detected — consider early exit or tightening SL before invalidation.'
                          : 'Aggressive buying orderflow detected — consider early exit or tightening SL before squeeze hits stop.'}
                      </div>
                    </div>
                  );
                })()}

                {/* Inner Price & Exact ROI / PnL Panel (freezes once closed) */}
                <div className="rounded-2xl bg-[#070B14] border border-slate-800/90 p-4 space-y-3">
                  {/* Top Row: LIVE PRICE or LOCKED EXIT PRICE + Entry / High Since Signal */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          isClosedBeTp1
                            ? 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]'
                            : isClosedSignal
                            ? 'bg-slate-400'
                            : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
                        }`}
                      />
                      <span
                        className={`text-[11px] font-mono font-extrabold tracking-wider uppercase ${
                          isClosedBeTp1
                            ? 'text-sky-300'
                            : isClosedSignal
                            ? 'text-slate-300'
                            : 'text-rose-400'
                        }`}
                      >
                        {isClosedBeTp1
                          ? 'Locked Exit (BE / TP1)'
                          : isClosedSignal
                          ? 'Closed Exit Price'
                          : 'Live Price (Binance)'}
                      </span>
                    </div>

                    <div className="text-right text-[11px] sm:text-xs font-mono text-slate-400 tabular-nums space-y-0.5">
                      <div>
                        Entry: <span className="text-slate-200">${formatSignalPrice(entry)}</span>
                      </div>
                      <div>
                        {isLong ? 'High' : 'Low'} Since Signal:{' '}
                        <span className="text-slate-200">
                          ${formatSignalPrice(isLong ? highSinceSignal : lowSinceSignal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Middle Row: Big Live/Exit Price + Big ROI% / PnL$ */}
                  <div className="flex items-end justify-between gap-3">
                    <div className="text-2xl sm:text-3xl font-extrabold font-mono text-white tabular-nums tracking-tight">
                      ${formatSignalPrice(isClosedSignal ? displayPriceForRoi : livePrice)}
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <div
                        className={`text-xl sm:text-2xl font-extrabold leading-tight ${
                          isPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isPositive ? '+' : ''}
                        {roiPct.toFixed(2)}% ROI{isClosedSignal ? ' (Locked)' : ''}
                      </div>
                      <div
                        className={`text-sm sm:text-base font-bold ${
                          isPositive ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnlUsd >= 0 ? '+' : '-'}${Math.abs(pnlUsd).toFixed(2)} PnL
                      </div>
                    </div>
                  </div>

                  {/* Bottom Formula + Margin Bar */}
                  <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="truncate">
                      {isClosedBeTp1
                        ? `Secured TP1 & closed at BE ($${formatSignalPrice(displayPriceForRoi)}) · Live: $${formatSignalPrice(livePrice)}`
                        : isClosedSignal
                        ? `Locked @ $${formatSignalPrice(displayPriceForRoi)} · Live: $${formatSignalPrice(livePrice)}`
                        : `ROI = ((${formatSignalPrice(isLong ? livePrice : entry)} - ${formatSignalPrice(isLong ? entry : livePrice)}) / ${formatSignalPrice(entry)}) × ${leverage}x`}
                    </span>
                    <span className="text-slate-200 font-bold shrink-0">
                      Margin: ${marginUsd.toFixed(0)}
                    </span>
                  </div>

                  {/* Live Horizontal Price Progress Bar (SL → EP → TP1 → TP2) + MAE / MFE */}
                  {(() => {
                    const safeLev = Number.isFinite(leverage) && leverage > 0 ? leverage : 1;
                    const safeMargin = Number.isFinite(marginUsd) && marginUsd > 0 ? marginUsd : 50;
                    const validEntry = Number.isFinite(entry) && entry > 0 ? entry : livePrice || 1;
                    const origSlCandidate = Number(sig.originalStopLoss);
                    const hasValidOrigSl =
                      Number.isFinite(origSlCandidate) &&
                      origSlCandidate > 0 &&
                      (isLong ? origSlCandidate < validEntry : origSlCandidate > validEntry);
                    const hasValidCurrSl =
                      Number.isFinite(stopLoss) &&
                      stopLoss > 0 &&
                      (isLong ? stopLoss < validEntry : stopLoss > validEntry);
                    const slAxisPrice = hasValidOrigSl
                      ? origSlCandidate
                      : hasValidCurrSl
                      ? stopLoss
                      : isLong
                      ? validEntry * (1 - 0.1 / safeLev)
                      : validEntry * (1 + 0.1 / safeLev);
                    const slDisplayPrice = hasValidOrigSl ? origSlCandidate : stopLoss;

                    const tp1Candidate = Number(tpList[0]?.price);
                    const tp1Price =
                      cardMetrics.tpPrice > 0
                        ? cardMetrics.tpPrice
                        : Number.isFinite(tp1Candidate) &&
                          tp1Candidate > 0 &&
                          (isLong ? tp1Candidate > validEntry : tp1Candidate < validEntry)
                        ? tp1Candidate
                        : isLong
                        ? validEntry * (1 + (10 + cardMetrics.feeOnMarginPct) / (safeLev * 100))
                        : Math.max(0.00001, validEntry * (1 - (10 + cardMetrics.feeOnMarginPct) / (safeLev * 100)));

                    const tp2Candidate = Number(tpList[1]?.price);
                    const tp2Price =
                      Number.isFinite(tp2Candidate) &&
                      tp2Candidate > 0 &&
                      (isLong ? tp2Candidate > tp1Price : tp2Candidate < tp1Price)
                        ? tp2Candidate
                        : isLong
                        ? validEntry * (1 + (20 + cardMetrics.feeOnMarginPct) / (safeLev * 100))
                        : Math.max(0.00001, validEntry * (1 - (20 + cardMetrics.feeOnMarginPct) / (safeLev * 100)));

                    const markerPriceRaw = isClosedSignal ? displayPriceForRoi : livePrice;
                    const markerPrice =
                      Number.isFinite(markerPriceRaw) && markerPriceRaw > 0
                        ? markerPriceRaw
                        : validEntry;

                    const totalSpan = isLong ? tp2Price - slAxisPrice : slAxisPrice - tp2Price;
                    const toPct = (price: number): number => {
                      if (!Number.isFinite(totalSpan) || totalSpan <= 0 || !Number.isFinite(price)) {
                        return 0;
                      }
                      const raw = ((isLong ? price - slAxisPrice : slAxisPrice - price) / totalSpan) * 100;
                      return Math.max(0, Math.min(100, raw));
                    };

                    const epPct = totalSpan > 0 ? toPct(validEntry) : 33;
                    const tp1Pct = totalSpan > 0 ? toPct(tp1Price) : 67;
                    const markerPct = totalSpan > 0 ? toPct(markerPrice) : epPct;
                    const inProfit = markerPct >= epPct;
                    const fillLeft = inProfit ? epPct : markerPct;
                    const fillWidth = Math.abs(markerPct - epPct);

                    // Real MAE / MFE from live + historical high/low extremes since entry
                    const exitAnchor =
                      isClosedSignal && Number.isFinite(displayPriceForRoi) && displayPriceForRoi > 0
                        ? displayPriceForRoi
                        : markerPrice;
                    const adversePrice = isLong
                      ? Math.min(validEntry, lowSinceSignal > 0 ? lowSinceSignal : validEntry, exitAnchor)
                      : Math.max(validEntry, highSinceSignal > 0 ? highSinceSignal : validEntry, exitAnchor);
                    const favorablePrice = isLong
                      ? Math.max(validEntry, highSinceSignal > 0 ? highSinceSignal : validEntry, exitAnchor)
                      : Math.min(validEntry, lowSinceSignal > 0 ? lowSinceSignal : validEntry, exitAnchor);

                    const rawMaeRatio = isLong
                      ? (adversePrice - validEntry) / validEntry
                      : (validEntry - adversePrice) / validEntry;
                    const computedMaePct = Math.min(
                      0,
                      Number.isFinite(rawMaeRatio) ? computeNetRoiPct(rawMaeRatio, safeLev) : 0
                    );
                    const maePct = isClosedSignal && roiPct < 0 ? Math.min(computedMaePct, roiPct) : computedMaePct;
                    const maeUsd = (safeMargin * maePct) / 100;

                    const rawMfeRatio = isLong
                      ? (favorablePrice - validEntry) / validEntry
                      : (validEntry - favorablePrice) / validEntry;
                    const computedMfePct = Math.max(
                      0,
                      Number.isFinite(rawMfeRatio) ? computeNetRoiPct(rawMfeRatio, safeLev) : 0
                    );
                    const persistedMfeRoi =
                      typeof sig.maxFavorableExcursionPct === 'number' &&
                      Number.isFinite(sig.maxFavorableExcursionPct)
                        ? Math.max(0, computeNetRoiPct(sig.maxFavorableExcursionPct / 100, safeLev))
                        : 0;
                    const mfePct = Math.max(
                      computedMfePct,
                      persistedMfeRoi,
                      roiPct > 0 ? roiPct : 0
                    );
                    const mfeUsd = (safeMargin * mfePct) / 100;

                    const dotColorClass = slHit
                      ? 'bg-rose-400 border-rose-200 shadow-[0_0_8px_rgba(244,63,94,0.9)]'
                      : inProfit
                      ? 'bg-emerald-400 border-emerald-100 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                      : 'bg-rose-400 border-rose-100 shadow-[0_0_8px_rgba(251,113,133,0.85)]';

                    return (
                      <div className="pt-2.5 border-t border-slate-800/70 space-y-1.5 font-mono tabular-nums">
                        {/* Price Labels Above Bar (responsive 4-column strip prevents mobile overlap) */}
                        <div className="grid grid-cols-4 gap-1 text-[9px] sm:text-[10px] leading-tight">
                          <div className="text-left min-w-0">
                            <span className="text-rose-400 font-bold block">SL</span>
                            <span className="text-rose-300/95 truncate block whitespace-nowrap">
                              ${formatSignalPrice(slDisplayPrice)}
                            </span>
                          </div>
                          <div className="text-center min-w-0">
                            <span className="text-sky-400 font-bold block">EP</span>
                            <span className="text-sky-300/95 truncate block whitespace-nowrap">
                              ${formatSignalPrice(validEntry)}
                            </span>
                          </div>
                          <div className="text-center min-w-0">
                            <span className="text-emerald-400 font-bold block">TP1</span>
                            <span className="text-emerald-300/95 truncate block whitespace-nowrap">
                              ${formatSignalPrice(tp1Price)}
                            </span>
                          </div>
                          <div className="text-right min-w-0">
                            <span className="text-emerald-300 font-bold block">TP2</span>
                            <span className="text-emerald-200/95 truncate block whitespace-nowrap">
                              ${formatSignalPrice(tp2Price)}
                            </span>
                          </div>
                        </div>

                        {/* Horizontal Progress Track (SL → EP → TP1 → TP2) */}
                        <div className="relative h-3 flex items-center">
                          <div className="w-full h-2 rounded-full bg-slate-900 border border-slate-800/90 relative overflow-hidden">
                            {/* Active Fill from EP toward TP2 (profit) or SL (drawdown) */}
                            <div
                              className={`absolute top-0 bottom-0 transition-all duration-300 ${
                                inProfit
                                  ? 'bg-gradient-to-r from-emerald-600/85 to-emerald-400'
                                  : 'bg-gradient-to-l from-rose-600/85 to-rose-400'
                              }`}
                              style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
                            />
                            {/* Subtle structural tick markers */}
                            <div
                              className="absolute top-0 bottom-0 w-px bg-sky-300/80"
                              style={{ left: `${epPct}%` }}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-px bg-emerald-300/65"
                              style={{ left: `${tp1Pct}%` }}
                            />
                          </div>

                          {/* Live / Closed Price Marker Dot */}
                          <span
                            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full border-2 transition-all duration-300 ${dotColorClass}`}
                            style={{ left: `${markerPct}%` }}
                            title={`${isClosedSignal ? 'Exit' : 'Live'}: $${formatSignalPrice(markerPrice)}`}
                          />
                        </div>

                        {/* MAE / MFE Row */}
                        <div className="flex items-center justify-between gap-2 text-[10px] sm:text-[11px] pt-0.5">
                          <span className="text-rose-400/90 font-semibold whitespace-nowrap truncate">
                            MAE: -{Math.abs(maePct).toFixed(1)}% (-${Math.abs(maeUsd).toFixed(2)})
                          </span>
                          <span className="text-emerald-400 font-semibold whitespace-nowrap truncate text-right">
                            MFE: +{Math.abs(mfePct).toFixed(1)}% (+${Math.abs(mfeUsd).toFixed(2)})
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Unified Summary Strip: Entry, Live/Exit, Lev, Fee %, Net ROI %, TP, SL, Close Reason */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/60 text-[10px] font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block">Entry → {isClosedSignal ? 'Exit' : 'Live'}</span>
                      <span className="text-white font-bold">
                        ${formatSignalPrice(entry)} → ${formatSignalPrice(displayPriceForRoi)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Leverage / Fee</span>
                      <span className="text-sky-300 font-bold">
                        {leverage}x · {cardMetrics.feeOnMarginPct.toFixed(2)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-emerald-300 block">TP (+10% Net)</span>
                      <span className="text-emerald-400 font-bold">${formatSignalPrice(cardMetrics.tpPrice || tpList[0]?.price || entry)}</span>
                    </div>
                    <div>
                      <span className="text-rose-300 block">SL (-5% Net)</span>
                      <span className={sig.slTrailedToBreakeven ? 'text-sky-300 font-bold' : 'text-rose-400 font-bold'}>
                        ${formatSignalPrice(cardMetrics.slPrice || stopLoss)} ({slRoiPct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="col-span-2 sm:col-span-2">
                      <span className="text-slate-400 block">Net ROI (After Fees)</span>
                      <span className={roiPct >= 0 ? 'text-emerald-400 font-extrabold' : 'text-rose-400 font-extrabold'}>
                        {roiPct >= 0 ? '+' : ''}{roiPct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="col-span-2 sm:col-span-2">
                      <span className="text-slate-400 block">Close Reason</span>
                      <span className="text-slate-200 font-bold">
                        {cardMetrics.closeReason || (isClosedSignal ? cardMetrics.status : 'OPEN / LIVE')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3x3 Take Profit (TP1-TP8) + Stop Loss Grid */}
                <div className="rounded-2xl bg-[#070B14] border border-slate-800/80 p-3 grid grid-cols-3 gap-2 font-mono tabular-nums">
                  {tpList.map((tp) => (
                    <div
                      key={`${sig.id}_tp_${tp.level}`}
                      className={`rounded-xl border px-2 py-2 text-center space-y-0.5 transition-colors ${
                        tp.hit
                          ? 'bg-emerald-950/35 border-emerald-500/60'
                          : 'bg-[#0D1322] border-slate-800/90'
                      }`}
                    >
                      <div className="text-[10px] text-slate-400 font-semibold">
                        {tp.level === 1 ? 'TP1 (10%)' : `TP${tp.level}`}
                        {tp.hit ? ' ✓' : ''}
                      </div>
                      <div className="text-xs font-extrabold text-emerald-400 truncate">
                        ${formatSignalPrice(tp.price)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        +{tp.roiPct.toFixed(1)}%
                      </div>
                    </div>
                  ))}

                  {/* 9th Tile: Stop Loss (with automatic Breakeven Trail badge after TP1) */}
                  <div
                    className={`rounded-xl border px-2 py-2 text-center space-y-0.5 ${
                      slHit
                        ? 'bg-rose-950/60 border-rose-500/80'
                        : sig.slTrailedToBreakeven
                        ? 'bg-sky-950/35 border-sky-500/55'
                        : 'bg-rose-950/25 border-rose-500/45'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-semibold ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-300'
                      }`}
                    >
                      {sig.slTrailedToBreakeven
                        ? 'SL (BE ✓)'
                        : `Stop Loss${slHit ? ' ✕' : ''}`}
                    </div>
                    <div
                      className={`text-xs font-extrabold truncate ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-400'
                      }`}
                    >
                      ${formatSignalPrice(stopLoss)}
                    </div>
                    <div
                      className={`text-[10px] ${
                        sig.slTrailedToBreakeven ? 'text-sky-300' : 'text-rose-400'
                      }`}
                    >
                      {sig.slTrailedToBreakeven ? '0.0% Risk' : `${slRoiPct.toFixed(1)}%`}
                    </div>
                  </div>
                </div>

                {/* Optional Inline EP / TP / SL Price Chart Drawer (toggleable per card) */}
                {isChartOpen && (
                  <div className="rounded-2xl bg-[#070B14] border border-slate-800/90 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>Live EP / TP / SL Price Chart ({pairLabel})</span>
                      <button
                        type="button"
                        onClick={() => setChartSignalId(null)}
                        className="text-slate-400 hover:text-white cursor-pointer p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="h-[220px] w-full">
                      {chartLoading && chartSeries.length === 0 ? (
                        <div className="w-full h-full flex items-center justify-center text-xs font-mono text-slate-500">
                          Loading chart...
                        </div>
                      ) : (
                        <PortfolioLevelsChart
                          chartId={sig.id}
                          series={chartSeries}
                          entry={entry}
                          stopLoss={stopLoss}
                          isBreakeven={Boolean(sig.slTrailedToBreakeven)}
                          tpLevels={tpList}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Card Footer: Margin • Size + Chart & View Signal + Conditional SL Failure Analysis */}
                <div className="pt-2 border-t border-slate-800/70 space-y-2.5 pr-12 sm:pr-14 xl:pr-0">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-xs font-mono text-slate-400 tabular-nums leading-snug">
                      Margin: ${marginUsd.toFixed(2)} • Size:{' '}
                      <span className="text-slate-300">
                        ${positionSizeUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 ml-auto">
                      <button
                        type="button"
                        onClick={() => setChartSignalId(isChartOpen ? null : sig.id)}
                        className={`inline-flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          isChartOpen ? 'text-emerald-400' : 'text-slate-300 hover:text-white'
                        }`}
                        title="Toggle EP / TP / SL Price Chart"
                      >
                        <BarChart2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Chart</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectSignalDetail(sig)}
                        className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-sky-400 hover:text-sky-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>View Signal</span>
                        <ArrowUpRight className="w-4 h-4 shrink-0" />
                      </button>
                    </div>
                  </div>

                  {(highestTpHit > 0 || sig.signalStatus === 'TP HIT') && onOpenTpWinAnalysis && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onOpenTpWinAnalysis(sig)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500/12 to-teal-500/12 hover:from-emerald-500/22 hover:to-teal-500/22 border border-emerald-500/35 hover:border-emerald-400/50 text-emerald-200 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trophy className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>TP Win Analysis</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      </button>
                    </div>
                  )}

                  {(slHit || sig.signalStatus === 'SL HIT') && onOpenSlFailureAnalysis && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onOpenSlFailureAnalysis(sig)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-500/12 to-amber-500/12 hover:from-rose-500/22 hover:to-amber-500/22 border border-rose-500/35 hover:border-amber-400/50 text-amber-200 hover:text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        <span>SL Failure Analysis</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
