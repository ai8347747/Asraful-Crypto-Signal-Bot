import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeDomOrderBook,
  applyShadowTrailingAndSlTp,
  buildClusterChartBundle,
  calculateRiskBasedLot,
  calculateRrTakeProfit,
  calculateSafeTakeProfit,
  DEFAULT_ALERT_RULES,
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_DOM_CONFIG,
  DEFAULT_HOTKEYS,
  DEFAULT_NOTIFICATION_SCHEDULE,
  evaluateOrderflowAlertRules,
  formatAxisTimestamp,
  formatClusterVolume,
  isWithinNotificationSchedule,
  partialCloseShadowOrder,
  parseWorkspaceTemplate,
  resolveNearbyLevelSl,
  sanitizeAuthorLink,
  serializeWorkspaceTemplate,
  type OrderflowCandleWithTaker,
  type ShadowOrder,
} from '../src/utils/deltaRiverEngine.ts';
import {
  DEFAULT_DELTARIVER_FEATURE_FLAGS,
  DELTARIVER_SAFETY_LOCK,
} from '../src/utils/deltaRiverFeatureFlags.ts';
import {
  computeAuditSummary,
  DELTARIVER_AUDIT_INVENTORY,
} from '../src/utils/deltaRiverAuditInventory.ts';
import type { AggTradeTick, OrderflowCandleInput } from '../src/utils/orderflowFootprintEngine.ts';

function makeSampleCandles(count = 24): OrderflowCandleWithTaker[] {
  const baseTs = Date.UTC(2026, 2, 1, 0, 0, 0);
  const out: OrderflowCandleWithTaker[] = [];
  let price = 60000;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = open + (i % 3 === 0 ? -120 : 160);
    const high = Math.max(open, close) + 90;
    const low = Math.min(open, close) - 80;
    out.push({
      time: baseTs + i * 900_000,
      open,
      high,
      low,
      close,
      volume: 120 + i * 5,
      takerBuyVolume: (120 + i * 5) * (close >= open ? 0.65 : 0.35),
    });
    price = close;
  }
  return out;
}

test('DeltaRiver Safety Lock & Indicator-Free Policy enforced', () => {
  assert.equal(DELTARIVER_SAFETY_LOCK.shadowModeEnforced, false);
  assert.equal(DELTARIVER_SAFETY_LOCK.liveAutoExecutionDisabled, true);
  assert.equal(DELTARIVER_SAFETY_LOCK.standaloneIndicatorsExcluded, true);
  assert.equal(DELTARIVER_SAFETY_LOCK.goshaSubscriptionRequired, false);
  assert.equal(DELTARIVER_SAFETY_LOCK.frontendTelegramAutoSendDisabled, true);
  assert.equal(DEFAULT_DELTARIVER_FEATURE_FLAGS.nativeTerminalEnabled, true);

  // Static audit ensuring no standalone indicator formulas exist inside deltaRiverEngine.ts
  const engineSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/deltaRiverEngine.ts'), 'utf8');
  for (const forbidden of ['computeRsi', 'calculateMacd', 'calculateAtr', 'bollingerBands', 'stochasticOscillator']) {
    assert.equal(engineSrc.includes(forbidden), false, `Forbidden standalone indicator symbol detected: ${forbidden}`);
  }
});

test('Cluster Chart Bundle computes cells, Bar POC, Stacked Imbalances, Volume Profiles, D1/W1 POCs, and Big Trades', () => {
  const candles = makeSampleCandles(24);
  const lastBar = candles[candles.length - 1];
  // Construct real aggTrades in the last bar triggering stacked buy imbalances + Big Trade
  const trades: AggTradeTick[] = [];
  for (let lvl = 0; lvl < 5; lvl++) {
    const px = lastBar.low + lvl * 35;
    trades.push({
      id: `buy_${lvl}`,
      price: px,
      qty: 1.5,
      quoteQty: 90_000,
      time: lastBar.time + 10_000 + lvl * 1000,
      isBuyerMaker: false,
    });
    trades.push({
      id: `sell_${lvl}`,
      price: px,
      qty: 0.05,
      quoteQty: 3_000,
      time: lastBar.time + 10_500 + lvl * 1000,
      isBuyerMaker: true,
    });
  }

  const d1Candles: OrderflowCandleInput[] = [
    { time: lastBar.time - 2 * 86_400_000, open: 59000, high: 61000, low: 58500, close: 60200, volume: 25000 },
    { time: lastBar.time - 86_400_000, open: 60200, high: 61500, low: 59800, close: 61100, volume: 21000 },
  ];
  const w1Candles: OrderflowCandleInput[] = [
    { time: lastBar.time - 2 * 604_800_000, open: 56000, high: 62000, low: 55000, close: 60500, volume: 120000 },
    { time: lastBar.time - 604_800_000, open: 60500, high: 63000, low: 59000, close: 62100, volume: 105000 },
  ];

  // Inject one corrupted candle to verify data integrity filter
  const corrupted: OrderflowCandleWithTaker = {
    time: lastBar.time + 900_000,
    open: 100,
    high: 90,
    low: 110,
    close: -5,
    volume: 10,
  };

  const bundle = buildClusterChartBundle({
    rawCandles: [...candles, corrupted],
    timeframe: '15m',
    trades,
    d1Candles,
    w1Candles,
    config: { ...DEFAULT_CLUSTER_CONFIG, showLocalProfile: true },
  });

  assert.equal(bundle.dataIntegrity.validCandles, 24);
  assert.equal(bundle.dataIntegrity.droppedCandles, 1);
  assert.equal(bundle.dataIntegrity.liveAggTradeBars, 1);
  assert.ok(bundle.bigTrades.length >= 5);

  const builtLast = bundle.candles[bundle.candles.length - 1];
  assert.equal(builtLast.fromLiveAggTrades, true);
  assert.ok(builtLast.cells.some((c) => c.isBarPoc));
  assert.ok(builtLast.stackedBuyPrices.length >= 3);

  assert.ok(bundle.autoProfile !== null);
  assert.ok(bundle.localProfile !== null);
  assert.ok(bundle.autoProfile!.vahPrice >= bundle.autoProfile!.pocPrice);
  assert.ok(bundle.autoProfile!.pocPrice >= bundle.autoProfile!.valPrice);

  assert.ok(bundle.historicalPocs.some((p) => p.period === 'D1'));
  assert.ok(bundle.historicalPocs.some((p) => p.period === 'W1'));
});

