# SENSEI MARKET

Mobile-first market-analysis web app and real-time candle service.

## Current status

The app, chart, candle aggregation, strategy engine, history API and live WebSocket delivery are implemented. The live feed is **not active until a verified upstream provider sends fresh normalized ticks**. The UI must remain disconnected rather than display fabricated or delayed prices as live.

## Run locally

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

## Architecture

- `src/`: mobile-first React application and chart.
- `worker/`: Cloudflare Worker API and Durable Object market room.
- `src/core/market/`: tick validation, UTC candle aggregation, indicators and market types.
- `src/core/strategies/`: independently testable strategy engine and historical simulation.

## Live data contract

The Worker accepts normalized ticks at `POST /api/internal/ticks` with a server-side Bearer token. The request body is one tick or an array of up to 250 ticks:

```json
{
  "symbol": "EURUSD_otc",
  "timestamp": 1797833100000,
  "price": 1.05446,
  "volume": 0,
  "source": "verified-provider"
}
```

Ticks must have a valid Pocket Option symbol, positive finite price, millisecond timestamp no more than 60 seconds old, and a non-empty source label. The token must remain in the upstream server environment and must never be embedded in the browser.

The public app reads:
- `GET /api/health`
- `GET /api/market/:symbol`
- `GET /api/market/:symbol/candles?timeframe=1m&limit=500`
- `GET /api/stream?symbol=EURUSD_otc` (WebSocket)

The Worker aggregates accepted ticks into 5s, 15s, 1m, 3m, 5m and 15m candles and broadcasts them to connected clients.

## Non-negotiable data integrity

- No generated, synthetic, replayed or delayed prices may be labelled LIVE.
- No Pocket Option passwords, browser sessions, cookies or auth frames are collected or stored by SENSEI.
- No browser bridge, extension injection or manual session transfer is part of the production architecture.
- A disconnected feed must be shown as disconnected.
- Store source and timestamps; reject stale and out-of-order ticks.
- Chart timeframe and trade expiry are independent settings.
- Do not publish win-rate or accuracy claims without reproducible out-of-sample testing.

## Feed provider gate

The ingestion endpoint is a transport boundary, not a market-data source. A production upstream provider still has to be identified and verified for freshness, stability, redistribution and commercial-use permission. Until then, real-time OTC quotes are unavailable; the application must not pretend otherwise.

## Pocket TRADE ROBOT compatibility port (in progress)

The `pocket-trade-robot-port` branch adds the first server-side compatibility layer:

- `POST /api/v1/device/bootstrap` creates a SENSEI-owned device session.
- `POST /api/v1/device/heartbeat` validates that session and returns its server-owned entitlement.
- Premium is never accepted from a client-supplied `premium` or `plan` field. It is granted only when the Pocket UID or installation ID appears in a server-side allowlist.
- The initial entitlement intentionally keeps `autoTrading`, `realTrading`, and `remoteControl` disabled. Trade permits, ticket consumption, signal-ticket delivery, custom strategies, remote control and Strategy Tester are not yet ported; the compatibility layer must not pretend those systems are operational.

### Server-side Premium allowlist

Configure these Cloudflare Worker environment variables (comma-separated values):

- `SENSEI_PREMIUM_POCKET_UIDS`
- `SENSEI_PREMIUM_INSTALLATION_IDS`

Do not put these values in browser code. Do not enable public self-service Premium claims. For a private personal deployment, add only the intended Pocket UID or installation ID to the Worker secret/configuration and redeploy.

### Porting sequence

1. Preserve the original MV3 extension files and add a SENSEI server profile.
2. Point the original API client at the SENSEI Worker; remove all fallback requests to the vendor's API/remote hosts.
3. Complete and test account/session, entitlement, strategies, strategy tester, notifications and signal streaming contracts.
4. Implement trade permits and ticket consumption only after a separate server-side risk/authorization design and Demo validation.
5. Package and test the original extension in a real MV3-capable browser. A WebView wrapper is not a substitute for an MV3 service worker.

