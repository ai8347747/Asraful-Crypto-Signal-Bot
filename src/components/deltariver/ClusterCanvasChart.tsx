import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CalendarClock,
  Crosshair,
  Eraser,
  LocateFixed,
  Minus,
  MousePointer2,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  TrendingUp,
  Type as TypeIcon,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AggTradeTick, OrderflowCandleInput } from '../../utils/orderflowFootprintEngine';
import {
  buildClusterChartBundle,
  DELTARIVER_TRANSLATIONS,
  formatAxisTimestamp,
  formatClusterPrice,
  formatClusterVolume,
  getTimeframeDurationMs,
  snapPriceToStep,
  type ChartRenderStyle,
  type ClusterConfig,
  type ClusterDisplayMode,
  type DeltaRiverChartBundle,
  type DeltaRiverLanguage,
  type DrawingObject,
  type DrawingToolType,
  type HotkeyBindings,
  type OrderflowCandleWithTaker,
  type ShadowOrder,
  type TimeDisplayMode,
} from '../../utils/deltaRiverEngine';

export interface ClusterCanvasChartProps {
  symbol: string;
  timeframe: string;
  candles: OrderflowCandleWithTaker[];
  d1Candles?: OrderflowCandleInput[];
  w1Candles?: OrderflowCandleInput[];
  trades: AggTradeTick[];
  config: ClusterConfig;
  drawings: DrawingObject[];
  shadowOrders: ShadowOrder[];
  language: DeltaRiverLanguage;
  hotkeys: HotkeyBindings;
  graphicalEditorEnabled: boolean;
  volumeToolsEnabled: boolean;
  syncedCrosshairTime?: number | null;
  onCrosshairTimeChange?: (timeMs: number | null) => void;
  onUpdateConfig: (patch: Partial<ClusterConfig>) => void;
  onUpdateDrawings: (next: DrawingObject[]) => void;
  onCaptureScreenshot: (dataUrl: string, trigger: 'MANUAL' | 'TRADE_OPEN' | 'TRADE_CLOSE') => void;
  onRequestHistoricalJump?: (endTimeMs: number) => void;
  onQuickShadowOrder?: (side: 'BUY' | 'SELL', price: number) => void;
  onBundleReady?: (bundle: DeltaRiverChartBundle) => void;
  compact?: boolean;
  quoteSourceLabel?: string;
}

const DRAWING_COLORS = ['#38bdf8', '#10b981', '#f59e0b', '#f43f5e', '#a78bfa', '#e2e8f0'];

interface DragState {
  mode: 'PAN' | 'DRAW' | 'MOVE_OBJECT' | 'RESIZE_H1' | 'RESIZE_H2';
  startX: number;
  startY: number;
  startScrollOffset: number;
  drawingId?: string;
  origDrawing?: DrawingObject;
  draftDrawing?: DrawingObject;
}

