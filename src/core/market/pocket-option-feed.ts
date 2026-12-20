import type { BarsRequest, BarsSubscription, DataFeed, FeedSubscriber, OHLCBar, TimeFrame } from "@tradecanvas/chart";
import type { MarketTick, Timeframe } from "./types";
import { TIMEFRAME_MS } from "./candles";

interface StreamEnvelope {
  type?: string;
  tick?: MarketTick;
}

const CHART_TIMEFRAMES: readonly TimeFrame[] = ["5s", "15s", "1m", "3m", "5m", "15m"];

function toWebSocketUrl(symbol: string): string {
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
  readonly pagesBack = false;

  constructor(private readonly onFirstTick?: () => void) {}

  async getBars(_request: BarsRequest): Promise<OHLCBar[]> {
    // Historical OHLC endpoint will be added with persistent candle storage.
    return [];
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
    let current: OHLCBar | null = null;
    let lastTimestamp = 0;
    let closed = false;

    const pushTick = (tick: MarketTick) => {
      if (tick.symbol !== symbol || tick.timestamp < lastTimestamp) return;
      lastTimestamp = tick.timestamp;
      const bucket = Math.floor(tick.timestamp / interval) * interval;
      if (!current || bucket > current.time) {
        if (current) subscriber.bar(current, true);
        current = {
          time: bucket,
          open: tick.price,
          high: tick.price,
          low: tick.price,
          close: tick.price,
          volume: Math.max(0, tick.volume ?? 0),
        };
      } else if (bucket === current.time) {
        current = {
          ...current,
          high: Math.max(current.high, tick.price),
          low: Math.min(current.low, tick.price),
          close: tick.price,
          volume: current.volume + Math.max(0, tick.volume ?? 0),
        };
      } else {
        return;
      }
      subscriber.bar({ ...current }, false);
      this.onFirstTick?.();
    };

    socket.addEventListener("open", () => subscriber.connection("connected"));
    socket.addEventListener("message", (event) => {
      try {
        const envelope = JSON.parse(String(event.data)) as StreamEnvelope;
        if (envelope.type === "tick" && validTick(envelope.tick)) pushTick(envelope.tick);
        if (envelope.type === "status" && envelope.tick && validTick(envelope.tick)) pushTick(envelope.tick);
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
      socket.close();
    };
  }
}
