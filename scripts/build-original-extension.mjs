import fs from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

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
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function makeSenseiPng(size) {

  const raw = Buffer.alloc((size * 4 + 1) * size);
  const px = (x, y, color) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = y * (size * 4 + 1) + 1 + x * 4;
    raw[i] = color[0]; raw[i + 1] = color[1]; raw[i + 2] = color[2]; raw[i + 3] = 255;
  };
  const mix = (a,b,t) => a.map((v,i)=>Math.round(v+(b[i]-v)*t));
  const insideRound = (x,y,l,t,r,b,rad) => {
    const cx=Math.max(l+rad,Math.min(x,r-rad)), cy=Math.max(t+rad,Math.min(y,b-rad));
    return (x-cx)*(x-cx)+(y-cy)*(y-cy)<=rad*rad;
  };
  const segDist = (x,y,x1,y1,x2,y2) => {
    const dx=x2-x1,dy=y2-y1,den=dx*dx+dy*dy;
    const q=den?Math.max(0,Math.min(1,((x-x1)*dx+(y-y1)*dy)/den)):0;
    return Math.hypot(x-(x1+q*dx),y-(y1+q*dy));
  };
  const scale=size/128, X=v=>v*scale;
  const candles=[
    {x:35,top:51,bottom:93,bodyTop:63,bodyBottom:83,c:[0,224,255]},
    {x:59,top:34,bottom:79,bodyTop:45,bodyBottom:68,c:[30,242,173]},
    {x:83,top:45,bottom:99,bodyTop:59,bodyBottom:86,c:[0,224,255]}
  ];
  for(let y=0;y<size;y++) {
    raw[y*(size*4+1)]=0;
    for(let x=0;x<size;x++) {
      const nx=x/Math.max(1,size-1), ny=y/Math.max(1,size-1);
      const bg=mix([4,13,39],[8,37,77],Math.min(1,nx*.52+ny*.48));
      const d=Math.min(x,y,size-1-x,size-1-y);
      let c=insideRound(x+.5,y+.5,X(5),X(5),X(123),X(123),X(25))?bg:[0,0,0];
      if(c!==bg) { px(x,y,c); continue; }
      if(d<X(2)) c=[0,196,226];
      const gx=x/scale, gy=y/scale;
      // A restrained cyan S-curve formed from three crisp strokes.
      const strokes=[[35,37,91,37],[91,37,91,58],[91,58,43,58],[43,58,37,64],[37,64,37,80],[37,80,85,80],[85,80,91,86],[91,86,91,96]];
      for(const [x1,y1,x2,y2] of strokes) if(segDist(gx,gy,x1,y1,x2,y2)<4.2) c=[20,188,222];
      // Candlesticks sit in the lower half of the mark.
      for(const cd of candles) {
        if(Math.abs(gx-cd.x)<2.1 && gy>=cd.top && gy<=cd.bottom) c=cd.c;
        if(gx>=cd.x-5 && gx<=cd.x+5 && gy>=cd.bodyTop && gy<=cd.bodyBottom) c=cd.c;
      }
      // Rising signal line.
      if(segDist(gx,gy,27,103,101,28)<2.8 || segDist(gx,gy,101,28,88,31)<2.8 || segDist(gx,gy,101,28,98,42)<2.8) c=[36,239,166];
      px(x,y,c);
    }
  }
  const chunk=(type,data)=>{
    const t=Buffer.from(type), len=Buffer.alloc(4), crc=Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t,data])));
    return Buffer.concat([len,t,data,crc]);
  };
  const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(size,0); ihdr.writeUInt32BE(size,4); ihdr[8]=8; ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]);
}

function replaceRequired(source, from, to, label) {
  if (!source.includes(from)) throw new Error("Source contract changed; cannot safely patch: " + label);
  return source.replace(from, to);
}

// Retain the proven Pocket Option page bridge and extension mechanics while progressively replacing vendor branding and service dependencies.
let server = read("server-client.js");
server = replaceRequired(server,
  "2.1.3-account-stake-guard-20261212",
  "2.2.20-sensei-gold-balance-diag-20261226",
  "server client core build marker must match extension");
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

// Rebrand the visible dashboard as SENSEI instead of shipping the vendor product identity.
let dashboard = read("dashboard.html");
dashboard = dashboard
  .replace("<title>Pocket TRADE ROBOT</title>", "<title>SENSEI — Pocket Option Terminal</title>")
  .replace("<div><h1>Pocket <em>TRADE</em></h1><p>ROBOT · Pocket Option</p></div>", "<div><h1>SENSEI</h1><p>MARKET INTELLIGENCE · POCKET OPTION</p></div>")
  .replace("<div class=\"miniBrand\"><i></i> Pocket <em>TRADE ROBOT</em></div>", "<div class=\"miniBrand\"><i></i> SENSEI <em>MARKET TERMINAL</em></div>")
  .replaceAll("Pocket TRADE ROBOT", "SENSEI")
  .replaceAll("Pocket TRADE", "SENSEI")
  .replaceAll("https://api.pockettraderobot.online/refund", "https://t.me/senseiwip")
  .replaceAll("https://pockettraderobot.ru/", "https://t.me/senseiwip")
  .replaceAll("https://pockettraderobot.ru", "https://t.me/senseiwip")
  .replaceAll("pockettraderobot.ru", "t.me/senseiwip")
  .replaceAll("PocketTradeRobot.ru", "SENSEI")
  .replaceAll("remote.pockettraderobot.online", apiHost)
  .replaceAll("TradeRobotSoftwareSupport", "senseiwip")
  .replaceAll("Support@t.me/senseiwip", "@senseiwip")
  .replaceAll("Support@pockettraderobot.ru", "@senseiwip");
dashboard = replaceRequired(dashboard,
  '<section class="view" id="view-trade">\n<div class="grid autoGrid" id="autoTradeWorkspace">',
  '<section class="view" id="view-trade"><div class="tradeSectionNav" role="navigation" aria-label="Разделы торговли"><button class="active" type="button" data-trade-section="trade-section-auto">Автоторговля</button><button type="button" data-trade-section="trade-section-risk">Риск-контроль</button></div>\n<div class="grid autoGrid" id="autoTradeWorkspace">',
  "mobile trade section navigation");
dashboard = replaceRequired(dashboard,
  '</div></nav>\n<nav class="nav referralNav"',
  '</div><button class="tab mobileOnlyNav" data-tab="premium" type="button"><span aria-hidden="true">♛</span><b>Premium</b></button><button class="tab mobileOnlyNav" data-tab="referral" type="button"><span aria-hidden="true">◎</span><b>Рефералы</b></button></nav>\n<nav class="nav referralNav"',
  "mobile Premium and referral navigation");
dashboard = dashboard.replace(
  '<option value="settings">Настройки</option></select>',
  '<option value="settings">Настройки</option><option value="premium">Premium</option><option value="referral">Рефералы</option></select>'
);
dashboard = replaceRequired(dashboard,
  '<button data-preset="heiken">Heiken + Keltner</button>',
  '<button data-preset="heiken">Heiken + Keltner</button><button data-preset="otcSmaStoch">OTC SMA 100 + Stochastic</button>',
  "OTC SMA100 stochastic preset button");
write("dashboard.html", dashboard);

