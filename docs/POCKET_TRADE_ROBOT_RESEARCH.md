# Pocket Trade Robot — architecture findings

This note records findings from a static inspection of the supplied Android APK and its bundled extension assets. The APK was decoded and inspected; it was not installed or executed. No credentials, session tokens, cookies, or private API calls were used.

## Confirmed client-side design

1. The Android app hosts the Pocket Option terminal and a separate Robot dashboard/runtime.
2. The bundled page bridge activates only on supported Pocket Option terminal hosts and wraps the page WebSocket constructor/send path to observe trading and market events.
3. The bridge identifies the trading socket using platform events such as authentication success, asset updates, live stream updates, and history responses.
4. It maintains market state by asset and candle period. It also has a dedicated internal history scanner, distinct from the execution socket.
5. The scanner rotates across assets and requests history serially. The code explicitly limits history requests in flight to one because some broker history responses do not echo the asset identifier; this avoids assigning a response to the wrong symbol.
6. The bridge creates market snapshots containing recent ticks, candles, history and timestamps.
7. The Robot runtime sends market snapshots to its own signal WebSocket and waits for acknowledgements. The server sends subscription/analysis metadata back.
8. The client also requests historical candles through the authenticated Robot API and stores a local IndexedDB history cache.

## What this does not prove

- The APK does not contain the Robot backend implementation.
- The API client is bound to an authenticated Robot session that is tied to a Pocket Option UID. The signal WebSocket ticket is requested using that Robot session.
- The APK shows clients reading market-cache health/status/candles, but does not show the server-side collector that populates that cache.
- Therefore, the APK alone cannot prove that Robot has an independent 24/7 OTC collector, nor how its backend obtains or redistributes OTC prices.
- A client market scanner is not an independent public data source: in the inspected design it relies on a live authorized Pocket Option terminal connection.

## SENSEI implementation decision — authorized market-module port

The user confirmed that the Pocket TRADE ROBOT authors granted permission to adapt the supplied source. SENSEI now ports the market-capture and serial history-scanner mechanism from the supplied `page-bridge.js` into the Android Collector.

Ported behavior:
- intercept the terminal WebSocket in the WebView's page context;
- observe the outgoing Pocket Option `auth` payload in local memory only;
- open a dedicated history WebSocket using that same terminal connection context;
- complete the Engine.IO / Socket.IO handshake and mark the helper socket with `isFastHistory: true`;
- map broker asset IDs to symbols from `updateAssets`;
- request history sequentially with `changeSymbol`, one pending asset at a time, following the Robot scanner's 4.2-second stale-request guard;
- parse `updateStream`, `updateHistoryNewFast`, `updateHistoryNew`, including Socket.IO binary attachments;
- pass only normalized symbol, timestamp, price, and volume into the SENSEI ingestion queue.

Security boundary:
- the auth payload is retained only inside the Android WebView to authenticate the helper socket directly with Pocket Option;
- it is not passed to Kotlin, written to disk, included in diagnostics, or sent to the SENSEI Worker;
- no Robot licensing, remote-control, trade-execution, or proprietary API-client code is included in this port;
- SENSEI Worker continues to receive normalized market ticks only.

The Worker remains the shared fan-out and candle-aggregation layer. The new port is not considered verified LIVE until a fresh OTC tick reaches the Worker and passes the health/freshness checks on a real device.

## Next technical gate

Before enabling live OTC, a proposed upstream must demonstrate all of the following with a controlled test:

- actual EURUSD_otc (and other requested OTC symbols), not a forex-market proxy;
- timestamps and update cadence consistent with live ticks;
- stable operation across reconnects and multiple symbols;
- permission to collect, retain, and redistribute the data to SENSEI users;
- no requirement for each SENSEI user to submit personal broker credentials.

If any item fails, the provider is not accepted for production.
