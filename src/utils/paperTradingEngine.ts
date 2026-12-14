export interface PaperPosition {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  sizeUsd: number;
  leverage: number;
  marginUsd: number;
  sl: number;
  tp: number;
  pnlUsd: number;
  roePercent: number;
  openedAt: number;
}

export interface PaperClosedTrade {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  roePercent: number;
  closeReason: 'TP Hit' | 'SL Hit' | 'Manual Close';
  closedAt: number;
}

export interface PaperAccountState {
  balanceUsd: number;
  availableUsd: number;
  totalEquityUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  positions: PaperPosition[];
  closedTrades: PaperClosedTrade[];
}

export const INITIAL_PAPER_ACCOUNT: PaperAccountState = {
  balanceUsd: 10000,
  availableUsd: 10000,
  totalEquityUsd: 10000,
  unrealizedPnlUsd: 0,
  realizedPnlUsd: 0,
  positions: [],
  closedTrades: []
};
