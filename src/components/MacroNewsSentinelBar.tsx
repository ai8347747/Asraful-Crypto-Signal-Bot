import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ExternalLink,
  Flame,
  Gauge,
  Globe,
  Lock,
  Newspaper,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  NewsSentinelSnapshot,
  formatMacroCountdown,
  getLiveFundingSkew,
} from '../services/freeNewsEngine';

interface MacroNewsSentinelBarProps {
  snapshot: NewsSentinelSnapshot | null;
  loading: boolean;
  selectedSymbol: string;
  newsLockEnabled: boolean;
  onToggleNewsLock: () => void;
  onRefresh: () => void;
}

export const MacroNewsSentinelBar: React.FC<MacroNewsSentinelBarProps> = ({
  snapshot,
  loading,
  selectedSymbol,
  newsLockEnabled,
  onToggleNewsLock,
  onRefresh,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Live 1-second countdown ticker for Next USD High-Impact Event & ±30m NEWS LOCK window
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const fng = snapshot?.fng;
  const fngScore = fng?.score ?? null;
  const fngLabel = fng?.label || (loading ? 'Loading...' : 'Neutral');
  const fngHighGreed = fngScore !== null && fngScore > 80;

  const fngTone =
    fngScore === null
      ? 'bg-slate-800/80 border-slate-700 text-slate-300'
      : fngScore <= 25
      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
      : fngScore <= 45
      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
      : fngScore <= 65
      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
      : fngScore <= 80
      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
      : 'bg-orange-500/20 border-orange-500/50 text-orange-300';

  const lockEvent = snapshot?.usdHighImpactEvents.find(
    (ev) => ev.timestampMs > 0 && Math.abs(nowMs - ev.timestampMs) <= 30 * 60 * 1000
  );
  const macroLockActive = Boolean(lockEvent);
  const nextEvent =
    lockEvent ||
    snapshot?.usdHighImpactEvents.find((ev) => ev.timestampMs >= nowMs - 30 * 60 * 1000);

  const globalMarket = snapshot?.globalMarket;
  const fundingSkew = getLiveFundingSkew(selectedSymbol, undefined, snapshot);
  const headlines = snapshot?.topHeadlines ?? [];
  const securityAlertsCount = snapshot ? Object.keys(snapshot.securityBlockedCoins).length : 0;

  return (
    <section className="bg-[#111620] border-b border-slate-800/90 text-xs font-mono">
      {/* Row 1: Macro & News Sentinel Live Metrics */}
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800/70">
        <div className="flex flex-wrap items-center gap-2">
          {/* Sentinel Brand Label */}
          <div className="flex items-center gap-1.5 pr-1">
            <span
              className={`w-2 h-2 rounded-full ${
                macroLockActive
                  ? 'bg-rose-500 animate-ping'
                  : 'bg-emerald-400 animate-pulse'
              }`}
            />
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-200">
              Macro & News Sentinel
            </span>
          </div>

          {/* 1. Fear & Greed Index */}
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${fngTone}`}
            title="Live Alternative.me Crypto Fear & Greed Index (0-100). Warns & tightens LONG entries when > 80."
          >
            <Gauge className="w-3.5 h-3.5 shrink-0" />
            <span>
              F&G: {fngScore !== null ? `${fngScore}` : '--'} ({fngLabel})
            </span>
            {fngHighGreed && (
              <span className="px-1.5 py-0.5 rounded bg-orange-500/30 text-orange-200 text-[9px] font-extrabold">
                LONG CAUTION (&gt;80)
              </span>
            )}
          </div>

          {/* 2. Next USD High-Impact Event + Live Countdown (Asia/Dhaka) */}
          {macroLockActive && lockEvent ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-rose-600/25 border-rose-500/70 text-rose-200 text-[11px] font-extrabold animate-pulse">
              <Lock className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>
                NEWS LOCK (±30m): USD {lockEvent.title} • {lockEvent.dhakaTime} (
                {formatMacroCountdown(lockEvent.timestampMs, nowMs)})
              </span>
            </div>
          ) : nextEvent ? (
            <div
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-amber-500/10 border-amber-500/35 text-amber-200 text-[11px] font-semibold"
              title={`Forecast: ${nextEvent.forecast || 'N/A'} | Previous: ${nextEvent.previous || 'N/A'}`}
            >
              <CalendarClock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Next USD High: <strong className="text-white">{nextEvent.title}</strong> •{' '}
                <span className="text-amber-300 font-bold">
                  {formatMacroCountdown(nextEvent.timestampMs, nowMs)}
                </span>{' '}
                <span className="text-slate-400">({nextEvent.dhakaTime})</span>
              </span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-emerald-500/10 border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span>
                USD Macro Calendar: {loading ? 'Syncing...' : 'Clear (No High-Impact Imminent)'}
              </span>
            </div>
          )}

          {/* 3. Global Market & BTC Dominance (CoinLore) */}
          {globalMarket && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-indigo-500/10 border-indigo-500/30 text-indigo-200 text-[11px] font-semibold">
              <Globe className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>
                BTC.D <strong className="text-white">{globalMarket.btcDominancePct.toFixed(1)}%</strong>
              </span>
              <span
                className={
                  globalMarket.mcapChange24hPct >= 0
                    ? 'text-emerald-400 font-bold'
                    : 'text-rose-400 font-bold'
                }
              >
                ({globalMarket.mcapChange24hPct >= 0 ? '+' : ''}
                {globalMarket.mcapChange24hPct.toFixed(2)}% 24h)
              </span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 text-[9px] font-bold">
                {globalMarket.regime}
              </span>
            </div>
          )}

          {/* 4. Live Binance Futures Funding Skew for Active Pair */}
          {fundingSkew && (
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                fundingSkew.status === 'CROWDED_LONG'
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  : fundingSkew.status === 'CROWDED_SHORT'
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-slate-800/70 border-slate-700 text-slate-300'
              }`}
              title="Live Binance Futures Premium Index Funding Rate"
            >
              <Flame className="w-3.5 h-3.5 shrink-0" />
              <span>
                {selectedSymbol.replace(/USDT$/i, '')} Funding:{' '}
                <strong className="text-white">
                  {fundingSkew.fundingRatePct >= 0 ? '+' : ''}
                  {fundingSkew.fundingRatePct.toFixed(4)}%
                </strong>
                {fundingSkew.status === 'CROWDED_LONG'
                  ? ' (Long Squeeze Risk)'
                  : fundingSkew.status === 'CROWDED_SHORT'
                  ? ' (Short Squeeze Risk)'
                  : ''}
              </span>
            </div>
          )}

          {securityAlertsCount > 0 && (
            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 border border-rose-500/50 text-rose-200 text-[10px] font-extrabold">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
              <span>
                {securityAlertsCount} Coin Security Block{securityAlertsCount > 1 ? 's' : ''} (LONG Paused)
              </span>
            </div>
          )}
        </div>

        {/* Right Controls: Auto News Lock Toggle & Manual Refresh */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleNewsLock}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
              newsLockEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
            title="Automatically pauses new signals from 30 minutes before to 30 minutes after any USD High-Impact release"
          >
            <Lock className="w-3 h-3" />
            <span>Macro Lock (±30m): {newsLockEnabled ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#181E29] border border-slate-700 hover:border-cyan-500/50 text-slate-300 hover:text-white text-[11px] font-bold transition-colors disabled:opacity-50"
            title="Refresh live free News, Macro Calendar, Fear & Greed, Dominance & Funding"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            <span className="hidden sm:inline">Sync</span>
          </button>
        </div>
      </div>

      {/* Row 2: Scrolling Live Breaking Crypto Headlines Ticker (Top 5) */}
      <div className="px-4 py-1.5 bg-[#0D1119] flex items-center gap-3 overflow-hidden">
        <div className="inline-flex items-center gap-1.5 shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-cyan-400 border-r border-slate-800 pr-3">
          <Newspaper className="w-3.5 h-3.5" />
          <span>Breaking Crypto</span>
        </div>

        {headlines.length === 0 ? (
          <div className="text-[11px] text-slate-400 truncate">
            {loading
              ? 'Connecting to live breaking crypto news stream...'
              : 'No breaking headlines loaded yet — click Sync to refresh.'}
          </div>
        ) : (
          <div className="relative flex-1 overflow-hidden group">
            <div className="flex items-center gap-6 whitespace-nowrap w-max animate-[sentinel-marquee_42s_linear_infinite] group-hover:[animation-play-state:paused]">
              {[...headlines, ...headlines].map((item, idx) => {
                const badgeClass =
                  item.tag === 'ALERT'
                    ? 'bg-rose-600/30 text-rose-200 border-rose-500/60'
                    : item.tag === 'BULLISH'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                    : item.tag === 'BEARISH'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                    : 'bg-slate-800 text-slate-300 border-slate-700';

                const badgeText =
                  item.tag === 'ALERT'
                    ? '[ALERT]'
                    : item.tag === 'BULLISH'
                    ? '[BULLISH]'
                    : item.tag === 'BEARISH'
                    ? '[BEARISH]'
                    : '[NEWS]';

                const content = (
                  <span className="inline-flex items-center gap-2 text-[11px] text-slate-200 hover:text-cyan-300 transition-colors">
                    <span className={`px-1.5 py-0.5 rounded border text-[9px] font-extrabold ${badgeClass}`}>
                      {badgeText}
                    </span>
                    {item.coins.slice(0, 2).map((c) => (
                      <span
                        key={c}
                        className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[9px] font-bold"
                      >
                        ${c}
                      </span>
                    ))}
                    {item.isBullishCatalyst && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-400 text-[10px] font-bold">
                        <TrendingUp className="w-3 h-3" />
                        Catalyst
                      </span>
                    )}
                    {item.isSecurityAlert && (
                      <span className="inline-flex items-center gap-0.5 text-rose-400 text-[10px] font-bold">
                        <AlertTriangle className="w-3 h-3" />
                        {item.matchedKeyword}
                      </span>
                    )}
                    <span className="font-medium">{item.title}</span>
                    <span className="text-[10px] text-slate-500">
                      ({item.source} · {item.ageLabel})
                    </span>
                    {item.url && <ExternalLink className="w-2.5 h-2.5 text-slate-500" />}
                  </span>
                );

                return item.url ? (
                  <a
                    key={`${item.id}_${idx}`}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center"
                  >
                    {content}
                  </a>
                ) : (
                  <span key={`${item.id}_${idx}`} className="inline-flex items-center">
                    {content}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
