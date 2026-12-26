import { describe, expect, it } from "vitest";
import { MarketRoom } from "../worker/src/market-room";
import { buildSenseiEntitlement } from "../worker/src/license";

class MemoryStorage {
  private values = new Map<string, any>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async put<T>(key: string, value: T): Promise<void> {
    this.values.set(key, value);
  }

  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }

  async list<T>({ prefix = "" }: { prefix?: string } = {}): Promise<Map<string, T>> {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix))) as Map<string, T>;
  }

  private transactionTail: Promise<void> = Promise.resolve();

  async transaction<T>(callback: (txn: this) => Promise<T>): Promise<T> {
    const previous = this.transactionTail;
    let release!: () => void;
    this.transactionTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await callback(this);
    } finally {
      release();
    }
  }

  async getAlarm(): Promise<number | null> {
    return null;
  }

  async setAlarm(_timestamp: number): Promise<void> {}
}

const sessionToken = "test-session-token";
const pocketUid = "69505075";

function createRoom() {
  const storage = new MemoryStorage();
  storage.put(`license:session:${sessionToken}`, {
    pocketUid,
    installationId: "test-installation",
    entitlement: buildSenseiEntitlement(true),
    premiumAllowlisted: true,
    createdAt: Date.now(),
  });
  const room = new MarketRoom({ storage } as unknown as DurableObjectState);
  return { room, storage };
}

