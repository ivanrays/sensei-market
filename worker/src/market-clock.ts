/**
 * Aligns broker candle timestamps with the broker clock observed by the
 * browser bridge. The offset is accepted only when finite and within a
 * conservative six-hour bound; invalid values never relax freshness checks.
 */
export interface MarketFreshness {
  dataAgeMs: number | null;
  staleData: boolean;
  effectiveNowMs: number;
  brokerClockOffsetSec: number;
}

export function evaluateMarketFreshness(
  latestCandleTimestampMs: number | undefined,
  candleDurationMs: number,
  localNowMs: number,
  rawBrokerClockOffsetSec: unknown,
): MarketFreshness {
  const parsedOffset = rawBrokerClockOffsetSec == null
    ? 0
    : Number(rawBrokerClockOffsetSec);
  const brokerClockOffsetSec = Number.isFinite(parsedOffset)
    && Math.abs(parsedOffset) <= 6 * 60 * 60
    ? Math.trunc(parsedOffset)
    : 0;
  const effectiveNowMs = localNowMs + brokerClockOffsetSec * 1000;
  const dataAgeMs = Number.isFinite(latestCandleTimestampMs)
    ? effectiveNowMs - (Number(latestCandleTimestampMs) + candleDurationMs)
    : null;
  const staleLimitMs = candleDurationMs * 2;
  const staleData = dataAgeMs === null
    || dataAgeMs > staleLimitMs
    || dataAgeMs < -staleLimitMs;

  return { dataAgeMs, staleData, effectiveNowMs, brokerClockOffsetSec };
}
