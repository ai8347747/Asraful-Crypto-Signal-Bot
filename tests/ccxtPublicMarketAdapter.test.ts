import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePublicTicker } from '../src/research/ccxtPublicMarketAdapter.ts';

test('normalizes a fresh USDT perpetual ticker without changing quote volume units', () => {
  const result = normalizePublicTicker(
    'binanceusdm',
    { symbol: 'BTC/USDT:USDT', base: 'BTC', quote: 'USDT', settle: 'USDT', swap: true, active: true },
    { last: 65000, quoteVolume: 123456789, percentage: 2.5, timestamp: 1_700_000_000_000 },
    1_700_000_010_000,
  );

  assert.ok(result);
  assert.equal(result.symbol, 'BTCUSDT');
  assert.equal(result.quoteVolume24h, 123456789);
  assert.equal(result.stale, false);
});

test('rejects spot, non-USDT-settled and inactive markets', () => {
  const ticker = { last: 10, quoteVolume: 1000, timestamp: 1_700_000_000_000 };
  assert.equal(
    normalizePublicTicker('bybit', { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', swap: false }, ticker),
    null,
  );
  assert.equal(
    normalizePublicTicker('okx', { symbol: 'BTC/USD:BTC', base: 'BTC', quote: 'USD', settle: 'BTC', swap: true }, ticker),
    null,
  );
  assert.equal(
    normalizePublicTicker('okx', { symbol: 'BTC/USDT:USDT', base: 'BTC', quote: 'USDT', settle: 'USDT', swap: true, active: false }, ticker),
    null,
  );
});

test('marks missing and stale timestamps so downstream gates can reject them', () => {
  const market = { symbol: 'ETH/USDT:USDT', base: 'ETH', quote: 'USDT', settle: 'USDT', swap: true };
  const noTimestamp = normalizePublicTicker('binanceusdm', market, { last: 3000 }, 1_700_000_000_000);
  const stale = normalizePublicTicker('binanceusdm', market, { last: 3000, timestamp: 1_699_999_000_000 }, 1_700_000_000_000);
  assert.equal(noTimestamp?.stale, true);
  assert.equal(stale?.stale, true);
});

test('rejects invalid prices and does not fabricate quote volume', () => {
  const market = { symbol: 'SOL/USDT:USDT', base: 'SOL', quote: 'USDT', settle: 'USDT', swap: true };
  assert.equal(normalizePublicTicker('bybit', market, { last: 0 }), null);
  const result = normalizePublicTicker('bybit', market, { last: 100, quoteVolume: Number.NaN });
  assert.equal(result?.quoteVolume24h, null);
});
