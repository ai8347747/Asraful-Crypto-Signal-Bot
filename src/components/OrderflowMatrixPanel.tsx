import React from 'react';
import { Activity, Layers, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import {
  OrderflowFootprintReport,
  formatCompactUsdDelta,
} from '../utils/orderflowFootprintEngine';
import { formatSignalPrice } from '../utils/signalCenterStore';

interface OrderflowMatrixPanelProps {
  report: OrderflowFootprintReport | null;
}

export const OrderflowMatrixPanel: React.FC<OrderflowMatrixPanelProps> = ({ report }) => {
  if (!report) {
    return (
      <section className="bg-[#151A23] border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white tracking-tight">
              Pro Orderflow: Delta River &amp; Footprint Matrix
            </h3>
          </div>
          <span className="text-xs font-mono text-slate-400">Syncing live aggregate trades...</span>
        </div>
      </section>
    );
  }

  const maxRowVol = Math.max(
    1,
    ...report.footprintRows.map((r) => Math.max(r.askVolUsd, r.bidVolUsd))
  );
  const recentDeltaBars = report.deltaRiverSeries.slice(-14);
  const maxBarDelta = Math.max(1, ...recentDeltaBars.map((d) => Math.abs(d.netDeltaUsd)));

  return (
    <section className="bg-[#151A23] border border-slate-800 rounded-xl p-5 space-y-5 font-mono">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
            <h3 className="text-sm font-bold text-white tracking-tight">
              Pro Orderflow: Delta River &amp; Footprint Matrix
            </h3>
            <span className="text-xs text-slate-400">·</span>
            <span className="text-xs font-bold text-cyan-300 tabular-nums">
              {report.symbol.replace(/USDT$/, '/USDT')} ({report.timeframe})
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            {report.summaryLine}
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs tabular-nums">
          <span className="text-slate-400">
            Mode:{' '}
            <strong className="text-slate-200">
              {report.dataMode === 'LIVE_AGG_TRADES'
                ? `Live AggTrades (${report.tradeCount})`
                : 'Hybrid OHLCV'}
            </strong>
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={`font-bold ${
              report.bias === 'BULLISH'
                ? 'text-emerald-400'
                : report.bias === 'BEARISH'
                ? 'text-rose-400'
                : 'text-amber-300'
            }`}
          >
            {report.bias} FLOW
          </span>
        </div>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs tabular-nums">
        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Latest Candle Delta</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              report.latestCandleDeltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {report.latestCandleDeltaFormatted}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Slope: {report.deltaRiverSlope}</div>
        </div>

        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Rolling CVD</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              report.cvdUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatCompactUsdDelta(report.cvdUsd)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">30-bar cumulative</div>
        </div>

        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Stacked Imbalance (3x+)</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              report.stackedImbalanceType === 'STACKED_BUY'
                ? 'text-emerald-400'
                : report.stackedImbalanceType === 'STACKED_SELL'
                ? 'text-rose-400'
                : 'text-slate-300'
            }`}
          >
            {report.stackedImbalanceType === 'NONE'
              ? 'None'
              : `${report.stackedImbalanceType.replace('STACKED_', '')} x${report.stackedImbalanceCount}`}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            Max ratio {Math.round(report.maxImbalanceRatio * 100)}%
          </div>
        </div>

        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Absorption Detector</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              report.absorptionSignal === 'BULLISH_ABSORPTION'
                ? 'text-emerald-400'
                : report.absorptionSignal === 'BEARISH_ABSORPTION'
                ? 'text-rose-400'
                : 'text-slate-300'
            }`}
          >
            {report.absorptionSignal === 'CLEAR'
              ? 'Clear'
              : report.absorptionSignal.replace('_ABSORPTION', '')}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5 truncate" title={report.absorptionDetail}>
            {report.trappedTraders === 'CLEAR' ? 'No trapped traders' : report.trappedTraders.replace('_', ' ')}
          </div>
        </div>

        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Session Value Area</div>
          <div className="text-sm font-bold text-amber-300 mt-0.5">
            POC {formatSignalPrice(report.sessionPoc)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5 truncate">
            VAH {formatSignalPrice(report.sessionVah)} · VAL {formatSignalPrice(report.sessionVal)}
          </div>
        </div>

        <div className="bg-[#11151E] border border-slate-800/90 rounded-lg p-3">
          <div className="text-[11px] text-slate-400">Spot-Perp Basis &amp; Guard</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              report.blocksLong || report.blocksShort ? 'text-amber-300' : 'text-cyan-300'
            }`}
          >
            {report.basisPct !== null
              ? `${report.basisPct >= 0 ? '+' : ''}${report.basisPct.toFixed(3)}%`
              : 'Aligned'}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {report.deltaDivergence === 'NONE'
              ? 'Zero Divergence'
              : report.deltaDivergence.replace('_DELTA_DIVERGENCE', ' DIV')}
          </div>
        </div>
      </div>

      {/* Divergence Guard Banner when active */}
      {(report.blocksLong || report.blocksShort) && report.blockReason && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{report.blockReason}</span>
        </div>
      )}

      {/* Split Panel: Footprint Cluster Table + Delta River Histogram */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Footprint Bid x Ask Ladder */}
        <div className="bg-[#11151E] border border-slate-800 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 text-[11px] text-slate-300 font-bold">
            <span>Footprint Cluster (Bid x Ask · Tick {report.tickSize})</span>
            <span className="text-amber-300 tabular-nums">POC {formatSignalPrice(report.footprintPocPrice)}</span>
          </div>
          <div className="divide-y divide-slate-800/60 max-h-64 overflow-y-auto text-[11px] tabular-nums">
            <div className="grid grid-cols-12 px-3 py-1.5 text-slate-500 text-[10px] font-semibold">
              <div className="col-span-3">Price</div>
              <div className="col-span-3 text-right">Bid (Sell)</div>
              <div className="col-span-3 text-right">Ask (Buy)</div>
              <div className="col-span-3 text-right">Delta / Imb</div>
            </div>
            {report.footprintRows.map((row) => {
              const bidWidth = Math.min(100, (row.bidVolUsd / maxRowVol) * 100);
              const askWidth = Math.min(100, (row.askVolUsd / maxRowVol) * 100);
              return (
                <div
                  key={row.priceLevel}
                  className={`grid grid-cols-12 items-center px-3 py-1.5 ${
                    row.isPoc ? 'bg-amber-500/10' : 'hover:bg-slate-800/30'
                  }`}
                >
                  <div className="col-span-3 font-bold text-slate-200 flex items-center gap-1">
                    <span>{formatSignalPrice(row.priceLevel)}</span>
                    {row.isPoc && <span className="text-[9px] text-amber-300 font-bold">POC</span>}
                  </div>
                  <div className="col-span-3 text-right relative pr-1">
                    <div
                      className="absolute inset-y-0.5 right-0 bg-rose-500/15 rounded-sm"
                      style={{ width: `${bidWidth}%` }}
                    />
                    <span
                      className={`relative ${
                        row.imbalanceType === 'SELL_IMBALANCE'
                          ? 'text-rose-300 font-bold'
                          : 'text-slate-300'
                      }`}
                    >
                      {formatCompactUsdDelta(-row.bidVolUsd).replace('-', '')}
                    </span>
                  </div>
                  <div className="col-span-3 text-right relative pr-1">
                    <div
                      className="absolute inset-y-0.5 right-0 bg-emerald-500/15 rounded-sm"
                      style={{ width: `${askWidth}%` }}
                    />
                    <span
                      className={`relative ${
                        row.imbalanceType === 'BUY_IMBALANCE'
                          ? 'text-emerald-300 font-bold'
                          : 'text-slate-300'
                      }`}
                    >
                      {formatCompactUsdDelta(row.askVolUsd).replace('+', '')}
                    </span>
                  </div>
                  <div className="col-span-3 text-right font-semibold">
                    <span className={row.netDeltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {formatCompactUsdDelta(row.netDeltaUsd)}
                    </span>
                    {row.imbalanceType !== 'BALANCED' && (
                      <span className="ml-1 text-[9px] text-amber-300">
                        {row.imbalanceRatio.toFixed(1)}x
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Delta River Per-Candle Net Flow */}
        <div className="bg-[#11151E] border border-slate-800 rounded-lg p-3 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-300">
            <span className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-cyan-400" />
              Delta River (14-Candle Net Flow &amp; CVD Slope)
            </span>
            <span className="flex items-center gap-1 text-slate-400 font-normal">
              {report.deltaRiverSlope === 'BULLISH' ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
              ) : report.deltaRiverSlope === 'BEARISH' ? (
                <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
              ) : null}
              <span>{report.deltaRiverSlope}</span>
            </span>
          </div>

          <div className="grid grid-cols-14 gap-1.5 items-end h-36 pt-4 pb-1 px-1 border-b border-slate-800">
            {recentDeltaBars.map((bar) => {
              const pct = Math.max(10, Math.round((Math.abs(bar.netDeltaUsd) / maxBarDelta) * 100));
              const isPos = bar.netDeltaUsd >= 0;
              return (
                <div
                  key={bar.time}
                  className="h-full flex flex-col justify-end items-center group"
                  title={`Delta: ${formatCompactUsdDelta(bar.netDeltaUsd)} | CVD: ${formatCompactUsdDelta(bar.cvdUsd)}`}
                >
                  <div
                    className={`w-full rounded-t transition-all ${
                      isPos ? 'bg-emerald-500/80 group-hover:bg-emerald-400' : 'bg-rose-500/80 group-hover:bg-rose-400'
                    }`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400">
            <div>
              Absorption:{' '}
              <span className="text-slate-200">{report.absorptionDetail}</span>
            </div>
            <div>
              Trapped Traders:{' '}
              <span className="text-slate-200">{report.trappedDetail}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
