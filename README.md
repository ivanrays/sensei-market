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
