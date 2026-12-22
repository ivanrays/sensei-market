import { describe, expect, it } from "vitest";
import { customStrategyEngineSupport, evaluateCustomStrategy } from "../worker/src/custom-strategy";
import type { Candle } from "../src/core/market/types";

function risingCandles(count = 40): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const open = 1 + i * 0.001;
    return {
      symbol: "EURUSD", timeframe: "1m", timestamp: 1_700_000_000_000 + i * 60_000,
      open, high: open + 0.0015, low: open - 0.0002, close: open + 0.001,
      volume: 10, tickCount: 8, isClosed: true
    };
  });
}

describe("custom strategy engine", () => {
  it("evaluates a saved EMA rule and returns a direction", () => {
    const config = {
      name: "EMA custom", timeframe: 60, expiration: 60, direction: "both",
      logic: "score", confirmations: 1, mtf: "off", regime: "any",
      volatility: "any", trendFilter: "off", session: "any",
      rules: [{ indicator: "ema", operator: "above", value: "EMA 9", period: 9, weight: 2, timeframe: "current", signalMode: "auto" }]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-ema-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
    expect(result.suggestedExpirySeconds).toBe(60);
  });

  it("does not claim readiness for indicators the evaluator cannot execute", () => {
    const config = {
      timeframe: 60, expiration: 60, mtf: "off",
      rules: [{ indicator: "chartPattern", operator: "signal", period: 100 }]
    };
    expect(customStrategyEngineSupport(config)).toMatchObject({
      supported: false,
      reason: "CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:chartPattern"
    });
  });
});