async function requestPermit(
  room: MarketRoom,
  accountMode: "DEMO" | "GOLD" | "REAL",
  requestId = `request-${accountMode}`,
) {
  const response = await room.fetch(new Request("https://market-room.internal/license/permit", {
    method: "POST",
    headers: {
      authorization: `Bearer ${sessionToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      accountMode,
      isDemo: accountMode === "DEMO",
      accountUid: pocketUid,
      asset: "EURUSD_otc",
      action: "CALL",
      amount: 2,
      duration: 15,
      period: 5,
      strategyId: "ema-trend",
      requestId,
    }),
  }));
  return { response, body: await response.json() as Record<string, any> };
}

describe("SENSEI broker trade permission lifecycle", () => {
  it.each([
    ["DEMO", true],
    ["GOLD", false],
    ["REAL", false],
  ] as const)("issues and consumes a distinct %s ticket", async (accountMode, isDemo) => {
    const { room } = createRoom();
    const { body: permit } = await requestPermit(room, accountMode);

    expect(permit).toMatchObject({ ok: true, allowed: true, duplicate: false });
    expect(typeof permit.executionTicket).toBe("string");

    const consume = await room.fetch(new Request("https://market-room.internal/license/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: permit.executionTicket }),
    }));
    expect(consume.status).toBe(200);
    expect(await consume.json()).toMatchObject({
      ok: true,
      pocketUid,
      asset: "EURUSD_otc",
      action: "call",
      amount: 2,
      duration: 15,
      strategyId: "ema-trend",
      period: 5,
      accountMode,
      isDemo,
    });

    const replay = await room.fetch(new Request("https://market-room.internal/license/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: permit.executionTicket }),
    }));
    expect(replay.status).toBe(403);
  });

  it("rejects a GOLD request that falsely claims to be DEMO", async () => {
    const { room } = createRoom();
    const response = await room.fetch(new Request("https://market-room.internal/license/permit", {
      method: "POST",
      headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        accountMode: "GOLD",
        isDemo: true,
        accountUid: pocketUid,
        asset: "EURUSD_otc",
        action: "CALL",
        amount: 2,
        duration: 15,
        requestId: "spoofed-gold",
      }),
    }));
    expect(await response.json()).toMatchObject({ ok: true, allowed: false, reason: "ACCOUNT_MODE_INVALID" });
  });

  it("rejects a different Pocket UID and malformed order values", async () => {
    const { room } = createRoom();
    const wrongUid = await room.fetch(new Request("https://market-room.internal/license/permit", {
      method: "POST",
      headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        accountMode: "GOLD", isDemo: false, accountUid: "another-user",
        asset: "EURUSD_otc", action: "CALL", amount: 2, duration: 15, requestId: "wrong-uid",
      }),
    }));
    expect(await wrongUid.json()).toMatchObject({ allowed: false, reason: "ACCOUNT_UID_MISMATCH" });

    const badAmount = await room.fetch(new Request("https://market-room.internal/license/permit", {
      method: "POST",
      headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        accountMode: "REAL", isDemo: false, accountUid: pocketUid,
        asset: "EURUSD_otc", action: "CALL", amount: -1, duration: 15, requestId: "bad-amount",
      }),
    }));
    expect(await badAmount.json()).toMatchObject({ allowed: false, reason: "INVALID_TRADE_REQUEST" });
  });

  it("atomically deduplicates simultaneous requests with the same request ID", async () => {
    const { room } = createRoom();
    const [first, second] = await Promise.all([
      requestPermit(room, "GOLD", "concurrent-order"),
      requestPermit(room, "GOLD", "concurrent-order"),
    ]);

    expect(first.body.allowed).toBe(true);
    expect(second.body.allowed).toBe(true);
    expect([first.body.duplicate, second.body.duplicate].sort()).toEqual([false, true]);
    expect(first.body.executionTicket).toBe(second.body.executionTicket);

    const consume = await room.fetch(new Request("https://market-room.internal/license/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: first.body.executionTicket }),
    }));
    expect(consume.status).toBe(200);

    const replay = await room.fetch(new Request("https://market-room.internal/license/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: second.body.executionTicket }),
    }));
    expect(replay.status).toBe(403);
  });

  it("does not return an already-consumed ticket for a retried request", async () => {
    const { room } = createRoom();
    const first = await requestPermit(room, "GOLD", "same-order-retry");
    expect(first.body).toMatchObject({ allowed: true, duplicate: false });

    const consume = await room.fetch(new Request("https://market-room.internal/license/consume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: first.body.executionTicket }),
    }));
    expect(consume.status).toBe(200);

    const retry = await requestPermit(room, "GOLD", "same-order-retry");
    expect(retry.body).toMatchObject({
      ok: true,
      allowed: false,
      duplicate: true,
      reason: "REQUEST_ALREADY_CONSUMED",
    });
    expect(retry.body.executionTicket).toBeUndefined();
  });

  it("does not mint a second ticket after the original ticket expires", async () => {
    const { room, storage } = createRoom();
    const first = await requestPermit(room, "GOLD", "expired-order-retry");
    expect(first.body.allowed).toBe(true);

    const ticketKey = `license:ticket:${first.body.executionTicket}`;
    const ticket = await storage.get<Record<string, any>>(ticketKey);
    expect(ticket).toBeTruthy();
    await storage.put(ticketKey, { ...ticket, expiresAt: Date.now() - 1 });

    const retry = await requestPermit(room, "GOLD", "expired-order-retry");
    expect(retry.body).toMatchObject({
      ok: true,
      allowed: false,
      duplicate: true,
      reason: "REQUEST_TICKET_UNAVAILABLE",
    });
    expect(retry.body.executionTicket).toBeUndefined();
  });

  it("does not reuse one request ID across different account modes", async () => {
    const { room } = createRoom();
    const first = await requestPermit(room, "GOLD", "shared-request");
    expect(first.body.allowed).toBe(true);

    const second = await requestPermit(room, "REAL", "shared-request");
    expect(second.body).toMatchObject({
      ok: true,
      allowed: false,
      reason: "REQUEST_ID_ACCOUNT_MODE_CONFLICT",
    });
  });

  it("applies Premium device revocation immediately to an existing session", async () => {
    const { room, storage } = createRoom();
    await storage.put(`license:session:${sessionToken}`, {
      pocketUid,
      installationId: "test-installation",
      entitlement: buildSenseiEntitlement(true),
      premiumAllowlisted: false,
      createdAt: Date.now(),
    });
    await storage.put(`license:premium:${pocketUid}:test-installation`, true);

    const beforeRevoke = await requestPermit(room, "GOLD", "before-revoke");
    expect(beforeRevoke.body.allowed).toBe(true);

    await storage.delete(`license:premium:${pocketUid}:test-installation`);
    const afterRevoke = await requestPermit(room, "GOLD", "after-revoke");
    expect(afterRevoke.body).toMatchObject({
      allowed: false,
      reason: "AUTOTRADING_UNAVAILABLE",
    });
  });

  it("does not issue tickets for a free session", async () => {
    const { room, storage } = createRoom();
    await storage.put(`license:session:${sessionToken}`, {
      pocketUid,
      installationId: "test-installation",
      entitlement: buildSenseiEntitlement(false),
      premiumAllowlisted: false,
      createdAt: Date.now(),
    });

    const gold = await requestPermit(room, "GOLD", "free-gold-blocked");
    expect(gold.body).toMatchObject({
      allowed: false,
      reason: "AUTOTRADING_UNAVAILABLE",
    });
  });});
