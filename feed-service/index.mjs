import { createServer } from "node:http";
import { URL } from "node:url";
import { io } from "socket.io-client";
import { WebSocketServer, WebSocket } from "ws";
import { inferClockOffsetMs, normalizeRows } from "./normalize.mjs";

const PORT = Number(process.env.PORT || 8788);
const SYMBOLS = (process.env.POCKET_OPTION_SYMBOLS || "EURUSD_otc")
  .split(",").map((value) => value.trim()).filter(Boolean);
const SYMBOL_RE = /^[A-Z]{6}_otc$/;
let authFrame = process.env.POCKET_OPTION_AUTH_FRAME || "";
let upstreamUrl = process.env.POCKET_OPTION_WS_URL || "";
let ownerSessionUpdatedAt = null;
const INGEST_URL = process.env.MARKET_INGEST_URL || "";
const INGEST_TOKEN = process.env.FEED_INGEST_TOKEN || "";
const BRIDGE_INGEST_TOKEN = process.env.BRIDGE_INGEST_TOKEN || "";
const CLOCK_OFFSET_SETTING = process.env.POCKET_OPTION_CLOCK_OFFSET_MS || "auto";
let clockOffsetMs = CLOCK_OFFSET_SETTING.toLowerCase() === "auto" ? null : Number(CLOCK_OFFSET_SETTING);
if (clockOffsetMs !== null && !Number.isFinite(clockOffsetMs)) throw new Error("POCKET_OPTION_CLOCK_OFFSET_MS must be a number or auto.");
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";

if (SYMBOLS.length > 2 || SYMBOLS.some((symbol) => !SYMBOL_RE.test(symbol))) {
  throw new Error("POCKET_OPTION_SYMBOLS must contain one or two symbols like EURUSD_otc.");
}

function parseAuthFrame(frame) {
  const match = frame.trim().match(/^42\["auth",([\s\S]+)\]$/);
  if (!match) throw new Error('POCKET_OPTION_AUTH_FRAME must have the form 42["auth",{...}]');
  const payload = JSON.parse(match[1]);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Pocket Option auth payload must be a JSON object.");
  }
  return payload;
}


const state = {
  configured: Boolean(authFrame && upstreamUrl),
  ownerSessionStored: false,
  connected: false,
  authenticated: false,
  lastTickAt: null,
  lastError: null,
  clockOffsetMs,
  symbols: SYMBOLS,
};
const latest = new Map();
const clients = new Set();
const ingestQueue = [];
const bridgeDiagnostics = {
  lastHeartbeatAt: null,
  lastPacketAt: null,
  heartbeatCount: 0,
  packetsReceived: 0,
  acceptedTicks: 0,
  emptyPayloadEvents: 0,
  events: {},
};
let upstream = null;
let authTimer = null;
let ingestInFlight = false;

