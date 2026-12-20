# SENSEI MARKET API

The Cloudflare Worker exposes a small, provider-neutral market API.

## Public endpoints

- `GET /api/health` — service status. It explicitly reports `marketFeed: not_connected` until a verified upstream adapter is deployed.
- `GET /api/market/:symbol` — latest normalized tick snapshot. A quote is considered connected only when its timestamp is no more than 15 seconds old.
- `GET /api/stream?symbol=EURUSD_otc` — WebSocket stream of normalized ticks.

## Private ingest endpoint

`POST /api/internal/ticks` accepts one normalized tick or an array of up to 250 ticks.

Required fields:
- `symbol`: uppercase six-letter pair, optionally suffixed with `_otc`
- `timestamp`: Unix epoch milliseconds
- `price`: positive finite number
- `source`: short source identifier
- `volume`: optional non-negative number

Authenticate with `Authorization: Bearer <FEED_INGEST_TOKEN>`. Set this token as a Cloudflare Worker secret, never in the browser bundle, Git history, or public repository. Do not set it as a `VITE_*` variable.

## Current limitation

This API does not connect to Pocket Option by itself. It is an ingestion and fan-out layer for a separately audited server-side adapter. Until that adapter is connected, the UI must continue to show that live OTC data is unavailable. No demo prices or synthetic signals should be shown as live data.
