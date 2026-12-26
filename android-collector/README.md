# SENSEI Collector (Android)

This Android companion opens the official Pocket Option web terminal and passively observes a small allowlist of market-data events. It does not place trades, capture or replay broker authentication frames, open a second broker socket, read cookies, or upload login/session/balance data.

## Current scope

- The user signs in manually in the WebView.
- A document-start observer watches WebSocket messages on sockets created by the terminal page itself.
- Only `updateAssets`, `updateStream`, `updateHistoryNewFast`, and `updateHistoryNew` market events are forwarded to the native parser.
- The observer does not alter WebSocket sends and does not create additional broker connections.
- Parsed ticks are sent to the SENSEI Worker ingestion endpoint.
- `COLLECTOR_INGEST_TOKEN` is entered at runtime and held in Activity memory; it is not embedded in the APK or committed. It is separate from the server-side `FEED_INGEST_TOKEN`.
- A foreground notification and partial wake lock keep the user-started collector process active while the Activity remains open.

## Limitations

- Pocket Option's WebSocket protocol is undocumented and can change. Unknown formats are ignored.
- This passive build does not open a second authenticated history socket and does not rotate through all OTC symbols. It can collect only market events delivered to the terminal page's existing connections.
- Historical OHLC backfill, robust reconnect recovery and a long-duration soak test are not verified.
- Android may suspend WebView/network activity under vendor battery restrictions. Keep the collector visible during testing.
- Do not call the feed LIVE until the Worker health endpoint confirms fresh ticks from this collector.

## Build

GitHub Actions builds a debug APK. The app requires Android 8.0+.
