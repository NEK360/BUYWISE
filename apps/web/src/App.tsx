import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiFetch, readApiJson } from './api';
import {
  ArrowDownUp, ArrowRight, BadgeCheck, Check, ChevronDown, CircleAlert, Clock3,
  LoaderCircle, PackageSearch, Plus, Search, ShoppingBag, Sparkles, Store, X,
} from 'lucide-react';

type Offer = {
  id: string; source: string; title: string; priceRub: number | null; url: string | null;
  seller: string | null; inStock: boolean | null; observedAt: string | null; comparable: boolean;
};
type SourceOutcome = Record<string, unknown>;
type SearchResult = {
  query: string; offers: Offer[]; sourceOutcomes: SourceOutcome[]; complete: boolean;
  totalOffers: number; warnings: string[]; checkedAt: string;
  cheapestComparable?: Offer | null;
  intent: { maxPriceRub: number | null; preferredBrands: string[] };
};
type Status = { status: string; services: Record<string, string>; mcpTools: number | null };
type BasketItem = { title: string };
type BasketResult = {
  items?: Array<{ query?: string; best_offer?: { source?: string; title?: string; price_rub?: number | null; url?: string }; sources_failed?: string[] }>;
  single_store_totals?: Array<{ source?: string; complete_coverage?: boolean; total_rub?: number | null; matched_items?: string[]; missing_items?: string[] }>;
  best_single_store?: string | null; best_single_store_total_rub?: number | null;
  split_basket_total_rub?: number | null; split_complete?: boolean; split_missing_items?: string[];
  split_savings_rub?: number | null; warnings?: string[];
};

type BasketMode = 'save' | 'easy' | 'balanced';
const suggestions = [
  'Смартфон Samsung Galaxy S25 256 ГБ до 80 000 ₽',
  'Наушники Sony WH-1000XM5',
  'Робот-пылесос Xiaomi до 30 000 рублей',
];
const currency = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const rub = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : `${currency.format(value)} ₽`;
const sourceName = (value: unknown) => typeof value === 'string' && value ? value.replaceAll('_', ' ') : 'Магазин';
const dateText = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }).format(date);
};
const getRequestError = (cause: unknown, fallback: string) => cause instanceof TypeError
  ? 'Нет связи с сервером BUYWISE. Проверьте интернет-подключение и попробуйте ещё раз.'
  : cause instanceof DOMException && cause.name === 'TimeoutError'
    ? 'Сервер BUYWISE не ответил вовремя. Попробуйте ещё раз позже.'
    : cause instanceof Error ? cause.message : fallback;

