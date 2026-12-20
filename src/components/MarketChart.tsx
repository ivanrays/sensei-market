import { useEffect, useMemo, useState } from "react";
import { TradeCanvas } from "@tradecanvas/react";
import type { Timeframe } from "../core/market/types";
import { PocketOptionStreamFeed } from "../core/market/pocket-option-feed";

interface MarketChartProps {
  symbol: string;
  timeframe: Timeframe;
}

/** Mobile chart connected only to SENSEI's own normalized OTC stream. */
export function MarketChart({ symbol, timeframe }: MarketChartProps) {
  const marketSymbol = symbol.replace("/", "").replace(" OTC", "_otc");
  const [hasTick, setHasTick] = useState(false);
  const feed = useMemo(() => new PocketOptionStreamFeed(() => setHasTick(true)), []);

  useEffect(() => {
    setHasTick(false);
  }, [marketSymbol, timeframe]);

  return (
    <div className="market-chart-engine">
      <TradeCanvas
        symbol={marketSymbol}
        timeframe={timeframe}
        theme="dark"
        chartType="candlestick"
        feed={feed}
        features={{ trading: false, tradingContextMenu: false, indicators: true, drawings: true }}
        stream
        style={{ width: "100%", height: "100%" }}
      />
      <div className="chart-grid" />
      {!hasTick && (
        <div className="chart-empty-state">
          <div className="chart-empty-icon">◌</div>
          <b>Ожидаем реальные OTC-котировки</b>
          <span>График подключён к серверу SENSEI. Свечи появятся после подключения проверенного источника Pocket Option.</span>
          <small>Демо-цены и выдуманные сигналы не используются.</small>
        </div>
      )}
    </div>
  );
}
