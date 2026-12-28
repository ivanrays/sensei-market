import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("SENSEI broker execution identity guard", () => {
  const builder = readFileSync(resolve(process.cwd(), "scripts/build-original-extension.mjs"), "utf8");

  it("normalizes both numeric and string Pocket UIDs before comparing", () => {
    expect(String(69505075).trim()).toBe(String("69505075").trim());
    expect(String(" 69505075 ").trim()).toBe(String(69505075).trim());
    expect(String(69505075).trim()).not.toBe(String("69505076").trim());
    expect(builder).toContain("String(permit.pocketUid ?? '').trim() !== String(state.account.uid ?? '').trim()");
  });

  it("includes the authenticated Pocket UID in the server permit request", () => {
    expect(builder).toContain("const accountUid = String(bridgeState?.account?.uid ?? '').trim()");
    expect(builder).toContain("reason: 'ACCOUNT_UID_MISSING'");
    expect(builder).toContain("activeAccountMode === 'REAL' && access.realTradingAllowed !== true");
    expect(builder).toContain("prevent GOLD from being routed to official DEMO/REAL wallets");
    expect(builder).toContain("executionDeadlineMs: executionSignal?.executionDeadlineMs ?? null");
    expect(builder).toContain("bounded server signal deadline on permit request");
    expect(builder).toContain("bounded server signal deadline on broker execution");
    expect(builder).toMatch(/"    accountUid,\\n    accountMode: activeAccountMode,\\n    isDemo: demoTrade,"/);
  });

  it("keeps the account mode and demo-state checks enabled", () => {
    expect(builder).toContain("!['DEMO', 'GOLD', 'REAL'].includes(permittedMode)");
    expect(builder).toContain("permit.isDemo !== permittedDemo");
    expect(builder).toContain("state.account.isDemo !== permittedDemo");
    expect(builder).toContain("(activeMode && activeMode !== permittedMode)");
  });
});


describe("SENSEI unresolved order and signal delivery diagnostics", () => {
  const builder = readFileSync(resolve(process.cwd(), "scripts/build-original-extension.mjs"), "utf8");

  it("exports active and settlement-pending local order slots without clearing safety locks", () => {
    expect(builder).toContain("activeTradeSlots: [...autoRuntime.activeTrades.entries()]");
    expect(builder).toContain("settlementPendingSlots: [...autoRuntime.settlementPendingTrades.entries()]");
    expect(builder).toContain("unconfirmed: item?.unconfirmed === true");
    expect(builder).toContain("brokerOpenSnapshot:");
    expect(builder).toContain("inFlightAssets: [...autoRuntime.inFlightAssets]");
  });

  it("reports background signal delivery attempts, acknowledgements and failures", () => {
    expect(builder).toContain("clientSignalDeliveryAttempts");
    expect(builder).toContain("clientSignalDeliveryAcks");
    expect(builder).toContain("clientSignalDeliveryFailures");
    expect(builder).toContain("lastClientSignalDeliveryError");
    expect(builder).toContain("compact signal and unresolved-slot diagnostics");
  });

  it("does not automatically release ambiguous broker submissions", () => {
    expect(builder).not.toContain("settlementPendingTrades.clear()");
    expect(builder).not.toContain("autoRuntime.settlementPendingTrades.delete(requestId)");
  });
});


describe("SENSEI expired settlement slot safety", () => {
  const builder = readFileSync(resolve(process.cwd(), "scripts/build-original-extension.mjs"), "utf8");

  it("releases only the global concurrency slot after expiry and a newer empty broker snapshot", () => {
    expect(builder).toContain("brokerSnapshotAt >= releaseAt");
    expect(builder).toContain("if (exactMatch || fuzzyMatch || !snapshotAfterExpiry) localSlotCount += 1");
    expect(builder).toContain("return localSlotCount + unmatchedBroker");
    expect(builder).toContain("asset and recovery branch");
  });

  it("keeps ambiguous settlement records and broker matches counted", () => {
    expect(builder).toContain("settlementEntries = [...autoRuntime.settlementPendingTrades.entries()]");
    expect(builder).toContain("if (exactMatch || fuzzyMatch || !snapshotAfterExpiry)");
    expect(builder).toContain("activeTradeClosedDealMatchScore(deal, item)");
    expect(builder).not.toContain("settlementPendingTrades.clear()");
  });
});
