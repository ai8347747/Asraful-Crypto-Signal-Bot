import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_FUTURES_HOSTS,
  EXCHANGE_REGISTRY,
  SUPPORTED_EXCHANGE_IDS,
  decryptExchangeSecret,
  encryptExchangeSecret,
  executeSafeFuturesSignalOrder,
  getFuturesBaseUrl,
  maskSecretHint,
  type FuturesExchangeAdapter,
  type FuturesOrderRequest,
} from '../serverExchangeAdapter.ts';

test('AES-256-GCM secret encryption round-trips and masks cleanly without leaking plaintext', () => {
  const secret = 'my_super_secret_futures_api_key_9876';
  const encrypted = encryptExchangeSecret(secret);
  assert.ok(encrypted.startsWith('v1:'), 'encrypted payload should be versioned');
  assert.ok(!encrypted.includes(secret), 'encrypted payload must not contain plaintext');
  assert.equal(decryptExchangeSecret(encrypted), secret);
  assert.equal(maskSecretHint(secret), '••••9876');
  assert.equal(maskSecretHint('ab'), '••••');
  assert.equal(maskSecretHint(''), null);
});

test('all 7 exchanges enforce official HTTPS futures-only hosts and accurate passphrase flags', () => {
  assert.deepEqual([...SUPPORTED_EXCHANGE_IDS], [
    'bybit',
    'binance',
    'okx',
    'bitget',
    'gateio',
    'kucoin',
    'mexc',
  ]);

  assert.equal(EXCHANGE_REGISTRY.okx.requiresPassphrase, true);
  assert.equal(EXCHANGE_REGISTRY.bitget.requiresPassphrase, true);
  assert.equal(EXCHANGE_REGISTRY.kucoin.requiresPassphrase, true);
  assert.equal(EXCHANGE_REGISTRY.bybit.requiresPassphrase, false);
  assert.equal(EXCHANGE_REGISTRY.binance.requiresPassphrase, false);
  assert.equal(EXCHANGE_REGISTRY.gateio.requiresPassphrase, false);
  assert.equal(EXCHANGE_REGISTRY.mexc.requiresPassphrase, false);

  for (const id of SUPPORTED_EXCHANGE_IDS) {
    assert.equal(EXCHANGE_REGISTRY[id].marketType, 'FUTURES');
    for (const mode of ['TESTNET', 'LIVE'] as const) {
      const url = getFuturesBaseUrl(id, mode);
      const parsed = new URL(url);
      assert.equal(parsed.protocol, 'https:');
      assert.ok(ALLOWED_FUTURES_HOSTS.has(parsed.hostname));
    }
  }
});

