import { atr, bollinger, ema, rsi } from "../market/indicators";
import type { Candle, StrategyDefinition, StrategySignal, Timeframe } from "../market/types";

export const STRATEGIES: StrategyDefinition[] = [
  { id: "ema-trend", name: "EMA Trend", category: "trend", supportedTimeframes: ["5s", "15s", "1m", "3m", "5m", "15m"], defaultExpirySeconds: [30, 60, 120], minimumCandles: 30 },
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
  { id: "sensei-otc-hunter-15", name: "SENSEI OTC HUNTER 15", category: "momentum", supportedTimeframes: ["15s"], defaultExpirySeconds: [15, 30, 45], minimumCandles: 35 },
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
  now?: number;
}

const EXPIRY_CANDIDATES: Record<Timeframe, number[]> = {
  "5s": [5, 10, 15, 30],
  "10s": [10, 15, 30, 60],
  "15s": [15, 30, 45, 60],
  "30s": [30, 60, 90, 120],
  "1m": [30, 60, 120, 180],
  "2m": [60, 120, 180, 300],
  "3m": [60, 120, 180, 300],
  "5m": [60, 180, 300, 600],
  "10m": [120, 300, 600, 900],
  "15m": [180, 300, 600, 900],
  "30m": [300, 600, 900, 1800],
  "1h": [600, 1800, 3600],
  "4h": [1800, 3600, 7200],
  "1d": [3600, 14400, 86400],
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
  if (candles.length < definition.minimumCandles) {
    return signal(id, context, "WAIT", 0, [`Недостаточно закрытых свечей: нужно ${definition.minimumCandles}, получено ${candles.length}.`], null);
  }

  if (id === "sensei-otc-hunter-15") {
    if (!/OTC/i.test(context.symbol)) {
      return signal(id, context, "WAIT", 0, ["HUNTER 15 доступна только для OTC-пар."], null);
    }

    // Work exclusively with completed 15-second candles. The live candle is
    // deliberately not used to avoid intrabar crossover flicker.
    if (context.timeframe !== "15s") {
      return signal(id, context, "WAIT", 0, ["Для HUNTER 15 нужен график 15 секунд."], null);
    }

    const required = 45;
    if (candles.length < required) {
      return signal(id, context, "WAIT", 0, [`Нужно не менее ${required} закрытых свечей; получено ${candles.length}.`], null);
    }

    const fast = ema(closes, 9);
    const slow = ema(closes, 21);
    const volatility = atr(candles, 14);
    const priorFast = ema(closes.slice(0, -1), 9);
    const priorSlow = ema(closes.slice(0, -1), 21);
    if (fast === null || slow === null || volatility === null || priorFast === null || priorSlow === null || volatility <= 0) {
      return signal(id, context, "WAIT", 0, ["Недостаточно данных для EMA/ATR."], null);
    }

    // Full Stochastic(8,3,3): raw %K -> 3-period smoothed %K -> 3-period %D.
    const rawK: number[] = [];
    for (let i = 7; i < candles.length; i += 1) {
      const window = candles.slice(i - 7, i + 1);
      const highest = Math.max(...window.map((c) => c.high));
      const lowest = Math.min(...window.map((c) => c.low));
      rawK.push(highest === lowest ? 50 : ((candles[i].close - lowest) / (highest - lowest)) * 100);
    }
    const sma = (values: number[], period: number) => values.length < period
      ? null
      : values.slice(-period).reduce((sum, value) => sum + value, 0) / period;
    const smoothK: number[] = [];
    for (let i = 2; i < rawK.length; i += 1) {
      smoothK.push((rawK[i - 2] + rawK[i - 1] + rawK[i]) / 3);
    }
    const smoothD: number[] = [];
    for (let i = 2; i < smoothK.length; i += 1) {
      smoothD.push((smoothK[i - 2] + smoothK[i - 1] + smoothK[i]) / 3);
    }
    const currentK = smoothK[smoothK.length - 1];
    const previousK = smoothK[smoothK.length - 2];
    const currentD = smoothD[smoothD.length - 1];
    const previousD = smoothD[smoothD.length - 2];

    const last = candles[candles.length - 1];
    const previous = candles[candles.length - 2];
    const recent = candles.slice(-4, -1);
    const pullbackUp = recent.some((c) => c.low <= fast + volatility * 0.15 || c.low <= slow + volatility * 0.10);
    const pullbackDown = recent.some((c) => c.high >= fast - volatility * 0.15 || c.high >= slow - volatility * 0.10);
    const bullishConfirm = last.close > last.open && last.close > previous.close;
    const bearishConfirm = last.close < last.open && last.close < previous.close;
    const upTrend = fast > slow && fast > priorFast && slow >= priorSlow;
    const downTrend = fast < slow && fast < priorFast && slow <= priorSlow;
    const stochasticUp = previousK <= previousD && currentK > currentD && currentK >= 25 && currentK <= 78;
    const stochasticDown = previousK >= previousD && currentK < currentD && currentK <= 75 && currentK >= 22;
    const distanceFromFast = Math.abs(last.close - fast);
    const candleRange = last.high - last.low;
    const notExtended = distanceFromFast <= volatility * 0.75 && candleRange <= volatility * 1.5;

    const sample = candles.slice(-21);
    const travelled = sample.slice(1).reduce((sum, c, i) => sum + Math.abs(c.close - sample[i].close), 0);
    const net = Math.abs(sample[sample.length - 1].close - sample[0].close);
    const efficiency = travelled > 0 ? net / travelled : 0;
    const notChoppy = efficiency >= 0.18;

    const buy = upTrend && pullbackUp && bullishConfirm && stochasticUp && notExtended && notChoppy;
    const sell = downTrend && pullbackDown && bearishConfirm && stochasticDown && notExtended && notChoppy;
    const direction = buy ? "CALL" : sell ? "PUT" : "WAIT";
    const reasons = [
      `EMA 9/21: ${upTrend ? "восходящий тренд" : downTrend ? "нисходящий тренд" : "нет подтверждённого наклона"}`,
      `Stochastic 8,3,3: %K ${currentK.toFixed(1)} / %D ${currentD.toFixed(1)}; предыдущие ${previousK.toFixed(1)} / ${previousD.toFixed(1)}`,
      `Откат: BUY ${pullbackUp ? "да" : "нет"}, SELL ${pullbackDown ? "да" : "нет"}`,
      `Подтверждение свечи: BUY ${bullishConfirm ? "да" : "нет"}, SELL ${bearishConfirm ? "да" : "нет"}`,
      `Фильтр позднего входа: ${notExtended ? "пройден" : "слишком далеко/большая свеча"}`,
      `Фильтр боковика: ${notChoppy ? "пройден" : "отклонено"}, efficiency ${efficiency.toFixed(2)}`,
      "Только закрытые 15-секундные свечи; экспирация сигнала 15 секунд."
    ];
    return signal(id, context, direction, direction === "WAIT" ? 0 : 72, reasons, direction === "WAIT" ? null : 15);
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
  const barMs: Record<Timeframe, number> = { "5s": 5000, "10s": 10000, "15s": 15000, "30s": 30000, "1m": 60000, "2m": 120000, "3m": 180000, "5m": 300000, "10m": 600000, "15m": 900000, "30m": 1800000, "1h": 3600000, "4h": 14400000, "1d": 86400000 };
  const last = candles[candles.length - 1];
  const body = Math.abs(last.close - last.open);
  const momentum = body / volatility;
  const targetBars = momentum > 0.65 ? 1 : momentum > 0.3 ? 2 : 3;
  const raw = (barMs[timeframe] / 1000) * targetBars;
  return [...candidates].sort((a, b) => Math.abs(a - raw) - Math.abs(b - raw))[0];
}