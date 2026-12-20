// ==UserScript==
// @name         SENSEI MARKET — Owner connection
// @namespace    https://sensei-market.app/
// @version      0.2.0
// @description  One-time owner session pairing for the shared read-only SENSEI market feed.
// @match        https://pocketoption.com/*
// @match        https://*.pocketoption.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      sensei-market-feed.onrender.com
// ==/UserScript==

(() => {
  "use strict";

  const ENDPOINT = "https://sensei-market-feed.onrender.com/bridge/session";
  const TOKEN = GM_getValue("sensei_bridge_token", "");
  if (!TOKEN) {
    console.error("[SENSEI owner connection] Bridge token is missing. Set it in Tampermonkey storage first.");
    return;
  }

  const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const NativeWebSocket = page.WebSocket;
  if (!NativeWebSocket || !NativeWebSocket.prototype) {
    console.error("[SENSEI owner connection] Page WebSocket is unavailable.");
    return;
  }

  let consent = GM_getValue("sensei_share_owner_session", null);
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("SENSEI: reset session-sharing permission", () => {
      GM_setValue("sensei_share_owner_session", null);
      consent = null;
      alert("SENSEI permission reset. The next Pocket Option login will ask again.");
    });
  }

  function isPocketOptionSocket(value) {
    try {
      const url = new URL(value);
      return url.protocol === "wss:"
        && url.hostname.endsWith(".po.market")
        && url.pathname === "/socket.io/";
    } catch {
      return false;
    }
  }

  function sendOwnerSession(authFrame, wsUrl) {
    GM_xmlhttpRequest({
      method: "POST",
      url: ENDPOINT,
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + TOKEN
      },
      data: JSON.stringify({ authFrame, wsUrl }),
      timeout: 12000,
      onload: (response) => {
        if (response.status >= 200 && response.status < 300) {
          console.info("[SENSEI owner connection] Owner session securely stored. Server will connect independently.");
        } else {
          console.error("[SENSEI owner connection] Server rejected owner session. HTTP", response.status);
        }
      },
      onerror: () => console.error("[SENSEI owner connection] Could not reach SENSEI server."),
      ontimeout: () => console.error("[SENSEI owner connection] Session transfer timed out.")
    });
  }

  const originalSend = NativeWebSocket.prototype.send;
  NativeWebSocket.prototype.send = function(data) {
    try {
      if (typeof data === "string" && data.startsWith('42["auth",')) {
        const wsUrl = this.url;
        if (isPocketOptionSocket(wsUrl) && !this.__senseiOwnerSessionForwarded) {
          this.__senseiOwnerSessionForwarded = true;
          if (consent === null) {
            consent = page.confirm(
              "SENSEI MARKET owner setup\n\n" +
              "Allow this browser to send the Pocket Option session from your logged-in account to your own SENSEI server?\n\n" +
              "The server stores it encrypted and uses it only to read market quotes for all SENSEI visitors. " +
              "It does not place trades. This is an unofficial integration; the session is sensitive and may expire.\n\n" +
              "Continue?"
            );
            GM_setValue("sensei_share_owner_session", consent);
          }
          if (consent === true) sendOwnerSession(data, wsUrl);
        }
      }
    } catch (error) {
      console.warn("[SENSEI owner connection] Could not inspect the Pocket Option connection.", error);
    }
    return originalSend.call(this, data);
  };

  console.info("[SENSEI owner connection] Ready. Log in to Pocket Option in this browser to pair the owner session once.");
})();
