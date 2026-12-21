/**
 * Phase 10D — Read-Only Real-Exchange Historical OHLCV Backtest Runner
 * Fetches real klines from public Binance Futures API (Bybit / OKX fallbacks)
 * with zero Firestore writes, zero Telegram/FCM calls, and zero fabricated data.
 */

import { runHistoricalBacktest } from '../../shared/backtestEngine.mjs';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const TIMEFRAMES = ['15m', '1h'];
const LIMIT = 500;

async function fetchJson(url, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRealKlines(symbol, interval, limit = LIMIT) {
  // 1. Binance USDT-M Futures
  const binance = await fetchJson(
    `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  );
  if (Array.isArray(binance) && binance.length >= 100) {
    return {
      source: 'BINANCE_FUTURES',
      candles: binance.map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      })),
    };
  }

  // 2. Bybit V5 Linear fallback
  const bybitTf = interval === '1h' ? '60' : '15';
  const bybit = await fetchJson(
    `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${bybitTf}&limit=${Math.min(200, limit)}`
  );
  const bybitList = bybit?.result?.list;
  if (Array.isArray(bybitList) && bybitList.length >= 100) {
    return {
      source: 'BYBIT_V5_LINEAR',
      candles: bybitList
        .slice()
        .reverse()
        .map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        })),
    };
  }

  // 3. OKX V5 USDT-SWAP fallback
  const okxTf = interval === '1h' ? '1H' : '15m';
  const base = symbol.replace(/USDT$/, '');
  const okx = await fetchJson(
    `https://www.okx.com/api/v5/market/candles?instId=${base}-USDT-SWAP&bar=${okxTf}&limit=${Math.min(300, limit)}`
  );
  const okxList = okx?.data;
  if (Array.isArray(okxList) && okxList.length >= 100) {
    return {
      source: 'OKX_SWAP',
      candles: okxList
        .slice()
        .reverse()
        .map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        })),
    };
  }

  return null;
}

const results = [];
let unreachable = 0;

for (const tf of TIMEFRAMES) {
  const btcData = await fetchRealKlines('BTCUSDT', tf);
  for (const sym of SYMBOLS) {
    const data = sym === 'BTCUSDT' ? btcData : await fetchRealKlines(sym, tf);
    if (!data) {
      unreachable += 1;
      console.log(`UNREACHABLE: ${sym} ${tf} (all exchange endpoints offline/blocked)`);
      continue;
    }
    const bt = runHistoricalBacktest({
      symbol: sym,
      timeframe: tf,
      candles: data.candles,
      btcCandles: sym !== 'BTCUSDT' && btcData ? btcData.candles : [],
      policyConfig: { minConfluenceScore: 62, minPlannedRr: 2.0 },
    });
    const ov = bt.splits.overall;
    results.push({ symbol: sym, timeframe: tf, source: data.source, bars: data.candles.length, ...bt.splits, rejections: bt.rejectionCounts });
    console.log(
      `REAL_BT ${sym} [${tf}] (${data.source}, ${data.candles.length} bars) -> trades=${ov.tradeCount} win=${ov.winRatePct}% tp1=${ov.tp1RatePct}% expR=${ov.expectancyR} PF=${ov.profitFactor} maxDD=${ov.maxDrawdownPct}% avgRR=${ov.avgPlannedRr} | OOS trades=${bt.splits.outOfSample.tradeCount} OOS_win=${bt.splits.outOfSample.winRatePct}%`
    );
  }
}

if (results.length === 0) {
  console.log(`\nNETWORK_UNAVAILABLE: 0/${SYMBOLS.length * TIMEFRAMES.length} live OHLCV feeds reachable in this sandbox.`);
} else {
  console.log(`\nCOMPLETED: ${results.length} real-exchange backtests (${unreachable} unreachable).`);
}
