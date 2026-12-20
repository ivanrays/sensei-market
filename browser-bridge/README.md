# SENSEI MARKET — read-only Pocket Option quote bridge

This userscript relays market-data events from the owner's already-open Pocket Option tab to the SENSEI feed service. It does **not** capture or transmit the Pocket Option authentication frame, password, cookies, account balance, or trade instructions.

## Data flow

1. The owner signs in to Pocket Option normally in Kiwi Browser.
2. The script observes incoming Socket.IO market events on Pocket Option WebSockets.
3. It forwards only the allow-listed event names `updateStream`, `updateHistory`, `updateHistoryNewFast`, and `message` to SENSEI.
4. The Node feed service normalizes valid OTC ticks, publishes them to website visitors, and stores candle history in Cloudflare.

This is a read-only browser relay. The owner browser must remain open and connected for this fallback feed to continue. It is not a permanent server-side login and it is not guaranteed to work if Pocket Option changes its undocumented protocol.

## Required configuration

Render service environment:
- `BRIDGE_INGEST_TOKEN` — private bridge token.
- `MARKET_INGEST_URL` — `https://sensei-market.ivanrayspocket.workers.dev/api/internal/ticks`
- `FEED_INGEST_TOKEN` — same secret as Cloudflare Worker.

Tampermonkey storage:
- `sensei_bridge_token` — must equal Render's `BRIDGE_INGEST_TOKEN`.

Never commit or send tokens in chat.

## Android setup

1. Open the existing Tampermonkey userscript.
2. Replace its contents with the current `sensei-pocket-bridge.user.js` from this repository and save.
3. Open Pocket Option in Kiwi Browser and sign in normally.
4. Keep that tab open while testing the SENSEI feed.
5. Check `https://sensei-market-feed.onrender.com/health`. The `browserBridge.lastPacketAt`, `packetsReceived`, and `acceptedTicks` fields should update when market events arrive.

## Important limitations

- Pocket Option's Socket.IO protocol is undocumented and may change.
- The script only relays market data events; it does not send login/authentication frames.
- The owner browser must stay online for this relay mode. Android battery optimization or background-tab suspension may interrupt it.
- This is not a 24/7 guarantee. Render's free service may sleep when idle.
- No orders or trades are ever executed.
