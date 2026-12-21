# SENSEI Collector (Android)

This is the first Android collector implementation. It opens the official Pocket Option web terminal in an Android WebView and passively observes an allowlist of market events. It does not automate trades, replay authentication, read cookies, or upload login/session/balance data.

## Current scope

- User signs in manually inside the Pocket Option page.
- A document-start WebSocket observer forwards only market event names: `updateAssets`, `updateStream`, `updateHistoryNewFast`, and `updateHistoryNew`.
- Parsed fresh ticks are sent to the existing SENSEI Worker ingestion endpoint.
- The dedicated `COLLECTOR_INGEST_TOKEN` Worker secret is entered at runtime and held only in Activity memory; it is not embedded in the APK or committed. It is separate from the server-side `FEED_INGEST_TOKEN`.
- A foreground notification and partial wake lock keep the user-started collector process active while the Activity remains open.

## Important limitations of v0.1

- Pocket Option's WebSocket protocol is undocumented and can change. The parser intentionally ignores unknown formats rather than guessing.
- The first version focuses on normalized tick ingestion. Historical OHLC candle ingestion, robust symbol rotation, reconnect recovery and a long-duration soak test remain follow-up work.
- Android may still suspend or kill WebView/network activity under vendor battery restrictions. Keep the collector visible and disable battery optimization for it during testing.
- Do not call the feed LIVE until the Worker health endpoint confirms fresh ticks from the collector.

## Build

GitHub Actions builds a debug APK. The app requires Android 8.0+.
