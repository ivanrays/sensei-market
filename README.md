# SENSEI MARKET

Mobile-first SENSEI market-analysis application, strategy engine, candle service and Worker API.

## Current verified scope

- React/Vite dashboard and chart.
- Native SENSEI strategy engine and historical OHLC backtest.
- Cloudflare Worker API with Durable Object market room.
- Tick ingestion, candle aggregation, history and WebSocket market delivery.
- Device-bound Premium sessions and server-side trade permission tickets.

**Important:** this repository does not currently contain a complete installable SENSEI browser extension or its Pocket Option page/broker bridge. Server permission tickets are not proof that a broker order was submitted or accepted. Do not treat GOLD or REAL auto-execution as working until a native SENSEI client is implemented and end-to-end verified against the broker. DEMO, GOLD and REAL are represented as separate account modes in the server permission layer; GOLD/REAL are not silently converted to DEMO.

The live feed remains disconnected unless a verified upstream provider supplies fresh normalized ticks. The UI must never label synthetic, replayed or delayed prices as LIVE.

## Run locally

```bash
npm install
npm run dev
```

Production checks:

```bash
npm run build
npm run test
npm run types:worker
```

## Architecture

- `src/`: mobile-first React application and chart.
- `src/core/market/`: tick validation, UTC candle aggregation, indicators and market types.
- `src/core/strategies/`: native SENSEI strategies and historical simulation.
- `worker/`: Cloudflare Worker API and Durable Object market room.
- `tests/`: unit tests for market, strategy, identity and permission logic.

## Market data contract

The Worker accepts normalized ticks at `POST /api/internal/ticks` using a server-side Bearer token. The request body is one tick or an array of up to 250 ticks:

```json
{
  "symbol": "EURUSD_otc",
  "timestamp": 1797833100000,
  "price": 1.05446,
  "volume": 0,
  "source": "verified-provider"
}
```

The token must remain in the upstream server environment and must never be embedded in browser code. Ticks are validated for symbol, positive finite price, timestamp freshness and source.

The public app reads:
- `GET /api/health`
- `GET /api/market/:symbol`
- `GET /api/market/:symbol/candles?timeframe=1m&limit=500`
- `GET /api/stream?symbol=EURUSD_otc` (WebSocket)

Supported candle intervals: 5s, 15s, 30s, 1m, 3m, 5m and 15m. Chart timeframe and trade expiry are independent concepts.

## Trade permission security

- Premium is granted only through server-side device binding/allowlisting.
- A Pocket UID alone is not proof of device ownership.
- Trade permission requires a valid session, exact account UID, a recognized account mode, Premium auto-trading entitlement, valid order fields and a unique request ID.
- DEMO, GOLD and REAL remain distinct. GOLD and REAL require the separate non-DEMO entitlement.
- Permission tickets are short-lived and single-use. They do not execute broker orders by themselves.
- Preserve broker/account identity checks and broker confirmation. Never bypass these protections to force an order.

Configure `SENSEI_PREMIUM_DEVICE_PAIRS` as a Cloudflare Worker secret, using comma-separated exact `POCKET_UID:INSTALLATION_ID` pairs. Never place this value in client code.

## Remaining work before an installable auto-trading release

1. Implement a native SENSEI Manifest V3 extension source tree; do not download or repackage another developer's extension.
2. Implement account detection and broker bridge integration with explicit DEMO/GOLD/REAL identity handling.
3. Connect the native SENSEI signal engine to verified market data and strategy evaluation.
4. Implement stake selection using the same configured mode/value on DEMO, GOLD and REAL, while respecting broker minimums and account constraints.
5. Add integration tests for permission, order dispatch, broker acknowledgement, duplicate prevention, timeout and reconnect paths.
6. Verify in a supported browser using DEMO first. Do not publish a release or claim live execution works until broker acknowledgements are observed end to end.

## Data integrity

- No generated, synthetic, replayed or delayed prices may be labelled LIVE.
- No passwords, cookies, browser sessions or authentication frames are collected or stored by the market service.
- A disconnected feed must be shown as disconnected.
- Store source and timestamps; reject stale and out-of-order ticks.
- Do not publish win-rate or accuracy claims without reproducible out-of-sample testing.

## Owner administration

The owner-only Premium device administration endpoints require a Cloudflare Worker secret named `SENSEI_ADMIN_TOKEN`. The secret must be at least 24 characters and is checked as a Bearer token. If it is absent or does not match, these endpoints intentionally return HTTP 401 `Unauthorized`.

Configure it from an authenticated Wrangler session (use a locally generated secret; never paste it into the repository, browser extension, chat, or frontend):

```bash
npx wrangler secret put SENSEI_ADMIN_TOKEN
```

Owner-only endpoints:
- `POST /api/internal/premium/device` — grant or revoke one exact `pocketUid` + `installationId` pair.
- `GET /api/internal/premium/devices?pocketUid=...` — list registered installations for that Pocket UID.

Both require `Authorization: Bearer <SENSEI_ADMIN_TOKEN>`. The public device bootstrap endpoint does not accept a client-supplied Premium flag. Never expose the admin secret in the app or browser.
