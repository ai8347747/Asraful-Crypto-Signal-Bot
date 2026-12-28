import React, { useMemo, useState } from 'react';
import { Flame, Scale, Waves, Search, BookOpen, Activity, BarChart3, Zap } from 'lucide-react';
import {
  COINGLASS_LEGEND_ITEMS,
  type CoinGlassAnalysisResult,
  type ProSuiteServerPayload,
} from '../../utils/proOrderflowSuiteEngine';
import { roundPricePrecision } from '../../utils/tradeMetrics';

interface CoinGlassProPanelProps {
  payload: ProSuiteServerPayload;
  coinglass: CoinGlassAnalysisResult;
}

function fmtUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(1)}K`;
  return `${v < 0 ? '-' : ''}$${abs.toFixed(0)}`;
}

export const CoinGlassProPanel: React.FC<CoinGlassProPanelProps> = ({ payload, coinglass }) => {
  const [legendSearch, setLegendSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | 5 | 10 | 25 | 50 | 100>('ALL');
  const [liqView, setLiqView] = useState<'heatmap' | 'map'>('heatmap');

  const filteredBands = useMemo(() => {
    const list =
      tierFilter === 'ALL'
        ? coinglass.liquidationBands
        : coinglass.liquidationBands.filter((b) => b.leverageTier === tierFilter);
    return [...list].sort((a, b) => b.price - a.price).slice(0, 26);
  }, [coinglass.liquidationBands, tierFilter]);

  const filteredLegend = useMemo(() => {
    const q = legendSearch.trim().toLowerCase();
    if (!q) return COINGLASS_LEGEND_ITEMS;
    return COINGLASS_LEGEND_ITEMS.filter(
      (item) =>
        item.term.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q)
    );
  }, [legendSearch]);

  // Supercharts Multi-Pane SVGs (Price + Volume Delta + CVD + OI)
  const superCharts = useMemo(() => {
    const candles = (payload.futuresCandles || []).slice(-40);
    if (candles.length < 2) return null;
    const w = 880;
    const pH = 95;
    const dH = 54;
    const minP = Math.min(...candles.map((c) => c.low));
    const maxP = Math.max(...candles.map((c) => c.high));
    const pRange = Math.max(maxP - minP, 1e-9);
    const pricePath = candles
      .map((c, i) => {
        const x = (i / (candles.length - 1)) * w;
        const y = 6 + (1 - (c.close - minP) / pRange) * (pH - 12);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const deltas = candles.map((c) => {
      if (Number.isFinite(c.takerBuyVolume) && c.takerBuyVolume >= 0 && c.volume > 0) {
        const buy = Math.min(c.volume, c.takerBuyVolume);
        return (buy - (c.volume - buy)) * c.close;
      }
      const r = Math.max(c.high - c.low, 1e-9);
      return c.volume * c.close * (((c.close - c.low) / r) * 2 - 1);
    });
    const maxAbsD = Math.max(1, ...deltas.map((d) => Math.abs(d)));
    const barW = Math.max(3, w / candles.length - 2);
    return { pricePath, deltas, maxAbsD, barW, w, pH, dH, minP, maxP };
  }, [payload.futuresCandles]);

  const oiChart = useMemo(() => {
    const pts = payload.oiHistory || [];
    if (pts.length < 2) return null;
    const min = Math.min(...pts.map((p) => p.oiUsd));
    const max = Math.max(...pts.map((p) => p.oiUsd));
    const range = Math.max(max - min, 1);
    const w = 440;
    const h = 110;
    const path = pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = 8 + (1 - (p.oiUsd - min) / range) * (h - 16);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { path, min, max, w, h };
  }, [payload.oiHistory]);

  const cvdChart = useMemo(() => {
    const pts = coinglass.cvdSeries || [];
    if (pts.length < 2) return null;
    const vals = pts.flatMap((p) => [p.futuresCvd, p.spotCvd]);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = Math.max(max - min, 1);
    const w = 440;
    const h = 120;
    const mk = (key: 'futuresCvd' | 'spotCvd') =>
      pts
        .map((p, i) => {
          const x = (i / (pts.length - 1)) * w;
          const y = 8 + (1 - (p[key] - min) / range) * (h - 16);
          return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    return { futuresPath: mk('futuresCvd'), spotPath: mk('spotCvd'), w, h };
  }, [coinglass.cvdSeries]);

  const maxMapVal = useMemo(() => {
    return Math.max(
      1,
      ...coinglass.liquidationMapBuckets.map((b) => Math.max(b.longLiqUsd, b.shortLiqUsd))
    );
  }, [coinglass.liquidationMapBuckets]);

  const fm = coinglass.fundingMatrix;
  const ls = coinglass.lsDivergence;
  const liveLiqs = payload.liveLiquidations || [];

  return (
    <div className="space-y-4">
      {/* Top Derivatives KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Aggregated Open Interest</div>
          <div className="text-lg font-semibold text-slate-100 tabular-nums mt-0.5">
            {fmtUsd(coinglass.aggregatedOiUsd || coinglass.oiLatestUsd)}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            1h {coinglass.oiChange1hPct !== null ? `${coinglass.oiChange1hPct >= 0 ? '+' : ''}${coinglass.oiChange1hPct}%` : '—'} · 6h{' '}
            {coinglass.oiChange6hPct !== null ? `${coinglass.oiChange6hPct >= 0 ? '+' : ''}${coinglass.oiChange6hPct}%` : '—'}
          </div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">OI-Weighted Funding</div>
          <div className={`text-lg font-semibold tabular-nums mt-0.5 ${(fm.oiWeightedFundingPct ?? 0) <= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
            {fm.oiWeightedFundingPct !== null ? `${fm.oiWeightedFundingPct >= 0 ? '+' : ''}${fm.oiWeightedFundingPct.toFixed(4)}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            APR {fm.annualizedAprPct !== null ? `${fm.annualizedAprPct.toFixed(1)}%` : '—'} · Arb {fm.arbSpreadPct.toFixed(4)}%
          </div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Whale vs Retail L/S</div>
          <div className={`text-lg font-semibold tabular-nums mt-0.5 ${ls.whaleMinusRetailPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {ls.whaleMinusRetailPct >= 0 ? '+' : ''}{ls.whaleMinusRetailPct}%
          </div>
          <div className="text-[11px] text-slate-400 truncate">{ls.label}</div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Taker Buy/Sell & Basis</div>
          <div className="text-lg font-semibold text-sky-300 tabular-nums mt-0.5">
            {coinglass.takerBuySellRatio !== null ? `${coinglass.takerBuySellRatio.toFixed(3)}x` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            Basis {coinglass.basisPct !== null ? `${coinglass.basisPct >= 0 ? '+' : ''}${coinglass.basisPct.toFixed(4)}%` : '—'}
          </div>
        </div>
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-3 col-span-2 md:col-span-1">
          <div className="text-[11px] text-slate-400">Liq Max Pain Magnets</div>
          <div className="text-[11px] text-rose-400 tabular-nums mt-1">
            Short Liq: {coinglass.maxPainShortPrice ? roundPricePrecision(coinglass.maxPainShortPrice) : '—'}
          </div>
          <div className="text-[11px] text-emerald-400 tabular-nums mt-0.5">
            Long Liq: {coinglass.maxPainLongPrice ? roundPricePrecision(coinglass.maxPainLongPrice) : '—'}
          </div>
        </div>
      </div>

      {/* Supercharts Multi-Pane (Price + Volume Delta Bars) */}
      {superCharts && (
        <div className="bg-[#111622] border border-slate-800 rounded-lg p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <BarChart3 className="w-4 h-4 text-sky-400" />
              <span>CoinGlass Supercharts Multi-Pane — {payload.symbol} ({payload.interval})</span>
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Range {roundPricePrecision(superCharts.minP)} – {roundPricePrecision(superCharts.maxP)}
            </span>
          </div>
          <svg viewBox={`0 0 ${superCharts.w} ${superCharts.pH + superCharts.dH + 10}`} className="w-full h-40">
            <path d={superCharts.pricePath} fill="none" stroke="#f8fafc" strokeWidth={1.8} />
            <line x1={0} y1={superCharts.pH + 4} x2={superCharts.w} y2={superCharts.pH + 4} stroke="rgba(148,163,184,0.2)" />
            <line
              x1={0}
              y1={superCharts.pH + 6 + superCharts.dH / 2}
              x2={superCharts.w}
              y2={superCharts.pH + 6 + superCharts.dH / 2}
              stroke="rgba(148,163,184,0.16)"
            />
            {superCharts.deltas.map((d, i) => {
              const h = Math.max(2, (Math.abs(d) / superCharts.maxAbsD) * (superCharts.dH / 2 - 2));
              const x = (i / (superCharts.deltas.length - 1 || 1)) * (superCharts.w - superCharts.barW);
              const midY = superCharts.pH + 6 + superCharts.dH / 2;
              return (
                <rect
                  key={i}
                  x={x}
                  y={d >= 0 ? midY - h : midY}
                  width={superCharts.barW}
                  height={h}
                  fill={d >= 0 ? '#10b981' : '#f43f5e'}
                  opacity={0.85}
                />
              );
            })}
          </svg>
        </div>
      )}

      {/* Liquidation Heatmap / Map Toggle + Multi-Exchange Funding & Aggregated OI Share */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <Flame className="w-4 h-4 text-amber-400" />
              <span>{liqView === 'heatmap' ? 'Liquidation Heatmap (5x–100x)' : 'Liquidation Map (Aggregated Bars)'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                onClick={() => setLiqView('heatmap')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${liqView === 'heatmap' ? 'border-amber-400 bg-amber-500/15 text-amber-200' : 'border-slate-700 text-slate-400'}`}
              >
                Heatmap
              </button>
              <button
                onClick={() => setLiqView('map')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${liqView === 'map' ? 'border-sky-400 bg-sky-500/15 text-sky-200' : 'border-slate-700 text-slate-400'}`}
              >
                Liq Map
              </button>
              {liqView === 'heatmap' &&
                (['ALL', 5, 10, 25, 50, 100] as const).map((tier) => (
                  <button
                    key={String(tier)}
                    onClick={() => setTierFilter(tier)}
                    className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                      tierFilter === tier
                        ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tier === 'ALL' ? 'All' : `${tier}x`}
                  </button>
                ))}
            </div>
          </div>

          {liqView === 'heatmap' ? (
            <div className="p-3 space-y-1 max-h-[340px] overflow-y-auto">
              {filteredBands.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">No liquidation bands within range for this tier.</div>
              ) : (
                filteredBands.map((b, idx) => {
                  const isShort = b.side === 'SHORT_LIQ';
                  const isMaxPain = b.price === coinglass.maxPainShortPrice || b.price === coinglass.maxPainLongPrice;
                  return (
                    <div key={`${b.side}_${b.price}_${idx}`} className="flex items-center gap-2 text-[11px]">
                      <span className="w-20 tabular-nums text-slate-200 text-right">{roundPricePrecision(b.price)}</span>
                      <span className={`w-10 text-center tabular-nums ${isShort ? 'text-amber-300' : 'text-sky-300'}`}>{b.leverageTier}x</span>
                      <div className="flex-1 h-4 bg-[#0b101b] rounded overflow-hidden relative">
                        <div
                          className={`h-full ${isShort ? 'bg-gradient-to-r from-amber-500/50 to-yellow-300/90' : 'bg-gradient-to-r from-sky-600/50 to-cyan-300/90'}`}
                          style={{ width: `${Math.max(4, Math.round(b.intensity * 100))}%` }}
                        />
                        {isMaxPain && (
                          <span className="absolute right-1.5 top-0 text-[9px] font-semibold text-white leading-4">MAX PAIN</span>
                        )}
                      </div>
                      <span className="w-16 text-right tabular-nums text-slate-300">{fmtUsd(b.estimatedUsd)}</span>
                      <span className={`w-12 text-right tabular-nums ${b.distPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {b.distPct >= 0 ? '+' : ''}{b.distPct}%
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="p-4">
              <div className="flex items-end gap-1 h-[280px] overflow-x-auto pb-6">
                {coinglass.liquidationMapBuckets.map((b) => {
                  const longH = Math.round((b.longLiqUsd / maxMapVal) * 230);
                  const shortH = Math.round((b.shortLiqUsd / maxMapVal) * 230);
                  return (
                    <div key={b.price} className="flex flex-col items-center flex-1 min-w-[18px] group relative">
                      <div className="flex items-end gap-0.5 h-[230px]">
                        {b.longLiqUsd > 0 && (
                          <div className="w-2.5 bg-sky-400/85 rounded-t" style={{ height: `${Math.max(4, longH)}px` }} title={`Long Liq ${b.price}: ${fmtUsd(b.longLiqUsd)}`} />
                        )}
                        {b.shortLiqUsd > 0 && (
                          <div className="w-2.5 bg-amber-400/85 rounded-t" style={{ height: `${Math.max(4, shortH)}px` }} title={`Short Liq ${b.price}: ${fmtUsd(b.shortLiqUsd)}`} />
                        )}
                      </div>
                      <span className="text-[9px] text-slate-500 tabular-nums -rotate-45 origin-top-left mt-1 whitespace-nowrap">
                        {b.distPct >= 0 ? '+' : ''}{b.distPct}%
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-center gap-6 text-[11px] text-slate-400">
                <span className="text-sky-300">■ Long Liquidations (Below Mark)</span>
                <span className="text-amber-300">■ Short Liquidations (Above Mark)</span>
              </div>
            </div>
          )}

          <div className="px-4 py-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
            <span>Est. Short Liqs: <strong className="text-amber-300 tabular-nums">{fmtUsd(coinglass.totalEstimatedShortLiqUsd)}</strong></span>
            <span>Est. Long Liqs: <strong className="text-sky-300 tabular-nums">{fmtUsd(coinglass.totalEstimatedLongLiqUsd)}</strong></span>
          </div>
        </div>

        {/* Multi-Exchange Funding Matrix + Aggregated OI Share */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                <Scale className="w-4 h-4 text-sky-400" />
                <span>Multi-Exchange Funding Rate Matrix</span>
              </div>
              <span className="text-[11px] text-slate-400">Bias: {fm.squeezeBias}</span>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-800/80">
                  <th className="px-4 py-2 font-medium">Exchange</th>
                  <th className="px-4 py-2 font-medium text-right">8h Rate</th>
                  <th className="px-4 py-2 font-medium text-right">APR</th>
                  <th className="px-4 py-2 font-medium text-right">OI USD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {fm.exchanges.map((ex) => (
                  <tr key={ex.exchange}>
                    <td className="px-4 py-2 text-slate-200 font-medium">{ex.exchange}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${ex.ratePct <= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {ex.ratePct >= 0 ? '+' : ''}{ex.ratePct.toFixed(4)}%
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{ex.aprPct.toFixed(1)}%</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{fmtUsd(ex.oiUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-[#111622] border border-slate-800 rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-100">
              <span>Cross-Exchange OI Share</span>
              <span className="tabular-nums text-sky-300">{fmtUsd(coinglass.aggregatedOiUsd)}</span>
            </div>
            {coinglass.exchangeOiShare.map((row) => (
              <div key={row.exchange} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{row.exchange}</span>
                  <span className="tabular-nums text-slate-300">
                    {fmtUsd(row.oiUsd)} ({row.sharePct}%)
                  </span>
                </div>
                <div className="h-2 bg-slate-800 rounded overflow-hidden">
                  <div className="h-full bg-sky-400" style={{ width: `${row.sharePct}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="bg-[#111622] border border-slate-800 rounded-lg p-3.5 space-y-2">
            <div className="text-xs font-medium text-slate-100">Long / Short Positioning Breakdown</div>
            {[
              { label: 'Top Positions (Whales)', pct: ls.topPositionLongPct },
              { label: 'Top Accounts', pct: ls.topAccountLongPct },
              { label: 'Global Retail', pct: ls.globalRetailLongPct },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-400">{row.label}</span>
                  <span className="tabular-nums text-slate-200">
                    {row.pct !== null ? `${row.pct.toFixed(1)}% L / ${(100 - row.pct).toFixed(1)}% S` : '—'}
                  </span>
                </div>
                <div className="h-1.5 bg-rose-500/40 rounded overflow-hidden">
                  <div className="h-full bg-emerald-400" style={{ width: `${row.pct ?? 50}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Real-Time Forced Liquidations WS Tape + Spot vs Futures CVD + OI History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <Zap className="w-4 h-4 text-rose-400" />
              <span>Real Live Liquidations (Binance WS)</span>
            </div>
            <span className={`text-[11px] font-medium ${payload.streamHealth?.forceOrderConnected ? 'text-emerald-400' : 'text-amber-300'}`}>
              {payload.streamHealth?.forceOrderConnected ? 'WS LIVE' : 'CONNECTING'}
            </span>
          </div>
          {liveLiqs.length === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-400">Listening to !forceOrder@arr live stream for forced liquidations...</div>
          ) : (
            <div className="overflow-x-auto max-h-56">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800/80">
                    <th className="px-3 py-1.5 font-medium">Pair</th>
                    <th className="px-3 py-1.5 font-medium">Type</th>
                    <th className="px-3 py-1.5 font-medium text-right">Price</th>
                    <th className="px-3 py-1.5 font-medium text-right">USD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {liveLiqs.slice(0, 14).map((l) => (
                    <tr key={l.id}>
                      <td className="px-3 py-1.5 text-slate-200 font-medium">{l.symbol}</td>
                      <td className={`px-3 py-1.5 font-medium ${l.side === 'LONG_LIQ' ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {l.side === 'LONG_LIQ' ? 'LONG LIQ' : 'SHORT LIQ'}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{roundPricePrecision(l.price)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-amber-300 font-medium">{fmtUsd(l.usdValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-[#111622] border border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <Waves className="w-4 h-4 text-emerald-400" />
              <span>Spot vs Futures CVD</span>
            </div>
            <span className="text-[11px] font-medium text-sky-300">{coinglass.cvdLeader.replace(/_/g, ' ')}</span>
          </div>
          {cvdChart ? (
            <svg viewBox={`0 0 ${cvdChart.w} ${cvdChart.h}`} className="w-full h-32">
              <path d={cvdChart.futuresPath} fill="none" stroke="#38bdf8" strokeWidth={2} />
              <path d={cvdChart.spotPath} fill="none" stroke="#10b981" strokeWidth={2} />
            </svg>
          ) : (
            <div className="h-32 flex items-center justify-center text-xs text-slate-400">Insufficient candles</div>
          )}
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
            <span className="text-emerald-400 tabular-nums">Spot: {fmtUsd(coinglass.spotCvdNet)}</span>
            <span className="text-sky-400 tabular-nums">Futures: {fmtUsd(coinglass.futuresCvdNet)}</span>
          </div>
        </div>

        <div className="lg:col-span-3 bg-[#111622] border border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
              <Activity className="w-4 h-4 text-amber-400" />
              <span>OI History</span>
            </div>
          </div>
          {oiChart ? (
            <svg viewBox={`0 0 ${oiChart.w} ${oiChart.h}`} className="w-full h-32">
              <path d={oiChart.path} fill="none" stroke="#fbbf24" strokeWidth={2} />
            </svg>
          ) : (
            <div className="h-32 flex items-center justify-center text-xs text-slate-400">Unavailable</div>
          )}
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {oiChart ? `${fmtUsd(oiChart.min)} → ${fmtUsd(oiChart.max)}` : '—'}
          </div>
        </div>
      </div>

      {/* Hyperliquid On-Chain Perp DEX Whale Wallet Tape + Deribit Options */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-100">Hyperliquid On-Chain Fills & Whale Wallets</span>
            {payload.hyperliquid && (
              <span className="text-[11px] text-slate-400 tabular-nums">
                OI {fmtUsd(payload.hyperliquid.oiUsd)} · 24h Vol {fmtUsd(payload.hyperliquid.dayVolUsd)} · Funding{' '}
                {payload.hyperliquid.fundingPct >= 0 ? '+' : ''}{payload.hyperliquid.fundingPct.toFixed(4)}%
              </span>
            )}
          </div>
          {payload.hyperliquidWhaleTrades.length === 0 ? (
            <div className="px-4 py-5 text-xs text-slate-400">Accumulating live Hyperliquid fills on this coin...</div>
          ) : (
            <div className="overflow-x-auto max-h-60">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800/80">
                    <th className="px-3 py-2 font-medium">Side</th>
                    <th className="px-3 py-2 font-medium">Wallet</th>
                    <th className="px-3 py-2 font-medium text-right">Price</th>
                    <th className="px-3 py-2 font-medium text-right">Notional</th>
                    <th className="px-3 py-2 font-medium text-right">Tier</th>
                    <th className="px-3 py-2 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {payload.hyperliquidWhaleTrades.slice(0, 16).map((wt) => (
                    <tr key={wt.id}>
                      <td className={`px-3 py-1.5 font-medium ${wt.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>{wt.side}</td>
                      <td className="px-3 py-1.5 font-mono text-[11px] text-slate-400">{wt.walletAddress || '—'}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{roundPricePrecision(wt.price)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-amber-300 font-medium">{fmtUsd(wt.usdValue)}</td>
                      <td className={`px-3 py-1.5 text-right font-semibold ${wt.isWhale ? 'text-amber-300' : 'text-slate-500'}`}>
                        {wt.isWhale ? 'WHALE' : 'FLOW'}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-400">{new Date(wt.time).toLocaleTimeString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-[#111622] border border-slate-800 rounded-lg p-4">
          <div className="text-sm font-medium text-slate-100 mb-3">Deribit Options Intelligence</div>
          {payload.deribitOptions ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Currency</span>
                <span className="text-slate-100 font-medium">{payload.deribitOptions.currency}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Max Pain Strike</span>
                <span className="text-amber-300 font-semibold tabular-nums">${roundPricePrecision(payload.deribitOptions.maxPainPrice)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Put / Call OI Ratio</span>
                <span className={`font-semibold tabular-nums ${payload.deribitOptions.putCallRatio >= 1 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {payload.deribitOptions.putCallRatio.toFixed(3)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total Call OI</span>
                <span className="text-emerald-400 tabular-nums">{payload.deribitOptions.totalCallOi.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total Put OI</span>
                <span className="text-rose-400 tabular-nums">{payload.deribitOptions.totalPutOi.toLocaleString()}</span>
              </div>
              {payload.deribitOptions.activeContracts && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Active Contracts</span>
                  <span className="text-slate-300 tabular-nums">{payload.deribitOptions.activeContracts}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-400 leading-relaxed">
              Live Deribit options chain is published for BTC, ETH, and SOL. Select BTCUSDT, ETHUSDT, or SOLUSDT to load Options Max Pain & Put/Call OI ratio.
            </div>
          )}
        </div>
      </div>

      {/* CoinGlass Legend Glossary */}
      <div className="bg-[#111622] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
            <BookOpen className="w-4 h-4 text-sky-400" />
            <span>CoinGlass Legend & Signal Playbook</span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1.5" />
            <input
              type="text"
              value={legendSearch}
              onChange={(e) => setLegendSearch(e.target.value)}
              placeholder="Search legend terms..."
              className="bg-[#0b101b] border border-slate-700 rounded pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 w-52"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-slate-800/50">
          {filteredLegend.map((item) => (
            <div key={item.term} className="bg-[#111622] p-3.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-100">{item.term}</span>
                <span className="text-[10px] text-sky-300">{item.category}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">{item.meaning}</p>
              <p className="text-[11px] text-emerald-300/90 leading-relaxed">{item.signalUse}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
