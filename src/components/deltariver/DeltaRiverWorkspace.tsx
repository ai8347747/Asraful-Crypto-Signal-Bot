import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Grid2x2,
  LayoutGrid,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import type { NewsSentinelSnapshot } from '../../services/freeNewsEngine';
import type { DiscoveredPair, ExchangePriceSource } from '../../services/multiExchangeFeed';
import type { CentralSignalRecord } from '../../utils/signalCenterStore';
import { subscribeBinanceDepth20 } from '../../utils/advancedAiSuite';
import {
  fetchOrderflowSnapshot,
  mergeAggTrades,
  subscribeBinanceAggTrades,
  type AggTradeTick,
  type OrderflowCandleInput,
} from '../../utils/orderflowFootprintEngine';
import {
  applyShadowTrailingAndSlTp,
  DEFAULT_ALERT_RULES,
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_DOM_CONFIG,
  DEFAULT_HOTKEYS,
  DEFAULT_NOTIFICATION_SCHEDULE,
  DELTARIVER_TRANSLATIONS,
  evaluateOrderflowAlertRules,
  formatClusterPrice,
  type ClusterConfig,
  type DeltaRiverChartBundle,
  type DeltaRiverLanguage,
  type DeltaRiverWorkspaceTemplate,
  type DomConfig,
  type DrawingObject,
  type HotkeyBindings,
  type NotificationScheduleConfig,
  type OrderflowAlertRule,
  type OrderflowCandleWithTaker,
  type OrderflowNotificationItem,
  type ScreenshotJournalEntry,
  type SessionDomSnapshot,
  type ShadowAccountState,
} from '../../utils/deltaRiverEngine';
import {
  loadDeltaRiverFeatureFlags,
  saveDeltaRiverFeatureFlags,
  type DeltaRiverFeatureFlags,
} from '../../utils/deltaRiverFeatureFlags';
import { ClusterCanvasChart } from './ClusterCanvasChart';
import { DeltaRiverDomPanel } from './DeltaRiverDomPanel';
import { DeltaRiverSideTools, type DeltaRiverSideToolTab } from './DeltaRiverSideTools';

export interface DeltaRiverWorkspaceProps {
  discoveredPairs: DiscoveredPair[];
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  livePrices: Record<string, number>;
  signals: CentralSignalRecord[];
  newsSentinel: NewsSentinelSnapshot | null;
  onBackToDashboard: () => void;
}

type MultiViewLayout = '1x1' | '1x2' | '2x1' | '2x2';
type SideWorkbenchTab = 'DOM' | 'SIGNALS' | DeltaRiverSideToolTab;

interface ChartPaneConfig {
  id: string;
  symbol: string;
  timeframe: string;
  linked: boolean;
}

interface PaneMarketData {
  candles: OrderflowCandleWithTaker[];
  d1Candles: OrderflowCandleInput[];
  w1Candles: OrderflowCandleInput[];
  restTrades: AggTradeTick[];
  wsTrades: AggTradeTick[];
  bids: [number, number][];
  asks: [number, number][];
  sessionDomSnapshots: SessionDomSnapshot[];
  quoteSourceUsed: string;
  loading: boolean;
  error: string | null;
}

const STORAGE_KEYS = {
  clusterConfig: 'deltariver_cluster_config_v1',
  domConfig: 'deltariver_dom_config_v1',
  drawings: 'deltariver_drawings_v1',
  shadowAccount: 'deltariver_shadow_account_v1',
  screenshots: 'deltariver_screenshot_journal_v1',
  alertRules: 'deltariver_alert_rules_v1',
  schedule: 'deltariver_notification_schedule_v1',
  templates: 'deltariver_templates_v1',
  hotkeys: 'deltariver_hotkeys_v1',
  language: 'deltariver_language_v1',
  tickerOverrides: 'deltariver_ticker_overrides_v1',
};

function loadJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

