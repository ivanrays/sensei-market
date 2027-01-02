import { atr, bollinger, ema, rsi } from "../market/indicators";
import type { Candle, StrategyDefinition, StrategySignal, Timeframe } from "../market/types";

export const STRATEGIES: StrategyDefinition[] = [
  { id: "custom-sensei-otc-sma-stoch", name: "SENSEI Precision 15/5", category: "hybrid", supportedTimeframes: ["5s"], defaultExpirySeconds: [5], minimumCandles: 18 },
  { id: "ema-trend", name: "EMA Trend", category: "trend", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [15, 30, 60], minimumCandles: 22 },
  { id: "rsi-reversal", name: "RSI Reversal", category: "reversal", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [15, 30, 60], minimumCandles: 20 },
  { id: "bollinger-breakout", name: "Bollinger Breakout", category: "breakout", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 180], minimumCandles: 25 },
  { id: "macd-momentum", name: "MACD Momentum", category: "momentum", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 180], minimumCandles: 35 },
  { id: "support-resistance", name: "Support / Resistance", category: "levels", supportedTimeframes: ["15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 180], minimumCandles: 35 },
  { id: "sensei-hybrid", name: "SENSEI Hybrid", category: "hybrid", supportedTimeframes: ["15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 35 },
  { id: "builtin-trend", name: "Trend Fusion (SENSEI adaptation)", category: "trend", supportedTimeframes: ["15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 35 },
  { id: "builtin-smartflow", name: "M1 SmartFlow (SENSEI adaptation)", category: "hybrid", supportedTimeframes: ["1m"], defaultExpirySeconds: [60, 120, 180], minimumCandles: 35 },
  { id: "builtin-liquidity", name: "Liquidity Sniper (SENSEI levels adaptation)", category: "levels", supportedTimeframes: ["1m", "3m", "5m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 35 },
  { id: "builtin-otc", name: "Impulse Breakout (SENSEI adaptation)", category: "breakout", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m"], defaultExpirySeconds: [15, 30, 60], minimumCandles: 25 },
  { id: "builtin-smart", name: "Heiken Ashi Reversal (SENSEI RSI adaptation)", category: "reversal", supportedTimeframes: ["15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 20 },
  { id: "builtin-pattern", name: "Pattern Pulse (SENSEI momentum adaptation)", category: "momentum", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m"], defaultExpirySeconds: [5, 15, 30], minimumCandles: 35 },
  { id: "builtin-lab-compression", name: "Volatility Compression (SENSEI Bollinger adaptation)", category: "breakout", supportedTimeframes: ["30s", "1m", "5m"], defaultExpirySeconds: [30, 60, 300], minimumCandles: 25 },
  { id: "builtin-lab-rejection", name: "Range Rejection (SENSEI levels adaptation)", category: "levels", supportedTimeframes: ["30s", "1m", "5m"], defaultExpirySeconds: [30, 60, 300], minimumCandles: 35 },
];

const STRATEGY_ENGINE_ALIAS: Record<string, string> = {
  "builtin-trend": "ema-trend",
  "builtin-smartflow": "sensei-hybrid",
  "builtin-liquidity": "support-resistance",
  "builtin-otc": "bollinger-breakout",
  "builtin-smart": "rsi-reversal",
  "builtin-pattern": "macd-momentum",
  "builtin-lab-compression": "bollinger-breakout",
  "builtin-lab-rejection": "support-resistance",
};

export interface StrategyContext {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  /** Separate higher-timeframe candles used by multi-timeframe strategies. */
  contextCandles?: Candle[];
  now?: number;
}

const EXPIRY_CANDIDATES: Record<Timeframe, number[]> = {
  "5s": [5, 10, 15, 30],
  "15s": [15, 30, 45, 60],
  "30s": [30, 60, 90, 120],
  "1m": [30, 60, 120, 180],
  "3m": [60, 120, 180, 300],
  "5m": [60, 180, 300, 600],
  "15m": [180, 300, 600, 900],
};

function expiryFor(candles: Candle[], timeframe: Timeframe): number | null {
  return suggestExpirySeconds(candles, timeframe, EXPIRY_CANDIDATES[timeframe]);
}

function signal(
  strategyId: string,
  context: StrategyContext,
  direction: "CALL" | "PUT" | "WAIT",
  score: number,
  reasons: string[],
  expiry: number | null,
): StrategySignal {
  const last = [...context.candles].reverse().find((candle) => candle.isClosed);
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
  const engineId = STRATEGY_ENGINE_ALIAS[id] ?? id;
  const definition = STRATEGIES.find((item) => item.id === id);
  const candles = context.candles.filter((candle) => candle.isClosed);
  const closes = candles.map((candle) => candle.close);
  const latest = closes[closes.length - 1];

  if (!definition || !definition.supportedTimeframes.includes(context.timeframe)) {
    return signal(id, context, "WAIT", 0, ["Стратегия не поддерживает выбранный таймфрейм."], null);
  }
  if (id === "custom-sensei-otc-sma-stoch") {
    const entry = candles;
    const trend = (context.contextCandles ?? []).filter((candle) => candle.isClosed && candle.timeframe === "15s")
      .sort((a, b) => a.timestamp - b.timestamp);
    const latestEntry = entry[entry.length - 1];
    const latestTrend = trend[trend.length - 1];
    if (entry.length < 18) return signal(id, context, "WAIT", 0, ["Недостаточно закрытых 5s-свечей для Stochastic 14,3,3."], null);
    if (trend.length < 101) return signal(id, context, "WAIT", 0, ["Недостаточно закрытых 15s-свечей: для SMA100 и проверки наклона нужно 101."], null);
    if (!latestEntry || !latestTrend || latestTrend.timestamp > latestEntry.timestamp
      || latestEntry.timestamp - latestTrend.timestamp > 30_000) {
      return signal(id, context, "WAIT", 0, ["15s-контекст не синхронизирован со свечой входа 5s."], null);
    }
    const trendCloses = trend.map((candle) => candle.close);
    const smaNow = trendCloses.slice(-100).reduce((sum, value) => sum + value, 0) / 100;
    const smaPrevious = trendCloses.slice(-101, -1).reduce((sum, value) => sum + value, 0) / 100;
    const recentTrend = trendCloses.slice(-11);
    const trendPath = recentTrend.slice(1).reduce((sum, value, index) => sum + Math.abs(value - recentTrend[index]), 0);
    const trendEfficiency = trendPath > 0 ? Math.abs(recentTrend[recentTrend.length - 1] - recentTrend[0]) / trendPath : 0;
    const bullishTrend = latestTrend.close > smaNow && smaNow > smaPrevious && trendEfficiency >= 0.25;
    const bearishTrend = latestTrend.close < smaNow && smaNow < smaPrevious && trendEfficiency >= 0.25;
    const rawK: number[] = [];
    for (let i = 13; i < entry.length; i += 1) {
      const window = entry.slice(i - 13, i + 1);
      const high = Math.max(...window.map((candle) => candle.high));
      const low = Math.min(...window.map((candle) => candle.low));
      if (high <= low) rawK.push(50);
      else rawK.push(((entry[i].close - low) / (high - low)) * 100);
    }
    const smoothK: number[] = [];
    for (let i = 2; i < rawK.length; i += 1) smoothK.push((rawK[i] + rawK[i - 1] + rawK[i - 2]) / 3);
    const dValues: number[] = [];
    for (let i = 2; i < smoothK.length; i += 1) dValues.push((smoothK[i] + smoothK[i - 1] + smoothK[i - 2]) / 3);
    if (smoothK.length < 2 || dValues.length < 1) {
      return signal(id, context, "WAIT", 0, ["Недостаточно истории для Stochastic 14,3,3."], null);
    }
    const kPrevious = smoothK[smoothK.length - 2];
    const kCurrent = smoothK[smoothK.length - 1];
    const dCurrent = dValues[dValues.length - 1];
    const buyCross = kPrevious <= 20 && kCurrent > 20 && kCurrent <= 30 && kCurrent > dCurrent;
    const sellCross = kPrevious >= 80 && kCurrent < 80 && kCurrent >= 70 && kCurrent < dCurrent;
    const direction = bullishTrend && buyCross ? "CALL" : bearishTrend && sellCross ? "PUT" : "WAIT";
    const reasons = [
      `15s SMA100: ${smaNow.toPrecision(7)}; наклон: ${smaNow > smaPrevious ? "вверх" : smaNow < smaPrevious ? "вниз" : "ровный"}`,
      `15s цена относительно SMA100: ${latestTrend.close > smaNow ? "выше" : latestTrend.close < smaNow ? "ниже" : "на линии"}`,\n      `15s направленная эффективность за 10 свечей: ${(trendEfficiency * 100).toFixed(0)}% (минимум 25% для отсечения флэта)`,\n      `5s Stochastic 14,3,3: K ${kPrevious.toFixed(1)} → ${kCurrent.toFixed(1)}, D ${dCurrent.toFixed(1)}`,
      buyCross ? "Подтверждено пересечение K вверх уровня 20." : sellCross ? "Подтверждено пересечение K вниз уровня 80." : "Нет нового подтверждённого пересечения порога Stochastic.",
      direction === "WAIT" ? "Направление не совпало с фильтром 15s или вход не подтверждён." : "Тренд и триггер входа совпали."
    ];
    return signal(id, context, direction, direction === "WAIT" ? 0 : 70, reasons, direction === "WAIT" ? null : 5);
  }
  if (candles.length < definition.minimumCandles) {
    return signal(id, context, "WAIT", 0, [`Недостаточно закрытых свечей: нужно ${definition.minimumCandles}, получено ${candles.length}.`], null);
  }

  if (engineId === "ema-trend") {
    const fast = ema(closes, 9);
    const slow = ema(closes, 21);
    if (fast === null || slow === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для EMA."], null);
    const direction = fast > slow ? "CALL" : fast < slow ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 58, [`EMA 9: ${fast.toPrecision(6)}`, `EMA 21: ${slow.toPrecision(6)}`, "Направление определяется взаимным положением EMA; это не подтверждённое пересечение."], direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
  }

  if (engineId === "rsi-reversal") {
    const value = rsi(closes, 14);
    if (value === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для RSI."], null);
    const direction = value < 30 ? "CALL" : value > 70 ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 55, [`RSI(14): ${value.toFixed(1)}`, "Экстремальное значение RSI само по себе не подтверждает разворот."], direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
  }

  if (engineId === "bollinger-breakout") {
    const bands = bollinger(closes, 20, 2);
    if (!bands || latest === undefined) return signal(id, context, "WAIT", 0, ["Недостаточно данных для Bollinger Bands."], null);
    const direction = latest > bands.upper ? "CALL" : latest < bands.lower ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 52, [`Цена: ${latest}`, `Верхняя граница: ${bands.upper.toPrecision(6)}`, `Нижняя граница: ${bands.lower.toPrecision(6)}`, "Пробой требует отдельного фильтра ложных движений."], direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
  }

  if (engineId === "macd-momentum") {
    const fast = ema(closes, 12);
    const slow = ema(closes, 26);
    const volatility = atr(candles, 14);
    if (fast === null || slow === null || volatility === null) return signal(id, context, "WAIT", 0, ["Недостаточно данных для MACD/ATR."], null);
    const difference = fast - slow;
    const direction = difference > 0 ? "CALL" : difference < 0 ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 50, [`EMA spread: ${difference.toPrecision(6)}`, `ATR(14): ${volatility.toPrecision(6)}`, "Это базовый momentum-фильтр, а не полный MACD crossover."], direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
  }

  if (engineId === "support-resistance") {
    const volatility = atr(candles, 14);
    if (volatility === null || latest === undefined) {
      return signal(id, context, "WAIT", 0, ["Недостаточно данных для уровней и ATR."], null);
    }
    const recent = candles.slice(-50);
    const supports: number[] = [];
    const resistances: number[] = [];
    for (let i = 2; i < recent.length - 2; i += 1) {
      const current = recent[i];
      const isPivotLow = current.low < recent[i - 1].low && current.low < recent[i - 2].low
        && current.low <= recent[i + 1].low && current.low <= recent[i + 2].low;
      const isPivotHigh = current.high > recent[i - 1].high && current.high > recent[i - 2].high
        && current.high >= recent[i + 1].high && current.high >= recent[i + 2].high;
      if (isPivotLow) supports.push(current.low);
      if (isPivotHigh) resistances.push(current.high);
    }
    const support = supports.filter((level) => level <= latest).sort((a, b) => b - a)[0];
    const resistance = resistances.filter((level) => level >= latest).sort((a, b) => a - b)[0];
    const tolerance = volatility * 0.25;
    const nearSupport = support !== undefined && latest - support <= tolerance;
    const nearResistance = resistance !== undefined && resistance - latest <= tolerance;
    const direction = nearSupport && !nearResistance ? "CALL" : nearResistance && !nearSupport ? "PUT" : "WAIT";
    const reasons = [
      support === undefined ? "Ближайшая поддержка не найдена." : `Поддержка: ${support.toPrecision(6)}`,
      resistance === undefined ? "Ближайшее сопротивление не найдено." : `Сопротивление: ${resistance.toPrecision(6)}`,
      `Зона реакции: ${tolerance.toPrecision(6)} (0.25 ATR)`,
      "Уровень сам по себе не подтверждает отскок; нужен свечной триггер.",
    ];
    return signal(id, context, direction, direction === "WAIT" ? 0 : 54, reasons, direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
  }

  if (engineId === "sensei-hybrid") {
    const fast = ema(closes, 9);
    const slow = ema(closes, 21);
    const rsiValue = rsi(closes, 14);
    const bands = bollinger(closes, 20, 2);
    if (fast === null || slow === null || rsiValue === null || !bands || latest === undefined) {
      return signal(id, context, "WAIT", 0, ["Недостаточно данных для комплексного анализа."], null);
    }
    const bullish = fast > slow && rsiValue >= 52 && latest > bands.middle;
    const bearish = fast < slow && rsiValue <= 48 && latest < bands.middle;
    const direction = bullish ? "CALL" : bearish ? "PUT" : "WAIT";
    return signal(id, context, direction, direction === "WAIT" ? 0 : 68, [
      `EMA 9/21: ${fast > slow ? "бычье" : fast < slow ? "медвежье" : "нейтральное"} положение`,
      `RSI(14): ${rsiValue.toFixed(1)}`,
      `Цена относительно средней Bollinger: ${latest > bands.middle ? "выше" : latest < bands.middle ? "ниже" : "на линии"}`,
      "Комплексный фильтр требует совпадения трёх условий; результат не является вероятностью выигрыша.",
    ], direction === "WAIT" ? null : expiryFor(candles, context.timeframe));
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
  const barMs: Record<Timeframe, number> = { "5s": 5000, "15s": 15000, "30s": 30000, "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000 };
  const last = candles[candles.length - 1];
  const body = Math.abs(last.close - last.open);
  const momentum = body / volatility;
  const targetBars = momentum > 0.65 ? 1 : momentum > 0.3 ? 2 : 3;
  const raw = (barMs[timeframe] / 1000) * targetBars;
  return [...candidates].sort((a, b) => Math.abs(a - raw) - Math.abs(b - raw))[0];
}