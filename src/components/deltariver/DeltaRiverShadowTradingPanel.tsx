import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  calculateRiskBasedLot,
  calculateRrTakeProfit,
  calculateSafeTakeProfit,
  DELTARIVER_TRANSLATIONS,
  evaluateShadowOrderPnl,
  formatClusterPrice,
  partialCloseShadowOrder,
  resolveNearbyLevelSl,
  snapPriceToStep,
  type DeltaRiverLanguage,
  type ShadowAccountState,
  type ShadowOrder,
  type ShadowOrderSide,
} from '../../utils/deltaRiverEngine';

export interface DeltaRiverShadowTradingPanelProps {
  symbol: string;
  livePrice: number;
  tickSize: number;
  nearbyLevels: number[];
  opposingObstacles: number[];
  account: ShadowAccountState;
  language: DeltaRiverLanguage;
  onUpdateAccount: (next: ShadowAccountState) => void;
  onCaptureTradeScreenshot: (trigger: 'TRADE_OPEN' | 'TRADE_CLOSE') => void;
}

export const DeltaRiverShadowTradingPanel: React.FC<DeltaRiverShadowTradingPanelProps> = ({
  symbol,
  livePrice,
  tickSize,
  nearbyLevels,
  opposingObstacles,
  account,
  language,
  onUpdateAccount,
  onCaptureTradeScreenshot,
}) => {
  const t = DELTARIVER_TRANSLATIONS[language] || DELTARIVER_TRANSLATIONS.EN;

  const [lotMode, setLotMode] = useState<'FIXED' | 'RISK_PCT'>('RISK_PCT');
  const [fixedLotQty, setFixedLotQty] = useState<number>(0.05);
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [slMode, setSlMode] = useState<'TICKS' | 'NEARBY_LEVEL' | 'NONE'>('NEARBY_LEVEL');
  const [slTicks, setSlTicks] = useState<number>(20);
  const [tpMode, setTpMode] = useState<'RR' | 'TICKS' | 'SAFE_TP' | 'NONE'>('SAFE_TP');
  const [tpTicks, setTpTicks] = useState<number>(40);
  const [rrRatio, setRrRatio] = useState<number>(2.0);
  const [enableTrailingOnOpen, setEnableTrailingOnOpen] = useState<boolean>(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editSlInput, setEditSlInput] = useState<string>('');
  const [editTpInput, setEditTpInput] = useState<string>('');

  const openOrders = useMemo(
    () => account.orders.filter((o) => o.status === 'OPEN'),
    [account.orders]
  );
  const closedOrders = useMemo(
    () => account.orders.filter((o) => o.status === 'CLOSED').slice(0, 12),
    [account.orders]
  );

  const buildOrderLevels = (side: ShadowOrderSide, entry: number) => {
    let stopLoss: number | null = null;
    if (slMode === 'NEARBY_LEVEL') {
      stopLoss = resolveNearbyLevelSl({
        side,
        entryPrice: entry,
        tickSize,
        candidateLevels: nearbyLevels,
        fallbackTicks: slTicks,
      });
    } else if (slMode === 'TICKS') {
      const dist = Math.max(tickSize * 2, slTicks * tickSize);
      stopLoss = snapPriceToStep(side === 'BUY' ? entry - dist : entry + dist, tickSize);
    }

    let takeProfit: number | null = null;
    if (tpMode === 'RR' && stopLoss !== null) {
      takeProfit = calculateRrTakeProfit({
        side,
        entryPrice: entry,
        stopLossPrice: stopLoss,
        rrRatio,
        tickSize,
      });
    } else if (tpMode === 'SAFE_TP') {
      const rawTp =
        stopLoss !== null
          ? calculateRrTakeProfit({
              side,
              entryPrice: entry,
              stopLossPrice: stopLoss,
              rrRatio,
              tickSize,
            })
          : snapPriceToStep(
              side === 'BUY' ? entry + tpTicks * tickSize : Math.max(1e-8, entry - tpTicks * tickSize),
              tickSize
            );
      takeProfit = calculateSafeTakeProfit({
        side,
        entryPrice: entry,
        rawTakeProfit: rawTp,
        tickSize,
        opposingObstacles,
      });
    } else if (tpMode === 'TICKS') {
      const dist = Math.max(tickSize * 2, tpTicks * tickSize);
      takeProfit = snapPriceToStep(side === 'BUY' ? entry + dist : entry - dist, tickSize);
    }

    const qty =
      lotMode === 'RISK_PCT' && stopLoss !== null
        ? calculateRiskBasedLot({
            balanceUsd: account.balanceUsd,
            riskPct,
            entryPrice: entry,
            stopLossPrice: stopLoss,
          }) || fixedLotQty
        : Math.max(0.0001, fixedLotQty);

    return { stopLoss, takeProfit, qty };
  };

  const handleOpenShadowOrder = (side: ShadowOrderSide) => {
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    const { stopLoss, takeProfit, qty } = buildOrderLevels(side, livePrice);
    const trailingStopDistance =
      enableTrailingOnOpen && stopLoss !== null
        ? Math.max(tickSize * 3, Math.abs(livePrice - stopLoss))
        : null;

    const newOrder: ShadowOrder = {
      id: `shd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      side,
      entryPrice: livePrice,
      qty,
      initialQty: qty,
      leverage: Math.max(1, Math.min(5, account.leverage)),
      stopLoss,
      takeProfit,
      trailingStopDistance,
      bestFavorablePrice: livePrice,
      breakEvenMoved: false,
      realizedPnlUsd: 0,
      openedAt: Date.now(),
      closedAt: null,
      closePrice: null,
      closeReason: null,
      status: 'OPEN',
      shadowMode: true,
    };

    onUpdateAccount({
      ...account,
      orders: [newOrder, ...account.orders],
    });
    onCaptureTradeScreenshot('TRADE_OPEN');
  };

  const handleMoveBreakEven = (order: ShadowOrder) => {
    const canMove =
      order.side === 'BUY' ? livePrice > order.entryPrice : livePrice < order.entryPrice;
    const nextSl = canMove ? order.entryPrice : order.stopLoss;
    onUpdateAccount({
      ...account,
      orders: account.orders.map((o) =>
        o.id === order.id ? { ...o, stopLoss: nextSl, breakEvenMoved: true } : o
      ),
    });
  };

  const handleToggleTrailing = (order: ShadowOrder) => {
    const dist =
      order.trailingStopDistance !== null
        ? null
        : Math.max(tickSize * 4, Math.abs(order.entryPrice - (order.stopLoss ?? order.entryPrice * 0.99)));
    onUpdateAccount({
      ...account,
      orders: account.orders.map((o) =>
        o.id === order.id ? { ...o, trailingStopDistance: dist } : o
      ),
    });
  };

  const handlePartialClose = (order: ShadowOrder, fraction: number) => {
    const mark = order.symbol === symbol && livePrice > 0 ? livePrice : order.entryPrice;
    const { updatedOrder, realizedDeltaUsd } = partialCloseShadowOrder(order, fraction, mark);
    onUpdateAccount({
      ...account,
      balanceUsd: Number((account.balanceUsd + realizedDeltaUsd).toFixed(2)),
      orders: account.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
    });
    if (updatedOrder.status === 'CLOSED') {
      onCaptureTradeScreenshot('TRADE_CLOSE');
    }
  };

  const handleSaveModifiedOrder = (order: ShadowOrder) => {
    const slNum = Number(editSlInput);
    const tpNum = Number(editTpInput);
    onUpdateAccount({
      ...account,
      orders: account.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              stopLoss: editSlInput.trim() === '' ? null : Number.isFinite(slNum) && slNum > 0 ? slNum : o.stopLoss,
              takeProfit: editTpInput.trim() === '' ? null : Number.isFinite(tpNum) && tpNum > 0 ? tpNum : o.takeProfit,
            }
          : o
      ),
    });
    setEditingOrderId(null);
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
      {/* Header & Shadow Balance */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">{t.tradingTitle}</h3>
          <p className="text-[11px] text-emerald-400 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t.shadowBadge}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono tabular-nums">
          <div className="px-2.5 py-1 rounded border border-slate-800 bg-[#0b101b] flex items-center gap-2">
            <span className="text-slate-400">Shadow Bal:</span>
            <span className="text-slate-100 font-semibold">
              {account.hideBalance ? '••••••' : `$${account.balanceUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
            <button
              type="button"
              onClick={() => onUpdateAccount({ ...account, hideBalance: !account.hideBalance })}
              className="text-slate-400 hover:text-white cursor-pointer"
              aria-label="Toggle Account Balance Visibility"
            >
              {account.hideBalance ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <button
            type="button"
            onClick={() => onUpdateAccount({ balanceUsd: 10000, hideBalance: account.hideBalance, leverage: 5, orders: [] })}
            className="p-1.5 rounded border border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white cursor-pointer"
            title="Reset Shadow Account to $10,000"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sizing, SL & TP Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
        <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-1.5">
          <div className="text-slate-300 font-medium">Volume &amp; Risk Sizing</div>
          <select
            value={lotMode}
            onChange={(e) => setLotMode(e.target.value as 'FIXED' | 'RISK_PCT')}
            className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
          >
            <option value="RISK_PCT">Risk % Balance</option>
            <option value="FIXED">Fixed Qty</option>
          </select>
          {lotMode === 'RISK_PCT' ? (
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>Risk %</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.25}
                value={riskPct}
                onChange={(e) => setRiskPct(Math.max(0.1, Number(e.target.value) || 1))}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-100 font-mono"
              />
            </label>
          ) : (
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>Qty</span>
              <input
                type="number"
                min={0.001}
                step={0.01}
                value={fixedLotQty}
                onChange={(e) => setFixedLotQty(Math.max(0.001, Number(e.target.value) || 0.01))}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-100 font-mono"
              />
            </label>
          )}
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-1.5">
          <div className="text-slate-300 font-medium">Stop Loss (Shadow)</div>
          <select
            value={slMode}
            onChange={(e) => setSlMode(e.target.value as 'TICKS' | 'NEARBY_LEVEL' | 'NONE')}
            className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
          >
            <option value="NEARBY_LEVEL">SL at Nearby Level</option>
            <option value="TICKS">SL Distance (Ticks)</option>
            <option value="NONE">No Initial SL</option>
          </select>
          {slMode !== 'NONE' && (
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>Fallback Ticks</span>
              <input
                type="number"
                min={3}
                max={200}
                value={slTicks}
                onChange={(e) => setSlTicks(Math.max(3, Number(e.target.value) || 15))}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-100 font-mono"
              />
            </label>
          )}
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-1.5">
          <div className="text-slate-300 font-medium">Take Profit Mode</div>
          <select
            value={tpMode}
            onChange={(e) => setTpMode(e.target.value as 'RR' | 'TICKS' | 'SAFE_TP' | 'NONE')}
            className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
          >
            <option value="SAFE_TP">Safe TP (Ahead of Wall/POC)</option>
            <option value="RR">Risk / Reward Ratio</option>
            <option value="TICKS">TP Distance (Ticks)</option>
            <option value="NONE">No Initial TP</option>
          </select>
          {tpMode === 'RR' || tpMode === 'SAFE_TP' ? (
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>R:R Mult</span>
              <input
                type="number"
                min={0.5}
                max={10}
                step={0.5}
                value={rrRatio}
                onChange={(e) => setRrRatio(Math.max(0.5, Number(e.target.value) || 2))}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-100 font-mono"
              />
            </label>
          ) : tpMode === 'TICKS' ? (
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>TP Ticks</span>
              <input
                type="number"
                min={5}
                max={500}
                value={tpTicks}
                onChange={(e) => setTpTicks(Math.max(5, Number(e.target.value) || 40))}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-100 font-mono"
              />
            </label>
          ) : null}
        </div>
      </div>

      {/* Market Execution Buttons (Shadow Mode Only) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={enableTrailingOnOpen}
            onChange={(e) => setEnableTrailingOnOpen(e.target.checked)}
            className="accent-sky-400"
          />
          <span>Attach Trailing Stop on Entry</span>
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={livePrice <= 0}
            onClick={() => handleOpenShadowOrder('BUY')}
            className="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {t.buyMarket} @ {formatClusterPrice(livePrice)}
          </button>
          <button
            type="button"
            disabled={livePrice <= 0}
            onClick={() => handleOpenShadowOrder('SELL')}
            className="px-3.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold cursor-pointer"
          >
            {t.sellMarket} @ {formatClusterPrice(livePrice)}
          </button>
        </div>
      </div>

      {/* Open Shadow Orders */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-slate-300">
          Open Shadow Positions ({openOrders.length})
        </div>
        {openOrders.length === 0 ? (
          <div className="p-3 rounded border border-slate-800 bg-[#0b101b] text-slate-500 text-center text-[11px]">
            No active shadow positions. Orders execute strictly in local paper simulation.
          </div>
        ) : (
          <div className="space-y-2">
            {openOrders.map((order) => {
              const mark = order.symbol === symbol && livePrice > 0 ? livePrice : order.entryPrice;
              const pnl = evaluateShadowOrderPnl(order, mark);
              const isEditing = editingOrderId === order.id;

              return (
                <div
                  key={order.id}
                  className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2 font-mono text-[11px] tabular-nums"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-bold ${
                          order.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {order.symbol} {order.side}
                      </span>
                      <span className="text-slate-400">
                        Qty {order.qty} · Entry {formatClusterPrice(order.entryPrice)}
                      </span>
                    </div>
                    <div
                      className={`font-semibold ${
                        pnl.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {pnl.unrealizedPnlUsd >= 0 ? '+' : ''}${pnl.unrealizedPnlUsd.toFixed(2)} (
                      {pnl.roePct >= 0 ? '+' : ''}
                      {pnl.roePct.toFixed(2)}%)
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                    <span>
                      SL: {order.stopLoss !== null ? formatClusterPrice(order.stopLoss) : 'None'} · TP:{' '}
                      {order.takeProfit !== null ? formatClusterPrice(order.takeProfit) : 'None'}
                      {order.trailingStopDistance !== null ? ' · Trailing ON' : ''}
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMoveBreakEven(order)}
                        className="px-1.5 py-0.5 rounded border border-slate-700 hover:text-white cursor-pointer"
                      >
                        BE
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleTrailing(order)}
                        className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                          order.trailingStopDistance !== null
                            ? 'border-sky-500/40 text-sky-300'
                            : 'border-slate-700 hover:text-white'
                        }`}
                      >
                        Trail
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingOrderId(null);
                          } else {
                            setEditingOrderId(order.id);
                            setEditSlInput(order.stopLoss !== null ? String(order.stopLoss) : '');
                            setEditTpInput(order.takeProfit !== null ? String(order.takeProfit) : '');
                          }
                        }}
                        className="px-1.5 py-0.5 rounded border border-slate-700 hover:text-white cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePartialClose(order, 0.5)}
                        className="px-1.5 py-0.5 rounded border border-slate-700 hover:text-amber-300 cursor-pointer"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePartialClose(order, 1)}
                        className="px-1.5 py-0.5 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-950/40 cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editSlInput}
                        onChange={(e) => setEditSlInput(e.target.value)}
                        placeholder="SL Price (blank=remove)"
                        className="w-36 px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200"
                      />
                      <input
                        type="text"
                        value={editTpInput}
                        onChange={(e) => setEditTpInput(e.target.value)}
                        placeholder="TP Price (blank=remove)"
                        className="w-36 px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveModifiedOrder(order)}
                        className="px-2.5 py-1 rounded bg-sky-600 text-white font-sans cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Closed Shadow Ledger */}
      {closedOrders.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-400">
            Recent Closed Shadow Trades ({closedOrders.length})
          </div>
          <div className="max-h-32 overflow-y-auto space-y-1 font-mono text-[10.5px] tabular-nums">
            {closedOrders.map((o) => (
              <div
                key={o.id}
                className="px-2 py-1 rounded border border-slate-800/80 bg-[#0b101b] flex items-center justify-between"
              >
                <span className="text-slate-300">
                  {o.symbol} {o.side} · {o.closeReason || 'CLOSED'}
                </span>
                <span className={o.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {o.realizedPnlUsd >= 0 ? '+' : ''}${o.realizedPnlUsd.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="text-[10.5px] text-slate-500">
        Broker-server SL / live exchange execution is intentionally disabled inside DeltaRiver Shadow Panel.
      </div>
    </div>
  );
};