test('Volume divider/precision & UTC/GMT+6 time formatters', () => {
  assert.equal(
    formatClusterVolume(250_000, { volumeDivider: 1000, volumeDecimals: 1, volumeAutoMode: false }),
    '250.0K'
  );
  assert.equal(
    formatClusterVolume(-1_500_000, { volumeDivider: 1, volumeDecimals: 2, volumeAutoMode: true }, true),
    '-1.50M'
  );

  const ts = Date.UTC(2026, 2, 1, 12, 30, 0);
  assert.equal(formatAxisTimestamp(ts, 'UTC'), '03-01 12:30');
  assert.equal(formatAxisTimestamp(ts, 'BST_GMT6'), '03-01 18:30');
});

test('DOM Order Book calculates cumulative USD, averages, OBI%, and large limit order walls', () => {
  const bids: [number, number][] = [
    [60000, 1], // $60k
    [59990, 2], // $119.98k
    [59980, 10], // $599.8k (Wall)
  ];
  const asks: [number, number][] = [
    [60010, 1],
    [60020, 1.5],
    [60030, 10], // $600.3k (Wall)
  ];

  const res = analyzeDomOrderBook(bids, asks, {
    ...DEFAULT_DOM_CONFIG,
    customWallUsd: 400_000,
    wallMultiplier: 2.0,
    minLevelUsd: 50_000,
  });

  assert.equal(res.bestBid, 60000);
  assert.equal(res.bestAsk, 60010);
  assert.equal(res.spread, 10);
  assert.ok(res.avgBidUsd > 200_000);
  assert.ok(res.avgAskUsd > 150_000);
  assert.equal(res.bidWalls.length, 1);
  assert.equal(res.askWalls.length, 1);
  assert.equal(res.bids[2].cumulativeUsd > res.bids[0].cumulativeUsd, true);
});

test('Shadow Mode Risk % sizing, Nearby SL, Safe TP, Trailing Stop, and Partial Close', () => {
  const qty = calculateRiskBasedLot({
    balanceUsd: 10000,
    riskPct: 1,
    entryPrice: 60000,
    stopLossPrice: 59500,
  });
  // $100 risk / $500 stop distance = 0.2 BTC
  assert.equal(qty, 0.2);

  const nearbySl = resolveNearbyLevelSl({
    side: 'BUY',
    entryPrice: 60000,
    tickSize: 10,
    candidateLevels: [59200, 59750, 60500],
  });
  assert.equal(nearbySl, 59740);

  const rawTp = calculateRrTakeProfit({
    side: 'BUY',
    entryPrice: 60000,
    stopLossPrice: 59500,
    rrRatio: 2,
    tickSize: 10,
  });
  assert.equal(rawTp, 61000);

  const safeTp = calculateSafeTakeProfit({
    side: 'BUY',
    entryPrice: 60000,
    rawTakeProfit: 61000,
    tickSize: 10,
    opposingObstacles: [60600, 61500],
  });
  assert.equal(safeTp, 60580);

  const order: ShadowOrder = {
    id: 'shd_1',
    symbol: 'BTCUSDT',
    side: 'BUY',
    entryPrice: 60000,
    qty: 0.2,
    initialQty: 0.2,
    leverage: 5,
    stopLoss: 59500,
    takeProfit: 61000,
    trailingStopDistance: 300,
    bestFavorablePrice: 60000,
    breakEvenMoved: false,
    realizedPnlUsd: 0,
    openedAt: 1_700_000_000_000,
    closedAt: null,
    closePrice: null,
    closeReason: null,
    status: 'OPEN',
    shadowMode: true,
  };

  // Price rallies to 60500 -> trailing SL should ratchet to 60200
  const trailed = applyShadowTrailingAndSlTp(order, 60500, 10);
  assert.equal(trailed.stopLoss, 60200);
  assert.equal(trailed.status, 'OPEN');

  // Partial close 50% @ 60500 -> +$50 realized, 0.1 remaining
  const partial = partialCloseShadowOrder(trailed, 0.5, 60500);
  assert.equal(partial.realizedDeltaUsd, 50);
  assert.equal(partial.updatedOrder.qty, 0.1);
  assert.equal(partial.updatedOrder.status, 'OPEN');

  // Remaining hits TP @ 61000 -> +$100 additional = $150 total
  const closed = applyShadowTrailingAndSlTp(partial.updatedOrder, 61000, 10);
  assert.equal(closed.status, 'CLOSED');
  assert.equal(closed.closeReason, 'SHADOW_TP_HIT');
  assert.equal(closed.realizedPnlUsd, 150);
});

