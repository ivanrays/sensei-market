import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Candle, MarketTick, StrategySignal, Timeframe } from "./core/market/types";
import { CandleAggregator } from "./core/market/candles";
import { evaluateStrategy, STRATEGIES } from "./core/strategies/engine";
import { runCandleBacktest } from "./core/strategies/backtest";
const MarketChart = lazy(() => import("./components/MarketChart").then((module) => ({ default: module.MarketChart })));
import {
  Activity, BarChart3, Bell, CandlestickChart, ChevronDown, CircleHelp,
  Clock3, Crosshair, Gauge, LayoutGrid, Search, Settings2,
  ShieldCheck, SlidersHorizontal, Sparkles, Target, TrendingUp,
  UserRound, Wallet, Zap
} from "lucide-react";

type Tab = "market" | "strategies" | "scanner" | "stats" | "profile";
type Strategy = { name: string; group: string; about: string; tf: string; risk: string };
type MarketHealth = { marketFeed?: string; connectedSymbols?: string[]; lastTickAt?: number | null; status: "checking" | "online" | "offline" };

const strategies: Strategy[] = [
  { name: "EMA Trend", group: "Тренд", about: "Направление тренда и пересечение быстрых EMA.", tf: "1m · 3m · 5m", risk: "Средний" },
  { name: "RSI Reversal", group: "Разворот", about: "Поиск выхода из зон перекупленности и перепроданности.", tf: "1m · 5m · 15m", risk: "Высокий" },
  { name: "Bollinger Breakout", group: "Пробой", about: "Расширение полос и подтверждение импульса.", tf: "1m · 3m · 5m", risk: "Высокий" },
  { name: "Support / Resistance", group: "Уровни", about: "Реакция цены на локальные уровни и зоны.", tf: "1m · 5m · 15m", risk: "Средний" },
  { name: "MACD Momentum", group: "Импульс", about: "Смена импульса с фильтром направления.", tf: "3m · 5m · 15m", risk: "Средний" },
  { name: "SENSEI Hybrid", group: "Комплексная", about: "Комбинация тренда, структуры и волатильности.", tf: "1m · 3m · 5m · 15m", risk: "Настраиваемый" },
];

const symbols = ["EUR/USD OTC", "GBP/USD OTC", "USD/JPY OTC", "AUD/USD OTC", "EUR/GBP OTC"];
const nav: { id: Tab; label: string; icon: typeof LayoutGrid }[] = [
  { id: "market", label: "Рынок", icon: CandlestickChart },
  { id: "strategies", label: "Стратегии", icon: SlidersHorizontal },
  { id: "scanner", label: "Сканер", icon: Crosshair },
  { id: "stats", label: "Статистика", icon: BarChart3 },
  { id: "profile", label: "Профиль", icon: UserRound },
];