let dashboardJs = read("dashboard.js");
dashboardJs = replaceRequired(dashboardJs,
  "document.querySelectorAll('[data-strategy-panel]').forEach((button) => button.addEventListener('click', () => setStrategyPanel(button.dataset.strategyPanel)));",
  `document.querySelectorAll('[data-strategy-panel]').forEach((button) => button.addEventListener('click', () => setStrategyPanel(button.dataset.strategyPanel)));
  document.querySelectorAll('[data-trade-section]').forEach((button) => button.addEventListener('click', () => {
    const target = document.getElementById(button.dataset.tradeSection);
    if (!target) return;
    document.querySelectorAll('[data-trade-section]').forEach((item) => item.classList.toggle('active', item === button));
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));`,
  "mobile trade section navigation behavior");
dashboardJs = dashboardJs
  .replaceAll("Premium Pocket TRADE ROBOT", "SENSEI Premium")
  .replaceAll("Pocket TRADE ROBOT AI Analysis", "SENSEI AI Analysis (в разработке)")
  .replaceAll("Pocket TRADE ROBOT", "SENSEI")
  .replace("2.1.3-account-stake-guard-20261212", "2.2.20-sensei-gold-balance-diag-20261226");
dashboardJs = replaceRequired(dashboardJs,
  "{ id: 'builtin-ai', title: 'SENSEI AI Analysis (в разработке)', icon: 'AI', color: 'gold', description: 'Отдельная AI-стратегия: LSTM при наличии обученной модели или многосигнальный ensemble по тренду, импульсу, уровням, волатильности и тикам.', badge: 'AI · PREMIUM', ai: true, premium: true, implemented: true, engineReady: true }",
  "{ id: 'builtin-ai', title: 'SENSEI AI Analysis (недоступно)', icon: 'AI', color: 'gold', description: 'AI-модель не входит в исходный архив и пока не подключена к серверу SENSEI. Эта стратегия отключена.', badge: 'AI · В РАЗРАБОТКЕ', ai: true, premium: true, implemented: false, engineReady: false }",
  "unavailable AI strategy must not appear executable");
dashboardJs = replaceRequired(dashboardJs,
  "  sma: ['above','below','crossUp','crossDown','rising','falling'],",
  "  sma: ['above','below','trend','crossUp','crossDown','rising','falling'],",
  "SMA trend operator in builder");
dashboardJs = replaceRequired(dashboardJs,
  "  stochastic: ['signal','crossUp','crossDown','turnsUp','turnsDown'],",
  "  stochastic: ['signal','crossUp','crossDown','levelCross','turnsUp','turnsDown'],",
  "stochastic level cross operator in builder");
dashboardJs = replaceRequired(dashboardJs,
  "  turnsUp: 'разворачивается вверх',\n  turnsDown: 'разворачивается вниз',",
  "  turnsUp: 'разворачивается вверх',\n  turnsDown: 'разворачивается вниз',\n  trend: 'цена относительно SMA (BUY выше / SELL ниже)',\n  levelCross: 'пересечение уровней 20/80',",
  "operator labels for OTC strategy");
dashboardJs = replaceRequired(dashboardJs,
  "  otc: {\n    name: 'OTC Fast', logic: 'score', direction: 'both', confirmations: 2, mtf: '2x', regime: 'any',\n    timeframe: 15, expiration: 30, marketType: 'otc', minPayout: 70, volatility: 'any',\n    rules: [\n      { indicator: 'ema', operator: 'crossUp', value: 'EMA 13', period: 5, weight: 2, timeframe: 'current' },\n      { indicator: 'rsi', operator: 'signal', value: '45 / 55', period: 7, weight: 1, timeframe: 'current' },\n      { indicator: 'candlePattern', operator: 'signal', value: 'impulse', period: 3, weight: 2, timeframe: 'current' }\n    ]\n  },",
  "  otc: {\n    name: 'OTC Fast', logic: 'score', direction: 'both', confirmations: 2, mtf: '2x', regime: 'any',\n    timeframe: 15, expiration: 30, marketType: 'otc', minPayout: 70, volatility: 'any',\n    rules: [\n      { indicator: 'ema', operator: 'crossUp', value: 'EMA 13', period: 5, weight: 2, timeframe: 'current' },\n      { indicator: 'rsi', operator: 'signal', value: '45 / 55', period: 7, weight: 1, timeframe: 'current' },\n      { indicator: 'candlePattern', operator: 'signal', value: 'impulse', period: 3, weight: 2, timeframe: 'current' }\n    ]\n  },\n  otcSmaStoch: {\n    name: 'OTC SMA 100 + Stochastic 20/80', logic: 'all', direction: 'both', confirmations: 2, mtf: 'off', regime: 'any', avoidChop: true, entryMode: 'forming',\n    timeframe: 60, candleOffset: 0, expiration: 60, marketType: 'otc', volatility: 'any',\n    rules: [\n      { indicator: 'sma', operator: 'trend', value: 'SMA 100', period: 100, weight: 1, timeframe: 'current', params: 'period=100' },\n      { indicator: 'stochastic', operator: 'levelCross', value: '20 / 80', period: 14, weight: 1, timeframe: 'current', params: 'k=14, d=3, smooth=3, buyBelow=20, sellAbove=80, buyMaxK=30, sellMinK=70' }\n    ]\n  },",
  "OTC SMA100 stochastic preset");
dashboardJs = replaceRequired(dashboardJs,
  "    builderStrategies: (Array.isArray(incoming.builderStrategies) ? incoming.builderStrategies : [...base.builderStrategies]).map(migrateCustomStrategyExpirationItem)",
  `    builderStrategies: (() => {
      const items = (Array.isArray(incoming.builderStrategies) ? incoming.builderStrategies : [...base.builderStrategies]).map(migrateCustomStrategyExpirationItem);
      const config = {
        name: 'OTC SMA 100 + Stochastic 20/80',
        logic: 'all', direction: 'both', confirmations: 2, mtf: 'off', regime: 'any', avoidChop: true, entryMode: 'forming',
        timeframe: 60, candleOffset: 0, expiration: 60, marketType: 'otc', volatility: 'any',
        rules: [
          { indicator: 'sma', operator: 'trend', value: 'SMA 100', period: 100, weight: 1, timeframe: 'current', params: 'period=100' },
          { indicator: 'stochastic', operator: 'levelCross', value: '20 / 80', period: 14, weight: 1, timeframe: 'current', params: 'k=14, d=3, smooth=3, buyBelow=20, sellAbove=80, buyMaxK=30, sellMinK=70' }
        ]
      };
      const existingIndex = items.findIndex((item) => String(item?.id || item?.strategy_id || '') === 'custom-sensei-otc-sma-stoch');
      const updatedItem = {
        ...config, id: 'custom-sensei-otc-sma-stoch',
        title: config.name,
        description: 'OTC: BUY выше SMA 100 только после пересечения Stochastic 20 вверх и пока %K не выше 30; SELL ниже SMA 100 только после пересечения 80 вниз и пока %K не ниже 70. Поздние входы пропускаются.',
        serverSaved: true, custom: true, config
      };
      if (existingIndex >= 0) items[existingIndex] = { ...items[existingIndex], ...updatedItem };
      else items.unshift(updatedItem);
      // HUNTER 15 is a public built-in strategy from the Worker catalog, not a Premium builder strategy.
      const filteredItems = items.filter((item) => String(item?.id || item?.strategy_id || '') !== 'custom-sensei-otc-hunter-15');
      return filteredItems;
    })()`,
  "inject OTC SMA Stochastic into the primary catalog; HUNTER 15 comes from public Worker catalog");

