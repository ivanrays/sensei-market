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

/** Premium may use broker-verified automated execution on DEMO, GOLD, and REAL accounts. */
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


/** Reject malformed identifiers before using them in durable storage keys. */
export function isValidPremiumIdentity(pocketUid: string, installationId: string): boolean {
  return /^[A-Za-z0-9._-]{1,128}$/.test(String(pocketUid ?? "").trim())
    && /^[A-Za-z0-9._-]{1,128}$/.test(String(installationId ?? "").trim());
}

/** Constant-time comparison for the owner-only admin bearer token. */
export function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(String(left ?? ""));
  const b = new TextEncoder().encode(String(right ?? ""));
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}


/** Resolve account mode without treating GOLD as REAL or disguising it as DEMO. */
export function normalizeTradeAccountMode(accountMode: unknown, isDemo: unknown): "DEMO" | "GOLD" | "REAL" | null {
  const mode = String(accountMode ?? "").trim().toUpperCase();
  if (mode !== "DEMO" && mode !== "GOLD" && mode !== "REAL") return null;

  // Pocket Option account metadata may expose isDemo as a boolean or as
  // the numeric/string flag 1/0. Normalize only these explicit values;
  // unknown or contradictory values remain rejected.
  let demoFlag: boolean | null = null;
  if (typeof isDemo === "boolean") demoFlag = isDemo;
  else if (isDemo === 1 || isDemo === "1") demoFlag = true;
  else if (isDemo === 0 || isDemo === "0") demoFlag = false;
  else if (typeof isDemo === "string" && /^(true|false)$/i.test(isDemo.trim())) {
    demoFlag = isDemo.trim().toLowerCase() === "true";
  }

  if (demoFlag === null || demoFlag !== (mode === "DEMO")) return null;
  return mode;
}


/** GOLD is a separate broker wallet; only REAL requires the real-account entitlement. */
export function requiresRealTradingEntitlement(accountMode: unknown): boolean {
  return String(accountMode ?? "").trim().toUpperCase() === "REAL";
}
