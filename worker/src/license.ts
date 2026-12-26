export interface SenseiEntitlement {
  plan: "PREMIUM" | "FREE";
  premium: boolean;
  limits: { maxAssets: number | null; maxDailyTrades: number | null };
  features: {
    ai: boolean;
    strategyBuilder: boolean;
    basicStrategies: boolean;
    premiumStrategies: boolean;
    autoTrading: boolean;
    realTrading: boolean;
    remoteControl: false;
    strategyTester: boolean;
  };
  trial: { available: false; hours: number; automatic: false };
  registrationRequired: false;
}

/**
 * Premium identity is an exact server-side pair. A Pocket UID alone is public
 * account metadata and is not sufficient proof that a client owns that account.
 */
export function hasPremiumDevicePair(
  pocketUid: string,
  installationId: string,
  configuredPairs: string,
): boolean {
  const uid = String(pocketUid ?? "").trim();
  const installation = String(installationId ?? "").trim();
  if (!uid || !installation) return false;
  const target = uid + ":" + installation;
  return new Set(String(configuredPairs ?? "").split(",").map((value) => value.trim()).filter(Boolean)).has(target);
}

/** Premium device entitlements may execute on DEMO, GOLD, and REAL after account-bound permit validation. */
export function buildSenseiEntitlement(premium: boolean): SenseiEntitlement {
  return {
    plan: premium ? "PREMIUM" : "FREE",
    premium,
    limits: { maxAssets: premium ? null : 30, maxDailyTrades: premium ? null : 50 },
    features: {
      ai: premium,
      strategyBuilder: premium,
      basicStrategies: true,
      premiumStrategies: premium,
      autoTrading: premium,
      realTrading: premium,
      remoteControl: false,
      strategyTester: premium,
    },
    trial: { available: false, hours: 24, automatic: false },
    registrationRequired: false,
  };
}

/** Reject malformed identifiers before they are used in durable storage keys. */
export function isValidPremiumIdentity(pocketUid: string, installationId: string): boolean {
  return /^[A-Za-z0-9._-]{1,128}$/.test(String(pocketUid ?? "").trim())
    && /^[A-Za-z0-9._-]{1,128}$/.test(String(installationId ?? "").trim());
}

/** Constant-time comparison for the small admin bearer secret. */
export function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(String(left ?? ""));
  const b = new TextEncoder().encode(String(right ?? ""));
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}


export type TradeAccountMode = "DEMO" | "GOLD" | "REAL";

export function normalizeTradeAccountMode(value: unknown): TradeAccountMode | null {
  const mode = String(value ?? "").trim().toUpperCase();
  return mode === "DEMO" || mode === "GOLD" || mode === "REAL" ? mode : null;
}

export function isTradeAccountModeConsistent(mode: unknown, isDemo: unknown): boolean {
  const normalized = normalizeTradeAccountMode(mode);
  return normalized !== null && (normalized === "DEMO") === (isDemo === true);
}

export function isTradeAccountUidConsistent(accountUid: unknown, sessionUid: unknown): boolean {
  const account = String(accountUid ?? "").trim();
  const session = String(sessionUid ?? "").trim();
  return account.length > 0 && session.length > 0 && account === session;
}
