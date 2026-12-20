# SENSEI MARKET

Mobile-first web platform for market analysis and strategy research. This is a website/PWA direction, not a native Android application.

## Current status

The first commit establishes the responsive interface and a clean separation between UI state and future market-data services.

**Important:** live OTC quotes are not connected yet. The interface intentionally displays a waiting state instead of fabricated candles, prices, signals, or win-rate statistics.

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

## Planned architecture

- `apps/web`: mobile-first React interface.
- `services/market-feed`: server-side Pocket Option feed adapter; no broker credentials in browser code.
- `services/market-api`: authenticated API and WebSocket/SSE fan-out to clients.
- `packages/market-core`: tick normalization, UTC candle aggregation, indicators and market types.
- `packages/strategies`: independently testable strategy modules and parameter schemas.
- `packages/backtest`: historical replay, expiry evaluation, payout-aware expectancy and out-of-sample validation.

## Data integrity rules

- Do not invent prices, candles, signals, accuracy or performance.
- Keep chart timeframe separate from suggested trade expiry.
- Preserve all incoming ticks; aggregate candles on the server using UTC boundaries.
- Record data source, timestamps, freshness and gaps.
- Validate strategies on historical data and a separate out-of-sample period before publishing performance claims.
- Never expose Pocket Option session identifiers, API credentials or secrets to the browser or public repository.

## Data-source and licensing gate

The Pocket Option integration must be selected only after verifying protocol stability, authentication safety, redistribution terms and commercial-use permission. Some unofficial clients have restrictive licenses. Do not copy proprietary OTCharts code or reuse its private endpoints as our production backend.

## Initial modules

- Market workspace
- Strategy library
- Scanner shell
- Statistics shell
- Owner profile/status shell

All market-dependent modules remain explicitly inactive until a verified feed and test pipeline are implemented.
