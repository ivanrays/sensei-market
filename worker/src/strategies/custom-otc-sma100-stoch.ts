import type { Candle, StrategySignal } from "../../../src/core/market/types";

export const OTC_SMA100_STOCH_ID = "custom-sensei-otc-sma-stoch";

type Result = StrategySignal;

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((sum, value) => sum + value, 0) / period;
}

function stochastic(candles: Candle[], period = 14): number[] {
  const raw: number[] = [];
  for (let i = period - 1; i < candles.length; i += 1) {
    const window = candles.slice(i - period + 1, i + 1);
    const highest = Math.max(...window.map((c) => c.high));
    const lowest = Math.min(...window.map((c) => c.low));
    const range = highest - lowest;
    raw.push(range > 0 ? ((candles[i].close - lowest) / range) * 100 : 50);
  }
  // %K smoothing 3, then %D smoothing 3. Signal trigger uses smoothed %K.
  const k = raw.map((_, i) => {
    const values = raw.slice(Math.max(0, i - 2), i + 1);
    return values.length === 3 ? values.reduce((a, b) => a + b, 0) / 3 : Number.NaN;
  }).filter(Number.isFinite);
  return k;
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
  if (now - lastEntry.timestamp > 12_000 || now - lastTrend.timestamp > 35_000) {
    return wait("STALE_MULTI_TIMEFRAME_DATA");
  }
  const trendCloses = trend.map((c) => c.close);
  const currentSma = sma(trendCloses, 100);
  const previousSma = sma(trendCloses.slice(0, -1), 100);
  if (currentSma === null || previousSma === null) return wait("SMA100_NOT_READY");

  const k = stochastic(entry);
  if (k.length < 2) return wait("STOCHASTIC_NOT_READY");
  const previousK = k[k.length - 2];
  const currentK = k[k.length - 1];
  const price = lastTrend.close;
  const slope = currentSma - previousSma;
  const trendRange = Math.max(...trend.slice(-20).map((c) => c.high)) - Math.min(...trend.slice(-20).map((c) => c.low));
  const flat = trendRange > 0 && Math.abs(slope) < trendRange * 0.0005;

  if (flat) return wait("FLAT_15S_TREND");
  const bullish = price > currentSma && slope > 0;
  const bearish = price < currentSma && slope < 0;
  const buyCross = previousK <= 20 && currentK > 20 && currentK <= 30;
  const sellCross = previousK >= 80 && currentK < 80 && currentK >= 70;

  let direction: "CALL" | "PUT" | "WAIT" = "WAIT";
  if (bullish && buyCross) direction = "CALL";
  else if (bearish && sellCross) direction = "PUT";

  const reasons = [
    `15s SMA100=${currentSma.toPrecision(7)}; цена ${price > currentSma ? "выше" : price < currentSma ? "ниже" : "на SMA"}.`,
    `SMA100 slope=${slope.toPrecision(5)}; Stochastic %K ${previousK.toFixed(1)} → ${currentK.toFixed(1)}.`,
    "Экспирация 5 секунд; сигнал только по закрытым свечам.",
  ];
  return {
    strategyId: OTC_SMA100_STOCH_ID, symbol, direction,
    score: direction === "WAIT" ? 0 : 65,
    chartTimeframe: "5s", suggestedExpirySeconds: direction === "WAIT" ? null : 5,
    reasons, evaluatedAt: now, dataThrough: lastEntry.timestamp,
  };
}
