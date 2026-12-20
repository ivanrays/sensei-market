import { atr, bollinger, ema, rsi } from "../market/indicators";
import type { Candle, StrategyDefinition, StrategySignal, Timeframe } from "../market/types";

export const STRATEGIES: StrategyDefinition[] = [
  { id: "ema-trend", name: "EMA Trend", category: "trend", supportedTimeframes: ["1m", "3m", "5m", "15m"], defaultExpirySeconds: [60, 120, 180], minimumCandles: 30 },
  { id: "rsi-reversal", name: "RSI Reversal", category: "reversal", supportedTimeframes: ["1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 20 },
  { id: "bollinger-breakout", name: "Bollinger Breakout", category: "breakout", supportedTimeframes: ["1m", "3m", "5m", "15m"], defaultExpirySeconds: [60, 180, 300], minimumCandles: 25 },
  { id: "macd-momentum", name: "MACD Momentum", category: "momentum", supportedTimeframes: ["1m", "3m", "5m", "15m"], defaultExpirySeconds: [60, 180, 300], minimumCandles: 35 },
];

export interface StrategyContext {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  now?: number;
}

function signal(
  strategyId: string,
  context: StrategyContext,
  direction: "CALL" | "PUT" | "WAIT",
  score: number,
  reasons: string[],
  expiry: number | null,
): StrategySignal {
  const last = context.candles[context.candles.length - 1];
  return {
    strategyId,
    symbol: context.symbol,
    direction,
    score: Math.max(0, Math.min(100, score)),
    chartTimeframe: context.timeframe,
    suggestedExpirySeconds: expiry,
    reasons,
    evaluatedAt: context.now ?? Date.now(),
    dataThrough: last?.timestamp ?? 0,
  };
}

export function evaluateStrategy(id: string, context: StrategyContext): StrategySignal {
  const definition = STRATEGIES.find((item) => item.id === id);
  const candles = context.candles.filter((candle) => candle.isClosed);
  const closes = candles.map((candle) => candle.close);
  const latest = closes[closes.length - 1];

  if (!definition || !definition.supportedTimeframes.includes(context.timeframe)) {
    return signal(id, context, "WAIT", 0, ["Стратегия не поддерживает выбранный таймфрейм."], null);
  }
  if (candles.length < definition.minimumCandles) {
    return signal(id, context, "WAIT", 0, [`Недостаточно закрытых свечей: нужно ${definition.minimumCandles}, получено ${candles.length}.`], null);
  }

  if (id === "ema-trend") {
    const fast = ema(closes, 9);
    const slow = ema(closes, 21);
    if (fast === null || slow === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для EMA."], null);
    const direction = fast > slow ? "CALL" : fast < slow ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 58, [`EMA 9: ${fast.toPrecision(6)}`, `EMA 21: ${slow.toPrecision(6)}`, "Направление определяется взаимным положением EMA; это не подтверждённое пересечение."], direction === "WAIT" ? null : 60);
  }

  if (id === "rsi-reversal") {
    const value = rsi(closes, 14);
    if (value === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для RSI."], null);
    const direction = value < 30 ? "CALL" : value > 70 ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 55, [`RSI(14): ${value.toFixed(1)}`, "Экстремальное значение RSI само по себе не подтверждает разворот."], direction === "WAIT" ? null : 60);
  }

  if (id === "bollinger-breakout") {
    const bands = bollinger(closes, 20, 2);
    if (!bands || latest === undefined) return signal(id, context, "WAIT", 0, ["Недостаточно данных для Bollinger Bands."], null);
    const direction = latest > bands.upper ? "CALL" : latest < bands.lower ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 52, [`Цена: ${latest}`, `Верхняя граница: ${bands.upper.toPrecision(6)}`, `Нижняя граница: ${bands.lower.toPrecision(6)}`, "Пробой требует отдельного фильтра ложных движений."], direction === "WAIT" ? null : 60);
  }

  if (id === "macd-momentum") {
    const fast = ema(closes, 12);
    const slow = ema(closes, 26);
    const volatility = atr(candles, 14);
    if (fast === null || slow === null || volatility === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для MACD/ATR."], null);
    const difference = fast - slow;
    const direction = difference > 0 ? "CALL" : difference < 0 ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 50, [`EMA spread: ${difference.toPrecision(6)}`, `ATR(14): ${volatility.toPrecision(6)}`, "Это базовый momentum-фильтр, а не полный MACD crossover."], direction === "WAIT" ? null : 180);
  }

  return signal(id, context, "WAIT", 0, ["Стратегия пока не реализована."], null);
}

/** Expiry is deliberately separate from chart timeframe. This is only a
 * volatility/body-size heuristic; it is not backtested and must not be
 * presented as an optimized or proven expiry recommendation.
 */
export function suggestExpirySeconds(candles: Candle[], timeframe: Timeframe, candidates: number[]): number | null {
  if (candles.length < 15 || candidates.length === 0) return null;
  const volatility = atr(candles, 14);
  if (volatility === null || volatility <= 0) return null;
  const barMs: Record<Timeframe, number> = { "5s": 5000, "15s": 15000, "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000 };
  const last = candles[candles.length - 1];
  const body = Math.abs(last.close - last.open);
  const momentum = body / volatility;
  const targetBars = momentum > 0.65 ? 1 : momentum > 0.3 ? 2 : 3;
  const raw = (barMs[timeframe] / 1000) * targetBars;
  return [...candidates].sort((a, b) => Math.abs(a - raw) - Math.abs(b - raw))[0];
}