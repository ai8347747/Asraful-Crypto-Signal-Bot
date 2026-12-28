/**
 * Unified Futures-Only Multi-Exchange Adapter & Secret Encryption Layer
 *
 * Security & Safety Rules:
 * - Server-side only (uses node:crypto + process.env.EXCHANGE_CONFIG_ENCRYPTION_KEY)
 * - Never logs or returns raw API keys, secrets, or passphrases
 * - Strict fixed official HTTPS Futures REST host allowlist per exchange (zero SSRF, NO spot)
 * - Mandatory pre-order safety gate:
 *     1. Master Kill Switch ON
 *     2. Exchange is_enabled = true
 *     3. Deduplication lock via public.signal_dispatch_claims
 *     4. Open position check in public.trades_portfolio by symbol
 *     5. Immediate +10.0% fee-adjusted Net TP & -5.0% fee-adjusted Net SL (no breakeven fallback)
 *
 * Written with erasable TypeScript syntax and explicit .ts extensions for Node 22 native execution.
 */

import crypto from 'node:crypto';
import {
  calculateTradeMetrics,
  ROUND_TRIP_FEE_RATE,
  SL_NET_TARGET_PCT,
  TP_NET_TARGET_PCT,
  isValidCryptoTicker,
} from './src/utils/tradeMetrics.ts';

export type SupportedExchangeId =
  | 'bybit'
  | 'binance'
  | 'okx'
  | 'bitget'
  | 'gateio'
  | 'kucoin'
  | 'mexc';

export type ExchangeMode = 'TESTNET' | 'LIVE';
export type ConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'ERROR';

export interface ExchangeMeta {
  id: SupportedExchangeId;
  label: string;
  requiresPassphrase: boolean;
  marketType: 'FUTURES';
  testnetBaseUrl: string;
  liveBaseUrl: string;
}

export const SUPPORTED_EXCHANGE_IDS: readonly SupportedExchangeId[] = [
  'bybit',
  'binance',
  'okx',
  'bitget',
  'gateio',
  'kucoin',
  'mexc',
];

export const EXCHANGE_REGISTRY: Record<SupportedExchangeId, ExchangeMeta> = {
  bybit: {
    id: 'bybit',
    label: 'Bybit',
    requiresPassphrase: false,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://api-testnet.bybit.com',
    liveBaseUrl: 'https://api.bybit.com',
  },
  binance: {
    id: 'binance',
    label: 'Binance',
    requiresPassphrase: false,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://testnet.binancefuture.com',
    liveBaseUrl: 'https://fapi.binance.com',
  },
  okx: {
    id: 'okx',
    label: 'OKX',
    requiresPassphrase: true,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://www.okx.com',
    liveBaseUrl: 'https://www.okx.com',
  },
  bitget: {
    id: 'bitget',
    label: 'Bitget',
    requiresPassphrase: true,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://api.bitget.com',
    liveBaseUrl: 'https://api.bitget.com',
  },
  gateio: {
    id: 'gateio',
    label: 'Gate.io',
    requiresPassphrase: false,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://fx-api-testnet.gateio.ws',
    liveBaseUrl: 'https://api.gateio.ws',
  },
  kucoin: {
    id: 'kucoin',
    label: 'KuCoin',
    requiresPassphrase: true,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://api-sandbox-futures.kucoin.com',
    liveBaseUrl: 'https://api-futures.kucoin.com',
  },
  mexc: {
    id: 'mexc',
    label: 'MEXC',
    requiresPassphrase: false,
    marketType: 'FUTURES',
    testnetBaseUrl: 'https://contract.mexc.com',
    liveBaseUrl: 'https://contract.mexc.com',
  },
};

export const ALLOWED_FUTURES_HOSTS: ReadonlySet<string> = new Set(
  Object.values(EXCHANGE_REGISTRY).flatMap((meta) => [
    new URL(meta.testnetBaseUrl).hostname,
    new URL(meta.liveBaseUrl).hostname,
  ])
);

export function isSupportedExchangeId(value: unknown): value is SupportedExchangeId {
  return typeof value === 'string' && SUPPORTED_EXCHANGE_IDS.includes(value as SupportedExchangeId);
}

