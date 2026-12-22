import { describe, expect, it } from "vitest";
import {
  buildSenseiEntitlement,
  constantTimeEqual,
  hasPremiumDevicePair,
  isValidPremiumIdentity,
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

  it("never enables real-account execution or remote control", () => {
    for (const premium of [false, true]) {
      const entitlement = buildSenseiEntitlement(premium);
      expect(entitlement.features.realTrading).toBe(false);
      expect(entitlement.features.remoteControl).toBe(false);
      expect(entitlement.premium).toBe(premium);
    }
  });
});
