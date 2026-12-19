/**
 * Supervised Bridge between Node.js (Express + 24/7 Scanner Worker) and the
 * Python FastAPI Quantitative & Statistical/ML Microservice (127.0.0.1:8001).
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerIndicatorWeightRecord {
  indicatorId: string;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
  historicalWinRatePct: number;
  regimeFitPct: number;
  hybridWeightScore: number;
  falseVetoRatePct: number;
  needsCalibration: boolean;
  updatedAt?: number;
}

export interface PythonAnalyzePayload {
  symbol: string;
  timeframe: string;
  direction?: 'LONG' | 'SHORT';
  candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  btc_candles?: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  orderflow?: Record<string, unknown>;
  indicator_weights?: Record<string, ServerIndicatorWeightRecord>;
}

export interface PythonPostMortemPayload {
  symbol: string;
  mode: 'TP' | 'SL';
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entry_price: number;
  stop_loss: number;
  original_stop_loss?: number;
  tp_targets?: Array<{ level: number; price: number; hit?: boolean; hitTimestamp?: number }>;
  tp1?: number;
  entry_timestamp: number;
  hit_timestamp?: number;
  hit_price?: number;
  leverage: number;
  candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  btc_candles?: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  entry_indicator_snapshot?: Array<Record<string, unknown>>;
  orderflow_snapshot?: Record<string, unknown>;
  indicator_weights?: Record<string, ServerIndicatorWeightRecord>;
}

const PYTHON_PORT = Number(process.env.PYTHON_QUANT_PORT) || 8001;
const PYTHON_BASE_URL = `http://127.0.0.1:${PYTHON_PORT}`;
const WEIGHTS_STORE_PATH = path.join(os.tmpdir(), 'asraful_hybrid_weights_v1.json');

let pythonProc: ChildProcess | null = null;
let isShuttingDown = false;
let restartCount = 0;
let restartTimer: NodeJS.Timeout | null = null;
let lastPythonError: string | null = null;
let cachedWeights: Record<string, ServerIndicatorWeightRecord> | null = null;

function resolvePythonExecutable(): string {
  const cwdVenv = path.resolve(process.cwd(), '.venv', 'bin', 'python');
  if (fs.existsSync(cwdVenv)) return cwdVenv;
  const cwdVenv3 = path.resolve(process.cwd(), '.venv', 'bin', 'python3');
  if (fs.existsSync(cwdVenv3)) return cwdVenv3;
  return 'python3';
}

export function loadServerIndicatorWeights(): Record<string, ServerIndicatorWeightRecord> {
  if (cachedWeights) return cachedWeights;
  try {
    if (fs.existsSync(WEIGHTS_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WEIGHTS_STORE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        cachedWeights = parsed as Record<string, ServerIndicatorWeightRecord>;
        return cachedWeights;
      }
    }
  } catch {
    // Ignore corrupt file
  }
  cachedWeights = {};
  return cachedWeights;
}

export function saveServerIndicatorWeights(
  weights: Record<string, ServerIndicatorWeightRecord>
): Record<string, ServerIndicatorWeightRecord> {
  cachedWeights = weights;
  try {
    const tmp = `${WEIGHTS_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(weights), 'utf8');
    fs.renameSync(tmp, WEIGHTS_STORE_PATH);
  } catch {
    // Non-fatal
  }
  return weights;
}

export function mergeServerIndicatorWeights(
  incoming: Record<string, Partial<ServerIndicatorWeightRecord>>
): Record<string, ServerIndicatorWeightRecord> {
  const current = { ...loadServerIndicatorWeights() };
  const now = Date.now();
  for (const [id, rec] of Object.entries(incoming || {})) {
    if (!id || !rec || typeof rec !== 'object') continue;
    const prev = current[id];
    const nextTotal =
      (Number(rec.wins) || 0) +
      (Number(rec.losses) || 0) +
      (Number(rec.falseVetoes) || 0) +
      (Number(rec.correctVetoes) || 0);
    const prevTotal = prev
      ? (prev.wins || 0) + (prev.losses || 0) + (prev.falseVetoes || 0) + (prev.correctVetoes || 0)
      : -1;
    if (!prev || nextTotal >= prevTotal) {
      current[id] = {
        indicatorId: id,
        wins: Number(rec.wins) || 0,
        losses: Number(rec.losses) || 0,
        falseVetoes: Number(rec.falseVetoes) || 0,
        correctVetoes: Number(rec.correctVetoes) || 0,
        historicalWinRatePct: Number(rec.historicalWinRatePct) || 65,
        regimeFitPct: Number(rec.regimeFitPct) || 68,
        hybridWeightScore: Number(rec.hybridWeightScore) || 66,
        falseVetoRatePct: Number(rec.falseVetoRatePct) || 0,
        needsCalibration: Boolean(rec.needsCalibration),
        updatedAt: now,
      };
    }
  }
  return saveServerIndicatorWeights(current);
}

const MAX_PYTHON_RESTARTS = 5;
let pythonDisabledReason: string | null = null;

export function startPythonQuantService(): void {
  if (isShuttingDown || pythonProc || pythonDisabledReason) return;
  const pythonBin = resolvePythonExecutable();

  try {
    const child = spawn(
      pythonBin,
      [
        '-m',
        'uvicorn',
        'python_quant.main:app',
        '--host',
        '127.0.0.1',
        '--port',
        String(PYTHON_PORT),
        '--log-level',
        'warning',
      ],
      {
        cwd: process.cwd(),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PYTHONUNBUFFERED: '1',
        },
      }
    );

    pythonProc = child;
    lastPythonError = null;
    let stderrBuf = '';

    child.stdout?.on('data', (buf: Buffer) => {
      const msg = buf.toString('utf8').trim();
      if (msg) console.log(`[python-quant] ${msg}`);
    });

    child.stderr?.on('data', (buf: Buffer) => {
      const msg = buf.toString('utf8').trim();
      if (msg) {
        stderrBuf += `${msg}\n`;
        lastPythonError = msg.slice(0, 300);
        if (!/INFO:|WARNING:|No module named (uvicorn|fastapi)/i.test(msg)) {
          console.error(`[python-quant] ${msg}`);
        }
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      lastPythonError = err.message;
      if (err.code === 'ENOENT') {
        pythonDisabledReason = `Python binary not found (${pythonBin})`;
        console.log('[python-quant] Optional Python microservice skipped (python3 not available in this runtime).');
        return;
      }
      console.error('[python-quant] spawn error:', err.message);
    });

    child.on('exit', (code, signal) => {
      pythonProc = null;
      if (isShuttingDown || pythonDisabledReason) return;
      if (/No module named (uvicorn|fastapi|pydantic|numpy|pandas)/i.test(stderrBuf)) {
        pythonDisabledReason = stderrBuf.trim().slice(0, 200);
        console.log(
          '[python-quant] Optional Python microservice disabled (missing Python packages in this runtime; TypeScript quant engine remains active).'
        );
        return;
      }
      restartCount += 1;
      if (restartCount > MAX_PYTHON_RESTARTS) {
        pythonDisabledReason = `Exceeded max restarts (${MAX_PYTHON_RESTARTS})`;
        console.warn('[python-quant] Disabled after repeated exits; TypeScript quant engine remains active.');
        return;
      }
      const delayMs = Math.min(30_000, 1500 * Math.min(10, restartCount));
      console.warn(
        `[python-quant] exited (code=${code}, signal=${signal}); restarting in ${delayMs}ms...`
      );
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        startPythonQuantService();
      }, delayMs);
    });
  } catch (err) {
    lastPythonError = err instanceof Error ? err.message : String(err);
  }
}

export function stopPythonQuantService(): void {
  isShuttingDown = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (pythonProc) {
    try {
      pythonProc.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
    pythonProc = null;
  }
}

async function fetchPythonJson<T = any>(
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs = 7000
): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${PYTHON_BASE_URL}${endpoint}`, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getPythonQuantHealth(): Promise<{
  running: boolean;
  healthy: boolean;
  pid: number | null;
  port: number;
  lastError: string | null;
  details: any;
}> {
  const details = await fetchPythonJson('/health', 'GET', undefined, 2500);
  return {
    running: Boolean(pythonProc),
    healthy: Boolean(details?.status === 'HEALTHY'),
    pid: pythonProc?.pid ?? null,
    port: PYTHON_PORT,
    lastError: lastPythonError,
    details,
  };
}

const CANONICAL_CORE_INDICATOR_NAMES: Record<string, string> = {
  ema_ribbon: 'EMA Ribbon (20 / 50 / 200)',
  supertrend: 'Supertrend (10, 3)',
  ichimoku: 'Ichimoku Kumo Cloud & TK Cross (9/26/52)',
  rsi_14: 'Relative Strength Index (RSI 14)',
  macd_12_26_9: 'MACD Momentum (12 / 26 / 9)',
  adx_filter: 'ADX / DMI Trend Strength (14)',
  atr_sizing: 'Average True Range (ATR 14)',
  vwap_vol: 'Session VWAP Fair Value',
  volume_spike: 'Volume Spike vs 20-SMA',
  cvd_obv: 'CVD / OBV Aggressive Flow',
  check_open_interest: 'Open Interest & Capital Flow',
  vpvr_profile: 'Volume Profile (VPVR POC / VAH / VAL)',
  smc_zones: 'SMC Order Blocks & Fair Value Gaps (FVG)',
  check_chandelier_exit: 'Chandelier Exit (ATR 22, 3.0x)',
  check_spot_perp_basis: 'Spot vs. Perp Basis Premium',
  check_btc_guard: 'BTC Dump Guard (Correlation Filter)',
  zscore_20: 'Mean-Reversion Z-Score (20) Anti-Chase',
  mtf_ensemble: 'Multi-Timeframe Momentum Ensemble (1x-8x)',
};

export function normalizePythonPostMortemAudit(result: any): any {
  if (!result || !Array.isArray(result.auditItems)) return result;
  const isLong = String(result.direction || 'LONG').toUpperCase() !== 'SHORT';
  const favorable = isLong ? 'BULLISH' : 'BEARISH';
  const isSlOutcome =
    String(result.mode || 'TP').toUpperCase() === 'SL' || Boolean(result.slBreachedBeforeTp1);

  const normalizedItems = result.auditItems.map((item: any) => {
    const id = String(item?.id || '');
    const fullName = CANONICAL_CORE_INDICATOR_NAMES[id] || String(item?.name || id);
    const entSig = String(item?.entrySignal || 'NEUTRAL');
    const hitSig = String(item?.hitSignal || 'NEUTRAL');
    let verdict = String(item?.auditVerdict || '');
    let reason = String(item?.auditReason || '');

    if (isSlOutcome && entSig === favorable && hitSig === 'NEUTRAL') {
      verdict = 'Confirmed -> Weakened to Neutral';
      reason = `Confirmed ${isLong ? 'LONG' : 'SHORT'} (${item.entryBadge}) at Entry, weakened to NEUTRAL by SL Hit (${item.hitBadge}).`;
    }
    return {
      ...item,
      name: fullName,
      auditVerdict: verdict,
      auditReason: reason,
    };
  });

  return {
    ...result,
    auditItems: normalizedItems,
  };
}

export async function callPythonAnalyze(
  payload: PythonAnalyzePayload,
  timeoutMs = 6000
): Promise<any | null> {
  return fetchPythonJson(
    '/analyze',
    'POST',
    {
      ...payload,
      indicator_weights: payload.indicator_weights ?? loadServerIndicatorWeights(),
    },
    timeoutMs
  );
}

export async function callPythonPostMortem(
  payload: PythonPostMortemPayload,
  timeoutMs = 9000
): Promise<any | null> {
  const result = await fetchPythonJson(
    '/post-mortem',
    'POST',
    {
      ...payload,
      indicator_weights: payload.indicator_weights ?? loadServerIndicatorWeights(),
    },
    timeoutMs
  );
  if (result?.updatedWeights && typeof result.updatedWeights === 'object') {
    mergeServerIndicatorWeights(result.updatedWeights);
  }
  return normalizePythonPostMortemAudit(result);
}
