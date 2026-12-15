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
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hasSubChart = chartData.mode === 'subchart' && chartData.subSeries.length > 0;
  const targetHeight = hasSubChart ? 420 : 340;
  const [canvasSize, setCanvasSize] = useState({ width: 720, height: targetHeight });

  const visibleCount = Math.min(90, candles.length);
  const sliceOffset = Math.max(0, candles.length - visibleCount);

  const visibleCandles = useMemo(
    () => candles.slice(sliceOffset),
    [candles, sliceOffset]
  );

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

    // 7. Historical "▲ BUY ($...)" & "▼ SELL ($...)" Markers
    const visibleMarkers = chartData.markers.filter((m) => {
      const vi = m.index - sliceOffset;
      return vi >= 0 && vi < visibleCandles.length;
    });

    // Pick latest BUY and latest SELL markers to get full TradingView pill callouts; earlier ones get clean arrows
    let latestBuy: IndicatorTriggerMarker | null = null;
    let latestSell: IndicatorTriggerMarker | null = null;
    for (const m of visibleMarkers) {
      if (m.direction === 'LONG') latestBuy = m;
      else latestSell = m;
    }

    for (const m of visibleMarkers) {
      const visIdx = m.index - sliceOffset;
      const bar = visibleCandles[visIdx];
      const cx = xAt(visIdx);
      const isLong = m.direction === 'LONG';
      const isFeatured = m === latestBuy || m === latestSell;

      if (!isFeatured) {
        const anchorY = isLong
          ? Math.min(padTop + mainH - 6, yPrice(bar.low) + 9)
          : Math.max(padTop + 8, yPrice(bar.high) - 9);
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
        continue;
      }

      // Featured TradingView-style Callout Pill: "▲ BUY ($45,210)" or "▼ SELL ($46,120)"
      const pillText = `${isLong ? '▲ BUY' : '▼ SELL'} ($${formatSignalPrice(m.price)})`;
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
      ctx.fillStyle = isLong ? 'rgba(6, 46, 36, 0.92)' : 'rgba(58, 12, 24, 0.92)';
      ctx.fill();
      ctx.strokeStyle = isLong ? 'rgba(16, 185, 129, 0.75)' : 'rgba(244, 63, 94, 0.75)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isLong ? '#6ee7b7' : '#fda4af';
      ctx.textAlign = 'center';
      ctx.fillText(pillText, clampedX + pillW / 2, pillY + 12.5);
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

    // 10. Time Axis
    ctx.fillStyle = '#64748b';
    ctx.font = '9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const ticks = 5;
    for (let t = 0; t < ticks; t++) {
      const idx = Math.min(
        visibleCandles.length - 1,
        Math.floor((t / Math.max(1, ticks - 1)) * (visibleCandles.length - 1))
      );
      const d = new Date(visibleCandles[idx].time);
      const label =
        timeframe === '4h' || timeframe === '1d'
          ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      ctx.fillText(label, xAt(idx), height - 6);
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
  }, [visibleCandles, candles.length, sliceOffset, chartData, canvasSize, hoverIdx, hasSubChart, timeframe]);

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

  return (
    <div
      ref={wrapperRef}
      style={{ height: `${targetHeight}px` }}
      className="relative w-full rounded-xl bg-[#0A0F1A] border border-white/[0.07] overflow-hidden select-none"
      onMouseMove={(e) => handlePointerAtX(e.clientX)}
      onMouseLeave={() => setHoverIdx(null)}
      onTouchMove={(e) => {
        if (e.touches[0]) handlePointerAtX(e.touches[0].clientX);
      }}
      onTouchEnd={() => setHoverIdx(null)}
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
          className="absolute inset-0 block w-full h-full cursor-crosshair"
        />
      )}
    </div>
  );
};
