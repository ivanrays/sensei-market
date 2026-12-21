# Security and credentials

SENSEI MARKET must never collect or store Pocket Option passwords, SSIDs, cookies, browser sessions, authentication frames or trade credentials.

## Application secrets

- Keep the Worker `FEED_INGEST_TOKEN` in the Cloudflare secret store only.
- Never put server secrets in Vite `VITE_*` variables, frontend bundles, GitHub files or screenshots.
- Redact authorization headers and tokens from logs.
- Rotate any token that has ever been committed publicly.

## Market-data providers

- Use only a provider with documented permission for the intended use and redistribution.
- Keep provider credentials on the server, separate from user accounts and broker sessions.
- Validate source identity, timestamp, symbol, price and freshness before accepting ticks.
- Do not treat delayed, replayed, generated or cached stale data as live.
- Restrict outbound network access to the provider endpoints actually required.

## Local development

- Use untracked local environment files only when a local secret is genuinely required.
- Do not commit environment files containing credentials.
- Do not expose server-only values through Vite's `VITE_*` variables.
