import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSignalDeepLink,
  buildTelegramMessageLink,
  extractUrlDeepLinkParams,
  formatDisplaySignalId,
  formatServerBotTelegramMessage,
  matchesDeepLinkSignalId,
} from '../src/utils/telegramDeepLink.ts';
import {
  buildFirestoreSignalCreatePayload,
  buildFirestoreSignalUpdatePatch,
  mapFirestoreDocToSignal,
} from '../src/services/firestoreSignalsSync.ts';
import type { CentralSignalRecord } from '../src/utils/signalCenterStore.ts';

test('formatServerBotTelegramMessage formats single +10% Net ROI closed TP alert (no TP2/BE trailing), New, BE close, and SL templates', () => {
  const baseUrl = 'https://ais-pre-example.run.app';

  const tpClosed = formatServerBotTelegramMessage({
    event: 'TP2_HIT',
    id: 'cloud_ARIAUSDT_SHORT_102',
    symbol: 'ARIAUSDT',
    timeframe: '15m',
    direction: 'SHORT',
    leverage: 4,
    entryPrice: 0.1758,
    stopLoss: 0.1758,
    targetPrice: 0.1714,
    roiPct: 10.0,
    slTrailedToBreakeven: true,
    baseUrl,
  });

  assert.equal(tpClosed.displayId, '#SIG-102');
  assert.equal(tpClosed.signalUrl, `${baseUrl}/?tab=signals&signalId=cloud_ARIAUSDT_SHORT_102`);
  assert.ok(tpClosed.html.includes('Asraful Crypto Signal'));
  assert.ok(tpClosed.html.includes('Source: 24/7 Server Bot'));
  assert.ok(tpClosed.html.includes(`<a href="${tpClosed.signalUrl.replace(/&/g, '&amp;')}"><b>#SIG-102</b></a>`));
  assert.ok(tpClosed.html.includes('TP HIT (+10% Net ROI — Trade Closed) — ARIA/USDT'));
  assert.ok(!tpClosed.html.includes('TP2 HIT'));
  assert.ok(!tpClosed.html.includes('Moved to BE'));
  assert.ok(tpClosed.html.includes('15m • SHORT 4x'));
  assert.ok(tpClosed.html.includes('$0.17580'));
  assert.ok(tpClosed.html.includes('$0.17140'));
  assert.ok(tpClosed.html.includes('+10.00% Net ROI'));
  assert.ok(tpClosed.html.includes('WIN_10 (Locked &amp; Closed Permanently)'));
  assert.deepEqual(tpClosed.replyMarkup, {
    inline_keyboard: [[{ text: '📊 Open Signal in App', url: tpClosed.signalUrl }]],
  });

  for (const event of ['NEW_SIGNAL', 'TP1_HIT', 'BE_ACTIVATED', 'SL_HIT'] as const) {
    const res = formatServerBotTelegramMessage({
      event,
      id: 'srv_SOLUSDT_LONG_499348',
      symbol: 'SOLUSDT',
      timeframe: '15m',
      direction: 'LONG',
      leverage: 10,
      entryPrice: 150.25,
      stopLoss: 148.5,
      tp1: 151.75,
      tp2: 153.5,
      confidence: 84,
      signalTier: 'SNIPER',
      maxFavorableExcursionPct: 1.4,
      baseUrl,
    });
    assert.ok(res.html.includes('Asraful Crypto Signal'), `${event} missing bot name`);
    assert.ok(res.html.includes('Source: 24/7 Server Bot'), `${event} missing source tag`);
    assert.ok(res.html.includes(`<a href="${res.signalUrl.replace(/&/g, '&amp;')}"><b>#SIG-499348</b></a>`), `${event} missing clickable signal link`);
    assert.equal(res.replyMarkup.inline_keyboard[0][0].text, '📊 Open Signal in App');
    assert.equal(res.replyMarkup.inline_keyboard[0][0].url, res.signalUrl);
  }
});

test('buildTelegramMessageLink and follow-up templates link back to original Telegram message for public and private channels', () => {
  // Public channel with @ prefix
  assert.equal(
    buildTelegramMessageLink({ telegramMessageId: 456, chatId: '@asrafulsignals' }),
    'https://t.me/asrafulsignals/456'
  );
  // Explicit channelUsername overrides numeric chatId
  assert.equal(
    buildTelegramMessageLink({
      telegramMessageId: 456,
      chatId: '-1001987654321',
      channelUsername: '@AsrafulCrypto',
    }),
    'https://t.me/AsrafulCrypto/456'
  );
  // Private channel strips -100 prefix
  assert.equal(
    buildTelegramMessageLink({ telegramMessageId: 789, chatId: '-1001987654321' }),
    'https://t.me/c/1987654321/789'
  );
  // Missing messageId returns null
  assert.equal(buildTelegramMessageLink({ telegramMessageId: undefined, chatId: '-1001987654321' }), null);

  const followUp = formatServerBotTelegramMessage({
    event: 'TP1_HIT',
    id: 'SIG-102',
    symbol: 'ARIAUSDT',
    timeframe: '15m',
    direction: 'SHORT',
    leverage: 4,
    entryPrice: 0.1758,
    stopLoss: 0.1758,
    targetPrice: 0.1714,
    roiPct: 10.0,
    slTrailedToBreakeven: true,
    telegramMessageId: 789,
    chatId: '-1001987654321',
    baseUrl: 'https://ais-pre-example.run.app',
  });

  assert.equal(followUp.telegramMsgUrl, 'https://t.me/c/1987654321/789');
  assert.ok(followUp.html.includes('Asraful Crypto Signal'));
  assert.ok(followUp.html.includes('Source: 24/7 Server Bot'));
  assert.ok(followUp.html.includes('<a href="https://t.me/c/1987654321/789"><b>#SIG-102</b></a>'));
  assert.deepEqual(followUp.replyMarkup.inline_keyboard[0], [
    { text: '🔼 View Original Signal in Telegram', url: 'https://t.me/c/1987654321/789' },
  ]);
  assert.deepEqual(followUp.replyMarkup.inline_keyboard[1], [
    {
      text: '📊 Open Signal in App',
      url: 'https://ais-pre-example.run.app/?tab=signals&signalId=SIG-102',
    },
  ]);
});

