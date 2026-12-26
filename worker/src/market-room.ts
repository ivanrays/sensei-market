import { evaluateStrategy, STRATEGIES } from "../../src/core/strategies/engine";
import { buildSenseiEntitlement, isTradeAccountModeConsistent, isTradeAccountUidConsistent, normalizeTradeAccountMode } from "./license";
import { customStrategyEngineSupport, evaluateCustomStrategy, selectCustomStrategyCandles } from "./custom-strategy";
import { isClosedBucket } from "./candle-history";
type Timeframe = "5s" | "10s" | "15s" | "30s" | "1m" | "2m" | "3m" | "5m" | "10m" | "15m" | "30m" | "1h" | "4h" | "1d";
interface NormalizedTick { symbol: string; timestamp: number; price: number; volume?: number; source: string; }
interface StoredCandle { symbol: string; timeframe: Timeframe; time: number; open: number; high: number; low: number; close: number; volume: number; tickCount: number; firstTickAt?: number; lastTickAt?: number; }
interface Snapshot { symbol: string; connected: boolean; lastTickAt: number | null; lastPrice: number | null; source: string | null; }
const FRAME_MS: Record<Timeframe, number> = { "5s": 5_000, "10s": 10_000, "15s": 15_000, "30s": 30_000, "1m": 60_000, "2m": 120_000, "3m": 180_000, "5m": 300_000, "10m": 600_000, "15m": 900_000, "30m": 1_800_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000 };
const FRAMES = Object.keys(FRAME_MS) as Timeframe[];
const FRESH_MS = 15_000;
function publicStrategyCatalog(): Array<Record<string, unknown>> {
  return [
    ...STRATEGIES.map((item) => ({
      id: item.id, title: item.name, name: item.name, category: item.category,
      available: true, implemented: true, engineReady: true,
      compatibilityMode: item.id.startsWith("builtin-") ? "sensei-approximation" : "native-sensei",
      description: item.id.startsWith("builtin-")
        ? "SENSEI-compatible implementation. Original vendor strategy algorithm was not included in the supplied extension archive; this is an explicitly labeled SENSEI adaptation."
        : "Native SENSEI strategy engine.",
    })),
    { id: "builtin-ai", title: "SENSEI AI Analysis", name: "SENSEI AI Analysis", category: "hybrid", ai: true, premium: true, available: false, implemented: false, engineReady: false, compatibilityNote: "AI_ENGINE_NOT_INCLUDED", description: "The original AI model was not included in the supplied archive; SENSEI AI analysis is not available in this build." },
  ];
}
function customStrategyCatalogItem(item: Record<string, unknown>): Record<string, unknown> {
  const config = item.config && typeof item.config === "object" ? item.config : null;
  const support = customStrategyEngineSupport(config);
  return { ...item, available: support.supported, engineReady: support.supported, compatibilityNote: support.reason };
}
function candleKey(symbol: string, timeframe: Timeframe, time: number): string {
  return `candle:${symbol}:${timeframe}:${String(time).padStart(13, "0")}`;
}
export class MarketRoom {
  private readonly sockets = new Map<WebSocket, { symbol: string; pocketUid: string; assets: string[]; strategyIds: string[]; period: number; duration: number; strategyMode: "best" | "independent"; revision: number; strategyPeriods: Record<string, number>; strategyDurations: Record<string, number>; lastDataThrough: Map<string, number> }>();
  private readonly latest = new Map<string, NormalizedTick>();
  private readonly historySeen = new Set<string>();
  private readonly historySeenQueue: string[] = [];
  constructor(private readonly state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/license/premium/devices" && request.method === "GET") {
      const pocketUid = String(url.searchParams.get("pocketUid") ?? "").trim();
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(pocketUid)) return Response.json({ error: "INVALID_POCKET_UID" }, { status: 400 });
      const rows = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:device:${pocketUid}:` });
      const devices = [...rows.values()].sort((x, y) => Number(y.lastSeenAt ?? 0) - Number(x.lastSeenAt ?? 0));
      const withStatus = await Promise.all(devices.map(async (device) => ({
        ...device,
        premium: await this.state.storage.get<boolean>(`license:premium:${pocketUid}:${String(device.installationId ?? "")}`) === true
      })));
      return Response.json({ ok: true, devices: withStatus }, { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname === "/license/premium/check" && request.method === "GET") {
      const pocketUid = String(url.searchParams.get("pocketUid") ?? "").trim();
      const installationId = String(url.searchParams.get("installationId") ?? "").trim();
      if (!pocketUid || !installationId) return Response.json({ error: "INVALID_DEVICE_IDENTITY" }, { status: 400 });
      const premium = await this.state.storage.get<boolean>(`license:premium:${pocketUid}:${installationId}`);
      return Response.json({ premium: premium === true }, { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname === "/license/premium/device" && request.method === "POST") {
      const body = await request.json() as { pocketUid?: string; installationId?: string; action?: string };
      const pocketUid = String(body.pocketUid ?? "").trim();
      const installationId = String(body.installationId ?? "").trim();
      const action = String(body.action ?? "").trim();
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(pocketUid) || !/^[A-Za-z0-9._-]{1,128}$/.test(installationId) || !["grant", "revoke"].includes(action)) {
        return Response.json({ error: "INVALID_PREMIUM_DEVICE_REQUEST" }, { status: 400 });
      }
      const key = `license:premium:${pocketUid}:${installationId}`;
      if (action === "grant") await this.state.storage.put(key, true);
      else await this.state.storage.delete(key);
      return Response.json({ ok: true, action, premium: action === "grant" });
    }

    if (url.pathname === "/license/bootstrap" && request.method === "POST") {
      const body = await request.json() as { pocketUid?: string; installationId?: string; entitlement?: Record<string, unknown>; premiumAllowlisted?: boolean };
      const pocketUid = String(body.pocketUid ?? "");
      const installationId = String(body.installationId ?? "");
      if (!pocketUid || !installationId || !body.entitlement) return Response.json({ error: "Invalid bootstrap payload" }, { status: 400 });
      const sessionToken = `sensei_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
      const now = Date.now();
      await this.state.storage.put(`license:device:${pocketUid}:${installationId}`, { pocketUid, installationId, firstSeenAt: now, lastSeenAt: now });
      await this.state.storage.put(`license:session:${sessionToken}`, {
        pocketUid, installationId, entitlement: body.entitlement, premiumAllowlisted: body.premiumAllowlisted === true, createdAt: now, lastSeenAt: now
      });
      await this.scheduleCleanupAt(now + 30 * 24 * 60 * 60 * 1000);
      const storedStrategies = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:strategy:${pocketUid}:` });
      return Response.json({
        ok: true, sessionToken, entitlement: body.entitlement,
        strategies: [...publicStrategyCatalog(), ...[...storedStrategies.values()].map(customStrategyCatalogItem)], deletedCustomStrategyIds: [], notifications: [],
        wsUrl: null
      }, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/license/heartbeat" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const key = `license:session:${token}`;
      const session = await this.state.storage.get<{ pocketUid: string; installationId: string; entitlement: Record<string, unknown>; premiumAllowlisted?: boolean; createdAt: number; lastSeenAt: number }>(key);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) {
        return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      }
      const storedPremium = await this.state.storage.get<boolean>(`license:premium:${session.pocketUid}:${session.installationId}`);
      session.entitlement = buildSenseiEntitlement(session.premiumAllowlisted === true || storedPremium === true) as unknown as Record<string, unknown>;
      session.lastSeenAt = Date.now();
      await this.state.storage.put(key, session);
      const storedStrategies = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:strategy:${session.pocketUid}:` });
      return Response.json({ ok: true, entitlement: session.entitlement, strategies: [...publicStrategyCatalog(), ...[...storedStrategies.values()].map(customStrategyCatalogItem)], deletedCustomStrategyIds: [], notifications: [] }, {
        headers: { "cache-control": "no-store" }
      });
    }

    if (url.pathname === "/license/permit" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const sessionKey = `license:session:${token}`;
      const session = await this.state.storage.get<{ pocketUid: string; installationId: string; entitlement: Record<string, any>; createdAt: number }>(sessionKey);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ ok: false, allowed: false, reason: "SESSION_EXPIRED" }, { status: 401 });
      const payload = await request.json() as Record<string, unknown>;
      const accountMode = normalizeTradeAccountMode(payload.accountMode);
      const isDemo = payload.isDemo === true;
      const accountUid = String(payload.accountUid ?? "").trim();
      const asset = String(payload.asset ?? "").trim().slice(0, 120);
      const action = String(payload.action ?? "").trim().toUpperCase();
      const amount = Number(payload.amount);
      const duration = Number(payload.duration);
      if (!isTradeAccountModeConsistent(accountMode, isDemo)) {
        return Response.json({ ok: true, allowed: false, reason: "ACCOUNT_MODE_MISMATCH" });
      }
      if (!isTradeAccountUidConsistent(accountUid, session.pocketUid)) {
        return Response.json({ ok: true, allowed: false, reason: "ACCOUNT_UID_MISMATCH" });
      }
      if (accountMode !== "DEMO" && session.entitlement?.features?.realTrading !== true) {
        return Response.json({ ok: true, allowed: false, reason: "REAL_TRADING_UNAVAILABLE" });
      }
      if (session.entitlement?.premium !== true || session.entitlement?.features?.autoTrading !== true) {
        return Response.json({ ok: true, allowed: false, reason: "AUTOTRADING_UNAVAILABLE", entitlement: session.entitlement });
      }
      if (!/^#?[A-Z0-9][A-Z0-9._-]{0,119}$/i.test(asset) || !["CALL", "PUT", "UP", "DOWN", "BUY", "SELL"].includes(action) || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 || !Number.isFinite(duration) || duration <= 0 || duration > 86_400) {
        return Response.json({ ok: true, allowed: false, reason: "INVALID_TRADE_REQUEST" });
      }
      const requestId = String(payload.requestId ?? "").trim().slice(0, 128);
      const strategyId = String(payload.strategyId ?? "").trim().slice(0, 128);
      const source = String(payload.source ?? "autotrade").trim().slice(0, 64);
      const periodValue = Number(payload.period ?? payload.analysisPeriod);
      const period = Number.isFinite(periodValue) && periodValue > 0 ? Math.min(86_400, periodValue) : null;
      if (!requestId) return Response.json({ ok: true, allowed: false, reason: "REQUEST_ID_REQUIRED" });
      const duplicateKey = `license:permit-request:${token}:${accountMode}:${requestId}`;
      const existing = await this.state.storage.get<{ ticket: string; expiresAt: number }>(duplicateKey);
      if (existing && existing.expiresAt > Date.now()) {
        return Response.json({ ok: true, allowed: true, duplicate: true, executionTicket: existing.ticket, expiresInSeconds: Math.max(1, Math.floor((existing.expiresAt - Date.now()) / 1000)), entitlement: session.entitlement });
      }
      const ticket = `snt_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
      const expiresAt = Date.now() + 30_000;
      const ticketData = { sessionToken: token, pocketUid: session.pocketUid, installationId: session.installationId, requestId, strategyId, source, period, asset, action, amount, duration, accountMode, isDemo, expiresAt, consumed: false };
      await this.state.storage.put(`license:ticket:${ticket}`, ticketData);
      await this.state.storage.put(duplicateKey, { ticket, expiresAt });
      await this.scheduleCleanupAt(expiresAt);
      return Response.json({ ok: true, allowed: true, duplicate: false, executionTicket: ticket, expiresInSeconds: 30, entitlement: session.entitlement });
    }
    if (url.pathname === "/license/consume" && request.method === "POST") {
      const payload = await request.json() as { ticket?: string };
      const ticket = String(payload.ticket ?? "").trim();
      if (!ticket.startsWith("snt_")) return Response.json({ ok: false, error: "TRADE_TICKET_REJECTED" }, { status: 403 });
      const key = `license:ticket:${ticket}`;
      const data = await this.state.storage.transaction(async (txn) => {
        const current = await txn.get<{
          expiresAt: number; consumed: boolean; requestId: string; pocketUid: string;
          asset: string; action: string; amount: number; duration: number;
          strategyId?: string; source?: string; period?: number | null;
          accountMode: "DEMO" | "GOLD" | "REAL"; isDemo: boolean; installationId: string;
        }>(key);
        if (!current || current.consumed || current.expiresAt <= Date.now()) return null;
        current.consumed = true;
        await txn.put(key, current);
        return current;
      });
      if (!data) return Response.json({ ok: false, error: "TRADE_TICKET_EXPIRED_OR_USED" }, { status: 403 });
      // The MAIN-world broker bridge validates every field against the request
      // before it sends openOrder. Return the exact server-authorized payload;
      // returning only requestId made the original execution client reject it.
      return Response.json({
        ok: true,
        requestId: data.requestId,
        asset: data.asset,
        action: data.action === "PUT" || data.action === "DOWN" || data.action === "SELL" ? "put" : "call",
        amount: data.amount,
        duration: data.duration,
        strategyId: data.strategyId ?? null,
        source: data.source ?? null,
        period: data.period ?? null,
        accountMode: data.accountMode,
        isDemo: data.isDemo,
        pocketUid: data.pocketUid,
        consumedAt: Date.now()
      });
    }
    if (url.pathname === "/license/report" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ pocketUid: string; createdAt: number; entitlement: Record<string, unknown> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ ok: false, error: "SESSION_EXPIRED" }, { status: 401 });
      const payload = await request.json() as Record<string, unknown>;
      const id = crypto.randomUUID();
      const receivedAt = Date.now();
      const expiresAt = receivedAt + 30 * 24 * 60 * 60 * 1000;
      await this.state.storage.put(`license:report:${session.pocketUid}:${receivedAt}:${id}`, { ...payload, receivedAt, expiresAt, pocketUid: session.pocketUid });
      await this.scheduleCleanupAt(expiresAt);
      return Response.json({ ok: true, received: true });
    }



    if (url.pathname === "/license/strategy-tester/config" && request.method === "GET") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ createdAt: number; entitlement: Record<string, any> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      if (session.entitlement?.premium !== true || session.entitlement?.features?.strategyTester !== true) return Response.json({ error: "PREMIUM_REQUIRED" }, { status: 403 });
      return Response.json({
        ok: true,
        strategies: STRATEGIES.map((item) => ({
          id: item.id, title: item.name, description: item.category,
          category: item.category, custom: false, engineReady: true,
          supportedTimeframes: item.supportedTimeframes,
          defaultExpirySeconds: item.defaultExpirySeconds
        })),
        limits: { maxAssets: 5, maxCandlesPerSet: 800, maxStrategies: STRATEGIES.length }
      });
    }
    if (url.pathname === "/license/strategy-tester/run" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ createdAt: number; entitlement: Record<string, any> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      if (session.entitlement?.premium !== true || session.entitlement?.features?.strategyTester !== true) return Response.json({ error: "PREMIUM_REQUIRED" }, { status: 403 });
      const payload = await request.json() as Record<string, any>;
      const strategyIds = Array.isArray(payload.strategyIds) ? [...new Set(payload.strategyIds.map(String))].slice(0, STRATEGIES.length) : [];
      const assets = Array.isArray(payload.assets) ? [...new Set(payload.assets.map(String))].slice(0, 5) : [];
      const periods = Array.isArray(payload.timeframes) ? [...new Set(payload.timeframes.map(Number))].filter(Number.isFinite) : [];
      const expirations = Array.isArray(payload.expirations) ? [...new Set(payload.expirations.map(Number))].filter((v) => Number.isFinite(v) && v > 0 && v <= 86400) : [];
      const history = payload.history && typeof payload.history === "object" ? payload.history : {};
      const amount = Math.max(0.01, Math.min(1_000_000, Number(payload.amount) || 1));
      const minPayout = Math.max(0, Math.min(100, Number(payload.minPayout) || 0));
      if (!strategyIds.length || !assets.length || !periods.length || !expirations.length) return Response.json({ error: "STRATEGY_ASSET_TIMEFRAME_AND_EXPIRY_REQUIRED" }, { status: 400 });
      if (strategyIds.length * assets.length * periods.length * expirations.length > 720) return Response.json({ error: "TEST_MATRIX_TOO_LARGE", limits: { maxAssets: 5, maxCandlesPerSet: 800, maxStrategies: STRATEGIES.length } }, { status: 413 });
      const frameBySeconds: Record<number, "1m" | "3m" | "5m" | "15m"> = { 60: "1m", 180: "3m", 300: "5m", 900: "15m" };
      const detailResults: Record<string, any>[] = [];
      const aggregates = new Map<string, Record<string, any>>();
      let skippedGaps = 0, skippedExpirations = 0, unknownPayout = 0;
      for (const strategyId of strategyIds) {
        const strategy = STRATEGIES.find((item) => item.id === strategyId);
        if (!strategy) continue;
        for (const asset of assets) {
          for (const period of periods) {
            const timeframe = frameBySeconds[period];
            if (!timeframe || !strategy.supportedTimeframes.includes(timeframe)) continue;
            const record = history[`${asset}|${period}`] ?? history[`${asset}|${String(period)}`];
            const rawCandles = Array.isArray(record?.candles) ? record.candles.slice(0, 800) : [];
            const candles = rawCandles.map((c: any) => ({
              symbol: asset, timeframe,
              timestamp: Number(c.timestamp ?? c.time ?? c.t) < 1e12 ? Number(c.timestamp ?? c.time ?? c.t) * 1000 : Number(c.timestamp ?? c.time ?? c.t),
              open: Number(c.open ?? c.o), high: Number(c.high ?? c.h),
              low: Number(c.low ?? c.l), close: Number(c.close ?? c.c),
              volume: Number(c.volume ?? c.v ?? 0), tickCount: Number(c.tickCount ?? 0),
              isClosed: c.isClosed !== false
            })).filter((c: any) => Number.isFinite(c.timestamp) && [c.open,c.high,c.low,c.close].every(Number.isFinite))
              .sort((a: any,b: any) => a.timestamp-b.timestamp);
            if (candles.length < strategy.minimumCandles + 2) continue;
            const rawPayout = Number(record?.payout);
            const payout = Number.isFinite(rawPayout) && rawPayout > 0 ? (rawPayout <= 1 ? rawPayout * 100 : rawPayout) : null;
            if (payout == null) unknownPayout += 1;
            if (payout != null && payout < minPayout) continue;
            const signalRows: Array<{ index: number; direction: "CALL" | "PUT" }> = [];
            for (let idx = strategy.minimumCandles - 1; idx < candles.length - 1; idx += 1) {
              const signal = evaluateStrategy(strategyId, { symbol: asset, timeframe, candles: candles.slice(0, idx + 1), now: candles[idx].timestamp });
              if (signal.direction === "CALL" || signal.direction === "PUT") signalRows.push({ index: idx, direction: signal.direction });
            }
            for (const expiration of expirations) {
              const row: Record<string, any> = {
                strategyId, strategyTitle: strategy.name, asset, period,
                timeframeLabel: `${period / 60}m`, expiration,
                expirationLabel: expiration >= 60 ? `${expiration / 60}m` : `${expiration}s`,
                payout: payout ?? 0, trades: 0, wins: 0, losses: 0, draws: 0,
                netProfit: 0, equity: 0, peak: 0, maxDrawdown: 0, skippedGaps: 0
              };
              const barMs = period * 1000;
              const barsToExpiry = Math.max(1, Math.ceil(expiration * 1000 / barMs));
              for (const candidate of signalRows) {
                const idx = candidate.index;
                const entryIndex = idx + 1, exitIndex = entryIndex + barsToExpiry - 1;
                if (exitIndex >= candles.length) { skippedExpirations += 1; continue; }
                let contiguous = candles[entryIndex].timestamp - candles[idx].timestamp === barMs;
                for (let cursor = entryIndex + 1; contiguous && cursor <= exitIndex; cursor += 1) contiguous = candles[cursor].timestamp - candles[cursor - 1].timestamp === barMs;
                if (!contiguous) { skippedGaps += 1; row.skippedGaps += 1; continue; }
                const entry = candles[entryIndex].open, exit = candles[exitIndex].close;
                const draw = exit === entry;
                const win = !draw && (candidate.direction === "CALL" ? exit > entry : exit < entry);
                const pnl = draw ? 0 : win ? amount * ((payout ?? 70) / 100) : -amount;
                row.trades += 1;
                if (draw) row.draws += 1; else if (win) row.wins += 1; else row.losses += 1;
                row.netProfit += pnl; row.equity += pnl; row.peak = Math.max(row.peak, row.equity);
                row.maxDrawdown = Math.min(row.maxDrawdown, row.equity - row.peak);
                if (row.trades >= 160) break;
              }
              if (!row.trades) continue;
              row.winRate = row.wins / row.trades * 100;
              row.score = row.winRate * 0.62 + Math.max(-80, row.netProfit) * 2.2 - Math.abs(row.maxDrawdown) * 0.7 + Math.min(18, row.trades / 10);
              detailResults.push(row);
              const key = `${strategyId}|${period}|${expiration}`;
              let agg = aggregates.get(key);
              if (!agg) {
                agg = { strategyId, strategyTitle: strategy.name, asset: `Все выбранные`, assetCount: 0, assetsTested: [], portfolio: true, period, timeframeLabel: `${period / 60}m`, expiration, expirationLabel: row.expirationLabel, payout: payout ?? 0, trades: 0, wins: 0, losses: 0, draws: 0, netProfit: 0, equity: 0, peak: 0, maxDrawdown: 0 };
                aggregates.set(key, agg);
              }
              agg.trades += row.trades; agg.wins += row.wins; agg.losses += row.losses; agg.draws += row.draws;
              agg.netProfit += row.netProfit; agg.equity += row.netProfit; agg.peak = Math.max(agg.peak, agg.equity);
              agg.maxDrawdown = Math.min(agg.maxDrawdown, agg.equity - agg.peak, row.maxDrawdown);
              if (!agg.assetsTested.includes(asset)) agg.assetsTested.push(asset);
              agg.assetCount = agg.assetsTested.length;
            }
          }
        }
      }
      const results = [...aggregates.values()].map((row) => {
        row.winRate = row.trades ? row.wins / row.trades * 100 : 0;
        row.score = row.winRate * 0.62 + Math.max(-80, row.netProfit) * 2.2 - Math.abs(row.maxDrawdown) * 0.7 + Math.min(18, row.trades / 10) + Math.min(10, row.assetCount * 0.35);
        return row;
      }).sort((a,b) => b.score-a.score);
      detailResults.sort((a,b) => b.score-a.score);
      const best = results[0] ?? null;
      return Response.json({
        ok: true, results, detailResults, best,
        recommendation: best ? { strategyId: best.strategyId, timeframe: best.period, expiration: best.expiration, minPayout, assets: assets.slice(0, 5) } : null,
        summary: {
          results: results.length, detailResults: detailResults.length, assets: assets.length,
          precision: "SENSEI_CLOSED_OHLC_REPLAY", skippedGaps, skippedExpirations, unknownPayout,
          message: results.length ? "Портфельный тест завершён на закрытых OHLC-свечах. Исторический результат не гарантирует будущую эффективность." : "Нет сделок по выбранным условиям. Увеличьте историю или выберите другие параметры."
        }
      });
    }

    if (url.pathname === "/license/strategies/custom" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ pocketUid: string; createdAt: number; entitlement: Record<string, any> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      if (session.entitlement?.premium !== true || session.entitlement?.features?.strategyBuilder !== true) return Response.json({ error: "PREMIUM_REQUIRED" }, { status: 403 });
      const payload = await request.json() as Record<string, unknown>;
      const title = String(payload.title ?? payload.name ?? "").trim().slice(0, 100);
      if (!title) return Response.json({ error: "STRATEGY_TITLE_REQUIRED" }, { status: 400 });
      const suppliedConfig = payload.config && typeof payload.config === "object" && !Array.isArray(payload.config) ? payload.config as Record<string, unknown> : {};
      const config: Record<string, unknown> = { ...suppliedConfig, decisionMode: "direction_only" };
      for (const key of ["amountMode","fixedAmount","amount","balancePercent","duration","execution","expirationMode","expirationMultiplier","minPayout","maxAmount","maxConcurrent","maxTrades","maxLossStreak","maxWinStreak","takeProfit","stopLoss","onePerAsset","confidence","minConfidence","martingale","recovery","recoveryConfig","recoveryDurationMode","recoveryMode","recoveryValue","recoverySteps","recoveryPlan","recoveryAfterMax","recoveryStartedAt","recoveryFollowSignal","recoveryAllowConcurrent","recoveryScopeStrategyId","recoveryScopeAsset"]) delete config[key];
      const id = String(payload.id ?? `custom-${crypto.randomUUID()}`).trim().slice(0, 128);
      const strategy = { ...payload, id, title, config, custom: true, updatedAt: new Date().toISOString() };
      await this.state.storage.put(`license:strategy:${session.pocketUid}:${id}`, strategy);
      const stored = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:strategy:${session.pocketUid}:` });
      const strategies = [...stored.values()];
      return Response.json({ ok: true, strategy, strategies, deletedCustomStrategyIds: [] });
    }
    if (url.pathname.startsWith("/license/strategies/custom/") && request.method === "DELETE") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ pocketUid: string; createdAt: number; entitlement: Record<string, any> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      if (session.entitlement?.premium !== true) return Response.json({ error: "PREMIUM_REQUIRED" }, { status: 403 });
      const strategyId = decodeURIComponent(url.pathname.slice("/license/strategies/custom/".length));
      await this.state.storage.delete(`license:strategy:${session.pocketUid}:${strategyId}`);
      const stored = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:strategy:${session.pocketUid}:` });
      return Response.json({ ok: true, deleted: true, strategyId, strategies: [...stored.values()], deletedCustomStrategyIds: [strategyId] });
    }
    if (url.pathname === "/license/ws-ticket" && request.method === "POST") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const session = await this.state.storage.get<{ pocketUid: string; createdAt: number; entitlement: Record<string, unknown> }>(`license:session:${token}`);
      if (!session || Date.now() - session.createdAt > 30 * 24 * 60 * 60 * 1000) return Response.json({ error: "SESSION_EXPIRED" }, { status: 401 });
      const ticket = `sws_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
      const expiresAt = Date.now() + 30_000;
      await this.state.storage.put(`license:ws-ticket:${ticket}`, { pocketUid: session.pocketUid, entitlement: session.entitlement, expiresAt, used: false });
      await this.scheduleCleanupAt(expiresAt);
      return Response.json({ ticket, expiresAt });
    }
    if (url.pathname === "/stream") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const ticket = url.searchParams.get("ticket") ?? "";
      const ticketKey = `license:ws-ticket:${ticket}`;
      const ticketData = await this.state.storage.transaction(async (txn) => {
        const current = await txn.get<{ expiresAt: number; used: boolean; pocketUid: string; entitlement?: Record<string, unknown> }>(ticketKey);
        if (!current || current.used || current.expiresAt <= Date.now()) return null;
        current.used = true;
        await txn.put(ticketKey, current);
        return current;
      });
      if (!ticketData) return Response.json({ error: "WS_TICKET_EXPIRED_OR_USED" }, { status: 401 });
      const pair = new WebSocketPair();
      const client = pair[0], server = pair[1];
      server.accept();
      server.addEventListener("close", () => this.sockets.delete(server));
      server.addEventListener("error", () => this.sockets.delete(server));
      const socketState = { symbol, pocketUid: ticketData.pocketUid, assets: symbol ? [symbol] : [], strategyIds: [] as string[], period: 60, duration: 60, strategyMode: "best" as const, revision: 0, strategyPeriods: {}, strategyDurations: {}, lastDataThrough: new Map<string, number>() };
      this.sockets.set(server, socketState);
      server.addEventListener("message", (event) => {
        const raw = String(event.data ?? "");
        void this.handleSignalSocketMessage(server, raw).catch((error) => {
          // A storage/evaluation exception must not leave the extension waiting for
          // an ACK timeout. Return a terminal engine_status tied to this snapshot.
          try {
            const message = JSON.parse(raw) as Record<string, unknown>;
            if (message.type !== "market_snapshot" || server.readyState !== WebSocket.OPEN) return;
            const snapshot = message.snapshot && typeof message.snapshot === "object"
              ? message.snapshot as Record<string, unknown>
              : {};
            const snapshotId = String(snapshot.snapshotId ?? "").slice(0, 160);
            if (!snapshotId) return;
            const period = Number(snapshot.evaluationPeriod ?? snapshot.period ?? 0);
            // Resolve the transport-level ACK waiter before reporting the terminal
            // engine error; otherwise the client waits for its 60s ACK timeout even
            // though this handler has already received and rejected the snapshot.
            server.send(JSON.stringify({
              type: "market_ack",
              ok: true,
              accepted: true,
              snapshotId,
              asset: String(snapshot.asset ?? snapshot.symbol ?? "").trim().slice(0, 120),
              snapshotKey: String(snapshot.snapshotKey ?? "").slice(0, 256)
            }));
            server.send(JSON.stringify({
              type: "engine_status",
              snapshotId,
              asset: String(snapshot.asset ?? snapshot.symbol ?? "").trim().slice(0, 120),
              snapshotKey: String(snapshot.snapshotKey ?? "").slice(0, 256),
              subscriptionRevision: Number(snapshot.subscriptionRevision) || 0,
              period: Number.isFinite(period) ? period : null,
              state: "error",
              error: "engine_processing_failed",
              evaluations: [],
              signals: 0,
              evaluated: 0,
              missingStrategyIds: [],
              candleCount: 0,
              dataThrough: null,
              dataAgeMs: null,
              staleData: false,
              bootstrapProbe: snapshot.bootstrapProbe === true
            }));
          } catch {
            // Invalid frames and closed sockets cannot be recovered here.
          }
        });
      });
      const latest = symbol ? (this.latest.get(symbol) ?? await this.state.storage.get<NormalizedTick>(`latest:${symbol}`) ?? null) : null;
      if (latest) this.latest.set(symbol, latest);
      const fresh = latest !== null && Date.now() - latest.timestamp <= FRESH_MS;
      server.send(JSON.stringify({ type: "hello", pocketUid: ticketData.pocketUid, entitlement: ticketData.entitlement ?? null, strategies: publicStrategyCatalog() }));
      if (fresh && latest) server.send(JSON.stringify({ type: "market_status", connected: true, symbol, tick: latest }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/ingest" && request.method === "POST") {
      const ticks = await request.json() as NormalizedTick[];
      let accepted = 0;
      const latestWrites = new Map<string, NormalizedTick>();
      for (const tick of ticks) {
        // Historical scanner batches backfill OHLC storage only. They must never
        // replace the live snapshot or make the feed appear connected.
        if (tick.source === "pocket-option-history") {
          const key = `${tick.symbol}|${tick.timestamp}|${tick.price}`;
          if (this.historySeen.has(key)) continue;
          this.historySeen.add(key);
          this.historySeenQueue.push(key);
          if (this.historySeenQueue.length > 50_000) {
            const expired = this.historySeenQueue.shift();
            if (expired) this.historySeen.delete(expired);
          }
          await this.persistCandles(tick, true);
          accepted += 1;
          continue;
        }
        const previous = this.latest.get(tick.symbol) ?? await this.state.storage.get<NormalizedTick>(`latest:${tick.symbol}`);
        if (previous && tick.timestamp < previous.timestamp) continue;
        this.latest.set(tick.symbol, tick);
        latestWrites.set(tick.symbol, tick);
        await this.persistCandles(tick);
        const message = JSON.stringify({ type: "tick", tick });
        for (const [socket, subscription] of this.sockets) {
          if (!subscription.assets.includes(tick.symbol)) continue;
          try { socket.send(message); } catch { this.sockets.delete(socket); }
        }
        accepted += 1;
      }
      await Promise.all([...latestWrites].map(([symbol, tick]) => this.state.storage.put(`latest:${symbol}`, tick)));
      return Response.json({ accepted, received: ticks.length });
    }
    if (url.pathname === "/health") {
      const latestRows = await this.state.storage.list<NormalizedTick>({ prefix: "latest:", limit: 100 });
      const fresh = [...latestRows.values()].filter((tick) => Date.now() - tick.timestamp <= FRESH_MS);
      return Response.json({
        service: "SENSEI MARKET API",
        status: "online",
        collectorProtocol: "ptr-history-backfill-v1",
        marketFeed: fresh.length ? "connected" : "not_connected",
        connectedSymbols: fresh.map((tick) => tick.symbol),
        lastTickAt: fresh.length ? Math.max(...fresh.map((tick) => tick.timestamp)) : null,
        serverTime: Date.now(),
      }, { headers: { "cache-control": "no-store" } });
    }

    if (url.pathname === "/snapshot") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const tick = this.latest.get(symbol) ?? await this.state.storage.get<NormalizedTick>(`latest:${symbol}`) ?? null;
      if (tick) this.latest.set(symbol, tick);
      const fresh = tick !== null && Date.now() - tick.timestamp <= FRESH_MS;
      const snapshot: Snapshot = { symbol, connected: fresh, lastTickAt: tick?.timestamp ?? null, lastPrice: fresh ? tick.price : null, source: fresh ? tick.source : null };
      return Response.json(snapshot, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/candles") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const timeframe = url.searchParams.get("timeframe") as Timeframe;
      const limit = Math.min(1_000, Math.max(1, Number(url.searchParams.get("limit") ?? 500)));
      const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
      if (!(timeframe in FRAME_MS) || !Number.isFinite(before) || !Number.isInteger(limit)) {
        return Response.json({ error: "Invalid timeframe, limit or before value" }, { status: 400 });
      }
      const prefix = `candle:${symbol}:${timeframe}:`;
      const stored = await this.state.storage.list<StoredCandle>({ prefix, reverse: true, limit: 2_000 });
      // A candle is not historical/closed until its timeframe bucket has ended.
      // Excluding the active bucket prevents the UI and backtests from treating a
      // still-changing candle as confirmed history after a page reload.
      const candles = [...stored.values()]
        .filter((candle) => candle.time < before && isClosedBucket(candle.time, timeframe))
        .slice(0, limit)
        .sort((a, b) => a.time - b.time);
      return Response.json({ symbol, timeframe, candles }, { headers: { "cache-control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  }
  private async handleSignalSocketMessage(socket: WebSocket, raw: string): Promise<void> {
    const state = this.sockets.get(socket);
    if (!state || raw.length > 1_500_000) return;
    let message: Record<string, unknown>;
    try { message = JSON.parse(raw) as Record<string, unknown>; } catch { return; }
    if (message.type === "ping") { socket.send(JSON.stringify({ type: "pong", ts: Date.now() })); return; }
    if (message.type === "market_snapshot") { await this.handleMarketSnapshot(socket, message.snapshot as Record<string, unknown> | undefined); return; }
    if (message.type !== "subscribe") return;
    const assets = Array.isArray(message.assets) ? message.assets.map(String).filter((v) => /^#?[A-Z0-9][A-Z0-9._-]{0,119}$/i.test(v)).slice(0, 120) : [];
    const strategyIds = Array.isArray(message.strategyIds) ? [...new Set(message.strategyIds.map(String))].filter((id) => /^[a-zA-Z0-9._:-]{1,96}$/.test(id)).slice(0, 64) : [];
    const fallbackId = String(message.strategyId ?? "");
    if (!strategyIds.length && /^[a-zA-Z0-9._:-]{1,96}$/.test(fallbackId)) strategyIds.push(fallbackId);
    const period = Number(message.period) || 60;
    const duration = Number(message.duration) || 60;
    const revision = Number(message.subscriptionRevision) || 1;
    const timeframeBySeconds: Record<number, Timeframe> = { 5: "5s", 10: "10s", 15: "15s", 30: "30s", 60: "1m", 120: "2m", 180: "3m", 300: "5m", 600: "10m", 900: "15m", 1800: "30m", 3600: "1h", 14400: "4h", 86400: "1d" };
    if (!assets.length || !strategyIds.length || !timeframeBySeconds[period]) {
      socket.send(JSON.stringify({ type: "subscription_error", error: "INVALID_SIGNAL_SUBSCRIPTION" }));
      return;
    }
    state.assets = assets; state.strategyIds = strategyIds; state.period = period;
    state.duration = duration; state.strategyMode = message.strategyMode === "independent" ? "independent" : "best";
    const rawPeriods = message.strategyPeriods && typeof message.strategyPeriods === "object" ? message.strategyPeriods as Record<string, unknown> : {};
    const rawDurations = message.strategyDurations && typeof message.strategyDurations === "object" ? message.strategyDurations as Record<string, unknown> : {};
    state.strategyPeriods = Object.fromEntries(strategyIds.map((id) => [id, [5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 14400, 86400].includes(Number(rawPeriods[id])) ? Number(rawPeriods[id]) : period]));
    state.strategyDurations = Object.fromEntries(strategyIds.map((id) => [id, Number.isFinite(Number(rawDurations[id])) && Number(rawDurations[id]) > 0 ? Math.min(86_400, Number(rawDurations[id])) : duration]));
    state.revision = revision; state.lastDataThrough.clear();
    socket.send(JSON.stringify({ type: "subscribed", pocketUid: state.pocketUid, assets, strategyIds, strategyMode: state.strategyMode, subscriptionRevision: revision }));
    // The original client sends its current candle snapshot after this ACK.
    // Analysis is performed against that snapshot, not stale server-side candles.
  }

  private async handleMarketSnapshot(socket: WebSocket, rawSnapshot?: Record<string, unknown>): Promise<void> {
    const state = this.sockets.get(socket);
    if (!state || !rawSnapshot || socket.readyState !== WebSocket.OPEN) return;
    const snapshot = rawSnapshot;
    const snapshotId = String(snapshot.snapshotId ?? "").slice(0, 160);
    const asset = String(snapshot.asset ?? snapshot.symbol ?? "").trim().slice(0, 120);
    const snapshotRevision = Number(snapshot.subscriptionRevision ?? state.revision);
    const snapshotKey = String(snapshot.snapshotKey ?? "").slice(0, 256);
    if (!snapshotId || !/^#?[A-Z0-9][A-Z0-9._-]{0,119}$/i.test(asset) || !state.assets.includes(asset)) {
      socket.send(JSON.stringify({ type: "market_ack", ok: false, code: "INVALID_MARKET_SNAPSHOT", snapshotId: snapshotId || null, asset: asset || null }));
      return;
    }
    if (snapshotRevision !== state.revision) {
      socket.send(JSON.stringify({ type: "market_ack", ok: false, code: "snapshot_subscription_changed", transient: true, retryable: true, snapshotId, asset, snapshotKey }));
      return;
    }
    const period = Number(snapshot.evaluationPeriod ?? snapshot.period ?? state.period);
    const timeframeBySeconds: Record<number, Timeframe> = { 5: "5s", 10: "10s", 15: "15s", 30: "30s", 60: "1m", 120: "2m", 180: "3m", 300: "5m", 600: "10m", 900: "15m", 1800: "30m", 3600: "1h", 14400: "4h", 86400: "1d" };
    const timeframe = timeframeBySeconds[period];
    const snapshotStrategyIds = Array.isArray(snapshot.evaluationStrategyIds)
      ? snapshot.evaluationStrategyIds
      : (Array.isArray(snapshot.strategyIds) ? snapshot.strategyIds : state.strategyIds);
    const selectedIds = snapshotStrategyIds.map(String);
    const strategyIds = [...new Set(selectedIds)].filter((id) => state.strategyIds.includes(id)).slice(0, 20);
    const storedCustomRows = await this.state.storage.list<Record<string, unknown>>({ prefix: `license:strategy:${state.pocketUid}:` });
    const customById = new Map([...storedCustomRows.values()].map((item) => [String(item.id ?? ""), item]));
    const knownIds = strategyIds.filter((id) => {
      if (STRATEGIES.some((item) => item.id === id)) return true;
      const custom = customById.get(id);
      return Boolean(custom && customStrategyEngineSupport(custom.config).supported);
    });
    const missingStrategyIds = strategyIds.filter((id) => !knownIds.includes(id));
    const rawCandles = Array.isArray(snapshot.closedCandles) ? snapshot.closedCandles.slice(-5_000) : [];
    const candles = rawCandles.map((raw) => {
      const candle = raw as Record<string, unknown>;
      const rawTime = candle.timestamp ?? candle.time ?? candle.t;
      let timestamp = typeof rawTime === "string" && !/^\d+(?:\.\d+)?$/.test(rawTime) ? Date.parse(rawTime) : Number(rawTime);
      if (timestamp > 0 && timestamp < 1_000_000_000_000) timestamp *= 1000;
      return {
        symbol: asset, timeframe: timeframe ?? "1m", timestamp,
        open: Number(candle.open ?? candle.o), high: Number(candle.high ?? candle.h),
        low: Number(candle.low ?? candle.l), close: Number(candle.close ?? candle.c),
        volume: Number(candle.volume ?? candle.v) || 0, tickCount: Number(candle.tickCount) || 0, isClosed: true
      };
    }).filter((candle) => Number.isFinite(candle.timestamp) && candle.timestamp > 0
      && [candle.open,candle.high,candle.low,candle.close].every(Number.isFinite)
      && candle.high >= candle.low && candle.high >= Math.max(candle.open,candle.close)
      && candle.low <= Math.min(candle.open,candle.close));
    candles.sort((a, b) => a.timestamp - b.timestamp);
    const rawCurrent = snapshot.currentCandle && typeof snapshot.currentCandle === "object" ? snapshot.currentCandle as Record<string, unknown> : null;
    let currentCandle: (typeof candles)[number] | null = null;
    if (rawCurrent && timeframe) {
      const rawTime = rawCurrent.timestamp ?? rawCurrent.time ?? rawCurrent.t;
      let timestamp = typeof rawTime === "string" && !/^\d+(?:\.\d+)?$/.test(rawTime) ? Date.parse(rawTime) : Number(rawTime);
      if (timestamp > 0 && timestamp < 1_000_000_000_000) timestamp *= 1000;
      const open=Number(rawCurrent.open??rawCurrent.o),high=Number(rawCurrent.high??rawCurrent.h),low=Number(rawCurrent.low??rawCurrent.l),close=Number(rawCurrent.close??rawCurrent.c);
      if(Number.isFinite(timestamp)&&timestamp>0&&[open,high,low,close].every(Number.isFinite)&&high>=Math.max(open,close)&&low<=Math.min(open,close)&&high>=low){
        currentCandle={symbol:asset,timeframe,timestamp,open,high,low,close,volume:Number(rawCurrent.volume??rawCurrent.v)||0,tickCount:Number(rawCurrent.tickCount)||0,isClosed:false};
      }
    }
    const latestCandle = candles[candles.length - 1];
    const evaluationCandles = currentCandle && (!latestCandle || currentCandle.timestamp > latestCandle.timestamp)
      ? [...candles, currentCandle]
      : candles;
    const candleDurationMs = timeframe ? FRAME_MS[timeframe] : 60_000;
    // Pocket Option candle timestamps use broker time. Compare them with the same clock
    // used by the page bridge; otherwise a legitimate broker offset can mark fresh
    // 5s/15s candles stale and suppress every strategy evaluation.
    const rawBrokerOffsetSec = Number(snapshot.brokerClockOffsetSec);
    const brokerClockOffsetMs = Number.isFinite(rawBrokerOffsetSec)
      ? Math.max(-86_400, Math.min(86_400, rawBrokerOffsetSec)) * 1_000
      : 0;
    const dataAgeMs = latestCandle ? (Date.now() + brokerClockOffsetMs) - (latestCandle.timestamp + candleDurationMs) : null;
    const staleLimitMs = candleDurationMs * 2;
    const staleData = dataAgeMs === null || dataAgeMs > staleLimitMs || dataAgeMs < -staleLimitMs;
    // Persist authenticated Pocket Option page data into the shared market store.
    // The extension's own session-authenticated snapshot is the live source; no
    // separate collector token or Android companion app is required.
    if (timeframe) {
      // Seed candle history only from a fresh chart snapshot. A stale candle
      // batch must not overwrite history, but a separately fresh last tick can
      // still refresh the live quote and the shared stream.
      if (!staleData) {
      const historyMarkerKey = `market:history-seeded:${asset}:${timeframe}`;
      const historyMarker = await this.state.storage.get<number>(historyMarkerKey);
      const historyToStore = historyMarker == null
        ? candles.slice(-500)
        : candles.filter((candle) => candle.timestamp > historyMarker).slice(-500);
      for (const candle of historyToStore) {
        // Snapshot candle times are in Pocket Option broker time (seconds were
        // normalized to milliseconds above). Store them on the Worker clock so
        // chart history, live ticks, and candle buckets share one timeline.
        const candleTimestamp = candle.timestamp - brokerClockOffsetMs;
        const bucketTime = Math.floor(candleTimestamp / FRAME_MS[timeframe]) * FRAME_MS[timeframe];
        const stored: StoredCandle = {
          symbol: asset, timeframe, time: bucketTime,
          open: candle.open, high: candle.high, low: candle.low, close: candle.close,
          volume: Math.max(0, candle.volume || 0), tickCount: Math.max(0, candle.tickCount || 0),
          firstTickAt: candleTimestamp, lastTickAt: candleTimestamp
        };
        await this.state.storage.put(candleKey(asset, timeframe, bucketTime), stored);
      }
      if (historyToStore.length) {
        const newestHistoryTime = Math.max(...historyToStore.map((candle) => candle.timestamp));
        await this.state.storage.put(historyMarkerKey, Math.max(historyMarker ?? 0, newestHistoryTime));
      }
      }

      const rawLastTickTime = Number(snapshot.lastTickTime);
      const rawLastPrice = Number(snapshot.lastPrice ?? currentCandle?.close ?? latestCandle?.close);
      if (Number.isFinite(rawLastTickTime) && Number.isFinite(rawLastPrice) && rawLastPrice > 0) {
        const brokerTickMs = rawLastTickTime > 1_000_000_000_000 ? rawLastTickTime : rawLastTickTime * 1_000;
        const tickTimestamp = brokerTickMs - brokerClockOffsetMs;
        const ageMs = Date.now() - tickTimestamp;
        if (tickTimestamp > 0 && ageMs >= -5_000 && ageMs <= FRESH_MS) {
          const previous = this.latest.get(asset) ?? await this.state.storage.get<NormalizedTick>(`latest:${asset}`);
          if (!previous || tickTimestamp > previous.timestamp) {
            const tick: NormalizedTick = {
              symbol: asset, timestamp: tickTimestamp, price: rawLastPrice,
              source: "pocket-option-extension"
            };
            this.latest.set(asset, tick);
            await this.state.storage.put(`latest:${asset}`, tick);
            await this.persistCandles(tick);
            const tickMessage = JSON.stringify({ type: "tick", tick });
            for (const [subscriber, subscription] of this.sockets) {
              if (!subscription.assets.includes(asset)) continue;
              try { subscriber.send(tickMessage); } catch { this.sockets.delete(subscriber); }
            }
          }
        }
      }
    }
    socket.send(JSON.stringify({ type: "market_ack", ok: true, accepted: true, snapshotId, asset, snapshotKey }));
    const evaluations: Record<string, unknown>[] = [];
    const candidates: Array<{ strategyId: string; strategyName: string; result: ReturnType<typeof evaluateStrategy>; duration: number }> = [];
    if (timeframe && !staleData) {
      for (const strategyId of knownIds) {
        const builtin = STRATEGIES.find((item) => item.id === strategyId);
        const custom = customById.get(strategyId);
        const strategyAssetMap = snapshot.strategyAssets && typeof snapshot.strategyAssets === "object" ? snapshot.strategyAssets as Record<string, unknown> : {};
        const strategyAssetList = strategyAssetMap[strategyId];
        if (Array.isArray(strategyAssetList) && !strategyAssetList.map((v) => String(v).trim().toUpperCase()).includes(asset.toUpperCase())) {
          evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "STRATEGY_ASSET_SCOPE_FILTER" });
          continue;
        }
        if (!builtin && custom?.config && typeof custom.config === "object") {
          const cfg = custom.config as Record<string, unknown>;
          const marketType = String(cfg.marketType || "all");
          const isOtc = /_otc$/i.test(asset);
          if ((marketType === "live" && isOtc) || (marketType === "otc" && !isOtc)) {
            evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "CUSTOM_STRATEGY_MARKET_TYPE_FILTER" });
            continue;
          }
          if (String(cfg.assetMode || "selected") === "custom") {
            const allowed = Array.isArray(cfg.assets) ? cfg.assets.map((v) => String(v).trim().toUpperCase()) : [];
            if (!allowed.includes(asset.toUpperCase())) {
              evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "CUSTOM_STRATEGY_ASSET_FILTER" });
              continue;
            }
          }
        }
        if (builtin && !builtin.supportedTimeframes.includes(timeframe)) {
          evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "UNSUPPORTED_TIMEFRAME" });
          continue;
        }
        let strategyCandles = candles;
        if (!builtin && custom?.config && typeof custom.config === "object") {
          const customConfig = custom.config as Record<string, unknown>;
          const offsetMap = snapshot.strategyCandleOffsets && typeof snapshot.strategyCandleOffsets === "object" ? snapshot.strategyCandleOffsets as Record<string, unknown> : {};
          const candleOffset = String(customConfig.entryMode || "closed") === "forming"
            ? 0
            : Number(offsetMap[strategyId] ?? customConfig.candleOffset ?? (customConfig.candleMode === "current" ? 0 : -1));
          const selectedCandles = selectCustomStrategyCandles(evaluationCandles, candleOffset);
          if (!selectedCandles) {
            evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "INVALID_CANDLE_OFFSET" });
            continue;
          }
          strategyCandles = selectedCandles;
        }
        const runtimeStrategyPeriods = snapshot.strategyPeriods && typeof snapshot.strategyPeriods === "object"
          ? snapshot.strategyPeriods as Record<string, unknown>
          : state.strategyPeriods;
        const runtimeCustomConfig = !builtin && custom?.config && typeof custom.config === "object"
          ? { ...custom.config, timeframe: Number(runtimeStrategyPeriods[strategyId]) || period }
          : custom?.config;
        const result = builtin
          ? evaluateStrategy(strategyId, { symbol: asset, timeframe, candles, now: Date.now() })
          : evaluateCustomStrategy(strategyId, runtimeCustomConfig, { symbol: asset, timeframe, candles: strategyCandles, now: Date.now(), payout: Number.isFinite(Number(snapshot.payout)) ? Number(snapshot.payout) : null, brokerClockOffsetSec: Number(snapshot.brokerClockOffsetSec) || 0 });
        const strategyName = String(builtin?.name || custom?.name || custom?.title || strategyId);
        evaluations.push({ asset, strategyId, direction: result.direction, score: result.score, dataThrough: result.dataThrough, reasons: result.reasons });
        const configuredDuration = Number((snapshot.strategyDurations as Record<string, unknown> | undefined)?.[strategyId]);
        const duration = Number.isFinite(configuredDuration) && configuredDuration > 0 ? Math.min(86_400, configuredDuration) : (result.suggestedExpirySeconds ?? state.duration);
        if (result.direction !== "WAIT" && duration > 0 && result.dataThrough > 0) candidates.push({ strategyId, strategyName, result, duration });
      }
    }
    if (staleData) {
      for (const strategyId of strategyIds) evaluations.push({ asset, strategyId, direction: "WAIT", score: 0, reason: "STALE_MARKET_DATA" });
    }
    const strategyMode = snapshot.strategyMode === "independent" ? "independent" : state.strategyMode;
    const selected = snapshot.bootstrapProbe === true || staleData ? [] : (strategyMode === "best" ? candidates.sort((a,b) => b.result.score-a.result.score).slice(0, 1) : candidates);
    let signals = 0;
    for (const candidate of selected) {
      const { strategyId, strategyName, result, duration } = candidate;
      const signalKey = asset + "|" + strategyId;
      if ((state.lastDataThrough.get(signalKey) ?? 0) >= result.dataThrough) continue;
      state.lastDataThrough.set(signalKey, result.dataThrough);
      const signalId = "snt_" + asset + "_" + strategyId + "_" + result.dataThrough;
      const signal = {
        id: signalId, signalId, asset, symbol: asset, direction: result.direction, action: result.direction.toLowerCase(),
        strategyId, strategy: strategyName, sourceStrategyId: strategyId, sourceStrategyIds: [strategyId],
        confidence: result.score, score: result.score, period, timeframe, chartTimeframe: timeframe,
        duration, expiration: duration, signalExpiration: duration, recommendedExpirySeconds: result.suggestedExpirySeconds,
        timestamp: result.evaluatedAt, createdAt: new Date(result.evaluatedAt).toISOString(),
        expiresAt: new Date(result.evaluatedAt + 20_000).toISOString(), executionDeadlineMs: result.evaluatedAt + 20_000,
        dataThrough: result.dataThrough, snapshotId, snapshotKey, subscriptionRevision: snapshotRevision,
        localConfigRevision: Number(snapshot.localConfigRevision) || 0, reasons: result.reasons
      };
      socket.send(JSON.stringify({ type: "signal", subscriptionRevision: snapshotRevision, signal }));
      signals += 1;
    }
    socket.send(JSON.stringify({ type: "engine_status", snapshotId, asset, snapshotKey, subscriptionRevision: snapshotRevision, period,
      state: "ok", evaluations, signals, evaluated: evaluations.length, missingStrategyIds, candleCount: candles.length,
      dataThrough: latestCandle?.timestamp ?? null, dataAgeMs, staleData, bootstrapProbe: snapshot.bootstrapProbe === true }));
  }
  private async scheduleCleanupAt(timestamp: number): Promise<void> {
    const currentAlarm = await this.state.storage.getAlarm();
    if (currentAlarm === null || currentAlarm > timestamp) await this.state.storage.setAlarm(timestamp);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const prefixes = ["license:session:", "license:ticket:", "license:permit-request:", "license:ws-ticket:", "license:report:"];
    let nextExpiry: number | null = null;
    for (const prefix of prefixes) {
      const records = await this.state.storage.list<Record<string, unknown>>({ prefix, limit: 1000 });
      for (const [key, value] of records) {
        const expiry = prefix === "license:session:"
          ? Number(value.createdAt) + 30 * 24 * 60 * 60 * 1000
          : Number(value.expiresAt);
        if (!Number.isFinite(expiry)) continue;
        if (expiry <= now) await this.state.storage.delete(key);
        else if (nextExpiry === null || expiry < nextExpiry) nextExpiry = expiry;
      }
    }
    if (nextExpiry !== null) await this.state.storage.setAlarm(nextExpiry);
  }

  private async persistCandles(tick: NormalizedTick, historical = false): Promise<void> {
    for (const timeframe of FRAMES) {
      const duration = FRAME_MS[timeframe];
      const time = Math.floor(tick.timestamp / duration) * duration;
      const key = candleKey(tick.symbol, timeframe, time);
      const previous = await this.state.storage.get<StoredCandle>(key);
      const firstTickAt = previous?.firstTickAt;
      const lastTickAt = previous?.lastTickAt;
      const earlier = historical && (firstTickAt == null || tick.timestamp < firstTickAt);
      const later = !historical || (lastTickAt != null && tick.timestamp >= lastTickAt);
      const candle: StoredCandle = previous
        ? {
            ...previous,
            open: earlier ? tick.price : previous.open,
            high: Math.max(previous.high, tick.price),
            low: Math.min(previous.low, tick.price),
            close: later ? tick.price : previous.close,
            volume: previous.volume + (historical ? 0 : Math.max(0, tick.volume ?? 0)),
            tickCount: previous.tickCount + (historical ? 0 : 1),
            firstTickAt: earlier ? tick.timestamp : firstTickAt,
            lastTickAt: historical
              ? (lastTickAt == null ? undefined : Math.max(lastTickAt, tick.timestamp))
              : Math.max(lastTickAt ?? 0, tick.timestamp),
          }
        : {
            symbol: tick.symbol,
            timeframe,
            time,
            open: tick.price,
            high: tick.price,
            low: tick.price,
            close: tick.price,
            volume: historical ? 0 : Math.max(0, tick.volume ?? 0),
            tickCount: historical ? 0 : 1,
            firstTickAt: tick.timestamp,
            lastTickAt: tick.timestamp,
          };
      await this.state.storage.put(key, candle);
    }
  }
  webSocketClose(socket: WebSocket): void { this.sockets.delete(socket); }
  webSocketError(socket: WebSocket): void { this.sockets.delete(socket); }
}
