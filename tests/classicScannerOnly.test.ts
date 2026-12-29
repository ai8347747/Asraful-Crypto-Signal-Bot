import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { normalizeScannerSource, PHASE10A_ALLOWED_SOURCES } from '../shared/signalClaimReconciler.mjs';
import { SIGNAL_SYNC_TABLES, validateClassicScannerWrite } from '../serverSupabase.ts';
import { isValidCryptoTicker } from '../src/utils/tradeMetrics.ts';

test('CLOUD_SCANNER workflows, loops, cron jobs, and Edge Function trigger are disabled/removed', () => {
  assert.equal(
    fs.existsSync(new URL('../.github/workflows/scanner.yml', import.meta.url)),
    false,
    '.github/workflows/scanner.yml must be removed'
  );
  assert.equal(
    fs.existsSync(new URL('../scanner/package.json', import.meta.url)),
    false,
    'Legacy scanner/package.json must be removed'
  );

  const scannerSrc = fs.readFileSync(new URL('../scanner.js', import.meta.url), 'utf8');
  assert.ok(scannerSrc.includes('LEGACY_CLOUD_SCANNER_DISABLED = true'));
  assert.equal(scannerSrc.includes('runCloudScan'), false);
  assert.equal(scannerSrc.includes('setInterval'), false);

  const tomlSrc = fs.readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  assert.ok(tomlSrc.includes('enabled = false'), 'supabase signals-scanner Edge Function must be disabled');

  const edgeSrc = fs.readFileSync(new URL('../supabase/functions/signals-scanner/index.ts', import.meta.url), 'utf8');
  assert.ok(edgeSrc.includes('410'), 'tombstone Edge Function should return 410 Gone');

  const sqlSrc = fs.readFileSync(
    new URL('../supabase/migrations/20261225000000_disable_cloud_scanner_classic_only.sql', import.meta.url),
    'utf8'
  );
  assert.ok(sqlSrc.includes('cron.unschedule'), 'SQL migration must unschedule cron jobs');
  assert.ok(sqlSrc.includes('acsb[-_]?batch'), 'SQL migration must unschedule acsb-batch cron jobs');
  assert.ok(sqlSrc.includes('asraful_crypto_scanner'), 'SQL migration must unschedule asraful_crypto_scanner jobs');
  assert.ok(sqlSrc.includes('add column if not exists indicators_snapshot'), 'SQL migration must add indicators_snapshot to acsb_signals');
  assert.ok(sqlSrc.includes('enforce_classic_scanner_only_insert'), 'SQL migration must enforce BEFORE INSERT trigger');
  assert.ok(sqlSrc.includes('v_lev > 5'), 'SQL migration must reject >5x leverage');
});

test('Reconciler and server guard permanently reject CLOUD_SCANNER / AUTO_SCANNER and allow CLASSIC_SCANNER', () => {
  assert.equal(PHASE10A_ALLOWED_SOURCES.includes('CLASSIC_SCANNER'), true);
  assert.equal(PHASE10A_ALLOWED_SOURCES.includes('CLOUD_SCANNER'), false);
  assert.equal(normalizeScannerSource('classic_scanner'), 'CLASSIC_SCANNER');
  assert.throws(() => normalizeScannerSource('CLOUD_SCANNER'), /CLOUD_SCANNER is permanently disabled/i);

  const cloudCheck = validateClassicScannerWrite({
    signalId: 'sig_BTCUSDT_LONG_1',
    symbol: 'BTCUSDT',
    ownerSource: 'CLOUD_SCANNER',
    recommendedLeverage: 5,
  });
  assert.deepEqual(cloudCheck, { ok: false, reason: 'CLOUD_SCANNER_DISABLED' });

  const autoCheck = validateClassicScannerWrite({
    signalId: 'sig_BTCUSDT_LONG_1',
    symbol: 'BTCUSDT',
    ownerSource: 'AUTO_SCANNER',
    recommendedLeverage: 5,
  });
  assert.deepEqual(autoCheck, { ok: false, reason: 'LEGACY_CLIENT_SCANNER_DISABLED' });

  const levCheck = validateClassicScannerWrite({
    signalId: 'sig_BTCUSDT_LONG_1',
    symbol: 'BTCUSDT',
    ownerSource: 'CLASSIC_SCANNER',
    recommendedLeverage: 10,
  });
  assert.deepEqual(levCheck, { ok: false, reason: 'LEVERAGE_EXCEEDS_5X_CAP' });

  const beCheck = validateClassicScannerWrite({
    signalId: 'sig_BTCUSDT_LONG_1',
    symbol: 'BTCUSDT',
    ownerSource: 'CLASSIC_SCANNER',
    recommendedLeverage: 5,
    slTrailedToBreakeven: true,
  });
  assert.deepEqual(beCheck, { ok: false, reason: 'BREAKEVEN_TRAILING_DISABLED' });

  const tradFiCheck = validateClassicScannerWrite({
    signalId: 'sig_INTCUSDT_LONG_1',
    symbol: 'INTCUSDT',
    ownerSource: 'CLASSIC_SCANNER',
    recommendedLeverage: 5,
  });
  assert.deepEqual(tradFiCheck, { ok: false, reason: 'TRADFI_OR_NON_CRYPTO_BLOCKED' });

  const validCheck = validateClassicScannerWrite({
    signalId: 'sig_ETHUSDT_LONG_1',
    symbol: 'ETHUSDT',
    ownerSource: 'CLASSIC_SCANNER',
    source: 'CLASSIC_SCANNER',
    ownerId: 'classic_scanner_bot',
    recommendedLeverage: 5,
    slTrailedToBreakeven: false,
  });
  assert.deepEqual(validCheck, { ok: true });
});

