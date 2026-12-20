# Security and credentials

Never commit broker session IDs, Pocket Option SSIDs, API keys, passwords, private keys, database URLs containing credentials, or production tokens.

## Local development
- Keep secrets in environment variables.
- Use an untracked `.env.local` file.
- Commit only `.env.example` with blank placeholders.
- Validate all required environment variables on server startup.
- Do not expose server-only values through Vite's `VITE_*` variables.

## Production
- Store credentials in the hosting provider's encrypted secret manager.
- Use a dedicated, read-only market-data identity/session wherever the broker supports it.
- Restrict outbound network access and rotate credentials if exposure is suspected.
- Redact authorization headers, cookies, SSIDs, and tokens from logs.

Making a public repository private later does not guarantee that already exposed credentials are safe. Rotate any credential that has ever been committed publicly.