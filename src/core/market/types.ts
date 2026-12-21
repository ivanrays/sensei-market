export type Timeframe = "5s" | "15s" | "30s" | "1m" | "3m" | "5m" | "15m";
export type SignalDirection = "CALL" | "PUT" | "WAIT";
export type TickSide = "buy" | "sell" | "unknown";

export interface MarketTick {
  symbol: string;
  /** Unix epoch in milliseconds. */
  timestamp: number;
  price: number;
  volume?: number;
  side?: TickSide;
  source: string;
}

export interface Candle {
  symbol: string;
  timeframe: Timeframe;
  /** UTC bucket start, Unix epoch milliseconds. */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickCount: number;
  isClosed: boolean;
}

export interface FeedHealth {
  connected: boolean;
  source: string | null;
  lastTickAt: number | null;
  lastError: string | null;
  staleAfterMs: number;
}

export interface StrategySignal {
  strategyId: string;
  symbol: string;
  direction: SignalDirection;
  /** Confidence/confluence score, not a probability of winning. */
  score: number;
  chartTimeframe: Timeframe;
  suggestedExpirySeconds: number | null;
  reasons: string[];
  evaluatedAt: number;
  dataThrough: number;
}

export interface StrategyDefinition {
  id: string;
  name: string;
  category: "trend" | "reversal" | "breakout" | "levels" | "momentum" | "hybrid";
  supportedTimeframes: Timeframe[];
  defaultExpirySeconds: number[];
  minimumCandles: number;
}