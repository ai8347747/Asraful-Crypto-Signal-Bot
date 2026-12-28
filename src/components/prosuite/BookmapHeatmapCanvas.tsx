import React, { useEffect, useRef, useState } from 'react';
import { Sliders, Layers, Zap, ShieldAlert, Eye, GitCompareArrows, Gauge } from 'lucide-react';
import type { BookmapAnalysisResult, BookmapHeatmapFrame } from '../../utils/proOrderflowSuiteEngine';
import { roundPricePrecision } from '../../utils/tradeMetrics';

interface BookmapHeatmapCanvasProps {
  symbol: string;
  bookmap: BookmapAnalysisResult;
  historyFrames: BookmapHeatmapFrame[];
}

function heatColor(intensity: number, contrast: number, cutoff: number): string {
  const scaled = Math.min(1, Math.max(0, (intensity - cutoff) / Math.max(0.05, 1 - cutoff)));
  const v = Math.pow(scaled, Math.max(0.35, 1.4 - contrast * 0.9));
  if (v <= 0.04) return 'rgba(11, 16, 27, 0)';
  if (v < 0.35) {
    const t = v / 0.35;
    return `rgba(${Math.round(18 + t * 28)}, ${Math.round(35 + t * 90)}, ${Math.round(92 + t * 98)}, ${0.22 + v * 0.65})`;
  }
  if (v < 0.7) {
    const t = (v - 0.35) / 0.35;
    return `rgba(${Math.round(46 + t * 195)}, ${Math.round(125 + t * 88)}, ${Math.round(190 - t * 145)}, ${0.42 + v * 0.5})`;
  }
  const t = (v - 0.7) / 0.3;
  return `rgba(${Math.round(241 + t * 14)}, ${Math.round(213 + t * 38)}, ${Math.round(45 + t * 135)}, ${0.72 + v * 0.28})`;
}

