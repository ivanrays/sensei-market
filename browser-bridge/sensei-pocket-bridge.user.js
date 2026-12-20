// ==UserScript==
// @name         SENSEI MARKET — Pocket Option quote bridge
// @namespace    https://sensei-market.app/
// @version      0.3.2
// @updateURL    https://raw.githubusercontent.com/ivanrays/sensei-market/main/browser-bridge/sensei-pocket-bridge.user.js
// @downloadURL  https://raw.githubusercontent.com/ivanrays/sensei-market/main/browser-bridge/sensei-pocket-bridge.user.js
// @description  Relays read-only market quote events from the owner's active Pocket Option tab to SENSEI.
// @match        https://pocketoption.com/*
// @match        https://*.pocketoption.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      sensei-market-feed.onrender.com
// ==/UserScript==

(() => {
  "use strict";

  const ENDPOINT = "https://sensei-market-feed.onrender.com/bridge/ticks";
  const TOKEN = GM_getValue("sensei_bridge_token", "");
  if (!TOKEN) {
    console.error("[SENSEI bridge] Missing bridge token in userscript storage.");
    return;
  }

  const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const NativeWebSocket = page.WebSocket;
  if (!NativeWebSocket?.prototype) return;
  const queue = [];
  let flushTimer = null;
  let lastHeartbeat = 0;
  let sent = 0;
  let rejected = 0;

  function isPocketSocket(socket) {
    try {
      const url = new URL(socket.url);
      return url.protocol === "wss:"
        && url.hostname.endsWith(".po.market")
        && url.pathname === "/socket.io/";
    } catch { return false; }
  }

  function parseMarketFrame(raw) {
    if (typeof raw !== "string" || !raw.startsWith("42")) return null;
    let packet;
    try { packet = JSON.parse(raw.slice(2)); } catch { return null; }
    if (!Array.isArray(packet) || typeof packet[0] !== "string") return null;
    const event = packet[0];
    if (!["updateStream", "updateHistory", "updateHistoryNewFast", "message"].includes(event)) return null;
    return { event, payload: packet.length > 2 ? packet.slice(1) : packet[1] };
  }

  function flush() {
    flushTimer = null;
    if (!queue.length) return;
    const batch = queue.splice(0, 100);
    GM_xmlhttpRequest({
      method: "POST",
      url: ENDPOINT,
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + TOKEN
      },
      data: JSON.stringify(batch),
      timeout: 10000,
      onload: response => {
        if (response.status >= 200 && response.status < 300) {
          try { sent += JSON.parse(response.responseText).accepted || 0; } catch {}
        } else {
          rejected++;
          console.warn("[SENSEI bridge] Quote batch rejected:", response.status);
        }
      },
      onerror: () => { rejected++; },
      ontimeout: () => { rejected++; }
    });
    if (queue.length) flushTimer = setTimeout(flush, 1000);
  }

  function handleMessage(socket, raw) {
    if (!isPocketSocket(socket)) return;
    const item = parseMarketFrame(raw);
    if (!item) return;
    if (queue.length < 1000) queue.push(item);
    if (!flushTimer) flushTimer = setTimeout(flush, 1000);
  }

  const originalAddEventListener = NativeWebSocket.prototype.addEventListener;
  NativeWebSocket.prototype.addEventListener = function(type, listener, options) {
    if (type !== "message" || !isPocketSocket(this) || !listener) {
      return originalAddEventListener.call(this, type, listener, options);
    }
    const wrapped = function(event) {
      try { handleMessage(this, event.data); } catch (error) {
        console.warn("[SENSEI bridge] Could not inspect quote event.", error);
      }
      return typeof listener === "function"
        ? listener.call(this, event)
        : listener.handleEvent(event);
    };
    return originalAddEventListener.call(this, type, wrapped, options);
  };

  const onmessageDescriptor = Object.getOwnPropertyDescriptor(NativeWebSocket.prototype, "onmessage");
  if (onmessageDescriptor?.set && onmessageDescriptor?.get && onmessageDescriptor.configurable) {
    Object.defineProperty(NativeWebSocket.prototype, "onmessage", {
      configurable: true,
      enumerable: onmessageDescriptor.enumerable,
      get() { return onmessageDescriptor.get.call(this); },
      set(listener) {
        if (typeof listener !== "function" || !isPocketSocket(this)) {
          return onmessageDescriptor.set.call(this, listener);
        }
        const socket = this;
        return onmessageDescriptor.set.call(this, function(event) {
          try { handleMessage(socket, event.data); } catch {}
          return listener.call(this, event);
        });
      }
    });
  }

  function sendHeartbeat() {
    const now = Date.now();
    if (now - lastHeartbeat < 25000) return;
    lastHeartbeat = now;
    GM_xmlhttpRequest({
      method: "POST",
      url: "https://sensei-market-feed.onrender.com/bridge/heartbeat",
      headers: {
        "Authorization": "Bearer " + TOKEN,
        "Content-Type": "application/json"
      },
      data: "{}",
      timeout: 10000,
      onload: response => {
        if (response.status >= 200 && response.status < 300) {
          console.info("[SENSEI bridge] Heartbeat accepted by server.");
        } else if (response.status === 401) {
          console.error("[SENSEI bridge] Server rejected bridge token (HTTP 401). Check BRIDGE_INGEST_TOKEN in Render against the token saved in Tampermonkey. Do not share either token.");
        } else {
          console.error("[SENSEI bridge] Heartbeat rejected. HTTP", response.status, response.responseText || "");
        }
      },
      onerror: error => console.error("[SENSEI bridge] Heartbeat network error.", error),
      ontimeout: () => console.error("[SENSEI bridge] Heartbeat timed out.")
    });
  }

  console.info("[SENSEI bridge] Read-only quote relay ready. It forwards market events only; authentication frames, cookies, passwords and trade actions are never sent.");
  sendHeartbeat();
  setInterval(sendHeartbeat, 25000);
})();
