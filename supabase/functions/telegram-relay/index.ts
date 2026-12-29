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

function jsonResponse(data: Record<string, unknown>, status = 200): Response {
  return Response.json(data, { status, headers: corsHeaders });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  const relaySecret = Deno.env.get("TELEGRAM_RELAY_SECRET") || "";
  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID") || "";
  if (!relaySecret || !botToken || !chatId) {
    console.error("Telegram relay configuration missing", {
      relaySecret: Boolean(relaySecret),
      botToken: Boolean(botToken),
      chatId: Boolean(chatId),
    });
    return jsonResponse({ ok: false, error: "TELEGRAM_RELAY_NOT_CONFIGURED" }, 503);
  }

  const relayHeader = req.headers.get("x-relay-secret") || "";
  const authorization = req.headers.get("authorization") || "";
  const bearerSecret = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  const supplied = relayHeader || bearerSecret;
  if (!supplied || !safeEqual(supplied, relaySecret)) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  let body: { text?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const message = typeof body.text === "string" ? body.text.trim() : "";
  if (!message || message.length > 4000) {
    return jsonResponse({ ok: false, error: "TEXT_REQUIRED_MAX_4000_CHARS" }, 400);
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
      signal: AbortSignal.timeout(10000),
    });

    let result: { ok?: boolean; description?: string; error_code?: number; result?: { message_id?: number } } | null = null;
    try {
      result = await response.json();
    } catch {
      console.error("Telegram returned a non-JSON response", { status: response.status });
    }

    if (!response.ok || !result?.ok || !result?.result?.message_id) {
      const telegramDescription = typeof result?.description === "string"
        ? result.description.slice(0, 300)
        : "Telegram returned an unexpected response";
      console.error("Telegram sendMessage failed", {
        httpStatus: response.status,
        telegramErrorCode: result?.error_code ?? null,
        description: telegramDescription,
      });
      return jsonResponse({
        ok: false,
        error: "TELEGRAM_SEND_FAILED",
        telegram_status: response.status,
        telegram_error_code: result?.error_code ?? null,
        telegram_description: telegramDescription,
      }, 502);
    }

    return jsonResponse({ ok: true, message_id: Number(result.result.message_id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown network error";
    console.error("Telegram network request failed", message.slice(0, 300));
    return jsonResponse({ ok: false, error: "TELEGRAM_NETWORK_ERROR" }, 502);
  }
});