function App() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cart, setCart] = useState<BasketItem[]>(() => {
    try { return JSON.parse(localStorage.getItem('buywise-cart') ?? '[]') as BasketItem[]; }
    catch { return []; }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [basket, setBasket] = useState<BasketResult | null>(null);
  const [basketLoading, setBasketLoading] = useState(false);
  const [basketError, setBasketError] = useState('');
  const [mode, setMode] = useState<BasketMode>('balanced');
  const [expandedOutcomes, setExpandedOutcomes] = useState(false);

  useEffect(() => {
    void apiFetch('/api/status').then(async (response) => {
      const data = await readApiJson<Status>(response, 'BUYWISE API сейчас недоступен.');
      setStatus(data);
    }).catch(() => setStatus({ status: 'unavailable', services: { mcp: 'unavailable' }, mcpTools: null }));
  }, []);
  useEffect(() => { localStorage.setItem('buywise-cart', JSON.stringify(cart)); }, [cart]);

  const bestPrice = useMemo(() => result?.offers.find((offer) => offer.priceRub !== null)?.priceRub ?? null, [result]);
  const matchingOffers = result?.offers ?? [];
  const addItem = (title: string) => {
    setCart((current) => current.length >= 15 || current.some((item) => item.title.toLowerCase() === title.toLowerCase())
      ? current : [...current, { title }]);
  };

  async function search(event?: FormEvent, suppliedQuery?: string) {
    event?.preventDefault();
    const value = (suppliedQuery ?? query).trim();
    if (value.length < 2 || loading) return;
    setQuery(value); setLoading(true); setError(''); setResult(null); setExpandedOutcomes(false);
    try {
      const response = await apiFetch('/api/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: value }),
      });
      const data = await readApiJson<SearchResult & { error?: string }>(response, 'BUYWISE API сейчас недоступен.');
      if (!response.ok) throw new Error(data.error ?? 'Не удалось выполнить поиск.');
      setResult(data);
    } catch (cause) {
      setError(getRequestError(cause, 'Не удалось подключиться к BUYWISE API.'));
    } finally { setLoading(false); }
  }

  async function compareBasket() {
    if (cart.length < 2 || basketLoading) return;
    setBasketLoading(true); setBasketError(''); setBasket(null);
    try {
      const response = await apiFetch('/api/basket/compare', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: cart.map((item) => item.title) }),
      });
      const data = await readApiJson<{ result?: BasketResult; error?: string }>(response, 'Сервис сравнения сейчас недоступен.');
      if (!response.ok || !data.result) throw new Error(data.error ?? 'Сравнение корзины не удалось.');
      setBasket(data.result);
    } catch (cause) {
      setBasketError(getRequestError(cause, 'Не удалось подключиться к сервису сравнения.'));
    } finally { setBasketLoading(false); }
  }

  const sourceOutcomes = result?.sourceOutcomes ?? [];
  const connected = status?.services?.mcp === 'ready';
  const statusLabel = connected ? 'Источники готовы'
    : status?.services?.mcp === 'not_configured' ? 'MCP не настроен'
      : status?.status === 'unavailable' || status?.services?.api === 'unavailable' ? 'API недоступен'
        : 'Проверяем источники';
  const totalStores = sourceOutcomes.length;
  const succeededStores = sourceOutcomes.filter((item) => item.status === 'ok' || item.status === 'success').length;
  const cheapestComparable = result?.cheapestComparable;
  const displayedBest = cheapestComparable?.priceRub ?? bestPrice;

  const singleTotals = basket?.single_store_totals ?? [];
  const fullStores = singleTotals.filter((row) => row.complete_coverage && typeof row.total_rub === 'number');
  const bestSingle = basket?.best_single_store_total_rub ?? fullStores[0]?.total_rub ?? null;
  const split = basket?.split_complete ? basket.split_basket_total_rub ?? null : null;
  const splitSavings = basket?.split_savings_rub;
  const balancedTotal = split !== null && (bestSingle === null || (splitSavings !== null && splitSavings !== undefined && splitSavings >= bestSingle * 0.05)) ? split : bestSingle;
  const recommendedTotal = mode === 'save' ? split : mode === 'easy' ? bestSingle : balancedTotal;

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#top" aria-label="BUYWISE — главная"><span className="brand-mark"><ArrowDownUp size={17} strokeWidth={2.8} /></span><span>buywise</span></a>
      <nav className="desktop-nav" aria-label="Основная навигация"><a href="#how">Как это работает</a><a href="#results">Сравнение цен</a></nav>
      <button className="cart-trigger" onClick={() => setCartOpen(true)} aria-label={`Открыть корзину, ${cart.length} товаров`}>
        <ShoppingBag size={18} /><span>Корзина</span>{cart.length > 0 && <span className="cart-count">{cart.length}</span>}
      </button>
    </header>

    <main id="top">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={14} /> УМНЫЙ ПОИСК ПО МАГАЗИНАМ</div>
          <h1>Покупайте лучше.<br /><span>Платите меньше.</span></h1>
          <p>Опишите, что ищете. Сравним актуальные предложения, проверим продавцов и поможем выбрать выгодный вариант.</p>
          <div className={`connection-note ${connected ? 'is-ready' : ''}`}><span className="status-dot" />{statusLabel}</div>
        </div>
        <div className="hero-orbit" aria-hidden="true"><div className="orbit-ring ring-one" /><div className="orbit-ring ring-two" /><div className="orbit-core"><ShoppingBag size={32} /></div><span className="orbit-tag tag-one">−12%</span><span className="orbit-tag tag-two">✓ цена проверена</span><span className="orbit-spark">✳</span></div>
      </section>

      <section className="search-section" aria-label="Поиск товаров">
        <form className="search-box" onSubmit={(event) => void search(event)}>
          <Search className="search-icon" size={22} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Например, смартфон Samsung до 40 000 ₽" aria-label="Что вы ищете?" maxLength={300} />
          <button className="search-submit" type="submit" disabled={loading || query.trim().length < 2}>
            {loading ? <LoaderCircle size={18} className="spin" /> : <><span>Найти выгодное</span><ArrowRight size={17} /></>}
          </button>
        </form>
        <div className="prompt-row"><span>Попробуйте:</span>{suggestions.map((item) => <button key={item} className="prompt-chip" onClick={() => { setQuery(item); void search(undefined, item); }}>{item}</button>)}</div>
      </section>

      {error && <div className="notice notice-error" role="alert"><CircleAlert size={19} /><div><strong>Не удалось выполнить поиск</strong><p>{error}</p></div><button className="icon-button" onClick={() => setError('')} aria-label="Закрыть"><X size={18} /></button></div>}
      {loading && <section className="loading-panel" aria-live="polite"><div className="loader-emblem"><LoaderCircle className="spin" size={24} /></div><div><strong>Сравниваем предложения</strong><span>Проверяем доступные магазины. Это может занять до минуты.</span></div><div className="loading-track"><span /></div></section>}

      {result && <section id="results" className="results-section">
        <div className="section-heading result-heading"><div><div className="eyebrow">РЕЗУЛЬТАТЫ ПОИСКА</div><h2>{result.query}</h2><p>{result.intent.maxPriceRub ? `Бюджет до ${rub(result.intent.maxPriceRub)}` : 'Цены собраны из ответивших источников'}{result.intent.preferredBrands.length ? ` · ${result.intent.preferredBrands.join(' или ')}` : ''}</p></div>
          <div className="best-price-pill"><span>{cheapestComparable ? 'Лучшая сопоставимая цена' : 'Минимальная цена из ответов'}</span><strong>{rub(displayedBest)}</strong></div></div>
        <div className="results-meta"><span><Clock3 size={14} /> Проверено {dateText(result.checkedAt) ?? 'только что'}</span><span><Store size={14} />{succeededStores > 0 ? `Ответили ${succeededStores}${totalStores ? ` из ${totalStores}` : ''} магазинов` : result.totalOffers ? `${result.totalOffers} предложений` : 'Ответы магазинов уточняются'}</span><button className="text-button" onClick={() => setExpandedOutcomes((value) => !value)}>{expandedOutcomes ? 'Скрыть источники' : 'Статус источников'}<ChevronDown size={14} className={expandedOutcomes ? 'rotate' : ''} /></button></div>
        {expandedOutcomes && <div className="sources-panel"><strong>Результаты отдельных магазинов</strong><div className="source-list">{sourceOutcomes.length ? sourceOutcomes.map((outcome, index) => <div className="source-row" key={`${String(outcome.source ?? outcome.name ?? index)}-${index}`}><span className={`source-state ${outcome.status === 'ok' || outcome.status === 'success' ? 'success' : ''}`} /><span>{sourceName(outcome.source ?? outcome.name)}</span><span>{String(outcome.status ?? 'статус не указан')}{typeof outcome.offers_returned === 'number' ? ` · ${outcome.offers_returned} предл.` : ''}{typeof outcome.error_code === 'string' ? ` · ${outcome.error_code}` : ''}{typeof outcome.observed_at === 'string' && outcome.observed_at ? ` · ${dateText(outcome.observed_at)}` : ''}{typeof outcome.detail === 'string' && outcome.detail ? ` · ${outcome.detail}` : ''}</span></div>) : <p>Сервис не передал статусы отдельных магазинов.</p>}</div></div>}
        {result.warnings.length > 0 && <div className="notice notice-info"><CircleAlert size={17} /><span>{result.warnings.join(' ')}</span></div>}
        {matchingOffers.length > 0 && !cheapestComparable && <div className="notice notice-info"><CircleAlert size={17} /><span>Сервис не подтвердил, что найдено предложение той же комплектации. Минимальная цена — ориентир; проверьте модель и состояние товара у продавца.</span></div>}
        {matchingOffers.length === 0 ? <div className="empty-results"><div className="empty-icon"><PackageSearch size={25} /></div><h3>Подходящих предложений не найдено</h3><p>Нет реальных результатов, соответствующих всем условиям. Попробуйте изменить запрос или бюджет.</p></div> : <div className="offer-grid">{matchingOffers.map((offer, index) => <article className={`offer-card ${index === 0 ? 'offer-top' : ''}`} key={offer.id}>
          <div className="offer-topline"><div className="store-badge"><Store size={15} /><span>{sourceName(offer.source)}</span></div>{offer.comparable && <span className="best-tag"><BadgeCheck size={13} /> сопоставимый вариант</span>}</div>
          <h3>{offer.title}</h3>
          <div className="offer-price-row"><strong className="offer-price">{rub(offer.priceRub)}</strong></div>
          <div className="offer-details">
            <span className={offer.inStock === true ? 'in-stock' : offer.inStock === false ? 'out-stock' : 'unknown-stock'}>{offer.inStock === true ? <><Check size={13} /> В наличии</> : offer.inStock === false ? 'Нет в наличии' : 'Наличие не указано'}</span>
            {offer.seller && <span className="seller">Продавец: {offer.seller}</span>}
            {offer.observedAt && <span className="seller">Проверено: {dateText(offer.observedAt)}</span>}
          </div>
          <div className="offer-actions"><button className="add-button" onClick={() => addItem(offer.title)} disabled={cart.length >= 15 || cart.some((item) => item.title.toLowerCase() === offer.title.toLowerCase())}><Plus size={16} /> В корзину</button>{offer.url && /^https:\/\//i.test(offer.url) ? <a className="visit-link" href={offer.url} target="_blank" rel="noopener noreferrer">В магазин <ArrowRight size={15} /></a> : <span className="visit-link disabled">Ссылка не предоставлена</span>}</div>
        </article>)}</div>}
        <p className="results-footnote">Цены и наличие могут измениться на сайте продавца. BUYWISE показывает только сведения, полученные от источника; доставка отображается лишь когда магазин её сообщает.</p>
      </section>}

      {!result && !loading && !error && <section id="how" className="how-section"><div className="section-heading"><div className="eyebrow">ПРОСТО И ПРОЗРАЧНО</div><h2>Покупка без лишних сомнений</h2></div><div className="steps-grid"><article><span className="step-index">01</span><div className="step-icon"><Search size={21} /></div><h3>Расскажите, что ищете</h3><p>Обычными словами: товар, важные характеристики, бюджет или бренд.</p></article><article><span className="step-index">02</span><div className="step-icon"><ArrowDownUp size={21} /></div><h3>Сравним предложения</h3><p>Соберём ответы магазинов и отдельно покажем, где источник не ответил.</p></article><article><span className="step-index">03</span><div className="step-icon"><BadgeCheck size={21} /></div><h3>Выберите осознанно</h3><p>Смотрите цену, продавца и наличие. Неизвестная доставка не считается бесплатной.</p></article></div></section>}
    </main>

    <footer className="footer"><a className="brand footer-brand" href="#top"><span className="brand-mark"><ArrowDownUp size={15} strokeWidth={2.8} /></span><span>buywise</span></a><span>Независимый поиск выгодных покупок</span><span>Проверяйте итоговую цену у продавца перед заказом</span></footer>

    {cartOpen && <div className="drawer-scrim" onClick={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}>
      <aside className="cart-drawer" aria-label="Корзина для сравнения">
        <div className="drawer-head"><div><span className="eyebrow">ВАШ СПИСОК</span><h2>Сравнение корзины</h2></div><button className="icon-button" onClick={() => setCartOpen(false)} aria-label="Закрыть корзину"><X /></button></div>
        <p className="drawer-intro">Добавьте товары из результатов — проверим стоимость списка в одном магазине и при разделении покупок.</p>
        {cart.length ? <div className="cart-items">{cart.map((item, index) => <div className="cart-item" key={`${item.title}-${index}`}><span className="cart-item-index">{String(index + 1).padStart(2, '0')}</span><span>{item.title}</span><button className="icon-button small" onClick={() => { setCart((current) => current.filter((_, itemIndex) => itemIndex !== index)); setBasket(null); }} aria-label={`Удалить ${item.title}`}><X size={16} /></button></div>)}</div> : <div className="cart-empty"><ShoppingBag size={24} /><span>Добавьте 2 или больше товаров для сравнения</span></div>}
        {cart.length > 0 && <button className="clear-cart" onClick={() => { setCart([]); setBasket(null); }}>Очистить список</button>}
        <button className="compare-button" disabled={cart.length < 2 || basketLoading} onClick={() => void compareBasket()}>{basketLoading ? <><LoaderCircle className="spin" size={17} /> Сравниваем…</> : <>Сравнить корзину <ArrowRight size={17} /></>}</button>
        {basketError && <div className="notice notice-error drawer-error"><CircleAlert size={17} /><span>{basketError}</span></div>}
        {basket && <div className="basket-results">
          <div className="basket-result-heading"><div><span className="eyebrow">РЕАЛЬНЫЕ ДАННЫЕ MCP</span><h3>Варианты покупки</h3></div><span className="basket-check"><Clock3 size={13} /> {new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</span></div>
          <div className="mode-selector" role="group" aria-label="Режим сравнения">{([['save', 'Экономия'], ['balanced', 'Баланс'], ['easy', 'Удобство']] as [BasketMode, string][]).map(([key, label]) => <button className={mode === key ? 'active' : ''} key={key} onClick={() => setMode(key)}>{label}</button>)}</div>
          <div className="totals-card"><div><span>{mode === 'save' ? 'Самая низкая сумма' : mode === 'easy' ? 'Покупка в одном магазине' : 'Рекомендация баланса'}</span><strong>{rub(recommendedTotal)}</strong><small>{mode === 'easy' ? (basket.best_single_store ?? 'Одного полного предложения нет') : mode === 'save' ? (basket.split_complete ? 'Разделение по магазинам' : 'Нет полной корзины по всем товарам') : recommendedTotal === split && split !== null ? 'Разделение даёт заметную экономию' : 'Меньше отдельных заказов'}</small></div><div className="total-alt"><span>Один магазин</span><b>{rub(bestSingle)}</b><span>Разделить покупки</span><b>{rub(split)}</b></div></div>
          {typeof splitSavings === 'number' && <div className="savings-line"><span>Потенциальная экономия по данным сравнения</span><strong>{rub(splitSavings)}</strong></div>}
          <div className="delivery-note"><CircleAlert size={15} /><span>Стоимость доставки, минимальный заказ и сборы не предоставлены этим сравнением и не включены. Итог может измениться.</span></div>
          <div className="basket-stores"><strong>По магазинам</strong>{fullStores.slice(0, 5).map((row) => <div className="store-total-row" key={row.source}><span><Store size={14} />{sourceName(row.source)}</span><b>{rub(row.total_rub)}</b></div>)}{basket.items?.map((item, index) => item.best_offer && <div className="split-row" key={`${item.query}-${index}`}><span>{item.query || item.best_offer.title}</span><small>{sourceName(item.best_offer.source)} · {rub(item.best_offer.price_rub)}</small></div>)}{!fullStores.length && !basket.items?.length && <p>Источник не вернул подробную раскладку. Доставку и недостающие позиции не оцениваем.</p>}</div>
          {basket.warnings?.length ? <p className="basket-warning">{basket.warnings.join(' ')}</p> : null}
        </div>}
        <p className="drawer-disclaimer">Данные от магазинов могут быть неполными или измениться. Сверяйте условия покупки на сайте продавца.</p>
      </aside>
    </div>}
  </div>;
}

export default App;
