// ASRAFUL CRYPTO — Dedicated Telegram Notification Relay
// Sends text to one configured chat only. No scanner, database writes, or trading.
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type, x-relay-secret",
};

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "METHOD_NOT_ALLOWED" }, { status: 405, headers: corsHeaders });
  }

  const relaySecret = Deno.env.get("TELEGRAM_RELAY_SECRET") || "";
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") || "";
  if (!relaySecret || !botToken || !chatId) {
    return Response.json({ ok: false, error: "TELEGRAM_RELAY_NOT_CONFIGURED" }, { status: 503, headers: corsHeaders });
  }

  const relayHeader = req.headers.get("x-relay-secret") || "";
  const authorization = req.headers.get("authorization") || "";
  const bearerSecret = authorization.match(/^Bearer\\s+(.+)$/i)?.[1] || "";
  const supplied = relayHeader || bearerSecret;
  if (!supplied || !safeEqual(supplied, relaySecret)) {
    return Response.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401, headers: corsHeaders });
  }

  let body: { text?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "INVALID_JSON" }, { status: 400, headers: corsHeaders });
  }

  const message = typeof body.text === "string" ? body.text.trim() : "";
  if (!message || message.length > 4000) {
    return Response.json({ ok: false, error: "TEXT_REQUIRED_MAX_4000_CHARS" }, { status: 400, headers: corsHeaders });
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        disable_web_page_preview: true,
      }),
    });
    const result = await response.json();
    if (!response.ok || !result?.ok || !result?.result?.message_id) {
      return Response.json({ ok: false, error: "TELEGRAM_SEND_FAILED" }, { status: 502, headers: corsHeaders });
    }
    return Response.json({
      ok: true,
      message_id: Number(result.result.message_id),
    }, { status: 200, headers: corsHeaders });
  } catch {
    return Response.json({ ok: false, error: "TELEGRAM_NETWORK_ERROR" }, { status: 502, headers: corsHeaders });
  }
});
