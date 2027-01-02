import type { Candle, StrategySignal } from "../../../src/core/market/types";

export const OTC_SMA100_STOCH_ID = "custom-sensei-otc-sma-stoch";

type Result = StrategySignal;

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((sum, value) => sum + value, 0) / period;
}

function stochastic(candles: Candle[], period = 14): { k: number[]; d: number[] } {
  const raw: number[] = [];
  for (let i = period - 1; i < candles.length; i += 1) {
    const window = candles.slice(i - period + 1, i + 1);
    const highest = Math.max(...window.map((c) => c.high));
    const lowest = Math.min(...window.map((c) => c.low));
    const range = highest - lowest;
    raw.push(range > 0 ? ((candles[i].close - lowest) / range) * 100 : 50);
  }
  // Slow %K = SMA(3) of raw %K; %D = SMA(3) of slow %K.
  const k: number[] = [];
  for (let i = 2; i < raw.length; i += 1) {
    k.push((raw[i - 2] + raw[i - 1] + raw[i]) / 3);
  }
  const d: number[] = [];
  for (let i = 2; i < k.length; i += 1) {
    d.push((k[i - 2] + k[i - 1] + k[i]) / 3);
  }
  return { k, d };
}

export function evaluateOtcSma100Stoch15x5(
  symbol: string,
  entryInput: Candle[],
  trendInput: Candle[],
  now = Date.now(),
): Result {
  const entry = entryInput.filter((c) => c.isClosed).sort((a, b) => a.timestamp - b.timestamp);
  const trend = trendInput.filter((c) => c.isClosed).sort((a, b) => a.timestamp - b.timestamp);
  const lastEntry = entry[entry.length - 1];
  const lastTrend = trend[trend.length - 1];
  const wait = (reason: string): Result => ({
    strategyId: OTC_SMA100_STOCH_ID, symbol, direction: "WAIT", score: 0,
    chartTimeframe: "5s", suggestedExpirySeconds: null, reasons: [reason],
    evaluatedAt: now, dataThrough: lastEntry?.timestamp ?? 0,
  });

  if (entry.length < 20 || trend.length < 101 || !lastEntry || !lastTrend) {
    return wait(`Недостаточно истории: 5s=${entry.length}/20, 15s=${trend.length}/101.`);
  }
  if (entry.some((c) => c.timeframe !== "5s" || c.symbol !== symbol)
    || trend.some((c) => c.timeframe !== "15s" || c.symbol !== symbol)) {
    return wait("INVALID_MULTI_TIMEFRAME_CANDLE_IDENTITY");
  }
  if (now - lastEntry.timestamp > 12_000 || now - lastTrend.timestamp > 35_000
    || lastEntry.timestamp > now + 5_000 || lastTrend.timestamp > now + 5_000
    || lastTrend.timestamp > lastEntry.timestamp + 15_000) {
    return wait("STALE_OR_FUTURE_MULTI_TIMEFRAME_DATA");
  }
  const hasGap = (items: Candle[], seconds: number, count: number) => {
    const recent = items.slice(-count);
    return recent.some((c, i) => i > 0 && c.timestamp - recent[i - 1].timestamp !== seconds * 1_000);
  };
  if (hasGap(entry, 5, 20) || hasGap(trend, 15, 101)) {
    return wait("GAPPED_MULTI_TIMEFRAME_HISTORY");
  }
  const trendCloses = trend.map((c) => c.close);
  const currentSma = sma(trendCloses, 100);
  const previousSma = sma(trendCloses.slice(0, -1), 100);
  if (currentSma === null || previousSma === null) return wait("SMA100_NOT_READY");

  const stochasticValues = stochastic(entry);
  if (stochasticValues.k.length < 2 || stochasticValues.d.length < 2) return wait("STOCHASTIC_NOT_READY");
  const previousK = stochasticValues.k[stochasticValues.k.length - 2];
  const currentK = stochasticValues.k[stochasticValues.k.length - 1];
  const currentD = stochasticValues.d[stochasticValues.d.length - 1];
  const price = lastTrend.close;
  const slope = currentSma - previousSma;
  const trendRange = Math.max(...trend.slice(-20).map((c) => c.high)) - Math.min(...trend.slice(-20).map((c) => c.low));
  const flat = trendRange <= 0 || Math.abs(slope) < trendRange * 0.02;

  if (flat) return wait("FLAT_15S_TREND");
  const bullish = price > currentSma && slope > 0;
  const bearish = price < currentSma && slope < 0;
  const buyCross = previousK <= 20 && currentK > 20 && currentK <= 30 && currentK > currentD;
  const sellCross = previousK >= 80 && currentK < 80 && currentK >= 70 && currentK < currentD;

  let direction: "CALL" | "PUT" | "WAIT" = "WAIT";
  if (bullish && buyCross) direction = "CALL";
  else if (bearish && sellCross) direction = "PUT";

  const reasons = [
    `15s SMA100=${currentSma.toPrecision(7)}; цена ${price > currentSma ? "выше" : price < currentSma ? "ниже" : "на SMA"}.`,
    `SMA100 slope=${slope.toPrecision(5)}; Stochastic %K ${previousK.toFixed(1)} → ${currentK.toFixed(1)}, %D=${currentD.toFixed(1)}.`,
    "Экспирация 5 секунд; сигнал только по закрытым свечам.",
  ];
  return {
    strategyId: OTC_SMA100_STOCH_ID, symbol, direction,
    score: direction === "WAIT" ? 0 : 65,
    chartTimeframe: "5s", suggestedExpirySeconds: direction === "WAIT" ? null : 5,
    reasons, evaluatedAt: now, dataThrough: lastEntry.timestamp,
  };
}
