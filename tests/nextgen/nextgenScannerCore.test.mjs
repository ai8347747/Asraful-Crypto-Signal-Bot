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
