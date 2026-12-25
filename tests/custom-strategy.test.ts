import { describe, expect, it } from "vitest";
import { customStrategyEngineSupport, evaluateCustomStrategy, selectCustomStrategyCandles } from "../worker/src/custom-strategy";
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

describe("custom strategy candle selection", () => {
  it("matches the builder candle modes: current fallback, latest closed, previous closed", () => {
    const history = risingCandles();
    const live = { ...history[history.length - 1], timestamp: history[history.length - 1].timestamp + 60_000, isClosed: false };
    const source = [...history, live];
    // Current mode is evaluated on confirmed data until the live candle closes.
    expect(selectCustomStrategyCandles(source, 0)).toHaveLength(40);
    // -1 means the latest closed candle, not one candle earlier.
    expect(selectCustomStrategyCandles(source, -1)).toHaveLength(40);
    // -2 means the previous closed candle.
    expect(selectCustomStrategyCandles(source, -2)).toHaveLength(39);
    expect(selectCustomStrategyCandles(source, 0)?.at(-1)?.timestamp).toBe(history[39].timestamp);
    expect(selectCustomStrategyCandles(source, -1)?.at(-1)?.timestamp).toBe(history[39].timestamp);
    expect(selectCustomStrategyCandles(source, -2)?.at(-1)?.timestamp).toBe(history[38].timestamp);
  });

  it("rejects unsupported candle offsets", () => {
    expect(selectCustomStrategyCandles(risingCandles(), 1)).toBeNull();
  });
});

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



  it("uses a forming candle only when the strategy explicitly selects early entry mode", () => {
    const config = {
      timeframe: 60, expiration: 60, entryMode: "forming", logic: "score", confirmations: 1,
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    const history = risingCandles();
    const live = { ...history[history.length - 1], timestamp: history[history.length - 1].timestamp + 60_000, open: 1.2, high: 9, low: 0.1, close: 8, isClosed: false };
    const result = evaluateCustomStrategy("forming-mode-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: [...history, live], now: 1_700_000_000_000
    });
    expect(result.dataThrough).toBe(live.timestamp);
  });

  it("rejects sideways OTC price action when the chop filter is enabled", () => {
    const base = risingCandles(60);
    const sideways = base.map((c, i) => ({ ...c, close: 1 + (i % 2 ? 0.0001 : -0.0001), open: 1, high: 1.001, low: 0.999 }));
    const config = {
      timeframe: 60, expiration: 60, avoidChop: true, logic: "score", confirmations: 1,
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    const result = evaluateCustomStrategy("otc-chop-test", config, {
      symbol: "EURUSD_otc", timeframe: "1m", candles: sideways, now: 1_700_000_000_000
    });
    expect(result.direction).toBe("WAIT");
    expect(result.reasons).toContain("OTC_CHOP_FILTER_REJECTED");
  });

  it("generates OTC BUY only above SMA 100 on a bounded cross up through 20", () => {
    const candles: Candle[] = Array.from({ length: 105 }, (_, i) => {
      const close = i < 102 ? 0.2 : [0.1, 0.15, 0.4][i - 102];
      return {
        symbol: "EURUSD_otc", timeframe: "1m", timestamp: 1_700_000_000_000 + i * 60_000,
        open: close, high: 1, low: 0, close, volume: 10, tickCount: 8, isClosed: true
      };
    });
    const config = {
      timeframe: 60, expiration: 60, marketType: "otc", direction: "both",
      logic: "all", confirmations: 2,
      rules: [
        { indicator: "sma", operator: "trend", value: "SMA 100", period: 100, weight: 1, timeframe: "current", params: "period=100" },
        { indicator: "stochastic", operator: "levelCross", value: "20 / 80", period: 14, weight: 1, timeframe: "current", params: "k=14, d=3, smooth=3, buyBelow=20, sellAbove=80, buyMaxK=30, sellMinK=70" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("otc-sma-stoch-buy", config, {
      symbol: "EURUSD_otc", timeframe: "1m", candles, now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
    expect(result.suggestedExpirySeconds).toBe(60);
  });

  it("generates OTC SELL only below SMA 100 on a bounded cross down through 80", () => {
    const candles: Candle[] = Array.from({ length: 105 }, (_, i) => {
      const close = i < 102 ? 0.8 : [0.9, 0.85, 0.6][i - 102];
      return {
        symbol: "EURUSD_otc", timeframe: "1m", timestamp: 1_700_000_000_000 + i * 60_000,
        open: close, high: 1, low: 0, close, volume: 10, tickCount: 8, isClosed: true
      };
    });
    const config = {
      timeframe: 60, expiration: 120, marketType: "otc", direction: "both",
      logic: "all", confirmations: 2,
      rules: [
        { indicator: "sma", operator: "trend", value: "SMA 100", period: 100, weight: 1, timeframe: "current", params: "period=100" },
        { indicator: "stochastic", operator: "levelCross", value: "20 / 80", period: 14, weight: 1, timeframe: "current", params: "k=14, d=3, smooth=3, buyBelow=20, sellAbove=80, buyMaxK=30, sellMinK=70" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("otc-sma-stoch-sell", config, {
      symbol: "EURUSD_otc", timeframe: "1m", candles, now: 1_700_000_000_000
    });
    expect(result.direction).toBe("PUT");
    expect(result.suggestedExpirySeconds).toBe(120);
  });

  it("rejects late OTC stochastic entries after the 20/80 level has already overshot", () => {
    const make = (base: number, tail: number[]) => Array.from({ length: 105 }, (_, i) => {
      const close = i < 102 ? base : tail[i - 102];
      return {
        symbol: "EURUSD_otc", timeframe: "1m", timestamp: 1_700_000_000_000 + i * 60_000,
        open: close, high: 1, low: 0, close, volume: 10, tickCount: 8, isClosed: true
      };
    });
    const config = {
      timeframe: 60, expiration: 60, marketType: "otc", direction: "both",
      logic: "all", confirmations: 2,
      rules: [
        { indicator: "sma", operator: "trend", value: "SMA 100", period: 100, weight: 1, timeframe: "current", params: "period=100" },
        { indicator: "stochastic", operator: "levelCross", value: "20 / 80", period: 14, weight: 1, timeframe: "current", params: "k=14, d=3, smooth=3, buyBelow=20, sellAbove=80, buyMaxK=30, sellMinK=70" }
      ]
    };
    const lateBuy = evaluateCustomStrategy("otc-late-buy", config, {
      symbol: "EURUSD_otc", timeframe: "1m", candles: make(0.2, [0.1, 0.1, 0.9]), now: 1_700_000_000_000
    });
    const lateSell = evaluateCustomStrategy("otc-late-sell", config, {
      symbol: "EURUSD_otc", timeframe: "1m", candles: make(0.8, [0.9, 0.9, 0.1]), now: 1_700_000_000_000
    });
    expect(lateBuy.direction).toBe("WAIT");
    expect(lateSell.direction).toBe("WAIT");
  });

  it("ignores an unfinished candle so custom signals use closed chart data only", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    const history = risingCandles();
    const closedOnly = evaluateCustomStrategy("closed-only", config, {
      symbol: "EURUSD", timeframe: "1m", candles: history, now: 1_700_000_000_000
    });
    const withLiveCandle = evaluateCustomStrategy("with-live", config, {
      symbol: "EURUSD", timeframe: "1m",
      candles: [...history, {
        ...history[history.length - 1], timestamp: history[history.length - 1].timestamp + 60_000,
        open: 1.2, high: 9, low: 0.1, close: 8, isClosed: false
      }],
      now: 1_700_000_000_000
    });
    expect(withLiveCandle.direction).toBe(closedOnly.direction);
    expect(withLiveCandle.score).toBe(closedOnly.score);
    expect(withLiveCandle.dataThrough).toBe(closedOnly.dataThrough);
  });

  it("keeps chart timeframe independent from the selected expiry", () => {
    const config = {
      timeframe: 60, expiration: 15, logic: "score", confirmations: 1,
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    const result = evaluateCustomStrategy("expiry-independent-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(result.chartTimeframe).toBe("1m");
    expect(result.suggestedExpirySeconds).toBe(15);
  });

  it("treats indicator conditions that return filter results as filters in all-mode logic", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "all", confirmations: 1,
      rules: [
        { indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" },
        { indicator: "rsi", operator: "above", value: "50", period: 14, weight: 1, timeframe: "current" }
      ]
    };
    const accepted = evaluateCustomStrategy("filter-mode-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    const rejected = evaluateCustomStrategy("filter-mode-test", {
      ...config, rules: [config.rules[0], { ...config.rules[1], value: "101" }]
    }, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(accepted.direction).toBe("CALL");
    expect(rejected.direction).toBe("WAIT");
    expect(rejected.reasons).toContain("CUSTOM_STRATEGY_FILTER_REJECTED:rsi");
  });

  it("runs additional builder indicators such as SMA and RSI filters", () => {
    const config = {
      timeframe: 60, expiration: 30, logic: "score", confirmations: 1,
      rules: [
        { indicator: "sma", operator: "above", period: 9, weight: 2, timeframe: "current", signalMode: "auto" },
        { indicator: "rsi", operator: "above", value: "30", period: 14, weight: 1, timeframe: "current", signalMode: "filterOnly" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-sma-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
    expect(result.suggestedExpirySeconds).toBe(30);
  });

  it("supports grouped A/B rules when all groups agree", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "groups", confirmations: 2,
      rules: [
        { indicator: "ema", operator: "above", period: 9, weight: 2, group: "A", timeframe: "current" },
        { indicator: "sma", operator: "above", period: 12, weight: 1, group: "B", timeframe: "current" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-groups-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
  });








  it("supports advanced chart-formation indicators and the selectable pattern catalog", () => {
    const rules = [
      { indicator: "doubleTopBottom", operator: "signal", period: 100, weight: 1, timeframe: "current", params: "lookback=100, tolerance=25, touches=2" },
      { indicator: "headShoulders", operator: "signal", period: 100, weight: 1, timeframe: "current", params: "lookback=100, shoulderTolerance=30" },
      { indicator: "triangleWedge", operator: "signal", period: 100, weight: 1, timeframe: "current", params: "lookback=100, tolerance=25" },
      { indicator: "flagPennant", operator: "signal", period: 60, weight: 1, timeframe: "current", params: "lookback=60, pole=impulse, channel=compact" },
      { indicator: "channelPattern", operator: "signal", period: 80, weight: 1, timeframe: "current", params: "lookback=80, touches=2" },
      { indicator: "cupHandle", operator: "signal", period: 100, weight: 1, timeframe: "current", params: "lookback=100, handleMax=30" },
      { indicator: "diamondPattern", operator: "signal", period: 100, weight: 1, timeframe: "current", params: "lookback=100, expansion=true, compression=true" }
    ];
    for (const rule of rules) {
      expect(customStrategyEngineSupport({ timeframe: 60, logic: "score", rules: [rule] }), rule.indicator).toMatchObject({ supported: true });
    }
    const patterns = [
      "doubleTopBottom", "tripleTop", "tripleBottom", "headShoulders", "inverseHeadShoulders",
      "triangleWedge", "ascendingTriangle", "descendingTriangle", "risingWedge", "fallingWedge",
      "channelPattern", "bullChannel", "bearChannel", "rectangle", "flagPennant", "pennant",
      "cupHandle", "invertedCupHandle", "roundingBottom", "roundingTop", "diamondPattern",
      "trendChange", "breakoutRetest", "falseBreakout", "liquiditySweep", "orderBlock", "heikenReversal"
    ];
    expect(customStrategyEngineSupport({
      timeframe: 60, logic: "score", rules: [{ indicator: "ema", operator: "above", period: 9 }],
      patterns, patternSettings: { searchMode: "soft", lookback: 100, touches: 3, tolerance: 30, confirmation: "retest", strength: 65, freshOnly: true, role: "confirm" }
    })).toMatchObject({ supported: true });
  });

  it("supports the Pattern Pulse preset's chart and confirmation rules", () => {
    const config = {
      timeframe: 5, expiration: 5, logic: "score", confirmations: 2, mtf: "2x",
      marketType: "otc", assetMode: "selected", regime: "any", volatility: "normal",
      tickAcceleration: "confirm",
      patterns: ["pinbar", "engulfing", "doubleTop", "doubleBottom", "triangle", "flagPennant", "breakoutRetest", "falseBreakout", "liquiditySweep"],
      patternSettings: { searchMode: "soft", lookback: 100, touches: 2, tolerance: 25, confirmation: "any", strength: 58, freshOnly: true, role: "confirm" },
      rules: [
        { indicator: "chartPattern", operator: "signal", value: "auto figure", period: 100, weight: 3, timeframe: "current", params: "lookback=100, tolerance=25, confirmation=any" },
        { indicator: "candlePattern", operator: "signal", value: "reversal / continuation", period: 3, weight: 2, timeframe: "current", params: "pinbar=true, engulfing=true, dojiFilter=true" },
        { indicator: "tickAcceleration", operator: "above", value: "1.2x", period: 10, weight: 2, timeframe: "current", params: "window=10, multiplier=1.2" },
        { indicator: "payout", operator: "above", value: "75", period: 1, weight: 1, timeframe: "current", params: "min=75" }
      ]
    };
    expect(customStrategyEngineSupport(config)).toMatchObject({ supported: true });
    const result = evaluateCustomStrategy("pattern-pulse-test", config, {
      symbol: "EURUSD_otc", timeframe: "5s", candles: risingCandles(260), payout: 85, now: 1_700_000_000_000
    });
    expect(result.reasons).not.toContain("CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:chartPattern");
  });

  it("accepts the remaining core indicators offered by the builder", () => {
    const rules = [
      { indicator: "vwap", operator: "above", period: 14, weight: 1, timeframe: "current", params: "session=current" },
      { indicator: "alligator", operator: "signal", period: 13, weight: 1, timeframe: "current", params: "jaw=13, teeth=8, lips=5, jawShift=8, teethShift=5, lipsShift=3" },
      { indicator: "supertrend", operator: "signal", period: 10, weight: 1, timeframe: "current", params: "atr=10, multiplier=3" },
      { indicator: "parabolicSar", operator: "signal", period: 14, weight: 1, timeframe: "current", params: "step=0.02, max=0.2" },
      { indicator: "ichimoku", operator: "signal", period: 9, weight: 1, timeframe: "current", params: "tenkan=9, kijun=26, senkou=52" },
      { indicator: "pivot", operator: "signal", period: 20, weight: 1, timeframe: "current", params: "lookback=20" },
      { indicator: "fractals", operator: "signal", period: 5, weight: 1, timeframe: "current", params: "left=2, right=2" },
      { indicator: "zigzag", operator: "signal", period: 12, weight: 1, timeframe: "current", params: "depth=12, deviation=5" },
      { indicator: "trendline", operator: "signal", period: 50, weight: 1, timeframe: "current", params: "lookback=50, touches=2" },
      { indicator: "retest", operator: "signal", period: 50, weight: 1, timeframe: "current", params: "lookback=100, tolerance=0.1%" },
      { indicator: "falseBreakout", operator: "signal", period: 50, weight: 1, timeframe: "current", params: "lookback=100, returnInside=true" },
      { indicator: "liquidity", operator: "signal", period: 50, weight: 1, timeframe: "current", params: "lookback=50, sweep=true" },
      { indicator: "orderBlock", operator: "signal", period: 50, weight: 1, timeframe: "current", params: "lookback=80, mitigation=true" },
      { indicator: "marketRegime", operator: "signal", value: "trend / range", period: 60, weight: 1, timeframe: "current", params: "trendMin=60, rangeMax=40" }
    ];
    for (const rule of rules) {
      const config = { timeframe: 60, expiration: 60, logic: "score", confirmations: 1, rules: [rule] };
      expect(customStrategyEngineSupport(config), rule.indicator).toMatchObject({ supported: true });
      const result = evaluateCustomStrategy("builder-" + rule.indicator, config, {
        symbol: "EURUSD", timeframe: "1m", candles: risingCandles(180), now: 1_700_000_000_000
      });
      expect(result.reasons).not.toContain("CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:" + rule.indicator);
    }
  });


  it("applies with-trend and countertrend builder filters", () => {
    const base = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      rules: [{ indicator: "price", operator: "below", weight: 1, timeframe: "current" }]
    };
    const withTrend = evaluateCustomStrategy("trend-filter-with", { ...base, trendFilter: "with" }, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    const counter = evaluateCustomStrategy("trend-filter-counter", { ...base, trendFilter: "counter" }, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(withTrend.direction).toBe("WAIT");
    expect(withTrend.reasons).toContain("TREND_FILTER_REJECTED");
    expect(counter.direction).toBe("PUT");
  });

  it("supports payout filters and custom asset lists", () => {
    const payoutConfig = {
      timeframe: 60, expiration: 60, logic: "all", confirmations: 1,
      rules: [
        { indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" },
        { indicator: "payout", operator: "above", value: ">= minimum", period: 1, weight: 1, timeframe: "current", params: "min=75" }
      ]
    };
    const customAssetsConfig = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      assetMode: "custom", assets: ["EURUSD", "BTCUSD"],
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    expect(customStrategyEngineSupport(payoutConfig).supported).toBe(true);
    expect(customStrategyEngineSupport(customAssetsConfig).supported).toBe(true);
    const allowed = evaluateCustomStrategy("custom-payout-test", payoutConfig, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), payout: 80, now: 1_700_000_000_000
    });
    const rejected = evaluateCustomStrategy("custom-payout-test", payoutConfig, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), payout: 70, now: 1_700_000_000_000
    });
    expect(allowed.direction).toBe("CALL");
    expect(rejected.direction).toBe("WAIT");
  });

  it("enforces configured trading sessions and clock windows", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1, session: "london",
      rules: [{ indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }]
    };
    const result = evaluateCustomStrategy("custom-session-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: Date.UTC(2023, 10, 14, 22, 13, 20)
    });
    expect(result.direction).toBe("WAIT");
    expect(result.reasons).toContain("CUSTOM_STRATEGY_SESSION_FILTER");
  });

  it("evaluates MFI and Vortex rules exposed by the builder", () => {
    const mfiConfig = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      rules: [{ indicator: "mfi", operator: "signal", value: "20 / 80", period: 14, weight: 1, timeframe: "current", params: "period=14" }]
    };
    const vortexConfig = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      rules: [{ indicator: "vortex", operator: "signal", value: "cross", period: 14, weight: 1, timeframe: "current", params: "period=14" }]
    };
    expect(customStrategyEngineSupport(mfiConfig).supported).toBe(true);
    expect(customStrategyEngineSupport(vortexConfig).supported).toBe(true);
    const mfiResult = evaluateCustomStrategy("custom-mfi-test", mfiConfig, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    const vortexResult = evaluateCustomStrategy("custom-vortex-test", vortexConfig, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(), now: 1_700_000_000_000
    });
    expect(mfiResult.direction).toBe("PUT");
    expect(vortexResult.direction).toBe("CALL");
  });

  it("supports the builder's higher-timeframe trend confirmation rule", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1, mtf: "off",
      rules: [
        { indicator: "mtfTrend", operator: "signal", value: "aligned", period: 50, weight: 2, timeframe: "current", params: "higherTf=5x, strength=60" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-mtf-trend-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(260), now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
  });

  it("resamples closed base candles for higher-timeframe MTF confirmation", () => {
    const candles = risingCandles(120);
    const config = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1,
      mtf: "2x", rules: [
        { indicator: "ema", operator: "above", period: 9, weight: 1, timeframe: "current" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-mtf-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles, now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
  });

  it("evaluates a rule on its configured higher timeframe", () => {
    const config = {
      timeframe: 60, expiration: 60, logic: "score", confirmations: 1, mtf: "off",
      rules: [
        { indicator: "sma", operator: "above", period: 9, weight: 1, timeframe: "300" }
      ]
    };
    expect(customStrategyEngineSupport(config).supported).toBe(true);
    const result = evaluateCustomStrategy("custom-rule-tf-test", config, {
      symbol: "EURUSD", timeframe: "1m", candles: risingCandles(160), now: 1_700_000_000_000
    });
    expect(result.direction).toBe("CALL");
  });

  it("keeps unavailable AI score rules visibly unsupported", () => {
    const chartPattern = { timeframe: 60, rules: [{ indicator: "aiScore", operator: "signal" }] };
    expect(customStrategyEngineSupport(chartPattern).supported).toBe(false);
  });

  it("does not claim readiness for AI scoring without an AI model", () => {
    const config = {
      timeframe: 60, expiration: 60, mtf: "off",
      rules: [{ indicator: "aiScore", operator: "signal", period: 100 }]
    };
    expect(customStrategyEngineSupport(config)).toMatchObject({
      supported: false,
      reason: "CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:aiScore"
    });
  });
});
