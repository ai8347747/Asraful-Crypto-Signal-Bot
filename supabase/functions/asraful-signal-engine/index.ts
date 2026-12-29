// ASRAFUL NEXTGEN — 20-indicator multi-timeframe shadow scanner.
// Generates and records diagnostics only. It never writes trading signals,
// sends Telegram messages, or places exchange orders.
import { createClient } from "npm:@supabase/supabase-js@2";
import { evaluateNextGenSymbol } from "../../../shared/nextgenScannerCore.mjs";

const VERSION = "nextgen-shadow-0.2.0";
const BINANCE = "https://fapi.binance.com";
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type",
};

function response(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: cors });
}

async function fetchJson(path: string, timeoutMs = 9000) {
  const res = await fetch(`${BINANCE}${path}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`BINANCE_HTTP_${res.status}`);
  return await res.json();
}

async function getCandles(symbol: string, interval: string) {
  const rows = await fetchJson(`/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=230`);
  if (!Array.isArray(rows)) throw new Error("INVALID_KLINE_RESPONSE");
  const now = Date.now();
  return rows
    .filter((r: any) => Array.isArray(r) && Number(r[6]) < now)
    .map((r: any) => ({
      time: Number(r[0]), open: Number(r[1]), high: Number(r[2]),
      low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]),
      takerBuyBaseAssetVolume: Number(r[9]),
    }));
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return output;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return response({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return response({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, 503);

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const { error: startError } = await db.from("asraful_engine_runs").insert({
    id: runId, engine_version: VERSION, run_mode: "SHADOW", status: "STARTED", started_at: startedAt,
  });
  if (startError) return response({ ok: false, error: "RUN_LOG_START_FAILED" }, 503);

  try {
    const [tickers, exchangeInfo, btc15m, btc1h, btc4h] = await Promise.all([
      fetchJson("/fapi/v1/ticker/24hr"),
      fetchJson("/fapi/v1/exchangeInfo"),
      getCandles("BTCUSDT", "15m"),
      getCandles("BTCUSDT", "1h"),
      getCandles("BTCUSDT", "4h"),
    ]);
    if (!Array.isArray(tickers) || !Array.isArray(exchangeInfo?.symbols)) throw new Error("INVALID_EXCHANGE_METADATA");

    const filters = new Map<string, number>();
    for (const item of exchangeInfo.symbols) {
      const priceFilter = item.filters?.find((f: any) => f.filterType === "PRICE_FILTER");
      filters.set(item.symbol, Number(priceFilter?.tickSize) || 0);
    }

    const eligible = tickers
      .filter((t: any) => typeof t?.symbol === "string" &&
        /^[A-Z0-9]{2,14}USDT$/.test(t.symbol) &&
        Number(t.quoteVolume) >= 1_000_000 &&
        Number(t.lastPrice) > 0 &&
        exchangeInfo.symbols.some((s: any) => s.symbol === t.symbol && s.status === "TRADING" && s.contractType === "PERPETUAL"))
      .sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 8);

    const results = await mapLimit(eligible, 3, async (ticker: any) => {
      try {
        const [candles15m, candles1h, candles4h] = await Promise.all([
          getCandles(ticker.symbol, "15m"),
          getCandles(ticker.symbol, "1h"),
          getCandles(ticker.symbol, "4h"),
        ]);
        const evaluation = evaluateNextGenSymbol({
          symbol: ticker.symbol, candles15m, candles1h, candles4h,
          btc15m, btc1h, btc4h, tickSize: filters.get(ticker.symbol) || 0,
        });
        return {
          symbol: ticker.symbol,
          quoteVolume24h: Number(ticker.quoteVolume),
          lastPrice: Number(ticker.lastPrice),
          qualified: evaluation.qualified,
          candidates: evaluation.candidates || [],
          evaluations: evaluation.evaluations || [],
          rejection: evaluation.reason || null,
        };
      } catch (error) {
        return { symbol: ticker.symbol, qualified: false, candidates: [], error: error instanceof Error ? error.message.slice(0, 100) : "SYMBOL_SCAN_FAILED" };
      }
    });

    const candidates = results.flatMap((r: any) => r.candidates || []);
    const diagnostics = {
      exchange: "Binance USD-M Futures",
      mode: "SHADOW",
      timeframe_plan: ["15m", "1h"],
      higher_timeframe_confirmation: ["1h", "4h"],
      indicator_config_version: "10.0.0",
      symbols_seen: tickers.length,
      liquid_perpetuals_selected: eligible.length,
      symbols_evaluated: results.length,
      qualified_candidates: candidates.length,
      signal_generation_enabled: false,
      signal_persistence_enabled: false,
      telegram_dispatch_enabled: false,
      auto_execution_enabled: false,
      candidates: candidates.slice(0, 20),
      symbol_results: results.map(({ symbol, qualified, evaluations, rejection, error }: any) => ({
        symbol, qualified, evaluations, rejection, error: error || null,
      })),
      completed_at: new Date().toISOString(),
    };
    const { error: finishError } = await db.from("asraful_engine_runs").update({
      status: "OK", finished_at: new Date().toISOString(),
      symbols_seen: tickers.length, symbols_evaluated: results.length,
      candidates_observed: candidates.length, diagnostics,
    }).eq("id", runId);
    if (finishError) throw new Error("RUN_LOG_FINISH_FAILED");

    return response({
      ok: true, run_id: runId, engine_version: VERSION, mode: "SHADOW",
      symbols_evaluated: results.length, qualified_candidates: candidates.length,
      signal_generation: "SHADOW_ONLY", telegram: "OFF", auto_trading: "OFF",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message.slice(0, 120) : "UNKNOWN_ERROR";
    await db.from("asraful_engine_runs").update({
      status: "FAILED", finished_at: new Date().toISOString(), error_code: code,
    }).eq("id", runId);
    return response({ ok: false, run_id: runId, error: code }, 502);
  }
});