function fmtUsd(v: number): string {
  if (!Number.isFinite(v)) return '$0';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(1)}K`;
  return `${v < 0 ? '-' : ''}$${abs.toFixed(0)}`;
}

export const BookmapHeatmapCanvas: React.FC<BookmapHeatmapCanvasProps> = ({
  symbol,
  bookmap,
  historyFrames,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [containerW, setContainerW] = useState(900);
  const [contrast, setContrast] = useState(0.75);
  const [cutoff, setCutoff] = useState(0.08);
  const [minDotUsd, setMinDotUsd] = useState(5000);
  const [minWallUsd, setMinWallUsd] = useState(0);
  const [showDots, setShowDots] = useState(true);
  const [showEvents, setShowEvents] = useState(true);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 100) setContainerW(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, containerW);
    const height = 450;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0b101b';
    ctx.fillRect(0, 0, width, height);

    const isNarrow = width < 580;
    const rightColW = isNarrow ? 112 : 156;
    const cvdH = 74;
    const timeAxisH = 18;
    const mainW = Math.max(190, width - rightColW - 8);
    const mainH = height - cvdH - timeAxisH - 18;

    const allPrices: number[] = [];
    for (const b of bookmap.heatmapBands) allPrices.push(b.price);
    for (const f of historyFrames) {
      if (f.midPrice > 0) allPrices.push(f.midPrice);
      for (const b of f.bands) allPrices.push(b.price);
    }
    const mid = bookmap.midPrice || 1;
    let pMin = allPrices.length > 0 ? Math.min(...allPrices) : mid * 0.995;
    let pMax = allPrices.length > 0 ? Math.max(...allPrices) : mid * 1.005;
    if (pMax - pMin < mid * 0.002) {
      pMin = mid * 0.997;
      pMax = mid * 1.003;
    }
    const pad = (pMax - pMin) * 0.08;
    pMin -= pad;
    pMax += pad;
    const priceToY = (p: number) => 10 + (1 - (p - pMin) / Math.max(pMax - pMin, 1e-9)) * (mainH - 16);

    // Price gridlines & labels
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#94a3b8';
    const ticks = 7;
    for (let i = 0; i <= ticks; i++) {
      const p = pMin + ((pMax - pMin) * i) / ticks;
      const y = priceToY(p);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(mainW, y);
      ctx.stroke();
      ctx.fillText(String(roundPricePrecision(p)), mainW + 6, y + 3.5);
    }

    const framesToRender: BookmapHeatmapFrame[] =
      historyFrames.length >= 2
        ? historyFrames.slice(-60)
        : [
            { time: Date.now() - 10_000, midPrice: bookmap.midPrice, bands: bookmap.heatmapBands, cvd: bookmap.cvdDeltaUsd * 0.3 },
            { time: Date.now() - 5_000, midPrice: bookmap.midPrice, bands: bookmap.heatmapBands, cvd: bookmap.cvdDeltaUsd * 0.65 },
            { time: Date.now(), midPrice: bookmap.midPrice, bands: bookmap.heatmapBands, cvd: bookmap.cvdDeltaUsd },
          ];

    const colW = mainW / framesToRender.length;
    const bandH = Math.max(4, Math.min(13, mainH / 46));

    // Thermal resting liquidity heatmap bands
    for (let fi = 0; fi < framesToRender.length; fi++) {
      const f = framesToRender[fi];
      const x = fi * colW;
      for (const b of f.bands) {
        if (b.usdValue < minWallUsd) continue;
        const y = priceToY(b.price) - bandH / 2;
        if (y < 0 || y > mainH) continue;
        ctx.fillStyle = heatColor(b.intensity, contrast, cutoff);
        ctx.fillRect(x, y, Math.ceil(colW + 0.5), bandH);
      }
    }

    // Midprice trajectory line
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    framesToRender.forEach((f, idx) => {
      const x = idx * colW + colW * 0.5;
      const y = priceToY(f.midPrice || mid);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Volume Dots
    if (showDots && bookmap.volumeDots.length > 0) {
      const dots = bookmap.volumeDots.filter((d) => d.usdValue >= minDotUsd);
      const tMin = dots.length > 0 ? Math.min(...dots.map((d) => d.time)) : Date.now() - 1000;
      const tMax = dots.length > 0 ? Math.max(...dots.map((d) => d.time)) : Date.now();
      const span = Math.max(tMax - tMin, 1);

      for (const dot of dots) {
        const x = 12 + ((dot.time - tMin) / span) * (mainW - 24);
        const y = priceToY(dot.price);
        if (y < 6 || y > mainH - 4) continue;
        ctx.beginPath();
        ctx.arc(x, y, dot.radius, 0, Math.PI * 2);
        ctx.fillStyle =
          dot.side === 'BUY'
            ? dot.isLarge
              ? 'rgba(16, 185, 129, 0.78)'
              : 'rgba(16, 185, 129, 0.44)'
            : dot.isLarge
            ? 'rgba(244, 63, 94, 0.78)'
            : 'rgba(244, 63, 94, 0.44)';
        ctx.fill();
        if (dot.isLarge) {
          ctx.strokeStyle = dot.side === 'BUY' ? '#6ee7b7' : '#fda4af';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
      }
    }

    // SI / Absorption / Sweep / Exhaustion badges
    if (showEvents) {
      const markers = [
        ...bookmap.icebergs.slice(0, 3).map((e) => ({ e, tag: 'ICE', color: '#fbbf24' })),
        ...bookmap.absorptions.slice(0, 3).map((e) => ({ e, tag: 'ABS', color: '#38bdf8' })),
        ...bookmap.sweeps.slice(0, 3).map((e) => ({ e, tag: 'SWP', color: '#c084fc' })),
        ...bookmap.exhaustions.slice(0, 2).map((e) => ({ e, tag: 'EXH', color: '#fb923c' })),
      ];
      markers.forEach((m, idx) => {
        const y = priceToY(m.e.price);
        if (y < 14 || y > mainH - 12) return;
        const x = Math.max(24, mainW - 36 - (idx % 4) * 52);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(x - 15, y - 7.5, 30, 15);
        ctx.strokeStyle = m.color;
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 15, y - 7.5, 30, 15);
        ctx.fillStyle = m.color;
        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(m.tag, x, y + 3);
        ctx.textAlign = 'left';
      });
    }

    // Right-side Current Orderbook Depth Imbalance Column
    const obX = mainW + (isNarrow ? 54 : 64);
    const obW = Math.max(24, rightColW - (isNarrow ? 58 : 70));
    const maxObUsd = Math.max(
      1,
      ...bookmap.topBids.map((b) => b.usdValue),
      ...bookmap.topAsks.map((a) => a.usdValue)
    );
    for (const b of bookmap.topBids.slice(0, 22)) {
      const y = priceToY(b.price);
      if (y < 4 || y > mainH - 4) continue;
      const bw = Math.max(2, (b.usdValue / maxObUsd) * obW);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.72)';
      ctx.fillRect(obX, y - 2.5, bw, 5);
    }
    for (const a of bookmap.topAsks.slice(0, 22)) {
      const y = priceToY(a.price);
      if (y < 4 || y > mainH - 4) continue;
      const aw = Math.max(2, (a.usdValue / maxObUsd) * obW);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.72)';
      ctx.fillRect(obX, y - 2.5, aw, 5);
    }

    // CVD Sub-Pane
    const cvdTop = mainH + 8;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, cvdTop);
    ctx.lineTo(width, cvdTop);
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`CVD (Live Tape): ${fmtUsd(bookmap.cvdDeltaUsd)}`, 8, cvdTop + 13);

    const cvds = framesToRender.map((f) => f.cvd);
    const cMin = Math.min(0, ...cvds);
    const cMax = Math.max(1, ...cvds);
    const cRange = Math.max(cMax - cMin, 1);
    const cToY = (v: number) => cvdTop + 18 + (1 - (v - cMin) / cRange) * (cvdH - 24);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(0, cToY(0));
    ctx.lineTo(mainW, cToY(0));
    ctx.stroke();

    ctx.strokeStyle = bookmap.cvdDeltaUsd >= 0 ? '#10b981' : '#f43f5e';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    framesToRender.forEach((f, idx) => {
      const x = idx * colW + colW * 0.5;
      const y = cToY(f.cvd);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Bottom Time Axis (UTC HH:MM:SS)
    const axisY = height - 5;
    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const timeTickCount = Math.min(5, framesToRender.length);
    for (let i = 0; i < timeTickCount; i++) {
      const fi = Math.min(framesToRender.length - 1, Math.round((i / Math.max(1, timeTickCount - 1)) * (framesToRender.length - 1)));
      const d = new Date(framesToRender[fi].time);
      const label = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
      const x = Math.min(mainW - 52, Math.max(4, fi * colW));
      ctx.fillText(label, x, axisY);
    }
  }, [bookmap, historyFrames, containerW, contrast, cutoff, minDotUsd, minWallUsd, showDots, showEvents]);

  const pulse = bookmap.marketPulse;
  const lt = bookmap.liquidityTracker;
  const allEvents = [...bookmap.icebergs, ...bookmap.absorptions, ...bookmap.sweeps, ...bookmap.exhaustions]
    .sort((a, b) => b.time - a.time)
    .slice(0, 12);

  return (
    <div className="space-y-4">
      {/* Market Pulse + Liquidity Tracker Pro KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Liquidity Tracker Pro</div>
          <div className={`text-lg font-semibold tabular-nums mt-0.5 ${lt.pressurePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {lt.pressurePct >= 0 ? '+' : ''}{lt.pressurePct}%
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">Bid/Ask Ratio {lt.imbalanceRatio}x</div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Tape CVD Delta</div>
          <div className={`text-lg font-semibold tabular-nums mt-0.5 ${bookmap.cvdDeltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {fmtUsd(bookmap.cvdDeltaUsd)}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">Spread {bookmap.spreadPct.toFixed(4)}%</div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Market Pulse Velocity</div>
          <div className={`text-lg font-semibold tabular-nums mt-0.5 ${pulse.priceVelocityPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {pulse.priceVelocityPct >= 0 ? '+' : ''}{pulse.priceVelocityPct}%
          </div>
          <div className="text-[11px] text-slate-400 truncate">{pulse.statusLabel}</div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Volume Acceleration</div>
          <div className="text-lg font-semibold text-sky-300 tabular-nums mt-0.5">{pulse.volumeAcceleration}x</div>
          <div className="text-[11px] text-slate-400 tabular-nums">Sweep Rate {pulse.sweepIntensity}/100</div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3 col-span-2 md:col-span-1">
          <div className="text-[11px] text-slate-400">Dominant Resting Walls</div>
          <div className="text-[11px] text-emerald-400 tabular-nums mt-1 truncate">
            Bid: {lt.largestBidWall ? `${roundPricePrecision(lt.largestBidWall.price)} (${fmtUsd(lt.largestBidWall.usdValue)})` : '—'}
          </div>
          <div className="text-[11px] text-rose-400 tabular-nums mt-0.5 truncate">
            Ask: {lt.largestAskWall ? `${roundPricePrecision(lt.largestAskWall.price)} (${fmtUsd(lt.largestAskWall.usdValue)})` : '—'}
          </div>
        </div>
      </div>

      {/* Bookmap Strength Levels + Cross-Instrument BTC Correlation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[#111622] border border-slate-800 rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <Gauge className="w-4 h-4 text-sky-400" />
            <span>Bookmap Strength Level (Multi-Layer Depth Imbalance)</span>
          </div>
          <div className="space-y-2">
            {bookmap.strengthLevels.map((lvl) => (
              <div key={lvl.layer} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300 font-medium">{lvl.layer}</span>
                  <span className="tabular-nums text-slate-400">
                    Bid <strong className="text-emerald-400">{fmtUsd(lvl.bidUsd)}</strong> vs Ask{' '}
                    <strong className="text-rose-400">{fmtUsd(lvl.askUsd)}</strong> ·{' '}
                    <strong className={lvl.bias === 'BULLISH' ? 'text-emerald-300' : lvl.bias === 'BEARISH' ? 'text-rose-300' : 'text-slate-300'}>
                      {lvl.bidSharePct}% Bid ({lvl.bias})
                    </strong>
                  </span>
                </div>
                <div className="h-2 bg-rose-500/45 rounded overflow-hidden">
                  <div className="h-full bg-emerald-400 transition-all duration-300" style={{ width: `${lvl.bidSharePct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#111622] border border-slate-800 rounded-lg p-3.5 flex flex-col justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <GitCompareArrows className="w-4 h-4 text-amber-400" />
            <span>Cross-Instrument Correlation vs BTCUSDT</span>
          </div>
          {bookmap.crossInstrument ? (
            <div className="mt-2 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Alignment</span>
                <span
                  className={`font-semibold ${
                    bookmap.crossInstrument.alignment === 'ALIGNED_BULL'
                      ? 'text-emerald-400'
                      : bookmap.crossInstrument.alignment === 'ALIGNED_BEAR'
                      ? 'text-rose-400'
                      : 'text-sky-300'
                  }`}
                >
                  {bookmap.crossInstrument.alignment.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">BTC Mark / Book Skew</span>
                <span className="tabular-nums text-slate-200">
                  ${roundPricePrecision(bookmap.crossInstrument.btcMarkPrice)} ·{' '}
                  <strong className={bookmap.crossInstrument.btcBookPressurePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {bookmap.crossInstrument.btcBookPressurePct >= 0 ? '+' : ''}
                    {bookmap.crossInstrument.btcBookPressurePct}%
                  </strong>
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">BTC Tape CVD</span>
                <span className={`tabular-nums ${bookmap.crossInstrument.btcCvdDeltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {fmtUsd(bookmap.crossInstrument.btcCvdDeltaUsd)}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 pt-1">{bookmap.crossInstrument.summary}</p>
            </div>
          ) : (
            <div className="text-xs text-slate-400 mt-3">Waiting for live BTC benchmark tick...</div>
          )}
        </div>
      </div>

      {/* Heatmap Canvas */}
      <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
            <Layers className="w-4 h-4 text-sky-400" />
            <span>{symbol} Real-Time Bookmap Liquidity Heatmap & Volume Dots</span>
            <span className="text-[11px] text-slate-400 tabular-nums">({historyFrames.length} live cols)</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <Sliders className="w-3.5 h-3.5 text-slate-400" />
              <span>Contrast</span>
              <input type="range" min={0.2} max={1} step={0.05} value={contrast} onChange={(e) => setContrast(parseFloat(e.target.value))} className="w-16 accent-sky-400" />
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <span>Cutoff</span>
              <input type="range" min={0} max={0.6} step={0.05} value={cutoff} onChange={(e) => setCutoff(parseFloat(e.target.value))} className="w-16 accent-sky-400" />
            </label>
            <label className="flex items-center gap-1.5">
              <span>Min Dot</span>
              <select value={minDotUsd} onChange={(e) => setMinDotUsd(Number(e.target.value))} className="bg-[#0b101b] border border-slate-700 rounded px-1.5 py-0.5 text-slate-200 tabular-nums">
                <option value={0}>All</option>
                <option value={5000}>$5K</option>
                <option value={20000}>$20K</option>
                <option value={50000}>$50K</option>
                <option value={100000}>$100K</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>Min Wall</span>
              <select value={minWallUsd} onChange={(e) => setMinWallUsd(Number(e.target.value))} className="bg-[#0b101b] border border-slate-700 rounded px-1.5 py-0.5 text-slate-200 tabular-nums">
                <option value={0}>All</option>
                <option value={25000}>$25K</option>
                <option value={100000}>$100K</option>
                <option value={500000}>$500K</option>
              </select>
            </label>
            <button onClick={() => setShowDots((v) => !v)} className={`px-2 py-0.5 rounded border cursor-pointer ${showDots ? 'border-emerald-500/60 text-emerald-300 bg-emerald-500/10' : 'border-slate-700 text-slate-400'}`}>
              Dots
            </button>
            <button onClick={() => setShowEvents((v) => !v)} className={`px-2 py-0.5 rounded border cursor-pointer ${showEvents ? 'border-amber-500/60 text-amber-300 bg-amber-500/10' : 'border-slate-700 text-slate-400'}`}>
              SI / ABS / EXH
            </button>
          </div>
        </div>
        <canvas ref={canvasRef} className="w-full block h-[450px]" />
        <div className="px-4 py-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-amber-300">ICE: Hidden Iceberg Reload</span>
            <span className="text-sky-300">ABS: Wall Absorption</span>
            <span className="text-purple-300">SWP: Stop-Run Sweep</span>
            <span className="text-orange-300">EXH: Push Exhaustion</span>
          </div>
          <span>Real-time 2.5s SSE stream · UTC time axis</span>
        </div>
      </div>

      {/* SI Events & DeltaRiver VoLO Historical Limit Wall Tracker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>Bookmap SI, Absorption & Exhaustion Events</span>
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums">
              ICE {bookmap.icebergs.length} · ABS {bookmap.absorptions.length} · SWP {bookmap.sweeps.length} · EXH {bookmap.exhaustions.length}
            </span>
          </div>
          {allEvents.length === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-400 flex items-center gap-2">
              <Eye className="w-4 h-4" />
              <span>No threshold events on this tick yet. Lower GOSHA trade/depth thresholds or watch live tape sweeps.</span>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800/80">
                    <th className="px-3 py-2 font-medium">Event</th>
                    <th className="px-3 py-2 font-medium">Side</th>
                    <th className="px-3 py-2 font-medium text-right">Price</th>
                    <th className="px-3 py-2 font-medium text-right">Notional</th>
                    <th className="px-3 py-2 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {allEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-800/30">
                      <td className="px-3 py-1.5 font-medium text-slate-200 whitespace-nowrap">
                        <Zap className="w-3 h-3 text-amber-400 inline mr-1" />
                        {ev.type}
                      </td>
                      <td className={`px-3 py-1.5 font-medium ${ev.side === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {ev.side}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{roundPricePrecision(ev.price)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{fmtUsd(ev.magnitudeUsd)}</td>
                      <td className="px-3 py-1.5 text-slate-400">{ev.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <span className="text-sm font-medium text-slate-100">VoLO Live Wall Memory (Added / Pulled / Absorbed)</span>
            <span className="text-[11px] text-slate-400 tabular-nums">{bookmap.voloEvents.length}</span>
          </div>
          {bookmap.voloEvents.length === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-400">Accumulating live resting L2 wall diffs across ticks...</div>
          ) : (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800/80">
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Side</th>
                    <th className="px-3 py-2 font-medium text-right">Price</th>
                    <th className="px-3 py-2 font-medium text-right">Size</th>
                    <th className="px-3 py-2 font-medium text-right">Age</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {bookmap.voloEvents.slice(0, 14).map((w) => (
                    <tr key={w.id}>
                      <td
                        className={`px-3 py-1.5 font-semibold ${
                          w.action === 'ADDED'
                            ? 'text-emerald-400'
                            : w.action === 'ABSORBED'
                            ? 'text-amber-300'
                            : w.action === 'PULLED'
                            ? 'text-rose-400'
                            : 'text-sky-300'
                        }`}
                      >
                        {w.action}
                      </td>
                      <td className="px-3 py-1.5 text-slate-300">{w.side}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{w.price}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{fmtUsd(w.usdValue)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-400">{w.durationSec}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
