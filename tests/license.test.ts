import { describe, expect, it } from "vitest";
import {
  buildSenseiEntitlement,
  constantTimeEqual,
  hasPremiumDevicePair,
  isValidPremiumIdentity,
  normalizeTradeAccountMode,
  requiresRealTradingEntitlement,
} from "../worker/src/license";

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

  it("rejects malformed or oversized identity values", () => {
    expect(isValidPremiumIdentity("uid_123", "device-1")).toBe(true);
    expect(isValidPremiumIdentity("uid with spaces", "device-1")).toBe(false);
    expect(isValidPremiumIdentity("uid", "../device")).toBe(false);
    expect(isValidPremiumIdentity("x".repeat(129), "device-1")).toBe(false);
  });

  it("compares admin secrets correctly", () => {
    expect(constantTimeEqual("a-long-secret-value", "a-long-secret-value")).toBe(true);
    expect(constantTimeEqual("a-long-secret-value", "a-long-secret-valuE")).toBe(false);
    expect(constantTimeEqual("short", "longer")).toBe(false);
  });

  it("enables premium autotrading entitlement for broker-verified real account modes", () => {
    expect(buildSenseiEntitlement(false).features.realTrading).toBe(false);
    expect(buildSenseiEntitlement(true).features.realTrading).toBe(true);
    expect(buildSenseiEntitlement(true).features.remoteControl).toBe(false);
  });

  it("requires the real-trading entitlement only for REAL, never for GOLD", () => {
    expect(requiresRealTradingEntitlement("DEMO")).toBe(false);
    expect(requiresRealTradingEntitlement("GOLD")).toBe(false);
    expect(requiresRealTradingEntitlement("REAL")).toBe(true);
    expect(requiresRealTradingEntitlement("gold")).toBe(false);
  });

  it("keeps DEMO, GOLD, and REAL distinct and rejects mode spoofing", () => {
    expect(normalizeTradeAccountMode("DEMO", true)).toBe("DEMO");
    expect(normalizeTradeAccountMode("GOLD", false)).toBe("GOLD");
    expect(normalizeTradeAccountMode("REAL", false)).toBe("REAL");
    expect(normalizeTradeAccountMode("GOLD", true)).toBeNull();
    expect(normalizeTradeAccountMode("REAL", true)).toBeNull();
    expect(normalizeTradeAccountMode("DEMO", false)).toBeNull();
    expect(normalizeTradeAccountMode("UNKNOWN", false)).toBeNull();
    // Pocket Option account metadata can encode isDemo as numeric/string flags.
    expect(normalizeTradeAccountMode("DEMO", 1)).toBe("DEMO");
    expect(normalizeTradeAccountMode("DEMO", "1")).toBe("DEMO");
    expect(normalizeTradeAccountMode("GOLD", 0)).toBe("GOLD");
    expect(normalizeTradeAccountMode("GOLD", "0")).toBe("GOLD");
    expect(normalizeTradeAccountMode("REAL", 0)).toBe("REAL");
    expect(normalizeTradeAccountMode("REAL", "false")).toBe("REAL");
    expect(normalizeTradeAccountMode("GOLD", 1)).toBeNull();
    expect(normalizeTradeAccountMode("DEMO", 0)).toBeNull();
    expect(normalizeTradeAccountMode("GOLD", "unknown")).toBeNull();
  });
});
