import { atr, bollinger, ema, rsi } from "../../src/core/market/indicators";
import type { Candle, StrategySignal, Timeframe } from "../../src/core/market/types";

type Direction = "CALL" | "PUT" | "WAIT";
type Rule = { indicator?: string; operator?: string; value?: string; period?: number; weight?: number; timeframe?: string | number; signalMode?: string; source?: string; group?: string };
type Config = Record<string, any> & { rules?: Rule[] };
const TIMEFRAME_SECONDS: Record<string, number> = {
  "5s": 5, "10s": 10, "15s": 15, "30s": 30, "1m": 60, "2m": 120,
  "3m": 180, "5m": 300, "10m": 600, "15m": 900, "30m": 1800,
  "1h": 3600, "4h": 14400, "1d": 86400
};
const SUPPORTED_INDICATORS = new Set(["ema", "rsi", "macd", "bollinger", "atr", "candlePattern", "heikenAshi", "priceAction", "support", "breakout"]);
const SUPPORTED_OPERATORS: Record<string, Set<string>> = {
  ema: new Set(["above", "below", "crossUp", "crossDown", "rising", "falling", "signal"]),
  rsi: new Set(["signal", "above", "below"]),
  macd: new Set(["signal", "above", "below", "crossUp", "crossDown", "rising", "falling"]),
  bollinger: new Set(["signal", "above", "below"]),
  atr: new Set(["above", "below", "rising", "falling"]),
  candlePattern: new Set(["signal"]),
  heikenAshi: new Set(["signal"]),
  priceAction: new Set(["signal"]),
  support: new Set(["signal"]),
  breakout: new Set(["signal"])
};

export function customStrategyEngineSupport(raw: unknown): { supported: boolean; reason: string | null } {
  if (!raw || typeof raw !== "object") return { supported: false, reason: "CUSTOM_STRATEGY_CONFIG_MISSING" };
  const config = raw as Config;
  if (!Array.isArray(config.rules) || config.rules.length < 1 || config.rules.length > 30) return { supported: false, reason: "CUSTOM_STRATEGY_RULES_REQUIRED" };
  const seconds = Number(config.timeframe);
  if (!Number.isFinite(seconds) || !Object.values(TIMEFRAME_SECONDS).includes(seconds)) return { supported: false, reason: "CUSTOM_STRATEGY_TIMEFRAME_UNSUPPORTED" };
  if (String(config.mtf || "off") !== "off") return { supported: false, reason: "CUSTOM_STRATEGY_MTF_NOT_SUPPORTED_YET" };
  if (config.usesAi === true || config.newsFilter === true || String(config.session || "any") !== "any"
      || String(config.tickAcceleration || "off") !== "off") return { supported: false, reason: "CUSTOM_STRATEGY_EXTERNAL_FILTER_NOT_SUPPORTED" };
  if (String(config.regime || "any") !== "any" || String(config.volatility || "any") !== "any"
      || String(config.trendFilter || "off") !== "off") return { supported: false, reason: "CUSTOM_STRATEGY_ADVANCED_FILTER_NOT_SUPPORTED" };
  if (!["all", "any", "score"].includes(String(config.logic || "score"))) return { supported: false, reason: "CUSTOM_STRATEGY_LOGIC_NOT_SUPPORTED" };
  if (!["both", "buy", "sell"].includes(String(config.direction || "both"))) return { supported: false, reason: "CUSTOM_STRATEGY_DIRECTION_NOT_SUPPORTED" };
  if (!["all", "live", "otc"].includes(String(config.marketType || "all"))) return { supported: false, reason: "CUSTOM_STRATEGY_MARKET_TYPE_NOT_SUPPORTED" };
  for (const rule of config.rules) {
    const indicator = String(rule?.indicator || "");
    if (!SUPPORTED_INDICATORS.has(indicator)) return { supported: false, reason: "CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:" + (indicator || "unknown") };
    if (!SUPPORTED_OPERATORS[indicator]?.has(String(rule?.operator || "signal"))) return { supported: false, reason: "CUSTOM_STRATEGY_OPERATOR_NOT_SUPPORTED:" + indicator + ":" + String(rule?.operator || "signal") };
    if (!["auto", "confirmBuy", "confirmSell", "filterOnly", "reversal"].includes(String(rule?.signalMode || "auto"))) return { supported: false, reason: "CUSTOM_STRATEGY_SIGNAL_MODE_NOT_SUPPORTED" };
    if (rule?.group) return { supported: false, reason: "CUSTOM_STRATEGY_RULE_GROUPS_NOT_SUPPORTED" };
    if (rule?.source && !["close", "open", "high", "low", "hl2", "ohlc4"].includes(String(rule.source))) return { supported: false, reason: "CUSTOM_STRATEGY_PRICE_SOURCE_NOT_SUPPORTED" };
    const tf = String(rule?.timeframe || "current").toLowerCase();
    if (!["current", "same", "same_tf", "analysis", String(seconds)].includes(tf)) return { supported: false, reason: "CUSTOM_STRATEGY_MULTI_TIMEFRAME_RULE_NOT_SUPPORTED" };
  }
  const patterns = Array.isArray(config.patterns) ? config.patterns : [];
  if (patterns.length) return { supported: false, reason: "CUSTOM_STRATEGY_PATTERN_PRESETS_NOT_SUPPORTED_YET" };
  return { supported: true, reason: null };
}

