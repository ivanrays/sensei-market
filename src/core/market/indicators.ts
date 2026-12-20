import type { Candle } from "./types";

export function ema(values: number[], period: number): number | null {
  if (!Number.isInteger(period) || period < 1 || values.length < period) return null;
  const seed = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const alpha = 2 / (period + 1);
  return values.slice(period).reduce((prev, value) => prev + alpha * (value - prev), seed);
}

export function rsi(values: number[], period = 14): number | null {
  if (values.length <= period || period < 2) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const delta = values[i] - values[i - 1];
    gains += Math.max(0, delta);
    losses += Math.max(0, -delta);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i += 1) {
    const delta = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(0, delta)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -delta)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function atr(candles: Candle[], period = 14): number | null {
  if (candles.length <= period || period < 1) return null;
  const ranges = candles.slice(1).map((candle, index) => {
    const previousClose = candles[index].close;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose),
    );
  });
  const seed = ranges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  return ranges.slice(period).reduce((prev, value) => (prev * (period - 1) + value) / period, seed);
}

export function bollinger(values: number[], period = 20, deviations = 2) {
  if (values.length < period) return null;
  const sample = values.slice(-period);
  const mean = sample.reduce((a, b) => a + b, 0) / period;
  const variance = sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
  const standardDeviation = Math.sqrt(variance);
  return { middle: mean, upper: mean + deviations * standardDeviation, lower: mean - deviations * standardDeviation };
}