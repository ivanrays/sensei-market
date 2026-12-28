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