dashboardJs = replaceRequired(dashboardJs,
  `      period: normalizeAnalysisPeriodSeconds(config.timeframe, 60),
      duration: inferCustomStrategyExpiration(config, item?.title || item?.name || ''),`,
  `      period: normalizeAnalysisPeriodSeconds(stored.period ?? config.timeframe, 60),
      duration: normalizeExpirationSeconds(stored.duration ?? inferCustomStrategyExpiration(config, item?.title || item?.name || ''), 60),`,
  "custom strategy auto execution timeframe and expiration overrides");
dashboardJs = replaceRequired(dashboardJs,
  `    autoPeriod: custom || ['builtin-pattern','builtin-smartflow','builtin-liquidity'].includes(id),
    autoDuration: custom || ['builtin-pattern','builtin-liquidity','builtin-lab-compression','builtin-lab-rejection'].includes(id),
    autoCandleOffset: custom || ['builtin-lab-compression','builtin-lab-rejection'].includes(id),
    autoCooldown: custom`,
  `    autoPeriod: ['builtin-pattern','builtin-smartflow','builtin-liquidity'].includes(id),
    autoDuration: ['builtin-pattern','builtin-liquidity','builtin-lab-compression','builtin-lab-rejection'].includes(id),
    autoCandleOffset: ['builtin-lab-compression','builtin-lab-rejection'].includes(id),
    autoCooldown: false`,
  "unlock custom strategy execution profile controls");
dashboardJs = replaceRequired(dashboardJs,
  `  if (!id || isConstructorStrategyItem(id, autoStrategyItem(id))) return profiles;`,
  `  if (!id) return profiles;`,
  "allow custom strategy execution profile edits");
dashboardJs = replaceRequired(dashboardJs,
  `      return inferCustomStrategyExpiration(autoStrategyConfig(id) || {}, item?.title || item?.name || '');`,
  `      return autoStrategyExecutionProfile(id, snapshot).duration;`,
  "read custom execution expiration from selected profile");

dashboardJs = replaceRequired(dashboardJs,
  "    `Режим счёта: ${diagnosticText(account.mode)}`,\n    `Баланс: ${diagnosticText(account.balance)} ${diagnosticText(account.currency, '')}`.trim(),",
  "    `Режим счёта: ${diagnosticText(account.mode)}`,\n    `Поля авторизации счёта: ${diagnosticListText(account.modeEvidence)}`,\n    `Поля валюты счёта: ${diagnosticListText(account.currencyEvidence)}`,\n    `Поля баланса Gold: ${diagnosticListText(account.balanceEvidence)}`,\n    `Баланс: ${diagnosticText(account.balance)} ${diagnosticText(account.currency, '')}`.trim(),",
  "Gold account diagnostic evidence lines");
write("dashboard.js", dashboardJs);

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
  ui = ui
    .replaceAll("Pocket TRADE ROBOT", "SENSEI")
    .replaceAll("PocketTradeRobot.ru", "SENSEI")
    .replaceAll("pockettraderobot.ru", "t.me/senseiwip")
    .replaceAll("https://t.me/TradeRobotSoftwareSupport", "https://t.me/senseiwip")
    .replaceAll("@TradeRobotSoftwareSupport", "@senseiwip")
    .replaceAll("remote.pockettraderobot.online", apiHost)
    .replaceAll("https://pockettraderobot.ru", "https://t.me/senseiwip")
    .replaceAll("https://pockettraderobot.ru/", "https://t.me/senseiwip");
  write(name, ui);
}

let bridge = read("page-bridge.js");
const oldModeClassifier = `  function inferDemoMode(auth, socketUrl = '') {
    const explicit = findDeep(auth, ['isDemo', 'is_demo', 'demo', 'practice']);
    const parsed = normalizeBoolean(explicit);
    if (parsed != null) return parsed;
    const accountType = String(findDeep(auth, ['accountType', 'account_type', 'mode', 'balanceType']) ?? '').toLowerCase();
    if (/demo|practice/.test(accountType)) return true;
    if (/real|live/.test(accountType)) return false;
    const context = \`\${location.pathname} \${location.search} \${socketUrl}\`.toLowerCase();
    if (/try-demo|demo-quick|\\/demo(?:\\/|$)|demo-api|try-demo/.test(context)) return true;
    if (/\\/real(?:\\/|$)|real-api/.test(context)) return false;
    return null;
  }`;
