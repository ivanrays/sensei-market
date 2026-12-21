# SENSEI MARKET API

The Cloudflare Worker exposes a small, provider-neutral market API.

## Public endpoints

- `GET /api/health` — service status. It explicitly reports `marketFeed: not_connected` until a verified upstream adapter is deployed.
- `GET /api/market/:symbol` — latest normalized tick snapshot. A quote is considered connected only when its timestamp is no more than 15 seconds old.
- `GET /api/market/:symbol/candles?timeframe=1m&limit=500` — persisted OHLC history, newest bars first by default.
- `GET /api/market/:symbol/candles?timeframe=1m&limit=500&before=<unix-ms>` — older bars before a given timestamp.
- `GET /api/stream?symbol=EURUSD_otc` — Worker WebSocket stream for normalized ticks. The mobile app connects directly to this endpoint.

## Private ingest endpoint

`POST /api/internal/ticks` accepts one normalized tick or an array of up to 250 ticks.

Required fields:
- `symbol`: uppercase six-letter pair, optionally suffixed with `_otc`
- `timestamp`: Unix epoch milliseconds
- `price`: positive finite number
- `source`: short source identifier
- `volume`: optional non-negative number

Authenticate with `Authorization: Bearer <FEED_INGEST_TOKEN>`. Set this token as a Cloudflare Worker secret, never in the browser bundle, Git history, or public repository. Do not set it as a `VITE_*` variable.

## Data persistence and freshness

The Durable Object stores the latest tick and OHLC candles for 5s, 15s, 1m, 3m, 5m and 15m. The public health endpoint checks persisted latest ticks and reports connected symbols only when the latest tick is fresh. Ingest rejects timestamps more than five seconds in the future or more than one minute old.

## Current limitation

The ingestion API is only a provider-neutral transport boundary; it does not itself obtain Pocket Option prices. No broker credentials, cookies, browser sessions or auth frames are collected or stored. A separate upstream provider must be identified and verified before live OTC quotes can be enabled. Until fresh real ticks arrive, the API reports the feed as disconnected. No demo, synthetic or delayed prices may be shown as live data.
