import type { Candle, MarketTick, Timeframe } from "./types";

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "5s": 5_000,
  "10s": 10_000,
  "15s": 15_000,
  "30s": 30_000,
  "1m": 60_000,
  "2m": 120_000,
  "3m": 180_000,
  "5m": 300_000,
  "10m": 600_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export function bucketStart(timestamp: number, timeframe: Timeframe): number {
  const size = TIMEFRAME_MS[timeframe];
  return Math.floor(timestamp / size) * size;
}

/**
 * Stateful tick-to-candle aggregator. It keeps every tick contribution,
 * including multiple ticks within the same second. Callers should feed ticks
 * in timestamp order; late ticks are rejected rather than corrupting OHLC.
 */
export class CandleAggregator {
  private readonly current = new Map<string, Candle>();
  private readonly lastTickAt = new Map<string, number>();

  constructor(private readonly onClosed?: (candle: Candle) => void) {}

  push(tick: MarketTick, timeframe: Timeframe): Candle | null {
    if (!Number.isFinite(tick.timestamp) || !Number.isFinite(tick.price) || tick.price <= 0) {
      throw new Error("Tick timestamp and price must be finite; price must be positive.");
    }
    const start = bucketStart(tick.timestamp, timeframe);
    const key = `${tick.symbol}:${timeframe}`;
    const previous = this.current.get(key);

    if (!previous) {
      this.current.set(key, this.fromTick(tick, timeframe, start));
      this.lastTickAt.set(key, tick.timestamp);
      return null;
    }

    // Reject out-of-order ticks, including late ticks inside the active bucket.
    const lastTimestamp = this.lastTickAt.get(key) ?? previous.timestamp;
    if (tick.timestamp < lastTimestamp || start < previous.timestamp) return null;

    if (start === previous.timestamp) {
      previous.high = Math.max(previous.high, tick.price);
      previous.low = Math.min(previous.low, tick.price);
      previous.close = tick.price;
      previous.volume += Math.max(0, tick.volume ?? 0);
      previous.tickCount += 1;
      this.lastTickAt.set(key, tick.timestamp);
      return null;
    }

    const closed: Candle = { ...previous, isClosed: true };
    this.onClosed?.(closed);
    this.current.set(key, this.fromTick(tick, timeframe, start));
    this.lastTickAt.set(key, tick.timestamp);
    return closed;
  }

  snapshot(symbol: string, timeframe: Timeframe): Candle | null {
    const candle = this.current.get(`${symbol}:${timeframe}`);
    return candle ? { ...candle } : null;
  }

  private fromTick(tick: MarketTick, timeframe: Timeframe, timestamp: number): Candle {
    return {
      symbol: tick.symbol,
      timeframe,
      timestamp,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      volume: Math.max(0, tick.volume ?? 0),
      tickCount: 1,
      isClosed: false,
    };
  }
}