const newModeClassifier = oldModeClassifier + `

  // isDemo=false only means "not demo"; it does not prove the account is REAL.
  // GOLD is recognized only from an explicit broker account type/name field.
  function inferAccountMode(auth, socketUrl = '') {
    const keys = ['accountType','account_type','mode','balanceType','accountMode','account_mode','accountName','account_name','walletType','wallet_type'];
    const values = keys.map((key) => String(findDeep(auth, [key]) ?? '').trim().toLowerCase()).filter(Boolean);
    if (values.some((value) => /(^|[^a-z0-9])gold([^a-z0-9]|$)/i.test(value))) return 'GOLD';
    if (values.some((value) => /demo|practice/i.test(value))) return 'DEMO';
    if (values.some((value) => /real|live/i.test(value))) return 'REAL';
    if (normalizeBoolean(findDeep(auth, ['isDemo','is_demo','demo','practice'])) === true) return 'DEMO';
    const context = \`\${location.pathname} \${location.search} \${socketUrl}\`.toLowerCase();
    // Pocket Option exposes Gold as a dedicated cabinet route; isDemo=0 alone is not REAL.
    if (/\\/cabinet\\/g-trading(?:\\/|$)/.test(context)) return 'GOLD';
    if (/try-demo|demo-quick|\\/demo(?:\\/|$)|demo-api/.test(context)) return 'DEMO';
    if (/\\/real(?:\\/|$)|real-api/.test(context)) return 'REAL';
    return 'UNKNOWN';
  }

  // Safe allow-listed evidence only; never export the auth/session payload.
  function accountModeEvidence(auth) {
    const keys = ['accountType','account_type','mode','balanceType','accountMode','account_mode','accountName','account_name','walletType','wallet_type','isDemo','is_demo','demo','practice'];
    return [...new Set(keys.flatMap((key) => {
      const value = findDeep(auth, [key]);
      if (value == null || !['string','number','boolean'].includes(typeof value)) return [];
      const safe = String(value).trim().slice(0, 40);
      return safe ? [key + '=' + safe] : [];
    }))].slice(0, 14);
  }
  function accountCurrencyEvidence(auth) {
    const keys = ['currency','currencyCode','currency_code','currencyName','currencySymbol','currency_symbol','accountCurrency','account_currency','walletCurrency','balanceCurrency'];
    return [...new Set(keys.flatMap((key) => {
      const value = findDeep(auth, [key]);
      if (value == null || !['string','number'].includes(typeof value)) return [];
      const safe = String(value).trim().slice(0, 12);
      return /^(?:[A-Z]{1,5}|[$€£₽¥])$/i.test(safe) ? [key + '=' + safe] : [];
    }))].slice(0, 8);
  }
  function accountEventCurrencyEvidence(event, payload, meta) {
    if (!meta || meta.internalScanner || !meta.authPayload) return [];
    const name = String(event || '').toLowerCase();
    if (!/^(successauth|auth\\/success|successupdatebalance|updatecharts|updateopeneddeals|updatecloseddeals|successopenorder|successcloseorder)$/i.test(name)) return [];
    const uid = String(findDeep(meta.authPayload, ['uid','userId','user_id','id']) ?? '');
    const mode = inferDemoMode(meta.authPayload, meta.url);
    if (!uid || mode == null) return [];
    const keys = ['currency','currencyCode','currency_code','accountCurrency','account_currency','walletCurrency','currencySymbol'];
    const found = new Set(), seen = new Set();
    function walk(value, depth = 0) {
      if (!value || typeof value !== 'object' || depth > 8 || seen.has(value) || seen.size > 400) return;
      seen.add(value);
      if (Array.isArray(value)) { for (const item of value.slice(0, 300)) walk(item, depth + 1); return; }
      const rowUid = value.uid ?? value.userId ?? value.user_id;
      const rowMode = value.isDemo ?? value.is_demo;
      const matches = (rowUid == null || String(rowUid) === uid) && rowMode != null &&
        [0,1,false,true,'0','1'].includes(rowMode) && Boolean(Number(rowMode)) === mode;
      if (matches) for (const key of keys) {
        const raw = value[key];
        if (raw == null || !['string','number'].includes(typeof raw)) continue;
        const safe = String(raw).trim().slice(0, 12);
        if (/^(?:[A-Z]{1,5}|[$€£₽¥])$/i.test(safe)) found.add(key + '=' + safe);
      }
      for (const child of Object.values(value)) walk(child, depth + 1);
    }
    walk(payload);
    return [...found].slice(0, 8);
  }

  // GOLD diagnostics collect only allow-listed scalar fields; event names alone never classify an account.
  function accountGoldEventEvidence(event, payload, meta) {
    if (!meta || meta.internalScanner || !meta.authPayload) return { mode: [], currency: [] };
    const name = String(event || '');
    if (!/gold|get-state-gold/i.test(name)) return { mode: [], currency: [] };
    const uid = String(findDeep(meta.authPayload, ['uid','userId','user_id','id']) ?? '');
    if (!uid) return { mode: [], currency: [] };
    const modeKeys = new Set(['accountType','account_type','mode','balanceType','accountMode','account_mode','accountName','account_name','walletType','wallet_type','isDemo','is_demo','demo','practice']);
    const currencyKeys = new Set(['currency','currencyCode','currency_code','currencyName','currencySymbol','currency_symbol','accountCurrency','account_currency','walletCurrency','balanceCurrency']);
    const modes = new Set(), currencies = new Set(), seen = new Set();
    function walk(value, depth = 0) {
      if (!value || typeof value !== 'object' || depth > 8 || seen.has(value) || seen.size > 500) return;
      seen.add(value);
      if (Array.isArray(value)) { for (const item of value.slice(0, 250)) walk(item, depth + 1); return; }
      const rowUid = value.uid ?? value.userId ?? value.user_id;
      if (rowUid == null || String(rowUid) === uid) for (const [key, raw] of Object.entries(value)) {
        if (raw == null || !['string','number','boolean'].includes(typeof raw)) continue;
        const safe = String(raw).trim().slice(0, 40);
        if (!safe) continue;
        if (modeKeys.has(key)) modes.add(key + '=' + safe);
        if (currencyKeys.has(key) && /^(?:[A-Z]{1,5}|[$€£₽¥])$/i.test(safe)) currencies.add(key + '=' + safe);
      }
      for (const child of Object.values(value)) walk(child, depth + 1);
    }
    walk(payload);
    return { mode: [...modes].slice(0, 8).map((v) => 'goldEvent:' + v), currency: [...currencies].slice(0, 6).map((v) => 'goldEvent:' + v) };
  }`;
bridge = replaceRequired(bridge, oldModeClassifier, newModeClassifier, "explicit DEMO/REAL/GOLD/UNKNOWN account classifier");
bridge = replaceRequired(bridge,
  "  function accountGoldEventEvidence(event, payload, meta) {",
  "  // Capture allow-listed numeric balance fields for an authenticated GOLD session only.\n  // Diagnostic evidence only; never overrides balance or authorizes an order.\n  function accountGoldBalanceEvidence(event, payload, meta) {\n    if (event !== 'successupdateBalance' || !meta || meta.internalScanner || !meta.authPayload) return [];\n    if (inferAccountMode(meta.authPayload, meta.url) !== 'GOLD') return [];\n    const uid = String(findDeep(meta.authPayload, ['uid','userId','user_id','id']) ?? '');\n    if (!uid) return [];\n    const allowed = /^(balance|currentBalance|accountBalance|funds|amount|money|cash|value|demoBalance|realBalance|goldBalance|gold_balance|walletBalance|wallet_balance)$/i;\n    const found = new Set(), seen = new Set();\n    function walk(value, path = [], depth = 0) {\n      if (value == null || depth > 8 || found.size >= 12) return;\n      if (typeof value !== 'object') {\n        const key = path[path.length - 1] || '';\n        if (!allowed.test(key) || !['number','string'].includes(typeof value)) return;\n        const numeric = typeof value === 'number' ? value : Number(String(value).replace(/[, ]/g, ''));\n        if (!Number.isFinite(numeric) || numeric < 0 || numeric > 1e12) return;\n        found.add(path.slice(-3).join('.') + '=' + numeric);\n        return;\n      }\n      if (seen.has(value)) return;\n      seen.add(value);\n      if (Array.isArray(value)) { value.slice(0, 100).forEach((item, i) => walk(item, [...path, String(i)], depth + 1)); return; }\n      for (const [key, child] of Object.entries(value).slice(0, 100)) walk(child, [...path, key], depth + 1);\n    }\n    walk(payload);\n    return [...found].slice(0, 12);\n  }\n" + "  function accountGoldEventEvidence(event, payload, meta) {",
  "add authenticated Gold balance-field diagnostics");
bridge = replaceRequired(bridge,
  "      currency: null,\n      sessionCaptured: false,",
  "      currency: null,\n      modeEvidence: [],\n      currencyEvidence: [],\n      balanceEvidence: [],\n      sessionCaptured: false,",
  "safe Gold account evidence state");
bridge = replaceRequired(bridge,
  "  function clearPublicAccount() {\n    state.account.uid = null;\n    state.account.mode = null;",
  "  function clearPublicAccount() {\n    state.account.uid = null;\n    state.account.mode = null;\n    state.account.modeEvidence = [];\n    state.account.currencyEvidence = [];\n    state.account.balanceEvidence = [];",
  "clear stale Gold evidence when account changes");

bridge = replaceRequired(bridge,
  "    const observedCurrency = direction === 'in' ? accountEventCurrency(event, payload, meta) : null;\n    if (observedCurrency && meta) meta.lastCurrency = observedCurrency;",
  "    const observedCurrency = direction === 'in' ? accountEventCurrency(event, payload, meta) : null;\n    const currencyEvidence = direction === 'in' ? accountEventCurrencyEvidence(event, payload, meta) : [];\n    const goldEvidence = direction === 'in' ? accountGoldEventEvidence(event, payload, meta) : { mode: [], currency: [] };\n    const balanceEvidence = direction === 'in' ? accountGoldBalanceEvidence(event, payload, meta) : [];\n    if (observedCurrency && meta) meta.lastCurrency = observedCurrency;\n    if (manualConnectionRequested && socket === activeTradingSocket) {\n      if (currencyEvidence.length || goldEvidence.currency.length) state.account.currencyEvidence = [...new Set([...(state.account.currencyEvidence || []), ...currencyEvidence, ...goldEvidence.currency])].slice(-8);\n      if (goldEvidence.mode.length) state.account.modeEvidence = [...new Set([...(state.account.modeEvidence || []), ...goldEvidence.mode])].slice(-14);\n      if (balanceEvidence.length) state.account.balanceEvidence = [...new Set([...(state.account.balanceEvidence || []), ...balanceEvidence])].slice(-12);\n    }",
  "capture broker currency evidence without raw payloads");
