import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  getTelegramConfigFromStorage,
  saveTelegramConfigToStorage,
  sendStaleTradeTelegramAlert,
  sendTelegramAlert,
} from '../src/utils/telegramNotifier.ts';
import {
  dispatchTelegramQueueItem,
  dispatchTelegramSignal,
} from '../src/utils/telegramAutoDispatcher.ts';
import { mapSignalHistoryRowToRecord } from '../src/services/supabaseSync.ts';
import { mergeSignalsById, type CentralSignalRecord } from '../src/utils/signalCenterStore.ts';

function makeSignal(overrides: Partial<CentralSignalRecord> = {}): CentralSignalRecord {
  return {
    id: 'sig_BTCUSDT_15M_LONG_500000',
    symbol: 'BTCUSDT',
    exchange: 'Binance Futures',
    direction: 'LONG',
    confidence: 85,
    entryPrice: 95000,
    entryZone: '95000',
    recommendedLeverage: 5,
    marginMode: 'CROSS',
    stopLoss: 94050,
    tp1: 96900,
    tpTargets: [],
    riskRewardRatio: '1:2.00',
    estimatedFeesUsdt: 0,
    createdAt: Date.now(),
    telegramStatus: 'PENDING',
    signalStatus: 'ACTIVE',
    ...overrides,
  };
}

test('Frontend Telegram auto-send, PENDING flushes, and stale trade alerts are permanently disabled', async () => {
  const store = new Map<string, string>();
  const origLs = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    saveTelegramConfigToStorage({
      botToken: '123456:TESTTOKEN',
      chatId: '-1001234567890',
      autoBroadcastEnabled: true,
      minConfidence: 80,
    });
    const cfg = getTelegramConfigFromStorage();
    assert.equal(cfg.autoBroadcastEnabled, false);
    assert.equal(store.get('autoBroadcastEnabled'), 'false');
    assert.equal(store.get('asraful_tg_auto'), 'false');

    const freshPending = makeSignal({ telegramStatus: 'PENDING', createdAt: Date.now() });
    const autoAttempt = await sendTelegramAlert(freshPending, { forceManual: false });
    assert.equal(autoAttempt.success, false);

    const manualPending = await sendTelegramAlert(freshPending, { forceManual: true });
    assert.equal(manualPending.success, false);

    const alreadySent = await sendTelegramAlert(
      makeSignal({ telegramStatus: 'SENT', newAlertSent: true, telegramMessageId: 42 }),
      { forceManual: true },
    );
    assert.equal(alreadySent.success, false);

    const staleRes = await sendStaleTradeTelegramAlert(freshPending, 'stale test');
    assert.equal(staleRes.success, false);

    const realQueueRes = await dispatchTelegramQueueItem(
      {
        id: 'sig_BTCUSDT_15M_LONG_500000',
        symbol: 'BTCUSDT',
        direction: 'LONG',
        confidence: 85,
        message: 'test',
        status: 'PENDING',
        retryCount: 0,
        createdAt: Date.now(),
      },
      '123456:TESTTOKEN',
      '-1001234567890',
    );
    assert.equal(realQueueRes.success, false);

    const signalDispatchRes = await dispatchTelegramSignal(
      {
        signalId: freshPending.id,
        symbol: 'BTCUSDT',
        exchange: 'BINANCE',
        timeframe: '15M',
        direction: 'LONG',
        entryMin: 94950,
        entryMax: 95050,
        stopLoss: 94050,
        marginMode: 'CROSS',
        leverage: 5,
        tpTargets: [{ level: 1, price: 96900, profitPct: 2, leveragedRoiPct: 10, netProfitUsdt: 10 }],
        riskRewardRatio: '1:2.00',
        estimatedFeesUsdt: 0.1,
        estimatedRiskUsdt: 5,
        estimatedProfitUsdt: 10,
        aiConsensus: '5/5',
        confidence: 85,
        timestamp: Date.now(),
      },
      '123456:TESTTOKEN',
      '-1001234567890',
    );
    assert.equal(signalDispatchRes.success, false);
  } finally {
    (globalThis as any).localStorage = origLs;
  }
});

test('Supabase signal mapper and mergeSignalsById preserve PENDING unless SENT and latch SENT monotonically', () => {
  const nowMs = Date.now();
  const pendingMapped = mapSignalHistoryRowToRecord({
    id: 'sig_ETHUSDT_15M_LONG_500001',
    symbol: 'ETHUSDT',
    direction: 'LONG',
    entry_price: 3000,
    stop_loss: 2970,
    tp1: 3060,
    recommended_leverage: 5,
    status: 'PENDING',
    signal_status: 'ACTIVE',
    created_at_ms: nowMs,
  });
  assert.ok(pendingMapped);
  assert.equal(pendingMapped.telegramStatus, 'PENDING');

  const sentSig = makeSignal({
    id: 'sig_ETHUSDT_15M_LONG_500001',
    symbol: 'ETHUSDT',
    telegramStatus: 'SENT',
    newAlertSent: true,
    telegramMessageId: 999,
    createdAt: nowMs,
  });
  const stalePendingSig = makeSignal({
    id: 'sig_ETHUSDT_15M_LONG_500001',
    symbol: 'ETHUSDT',
    telegramStatus: 'PENDING',
    newAlertSent: false,
    createdAt: nowMs,
  });
  const merged = mergeSignalsById([sentSig], [stalePendingSig]);
  assert.equal(merged[0].telegramStatus, 'SENT');
  assert.equal(merged[0].newAlertSent, true);
  assert.equal(merged[0].telegramMessageId, 999);
});

test('Express server delegates Telegram alerts & telegram_status and swift-function enforces atomic claim & age guards', () => {
  const serverSrc = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.ok(serverSrc.includes("app.post('/api/telegram/send'"));
  assert.ok(serverSrc.includes('Express/frontend signal Telegram dispatch is disabled'));
  assert.ok(serverSrc.includes('Express Telegram queue-signal is disabled'));
  assert.ok(serverSrc.includes('const startTelegramQueueLoop = (): NodeJS.Timeout | null => null;'));

  const workerSrc = fs.readFileSync(new URL('../serverScannerWorker.ts', import.meta.url), 'utf8');
  assert.ok(workerSrc.includes('EXPRESS_TELEGRAM_NOTIFICATIONS_ENABLED'));
  assert.ok(workerSrc.includes('delete row.telegram_status'));

  const swiftSrc = fs.readFileSync(new URL('../supabase/functions/swift-function/index.ts', import.meta.url), 'utf8');
  assert.ok(swiftSrc.includes('MIN_PAIR_VOLUME_24H_USD = 1_000_000'));
  assert.ok(swiftSrc.includes('let maxPairs = 215;'));
  assert.ok(swiftSrc.includes('MAX_NEW_SIGNAL_ALERT_AGE_MS'));
  assert.ok(swiftSrc.includes('claimAndSendNewSignalTelegram'));
  assert.ok(swiftSrc.includes('telegram_status: "SENDING"'));
  assert.ok(swiftSrc.includes('.select("id, symbol, direction, timeframe'));
  assert.ok(swiftSrc.includes('.in("signal_status", ["ACTIVE", "PENDING"])'));

  const classicSrc = fs.readFileSync(new URL('../supabase/functions/classic-scanner/index.ts', import.meta.url), 'utf8');
  assert.ok(classicSrc.includes('MIN_PAIR_VOLUME_24H_USD = 1_000_000'));
  assert.ok(classicSrc.includes('let maxPairs = 215;'));
});
