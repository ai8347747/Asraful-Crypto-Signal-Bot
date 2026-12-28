/**
 * LEGACY CLOUD_SCANNER WORKER — PERMANENTLY DISABLED
 *
 * Background loop, exchange scanning, and Supabase/Firestore/Telegram writes
 * have been completely removed from scanner.js.
 *
 * Only the updated CLASSIC_SCANNER in serverScannerWorker.ts is permitted
 * to generate signals (max 5x leverage, unlimited active trades, no break-even
 * trailing, +10.0% Net TP / -5.0% Net SL, and all strict orderflow/BTC macro gates).
 */

export const LEGACY_CLOUD_SCANNER_DISABLED = true;

console.log(
  '[CLOUD_SCANNER DISABLED] Legacy scanner.js worker has been permanently removed. Only CLASSIC_SCANNER (serverScannerWorker.ts) is active.'
);

if (typeof process !== 'undefined' && typeof process.exit === 'function') {
  const invokedDirectly =
    typeof process.argv?.[1] === 'string' && process.argv[1].endsWith('scanner.js');
  if (invokedDirectly) {
    process.exit(0);
  }
}