write("page-bridge.js", bridge);
bridge = replaceRequired(bridge,
  "return { uid, isDemo, mode: isDemo == null ? null : (isDemo ? 'DEMO' : 'REAL') };",
  "return { uid, isDemo, mode: inferAccountMode(meta.authPayload, meta.url) };",
  "socket account identity uses explicit account mode");
bridge = replaceRequired(bridge,
  "state.account.mode = state.account.isDemo == null ? '—' : state.account.isDemo ? 'DEMO' : 'REAL';",
  "state.account.mode = inferAccountMode(auth, meta.url);\n    state.account.modeEvidence = accountModeEvidence(auth);\n    state.account.currencyEvidence = accountCurrencyEvidence(auth);",
  "account diagnostics distinguish GOLD from REAL and capture safe evidence");

bridge = replaceRequired(bridge,
  "fetch('https://api.pockettraderobot.online/api/v1/trading/consume',",
  "fetch('" + apiBase + "/api/v1/trading/consume',",
  "MAIN-world execution consume");
bridge = replaceRequired(bridge,
  "    if (state.account.isDemo == null) throw new Error('Не удалось определить режим счёта DEMO/REAL. Переключите счёт в терминале и подключитесь повторно.');",
  "    if (permit.isDemo !== true || permit.accountMode !== 'DEMO' || state.account.isDemo !== true) throw new Error('SENSEI: автоматическое исполнение разрешено только на DEMO-счёте. Сделка не отправлена.');",
  "DEMO-only broker execution guard");
write("page-bridge.js", bridge);

let background = read("background.js");


background = replaceRequired(background,
  "2.1.3-account-stake-guard-20261212",
  "2.2.20-sensei-gold-balance-diag-20261226",
  "background core build marker must match content bridge");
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
background = replaceRequired(background, "const POCKET_OPTION_SMART_URL = 'https://u3.shortink.io/register?utm_campaign=863136&utm_source=affiliate&utm_medium=sr&a=2ZMIhcmXbAnA1h&al=1791102&ac=softwaretraffic&cid=976392';", "const POCKET_OPTION_SMART_URL = 'https://pocketoption.com/';", "third-party affiliate registration URL");
background = replaceRequired(background, "const ACTIVE_AFFILIATE_CAMPAIGN_ID = '863136';", "const ACTIVE_AFFILIATE_CAMPAIGN_ID = '';", "background affiliate campaign id");
background = replaceRequired(background, "const ACTIVE_AFFILIATE_CODE = '2ZMIhcmXbAnA1h';", "const ACTIVE_AFFILIATE_CODE = '';", "background affiliate code");
background = replaceRequired(background, "const PRODUCT_PAGE_URL = 'https://pockettraderobot.ru/';", "const PRODUCT_PAGE_URL = 'https://t.me/senseiwip';", "vendor product page");
// A terminal engine error proves the WebSocket is alive, not that analysis is ready.
// Keep the socket in "analyzing" until at least one successful engine_status arrives.
background = replaceRequired(background,
  "        const becameReady = signalSocketAnalysisReady !== true;\n        signalSocketAnalysisReady = true;",
  "        const engineFailed = message.state === 'error' || Boolean(message.error);\n        const becameReady = !engineFailed && signalSocketAnalysisReady !== true;\n        if (!engineFailed) signalSocketAnalysisReady = true;",
  "engine error must not mark analysis ready");
background = replaceRequired(background,
  "          status: 'online',\n          lastEngineAt: new Date().toISOString(),",
  "          status: engineFailed ? (signalSocketAnalysisReady ? 'online' : 'analyzing') : 'online',\n          lastEngineAt: new Date().toISOString(),",
  "engine error socket diagnostic state");
background = replaceRequired(background,
  "          analysisReady: true,\n          boundUid: signalSocketBoundUid,",
  "          analysisReady: signalSocketAnalysisReady,\n          boundUid: signalSocketBoundUid,",
  "engine error readiness diagnostic");
write("background.js", background);

let content = read("content.js");

content = replaceRequired(content,
  `    return rawConfig ? sanitizeCustomStrategyGlobalFields(rawConfig) : null;`,
  `    if (!rawConfig) return null;
    const config = sanitizeCustomStrategyGlobalFields(rawConfig);
    const profile = storedStrategyProfile(strategyId, settings.autoTrade || {});
    return profile ? { ...config, timeframe: profile.period, expiration: profile.duration } : config;`,
  "overlay selected auto profile on runtime custom strategy config");
content = replaceRequired(content,
  `    if (isConstructorStrategy(strategyId)) {
      const config = customStrategyConfig(strategyId) || {};
      const explicit = finiteNumber(config.expiration ?? config.duration ?? config.execution?.duration ?? config.execution?.expiration);
      return normalizeExpirationSeconds(explicit ?? 60, 60, asset);
    }`,
  `    if (isConstructorStrategy(strategyId)) {
      const config = customStrategyConfig(strategyId) || {};
      const stored = storedStrategyProfile(strategyId, auto);
      const explicit = finiteNumber(stored?.duration ?? config.expiration ?? config.duration ?? config.execution?.duration ?? config.execution?.expiration);
      return normalizeExpirationSeconds(explicit ?? 60, 60, asset);
    }`,
  "custom strategy selected independent expiration");
content = replaceRequired(content,
  `        if (customStrategy) {
          // Imported/constructor profiles ignore server execution duration and use
          // the expiration saved inside their constructor configuration.
          merged.durationSource = 'custom_strategy_profile';
        } else if (shouldApplySignalExecutionDuration(merged, execution, signal)) {`,
  `        if (customStrategy) {
          merged.duration = suggestedDuration;
          merged.expirationMode = 'fixed';
          merged.durationSource = 'custom_strategy_execution_profile';
        } else if (shouldApplySignalExecutionDuration(merged, execution, signal)) {`,
  "apply selected custom strategy expiration to DEMO order");

content = replaceRequired(content,
  "enabled: true,\n    baseUrl: 'https://cache.pockettraderobot.online'",
  "enabled: false,\n    baseUrl: ''",
  "third-party candle cache client");
content = replaceRequired(content,
  "const PT_CONTENT_BUILD_ID = '2.1.3-account-stake-guard-20261212';",
  "const PT_CONTENT_BUILD_ID = '2.2.20-sensei-gold-balance-diag-20261226';",
  "content bridge build marker");
content = replaceRequired(content,
  "              autoRuntime.lastEngineStatusAt = Date.now();\n              autoRuntime.signalSocketStatus = 'online';\n              autoRuntime.signalSocketStatusAt = Date.now();",
  "              autoRuntime.lastEngineStatusAt = Date.now();\n              if (status.state !== 'error' && !status.error) {\n                autoRuntime.signalSocketStatus = 'online';\n                autoRuntime.signalSocketStatusAt = Date.now();\n              }",
  "engine errors must not mark socket online");
write("content.js", content);