test('extractUrlDeepLinkParams and matchesDeepLinkSignalId handle URL query params cleanly', () => {
  const parsed = extractUrlDeepLinkParams('?tab=signals&signalId=cloud_ARIAUSDT_SHORT_102');
  assert.equal(parsed.tab, 'signals');
  assert.equal(parsed.signalId, 'cloud_ARIAUSDT_SHORT_102');

  assert.equal(matchesDeepLinkSignalId('cloud_ARIAUSDT_SHORT_102', 'cloud_ARIAUSDT_SHORT_102'), true);
  assert.equal(matchesDeepLinkSignalId('cloud_ARIAUSDT_SHORT_102', '#SIG-102'), true);
  assert.equal(matchesDeepLinkSignalId('cloud_ARIAUSDT_SHORT_102', 'SIG-102'), true);
  assert.equal(matchesDeepLinkSignalId('cloud_ARIAUSDT_SHORT_102', 'cloud_OTHER_999'), false);
  assert.equal(formatDisplaySignalId('sig_abc_xyz'), formatDisplaySignalId('sig_abc_xyz'));
  assert.equal(
    buildSignalDeepLink('a b', { tab: 'portfolio', baseUrl: 'https://example.com/' }),
    'https://example.com/?tab=portfolio&signalId=a%20b'
  );
});

test('Firestore signal sync preserves telegramMessageId and all 5 duplicate-alert boolean flags', () => {
  const signal: CentralSignalRecord = {
    id: 'cloud_ARIAUSDT_SHORT_102',
    symbol: 'ARIAUSDT',
    exchange: 'Binance Futures',
    direction: 'SHORT',
    confidence: 82,
    entryPrice: 0.1758,
    entryZone: '0.17580',
    recommendedLeverage: 4,
    marginMode: 'CROSS',
    stopLoss: 0.1758,
    tp1: 0.1714,
    tpTargets: [],
    riskRewardRatio: '1:2.0',
    estimatedFeesUsdt: 0,
    createdAt: 1_766_000_000_000,
    telegramStatus: 'SENT',
    telegramMessageId: 7742,
    newAlertSent: true,
    tp1AlertSent: true,
    tp2AlertSent: false,
    beAlertSent: true,
    slAlertSent: false,
    signalStatus: 'TP HIT',
    source: 'CLOUD_SCANNER',
    slTrailedToBreakeven: true,
  };

  const created = buildFirestoreSignalCreatePayload(
    signal,
    signal.id,
    'server_scanner_bot',
    'TP HIT',
    'SENT',
    'TS'
  );
  assert.equal(created.telegramMessageId, 7742);
  assert.equal(created.newAlertSent, true);
  assert.equal(created.tp1AlertSent, true);
  assert.equal(created.beAlertSent, true);

  // Merge patch must never revert previously-true alert flags back to false
  const patched = buildFirestoreSignalUpdatePatch(
    { ...signal, newAlertSent: false, tp1AlertSent: false, tp2AlertSent: true },
    'TP HIT',
    'SENT',
    { telegramMessageId: 7742, newAlertSent: true, tp1AlertSent: true, beAlertSent: true },
    'TS2'
  );
  assert.equal(patched.telegramMessageId, 7742);
  assert.equal(patched.newAlertSent, true);
  assert.equal(patched.tp1AlertSent, true);
  assert.equal(patched.tp2AlertSent, true);
  assert.equal(patched.beAlertSent, true);

  const hydrated = mapFirestoreDocToSignal(signal.id, {
    ...created,
    tp2AlertSent: true,
    createdAt: 1_766_000_000_000,
  });
  assert.equal(hydrated.telegramMessageId, 7742);
  assert.equal(hydrated.messageId, 7742);
  assert.equal(hydrated.newAlertSent, true);
  assert.equal(hydrated.tp1AlertSent, true);
  assert.equal(hydrated.tp2AlertSent, true);
  assert.equal(hydrated.beAlertSent, true);
  assert.equal(hydrated.slAlertSent, false);
});
