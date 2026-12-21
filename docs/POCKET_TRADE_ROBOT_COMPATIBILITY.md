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

The SENSEI Worker market stream currently distributes normalized `tick` messages for a selected symbol. It does not implement the Robot subscription/snapshot/engine protocol or the original proprietary strategy catalogue.

For that reason:

- `POST /api/v1/ws/ticket` returns HTTP 501 with `SIGNAL_ENGINE_NOT_PORTED`.
- `autoTrading` and `realTrading` are both false in the SENSEI entitlement.
- no execution ticket is issued by the trade-permit route while auto trading is disabled.
- the original extension must not be pointed at the SENSEI tick stream as if it were the original signal service.
- vendor API and remote-control fallbacks must be removed from the extension before a SENSEI build is distributed.

## Premium identity

A Pocket UID is not a secret and can be copied into a client request. The Worker therefore grants Premium only when the exact `POCKET_UID:INSTALLATION_ID` pair appears in the server-side `SENSEI_PREMIUM_DEVICE_PAIRS` variable. The client cannot submit a Premium flag to grant itself access.

## Porting gates

1. Import the original MV3 archive without changing its dashboard, content UI or page bridge.
2. Add a SENSEI-specific server profile and an explicit, configured Worker origin.
3. Remove every vendor API / WebSocket / remote-control fallback and narrow Manifest host permissions to the SENSEI origin.
4. Implement and test the original WebSocket message contract, with an explicit mapping for supported strategy IDs and snapshot fields.
5. Port remaining endpoints only when their original request/response contracts are understood.
6. Run CI and exercise the unpacked extension in a real Manifest V3 browser before producing a release ZIP.

A successful TypeScript build does not prove that the original extension is compatible or that broker execution works.

## Additional direct integrations found during the full archive scan

The migration surface is larger than `server-client.js`:

- `page-bridge.js` contains a direct `fetch()` to the vendor `/api/v1/trading/consume` endpoint. It bypasses the shared API client and must be changed independently.
- `background.js` and `content.js` contain a separate cache bridge pointed at the vendor `cache` / legacy `cashe` hosts. The background source also contains a hard-coded cache-bridge key. This key is third-party configuration, not a SENSEI credential; it must not be copied into SENSEI or reused. The cache bridge must be disabled until a SENSEI-owned replacement exists.
- `manifest.json` grants host access to vendor API, WebSocket, remote-control and cache domains. Those permissions must be removed from a SENSEI build and replaced with the exact configured Worker origin.
- `content.js` and `i18n.js` contain vendor legal-page links and product-specific disclosure text. Those must be replaced with SENSEI legal documents before distributing a rebranded build; silently pointing those links at unrelated pages is not acceptable.
- Remote-control and admin entry points are separate vendor services. They are not covered by the current Worker API and must remain disabled until their SENSEI equivalents exist.

This is why a one-line API-origin replacement is not a complete port. The import/build script must scan every extension source file for vendor network origins and fail if any active vendor request remains.