const manifest = JSON.parse(read("manifest.json"));
manifest.version = "2.2.20";
delete manifest.update_url;
delete manifest.key;
manifest.name = "SENSEI Pocket Terminal";
manifest.short_name = "SENSEI";
manifest.description = "SENSEI market analysis terminal for Pocket Option";
manifest.homepage_url = "https://github.com/ivanrays/sensei-market";
manifest.host_permissions = [
  "https://*.pocketoption.com/*",
  "https://*.po.trade/*",
  "wss://ws.partners-po.com/*",
  apiBase + "/*",
  "wss://" + apiHost + "/*"
];
write("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
 
// Generate a native SENSEI identity instead of shipping the inherited vendor artwork.
for (const size of [16, 32, 48, 128, 256]) {
  const png = makeSenseiPng(size);
  fs.writeFileSync(path.join(root, "icon" + size + ".png"), png);
}
const senseiMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#07152f"/><stop offset="1" stop-color="#092b57"/></linearGradient><linearGradient id="line" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#08d9f4"/><stop offset="1" stop-color="#22efaa"/></linearGradient></defs>
<rect x="4" y="4" width="120" height="120" rx="27" fill="url(#bg)" stroke="#08cce8" stroke-width="2"/>
<path d="M35 37h56v21H43l-6 6v16l6 6h42l6 6v4H37" fill="none" stroke="url(#line)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
<g stroke="#08d9f4" stroke-width="3"><path d="M35 51v42M59 34v45M83 45v54"/></g>
<g fill="#22efaa"><rect x="54" y="45" width="10" height="23" rx="2"/><rect x="78" y="59" width="10" height="27" rx="2"/></g>
<path d="M27 103 101 28m0 0-13 3m13-3-3 14" fill="none" stroke="#22efaa" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
fs.writeFileSync(path.join(root, "branding", "sensei-mark.svg"), senseiMark + "\n");
for (const old of ["pocket-trade-robot-hero-mark.png", "pocket-trade-robot-icon-master.png"]) {
  const oldPath = path.join(root, "branding", old);
  if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
}
for (const oldIcon of ["icon.ico", "favicon.ico"]) {
  const oldPath = path.join(root, oldIcon);
  if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
}
let dashboardBrandHtml = read("dashboard.html").replace('<link rel="icon" href="icon.ico"/>', '<link rel="icon" type="image/png" sizes="32x32" href="icon32.png"/>').replace('<link rel="shortcut icon" href="favicon.ico"/>', '<link rel="shortcut icon" href="icon32.png"/>');
write("dashboard.html", dashboardBrandHtml);


// Final visible-brand sweep across all shipped runtime/UI files; preserve internal PT compatibility identifiers.
for (const name of ["server-client.js", "page-bridge.js", "background.js", "content.js", "dashboard.html", "dashboard.js"]) {
  let branded = read(name);
  branded = branded
    .replaceAll("Pocket TRADE ROBOT", "SENSEI")
    .replaceAll("Pocket TRADE", "SENSEI")
    .replaceAll("Pockettraderobotsoftware", "senseiwip")
    .replaceAll("@senseiwipsoftware", "@senseiwip")
    .replaceAll("https://t.me/+uhYcu8xVxJ9jY2Zi", "https://t.me/senseiwip")
    .replaceAll("https://pockettraderobot.ru/", "https://t.me/senseiwip")
    .replaceAll("https://pockettraderobot.ru", "https://t.me/senseiwip");
  write(name, branded);
}

// Rebrand every translation bundle and browser-action label as well; otherwise language switching
// can reintroduce the vendor name even when the Russian dashboard header says SENSEI.
for (const name of ["i18n.js", "i18n-bundled.js", "vpn-required.js", "vpn-required.html", "dashboard.css"]) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  let localized = read(name)
    .replaceAll("Pocket TRADE ROBOT", "SENSEI")
    .replaceAll("Pocket TRADE", "SENSEI")
    .replaceAll("PocketTradeRobot.ru", "SENSEI")
    .replaceAll("pockettraderobot.ru", "t.me/senseiwip")
    .replaceAll("remote.pockettraderobot.online", apiHost)
    .replaceAll("pockettraderobot.online", apiHost)
    .replaceAll("TradeRobotSoftwareSupport", "senseiwip");
  write(name, localized);
}
for (const locale of ["ru", "en", "es", "hi", "ar"]) {
  const name = "_locales/" + locale + "/messages.json";
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  let messages = read(name)
    .replaceAll("Pocket TRADE ROBOT", "SENSEI")
    .replaceAll("Pocket TRADE", "SENSEI")
    .replaceAll("PocketTradeRobot.ru", "SENSEI")
    .replaceAll("pockettraderobot.ru", "t.me/senseiwip");
  write(name, messages);
}


