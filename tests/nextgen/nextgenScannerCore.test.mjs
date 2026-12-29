import test from "node:test";
import assert from "node:assert/strict";
import { validateCandles, evaluateNextGenSymbol } from "../../shared/nextgenScannerCore.mjs";

function candles(count, interval, start = 1_700_000_000_000) {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + i * 0.08 + Math.sin(i / 4) * 0.15;
    return { time: start + i * interval, open: close - 0.03, high: close + 0.2, low: close - 0.2, close, volume: 1000 + i };
  });
}

test("rejects malformed and non-monotonic candles", () => {
  const rows = candles(220, 900_000);
  rows[20].high = 1;
  assert.equal(validateCandles(rows, "15m", rows.at(-1).time + 900_000).valid, false);
});

test("rejects stale and unclosed candles", () => {
  const rows = candles(220, 900_000);
  assert.equal(validateCandles(rows, "15m", rows.at(-1).time + 900_000 + 2_000_000 + 900_000).reason, "STALE_OR_UNCLOSED_CANDLE");
});

test("accepts valid closed candle history", () => {
  const rows = candles(220, 900_000);
  assert.equal(validateCandles(rows, "15m", rows.at(-1).time + 900_000 + 1_000).valid, true);
});

test("rejects unsupported symbol before evaluating market data", () => {
  const result = evaluateNextGenSymbol({ symbol: "AAPL", candles15m: [], candles1h: [], candles4h: [], btc15m: [], btc1h: [], btc4h: [] });
  assert.equal(result.reason, "UNSUPPORTED_SYMBOL");
});

test("runs the 20-indicator engine on closed multi-timeframe histories without emitting orders", () => {
  const now = Date.now();
  const makeRecent = (count, interval) => {
    const start = now - count * interval - 2_000;
    return Array.from({ length: count }, (_, i) => {
      const close = 100 + i * 0.01 + Math.sin(i / 5) * 0.1;
      return { time: start + i * interval, open: close - 0.02, high: close + 0.15, low: close - 0.15, close, volume: 1000 + i, takerBuyBaseAssetVolume: 510 + i / 2 };
    });
  };
  const result = evaluateNextGenSymbol({
    symbol: "ETHUSDT",
    candles15m: makeRecent(220, 900_000),
    candles1h: makeRecent(220, 3_600_000),
    candles4h: makeRecent(220, 14_400_000),
    btc15m: makeRecent(220, 900_000),
    btc1h: makeRecent(220, 3_600_000),
    btc4h: makeRecent(220, 14_400_000),
    now,
  });
  assert.equal(Array.isArray(result.evaluations), true);
  assert.equal(result.evaluations.length, 2);
  assert.equal(typeof result.qualified, "boolean");
  for (const candidate of result.candidates || []) {
    assert.ok(["LONG", "SHORT"].includes(candidate.direction));
    assert.ok(candidate.stopLoss > 0 && candidate.tp1 > 0 && candidate.tp2 > 0 && candidate.tp3 > 0);
    assert.ok(candidate.leverage <= 5);
  }
});