test('TradFi tickers INTCUSDT, CRMLUSDT, USARUSDT, CRCLUSDT are blocked', () => {
  for (const sym of ['INTCUSDT', 'CRMLUSDT', 'USARUSDT', 'CRCLUSDT', 'RKLBUSDT', 'BABAUSDT']) {
    assert.equal(isValidCryptoTicker(sym), false, `${sym} must be blocked`);
  }
  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SUIUSDT']) {
    assert.equal(isValidCryptoTicker(sym), true, `${sym} should be allowed`);
  }
});

test('CLASSIC_SCANNER writes directly to acsb_signals and enforces unlimited active trades, 5x cap, and +10/-5 net targets', () => {
  assert.equal(SIGNAL_SYNC_TABLES[0], 'acsb_signals', 'acsb_signals must be the primary Supabase table');

  const workerSrc = fs.readFileSync(new URL('../serverScannerWorker.ts', import.meta.url), 'utf8');
  assert.ok(workerSrc.includes('UNLIMITED_ACTIVE_TRADES = true'), 'CLASSIC_SCANNER must support unlimited active trades');
  assert.equal(workerSrc.includes('MAX_ACTIVE_TRADES = 50'), false, 'Legacy 50-trade active cap must be removed');
  assert.ok(workerSrc.includes('MAX_LEVERAGE = 5'), 'Max leverage must stay capped at 5x');
  assert.ok(workerSrc.includes('TP_NET_TARGET_PCT = 12.0'), '+12.0% Net TP must remain enforced');
  assert.ok(workerSrc.includes('SL_NET_TARGET_PCT = -6.0'), '-6.0% Net SL must remain enforced');
  assert.ok(workerSrc.includes("source: 'CLASSIC_SCANNER'"), 'New signals must emit CLASSIC_SCANNER');
  assert.ok(workerSrc.includes("ownerSource: 'CLASSIC_SCANNER'"), 'Claims must use CLASSIC_SCANNER');
  assert.ok(workerSrc.includes('SIGNAL_SYNC_TABLES'), 'Worker must sync directly to SIGNAL_SYNC_TABLES (acsb_signals)');
  assert.ok(workerSrc.includes('sl_trailed_to_breakeven: false'), 'Worker must keep breakeven trailing disabled');
});

test('Legacy API endpoints, browser AUTO_SCANNER emission, and settings polling loops are disabled', () => {
  const serverSrc = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.ok(serverSrc.includes("from('acsb_signals')"), 'server.ts must query acsb_signals directly');
  assert.ok(serverSrc.includes("'/api/cloud-scanner'"), 'server.ts must explicitly return 410 for /api/cloud-scanner');
  assert.ok(
    serverSrc.includes('Legacy client/cloud signal tracking is disabled'),
    'server.ts must disable /api/scanner/track-signal'
  );

  const engineSrc = fs.readFileSync(new URL('../src/utils/realtimeTickEngine.ts', import.meta.url), 'utf8');
  assert.ok(engineSrc.includes('clientSignalEmissionDisabled = true'), 'Browser RealtimeTickEngine must not emit client-side signals');

  const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.equal(appSrc.includes('/api/scanner/track-signal'), false, 'App.tsx must not call legacy /api/scanner/track-signal');
  assert.equal(appSrc.includes('slTrailedToBreakeven: true'), false, 'App.tsx must not apply breakeven trailing');

  const cardSrc = fs.readFileSync(new URL('../src/components/CloudAutomationSettingsCard.tsx', import.meta.url), 'utf8');
  assert.equal(cardSrc.includes('setInterval'), false, 'CloudAutomationSettingsCard must not run background polling intervals');
  assert.equal(cardSrc.includes('asraful_crypto_scanner'), false, 'CloudAutomationSettingsCard must not reference deleted Edge Function');
  assert.equal(cardSrc.includes('scanner/package.json'), false, 'CloudAutomationSettingsCard must not reference deleted scanner/package.json');
  assert.ok(cardSrc.includes('public.acsb_signals'), 'CloudAutomationSettingsCard must reference public.acsb_signals');
});
