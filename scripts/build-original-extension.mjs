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
  if (!source.includes(from)) throw new Error("Source contract changed; cannot safely patch: " + label);
  return source.replace(from, to);
}

// Keep the supplied original UI, dashboard, content UI and page bridge intact.
// Only re-point network clients and disable third-party-only integrations.
let server = read("server-client.js");
server = replaceRequired(server, "const API_BASE = 'https://api.pockettraderobot.online';", "const API_BASE = '" + apiBase + "';", "API origin");
server = replaceRequired(server, "const ADMIN_URL = 'https://admin.pockettraderobot.online';", "const ADMIN_URL = '" + apiBase + "';", "admin origin");
server = replaceRequired(server, "const SUPPORT_URL = 'https://t.me/TradeRobotSoftwareSupport';", "const SUPPORT_URL = 'https://t.me/senseiwip';", "support URL");
server = replaceRequired(server, "const PRIVACY_URL = 'https://api.pockettraderobot.online/privacy/pocket-trade-robot-pc';", "const PRIVACY_URL = 'https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#privacy';", "privacy notice URL");
server = replaceRequired(server, "const TERMS_URL = 'https://api.pockettraderobot.online/terms';", "const TERMS_URL = 'https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#terms';", "terms URL");
server = replaceRequired(server, "const RISK_URL = 'https://api.pockettraderobot.online/risk';", "const RISK_URL = 'https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#risk';", "risk URL");
server = replaceRequired(server, "const AFFILIATE_DISCLOSURE_URL = 'https://api.pockettraderobot.online/affiliate-disclosure';", "const AFFILIATE_DISCLOSURE_URL = 'https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#affiliate';", "affiliate notice URL");
server = replaceRequired(server, "const DEFAULT_WS_URL = 'wss://ws.pockettraderobot.online/ws/v1/signals';", "const DEFAULT_WS_URL = '" + wsBase + "';", "WebSocket fallback");
server = replaceRequired(server,
  "const bases = [API_BASE, 'https://ws.pockettraderobot.online'];",
  "const bases = [API_BASE];",
  "API fallback list");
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
for (const name of ["content.js", "dashboard.html"]) {
  let ui = read(name);
  ui = ui.replaceAll("https://api.pockettraderobot.online/privacy/pocket-trade-robot-pc", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#privacy");
  ui = ui.replaceAll("https://api.pockettraderobot.online/terms", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#terms");
  ui = ui.replaceAll("https://api.pockettraderobot.online/risk", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#risk");
  ui = ui.replaceAll("https://api.pockettraderobot.online/affiliate-disclosure", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#affiliate");
  ui = ui.replaceAll("https://api.pockettraderobot.online/en/privacy/pocket-trade-robot-pc", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#privacy");
  ui = ui.replaceAll("https://api.pockettraderobot.online/en/terms", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#terms");
  ui = ui.replaceAll("https://api.pockettraderobot.online/en/affiliate-disclosure", "https://github.com/ivanrays/sensei-market/blob/pocket-trade-robot-port/docs/LEGAL_NOTICE.md#affiliate");
  write(name, ui);
}

let bridge = read("page-bridge.js");
bridge = replaceRequired(bridge,
  "fetch('https://api.pockettraderobot.online/api/v1/trading/consume',",
  "fetch('" + apiBase + "/api/v1/trading/consume',",
  "MAIN-world execution consume");
bridge = replaceRequired(bridge,
  "    if (state.account.isDemo == null) throw new Error('Не удалось определить режим счёта DEMO/REAL. Переключите счёт в терминале и подключитесь повторно.');",
  "    const permittedMode = String(permit.accountMode || '').toUpperCase();\n    const activeMode = String(state.account.accountMode || state.account.mode || '').toUpperCase();\n    const permittedDemo = permittedMode === 'DEMO';\n    if (!['DEMO', 'GOLD', 'REAL'].includes(permittedMode) || permit.pocketUid !== String(state.account.uid) || permit.isDemo !== permittedDemo || state.account.isDemo !== permittedDemo || (activeMode && activeMode !== permittedMode)) throw new Error('SENSEI: режим или UID счёта изменился либо не совпадает с разрешением сервера. Сделка не отправлена.');",
  "account-bound DEMO/GOLD/REAL broker execution guard");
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
bridge = replaceRequired(bridge,
  "    if (!['successupdateBalance', 'updateStream', 'chafor', 'updateHistoryNewFast', 'successopenOrder', 'failopenOrder', 'updateAssets'].includes(event)) return;",
  "    if (!['successupdateBalance', 'successgold_update_balance', 'updateGoldOpenedDeals', 'updateGoldClosedDeals', 'updateStream', 'chafor', 'updateHistoryNewFast', 'successopenOrder', 'failopenOrder', 'updateAssets'].includes(event)) return;",
  "Gold diagnostic event samples");
bridge = replaceRequired(bridge,
  "    if (event === 'successupdateBalance') {\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      if (meta) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }",
  "    if (event === 'successgold_update_balance') {\n      const balance = extractBalance(payload);\n      if (meta && balance != null) {\n        meta.lastBalance = balance;\n        meta.lastBalanceAt = nowIso();\n        meta.lastCurrency = 'G';\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket) {\n        state.account.mode = 'GOLD';\n        state.account.isDemo = false;\n        state.account.currency = 'G';\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n      }\n    }\n\n    if (event === 'successupdateBalance') {\n      const goldAccount = state.account.mode === 'GOLD'\n        || inferAccountMode(meta?.authPayload, meta?.url, meta?.lastCurrency) === 'GOLD';\n      const balance = extractBalance(payload);\n      const currency = accountEventCurrency(event, payload, meta);\n      // The generic wallet reports zero on the Gold cabinet. Do not overwrite\n      // successgold_update_balance with that unrelated zero.\n      if (meta && !goldAccount) {\n        if (balance != null) {\n          meta.lastBalance = balance;\n          meta.lastBalanceAt = nowIso();\n        }\n        if (currency) meta.lastCurrency = currency;\n      }\n      if (manualConnectionRequested && socket === activeTradingSocket && !goldAccount) {\n        if (balance != null) {\n          state.account.balance = balance;\n          state.account.balanceUpdatedAt = nowIso();\n        }\n        if (currency) state.account.currency = normalizeCurrencyCode(currency) || currency;\n      }\n    }",
  "Gold balance event and generic-zero protection");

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
                autoExecutionDiagnostics: {`,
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


// Replace HTML-fragment branding that plain text matching cannot recognize.
let dashboardHtml = read("dashboard.html");
dashboardHtml = replaceRequired(dashboardHtml,
  '<div class="brand">\n<div class="logo"><span></span><i></i></div>\n<div><h1>Pocket <em>TRADE</em></h1><p>ROBOT · Pocket Option</p></div>\n</div>',
  '<div class="brand">\n<div class="logo senseiLogo"><span></span><i></i></div>\n<div><h1>SENSEI</h1><p>MARKET TERMINAL</p></div>\n</div>',
  "dashboard primary SENSEI brand");
dashboardHtml = replaceRequired(dashboardHtml,
  '<div class="miniBrand"><i></i> Pocket <em>TRADE ROBOT</em></div>',
  '<div class="miniBrand"><i></i> SENSEI',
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

const manifest = JSON.parse(read("manifest.json"));
delete manifest.update_url;
delete manifest.key;
manifest.version = "2.2.35";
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
const SENSEI_BUILD_ID = "2.2.35-sensei-mobile-gold-currency-20261228";
for (const name of ["background.js", "content.js", "page-bridge.js", "server-client.js", "dashboard.js"]) {
  let source = read(name);
  source = source.replaceAll("2.1.3-account-stake-guard-20261212", SENSEI_BUILD_ID);
  source = source.replaceAll("2.2.34-account-stake-guard-20261212", SENSEI_BUILD_ID);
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
  "Original vendor AI model and server-side custom-strategy engine are unavailable and disabled; no fabricated AI/custom results are returned.",
  "Automated execution is enabled for Premium DEMO, GOLD, and REAL accounts after server-issued one-time permits, exact Pocket UID matching, and active account-mode consistency checks.",
  "Build version: 2.2.35; GOLD wallet code G is accepted only as the broker-specific Gold wallet currency; account mode remains separately verified.",
  "This archive is for integration testing only, not public distribution.",
  "Legal, risk, and affiliate disclosures are retained and displayed under the SENSEI brand."
].join("\n") + "\n";
fs.writeFileSync(path.join(root, "SENSEI_PORT_STATUS.txt"), status);
console.log("Patched original extension. API=" + apiBase + " files=" + fs.readdirSync(root).length);