function priceValues(candles: Candle[], source = "close"): number[] {
  return candles.map((c) => source === "open" ? c.open : source === "high" ? c.high : source === "low" ? c.low
    : source === "hl2" ? (c.high + c.low) / 2 : source === "ohlc4" ? (c.open + c.high + c.low + c.close) / 4 : c.close);
}
function periodOf(rule: Rule, fallback = 14): number {
  return Math.max(2, Math.min(300, Math.round(Number(rule.period) || fallback)));
}
function numericValue(value: unknown, fallback: number): number {
  const match = String(value ?? "").match(/-?\d+(?:\.\d+)?/);
  const parsed = match ? Number(match[0]) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}
function emaAt(values: number[], period: number, end = values.length): number | null {
  return ema(values.slice(0, end), period);
}
function candlePatternDirection(candles: Candle[]): Direction {
  if (candles.length < 2) return "WAIT";
  const a = candles[candles.length - 2], b = candles[candles.length - 1];
  const body = Math.abs(b.close - b.open), range = Math.max(1e-12, b.high - b.low);
  const upper = b.high - Math.max(b.open, b.close), lower = Math.min(b.open, b.close) - b.low;
  const bullishEngulf = a.close < a.open && b.close > b.open && b.open <= a.close && b.close >= a.open;
  const bearishEngulf = a.close > a.open && b.close < b.open && b.open >= a.close && b.close <= a.open;
  if (bullishEngulf) return "CALL";
  if (bearishEngulf) return "PUT";
  if (body / range <= 0.12) return "WAIT";
  if (lower > body * 2 && upper < body) return "CALL";
  if (upper > body * 2 && lower < body) return "PUT";
  return b.close > b.open ? "CALL" : b.close < b.open ? "PUT" : "WAIT";
}
function evaluateRule(rule: Rule, candles: Candle[]): { direction: Direction; pass: boolean; reason: string } {
  const closes = priceValues(candles, rule.source);
  const last = closes[closes.length - 1], prev = closes[closes.length - 2];
  const period = periodOf(rule);
  const op = String(rule.operator || "signal");
  const indicator = String(rule.indicator || "");
  const compare = (value: number, threshold: number): Direction => value > threshold ? "CALL" : value < threshold ? "PUT" : "WAIT";
  if (indicator === "ema") {
    const current = emaAt(closes, period), previous = emaAt(closes, period, closes.length - 1);
    if (current == null || previous == null) return { direction: "WAIT", pass: false, reason: "EMA_HISTORY" };
    const direction = op === "crossUp" ? (prev <= previous && last > current ? "CALL" : "WAIT")
      : op === "crossDown" ? (prev >= previous && last < current ? "PUT" : "WAIT")
      : compare(last, current);
    const pass = op === "above" ? last > current : op === "below" ? last < current
      : op === "rising" ? current > previous : op === "falling" ? current < previous : direction !== "WAIT";
    return { direction, pass, reason: "EMA" };
  }
  if (indicator === "rsi") {
    const value = rsi(closes, period);
    if (value == null) return { direction: "WAIT", pass: false, reason: "RSI_HISTORY" };
    const parts = String(rule.value || "").match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
    const lower = parts[0] ?? 30, upper = parts[1] ?? 70;
    const direction = op === "signal" ? (value <= lower ? "CALL" : value >= upper ? "PUT" : "WAIT") : compare(value, numericValue(rule.value, 50));
    const pass = op === "above" ? value > numericValue(rule.value, 50) : op === "below" ? value < numericValue(rule.value, 50) : direction !== "WAIT";
    return { direction, pass, reason: "RSI" };
  }
  if (indicator === "macd") {
    const fast = ema(closes, 12), slow = ema(closes, 26), priorFast = ema(closes.slice(0, -1), 12), priorSlow = ema(closes.slice(0, -1), 26);
    if (fast == null || slow == null || priorFast == null || priorSlow == null) return { direction: "WAIT", pass: false, reason: "MACD_HISTORY" };
    const value = fast - slow, prior = priorFast - priorSlow;
    const direction = op === "crossUp" ? (prior <= 0 && value > 0 ? "CALL" : "WAIT")
      : op === "crossDown" ? (prior >= 0 && value < 0 ? "PUT" : "WAIT") : compare(value, 0);
    const pass = op === "rising" ? value > prior : op === "falling" ? value < prior : op === "above" ? value > numericValue(rule.value, 0)
      : op === "below" ? value < numericValue(rule.value, 0) : direction !== "WAIT";
    return { direction, pass, reason: "MACD" };
  }
  if (indicator === "bollinger") {
    const bands = bollinger(closes, period, 2);
    if (!bands) return { direction: "WAIT", pass: false, reason: "BOLLINGER_HISTORY" };
    const direction = last > bands.upper ? "CALL" : last < bands.lower ? "PUT" : "WAIT";
    const pass = op === "above" ? last > bands.middle : op === "below" ? last < bands.middle : direction !== "WAIT";
    return { direction, pass, reason: "BOLLINGER" };
  }
  if (indicator === "atr") {
    const current = atr(candles, period), previous = atr(candles.slice(0, -1), period);
    if (current == null || previous == null) return { direction: "WAIT", pass: false, reason: "ATR_HISTORY" };
    const pass = op === "rising" ? current > previous : op === "falling" ? current < previous
      : op === "above" ? current > numericValue(rule.value, 0) : op === "below" ? current < numericValue(rule.value, 0) : current > previous;
    return { direction: "WAIT", pass, reason: "ATR_FILTER" };
  }
  if (indicator === "candlePattern") {
    const direction = candlePatternDirection(candles);
    return { direction, pass: direction !== "WAIT", reason: "CANDLE_PATTERN" };
  }
  if (indicator === "heikenAshi") {
    const tail = candles.slice(-3);
    if (tail.length < 2) return { direction: "WAIT", pass: false, reason: "HA_HISTORY" };
    let haOpen = (tail[0].open + tail[0].close) / 2, haClose = (tail[0].open + tail[0].high + tail[0].low + tail[0].close) / 4;
    for (const c of tail.slice(1)) { const nextClose = (c.open + c.high + c.low + c.close) / 4; haOpen = (haOpen + haClose) / 2; haClose = nextClose; }
    const direction = haClose > haOpen ? "CALL" : haClose < haOpen ? "PUT" : "WAIT";
    return { direction, pass: direction !== "WAIT", reason: "HEIKEN_ASHI" };
  }
  if (indicator === "priceAction") {
    const direction = candles.length >= 2 ? compare(last, prev) : "WAIT";
    return { direction, pass: direction !== "WAIT", reason: "PRICE_ACTION" };
  }
  if (indicator === "support") {
    const tail = candles.slice(-Math.max(10, Math.min(100, period)));
    const support = Math.min(...tail.slice(0, -1).map((c) => c.low));
    const resistance = Math.max(...tail.slice(0, -1).map((c) => c.high));
    const volatility = atr(candles, Math.min(14, period)) ?? Math.abs(last - prev);
    const nearSupport = last - support <= volatility * 0.2 && last >= support;
    const nearResistance = resistance - last <= volatility * 0.2 && last <= resistance;
    const direction = nearSupport && !nearResistance ? "CALL" : nearResistance && !nearSupport ? "PUT" : "WAIT";
    return { direction, pass: direction !== "WAIT", reason: "SUPPORT_RESISTANCE" };
  }
  if (indicator === "breakout") {
    const tail = candles.slice(-Math.max(5, Math.min(100, period)));
    const high = Math.max(...tail.slice(0, -1).map((c) => c.high));
    const low = Math.min(...tail.slice(0, -1).map((c) => c.low));
    const direction = last > high ? "CALL" : last < low ? "PUT" : "WAIT";
    return { direction, pass: direction !== "WAIT", reason: "BREAKOUT" };
  }
  return { direction: "WAIT", pass: false, reason: "UNSUPPORTED_RULE" };
}

