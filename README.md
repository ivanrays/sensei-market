# SENSEI MARKET

Mobile-first web platform for market analysis and strategy research. This is a website/PWA direction, not a native Android application.

## Current status

The first commit establishes the responsive interface and a clean separation between UI state and future market-data services.

**Important:** the Pocket Option feed adapter is implemented as a separate read-only Node service, but it is not yet authenticated or verified against a live account. The interface continues to show a waiting state until real, fresh OTC ticks arrive.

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

- `src/`: mobile-first React website and chart.
- `feed-service/`: read-only Pocket Option Socket.IO adapter and browser WebSocket fan-out.
- `worker/`: authenticated tick ingestion, persistent OTC candles and history API.
- `src/core/market/`: UTC candle aggregation, indicators and market types.
- `src/core/strategies/`: independently testable strategy engine.

## Data integrity rules

- Do not invent prices, candles, signals, accuracy or performance.
- Keep chart timeframe separate from suggested trade expiry.
- Preserve all incoming ticks; aggregate candles on the server using UTC boundaries.
- Record data source, timestamps, freshness and gaps.
- Validate strategies on historical data and a separate out-of-sample period before publishing performance claims.
- Never expose Pocket Option session identifiers, API credentials or secrets to the browser or public repository.

## Data-source and licensing gate

The Pocket Option integration must be selected only after verifying protocol stability, authentication safety, redistribution terms and commercial-use permission. Some unofficial clients have restrictive licenses. Do not copy proprietary OTCharts code or reuse its private endpoints as our production backend.

## Market API foundation

A Cloudflare Worker API and Durable Object storage layer live under `worker/src`. They validate incoming ticks, persist OHLC candles for all six chart intervals, report actual feed freshness and serve historical bars. The separate Node sidecar in `feed-service/` connects to Pocket Option and broadcasts ticks to browsers. See [docs/MARKET_API.md](docs/MARKET_API.md) and [docs/FEED_SERVICE.md](docs/FEED_SERVICE.md).

## Initial modules

- Market workspace
- Strategy library
- Scanner shell
- Statistics shell
- Owner profile/status shell

All market-dependent modules remain explicitly inactive until a verified feed and test pipeline are implemented.
