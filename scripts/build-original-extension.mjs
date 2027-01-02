import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(process.env.SOURCE_DIR || "source");
const apiRaw = String(process.env.SENSEI_API_BASE || "").trim();
if (!apiRaw) throw new Error("SENSEI_API_BASE is required; set it to the deployed SENSEI Worker HTTPS origin.");
const api = new URL(apiRaw);
if (api.protocol !== "https:" || api.username || api.password || api.search || api.hash || api.pathname !== "/") {
  throw new Error("SENSEI_API_BASE must be a clean HTTPS origin, for example https://your-worker.workers.dev");
}
const apiBase = api.origin;
const apiHost = api.hostname;
const wsBase = "wss://" + apiHost + "/api/stream";

function read(name) { return fs.readFileSync(path.join(root, name), "utf8"); }
function write(name, value) { fs.writeFileSync(path.join(root, name), value); }
function replaceRequired(source, from, to, label) {
  // Idempotent: accept the exact SENSEI target fragment when the supplied 2.2.46 source already has it.
  if (source.includes(to)) return source;
  if (!source.includes(from)) throw new Error("Source contract changed; cannot safely patch: " + label);
  return source.replace(from, to);
}

function replaceKnownConstant(source, name, allowedValues, replacement, label) {
  const pattern = new RegExp("const\\s+" + name + "\\s*=\\s*(['\"])(.*?)\\1\\s*;");
  const match = source.match(pattern);
  if (!match || !allowedValues.includes(match[2])) {
    const context = source.split(String.fromCharCode(10)).filter((line) => line.includes(name)).slice(0, 5).join(" | ");
    throw new Error("Source contract changed; cannot safely patch " + label + ". Found: " + (context || "no declaration"));
  }
  return source.replace(pattern, "const " + name + " = '" + replacement + "';");
}

// Pin the dedicated SENSEI OTC engine to 5s entry/5s expiry on closed candles.
let senseiOtcProfile = read("content.js");
senseiOtcProfile = replaceRequired(senseiOtcProfile,
  "  function effectiveProfilePeriodForStrategy(strategyId, requestedPeriod = 60, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();",
  "  function effectiveProfilePeriodForStrategy(strategyId, requestedPeriod = 60, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();\n    if (id === 'custom-sensei-otc-sma-stoch') return 5;",
  "SENSEI OTC 5s entry profile");
senseiOtcProfile = replaceRequired(senseiOtcProfile,
  "    const strategyId = primaryStrategyIdFromAuto(auto, signal);\n    if (isConstructorStrategy(strategyId)) {",
  "    const strategyId = primaryStrategyIdFromAuto(auto, signal);\n    if (strategyId === 'custom-sensei-otc-sma-stoch') return 5;\n    if (isConstructorStrategy(strategyId)) {",
  "SENSEI OTC 5s expiry profile");
senseiOtcProfile = replaceRequired(senseiOtcProfile,
  "  function strategyCandleOffsetForAuto(strategyId, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();",
  "  function strategyCandleOffsetForAuto(strategyId, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();\n    if (id === 'custom-sensei-otc-sma-stoch') return -1;",
  "SENSEI OTC closed-candle profile");
write("content.js", senseiOtcProfile);

