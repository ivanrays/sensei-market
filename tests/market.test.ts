import { describe, expect, it, vi } from "vitest";
import { CandleAggregator, bucketStart } from "../src/core/market/candles";
import { atr, bollinger, ema, rsi } from "../src/core/market/indicators";
import { evaluateStrategy } from "../src/core/strategies/engine";
import { runCandleBacktest } from "../src/core/strategies/backtest";
import type { Candle, MarketTick } from "../src/core/market/types";

const tick = (timestamp: number, price: number, volume = 1): MarketTick => ({
  symbol: "EURUSD_otc",
  timestamp,
  price,
  volume,
  source: "unit-test",
});

const candle = (timestamp: number, open: number, high: number, low: number, close: number): Candle => ({
  symbol: "EURUSD_otc",
  timeframe: "1m",
  timestamp,
  open,
  high,
  low,
  close,
  volume: 1,
  tickCount: 1,
  isClosed: true,
});

describe("candle aggregation", () => {
  it("aligns buckets to UTC epoch boundaries", () => {
    expect(bucketStart(12_345, "5s")).toBe(10_000);
    expect(bucketStart(75_000, "1m")).toBe(60_000);
  });

  it("keeps every tick and creates correct OHLCV", () => {
    const aggregator = new CandleAggregator();
    aggregator.push(tick(1_000, 1.1, 2), "1m");
    aggregator.push(tick(2_000, 1.2, 3), "1m");
    aggregator.push(tick(3_000, 1.05, 4), "1m");
    const current = aggregator.snapshot("EURUSD_otc", "1m");
    expect(current).toMatchObject({
      open: 1.1,
      high: 1.2,
      low: 1.05,
      close: 1.05,
      volume: 9,
      tickCount: 3,
      isClosed: false,
    });
  });

  it("rejects out-of-order ticks within an active candle", () => {
    const aggregator = new CandleAggregator();
    aggregator.push(tick(2_000, 1.2), "1m");
    aggregator.push(tick(1_000, 1.1), "1m");
    expect(aggregator.snapshot("EURUSD_otc", "1m")?.close).toBe(1.2);
    expect(aggregator.snapshot("EURUSD_otc", "1m")?.tickCount).toBe(1);
  });

  it("keeps multiple ticks with an identical timestamp", () => {
    const aggregator = new CandleAggregator();
    aggregator.push(tick(2_000, 1.2), "1m");
    aggregator.push(tick(2_000, 1.25), "1m");
    expect(aggregator.snapshot("EURUSD_otc", "1m")).toMatchObject({
      close: 1.25,
      high: 1.25,
      tickCount: 2,
    });
  });

  it("closes the previous candle when the next bucket begins", () => {
    const onClosed = vi.fn();
    const aggregator = new CandleAggregator(onClosed);
    aggregator.push(tick(1_000, 1.1), "1m");
    const closed = aggregator.push(tick(60_000, 1.3), "1m");
    expect(closed?.isClosed).toBe(true);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(aggregator.snapshot("EURUSD_otc", "1m")?.open).toBe(1.3);
  });
});

describe("technical indicators", () => {
  it("calculates EMA and handles insufficient history", () => {
    expect(ema([1, 2, 3], 2)).toBeCloseTo(2.5);
    expect(ema([1], 2)).toBeNull();
  });

  it("calculates RSI edge cases", () => {
    expect(rsi([1, 2, 3], 2)).toBe(100);
    expect(rsi([3, 2, 1], 2)).toBe(0);
    expect(rsi([2, 2, 2], 2)).toBe(50);
  });

  it("calculates ATR and Bollinger bands", () => {
    const candles = [
      candle(0, 10, 12, 9, 11),
      candle(60_000, 11, 13, 10, 12),
      candle(120_000, 12, 14, 11, 13),
    ];
    expect(atr(candles, 2)).toBeCloseTo(3);
    const bands = bollinger([1, 2, 3], 3, 2);
    expect(bands?.middle).toBe(2);
    expect(bands?.upper).toBeGreaterThan(3);
    expect(bands?.lower).toBeLessThan(1);
  });
});

describe("strategy engine safety", () => {
  it("returns WAIT when there is not enough closed history", () => {
    const result = evaluateStrategy("ema-trend", {
      symbol: "EURUSD_otc",
      timeframe: "1m",
      candles: [candle(0, 1, 1, 1, 1)],
      now: 123,
    });
    expect(result.direction).toBe("WAIT");
    expect(result.suggestedExpirySeconds).toBeNull();
  });

  it("anchors signal data time to the last closed candle, not the forming candle", () => {
    const history: Candle[] = [];
    let price = 1.1;
    for (let index = 0; index < 35; index += 1) {
      const open = price;
      price += 0.0001;
      history.push(candle(index * 60_000, open, price + 0.0002, open - 0.0002, price));
    }
    const forming = { ...history[history.length - 1], timestamp: 35 * 60_000, isClosed: false };
    const result = evaluateStrategy("ema-trend", { symbol: "EURUSD_otc", timeframe: "1m", candles: [...history, forming] });
    expect(result.dataThrough).toBe(history[history.length - 1].timestamp);
  });

  it("maps original built-in IDs to explicitly labeled SENSEI compatibility strategies", () => {
    const history: Candle[] = [];
    let price = 1.1;
    for (let index = 0; index < 40; index += 1) {
      const open = price;
      price += 0.0001;
      history.push(candle(index * 60_000, open, price + 0.0002, open - 0.0002, price));
    }
    const native = evaluateStrategy("ema-trend", { symbol: "EURUSD_otc", timeframe: "1m", candles: history, now: 123 });
    const compatible = evaluateStrategy("builtin-trend", { symbol: "EURUSD_otc", timeframe: "1m", candles: history, now: 123 });
    expect(compatible.strategyId).toBe("builtin-trend");
    expect(compatible.direction).toBe(native.direction);
    expect(compatible.reasons.join(" ")).toContain("EMA 9");
    expect(evaluateStrategy("builtin-ai", { symbol: "EURUSD_otc", timeframe: "1m", candles: history, now: 123 }).direction).toBe("WAIT");
  });
  it("does not produce a signal for an unknown strategy", () => {
    const result = evaluateStrategy("not-a-strategy", {
      symbol: "EURUSD_otc",
      timeframe: "1m",
      candles: [],
      now: 123,
    });
    expect(result.direction).toBe("WAIT");
    expect(result.score).toBe(0);
  });
});