// SENSEI responsive terminal layout: the retained desktop shell becomes a true
// touch-first single-column workspace on phones, with a horizontally scrollable
// bottom navigation. No dashboard IDs or business logic are changed.
const mobileCss = `
.mobileOnlyNav{display:none!important}
@media (max-width: 760px) {
  html, body {
    width: 100% !important; min-width: 0 !important; max-width: 100% !important;
    height: 100% !important; min-height: 100% !important; overflow: hidden !important;
    overscroll-behavior: none;
  }
  body { font-size: 14px; }
  .appShell {
    width: 100% !important; height: 100dvh !important; min-height: 0 !important;
    display: grid !important; grid-template-columns: minmax(0,1fr) !important;
    grid-template-rows: minmax(0,1fr) auto !important; overflow: hidden !important;
  }
  .workspace {
    grid-row: 1; grid-column: 1; width: 100%; min-width: 0 !important;
    min-height: 0 !important; height: auto !important; overflow-x: hidden !important;
    overflow-y: auto !important; -webkit-overflow-scrolling: touch;
  }
  .sidebar {
    grid-row: 2; grid-column: 1; position: relative !important; z-index: 50;
    width: 100% !important; min-width: 0 !important; height: auto !important;
    max-height: 76px; padding: 6px 5px max(6px, env(safe-area-inset-bottom)) !important;
    display: block !important; overflow: hidden !important;
    border-right: 0 !important; border-top: 1px solid rgba(39,214,255,.25) !important;
    background: rgba(4,10,27,.97) !important;
    box-shadow: 0 -12px 32px rgba(0,0,0,.32); backdrop-filter: blur(18px);
  }
  .sidebar > .brand, .sidebar > .planCard, .sidebar > .terminalButton,
  .sidebar .sidebarTools, .sidebar > .referralNav { display: none !important; }
  .sidebar > .nav {
    width: 100% !important; height: 60px; margin: 0 !important; padding: 0 2px 3px;
    display: flex !important; flex-direction: row !important; align-items: stretch;
    gap: 5px !important; overflow-x: auto !important; overflow-y: hidden !important;
    scrollbar-width: none; overscroll-behavior-x: contain;
  }
  .sidebar > .nav::-webkit-scrollbar { display: none; }
  .sidebar .navGroup { display: contents !important; }
  .sidebar .navGroupLabel { display: none !important; }
  .sidebar .tab {
    flex: 0 0 68px !important; width: 68px !important; min-width: 68px !important;
    min-height: 54px !important; padding: 5px 3px !important; margin: 0 !important;
    display: grid !important; grid-template-columns: 1fr !important;
    grid-template-rows: 25px auto !important; justify-items: center; align-content: center;
    gap: 2px !important; border-radius: 10px !important; text-align: center !important;
  }
  .sidebar .tab > span {
    grid-row: 1 !important; width: 24px !important; height: 24px !important;
    font-size: 17px !important;
  }
  .sidebar .tab b {
    grid-row: 2; display: block; max-width: 100%; overflow: hidden;
    color: #b9c7df; font-size: 8px !important; line-height: 1.15;
    text-overflow: ellipsis; white-space: nowrap;
  }
  .sidebar .tab small { display: none !important; }
  .sidebar .mobileOnlyNav { display: grid !important; }
  /* Keep the bottom bar focused; every secondary section remains available in the section picker. */
  .sidebar .tab[data-tab="tester"], .sidebar .tab[data-tab="statistics"],
  .sidebar .tab[data-tab="remote"], .sidebar .tab[data-tab="notifications"],
  .sidebar .tab[data-tab="contacts"], .sidebar .tab[data-tab="settings"],
  .sidebar .tab[data-tab="referral"] { display: none !important; }
  .sidebar > .nav { justify-content: space-around !important; }
  .sidebar .tab[data-tab="account"], .sidebar .tab[data-tab="market"],
  .sidebar .tab[data-tab="trade"], .sidebar .tab[data-tab="strategies"],
  .sidebar .tab[data-tab="premium"] { flex: 1 1 20% !important; width: auto !important; min-width: 0 !important; max-width: 92px !important; }
  .sidebar .tab.active { box-shadow: inset 0 2px 0 var(--cyan), 0 0 15px rgba(18,217,239,.08) !important; }
  .header {
    min-height: 62px !important; padding: 10px 12px !important; gap: 8px;
    align-items: center !important; position: sticky !important; top: 0 !important;
    z-index: 20; background: rgba(4,9,25,.96) !important; backdrop-filter: blur(14px);
  }
  .header { display: flex !important; flex-wrap: wrap !important; justify-content: space-between !important; }
  .header > div:first-child { flex: 1 1 100% !important; min-width: 0 !important; }
  .header .miniBrand { display: block !important; margin: 0 !important; font-size: 10px !important; letter-spacing: .12em; }
  .header .miniBrand em { display: inline !important; }
  .header .eyebrow, .header p, .header h2 { display: none !important; }
  .compactNav { display: flex !important; flex: 1 1 48% !important; min-width: 0 !important; max-width: 58% !important; align-items: center !important; gap: 6px !important; }
  .compactNav > span { display: none !important; }
  .compactNav select { min-width: 0 !important; width: 100% !important; height: 40px !important; }
  .headerActions { flex: 0 1 auto !important; min-width: 0 !important; margin-left: auto !important; gap: 5px !important; flex-wrap: nowrap !important; }
  .headerActions > * { max-width: 42vw !important; }
  .headerActions .topUtilityBar, .headerActions .terminalLanguageDock { display: none !important; }
  .connectionBadge { padding: 7px 8px !important; font-size: 9px !important; white-space: nowrap !important; }
  .trialHeaderIndicator { max-width: 40vw !important; }
  .content { width: 100%; min-width: 0 !important; padding: 11px 10px 22px !important; overflow: visible !important; }
  .view { min-width: 0 !important; }
  .card { min-width: 0 !important; padding: 12px !important; border-radius: 13px !important; }
  .sectionHead { flex-wrap: wrap; }
  .sectionHead h3, .card h3 { font-size: 16px !important; }
  .grid, .accountGrid, .autoGrid, .builderGrid, .marketLayout,
  .settingsGrid, .builderWorkspace, .referralGrid {
    grid-template-columns: minmax(0,1fr) !important;
  }
  .accountMetrics, .statCards { grid-template-columns: repeat(2,minmax(0,1fr)) !important; }
  .formGrid, .formGrid.two, .formGrid.three { grid-template-columns: minmax(0,1fr) !important; }
  .strategyGrid { grid-template-columns: minmax(0,1fr) !important; }
  .strategyCard { min-height: 0 !important; }
  .strategySubnav, .viewSubnav, .builderStepNav { display: flex !important; max-width: 100% !important; overflow-x: auto !important; overscroll-behavior-x: contain; scrollbar-width: none; }
  .strategySubnav::-webkit-scrollbar, .viewSubnav::-webkit-scrollbar, .builderStepNav::-webkit-scrollbar { display: none; }
  .strategySubnav button, .viewSubnav button, .builderStepNav button { flex: 0 0 auto !important; white-space: nowrap !important; min-height: 40px !important; }
  .builderStepNav { display: flex; max-width: 100%; overflow-x: auto; }
  .builderWorkspace > *, .strategyPanel > *, .premiumHeroGrid > *, .referralGrid > * { min-width: 0 !important; }
  .buttonRow { display: grid !important; grid-template-columns: minmax(0,1fr) !important; }
  .buttonRow > button, .buttonRow > a, .primary, .secondary, .ghost { width: 100%; min-height: 42px !important; }
  input, select, textarea { max-width: 100%; min-height: 42px !important; font-size: 14px !important; }
  .tableWrap, .assetCatalog, .streamsList { max-width: 100%; overflow-x: auto !important; }
  table { min-width: 560px; }
  .appFooter { margin: 10px 10px 12px !important; }
}
  /* SENSEI mobile trade cockpit: clearer hierarchy for touch use. */
  .tradeSectionNav {
    position: sticky; top: 61px; z-index: 19; display: flex; gap: 7px;
    padding: 8px 0 10px; margin: 0 0 3px;
    background: rgba(4,9,25,.96); backdrop-filter: blur(12px);
  }
  .tradeSectionNav button {
    flex: 1 1 50%; min-height: 39px; border-radius: 10px;
    border: 1px solid rgba(75,159,195,.24); color: #a9bfd5;
    background: rgba(9,24,49,.92); font-size: 12px; font-weight: 750;
  }
  .tradeSectionNav button.active {
    color: #e8fcff; border-color: rgba(30,218,238,.55);
    background: linear-gradient(120deg, rgba(7,119,150,.34), rgba(11,54,91,.58));
    box-shadow: inset 0 0 0 1px rgba(37,220,239,.08);
  }
  #trade-section-auto, #trade-section-risk { scroll-margin-top: 116px; }
  #view-trade .autoMainCard {
    border: 1px solid rgba(30,214,238,.28) !important;
    background: linear-gradient(155deg, rgba(10,29,59,.98), rgba(5,13,31,.98)) !important;
    box-shadow: 0 14px 36px rgba(0,0,0,.24), inset 0 1px 0 rgba(255,255,255,.035);
  }
  #view-trade .autoMainCard > .sectionHead { align-items: center !important; }
  #view-trade .autoMainCard .eyebrow,
  #view-strategies .builderStepTitle > div > small { color: #80a9c8 !important; }
  #view-trade .autoState {
    min-height: 58px; padding: 12px 13px !important; margin: 12px 0 15px !important;
    border: 1px solid rgba(130,160,190,.18); border-radius: 12px;
    background: rgba(3,10,25,.58);
  }
  #view-trade .autoConfigBlock {
    padding: 13px !important; margin-top: 12px !important;
    border: 1px solid rgba(102,155,190,.17) !important;
    border-radius: 13px !important; background: rgba(5,15,34,.72) !important;
  }
  #view-trade .autoConfigBlockHead { gap: 9px !important; align-items: flex-start !important; }
  #view-trade .autoConfigBlockHead em { white-space: nowrap; }
  #view-trade .autoConfigBlock label,
  #view-trade .riskLimitsBlock label { min-width: 0 !important; }
  #view-trade .autoConfigBlock input,
  #view-trade .autoConfigBlock select,
  #view-trade .riskLimitsBlock input,
  #view-trade .martingaleControls select {
    width: 100% !important; border-radius: 10px !important;
    background-color: #091a35 !important; border-color: rgba(89,163,201,.28) !important;
  }
  #view-trade #saveAutoTrade {
    position: relative; margin-top: 14px !important; min-height: 48px !important;
    border-radius: 12px !important; font-weight: 800; letter-spacing: .01em;
  }
  #view-trade .riskCard {
    border: 1px solid rgba(255,180,90,.18) !important;
    background: linear-gradient(155deg, rgba(31,25,32,.96), rgba(9,15,31,.98)) !important;
  }
  #view-trade .riskLimitsBlock, #view-trade .martingalePanel {
    padding: 12px !important; border-radius: 12px !important;
    background: rgba(4,11,26,.58) !important; border: 1px solid rgba(255,255,255,.07);
  }
  #view-strategies .strategySubnav {
    position: sticky; top: 61px; z-index: 18; padding: 5px 0 8px;
    background: rgba(4,9,25,.96); backdrop-filter: blur(12px);
  }
  #view-strategies .strategyPanel .card,
  #view-strategies .builderWorkspace .card {
    border: 1px solid rgba(49,190,220,.16) !important;
    background: linear-gradient(155deg, rgba(9,24,49,.97), rgba(5,12,29,.98)) !important;
  }
  #view-strategies .builderStep {
    padding: 13px !important; border-radius: 12px;
    background: rgba(3,10,25,.48); border: 1px solid rgba(91,154,190,.13);
  }
  #view-strategies .builderStepTitle { align-items: flex-start !important; gap: 10px !important; }
  #view-strategies .builderStepTitle > span {
    flex: 0 0 29px; width: 29px; height: 29px; display: grid; place-items: center;
    border-radius: 9px; background: rgba(20,207,230,.12); color: #4de4f0;
  }
@media (max-width: 760px) {
  /* Strategy builder: keep all five stages readable without shrinking controls. */
  #view-strategies .builderStepNav {
    width: 100%; gap: 7px !important; padding: 5px 1px 9px;
    scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch;
  }
  #view-strategies .builderStepNav button {
    flex: 0 0 auto !important; min-width: 104px !important;
    padding: 8px 12px !important; border-radius: 10px !important;
    scroll-snap-align: start; font-size: 12px !important;
  }
  #view-strategies .builderStep {
    width: 100%; min-width: 0 !important; margin-bottom: 11px !important;
    scroll-margin-top: 145px;
  }
  #view-strategies .builderStep input:not([type="checkbox"]):not([type="radio"]),
  #view-strategies .builderStep select,
  #view-strategies .builderStep textarea {
    box-sizing: border-box !important; width: 100% !important;
    max-width: 100% !important; min-width: 0 !important;
  }
  #view-strategies .builderStep label {
    min-width: 0 !important; overflow-wrap: anywhere;
  }
  #view-strategies .builderStep input[type="checkbox"],
  #view-strategies .builderStep input[type="radio"] {
    flex: 0 0 auto; width: 18px !important; min-height: 18px !important;
  }
  #view-strategies .builderStep .buttonRow {
    grid-template-columns: minmax(0,1fr) !important;
  }
}
@media (max-width: 390px) {
  .header h2 { font-size: 15px !important; }
  .headerActions .usageBadge, .headerActions .planPill { display: none !important; }
  .sidebar .tab { flex-basis: 62px !important; width: 62px !important; min-width: 62px !important; }
  .content { padding-left: 8px !important; padding-right: 8px !important; }
  .accountMetrics strong, .statCards strong { font-size: 18px !important; }
}
@media (min-width: 761px) and (max-width: 1050px) {
  html, body { min-width: 0 !important; }
  .appShell { grid-template-columns: 190px minmax(0,1fr) !important; }
  .sidebar { min-width: 0; }
  .tab { grid-template-columns: 28px minmax(0,1fr) !important; }
  .content { padding-left: 12px !important; padding-right: 12px !important; }
}
`;
const dashboardCssPath = path.join(root, "dashboard.css");
if (fs.existsSync(dashboardCssPath)) {
  const existingCss = read("dashboard.css");
  if (!existingCss.includes("SENSEI responsive terminal layout")) {
    write("dashboard.css", existingCss + "\n\n/* SENSEI responsive terminal layout */\n" + mobileCss);
  }
}