// Keep the supplied original UI, dashboard, content UI and page bridge intact.
// Only re-point network clients and disable third-party-only integrations.
let server = read("server-client.js");
{
  const apiBasePattern = /const\s+API_BASE\s*=\s*(['"])(https:\/\/[^'"]+)\1\s*;/;
  const match = server.match(apiBasePattern);
  const allowedOrigins = new Set([
    "https://api.pockettraderobot.online",
    "https://sensei-market.ivanrayspocket.workers.dev"
  ]);
  if (!match || !allowedOrigins.has(match[2].replace(/\/$/, ""))) {
    const context = server.split(String.fromCharCode(10)).filter((line) => /API_BASE/.test(line)).slice(0, 5).join(" | ");
    throw new Error("Source contract changed; cannot safely patch API origin. Found: " + (context || "no API_BASE declaration"));
  }
  server = server.replace(apiBasePattern, "const API_BASE = '" + apiBase + "';");
}
{
  const adminPattern = /const\s+ADMIN_URL\s*=\s*(['"])(https:\/\/[^'"]+)\1\s*;/;
  const match = server.match(adminPattern);
  const allowedAdminHosts = new Set(["admin.pockettraderobot.online", "api.pockettraderobot.online", "sensei-market.ivanrayspocket.workers.dev", apiHost]);
  if (!match || !allowedAdminHosts.has(new URL(match[2]).hostname.toLowerCase())) {
    const context = server.split(String.fromCharCode(10)).filter((line) => /ADMIN_URL/.test(line)).slice(0, 5).join(" | ");
    throw new Error("Source contract changed; cannot safely patch admin origin. Found: " + (context || "no ADMIN_URL declaration"));
  }
  server = server.replace(adminPattern, "const ADMIN_URL = '" + apiBase + "';");
}
server = replaceKnownConstant(server, "SUPPORT_URL", ["https://t.me/TradeRobotSoftwareSupport", "https://t.me/senseiwip"], "https://t.me/senseiwip", "support URL");
server = replaceKnownConstant(server, "PRIVACY_URL", ["https://api.pockettraderobot.online/privacy/pocket-trade-robot-pc", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#privacy"], "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#privacy", "privacy notice URL");
server = replaceKnownConstant(server, "TERMS_URL", ["https://api.pockettraderobot.online/terms", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#terms"], "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#terms", "terms URL");
server = replaceKnownConstant(server, "RISK_URL", ["https://api.pockettraderobot.online/risk", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#risk"], "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#risk", "risk URL");
server = replaceKnownConstant(server, "AFFILIATE_DISCLOSURE_URL", ["https://api.pockettraderobot.online/affiliate-disclosure", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#affiliate"], "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#affiliate", "affiliate notice URL");
server = replaceKnownConstant(server, "DEFAULT_WS_URL", ["wss://ws.pockettraderobot.online/ws/v1/signals", "wss://sensei-market.ivanrayspocket.workers.dev/api/stream", wsBase], wsBase, "WebSocket fallback");
if (!server.includes("const bases = [API_BASE];")) {
  server = replaceRequired(server,
    "const bases = [API_BASE, 'https://ws.pockettraderobot.online'];",
    "const bases = [API_BASE];",
    "API fallback list");
}
server = replaceRequired(server,
  "if (url.protocol === 'wss:' && url.hostname.toLowerCase() === 'ws.pockettraderobot.online') {",
  "if (url.protocol === 'wss:' && url.hostname.toLowerCase() === '" + apiHost + "') {",
  "WebSocket host allowlist");
server = replaceRequired(server,
  "if (!rawWs.startsWith('wss://ws.pockettraderobot.online/')) throw new Error('Недопустимый адрес WebSocket');",
  "if (!rawWs.startsWith('wss://" + apiHost + "/')) throw new Error('Недопустимый адрес WebSocket');",
  "WebSocket ticket validation");
server = replaceRequired(server,
  "const REMOTE_CONTROL_URL = 'https://remote.pockettraderobot.online';\nconst REMOTE_API_BASE = 'https://remote.pockettraderobot.online';",
  "const REMOTE_CONTROL_URL = API_BASE;\nconst REMOTE_API_BASE = API_BASE;",
  "remote API origins");
server = replaceRequired(server,
  "const CURRENT_AFFILIATE_REGISTRATION_URL = 'https://u3.shortink.io/register?utm_campaign=863136&utm_source=affiliate&utm_medium=sr&a=2ZMIhcmXbAnA1h&al=1791102&ac=softwaretraffic&cid=976392';",
  "const CURRENT_AFFILIATE_REGISTRATION_URL = '';",
  "third-party affiliate URL");
server = replaceRequired(server, "const CURRENT_AFFILIATE_CAMPAIGN_ID = '863136';", "const CURRENT_AFFILIATE_CAMPAIGN_ID = '';", "affiliate campaign id");
server = replaceRequired(server, "const CURRENT_AFFILIATE_CODE = '2ZMIhcmXbAnA1h';", "const CURRENT_AFFILIATE_CODE = '';", "affiliate code");
server = server.replaceAll("wss://ws.pockettraderobot.online/ws/v1/signals", wsBase);
server = server.replaceAll("admin.pockettraderobot.online", apiHost);
server = server.replaceAll("remote.pockettraderobot.online", apiHost);
write("server-client.js", server);

// Replace old vendor legal-page links in visible UI with the SENSEI notice.
for (const name of ["background.js", "content.js", "page-bridge.js", "server-client.js", "dashboard.html", "dashboard.css", "dashboard.js", "i18n.js", "i18n-bundled.js", "vpn-required.html", "vpn-required.js", "_locales/ru/messages.json", "_locales/en/messages.json", "_locales/es/messages.json", "_locales/hi/messages.json", "_locales/ar/messages.json"]) {
  let ui = read(name);
  ui = ui.replace(/Pocket[\s_-]+TRADE[\s_-]+ROBOT/gi, "SENSEI");
  write(name, ui);
}
let bridge = read("page-bridge.js");
const requiredGoldExecutionEvents = ["gold_open_trade", "successgold_open_trade", "failgold_open_trade", "updateGoldClosedDeals"];
const missingGoldExecutionEvents = requiredGoldExecutionEvents.filter((event) => !bridge.includes(event));
if (missingGoldExecutionEvents.length) {
  throw new Error("Unsafe extension source: missing broker-confirmed GOLD execution/settlement events: " + missingGoldExecutionEvents.join(", ") + ". Do not package this source as a GOLD-capable SENSEI build.");
}
bridge = bridge.replaceAll("api.pockettraderobot.online", apiHost);
if (!bridge.includes("/api/v1/trading/consume")) {
  throw new Error("Source contract changed; MAIN-world execution consume endpoint not found");
}
const permitAcceptedMarker = "      if (permit?.ok !== true) throw new Error('Сервер вернул некорректное разрешение сделки');";
const accountBoundPermitGuard = permitAcceptedMarker + "\n" +
  "      const permittedMode = String(permit.accountMode || '').toUpperCase();\n" +
  "      const activeMode = String(state.account.accountMode || state.account.mode || '').toUpperCase();\n" +
  "      const permittedDemo = permittedMode === 'DEMO';\n" +
  "      if (!['DEMO', 'GOLD', 'REAL'].includes(permittedMode) || String(permit.pocketUid ?? '').trim() !== String(state.account.uid ?? '').trim() || permit.isDemo !== permittedDemo || state.account.isDemo !== permittedDemo || (activeMode && activeMode !== permittedMode)) throw new Error('SENSEI: режим или UID счёта изменился либо не совпадает с разрешением сервера. Сделка не отправлена.');";
if (bridge.includes(permitAcceptedMarker)) {
  bridge = replaceRequired(bridge, permitAcceptedMarker, accountBoundPermitGuard, "account-bound DEMO/GOLD/REAL broker execution guard");
} else {
  const existingGuardMarkers = ["permit.pocketUid", "state.account.uid", "permit.isDemo", "state.account.isDemo", "'GOLD'", "'REAL'", "activeMode"];
  const missingGuardMarkers = existingGuardMarkers.filter((marker) => !bridge.includes(marker));
  if (missingGuardMarkers.length) {
    const context = bridge.split(String.fromCharCode(10)).filter((line) => /permit|accountMode|isDemo|pocketUid|account\\.uid/.test(line)).slice(0, 30).join(" | ");
    throw new Error("Cannot verify or safely insert account-bound permit guard. Missing: " + missingGuardMarkers.join(", ") + ". Context: " + (context || "no account guard markers"));
  }
}
// GOLD is a distinct Pocket account mode even though Pocket reports isDemo=0.
bridge = replaceRequired(bridge,
  "  function socketAccountIdentity(socket) {",
  `  function inferAccountMode(auth, socketUrl = '', currencyRaw = null) {
    const context = String(location.pathname || '') + ' ' + String(socketUrl || '');
    // Gold has a dedicated Pocket cabinet. isDemo=0 alone is not enough to call it REAL.
    if (context.toLowerCase().includes('/cabinet/g-trading')) return 'GOLD';
    const raw = findDeep(auth, ['accountMode','account_mode','accountType','account_type','balanceType','balance_type','walletType','wallet_type','accountName','account_name','mode']);
    const label = String(raw ?? '').trim().toLowerCase();
    if (/\\bgold\\b|\\bgolden\\b/.test(label)) return 'GOLD';
    if (/demo|practice/.test(label)) return 'DEMO';
    if (/real|live/.test(label)) return 'REAL';
    const currency = String(currencyRaw ?? findDeep(auth, ['currency','currencyCode','currency_code','accountCurrency','account_currency']) ?? '').trim().toUpperCase();
    if (currency === 'G' || currency === 'GOLD') return 'GOLD';
    const demo = inferDemoMode(auth, socketUrl);
    return demo == null ? null : demo ? 'DEMO' : 'REAL';
  }

  function socketAccountIdentity(socket) {`,
  "explicit GOLD account-mode inference");
bridge = replaceRequired(bridge,
  "    const isDemo = inferDemoMode(meta.authPayload, meta.url);\n    return { uid, isDemo, mode: isDemo == null ? null : (isDemo ? 'DEMO' : 'REAL') };",
  "    const isDemo = inferDemoMode(meta.authPayload, meta.url);\n    return { uid, isDemo, mode: inferAccountMode(meta.authPayload, meta.url, meta.lastCurrency) || (isDemo == null ? null : (isDemo ? 'DEMO' : 'REAL')) };",
  "GOLD socket identity");
bridge = replaceRequired(bridge,
  "    state.account.mode = state.account.isDemo == null ? '—' : state.account.isDemo ? 'DEMO' : 'REAL';",
  "    state.account.mode = inferAccountMode(auth, meta.url, meta.lastCurrency) || (state.account.isDemo == null ? '—' : state.account.isDemo ? 'DEMO' : 'REAL');",
  "GOLD visible account mode");
bridge = replaceRequired(bridge,
  "      const mode = demo == null ? null : demo ? 'DEMO' : 'REAL';",
  "      const mode = inferAccountMode(meta?.authPayload, meta?.url, meta?.lastCurrency) || (demo == null ? null : demo ? 'DEMO' : 'REAL');",
  "GOLD broker socket account guard");
bridge = replaceRequired(bridge,
  "inferDemoMode(previousAuth, meta.url) !== inferDemoMode(payload, meta.url)",
  "inferAccountMode(previousAuth, meta.url, meta.lastCurrency) !== inferAccountMode(payload, meta.url, meta.lastCurrency)",
  "GOLD account switch detection");
bridge = replaceRequired(bridge,
  "    if (symbolMap.has(upper)) return symbolMap.get(upper);\n    if (KNOWN_CURRENCY_CODES.has(upper)) return upper;",
  "    if (symbolMap.has(upper)) return symbolMap.get(upper);\n    if (upper === 'G') return 'G';\n    if (KNOWN_CURRENCY_CODES.has(upper)) return upper;",
  "Gold account currency normalization");
bridge = replaceRequired(bridge,
  "  const floor = ({ RUB: 100, USD: 1 })[code];",
  "  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];",
  "Gold account minimum stake");
bridge = replaceRequired(bridge,
  "  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
  "  if (!/^(?:[A-Z]{3,5}|G)$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
  "Gold account currency validation");
bridge = replaceRequired(bridge,
  "    'auth', 'successauth', 'auth/success', 'successupdateBalance', 'updateAssets',",
  "    'auth', 'successauth', 'auth/success', 'successupdateBalance', 'successgold_update_balance', 'updateGoldOpenedDeals', 'updateGoldClosedDeals', 'updateAssets',",
  "Gold broker events");
{
  const legacyGoldDiagnostic = "    if (!['successupdateBalance', 'updateStream', 'chafor', 'updateHistoryNewFast', 'successopenOrder', 'failopenOrder', 'updateAssets'].includes(event)) return;";
  const senseiGoldDiagnostic = "    if (!['successupdateBalance', 'successgold_update_balance', 'updateGoldOpenedDeals', 'updateGoldClosedDeals', 'updateStream', 'chafor', 'updateHistoryNewFast', 'successopenOrder', 'failopenOrder', 'updateAssets'].includes(event)) return;";
  if (bridge.includes(legacyGoldDiagnostic)) bridge = replaceRequired(bridge, legacyGoldDiagnostic, senseiGoldDiagnostic, "Gold diagnostic event samples");
  else {
    const requiredGoldEvents = ["'successgold_update_balance'", "'updateGoldOpenedDeals'", "'updateGoldClosedDeals'"];
    const missingGoldEvents = requiredGoldEvents.filter((eventName) => !bridge.includes(eventName));
    if (missingGoldEvents.length) throw new Error("Cannot verify GOLD diagnostic event coverage; missing: " + missingGoldEvents.join(", "));
  }
}
{
  const legacyBalanceHandler = "    if (event === 'successupdateBalance') {";
  const existingGoldProtection = ["successgold_update_balance", "goldAccount", "Do not overwrite"];
  if (bridge.includes(legacyBalanceHandler)) {
    bridge = replaceRequired(bridge,
      "    if (event === 'successupdateBalance') {\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      if (meta) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }",
      "    if (event === 'successgold_update_balance') {\n      const balance = extractBalance(payload);\n      if (meta && balance != null) {\n        meta.lastBalance = balance;\n        meta.lastBalanceAt = nowIso();\n        meta.lastCurrency = 'G';\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        state.account.mode = 'GOLD';\n        state.account.isDemo = false;\n        state.account.currency = 'G';\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n      }\n    }\n\n    if (event === 'successupdateBalance') {\n      const goldAccount = state.account.mode === 'GOLD'\n        || inferAccountMode(meta?.authPayload, meta?.url, meta?.lastCurrency) === 'GOLD';\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      // The generic wallet reports zero on the Gold cabinet. Do not overwrite\n      // successgold_update_balance with that unrelated zero.\n      if (meta && !goldAccount) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket && !goldAccount) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }",
      "Gold balance event and generic-zero protection");
  } else {
    const missing = existingGoldProtection.filter((marker) => !bridge.includes(marker));
    if (missing.length) throw new Error("Cannot verify GOLD balance isolation; missing: " + missing.join(", "));
  }
}

write("page-bridge.js", bridge);

let background = read("background.js");
background = replaceRequired(background,
  `async function notifySignalSubscribers(message, { controllerOnly = false } = {}) {
  const controllerId = selectSignalController();
  const tabIds = controllerOnly ? (controllerId ? [controllerId] : []) : [...signalSubscriptions.keys()];
  await Promise.all(tabIds.map((tabId) => chrome.tabs.sendMessage(tabId, message).catch(() => null)));
}`,
  `async function notifySignalSubscribers(message, { controllerOnly = false } = {}) {
  const controllerId = selectSignalController();
  const tabIds = controllerOnly ? (controllerId ? [controllerId] : []) : [...signalSubscriptions.keys()];
  const results = await Promise.all(tabIds.map(async (tabId) => {
    try {
      const response = await chrome.tabs.sendMessage(tabId, message);
      return { tabId, ok: true, response: response ?? null };
    } catch (error) {
      return { tabId, ok: false, error: String(error?.message || error || 'tabs_send_message_failed') };
    }
  }));
  if (message?.type === 'PT_SERVER_SIGNAL') {
    const ack = results.find((item) => item.ok && item.response?.ok === true);
    const errors = results.filter((item) => !item.ok).map((item) => item.error);
    persistSignalDiagnostics({
      clientSignalDeliveryAttempts: Math.max(0, Number(signalDiagnostics.clientSignalDeliveryAttempts) || 0) + 1,
      clientSignalDeliveryAcks: Math.max(0, Number(signalDiagnostics.clientSignalDeliveryAcks) || 0) + (ack ? 1 : 0),
      clientSignalDeliveryFailures: Math.max(0, Number(signalDiagnostics.clientSignalDeliveryFailures) || 0) + (ack ? 0 : 1),
      lastClientSignalDeliveryAt: new Date().toISOString(),
      lastClientSignalDeliveryTabId: controllerId || null,
      lastClientSignalDeliveryError: ack ? null : (errors.join('; ').slice(0, 500) || (tabIds.length ? 'content_script_did_not_acknowledge_signal' : 'no_signal_controller_tab')),
      lastClientSignalDeliveryResponse: ack ? JSON.stringify(ack.response).slice(0, 500) : null
    });
  }
  return results;
}`,
  "acknowledged SENSEI server-signal delivery");
background = replaceRequired(background,
  `        case 'PT_SIGNAL_SUBSCRIBE': {`,
  `        case 'PT_GET_SIGNAL_DELIVERY_DIAGNOSTICS': {
          sendResponse({
            ok: true,
            diagnostics: {
              clientSignalDeliveryAttempts: Number(signalDiagnostics.clientSignalDeliveryAttempts) || 0,
              clientSignalDeliveryAcks: Number(signalDiagnostics.clientSignalDeliveryAcks) || 0,
              clientSignalDeliveryFailures: Number(signalDiagnostics.clientSignalDeliveryFailures) || 0,
              lastClientSignalDeliveryAt: signalDiagnostics.lastClientSignalDeliveryAt || null,
              lastClientSignalDeliveryTabId: signalDiagnostics.lastClientSignalDeliveryTabId || null,
              lastClientSignalDeliveryError: signalDiagnostics.lastClientSignalDeliveryError || null,
              lastClientSignalDeliveryResponse: signalDiagnostics.lastClientSignalDeliveryResponse || null,
              backgroundSignalMessagesReceived: Number(signalDiagnostics.signals) || 0,
              controllerTabId: selectSignalController()
            }
          });
          return;
        }
        case 'PT_SIGNAL_SUBSCRIBE': {`,
  "signal delivery diagnostics message");

background = replaceRequired(background,
  `function isDemoBridgeState(state) {
  const account = state?.account || {};
  return account.isDemo === true || String(account.mode || '').toUpperCase() === 'DEMO';
}`,
  `function accountModeBridgeState(state) {
  const mode = String(state?.account?.mode || '').trim().toUpperCase();
  if (['DEMO', 'GOLD', 'REAL'].includes(mode)) return mode;
  return state?.account?.isDemo === true ? 'DEMO' : null;
}

function isDemoBridgeState(state) {
  return accountModeBridgeState(state) === 'DEMO';
}`,
  "background GOLD account-mode helper");
background = replaceRequired(background,
  "accountMode: isDemoBridgeState(bridgeState) ? 'DEMO' : 'REAL',",
  "accountMode: accountModeBridgeState(bridgeState) || 'UNKNOWN',",
  "background current account mode");
background = replaceRequired(background,
  "  const bridgeState = await currentBridgeState();\n  const demoTrade = isDemoPayload(payload, bridgeState);",
  `  const bridgeState = await currentBridgeState();
  const activeAccountMode = accountModeBridgeState(bridgeState);
  const requestedAccountMode = String(payload.accountMode || '').trim().toUpperCase();
  if (!activeAccountMode || (requestedAccountMode && requestedAccountMode !== activeAccountMode)) {
    return { ok: false, allowed: false, requestId, reason: 'ACCOUNT_MODE_INVALID', error: 'Режим счёта не подтверждён или изменился. Сделка не отправлена.' };
  }
  const demoTrade = activeAccountMode === 'DEMO';`,
  "background permit GOLD mode validation");
background = replaceRequired(background,
  "accountMode: demoTrade ? 'DEMO' : 'REAL',",
  "accountMode: activeAccountMode,",
  "background permit account mode");
background = replaceRequired(background,
  "  const demoTrade = activeAccountMode === 'DEMO';",
  "  const demoTrade = activeAccountMode === 'DEMO';\n  if (activeAccountMode === 'REAL' && access.realTradingAllowed !== true) return { ok: false, allowed: false, requestId, reason: 'REAL_TRADING_REQUIRES_DEPOSIT', error: humanReason('REAL_TRADING_REQUIRES_DEPOSIT'), ...access };\n  const accountUid = String(bridgeState?.account?.uid ?? '').trim();\n  if (!accountUid) return { ok: false, allowed: false, requestId, reason: 'ACCOUNT_UID_MISSING', error: 'UID торгового счёта не подтверждён. Сделка не отправлена.' };",
  "background permit exact account UID presence");
background = replaceRequired(background,
  "    accountMode: activeAccountMode,\n    isDemo: demoTrade,",
  "    accountUid,\n    accountMode: activeAccountMode,\n    isDemo: demoTrade,",
  "server permit exact Pocket UID binding");

background = background.replace("Dedicated read-only candle bridge. The current Caddy configuration uses\n// cache.pockettraderobot.online; the historical \"cashe\" hostname remains a fallback.", "SENSEI build disables the original third-party candle bridge.");
background = replaceRequired(background,
  "'https://cache.pockettraderobot.online',\n  'https://cashe.pockettraderobot.online'",
  "",
  "third-party candle cache hosts");
background = replaceRequired(background,
  "const PT_CACHE_BRIDGE_API_KEY = '0148fd3d1c769b7b85043c3d1484f87fe0bb82f915b055470f7e08333d8a4e7c';",
  "const PT_CACHE_BRIDGE_API_KEY = '';",
  "third-party cache credential");
background = background.replaceAll("'wss://ws.pockettraderobot.online/ws/v1/signals'", "'" + wsBase + "'");
write("background.js", background);

let content = read("content.js");
content = replaceRequired(content,
  "  function effectiveProfilePeriodForStrategy(strategyId, requestedPeriod = 60, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();",
  "  function effectiveProfilePeriodForStrategy(strategyId, requestedPeriod = 60, auto = settings.autoTrade || {}) {\n    const id = String(strategyId || '').trim();\n    if (id === 'custom-sensei-otc-sma-stoch') return 5;",
  "SENSEI OTC strategy fixed 5s entry period");
content = replaceRequired(content,
  "  function effectiveProfileExpirationForAuto(auto, signal = null, asset = null) {\n    const strategyId = primaryStrategyIdFromAuto(auto, signal);",
  "  function effectiveProfileExpirationForAuto(auto, signal = null, asset = null) {\n    const strategyId = primaryStrategyIdFromAuto(auto, signal);\n    if (strategyId === 'custom-sensei-otc-sma-stoch') return 5;",
  "SENSEI OTC strategy fixed 5s execution expiry");
const slotFunctionStart = content.indexOf("  function openRobotTradeSlotCount(");
const slotFunctionEnd = content.indexOf("\n  function autoTradeSlotState(", slotFunctionStart);
if (slotFunctionStart < 0 || slotFunctionEnd <= slotFunctionStart) {
  throw new Error("Source contract changed; cannot safely patch: expired settlement slot reconciliation");
}
const originalSlotFunction = content.slice(slotFunctionStart, slotFunctionEnd);
const reconciledSlotFunction = `  function openRobotTradeSlotCount(auto = settings.autoTrade || {}) {
    const brokerOpenDeals = mergedRobotOpenDeals(auto);
    const activeEntries = [...autoRuntime.activeTrades.entries()];
    const settlementEntries = [...autoRuntime.settlementPendingTrades.entries()];
    const localEntries = [...activeEntries, ...settlementEntries];
    const localKeys = new Set();
    for (const [requestId, item] of localEntries) {
      const requestKey = meaningfulAutoRequestId(requestId || item?.requestId);
      const dealKey = String(item?.dealId || '').trim();
      if (requestKey) localKeys.add('request:' + requestKey);
      if (dealKey) localKeys.add('deal:' + dealKey);
    }

    // A settlement lock remains attached to its asset and recovery branch, but
    // it must not occupy a global simultaneous-trade slot forever. Release only
    // the global slot after the expected expiry AND a newer authoritative broker
    // open-deal snapshot confirms that no matching deal remains open.
    const brokerSnapshotAt = Date.parse(latestState?.trades?.lastOpenSnapshotAt || '');
    let localSlotCount = activeEntries.length;
    for (const [requestId, item] of settlementEntries) {
      const requestKey = meaningfulAutoRequestId(requestId || item?.requestId);
      const dealKey = String(item?.dealId || '').trim();
      const exactMatch = brokerOpenDeals.some((deal) => {
        const dealRequestId = meaningfulAutoRequestId(deal?.requestId);
        const brokerDealId = String(deal?.id || deal?.dealId || '').trim();
        return (requestKey && dealRequestId === requestKey) || (dealKey && brokerDealId === dealKey);
      });
      const fuzzyMatch = !exactMatch && brokerOpenDeals.some((deal) => activeTradeClosedDealMatchScore(deal, item) != null);
      const releaseAt = Number(item?.releaseAt || 0);
      const snapshotAfterExpiry = releaseAt > 0 && Number.isFinite(brokerSnapshotAt) && brokerSnapshotAt >= releaseAt;
      if (exactMatch || fuzzyMatch || !snapshotAfterExpiry) localSlotCount += 1;
    }

    let unmatchedBroker = 0;
    for (const deal of brokerOpenDeals) {
      const requestId = meaningfulAutoRequestId(deal?.requestId);
      const dealId = String(deal?.id || deal?.dealId || '').trim();
      const exact = (requestId && localKeys.has('request:' + requestId)) || (dealId && localKeys.has('deal:' + dealId));
      const fuzzy = !exact && localEntries.some(([, item]) => activeTradeClosedDealMatchScore(deal, item) != null);
      if (!exact && !fuzzy) unmatchedBroker += 1;
    }
    return localSlotCount + unmatchedBroker;
  }`;
content = replaceRequired(content, originalSlotFunction, reconciledSlotFunction, "expired settlement slot reconciliation");
content = replaceRequired(content,
  "    // The official transport runs in the service worker and previously bypassed",
  "    if (accountMode === 'GOLD') throw new Error('Счёт GOLD требует подтверждённого WebSocket терминала Pocket Option; официальный DEMO/REAL транспорт для GOLD не используется.');\n\n    // The official transport runs in the service worker and previously bypassed",
  "prevent GOLD from being routed to official DEMO/REAL wallets");
content = replaceRequired(content,
  "payload: { requestId: signalId, source: 'autotrade', asset, strategyId, action, amount, duration, period: executionPeriod, analysisPeriod: executionPeriod, accountMode:",
  "payload: { requestId: signalId, executionDeadlineMs: executionSignal?.executionDeadlineMs ?? null, source: 'autotrade', asset, strategyId, action, amount, duration, period: executionPeriod, analysisPeriod: executionPeriod, accountMode:",
  "bounded server signal deadline on permit request");
content = replaceRequired(content,
  "        executionTicket: permission.executionTicket,\n        asset,",
  "        executionTicket: permission.executionTicket,\n        executionDeadlineMs: executionSignal?.executionDeadlineMs ?? null,\n        asset,",
  "bounded server signal deadline on broker execution");
content = replaceRequired(content,
  `          case 'PO_GET_DIAGNOSTICS':
            sendResponse({
              ok: true,
              diagnostics: {
                ...(latestState || {}),
                autoExecutionDiagnostics: {`,
  `          case 'PO_GET_DIAGNOSTICS': {
            const backgroundSignalDelivery = await safeRuntimeMessage({ type: 'PT_GET_SIGNAL_DELIVERY_DIAGNOSTICS' }, 3500)
              .catch((error) => ({ ok: false, error: String(error?.message || error) }));
            sendResponse({
              ok: true,
              diagnostics: {
                ...(latestState || {}),
                backgroundSignalDelivery: backgroundSignalDelivery?.diagnostics || { ok: false, error: backgroundSignalDelivery?.error || 'diagnostics_unavailable' },
                autoExecutionDiagnostics: {
                  activeTradeSlots: [...autoRuntime.activeTrades.entries()].map(([requestId, item]) => ({
                    requestId, asset: item?.asset || null, action: item?.action || null,
                    amount: item?.amount ?? null, duration: item?.duration ?? null,
                    unconfirmed: item?.unconfirmed === true, dealId: item?.dealId || null,
                    openedAt: item?.openedAt || null, releaseAt: item?.releaseAt || null,
                    ageMs: Math.max(0, Date.now() - Number(item?.openedAt || Date.now()))
                  })),
                  settlementPendingSlots: [...autoRuntime.settlementPendingTrades.entries()].map(([requestId, item]) => ({
                    requestId, asset: item?.asset || null, action: item?.action || null,
                    amount: item?.amount ?? null, duration: item?.duration ?? null,
                    unconfirmed: item?.unconfirmed === true, dealId: item?.dealId || null,
                    openedAt: item?.openedAt || null, pendingSince: item?.pendingSince || null
                  })),
                  inFlightAssets: [...autoRuntime.inFlightAssets],
                  brokerOpenSnapshot: {
                    at: latestState?.trades?.lastOpenSnapshotAt || null,
                    count: Number(latestState?.trades?.lastOpenSnapshotCount) || 0
                  },`,
  "signal delivery diagnostics export");
content = replaceRequired(content,
  `              }
            });
            return;
          default:
            sendResponse({ ok: false, error: 'UNKNOWN_MESSAGE' });`,
  `              }
            });
            return;
          }
          default:
            sendResponse({ ok: false, error: 'UNKNOWN_MESSAGE' });`,
  "diagnostics block closing contract");

content = replaceRequired(content,
  "if (!latestState?.connection?.connected || !account?.uid || !['DEMO','REAL'].includes(accountMode)) throw new Error('Счёт DEMO/REAL не подтверждён');",
  "if (!latestState?.connection?.connected || !account?.uid || !['DEMO','GOLD','REAL'].includes(accountMode)) throw new Error('Счёт DEMO/GOLD/REAL не подтверждён');",
  "GOLD trade command account mode");
content = replaceRequired(content,
  "enabled: true,\n    baseUrl: 'https://cache.pockettraderobot.online'",
  "enabled: false,\n    baseUrl: ''",
  "third-party candle cache client");
content = replaceRequired(content,
  "  const floor = ({ RUB: 100, USD: 1 })[code];",
  "  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];",
  "Gold account minimum stake");
content = replaceRequired(content,
  "  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
  "  if (!/^(?:[A-Z]{3,5}|G)$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
  "Gold account currency validation");
write("content.js", content);

// Surface signal delivery and unresolved broker-confirmation locks in the compact
// diagnostic header, so a phone-only user does not need to inspect the large JSON.
let dashboard = read("dashboard.js");
dashboard = replaceRequired(dashboard,
  "function autoStrategyExecutionProfile(strategyId, auto = settings.autoTrade || {}) {\n  const id = String(strategyId || '').trim();",
  "function autoStrategyExecutionProfile(strategyId, auto = settings.autoTrade || {}) {\n  const id = String(strategyId || '').trim();\n  if (id === 'custom-sensei-otc-sma-stoch') return { strategyId: id, custom: true, period: 5, duration: 5, candleOffset: -1, candleMode: 'closed', cooldown: 0 };",
  "SENSEI OTC strategy mobile profile 15s trend/5s entry and expiry");
dashboard = replaceRequired(dashboard,
  "    `Получено сигналов клиентом: ${diagnosticText(diagnostic.state?.autoExecutionDiagnostics?.decisions?.received, '0')}`,",
  [
    "    `Получено сигналов клиентом: ${diagnosticText(diagnostic.state?.autoExecutionDiagnostics?.decisions?.received, '0')}`,",
    "    `Сигналов принято фоновым ядром: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.backgroundSignalMessagesReceived, '0')}`,",
    "    `Попыток доставки во вкладку: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.clientSignalDeliveryAttempts, '0')}`,",
    "    `Подтверждений вкладки: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.clientSignalDeliveryAcks, '0')}`,",
    "    `Ошибок доставки во вкладку: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.clientSignalDeliveryFailures, '0')}`,",
    "    `Последняя ошибка доставки: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.lastClientSignalDeliveryError)}`,",
    "    `Ответ вкладки на последний сигнал: ${diagnosticText(diagnostic.state?.backgroundSignalDelivery?.lastClientSignalDeliveryResponse)}`",
    "    `Активных локальных заявок: ${diagnosticText(diagnostic.state?.autoExecutionDiagnostics?.activeTradeSlots?.length, '0')}`,",
    "    `Заявок в ожидании сверки: ${diagnosticText(diagnostic.state?.autoExecutionDiagnostics?.settlementPendingSlots?.length, '0')}`,",
    "    `Активов в процессе исполнения: ${diagnosticText(diagnostic.state?.autoExecutionDiagnostics?.inFlightAssets?.length, '0')}`,",
    "    `Результат последней заявки: ${diagnosticText(diagnostic.tradeTelemetry?.lastTradeResult?.status)}`",
    "    `Ошибка последней заявки: ${diagnosticText(diagnostic.tradeTelemetry?.lastTradeResult?.error)}`"
  ].join(String.fromCharCode(10)),
  "compact signal and unresolved-slot diagnostics");
write("dashboard.js", dashboard);

 // GOLD is a broker-specific wallet code. Keep the same validated code and
// minimum in the dashboard and partner execution client as in the page bridge.
for (const name of ["dashboard.js", "pocket-partners-client.js"]) {
  let source = read(name);
  source = replaceRequired(source,
    "  const floor = ({ RUB: 100, USD: 1 })[code];",
    "  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];",
    name + " GOLD minimum");
  source = replaceRequired(source,
    "  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
    "  if (!/^(?:[A-Z]{3,5}|G)$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };",
    name + " GOLD currency validation");
  write(name, source);
}


for (const name of ["_locales/ru/messages.json", "_locales/en/messages.json", "_locales/es/messages.json", "_locales/hi/messages.json", "_locales/ar/messages.json"]) {
  let locale = read(name);
  locale = locale.replace(/REAL\s*\/\s*DEMO/gi, "GOLD/REAL/DEMO");
  write(name, locale);
}

// Replace HTML-fragment branding that plain text matching cannot recognize.
let dashboardHtml = read("dashboard.html");
dashboardHtml = dashboardHtml.replace('<link rel="shortcut icon" href="favicon.ico"/>', '');
dashboardHtml = replaceRequired(dashboardHtml,
  '<div class="brand">\n<div class="logo"><span></span><i></i></div>\n<div><h1>Pocket <em>TRADE</em></h1><p>ROBOT · Pocket Option</p></div>\n</div>',
  '<div class="brand">\n<div class="logo senseiLogo"><span></span><i></i></div>\n<div><h1>SENSEI</h1><p>MARKET TERMINAL</p></div>\n</div>',
  "dashboard primary SENSEI brand");
dashboardHtml = replaceRequired(dashboardHtml,
  '<div class="miniBrand"><i></i> Pocket <em>TRADE ROBOT</em></div>',
  '<div class="miniBrand"><i></i> SENSEI</div>',
  "dashboard compact SENSEI brand");
dashboardHtml = replaceRequired(dashboardHtml,
  '<div class="remoteHeroMedia"><img src="remote-control-card.png" alt="Remote Control preview"><div class="remoteHeroMediaBadge"><span>PHONE</span><b>→</b><span>PC</span></div></div>',
  '<div class="remoteHeroMedia senseiRemoteVisual" aria-label="SENSEI Remote Control"><div class="senseiRemoteWordmark">SENSEI</div><div class="senseiRemoteTag">REMOTE CONTROL</div><div class="senseiRemoteChart"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>',
  "remove legacy remote-control artwork");
write("dashboard.html", dashboardHtml);

// Rebrand visible runtime copy in all supported locales, including mixed-case legacy labels.
// Keep broker names, service URLs, protocol identifiers, and internal storage keys unchanged.
for (const name of ["content.js", "dashboard.html", "dashboard.js", "i18n.js", "i18n-bundled.js", "vpn-required.html", "vpn-required.js"]) {
  let ui = read(name);
  ui = ui.replace(/Pocket\s*TRADE\s*ROBOT/gi, "SENSEI");
  write(name, ui);
}


const senseiArtCss = [
  ".senseiRemoteVisual{display:flex;flex-direction:column;justify-content:center;min-height:220px;padding:28px;border:1px solid rgba(37,214,255,.25);border-radius:18px;background:radial-gradient(circle at 75% 20%,rgba(142,82,255,.3),transparent 40%),linear-gradient(135deg,#061126,#0b1835);overflow:hidden}",
  ".senseiRemoteWordmark{color:#f5f7ff;font-size:clamp(28px,4vw,42px);font-weight:900;letter-spacing:.14em}",
  ".senseiRemoteTag{color:#25d6ff;font-size:10px;font-weight:800;letter-spacing:.18em;margin-top:4px}",
  ".senseiRemoteChart{display:flex;align-items:flex-end;gap:8px;height:58px;margin-top:20px}",
  ".senseiRemoteChart i{display:block;width:9%;border-radius:4px 4px 0 0;background:linear-gradient(180deg,#25d6ff,#8e52ff)}",
  ".senseiRemoteChart i:nth-child(1){height:35%}.senseiRemoteChart i:nth-child(2){height:65%}.senseiRemoteChart i:nth-child(3){height:48%}.senseiRemoteChart i:nth-child(4){height:82%}.senseiRemoteChart i:nth-child(5){height:60%}.senseiRemoteChart i:nth-child(6){height:92%}.senseiRemoteChart i:nth-child(7){height:72%}.senseiRemoteChart i:nth-child(8){height:100%}"
].join(String.fromCharCode(10));
write("dashboard.css", read("dashboard.css") + String.fromCharCode(10) + senseiArtCss);

const mobileCss = [
  "@media (max-width: 600px) {",
  "html,body{min-width:0!important;width:100%;height:100%;overflow-x:hidden!important}",
  "body{font-size:14px}",
  ".appShell{min-width:0!important;width:100%;height:100dvh;display:flex;flex-direction:column}",
  ".sidebar{display:none!important}",
  ".workspace{min-width:0;width:100%;flex:1;overflow:hidden}",
  ".header{min-width:0;min-height:0;padding:10px 12px;display:grid;grid-template-columns:1fr;gap:9px}",
  ".headerActions{width:100%;max-width:100%;flex-wrap:wrap;gap:6px}",
  ".compactNav{display:flex!important;width:100%;order:0}",
  ".compactNav select{min-width:0;width:100%;flex:1;font-size:13px;min-height:40px}",
  ".miniBrand{margin:0;font-size:13px}",
  ".header h2{font-size:20px}",
  ".content{min-width:0;width:100%;padding:10px 10px calc(22px + env(safe-area-inset-bottom));overflow-x:hidden}",
  ".view,.card,.grid,.accountGrid,.autoGrid,.builderGrid,.marketLayout,.settingsGrid,.serverPremiumGrid,.strategyGrid,.builderWorkspace,.builderSide{min-width:0!important;max-width:100%}",
  ".accountGrid,.autoGrid,.builderGrid,.marketLayout,.settingsGrid,.serverPremiumGrid,.strategyGrid,.builderWorkspace,.builderSide{display:grid;grid-template-columns:minmax(0,1fr)!important}",
  ".card{padding:13px;border-radius:13px}",
  ".sectionHead{flex-wrap:wrap}",
  ".sectionHead h3,.card h3{font-size:17px}",
  ".formGrid,.formGrid.two,.formGrid.three,.formGrid.four{grid-template-columns:minmax(0,1fr)!important}",
  "input,select,textarea,button{max-width:100%;font-size:14px}",
  "input,select,textarea{min-height:42px}",
  "button{min-height:42px;touch-action:manipulation}",
  ".tableWrap{max-width:100%;overflow-x:auto}",
  ".topUtilityBar{width:100%;flex-wrap:wrap}",
  ".languageSwitch{min-width:0;width:100%}",
  ".remoteHeroMedia{min-width:0;max-width:100%}",
  ".senseiRemoteVisual{min-height:150px;padding:22px;border:1px solid rgba(37,214,255,.25);border-radius:16px;background:radial-gradient(circle at 75% 20%,rgba(142,82,255,.3),transparent 40%),linear-gradient(135deg,#061126,#0b1835)}",
  ".senseiRemoteWordmark{color:#f5f7ff;font-size:30px;font-weight:900;letter-spacing:.14em}",
  ".senseiRemoteTag{color:#25d6ff;font-size:10px;font-weight:800;letter-spacing:.18em;margin-top:4px}",
  ".senseiRemoteChart{display:flex;align-items:flex-end;gap:7px;height:45px;margin-top:16px}",
  ".senseiRemoteChart i{display:block;width:10%;border-radius:4px 4px 0 0;background:linear-gradient(180deg,#25d6ff,#8e52ff)}",
  ".senseiRemoteChart i:nth-child(1){height:35%}.senseiRemoteChart i:nth-child(2){height:65%}.senseiRemoteChart i:nth-child(3){height:48%}.senseiRemoteChart i:nth-child(4){height:82%}.senseiRemoteChart i:nth-child(5){height:60%}.senseiRemoteChart i:nth-child(6){height:92%}.senseiRemoteChart i:nth-child(7){height:72%}.senseiRemoteChart i:nth-child(8){height:100%}",
  "}"
].join(String.fromCharCode(10));
write("dashboard.css", read("dashboard.css") + String.fromCharCode(10) + mobileCss);

// Draw a simple SENSEI monogram PNG with Node built-ins; no vendor artwork remains.
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const name = Buffer.from(type), body = Buffer.concat([name, data]);
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}
function senseiPng(size) {
  const glyph = ["01111","10000","10000","01110","00001","00001","11110"];
  const scale = Math.max(1, Math.floor(size / 16)), left = Math.floor((size - 5*scale)/2), top = Math.floor((size - 7*scale)/2);
  const rows = [];
  for (let y=0; y<size; y++) {
    const row = Buffer.alloc(1 + size*4); row[0]=0;
    for (let x=0; x<size; x++) {
      const p=1+x*4, edge=Math.min(x,y,size-1-x,size-1-y), rounded=edge>=Math.floor(size*.1)||(x-size/2)**2+(y-size/2)**2<(size*.47)**2, t=(x+y)/(2*size);
      row[p]=rounded?Math.round(5+9*t):0; row[p+1]=rounded?Math.round(13+19*t):0; row[p+2]=rounded?Math.round(35+42*t):0; row[p+3]=255;
      const gx=Math.floor((x-left)/scale), gy=Math.floor((y-top)/scale);
      if(gx>=0&&gx<5&&gy>=0&&gy<7&&glyph[gy][gx]==="1"){row[p]=80;row[p+1]=224;row[p+2]=255;}
    }
    rows.push(row);
  }
  const header=Buffer.alloc(13); header.writeUInt32BE(size,0); header.writeUInt32BE(size,4); header[8]=8; header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk("IHDR",header),pngChunk("IDAT",zlib.deflateSync(Buffer.concat(rows))),pngChunk("IEND",Buffer.alloc(0))]);
}
for (const size of [16,32,48,128,256]) fs.writeFileSync(path.join(root,"icon"+size+".png"),senseiPng(size));
for (const name of ["remote-control-card.png","favicon.ico"]) {
  const target=path.join(root,name); if(fs.existsSync(target)) fs.rmSync(target,{force:true});
}
const oldBranding=path.join(root,"branding"); if(fs.existsSync(oldBranding)) fs.rmSync(oldBranding,{recursive:true,force:true});
for (const name of fs.readdirSync(root)) {
  if (/^CWS_/i.test(name)) fs.rmSync(path.join(root,name),{recursive:true,force:true});
}
const metadataDir=path.join(root,"_metadata"); if(fs.existsSync(metadataDir)) fs.rmSync(metadataDir,{recursive:true,force:true});

const manifest = JSON.parse(read("manifest.json"));
manifest.web_accessible_resources = (manifest.web_accessible_resources || []).map(group => ({ ...group, resources: (group.resources || []).filter(name => name !== "remote-control-card.png") }));
delete manifest.update_url;
delete manifest.key;
const sourceManifestVersion = String(manifest.version || "").trim();
if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(sourceManifestVersion)) throw new Error("Source manifest version is invalid; refusing to rewrite it.");
manifest.version = sourceManifestVersion;
manifest.name = "SENSEI Pocket Terminal";
manifest.short_name = "SENSEI";
manifest.description = "SENSEI terminal for Pocket Option";
manifest.homepage_url = "https://github.com/ivanrays/sensei-market";
manifest.host_permissions = [
  "https://*.pocketoption.com/*",
  "https://*.po.trade/*",
  "wss://ws.partners-po.com/*",
  apiBase + "/*",
  "wss://" + apiHost + "/*"
];
write("manifest.json", JSON.stringify(manifest, null, 2) + "\n");

// Keep the package's manifest, page bridge, content script and service worker
// on one monotonic build so Android browsers do not treat it as a downgrade.
const SENSEI_BUILD_ID = `${manifest.version}-sensei-otc-sma100-stoch-15-5-5-20270102`;
for (const name of ["background.js", "content.js", "page-bridge.js", "server-client.js", "dashboard.js"]) {
  let source = read(name);
  source = source.replaceAll("2.1.3-account-stake-guard-20261212", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.34-account-stake-guard-20261212", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.46-gold-close-settlement-20261228", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.33-sensei-execution-buildsync-20261226", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.32-account-stake-guard-20261212", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.32-account-stake-guard", SENSEI_BUILD_ID);
  write(name, source);
}

const remaining = [];
for (const name of ["server-client.js", "page-bridge.js", "background.js", "content.js", "manifest.json"]) {
  const text = read(name);
  for (const host of [
    "api.pockettraderobot.online",
    "ws.pockettraderobot.online",
    "remote.pockettraderobot.online",
    "cache.pockettraderobot.online",
    "cashe.pockettraderobot.online"
  ]) {
    if (text.includes(host)) remaining.push(name + ": " + host);
  }
}
if (remaining.length) throw new Error("Vendor network host remains in runtime files: " + remaining.join(", "));

const status = [
  "SENSEI ORIGINAL EXTENSION PORT — TEST BUILD",
  "SENSEI-branded runtime UI; original trading and broker safeguards retained.",
  "SENSEI API: " + apiBase,
  "Signal WebSocket: " + wsBase,
  "Third-party cache bridge disabled; market data must use the Pocket Option page bridge until a SENSEI candle service is implemented.",
  "SENSEI strategy WebSocket adapter processes original-client market_snapshot packets and returns correlated engine_status/signal messages.",
  "Original built-in strategy IDs use explicitly labeled SENSEI approximations; the original vendor server algorithms were not included in the supplied extension archive.",
  "SENSEI OTC SMA100/Stochastic has a native server evaluator: 15s SMA100 trend, 5s Stochastic 14,3,3 trigger, fixed 5s expiry; unsupported custom engines remain disabled.",
  "Automated execution is enabled for Premium DEMO, GOLD, and REAL accounts after server-issued one-time permits, exact Pocket UID matching, and active account-mode consistency checks.",
  "Build version: " + manifest.version + "; expired settlement slots release global concurrency only after a fresh broker open-deal snapshot confirms no matching open deal; asset and recovery locks remain. Signal delivery diagnostics are retained.",
  "This archive is for integration testing only, not public distribution.",
  "Legal, risk, and affiliate disclosures are retained and displayed under the SENSEI brand."
].join("\n") + "\n";
fs.writeFileSync(path.join(root, "SENSEI_PORT_STATUS.txt"), status);
console.log("Patched original extension. API=" + apiBase + " files=" + fs.readdirSync(root).length);
