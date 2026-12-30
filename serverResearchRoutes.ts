import type { Express, Request, Response } from 'express';
import {
  fetchPublicPerpetualTickers,
  type PublicExchangeId,
} from './src/research/ccxtPublicMarketAdapter.ts';

const ALLOWED_PUBLIC_EXCHANGES = new Set<PublicExchangeId>([
  'binanceusdm',
  'bybit',
  'okx',
]);

/**
 * Registers an opt-in, read-only research endpoint.
 * Disabled by default. It cannot place orders or write production signals.
 */
export function registerOpenSourceResearchRoutes(app: Express): void {
  app.get('/api/research/open-source/ccxt/markets', async (req: Request, res: Response) => {
    if (process.env.OPEN_SOURCE_RESEARCH_ENABLED !== 'true') {
      return res.status(404).json({
        enabled: false,
        error: 'Open-source research endpoints are disabled.',
      });
    }

    const exchange = String(req.query.exchange || 'binanceusdm') as PublicExchangeId;
    if (!ALLOWED_PUBLIC_EXCHANGES.has(exchange)) {
      return res.status(400).json({
        enabled: true,
        error: 'Unsupported public exchange. Use binanceusdm, bybit, or okx.',
      });
    }

    try {
      const markets = await fetchPublicPerpetualTickers(exchange, { maxMarkets: 250 });
      const fresh = markets.filter((market) => !market.stale);
      return res.json({
        enabled: true,
        mode: 'READ_ONLY_RESEARCH',
        exchange,
        markets: fresh,
        diagnostics: {
          fetched: markets.length,
          fresh: fresh.length,
          stale: markets.length - fresh.length,
          signalDispatchEnabled: false,
          productionPersistenceEnabled: false,
          orderExecutionEnabled: false,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Public market research failed.';
      return res.status(502).json({
        enabled: true,
        mode: 'READ_ONLY_RESEARCH',
        exchange,
        error: message.slice(0, 240),
        signalDispatchEnabled: false,
        orderExecutionEnabled: false,
      });
    }
  });
}
