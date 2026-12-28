import { describe, expect, it } from "vitest";
import { evaluateMarketFreshness } from "./market-clock";

describe("evaluateMarketFreshness", () => {
  const now = 1_798_440_000_000;
  const duration = 15_000;

  it("accepts a fresh broker candle when the observed clock is two hours ahead", () => {
    const result = evaluateMarketFreshness(now + 7_200_000 - duration, duration, now, 7_200);
    expect(result.staleData).toBe(false);
    expect(result.dataAgeMs).toBe(0);
    expect(result.brokerClockOffsetSec).toBe(7_200);
  });

  it("rejects genuinely old candles even with a broker offset", () => {
    const result = evaluateMarketFreshness(now + 7_200_000 - duration - 60_000, duration, now, 7_200);
    expect(result.staleData).toBe(true);
    expect(result.dataAgeMs).toBe(60_000);
  });

  it("rejects candles too far in the future", () => {
    const result = evaluateMarketFreshness(now + 7_200_000 + duration * 4, duration, now, 7_200);
    expect(result.staleData).toBe(true);
    expect(result.dataAgeMs).toBe(-duration * 5);
  });

  it("does not trust an out-of-range or malformed offset", () => {
    const future = now + 7_200_000;
    const result = evaluateMarketFreshness(future, duration, now, 99_999);
    expect(result.staleData).toBe(true);
    expect(result.brokerClockOffsetSec).toBe(0);
    const malformed = evaluateMarketFreshness(future, duration, now, "not-a-number");
    expect(malformed.staleData).toBe(true);
    expect(malformed.brokerClockOffsetSec).toBe(0);
  });

  it("rejects missing candle timestamps", () => {
    const result = evaluateMarketFreshness(undefined, duration, now, 7_200);
    expect(result.staleData).toBe(true);
    expect(result.dataAgeMs).toBeNull();
  });
});