test('pre-order safety gate blocks execution when kill switch is off, exchange disabled, claim exists, or position open', async () => {
  const capturedOrders: FuturesOrderRequest[] = [];
  const fakeAdapter = (): FuturesExchangeAdapter => ({
    exchange: 'bybit',
    mode: 'TESTNET',
    marketType: 'FUTURES',
    fetchBalance: async () => ({
      ok: true,
      exchange: 'bybit',
      mode: 'TESTNET',
      status: 'CONNECTED',
      balanceUsdt: 1000,
      message: 'Connected',
    }),
    getOpenPositions: async () => [],
    placeFuturesOrder: async (req) => {
      capturedOrders.push(req);
      return {
        ok: true,
        orderId: 'ord_test_1',
        exchange: 'bybit',
        mode: 'TESTNET',
        symbol: req.symbol,
        marketType: 'FUTURES',
      };
    },
    closeFuturesPosition: async (symbol) => ({
      ok: true,
      exchange: 'bybit',
      mode: 'TESTNET',
      symbol,
      marketType: 'FUTURES',
    }),
  });

  const baseInput = {
    signalId: 'sig_BTCUSDT_LONG_1001',
    symbol: 'BTCUSDT',
    direction: 'LONG' as const,
    entryPrice: 100_000,
    leverage: 5,
    exchange: 'bybit' as const,
  };

  // 1. Master Kill Switch OFF
  const r1 = await executeSafeFuturesSignalOrder(baseInput, {
    isMasterEnabled: async () => false,
    getExchangeRuntimeConfig: async () => ({
      isEnabled: true,
      mode: 'TESTNET',
      positionSizeUsdt: 50,
      maxLeverage: 5,
      credentials: { apiKey: 'k', apiSecret: 's' },
    }),
    acquireClaim: async () => ({ acquired: true, reason: 'NEW_CLAIM' }),
    hasOpenPositionForSymbol: async () => false,
    createAdapter: fakeAdapter,
  });
  assert.equal(r1.executed, false);
  assert.equal(r1.blockedReason, 'MASTER_KILL_SWITCH_PAUSED');

  // 2. Exchange disabled
  const r2 = await executeSafeFuturesSignalOrder(baseInput, {
    isMasterEnabled: async () => true,
    getExchangeRuntimeConfig: async () => ({
      isEnabled: false,
      mode: 'TESTNET',
      positionSizeUsdt: 50,
      maxLeverage: 5,
      credentials: { apiKey: 'k', apiSecret: 's' },
    }),
    acquireClaim: async () => ({ acquired: true, reason: 'NEW_CLAIM' }),
    hasOpenPositionForSymbol: async () => false,
    createAdapter: fakeAdapter,
  });
  assert.equal(r2.executed, false);
  assert.equal(r2.blockedReason, 'EXCHANGE_DISABLED');

  // 3. Duplicate signal_dispatch_claims lock
  const r3 = await executeSafeFuturesSignalOrder(baseInput, {
    isMasterEnabled: async () => true,
    getExchangeRuntimeConfig: async () => ({
      isEnabled: true,
      mode: 'TESTNET',
      positionSizeUsdt: 50,
      maxLeverage: 5,
      credentials: { apiKey: 'k', apiSecret: 's' },
    }),
    acquireClaim: async () => ({ acquired: false, reason: 'ALREADY_CLAIMED' }),
    hasOpenPositionForSymbol: async () => false,
    createAdapter: fakeAdapter,
  });
  assert.equal(r3.executed, false);
  assert.equal(r3.blockedReason, 'SIGNAL_LOCK_ALREADY_CLAIMED');

  // 4. Open position exists in trades_portfolio
  const r4 = await executeSafeFuturesSignalOrder(baseInput, {
    isMasterEnabled: async () => true,
    getExchangeRuntimeConfig: async () => ({
      isEnabled: true,
      mode: 'TESTNET',
      positionSizeUsdt: 50,
      maxLeverage: 5,
      credentials: { apiKey: 'k', apiSecret: 's' },
    }),
    acquireClaim: async () => ({ acquired: true, reason: 'NEW_CLAIM' }),
    hasOpenPositionForSymbol: async () => true,
    createAdapter: fakeAdapter,
  });
  assert.equal(r4.executed, false);
  assert.equal(r4.blockedReason, 'OPEN_POSITION_EXISTS_IN_PORTFOLIO');
  assert.equal(capturedOrders.length, 0);

  // 5. All gates pass -> executes futures order with exact +12% Net TP & -6% Net SL (at 5x, 0.10% fee = 0.50% margin)
  const r5 = await executeSafeFuturesSignalOrder(baseInput, {
    isMasterEnabled: async () => true,
    getExchangeRuntimeConfig: async () => ({
      isEnabled: true,
      mode: 'TESTNET',
      positionSizeUsdt: 50,
      maxLeverage: 5,
      credentials: { apiKey: 'k', apiSecret: 's' },
    }),
    acquireClaim: async () => ({ acquired: true, reason: 'NEW_CLAIM' }),
    hasOpenPositionForSymbol: async () => false,
    createAdapter: fakeAdapter,
  });
  assert.equal(r5.executed, true);
  assert.equal(r5.marketType, 'FUTURES');
  assert.equal(r5.tpNetPct, 12);
  assert.equal(r5.slNetPct, -6);
  assert.equal(capturedOrders.length, 1);
  // 100,000 * (1 + (12 + 0.5)/500) = 102,500; SL = 100,000 * (1 - (6 - 0.5)/500) = 98,900
  assert.equal(capturedOrders[0].tpPrice, 102500);
  assert.equal(capturedOrders[0].slPrice, 98900);
});
