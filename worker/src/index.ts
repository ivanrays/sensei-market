export interface Env {
  ASSETS: Fetcher;
  MARKET_ROOM: DurableObjectNamespace;
  FEED_INGEST_TOKEN?: string;
  OTCFEED_API_KEY?: string;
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


function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
async function sessionCryptoKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptSession(value: { authFrame: string; wsUrl: string }, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await sessionCryptoKey(secret);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)), updatedAt: Date.now() };
}
async function decryptSession(value: { iv: string; ciphertext: string }, secret: string) {
  const key = await sessionCryptoKey(secret);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(value.iv) }, key, base64ToBytes(value.ciphertext));
  return JSON.parse(new TextDecoder().decode(plaintext)) as { authFrame: string; wsUrl: string };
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
    && Date.now() - tick.timestamp <= 60_000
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

    if (url.pathname === "/api/internal/pocket-session" && (request.method === "POST" || request.method === "GET")) {
      const expected = env.FEED_INGEST_TOKEN;
      if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`) return json({ error: "Unauthorized" }, 401);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const room = env.MARKET_ROOM.get(id);
      if (request.method === "POST") {
        let value: unknown;
        try { value = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
        if (!value || typeof value !== "object") return json({ error: "Invalid session payload" }, 400);
        const body = value as Record<string, unknown>;
        if (typeof body.authFrame !== "string" || body.authFrame.length > 8_000 || typeof body.wsUrl !== "string") return json({ error: "Invalid session fields" }, 400);
        const match = body.authFrame.trim().match(/^42\["auth",([\s\S]+)\]$/);
        if (!match) return json({ error: "Invalid Pocket Option auth frame" }, 400);
        let auth: Record<string, unknown>;
        try { auth = JSON.parse(match[1]) as Record<string, unknown>; } catch { return json({ error: "Invalid auth JSON" }, 400); }
        if (!auth || typeof auth.session !== "string" || auth.session.length < 8 || auth.session.length > 4_096) return json({ error: "Auth session field missing" }, 400);
        let socketUrl: URL;
        try { socketUrl = new URL(body.wsUrl); } catch { return json({ error: "Invalid WebSocket URL" }, 400); }
        if (socketUrl.protocol !== "wss:" || !socketUrl.hostname.endsWith(".po.market") || socketUrl.pathname !== "/socket.io/") return json({ error: "WebSocket URL is not an allowed Pocket Option endpoint" }, 400);
        try {
          const encrypted = await encryptSession({ authFrame: body.authFrame, wsUrl: socketUrl.toString() }, expected);
          const stored = await room.fetch("https://market-room.internal/session/store", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(encrypted) });
          if (!stored.ok) return json({ error: "Could not persist encrypted session" }, 500);
          return json({ ok: true, stored: true, encrypted: true });
        } catch { return json({ error: "Session encryption or storage failed" }, 500); }
      }
      const stored = await room.fetch("https://market-room.internal/session/get");
      if (!stored.ok) return json({ error: "No saved Pocket Option session" }, 404);
      try {
        const encrypted = await stored.json() as { iv: string; ciphertext: string; updatedAt: number };
        const session = await decryptSession(encrypted, expected);
        return json({ ...session, updatedAt: encrypted.updatedAt });
      } catch { return json({ error: "Saved session could not be decrypted" }, 500); }
    }

    if (url.pathname === "/api/internal/ticks" && request.method === "POST") {
      const expected = env.FEED_INGEST_TOKEN;
      const authorization = request.headers.get("authorization");
      if (!expected || authorization !== `Bearer ${expected}`) {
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
        if (env.OTCFEED_API_KEY) {
          if (!symbol.endsWith("_otc")) return json({ error: "OTCFeed adapter only supports Pocket Option OTC symbols" }, 400);
          if (!["1m", "3m", "5m", "15m"].includes(timeframe)) {
            return json({ symbol, timeframe, candles: [], source: "OTCFeed", delayed: true, note: "This provider supplies minute candles; 5s and 15s candles are unavailable." });
          }
          const providerTf = timeframe === "3m" ? "1m" : timeframe;
          const providerLimit = timeframe === "3m" ? Math.min(1500, limit * 3) : limit;
          const providerUrl = new URL("https://otcfeed.com/v1/candles");
          providerUrl.searchParams.set("symbol", `po.${symbol}`);
          providerUrl.searchParams.set("tf", providerTf);
          providerUrl.searchParams.set("limit", String(providerLimit));
          if (beforeMs !== Number.MAX_SAFE_INTEGER) providerUrl.searchParams.set("to", String(Math.floor(beforeMs / 1000)));
          try {
            const upstream = await fetch(providerUrl, {
              headers: { authorization: `Bearer ${env.OTCFEED_API_KEY}`, accept: "application/json" },
              signal: AbortSignal.timeout(12_000),
            });
            const payload = await upstream.json() as { ok?: boolean; error?: string; candles?: Array<{time:number;open:number;high:number;low:number;close:number;complete?:boolean;volume?:number}> };
            if (!upstream.ok || !payload.ok || !Array.isArray(payload.candles)) {
              return json({ error: payload.error ?? `OTCFeed returned HTTP ${upstream.status}`, source: "OTCFeed" }, upstream.status === 401 ? 502 : upstream.status);
            }
            let candles = payload.candles.filter((candle) => candle.complete !== false && candle.time * 1000 < beforeMs).map((candle) => ({
              time: candle.time * 1000, open: candle.open, high: candle.high, low: candle.low,
              close: candle.close, volume: typeof candle.volume === "number" ? candle.volume : 0,
            })).sort((a, b) => a.time - b.time);
            if (timeframe === "3m") {
              const groups = new Map<number, typeof candles>();
              for (const candle of candles) {
                const bucket = Math.floor(candle.time / 180_000) * 180_000;
                const group = groups.get(bucket) ?? [];
                group.push(candle); groups.set(bucket, group);
              }
              candles = [...groups.entries()].map(([time, group]) => ({
                time, open: group[0].open, high: Math.max(...group.map((x) => x.high)),
                low: Math.min(...group.map((x) => x.low)), close: group[group.length - 1].close,
                volume: group.reduce((sum, x) => sum + x.volume, 0),
              })).filter((candle) => {
                const expected = payload.candles!.filter((item) => Math.floor(item.time * 1000 / 180_000) * 180_000 === candle.time).length;
                return expected === 3;
              });
            }
            return json({ symbol, timeframe, candles: candles.slice(-limit), source: "OTCFeed", delayed: true });
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : "OTCFeed request failed", source: "OTCFeed" }, 502);
          }
        }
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
