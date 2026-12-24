import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeSummaryFromSignalRows,
  isValidCryptoUsdtSymbol,
  mapSignalRowToApiSignal,
  normalizeSignalStatus,
} from '../serverSupabase.ts';
import { mapSignalHistoryRowToRecord } from '../src/services/supabaseSync.ts';
import { normalizeFirestoreSignalStatus } from '../src/services/firestoreSignalsSync.ts';

test('isValidCryptoUsdtSymbol filters TradFi/commodity/pre-IPO tickers and allows crypto pairs', () => {
  assert.equal(isValidCryptoUsdtSymbol('BTCUSDT'), true);
  assert.equal(isValidCryptoUsdtSymbol('1000PEPEUSDT'), true);
  assert.equal(isValidCryptoUsdtSymbol('BZUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('CLUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('ANTHROPICUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('SKHYUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('TSLAUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('SPYUSDT'), false);
  assert.equal(isValidCryptoUsdtSymbol('USDCUSDT'), false);
});

test('BE_SL_HIT rows normalize cleanly, stay excluded from Win Rate denominator, and TradFi rows are dropped', () => {
  assert.equal(normalizeSignalStatus('SL HIT', true, 'BE_SL_HIT'), 'BE_SL_HIT');
  assert.equal(normalizeSignalStatus('BE_SL_HIT', false, 'BE_SL_HIT'), 'BE_SL_HIT');
  assert.equal(normalizeSignalStatus('WIN_10', false, 'NET_TP_10'), 'WIN_10');
  assert.equal(normalizeSignalStatus('LOSS_5', false, 'NET_SL_5'), 'LOSS_5');
  assert.equal(normalizeFirestoreSignalStatus('SL HIT', true, 'BE_SL_HIT'), 'CLOSED_BE');
  assert.equal(normalizeFirestoreSignalStatus('SL HIT', true, 'BE_SL_HIT_AFTER_TP1'), 'CLOSED_BE_TP1');

  const nowMs = Date.now();
  const winRow = {
    id: 'sig_SOLUSDT_LONG_win_test',
    symbol: 'SOLUSDT',
    direction: 'LONG',
    entry_price: 100,
    stop_loss: 99.62,
    tp1: 101.12,
    recommended_leverage: 10,
    status: 'WIN_10',
    close_reason: 'NET_TP_10',
    closed_price: 101.15,
    net_roi_pct: 10.3,
    closed_at: new Date(nowMs - 30_000).toISOString(),
    created_at_ms: nowMs - 120_000,
  };

  const lossRow = {
    id: 'sig_XRPUSDT_SHORT_loss_test',
    symbol: 'XRPUSDT',
    direction: 'SHORT',
    entry_price: 2.0,
    stop_loss: 2.0076,
    tp1: 1.9776,
    recommended_leverage: 10,
    status: 'LOSS_5',
    close_reason: 'NET_SL_5',
    closed_price: 2.008,
    net_roi_pct: -5.2,
    closed_at: new Date(nowMs - 20_000).toISOString(),
    created_at_ms: nowMs - 100_000,
  };

  const beRow = {
    id: 'sig_BTCUSDT_LONG_be_test',
    symbol: 'BTCUSDT',
    direction: 'LONG',
    entry_price: 90000,
    stop_loss: 89100,
    tp1: 91008,
    recommended_leverage: 10,
    status: 'BE_SL_HIT',
    signal_status: 'BE_SL_HIT',
    close_reason: 'BE_SL_HIT',
    sl_trailed_to_breakeven: true,
    peak_roi_pct: 6.5,
    net_roi_pct: -1.2,
    roi_10_hit: false,
    tp1_hit: false,
    created_at_ms: nowMs - 60_000,
  };

  const apiBe = mapSignalRowToApiSignal(beRow);
  assert.ok(apiBe);
  assert.equal(apiBe.signalStatus, 'BE_SL_HIT');
  assert.equal(apiBe.roi10Hit, false);

  const clientBe = mapSignalHistoryRowToRecord(beRow);
  assert.ok(clientBe);
  assert.equal(clientBe.signalStatus, 'CLOSED_BE');
  assert.equal(clientBe.closeReason, 'BE_SL_HIT');
  assert.equal(clientBe.roi10Hit, false);

  const tradFiRow = {
    id: 'sig_BZUSDT_SHORT_499454',
    symbol: 'BZUSDT',
    direction: 'SHORT',
    entry_price: 105,
    stop_loss: 106,
    tp1: 103.8,
    recommended_leverage: 10,
    status: 'LOSS_5',
    close_reason: 'NET_SL_5',
    created_at_ms: nowMs - 60_000,
  };
  assert.equal(mapSignalRowToApiSignal(tradFiRow), null);
  assert.equal(mapSignalHistoryRowToRecord(tradFiRow), null);

  const summary = computeSummaryFromSignalRows([winRow, lossRow, beRow, tradFiRow], nowMs);
  assert.equal(summary.totalCoins, 3);
  assert.equal(summary.gainers10Count, 1);
  assert.equal(summary.lossCount, 1);
  assert.equal(summary.beCount, 1);
  assert.equal(summary.pendingCount, 0);
  assert.equal(summary.winRatePct, 50); // 1 / (1 + 1), BE_SL_HIT excluded from denominator
  assert.equal(summary.netRoiPct, 3.9); // 10.3 + (-5.2) + (-1.2) = 3.9, BE_SL_HIT included
  assert.equal(summary.totalSignalsAllTime, 3);
});
