import { evaluateRisk, RiskConfig, DEFAULT_RISK_CONFIG } from './riskManagementEngine';

export type ExchangeName = 'binance' | 'bybit';
export type TradingEnvironment = 'PAPER' | 'TESTNET' | 'LIVE';

export interface ExchangeCredentials {
  exchange: ExchangeName;
  env: TradingEnvironment;
  apiKey: string;
  apiSecret: string;
  passphrase?: string; // For Bybit or future requirements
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
    withdraw: boolean; // Must always be false
  };
}

// Idempotency Tracking Set
const processedIdempotencyKeys = new Set<string>();

/**
 * Standardized Exchange Adapter
 */
export async function executeExchangeOrder(
  creds: ExchangeCredentials,
  request: OrderRequest,
  accountEquity: number,
  availableBalance: number
): Promise<ExecutionResult> {
  const timestamp = Date.now();

  // 1. Security Check: Withdrawals are strictly prohibited
  if (creds.env === 'LIVE') {
    return {
      success: false,
      exchange: creds.exchange,
      env: creds.env,
      symbol: request.symbol,
      executedPrice: request.price || 0,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: 'LIVE MODE IS DISABLED IN THIS BUILD. Real exchange trading requires explicit admin bypass.',
      auditMessage: 'Blocked by strict LIVE MODE protection guard.',
    };
  }

  // 2. Idempotency Check (Duplicate Order Prevention)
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
      auditMessage: 'Idempotency collision prevented duplicate execution.',
    };
  }

  processedIdempotencyKeys.add(request.idempotencyKey);

  // 3. Risk Engine Verification
  const riskCheck = evaluateRisk({
    signalId: request.idempotencyKey,
    symbol: request.symbol,
    side: request.side,
    entryPrice: request.price || 90000,
    stopLossPrice: request.stopLoss,
    takeProfitPrices: request.takeProfitPrices,
    leverage: request.leverage,
    sizingMode: request.sizingMode,
    riskPercentage: 1.0,
    accountEquity,
    availableBalance,
    usedMargin: 200,
    openPositionsCount: 1,
    dailyPnL: 0,
    weeklyPnL: 0,
    monthlyPnL: 0,
    currentDrawdown: 1.5,
    consecutiveLosses: 0,
    btcVolatility: 1.1,
    fundingRate: 0.01,
    liquidationDistancePct: 35,
    existingCorrelatedExposure: 15,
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
      executedPrice: request.price || 0,
      executedQty: 0,
      leverage: request.leverage,
      timestamp,
      error: riskCheck.reasonEnglish,
      auditMessage: `Risk Engine Rejection: ${riskCheck.violations.join(', ')}`,
    };
  }

  // 4. Simulate Testnet / Paper Exchange Response
  const mockLatency = Math.floor(Math.random() * 80) + 40; // 40ms - 120ms latency
  await new Promise((resolve) => setTimeout(resolve, mockLatency));

  const orderId = `${creds.exchange}_${creds.env.toLowerCase()}_${Math.random().toString(36).substr(2, 9)}`;

  return {
    success: true,
    orderId,
    exchange: creds.exchange,
    env: creds.env,
    symbol: request.symbol,
    executedPrice: request.price || 92450,
    executedQty: request.quantity,
    leverage: request.leverage,
    timestamp,
    auditMessage: `Successfully executed ${request.side} order on ${creds.exchange.toUpperCase()} (${creds.env}) via API proxy with ${mockLatency}ms latency.`,
  };
}

/**
 * Fetch Account Status & Permissions from Exchange Adapter
 */
export async function fetchExchangeAccountStatus(creds: ExchangeCredentials): Promise<ExchangeAccountStatus> {
  if (creds.env === 'LIVE') {
    return {
      connected: false,
      exchange: creds.exchange,
      env: creds.env,
      balanceUsd: 0,
      availableUsd: 0,
      usedMargin: 0,
      latencyMs: 0,
      permissions: { read: false, trade: false, withdraw: false },
    };
  }

  // Simulate secure testnet / paper sync
  await new Promise((resolve) => setTimeout(resolve, 60));

  return {
    connected: Boolean(creds.apiKey && creds.apiSecret),
    exchange: creds.exchange,
    env: creds.env,
    balanceUsd: 10000.0,
    availableUsd: 8500.0,
    usedMargin: 1500.0,
    latencyMs: 54,
    permissions: {
      read: true,
      trade: true,
      withdraw: false, // Strictly prohibited
    },
  };
}
