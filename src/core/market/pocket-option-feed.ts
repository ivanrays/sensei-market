import type { BarsRequest, BarsSubscription, DataFeed, FeedSubscriber, OHLCBar, TimeFrame } from "@tradecanvas/chart";
import type { MarketTick, Timeframe } from "./types";
import { CandleAggregator, TIMEFRAME_MS } from "./candles";

interface StreamEnvelope {
  type?: string;
  connected?: boolean;
  tick?: MarketTick | null;
}

const CHART_TIMEFRAMES: readonly TimeFrame[] = ["5s", "15s", "1m", "3m", "5m", "15m"];

function toWebSocketUrl(symbol: string): string {
  const configured = import.meta.env.VITE_MARKET_STREAM_URL?.trim();
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set("symbol", symbol);
    return url.toString();
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/stream?symbol=${encodeURIComponent(symbol)}`;
}

function validTick(value: unknown): value is MarketTick {
  if (!value || typeof value !== "object") return false;
  const tick = value as Record<string, unknown>;
  return typeof tick.symbol === "string"
    && typeof tick.timestamp === "number" && Number.isFinite(tick.timestamp)
    && typeof tick.price === "number" && Number.isFinite(tick.price) && tick.price > 0
    && typeof tick.source === "string";
}

/** Connects the chart only to our own server stream; never falls back to demo data. */
export class PocketOptionStreamFeed implements DataFeed {
  readonly name = "SENSEI MARKET OTC stream";
  readonly supportedTimeframes = CHART_TIMEFRAMES;
  readonly pagesBack = true;

  constructor(private readonly onFirstTick?: () => void, private readonly onTick?: (tick: MarketTick) => void) {}

  async getBars(request: BarsRequest): Promise<OHLCBar[]> {
    const query = new URLSearchParams({
      timeframe: String(request.timeframe),
      limit: String(Math.min(1_000, Math.max(1, request.countBack))),
    });
    if (request.before !== undefined) query.set("before", String(request.before));
    const response = await fetch(
      `/api/market/${encodeURIComponent(request.symbol)}/candles?${query.toString()}`,
      { signal: request.signal, headers: { accept: "application/json" } },
    );
    if (!response.ok) throw new Error(`Market history request failed (${response.status})`);
    const payload = await response.json() as { candles?: unknown };
    if (!Array.isArray(payload.candles)) return [];
    return payload.candles.flatMap((item): OHLCBar[] => {
      if (!item || typeof item !== "object") return [];
      const candle = item as Record<string, unknown>;
      if (
        typeof candle.time !== "number" || !Number.isFinite(candle.time)
        || typeof candle.open !== "number" || typeof candle.high !== "number"
        || typeof candle.low !== "number" || typeof candle.close !== "number"
        || typeof candle.volume !== "number"
      ) return [];
      return [{
        time: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      }];
    });
  }

  subscribeBars(request: BarsSubscription, subscriber: FeedSubscriber): () => void {
    const symbol = request.symbol;
    const timeframe = request.timeframe as Timeframe;
    const interval = TIMEFRAME_MS[timeframe];
    if (!interval) {
      subscriber.error(`Unsupported SENSEI timeframe: ${request.timeframe}`);
      subscriber.connection("error");
      return () => undefined;
    }

    subscriber.connection("connecting");
    const socket = new WebSocket(toWebSocketUrl(symbol));
    const aggregator = new CandleAggregator();
    let closed = false;
    const keepAlive = window.setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "ping", at: Date.now() }));
      }
    }, 5 * 60 * 1000);

    const toBar = (candle: ReturnType<CandleAggregator["snapshot"]>): OHLCBar | null => candle ? ({
      time: candle.timestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
    }) : null;

    const pushTick = (tick: MarketTick) => {
      if (tick.symbol !== symbol) return;
      const completed = aggregator.push(tick, timeframe);
      if (completed) subscriber.bar({
        time: completed.timestamp,
        open: completed.open,
        high: completed.high,
        low: completed.low,
        close: completed.close,
        volume: completed.volume,
      }, true);
      const forming = toBar(aggregator.snapshot(symbol, timeframe));
      if (forming) subscriber.bar(forming, false);
      this.onFirstTick?.();
      this.onTick?.(tick);
    };

    socket.addEventListener("open", () => subscriber.connection("connecting"));
    socket.addEventListener("message", (event) => {
      try {
        const envelope = JSON.parse(String(event.data)) as StreamEnvelope;
        if (envelope.type === "tick" && validTick(envelope.tick)) {
          subscriber.connection("connected");
          pushTick(envelope.tick);
        }
        if (envelope.type === "status") {
          if (envelope.connected && envelope.tick && validTick(envelope.tick)) {
            subscriber.connection("connected");
            pushTick(envelope.tick);
          } else {
            subscriber.connection("connecting");
          }
        }
      } catch {
        subscriber.error("Invalid message received from SENSEI market stream.");
      }
    });
    socket.addEventListener("error", () => subscriber.connection("error"));
    socket.addEventListener("close", () => {
      if (!closed) subscriber.connection("disconnected");
    });

    return () => {
      closed = true;
      window.clearInterval(keepAlive);
      socket.close();
    };
  }
}
