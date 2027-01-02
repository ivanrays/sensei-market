import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/core/market/types";
import { evaluateOtcSma100Stoch15x5 } from "./custom-otc-sma100-stoch";

function candle(symbol: string, timeframe: "5s" | "15s", timestamp: number, price: number): Candle {
  return { symbol, timeframe, timestamp, open: price, high: price + 0.0005, low: price - 0.0005, close: price, volume: 1, tickCount: 1, isClosed: true };
}

describe("SENSEI OTC SMA100/Stochastic 15s/5s", () => {
  it("waits until both timeframes have enough closed candles", () => {
    const entry = Array.from({ length: 19 }, (_, i) => candle("EURUSD_otc", "5s", 1_800_000_000_000 + i * 5_000, 1.1 + i * 0.0001));
    const trend = Array.from({ length: 101 }, (_, i) => candle("EURUSD_otc", "15s", 1_800_000_000_000 + i * 15_000, 1.1 + i * 0.0001));
    const result = evaluateOtcSma100Stoch15x5("EURUSD_otc", entry, trend, 1_800_000_200_000);
    expect(result.direction).toBe("WAIT");
    expect(result.reasons[0]).toContain("5s=19/20");
  });

  it("rejects stale multi-timeframe candles", () => {
    const base = 1_800_000_000_000;
    const entry = Array.from({ length: 30 }, (_, i) => candle("EURUSD_otc", "5s", base + i * 5_000, 1.1 + i * 0.0001));
    const trendStart = base + 145_000 - 109 * 15_000;
    const trend = Array.from({ length: 110 }, (_, i) => candle("EURUSD_otc", "15s", trendStart + i * 15_000, 1.1 + i * 0.0001));
    const result = evaluateOtcSma100Stoch15x5("EURUSD_otc", entry, trend, base + 300_000);
    expect(result.direction).toBe("WAIT");
    expect(result.reasons).toContain("STALE_OR_FUTURE_MULTI_TIMEFRAME_DATA");
  });

  it("emits CALL on an upward 20 cross with a rising SMA100 trend", () => {
    const base = 1_800_000_000_000;
    const trend = Array.from({ length: 110 }, (_, i) => {
      const price = 1.1 + i * 0.0001;
      return { ...candle("EURUSD_otc", "15s", base + 80_000 + i * 15_000, price), high: price + 0.00001, low: price - 0.00001 };
    });
    const entry = Array.from({ length: 20 }, (_, i) => ({
      ...candle("EURUSD_otc", "5s", base + 1_620_000 + i * 5_000, i === 19 ? 50 : 10),
      high: 100, low: 0,
    }));
    const result = evaluateOtcSma100Stoch15x5("EURUSD_otc", entry, trend, base + 1_716_000);
    expect(result.direction).toBe("CALL");
    expect(result.suggestedExpirySeconds).toBe(5);
  });

  it("emits PUT on a downward 80 cross with a falling SMA100 trend", () => {
    const base = 1_800_000_000_000;
    const trend = Array.from({ length: 110 }, (_, i) => {
      const price = 1.2 - i * 0.0001;
      return { ...candle("EURUSD_otc", "15s", base + 80_000 + i * 15_000, price), high: price + 0.00001, low: price - 0.00001 };
    });
    const entry = Array.from({ length: 20 }, (_, i) => ({
      ...candle("EURUSD_otc", "5s", base + 1_620_000 + i * 5_000, i === 19 ? 50 : 90),
      high: 100, low: 0,
    }));
    const result = evaluateOtcSma100Stoch15x5("EURUSD_otc", entry, trend, base + 1_716_000);
    expect(result.direction).toBe("PUT");
    expect(result.suggestedExpirySeconds).toBe(5);
  });

  it("blocks a stochastic trigger when the 15s SMA100 trend is flat", () => {
    const base = 1_800_000_000_000;
    const trend = Array.from({ length: 110 }, (_, i) => ({
      ...candle("EURUSD_otc", "15s", base + 80_000 + i * 15_000, 1.1),
      high: 1.10001, low: 1.09999,
    }));
    const entry = Array.from({ length: 20 }, (_, i) => ({
      ...candle("EURUSD_otc", "5s", base + 1_620_000 + i * 5_000, i >= 17 ? 30 : 10),
      high: 100, low: 0,
    }));
    const result = evaluateOtcSma100Stoch15x5("EURUSD_otc", entry, trend, base + 1_716_000);
    expect(result.direction).toBe("WAIT");
    expect(result.reasons).toContain("FLAT_15S_TREND");
  });
});
