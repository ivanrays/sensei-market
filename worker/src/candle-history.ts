export type MarketTimeframe = "5s" | "15s" | "30s" | "1m" | "3m" | "5m" | "15m";

export const MARKET_FRAME_MS: Record<MarketTimeframe, number> = {
  "5s": 5_000,
  "15s": 15_000,
  "30s": 30_000,
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
};

/** True only after the candle's entire UTC bucket has elapsed. */
export function isClosedBucket(
  candleTime: number,
  timeframe: MarketTimeframe,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(candleTime) || !Number.isFinite(now)) return false;
  const duration = MARKET_FRAME_MS[timeframe];
  return candleTime < Math.floor(now / duration) * duration;
}