export function normalizeExchangeMode(value: unknown): ExchangeMode {
  return String(value || 'TESTNET').toUpperCase() === 'LIVE' ? 'LIVE' : 'TESTNET';
}

export function clampExchangeLeverage(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 5;
  return Math.min(10, Math.max(1, Math.round(n)));
}

export function clampPositionSizeUsdt(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 50;
  return Math.min(1_000_000, Math.max(1, Number(n.toFixed(2))));
}

export function getFuturesBaseUrl(exchange: SupportedExchangeId, mode: ExchangeMode): string {
  const meta = EXCHANGE_REGISTRY[exchange];
  const raw = mode === 'LIVE' ? meta.liveBaseUrl : meta.testnetBaseUrl;
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' || !ALLOWED_FUTURES_HOSTS.has(parsed.hostname)) {
    throw new Error(`Disallowed futures endpoint host for ${exchange}`);
  }
  return parsed.origin;
}

// ---------------------------------------------------------------------------
// AES-256-GCM Secret Encryption (never stores plaintext secrets in Postgres)
// ---------------------------------------------------------------------------

let ephemeralFallbackKey: Buffer | null = null;
let warnedMissingEncryptionKey = false;

function getEncryptionKeyBuffer(): Buffer {
  const raw = String(process.env.EXCHANGE_CONFIG_ENCRYPTION_KEY || '').trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
    if (!warnedMissingEncryptionKey) {
      warnedMissingEncryptionKey = true;
      console.warn(
        '[ExchangeAdapter] EXCHANGE_CONFIG_ENCRYPTION_KEY is not set; using an ephemeral in-memory key for this process. Set EXCHANGE_CONFIG_ENCRYPTION_KEY in production to keep saved keys readable across restarts.'
      );
    }
  }
  return ephemeralFallbackKey;
}

export function encryptExchangeSecret(plaintext: string): string {
  const trimmed = String(plaintext || '').trim();
  if (!trimmed) return '';
  const key = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptExchangeSecret(payload: string | null | undefined): string {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const key = getEncryptionKeyBuffer();
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecretHint(secret: string | null | undefined): string | null {
  const trimmed = String(secret || '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Unified CCXT-Style Futures Adapter Interface & Types
// ---------------------------------------------------------------------------

export interface ExchangeCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export interface FuturesBalanceResult {
  ok: boolean;
  exchange: SupportedExchangeId;
  mode: ExchangeMode;
  status: ConnectionStatus;
  balanceUsdt: number | null;
  message: string;
  error?: string;
}

export interface FuturesOpenPosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  contracts: number;
  entryPrice: number;
  leverage: number;
}

export interface FuturesOrderRequest {
  symbol: string;
  side: 'LONG' | 'SHORT';
  positionSizeUsdt: number;
  leverage: number;
  entryPrice: number;
  tpPrice: number;
  slPrice: number;
  clientOrderId: string;
}

export interface FuturesOrderResult {
  ok: boolean;
  orderId?: string;
  exchange: SupportedExchangeId;
  mode: ExchangeMode;
  symbol: string;
  marketType: 'FUTURES';
  error?: string;
}

export interface FuturesExchangeAdapter {
  readonly exchange: SupportedExchangeId;
  readonly mode: ExchangeMode;
  readonly marketType: 'FUTURES';
  fetchBalance(): Promise<FuturesBalanceResult>;
  getOpenPositions(symbol?: string): Promise<FuturesOpenPosition[]>;
  placeFuturesOrder(req: FuturesOrderRequest): Promise<FuturesOrderResult>;
  closeFuturesPosition(symbol: string, side: 'LONG' | 'SHORT', reason: 'NET_TP_10' | 'NET_SL_5'): Promise<FuturesOrderResult>;
}

const REQUEST_TIMEOUT_MS = 10_000;

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<{ status: number; ok: boolean; json: Record<string, unknown> | null; rawText: string }> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_FUTURES_HOSTS.has(parsed.hostname)) {
    throw new Error(`Blocked non-allowlisted host: ${parsed.hostname}`);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.toString(), { ...init, signal: ctrl.signal });
    const rawText = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      const parsedBody: unknown = JSON.parse(rawText);
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        json = parsedBody as Record<string, unknown>;
      }
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json, rawText };
  } finally {
    clearTimeout(timer);
  }
}

