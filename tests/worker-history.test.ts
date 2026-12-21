import { describe, expect, it } from "vitest";
import { isClosedBucket } from "../worker/src/candle-history";
import { MarketRoom } from "../worker/src/market-room";

describe("historical candle completeness", () => {
  it("does not expose the active timeframe bucket as closed", () => {
    const now = 125_000;
    expect(isClosedBucket(120_000, "1m", now)).toBe(false);
    expect(isClosedBucket(60_000, "1m", now)).toBe(true);
  });

  it("handles each supported timeframe boundary", () => {
    expect(isClosedBucket(10_000, "5s", 15_000)).toBe(true);
    expect(isClosedBucket(15_000, "15s", 15_001)).toBe(false);
    expect(isClosedBucket(900_000, "15m", 900_000)).toBe(false);
  });

  it("rejects invalid timestamps", () => {
    expect(isClosedBucket(Number.NaN, "1m", 120_000)).toBe(false);
  });
});


describe("market room session isolation", () => {
  it("does not expose broker session storage routes", async () => {
    const storage = {
      get: async () => undefined,
      put: async () => undefined,
      list: async () => new Map(),
    };
    const room = new MarketRoom({ storage } as unknown as DurableObjectState);
    const store = await room.fetch(new Request("https://market-room.internal/session/store", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ iv: "x", ciphertext: "y", updatedAt: Date.now() }),
    }));
    const read = await room.fetch(new Request("https://market-room.internal/session/get"));
    expect(store.status).toBe(404);
    expect(read.status).toBe(404);
  });
});


describe("Pocket Trade Robot historical tick backfill", () => {
  function makeRoom() {
    const values = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => values.get(key),
      put: async (key: string, value: unknown) => { values.set(key, value); },
      list: async (options: { prefix?: string; reverse?: boolean; limit?: number }) => {
        let rows = [...values.entries()].filter(([key]) => key.startsWith(options.prefix ?? ""));
        rows.sort(([a], [b]) => a.localeCompare(b));
        if (options.reverse) rows.reverse();
        return new Map(rows.slice(0, options.limit ?? rows.length));
      },
    };
    return new MarketRoom({ storage } as unknown as DurableObjectState);
  }

  it("backfills OHLC without marking an old history tick as live", async () => {
    const room = makeRoom();
    const base = 1_700_000_000_000;
    const history = [
      { symbol: "EURUSD_otc", timestamp: base, price: 1.1, source: "pocket-option-history" },
      { symbol: "EURUSD_otc", timestamp: base + 1_000, price: 1.3, source: "pocket-option-history" },
      { symbol: "EURUSD_otc", timestamp: base + 2_000, price: 1.2, source: "pocket-option-history" },
    ];
    await room.fetch(new Request("https://market-room.internal/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(history),
    }));

    const snapshot = await room.fetch(new Request("https://market-room.internal/snapshot?symbol=EURUSD_otc"));
    expect((await snapshot.json()).connected).toBe(false);

    const response = await room.fetch(new Request("https://market-room.internal/candles?symbol=EURUSD_otc&timeframe=1m&limit=5"));
    const data = await response.json() as { candles: Array<{ open: number; high: number; low: number; close: number; tickCount: number }> };
    expect(data.candles).toHaveLength(1);
    expect(data.candles[0]).toMatchObject({ open: 1.1, high: 1.3, low: 1.1, close: 1.2, tickCount: 0 });
  });

  it("deduplicates repeated history and never lets it replace the live snapshot", async () => {
    const room = makeRoom();
    const base = 1_700_000_000_000;
    const historyTick = { symbol: "EURUSD_otc", timestamp: base, price: 1.1, source: "pocket-option-history" };
    const ingest = (tick: unknown) => room.fetch(new Request("https://market-room.internal/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([tick]),
    }));
    await ingest(historyTick);
    await ingest(historyTick);
    await ingest({ symbol: "EURUSD_otc", timestamp: Date.now(), price: 1.25, source: "pocket-option-android-collector" });
    await ingest(historyTick);

    const snapshot = await room.fetch(new Request("https://market-room.internal/snapshot?symbol=EURUSD_otc"));
    const data = await snapshot.json() as { connected: boolean; lastPrice: number | null };
    expect(data.connected).toBe(true);
    expect(data.lastPrice).toBe(1.25);
  });
});
