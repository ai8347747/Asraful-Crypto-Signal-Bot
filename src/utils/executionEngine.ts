import { evaluateRisk, DEFAULT_RISK_CONFIG } from './riskManagementEngine';

export type ExchangeName = 'binance' | 'bybit';
export type TradingEnvironment = 'PAPER' | 'TESTNET' | 'LIVE';

export interface ExchangeCredentials {
  exchange: ExchangeName;
  env: TradingEnvironment;
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export interface OrderRequest {
  idempotencyKey: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT' | 'STOP_MARKET' | 'TAKE_PROFIT';
  price?: number;
  stopLoss: number;
  takeProfitPrices: number[];
  leverage: number;
  quantity: number;
  notionalUsd: number;
  sizingMode: 'FIXED_USDT' | 'RISK_BASED';
}

export interface ExecutionResult {
  success: boolean;
  orderId?: string;
  exchange: ExchangeName;
  env: TradingEnvironment;
  symbol: string;
  executedPrice: number;
  executedQty: number;
  leverage: number;
  timestamp: number;
  error?: string;
  auditMessage: string;
}

export interface ExchangeAccountStatus {
  connected: boolean;
  exchange: ExchangeName;
  env: TradingEnvironment;
  balanceUsd: number;
  availableUsd: number;
  usedMargin: number;
  latencyMs: number;
  permissions: {
    read: boolean;
    trade: boolean;
    withdraw: boolean; // Always false
  };
}

const processedIdempotencyKeys = new Set<string>();

/**
 * Real Execution Adapter — strictly forbids fake/simulated order fills or fake latencies.
 * Validates risk rules and routes only when a verified backend exchange execution endpoint is active.
 */
export async function executeExchangeOrder(
  creds: ExchangeCredentials,
  request: OrderRequest,
  accountEquity: number,
  availableBalance: number
): Promise<ExecutionResult> {
  const timestamp = Date.now();

  if (processedIdempotencyKeys.has(request.idempotencyKey)) {
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: request.price || 0,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: `Duplicate order rejected by idempotency key: ${request.idempotencyKey}`,
      auditMessage: 'Idempotency guard prevented duplicate submission.',
    };
  }

  if (!request.price || !Number.isFinite(request.price) || request.price <= 0) {
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: 0,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: 'Missing live verified execution price.',
      auditMessage: 'Blocked order without live exchange price.',
    };
  }

  const riskCheck = evaluateRisk({
    signalId: request.idempotencyKey,
    symbol: request.symbol,
    side: request.side,
    entryPrice: request.price,
    stopLossPrice: request.stopLoss,
    takeProfitPrices: request.takeProfitPrices,
    leverage: request.leverage,
    sizingMode: request.sizingMode,
    riskPercentage: 1.0,
    accountEquity,
    availableBalance,
    usedMargin: Math.max(0, accountEquity - availableBalance),
    openPositionsCount: 0,
    dailyPnL: 0,
    weeklyPnL: 0,
    monthlyPnL: 0,
    currentDrawdown: 0,
    consecutiveLosses: 0,
    btcVolatility: 1.0,
    fundingRate: 0,
    liquidationDistancePct: 35,
    existingCorrelatedExposure: 0,
    tradingMode: creds.env,
    config: DEFAULT_RISK_CONFIG,
    circuitBreakerActive: false,
    killSwitchActive: false,
  });

  if (riskCheck.status === 'REJECTED') {
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: request.price,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: riskCheck.reasonEnglish,
      auditMessage: `Risk Engine Rejection: ${riskCheck.violations.join(', ')}`,
    };
  }

  processedIdempotencyKeys.add(request.idempotencyKey);

  // Never fabricate fake order IDs or simulated fills; route honestly through server endpoint
  try {
    const res = await fetch('/api/cornix/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: request.symbol,
        direction: request.side,
        entryPrice: request.price,
        stopLoss: request.stopLoss,
        tp1: request.takeProfitPrices[0] || 0,
        leverage: request.leverage,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: request.price,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error:
        data?.error ||
        'Direct signed exchange order routing is not configured on the server. Zero simulated orders were created.',
      auditMessage: 'No simulated order generated; real signed exchange gateway required.',
    };
  } catch {
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: request.price,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: 'Unable to reach server execution gateway.',
      auditMessage: 'Network failure reaching execution gateway.',
    };
  }
}

/**
 * Live Exchange Connectivity Probe (uses real measured latency from /api/system/live-health, zero fake balances).
 */
export async function fetchExchangeAccountStatus(creds: ExchangeCredentials): Promise<ExchangeAccountStatus> {
  let latencyMs = 0;
  let marketReachable = false;
  try {
    const res = await fetch('/api/system/live-health', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const target = (data?.exchanges || []).find((ex: any) =>
        String(ex?.name || '').toLowerCase().includes(creds.exchange)
      );
      if (target) {
        latencyMs = Number(target.latencyMs) || 0;
        marketReachable = target.status === 'ONLINE';
      }
    }
  } catch {
    // Offline
  }

  return {
    connected: false,
    exchange: creds.exchange,
    env: creds.env,
    balanceUsd: 0,
    availableUsd: 0,
    usedMargin: 0,
    latencyMs,
    permissions: {
      read: marketReachable,
      trade: false,
      withdraw: false,
    },
  };
}
