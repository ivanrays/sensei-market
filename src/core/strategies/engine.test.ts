import { describe, expect, it } from "vitest";
import { evaluateStrategy } from "./engine";
import type { Candle } from "../market/types";

const ID = "custom-sensei-otc-sma-stoch";
const ENTRY_END = 1_800_000_000_000;

function candle(timeframe: "5s" | "15s", timestamp: number, close: number, low = close - 1, high = close + 1): Candle {
  return { symbol: "EURUSD_otc", timeframe, timestamp, open: close, high, low, close, volume: 1, tickCount: 1, isClosed: true };
}

function trendCandles(up: boolean): Candle[] {
  return Array.from({ length: 101 }, (_, index) => {
    const close = up ? 100 + index : 200 - index;
    return candle("15s", ENTRY_END - 15_000 - (100 - index) * 15_000, close);
  });
}

function flatTrendCandles(): Candle[] {
  return Array.from({ length: 101 }, (_, index) =>
    candle("15s", ENTRY_END - 15_000 - (100 - index) * 15_000, 150),
  );
}

function entryCandles(crossUp: boolean, finalCloseOverride?: number): Candle[] {
  return Array.from({ length: 18 }, (_, index) => {
    const isLast = index === 17;
    const close = crossUp ? (isLast ? (finalCloseOverride ?? 106.5) : 100.5) : (isLast ? (finalCloseOverride ?? 103.5) : 109.5);
    return candle("5s", ENTRY_END - (17 - index) * 5_000, close, 100, 110);
  });
}

function evaluate(upTrend: boolean, crossUp: boolean, contextCandles = trendCandles(upTrend), finalCloseOverride?: number) {
  return evaluateStrategy(ID, {
    symbol: "EURUSD_otc",
    timeframe: "5s",
    candles: entryCandles(crossUp, finalCloseOverride),
    contextCandles,
    now: ENTRY_END + 5_000,
  });
}

describe("SENSEI Precision 15/5", () => {
  it("only produces CALL when the 15s SMA100 trend is rising and 5s Stochastic crosses up through 20", () => {
    expect(evaluate(true, true).direction).toBe("CALL");
    expect(evaluate(false, true).direction).toBe("WAIT");
  });

  it("only produces PUT when the 15s SMA100 trend is falling and 5s Stochastic crosses down through 80", () => {
    expect(evaluate(false, false).direction).toBe("PUT");
    expect(evaluate(true, false).direction).toBe("WAIT");
  });

  it("rejects late threshold crosses beyond the configured K limits", () => {
    expect(evaluate(true, true, trendCandles(true), 109.5).direction).toBe("WAIT");
    expect(evaluate(false, false, trendCandles(false), 100.5).direction).toBe("WAIT");
  });

  it("filters sideways 15s markets even when the 5s trigger appears", () => {
    expect(evaluate(true, true, flatTrendCandles()).direction).toBe("WAIT");
  });

  it("requires the separate 15s candle context", () => {
    expect(evaluate(true, true, []).direction).toBe("WAIT");
  });

  it("rejects a 15s context that is too far behind the 5s entry candle", () => {
    const old = trendCandles(true).map((item) => ({ ...item, timestamp: item.timestamp - 60_000 }));
    expect(evaluate(true, true, old).direction).toBe("WAIT");
  });

  it("uses a fixed 5-second expiry only when a valid signal exists", () => {
    const signal = evaluate(true, true);
    expect(signal.suggestedExpirySeconds).toBe(5);
    expect(evaluate(true, false).suggestedExpirySeconds).toBeNull();
  });
});