describe("SENSEI OTC HUNTER 15", () => {
  const candle15 = (index: number, open: number, high: number, low: number, close: number, symbol = "EURUSD_otc"): Candle => ({
    symbol, timeframe: "15s", timestamp: index * 15_000, open, high, low, close,
    volume: 1, tickCount: 1, isClosed: true,
  });

  it("is restricted to OTC symbols and 15-second charts", () => {
    const history = Array.from({ length: 50 }, (_, i) => candle15(i, 1 + i * 0.0001, 1.001 + i * 0.0001, 0.999 + i * 0.0001, 1.0005 + i * 0.0001));
    const nonOtc = evaluateStrategy("sensei-otc-hunter-15", { symbol: "EURUSD", timeframe: "15s", candles: history });
    expect(nonOtc.direction).toBe("WAIT");
    expect(nonOtc.reasons.join(" ")).toContain("только для OTC");
    const wrongTimeframe = evaluateStrategy("sensei-otc-hunter-15", { symbol: "EURUSD_otc", timeframe: "1m", candles: history });
    expect(wrongTimeframe.direction).toBe("WAIT");
    expect(wrongTimeframe.reasons.join(" ")).toContain("15 секунд");
  });

  it("rejects sideways alternating OTC candles instead of forcing an entry", () => {
    const history: Candle[] = [];
    let price = 1.1;
    for (let i = 0; i < 55; i += 1) {
      const open = price;
      price += i % 2 === 0 ? 0.00001 : -0.00001;
      history.push(candle15(i, open, Math.max(open, price) + 0.00002, Math.min(open, price) - 0.00002, price));
    }
    const result = evaluateStrategy("sensei-otc-hunter-15", { symbol: "EURUSD_otc", timeframe: "15s", candles: history });
    expect(result.direction).toBe("WAIT");
    expect(result.reasons.join(" ")).toContain("Фильтр боковика");
  });

  it("does not claim a signal before the required 45 closed candles", () => {
    const history = Array.from({ length: 30 }, (_, i) => candle15(i, 1 + i * 0.0001, 1.001 + i * 0.0001, 0.999 + i * 0.0001, 1.0005 + i * 0.0001));
    const result = evaluateStrategy("sensei-otc-hunter-15", { symbol: "EURUSD_otc", timeframe: "15s", candles: history });
    expect(result.direction).toBe("WAIT");
    expect(result.reasons.join(" ")).toContain("не менее 45");
  });
});

describe("candle backtest", () => {
  it("uses only past candles and reports payout-aware results", () => {
    const history: Candle[] = [];
    let price = 1.1;
    for (let index = 0; index < 100; index += 1) {
      const open = price;
      price += 0.0001;
      history.push(candle(index * 60_000, open, price + 0.0002, open - 0.0002, price));
    }
    const result = runCandleBacktest("ema-trend", history, { payoutRatio: 0.8 });
    expect(result.totalSignals).toBeGreaterThan(0);
    expect(result.trades.length).toBeGreaterThan(0);
    expect(result.wins).toBe(result.trades.length);
    expect(result.netUnits).toBeCloseTo(result.wins * 0.8);
    expect(result.winRate).toBe(1);
    expect(result.assumptions.join(" ")).toContain("не точное исполнение по тикам");
    expect(result.trades[0].signalAt).toBeLessThan(result.trades[0].entryAt);
  });

  it("does not treat a later candle after a data gap as the next expiry candle", () => {
    const history: Candle[] = [];
    let price = 1.1;
    for (let index = 0; index < 100; index += 1) {
      const open = price;
      price += 0.0001;
      const timestamp = index < 50 ? index * 60_000 : (index + 2) * 60_000;
      history.push(candle(timestamp, open, price + 0.0002, open - 0.0002, price));
    }
    const result = runCandleBacktest("ema-trend", history, { payoutRatio: 0.8 });
    expect(result.skippedGapSignals).toBeGreaterThan(0);
    expect(result.trades.every((trade, index) => {
      const source = history.find((item) => item.timestamp === trade.signalAt);
      const entry = history.find((item) => item.timestamp === trade.entryAt);
      return Boolean(source && entry && entry.timestamp - source.timestamp === 60_000);
    })).toBe(true);
  });

  it("rejects invalid payout assumptions", () => {
    expect(() => runCandleBacktest("ema-trend", [], { payoutRatio: 1.2 })).toThrow();
  });
});
