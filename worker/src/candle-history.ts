export type MarketTimeframe = "5s" | "10s" | "15s" | "30s" | "1m" | "2m" | "3m" | "5m" | "10m" | "15m" | "30m" | "1h" | "4h" | "1d";

export const MARKET_FRAME_MS: Record<MarketTimeframe, number> = {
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
