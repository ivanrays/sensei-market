import { describe, expect, it } from "vitest";
import { buildSenseiEntitlement, hasPremiumDevicePair, isValidPremiumIdentity, constantTimeEqual, normalizeTradeAccountMode, isTradeAccountModeConsistent, isTradeAccountUidConsistent } from "../worker/src/license";

describe("SENSEI Premium device binding", () => {
  it("requires the exact UID and installation pair", () => {
    expect(hasPremiumDevicePair("uid-1", "install-1", "uid-1:install-1")).toBe(true);
    expect(hasPremiumDevicePair("uid-1", "install-2", "uid-1:install-1")).toBe(false);
    expect(hasPremiumDevicePair("uid-2", "install-1", "uid-1:install-1")).toBe(false);
  });

  it("does not grant Premium from a UID-only or installation-only entry", () => {
    expect(hasPremiumDevicePair("uid-1", "install-1", "uid-1")).toBe(false);
    expect(hasPremiumDevicePair("uid-1", "install-1", "install-1")).toBe(false);
  });

  it("trims configured pairs and rejects empty identity fields", () => {
    expect(hasPremiumDevicePair(" uid-1 ", " install-1 ", " other:x, uid-1:install-1 ")).toBe(true);
    expect(hasPremiumDevicePair("", "install-1", ":install-1")).toBe(false);
    expect(hasPremiumDevicePair("uid-1", "", "uid-1:")).toBe(false);
  });

  it("enables Premium automated execution for broker account modes", () => {
    const premium = buildSenseiEntitlement(true);
    expect(premium.plan).toBe("PREMIUM");
    expect(premium.features.strategyTester).toBe(true);
    expect(premium.features.autoTrading).toBe(true);
    expect(premium.features.realTrading).toBe(true);
    expect(premium.features.remoteControl).toBe(false);
    const free = buildSenseiEntitlement(false);
    expect(free.plan).toBe("FREE");
    expect(free.features.strategyTester).toBe(false);
    expect(free.features.autoTrading).toBe(false);
    expect(free.features.realTrading).toBe(false);
  });
});

describe("SENSEI Premium administration safeguards", () => {
  it("accepts only safe bounded device identifiers", () => {
    expect(isValidPremiumIdentity("uid-123", "install_456")).toBe(true);
    expect(isValidPremiumIdentity("uid:123", "install-456")).toBe(false);
    expect(isValidPremiumIdentity("", "install-456")).toBe(false);
    expect(isValidPremiumIdentity("x".repeat(129), "install-456")).toBe(false);
  });

  it("compares admin secrets without early character exits", () => {
    expect(constantTimeEqual("secret-token-123", "secret-token-123")).toBe(true);
    expect(constantTimeEqual("secret-token-123", "secret-token-124")).toBe(false);
    expect(constantTimeEqual("short", "a much longer secret")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });
});


describe("trade account mode validation", () => {
  it("recognizes DEMO, GOLD, and REAL as distinct modes", () => {
    expect(normalizeTradeAccountMode("DEMO")).toBe("DEMO");
    expect(normalizeTradeAccountMode("gold")).toBe("GOLD");
    expect(normalizeTradeAccountMode("REAL")).toBe("REAL");
    expect(normalizeTradeAccountMode("UNKNOWN")).toBeNull();
  });
  it("requires isDemo to agree with the exact selected mode", () => {
    expect(isTradeAccountModeConsistent("DEMO", true)).toBe(true);
    expect(isTradeAccountModeConsistent("GOLD", false)).toBe(true);
    expect(isTradeAccountModeConsistent("REAL", false)).toBe(true);
    expect(isTradeAccountModeConsistent("GOLD", true)).toBe(false);
    expect(isTradeAccountModeConsistent("REAL", true)).toBe(false);
    expect(isTradeAccountModeConsistent("DEMO", false)).toBe(false);
    expect(isTradeAccountModeConsistent("UNKNOWN", false)).toBe(false);
    expect(isTradeAccountUidConsistent("69505075", "69505075")).toBe(true);
    expect(isTradeAccountUidConsistent("69505075", "other")).toBe(false);
    expect(isTradeAccountUidConsistent("", "69505075")).toBe(false);
  });
});
