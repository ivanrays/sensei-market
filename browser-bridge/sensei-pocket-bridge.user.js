// ==UserScript==
// @name         SENSEI MARKET — Pocket Option bridge
// @namespace    https://sensei-market.app/
// @version      0.1.0
// @description  Forwards allowlisted market events only; never forwards login/auth frames.
// @match        https://pocketoption.com/*
// @match        https://*.pocketoption.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      sensei-market-feed.onrender.com
// ==/UserScript==

(() => {
  "use strict";
  const ENDPOINT = "https://sensei-market-feed.onrender.com/bridge/ticks";
  const ALLOWED = new Set(["updateStream", "updateHistory", "updateHistoryNewFast", "message"]);
  let token = GM_getValue("sensei_bridge_token", "");
  if (!token) {
    token = window.prompt("Вставьте Bridge Token SENSEI (он хранится только в Tampermonkey):") || "";
    if (token) GM_setValue("sensei_bridge_token", token.trim());
  }
  if (!token) return;

  let queue = [];
  let sending = false;
  let lastWarn = 0;

  function queuePacket(raw) {
    if (typeof raw !== "string" || !raw.startsWith("42")) return;
    let packet;
    try { packet = JSON.parse(raw.slice(2)); } catch { return; }
    if (!Array.isArray(packet) || !ALLOWED.has(packet[0])) return;
    const args = packet.slice(1);
    const payload = args.length > 1 ? args : args[0];
    if (payload === undefined) return;
    queue.push({ event: packet[0], payload });
    if (queue.length > 500) queue = queue.slice(-500);
  }

  function flush() {
    if (sending || queue.length === 0) return;
    const batch = queue.splice(0, 100);
    sending = true;
    GM_xmlhttpRequest({
      method: "POST",
      url: ENDPOINT,
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      data: JSON.stringify(batch),
      timeout: 8000,
      onload: (response) => {
        sending = false;
        if (response.status < 200 || response.status >= 300) {
          queue = batch.concat(queue).slice(-500);
          if (Date.now() - lastWarn > 15000) {
            lastWarn = Date.now();
            console.warn("[SENSEI bridge] Server rejected batch:", response.status);
          }
        }
      },
      onerror: () => { sending = false; queue = batch.concat(queue).slice(-500); },
      ontimeout: () => { sending = false; queue = batch.concat(queue).slice(-500); }
    });
  }

  // Capture both common WebSocket message-handler styles:
  // addEventListener("message", ...) and socket.onmessage = ...
  const originalAdd = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function(type, listener, options) {
    if (type !== "message" || typeof listener !== "function") {
      return originalAdd.call(this, type, listener, options);
    }
    const wrapped = function(event) {
      try { queuePacket(event.data); } catch {}
      return listener.call(this, event);
    };
    return originalAdd.call(this, type, wrapped, options);
  };

  const onmessageDescriptor = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage");
  if (onmessageDescriptor && onmessageDescriptor.configurable && onmessageDescriptor.get && onmessageDescriptor.set) {
    Object.defineProperty(WebSocket.prototype, "onmessage", {
      configurable: true,
      enumerable: onmessageDescriptor.enumerable,
      get() { return onmessageDescriptor.get.call(this); },
      set(listener) {
        if (typeof listener !== "function") return onmessageDescriptor.set.call(this, listener);
        const wrapped = function(event) {
          try { queuePacket(event.data); } catch {}
          return listener.call(this, event);
        };
        return onmessageDescriptor.set.call(this, wrapped);
      }
    });
  }

  function heartbeat() {
    GM_xmlhttpRequest({
      method: "POST",
      url: "https://sensei-market-feed.onrender.com/bridge/heartbeat",
      headers: { "Authorization": "Bearer " + token },
      timeout: 8000,
      onerror: () => console.warn("[SENSEI bridge] Heartbeat failed."),
      ontimeout: () => console.warn("[SENSEI bridge] Heartbeat timed out.")
    });
  }

  heartbeat();
  window.setInterval(flush, 500);
  window.setInterval(heartbeat, 20_000);
  console.info("[SENSEI bridge] Installed. Heartbeat and WebSocket message capture enabled.");
})();