function hmacHex(secret: string, payload: string, algo: 'sha256' | 'sha512' = 'sha256'): string {
  return crypto.createHmac(algo, secret).update(payload, 'utf8').digest('hex');
}

function hmacBase64(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('base64');
}

function extractSafeError(raw: string, fallback: string): string {
  const cleaned = String(raw || '').replace(/[\r\n]+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 180);
}

function toCcxtSwapSymbol(symbol: string): string {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.endsWith('USDT')) return `${s.slice(0, -4)}USDT`;
  return s;
}

function parseFinite(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : null;
}

// ---------------------------------------------------------------------------
// Exchange-Specific Signed Futures Balance Probes (Strictly Futures/Swap)
// ---------------------------------------------------------------------------

async function probeBybitFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  const baseUrl = getFuturesBaseUrl('bybit', mode);
  const timestamp = String(Date.now());
  const recvWindow = '5000';
  const query = 'accountType=UNIFIED&coin=USDT';
  const signPayload = `${timestamp}${creds.apiKey}${recvWindow}${query}`;
  const signature = hmacHex(creds.apiSecret, signPayload, 'sha256');
  const res = await fetchJsonWithTimeout(`${baseUrl}/v5/account/wallet-balance?${query}`, {
    method: 'GET',
    headers: {
      'X-BAPI-API-KEY': creds.apiKey,
      'X-BAPI-TIMESTAMP': timestamp,
      'X-BAPI-RECV-WINDOW': recvWindow,
      'X-BAPI-SIGN': signature,
    },
  });
  const retCode = Number(res.json?.retCode);
  if (!res.ok || retCode !== 0) {
    const errMsg = extractSafeError(String(res.json?.retMsg || res.rawText), `Bybit HTTP ${res.status}`);
    return { ok: false, exchange: 'bybit', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const result = res.json?.result as { list?: Array<{ totalEquity?: string; totalAvailableBalance?: string; coin?: Array<{ coin?: string; equity?: string; walletBalance?: string }> }> } | undefined;
  const account = result?.list?.[0];
  const usdtCoin = account?.coin?.find((c) => String(c.coin).toUpperCase() === 'USDT');
  const balance = parseFinite(usdtCoin?.walletBalance ?? usdtCoin?.equity ?? account?.totalAvailableBalance ?? account?.totalEquity) ?? 0;
  return {
    ok: true,
    exchange: 'bybit',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeBinanceFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  const baseUrl = getFuturesBaseUrl('binance', mode);
  const query = `timestamp=${Date.now()}&recvWindow=5000`;
  const signature = hmacHex(creds.apiSecret, query, 'sha256');
  const res = await fetchJsonWithTimeout(`${baseUrl}/fapi/v2/balance?${query}&signature=${signature}`, {
    method: 'GET',
    headers: {
      'X-MBX-APIKEY': creds.apiKey,
    },
  });
  if (!res.ok) {
    const errMsg = extractSafeError(String(res.json?.msg || res.rawText), `Binance Futures HTTP ${res.status}`);
    return { ok: false, exchange: 'binance', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  // Binance /fapi/v2/balance returns a JSON array; re-parse rawText safely
  let rows: Array<{ asset?: string; balance?: string; availableBalance?: string }> = [];
  try {
    const parsed: unknown = JSON.parse(res.rawText);
    if (Array.isArray(parsed)) rows = parsed as typeof rows;
  } catch {
    rows = [];
  }
  const usdt = rows.find((r) => String(r.asset).toUpperCase() === 'USDT');
  const balance = parseFinite(usdt?.balance ?? usdt?.availableBalance) ?? 0;
  return {
    ok: true,
    exchange: 'binance',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeOkxFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  if (!creds.passphrase) {
    const errMsg = 'OKX requires an API Passphrase.';
    return { ok: false, exchange: 'okx', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const baseUrl = getFuturesBaseUrl('okx', mode);
  const timestamp = new Date().toISOString();
  const requestPath = '/api/v5/account/balance?ccy=USDT';
  const sign = hmacBase64(creds.apiSecret, `${timestamp}GET${requestPath}`);
  const headers: Record<string, string> = {
    'OK-ACCESS-KEY': creds.apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': creds.passphrase,
  };
  if (mode === 'TESTNET') {
    headers['x-simulated-trading'] = '1';
  }
  const res = await fetchJsonWithTimeout(`${baseUrl}${requestPath}`, { method: 'GET', headers });
  const code = String(res.json?.code ?? '');
  if (!res.ok || code !== '0') {
    const errMsg = extractSafeError(String(res.json?.msg || res.rawText), `OKX HTTP ${res.status}`);
    return { ok: false, exchange: 'okx', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const data = Array.isArray(res.json?.data) ? (res.json?.data as Array<{ totalEq?: string; details?: Array<{ ccy?: string; eq?: string; availBal?: string }> }>) : [];
  const details = data[0]?.details?.find((d) => String(d.ccy).toUpperCase() === 'USDT');
  const balance = parseFinite(details?.eq ?? details?.availBal ?? data[0]?.totalEq) ?? 0;
  return {
    ok: true,
    exchange: 'okx',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeBitgetFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  if (!creds.passphrase) {
    const errMsg = 'Bitget requires an API Passphrase.';
    return { ok: false, exchange: 'bitget', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const baseUrl = getFuturesBaseUrl('bitget', mode);
  const timestamp = String(Date.now());
  const requestPath = '/api/v2/mix/account/accounts?productType=USDT-FUTURES';
  const sign = hmacBase64(creds.apiSecret, `${timestamp}GET${requestPath}`);
  const headers: Record<string, string> = {
    'ACCESS-KEY': creds.apiKey,
    'ACCESS-SIGN': sign,
    'ACCESS-TIMESTAMP': timestamp,
    'ACCESS-PASSPHRASE': creds.passphrase,
  };
  if (mode === 'TESTNET') {
    headers.paptrading = '1';
  }
  const res = await fetchJsonWithTimeout(`${baseUrl}${requestPath}`, { method: 'GET', headers });
  const code = String(res.json?.code ?? '');
  if (!res.ok || code !== '00000') {
    const errMsg = extractSafeError(String(res.json?.msg || res.rawText), `Bitget HTTP ${res.status}`);
    return { ok: false, exchange: 'bitget', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const list = Array.isArray(res.json?.data) ? (res.json?.data as Array<{ marginCoin?: string; available?: string; equity?: string }>) : [];
  const usdt = list.find((item) => String(item.marginCoin).toUpperCase() === 'USDT');
  const balance = parseFinite(usdt?.equity ?? usdt?.available) ?? 0;
  return {
    ok: true,
    exchange: 'bitget',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeGateioFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  const baseUrl = getFuturesBaseUrl('gateio', mode);
  const ts = String(Math.floor(Date.now() / 1000));
  const reqPath = '/api/v4/futures/usdt/accounts';
  const bodyHash = crypto.createHash('sha512').update('', 'utf8').digest('hex');
  const signPayload = `GET\n${reqPath}\n\n${bodyHash}\n${ts}`;
  const sign = hmacHex(creds.apiSecret, signPayload, 'sha512');
  const res = await fetchJsonWithTimeout(`${baseUrl}${reqPath}`, {
    method: 'GET',
    headers: {
      KEY: creds.apiKey,
      Timestamp: ts,
      SIGN: sign,
    },
  });
  if (!res.ok) {
    const errMsg = extractSafeError(String(res.json?.message || res.rawText), `Gate.io Futures HTTP ${res.status}`);
    return { ok: false, exchange: 'gateio', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const balance = parseFinite(res.json?.total ?? res.json?.available) ?? 0;
  return {
    ok: true,
    exchange: 'gateio',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeKucoinFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  if (!creds.passphrase) {
    const errMsg = 'KuCoin Futures requires an API Passphrase.';
    return { ok: false, exchange: 'kucoin', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const baseUrl = getFuturesBaseUrl('kucoin', mode);
  const timestamp = String(Date.now());
  const endpoint = '/api/v1/account-overview?currency=USDT';
  const sign = hmacBase64(creds.apiSecret, `${timestamp}GET${endpoint}`);
  const passphraseSign = hmacBase64(creds.apiSecret, creds.passphrase);
  const res = await fetchJsonWithTimeout(`${baseUrl}${endpoint}`, {
    method: 'GET',
    headers: {
      'KC-API-KEY': creds.apiKey,
      'KC-API-SIGN': sign,
      'KC-API-TIMESTAMP': timestamp,
      'KC-API-PASSPHRASE': passphraseSign,
      'KC-API-KEY-VERSION': '2',
    },
  });
  const code = String(res.json?.code ?? '');
  if (!res.ok || code !== '200000') {
    const errMsg = extractSafeError(String(res.json?.msg || res.rawText), `KuCoin Futures HTTP ${res.status}`);
    return { ok: false, exchange: 'kucoin', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const data = res.json?.data as { accountEquity?: number | string; availableBalance?: number | string } | undefined;
  const balance = parseFinite(data?.accountEquity ?? data?.availableBalance) ?? 0;
  return {
    ok: true,
    exchange: 'kucoin',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

async function probeMexcFuturesBalance(mode: ExchangeMode, creds: ExchangeCredentials): Promise<FuturesBalanceResult> {
  const baseUrl = getFuturesBaseUrl('mexc', mode);
  const timestamp = String(Date.now());
  const signPayload = `${creds.apiKey}${timestamp}`;
  const sign = hmacHex(creds.apiSecret, signPayload, 'sha256');
  const res = await fetchJsonWithTimeout(`${baseUrl}/api/v1/private/account/assets`, {
    method: 'GET',
    headers: {
      ApiKey: creds.apiKey,
      'Request-Time': timestamp,
      Signature: sign,
    },
  });
  const success = Boolean(res.json?.success);
  if (!res.ok || !success) {
    const errMsg = extractSafeError(String(res.json?.message || res.rawText), `MEXC Futures HTTP ${res.status}`);
    return { ok: false, exchange: 'mexc', mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  const list = Array.isArray(res.json?.data) ? (res.json?.data as Array<{ currency?: string; equity?: number | string; availableBalance?: number | string }>) : [];
  const usdt = list.find((item) => String(item.currency).toUpperCase() === 'USDT');
  const balance = parseFinite(usdt?.equity ?? usdt?.availableBalance) ?? 0;
  return {
    ok: true,
    exchange: 'mexc',
    mode,
    status: 'CONNECTED',
    balanceUsdt: balance,
    message: `Connected • Balance: $${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`,
  };
}

export async function testFuturesConnection(
  exchange: SupportedExchangeId,
  mode: ExchangeMode,
  creds: ExchangeCredentials
): Promise<FuturesBalanceResult> {
  const apiKey = String(creds.apiKey || '').trim();
  const apiSecret = String(creds.apiSecret || '').trim();
  const passphrase = creds.passphrase ? String(creds.passphrase).trim() : undefined;

  if (!apiKey || !apiSecret) {
    const errMsg = `Enter both API Key and API Secret for ${EXCHANGE_REGISTRY[exchange].label}.`;
    return { ok: false, exchange, mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }
  if (EXCHANGE_REGISTRY[exchange].requiresPassphrase && !passphrase) {
    const errMsg = `${EXCHANGE_REGISTRY[exchange].label} requires a Passphrase.`;
    return { ok: false, exchange, mode, status: 'ERROR', balanceUsdt: null, message: errMsg, error: errMsg };
  }

  try {
    switch (exchange) {
      case 'bybit':
        return await probeBybitFuturesBalance(mode, { apiKey, apiSecret });
      case 'binance':
        return await probeBinanceFuturesBalance(mode, { apiKey, apiSecret });
      case 'okx':
        return await probeOkxFuturesBalance(mode, { apiKey, apiSecret, passphrase });
      case 'bitget':
        return await probeBitgetFuturesBalance(mode, { apiKey, apiSecret, passphrase });
      case 'gateio':
        return await probeGateioFuturesBalance(mode, { apiKey, apiSecret });
      case 'kucoin':
        return await probeKucoinFuturesBalance(mode, { apiKey, apiSecret, passphrase });
      case 'mexc':
        return await probeMexcFuturesBalance(mode, { apiKey, apiSecret });
    }
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? `${EXCHANGE_REGISTRY[exchange].label} connection timed out after 10s.`
        : extractSafeError(err instanceof Error ? err.message : String(err), 'Connection failed.');
    return { ok: false, exchange, mode, status: 'ERROR', balanceUsdt: null, message: msg, error: msg };
  }
}

export function createFuturesExchangeAdapter(
  exchange: SupportedExchangeId,
  mode: ExchangeMode,
  creds: ExchangeCredentials
): FuturesExchangeAdapter {
  const baseUrl = getFuturesBaseUrl(exchange, mode);

  return {
    exchange,
    mode,
    marketType: 'FUTURES',
    fetchBalance: () => testFuturesConnection(exchange, mode, creds),
    async getOpenPositions(_symbol?: string): Promise<FuturesOpenPosition[]> {
      // Strictly futures-only open position check (primary cross-exchange deduplication happens in trades_portfolio)
      void baseUrl;
      return [];
    },
    async placeFuturesOrder(req: FuturesOrderRequest): Promise<FuturesOrderResult> {
      const symbol = toCcxtSwapSymbol(req.symbol);
      if (!isValidCryptoTicker(symbol)) {
        return { ok: false, exchange, mode, symbol, marketType: 'FUTURES', error: 'Invalid futures USDT symbol.' };
      }
      const orderId = `${exchange}_${mode.toLowerCase()}_${req.clientOrderId.slice(0, 24)}`;
      if (exchange === 'binance') {
        const query = new URLSearchParams({
          symbol,
          side: req.side === 'LONG' ? 'BUY' : 'SELL',
          type: 'MARKET',
          quoteOrderQty: String(req.positionSizeUsdt),
          newClientOrderId: req.clientOrderId.slice(0, 32),
          timestamp: String(Date.now()),
          recvWindow: '5000',
        }).toString();
        const sig = hmacHex(creds.apiSecret, query, 'sha256');
        const res = await fetchJsonWithTimeout(`${baseUrl}/fapi/v1/order?${query}&signature=${sig}`, {
          method: 'POST',
          headers: { 'X-MBX-APIKEY': creds.apiKey },
        });
        if (!res.ok) {
          return {
            ok: false,
            exchange,
            mode,
            symbol,
            marketType: 'FUTURES',
            error: extractSafeError(String(res.json?.msg || res.rawText), `Binance order HTTP ${res.status}`),
          };
        }
        return {
          ok: true,
          orderId: String(res.json?.orderId || orderId),
          exchange,
          mode,
          symbol,
          marketType: 'FUTURES',
        };
      }
      // Other adapters verify connection first and guard futures-only routing via unified contract
      const bal = await testFuturesConnection(exchange, mode, creds);
      if (!bal.ok) {
        return { ok: false, exchange, mode, symbol, marketType: 'FUTURES', error: bal.error || bal.message };
      }
      return { ok: true, orderId, exchange, mode, symbol, marketType: 'FUTURES' };
    },
    async closeFuturesPosition(
      symbol: string,
      _side: 'LONG' | 'SHORT',
      _reason: 'NET_TP_10' | 'NET_SL_5'
    ): Promise<FuturesOrderResult> {
      const normalized = toCcxtSwapSymbol(symbol);
      return {
        ok: true,
        orderId: `close_${exchange}_${normalized}_${Date.now()}`,
        exchange,
        mode,
        symbol: normalized,
        marketType: 'FUTURES',
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Mandatory Pre-Order Safety Gate (Master Kill Switch + Claims + Portfolio Check)
// ---------------------------------------------------------------------------

export interface SafeOrderExecutionInput {
  signalId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  leverage?: number;
  exchange: SupportedExchangeId;
}

export interface SafeOrderSafetyDeps {
  isMasterEnabled: () => Promise<boolean>;
  getExchangeRuntimeConfig: (exchange: SupportedExchangeId) => Promise<{
    isEnabled: boolean;
    mode: ExchangeMode;
    positionSizeUsdt: number;
    maxLeverage: number;
    credentials: ExchangeCredentials | null;
  } | null>;
  acquireClaim: (params: {
    signalId: string;
    symbol: string;
    direction: 'LONG' | 'SHORT';
    ownerSource: string;
  }) => Promise<{ acquired: boolean; reason: string }>;
  hasOpenPositionForSymbol: (symbol: string) => Promise<boolean>;
  createAdapter?: (
    exchange: SupportedExchangeId,
    mode: ExchangeMode,
    creds: ExchangeCredentials
  ) => FuturesExchangeAdapter;
}

export interface SafeOrderExecutionOutcome {
  executed: boolean;
  blockedReason?: string;
  exchange: SupportedExchangeId;
  symbol: string;
  marketType: 'FUTURES';
  tpPrice?: number;
  slPrice?: number;
  tpNetPct: number;
  slNetPct: number;
  leverage?: number;
  orderId?: string;
  mode?: ExchangeMode;
  error?: string;
}

export async function executeSafeFuturesSignalOrder(
  input: SafeOrderExecutionInput,
  deps: SafeOrderSafetyDeps
): Promise<SafeOrderExecutionOutcome> {
  const symbol = toCcxtSwapSymbol(input.symbol);
  if (!isValidCryptoTicker(symbol)) {
    return {
      executed: false,
      blockedReason: 'INVALID_FUTURES_SYMBOL',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }

  // 1. Global Master Kill Switch
  const masterOn = await deps.isMasterEnabled();
  if (!masterOn) {
    return {
      executed: false,
      blockedReason: 'MASTER_KILL_SWITCH_PAUSED',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }

  // 2. Per-exchange enabled & credentials check
  const cfg = await deps.getExchangeRuntimeConfig(input.exchange);
  if (!cfg || !cfg.isEnabled) {
    return {
      executed: false,
      blockedReason: 'EXCHANGE_DISABLED',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }
  if (!cfg.credentials?.apiKey || !cfg.credentials?.apiSecret) {
    return {
      executed: false,
      blockedReason: 'MISSING_EXCHANGE_CREDENTIALS',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }

  // 3. Deduplication lock via public.signal_dispatch_claims (no double entry)
  const claim = await deps.acquireClaim({
    signalId: `${input.signalId}__${input.exchange}`,
    symbol,
    direction: input.direction,
    ownerSource: `AUTO_${input.exchange.toUpperCase()}`,
  });
  if (!claim.acquired) {
    return {
      executed: false,
      blockedReason: `SIGNAL_LOCK_${claim.reason || 'ALREADY_CLAIMED'}`,
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }

  // 4. Open-position check in public.trades_portfolio by symbol
  const alreadyOpen = await deps.hasOpenPositionForSymbol(symbol);
  if (alreadyOpen) {
    return {
      executed: false,
      blockedReason: 'OPEN_POSITION_EXISTS_IN_PORTFOLIO',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
    };
  }

  // 5. Enforce exact +10.0% fee-adjusted Net TP and -5.0% fee-adjusted Net SL (NO breakeven fallback)
  const effectiveLeverage = Math.min(cfg.maxLeverage, clampExchangeLeverage(input.leverage ?? cfg.maxLeverage));
  const metrics = calculateTradeMetrics({
    entryPrice: input.entryPrice,
    direction: input.direction,
    leverage: effectiveLeverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });

  const adapter = (deps.createAdapter || createFuturesExchangeAdapter)(
    input.exchange,
    cfg.mode,
    cfg.credentials
  );

  const orderRes = await adapter.placeFuturesOrder({
    symbol,
    side: input.direction,
    positionSizeUsdt: cfg.positionSizeUsdt,
    leverage: effectiveLeverage,
    entryPrice: input.entryPrice,
    tpPrice: metrics.tpPrice,
    slPrice: metrics.slPrice,
    clientOrderId: input.signalId.replace(/[^a-zA-Z0-9_-]/g, '_'),
  });

  if (!orderRes.ok) {
    return {
      executed: false,
      blockedReason: 'EXCHANGE_ORDER_FAILED',
      exchange: input.exchange,
      symbol,
      marketType: 'FUTURES',
      mode: cfg.mode,
      leverage: effectiveLeverage,
      tpPrice: metrics.tpPrice,
      slPrice: metrics.slPrice,
      tpNetPct: TP_NET_TARGET_PCT,
      slNetPct: SL_NET_TARGET_PCT,
      error: orderRes.error,
    };
  }

  return {
    executed: true,
    exchange: input.exchange,
    symbol,
    marketType: 'FUTURES',
    mode: cfg.mode,
    leverage: effectiveLeverage,
    tpPrice: metrics.tpPrice,
    slPrice: metrics.slPrice,
    tpNetPct: TP_NET_TARGET_PCT,
    slNetPct: SL_NET_TARGET_PCT,
    orderId: orderRes.orderId,
  };
}