export function evaluateCustomStrategy(id: string, raw: unknown, context: { symbol: string; timeframe: Timeframe; candles: Candle[]; now?: number }): StrategySignal {
  const config = raw as Config;
  const support = customStrategyEngineSupport(config);
  const candles = context.candles.filter((c) => c.isClosed);
  const last = candles[candles.length - 1];
  const empty = (reason: string): StrategySignal => ({
    strategyId: id, symbol: context.symbol, direction: "WAIT", score: 0, chartTimeframe: context.timeframe,
    suggestedExpirySeconds: null, reasons: [reason], evaluatedAt: context.now ?? Date.now(), dataThrough: last?.timestamp ?? 0
  });
  if (!support.supported) return empty(support.reason || "CUSTOM_STRATEGY_UNSUPPORTED");
  if (TIMEFRAME_SECONDS[context.timeframe] !== Number(config.timeframe)) return empty("CUSTOM_STRATEGY_TIMEFRAME_MISMATCH");
  const marketType = String(config.marketType || "all");
  const isOtc = context.symbol.toLowerCase().endsWith("_otc");
  if ((marketType === "otc" && !isOtc) || (marketType === "live" && isOtc)) return empty("CUSTOM_STRATEGY_MARKET_TYPE_MISMATCH");
  const minimum = Math.max(20, ...config.rules!.map((rule) => periodOf(rule) + 2));
  if (candles.length < minimum) return empty("CUSTOM_STRATEGY_HISTORY_REQUIRED:" + minimum);
  const results = config.rules!.map((rule) => ({ rule, result: evaluateRule(rule, candles) }));
  const filters = results.filter(({ rule }) => rule.signalMode === "filterOnly");
  if (filters.some(({ result }) => !result.pass)) return empty("CUSTOM_STRATEGY_FILTER_REJECTED");
  const votes = results.filter(({ rule, result }) => rule.signalMode !== "filterOnly" && result.direction !== "WAIT").map(({ rule, result }) => {
    let direction = result.direction;
    if (rule.signalMode === "confirmBuy" && direction !== "CALL") return null;
    if (rule.signalMode === "confirmSell" && direction !== "PUT") return null;
    if (rule.signalMode === "reversal") direction = direction === "CALL" ? "PUT" : "CALL";
    return { direction, weight: Math.max(1, Math.min(20, Number(rule.weight) || 1)) };
  }).filter((v): v is { direction: "CALL" | "PUT"; weight: number } => Boolean(v));
  if (!votes.length) return empty("CUSTOM_STRATEGY_NO_DIRECTION");
  const callScore = votes.filter((v) => v.direction === "CALL").reduce((n, v) => n + v.weight, 0);
  const putScore = votes.filter((v) => v.direction === "PUT").reduce((n, v) => n + v.weight, 0);
  const logic = String(config.logic || "score");
  const confirmations = Math.max(1, Number(config.confirmations) || 1);
  let direction: Direction = callScore > putScore ? "CALL" : putScore > callScore ? "PUT" : "WAIT";
  if (logic === "all" && (votes.length !== results.length - filters.length || votes.some((v) => v.direction !== direction))) direction = "WAIT";
  if (logic === "any" && votes.length < 1) direction = "WAIT";
  if (votes.length < confirmations) direction = "WAIT";
  if (config.direction === "buy" && direction === "PUT") direction = "WAIT";
  if (config.direction === "sell" && direction === "CALL") direction = "WAIT";
  const score = direction === "WAIT" ? 0 : Math.round(Math.max(callScore, putScore) / Math.max(1, callScore + putScore) * 100);
  const duration = Math.max(1, Math.min(86400, Number(config.expiration) || 60));
  return {
    strategyId: id, symbol: context.symbol, direction, score, chartTimeframe: context.timeframe,
    suggestedExpirySeconds: direction === "WAIT" ? null : duration,
    reasons: results.map(({ rule, result }) => `${rule.indicator}:${result.reason} ${result.direction}`),
    evaluatedAt: context.now ?? Date.now(), dataThrough: last?.timestamp ?? 0
  };
}
