import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.env.SOURCE_DIR || "source");
const bridgePath = path.join(root, "page-bridge.js");
let bridge = fs.readFileSync(bridgePath, "utf8");
const replacements = [
  ["if (event !== 'successupdateBalance' || !meta || meta.internalScanner || !meta.authPayload) return [];",
   "if (!/balance|wallet|gold|account/i.test(String(event || '')) || !meta || meta.internalScanner || !meta.authPayload) return [];"],
  ["const allowed = /^(balance|currentBalance|accountBalance|funds|amount|money|cash|value|demoBalance|realBalance|goldBalance|gold_balance|walletBalance|wallet_balance)$/i;",
   "const allowed = /^(balance|currentBalance|accountBalance|funds|amount|money|cash|value|demoBalance|realBalance|goldBalance|gold_balance|walletBalance|wallet_balance|gold|wallet|equity|available|totalBalance|total_balance)$/i;"],
  ["found.add(path.slice(-3).join('.') + '=' + numeric);",
   "found.add(String(event || 'event').slice(0, 36) + ':' + path.slice(-3).join('.') + '=' + numeric);"],
  ["    if (event === 'successupdateBalance') {\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      if (meta) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }",
   "    const goldAccount = manualConnectionRequested\n      && socket === activeTradingSocket\n      && state.account.mode === 'GOLD'\n      && inferAccountMode(meta?.authPayload, meta?.url) === 'GOLD'\n      && String(findDeep(meta?.authPayload, ['uid','userId','user_id','id']) ?? '') === String(state.account.uid ?? '');\n    // GOLD has its own broker event. The generic successupdateBalance event can\n    // describe another wallet (often zero), so it must never overwrite Gold.\n    if (direction === 'in' && event === 'successgold_update_balance' && goldAccount) {\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      if (meta) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (balance != null) {\n        state.account.balance = balance;\n        state.account.balanceUpdatedAt = nowIso();\n      }\n      if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n    }\n    if (direction === 'in' && event === 'successupdateBalance' && !goldAccount) {\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      if (meta) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }"]
];
for (const [from, to] of replacements) {
  if (!bridge.includes(from)) throw new Error("Gold balance diagnostic patch anchor missing: " + from);
  bridge = bridge.replace(from, to);
}
fs.writeFileSync(bridgePath, bridge);

const oldId = "2.2.20-sensei-gold-balance-diag-20261226";
const newId = "2.2.22-sensei-gold-balance-fix-20261226";
for (const name of ["background.js", "content.js", "dashboard.js", "server-client.js"]) {
  const file = path.join(root, name);
  let source = fs.readFileSync(file, "utf8");
  if (!source.includes(oldId)) throw new Error("Expected build marker missing in " + name);
  fs.writeFileSync(file, source.replaceAll(oldId, newId).replaceAll("2.2.22", "2.2.22"));
}
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.version !== "2.2.22") throw new Error("Unexpected manifest version " + manifest.version);
manifest.version = "2.2.22";
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
const statusPath = path.join(root, "SENSEI_PORT_STATUS.txt");
if (fs.existsSync(statusPath)) {
  const status = fs.readFileSync(statusPath, "utf8");
  fs.writeFileSync(statusPath, status.replaceAll(oldId, newId).replaceAll("2.2.22", "2.2.22")
    .replace("Gold balance diagnostics are read-only and execution remains DEMO-only.", "Gold balance diagnostics scan authenticated Gold balance/wallet/account events read-only; execution remains DEMO-only."));
}
console.log("Applied SENSEI 2.2.22 Gold balance-event routing and account balance fix.");
