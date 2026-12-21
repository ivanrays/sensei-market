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

This branch is the first SENSEI-owned backend compatibility milestone for the authorized Pocket TRADE ROBOT source port.

### Implemented in this branch

- `POST /api/v1/device/bootstrap`: creates a SENSEI device session.
- `POST /api/v1/device/heartbeat`: validates the session and returns its server-owned entitlement and saved custom strategies.
- Premium is granted only from Worker-side allowlists: `SENSEI_PREMIUM_POCKET_UIDS` or `SENSEI_PREMIUM_INSTALLATION_IDS`. Client-supplied `premium` / `plan` values are ignored.
- `POST /api/v1/trading/permit`: issues short-lived, single-use tickets only for DEMO requests from a server-entitled Premium session.
- `POST /api/v1/trading/consume`: atomically consumes a trade ticket once.
- `POST /api/v1/trading/report`: stores account-linked execution reports.
- `POST /api/v1/ws/ticket`: deliberately returns `501 SIGNAL_ENGINE_NOT_PORTED`; the original Robot signal protocol is not implemented yet.
- `POST /api/v1/strategies/custom` and `DELETE /api/v1/strategies/custom/:id`: save and delete Premium custom strategies, scoped to Pocket UID.
- `GET /api/v1/strategy-tester/config` and `POST /api/v1/strategy-tester/run`: expose a bounded Premium Strategy Tester matrix using the SENSEI built-in strategy engine and submitted closed OHLC history. The current port supports six SENSEI strategies, up to 5 assets, 800 candles per asset/timeframe, and OHLC approximations only.

### Deliberate limits / not yet ported

- Automated execution is disabled (`autoTrading: false`, `realTrading: false`) until the original signal-engine protocol is ported and validated. No DEMO execution tickets are issued in this stage.
- The current market WebSocket broadcasts normalized market ticks. It is **not compatible** with the original robot's signal-engine WebSocket protocol (`hello`, `subscribed`, `market_ack`, `engine_status`, signal delivery and snapshot acknowledgements). The compatibility ticket endpoint now fails closed with HTTP 501 rather than issuing a misleading ticket.
- The original vendor Strategy Tester catalog and its proprietary engine are not yet ported. The current tester uses SENSEI built-in strategies and an OHLC approximation; custom strategy execution is not yet included. Remote control, referrals, release management, notifications, and account deletion are also not yet ported.
- The original MV3 extension files have not yet been imported into this repository or configured to use the SENSEI endpoints. The existing Android WebView wrapper is not a substitute for a real Manifest V3 service worker.

### Server-side Premium allowlist

Configure this as a **Cloudflare Worker secret** (not a browser variable):

- `SENSEI_PREMIUM_DEVICE_PAIRS` — comma-separated exact pairs in `POCKET_UID:INSTALLATION_ID` form. In the Cloudflare dashboard, open the `sensei-market` Worker → Settings → Variables and Secrets → Add secret.

A Pocket UID by itself is not proof of device ownership, so Premium is no longer granted by UID-only or installation-only matches. Keep the pair list server-side; never embed it in extension code. Add only the intended pair and redeploy the Worker.

### Remaining port sequence

1. Build a reproducible import step for the original MV3 source archive and preserve its UI / runtime structure.
2. Add a SENSEI server profile to the original API client, update the strict WebSocket host check and Manifest host permissions, and remove vendor API / remote host fallbacks.
3. Port the original signal-engine WebSocket protocol and connect it to validated market candles.
4. Port the full strategy catalogue, custom-strategy engine and Strategy Tester contracts.
5. Port notifications, account/session lifecycle, referral and release endpoints as required.
6. Run CI, test the extension in a real MV3-capable browser, and only then package a release.
