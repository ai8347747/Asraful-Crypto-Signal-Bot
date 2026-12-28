// Tombstone handler for legacy signals-scanner (CLOUD_SCANNER) Edge Function.
// Performs zero database, exchange, or Telegram operations and rejects all invocations.

const GONE_BODY = JSON.stringify({
  ok: false,
  disabled: true,
  source: 'CLOUD_SCANNER',
  error:
    'Legacy CLOUD_SCANNER Edge Function is permanently disabled. Only CLASSIC_SCANNER (serverScannerWorker.ts) may generate signals.',
});

// @ts-expect-error Deno global available in Supabase Edge runtime
if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  // @ts-expect-error Deno global
  Deno.serve(() =>
    new Response(GONE_BODY, {
      status: 410,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  );
}

export default function disabledCloudScannerHandler(): Response {
  return new Response(GONE_BODY, {
    status: 410,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
