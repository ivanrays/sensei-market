# PocketTradeRobot APK audit scope

The APK is inspected statically in GitHub Actions only; it is not installed or executed.

The audit records:
- Android package, SDK levels, permissions and exported components.
- WebView usage and JavaScript bridge entry points.
- WebSocket and HTTP client implementations.
- Literal network hostnames and API URL patterns.
- Cookie/session handling locations, with credential-like values redacted.
- Background services and scheduled work.
- Focused excerpts from the native Android runtime and bundled browser-extension assets, so the data path can be reconstructed rather than inferred from keyword counts.

The audit must not publish passwords, cookies, SSIDs, bearer tokens, session identifiers, API keys, or other credentials. Static findings do not establish that an endpoint is live, authorized, or suitable for reuse.
