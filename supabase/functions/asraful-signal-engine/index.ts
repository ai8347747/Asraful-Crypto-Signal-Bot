// ASRAFUL NEXTGEN — isolated scanner foundation.
// Shadow-only market-data health probe. It intentionally creates NO trading signals,
// sends NO Telegram messages, and places NO exchange orders.
import { createClient } from "npm:@supabase/supabase-js@2";

const VERSION = "nextgen-shadow-foundation-0.1.0";
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return Response.json({ ok: false, error: "METHOD_NOT_ALLOWED" }, { status: 405, headers: cors });

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return Response.json({ ok: false, error: "SUPABASE_NOT_CONFIGURED" }, { status: 503, headers: cors });

  const db = createClient(url, key, { auth: { persistSession: false } });
  const id = crypto.randomUUID();
  const started = new Date().toISOString();
  await db.from("asraful_engine_runs").insert({
    id, engine_version: VERSION, run_mode: "SHADOW", status: "STARTED", started_at: started
  });

  try {
    const response = await fetch("https://fapi.binance.com/fapi/v1/ticker/24hr", {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("BINANCE_MARKET_DATA_HTTP_" + response.status);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("INVALID_MARKET_DATA");

    const symbols = rows.filter((r: any) =>
      typeof r?.symbol === "string" &&
      /^[A-Z0-9]{2,14}USDT$/.test(r.symbol) &&
      Number(r?.quoteVolume) >= 1_000_000 &&
      Number(r?.lastPrice) > 0
    );
    const diagnostics = {
      exchange: "Binance USD-M Futures",
      timeframe_plan: ["15m", "1h"],
      mode: "SHADOW",
      signal_generation_enabled: false,
      telegram_dispatch_enabled: false,
      auto_execution_enabled: false,
      market_data_checked_at: new Date().toISOString(),
      note: "Market-data connectivity probe only; no strategy evaluation or signal publication."
    };
    const { error } = await db.from("asraful_engine_runs").update({
      status: "OK",
      finished_at: new Date().toISOString(),
      symbols_seen: rows.length,
      symbols_evaluated: symbols.length,
      candidates_observed: 0,
      diagnostics
    }).eq("id", id);
    if (error) throw new Error("RUN_LOG_WRITE_FAILED");

    return Response.json({
      ok: true, run_id: id, engine_version: VERSION, mode: "SHADOW",
      symbols_seen: rows.length, eligible_liquid_symbols: symbols.length,
      signal_generation: "NOT_IMPLEMENTED", telegram: "OFF", auto_trading: "OFF"
    }, { headers: cors });
  } catch (error) {
    const code = error instanceof Error ? error.message.slice(0, 120) : "UNKNOWN_ERROR";
    await db.from("asraful_engine_runs").update({
      status: "FAILED", finished_at: new Date().toISOString(), error_code: code
    }).eq("id", id);
    return Response.json({ ok: false, run_id: id, error: code }, { status: 502, headers: cors });
  }
});