export const ClusterCanvasChart: React.FC<ClusterCanvasChartProps> = ({
  symbol,
  timeframe,
  candles,
  d1Candles = [],
  w1Candles = [],
  trades,
  config,
  drawings,
  shadowOrders,
  language,
  hotkeys,
  graphicalEditorEnabled,
  volumeToolsEnabled,
  syncedCrosshairTime = null,
  onCrosshairTimeChange,
  onUpdateConfig,
  onUpdateDrawings,
  onCaptureScreenshot,
  onRequestHistoricalJump,
  onQuickShadowOrder,
  onBundleReady,
  compact = false,
  quoteSourceLabel = 'Binance / Multi-Feed',
}) => {
  const t = DELTARIVER_TRANSLATIONS[language] || DELTARIVER_TRANSLATIONS.EN;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasSize, setCanvasSize] = useState({ width: 920, height: compact ? 360 : 540 });
  const [barWidthPx, setBarWidthPx] = useState<number>(compact ? 42 : 68);
  const [verticalZoom, setVerticalZoom] = useState<number>(1);
  const [autoScaleY, setAutoScaleY] = useState<boolean>(true);
  const [yOffsetPct, setYOffsetPct] = useState<number>(0);
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [scrollRightOffsetBars, setScrollRightOffsetBars] = useState<number>(0);
  const [indentBars] = useState<number>(8);

  const [activeTool, setActiveTool] = useState<DrawingToolType>('SELECT');
  const [activeColor, setActiveColor] = useState<string>('#38bdf8');
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    price: number;
    time: number;
    barIndex: number;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    price: number;
    time: number;
  } | null>(null);

  const [showJumpPopover, setShowJumpPopover] = useState(false);
  const [jumpDateInput, setJumpDateInput] = useState(() => {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}:00`;
  });

  const dragRef = useRef<DragState | null>(null);
  const [draftObject, setDraftObject] = useState<DrawingObject | null>(null);

  // Measure container width reliably with ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = compact ? 350 : Math.max(460, Math.min(680, Math.floor(w * 0.52)));
        setCanvasSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  const marginLeft = 10;
  const marginRight = 76;
  const marginTop = 28;
  const cvdHeight = config.showCumulativeDeltaPane && volumeToolsEnabled ? (compact ? 68 : 92) : 0;
  const volBarHeight = config.showVolumeByTime && volumeToolsEnabled ? (compact ? 40 : 54) : 0;
  const marginBottom = 26 + cvdHeight + volBarHeight;
  const plotW = Math.max(180, canvasSize.width - marginLeft - marginRight);
  const plotH = Math.max(180, canvasSize.height - marginTop - marginBottom);

  const totalBarSlots = Math.max(6, Math.floor(plotW / Math.max(10, barWidthPx)));
  const effectiveCandleSlots = Math.max(4, totalBarSlots - indentBars);

  const preBundle = useMemo(() => {
    const total = candles.length;
    const endIdx = autoScroll
      ? total
      : Math.max(4, Math.min(total, total - Math.max(0, Math.round(scrollRightOffsetBars))));
    const startIdx = Math.max(0, endIdx - effectiveCandleSlots);
    return { startIdx, endIdx };
  }, [candles.length, autoScroll, scrollRightOffsetBars, effectiveCandleSlots]);

  const bundle = useMemo(
    () =>
      buildClusterChartBundle({
        rawCandles: candles,
        timeframe,
        trades,
        d1Candles,
        w1Candles,
        config,
        visibleStartIdx: preBundle.startIdx,
        visibleEndIdx: preBundle.endIdx,
      }),
    [candles, timeframe, trades, d1Candles, w1Candles, config, preBundle.startIdx, preBundle.endIdx]
  );

  useEffect(() => {
    onBundleReady?.(bundle);
  }, [bundle, onBundleReady]);

  const visibleCandles = useMemo(() => {
    return bundle.candles.slice(preBundle.startIdx, preBundle.endIdx);
  }, [bundle.candles, preBundle.startIdx, preBundle.endIdx]);

  const tfMs = useMemo(() => getTimeframeDurationMs(timeframe), [timeframe]);

  // Compute Y-axis price bounds
  const priceBounds = useMemo(() => {
    if (!visibleCandles.length) {
      return { minP: 0, maxP: 100 };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of visibleCandles) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    const baseSpan = Math.max(bundle.tickSize * 6, hi - lo);
    const mid = (hi + lo) / 2 + (yOffsetPct / 100) * baseSpan;
    const halfSpan = (baseSpan * 0.58) / Math.max(0.35, Math.min(4, autoScaleY ? 1 : verticalZoom));
    return {
      minP: Math.max(1e-9, mid - halfSpan),
      maxP: mid + halfSpan,
    };
  }, [visibleCandles, bundle.tickSize, yOffsetPct, autoScaleY, verticalZoom]);

  const priceToY = useCallback(
    (p: number) => {
      const span = Math.max(1e-9, priceBounds.maxP - priceBounds.minP);
      return marginTop + ((priceBounds.maxP - p) / span) * plotH;
    },
    [priceBounds, marginTop, plotH]
  );

  const yToPrice = useCallback(
    (y: number) => {
      const span = Math.max(1e-9, priceBounds.maxP - priceBounds.minP);
      const frac = Math.min(1.2, Math.max(-0.2, (y - marginTop) / Math.max(1, plotH)));
      return priceBounds.maxP - frac * span;
    },
    [priceBounds, marginTop, plotH]
  );

  const idxToXCenter = useCallback(
    (visIdx: number) => marginLeft + (visIdx + 0.5) * barWidthPx,
    [marginLeft, barWidthPx]
  );

  const timeToX = useCallback(
    (timeMs: number) => {
      if (!visibleCandles.length) return marginLeft + plotW / 2;
      const firstT = visibleCandles[0].time;
      const lastT = visibleCandles[visibleCandles.length - 1].time;
      if (timeMs >= firstT && timeMs <= lastT) {
        let nearest = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < visibleCandles.length; i++) {
          const d = Math.abs(visibleCandles[i].time - timeMs);
          if (d < bestDiff) {
            bestDiff = d;
            nearest = i;
          }
        }
        return idxToXCenter(nearest) + ((timeMs - visibleCandles[nearest].time) / tfMs) * barWidthPx;
      }
      if (timeMs > lastT) {
        const barsAhead = (timeMs - lastT) / tfMs;
        return idxToXCenter(visibleCandles.length - 1) + barsAhead * barWidthPx;
      }
      const barsBehind = (firstT - timeMs) / tfMs;
      return idxToXCenter(0) - barsBehind * barWidthPx;
    },
    [visibleCandles, marginLeft, plotW, idxToXCenter, tfMs, barWidthPx]
  );

  const xToTime = useCallback(
    (x: number) => {
      if (!visibleCandles.length) return Date.now();
      const rawIdx = (x - marginLeft) / Math.max(8, barWidthPx) - 0.5;
      const clampedIdx = Math.round(rawIdx);
      if (clampedIdx >= 0 && clampedIdx < visibleCandles.length) {
        return visibleCandles[clampedIdx].time + (rawIdx - clampedIdx) * tfMs;
      }
      if (clampedIdx >= visibleCandles.length) {
        const lastIdx = visibleCandles.length - 1;
        return visibleCandles[lastIdx].time + (rawIdx - lastIdx) * tfMs;
      }
      return visibleCandles[0].time + rawIdx * tfMs;
    },
    [visibleCandles, marginLeft, barWidthPx, tfMs]
  );

  const symbolDrawings = useMemo(
    () => drawings.filter((d) => d.symbol === symbol),
    [drawings, symbol]
  );

  const selectedDrawing = useMemo(
    () => symbolDrawings.find((d) => d.id === selectedDrawingId) || null,
    [symbolDrawings, selectedDrawingId]
  );

  // =========================================================================
  // Canvas Rendering Engine (Pure Order-Flow & Graphical Objects)
  // =========================================================================
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(canvasSize.width * dpr);
    canvas.height = Math.floor(canvasSize.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background
    ctx.fillStyle = config.backgroundColor || '#0b101b';
    ctx.fillRect(0, 0, canvasSize.width, canvasSize.height);

    // Chart Indent Area Highlight (right side blank space beyond last bar)
    const indentStartX = marginLeft + visibleCandles.length * barWidthPx;
    if (indentStartX < marginLeft + plotW) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.025)';
      ctx.fillRect(indentStartX, marginTop, marginLeft + plotW - indentStartX, plotH);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(indentStartX, marginTop);
      ctx.lineTo(indentStartX, marginTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 2. Trading Session Bands (Asia / London / NY UTC)
    if (config.showSessions && visibleCandles.length > 0) {
      visibleCandles.forEach((c, idx) => {
        const utcHour = new Date(c.time).getUTCHours();
        const x = marginLeft + idx * barWidthPx;
        if (utcHour === 0 || utcHour === 8 || utcHour === 13) {
          ctx.fillStyle =
            utcHour === 0
              ? 'rgba(56, 189, 248, 0.05)'
              : utcHour === 8
              ? 'rgba(16, 185, 129, 0.05)'
              : 'rgba(245, 158, 11, 0.05)';
          ctx.fillRect(x, marginTop, barWidthPx, plotH);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.font = '9px ui-monospace, monospace';
          const lbl = utcHour === 0 ? 'ASIA' : utcHour === 8 ? 'LON' : 'NY';
          ctx.fillText(lbl, x + 2, marginTop + 11);
        }
      });
    }

    // 3. Horizontal Price Grid & Right Price Axis
    const gridSteps = 7;
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, monospace';
    for (let g = 0; g <= gridSteps; g++) {
      const p = priceBounds.minP + ((priceBounds.maxP - priceBounds.minP) * g) / gridSteps;
      const y = priceToY(p);
      ctx.beginPath();
      ctx.moveTo(marginLeft, y);
      ctx.lineTo(marginLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.fillText(formatClusterPrice(p, config.priceDecimalsOverride), marginLeft + plotW + 6, y + 3);
    }

    // 4. Auto Volume Profile & Local Profile Histograms
    const drawProfile = (
      prof: DeltaRiverChartBundle['autoProfile'],
      alignSide: 'RIGHT' | 'LEFT',
      colorTint: string,
      pocColor: string,
      labelPrefix: string
    ) => {
      if (!prof || !prof.bins.length) return;
      const maxBinVol = Math.max(1, ...prof.bins.map((b) => b.totalVolUsd));
      const maxProfW = (plotW * Math.min(36, Math.max(10, config.profileWidthPct))) / 100;
      const binPxH = Math.max(
        2,
        Math.abs(priceToY(prof.bins[0].price) - priceToY(prof.bins[prof.bins.length - 1].price)) /
          Math.max(1, prof.bins.length - 1) -
          1
      );

      for (const bin of prof.bins) {
        const yCenter = priceToY(bin.price);
        if (yCenter < marginTop || yCenter > marginTop + plotH) continue;
        const w = (bin.totalVolUsd / maxBinVol) * maxProfW;
        const xStart = alignSide === 'RIGHT' ? marginLeft + plotW - w : marginLeft;
        ctx.fillStyle = bin.isPoc
          ? pocColor
          : bin.inValueArea
          ? colorTint
          : 'rgba(100, 116, 139, 0.22)';
        ctx.fillRect(xStart, yCenter - binPxH / 2, w, binPxH);
      }

      // Draw POC, VAH, VAL horizontal dashed markers
      const drawLevelLine = (p: number, stroke: string, lbl: string) => {
        const ly = priceToY(p);
        if (ly < marginTop || ly > marginTop + plotH) return;
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(marginLeft, ly);
        ctx.lineTo(marginLeft + plotW, ly);
        ctx.stroke();
        ctx.fillStyle = stroke;
        ctx.font = '9px ui-monospace, monospace';
        ctx.fillText(`${lbl} ${formatClusterPrice(p, config.priceDecimalsOverride)}`, marginLeft + 6, ly - 3);
        ctx.restore();
      };
      drawLevelLine(prof.pocPrice, pocColor, `${labelPrefix} POC`);
      drawLevelLine(prof.vahPrice, 'rgba(56, 189, 248, 0.5)', `${labelPrefix} VAH`);
      drawLevelLine(prof.valPrice, 'rgba(56, 189, 248, 0.5)', `${labelPrefix} VAL`);
    };

    if (volumeToolsEnabled) {
      if (config.showAutoProfile) {
        drawProfile(
          bundle.autoProfile,
          'RIGHT',
          'rgba(56, 189, 248, 0.30)',
          config.pocColor || '#f59e0b',
          'VP'
        );
      }
      if (config.showLocalProfile) {
        drawProfile(
          bundle.localProfile,
          'LEFT',
          'rgba(168, 85, 247, 0.32)',
          '#c084fc',
          'LOCAL'
        );
      }
    }

    // 5. Historical POC Levels (Session, D1, W1)
    if (volumeToolsEnabled && bundle.historicalPocs.length > 0) {
      bundle.historicalPocs.forEach((hp) => {
        const y = priceToY(hp.price);
        if (y < marginTop || y > marginTop + plotH) return;
        const startX = Math.max(marginLeft, Math.min(marginLeft + plotW - 60, timeToX(hp.startTime)));
        ctx.save();
        ctx.strokeStyle =
          hp.period === 'W1'
            ? '#e879f9'
            : hp.period === 'D1'
            ? '#fbbf24'
            : 'rgba(148, 163, 184, 0.55)';
        ctx.lineWidth = hp.period === 'SESSION' ? 1 : 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(marginLeft + plotW, y);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.fillText(
          `${hp.label}: ${formatClusterPrice(hp.price, config.priceDecimalsOverride)}`,
          marginLeft + plotW - 145,
          y - 3
        );
        ctx.restore();
      });
    }

    // 6. Impulse Levels / Imbalance FVGs
    if (volumeToolsEnabled && config.showImpulseFvg) {
      bundle.impulseZones.forEach((zone) => {
        const yTop = Math.max(marginTop, priceToY(zone.highPrice));
        const yBot = Math.min(marginTop + plotH, priceToY(zone.lowPrice));
        if (yBot <= yTop) return;
        const xStart = Math.max(marginLeft, timeToX(zone.startTime));
        ctx.save();
        ctx.fillStyle =
          zone.direction === 'BULLISH' ? 'rgba(16, 185, 129, 0.11)' : 'rgba(244, 63, 94, 0.11)';
        ctx.fillRect(xStart, yTop, Math.max(20, marginLeft + plotW - xStart), Math.max(2, yBot - yTop));
        ctx.strokeStyle =
          zone.direction === 'BULLISH' ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(xStart, yTop, Math.max(20, marginLeft + plotW - xStart), Math.max(2, yBot - yTop));
        ctx.restore();
      });
    }

    // 7. Bars / Candles / Clusters
    ctx.save();
    ctx.beginPath();
    ctx.rect(marginLeft, marginTop, plotW, plotH);
    ctx.clip();

    if (config.renderStyle === 'LINE' && visibleCandles.length > 1) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      visibleCandles.forEach((c, idx) => {
        const cx = idxToXCenter(idx);
        const cy = priceToY(c.close);
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
    } else {
      const cellFontPx = Math.max(8, Math.min(12, Math.round(9.5 * config.numberScale)));
      ctx.font = `${cellFontPx}px ui-monospace, monospace`;

      visibleCandles.forEach((c, idx) => {
        const barX = marginLeft + idx * barWidthPx;
        const centerX = barX + barWidthPx * 0.5;
        const isBull = c.close >= c.open;
        const barColor = isBull ? config.buyColor : config.sellColor;

        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(2, Math.abs(yClose - yOpen));

        if (config.renderStyle === 'BAR') {
          ctx.strokeStyle = barColor;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(centerX, yHigh);
          ctx.lineTo(centerX, yLow);
          ctx.moveTo(centerX - barWidthPx * 0.28, yOpen);
          ctx.lineTo(centerX, yOpen);
          ctx.moveTo(centerX, yClose);
          ctx.lineTo(centerX + barWidthPx * 0.28, yClose);
          ctx.stroke();
        } else if (config.renderStyle === 'CANDLESTICK' || config.renderStyle === 'CLUSTERLESS') {
          const candleW = Math.max(4, barWidthPx * 0.62);
          ctx.strokeStyle = barColor;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(centerX, yHigh);
          ctx.lineTo(centerX, yLow);
          ctx.stroke();
          ctx.fillStyle = config.renderStyle === 'CLUSTERLESS' ? 'rgba(56, 189, 248, 0.22)' : barColor;
          ctx.fillRect(centerX - candleW / 2, bodyTop, candleW, bodyH);
          if (config.renderStyle === 'CLUSTERLESS') {
            ctx.strokeStyle = barColor;
            ctx.strokeRect(centerX - candleW / 2, bodyTop, candleW, bodyH);
          }
        } else {
          // CLUSTER FOOTPRINT MODE
          // Side candlestick body / shadow indicator
          if (config.showBodyAndShadow) {
            const sideX = barX + 3;
            ctx.strokeStyle = barColor;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(sideX + 1.5, yHigh);
            ctx.lineTo(sideX + 1.5, yLow);
            ctx.stroke();
            ctx.fillStyle = barColor;
            ctx.fillRect(sideX, bodyTop, 3.5, bodyH);
          }

          // Stacked imbalance horizontal bands
          if (config.showImbalances) {
            if (c.stackedBuyPrices.length > 0) {
              const sy1 = priceToY(Math.max(...c.stackedBuyPrices) + bundle.tickSize * 0.5);
              const sy2 = priceToY(Math.min(...c.stackedBuyPrices) - bundle.tickSize * 0.5);
              ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
              ctx.fillRect(barX + 7, sy1, Math.max(12, barWidthPx - 9), Math.max(4, sy2 - sy1));
            }
            if (c.stackedSellPrices.length > 0) {
              const sy1 = priceToY(Math.max(...c.stackedSellPrices) + bundle.tickSize * 0.5);
              const sy2 = priceToY(Math.min(...c.stackedSellPrices) - bundle.tickSize * 0.5);
              ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
              ctx.fillRect(barX + 7, sy1, Math.max(12, barWidthPx - 9), Math.max(4, sy2 - sy1));
            }
          }

          const cellX = barX + (config.showBodyAndShadow ? 8 : 2);
          const cellW = Math.max(12, barWidthPx - (config.showBodyAndShadow ? 10 : 4));
          const maxCellVol = Math.max(1, ...c.cells.map((cl) => cl.totalVolUsd));
          const rawCellH = Math.max(
            4,
            Math.abs(priceToY(c.high) - priceToY(c.low)) / Math.max(1, c.cells.length)
          );
          const cellH = Math.min(20, rawCellH - 1);

          c.cells.forEach((cell) => {
            if (!cell.passesVolumeFilter && config.volumeFilterMinOrderUsd > 0) return;
            const cy = priceToY(cell.price);
            if (cy < marginTop - 14 || cy > marginTop + plotH + 14) return;

            const intensity = Math.max(0.15, Math.min(1, cell.totalVolUsd / maxCellVol)) * config.clusterAlpha;
            const isBuyDom = cell.netDeltaUsd >= 0;
            const baseHex = isBuyDom ? config.buyColor : config.sellColor;
            ctx.save();
            ctx.globalAlpha = intensity * 0.45;
            ctx.fillStyle = baseHex;
            const barFillW = Math.max(3, (cell.totalVolUsd / maxCellVol) * cellW);
            ctx.fillRect(cellX, cy - cellH / 2, barFillW, cellH);
            ctx.restore();

            // Bar POC highlight border
            if (config.highlightBarPoc && cell.isBarPoc) {
              ctx.strokeStyle = config.pocColor || '#f59e0b';
              ctx.lineWidth = 1.4;
              ctx.strokeRect(cellX, cy - cellH / 2, cellW, cellH);
            } else if (config.highlightMaxDelta && (cell.isMaxPosDelta || cell.isMaxNegDelta)) {
              ctx.strokeStyle = cell.isMaxPosDelta ? '#34d399' : '#fb7185';
              ctx.lineWidth = 1;
              ctx.strokeRect(cellX + 0.5, cy - cellH / 2 + 0.5, cellW - 1, Math.max(2, cellH - 1));
            }

            // Text rendering if cell height & barWidth allow
            if (cellH >= 10 && barWidthPx >= 46) {
              let label = '';
              if (config.clusterMode === 'FULL_VOLUME') {
                label = formatClusterVolume(cell.totalVolUsd, config);
              } else if (config.clusterMode === 'BUY_SELL') {
                label = `${formatClusterVolume(cell.bidVolUsd, config)}x${formatClusterVolume(
                  cell.askVolUsd,
                  config
                )}`;
              } else if (config.clusterMode === 'DELTA') {
                label = formatClusterVolume(cell.netDeltaUsd, config, true);
              } else if (config.clusterMode === 'VOLUME_BALANCE') {
                label = `${formatClusterVolume(cell.totalVolUsd, config)} (${Math.round(cell.balancePct)}%)`;
              } else {
                label = `${formatClusterVolume(cell.totalVolUsd, config)}|${formatClusterVolume(
                  cell.netDeltaUsd,
                  config,
                  true
                )}`;
              }

              ctx.fillStyle =
                cell.imbalance === 'BUY'
                  ? config.imbalanceBuyColor || '#34d399'
                  : cell.imbalance === 'SELL'
                  ? config.imbalanceSellColor || '#fb7185'
                  : '#e2e8f0';
              ctx.fillText(label.slice(0, 12), cellX + 2, cy + 3);
            }
          });
        }
      });
    }

    // 8. Big Trades Bubbles
    if (volumeToolsEnabled && config.showBigTrades && bundle.bigTrades.length > 0) {
      const visStartT = visibleCandles[0]?.time ?? 0;
      const visEndT = (visibleCandles[visibleCandles.length - 1]?.time ?? 0) + tfMs;
      bundle.bigTrades.forEach((bt) => {
        if (bt.time < visStartT - tfMs || bt.time > visEndT) return;
        const bx = timeToX(bt.time);
        const by = priceToY(bt.price);
        if (by < marginTop || by > marginTop + plotH) return;
        const r = Math.max(5, Math.min(18, Math.sqrt(bt.quoteQty / Math.max(1000, config.bigTradeMinUsd)) * 5.5));
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.fillStyle = bt.side === 'BUY' ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = bt.side === 'BUY' ? '#34d399' : '#fb7185';
        ctx.stroke();
        ctx.restore();
      });
    }

    // 9. Shadow Orders on Chart (Open Entry/SL/TP + Closed Entry->Exit lines)
    shadowOrders
      .filter((o) => o.symbol === symbol)
      .forEach((order) => {
        const yEntry = priceToY(order.entryPrice);
        if (order.status === 'OPEN') {
          if (yEntry >= marginTop && yEntry <= marginTop + plotH) {
            ctx.save();
            ctx.strokeStyle = order.side === 'BUY' ? '#10b981' : '#f43f5e';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(marginLeft, yEntry);
            ctx.lineTo(marginLeft + plotW, yEntry);
            ctx.stroke();
            ctx.fillStyle = ctx.strokeStyle;
            ctx.font = 'bold 9px ui-monospace, monospace';
            ctx.fillText(
              `SHADOW ${order.side} ${order.qty} @ ${formatClusterPrice(order.entryPrice)}`,
              marginLeft + 6,
              yEntry - 4
            );
            ctx.restore();
          }
          if (order.stopLoss !== null) {
            const ySl = priceToY(order.stopLoss);
            if (ySl >= marginTop && ySl <= marginTop + plotH) {
              ctx.save();
              ctx.strokeStyle = '#fb7185';
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              ctx.moveTo(marginLeft, ySl);
              ctx.lineTo(marginLeft + plotW, ySl);
              ctx.stroke();
              ctx.fillStyle = '#fb7185';
              ctx.font = '9px ui-monospace, monospace';
              ctx.fillText(`SHADOW SL ${formatClusterPrice(order.stopLoss)}`, marginLeft + 6, ySl - 3);
              ctx.restore();
            }
          }
          if (order.takeProfit !== null) {
            const yTp = priceToY(order.takeProfit);
            if (yTp >= marginTop && yTp <= marginTop + plotH) {
              ctx.save();
              ctx.strokeStyle = '#34d399';
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              ctx.moveTo(marginLeft, yTp);
              ctx.lineTo(marginLeft + plotW, yTp);
              ctx.stroke();
              ctx.fillStyle = '#34d399';
              ctx.font = '9px ui-monospace, monospace';
              ctx.fillText(`SHADOW TP ${formatClusterPrice(order.takeProfit)}`, marginLeft + 6, yTp - 3);
              ctx.restore();
            }
          }
        } else if (order.closePrice !== null && order.closedAt !== null) {
          const x1 = timeToX(order.openedAt);
          const x2 = timeToX(order.closedAt);
          const y2 = priceToY(order.closePrice);
          ctx.save();
          ctx.strokeStyle = order.realizedPnlUsd >= 0 ? '#10b981' : '#f43f5e';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(x1, yEntry);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.arc(x1, yEntry, 3.5, 0, Math.PI * 2);
          ctx.arc(x2, y2, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      });

    // 10. Graphical Editor Drawings (strictly on main chart only, supports Chart Indent Area)
    const allDrawingsToRender = draftObject ? [...symbolDrawings, draftObject] : symbolDrawings;
    allDrawingsToRender.forEach((d) => {
      const isSelected = d.id === selectedDrawingId;
      ctx.save();
      ctx.globalAlpha = Math.max(0.15, Math.min(1, d.alpha));
      ctx.strokeStyle = d.color;
      ctx.fillStyle = d.color;
      ctx.lineWidth = isSelected ? d.lineWidth + 1 : d.lineWidth;

      const x1 = timeToX(d.time1);
      const y1 = priceToY(d.price1);
      const x2 = timeToX(d.time2);
      const y2 = priceToY(d.price2);

      if (d.type === 'HORIZONTAL_LEVEL' || d.type === 'PRICE_LEVEL') {
        ctx.setLineDash(d.type === 'PRICE_LEVEL' ? [6, 3] : []);
        ctx.beginPath();
        ctx.moveTo(marginLeft, y1);
        ctx.lineTo(marginLeft + plotW, y1);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = 'bold 10px ui-monospace, monospace';
        const lvlLabel = `${d.text || (d.type === 'PRICE_LEVEL' ? 'Level' : 'H-Level')} (${formatClusterPrice(
          d.price1,
          config.priceDecimalsOverride
        )})`;
        ctx.fillText(lvlLabel, marginLeft + 8, y1 - 4);
      } else if (d.type === 'TRENDLINE') {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else if (d.type === 'RECTANGLE') {
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(4, Math.abs(x2 - x1));
        const rh = Math.max(4, Math.abs(y2 - y1));
        ctx.save();
        ctx.globalAlpha = Math.max(0.08, d.alpha * 0.25);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.restore();
        ctx.strokeRect(rx, ry, rw, rh);
      } else if (d.type === 'TEXT') {
        ctx.font = 'bold 11px ui-monospace, monospace';
        ctx.fillText(d.text || 'Note', x1, y1);
      }

      if (isSelected) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        const drawHandle = (hx: number, hy: number) => {
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
          ctx.strokeRect(hx - 4, hy - 4, 8, 8);
        };
        drawHandle(d.type === 'HORIZONTAL_LEVEL' || d.type === 'PRICE_LEVEL' ? marginLeft + 30 : x1, y1);
        if (d.type === 'TRENDLINE' || d.type === 'RECTANGLE') {
          drawHandle(x2, y2);
        }
      }
      ctx.restore();
    });

    ctx.restore(); // End main chart plot clip

    // 11. Volume by Time Sub-strip
    let subTop = marginTop + plotH + 4;
    if (volBarHeight > 0 && visibleCandles.length > 0) {
      const maxVol = Math.max(1, ...visibleCandles.map((c) => c.totalVolumeUsd));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.fillRect(marginLeft, subTop, plotW, volBarHeight - 4);
      visibleCandles.forEach((c, idx) => {
        const bx = marginLeft + idx * barWidthPx + 2;
        const bw = Math.max(2, barWidthPx - 4);
        const h = (c.totalVolumeUsd / maxVol) * (volBarHeight - 10);
        ctx.fillStyle = c.netDeltaUsd >= 0 ? 'rgba(16, 185, 129, 0.5)' : 'rgba(244, 63, 94, 0.5)';
        ctx.fillRect(bx, subTop + volBarHeight - 6 - h, bw, h);
      });
      ctx.fillStyle = '#64748b';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText('VOL (USD)', marginLeft + 4, subTop + 10);
      subTop += volBarHeight;
    }

    // 12. Cumulative Delta Histogram Sub-pane
    if (cvdHeight > 0 && visibleCandles.length > 0) {
      const minCvd = Math.min(0, ...visibleCandles.map((c) => c.cvdUsd));
      const maxCvd = Math.max(1, ...visibleCandles.map((c) => c.cvdUsd));
      const span = Math.max(1, maxCvd - minCvd);
      const zeroY = subTop + ((maxCvd - 0) / span) * (cvdHeight - 14) + 7;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fillRect(marginLeft, subTop, plotW, cvdHeight - 4);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.4)';
      ctx.beginPath();
      ctx.moveTo(marginLeft, zeroY);
      ctx.lineTo(marginLeft + plotW, zeroY);
      ctx.stroke();

      visibleCandles.forEach((c, idx) => {
        const bx = marginLeft + idx * barWidthPx + 3;
        const bw = Math.max(2, barWidthPx - 6);
        const cy = subTop + ((maxCvd - c.cvdUsd) / span) * (cvdHeight - 14) + 7;
        ctx.fillStyle = c.netDeltaUsd >= 0 ? '#10b981' : '#f43f5e';
        const top = Math.min(zeroY, cy);
        const h = Math.max(1.5, Math.abs(zeroY - cy));
        ctx.fillRect(bx, top, bw, h);
      });

      ctx.fillStyle = '#94a3b8';
      ctx.font = '9px ui-monospace, monospace';
      const lastCvd = visibleCandles[visibleCandles.length - 1]?.cvdUsd || 0;
      ctx.fillText(
        `CVD: ${formatClusterVolume(lastCvd, config, true)}`,
        marginLeft + 4,
        subTop + 11
      );
    }

    // 13. Time Axis Labels
    const timeAxisY = canvasSize.height - 8;
    ctx.fillStyle = '#64748b';
    ctx.font = '9.5px ui-monospace, monospace';
    const labelEvery = Math.max(1, Math.ceil(95 / Math.max(10, barWidthPx)));
    visibleCandles.forEach((c, idx) => {
      if (idx % labelEvery !== 0) return;
      const cx = marginLeft + idx * barWidthPx;
      ctx.fillText(formatAxisTimestamp(c.time, config.timeDisplayMode), cx, timeAxisY);
    });

    // 14. Last Price Tag + Crosshair (local OR MultiView synced crosshair)
    const lastCandle = visibleCandles[visibleCandles.length - 1];
    if (lastCandle) {
      const ly = Math.max(marginTop + 6, Math.min(marginTop + plotH - 6, priceToY(lastCandle.close)));
      ctx.fillStyle = lastCandle.close >= lastCandle.open ? '#10b981' : '#f43f5e';
      ctx.fillRect(marginLeft + plotW + 2, ly - 8, marginRight - 6, 16);
      ctx.fillStyle = '#090d16';
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.fillText(
        formatClusterPrice(lastCandle.close, config.priceDecimalsOverride),
        marginLeft + plotW + 6,
        ly + 3.5
      );
    }

    if (hoverInfo && hoverInfo.x >= marginLeft && hoverInfo.x <= marginLeft + plotW) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverInfo.x, marginTop);
      ctx.lineTo(hoverInfo.x, marginTop + plotH + volBarHeight + cvdHeight);
      if (hoverInfo.y >= marginTop && hoverInfo.y <= marginTop + plotH) {
        ctx.moveTo(marginLeft, hoverInfo.y);
        ctx.lineTo(marginLeft + plotW, hoverInfo.y);
      }
      ctx.stroke();
      ctx.restore();

      if (hoverInfo.y >= marginTop && hoverInfo.y <= marginTop + plotH) {
        ctx.fillStyle = '#334155';
        ctx.fillRect(marginLeft + plotW + 2, hoverInfo.y - 8, marginRight - 6, 16);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(
          formatClusterPrice(hoverInfo.price, config.priceDecimalsOverride),
          marginLeft + plotW + 6,
          hoverInfo.y + 3.5
        );
      }
    } else if (syncedCrosshairTime && visibleCandles.length > 0) {
      const sx = timeToX(syncedCrosshairTime);
      if (sx >= marginLeft && sx <= marginLeft + plotW) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx, marginTop);
        ctx.lineTo(sx, marginTop + plotH + volBarHeight + cvdHeight);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Top-left Legend Overlay inside Canvas
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 11px ui-monospace, monospace';
    const divergenceBadge =
      bundle.divergenceEvent.type !== 'NONE' ? ` · ${bundle.divergenceEvent.type}` : '';
    ctx.fillText(
      `${symbol} · ${timeframe} · ${config.renderStyle}/${config.clusterMode} · Tick ${bundle.tickSize}${divergenceBadge}`,
      marginLeft + 6,
      16
    );
    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(
      `${quoteSourceLabel} · Live Bars: ${bundle.dataIntegrity.liveAggTradeBars}/${bundle.dataIntegrity.validCandles}`,
      marginLeft + plotW - 255,
      16
    );

    ctx.restore();
  }, [
    canvasSize,
    config,
    visibleCandles,
    barWidthPx,
    plotW,
    plotH,
    priceBounds,
    priceToY,
    timeToX,
    idxToXCenter,
    bundle,
    symbolDrawings,
    draftObject,
    selectedDrawingId,
    shadowOrders,
    symbol,
    timeframe,
    volBarHeight,
    cvdHeight,
    hoverInfo,
    syncedCrosshairTime,
    volumeToolsEnabled,
    tfMs,
    quoteSourceLabel,
  ]);

  // =========================================================================
  // Graphical Object Hit-testing & Hotkeys
  // =========================================================================
  const hitTestDrawing = useCallback(
    (px: number, py: number): { id: string; part: 'BODY' | 'H1' | 'H2' } | null => {
      for (let i = symbolDrawings.length - 1; i >= 0; i--) {
        const d = symbolDrawings[i];
        const x1 = timeToX(d.time1);
        const y1 = priceToY(d.price1);
        const x2 = timeToX(d.time2);
        const y2 = priceToY(d.price2);

        if (d.type === 'HORIZONTAL_LEVEL' || d.type === 'PRICE_LEVEL') {
          if (Math.abs(py - y1) <= 7) {
            return { id: d.id, part: Math.abs(px - (marginLeft + 30)) <= 10 ? 'H1' : 'BODY' };
          }
        } else if (d.type === 'TEXT') {
          if (Math.abs(px - x1) <= 45 && Math.abs(py - y1) <= 14) {
            return { id: d.id, part: 'BODY' };
          }
        } else {
          if (Math.hypot(px - x1, py - y1) <= 9) return { id: d.id, part: 'H1' };
          if (Math.hypot(px - x2, py - y2) <= 9) return { id: d.id, part: 'H2' };
          if (d.type === 'RECTANGLE') {
            const minX = Math.min(x1, x2) - 4;
            const maxX = Math.max(x1, x2) + 4;
            const minY = Math.min(y1, y2) - 4;
            const maxY = Math.max(y1, y2) + 4;
            if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
              return { id: d.id, part: 'BODY' };
            }
          } else if (d.type === 'TRENDLINE') {
            const dx = x2 - x1;
            const dy = y2 - y1;
            const lenSq = dx * dx + dy * dy;
            if (lenSq > 0) {
              const tProj = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
              const dist = Math.hypot(px - (x1 + tProj * dx), py - (y1 + tProj * dy));
              if (dist <= 7) return { id: d.id, part: 'BODY' };
            }
          }
        }
      }
      return null;
    },
    [symbolDrawings, timeToX, priceToY]
  );

  const triggerCapture = useCallback(
    (trigger: 'MANUAL' | 'TRADE_OPEN' | 'TRADE_CLOSE' = 'MANUAL') => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const url = canvas.toDataURL('image/png');
        onCaptureScreenshot(url, trigger);
      } catch {
        // Ignore tainted canvas issues if any
      }
    },
    [onCaptureScreenshot]
  );

  const createQuickLevel = useCallback(
    (price: number, label = 'User Level') => {
      const snapped = snapPriceToStep(price, bundle.tickSize);
      const nowT = visibleCandles[visibleCandles.length - 1]?.time || Date.now();
      const obj: DrawingObject = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: 'HORIZONTAL_LEVEL',
        time1: nowT,
        price1: snapped,
        time2: nowT,
        price2: snapped,
        text: label,
        color: activeColor,
        alpha: 0.9,
        lineWidth: 1.5,
        createdAt: Date.now(),
        sharedAcrossViews: true,
      };
      onUpdateDrawings([...drawings, obj]);
      setSelectedDrawingId(obj.id);
    },
    [bundle.tickSize, visibleCandles, symbol, activeColor, drawings, onUpdateDrawings]
  );

  // Hotkey Listener (Space = User Level, Backspace = Delete Selected, L = Select Last, S = Screenshot)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (graphicalEditorEnabled && (e.key === hotkeys.deleteSelectedKey || e.key === 'Delete')) {
        if (selectedDrawingId) {
          e.preventDefault();
          onUpdateDrawings(drawings.filter((d) => d.id !== selectedDrawingId));
          setSelectedDrawingId(null);
        }
      } else if (graphicalEditorEnabled && e.key.toLowerCase() === hotkeys.selectLastObjectKey.toLowerCase()) {
        const last = symbolDrawings[symbolDrawings.length - 1];
        if (last) {
          e.preventDefault();
          setSelectedDrawingId(last.id);
          setActiveTool('SELECT');
        }
      } else if (graphicalEditorEnabled && (e.key === ' ' || e.key === hotkeys.addLevelKey)) {
        if (hoverInfo) {
          e.preventDefault();
          createQuickLevel(hoverInfo.price, 'User Level');
        }
      } else if (e.key.toLowerCase() === hotkeys.screenshotKey.toLowerCase() && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        triggerCapture('MANUAL');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    graphicalEditorEnabled,
    hotkeys,
    selectedDrawingId,
    drawings,
    onUpdateDrawings,
    symbolDrawings,
    hoverInfo,
    createQuickLevel,
    triggerCapture,
  ]);

  // =========================================================================
  // Pointer Interactions (Pan, Draw in Main Area + Indent, Shift/Ctrl Resize)
  // =========================================================================
  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setContextMenu(null);
    if (e.button !== 0) return;
    const { x, y } = getCanvasCoords(e);
    // Exclude drawing inside indicator/CVD subcharts — strictly restrict to main chart area
    const inMainPlot = x >= marginLeft && x <= marginLeft + plotW && y >= marginTop && y <= marginTop + plotH;
    const clickPrice = snapPriceToStep(yToPrice(y), bundle.tickSize * 0.5);
    const clickTime = xToTime(x);

    if (graphicalEditorEnabled && inMainPlot && activeTool !== 'SELECT') {
      if (activeTool === 'HORIZONTAL_LEVEL' || activeTool === 'PRICE_LEVEL' || activeTool === 'TEXT') {
        const obj: DrawingObject = {
          id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol,
          type: activeTool,
          time1: clickTime,
          price1: clickPrice,
          time2: clickTime,
          price2: clickPrice,
          text: activeTool === 'TEXT' ? 'Orderflow Note' : activeTool === 'PRICE_LEVEL' ? 'Key Level' : 'User Level',
          color: activeColor,
          alpha: 0.9,
          lineWidth: 1.5,
          createdAt: Date.now(),
          sharedAcrossViews: true,
        };
        onUpdateDrawings([...drawings, obj]);
        setSelectedDrawingId(obj.id);
        setActiveTool('SELECT');
        return;
      }

      // Trendline or Rectangle drag start
      const draft: DrawingObject = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: activeTool,
        time1: clickTime,
        price1: clickPrice,
        time2: clickTime,
        price2: clickPrice,
        text: '',
        color: activeColor,
        alpha: 0.85,
        lineWidth: 1.5,
        createdAt: Date.now(),
        sharedAcrossViews: true,
      };
      dragRef.current = {
        mode: 'DRAW',
        startX: x,
        startY: y,
        startScrollOffset: scrollRightOffsetBars,
        draftDrawing: draft,
      };
      setDraftObject(draft);
      return;
    }

    if (graphicalEditorEnabled && inMainPlot) {
      const hit = hitTestDrawing(x, y);
      if (hit) {
        const orig = symbolDrawings.find((d) => d.id === hit.id);
        if (orig) {
          setSelectedDrawingId(orig.id);
          dragRef.current = {
            mode: hit.part === 'H1' ? 'RESIZE_H1' : hit.part === 'H2' ? 'RESIZE_H2' : 'MOVE_OBJECT',
            startX: x,
            startY: y,
            startScrollOffset: scrollRightOffsetBars,
            drawingId: orig.id,
            origDrawing: { ...orig },
          };
          return;
        }
      }
      setSelectedDrawingId(null);
    }

    dragRef.current = {
      mode: 'PAN',
      startX: x,
      startY: y,
      startScrollOffset: scrollRightOffsetBars,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getCanvasCoords(e);
    const curPrice = yToPrice(y);
    const curTime = xToTime(x);
    const barIdx = Math.floor((x - marginLeft) / Math.max(8, barWidthPx));

    setHoverInfo({ x, y, price: curPrice, time: curTime, barIndex: barIdx });
    onCrosshairTimeChange?.(curTime);

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === 'PAN') {
      const deltaBars = Math.round((x - drag.startX) / Math.max(10, barWidthPx));
      if (Math.abs(deltaBars) >= 1) {
        setAutoScroll(false);
        setScrollRightOffsetBars(Math.max(0, drag.startScrollOffset + deltaBars));
      }
    } else if (drag.mode === 'DRAW' && drag.draftDrawing) {
      // Shift = lock vertical-only resize; Ctrl = lock horizontal-only resize
      const nextTime2 = e.shiftKey ? drag.draftDrawing.time1 : curTime;
      const nextPrice2 = e.ctrlKey ? drag.draftDrawing.price1 : curPrice;
      const updated = { ...drag.draftDrawing, time2: nextTime2, price2: nextPrice2 };
      drag.draftDrawing = updated;
      setDraftObject(updated);
    } else if (drag.origDrawing && drag.drawingId) {
      const orig = drag.origDrawing;
      const dt = xToTime(x) - xToTime(drag.startX);
      const dp = yToPrice(y) - yToPrice(drag.startY);
      let updated: DrawingObject = { ...orig };

      if (drag.mode === 'MOVE_OBJECT') {
        updated.time1 = orig.time1 + dt;
        updated.time2 = orig.time2 + dt;
        updated.price1 = orig.price1 + dp;
        updated.price2 = orig.price2 + dp;
      } else if (drag.mode === 'RESIZE_H1') {
        updated.time1 = e.shiftKey ? orig.time1 : orig.time1 + dt;
        updated.price1 = e.ctrlKey ? orig.price1 : orig.price1 + dp;
      } else if (drag.mode === 'RESIZE_H2') {
        updated.time2 = e.shiftKey ? orig.time2 : orig.time2 + dt;
        updated.price2 = e.ctrlKey ? orig.price2 : orig.price2 + dp;
      }

      onUpdateDrawings(drawings.map((d) => (d.id === updated.id ? updated : d)));
    }
  };

  const handleMouseUp = () => {
    const drag = dragRef.current;
    if (drag?.mode === 'DRAW' && drag.draftDrawing) {
      const d = drag.draftDrawing;
      onUpdateDrawings([...drawings, d]);
      setSelectedDrawingId(d.id);
      setDraftObject(null);
      setActiveTool('SELECT');
    }
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.shiftKey) {
      setAutoScaleY(false);
      setVerticalZoom((z) => Math.max(0.4, Math.min(3.5, Number((z + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2)))));
    } else {
      setBarWidthPx((w) => Math.max(12, Math.min(120, Math.round(w + (e.deltaY < 0 ? 5 : -5)))));
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y } = getCanvasCoords(e);
    setContextMenu({
      x,
      y,
      price: snapPriceToStep(yToPrice(y), bundle.tickSize * 0.5),
      time: xToTime(x),
    });
  };

  return (
    <div ref={containerRef} className="rounded-lg border border-slate-800 bg-[#0b101b] overflow-hidden select-none">
      {/* Compact Top Chart Control Bar */}
      <div className="px-3 py-2 bg-[#111622] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Chart Render Modes (Cluster, Candle, Clusterless, Bar, Line) */}
          <div className="flex items-center rounded border border-slate-800 bg-[#0b101b] p-0.5">
            {(
              [
                ['CLUSTER', 'Cluster'],
                ['CANDLESTICK', 'Candle'],
                ['CLUSTERLESS', 'Hollow'],
                ['BAR', 'Bar'],
                ['LINE', 'Line'],
              ] as [ChartRenderStyle, string][]
            ).map(([styleKey, label]) => (
              <button
                key={styleKey}
                type="button"
                onClick={() => onUpdateConfig({ renderStyle: styleKey })}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  config.renderStyle === styleKey
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Cluster Content Display Mode */}
          <select
            aria-label="Cluster display mode"
            value={config.clusterMode}
            onChange={(e) => onUpdateConfig({ clusterMode: e.target.value as ClusterDisplayMode })}
            className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px] font-mono focus:outline-none focus:border-sky-500"
          >
            <option value="BUY_SELL">Buy x Sell</option>
            <option value="FULL_VOLUME">Full Volume</option>
            <option value="DELTA">Net Delta</option>
            <option value="VOLUME_BALANCE">Vol + Balance %</option>
            <option value="VOLUME_DELTA">Vol | Delta</option>
          </select>

          {/* Cluster Multiplier */}
          <select
            aria-label="Cluster tick multiplier"
            value={config.clusterMultiplier}
            onChange={(e) => onUpdateConfig({ clusterMultiplier: Number(e.target.value) })}
            className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px] font-mono focus:outline-none focus:border-sky-500"
          >
            {[1, 2, 5, 10, 25].map((m) => (
              <option key={m} value={m}>
                Mult {m}x
              </option>
            ))}
          </select>

          {/* Timezone Selector (UTC / GMT+6 / Local) */}
          <select
            aria-label="Time axis zone"
            value={config.timeDisplayMode}
            onChange={(e) => onUpdateConfig({ timeDisplayMode: e.target.value as TimeDisplayMode })}
            className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px] font-mono focus:outline-none focus:border-sky-500"
          >
            <option value="UTC">UTC</option>
            <option value="BST_GMT6">GMT+6</option>
            <option value="LOCAL">Local</option>
          </select>
        </div>

        {/* Navigation, Zoom & Capture Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setBarWidthPx((w) => Math.max(12, w - 8))}
            className="p-1.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white cursor-pointer"
            title="Horizontal Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setBarWidthPx((w) => Math.min(120, w + 8))}
            className="p-1.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white cursor-pointer"
            title="Horizontal Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoScaleY((a) => !a);
              if (!autoScaleY) setVerticalZoom(1);
            }}
            className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
              autoScaleY
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-400'
            }`}
            title="Toggle Vertical Auto-Scale"
          >
            Auto-Y
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoScaleY(false);
              setVerticalZoom((z) => Math.min(3.5, Number((z + 0.2).toFixed(2))));
            }}
            className="p-1.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white cursor-pointer"
            title="Vertical Zoom In"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoScaleY(false);
              setVerticalZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))));
            }}
            className="p-1.5 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white cursor-pointer"
            title="Vertical Zoom Out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              setScrollRightOffsetBars(0);
              setYOffsetPct(0);
            }}
            className={`px-2 py-1 rounded border text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
              autoScroll
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white'
            }`}
            title={t.scrollNow}
          >
            <LocateFixed className="w-3 h-3" />
            <span>Now</span>
          </button>

          {/* Date / Time Jump */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowJumpPopover((v) => !v)}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-300 hover:text-white text-[11px] flex items-center gap-1 cursor-pointer"
              title="Date / Time Jump"
            >
              <CalendarClock className="w-3 h-3" />
              <span>Jump</span>
            </button>
            {showJumpPopover && (
              <div className="absolute right-0 mt-1.5 z-30 w-60 p-3 rounded-lg border border-slate-700 bg-[#111622] space-y-2 shadow-xl">
                <div className="text-[11px] font-medium text-slate-200">Jump to UTC Timestamp</div>
                <input
                  type="datetime-local"
                  value={jumpDateInput}
                  onChange={(e) => setJumpDateInput(e.target.value)}
                  className="w-full px-2 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-200 text-[11px] font-mono"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowJumpPopover(false)}
                    className="px-2 py-1 rounded border border-slate-700 text-slate-400 text-[11px] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ms = Date.parse(`${jumpDateInput}:00Z`);
                      if (Number.isFinite(ms)) {
                        onRequestHistoricalJump?.(ms);
                        setAutoScroll(true);
                      }
                      setShowJumpPopover(false);
                    }}
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium cursor-pointer"
                  >
                    Load History
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => triggerCapture('MANUAL')}
            className="px-2 py-1 rounded border border-slate-700 bg-[#151c2c] hover:bg-slate-800 text-slate-200 text-[11px] flex items-center gap-1 cursor-pointer"
            title={`${t.screenshot} (Hotkey: ${hotkeys.screenshotKey})`}
          >
            <Camera className="w-3 h-3 text-sky-400" />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {/* Volume & Order-Flow Overlay Toggles + Graphical Editor Toolbar */}
      <div className="px-3 py-1.5 bg-[#0e1420] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        {volumeToolsEnabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['showAutoProfile', 'Auto Profile'],
                ['showLocalProfile', 'Local Profile'],
                ['showCumulativeDeltaPane', 'CVD'],
                ['showBigTrades', 'Big Trades'],
                ['showImpulseFvg', 'Impulse FVG'],
                ['showD1Poc', 'D1 POC'],
                ['showW1Poc', 'W1 POC'],
                ['showSessions', 'Sessions'],
              ] as [keyof ClusterConfig, string][]
            ).map(([flag, label]) => {
              const active = Boolean(config[flag]);
              return (
                <button
                  key={flag}
                  type="button"
                  onClick={() => onUpdateConfig({ [flag]: !active })}
                  className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {graphicalEditorEnabled && (
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['SELECT', 'Select', MousePointer2],
                ['HORIZONTAL_LEVEL', 'Level (Space)', Minus],
                ['PRICE_LEVEL', 'Price Line', Crosshair],
                ['TRENDLINE', 'Line', TrendingUp],
                ['RECTANGLE', 'Zone', Square],
                ['TEXT', 'Text', TypeIcon],
              ] as [DrawingToolType, string, React.ComponentType<{ className?: string }>][]
            ).map(([toolKey, title, Icon]) => (
              <button
                key={toolKey}
                type="button"
                onClick={() => setActiveTool(toolKey)}
                title={title}
                className={`px-2 py-1 rounded border flex items-center gap-1 cursor-pointer ${
                  activeTool === toolKey
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3 h-3" />
                {!compact && <span>{title.split(' ')[0]}</span>}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                const last = symbolDrawings[symbolDrawings.length - 1];
                if (last) {
                  setSelectedDrawingId(last.id);
                  setActiveTool('SELECT');
                }
              }}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white cursor-pointer"
              title={`Select Last Object (${hotkeys.selectLastObjectKey})`}
            >
              Last
            </button>

            {selectedDrawingId && (
              <button
                type="button"
                onClick={() => {
                  onUpdateDrawings(drawings.filter((d) => d.id !== selectedDrawingId));
                  setSelectedDrawingId(null);
                }}
                className="p-1 rounded border border-rose-500/40 bg-rose-500/15 text-rose-300 cursor-pointer"
                title="Delete Selected (Backspace)"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
            {symbolDrawings.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onUpdateDrawings(drawings.filter((d) => d.symbol !== symbol));
                  setSelectedDrawingId(null);
                }}
                className="p-1 rounded border border-slate-800 bg-[#0b101b] text-slate-400 hover:text-rose-300 cursor-pointer"
                title="Clear Symbol Drawings"
              >
                <Eraser className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Selected Drawing Property Inspector (Color, Alpha, Label, Price, Shared) */}
      {graphicalEditorEnabled && selectedDrawing && (
        <div className="px-3 py-1.5 bg-[#121926] border-b border-slate-800 flex flex-wrap items-center gap-3 text-[11px]">
          <span className="text-slate-400 font-medium">Object Inspector:</span>
          <input
            type="text"
            value={selectedDrawing.text}
            onChange={(e) =>
              onUpdateDrawings(
                drawings.map((d) =>
                  d.id === selectedDrawing.id ? { ...d, text: e.target.value } : d
                )
              )
            }
            placeholder="Label"
            className="px-2 py-0.5 rounded border border-slate-700 bg-[#0b101b] text-slate-200 text-[11px] w-32"
          />
          <div className="flex items-center gap-1">
            {DRAWING_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Color ${hex}`}
                onClick={() => {
                  setActiveColor(hex);
                  onUpdateDrawings(
                    drawings.map((d) => (d.id === selectedDrawing.id ? { ...d, color: hex } : d))
                  );
                }}
                className={`w-4 h-4 rounded border cursor-pointer ${
                  selectedDrawing.color === hex ? 'border-white scale-110' : 'border-slate-700'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-slate-400">
            <span>Alpha</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={selectedDrawing.alpha}
              onChange={(e) =>
                onUpdateDrawings(
                  drawings.map((d) =>
                    d.id === selectedDrawing.id ? { ...d, alpha: Number(e.target.value) } : d
                  )
                )
              }
              className="w-16 accent-sky-400"
            />
          </label>
          <span className="text-slate-500 font-mono tabular-nums">
            Shift=Vert Resize · Ctrl=Horiz Resize · Space=Level
          </span>
        </div>
      )}

      {/* Main High-DPI Canvas */}
      <div className="relative">
        <canvas
          ref={canvasRef}
          style={{ width: canvasSize.width, height: canvasSize.height }}
          className="block cursor-crosshair"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            setHoverInfo(null);
            onCrosshairTimeChange?.(null);
            handleMouseUp();
          }}
          onWheel={handleWheel}
          onContextMenu={handleContextMenu}
        />

        {/* Right-Click Chart Context Menu */}
        {contextMenu && (
          <div
            className="absolute z-40 w-52 py-1.5 rounded-lg border border-slate-700 bg-[#111622] shadow-2xl text-xs"
            style={{
              left: Math.min(contextMenu.x, canvasSize.width - 216),
              top: Math.min(contextMenu.y, canvasSize.height - 220),
            }}
          >
            <div className="px-3 py-1 text-[10px] font-mono text-slate-400 border-b border-slate-800">
              {symbol} @ {formatClusterPrice(contextMenu.price, config.priceDecimalsOverride)}
            </div>
            <button
              type="button"
              onClick={() => {
                createQuickLevel(contextMenu.price, 'User Level');
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-200 cursor-pointer"
            >
              Add Horizontal Level Here
            </button>
            <button
              type="button"
              onClick={() => {
                const obj: DrawingObject = {
                  id: `drw_${Date.now()}`,
                  symbol,
                  type: 'TEXT',
                  time1: contextMenu.time,
                  price1: contextMenu.price,
                  time2: contextMenu.time,
                  price2: contextMenu.price,
                  text: 'Orderflow Note',
                  color: activeColor,
                  alpha: 0.95,
                  lineWidth: 1.5,
                  createdAt: Date.now(),
                  sharedAcrossViews: true,
                };
                onUpdateDrawings([...drawings, obj]);
                setSelectedDrawingId(obj.id);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-200 cursor-pointer"
            >
              Add Text Note Here
            </button>
            {onQuickShadowOrder && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onQuickShadowOrder('BUY', contextMenu.price);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-emerald-950/60 text-emerald-300 cursor-pointer"
                >
                  Shadow Buy Reference
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onQuickShadowOrder('SELL', contextMenu.price);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-rose-950/60 text-rose-300 cursor-pointer"
                >
                  Shadow Sell Reference
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(String(contextMenu.price)).catch(() => {});
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-300 cursor-pointer"
            >
              Copy Price
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoScroll(true);
                setScrollRightOffsetBars(0);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-300 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Scroll to Current Bar
            </button>
            <button
              type="button"
              onClick={() => {
                triggerCapture('MANUAL');
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-sky-300 cursor-pointer"
            >
              Capture Screenshot PNG
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
