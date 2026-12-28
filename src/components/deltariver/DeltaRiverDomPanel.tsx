import React, { useMemo, useRef } from 'react';
import { Crosshair, Eraser, Lock } from 'lucide-react';
import {
  analyzeDomOrderBook,
  DELTARIVER_TRANSLATIONS,
  formatClusterPrice,
  formatClusterVolume,
  type DeltaRiverLanguage,
  type DomAnalysisResult,
  type DomConfig,
  type SessionDomSnapshot,
} from '../../utils/deltaRiverEngine';

export interface DeltaRiverDomPanelProps {
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
  domConfig: DomConfig;
  sessionSnapshots: SessionDomSnapshot[];
  language: DeltaRiverLanguage;
  onUpdateDomConfig: (patch: Partial<DomConfig>) => void;
  onClearSessionDom: () => void;
  onSelectPriceForShadowOrder?: (price: number) => void;
}

export const DeltaRiverDomPanel: React.FC<DeltaRiverDomPanelProps> = ({
  symbol,
  bids,
  asks,
  domConfig,
  sessionSnapshots,
  language,
  onUpdateDomConfig,
  onClearSessionDom,
  onSelectPriceForShadowOrder,
}) => {
  const t = DELTARIVER_TRANSLATIONS[language] || DELTARIVER_TRANSLATIONS.EN;
  const ladderScrollRef = useRef<HTMLDivElement | null>(null);
  const spreadAnchorRef = useRef<HTMLDivElement | null>(null);

  const analysis: DomAnalysisResult = useMemo(
    () => analyzeDomOrderBook(bids, asks, domConfig),
    [bids, asks, domConfig]
  );

  const handleRecenter = () => {
    if (spreadAnchorRef.current && ladderScrollRef.current) {
      spreadAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const formatUsdCompact = (val: number) =>
    formatClusterVolume(val, { volumeDivider: 1, volumeDecimals: 1, volumeAutoMode: true });

  const asksTopDown = useMemo(() => analysis.asks.slice().reverse(), [analysis.asks]);

  return (
    <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">{t.domTitle}</h3>
          <p className="text-[11px] text-slate-400 font-mono tabular-nums">
            {symbol} · OBI {analysis.obiPct >= 0 ? '+' : ''}
            {analysis.obiPct.toFixed(1)}% · Spread {formatClusterPrice(analysis.spread)} (
            {analysis.spreadPct.toFixed(3)}%)
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRecenter}
            className="px-2 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-300 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer"
            title="Center Order Book on Spread"
          >
            <Crosshair className="w-3 h-3 text-sky-400" />
            <span>Center</span>
          </button>
          <button
            type="button"
            onClick={onClearSessionDom}
            className="px-2 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-300 hover:text-rose-300 flex items-center gap-1 text-[11px] cursor-pointer"
            title="Clear Session DOM History Buffer"
          >
            <Eraser className="w-3 h-3" />
            <span>Clear DOM ({sessionSnapshots.length})</span>
          </button>
        </div>
      </div>

      {/* Averages & Wall Counters */}
      <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
        <div className="p-2 rounded border border-slate-800 bg-[#0b101b]">
          <div className="text-slate-400">Avg Bid</div>
          <div className="text-emerald-400 font-semibold">${formatUsdCompact(analysis.avgBidUsd)}</div>
        </div>
        <div className="p-2 rounded border border-slate-800 bg-[#0b101b]">
          <div className="text-slate-400">Avg Ask</div>
          <div className="text-rose-400 font-semibold">${formatUsdCompact(analysis.avgAskUsd)}</div>
        </div>
        <div className="p-2 rounded border border-slate-800 bg-[#0b101b]">
          <div className="text-slate-400">Avg Total</div>
          <div className="text-slate-200 font-semibold">${formatUsdCompact(analysis.avgTotalUsd)}</div>
        </div>
      </div>

      {/* DOM Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <label className="space-y-1 text-slate-400">
          <span>Depth ({domConfig.depthLevels})</span>
          <input
            type="range"
            min={5}
            max={20}
            value={domConfig.depthLevels}
            onChange={(e) => onUpdateDomConfig({ depthLevels: Number(e.target.value) })}
            className="w-full accent-sky-400"
          />
        </label>
        <label className="space-y-1 text-slate-400">
          <span>Min Filter $</span>
          <input
            type="number"
            min={0}
            step={1000}
            value={domConfig.minLevelUsd}
            onChange={(e) => onUpdateDomConfig({ minLevelUsd: Math.max(0, Number(e.target.value) || 0) })}
            className="w-full px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 font-mono"
          />
        </label>
        <label className="space-y-1 text-slate-400">
          <span>Wall $ Threshold</span>
          <input
            type="number"
            min={0}
            step={10000}
            value={domConfig.customWallUsd}
            onChange={(e) => onUpdateDomConfig({ customWallUsd: Math.max(0, Number(e.target.value) || 0) })}
            className="w-full px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 font-mono"
          />
        </label>
        <label className="space-y-1 text-slate-400">
          <span>Wall Mult ({domConfig.wallMultiplier}x)</span>
          <input
            type="range"
            min={1.5}
            max={5}
            step={0.5}
            value={domConfig.wallMultiplier}
            onChange={(e) => onUpdateDomConfig({ wallMultiplier: Number(e.target.value) })}
            className="w-full accent-amber-400"
          />
        </label>
      </div>

      {/* Live Ladder (Bids / Spread / Asks) */}
      <div
        ref={ladderScrollRef}
        className="rounded border border-slate-800 bg-[#0b101b] max-h-72 overflow-y-auto font-mono text-[11px] tabular-nums"
      >
        <div className="grid grid-cols-3 px-2.5 py-1 text-[10px] text-slate-500 border-b border-slate-800 sticky top-0 bg-[#0b101b] z-10">
          <span>Price</span>
          <span className="text-right">Size USD</span>
          <span className="text-right">Cumul USD</span>
        </div>

        {asksTopDown.length === 0 && analysis.bids.length === 0 ? (
          <div className="p-4 text-center text-slate-500">Waiting for live order-book depth stream...</div>
        ) : (
          <>
            {asksTopDown
              .filter((lvl) => lvl.passesFilter)
              .map((lvl) => (
                <button
                  key={`ask_${lvl.price}`}
                  type="button"
                  onClick={() => onSelectPriceForShadowOrder?.(lvl.price)}
                  className="w-full relative grid grid-cols-3 px-2.5 py-1 text-left hover:bg-slate-800/40 cursor-pointer"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-rose-500/15 pointer-events-none"
                    style={{ width: `${lvl.pctOfMax}%` }}
                  />
                  <span className="relative z-10 text-rose-300 flex items-center gap-1">
                    {formatClusterPrice(lvl.price)}
                    {lvl.isWall && <span className="text-[9px] text-amber-300 font-bold">WALL</span>}
                  </span>
                  <span className="relative z-10 text-right text-slate-200">${formatUsdCompact(lvl.usdValue)}</span>
                  <span className="relative z-10 text-right text-slate-400">${formatUsdCompact(lvl.cumulativeUsd)}</span>
                </button>
              ))}

            <div
              ref={spreadAnchorRef}
              className="px-2.5 py-1 bg-[#151c2c] border-y border-slate-800 flex items-center justify-between text-[10px] text-slate-300"
            >
              <span>Bid Total ${formatUsdCompact(analysis.totalBidUsd)}</span>
              <span className="text-sky-300">
                Spread {formatClusterPrice(analysis.spread)} ({analysis.spreadPct.toFixed(3)}%)
              </span>
              <span>Ask Total ${formatUsdCompact(analysis.totalAskUsd)}</span>
            </div>

            {analysis.bids
              .filter((lvl) => lvl.passesFilter)
              .map((lvl) => (
                <button
                  key={`bid_${lvl.price}`}
                  type="button"
                  onClick={() => onSelectPriceForShadowOrder?.(lvl.price)}
                  className="w-full relative grid grid-cols-3 px-2.5 py-1 text-left hover:bg-slate-800/40 cursor-pointer"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/15 pointer-events-none"
                    style={{ width: `${lvl.pctOfMax}%` }}
                  />
                  <span className="relative z-10 text-emerald-300 flex items-center gap-1">
                    {formatClusterPrice(lvl.price)}
                    {lvl.isWall && <span className="text-[9px] text-amber-300 font-bold">WALL</span>}
                  </span>
                  <span className="relative z-10 text-right text-slate-200">${formatUsdCompact(lvl.usdValue)}</span>
                  <span className="relative z-10 text-right text-slate-400">${formatUsdCompact(lvl.cumulativeUsd)}</span>
                </button>
              ))}
          </>
        )}
      </div>

      {/* Live Session Depth Heatmap Strip (only observed live snapshots — never fabricated) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-300 font-medium">Real-Time Session Depth Heatmap</span>
          <label className="flex items-center gap-1.5 text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={domConfig.showHeatmap}
              onChange={(e) => onUpdateDomConfig({ showHeatmap: e.target.checked })}
              className="accent-sky-400"
            />
            <span>Active</span>
          </label>
        </div>

        {domConfig.showHeatmap && (
          <div className="p-2 rounded border border-slate-800 bg-[#0b101b]">
            {sessionSnapshots.length === 0 ? (
              <div className="text-[11px] text-slate-500 text-center py-2">
                Accumulating live session DOM snapshots...
              </div>
            ) : (
              <div className="flex items-end gap-0.5 h-12 overflow-hidden">
                {sessionSnapshots.slice(-36).map((snap) => {
                  const bidSum = snap.bids.reduce((s, [p, q]) => s + p * q, 0);
                  const askSum = snap.asks.reduce((s, [p, q]) => s + p * q, 0);
                  const tot = Math.max(1, bidSum + askSum);
                  const bidRatio = Math.round((bidSum / tot) * 100);
                  return (
                    <div
                      key={snap.timestamp}
                      title={`${new Date(snap.timestamp).toISOString().slice(11, 19)} UTC · Bid ${bidRatio}% / Ask ${
                        100 - bidRatio
                      }%`}
                      className="flex-1 min-w-[4px] h-full flex flex-col rounded-xs overflow-hidden"
                    >
                      <div
                        className="bg-rose-500/60"
                        style={{ height: `${100 - bidRatio}%` }}
                      />
                      <div
                        className="bg-emerald-500/65"
                        style={{ height: `${bidRatio}%` }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Explicit GOSHA Historical DOM Server Disclosure */}
      <div className="p-2.5 rounded border border-amber-500/30 bg-amber-950/20 flex items-start gap-2 text-[11px] text-amber-200/90">
        <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-amber-300">Historical DOM Server Download · GOSHA Required:</span>{' '}
          Historical depth playback from DeltaRiver servers is locked under paid GOSHA licensing. Live session
          snapshots above accumulate strictly from observed exchange order books.
        </div>
      </div>
    </div>
  );
};
