export interface TelegramTestResult {
  tokenVerified: boolean;
  chatIdVerified: boolean;
  permissionsVerified: boolean;
  apiResponseOk: boolean;
  deliveryStatus: 'SUCCESS' | 'FAILED' | 'NOT CONFIGURED';
  timestamp: string;
  botUsername?: string;
  errorMessage?: string;
}

export async function runTelegramLiveConnectionTest(botToken: string, chatId: string): Promise<TelegramTestResult> {
  const timestamp = new Date().toISOString();
  const cleanToken = (botToken || '').trim();
  const cleanChatId = (chatId || '').trim();

  if (!cleanToken || !cleanChatId) {
    return {
      tokenVerified: false,
      chatIdVerified: false,
      permissionsVerified: false,
      apiResponseOk: false,
      deliveryStatus: 'NOT CONFIGURED',
      timestamp,
      errorMessage: 'Telegram Bot API Token or Channel Chat ID is not configured in settings.',
    };
  }

  // 1. Primary path: server-side proxy (/api/telegram/test) to avoid browser CORS/iframe blocks
  try {
    const proxyRes = await fetch('/api/telegram/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botToken: cleanToken, chatId: cleanChatId }),
    });
    const contentType = proxyRes.headers.get('content-type') || '';
    if (proxyRes.ok && contentType.includes('application/json')) {
      return (await proxyRes.json()) as TelegramTestResult;
    }
  } catch {
    // Fall through to direct API call if proxy is unavailable
  }

  // 2. Fallback path: direct browser request to Telegram Bot API
  try {
    const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cleanToken)}/getMe`);
    const meData = await meRes.json();

    if (!meData.ok) {
      return {
        tokenVerified: false,
        chatIdVerified: true,
        permissionsVerified: false,
        apiResponseOk: false,
        deliveryStatus: 'FAILED',
        timestamp,
        errorMessage: `Invalid Telegram Bot Token: ${meData.description || 'Unauthorized'}`,
      };
    }

    const botUsername = meData.result?.username;
    const testMessage =
      `<b>Asraful Crypto Signal — CONNECTION VERIFIED</b>\n` +
      `🟢 Bot : <code>@${botUsername}</code>\n` +
      `📡 Engine : <b>Ultra-Fast Real-Time Tick Stream</b>\n` +
      `🕒 Time : <code>${new Date().toUTCString()}</code>\n` +
      `✅ Instant auto-forwarding is active.`;

    const sendRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(cleanToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: testMessage,
        parse_mode: 'HTML',
      }),
    });

    const sendData = await sendRes.json();

    if (!sendData.ok) {
      return {
        tokenVerified: true,
        chatIdVerified: true,
        permissionsVerified: false,
        apiResponseOk: false,
        deliveryStatus: 'FAILED',
        timestamp,
        botUsername,
        errorMessage: `Channel Broadcast Failed: ${sendData.description || 'Forbidden / Chat not found / Bot not admin'}`,
      };
    }

    return {
      tokenVerified: true,
      chatIdVerified: true,
      permissionsVerified: true,
      apiResponseOk: true,
      deliveryStatus: 'SUCCESS',
      timestamp,
      botUsername,
    };
  } catch (err: any) {
    return {
      tokenVerified: false,
      chatIdVerified: false,
      permissionsVerified: false,
      apiResponseOk: false,
      deliveryStatus: 'FAILED',
      timestamp,
      errorMessage: err.message || 'Network failure connecting to Telegram Bot API.',
    };
  }
}
