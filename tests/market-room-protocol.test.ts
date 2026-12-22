import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MarketRoom } from "../worker/src/market-room";

// Cloudflare Workers provides WebSocket.OPEN; Node's Vitest environment does not.
beforeAll(() => vi.stubGlobal("WebSocket", { OPEN: 1 }));
afterAll(() => vi.unstubAllGlobals());

function makeCandles() {
  const minute = 60_000;
  const lastClosedStart = Math.floor(Date.now() / minute) * minute - minute;
  return Array.from({ length: 60 }, (_, index) => {
    const timestamp = lastClosedStart - (59 - index) * minute;
    const open = 1.1 + index * 0.0001;
    const close = open + 0.00008;
    return {
      timestamp,
      open,
      high: close + 0.0002,
      low: open - 0.0002,
      close,
      volume: 10,
      tickCount: 8,
    };
  });
}

describe("SENSEI market WebSocket protocol", () => {
  it("acknowledges a subscribed snapshot and returns a correlated terminal engine status", async () => {
    const storage = {
      list: vi.fn(async () => new Map()),
      get: vi.fn(async () => undefined),
      put: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      getAlarm: vi.fn(async () => null),
      setAlarm: vi.fn(async () => undefined),
    };
    const room = new MarketRoom({ storage } as unknown as DurableObjectState);
    const messages: Record<string, unknown>[] = [];
    const socket = {
      readyState: 1,
      send: (raw: string) => messages.push(JSON.parse(raw) as Record<string, unknown>),
    } as unknown as WebSocket;

    (room as unknown as { sockets: Map<WebSocket, unknown> }).sockets.set(socket, {
      symbol: "EURUSD",
      pocketUid: "demo-user",
      assets: [],
      strategyIds: [],
      period: 60,
      duration: 60,
      strategyMode: "best",
      revision: 0,
      strategyPeriods: {},
      strategyDurations: {},
      lastDataThrough: new Map(),
    });

    await (room as unknown as { handleSignalSocketMessage: (socket: WebSocket, raw: string) => Promise<void> })
      .handleSignalSocketMessage(socket, JSON.stringify({
        type: "subscribe",
        assets: ["EURUSD"],
        strategyIds: ["builtin-trend"],
        period: 60,
        duration: 60,
        subscriptionRevision: 7,
      }));

    expect(messages[0]).toMatchObject({
      type: "subscribed",
      assets: ["EURUSD"],
      strategyIds: ["builtin-trend"],
      subscriptionRevision: 7,
    });

    await (room as unknown as { handleSignalSocketMessage: (socket: WebSocket, raw: string) => Promise<void> })
      .handleSignalSocketMessage(socket, JSON.stringify({
        type: "market_snapshot",
        snapshot: {
          snapshotId: "sensei-protocol-snapshot-001",
          snapshotKey: "fingerprint-001",
          asset: "EURUSD",
          subscriptionRevision: 7,
          evaluationPeriod: 60,
          evaluationStrategyIds: ["builtin-trend"],
          closedCandles: makeCandles(),
          brokerClockOffsetSec: 0,
          bootstrapProbe: false,
        },
      }));

    const ackIndex = messages.findIndex((message) => message.type === "market_ack");
    const statusIndex = messages.findIndex((message) => message.type === "engine_status");
    expect(ackIndex).toBeGreaterThan(0);
    expect(statusIndex).toBeGreaterThan(ackIndex);
    expect(messages[ackIndex]).toMatchObject({
      ok: true,
      accepted: true,
      snapshotId: "sensei-protocol-snapshot-001",
      asset: "EURUSD",
      snapshotKey: "fingerprint-001",
    });
    expect(messages[statusIndex]).toMatchObject({
      state: "ok",
      snapshotId: "sensei-protocol-snapshot-001",
      asset: "EURUSD",
      snapshotKey: "fingerprint-001",
      subscriptionRevision: 7,
      staleData: false,
      evaluated: 1,
    });
  });

  it("rejects a snapshot for an asset outside the active subscription", async () => {
    const storage = { list: vi.fn(async () => new Map()) };
    const room = new MarketRoom({ storage } as unknown as DurableObjectState);
    const messages: Record<string, unknown>[] = [];
    const socket = {
      readyState: 1,
      send: (raw: string) => messages.push(JSON.parse(raw) as Record<string, unknown>),
    } as unknown as WebSocket;
    (room as unknown as { sockets: Map<WebSocket, unknown> }).sockets.set(socket, {
      symbol: "EURUSD",
      pocketUid: "demo-user",
      assets: ["EURUSD"],
      strategyIds: ["builtin-trend"],
      period: 60,
      duration: 60,
      strategyMode: "best",
      revision: 3,
      strategyPeriods: {},
      strategyDurations: {},
      lastDataThrough: new Map(),
    });

    await (room as unknown as { handleSignalSocketMessage: (socket: WebSocket, raw: string) => Promise<void> })
      .handleSignalSocketMessage(socket, JSON.stringify({
        type: "market_snapshot",
        snapshot: {
          snapshotId: "sensei-invalid-asset",
          asset: "GBPUSD",
          subscriptionRevision: 3,
          evaluationPeriod: 60,
          closedCandles: makeCandles(),
        },
      }));

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: "market_ack",
      ok: false,
      code: "INVALID_MARKET_SNAPSHOT",
      snapshotId: "sensei-invalid-asset",
    });
  });
});
