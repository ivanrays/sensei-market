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