function sendJson(response, status, value) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}
async function readJsonBody(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const bridgeRate = new Map();
const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  if (request.method === "POST" && url.pathname === "/bridge/session") {
    if (!BRIDGE_INGEST_TOKEN || request.headers.authorization !== `Bearer ${BRIDGE_INGEST_TOKEN}`) {
      sendJson(response, 401, { error: "Unauthorized bridge." }); return;
    }
    try {
      const body = await readJsonBody(request, 12 * 1024);
      if (!body || typeof body.authFrame !== "string" || typeof body.wsUrl !== "string") {
        sendJson(response, 400, { error: "Expected authFrame and wsUrl." }); return;
      }
      parseAuthFrame(body.authFrame);
      const socketUrl = new URL(body.wsUrl);
      if (socketUrl.protocol !== "wss:" || !socketUrl.hostname.endsWith(".po.market") || socketUrl.pathname !== "/socket.io/") {
        sendJson(response, 400, { error: "Not an allowed Pocket Option WebSocket endpoint." }); return;
      }
      if (!INGEST_URL || !INGEST_TOKEN) {
        sendJson(response, 503, { error: "Encrypted session storage is not configured." }); return;
      }
      const storeUrl = new URL(INGEST_URL);
      storeUrl.pathname = "/api/internal/pocket-session";
      storeUrl.search = "";
      const stored = await fetch(storeUrl, {
        method: "POST",
        headers: { authorization: `Bearer ${INGEST_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ authFrame: body.authFrame, wsUrl: socketUrl.toString() }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!stored.ok) {
        sendJson(response, 502, { error: `Encrypted session storage returned HTTP ${stored.status}.` }); return;
      }
      authFrame = body.authFrame;
      upstreamUrl = socketUrl.toString();
      ownerSessionUpdatedAt = new Date().toISOString();
      state.ownerSessionStored = true;
      state.configured = true;
      if (upstream) { upstream.disconnect(); upstream = null; }
      startUpstream();
      sendJson(response, 200, { ok: true, stored: true, encryptedAtRest: true });
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid owner session." });
    }
    return;
  }
  if (request.method === "POST" && (url.pathname === "/bridge/heartbeat" || url.pathname === "/bridge/ticks")) {
    if (!BRIDGE_INGEST_TOKEN || request.headers.authorization !== `Bearer ${BRIDGE_INGEST_TOKEN}`) {
      sendJson(response, 401, { error: "Unauthorized bridge." }); return;
    }
    if (url.pathname === "/bridge/heartbeat") {
      bridgeDiagnostics.lastHeartbeatAt = new Date().toISOString();
      bridgeDiagnostics.heartbeatCount += 1;
      sendJson(response, 200, { ok: true, bridge: "alive" });
      return;
    }
    const now = Date.now();
    const clientKey = request.headers["x-forwarded-for"]?.split(",")[0]?.trim() || "unknown";
    const previous = bridgeRate.get(clientKey) || { at: now, count: 0 };
    if (now - previous.at > 60_000) { previous.at = now; previous.count = 0; }
    previous.count += 1; bridgeRate.set(clientKey, previous);
    if (previous.count > 180) { sendJson(response, 429, { error: "Bridge rate limit exceeded." }); return; }
    try {
      const body = await readJsonBody(request);
      if (!Array.isArray(body) || body.length < 1 || body.length > 100) {
        sendJson(response, 400, { error: "Expected 1–100 market events." }); return;
      }
      let accepted = 0;
      bridgeDiagnostics.lastPacketAt = new Date().toISOString();
      bridgeDiagnostics.packetsReceived += body.length;
      for (const item of body) {
        if (!item || !["updateStream", "updateHistory", "updateHistoryNewFast", "message"].includes(item.event)) continue;
        bridgeDiagnostics.events[item.event] = (bridgeDiagnostics.events[item.event] || 0) + 1;
        if (clockOffsetMs === null) {
          const inferredOffset = inferClockOffsetMs(item.payload, { symbols: SYMBOLS });
          if (inferredOffset !== null) {
            clockOffsetMs = inferredOffset;
            state.clockOffsetMs = inferredOffset;
          }
        }
        const ticks = normalizeRows(item.payload, { symbols: SYMBOLS, clockOffsetMs: clockOffsetMs ?? 0 });
        if (ticks.length === 0) bridgeDiagnostics.emptyPayloadEvents += 1;
        for (const tick of ticks) { publishTick({ ...tick, source: "pocket-option-browser-bridge" }); accepted += 1; }
      }
      bridgeDiagnostics.acceptedTicks += accepted;
      sendJson(response, 200, { ok: true, accepted });
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid bridge payload." });
    }
    return;
  }
  if (url.pathname === "/health" || url.pathname === "/ready") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({
      service: "SENSEI MARKET feed",
      configured: state.configured,
      connected: state.connected,
      authenticated: state.authenticated,
      lastTickAt: state.lastTickAt,
      symbols: state.symbols,
      lastError: state.lastError,
      historyIngestConfigured: Boolean(INGEST_URL && INGEST_TOKEN),
      ownerSessionStoreConfigured: Boolean(INGEST_URL && INGEST_TOKEN),
      browserBridgeConfigured: Boolean(BRIDGE_INGEST_TOKEN),
      browserBridge: {
        ...bridgeDiagnostics,
        configured: Boolean(BRIDGE_INGEST_TOKEN),
      },
      ownerSessionStored: state.ownerSessionStored,
      ownerSessionUpdatedAt,
    }));
    return;
  }
  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "Not found" }));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  const symbol = url.searchParams.get("symbol") || "";
  if (url.pathname !== "/stream" || !SYMBOL_RE.test(symbol) || !SYMBOLS.includes(symbol)) {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (client) => wss.emit("connection", client, request, symbol));
});

wss.on("connection", (client, _request, symbol) => {
  const record = { socket: client, symbol };
  clients.add(record);
  const candidate = latest.get(symbol) || null;
  const tick = candidate && Date.now() - candidate.timestamp <= 15_000 ? candidate : null;
  client.send(JSON.stringify({ type: "status", connected: Boolean(tick), symbol, tick }));
  client.on("message", (raw) => {
    try {
      const message = JSON.parse(String(raw));
      if (message?.type === "ping" && client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: "pong", at: Date.now() }));
      }
    } catch { /* Ignore malformed client keepalive messages. */ }
  });
  client.on("close", () => clients.delete(record));
  client.on("error", () => clients.delete(record));
});

function publishTick(tick) {
  latest.set(tick.symbol, tick);
  state.lastTickAt = tick.timestamp;
  const message = JSON.stringify({ type: "tick", tick });
  for (const client of clients) {
    if (client.symbol !== tick.symbol || client.socket.readyState !== WebSocket.OPEN) continue;
    client.socket.send(message);
  }
  if (INGEST_URL && INGEST_TOKEN) {
    if (ingestQueue.length < 5_000) ingestQueue.push(tick);
    else state.lastError = "History ingest queue is full; oldest ticks are being skipped.";
  }
}

async function flushIngest() {
  if (ingestInFlight || !ingestQueue.length || !INGEST_URL || !INGEST_TOKEN) return;
  ingestInFlight = true;
  const batch = ingestQueue.splice(0, 250);
  try {
    const response = await fetch(INGEST_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${INGEST_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      state.lastError = `Market history ingest returned HTTP ${response.status}`;
      requeueBatch(batch);
    }
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : "Market history ingest failed";
    requeueBatch(batch);
  } finally {
    ingestInFlight = false;
  }
}

function requeueBatch(batch) {
  // Preserve order while keeping the retry buffer strictly bounded.
  for (let index = batch.length - 1; index >= 0 && ingestQueue.length < 5_000; index -= 1) {
    ingestQueue.unshift(batch[index]);
  }
}

function markAuthenticated() {
  state.authenticated = true;
  state.lastError = null;
  if (authTimer) clearTimeout(authTimer);
  authTimer = null;
  for (const symbol of SYMBOLS) {
    // changeSymbol selects the chart/history period; subscribeSymbol requests live asset updates.
    upstream?.emit("changeSymbol", { asset: symbol, period: 1 });
    upstream?.emit("subscribeSymbol", symbol);
  }
}

function startUpstream() {
  if (!state.configured || upstream) return;
  let auth;
  try {
    auth = parseAuthFrame(authFrame);
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : "Invalid Pocket Option auth configuration";
    return;
  }

  const upstreamAddress = new URL(upstreamUrl);
  if (
    upstreamAddress.protocol !== "wss:"
    || !upstreamAddress.hostname.endsWith(".po.market")
    || upstreamAddress.pathname !== "/socket.io/"
  ) {
    state.lastError = "POCKET_OPTION_WS_URL must be a Pocket Option WSS /socket.io/ endpoint.";
    return;
  }
  upstream = io(upstreamAddress.origin, {
    path: upstreamAddress.pathname || "/socket.io/",
    transports: ["websocket"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2_000,
    reconnectionDelayMax: 20_000,
    timeout: 15_000,
    extraHeaders: {
      Origin: "https://pocketoption.com",
      "User-Agent": USER_AGENT,
      "Cache-Control": "no-cache",
    },
  });

  upstream.on("connect", () => {
    state.connected = true;
    state.authenticated = false;
    state.lastError = null;
    if (authTimer) clearTimeout(authTimer);
    authTimer = setTimeout(() => {
      if (!state.authenticated) {
        state.lastError = "Pocket Option connection opened, but authentication was not confirmed.";
      }
    }, 20_000);
    upstream.emit("auth", auth);
  });

  // Pocket Option deployments have used more than one auth-success event name.
  upstream.on("successauth", markAuthenticated);
  upstream.on("auth/success", markAuthenticated);
  upstream.on("user_ready", markAuthenticated);

  upstream.on("connect_error", (error) => {
    state.connected = false;
    state.authenticated = false;
    if (authTimer) clearTimeout(authTimer);
    authTimer = null;
    state.lastError = error?.message || "Pocket Option connection failed";
  });

  upstream.on("auth/error", () => {
    state.authenticated = false;
    state.lastError = "Pocket Option returned an authentication error.";
  });

  upstream.on("disconnect", (reason) => {
    state.connected = false;
    state.authenticated = false;
    if (authTimer) clearTimeout(authTimer);
    authTimer = null;
    state.lastError = `Pocket Option disconnected: ${reason}`;
  });

  upstream.on("NotAuthorized", () => {
    state.connected = false;
    state.authenticated = false;
    state.lastError = "Pocket Option rejected the session. Refresh the session securely.";
    upstream.disconnect();
  });

  upstream.onAny((event, ...args) => {
    if (!["updateStream", "updateHistory", "updateHistoryNewFast", "message"].includes(event)) return;
    const payload = args.length > 1 ? args : args[0];
    if (clockOffsetMs === null) {
      const inferredOffset = inferClockOffsetMs(payload, { symbols: SYMBOLS });
      if (inferredOffset !== null) {
        clockOffsetMs = inferredOffset;
        state.clockOffsetMs = inferredOffset;
      }
    }
    const ticks = normalizeRows(payload, { symbols: SYMBOLS, clockOffsetMs: clockOffsetMs ?? 0 });
    for (const tick of ticks) publishTick(tick);
  });
}

async function loadStoredOwnerSession() {
  if (authFrame && upstreamUrl) {
    state.configured = true;
    state.ownerSessionStored = true;
    startUpstream();
    return;
  }
  if (!INGEST_URL || !INGEST_TOKEN) {
    state.lastError = "Waiting for the owner to connect Pocket Option once.";
    return;
  }
  try {
    const storeUrl = new URL(INGEST_URL);
    storeUrl.pathname = "/api/internal/pocket-session";
    storeUrl.search = "";
    const response = await fetch(storeUrl, {
      headers: { authorization: `Bearer ${INGEST_TOKEN}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404) {
      state.lastError = "Waiting for the owner to log in to Pocket Option and connect SENSEI.";
      return;
    }
    if (!response.ok) throw new Error(`Stored session lookup returned HTTP ${response.status}.`);
    const saved = await response.json();
    if (typeof saved.authFrame !== "string" || typeof saved.wsUrl !== "string") {
      throw new Error("Stored owner session has an invalid format.");
    }
    parseAuthFrame(saved.authFrame);
    const socketUrl = new URL(saved.wsUrl);
    if (socketUrl.protocol !== "wss:" || !socketUrl.hostname.endsWith(".po.market") || socketUrl.pathname !== "/socket.io/") {
      throw new Error("Stored WebSocket URL is not an allowed Pocket Option endpoint.");
    }
    authFrame = saved.authFrame;
    upstreamUrl = socketUrl.toString();
    ownerSessionUpdatedAt = saved.updatedAt ? new Date(saved.updatedAt).toISOString() : null;
    state.ownerSessionStored = true;
    state.configured = true;
    startUpstream();
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : "Could not load stored owner session.";
  }
}

void loadStoredOwnerSession();

setInterval(() => { void flushIngest(); }, 250);
setInterval(() => {
  for (const client of clients) {
    if (client.socket.readyState !== WebSocket.OPEN) clients.delete(client);
  }
}, 30_000);

server.listen(PORT, "0.0.0.0", () => {
  process.stdout.write(`SENSEI MARKET feed listening on ${PORT}\n`);
});

process.on("SIGTERM", () => {
  if (authTimer) clearTimeout(authTimer);
  upstream?.disconnect();
  for (const client of clients) client.socket.close(1001, "Service shutting down");
  server.close(() => process.exit(0));
});
