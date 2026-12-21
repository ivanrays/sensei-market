# Pocket TRADE ROBOT compatibility audit

This audit is based on the supplied original MV3 extension archive (version 2.1.3), not on assumptions about its server.

## Confirmed client contract

The original `server-client.js` uses a fixed vendor API origin and vendor fallback origins. It requests:

- `POST /api/v1/device/bootstrap`
- `POST /api/v1/device/heartbeat`
- `POST /api/v1/trading/permit`
- `POST /api/v1/trading/consume`
- `POST /api/v1/trading/report`
- `POST /api/v1/ws/ticket`
- `POST /api/v1/strategies/custom` and `DELETE /api/v1/strategies/custom/:id`
- `GET /api/v1/strategy-tester/config`
- `POST /api/v1/strategy-tester/run`
- `DELETE /api/v1/account/data`, `POST /api/v1/trial/activate`, `GET /api/v1/releases/current`, `GET /api/v1/referral-program`, and `POST /api/v1/public/affiliate-link`.
- remote-control API calls under `/api/v1/remote/*` on a separate vendor origin.

The extension's signal socket is not a generic market-tick socket. The background service worker sends `subscribe`, `ping` and `market_snapshot` messages. It handles `hello`, `subscribed`, `market_ack`, `engine_status`, `signal`, `notification`, `broadcast` and `announcement` responses. Snapshot acknowledgements are correlated by `snapshotId`.

The original client also validates the returned WebSocket URL against the vendor hostname. Changing only the API base is therefore insufficient.

## Current SENSEI boundary

The original client protocol is now adapted to the SENSEI Worker:

- `POST /api/v1/ws/ticket` issues an authenticated, one-time WebSocket ticket and returns the SENSEI Worker URL.
- `/api/stream` accepts the original client's `subscribe`, `ping`, and `market_snapshot` messages.
- The Worker returns `subscribed`, `market_ack`, correlated `engine_status`, and `signal` messages. Snapshot results retain `snapshotId`, `snapshotKey`, asset, subscription revision, and closed-candle data age.
- The original client supplies closed candles in `market_snapshot`; the Worker evaluates them with the SENSEI strategy engine. Duplicate signals for the same asset/strategy/closed candle are suppressed, and stale snapshots do not produce trading signals.
- Original built-in strategy IDs are mapped to explicitly labeled SENSEI approximations where a compatible SENSEI rule exists. This is not a byte-for-byte reproduction of the vendor algorithms. The supplied archive does not include the vendor strategy server.
- The original `builtin-ai` model/engine and server-side custom strategy engine are not included in the archive and are marked unavailable rather than returning fabricated AI/custom results.
- Premium entitlement enables automated execution only for DEMO. REAL trading and remote control remain disabled.
- Trade permits are bound to the authenticated session, request ID, strategy provenance, asset, direction, amount, duration, and DEMO mode. The one-time consume response returns those fields, and the MAIN-world broker bridge independently verifies the actual active account is DEMO before opening an order.
- The SENSEI Worker still distributes normalized `tick` messages for other clients; the imported Robot's analysis path uses its `market_snapshot` messages, not tick messages as a substitute for the original signal protocol.

These are server-side integrations, not proof of broker execution. A successful CI/package build does not prove that a live Pocket Option browser session receives valid candles, opens a DEMO order, and reports its broker-confirmed result.
## Premium identity

A Pocket UID is not a secret and can be copied into a client request. The Worker therefore grants Premium only when the exact `POCKET_UID:INSTALLATION_ID` pair appears in the server-side `SENSEI_PREMIUM_DEVICE_PAIRS` variable. The client cannot submit a Premium flag to grant itself access.

## Porting gates

1. Import the original MV3 archive without changing its dashboard, content UI or page bridge.
2. Add a SENSEI-specific server profile and an explicit, configured Worker origin.
3. Remove every vendor API / WebSocket / remote-control fallback and narrow Manifest host permissions to the SENSEI origin.
4. Keep the SENSEI WebSocket adapter and snapshot contract covered by tests; maintain explicit compatibility mappings and never label an approximation as the original vendor algorithm.
5. Port remaining endpoints, the original AI model, custom-strategy engine, notifications and remote-control functions only when their contracts and implementations are understood.
6. Deploy the Worker, then exercise the unpacked extension in a real Manifest V3 browser on a DEMO account: bootstrap, candle snapshot, engine status, signal, one-time permit, consume, broker open acknowledgement and trade report.
7. Do not enable REAL trading or publish a production release until the complete DEMO path and risk controls are independently verified.

A successful TypeScript build and extension package check do not prove broker execution works.

## Additional direct integrations found during the full archive scan

The migration surface is larger than `server-client.js`:

- `page-bridge.js` contains a direct `fetch()` to the vendor `/api/v1/trading/consume` endpoint. It bypasses the shared API client and must be changed independently.
- `background.js` and `content.js` contain a separate cache bridge pointed at the vendor `cache` / legacy `cashe` hosts. The background source also contains a hard-coded cache-bridge key. This key is third-party configuration, not a SENSEI credential; it must not be copied into SENSEI or reused. The cache bridge must be disabled until a SENSEI-owned replacement exists.
- `manifest.json` grants host access to vendor API, WebSocket, remote-control and cache domains. Those permissions must be removed from a SENSEI build and replaced with the exact configured Worker origin.
- `content.js` and `i18n.js` contain vendor legal-page links and product-specific disclosure text. Those must be replaced with SENSEI legal documents before distributing a rebranded build; silently pointing those links at unrelated pages is not acceptable.
- Remote-control and admin entry points are separate vendor services. They are not covered by the current Worker API and must remain disabled until their SENSEI equivalents exist.

This is why a one-line API-origin replacement is not a complete port. The import/build script must scan every extension source file for vendor network origins and fail if any active vendor request remains.
