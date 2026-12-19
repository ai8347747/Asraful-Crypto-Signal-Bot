import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { TechnicalCandle } from '../utils/technicalEngine';
import { ComputedIndicatorChartData, IndicatorTriggerMarker } from '../utils/indicatorChartEngine';
import { formatSignalPrice } from '../utils/signalCenterStore';

export interface IndicatorDetailChartCanvasProps {
  symbol: string;
  timeframe: string;
  candles: TechnicalCandle[];
  chartData: ComputedIndicatorChartData;
  loading: boolean;
  errorMsg: string | null;
  onRetry?: () => void;
  showSignals?: boolean;
  markerOutcomes?: Record<number, 'WIN' | 'LOSS' | 'OPEN'>;
  focusCandleIndex?: number | null;
  focusNonce?: number;
}

function formatSubVal(val: number): string {
  if (!Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  if (abs >= 10) return val.toFixed(1);
  if (abs >= 1) return val.toFixed(2);
  return val.toFixed(3);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export const IndicatorDetailChartCanvas: React.FC<IndicatorDetailChartCanvasProps> = ({
  symbol,
  timeframe,
  candles,
  chartData,
  loading,
  errorMsg,
  onRetry,
  showSignals = true,
  markerOutcomes,
  focusCandleIndex = null,
  focusNonce = 0,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [highlightedFullIdx, setHighlightedFullIdx] = useState<number | null>(null);
  const hasSubChart = chartData.mode === 'subchart' && chartData.subSeries.length > 0;
  const targetHeight = hasSubChart ? 420 : 340;
  const [canvasSize, setCanvasSize] = useState({ width: 720, height: targetHeight });

  // Interactive Zoom & Pan viewport state (measured from right/latest edge)
  const [zoomBars, setZoomBars] = useState<number>(90);
  const [endOffset, setEndOffset] = useState<number>(0);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startOffset: number;
    moved: boolean;
  }>({ active: false, startX: 0, startOffset: 0, moved: false });
  const pinchRef = useRef<{ active: boolean; startDist: number; startZoom: number }>({
    active: false,
    startDist: 0,
    startZoom: 90,
  });

  const maxZoom = Math.max(20, Math.min(350, candles.length || 90));
  const minZoom = Math.min(20, Math.max(8, candles.length || 20));
  const visibleCount = Math.max(minZoom, Math.min(maxZoom, Math.min(zoomBars, candles.length)));
  const maxOffset = Math.max(0, candles.length - visibleCount);
  const clampedEndOffset = Math.max(0, Math.min(maxOffset, endOffset));
  const sliceOffset = Math.max(0, candles.length - clampedEndOffset - visibleCount);

  const visibleCandles = useMemo(
    () => candles.slice(sliceOffset, sliceOffset + visibleCount),
    [candles, sliceOffset, visibleCount]
  );

  // Clamp endOffset when candle array length changes
  useEffect(() => {
    setEndOffset((prev) => Math.max(0, Math.min(Math.max(0, candles.length - visibleCount), prev)));
  }, [candles.length, visibleCount]);

  // Reset highlighted beam when symbol/timeframe/dataset resets
  useEffect(() => {
    setHighlightedFullIdx(null);
  }, [symbol, timeframe]);

  // Jump & center directly onto a requested historical signal candle
  useEffect(() => {
    if (focusCandleIndex === null || focusCandleIndex === undefined || candles.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(candles.length - 1, focusCandleIndex));
    const targetZoom = Math.max(minZoom, Math.min(Math.min(zoomBars, 110), candles.length));
    const desiredEndOffset = Math.round(candles.length - 1 - clampedIdx - targetZoom / 2);
    const nextOffset = Math.max(0, Math.min(Math.max(0, candles.length - targetZoom), desiredEndOffset));
    setZoomBars(targetZoom);
    setEndOffset(nextOffset);
    setHighlightedFullIdx(clampedIdx);
    const nextSliceOffset = Math.max(0, candles.length - nextOffset - targetZoom);
    setHoverIdx(Math.max(0, Math.min(targetZoom - 1, clampedIdx - nextSliceOffset)));
    const timer = window.setTimeout(() => {
      setHighlightedFullIdx((cur) => (cur === clampedIdx ? null : cur));
    }, 5500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCandleIndex, focusNonce]);

  const applyZoomDelta = (deltaFactor: number, anchorRatio = 0.5) => {
    if (candles.length < 10) return;
    setZoomBars((prev) => {
      const curVis = Math.max(minZoom, Math.min(maxZoom, prev));
      const nextVis = Math.max(minZoom, Math.min(maxZoom, Math.round(curVis * deltaFactor)));
      if (nextVis === curVis) return prev;
      setEndOffset((curOff) => {
        const curSlice = Math.max(0, candles.length - curOff - curVis);
        const anchorFullIdx = curSlice + curVis * anchorRatio;
        const nextSlice = Math.round(anchorFullIdx - nextVis * anchorRatio);
        const nextOff = candles.length - nextSlice - nextVis;
        return Math.max(0, Math.min(Math.max(0, candles.length - nextVis), nextOff));
      });
      return nextVis;
    });
  };

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(290, Math.floor(entry.contentRect.width));
        const h = Math.max(300, Math.floor(entry.contentRect.height));
        setCanvasSize((prev) =>
          prev.width === w && prev.height === h ? prev : { width: w, height: h }
        );
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasSubChart]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleCandles.length < 3) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvasSize;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padLeft = 8;
    const padRight = 72;
    const padTop = 30;
    const padBottom = 22;
    const volStripH = 34;
    const subGap = hasSubChart ? 14 : 0;
    const subHeight = hasSubChart ? Math.min(118, Math.max(94, Math.floor(height * 0.25))) : 0;

    const plotW = Math.max(120, width - padLeft - padRight);
    const mainH = Math.max(
      135,
      height - padTop - padBottom - volStripH - 6 - subHeight - subGap
    );
    const volTop = padTop + mainH + 6;
    const subTop = volTop + volStripH + subGap;

    // Deep obsidian TradingView canvas
    ctx.fillStyle = '#0A0F1A';
    ctx.fillRect(0, 0, width, height);

    // Price scale bounds
    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;

    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
    }

    for (const line of chartData.overlayLines) {
      for (let i = 0; i < visibleCandles.length; i++) {
        const v = line.values[sliceOffset + i];
        if (typeof v === 'number' && Number.isFinite(v) && v > minP * 0.75 && v < maxP * 1.25) {
          if (v < minP) minP = v;
          if (v > maxP) maxP = v;
        }
      }
    }

    for (const lvl of chartData.horizontalLevels) {
      if (Number.isFinite(lvl.price) && lvl.price > minP * 0.84 && lvl.price < maxP * 1.16) {
        if (lvl.price < minP) minP = lvl.price;
        if (lvl.price > maxP) maxP = lvl.price;
      }
    }

    const rawRange = Math.max(maxP - minP, maxP * 0.002 || 1e-6);
    minP -= rawRange * 0.14;
    maxP += rawRange * 0.16;
    const priceSpan = maxP - minP;

    const yPrice = (p: number) => padTop + ((maxP - p) / priceSpan) * mainH;
    const stepX = plotW / visibleCandles.length;
    const bodyW = Math.max(2.2, Math.min(9.5, stepX * 0.62));
    const xAt = (visIdx: number) => padLeft + visIdx * stepX + stepX / 2;

    // Subtle TradingView Grid (Horizontal + Vertical)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';

    const rows = 5;
    for (let r = 0; r <= rows; r++) {
      const y = padTop + (mainH / rows) * r;
      const pv = maxP - (priceSpan / rows) * r;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();
      ctx.fillText(formatSignalPrice(pv), padLeft + plotW + 6, y + 3);
    }

    const vCols = 6;
    for (let c = 1; c < vCols; c++) {
      const vx = padLeft + (plotW / vCols) * c;
      ctx.beginPath();
      ctx.moveTo(vx, padTop);
      ctx.lineTo(vx, volTop + volStripH);
      ctx.stroke();
    }

    // 1. Shaded Zone Boxes (FVG / Order Block / Golden Pocket / Value Area)
    for (const z of chartData.zones) {
      const visStart = Math.max(0, z.startIdx - sliceOffset);
      const visEnd = Math.min(visibleCandles.length - 1, z.endIdx - sliceOffset);
      if (visEnd < 0 || visStart >= visibleCandles.length) continue;
      const x1 = padLeft + visStart * stepX;
      const x2 = padLeft + (visEnd + 1) * stepX;
      const y1 = Math.max(padTop, Math.min(padTop + mainH, yPrice(z.top)));
      const y2 = Math.max(padTop, Math.min(padTop + mainH, yPrice(z.bottom)));
      const boxH = Math.max(2, Math.abs(y2 - y1));
      ctx.fillStyle = z.fillColor;
      ctx.fillRect(x1, Math.min(y1, y2), Math.max(4, x2 - x1), boxH);
      ctx.strokeStyle = z.borderColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(x1, Math.min(y1, y2), Math.max(4, x2 - x1), boxH);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '9px "JetBrains Mono", monospace';
      ctx.fillText(z.label, x1 + 4, Math.min(y1, y2) + 10);
    }

    // 2. Soft Cloud Fill (Ichimoku OR subtle translucent channel fill between first two overlay lines)
    if (chartData.overlayCloud) {
      const { upper, lower, bullColor, bearColor } = chartData.overlayCloud;
      for (let i = 1; i < visibleCandles.length; i++) {
        const u0 = upper[sliceOffset + i - 1];
        const l0 = lower[sliceOffset + i - 1];
        const u1 = upper[sliceOffset + i];
        const l1 = lower[sliceOffset + i];
        if (u0 === null || l0 === null || u1 === null || l1 === null) continue;
        ctx.fillStyle = u1 >= l1 ? bullColor : bearColor;
        ctx.beginPath();
        ctx.moveTo(xAt(i - 1), yPrice(u0));
        ctx.lineTo(xAt(i), yPrice(u1));
        ctx.lineTo(xAt(i), yPrice(l1));
        ctx.lineTo(xAt(i - 1), yPrice(l0));
        ctx.closePath();
        ctx.fill();
      }
    } else if (chartData.overlayLines.length >= 2) {
      const lineA = chartData.overlayLines[0].values;
      const lineB = chartData.overlayLines[1].values;
      for (let i = 1; i < visibleCandles.length; i++) {
        const a0 = lineA[sliceOffset + i - 1];
        const b0 = lineB[sliceOffset + i - 1];
        const a1 = lineA[sliceOffset + i];
        const b1 = lineB[sliceOffset + i];
        if (a0 === null || b0 === null || a1 === null || b1 === null) continue;
        ctx.fillStyle = a1 >= b1 ? 'rgba(16, 185, 129, 0.11)' : 'rgba(244, 63, 94, 0.11)';
        ctx.beginPath();
        ctx.moveTo(xAt(i - 1), yPrice(a0));
        ctx.lineTo(xAt(i), yPrice(a1));
        ctx.lineTo(xAt(i), yPrice(b1));
        ctx.lineTo(xAt(i - 1), yPrice(b0));
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3. Horizontal Levels (POC / VAH / VAL / Pivots / PDH / PDL / Fib)
    for (const lvl of chartData.horizontalLevels) {
      if (!Number.isFinite(lvl.price) || lvl.price < minP || lvl.price > maxP) continue;
      const y = yPrice(lvl.price);
      ctx.save();
      if (lvl.dashed) ctx.setLineDash([4, 4]);
      ctx.strokeStyle = lvl.color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = lvl.color;
      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(lvl.label, padLeft + 4, Math.max(padTop + 10, y - 3));
    }

    // 4. Overlay Indicator Lines
    for (const line of chartData.overlayLines) {
      ctx.save();
      if (line.dashed) ctx.setLineDash([4, 3]);
      ctx.lineWidth = line.lineWidth ?? 1.6;

      if (line.segmentColors) {
        for (let i = 1; i < visibleCandles.length; i++) {
          const v0 = line.values[sliceOffset + i - 1];
          const v1 = line.values[sliceOffset + i];
          if (v0 === null || v1 === null) continue;
          ctx.strokeStyle = line.segmentColors[sliceOffset + i] || line.color;
          ctx.beginPath();
          ctx.moveTo(xAt(i - 1), yPrice(v0));
          ctx.lineTo(xAt(i), yPrice(v1));
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = line.color;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < visibleCandles.length; i++) {
          const v = line.values[sliceOffset + i];
          if (v === null || !Number.isFinite(v)) {
            started = false;
            continue;
          }
          const x = xAt(i);
          const y = yPrice(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Candlesticks (Emerald #10B981 / Rose #F43F5E)
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      const cx = xAt(i);
      const isUp = c.close >= c.open;
      const color = isUp ? '#10B981' : '#F43F5E';
      const yH = yPrice(c.high);
      const yL = yPrice(c.low);
      const yO = yPrice(c.open);
      const yC = yPrice(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(cx, yH);
      ctx.lineTo(cx, yL);
      ctx.stroke();

      const top = Math.min(yO, yC);
      const bh = Math.max(1.6, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);
    }

    // 6. Synchronized Volume Histogram Strip (always crisp right beneath candlesticks)
    if (maxVol > 0) {
      for (let i = 0; i < visibleCandles.length; i++) {
        const c = visibleCandles[i];
        const cx = xAt(i);
        const vh = Math.max(2, (c.volume / maxVol) * (volStripH - 2));
        ctx.fillStyle =
          c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)';
        ctx.fillRect(cx - bodyW / 2, volTop + volStripH - vh, bodyW, vh);
      }
    }

    // 7. Historical "BUY/B" & "SELL/S" Signal Markers with subtle WIN/LOSS badges
    if (showSignals) {
      const visibleMarkers = chartData.markers.filter((m) => {
        const vi = m.index - sliceOffset;
        return vi >= 0 && vi < visibleCandles.length;
      });

      // Pick latest BUY and latest SELL markers to get full TradingView pill callouts; earlier ones get clean triangle + compact B/S pill + WIN/LOSS dot
      let latestBuy: IndicatorTriggerMarker | null = null;
      let latestSell: IndicatorTriggerMarker | null = null;
      for (const m of visibleMarkers) {
        if (m.direction === 'LONG') latestBuy = m;
        else latestSell = m;
      }

      const compactBadges = stepX < 9.5;
      const ultraDense = stepX < 4.5;

      for (const m of visibleMarkers) {
        const visIdx = m.index - sliceOffset;
        const bar = visibleCandles[visIdx];
        const cx = xAt(visIdx);
        const isLong = m.direction === 'LONG';
        const isFeatured = m === latestBuy || m === latestSell;
        const outcome = markerOutcomes?.[m.index];
        const isWin = outcome === 'WIN';
        const isLoss = outcome === 'LOSS';

        if (!isFeatured) {
          const anchorY = isLong
            ? Math.min(padTop + mainH - 12, yPrice(bar.low) + 8)
            : Math.max(padTop + 12, yPrice(bar.high) - 8);

          // Upward green / downward red triangle
          ctx.fillStyle = isLong ? '#10B981' : '#F43F5E';
          ctx.beginPath();
          if (isLong) {
            ctx.moveTo(cx, anchorY - 5);
            ctx.lineTo(cx - 4, anchorY + 2);
            ctx.lineTo(cx + 4, anchorY + 2);
          } else {
            ctx.moveTo(cx, anchorY + 5);
            ctx.lineTo(cx - 4, anchorY - 2);
            ctx.lineTo(cx + 4, anchorY - 2);
          }
          ctx.closePath();
          ctx.fill();

          if (!ultraDense) {
            const labelText = compactBadges ? (isLong ? 'B' : 'S') : isLong ? 'BUY' : 'SELL';
            ctx.font = 'bold 8px "JetBrains Mono", monospace';
            const tw = ctx.measureText(labelText).width;
            const bw = tw + 7;
            const bh = 12;
            const bx = Math.max(padLeft + 2, Math.min(padLeft + plotW - bw - 2, cx - bw / 2));
            const by = isLong
              ? Math.min(padTop + mainH - bh - 1, anchorY + 4)
              : Math.max(padTop + 2, anchorY - bh - 4);
            drawRoundedRect(ctx, bx, by, bw, bh, 3);
            ctx.fillStyle = isLong ? 'rgba(6, 78, 59, 0.88)' : 'rgba(136, 19, 55, 0.88)';
            ctx.fill();
            ctx.strokeStyle = isLong ? 'rgba(52, 211, 153, 0.65)' : 'rgba(251, 113, 133, 0.65)';
            ctx.lineWidth = 0.75;
            ctx.stroke();

            ctx.fillStyle = isLong ? '#a7f3d0' : '#fecdd3';
            ctx.textAlign = 'center';
            ctx.fillText(labelText, bx + bw / 2, by + 8.7);

            // Subtle WIN/LOSS outcome dot/checkmark on badge corner
            if (isWin || isLoss) {
              const dotX = bx + bw - 1;
              const dotY = by + 1;
              ctx.beginPath();
              ctx.arc(dotX, dotY, 4.2, 0, Math.PI * 2);
              ctx.fillStyle = isWin ? '#10B981' : '#F43F5E';
              ctx.fill();
              ctx.strokeStyle = '#0A0F1A';
              ctx.lineWidth = 1;
              ctx.stroke();

              ctx.fillStyle = '#060A13';
              ctx.font = 'bold 6.5px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(isWin ? '✓' : '×', dotX, dotY + 2.3);
            }
          } else if (isWin || isLoss) {
            const dotY = isLong ? anchorY + 7 : anchorY - 7;
            ctx.beginPath();
            ctx.arc(cx, Math.max(padTop + 3, Math.min(padTop + mainH - 3, dotY)), 2.5, 0, Math.PI * 2);
            ctx.fillStyle = isWin ? '#34d399' : '#fb7185';
            ctx.fill();
          }
          continue;
        }

        // Featured TradingView-style Callout Pill: "▲ BUY ($45,210)" or "▼ SELL ($46,120)" + WIN/LOSS tag
        const outcomeSuffix = isWin ? ' ✓' : isLoss ? ' ×' : '';
        const pillText = `${isLong ? '▲ BUY' : '▼ SELL'} ($${formatSignalPrice(m.price)})${outcomeSuffix}`;
        ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
        const textW = ctx.measureText(pillText).width;
        const pillW = textW + 14;
        const pillH = 19;
        const clampedX = Math.max(padLeft + 4, Math.min(padLeft + plotW - pillW - 4, cx - pillW / 2));
        const pillY = isLong
          ? Math.min(padTop + mainH - pillH - 2, yPrice(bar.low) + 10)
          : Math.max(padTop + 4, yPrice(bar.high) - pillH - 10);

        // Connector stem
        ctx.strokeStyle = isLong ? 'rgba(16,185,129,0.65)' : 'rgba(244,63,94,0.65)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, isLong ? yPrice(bar.low) + 2 : yPrice(bar.high) - 2);
        ctx.lineTo(cx, isLong ? pillY : pillY + pillH);
        ctx.stroke();

        // Pill box
        drawRoundedRect(ctx, clampedX, pillY, pillW, pillH, 5);
        ctx.fillStyle = isLong ? 'rgba(6, 46, 36, 0.94)' : 'rgba(58, 12, 24, 0.94)';
        ctx.fill();
        ctx.strokeStyle = isWin
          ? 'rgba(52, 211, 153, 0.9)'
          : isLoss
          ? 'rgba(251, 113, 133, 0.9)'
          : isLong
          ? 'rgba(16, 185, 129, 0.75)'
          : 'rgba(244, 63, 94, 0.75)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isLong ? '#6ee7b7' : '#fda4af';
        ctx.textAlign = 'center';
        ctx.fillText(pillText, clampedX + pillW / 2, pillY + 12.5);
      }
    }

    // 8. Live Last Price Tag on Right Axis
    const lastBar = visibleCandles[visibleCandles.length - 1];
    if (lastBar) {
      const yLast = yPrice(lastBar.close);
      const tagColor = lastBar.close >= lastBar.open ? '#10B981' : '#F43F5E';
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = tagColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, yLast);
      ctx.lineTo(padLeft + plotW, yLast);
      ctx.stroke();
      ctx.restore();

      drawRoundedRect(ctx, padLeft + plotW + 2, yLast - 9, padRight - 4, 18, 4);
      ctx.fillStyle = tagColor;
      ctx.fill();
      ctx.fillStyle = '#060A13';
      ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(formatSignalPrice(lastBar.close), padLeft + plotW + 5, yLast + 3);
    }

    // 9. Synchronized Sub-Chart Panel with Gradient Wave Fill (matching Right Screen lower wave)
    if (hasSubChart) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, subTop - 5);
      ctx.lineTo(width - 6, subTop - 5);
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(chartData.subTitle || 'Oscillator Wave', padLeft + 2, subTop + 7);

      const subPlotTop = subTop + 12;
      const subPlotH = Math.max(58, subHeight - 14);

      let sMin = chartData.subFixedRange ? chartData.subFixedRange[0] : Infinity;
      let sMax = chartData.subFixedRange ? chartData.subFixedRange[1] : -Infinity;

      if (!chartData.subFixedRange) {
        for (const s of chartData.subSeries) {
          for (let i = 0; i < visibleCandles.length; i++) {
            const v = s.values[sliceOffset + i];
            if (typeof v === 'number' && Number.isFinite(v)) {
              if (v < sMin) sMin = v;
              if (v > sMax) sMax = v;
            }
          }
        }
        for (const g of chartData.subGuides) {
          if (g.value < sMin) sMin = g.value;
          if (g.value > sMax) sMax = g.value;
        }
        if (!Number.isFinite(sMin) || !Number.isFinite(sMax) || sMin === sMax) {
          sMin = -1;
          sMax = 1;
        } else {
          const pad = (sMax - sMin) * 0.14;
          sMin -= pad;
          sMax += pad;
        }
      }

      const sSpan = Math.max(1e-9, sMax - sMin);
      const ySub = (v: number) => subPlotTop + ((sMax - v) / sSpan) * subPlotH;
      const baselineVal = sMin <= 0 && sMax >= 0 ? 0 : (sMin + sMax) / 2;
      const zeroY = Math.max(subPlotTop, Math.min(subPlotTop + subPlotH, ySub(baselineVal)));

      // Guide lines
      for (const g of chartData.subGuides) {
        if (g.value < sMin || g.value > sMax) continue;
        const gy = ySub(g.value);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = `${g.color}55`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, gy);
        ctx.lineTo(padLeft + plotW, gy);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = g.color;
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(g.label, padLeft + plotW + 6, gy + 3);
      }

      // Draw histograms
      for (const s of chartData.subSeries) {
        if (s.type === 'histogram') {
          for (let i = 0; i < visibleCandles.length; i++) {
            const v = s.values[sliceOffset + i];
            if (v === null || !Number.isFinite(v)) continue;
            const cx = xAt(i);
            const vy = ySub(v);
            ctx.fillStyle =
              v >= 0
                ? s.positiveColor || 'rgba(16, 185, 129, 0.55)'
                : s.negativeColor || 'rgba(244, 63, 94, 0.55)';
            const topY = Math.min(zeroY, vy);
            const barH = Math.max(1.5, Math.abs(vy - zeroY));
            ctx.fillRect(cx - bodyW / 2, topY, bodyW, barH);
          }
        }
      }

      // Draw glowing dual-tone area wave + smooth line for primary line series
      const lineSeries = chartData.subSeries.filter((s) => s.type === 'line');
      if (lineSeries.length > 0) {
        const primary = lineSeries[0];
        // Area shading above/below baseline
        for (let i = 1; i < visibleCandles.length; i++) {
          const v0 = primary.values[sliceOffset + i - 1];
          const v1 = primary.values[sliceOffset + i];
          if (v0 === null || v1 === null) continue;
          const above = v1 >= baselineVal;
          ctx.fillStyle = above ? 'rgba(16, 185, 129, 0.16)' : 'rgba(244, 63, 94, 0.16)';
          ctx.beginPath();
          ctx.moveTo(xAt(i - 1), zeroY);
          ctx.lineTo(xAt(i - 1), Math.max(subPlotTop, Math.min(subPlotTop + subPlotH, ySub(v0))));
          ctx.lineTo(xAt(i), Math.max(subPlotTop, Math.min(subPlotTop + subPlotH, ySub(v1))));
          ctx.lineTo(xAt(i), zeroY);
          ctx.closePath();
          ctx.fill();
        }

        // Stroke each line
        for (let lsIdx = 0; lsIdx < lineSeries.length; lsIdx++) {
          const s = lineSeries[lsIdx];
          ctx.lineWidth = lsIdx === 0 ? 1.8 : 1.3;
          for (let i = 1; i < visibleCandles.length; i++) {
            const v0 = s.values[sliceOffset + i - 1];
            const v1 = s.values[sliceOffset + i];
            if (v0 === null || v1 === null) continue;
            ctx.strokeStyle =
              lsIdx === 0 ? (v1 >= baselineVal ? '#10B981' : '#F43F5E') : s.color;
            ctx.beginPath();
            ctx.moveTo(xAt(i - 1), Math.max(subPlotTop, Math.min(subPlotTop + subPlotH, ySub(v0))));
            ctx.lineTo(xAt(i), Math.max(subPlotTop, Math.min(subPlotTop + subPlotH, ySub(v1))));
            ctx.stroke();
          }
        }
      }

      // Latest value pill on right axis
      const primarySub = chartData.subSeries[chartData.subSeries.length - 1];
      const latestSubVal = primarySub?.values[candles.length - 1];
      if (typeof latestSubVal === 'number' && Number.isFinite(latestSubVal)) {
        const ly = Math.max(subPlotTop + 8, Math.min(subPlotTop + subPlotH - 8, ySub(latestSubVal)));
        drawRoundedRect(ctx, padLeft + plotW + 2, ly - 8, padRight - 4, 16, 4);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#6ee7b7';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(formatSubVal(latestSubVal), padLeft + plotW + 6, ly + 3);
      }
    }

    // 10. Time Axis (adapts cleanly for multi-day / 1M / 3M / 1Y spans)
    ctx.fillStyle = '#64748b';
    ctx.font = '9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const spanMs =
      visibleCandles.length >= 2
        ? visibleCandles[visibleCandles.length - 1].time - visibleCandles[0].time
        : 0;
    const isMultiDaySpan = spanMs > 36 * 60 * 60 * 1000 || timeframe === '4h' || timeframe === '1d';
    const ticks = 5;
    for (let t = 0; t < ticks; t++) {
      const idx = Math.min(
        visibleCandles.length - 1,
        Math.floor((t / Math.max(1, ticks - 1)) * (visibleCandles.length - 1))
      );
      const d = new Date(visibleCandles[idx].time);
      const label = isMultiDaySpan
        ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      ctx.fillText(label, xAt(idx), height - 6);
    }

    // 10b. Jumped-to Trade Highlight Beam (when tapping a row in Backtest & History)
    if (highlightedFullIdx !== null) {
      const hVis = highlightedFullIdx - sliceOffset;
      if (hVis >= 0 && hVis < visibleCandles.length) {
        const hx = xAt(hVis);
        const bottomY = hasSubChart ? subTop + subHeight : volTop + volStripH;
        ctx.save();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
        ctx.fillRect(hx - Math.max(4, stepX * 0.65), padTop, Math.max(8, stepX * 1.3), bottomY - padTop);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(hx, padTop);
        ctx.lineTo(hx, bottomY);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 11. Synchronized Crosshair
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleCandles.length) {
      const bar = visibleCandles[hoverIdx];
      const cx = xAt(hoverIdx);
      const cy = yPrice(bar.close);
      const bottomY = hasSubChart ? subTop + subHeight : volTop + volStripH;

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, bottomY);
      ctx.moveTo(padLeft, cy);
      ctx.lineTo(padLeft + plotW, cy);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    visibleCandles,
    candles.length,
    sliceOffset,
    chartData,
    canvasSize,
    hoverIdx,
    hasSubChart,
    timeframe,
    showSignals,
    markerOutcomes,
    highlightedFullIdx,
  ]);

  const activeVisIdx =
    hoverIdx !== null && visibleCandles[hoverIdx]
      ? hoverIdx
      : Math.max(0, visibleCandles.length - 1);
  const activeBar = visibleCandles[activeVisIdx];
  const fullIdx = sliceOffset + activeVisIdx;

  const handlePointerAtX = (clientX: number) => {
    if (!visibleCandles.length || !wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const relX = clientX - rect.left - 8;
    const plotW = Math.max(120, rect.width - 80);
    const idx = Math.floor((relX / plotW) * visibleCandles.length);
    if (idx >= 0 && idx < visibleCandles.length) setHoverIdx(idx);
    else setHoverIdx(null);
  };

  const wheelStateRef = useRef({
    candlesLen: candles.length,
    visibleCount,
    maxOffset,
    applyZoomDelta,
  });
  wheelStateRef.current = {
    candlesLen: candles.length,
    visibleCount,
    maxOffset,
    applyZoomDelta,
  };

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      const s = wheelStateRef.current;
      if (s.candlesLen < 10) return;
      if (e.cancelable) e.preventDefault();
      const rect = el.getBoundingClientRect();
      const plotW = Math.max(120, rect.width - 80);
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - 8) / plotW));
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15) {
        const barsPerPx = s.visibleCount / plotW;
        const panBars = Math.round(e.deltaX * barsPerPx);
        if (panBars !== 0) {
          setEndOffset((prev) => Math.max(0, Math.min(s.maxOffset, prev - panBars)));
        }
        return;
      }
      s.applyZoomDelta(e.deltaY > 0 ? 1.18 : 0.85, ratio);
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', onNativeWheel);
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || candles.length < 10) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startOffset: clampedEndOffset,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragRef.current.active && wrapperRef.current) {
      const dx = e.clientX - dragRef.current.startX;
      if (Math.abs(dx) > 3) dragRef.current.moved = true;
      const rect = wrapperRef.current.getBoundingClientRect();
      const plotW = Math.max(120, rect.width - 80);
      const barsDelta = Math.round((dx / plotW) * visibleCount);
      setEndOffset(Math.max(0, Math.min(maxOffset, dragRef.current.startOffset + barsDelta)));
      return;
    }
    handlePointerAtX(e.clientX);
  };

  const endMouseDrag = () => {
    dragRef.current.active = false;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        startDist: Math.max(10, Math.hypot(dx, dy)),
        startZoom: visibleCount,
      };
      dragRef.current.active = false;
    } else if (e.touches.length === 1) {
      dragRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startOffset: clampedEndOffset,
        moved: false,
      };
      pinchRef.current.active = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current.active) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.max(10, Math.hypot(dx, dy));
      const scale = pinchRef.current.startDist / dist;
      const nextZoom = Math.max(minZoom, Math.min(maxZoom, Math.round(pinchRef.current.startZoom * scale)));
      setZoomBars(nextZoom);
      return;
    }
    if (e.touches.length === 1 && dragRef.current.active && wrapperRef.current) {
      const dx = e.touches[0].clientX - dragRef.current.startX;
      if (Math.abs(dx) > 4) dragRef.current.moved = true;
      if (dragRef.current.moved) {
        const rect = wrapperRef.current.getBoundingClientRect();
        const plotW = Math.max(120, rect.width - 80);
        const barsDelta = Math.round((dx / plotW) * visibleCount);
        setEndOffset(Math.max(0, Math.min(maxOffset, dragRef.current.startOffset + barsDelta)));
      }
      handlePointerAtX(e.touches[0].clientX);
    }
  };

  const handleTouchEnd = () => {
    dragRef.current.active = false;
    pinchRef.current.active = false;
    setHoverIdx(null);
  };

  return (
    <div
      ref={wrapperRef}
      style={{ height: `${targetHeight}px`, touchAction: 'pan-y' }}
      className="relative w-full rounded-xl bg-[#0A0F1A] border border-white/[0.07] overflow-hidden select-none"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={endMouseDrag}
      onMouseLeave={() => {
        endMouseDrag();
        setHoverIdx(null);
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top OHLCV & Live Series Readout */}
      {activeBar && !loading && !errorMsg && (
        <div className="absolute top-1.5 left-2.5 right-20 z-10 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] font-mono tabular-nums pointer-events-none">
          <span className="text-slate-500">
            O <strong className="text-slate-200">{formatSignalPrice(activeBar.open)}</strong>
          </span>
          <span className="text-slate-500">
            H <strong className="text-emerald-400">{formatSignalPrice(activeBar.high)}</strong>
          </span>
          <span className="text-slate-500">
            L <strong className="text-rose-400">{formatSignalPrice(activeBar.low)}</strong>
          </span>
          <span className="text-slate-500">
            C{' '}
            <strong className={activeBar.close >= activeBar.open ? 'text-emerald-400' : 'text-rose-400'}>
              {formatSignalPrice(activeBar.close)}
            </strong>
          </span>
          {chartData.overlayLines.slice(0, 2).map((line) => {
            const v = line.values[fullIdx];
            return (
              <span key={line.label} style={{ color: line.color }}>
                {line.label}:{' '}
                <strong>{typeof v === 'number' && Number.isFinite(v) ? formatSignalPrice(v) : '--'}</strong>
              </span>
            );
          })}
          {hasSubChart &&
            chartData.subSeries.slice(0, 2).map((s) => {
              const v = s.values[fullIdx];
              return (
                <span key={s.label} style={{ color: s.color }}>
                  {s.label}:{' '}
                  <strong>{typeof v === 'number' && Number.isFinite(v) ? formatSubVal(v) : '--'}</strong>
                </span>
              );
            })}
        </div>
      )}

      {loading && visibleCandles.length < 5 ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 text-slate-400 text-xs font-mono">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
          <span>
            Streaming {symbol} ({timeframe.toUpperCase()}) live candles...
          </span>
        </div>
      ) : errorMsg ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-400 text-xs px-6 text-center">
          <span>{errorMsg}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
            >
              Retry Feed
            </button>
          )}
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block w-full h-full cursor-grab active:cursor-grabbing"
        />
      )}

      {/* Subtle Floating Zoom / Jump-to-Live Controls */}
      {!loading && !errorMsg && visibleCandles.length >= 10 && (
        <div
          className="absolute right-[78px] top-1.5 z-10 inline-flex items-center gap-1 bg-[#0D1320]/85 backdrop-blur-md border border-white/[0.1] rounded-lg px-1 py-0.5 text-[10px] font-mono text-slate-300"
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => applyZoomDelta(0.75)}
            className="w-5 h-5 flex items-center justify-center rounded hover:bg-white/[0.1] text-slate-200 cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => applyZoomDelta(1.33)}
            className="w-5 h-5 flex items-center justify-center rounded hover:bg-white/[0.1] text-slate-200 cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            −
          </button>
          {clampedEndOffset > 0 && (
            <button
              type="button"
              onClick={() => {
                setEndOffset(0);
                setHighlightedFullIdx(null);
              }}
              className="px-1.5 h-5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 font-bold cursor-pointer"
              title="Jump back to latest live candle"
            >
              Live
            </button>
          )}
        </div>
      )}
    </div>
  );
};