function App() {
  const [tab, setTab] = useState<Tab>("market");
  const [symbol, setSymbol] = useState(symbols[0]);
  const [timeframe, setTimeframe] = useState<Timeframe>("1m");
  const [expiry, setExpiry] = useState("1 мин");
  const [query, setQuery] = useState("");
  const [enabled, setEnabled] = useState<string[]>(["EMA Trend", "RSI Reversal", "SENSEI Hybrid"]);
  const [filter, setFilter] = useState("Все");
  const [marketHealth, setMarketHealth] = useState<MarketHealth>({ status: "checking" });
  const [closedCandles, setClosedCandles] = useState<Candle[]>([]);
  const aggregatorRef = useRef<{ key: string; aggregator: CandleAggregator } | null>(null);
  const marketSymbol = symbol.replace(/[\\/ ]/g, "").replace("OTC", "_otc");

  useEffect(() => {
    let active = true;
    aggregatorRef.current = { key: `${marketSymbol}:${timeframe}`, aggregator: new CandleAggregator() };
    setClosedCandles([]);
    const loadStoredHistory = async () => {
      try {
        const response = await fetch(`/api/market/${encodeURIComponent(marketSymbol)}/candles?timeframe=${timeframe}&limit=500`, { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { candles?: unknown[] };
        if (!Array.isArray(payload.candles)) return;
        const history = payload.candles.flatMap((item): Candle[] => {
          if (!item || typeof item !== "object") return [];
          const row = item as Record<string, unknown>;
          if ([row.time, row.open, row.high, row.low, row.close, row.volume].some((value) => typeof value !== "number" || !Number.isFinite(value))) return [];
          return [{
            symbol: marketSymbol,
            timeframe,
            timestamp: row.time as number,
            open: row.open as number,
            high: row.high as number,
            low: row.low as number,
            close: row.close as number,
            volume: row.volume as number,
            tickCount: typeof row.tickCount === "number" ? row.tickCount : 0,
            isClosed: true,
          }];
        });
        if (active && history.length) {
          setClosedCandles((current) => {
            const byTime = new Map(current.map((candle) => [candle.timestamp, candle]));
            for (const candle of history) if (!byTime.has(candle.timestamp)) byTime.set(candle.timestamp, candle);
            return [...byTime.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-500);
          });
        }
      } catch {
        // The live feed can still build a fresh candle history if stored bars are unavailable.
      }
    };
    void loadStoredHistory();
    return () => { active = false; };
  }, [marketSymbol, timeframe]);

  const handleMarketTick = useCallback((tick: MarketTick) => {
    if (tick.symbol !== marketSymbol) return;
    const key = `${marketSymbol}:${timeframe}`;
    if (!aggregatorRef.current || aggregatorRef.current.key !== key) {
      aggregatorRef.current = { key, aggregator: new CandleAggregator() };
    }
    const completed = aggregatorRef.current.aggregator.push(tick, timeframe);
    if (completed) setClosedCandles((current) => [...current.slice(-499), completed]);
  }, [marketSymbol, timeframe]);

  const activeSignals = useMemo(() => enabled.flatMap((name) => {
    const definition = STRATEGIES.find((strategy) => strategy.name === name);
    return definition ? [evaluateStrategy(definition.id, { symbol: marketSymbol, timeframe, candles: closedCandles })] : [];
  }), [enabled, marketSymbol, timeframe, closedCandles]);
  const feedIsFresh = marketHealth.marketFeed === "connected"
    && marketHealth.connectedSymbols?.includes(marketSymbol) === true
    && typeof marketHealth.lastTickAt === "number"
    && Date.now() - marketHealth.lastTickAt <= 15_000;
  const bestSignal: StrategySignal | null = useMemo(() => {
    if (!feedIsFresh) return null;
    return activeSignals
      .filter((item) => item.direction !== "WAIT")
      .sort((a, b) => b.score - a.score)[0] ?? null;
  }, [activeSignals, feedIsFresh]);

  useEffect(() => {
    let active = true;
    const checkHealth = async () => {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!response.ok) throw new Error("Market health unavailable");
        const data = await response.json() as Omit<MarketHealth, "status">;
        if (active) setMarketHealth({ ...data, status: "online" });
      } catch {
        if (active) setMarketHealth({ status: "offline" });
      }
    };
    void checkHealth();
    const timer = window.setInterval(() => { void checkHealth(); }, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const toggleStrategy = (name: string) => setEnabled((current) =>
    current.includes(name) ? current.filter((x) => x !== name) : [...current, name]
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="side-label">ПЛАТФОРМА</div>
        {nav.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`side-link ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
            <Icon size={18} /><span>{label}</span>
          </button>
        ))}
        <div className="sidebar-bottom">
          <div className="connection"><span className="status-dot" /> Интерфейс запущен</div>
          <div className="side-help"><CircleHelp size={17} /> Центр помощи</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand"><Brand /></div>
          <div className="breadcrumb">SENSEI <span>/</span> {nav.find((n) => n.id === tab)?.label}</div>
          <div className="top-actions">
            <div className="mode-pill"><span className={`status-dot ${marketHealth.marketFeed === "connected" ? "" : "muted"}`} /> {marketHealth.marketFeed === "connected" ? "LIVE DATA" : "NO LIVE FEED"}</div>
            <button className="icon-button" aria-label="Уведомления"><Bell size={18} /></button>
            <button className="avatar">IR</button>
          </div>
        </header>

        <div className="page-content">
          {tab === "market" && <Market symbol={symbol} setSymbol={setSymbol} timeframe={timeframe} setTimeframe={setTimeframe} expiry={expiry} setExpiry={setExpiry} enabled={enabled} health={marketHealth} bestSignal={bestSignal} candleCount={closedCandles.length} onTick={handleMarketTick} onStrategies={() => setTab("strategies")} />}
          {tab === "strategies" && <Strategies query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} enabled={enabled} toggle={toggleStrategy} />}
          {tab === "scanner" && <Scanner enabled={enabled} onStrategies={() => setTab("strategies")} />}
          {tab === "stats" && <Stats symbol={marketSymbol} timeframe={timeframe} />}
          {tab === "profile" && <Profile />}
        </div>
      </main>

      <nav className="mobile-nav">
        {nav.map(({ id, label, icon: Icon }) => (
          <button key={id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>
            <Icon size={19} /><span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function Brand() {
  return <div className="brand"><div className="brand-mark"><Activity size={19} /></div><div><strong>SENSEI<span> MARKET</span></strong><small>MARKET INTELLIGENCE</small></div></div>;
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

function Market({ symbol, setSymbol, timeframe, setTimeframe, expiry, setExpiry, enabled, health, bestSignal, candleCount, onTick, onStrategies }: {
  symbol: string; setSymbol: (v: string) => void; timeframe: Timeframe; setTimeframe: (v: Timeframe) => void;
  expiry: string; setExpiry: (v: string) => void; enabled: string[]; health: MarketHealth;
  bestSignal: StrategySignal | null; candleCount: number; onTick: (tick: MarketTick) => void; onStrategies: () => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const marketSymbol = symbol.replace(/[\/ ]/g, "").replace("OTC", "_otc");
  const connected = health.marketFeed === "connected" && health.connectedSymbols?.includes(marketSymbol) === true;
  const feedLabel = connected ? "OTC-котировки поступают" : health.status === "checking" ? "Проверяем подключение…" : "Источник данных не подключён";
  return <>
    <PageHeading eyebrow="LIVE MARKET WORKSPACE" title="Рынок" description="График, рыночный контекст и сигналы стратегий в одном окне."
      action={<div className="feed-badge"><span className={`status-dot ${connected ? "" : "amber"}`} /> {feedLabel}</div>} />
    <section className="market-layout">
      <div className="panel chart-panel">
        <div className="chart-top">
          <div className="asset-select-wrap">
            <button className="asset-select" onClick={() => setSearchOpen(!searchOpen)}><span className="coin-icon">€</span><span><b>{symbol}</b><small>Валютная пара · OTC</small></span><ChevronDown size={16} /></button>
            {searchOpen && <div className="asset-menu">{symbols.map((s) => <button key={s} onClick={() => { setSymbol(s); setSearchOpen(false); }}>{s}</button>)}</div>}
          </div>
          <div className="chart-meta"><span className="live-indicator" /> {connected ? "LIVE OTC" : "ОЖИДАНИЕ ДАННЫХ"}</div>
        </div>
        <div className="chart-toolbar">
          <div className="timeframes">{(["5s", "15s", "1m", "3m", "5m", "15m"] as Timeframe[]).map((t) => <button key={t} className={timeframe === t ? "chosen" : ""} onClick={() => setTimeframe(t)}>{t}</button>)}</div>
          <button className="tool-button"><Settings2 size={16} /></button>
        </div>
        <div className="chart-placeholder">
          <Suspense fallback={<div className="chart-loading">Подготовка графика…</div>}><MarketChart symbol={symbol} timeframe={timeframe} onTick={onTick} /></Suspense>
        </div>
        <div className="chart-footer"><span><span className={`status-dot ${connected ? "" : "amber"}`} /> {connected ? "Поток котировок активен" : "Нет потока котировок"}</span><span>Таймфрейм графика: <b>{timeframe}</b></span></div>
      </div>
      <div className="right-column">
        <section className="panel signal-panel">
          <div className="panel-heading"><div><span className="eyebrow">SENSEI SIGNAL</span><h2>Решение системы</h2></div><Sparkles size={18} className="purple" /></div>
          <div className={`signal-wait ${bestSignal ? (bestSignal.direction === "CALL" ? "signal-call" : "signal-put") : ""}`}><div className="wait-icon"><Clock3 size={22} /></div><b>{bestSignal ? (bestSignal.direction === "CALL" ? "ПОКУПАТЬ" : "ПРОДАВАТЬ") : candleCount < 35 ? "НАКОПЛЕНИЕ ИСТОРИИ" : "НЕТ СИГНАЛА"}</b><span>{bestSignal ? `${STRATEGIES.find((strategy) => strategy.id === bestSignal.strategyId)?.name ?? bestSignal.strategyId} · совпадение условий ${bestSignal.score}/100. ${bestSignal.reasons.slice(0, 2).join(" · ")}` : `Закрытых свечей: ${candleCount}. Для первых расчётов стратегии нужно накопить историю.`}</span></div>
          <div className="signal-details"><div><span>Активных стратегий</span><b>{enabled.length}</b></div><div><span>Экспирация</span><select value={expiry} onChange={(e) => setExpiry(e.target.value)}><option>15 сек</option><option>30 сек</option><option>1 мин</option><option>2 мин</option><option>3 мин</option><option>5 мин</option></select></div></div>
          <div className="note">{bestSignal?.suggestedExpirySeconds ? `Подсказка стратегии: ${bestSignal.suggestedExpirySeconds >= 60 ? `${Math.round(bestSignal.suggestedExpirySeconds / 60)} мин` : `${bestSignal.suggestedExpirySeconds} сек`}. Таймфрейм графика ${timeframe} не меняет выбранную экспирацию.` : "Экспирация выбирается отдельно от таймфрейма графика. Подсказка появится вместе с сигналом."}</div>
        </section>
        <section className="panel active-strategies">
          <div className="panel-heading"><h2>Мои стратегии</h2><button className="text-button" onClick={onStrategies}>Настроить</button></div>
          {strategies.filter((s) => enabled.includes(s.name)).slice(0, 4).map((s) => <div className="mini-strategy" key={s.name}><span className="strategy-dot" /><span>{s.name}</span><small>Включена</small></div>)}
          {enabled.length === 0 && <div className="muted-copy">Стратегии пока не выбраны.</div>}
        </section>
      </div>
    </section>
    <section className="quick-stats">
      <Metric icon={<Gauge size={17} />} label="Состояние потока" value={connected ? "Подключён" : health.status === "checking" ? "Проверка…" : "Не подключён"} foot={connected && health.lastTickAt ? `Последняя котировка: ${new Date(health.lastTickAt).toLocaleTimeString()}` : "Ожидает реальные OTC-котировки"} />
      <Metric icon={<Target size={17} />} label="Сигналы сегодня" value="—" foot="Нет реальных наблюдений" />
      <Metric icon={<Wallet size={17} />} label="Статистика" value="Не рассчитана" foot="До накопления истории" />
    </section>
  </>;
}

function Metric({ icon, label, value, foot }: { icon: ReactNode; label: string; value: string; foot: string }) {
  return <div className="panel metric"><div className="metric-icon">{icon}</div><span>{label}</span><b>{value}</b><small>{foot}</small></div>;
}

function Strategies({ query, setQuery, filter, setFilter, enabled, toggle }: {
  query: string; setQuery: (v: string) => void; filter: string; setFilter: (v: string) => void; enabled: string[]; toggle: (v: string) => void;
}) {
  const filteredStrategies = useMemo(() => strategies.filter((s) =>
    (filter === "Все" || s.group === filter) && s.name.toLowerCase().includes(query.toLowerCase())
  ), [filter, query]);
  const groups = ["Все", "Тренд", "Разворот", "Пробой", "Уровни", "Импульс", "Комплексная"];
  return <>
    <PageHeading eyebrow="STRATEGY LAB" title="Библиотека стратегий" description="Выбирай алгоритмы, комбинируй их и настраивай условия анализа." action={<div className="count-pill">{enabled.length} АКТИВНО</div>} />
    <div className="panel strategy-tools"><div className="search-box"><Search size={17} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти стратегию..." /></div><div className="filter-row">{groups.map((g) => <button key={g} className={filter === g ? "filter-active" : ""} onClick={() => setFilter(g)}>{g}</button>)}</div></div>
    <div className="strategy-grid">{filteredStrategies.map((s, i) => <article className="panel strategy-card" key={s.name}><div className="strategy-card-top"><div className={`strategy-symbol symbol-${i % 4}`}>{i === 0 ? <TrendingUp /> : i === 1 ? <Activity /> : i === 2 ? <Zap /> : <Crosshair />}</div><span className="tag">{s.group}</span></div><h3>{s.name}</h3><p>{s.about}</p><div className="strategy-info"><span>Таймфреймы</span><b>{s.tf}</b></div><div className="strategy-info"><span>Профиль риска</span><b>{s.risk}</b></div><button className={enabled.includes(s.name) ? "toggle-button enabled" : "toggle-button"} onClick={() => toggle(s.name)}><span />{enabled.includes(s.name) ? "Стратегия включена" : "Включить стратегию"}</button></article>)}</div>
    <div className="disclaimer"><ShieldCheck size={17} /> Результаты стратегий будут отображаться только после тестирования на реальных исторических OTC-данных. Сейчас статистика намеренно не подставляется.</div>
  </>;
}

function Scanner({ enabled, onStrategies }: { enabled: string[]; onStrategies: () => void }) {
  return <>
    <PageHeading eyebrow="MARKET SCANNER" title="Сканер рынка" description="Поиск сетапов по выбранным инструментам и активным стратегиям." action={<span className="count-pill">{enabled.length} СТРАТЕГИЙ</span>} />
    <section className="panel scanner-panel"><div className="scanner-visual"><div className="scanner-orbit orbit-one" /><div className="scanner-orbit orbit-two" /><div className="scanner-core"><Crosshair size={30} /></div></div><h2>Сканер ждёт подключение рынка</h2><p>Когда сервер получит OTC-котировки, сканер начнёт проверять выбранные пары и таймфреймы.</p><div className="scanner-checks"><span><i /> Инструменты: {symbols.length}</span><span><i /> Стратегии: {enabled.length}</span><span><i className="pending" /> Котировки: не подключены</span></div><button className="primary-button" onClick={onStrategies}>Настроить стратегии</button></section>
  </>;
}

function Stats({ symbol, timeframe }: { symbol: string; timeframe: Timeframe }) {
  const [payout, setPayout] = useState("0.80");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setCandles([]);
    fetch(`/api/market/${encodeURIComponent(symbol)}/candles?timeframe=${timeframe}&limit=1000`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Сервер истории пока недоступен.");
        return response.json() as Promise<{ candles?: unknown[] }>;
      })
      .then((payload) => {
        const rows = Array.isArray(payload.candles) ? payload.candles : [];
        const parsed = rows.flatMap((item): Candle[] => {
          if (!item || typeof item !== "object") return [];
          const row = item as Record<string, unknown>;
          if ([row.time, row.open, row.high, row.low, row.close, row.volume].some((v) => typeof v !== "number" || !Number.isFinite(v))) return [];
          return [{ symbol, timeframe, timestamp: row.time as number, open: row.open as number, high: row.high as number, low: row.low as number, close: row.close as number, volume: row.volume as number, tickCount: typeof row.tickCount === "number" ? row.tickCount : 0, isClosed: true }];
        });
        if (active) setCandles(parsed);
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Не удалось загрузить историю."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [symbol, timeframe]);

  const results = useMemo(() => {
    const ratio = Number(payout);
    if (!candles.length) return [];
    return STRATEGIES.map((strategy) => runCandleBacktest(strategy.id, candles, { payoutRatio: ratio, timeframe }));
  }, [candles, payout, timeframe]);
  const trades = results.reduce((sum, item) => sum + item.trades.length, 0);
  const wins = results.reduce((sum, item) => sum + item.wins, 0);
  const losses = results.reduce((sum, item) => sum + item.losses, 0);
  const skippedGaps = results.reduce((sum, item) => sum + item.skippedGapSignals, 0);
  const net = results.reduce((sum, item) => sum + item.netUnits, 0);
  const winRate = wins + losses ? wins / (wins + losses) * 100 : null;

  return <>
    <PageHeading eyebrow="PERFORMANCE CENTER" title="Статистика" description={`Исторический тест · ${symbol} · ${timeframe}`} action={<label className="payout-control">Выплата <select value={payout} onChange={(event) => setPayout(event.target.value)}><option value="0.60">60%</option><option value="0.70">70%</option><option value="0.75">75%</option><option value="0.80">80%</option><option value="0.85">85%</option><option value="0.90">90%</option><option value="0.95">95%</option></select></label>} />
    {loading ? <section className="panel empty-history"><Activity size={26} /><h2>Загружаем историю</h2><p>Получаем закрытые свечи с сервера для выбранной пары и таймфрейма.</p></section> : error ? <section className="panel empty-history"><BarChart3 size={28} /><h2>История недоступна</h2><p>{error}</p></section> : candles.length < 35 ? <section className="panel empty-history"><BarChart3 size={28} /><h2>Пока недостаточно истории</h2><p>Получено закрытых свечей: {candles.length}. Для запуска базовых стратегий требуется минимум 35.</p></section> : <>
      <div className="stats-grid"><Metric icon={<Target />} label="Сделок в тесте" value={String(trades)} foot={`По ${results.length} стратегиям`} /><Metric icon={<TrendingUp />} label="Общий win rate" value={winRate === null ? "—" : `${winRate.toFixed(1)}%`} foot={`${wins} побед · ${losses} поражений`} /><Metric icon={<Wallet />} label="Итог теста" value={`${net >= 0 ? "+" : ""}${net.toFixed(2)} ед.`} foot={`Выплата ${(Number(payout) * 100).toFixed(0)}%`} /></div>
      <section className="panel stats-table-panel"><div className="stats-table-head"><h2>Сравнение стратегий</h2><span>{candles.length} закрытых свечей</span></div><div className="stats-table-scroll"><table className="stats-table"><thead><tr><th>Стратегия</th><th>Сделки</th><th>Win rate</th><th>Ожидание</th><th>Фактор прибыли</th><th>Просадка</th></tr></thead><tbody>{results.map((item) => <tr key={item.strategyId}><td>{STRATEGIES.find((strategy) => strategy.id === item.strategyId)?.name ?? item.strategyId}</td><td>{item.trades.length}</td><td>{item.winRate === null ? "—" : `${(item.winRate * 100).toFixed(1)}%`}</td><td>{item.expectedValuePerTrade === null ? "—" : `${item.expectedValuePerTrade >= 0 ? "+" : ""}${item.expectedValuePerTrade.toFixed(3)} ед.`}</td><td>{item.profitFactor === null ? "∞" : item.profitFactor.toFixed(2)}</td><td>{item.maxDrawdownUnits.toFixed(2)} ед.</td></tr>)}</tbody></table></div></section>
    </>}
    <p className="stats-disclaimer">Модельный тест по свечам, не точное исполнение по тикам. Вход — open следующей свечи; выход — close расчётной свечи экспирации. Пропущено сигналов из-за разрывов истории: {skippedGaps}. Сводные показатели суммируют отдельные тесты стратегий, их сигналы могут пересекаться и не являются результатом единого портфеля. Не учитываются задержка, изменение выплаты и правила брокера. Исторический результат не гарантирует будущую доходность.</p>
  </>;
}

function Profile() {
  return <>
    <PageHeading eyebrow="ACCOUNT & CONTROL" title="Профиль" description="Настройки платформы и состояние подключения." />
    <div className="profile-grid"><section className="panel profile-card"><div className="profile-avatar">IR</div><h2>Владелец платформы</h2><p>Администратор SENSEI MARKET</p><div className="admin-label"><ShieldCheck size={15} /> ADMIN CONSOLE</div></section><section className="panel settings-card"><h2>Состояние системы</h2><div className="setting-line"><span>Веб-интерфейс</span><b className="good">Готов</b></div><div className="setting-line"><span>OTC feed</span><b className="warning">Не подключён</b></div><div className="setting-line"><span>Модуль стратегий</span><b className="good">Базовая структура</b></div><div className="setting-line"><span>Историческая база</span><b className="warning">Не подключена</b></div></section></div>
  </>;
}

export default App;