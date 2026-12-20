import { TradeCanvas } from "@tradecanvas/react";
import type { Timeframe } from "../core/market/types";

interface MarketChartProps {
  symbol: string;
  timeframe: Timeframe;
}

/** Visual chart shell only. It deliberately opens no public/demo market stream. */
export function MarketChart({ symbol, timeframe }: MarketChartProps) {
  const marketSymbol = symbol.replace("/", "").replace(" OTC", "_otc");

  return (
    <div className="market-chart-engine">
      <TradeCanvas
        symbol={marketSymbol}
        timeframe={timeframe}
        theme="dark"
        chartType="candlestick"
        stream={false}
        data={[]}
        style={{ width: "100%", height: "100%" }}
      />
    </div>
  );
}
