export interface Env {
  ASSETS: Fetcher;
  MARKET_ROOM: DurableObjectNamespace;
  FEED_INGEST_TOKEN?: string;
  COLLECTOR_INGEST_TOKEN?: string;
}

interface NormalizedTick {
  symbol: string;
  timestamp: number;
  price: number;
  volume?: number;
  source: string;
}

const SYMBOL_PATTERN = /^[A-Z]{6}(?:_otc)?$/;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}


function validTick(value: unknown): value is NormalizedTick {
  if (!value || typeof value !== "object") return false;
  const tick = value as Record<string, unknown>;
  return typeof tick.symbol === "string"
    && SYMBOL_PATTERN.test(tick.symbol)
    && typeof tick.timestamp === "number"
    && Number.isFinite(tick.timestamp)
    && tick.timestamp > 0
    && tick.timestamp <= Date.now() + 5_000
    && (tick.source === "pocket-option-history"
      ? Date.now() - tick.timestamp <= 7 * 24 * 60 * 60 * 1000
      : Date.now() - tick.timestamp <= 60_000)
    && typeof tick.price === "number"
    && Number.isFinite(tick.price)
    && tick.price > 0
    && (tick.volume === undefined || (typeof tick.volume === "number" && Number.isFinite(tick.volume) && tick.volume >= 0))
    && typeof tick.source === "string"
    && tick.source.length > 0
    && tick.source.length <= 48;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/health");
    }

    if (url.pathname === "/api/internal/ticks" && request.method === "POST") {
      const authorization = request.headers.get("authorization");
      const acceptedTokens = [env.FEED_INGEST_TOKEN, env.COLLECTOR_INGEST_TOKEN].filter(
        (token): token is string => typeof token === "string" && token.length > 0,
      );
      if (!authorization || !acceptedTokens.some((token) => authorization === `Bearer ${token}`)) {
        return json({ error: "Unauthorized" }, 401);
      }
      const contentLength = Number(request.headers.get("content-length") ?? 0);
      if (contentLength > 128_000) return json({ error: "Payload too large" }, 413);
      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }
      const ticks = Array.isArray(payload) ? payload : [payload];
      if (ticks.length < 1 || ticks.length > 250 || !ticks.every(validTick)) {
        return json({ error: "Expected 1–250 valid normalized ticks" }, 400);
      }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const room = env.MARKET_ROOM.get(id);
      const result = await room.fetch("https://market-room.internal/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ticks),
      });
      return new Response(result.body, { status: result.status, headers: result.headers });
    }

    if (url.pathname === "/api/stream" && request.method === "GET") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "WebSocket upgrade required" }, 426);
      }
      const symbol = url.searchParams.get("symbol") ?? "";
      if (!SYMBOL_PATTERN.test(symbol)) return json({ error: "Invalid symbol" }, 400);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch(
        `https://market-room.internal/stream?symbol=${encodeURIComponent(symbol)}`,
        request,
      );
    }

    if (url.pathname.startsWith("/api/market/") && request.method === "GET") {
      const parts = url.pathname.slice("/api/market/".length).split("/");
      const symbol = parts[0] ?? "";
      if (!SYMBOL_PATTERN.test(symbol)) return json({ error: "Invalid symbol" }, 400);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const room = env.MARKET_ROOM.get(id);
      if (parts[1] === "candles") {
        const timeframe = url.searchParams.get("timeframe") ?? "1m";
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 500)));
        const beforeMs = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
        if (!Number.isFinite(beforeMs) || !Number.isInteger(limit)) return json({ error: "Invalid candle query" }, 400);
        const query = new URLSearchParams({ symbol, timeframe, limit: String(limit) });
        const before = url.searchParams.get("before");
        if (before) query.set("before", before);
        return room.fetch(`https://market-room.internal/candles?${query.toString()}`);
      }
      if (parts.length !== 1) return json({ error: "Not found" }, 404);
      return room.fetch(`https://market-room.internal/snapshot?symbol=${encodeURIComponent(symbol)}`);
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(request);
  },
};

export { MarketRoom } from "./market-room";
