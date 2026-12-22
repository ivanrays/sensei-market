import { buildSenseiEntitlement, hasPremiumDevicePair, isValidPremiumIdentity, constantTimeEqual } from "./license";

// SENSEI Worker entrypoint: post-deploy health is verified by GitHub Actions.
export interface Env {
  ASSETS: Fetcher;
  MARKET_ROOM: DurableObjectNamespace;
  FEED_INGEST_TOKEN?: string;
  COLLECTOR_INGEST_TOKEN?: string;
  SENSEI_PREMIUM_DEVICE_PAIRS?: string;
  SENSEI_ADMIN_TOKEN?: string;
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
    const pageBridgeCors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, Accept",
      "access-control-max-age": "86400",
      "vary": "Origin"
    };
    if (request.method === "OPTIONS" && url.pathname === "/api/v1/trading/consume") {
      return new Response(null, { status: 204, headers: pageBridgeCors });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/health");
    }


    // Pocket TRADE ROBOT-compatible device session API. Premium is granted only
    // by server-side device grants or exact allowlists; client-supplied plan flags are never trusted.
    if (url.pathname === "/api/v1/device/bootstrap" && request.method === "POST") {
      let body: Record<string, unknown>;
      try { body = await request.json() as Record<string, unknown>; }
      catch { return json({ error: "Invalid JSON" }, 400); }
      const pocketUid = String(body.pocketUid ?? "").trim().slice(0, 128);
      const installationId = String(body.installationId ?? "").trim().slice(0, 128);
      if (!pocketUid || !installationId) return json({ error: "POCKET_UID_AND_INSTALLATION_ID_REQUIRED" }, 400);
      if (!isValidPremiumIdentity(pocketUid, installationId)) return json({ error: "INVALID_DEVICE_IDENTITY" }, 400);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const room = env.MARKET_ROOM.get(id);
      const storedPremiumResponse = await room.fetch("https://market-room.internal/license/premium/check?pocketUid=" + encodeURIComponent(pocketUid) + "&installationId=" + encodeURIComponent(installationId));
      const storedPremium = storedPremiumResponse.ok ? (await storedPremiumResponse.json() as { premium?: boolean }).premium === true : false;
      const premiumAllowlisted = hasPremiumDevicePair(pocketUid, installationId, env.SENSEI_PREMIUM_DEVICE_PAIRS ?? "");
      const entitlement = buildSenseiEntitlement(storedPremium || premiumAllowlisted);
      return room.fetch("https://market-room.internal/license/bootstrap", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ pocketUid, installationId, entitlement, premiumAllowlisted })
      });
    }

    // Owner-only Premium grant/revoke. Configure SENSEI_ADMIN_TOKEN as a Worker secret.
    if (url.pathname === "/api/internal/premium/device" && request.method === "POST") {
      const configuredToken = env.SENSEI_ADMIN_TOKEN ?? "";
      const suppliedToken = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (configuredToken.length < 24 || !constantTimeEqual(suppliedToken, configuredToken)) {
        return json({ error: "Unauthorized" }, 401);
      }
      let body: Record<string, unknown>;
      try { body = await request.json() as Record<string, unknown>; }
      catch { return json({ error: "Invalid JSON" }, 400); }
      const targetUid = String(body.pocketUid ?? "").trim();
      const targetInstallation = String(body.installationId ?? "").trim();
      const action = String(body.action ?? "grant").trim().toLowerCase();
      if (!isValidPremiumIdentity(targetUid, targetInstallation) || !["grant", "revoke"].includes(action)) {
        return json({ error: "INVALID_PREMIUM_DEVICE_REQUEST" }, 400);
      }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/premium/device", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ pocketUid: targetUid, installationId: targetInstallation, action })
      });
    }

    // Owner-only lookup of registered installations for a Pocket UID.
    if (url.pathname === "/api/internal/premium/devices" && request.method === "GET") {
      const configuredToken = env.SENSEI_ADMIN_TOKEN ?? "";
      const suppliedToken = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (configuredToken.length < 24 || !constantTimeEqual(suppliedToken, configuredToken)) {
        return json({ error: "Unauthorized" }, 401);
      }
      const pocketUid = String(url.searchParams.get("pocketUid") ?? "").trim();
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(pocketUid)) return json({ error: "INVALID_POCKET_UID" }, 400);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/premium/devices?pocketUid=" + encodeURIComponent(pocketUid));
    }

    if (url.pathname === "/api/v1/device/heartbeat" && request.method === "POST") {
      const authorization = request.headers.get("authorization") ?? "";
      if (!authorization.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/heartbeat", {
        method: "POST", headers: { authorization, "content-type": "application/json" },
        body: await request.text()
      });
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


    if (url.pathname === "/api/v1/trading/permit" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ ok: false, allowed: false, reason: "SESSION_REQUIRED" }, 401);
      let payload: Record<string, unknown>;
      try { payload = await request.json() as Record<string, unknown>; }
      catch { return json({ ok: false, allowed: false, reason: "INVALID_JSON" }, 400); }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const response = await env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/permit", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      return new Response(response.body, { status: response.status, headers: response.headers });
    }

    if (url.pathname === "/api/v1/trading/consume" && request.method === "POST") {
      let payload: Record<string, unknown>;
      try { payload = await request.json() as Record<string, unknown>; }
      catch { return json({ ok: false, error: "INVALID_JSON" }, 400); }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const response = await env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/consume", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
      });
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(pageBridgeCors)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.pathname === "/api/v1/trading/report" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ ok: false, error: "SESSION_REQUIRED" }, 401);
      let payload: Record<string, unknown>;
      try { payload = await request.json() as Record<string, unknown>; }
      catch { return json({ ok: false, error: "INVALID_JSON" }, 400); }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/report", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
    }


    if (url.pathname === "/api/v1/strategy-tester/config" && request.method === "GET") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ error: "SESSION_REQUIRED" }, 401);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/strategy-tester/config", {
        method: "GET", headers: { authorization: `Bearer ${token}` }
      });
    }

    if (url.pathname === "/api/v1/strategy-tester/run" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ error: "SESSION_REQUIRED" }, 401);
      const length = Number(request.headers.get("content-length") ?? 0);
      if (length > 2_000_000) return json({ error: "Payload too large" }, 413);
      let payload: Record<string, unknown>;
      try { payload = await request.json() as Record<string, unknown>; }
      catch { return json({ error: "INVALID_JSON" }, 400); }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const response = await env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/strategy-tester/run", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      return new Response(response.body, { status: response.status, headers: response.headers });
    }

    if (url.pathname === "/api/v1/strategies/custom" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ error: "SESSION_REQUIRED" }, 401);
      let payload: Record<string, unknown>;
      try { payload = await request.json() as Record<string, unknown>; }
      catch { return json({ error: "INVALID_JSON" }, 400); }
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const response = await env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/strategies/custom", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      return new Response(response.body, { status: response.status, headers: response.headers });
    }

    if (url.pathname.startsWith("/api/v1/strategies/custom/") && request.method === "DELETE") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ error: "SESSION_REQUIRED" }, 401);
      const strategyId = decodeURIComponent(url.pathname.slice("/api/v1/strategies/custom/".length));
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/strategies/custom/" + encodeURIComponent(strategyId), {
        method: "DELETE", headers: { authorization: `Bearer ${token}` }
      });
    }

    if (url.pathname === "/api/v1/ws/ticket" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return json({ error: "SESSION_REQUIRED" }, 401);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      const response = await env.MARKET_ROOM.get(id).fetch("https://market-room.internal/license/ws-ticket", {
        method: "POST", headers: { authorization: `Bearer ${token}` }
      });
      const data = await response.json() as Record<string, unknown>;
      if (!response.ok) return json(data, response.status);
      const wsUrl = new URL("/api/stream", url.origin);
      wsUrl.protocol = "wss:";
      return json({ ...data, wsUrl: wsUrl.toString() });
    }

    const notYetPorted = new Set([
      "/api/v1/account/data",
      "/api/v1/public/affiliate-link",
      "/api/v1/referral-program",
      "/api/v1/releases/current",
      "/api/v1/trial/activate",
    ]);
    if (notYetPorted.has(url.pathname) || url.pathname.startsWith("/api/v1/remote/")) {
      return json({ error: "FEATURE_NOT_PORTED", code: "FEATURE_NOT_PORTED", path: url.pathname }, 501);
    }

    if (url.pathname === "/api/stream" && request.method === "GET") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "WebSocket upgrade required" }, 426);
      }
      const symbol = url.searchParams.get("symbol") ?? "";
      if (symbol && !SYMBOL_PATTERN.test(symbol)) return json({ error: "Invalid symbol" }, 400);
      const ticket = url.searchParams.get("ticket") ?? "";
      if (!ticket) return json({ error: "WebSocket ticket required" }, 401);
      const id = env.MARKET_ROOM.idFromName("global-market-room");
      return env.MARKET_ROOM.get(id).fetch(
        `https://market-room.internal/stream?symbol=${encodeURIComponent(symbol)}&ticket=${encodeURIComponent(ticket)}`,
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
