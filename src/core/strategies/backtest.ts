import { evaluateStrategy } from "./engine";
import type { Candle, StrategySignal, Timeframe } from "../market/types";
import { TIMEFRAME_MS } from "../market/candles";

export interface BacktestTrade {
  signalAt: number;
  entryAt: number;
  exitAt: number;
  direction: "CALL" | "PUT";
  entryPrice: number;
  exitPrice: number;
  expirySeconds: number;
  result: "win" | "loss" | "push";
  netUnits: number;
}

export interface BacktestResult {
  strategyId: string;
  symbol: string;
  timeframe: Timeframe;
  payoutRatio: number;
  trades: BacktestTrade[];
  totalSignals: number;
  skippedGapSignals: number;
  wins: number;
  losses: number;
  pushes: number;
  winRate: number | null;
  netUnits: number;
  expectedValuePerTrade: number | null;
  profitFactor: number | null;
  maxDrawdownUnits: number;
  assumptions: string[];
}

/**
 * Candle-close approximation for binary-style outcomes.
 * A signal is calculated using candles available at signalAt only.
 * Entry is the next candle open; exit is the close of the candle containing
 * the expiry horizon. This is not tick-exact and must not be presented as
 * a live or guaranteed performance forecast.
 */
export function runCandleBacktest(
  strategyId: string,
  candles: Candle[],
  options: { payoutRatio?: number; timeframe?: Timeframe } = {},
): BacktestResult {
  const payoutRatio = options.payoutRatio ?? 0.8;
  if (!Number.isFinite(payoutRatio) || payoutRatio < 0 || payoutRatio > 1) {
    throw new Error("payoutRatio must be between 0 and 1.");
  }
  const sorted = candles.filter((candle) => candle.isClosed).slice().sort((a, b) => a.timestamp - b.timestamp);
  const timeframe = options.timeframe ?? sorted[0]?.timeframe ?? "1m";
  const barMs = TIMEFRAME_MS[timeframe];
  const trades: BacktestTrade[] = [];
  let totalSignals = 0;
  let skippedGapSignals = 0;

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const history = sorted.slice(0, index + 1);
    const signal: StrategySignal = evaluateStrategy(strategyId, {
      symbol: sorted[index].symbol,
      timeframe,
      candles: history,
      now: sorted[index].timestamp,
    });
    if (signal.direction !== "CALL" && signal.direction !== "PUT") continue;
    totalSignals += 1;
    const expirySeconds = signal.suggestedExpirySeconds;
    if (!expirySeconds || expirySeconds <= 0) continue;

    const entryIndex = index + 1;
    const barsToExpiry = Math.max(1, Math.ceil((expirySeconds * 1000) / barMs));
    const exitIndex = entryIndex + barsToExpiry - 1;
    if (exitIndex >= sorted.length) continue;

    // Do not compress missing market time. A later candle is not the next
    // candle merely because it is next in the array.
    let contiguous = sorted[entryIndex].timestamp - sorted[index].timestamp === barMs;
    for (let cursor = entryIndex + 1; contiguous && cursor <= exitIndex; cursor += 1) {
      contiguous = sorted[cursor].timestamp - sorted[cursor - 1].timestamp === barMs;
    }
    if (!contiguous) {
      skippedGapSignals += 1;
      continue;
    }

    const entry = sorted[entryIndex];
    const exit = sorted[exitIndex];
    const won = signal.direction === "CALL"
      ? exit.close > entry.open
      : exit.close < entry.open;
    const pushed = exit.close === entry.open;
    const result = pushed ? "push" : won ? "win" : "loss";
    trades.push({
      signalAt: sorted[index].timestamp,
      entryAt: entry.timestamp,
      exitAt: exit.timestamp,
      direction: signal.direction,
      entryPrice: entry.open,
      exitPrice: exit.close,
      expirySeconds,
      result,
      netUnits: pushed ? 0 : won ? payoutRatio : -1,
    });
  }

  const wins = trades.filter((trade) => trade.result === "win").length;
  const losses = trades.filter((trade) => trade.result === "loss").length;
  const pushes = trades.length - wins - losses;
  const netUnits = trades.reduce((sum, trade) => sum + trade.netUnits, 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdownUnits = 0;
  for (const trade of trades) {
    equity += trade.netUnits;
    peak = Math.max(peak, equity);
    maxDrawdownUnits = Math.max(maxDrawdownUnits, peak - equity);
  }
  const grossWins = wins * payoutRatio;
  const grossLosses = losses;
  const decisiveTrades = wins + losses;

  return {
    strategyId,
    symbol: sorted[0]?.symbol ?? "",
    timeframe,
    payoutRatio,
    trades,
    totalSignals,
    skippedGapSignals,
    wins,
    losses,
    pushes,
    winRate: decisiveTrades ? wins / decisiveTrades : null,
    netUnits,
    expectedValuePerTrade: trades.length ? netUnits / trades.length : null,
    profitFactor: grossLosses ? grossWins / grossLosses : grossWins > 0 ? null : 0,
    maxDrawdownUnits,
    assumptions: [
      "Сигнал рассчитывается только по свечам, закрытым к моменту сигнала.",
      "Вход моделируется по open следующей свечи; выход — по close свечи на горизонте экспирации.",
      "Экспирация округляется вверх до целого числа свечей; это приближение, не точное исполнение по тикам.",
      "Не учитываются задержка, проскальзывание, изменение payout и правила ничьей брокера.",
      "Исторический результат не гарантирует будущую доходность.",
    ],
  };
}
