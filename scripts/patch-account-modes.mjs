import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.env.SOURCE_DIR || 'source');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }
function write(name, value) { fs.writeFileSync(path.join(root, name), value); }
function replaceRequired(source, from, to, label) {
  if (!source.includes(from)) throw new Error('Account-mode patch anchor missing: ' + label);
  return source.replace(from, to);
}
let background = read('background.js');
background = replaceRequired(background,
`function isDemoBridgeState(state) {
  const account = state?.account || {};
  return account.isDemo === true || String(account.mode || '').toUpperCase() === 'DEMO';
}

function isDemoPayload(payload = {}, bridgeState = null) {
  if (payload?.isDemo === true || payload?.demo === true) return true;
  if (String(payload?.accountMode || payload?.mode || '').toUpperCase() === 'DEMO') return true;
  return isDemoBridgeState(bridgeState);
}`,
`function getBridgeAccountMode(state) {
  const account = state?.account || {};
  const mode = String(account.mode || '').trim().toUpperCase();
  if (mode === 'DEMO' || mode === 'GOLD' || mode === 'REAL') return mode;
  if (account.isDemo === true) return 'DEMO';
  // isDemo=false is not enough to distinguish GOLD from REAL.
  return 'UNKNOWN';
}

function isDemoBridgeState(state) {
  return getBridgeAccountMode(state) === 'DEMO';
}

function isDemoPayload(payload = {}, bridgeState = null) {
  const mode = String(payload?.accountMode || payload?.mode || '').trim().toUpperCase();
  if (mode === 'DEMO' || mode === 'GOLD' || mode === 'REAL') return mode === 'DEMO';
  return isDemoBridgeState(bridgeState);
}`,
'account mode classifier in background');
background = replaceRequired(background,
`    accountMode: isDemoBridgeState(bridgeState) ? 'DEMO' : 'REAL',`,
`    accountMode: getBridgeAccountMode(bridgeState),`,
'account mode in access state');
background = replaceRequired(background,
`  const bridgeState = await currentBridgeState();
  const demoTrade = isDemoPayload(payload, bridgeState);`,
`  const bridgeState = await currentBridgeState();
  const accountMode = getBridgeAccountMode(bridgeState);
  const requestedMode = String(payload.accountMode || payload.mode || '').trim().toUpperCase();
  if (!['DEMO', 'GOLD', 'REAL'].includes(accountMode)) {
    return { ok: false, allowed: false, requestId, reason: 'ACCOUNT_MODE_UNKNOWN', error: 'Не удалось надёжно определить выбранный счёт. Сделка не отправлена.' };
  }
  if (requestedMode && requestedMode !== accountMode) {
    return { ok: false, allowed: false, requestId, reason: 'ACCOUNT_MODE_CHANGED', error: 'Выбранный счёт изменился. Сигнал отменён.' };
  }
  if (payload.isDemo != null && Boolean(payload.isDemo) !== (accountMode === 'DEMO')) {
    return { ok: false, allowed: false, requestId, reason: 'ACCOUNT_MODE_MISMATCH', error: 'Режим счёта не совпадает. Сделка не отправлена.' };
  }
  const demoTrade = accountMode === 'DEMO';`,
'account mode in trade access');
background = replaceRequired(background,
`    accountMode: demoTrade ? 'DEMO' : 'REAL',
    isDemo: demoTrade,`,
`    accountMode,
    accountUid: bridgeState?.account?.uid == null ? null : String(bridgeState.account.uid),
    isDemo: demoTrade,`,
'account-bound server permit request');
write('background.js', background);
let bridge = read('page-bridge.js');
bridge = replaceRequired(bridge,
`    state.account.currency = meta.lastCurrency ? normalizeCurrencyCode(meta.lastCurrency) : null;`,
`    state.account.currency = state.account.mode === 'GOLD' ? 'G' : (meta.lastCurrency ? normalizeCurrencyCode(meta.lastCurrency) : null);`,
'Gold account currency after authentication');
bridge = replaceRequired(bridge,
`    if (!raw) return null;
    const compact = raw.replace(/\\s+/g, '');
    const upper = compact.toUpperCase();`,
`    if (!raw) return null;
    const compact = raw.replace(/\\s+/g, '');
    const upper = compact.toUpperCase();
    if (upper === 'G' || upper === 'GOLD') return 'G';`,
'Gold currency normalization');
bridge = replaceRequired(bridge,
`    if (/\\/real(?:\\/|$)|real-api/.test(context)) return 'REAL';
    return 'UNKNOWN';`,
`    if (/\\/real(?:\\/|$)|real-api/.test(context)) return 'REAL';
    // The dedicated Gold route is classified above. On the ordinary authenticated
    // cabinet route, an explicit broker isDemo=false identifies the REAL wallet.
    if (normalizeBoolean(findDeep(auth, ['isDemo','is_demo','demo','practice'])) === false
      && /\\/cabinet(?:\\/|$)/.test(context)) return 'REAL';
    return 'UNKNOWN';`,
'REAL account route classification');
bridge = replaceRequired(bridge,
`      const demo = inferDemoMode(meta?.authPayload, meta?.url);
      const mode = demo == null ? null : demo ? 'DEMO' : 'REAL';
      const currency = normalizeCurrencyCode(meta?.lastCurrency);`,
`      const mode = inferAccountMode(meta?.authPayload, meta?.url);
      const demo = mode === 'DEMO';
      const currency = mode === 'GOLD' ? 'G' : normalizeCurrencyCode(meta?.lastCurrency);`,
'Gold-aware broker order preflight');
bridge = replaceRequired(bridge,
`  const floor = ({ RUB: 100, USD: 1 })[code];`,
`  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];`,
'Gold minimum stake floor');
bridge = replaceRequired(bridge,
`  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
`  if (!/^(?:G|[A-Z]{3,5})$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
'Gold currency validation');
bridge = replaceRequired(bridge,
`    if (permit.isDemo !== true || permit.accountMode !== 'DEMO' || state.account.isDemo !== true) throw new Error('SENSEI: автоматическое исполнение разрешено только на DEMO-счёте. Сделка не отправлена.');`,
`    const currentAccountMode = String(state.account.mode || '').toUpperCase();
    if (!['DEMO', 'GOLD', 'REAL'].includes(currentAccountMode)
      || permit.accountMode !== currentAccountMode
      || permit.isDemo !== (currentAccountMode === 'DEMO')
      || String(permit.pocketUid || '') !== String(state.account.uid || '')) {
      throw new Error('SENSEI: режим счёта или UID не совпадает с серверным разрешением. Сделка не отправлена.');
    }`,
'broker execution exact mode and UID guard');
bridge = replaceRequired(bridge,
`    const order = { asset, amount, action, isDemo: state.account.isDemo ? 1 : 0, requestId, optionType: 100, time: duration };`,
`    const order = { asset, amount, action, isDemo: currentAccountMode === 'DEMO' ? 1 : 0, requestId, optionType: 100, time: duration };`,
'broker order demo flag');
bridge = replaceRequired(bridge,
`        sendPacket('openOrder', order, payload);`,
`        sendPacket('openOrder', order, {
          expectedUid: String(state.account.uid || ''),
          expectedAccountMode: currentAccountMode,
          expectedCurrency: currentAccountMode === 'GOLD' ? 'G' : String(state.account.currency || '')
        });`,
'bind broker openOrder to current account identity');
write('page-bridge.js', bridge);
let content = read('content.js');
content = replaceRequired(content,
`  const floor = ({ RUB: 100, USD: 1 })[code];`,
`  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];`,
'content Gold minimum stake floor');
content = replaceRequired(content,
`  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
`  if (!/^(?:G|[A-Z]{3,5})$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
'content Gold currency validation');
content = replaceRequired(content,
`    if (!latestState?.connection?.connected || !account?.uid || !['DEMO','REAL'].includes(accountMode)) throw new Error('Счёт DEMO/REAL не подтверждён');`,
`    if (!latestState?.connection?.connected || !account?.uid || !['DEMO','GOLD','REAL'].includes(accountMode)) throw new Error('Счёт DEMO/GOLD/REAL не подтверждён');`,
'content execution account mode allowlist');

content = replaceRequired(content,
`  function pruneSettlementPendingTrades() {
    // Delayed settlement is a safety lock, not a timer. Releasing it without a
    // broker result can create an extra base branch. The lock is removed only by
    // a matched close event or by an explicit autotrade session reset.
  }`,
`  function pruneSettlementPendingTrades() {
    // A timed-out execution can leave a phantom slot forever if Pocket never
    // sends its close event. Release it only after the configured expiry AND a
    // newer, authoritative full broker-open snapshot confirms zero open deals.
    // Recovery branches still require an actual outcome, so keep their lock.
    const trades = latestState?.trades || {};
    const snapshotAt = timestampMs(trades.lastOpenSnapshotAt);
    const snapshotCount = Number(trades.lastOpenSnapshotCount);
    if (!snapshotAt || !Number.isFinite(snapshotCount) || snapshotCount !== 0) return;
    const auto = settings.autoTrade || {};
    const recoveryNeedsOutcome = auto.recoveryMode === 'steps' && Number(auto.recoverySteps) > 0;
    if (recoveryNeedsOutcome) return;
    const now = Date.now();
    for (const [requestId, item] of autoRuntime.settlementPendingTrades.entries()) {
      const releaseAt = Number(item?.releaseAt || 0);
      if (!releaseAt || now < releaseAt || snapshotAt < releaseAt) continue;
      autoRuntime.settlementPendingTrades.delete(requestId);
    }
  }`,
'stale settlement lock release after fresh empty broker snapshot');

write('content.js', content);
let dashboard = read('dashboard.js');
dashboard = replaceRequired(dashboard,
`  const floor = ({ RUB: 100, USD: 1 })[code];`,
`  const floor = ({ RUB: 100, USD: 1, G: 1 })[code];`,
'dashboard Gold minimum stake floor');
dashboard = replaceRequired(dashboard,
`  if (!/^[A-Z]{3,5}$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
`  if (!/^(?:G|[A-Z]{3,5})$/.test(code)) return { ok: false, code: 'currency_unknown', currency: null, minimum: null };`,
'dashboard Gold currency validation');
dashboard = replaceRequired(dashboard,
`  amountMode: 'fixed',
  amount: 1,
  balancePercent: 1,`,
`  amountMode: 'balancePercent',
  amount: 1,
  balancePercent: 1,`,
'default stake sizing is one percent of balance');
dashboard = replaceRequired(dashboard,
`  const auto = { ...DEFAULT_AUTO, ...(settings.autoTrade || {}) };`,
`  const auto = { ...DEFAULT_AUTO, ...(settings.autoTrade || {}) };
  // Migrate the untouched legacy default to the explicitly requested 1% balance mode.
  if (auto.amountMode === 'fixed' && Number(auto.amount) === 1 && Number(auto.balancePercent) === 1) auto.amountMode = 'balancePercent';`,
'migrate the untouched one-unit default to 1% balance sizing');
write('dashboard.js', dashboard);
const oldBuildId = '2.2.22-sensei-gold-balance-fix-20261226';
const newBuildId = '2.2.26-sensei-stale-slot-reconcile-20261226';
for (const name of ['background.js', 'content.js', 'dashboard.js', 'server-client.js']) {
  const file = path.join(root, name);
  let source = fs.readFileSync(file, 'utf8');
  if (!source.includes(oldBuildId)) throw new Error('Expected Gold-fix build marker missing in ' + name);
  fs.writeFileSync(file, source.replaceAll(oldBuildId, newBuildId));
}
const manifestPath = path.join(root, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.version !== '2.2.22') throw new Error('Expected manifest 2.2.22, found ' + manifest.version);
manifest.version = '2.2.26';
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
const statusPath = path.join(root, 'SENSEI_PORT_STATUS.txt');
if (fs.existsSync(statusPath)) {
  let status = fs.readFileSync(statusPath, 'utf8').replaceAll(oldBuildId, newBuildId);
  status = status.replace('Gold balance diagnostics are read-only and execution remains DEMO-only.', 'Gold balance diagnostics are read-only; account-bound execution supports DEMO, GOLD, and REAL for Premium devices.');
  fs.writeFileSync(statusPath, status);
}
console.log('SENSEI account modes patched: DEMO/GOLD/REAL, UID-bound permits, Gold stake unit G; version 2.2.26.');
