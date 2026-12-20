import { describe, expect, it } from "vitest";
import { inferClockOffsetMs, normalizeRows, rowsFromPayload, toMilliseconds } from "../feed-service/normalize.mjs";

describe("Pocket Option tick normalization", () => {
  const now = 1_800_000_000_000;

  it("normalizes seconds and preserves millisecond timestamps", () => {
    expect(toMilliseconds(now / 1000)).toBe(now);
    expect(toMilliseconds(now)).toBe(now);
    expect(toMilliseconds(-1)).toBeNull();
  });

  it("extracts a batched stream payload without losing symbols", () => {
    expect(rowsFromPayload([[["EURUSD_otc", 1_800_000_000, 1.12], ["GBPUSD_otc", 1_800_000_001, 1.27]]])).toHaveLength(2);
  });

  it("accepts only configured OTC symbols and fresh finite prices", () => {
    const result = normalizeRows([
      ["EURUSD_otc", now / 1000, 1.1234, 7],
      ["GBPUSD_otc", now / 1000, 1.27],
      ["EURUSD", now / 1000, 1.12],
      ["EURUSD_otc", now / 1000 - 120, 1.12],
      ["EURUSD_otc", now / 1000, -1],
    ], { symbols: ["EURUSD_otc"], now });
    expect(result).toEqual([{
      symbol: "EURUSD_otc",
      timestamp: now,
      price: 1.1234,
      volume: 7,
      source: "pocket-option-ws",
    }]);
  });

  it("infers broker clock offsets only when the delta matches a timezone-like interval", () => {
    const payload = [{ asset: "EURUSD_otc", timestamp: now / 1000 + 7_200, value: 1.2 }];
    expect(inferClockOffsetMs(payload, { symbols: ["EURUSD_otc"], now })).toBe(7_200_000);
    expect(inferClockOffsetMs([{ asset: "EURUSD_otc", timestamp: now / 1000 + 90, value: 1.2 }], { symbols: ["EURUSD_otc"], now })).toBeNull();
  });
  it("parses Pocket Option updateStream objects using asset and value fields", () => {
    const result = normalizeRows([
      { asset: "EURUSD_otc", timestamp: now / 1000, value: 1.2345 },
    ], { symbols: ["EURUSD_otc"], now });
    expect(result).toEqual([{
      symbol: "EURUSD_otc",
      timestamp: now,
      price: 1.2345,
      source: "pocket-option-ws",
    }]);
  });

  it("applies a measured broker clock offset", () => {
    const result = normalizeRows(["EURUSD_otc", now / 1000 + 2, 1.1], {
      symbols: ["EURUSD_otc"],
      clockOffsetMs: 2_000,
      now,
    });
    expect(result[0]?.timestamp).toBe(now);
  });
});
