# SENSEI MARKET feed service

The Node.js service is the market-data adapter between Pocket Option and the mobile SENSEI website. It supports two read-only ingestion paths:

1. **Server-side Socket.IO adapter** — connects using an owner-authorized Pocket Option session stored encrypted in Cloudflare Durable Objects. This is the preferred architecture when the broker accepts the server connection.
2. **Owner browser quote relay** — the Tampermonkey script observes allow-listed incoming market events from the owner's already-authenticated Pocket Option tab and forwards quote payloads to `POST /bridge/ticks`. It does not transmit login frames, passwords, cookies, or trade instructions. This is a fallback and requires the owner tab to remain active.

Both paths normalize ticks, publish them to the SENSEI website stream, and forward accepted data to Cloudflare for candle persistence. The browser never receives the Worker ingest token.

## Render deployment

A `render.yaml` blueprint is included. Render's free web service is suitable for initial testing, not guaranteed always-on production. It can sleep after inactivity and has a monthly free-instance allowance. The app can reconnect on demand, but this is not a 24/7 guarantee.

## Required service environment variables

Set these in the Render dashboard, not in GitHub:

- `POCKET_OPTION_WS_URL`: optional legacy/server-side Pocket Option WSS endpoint, matching the owner's active region.
- `POCKET_OPTION_AUTH_FRAME`: optional legacy fallback. Treat as a sensitive credential; never commit it, paste it into chat, or expose it to browser code.
- `POCKET_OPTION_SYMBOLS`: one or two OTC symbols, such as `EURUSD_otc`.
- `POCKET_OPTION_CLOCK_OFFSET_MS`: defaults to `auto`.
- `MARKET_INGEST_URL`: `https://sensei-market.ivanrayspocket.workers.dev/api/internal/ticks`.
- `FEED_INGEST_TOKEN`: same secret configured on the Cloudflare Worker.
- `BRIDGE_INGEST_TOKEN`: separate private token used only by the owner browser relay.

The owner browser relay's Tampermonkey storage key is `sensei_bridge_token`; it must match Render's `BRIDGE_INGEST_TOKEN`. Never place any of these secrets in GitHub or the frontend bundle.

## Endpoints

- `GET /health` — service status and feed diagnostics.
- `WSS /stream?symbol=EURUSD_otc` — normalized live stream for the website.
- `POST /bridge/heartbeat` — owner bridge liveness diagnostics.
- `POST /bridge/ticks` — authenticated, rate-limited quote-event ingestion.
- `POST /bridge/session` — legacy authenticated session-pairing endpoint; the current userscript does not use it.

## Verification

A healthy deployment is not enough to prove live market data. Verify all of the following:

1. `/health` reports the owner bridge heartbeat and packet timestamps updating (or the server-side connection as authenticated).
2. `acceptedTicks` increases and `lastTickAt` advances.
3. `/api/health` on Cloudflare reports a fresh market feed.
4. The SENSEI chart displays the same latest OTC price as the source tab.

Until real fresh ticks arrive, the website must continue to show disconnected/awaiting-data status. No demo prices or synthetic signals should be represented as live.

## Limitations

Pocket Option's Socket.IO protocol is undocumented and may change. The browser relay requires the owner browser to remain open and may be suspended by Android battery optimization. The server-side adapter may reject an expired session or region endpoint. Neither path guarantees continuous operation. No order placement or trade execution is implemented.
