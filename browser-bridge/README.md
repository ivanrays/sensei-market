# SENSEI MARKET — owner session pairing (Android)

This userscript is an **owner-only, one-time pairing helper**. It does not relay market ticks to the server. After the owner explicitly approves sharing, it detects the Pocket Option WebSocket authentication frame in the owner's logged-in browser and sends that frame plus the Pocket Option WebSocket URL to the private SENSEI feed service.

The feed service stores the session encrypted at rest in the SENSEI Cloudflare Durable Object, then connects to Pocket Option itself. SENSEI visitors receive the shared server feed; they do not install this script, enter a token, or log in to Pocket Option.

## What is shared

- Only the Pocket Option Socket.IO authentication frame and its WebSocket URL.
- No Pocket Option password, browser cookies, page contents, balance, or trade instructions.
- The session frame is a sensitive credential. The server uses it only for read-only market-data access; it does not place trades.
- The frame is encrypted at rest using a key derived from the existing `FEED_INGEST_TOKEN`. It is decrypted only by the SENSEI feed service when loading the owner connection.

## Required server settings

Render → `sensei-market-feed` → Environment must contain:
- `BRIDGE_INGEST_TOKEN`
- `MARKET_INGEST_URL` = `https://sensei-market.ivanrayspocket.workers.dev/api/internal/ticks`
- `FEED_INGEST_TOKEN`

Cloudflare Worker `sensei-market` → Settings → Variables and Secrets must contain the same `FEED_INGEST_TOKEN` as Render.

Do not put secrets in GitHub or send them in chat. The old `POCKET_OPTION_AUTH_FRAME` and `POCKET_OPTION_WS_URL` variables are optional legacy fallbacks; the normal flow now stores the owner's session through the encrypted Cloudflare route.

## Android owner setup

1. Keep the existing `BRIDGE_INGEST_TOKEN` saved in Tampermonkey storage.
2. Update the userscript from this repository's current `sensei-pocket-bridge.user.js`.
3. Open Pocket Option in Kiwi Browser and sign in normally.
4. On the first auth frame, Tampermonkey asks whether to share the session with your own SENSEI server. Approve only if you understand that the session is a sensitive credential and you control the SENSEI server.
5. The script sends the session once. The server should report `ownerSessionStored: true`, then attempt its own Pocket Option connection.
6. All other SENSEI visitors use the server feed; they do not need Tampermonkey or any Pocket Option credentials.

If Pocket Option expires the session, log in again in the owner's Kiwi browser. The script can send the new auth frame after the same stored consent. Use the Tampermonkey menu command to reset the consent if needed.

## Limitations

- This is an unofficial integration using an undocumented Pocket Option WebSocket protocol. Pocket Option can change it or invalidate sessions without notice.
- A session may expire or be rejected. This design removes per-visitor setup; it cannot promise permanent authentication.
- Render's free service can sleep when idle, so it is not a guaranteed 24/7 production host.
- This is read-only market data. No order placement or trade execution is implemented.
- Do not use a session from an account you do not own or have permission to administer.