test('Notification Schedule & Orderflow Alert Rule evaluation', () => {
  const scheduleOn = {
    ...DEFAULT_NOTIFICATION_SCHEDULE,
    respectWorkingHours: true,
    startHour: 9,
    endHour: 17,
    activeDays: [1, 2, 3, 4, 5],
  };
  const mondayNoon = new Date(2026, 2, 2, 12, 0, 0); // Monday
  const sundayNoon = new Date(2026, 2, 1, 12, 0, 0); // Sunday
  assert.equal(isWithinNotificationSchedule(scheduleOn, mondayNoon), true);
  assert.equal(isWithinNotificationSchedule(scheduleOn, sundayNoon), false);

  const candles = makeSampleCandles(20);
  const lastBar = candles[candles.length - 1];
  const bundle = buildClusterChartBundle({
    rawCandles: candles,
    timeframe: '15m',
    trades: [
      {
        id: 'whale1',
        price: lastBar.close,
        qty: 2,
        quoteQty: 120_000,
        time: lastBar.time + 5000,
        isBuyerMaker: false,
      },
    ],
    config: DEFAULT_CLUSTER_CONFIG,
  });

  const alerts = evaluateOrderflowAlertRules({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    bundle,
    rules: DEFAULT_ALERT_RULES,
    schedule: DEFAULT_NOTIFICATION_SCHEDULE,
    lastTriggeredAtMap: {},
    nowMs: lastBar.time + 10_000,
  });
  assert.ok(alerts.some((a) => a.type === 'BIG_TRADE'));
});

test('Template serialization sanitizes unsafe links and preserves schema', () => {
  assert.equal(sanitizeAuthorLink('javascript:alert(1)'), null);
  assert.equal(sanitizeAuthorLink('t.me/DeltaRiver_Mind'), 'https://t.me/DeltaRiver_Mind');

  const json = serializeWorkspaceTemplate({
    schemaVersion: '1.0.0',
    id: 'tpl_test',
    name: 'Footprint Scalper',
    exportedAt: 1_750_000_000_000,
    author: {
      authorName: 'Quant Desk',
      authorBio: 'Pure orderflow',
      authorLinks: ['https://deltariver.pro', 'javascript:void(0)'],
    },
    language: 'EN',
    clusterConfig: DEFAULT_CLUSTER_CONFIG,
    domConfig: DEFAULT_DOM_CONFIG,
    hotkeys: DEFAULT_HOTKEYS,
    tickerOverrides: {},
  });

  const parsed = parseWorkspaceTemplate(json);
  assert.ok(parsed !== null);
  assert.deepEqual(parsed!.author.authorLinks, ['https://deltariver.pro']);
  assert.equal(parsed!.name, 'Footprint Scalper');
});

test('Complete v0.9.3.8 Audit Inventory covers Sections 1–14 with GOSHA separated', () => {
  const summary = computeAuditSummary(DELTARIVER_AUDIT_INVENTORY);
  assert.ok(summary.total >= 200);
  const sections = new Set(DELTARIVER_AUDIT_INVENTORY.map((i) => i.sectionNumber));
  for (let s = 1; s <= 14; s++) {
    assert.equal(sections.has(s), true, `Missing audit section ${s}`);
  }
  const goshaItems = DELTARIVER_AUDIT_INVENTORY.filter((i) => i.sectionNumber === 14);
  assert.ok(goshaItems.length >= 13);
  assert.ok(
    goshaItems.every(
      (i) => i.status === 'F. SUBSCRIPTION REQUIRED' || i.status === 'E. UNSUPPORTED'
    )
  );
});
