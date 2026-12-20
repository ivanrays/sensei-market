# SENSEI MARKET feed service

The Cloudflare Worker cannot open an outbound WebSocket to Pocket Option. The live feed therefore runs as a separate Node.js WebSocket service. It connects read-only, normalizes price ticks, broadcasts them to the mobile website, and forwards them to the Worker for persistent candle storage.

## Why this adapter is separate

- The browser never receives the Pocket Option session or the Worker ingest token.
- The Worker remains responsible for validating ticks, persisting candles, and serving history.
- The Node service owns the upstream Socket.IO connection and the browser-facing WebSocket endpoint.
- The adapter only requests market data. It does not expose order placement, account balance, or trade execution.

## Render deployment

A `render.yaml` blueprint is included. Render's free web service is suitable for initial testing, not guaranteed always-on production. It can sleep after 15 minutes without inbound traffic and has a monthly 750-hour workspace allowance. While the app is open, the browser sends a small keepalive message periodically to keep the stream service active. When no one is using the site, the service may sleep and reconnect on demand.

## Required service environment variables

Set these in the Render dashboard, not in GitHub:

- `POCKET_OPTION_WS_URL`: the WebSocket endpoint matching the active Pocket Option region, for example `wss://api-fin.po.market/socket.io/?EIO=4&transport=websocket`.
- `POCKET_OPTION_AUTH_FRAME`: the raw auth frame from the user's own authorized session, stored only as a Render secret. Never commit it, paste it into chat, or expose it to browser code.
- `POCKET_OPTION_SYMBOLS`: one or two OTC symbols, such as `EURUSD_otc`. The current adapter deliberately caps this at two because community protocol research reports a small concurrent subscription limit; broader scanning will rotate symbols.
- `POCKET_OPTION_CLOCK_OFFSET_MS`: defaults to `auto`. The adapter detects a broker clock offset only when incoming OTC timestamps consistently differ from UTC by a near-15-minute interval (for example, a two-hour offset). You can override this with a measured offset in milliseconds.
- `MARKET_INGEST_URL`: the deployed Worker URL ending in `/api/internal/ticks`.
- `FEED_INGEST_TOKEN`: the same secret configured on the Cloudflare Worker as `FEED_INGEST_TOKEN`.

Do not use a real session until you have reviewed Pocket Option's terms and confirmed that this unofficial read-only connection is permitted for your account. Session frames can grant account access; rotate/revoke them if exposed.

## Browser stream

The service exposes:

- `GET /health` — connection and freshness diagnostics, without secrets.
- `WSS /stream?symbol=EURUSD_otc` — normalized tick stream for the selected symbol.

The frontend uses `VITE_MARKET_STREAM_URL` as a public URL, for example `wss://your-render-service.onrender.com`. This variable is not a secret.

## Current limitations

This adapter is a protocol integration under test, not yet a verified production feed. It requires a valid session frame and region endpoint. It will report disconnected when auth fails, when the broker changes its protocol, or when incoming timestamps are outside the freshness window. No quote is marked live until a real upstream tick arrives.