// Append builder refinements separately: the main responsive block is guarded as a one-time migration.
const builderMobileCss = "/* SENSEI builder mobile stage navigation */\n@media (max-width: 760px) {\n  #view-strategies .builderStepNav {\n    width: 100%; gap: 7px !important; padding: 5px 1px 9px;\n    scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch;\n  }\n  #view-strategies .builderStepNav button {\n    flex: 0 0 auto !important; min-width: 104px !important;\n    padding: 8px 12px !important; border-radius: 10px !important;\n    scroll-snap-align: start; font-size: 12px !important;\n  }\n  #view-strategies .builderStep {\n    width: 100%; min-width: 0 !important; margin-bottom: 11px !important;\n    scroll-margin-top: 145px;\n  }\n  #view-strategies .builderStep input:not([type=\"checkbox\"]):not([type=\"radio\"]),\n  #view-strategies .builderStep select,\n  #view-strategies .builderStep textarea {\n    box-sizing: border-box !important; width: 100% !important;\n    max-width: 100% !important; min-width: 0 !important;\n  }\n  #view-strategies .builderStep label {\n    min-width: 0 !important; overflow-wrap: anywhere;\n  }\n  #view-strategies .builderStep input[type=\"checkbox\"],\n  #view-strategies .builderStep input[type=\"radio\"] {\n    flex: 0 0 auto; width: 18px !important; min-height: 18px !important;\n  }\n  #view-strategies .builderStep .buttonRow {\n    grid-template-columns: minmax(0,1fr) !important;\n  }\n}";
if (fs.existsSync(dashboardCssPath)) {
  const existingCss = read("dashboard.css");
  if (!existingCss.includes("SENSEI builder mobile stage navigation")) {
    write("dashboard.css", existingCss + "\n\n" + builderMobileCss + "\n");
  }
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
  "Pocket Option MV3 bridge and extension mechanics retained; visible dashboard branding changed to SENSEI. The legacy dashboard layout is not yet a full independent redesign.",
  "SENSEI API: " + apiBase,
  "Signal WebSocket: " + wsBase,
  "Third-party cache bridge disabled; market data must use the Pocket Option page bridge until a SENSEI candle service is implemented.",
  "SENSEI strategy WebSocket adapter processes original-client market_snapshot packets and returns correlated engine_status/signal messages.",
  "Original built-in strategy IDs use explicitly labeled SENSEI approximations; the original vendor server algorithms were not included in the supplied extension archive.",
  "Original vendor AI model is not included and remains unavailable. The SENSEI server-side custom-strategy evaluator is included in this branch; only validated supported configurations are executable, and unsupported rules are reported unavailable.",
  "Automated execution is enabled only for Premium DEMO accounts after server-issued one-time permits and a MAIN-world active-DEMO check. REAL trading remains disabled.",
  "This archive is for integration testing only, not public distribution.",
  "Vendor product links and visible Pocket TRADE ROBOT labels are replaced with SENSEI branding and the SENSEI Telegram support channel. Internal compatibility identifiers remain where required by the retained bridge."
].join("\n") + "\n";
fs.writeFileSync(path.join(root, "SENSEI_PORT_STATUS.txt"), status);
console.log("Patched original extension. API=" + apiBase + " files=" + fs.readdirSync(root).length);