function loadArrayStorage<T>(key: string, fallback: T[]): T[] {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;

export const DeltaRiverWorkspace: React.FC<DeltaRiverWorkspaceProps> = ({
  discoveredPairs,
  selectedSymbol,
  onSelectSymbol,
  livePrices,
  signals,
  newsSentinel,
  onBackToDashboard,
}) => {
  const [featureFlags, setFeatureFlags] = useState<DeltaRiverFeatureFlags>(() =>
    loadDeltaRiverFeatureFlags()
  );
  const [language, setLanguage] = useState<DeltaRiverLanguage>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEYS.language);
      if (saved === 'RU' || saved === 'BN') return saved;
    }
    return 'EN';
  });

  const t = DELTARIVER_TRANSLATIONS[language] || DELTARIVER_TRANSLATIONS.EN;

  const [clusterConfig, setClusterConfig] = useState<ClusterConfig>(() =>
    loadJsonStorage(STORAGE_KEYS.clusterConfig, DEFAULT_CLUSTER_CONFIG)
  );
  const [domConfig, setDomConfig] = useState<DomConfig>(() =>
    loadJsonStorage(STORAGE_KEYS.domConfig, DEFAULT_DOM_CONFIG)
  );
  const [hotkeys, setHotkeys] = useState<HotkeyBindings>(() =>
    loadJsonStorage(STORAGE_KEYS.hotkeys, DEFAULT_HOTKEYS)
  );
  const [tickerOverrides, setTickerOverrides] = useState<Record<string, Partial<ClusterConfig>>>(() =>
    loadJsonStorage(STORAGE_KEYS.tickerOverrides, {})
  );
  const [drawings, setDrawings] = useState<DrawingObject[]>(() =>
    loadArrayStorage(STORAGE_KEYS.drawings, [])
  );
  const [shadowAccount, setShadowAccount] = useState<ShadowAccountState>(() =>
    loadJsonStorage(STORAGE_KEYS.shadowAccount, {
      balanceUsd: 10000,
      hideBalance: false,
      leverage: 5,
      orders: [],
    })
  );
  const [screenshots, setScreenshots] = useState<ScreenshotJournalEntry[]>(() =>
    loadArrayStorage(STORAGE_KEYS.screenshots, [])
  );
  const [alertRules, setAlertRules] = useState<OrderflowAlertRule[]>(() =>
    loadArrayStorage(STORAGE_KEYS.alertRules, DEFAULT_ALERT_RULES)
  );
  const [schedule, setSchedule] = useState<NotificationScheduleConfig>(() =>
    loadJsonStorage(STORAGE_KEYS.schedule, DEFAULT_NOTIFICATION_SCHEDULE)
  );
  const [notifications, setNotifications] = useState<OrderflowNotificationItem[]>([]);
  const [templates, setTemplates] = useState<DeltaRiverWorkspaceTemplate[]>(() =>
    loadArrayStorage(STORAGE_KEYS.templates, [])
  );

  // Open Ticker Tabs & MultiView State
  const [openTabs, setOpenTabs] = useState<string[]>(() => {
    const base = [selectedSymbol || 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
    return Array.from(new Set(base));
  });
  const [tickerSearchOpen, setTickerSearchOpen] = useState(false);
  const [tickerSearchQuery, setTickerSearchQuery] = useState('');
  const [quoteSource, setQuoteSource] = useState<ExchangePriceSource>('AUTO');

  const [layout, setLayout] = useState<MultiViewLayout>('1x1');
  const [linkTimeframes, setLinkTimeframes] = useState<boolean>(false);
  const [panes, setPanes] = useState<ChartPaneConfig[]>([
    { id: 'pane_1', symbol: selectedSymbol || 'BTCUSDT', timeframe: '15m', linked: true },
    { id: 'pane_2', symbol: selectedSymbol || 'BTCUSDT', timeframe: '1h', linked: true },
    { id: 'pane_3', symbol: 'ETHUSDT', timeframe: '15m', linked: false },
    { id: 'pane_4', symbol: 'SOLUSDT', timeframe: '15m', linked: false },
  ]);
  const [activePaneId, setActivePaneId] = useState<string>('pane_1');
  const [syncedCrosshairTime, setSyncedCrosshairTime] = useState<number | null>(null);
  const [sideTab, setSideTab] = useState<SideWorkbenchTab>('DOM');

  // Historical Date Range Selector
  const [histStartInput, setHistStartInput] = useState<string>('');
  const [histEndInput, setHistEndInput] = useState<string>('');

  // Market Data Store keyed by `${symbol}_${timeframe}_${quoteSource}`
  const [marketDataMap, setMarketDataMap] = useState<Record<string, PaneMarketData>>({});
  const lastAlertTriggeredRef = useRef<Record<string, number>>({});
  const latestBundleRef = useRef<DeltaRiverChartBundle | null>(null);

  // Persist user preferences to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.clusterConfig, JSON.stringify(clusterConfig));
      window.localStorage.setItem(STORAGE_KEYS.domConfig, JSON.stringify(domConfig));
      window.localStorage.setItem(STORAGE_KEYS.hotkeys, JSON.stringify(hotkeys));
      window.localStorage.setItem(STORAGE_KEYS.tickerOverrides, JSON.stringify(tickerOverrides));
      window.localStorage.setItem(STORAGE_KEYS.drawings, JSON.stringify(drawings.slice(-200)));
      window.localStorage.setItem(STORAGE_KEYS.shadowAccount, JSON.stringify(shadowAccount));
      window.localStorage.setItem(STORAGE_KEYS.screenshots, JSON.stringify(screenshots.slice(0, 24)));
      window.localStorage.setItem(STORAGE_KEYS.alertRules, JSON.stringify(alertRules));
      window.localStorage.setItem(STORAGE_KEYS.schedule, JSON.stringify(schedule));
      window.localStorage.setItem(STORAGE_KEYS.templates, JSON.stringify(templates));
      window.localStorage.setItem(STORAGE_KEYS.language, language);
    } catch {
      // Ignore storage limits
    }
  }, [
    clusterConfig,
    domConfig,
    hotkeys,
    tickerOverrides,
    drawings,
    shadowAccount,
    screenshots,
    alertRules,
    schedule,
    templates,
    language,
  ]);

  const activePane = useMemo(
    () => panes.find((p) => p.id === activePaneId) || panes[0],
    [panes, activePaneId]
  );

  const visiblePaneCount = layout === '1x1' ? 1 : layout === '1x2' || layout === '2x1' ? 2 : 4;
  const visiblePanes = useMemo(() => panes.slice(0, visiblePaneCount), [panes, visiblePaneCount]);

  // Switch symbol across open tabs and linked panes
  const handleSelectSymbolWorkspace = useCallback(
    (sym: string) => {
      const clean = sym.toUpperCase().trim();
      if (!clean) return;
      setOpenTabs((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
      onSelectSymbol(clean);
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id === activePaneId || (activePane.linked && p.linked)) {
            return { ...p, symbol: clean };
          }
          return p;
        })
      );
    },
    [activePaneId, activePane.linked, onSelectSymbol]
  );

  const handleSelectTimeframePane = useCallback(
    (paneId: string, tf: string) => {
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id === paneId || (linkTimeframes && p.linked)) {
            return { ...p, timeframe: tf };
          }
          return p;
        })
      );
    },
    [linkTimeframes]
  );

  // Fetch Klines (including 1d/1w for POCs) + Orderflow Snapshot for visible panes
  const fetchPaneMarketData = useCallback(
    async (sym: string, tf: string, opts?: { startTime?: number; endTime?: number }) => {
      const key = `${sym}_${tf}_${quoteSource}`;
      setMarketDataMap((prev) => ({
        ...prev,
        [key]: {
          candles: prev[key]?.candles || [],
          d1Candles: prev[key]?.d1Candles || [],
          w1Candles: prev[key]?.w1Candles || [],
          restTrades: prev[key]?.restTrades || [],
          wsTrades: prev[key]?.wsTrades || [],
          bids: prev[key]?.bids || [],
          asks: prev[key]?.asks || [],
          sessionDomSnapshots: prev[key]?.sessionDomSnapshots || [],
          quoteSourceUsed: prev[key]?.quoteSourceUsed || quoteSource,
          loading: true,
          error: null,
        },
      }));

      try {
        const qs = new URLSearchParams({
          symbol: sym,
          interval: tf,
          limit: '160',
        });
        if (quoteSource !== 'AUTO') qs.set('source', quoteSource.toLowerCase());
        if (opts?.startTime) qs.set('startTime', String(Math.floor(opts.startTime)));
        if (opts?.endTime) qs.set('endTime', String(Math.floor(opts.endTime)));

        const [klineRes, d1Res, w1Res, ofSnap] = await Promise.all([
          fetch(`/api/market/klines?${qs.toString()}`),
          fetch(`/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=1d&limit=7`),
          fetch(`/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=1w&limit=4`),
          fetchOrderflowSnapshot(sym, tf, 1000),
        ]);

        const klineJson = klineRes.ok ? await klineRes.json() : null;
        const d1Json = d1Res.ok ? await d1Res.json() : null;
        const w1Json = w1Res.ok ? await w1Res.json() : null;

        const candles: OrderflowCandleWithTaker[] = Array.isArray(klineJson?.candles)
          ? klineJson.candles
          : [];
        const d1Candles: OrderflowCandleInput[] = Array.isArray(d1Json?.candles) ? d1Json.candles : [];
        const w1Candles: OrderflowCandleInput[] = Array.isArray(w1Json?.candles) ? w1Json.candles : [];

        setMarketDataMap((prev) => {
          const existing = prev[key];
          const newBids = ofSnap?.depth?.bids || existing?.bids || [];
          const newAsks = ofSnap?.depth?.asks || existing?.asks || [];
          const snapList = [...(existing?.sessionDomSnapshots || [])];
          if (newBids.length > 0 && newAsks.length > 0) {
            snapList.push({
              timestamp: Date.now(),
              bestBid: newBids[0][0],
              bestAsk: newAsks[0][0],
              bids: newBids.slice(0, 10),
              asks: newAsks.slice(0, 10),
            });
          }
          return {
            ...prev,
            [key]: {
              candles,
              d1Candles,
              w1Candles,
              restTrades: ofSnap?.trades || existing?.restTrades || [],
              wsTrades: existing?.wsTrades || [],
              bids: newBids,
              asks: newAsks,
              sessionDomSnapshots: snapList.slice(-45),
              quoteSourceUsed: klineJson?.source || ofSnap?.source || quoteSource,
              loading: false,
              error: candles.length === 0 ? 'No candle data returned from exchange feeds.' : null,
            },
          };
        });
      } catch (err: any) {
        setMarketDataMap((prev) => ({
          ...prev,
          [key]: {
            ...(prev[key] || {
              candles: [],
              d1Candles: [],
              w1Candles: [],
              restTrades: [],
              wsTrades: [],
              bids: [],
              asks: [],
              sessionDomSnapshots: [],
              quoteSourceUsed: quoteSource,
            }),
            loading: false,
            error: err?.message || 'Market feed fetch error',
          },
        }));
      }
    },
    [quoteSource]
  );

  // Trigger initial & interval polling for visible panes
  const visiblePaneKeysSignature = visiblePanes
    .map((p) => `${p.symbol}_${p.timeframe}_${quoteSource}`)
    .join('|');

  useEffect(() => {
    visiblePanes.forEach((p) => {
      void fetchPaneMarketData(p.symbol, p.timeframe);
    });
    const timer = setInterval(() => {
      visiblePanes.forEach((p) => {
        void fetchPaneMarketData(p.symbol, p.timeframe);
      });
    }, 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePaneKeysSignature, fetchPaneMarketData]);

  // Real-time Binance aggTrade + Depth20 WebSockets for active pane symbol
  useEffect(() => {
    const sym = activePane.symbol;
    const tf = activePane.timeframe;
    const key = `${sym}_${tf}_${quoteSource}`;
    if (quoteSource !== 'AUTO' && quoteSource !== 'BINANCE') return;

    const unsubTrades = subscribeBinanceAggTrades(sym, (wsTrades) => {
      setMarketDataMap((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        return {
          ...prev,
          [key]: { ...cur, wsTrades },
        };
      });
    });

    const unsubDepth = subscribeBinanceDepth20(sym, (depthSnap) => {
      setMarketDataMap((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        const nextSnaps = [
          ...cur.sessionDomSnapshots,
          {
            timestamp: depthSnap.updatedAt,
            bestBid: depthSnap.bids[0]?.[0] || 0,
            bestAsk: depthSnap.asks[0]?.[0] || 0,
            bids: depthSnap.bids.slice(0, 10),
            asks: depthSnap.asks.slice(0, 10),
          },
        ].slice(-45);
        return {
          ...prev,
          [key]: {
            ...cur,
            bids: depthSnap.bids,
            asks: depthSnap.asks,
            sessionDomSnapshots: nextSnaps,
          },
        };
      });
    });

    return () => {
      unsubTrades();
      unsubDepth();
    };
  }, [activePane.symbol, activePane.timeframe, quoteSource]);

  const activeKey = `${activePane.symbol}_${activePane.timeframe}_${quoteSource}`;
  const activeMarket = marketDataMap[activeKey];
  const activeLivePrice = useMemo(() => {
    const wsLast = activeMarket?.wsTrades?.[activeMarket.wsTrades.length - 1]?.price;
    if (wsLast && wsLast > 0) return wsLast;
    const candleLast = activeMarket?.candles?.[activeMarket.candles.length - 1]?.close;
    if (candleLast && candleLast > 0) return candleLast;
    return livePrices[activePane.symbol] || 0;
  }, [activeMarket, livePrices, activePane.symbol]);

  // Evaluate Shadow Orders (Trailing Stop / SL / TP hits) on live price updates
  useEffect(() => {
    if (!activeLivePrice || activeLivePrice <= 0) return;
    const tick = latestBundleRef.current?.tickSize || Math.max(1e-6, activeLivePrice * 0.00045);
    setShadowAccount((prev) => {
      const openForSym = prev.orders.filter((o) => o.status === 'OPEN' && o.symbol === activePane.symbol);
      if (!openForSym.length) return prev;
      let changed = false;
      let balDelta = 0;
      const nextOrders = prev.orders.map((o) => {
        if (o.status !== 'OPEN' || o.symbol !== activePane.symbol) return o;
        const nextO = applyShadowTrailingAndSlTp(o, activeLivePrice, tick);
        if (nextO !== o && JSON.stringify(nextO) !== JSON.stringify(o)) {
          changed = true;
          if (nextO.status === 'CLOSED') {
            balDelta += nextO.realizedPnlUsd - o.realizedPnlUsd;
          }
          return nextO;
        }
        return o;
      });
      if (!changed) return prev;
      return {
        ...prev,
        balanceUsd: Number((prev.balanceUsd + balDelta).toFixed(2)),
        orders: nextOrders,
      };
    });
  }, [activeLivePrice, activePane.symbol]);

  const handleCaptureScreenshot = useCallback(
    (sym: string, tf: string, price: number, dataUrl: string, trigger: 'MANUAL' | 'TRADE_OPEN' | 'TRADE_CLOSE') => {
      if (!featureFlags.screenshotJournal) return;
      const entry: ScreenshotJournalEntry = {
        id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: sym,
        timeframe: tf,
        price,
        dataUrl,
        createdAt: Date.now(),
        trigger,
      };
      setScreenshots((prev) => [entry, ...prev].slice(0, 24));
    },
    [featureFlags.screenshotJournal]
  );

  const handleBundleReady = useCallback(
    (bundle: DeltaRiverChartBundle) => {
      latestBundleRef.current = bundle;
      if (!featureFlags.inAppOrderflowAlerts) return;
      const fired = evaluateOrderflowAlertRules({
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        bundle,
        rules: alertRules,
        schedule,
        lastTriggeredAtMap: lastAlertTriggeredRef.current,
      });
      if (fired.length > 0) {
        fired.forEach((n) => {
          lastAlertTriggeredRef.current[`${n.ruleId}_${n.symbol}_${n.timeframe}`] = n.createdAt;
        });
        setNotifications((prev) => [...fired, ...prev].slice(0, 60));
      }
    },
    [featureFlags.inAppOrderflowAlerts, activePane.symbol, activePane.timeframe, alertRules, schedule]
  );

  const filteredSearchPairs = useMemo(() => {
    const q = tickerSearchQuery.toLowerCase().trim();
    const list = discoveredPairs.length > 0 ? discoveredPairs : [];
    if (!q) return list.slice(0, 30);
    return list.filter((p) => p.symbol.toLowerCase().includes(q) || p.baseCoin.toLowerCase().includes(q)).slice(0, 30);
  }, [discoveredPairs, tickerSearchQuery]);

  const effectiveClusterConfigForSymbol = useCallback(
    (sym: string): ClusterConfig => ({
      ...clusterConfig,
      ...(tickerOverrides[sym] || {}),
    }),
    [clusterConfig, tickerOverrides]
  );

  const nearbyLevels = useMemo(() => {
    const levels: number[] = [];
    drawings
      .filter((d) => d.symbol === activePane.symbol)
      .forEach((d) => levels.push(d.price1));
    latestBundleRef.current?.historicalPocs.forEach((h) => levels.push(h.price));
    if (latestBundleRef.current?.autoProfile) {
      levels.push(latestBundleRef.current.autoProfile.pocPrice);
      levels.push(latestBundleRef.current.autoProfile.valPrice);
      levels.push(latestBundleRef.current.autoProfile.vahPrice);
    }
    return levels;
  }, [drawings, activePane.symbol]);

  const opposingObstacles = useMemo(() => {
    const obs: number[] = [...nearbyLevels];
    (activeMarket?.bids || []).slice(0, 10).forEach(([p]) => obs.push(p));
    (activeMarket?.asks || []).slice(0, 10).forEach(([p]) => obs.push(p));
    return obs;
  }, [nearbyLevels, activeMarket]);

  const unreadAlertCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  // Read-only bridge to canonical Asraful Signal Center records.
  // DeltaRiver never creates duplicate signals or dispatches Telegram messages.
  const linkedSignalFeed = useMemo(
    () => signals
      .filter((signal) => signal.symbol === activePane.symbol && Number.isFinite(signal.createdAt))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 6),
    [signals, activePane.symbol]
  );

  return (
    <main className="flex-1 p-3 sm:p-4 lg:p-5 max-w-[1720px] mx-auto w-full space-y-3 text-slate-200">
      {/* Top Terminal Bar: Back, Brand, Shadow Status, Language, MultiView & Quote Source */}
      <div className="rounded-lg border border-slate-800 bg-[#111622] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="px-2.5 py-1.5 rounded border border-slate-800 bg-[#0b101b] hover:border-slate-700 text-xs text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <div>
            <div className="text-sm font-semibold text-slate-100">{t.terminalTitle}</div>
            <div className="text-[11px] text-emerald-400 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              <span>{t.shadowBadge}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Quote Source Selection */}
          <select
            aria-label="Quote data source"
            value={quoteSource}
            onChange={(e) => setQuoteSource(e.target.value as ExchangePriceSource)}
            className="px-2.5 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px] font-mono"
          >
            <option value="AUTO">Quote: Auto (Multi-Exchange)</option>
            <option value="BINANCE">Quote: Binance Futures</option>
            <option value="BYBIT">Quote: Bybit Perps</option>
            <option value="BITGET">Quote: Bitget Perps</option>
          </select>

          {/* MultiView Layout Switcher */}
          {featureFlags.multiViewSync && (
            <div className="flex items-center rounded border border-slate-800 bg-[#0b101b] p-0.5">
              {(
                [
                  ['1x1', Square, 'Single View'],
                  ['1x2', LayoutGrid, '2 Side-by-Side'],
                  ['2x1', LayoutGrid, '2 Stacked'],
                  ['2x2', Grid2x2, '2x2 MultiView'],
                ] as [MultiViewLayout, React.ComponentType<{ className?: string }>, string][]
              ).map(([mode, Icon, title]) => (
                <button
                  key={mode}
                  type="button"
                  title={title}
                  onClick={() => setLayout(mode)}
                  className={`px-2 py-1 rounded text-[11px] font-mono flex items-center gap-1 cursor-pointer ${
                    layout === mode ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{mode}</span>
                </button>
              ))}
            </div>
          )}

          {/* Link Timeframes Toggle */}
          {layout !== '1x1' && (
            <button
              type="button"
              onClick={() => setLinkTimeframes((v) => !v)}
              className={`px-2.5 py-1 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
                linkTimeframes
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-[#0b101b] text-slate-400'
              }`}
              title="Synchronize Timeframe across Linked MultiView Panes"
            >
              <Link2 className="w-3 h-3" />
              <span>Link TF</span>
            </button>
          )}

          {/* Language Selector */}
          <select
            aria-label="Interface language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as DeltaRiverLanguage)}
            className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px] font-mono"
          >
            <option value="EN">EN</option>
            <option value="RU">RU</option>
            <option value="BN">BN</option>
          </select>

          <button
            type="button"
            onClick={() => visiblePanes.forEach((p) => void fetchPaneMarketData(p.symbol, p.timeframe))}
            className="px-2.5 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${activeMarket?.loading ? 'animate-spin text-sky-400' : ''}`} />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Canonical Asraful Signal Center bridge — read-only, no duplicate writes or auto-send */}
      <section className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-2" aria-label="Asraful Crypto linked signals">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-100">ASRAFUL CRYPTO · {activePane.symbol} SIGNAL FEED</div>
          <div className="text-[10px] text-emerald-400 font-mono">LIVE SIGNAL CENTER LINK · READ ONLY</div>
        </div>
        {linkedSignalFeed.length === 0 ? (
          <div className="text-[11px] text-slate-500 py-2">No Signal Center records for {activePane.symbol}. New verified signals will appear here automatically.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {linkedSignalFeed.map((signal) => (
              <article key={signal.id} className="rounded border border-slate-800 bg-[#0b101b] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-slate-100">{signal.symbol} · {signal.timeframe || '15m'}</span>
                  <span className={signal.direction === 'LONG' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>{signal.direction}</span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] font-mono text-slate-400">
                  <span>Confidence: <b className="text-slate-200">{Number(signal.confidence).toFixed(1)}%</b></span>
                  <span>Status: <b className="text-sky-300">{signal.signalStatus}</b></span>
                  <span>Entry: <b className="text-slate-200">${formatClusterPrice(signal.entryPrice)}</b></span>
                  <span>SL: <b className="text-rose-300">${formatClusterPrice(signal.stopLoss)}</b></span>
                  <span>TP1: <b className="text-emerald-300">${formatClusterPrice(signal.tp1 || signal.tpTargets?.[0]?.price || 0)}</b></span>
                  <span>Telegram: <b className="text-slate-200">{signal.telegramStatus}</b></span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Open Ticker Tabs + Search & Manual Historical Range Loader */}
      <div className="rounded-lg border border-slate-800 bg-[#111622] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {openTabs.map((sym) => {
            const isActive = activePane.symbol === sym;
            const px = livePrices[sym] || 0;
            return (
              <div
                key={sym}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[11px] ${
                  isActive
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectSymbolWorkspace(sym)}
                  className="cursor-pointer flex items-center gap-1.5"
                >
                  <span className="font-semibold">{sym.replace(/USDT$/, '')}</span>
                  {px > 0 && <span className="text-slate-400 tabular-nums">${formatClusterPrice(px)}</span>}
                </button>
                {openTabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Close ${sym} tab`}
                    onClick={() => {
                      const remaining = openTabs.filter((x) => x !== sym);
                      setOpenTabs(remaining);
                      if (activePane.symbol === sym && remaining[0]) {
                        handleSelectSymbolWorkspace(remaining[0]);
                      }
                    }}
                    className="text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <div className="relative">
            <button
              type="button"
              onClick={() => setTickerSearchOpen((v) => !v)}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer"
            >
              <Plus className="w-3 h-3 text-sky-400" />
              <span>Add Ticker</span>
            </button>

            {tickerSearchOpen && (
              <div className="absolute left-0 mt-1.5 z-40 w-64 rounded-lg border border-slate-700 bg-[#111622] p-2 shadow-2xl space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoFocus
                    value={tickerSearchQuery}
                    onChange={(e) => setTickerSearchQuery(e.target.value)}
                    placeholder="Search symbol (e.g. BTCUSDT)..."
                    className="w-full pl-7 pr-2 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-200 text-[11px] font-mono"
                  />
                </div>
                <div className="max-h-52 overflow-y-auto space-y-0.5 text-[11px] font-mono">
                  {tickerSearchQuery.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        const raw = tickerSearchQuery.toUpperCase().trim();
                        handleSelectSymbolWorkspace(raw.endsWith('USDT') ? raw : `${raw}USDT`);
                        setTickerSearchOpen(false);
                        setTickerSearchQuery('');
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-sky-300 cursor-pointer"
                    >
                      Open {tickerSearchQuery.toUpperCase().trim()}
                    </button>
                  )}
                  {filteredSearchPairs.map((pair) => (
                    <button
                      key={pair.symbol}
                      type="button"
                      onClick={() => {
                        handleSelectSymbolWorkspace(pair.symbol);
                        setTickerSearchOpen(false);
                        setTickerSearchQuery('');
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 flex items-center justify-between text-slate-200 cursor-pointer"
                    >
                      <span>{pair.symbol}</span>
                      <span className="text-slate-400 tabular-nums">${formatClusterPrice(pair.markPrice)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Manual Historical Start / End Range Selector */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500">Range UTC:</span>
          <input
            type="datetime-local"
            value={histStartInput}
            onChange={(e) => setHistStartInput(e.target.value)}
            className="px-1.5 py-0.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 font-mono"
            aria-label="Historical start UTC"
          />
          <span className="text-slate-500">-</span>
          <input
            type="datetime-local"
            value={histEndInput}
            onChange={(e) => setHistEndInput(e.target.value)}
            className="px-1.5 py-0.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 font-mono"
            aria-label="Historical end UTC"
          />
          <button
            type="button"
            onClick={() => {
              const s = histStartInput ? Date.parse(`${histStartInput}:00Z`) : undefined;
              const en = histEndInput ? Date.parse(`${histEndInput}:00Z`) : undefined;
              void fetchPaneMarketData(activePane.symbol, activePane.timeframe, {
                startTime: Number.isFinite(s) ? s : undefined,
                endTime: Number.isFinite(en) ? en : undefined,
              });
            }}
            className="px-2 py-0.5 rounded border border-slate-700 bg-[#0b101b] text-sky-300 hover:text-white cursor-pointer"
          >
            Load
          </button>
        </div>
      </div>

      {/* Main Split Workspace: MultiView Canvas Grid + Right/Bottom Orderflow Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        {/* Chart Grid (8 cols on XL) */}
        <div className="xl:col-span-8 space-y-3">
          <div
            className={`grid gap-3 ${
              layout === '1x1'
                ? 'grid-cols-1'
                : layout === '1x2'
                ? 'grid-cols-1 md:grid-cols-2'
                : layout === '2x1'
                ? 'grid-cols-1'
                : 'grid-cols-1 md:grid-cols-2'
            }`}
          >
            {visiblePanes.map((pane) => {
              const key = `${pane.symbol}_${pane.timeframe}_${quoteSource}`;
              const data = marketDataMap[key];
              const mergedTrades = mergeAggTrades(data?.restTrades || [], data?.wsTrades || []);
              const isPaneActive = pane.id === activePaneId;

              return (
                <div
                  key={pane.id}
                  onClick={() => setActivePaneId(pane.id)}
                  className={`space-y-1.5 rounded-lg p-1 transition-colors ${
                    isPaneActive && layout !== '1x1'
                      ? 'ring-1 ring-sky-500/50 bg-sky-950/10'
                      : ''
                  }`}
                >
                  {/* Pane Header */}
                  <div className="px-2 py-1 rounded border border-slate-800 bg-[#111622] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="font-semibold text-slate-100">{pane.symbol}</span>
                      <div className="flex items-center gap-0.5">
                        {TIMEFRAMES.map((tf) => (
                          <button
                            key={tf}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectTimeframePane(pane.id, tf);
                            }}
                            className={`px-1.5 py-0.5 rounded cursor-pointer ${
                              pane.timeframe === tf
                                ? 'bg-sky-500/20 text-sky-300 font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {tf}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {layout !== '1x1' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPanes((prev) =>
                              prev.map((x) => (x.id === pane.id ? { ...x, linked: !x.linked } : x))
                            );
                          }}
                          className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                            pane.linked
                              ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                              : 'border-slate-800 text-slate-500'
                          }`}
                        >
                          {pane.linked ? 'Linked' : 'Unlinked'}
                        </button>
                      )}
                      {data?.error && <span className="text-rose-400 text-[10px]">{data.error}</span>}
                    </div>
                  </div>

                  {featureFlags.clusterChartEngine ? (
                    <ClusterCanvasChart
                      symbol={pane.symbol}
                      timeframe={pane.timeframe}
                      candles={data?.candles || []}
                      d1Candles={data?.d1Candles || []}
                      w1Candles={data?.w1Candles || []}
                      trades={mergedTrades}
                      config={effectiveClusterConfigForSymbol(pane.symbol)}
                      drawings={drawings}
                      shadowOrders={shadowAccount.orders}
                      language={language}
                      hotkeys={hotkeys}
                      graphicalEditorEnabled={featureFlags.graphicalEditor}
                      volumeToolsEnabled={featureFlags.volumeAndProfileTools}
                      syncedCrosshairTime={layout !== '1x1' ? syncedCrosshairTime : null}
                      onCrosshairTimeChange={layout !== '1x1' ? setSyncedCrosshairTime : undefined}
                      onUpdateConfig={(patch) => setClusterConfig((c) => ({ ...c, ...patch }))}
                      onUpdateDrawings={setDrawings}
                      onCaptureScreenshot={(url, trig) => {
                        const px = data?.candles?.[data.candles.length - 1]?.close || livePrices[pane.symbol] || 0;
                        handleCaptureScreenshot(pane.symbol, pane.timeframe, px, url, trig);
                      }}
                      onRequestHistoricalJump={(endMs) => {
                        void fetchPaneMarketData(pane.symbol, pane.timeframe, { endTime: endMs });
                      }}
                      onQuickShadowOrder={() => setSideTab('SHADOW_TRADE')}
                      onBundleReady={isPaneActive ? handleBundleReady : undefined}
                      compact={layout !== '1x1'}
                      quoteSourceLabel={data?.quoteSourceUsed || quoteSource}
                    />
                  ) : (
                    <div className="p-6 rounded-lg border border-slate-800 bg-[#111622] text-center text-xs text-slate-400">
                      Cluster Chart Engine feature flag is disabled in Settings.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Side Workbench (4 cols on XL) */}
        <div className="xl:col-span-4 space-y-2.5">
          {/* Workbench Tabs */}
          <div className="rounded-lg border border-slate-800 bg-[#111622] p-1 flex flex-wrap gap-1 text-[11px]">
            {(
              [
                ['DOM', 'DOM'],
                ['SIGNALS', `Live Signals (${linkedSignalFeed.length})`],
                ['JOURNAL', `Journal (${screenshots.length})`],
                ['ALERTS', `Alerts${unreadAlertCount > 0 ? ` (${unreadAlertCount})` : ''}`],
                ['CALENDAR', 'Calendar'],
                ['SETTINGS', 'Settings'],
                ['AUDIT', 'Audit & GOSHA'],
                ['HELP', 'Help'],
              ] as [SideWorkbenchTab, string][]
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => {
                  setSideTab(tabKey);
                  if (tabKey === 'ALERTS') {
                    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                  }
                }}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                  sideTab === tabKey
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {sideTab === 'DOM' && featureFlags.liveDomAndHeatmap ? (
            <DeltaRiverDomPanel
              symbol={activePane.symbol}
              bids={activeMarket?.bids || []}
              asks={activeMarket?.asks || []}
              domConfig={domConfig}
              sessionSnapshots={activeMarket?.sessionDomSnapshots || []}
              language={language}
              onUpdateDomConfig={(patch) => setDomConfig((d) => ({ ...d, ...patch }))}
              onClearSessionDom={() =>
                setMarketDataMap((prev) => {
                  const cur = prev[activeKey];
                  if (!cur) return prev;
                  return { ...prev, [activeKey]: { ...cur, sessionDomSnapshots: [] } };
                })
              }
              onSelectPriceForShadowOrder={() => setSideTab('SIGNALS')}
            />
          ) : sideTab === 'SIGNALS' ? (
            <section className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold text-slate-100">Live Asraful Signal Center</h3><span className="text-[10px] text-emerald-400">REAL SIGNAL RECORDS</span></div>
              {linkedSignalFeed.length === 0 ? <p className="text-[11px] text-slate-500 py-3">No published signal for {activePane.symbol}. Waiting for the Signal Center feed.</p> : linkedSignalFeed.map((signal) => (
                <article key={signal.id} className="rounded border border-slate-800 bg-[#0b101b] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]"><b className="text-slate-100">{signal.symbol} · {signal.timeframe || '15m'}</b><b className={signal.direction === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>{signal.direction}</b></div>
                  <div className="grid grid-cols-2 gap-1 text-[10px] font-mono text-slate-400"><span>Confidence <b className="text-slate-200">{Number(signal.confidence).toFixed(1)}%</b></span><span>Status <b className="text-sky-300">{signal.signalStatus}</b></span><span>Entry <b className="text-slate-200">{signal.entryPrice}</b></span><span>Stop <b className="text-rose-300">{signal.stopLoss}</b></span><span>TP1 <b className="text-emerald-300">{signal.tp1 || signal.tpTargets?.[0]?.price || '—'}</b></span><span>Telegram <b className="text-slate-200">{signal.telegramStatus}</b></span></div>
                </article>
              ))}
            </section>
          ) : (
            <DeltaRiverSideTools
              activeSubTab={sideTab === 'DOM' || sideTab === 'SIGNALS' ? 'AUDIT' : sideTab}
              symbol={activePane.symbol}
              language={language}
              clusterConfig={clusterConfig}
              domConfig={domConfig}
              hotkeys={hotkeys}
              featureFlags={featureFlags}
              screenshots={screenshots}
              notifications={notifications}
              alertRules={alertRules}
              schedule={schedule}
              newsSentinel={newsSentinel}
              templates={templates}
              tickerOverrides={tickerOverrides}
              onUpdateClusterConfig={(patch) => setClusterConfig((c) => ({ ...c, ...patch }))}
              onUpdateDomConfig={(patch) => setDomConfig((d) => ({ ...d, ...patch }))}
              onUpdateHotkeys={setHotkeys}
              onUpdateFeatureFlags={(next) => setFeatureFlags(saveDeltaRiverFeatureFlags(next))}
              onUpdateScreenshots={setScreenshots}
              onUpdateNotifications={setNotifications}
              onUpdateAlertRules={setAlertRules}
              onUpdateSchedule={setSchedule}
              onSaveTemplate={(tpl) => setTemplates((prev) => [tpl, ...prev.filter((x) => x.id !== tpl.id)])}
              onApplyTemplate={(tpl) => {
                setClusterConfig(tpl.clusterConfig);
                setDomConfig(tpl.domConfig);
                setHotkeys(tpl.hotkeys);
                setLanguage(tpl.language);
                setTickerOverrides(tpl.tickerOverrides || {});
              }}
              onDeleteTemplate={(id) => setTemplates((prev) => prev.filter((x) => x.id !== id))}
              onSaveSymbolOverride={(sym) =>
                setTickerOverrides((prev) => ({ ...prev, [sym]: { ...clusterConfig } }))
              }
              onClearSymbolOverride={(sym) =>
                setTickerOverrides((prev) => {
                  const next = { ...prev };
                  delete next[sym];
                  return next;
                })
              }
            />
          )}
        </div>
      </div>
    </main>
  );
};
