import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  ArrowDownUp, ArrowLeft, ArrowRight, BadgeCheck, Bell, Camera, Check, CircleAlert, LoaderCircle,
  Clock3, ExternalLink, Heart, Home, Image as ImageIcon, MapPin, PackageCheck,
  PackageSearch, Plus, Search, Settings2, ShoppingBag, ShoppingCart, SlidersHorizontal, Star, Store,
  Sun, Moon, Monitor, Trash2, UserRound, X, Link2, Hash, RotateCcw, ShieldCheck,
} from 'lucide-react';
import { apiFetch, apiUrl, IS_BUYWISE_PREVIEW_MODE, readApiJson, searchFailureMessage } from './api';
import { getBasketCompareIssue, presentBasketResult } from './basketPresentation';
import { ProductImage } from './ProductImage';
import { CatLoader } from './CatLoader';
import { productImageStateKey, sortOffersByPhotoAvailability, type ProductImageAvailability, type ProductImageAvailabilityMap } from './productImages';
import { buildSearchApiRequest, buildSimilarProductQuery, searchCoverageView } from './searchApi';
import {
  clearActiveSearchJob, pollSearchJob, readActiveSearchJob, saveActiveSearchJob,
  SearchJobPollingError, type SearchJobDto,
} from './searchJobs';
import { createCartPriceTracking, evaluatePriceCheck, getPriceTrackability, normalizeCartItemTracking, offerKey } from './priceTracking';
import { applyResultFilters, groupResultOffers } from './results';
import { buildDiscoveryFollowUpQueries, buildDiscoveryQueryPlan, DISCOVERY_REQUEST_INTERVAL_MS, MAX_DISCOVERY_QUERIES, rankDiscoveryOffers } from './discoveryFeed';
import {
  loadCart, loadCity, loadFavorites, loadHistory, loadPriceDropNotifications, loadPreferredSources, loadThemeMode, loadViewedOffers,
  recordSearch, recordViewedOffer, saveCart, saveCity, saveFavorites, saveHistory, savePriceDropNotifications, savePreferredSources, saveThemeMode, saveViewedOffers,
} from './storage';
import type {
  BasketResult, CartItem, Offer, PriceDropNotification, ResultFilters, SearchHistoryItem, SearchMode, SearchResult,
  ThemeMode, ViewKey, BasketSourceOffersResponse,
} from './types';

const currency = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const currencyWithKopecks = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rub = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : `${(Number.isInteger(value) ? currency : currencyWithKopecks).format(value)} ₽`;
const nativeAmount = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
const safeUrl = (value: string | null | undefined) => {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null; }
  catch { return null; }
};
const cartSavedPrice = (item: CartItem): number | null => item.priceTracking?.latestConfirmedPriceRub ?? item.offer.priceRub;
const dateText = (value?: string | null) => {
  if (!value) return 'не указано';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
};
const emptyFilters = (): ResultFilters => ({ minPrice: '', maxPrice: '', inStockOnly: false, sort: 'relevance', stores: [] });
const parseViewHash = (): ViewKey => {
  const value = window.location.hash.slice(1);
  return value === 'favorites' || value === 'cart' || value === 'profile' || value === 'history' ? value : 'home';
};
const PRICE_CHECK_COOLDOWN_MS = 15 * 60 * 1000;
const PRICE_CHECK_MIN_INTERVAL_MS = 6_500;
const modeOptions: Array<{ id: SearchMode; title: string; subtitle: string; icon: typeof Search }> = [
  { id: 'text', title: 'По названию', subtitle: 'Опишите товар', icon: Search },
  { id: 'photo', title: 'По фото', subtitle: 'Загрузите снимок', icon: Camera },
  { id: 'link', title: 'По ссылке', subtitle: 'Ссылка на товар', icon: Link2 },
  { id: 'sku', title: 'По артикулу', subtitle: 'Код или модель', icon: Hash },
];
interface FeatureAccessSnapshot { features?: { photo_search?: { available?: boolean; requiresSubscription?: boolean; purchaseAvailable?: boolean } } }
interface SelectedImage { base64: string; mimeType: string; fileName: string }

function normalizeJobResult(data: SearchResult, mode: SearchMode, value: string, jobId: string): SearchResult {
  if (!Array.isArray(data.offers)) throw new Error('Сервис вернул ответ без списка предложений.');
  return {
    ...data,
    jobId,
    mode,
    query: typeof data.query === 'string' && data.query ? data.query : value || data.recognizedProduct?.title || 'Поиск по фото',
    offers: data.offers.filter((offer) => offer && typeof offer.title === 'string'),
    sourceOutcomes: Array.isArray(data.sourceOutcomes) ? data.sourceOutcomes : [],
    complete: data.complete === true,
    totalOffers: Number.isFinite(data.totalOffers) ? data.totalOffers : data.offers.length,
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
    cheapestComparable: data.cheapestComparable ?? null,
    checkedAt: typeof data.checkedAt === 'string' ? data.checkedAt : '',
  };
}

async function pollExistingSearchJob(jobId: string): Promise<SearchJobDto<SearchResult>> {
  try {
    return await pollSearchJob<SearchResult>(jobId, {
      fetcher: apiFetch,
      onTransientFailure: (details) => console.warn('buywise.search.poll.transient', {
        ...details, traceId: jobId,
      }),
    });
  } catch (cause) {
    if (cause instanceof SearchJobPollingError) {
      console.error('buywise.search.poll.failed', {
        jobId, traceId: jobId, code: cause.code, retryable: cause.retryable,
        causeName: cause.cause instanceof Error ? cause.cause.name : null,
      });
      if (!cause.retryable) clearActiveSearchJob();
    }
    throw cause;
  }
}

async function createSearchJob(
  mode: SearchMode,
  payload: Record<string, string | string[] | boolean>,
  legacyEndpoint: string,
  queryHint: string,
): Promise<SearchJobDto<SearchResult>> {
  const response = await apiFetch('/api/search/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, ...payload }),
  });
  const created = await readApiJson<{ jobId?: string; traceId?: string; requestId?: string; error?: string; message?: string }>(response, 'Сервис поиска сейчас недоступен.');
  if (response.status === 429) throw new Error('Слишком много запросов подряд. Подождите и повторите поиск.');
  // Older Native Preview and the local fixture API predate the job endpoint.
  // Keep them usable, but use the resumable job flow whenever the route exists.
  if (response.status === 404) {
    const legacy = await apiFetch(legacyEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await readApiJson<SearchResult & { error?: string; message?: string }>(legacy, 'Сервис поиска сейчас недоступен.');
    if (legacy.status === 429) throw new Error('Слишком много запросов подряд. Подождите и повторите поиск.');
    if (!legacy.ok) throw new Error(data.error ?? data.message ?? 'Не удалось выполнить поиск.');
    return { id: '', status: 'succeeded', result: data, error: null };
  }
  if (!response.ok || !created.jobId) throw new Error(created.error ?? created.message ?? 'Не удалось запустить поиск.');
  console.info('buywise.search.job.accepted', {
    requestId: created.requestId ?? null, jobId: created.jobId,
    traceId: created.traceId ?? created.jobId, mode,
  });
  saveActiveSearchJob({ id: created.jobId, mode, query: queryHint.slice(0, 300), createdAt: new Date().toISOString() });
  return pollExistingSearchJob(created.jobId);
}

async function continueSearchJob(jobId: string, mode: SearchMode, queryHint: string): Promise<SearchJobDto<SearchResult>> {
  const saved = readActiveSearchJob();
  if (!saved || saved.id !== jobId) {
    saveActiveSearchJob({ id: jobId, mode, query: queryHint.slice(0, 300), createdAt: new Date().toISOString() });
  }
  const response = await apiFetch(`/api/search/jobs/${encodeURIComponent(jobId)}/continue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const accepted = await readApiJson<{ requestId?: string; traceId?: string; error?: string; message?: string }>(response, 'Не удалось продолжить поиск.');
  if (!response.ok) throw new Error(accepted.error ?? accepted.message ?? 'Сеанс проверки больше недоступен.');
  console.info('buywise.search.job.resumed', {
    requestId: accepted.requestId ?? null, jobId, traceId: accepted.traceId ?? jobId,
  });
  return pollExistingSearchJob(jobId);
}

function App() {
  const [view, setView] = useState<ViewKey>(parseViewHash);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('text');
  const [image, setImage] = useState<SelectedImage | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [availableSources, setAvailableSources] = useState<string[]>([]);
  const [sourceInventoryError, setSourceInventoryError] = useState('');
  // Photo search is free by policy. A temporary feature-status API failure
  // must not turn it into a false subscription paywall.
  const [photoSearchAvailable, setPhotoSearchAvailable] = useState(true);
  const [photoPaywallOpen, setPhotoPaywallOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const resumedSearchJobRef = useRef(false);
  const [cart, setCart] = useState<CartItem[]>(() => loadCart().map((item) => item.quantity === 1 ? item : { ...item, quantity: 1 }));
  const [favorites, setFavorites] = useState<Offer[]>(loadFavorites);
  const [history, setHistory] = useState<SearchHistoryItem[]>(loadHistory);
  const [viewedOffers, setViewedOffers] = useState<Offer[]>(loadViewedOffers);
  const [searchIntroOpen, setSearchIntroOpen] = useState(() => {
    try { return window.localStorage.getItem('buywise-search-intro-v1') !== 'seen'; } catch { return false; }
  });
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true);
  const [city, setCity] = useState(loadCity);
  const [preferredSources, setPreferredSources] = useState<string[]>(loadPreferredSources);
  const [filters, setFilters] = useState<ResultFilters>(emptyFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState<ResultFilters>(emptyFilters);
  const [selectedOffer, setSelectedOffer] = useState<Offer | null>(null);
  const [similarSearch, setSimilarSearch] = useState<{ offer: Offer; previousResult: SearchResult | null; query: string } | null>(null);
  const [imageAvailability, setImageAvailability] = useState<ProductImageAvailabilityMap>({});
  const [priceDrops, setPriceDrops] = useState<PriceDropNotification[]>(loadPriceDropNotifications);
  const [priceChecking, setPriceChecking] = useState(false);
  const [priceCheckProgress, setPriceCheckProgress] = useState<{ completed: number; total: number } | null>(null);
  const [priceCheckMessage, setPriceCheckMessage] = useState('');
  const [notificationPermission, setNotificationPermission] = useState<'default' | 'granted' | 'denied' | 'unsupported'>(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const priceCheckBusy = useRef(false);
  const priceCheckRef = useRef<(manual?: boolean) => Promise<void>>(async () => {});
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const [basketResult, setBasketResult] = useState<BasketResult | null>(null);
  const [basketLoading, setBasketLoading] = useState(false);
  const [basketError, setBasketError] = useState('');
  const [basketMode, setBasketMode] = useState<'save' | 'balanced' | 'easy'>('balanced');
  const basketRequestId = useRef(0);
  const basketAbortController = useRef<AbortController | null>(null);
  const [favoriteFilter, setFavoriteFilter] = useState<'all' | 'available' | 'priced'>('all');
  const [favoriteSort, setFavoriteSort] = useState<'recent' | 'price'>('recent');
  const [toast, setToast] = useState('');

  const theme = themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101114' : '#F5F5F7');
  }, [theme]);
  useEffect(() => {
    const updateRoute = () => setView(parseViewHash());
    window.addEventListener('popstate', updateRoute);
    return () => window.removeEventListener('popstate', updateRoute);
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  useEffect(() => { saveCart(cart); }, [cart]);
  useEffect(() => { saveFavorites(favorites); }, [favorites]);
  useEffect(() => { saveHistory(history); }, [history]);
  useEffect(() => { saveViewedOffers(viewedOffers); }, [viewedOffers]);
  useEffect(() => { if (selectedOffer) setViewedOffers((current) => recordViewedOffer(selectedOffer, current)); }, [selectedOffer]);
  useEffect(() => { saveThemeMode(themeMode); }, [themeMode]);
  useEffect(() => { saveCity(city); }, [city]);
  useEffect(() => { savePreferredSources(preferredSources); }, [preferredSources]);
  useEffect(() => {
    void apiFetch('/api/features').then(async (response) => {
      const data = await readApiJson<FeatureAccessSnapshot>(response, 'Статус функций не получен.');
      setPhotoSearchAvailable(data.features?.photo_search?.available === true);
    }).catch(() => setPhotoSearchAvailable(true));
    void apiFetch('/api/marketplaces').then(async (response) => {
      const data = await readApiJson<{ searchable?: unknown; error?: string }>(response, 'Не удалось обновить список площадок.');
      if (!response.ok || !Array.isArray(data.searchable) || data.searchable.some((source) => typeof source !== 'string')) {
        throw new Error(data.error || 'Не удалось подтвердить доступные источники API.');
      }
      setAvailableSources([...new Set(data.searchable as string[])]);
      setSourceInventoryError('');
    }).catch((cause) => setSourceInventoryError(cause instanceof Error ? cause.message : 'Не удалось обновить список площадок.'));
  }, []);
  useEffect(() => {
    if (IS_BUYWISE_PREVIEW_MODE || resumedSearchJobRef.current) return;
    const pending = readActiveSearchJob();
    if (!pending) return;
    resumedSearchJobRef.current = true;
    setMode(pending.mode);
    setQuery(pending.query);
    setLoading(true);
    setError('');
    void pollExistingSearchJob(pending.id).then((job) => {
      const normalized = normalizeJobResult(job.result!, pending.mode, pending.query, job.id);
      if (!normalized.sourceOutcomes.some((outcome) => outcome.requiresUserAction === true)) clearActiveSearchJob();
      setResult(normalized);
      setFilters(emptyFilters());
      setView('home');
      setHistory((current) => recordSearch({
        id: `${Date.now()}-${pending.mode}`,
        mode: pending.mode,
        label: pending.mode === 'photo' ? (normalized.recognizedProduct?.title ?? 'Поиск по фото') : pending.query,
        submitted: pending.createdAt,
        checkedAt: normalized.checkedAt,
        stores: normalized.sourceOutcomes.map((outcome) => outcome.source).filter(Boolean),
      }, current));
    }).catch((cause) => {
      setError(searchFailureMessage(cause));
    }).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!filtersOpen && !selectedOffer) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setFiltersOpen(false); setSelectedOffer(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtersOpen, selectedOffer]);

  // Runs after React has rendered the section; scrolling right after setResult finds nothing.
  useEffect(() => {
    if (result) document.getElementById('results')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [result]);

  const offers = result?.offers ?? [];
  const knownStores = useMemo(() => Array.from(new Set([
    ...offers.map((offer) => offer.source),
    ...(result?.sourceOutcomes.map((outcome) => outcome.source) ?? []),
    ...history.flatMap((entry) => entry.stores ?? []),
  ].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ru')), [offers, result, history]);
  const matchingOffers = useMemo(() => applyResultFilters(offers, filters, imageAvailability), [offers, filters, imageAvailability]);
  const offerGroups = useMemo(() => groupResultOffers(matchingOffers), [matchingOffers]);
  const exactOffers = offerGroups.exact;
  const similarOffers = offerGroups.similar;
  const alternativeOffers = offerGroups.alternatives;
  const otherOffers = offerGroups.others;
  const hasBackendClassification = offerGroups.classified;
  const respondedStores = result?.sourceOutcomes.filter((outcome) => ['ok', 'success', 'no_offers'].includes(outcome.status.toLowerCase())).length ?? 0;
  // Never label an arbitrary minimum as the best comparable price. The API
  // returns this field only when relevance and comparability were both checked.
  const displayedPrice = result?.cheapestComparable?.priceRub ?? null;
  const flatCart = cart.length;
  const cartSubtotal = cart.reduce((sum, item) => sum + (cartSavedPrice(item) ?? 0), 0);
  const cartHasUnknownPrice = cart.some((item) => cartSavedPrice(item) === null);
  const chosenBasketTotal = basketMode === 'save'
    ? (basketResult?.split_complete ? basketResult.split_basket_total_rub ?? null : null)
    : basketMode === 'easy'
      ? basketResult?.best_single_store_total_rub ?? null
      : basketResult?.split_complete && typeof basketResult.split_savings_rub === 'number' && basketResult.split_savings_rub > 0
        ? basketResult.split_basket_total_rub ?? null
        : basketResult?.best_single_store_total_rub ?? null;

  async function searchProducts(event?: FormEvent, suppliedValue?: string, suppliedMode?: SearchMode, similarContext?: { offer: Offer; previousResult: SearchResult | null; query: string }) {
    event?.preventDefault();
    if (!similarContext) setSimilarSearch(null);
    const currentMode = suppliedMode ?? mode;
    const value = (suppliedValue ?? query).trim();
    if (loading) return;
    if (currentMode === 'photo' && !photoSearchAvailable) { setPhotoPaywallOpen(true); return; }
    if (currentMode === 'photo' && !image) { setError('Выберите фотографию в формате JPEG, PNG или WebP.'); return; }
    if (currentMode !== 'photo' && value.length < (currentMode === 'text' ? 2 : 3)) {
      setError(currentMode === 'text' ? 'Введите не менее двух символов.' : 'Проверьте введённые данные и попробуйте ещё раз.');
      if (similarContext) { setResult(similarContext.previousResult); setSimilarSearch(null); }
      return;
    }
    if (preferredSources.length && sourceInventoryError) {
      setError('Не удалось загрузить сохранённый список площадок. Снимите ограничение в настройках и повторите поиск.');
      if (similarContext) { setResult(similarContext.previousResult); setSimilarSearch(null); }
      return;
    }
    const selectedSources = preferredSources.length ? preferredSources.filter((source) => availableSources.includes(source)) : undefined;
    if (preferredSources.length && !selectedSources?.length) {
      setError('Сохранённые источники сейчас недоступны. Выберите источники, которые API вернул в настройках.');
      if (similarContext) { setResult(similarContext.previousResult); setSimilarSearch(null); }
      return;
    }
    setLoading(true); setError(''); setResult(null); setBasketResult(null);
    try {
      const request = buildSearchApiRequest({ mode: currentMode, value, imageBase64: image?.base64, imageMimeType: image?.mimeType, sources: selectedSources });
      const job = await createSearchJob(currentMode, request.payload, request.endpoint, value);
      const normalized = normalizeJobResult(job.result!, currentMode, value, job.id);
      if (!normalized.sourceOutcomes.some((outcome) => outcome.requiresUserAction === true)) clearActiveSearchJob();
      setResult(normalized);
      setFilters(emptyFilters());
      const label = currentMode === 'photo' ? (normalized.recognizedProduct?.title ?? 'Поиск по фото') : value;
      setHistory((current) => recordSearch({
        id: `${Date.now()}-${currentMode}`, mode: currentMode, label, submitted: new Date().toISOString(), checkedAt: normalized.checkedAt,
        stores: normalized.sourceOutcomes.map((outcome) => outcome.source).filter(Boolean),
      }, current));
      setView('home');
    } catch (cause) {
      if (cause instanceof SearchJobPollingError && !cause.retryable) clearActiveSearchJob();
      setError(searchFailureMessage(cause));
      if (similarContext) { setResult(similarContext.previousResult); setSimilarSearch(null); }
    } finally { setLoading(false); }
  }

  async function resumeAfterBrowserVerification(jobId: string) {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const currentMode = result?.mode ?? mode;
      const currentQuery = result?.query ?? query;
      const job = await continueSearchJob(jobId, currentMode, currentQuery);
      const normalized = normalizeJobResult(job.result!, currentMode, currentQuery, job.id);
      if (!normalized.sourceOutcomes.some((outcome) => outcome.requiresUserAction === true)) clearActiveSearchJob();
      setResult(normalized);
      setFilters(emptyFilters());
      setToast('Проверка пройдена. Поиск продолжен.');
    } catch (cause) {
      if (cause instanceof SearchJobPollingError && !cause.retryable) clearActiveSearchJob();
      setError(searchFailureMessage(cause));
    } finally {
      setLoading(false);
    }
  }

  function openBrowserVerification(jobId: string) {
    const url = apiUrl(`/api/search/jobs/${encodeURIComponent(jobId)}/browser-access`);
    const opened = window.open(url, '_blank');
    if (!opened) {
      setToast('Разрешите всплывающее окно для подтверждения магазина.');
      return;
    }
    opened.opener = null;
  }

  async function searchSimilarProducts(offer: Offer) {
    const similarQuery = buildSimilarProductQuery(offer);
    if (!similarQuery) { setToast('Недостаточно сведений для поиска по названию товара.'); return; }
    const context = { offer, previousResult: result, query: similarQuery };
    setSimilarSearch(context);
    setSelectedOffer(null);
    setQuery(similarQuery);
    setImage(null);
    setMode('text');
    setError('');
    openView('home');
    await searchProducts(undefined, similarQuery, 'text', context);
  }

  function restoreOriginOffer(origin: Offer, previousResult: SearchResult | null) {
    setSimilarSearch(null);
    setResult(previousResult);
    setError('');
    setSelectedOffer(origin);
  }

  function setOfferImageAvailability(offer: Offer, state: ProductImageAvailability) {
    const key = productImageStateKey(offer);
    setImageAvailability((current) => current[key] === state ? current : { ...current, [key]: state });
  }

  async function handleImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const acceptedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/x-ms-bmp', 'image/gif'];
    if (!acceptedTypes.includes(file.type)) {
      setImage(null);
      setError('Поддерживаются PNG, WEBP, JPG, JPEG, BMP и GIF.');
      event.target.value = '';
      return;
    }
    setError('');
    try {
      let uploadBlob: Blob = file;
      let mimeType = file.type;
      // BMP and animated GIF are converted to a static JPEG because the search
      // endpoint accepts JPEG/PNG/WebP. For GIF, the browser's decoded first frame is used.
      if (file.type === 'image/bmp' || file.type === 'image/x-ms-bmp' || file.type === 'image/gif') {
        const objectUrl = URL.createObjectURL(file);
        try {
          const imageElement = new Image();
          await new Promise<void>((resolve, reject) => {
            imageElement.onload = () => resolve();
            imageElement.onerror = () => reject(new Error('Не удалось открыть выбранное изображение.'));
            imageElement.src = objectUrl;
          });
          const maxSide = 1280;
          const scale = Math.min(1, maxSide / Math.max(imageElement.naturalWidth, imageElement.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(imageElement.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(imageElement.naturalHeight * scale));
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Браузер не смог обработать изображение.');
          context.drawImage(imageElement, 0, 0, canvas.width, canvas.height);
          const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
          if (!jpeg) throw new Error('Не удалось преобразовать изображение в JPEG.');
          uploadBlob = jpeg;
          mimeType = 'image/jpeg';
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
      if (uploadBlob.size > 1_500_000) {
        setImage(null);
        setError('Файл после обработки превышает лимит 1,5 МБ для API поиска. Выберите изображение меньшего размера.');
        event.target.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const encoded = String(reader.result ?? '').split(',')[1];
        if (!encoded) { setError('Не удалось прочитать файл. Выберите другое изображение.'); return; }
        setImage({ base64: encoded, mimeType, fileName: file.name });
      };
      reader.onerror = () => setError('Не удалось прочитать файл. Выберите другое изображение.');
      reader.readAsDataURL(uploadBlob);
    } catch (cause) {
      setImage(null);
      setError(cause instanceof Error ? cause.message : 'Не удалось обработать изображение.');
    }
    event.target.value = '';
  }

  function invalidateBasketComparison() {
    basketRequestId.current += 1;
    basketAbortController.current?.abort();
    basketAbortController.current = null;
    setBasketLoading(false);
    setBasketResult(null);
    setBasketError('');
  }

  function addToCart(offer: Offer) {
    const key = offerKey(offer);
    if (cart.some((item) => offerKey(item.offer) === key)) {
      setToast('Товар уже находится в корзине');
      return;
    }
    if (cart.length >= 15) { setToast('В корзине уже 15 позиций — лимит сравнения API.'); return; }
    invalidateBasketComparison();
    setCart((current) => current.some((item) => offerKey(item.offer) === key)
      ? current
      : [...current, { offer, quantity: 1, addedAt: new Date().toISOString(), priceTracking: createCartPriceTracking(offer) }]);
    setToast('Добавлено в корзину');
  }
  function toggleFavorite(offer: Offer) {
    const key = offerKey(offer);
    setFavorites((current) => {
      const exists = current.some((item) => offerKey(item) === key);
      setToast(exists ? 'Удалено из избранного' : 'Сохранено в избранном');
      return exists ? current.filter((item) => offerKey(item) !== key) : [offer, ...current];
    });
  }
  function removeCart(key: string) {
    invalidateBasketComparison();
    setCart((current) => current.filter((item) => offerKey(item.offer) !== key));
  }
  function clearCart() {
    invalidateBasketComparison();
    setCart([]);
  }
  function togglePreferredSource(source: string) {
    setPreferredSources((current) => {
      if (current.includes(source) && current.length === 1) {
        setToast('Нельзя снять последний источник. Выберите «Все доступные», чтобы вернуть общий поиск.');
        return current;
      }
      return current.includes(source) ? current.filter((item) => item !== source) : [...current, source];
    });
  }

  async function compareBasket(itemsToCompare: CartItem[]) {
    if (basketAbortController.current) return;
    const issue = getBasketCompareIssue(itemsToCompare.map((item) => ({ title: item.offer.title, quantity: item.quantity })));
    if (issue) { setBasketError(issue); setBasketResult(null); return; }
    const titles = itemsToCompare.map((item) => item.offer.title);
    if (titles.length < 2) return;
    const requestId = ++basketRequestId.current;
    const controller = new AbortController();
    basketAbortController.current = controller;
    setBasketLoading(true); setBasketError(''); setBasketResult(null);
    try {
      const response = await apiFetch('/api/basket/compare', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: titles, ...(preferredSources.length ? { sources: preferredSources } : {}) }),
        signal: controller.signal,
      });
      if (response.status === 429) {
        throw new Error('Слишком много запросов на сравнение корзины. Подождите минуту и попробуйте снова. Корзина сохранена.');
      }
      const data = await readApiJson<{ result?: unknown; error?: string }>(response, 'Сервис сравнения корзины недоступен.');
      if (!response.ok || !data.result || typeof data.result !== 'object' || Array.isArray(data.result)) {
        throw new Error(typeof data.error === 'string' ? data.error : 'Сервис вернул некорректный ответ сравнения.');
      }
      if (requestId === basketRequestId.current) setBasketResult(data.result as BasketResult);
    } catch (cause) {
      if (requestId !== basketRequestId.current) return;
      setBasketError(cause instanceof TypeError
        ? 'Нет связи с сервисом сравнения. Проверьте подключение и повторите попытку.'
        : cause instanceof DOMException && cause.name === 'TimeoutError'
          ? 'Сервис сравнения не ответил вовремя. Корзина сохранена — попробуйте ещё раз.'
          : cause instanceof Error ? cause.message : 'Не удалось сравнить корзину.');
    } finally {
      if (requestId === basketRequestId.current) {
        basketAbortController.current = null;
        setBasketLoading(false);
      }
    }
  }

  function updateTracking(key: string, updater: (tracking: NonNullable<CartItem['priceTracking']>) => NonNullable<CartItem['priceTracking']>) {
    setCart((current) => current.map((item) => offerKey(item.offer) === key
      ? { ...item, priceTracking: updater(item.priceTracking ?? createCartPriceTracking(item.offer)) }
      : item));
  }

  async function checkPrices(manual = false) {
    if (priceCheckBusy.current) return;
    const now = Date.now();
    const minimumAge = manual ? 60_000 : PRICE_CHECK_COOLDOWN_MS;
    const eligible = cartRef.current.map(normalizeCartItemTracking).filter((item) => {
      const tracking = item.priceTracking!;
      if (!tracking.enabled || !getPriceTrackability(item.offer).enabled) return false;
      const lastAttempt = tracking.lastAttemptAt ? Date.parse(tracking.lastAttemptAt) : NaN;
      return !Number.isFinite(lastAttempt) || now - lastAttempt >= minimumAge;
    });
    if (!eligible.length) {
      const trackableCount = cartRef.current.map(normalizeCartItemTracking).filter((item) => item.priceTracking?.enabled).length;
      const message = trackableCount
        ? 'Цены уже проверялись недавно. Повторная проверка будет доступна позже.'
        : 'В корзине нет предложений с поддерживаемой ссылкой и подтверждённой обычной ценой в RUB.';
      setPriceCheckMessage(message);
      if (manual) setToast(message);
      return;
    }

    priceCheckBusy.current = true;
    setPriceChecking(true);
    setPriceCheckMessage('');
    setPriceCheckProgress({ completed: 0, total: eligible.length });
    let completed = 0;
    const pageIsHidden = () => document.visibilityState === 'hidden';
    try {
      for (const snapshot of eligible) {
        if (pageIsHidden()) break;
        if (completed > 0) await new Promise((resolve) => window.setTimeout(resolve, PRICE_CHECK_MIN_INTERVAL_MS));
        if (pageIsHidden()) break;
        const key = offerKey(snapshot.offer);
        const latest = cartRef.current.find((item) => offerKey(item.offer) === key);
        if (!latest || !latest.priceTracking?.enabled) { completed += 1; setPriceCheckProgress({ completed, total: eligible.length }); continue; }
        const attemptedAt = new Date().toISOString();
        updateTracking(key, (tracking) => ({ ...tracking, lastAttemptAt: attemptedAt, lastError: null }));
        try {
          const response = await apiFetch('/api/search/link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: latest.offer.url, inStockOnly: true }),
          });
          const payload = await readApiJson<SearchResult & { error?: string; message?: string; code?: string }>(response, 'Проверка цены временно недоступна.');
          if (!response.ok) {
            if (response.status === 422 && payload.code === 'unsupported_marketplace_url') {
              updateTracking(key, (tracking) => ({ ...tracking, enabled: false, reason: 'Источник больше не поддерживает проверку по ссылке.', lastAttemptAt: attemptedAt, lastError: payload.error ?? 'Ссылка не поддерживается.' }));
            } else {
              updateTracking(key, (tracking) => ({ ...tracking, lastAttemptAt: attemptedAt, lastError: payload.error ?? 'Источник не подтвердил текущую цену.' }));
            }
          } else if (Array.isArray(payload.offers)) {
            const current = cartRef.current.find((item) => offerKey(item.offer) === key);
            if (current) {
              const checkedAt = typeof payload.checkedAt === 'string' && !Number.isNaN(Date.parse(payload.checkedAt)) ? payload.checkedAt : new Date().toISOString();
              const evaluation = evaluatePriceCheck(current, payload.offers, checkedAt, attemptedAt);
              updateTracking(key, () => evaluation.tracking);
              if (evaluation.notification) {
                setPriceDrops((stored) => stored.some((entry) => entry.id === evaluation.notification!.id) ? stored : [evaluation.notification!, ...stored]);
                const savings = rub(evaluation.notification.dropRub);
                setToast(`Цена снизилась: ${evaluation.notification.offer.title} · −${savings}`);
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                  try {
                    new Notification('Цена снизилась!', {
                      body: `${evaluation.notification.offer.title} подешевел на ${savings}. Было ${rub(evaluation.notification.previousPriceRub)} → стало ${rub(evaluation.notification.newPriceRub)}.`,
                    });
                  } catch { /* in-app notification remains available if system notifications are blocked */ }
                }
              }
            }
          } else {
            updateTracking(key, (tracking) => ({ ...tracking, lastAttemptAt: attemptedAt, lastError: 'Ответ поиска не содержит списка предложений.' }));
          }
        } catch (cause) {
          const message = cause instanceof Error && cause.name === 'TimeoutError'
            ? 'Сервис проверки цены не ответил вовремя.'
            : cause instanceof Error ? cause.message : 'Не удалось проверить цену.';
          updateTracking(key, (tracking) => ({ ...tracking, lastAttemptAt: attemptedAt, lastError: message }));
        }
        completed += 1;
        setPriceCheckProgress({ completed, total: eligible.length });
      }
      setPriceCheckMessage(`Проверка завершена: ${completed} из ${eligible.length}. Неизвестные или неоднозначные цены не обновлялись.`);
    } finally {
      priceCheckBusy.current = false;
      setPriceChecking(false);
      setPriceCheckProgress(null);
    }
  }

  async function enableBrowserNotifications() {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      setToast('Этот браузер не поддерживает системные уведомления. Список в BUYWISE останется доступен.');
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      setToast(permission === 'granted' ? 'Системные уведомления включены.' : 'Разрешение на системные уведомления не предоставлено.');
    } catch {
      setToast('Не удалось запросить разрешение. Список уведомлений BUYWISE остаётся доступен.');
    }
  }

  priceCheckRef.current = checkPrices;

  useEffect(() => { savePriceDropNotifications(priceDrops); }, [priceDrops]);
  useEffect(() => { void priceCheckRef.current(false); }, []);
  useEffect(() => {
    if (view === 'cart') void priceCheckRef.current(false);
  }, [view]);
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void priceCheckRef.current(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  function openView(next: ViewKey) {
    setView(next);
    setFiltersOpen(false);
    setSelectedOffer(null);
    const hash = next === 'home' ? 'home' : next;
    if (window.location.hash !== `#${hash}`) window.history.pushState(null, '', `#${hash}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function returnToRecommendations() {
    openView('home');
    setResult(null);
    setSimilarSearch(null);
    setFilters(emptyFilters());
    setError('');
    setQuery('');
    setMode('text');
    setImage(null);
    setBasketResult(null);
  }

  function replayHistory(item: SearchHistoryItem) {
    returnToRecommendations();
    setQuery(item.label);
    setImage(null);
    if (item.mode === 'photo') { if (photoSearchAvailable) setMode('photo'); else setPhotoPaywallOpen(true); return; }
    setMode(item.mode);
    void searchProducts(undefined, item.label, item.mode);
  }
  function activateFilter() { setFilterDraft({ ...filters, stores: [...filters.stores] }); setFiltersOpen(true); }

  return (
    <div className="app-shell">
      {IS_BUYWISE_PREVIEW_MODE && <div className="preview-mode-banner" role="status"><strong>ТЕСТОВАЯ ВЕРСИЯ BUYWISE</strong><span>Все товары, магазины и цены — демонстрационные. Снижение цены имитируется; реальные маркетплейсы и production API не используются.</span></div>}
      <header className="site-header">
        <div className="header-inner">
          <button className="brand" onClick={returnToRecommendations} aria-label="BUYWISE — главная">
            <img className="brand-icon brand-icon-light" src="/icons/buywise-light.png" alt="" aria-hidden="true" />
            <img className="brand-icon brand-icon-dark" src="/icons/buywise-dark.png" alt="" aria-hidden="true" />
            <span>BUYWISE</span>
          </button>
          <UnifiedSearchBar mode={mode} setMode={setMode} query={query} setQuery={setQuery} image={image}
            onImage={handleImage} onRemoveImage={() => { setImage(null); setMode('text'); }} loading={loading} error={error}
            history={history} onReplay={(item) => { setQuery(item.label); setImage(null); setMode(item.mode); if (item.mode !== 'photo') void searchProducts(undefined, item.label, item.mode); }}
            photoSearchAvailable={photoSearchAvailable} onPhotoUnavailable={() => setPhotoPaywallOpen(true)} onSubmit={searchProducts} />
          <nav className="header-nav-actions" aria-label="Профиль и списки">
            <NavButton view="favorites" active={view === 'favorites'} onClick={openView} icon={<Heart size={18} />}>Избранное{favorites.length > 0 && <CountBadge>{favorites.length}</CountBadge>}</NavButton>
            <NavButton view="cart" active={view === 'cart'} onClick={openView} icon={<ShoppingBag size={18} />}>Корзина{flatCart > 0 && <CountBadge>{flatCart}</CountBadge>}</NavButton>
            <NavButton view="profile" active={view === 'profile'} onClick={openView} icon={<UserRound size={18} />}>Профиль</NavButton>
          </nav>
        </div>
      </header>

      <main className={`page-content page-${view}`}>
        {view === 'home' && <>
          {!result && <AdCarousel />}
          {loading && <div className="loading-state"><span className="loading-icon"><CatLoader size={88} /></span><div><strong>Ищем предложения</strong><span>Собираем ответы доступных магазинов. Полнота поиска будет отмечена по ответам источников.</span></div></div>}
          {result && <ResultsView result={result} similarContext={similarSearch} offers={matchingOffers} exact={exactOffers} similar={similarOffers} alternatives={alternativeOffers} others={otherOffers} hasBackendClassification={hasBackendClassification} respondedStores={respondedStores} displayedPrice={displayedPrice} filters={filters} onFilters={activateFilter} onFavorite={toggleFavorite} favorites={favorites} onAddCart={addToCart} cart={cart} onDetail={setSelectedOffer} onSimilar={searchSimilarProducts} onRestoreOrigin={restoreOriginOffer} onImageAvailability={setOfferImageAvailability} onRecommendations={returnToRecommendations} onOpenBrowserVerification={openBrowserVerification} onContinueSearch={resumeAfterBrowserVerification} />}
          {!result && <DiscoveryFeed history={history} preferredSources={preferredSources} availableSources={availableSources} favorites={favorites} cart={cart} paused={loading} onDetail={setSelectedOffer} onFavorite={toggleFavorite} onAddCart={addToCart} onSimilar={searchSimilarProducts} onImageAvailability={setOfferImageAvailability} />}
        </>}
        {view === 'favorites' && <FavoritesView items={favorites} filter={favoriteFilter} setFilter={setFavoriteFilter} sort={favoriteSort} setSort={setFavoriteSort} onDetail={setSelectedOffer} onRemove={toggleFavorite} onAddCart={addToCart} onSimilar={searchSimilarProducts} onImageAvailability={setOfferImageAvailability} imageAvailability={imageAvailability} cart={cart} onSearch={() => openView('home')} />}
        {view === 'cart' && <CartView items={cart} total={flatCart} subtotal={cartSubtotal} hasUnknown={cartHasUnknownPrice} notifications={priceDrops} priceChecking={priceChecking} checkProgress={priceCheckProgress} checkMessage={priceCheckMessage} notificationPermission={notificationPermission} onCheckPrices={() => { void checkPrices(true); }} onEnableNotifications={enableBrowserNotifications} onOpenNotification={(notification) => setSelectedOffer(notification.offer)} basket={basketResult} basketLoading={basketLoading} basketError={basketError} basketMode={basketMode} setBasketMode={setBasketMode} recommendedTotal={chosenBasketTotal} onCompare={compareBasket} onAddCart={addToCart} onFavorite={toggleFavorite} favorites={favorites} onSimilar={searchSimilarProducts} onImageAvailability={setOfferImageAvailability} onRemove={removeCart} onClear={clearCart} onDetail={setSelectedOffer} onSearch={() => openView('home')} />}
        {view === 'profile' && <ProfileView themeMode={themeMode} setThemeMode={setThemeMode} city={city} setCity={setCity} preferredSources={preferredSources} knownStores={availableSources} onToggleSource={togglePreferredSource} onAllSources={() => setPreferredSources([])} onHistory={() => openView('history')} favoritesCount={favorites.length} cartCount={flatCart} viewedOffers={viewedOffers} favorites={favorites} cart={cart} onDetail={setSelectedOffer} onFavorite={toggleFavorite} onAddCart={addToCart} onSimilar={searchSimilarProducts} onImageAvailability={setOfferImageAvailability} />}
        {view === 'history' && <HistoryView history={history} onReplay={replayHistory} onClear={() => setHistory([])} onBack={() => openView('profile')} />}
      </main>

      <footer className="site-footer">
        <div className="footer-brand">
          <img className="brand-icon brand-icon-light" src="/icons/buywise-light.png" alt="" aria-hidden="true" />
          <img className="brand-icon brand-icon-dark" src="/icons/buywise-dark.png" alt="" aria-hidden="true" />
          <b>BUYWISE</b>
        </div>
        <span>Независимый помощник для сравнения покупок</span>
        <span>Цены и условия уточняйте на сайте продавца</span>
      </footer>

      <nav className="mobile-nav glass-panel" aria-label="Мобильная навигация">
        <MobileNavButton view="home" active={view === 'home'} onClick={(next) => next === 'home' ? returnToRecommendations() : openView(next)} icon={<Home size={20} />}>Главная</MobileNavButton>
        <MobileNavButton view="favorites" active={view === 'favorites'} onClick={openView} icon={<Heart size={20} />}>Избранное</MobileNavButton>
        <MobileNavButton view="cart" active={view === 'cart'} onClick={openView} icon={<ShoppingBag size={20} />} badge={flatCart}>Корзина</MobileNavButton>
        <MobileNavButton view="profile" active={view === 'profile' || view === 'history'} onClick={openView} icon={<UserRound size={20} />}>Профиль</MobileNavButton>
      </nav>

      {filtersOpen && <FilterDialog draft={filterDraft} setDraft={setFilterDraft} stores={knownStores} onClose={() => setFiltersOpen(false)} onApply={() => { setFilters(filterDraft); setFiltersOpen(false); }} onReset={() => setFilterDraft(emptyFilters())} />}
      {selectedOffer && <OfferDialog offer={selectedOffer} onClose={() => setSelectedOffer(null)} isFavorite={favorites.some((item) => offerKey(item) === offerKey(selectedOffer))} onFavorite={() => toggleFavorite(selectedOffer)} onAddCart={() => addToCart(selectedOffer)} onSimilar={() => { void searchSimilarProducts(selectedOffer); }} />}
      {photoPaywallOpen && <PhotoSubscriptionDialog onClose={() => setPhotoPaywallOpen(false)} />}
      {searchIntroOpen && <SearchIntroDialog onClose={() => { try { window.localStorage.setItem('buywise-search-intro-v1', 'seen'); } catch { /* dismissed for this session */ } setSearchIntroOpen(false); }} />}
      {toast && <div className="toast" role="status"><Check size={16} />{toast}</div>}
    </div>
  );
}


function UnifiedSearchBar({ mode, setMode, query, setQuery, image, onImage, onRemoveImage, loading, error, history, onReplay, photoSearchAvailable, onPhotoUnavailable, onSubmit }: {
  mode: SearchMode; setMode: (value: SearchMode) => void; query: string; setQuery: (value: string) => void;
  image: SelectedImage | null; onImage: (event: ChangeEvent<HTMLInputElement>) => void; onRemoveImage: () => void;
  loading: boolean; error: string; history: SearchHistoryItem[]; onReplay: (item: SearchHistoryItem) => void;
  photoSearchAvailable: boolean; onPhotoUnavailable: () => void; onSubmit: (event?: FormEvent) => void;
}) {
  const [open, setOpen] = useState(false);
  const [photoDropOpen, setPhotoDropOpen] = useState(false);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false);
  const previousModeForPhoto = useRef<SearchMode>(mode);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setCompact(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const placeholder = mode === 'link' ? 'Вставьте ссылку на товар'
    : mode === 'sku' ? 'Введите артикул или модель'
      : mode === 'photo' ? (image ? 'Или введите название товара' : 'Введите название товара')
        : compact ? 'Поиск' : 'Найти на BUYWISE';
  const choosePhoto = () => {
    if (!photoSearchAvailable) { onPhotoUnavailable(); return; }
    previousModeForPhoto.current = mode;
    setMode('photo');
    setQuery('');
    setOpen(false);
    setPhotoDropOpen(true);
  };
  const closePhotoDrop = () => {
    setPhotoDropOpen(false);
    setIsDraggingPhoto(false);
    if (!image) setMode(previousModeForPhoto.current);
  };
  useEffect(() => {
    const handlePickerCancel = () => {
      setPhotoDropOpen(false);
      setIsDraggingPhoto(false);
      if (!image) setMode('text');
    };
    const inputs = [cameraRef.current, photoRef.current];
    inputs.forEach((input) => input?.addEventListener('cancel', handlePickerCancel));
    return () => inputs.forEach((input) => input?.removeEventListener('cancel', handlePickerCancel));
  }, [image, setMode]);
  const selectDroppedPhoto = (file: File) => {
    const target = { files: [file], value: '' } as unknown as HTMLInputElement;
    onImage({ target } as ChangeEvent<HTMLInputElement>);
    setPhotoDropOpen(false);
    setIsDraggingPhoto(false);
  };
  const dropPhoto = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (file) selectDroppedPhoto(file);
    else setIsDraggingPhoto(false);
  };
  return <div className="unified-search-root" ref={rootRef}>
    <form className="search-panel unified-search-panel" onSubmit={(event) => { setOpen(false); onSubmit(event); }}>
      <div className="search-form">
        <Search className="search-field-icon" size={20} />
        <input id="product-search" autoComplete="off" value={query}
          onChange={(event) => {
            if (mode === 'photo') {
              setMode('text');
              if (image) onRemoveImage();
              setPhotoDropOpen(false);
            }
            setQuery(event.target.value);
          }}
          onFocus={() => setOpen(true)} maxLength={mode === 'text' ? 300 : mode === 'link' ? 2048 : 64}
          type={mode === 'link' ? 'url' : 'text'} placeholder={placeholder} aria-label="Поиск товаров BUYWISE" />
        <button type="button" className="photo-search-button" onClick={choosePhoto} aria-label="Найти товары по фото" title="Найти товары по фото"><Camera size={19} /></button>
        <button className="primary-button search-submit" type="submit" disabled={loading || (mode === 'photo' ? !image : query.trim().length < (mode === 'text' ? 2 : 3))} aria-label="Найти">
          {loading ? <CatLoader size={54} /> : <Search size={19} />}
        </button>
        <input ref={cameraRef} className="visually-hidden-file" type="file" accept="image/png,image/webp,image/jpeg,image/bmp,image/gif" capture="environment" onChange={(event) => { onImage(event); setOpen(false); setPhotoDropOpen(false); }} />
        <input ref={photoRef} className="visually-hidden-file" type="file" accept="image/png,image/webp,image/jpeg,image/bmp,image/gif" onChange={(event) => { onImage(event); setOpen(false); setPhotoDropOpen(false); }} />
      </div>
      {mode === 'photo' && image && <div className="photo-search-chip" role="status">
        <span>Выбрано фото: {image.fileName}</span>
        <button type="button" className="photo-remove" onClick={onRemoveImage} aria-label="Убрать фото"><X size={15} /></button>
      </div>}
      {error && <div className="inline-error" role="alert"><CircleAlert size={16} />{error}</div>}
    </form>
    {open && <div className="search-dropdown" role="dialog" aria-label="История и способы поиска">
      <section className="search-dropdown-section">
        <div className="search-dropdown-heading"><b>Недавние поиски</b><span>{history.length ? history.length + ' сохранено' : 'Пока пусто'}</span></div>
        {history.length ? <div className="recent-search-list">{history.slice(0, 10).map((item) => <button type="button" key={item.id} className="recent-search-option" onClick={() => { setOpen(false); if (item.mode === 'photo') { choosePhoto(); return; } onReplay(item); }}>
          <span className="recent-search-icon"><Clock3 size={15} /></span><span><b>{item.label}</b><small>{item.mode === 'photo' ? 'По фото · выберите снимок заново' : item.mode === 'link' ? 'По ссылке' : item.mode === 'sku' ? 'По артикулу' : 'По названию'}</small></span><ArrowRight size={14} />
        </button>)}</div> : <p className="search-dropdown-empty">Ваши поисковые запросы будут появляться здесь.</p>}
      </section>
      <section className="search-dropdown-section">
        <div className="search-dropdown-heading"><b>Единый поиск BUYWISE</b><span>4 способа</span></div>
        <div className="search-mode-options">{modeOptions.map((item) => {
          const ModeIcon = item.icon;
          return <button type="button" key={item.id} className={'search-mode-option ' + (mode === item.id ? 'active' : '')} onClick={() => { if (item.id === 'photo') { choosePhoto(); return; } setMode(item.id); setQuery(''); setOpen(false); }}>
            <ModeIcon size={17} /><span><b>{item.title}</b><small>{item.subtitle}</small></span>
          </button>;
        })}</div>
      </section>
      <p className="search-dropdown-footnote">Один поиск: по названию, фотографии, ссылке или артикулу.</p>
    </div>}
    {photoDropOpen && <div className="photo-upload-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closePhotoDrop(); }}>
      <section className="photo-upload-dialog" role="dialog" aria-modal="true" aria-label="Найти товары по фото">
        <div className="photo-upload-heading">
          <div><span className="eyebrow">ПОИСК BUYWISE</span><h2>Найти товары по фото</h2></div>
          <button type="button" className="icon-quiet" onClick={closePhotoDrop} aria-label="Закрыть окно"><X size={20} /></button>
        </div>
        <div
          className={'photo-dropzone' + (isDraggingPhoto ? ' is-dragging' : '')}
          onDragEnter={(event) => { event.preventDefault(); setIsDraggingPhoto(true); }}
          onDragOver={(event) => { event.preventDefault(); setIsDraggingPhoto(true); }}
          onDragLeave={(event) => { if (event.currentTarget === event.target) setIsDraggingPhoto(false); }}
          onDrop={dropPhoto}
        >
          <span className="photo-dropzone-icon"><Camera size={30} /></span>
          <strong>Перетащите или выберите фото</strong>
          <span>Добавьте изображение товара, чтобы найти предложения магазинов.</span>
          <div className="photo-actions">
            <button type="button" className="secondary-button" onClick={() => cameraRef.current?.click()}><Camera size={16} />Сделать фото</button>
            <button type="button" className="primary-button" onClick={() => photoRef.current?.click()}><ImageIcon size={16} />Выбрать фото</button>
          </div>
          <small>Поддерживаются фото в формате PNG, WEBP, JPG, JPEG, BMP, GIF</small>
        </div>
      </section>
    </div>}
  </div>;
}

const DEMO_AD_DESTINATION = 'https://example.com/';

function AdCarousel({ variant = 'top' }: { variant?: 'top' | 'feed-wide' }) {
  const slides = [
    { eyebrow: 'ПАРТНЁР BUYWISE', title: 'Находите выгодные предложения', subtitle: 'Реклама партнёров · демонстрационный баннер', tone: 'violet', mark: '01' },
    { eyebrow: 'СПЕЦИАЛЬНОЕ ПРЕДЛОЖЕНИЕ', title: 'Покупки начинаются с хорошего выбора', subtitle: 'Рекламное место · пример размещения', tone: 'blue', mark: '02' },
    { eyebrow: 'РЕКЛАМА', title: 'Ваш бренд может быть здесь', subtitle: 'Пример рекламного размещения BUYWISE', tone: 'pink', mark: '03' },
  ];
  const [active, setActive] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setActive((current) => (current + 1) % slides.length), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const slide = slides[active]!;
  return <section className={`bw-ad-carousel ${variant === 'top' ? 'bw-ad-top' : 'bw-ad-inline'}`} aria-label="Рекламный баннер">
    <a className={`bw-ad-slide tone-${slide.tone}`} href={DEMO_AD_DESTINATION} target="_blank" rel="noopener noreferrer" aria-label={`Демонстрационная реклама: ${slide.title}. Открыть пример ссылки`}>
      <span className="bw-ad-copy"><small>{slide.eyebrow}</small><strong>{slide.title}</strong><em>{slide.subtitle}</em></span>
      <span className="bw-ad-art" aria-hidden="true"><span>{slide.mark}</span><i /><b>AD</b></span>
      <span className="bw-ad-label">Реклама · демо</span>
    </a>
    <div className="bw-ad-dots" aria-label={`Баннер ${active + 1} из ${slides.length}`}>{slides.map((item, index) => <button key={item.mark} type="button" className={index === active ? 'active' : ''} onClick={() => setActive(index)} aria-label={`Показать баннер ${index + 1}`} aria-pressed={index === active} />)}</div>
  </section>;
}

function AdTile({ kind }: { kind: 'brand' | 'offer' | 'square-a' | 'square-b' }) {
  const content = kind === 'brand'
    ? { eyebrow: 'РЕКЛАМА ПАРТНЁРА', title: 'Расскажите о своём бренде', subtitle: 'Имиджевое размещение', tone: 'tone-sand', stamp: 'BRAND' }
    : kind === 'offer'
      ? { eyebrow: 'СПЕЦПРЕДЛОЖЕНИЕ', title: 'Покажите свой продукт', subtitle: 'Рекламное место BUYWISE', tone: 'tone-rose', stamp: 'SALE' }
      : kind === 'square-a'
        ? { eyebrow: 'РЕКЛАМА', title: 'Ваш товар здесь', subtitle: 'Переход на сайт партнёра', tone: 'tone-lilac', stamp: 'AD' }
        : { eyebrow: 'ПАРТНЁР BUYWISE', title: 'Найдите новых клиентов', subtitle: 'Размещение для бизнеса', tone: 'tone-mint', stamp: 'NEW' };
  return <a className={`bw-ad-tile ${content.tone}`} href={DEMO_AD_DESTINATION} target="_blank" rel="noopener noreferrer" aria-label={`Демонстрационная реклама: ${content.title}. Открыть пример ссылки`}>
    <span className="bw-ad-tile-mark">{content.stamp}</span><small>{content.eyebrow}</small><strong>{content.title}</strong><span>{content.subtitle}</span><i>Реклама · демо</i>
  </a>;
}

function DiscoveryFeed({ history, preferredSources, availableSources, favorites, cart, paused, onDetail, onFavorite, onAddCart, onSimilar, onImageAvailability }: {
  history: SearchHistoryItem[];
  preferredSources: string[];
  availableSources: string[];
  favorites: Offer[];
  cart: CartItem[];
  paused: boolean;
  onDetail: (offer: Offer) => void;
  onFavorite: (offer: Offer) => void;
  onAddCart: (offer: Offer) => void;
  onSimilar: (offer: Offer) => void;
  onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void;
}) {
  const [items, setItems] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(true);
  const [completedQueries, setCompletedQueries] = useState(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const initialLoadObserverRef = useRef<IntersectionObserver | null>(null);
  const queryQueue = useRef<string[]>([]);
  const queuedQueries = useRef<Set<string>>(new Set());
  const seenOffers = useRef<Set<string>>(new Set());
  const loadingRef = useRef(false);
  const lastRequestAt = useRef(0);
  const resetSignature = useRef('');
  const requestGeneration = useRef(0);
  const requestController = useRef<AbortController | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const loadNextRef = useRef<() => Promise<void>>(async () => {});

  async function loadNext() {
    if (loadingRef.current || pausedRef.current) return;
    // The automatic observer may start only one nearby batch.
    // Once any batch starts, further pages are always user-triggered.
    initialLoadObserverRef.current?.disconnect();
    initialLoadObserverRef.current = null;
    const query = queryQueue.current.shift();
    if (!query) { setHasMore(false); return; }
    const generation = requestGeneration.current;
    const controller = new AbortController();
    requestController.current = controller;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const elapsed = Date.now() - lastRequestAt.current;
      const waitMs = Math.max(0, DISCOVERY_REQUEST_INTERVAL_MS - elapsed);
      if (waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
      if (generation !== requestGeneration.current || pausedRef.current) {
        queryQueue.current.unshift(query);
        return;
      }
      if (preferredSources.length > 0 && availableSources.length === 0) {
        queryQueue.current.unshift(query);
        throw new Error('Проверяем доступность выбранных магазинов. Лента продолжит загрузку после ответа API.');
      }
      const sources = preferredSources.length
        ? preferredSources.filter((source) => availableSources.includes(source))
        : undefined;
      if (preferredSources.length > 0 && !sources?.length) {
        queryQueue.current.unshift(query);
        throw new Error('Сохранённые источники сейчас недоступны. Проверьте настройки магазинов.');
      }
      const request = buildSearchApiRequest({ mode: 'text', value: query, sources });
      lastRequestAt.current = Date.now();
      const response = await apiFetch(request.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.payload),
        signal: controller.signal,
      });
      const data = await readApiJson<SearchResult & { error?: string; message?: string }>(
        response, 'Не удалось загрузить следующую порцию товаров.',
      );
      if (generation !== requestGeneration.current) return;
      if (response.status === 429) {
        queryQueue.current.unshift(query);
        throw new Error('API ограничил частоту поиска. Лента подождёт; повторите загрузку немного позже.');
      }
      if (!response.ok) {
        queryQueue.current.unshift(query);
        throw new Error(data.error ?? data.message ?? 'Не удалось получить следующую порцию товаров.');
      }
      if (!Array.isArray(data.offers)) throw new Error('Сервис вернул ответ без списка товаров.');
      const returned = data.offers.filter((offer) => offer && typeof offer.title === 'string' && typeof offer.source === 'string');
      const fresh: Offer[] = [];
      for (const offer of returned) {
        const key = offerKey(offer);
        if (seenOffers.current.has(key)) continue;
        seenOffers.current.add(key);
        fresh.push(offer);
      }
      if (returned.length > 0) {
        setItems((current) => rankDiscoveryOffers([...current, ...fresh], history));
        const related = buildDiscoveryFollowUpQueries(returned).reverse();
        for (const nextQuery of related) {
          const key = nextQuery.toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е');
          if (!queuedQueries.current.has(key) && queuedQueries.current.size < MAX_DISCOVERY_QUERIES) {
            queuedQueries.current.add(key);
            queryQueue.current.unshift(nextQuery);
          }
        }
      }
      setCompletedQueries((count) => count + 1);
      setHasMore(queryQueue.current.length > 0);
      if (fresh.length === 0 && returned.length === 0) {
        setError('Этот запрос не вернул карточек. Лента продолжит поиск по следующим запросам.');
      }
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError') && !controller.signal.aborted
        && generation === requestGeneration.current) {
        // Keep a failed query in the finite queue so the manual button can retry it.
        if (!queryQueue.current.includes(query)) queryQueue.current.unshift(query);
        setHasMore(queryQueue.current.length > 0);
        setError(cause instanceof Error ? cause.message : 'Не удалось загрузить товары.');
      }
    } finally {
      if (generation === requestGeneration.current) {
        requestController.current = null;
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }
  loadNextRef.current = loadNext;

  const historySignature = history.map((entry) => [entry.mode, entry.label, entry.submitted].join(':')).join('|');
  const sourceSignature = preferredSources.join(',') + (preferredSources.length ? '|' + availableSources.join(',') : '');
  const resetKey = historySignature + '::' + sourceSignature;

  useEffect(() => {
    if (resetSignature.current === resetKey) return;
    resetSignature.current = resetKey;
    requestGeneration.current += 1;
    requestController.current?.abort();
    requestController.current = null;
    loadingRef.current = false;
    queryQueue.current = buildDiscoveryQueryPlan(history);
    queuedQueries.current = new Set(queryQueue.current.map((query) => query.toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е')));
    seenOffers.current.clear();
    setItems([]);
    setLoading(false);
    setError('');
    setCompletedQueries(0);
    setHasMore(queryQueue.current.length > 0);
  }, [resetKey]);

  useEffect(() => {
    const target = sentinelRef.current;
    if (!target || typeof IntersectionObserver === 'undefined' || pausedRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      if (initialLoadObserverRef.current === observer) initialLoadObserverRef.current = null;
      void loadNextRef.current();
    }, { rootMargin: '700px 0px' });
    initialLoadObserverRef.current = observer;
    observer.observe(target);
    return () => {
      observer.disconnect();
      if (initialLoadObserverRef.current === observer) initialLoadObserverRef.current = null;
    };
  }, [resetKey]);

  const wasPaused = useRef(paused);
  useEffect(() => {
    if (paused) {
      requestGeneration.current += 1;
      requestController.current?.abort();
      requestController.current = null;
      loadingRef.current = false;
      setLoading(false);
    } else if (wasPaused.current && !paused && items.length === 0 && hasMore) {
      void loadNextRef.current();
    }
    wasPaused.current = paused;
  }, [paused, items.length, hasMore]);

  const recommended = history.some((entry) => entry.mode === 'text' || (entry.mode === 'photo' && !/^поиск по фото$/iu.test(entry.label)));
  return <section className="discovery-feed section-block" aria-busy={loading}>
    <div className="discovery-feed-heading">
      <div>
        <span className="eyebrow">{recommended ? 'НА ОСНОВЕ ВАШИХ ПОИСКОВ' : 'ПОИСК ПО МАГАЗИНАМ'}</span>
        <h2>{recommended ? 'Подобрано для вас' : 'Товары из магазинов'}</h2>
        <p>{recommended
          ? 'Сначала показываем товары по вашим недавним запросам, затем расширяем подборку по брендам и категориям найденных товаров.'
          : 'Карточки поступают из ответов доступных магазинов. Следующую порцию рекомендаций можно загрузить вручную.'}</p>
      </div>
      <span className="discovery-local-note"><ShieldCheck size={14} />История поисков хранится на этом устройстве</span>
    </div>
    {items.length > 0
      ? <div className="offer-grid discovery-offer-grid">{items.map((offer, index) => <Fragment key={offerKey(offer)}>
          <OfferCard offer={offer}
            favorite={favorites.some((item) => offerKey(item) === offerKey(offer))}
            cartItem={cart.find((item) => offerKey(item.offer) === offerKey(offer))}
            onDetail={() => onDetail(offer)} onFavorite={() => onFavorite(offer)}
            onAddCart={() => onAddCart(offer)} onSimilar={() => onSimilar(offer)}
            onImageAvailability={(state) => onImageAvailability(offer, state)} />
          {index % 12 === 1 && <AdCarousel variant="feed-wide" />}
          {index % 12 === 5 && <div className="feed-ad-pair"><AdTile kind="brand" /><AdTile kind="offer" /></div>}
          {index % 12 === 9 && <div className="feed-ad-pair feed-ad-pair-square"><AdTile kind="square-a" /><AdTile kind="square-b" /></div>}
        </Fragment>)}</div>
      : !loading && <EmptyState icon={<PackageSearch size={24} />} title="Подбираем товары" description="Сначала запрашиваем реальные предложения у доступных магазинов. Демонстрационные товары в обычной версии не добавляются." />
    }
    {error && <div className="notice notice-info discovery-feed-notice" role="status"><CircleAlert size={16} /><p>{error}</p></div>}
    <div className="discovery-feed-more" ref={sentinelRef}>
      {loading
        ? <span className="discovery-feed-loading"><CatLoader size={48} />Загружаем товары из магазинов…</span>
        : hasMore
          ? <button type="button" className="secondary-button" onClick={() => void loadNextRef.current()}>Загрузить ещё <ArrowDownUp size={15} /></button>
          : <p>{items.length ? 'Показаны все новые предложения, которые удалось получить по текущей подборке. Выполните новый поиск, чтобы расширить рекомендации.' : 'Пока нет новых предложений от доступных магазинов.'}</p>}
      {completedQueries > 0 && <small>Проверено поисковых запросов: {completedQueries} · уникальных карточек: {items.length}</small>}
    </div>
  </section>;
}


const SOURCE_STATUS_LABELS: Record<string, string> = {
  ok: 'Ответил', success: 'Ответил', no_offers: 'Ответил, товаров нет',
  blocked: 'Заблокирован', rate_limited: 'Лимит запросов', timeout: 'Тайм-аут',
  parser_drift: 'Изменился формат', unavailable: 'Недоступен', unhealthy: 'Некорректный ответ',
  challenge_required: 'Нужна проверка', error: 'Ошибка', skipped: 'Пропущен',
};

const RESULTS_AD_POSITIONS = new Set<number>([5, 13, 17, 21, 29]);

function ResultsView({ result, similarContext, offers, exact, similar, alternatives, others, hasBackendClassification, respondedStores, displayedPrice, filters, onFilters, onFavorite, favorites, onAddCart, cart, onDetail, onSimilar, onRestoreOrigin, onImageAvailability, onRecommendations, onOpenBrowserVerification, onContinueSearch }: {
  result: SearchResult; similarContext: { offer: Offer; previousResult: SearchResult | null; query: string } | null; offers: Offer[]; exact: Offer[]; similar: Offer[]; alternatives: Offer[]; others: Offer[];
  hasBackendClassification: boolean; respondedStores: number; displayedPrice: number | null;
  filters: ResultFilters; onFilters: () => void; onFavorite: (offer: Offer) => void; favorites: Offer[];
  onAddCart: (offer: Offer) => void; cart: CartItem[]; onDetail: (offer: Offer) => void; onSimilar: (offer: Offer) => void;
  onRestoreOrigin: (offer: Offer, result: SearchResult | null) => void;
  onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void;
  onRecommendations: () => void;
  onOpenBrowserVerification: (jobId: string) => void;
  onContinueSearch: (jobId: string) => void;
}) {
  const totalStores = result.sourceOutcomes.length;
  const sourcesHadOffers = result.sourceOutcomes.some((outcome) => typeof outcome.offersReturned === 'number' && outcome.offersReturned > 0);
  const groupMode = result.offers.some((offer) => offer.matchKind !== null && offer.matchKind !== undefined);
  const coverageView = searchCoverageView(result);
  const hasCoverageCounts = typeof result.upstreamTotalOffers === 'number' || typeof result.receivedOffers === 'number';
  const noCardsReceived = coverageView.emptyState === 'no_offers_received'
    || (coverageView.emptyState === null && result.receivedOffers === undefined && !sourcesHadOffers && result.offers.length === 0);
  const noRelevantOffers = coverageView.emptyState === 'no_relevant_offers'
    || (!noCardsReceived && result.receivedOffers === undefined && sourcesHadOffers && result.offers.length === 0);
  const groupsToRender = (groupMode
    ? [
        { title: 'Точные совпадения', note: 'Классифицированы сервисом как точные', offers: exact },
        { title: 'Похожие товары', note: 'Группа присутствует в ответе сервиса', offers: similar },
        { title: 'Альтернативы', note: 'Группа присутствует в ответе сервиса', offers: alternatives },
        { title: 'Другие предложения', note: 'Тип совпадения не уточнён источником', offers: others },
      ]
    : [
        { title: 'Подтверждённо сопоставимые', note: 'Отмечены источником как comparable', offers: exact },
        { title: 'Другие предложения', note: 'Сервис не присвоил категорию совпадения', offers: others },
      ]).filter((group) => group.offers.length > 0);
  let renderedOfferCount = 0;
  return <section className="results-section" id="results" aria-live="polite">
    <div className="results-heading-row">
      <div><div className="results-heading-actions"><button type="button" className="back-link" onClick={onRecommendations}><Home size={15} />К рекомендациям</button>{similarContext && <button type="button" className="back-link similar-origin-link" onClick={() => onRestoreOrigin(similarContext.offer, similarContext.previousResult)}><ArrowLeft size={15} />К исходному товару</button>}<button type="button" className="back-link" onClick={() => document.getElementById('product-search')?.focus()}><ArrowLeft size={15} />Изменить запрос</button></div><div className="eyebrow">РЕЗУЛЬТАТЫ ПОИСКА</div><h2>{similarContext ? `Похожие товары на ${similarContext.offer.title}` : result.query || result.recognizedProduct?.title || 'Результаты'}</h2>
        <p>{result.complete ? 'Источники завершили ответ' : 'Выдача может быть неполной'} · проверено {dateText(result.checkedAt)}</p>
      </div>
      <div className="result-price-card"><span>{result.cheapestComparable ? 'Лучшая сопоставимая цена' : 'Сопоставимая цена не подтверждена'}</span><strong>{rub(displayedPrice)}</strong>{result.cheapestComparable ? <small>Сопоставимость по правилам источника не подтверждает точную модель или комплектность</small> : <small>Сопоставимость не подтверждена</small>}</div>
    </div>
    {result.mode === 'photo' && result.recognizedProduct && <div className="recognized-note"><Camera size={16} /><span>Распознано сервисом: <b>{result.recognizedProduct.title}</b>{result.recognizedProduct.confidence ? ` · уверенность ${result.recognizedProduct.confidence}` : ''}</span></div>}
    {result.sourceCard && <div className="source-card-note"><Link2 size={16} /><span>Карточка источника: {result.sourceCard.title} · {result.sourceCard.priceRub != null ? rub(result.sourceCard.priceRub) : result.sourceCard.priceNative != null && result.sourceCard.currency ? `${nativeAmount(result.sourceCard.priceNative)} ${result.sourceCard.currency.toUpperCase()} (не сравнивается с ₽)` : 'цена не подтверждена'}{typeof result.savingsRub === 'number' ? ` · разница ${rub(result.savingsRub)}` : ''}</span></div>}
    {similarContext && <div className="notice notice-info similar-query-note" role="note"><Search size={16} /><p>Результаты поиска по названию товара. Точное совпадение модели не подтверждено.</p></div>}
    {result.sourceOutcomes.some((outcome) => outcome.requiresUserAction === true) && <div className="notice notice-info browser-handoff-notice" role="status">
      <ShieldCheck size={18} />
      <div>
        <strong>Магазину нужно подтвердить, что вы человек</strong>
        <p>BUYWISE не обходит CAPTCHA. Откройте ту же вкладку Chrome, выполните проверку на сайте магазина вручную, вернитесь сюда и продолжите этот поиск. Повторный запуск не расходует новый гостевой поиск.</p>
        {result.jobId && result.sourceOutcomes.some((outcome) => outcome.requiresUserAction === true && outcome.handoffId && outcome.handoffExpiresAt) ? <div className="browser-handoff-actions">
          <button type="button" className="secondary-button" onClick={() => onOpenBrowserVerification(result.jobId!)}><Monitor size={15} />Открыть окно проверки</button>
          <button type="button" className="primary-button" onClick={() => onContinueSearch(result.jobId!)}>Я прошёл проверку — продолжить <ArrowRight size={15} /></button>
        </div> : <small>Для этого ответа нет активного сохранённого окна. Запустите поиск ещё раз, чтобы получить новую сессию проверки.</small>}
      </div>
    </div>}
    <div className="result-status glass-panel">
      <div className="result-stat"><span className="result-stat-icon"><PackageSearch size={18} /></span><span><small>Предложения</small><b>{result.totalOffers || result.offers.length}</b></span></div>
      <span className="stat-divider" />
      <div className="result-stat"><span className="result-stat-icon"><Store size={18} /></span><span><small>Ответили магазины</small><b>{respondedStores}{totalStores > 0 ? ` / ${totalStores}` : ''}</b></span></div>
      <div className={`completeness ${coverageView.status === 'complete' ? 'complete' : 'partial'}`} data-coverage={coverageView.status}><i />{coverageView.label}</div>
      <button className="filter-open" onClick={onFilters}><SlidersHorizontal size={16} />Фильтры{(filters.inStockOnly || filters.minPrice || filters.maxPrice || filters.stores.length) ? <span>Активны</span> : null}</button>
    </div>
    {totalStores > 0 && <details className="source-outcomes">
      <summary>Статусы источников: {respondedStores} из {totalStores} ответили</summary>
      <ul>{result.sourceOutcomes.map((outcome, index) => {
        const status = outcome.status.toLowerCase();
        const details = [
          typeof outcome.offersReturned === 'number' ? `${outcome.offersReturned} предложений` : null,
          outcome.errorCode ?? null,
          typeof outcome.elapsedMs === 'number' ? `${Math.round(outcome.elapsedMs)} мс` : null,
          typeof outcome.retryAfterS === 'number' ? `повторить через ${Math.ceil(outcome.retryAfterS)} с` : null,
          outcome.requiresUserAction ? 'нужно действие пользователя' : null,
          !outcome.requiresUserAction && outcome.retryable === true && outcome.retryableNow === false ? 'повтор сейчас бесполезен' : null,
          typeof outcome.challengeType === 'string' ? `проверка: ${outcome.challengeType}` : null,
          outcome.errorMessage ?? null,
        ].filter(Boolean).join(' · ');
        return <li key={`${outcome.source}-${index}`}><b>{outcome.source}</b><span>{details ? ` · ${details}` : ''}</span><em>{SOURCE_STATUS_LABELS[status] ?? status}</em></li>;
      })}</ul>
    </details>}
    {hasCoverageCounts && <p className="coverage-counts" aria-label="Счётчики полноты ответа">Всего у upstream: {result.upstreamTotalOffers ?? 0} · получено: {result.receivedOffers ?? 0} · опущено: {result.upstreamOmittedOffers ?? 0} · нормализовано: {result.normalizedOffers ?? 0} · прошло фильтры: {result.acceptedOffers ?? 0} · отклонено: {result.rejectedOffers ?? 0} · возвращено: {result.returnedOffers ?? result.totalOffers}{result.truncationRetries ? ` · повторов после усечения: ${result.truncationRetries}` : ''}</p>}
    {totalStores > 0 && respondedStores === 0 && <div className="notice notice-warning" role="status"><CircleAlert size={17} /><p>Ни один источник не подтвердил успешный ответ. Пустая выдача не означает, что товара нет в магазинах.</p></div>}
    {result.warnings.length > 0 && <div className="notice notice-warning" role="status"><CircleAlert size={17} /><div>{result.warnings.map((warning, index) => <p key={`${index}-${warning}`}>{warning}</p>)}</div></div>}
    {result.offers.length > 0 && !result.cheapestComparable && <div className="notice notice-info"><ShieldCheck size={17} /><p>Сервис не подтвердил точное совпадение. Сравните комплектацию и состояние у продавца перед покупкой.</p></div>}
    {offers.length === 0 ? <EmptyState icon={<PackageSearch size={24} />} title={result.offers.length ? 'По этим условиям ничего не найдено' : noRelevantOffers ? 'Карточки получены, но подходящих предложений нет' : noCardsReceived ? 'Источники не вернули предложений' : sourcesHadOffers ? 'Подходящих предложений не найдено' : 'Источники не вернули предложений'} description={result.offers.length ? 'Измените фильтры, чтобы снова увидеть доступные результаты.' : noRelevantOffers || sourcesHadOffers ? 'Источники вернули карточки, но ни одна не прошла фильтры доступности и релевантности.' : 'Пустой результат: BUYWISE не добавляет демонстрационные товары.'} /> : <div className="result-groups">
      {groupsToRender.map((group) => {
        const startIndex = renderedOfferCount;
        renderedOfferCount += group.offers.length;
        return <OfferGroup key={group.title} title={group.title} note={group.note} offers={group.offers} startIndex={startIndex} favorites={favorites} cart={cart} onDetail={onDetail} onFavorite={onFavorite} onAddCart={onAddCart} onSimilar={onSimilar} onImageAvailability={(offer, state) => onImageAvailability(offer, state)} />;
      })}
      {!hasBackendClassification && <p className="classification-note"><CircleAlert size={15} />Категории «похожие» и «альтернативы» не создаются на клиенте — текущий ответ не содержит таких меток.</p>}
    </div>}
    <p className="results-footnote">Цены, наличие и условия доставки могут измениться или быть неполными. Сверяйте итог и комплектацию на странице продавца.</p>
  </section>;
}

function OfferGroup({ title, note, offers, startIndex = 0, favorites, cart, onDetail, onFavorite, onAddCart, onSimilar, onImageAvailability }: {
  title: string; note: string; offers: Offer[]; startIndex?: number; favorites: Offer[]; cart: CartItem[];
  onDetail: (offer: Offer) => void; onFavorite: (offer: Offer) => void; onAddCart: (offer: Offer) => void; onSimilar: (offer: Offer) => void;
  onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void;
}) {
  return <section className="offer-group"><div className="group-heading"><div><h3>{title}</h3><p>{note}</p></div><span className="group-count">{offers.length}</span></div><div className="offer-grid">{offers.map((offer, index) => {
    const absolutePosition = startIndex + index + 1;
    return <Fragment key={offer.id || offerKey(offer)}>
      <OfferCard offer={offer} favorite={favorites.some((item) => offerKey(item) === offerKey(offer))} cartItem={cart.find((item) => offerKey(item.offer) === offerKey(offer))} onDetail={() => onDetail(offer)} onFavorite={() => onFavorite(offer)} onAddCart={() => onAddCart(offer)} onSimilar={() => onSimilar(offer)} onImageAvailability={(state) => onImageAvailability(offer, state)} />
      {RESULTS_AD_POSITIONS.has(absolutePosition) && <div className={`results-ad-slot results-ad-slot-${absolutePosition}`}><AdCarousel variant="feed-wide" /></div>}
    </Fragment>;
  })}</div></section>;
}

function OfferCard({ offer, favorite, cartItem, onDetail, onFavorite, onAddCart, onSimilar, onImageAvailability }: {
  offer: Offer; favorite: boolean; cartItem?: CartItem; onDetail: () => void; onFavorite: () => void; onAddCart: () => void; onSimilar: () => void;
  onImageAvailability: (state: ProductImageAvailability) => void;
}) {
  const storeUrl = safeUrl(offer.url);
  return <article className="offer-card">
    <div className="offer-visual">
      <ProductImage offer={offer} className="offer-media" interactive onClick={onDetail} onAvailabilityChange={onImageAvailability} />
      <button className={'favorite-toggle ' + (favorite ? 'is-favorite' : '')} onClick={onFavorite} aria-pressed={favorite} aria-label={favorite ? 'Удалить из избранного' : 'В избранное'}><Heart size={19} fill="#FFFFFF" /></button>
      <button className="card-cart-fab" onClick={onAddCart} aria-label={cartItem ? 'В корзине · ' + cartItem.quantity : 'Добавить в корзину'} title="В корзину"><ShoppingCart size={20} strokeWidth={2.6} />{cartItem && <i>{cartItem.quantity}</i>}</button>
    </div>
    <div className="offer-card-content">
      <button className="similar-search-button" onClick={onSimilar}><Search size={13} />Похожие товары</button>
      <div className="offer-price-row"><strong>{rub(offer.priceRub)}</strong></div>
      <div className="offer-source"><Store size={13} /><span>{offer.source}</span>{offer.matchKind === 'exact' || offer.comparable ? <span className="verified-mark" title="Сопоставимость подтверждена API"><BadgeCheck size={14} /></span> : null}</div>
      <button className="offer-title" title={offer.title} onClick={onDetail}>{offer.title}</button>
      {offer.rating != null ? <div className="card-rating"><Star size={15} fill="currentColor" /><b>{offer.rating.toFixed(1).replace('.', ',')}</b>{offer.ratingCount != null && <span>{offer.ratingCount.toLocaleString('ru-RU')} оценок</span>}</div> : null}
      {(offer.inStock !== true || offer.priceRub === null) && <div className="offer-meta">
        {offer.inStock === false
          ? <span className="stock unavailable">Нет в наличии</span>
          : offer.inStock === null ? <span className="stock unknown">Наличие уточняется</span> : null}
        {offer.priceRub === null && <span className="price-unavailable">Цена не подтверждена</span>}
      </div>}
      <div className="offer-actions">{storeUrl ? <a className="store-link" href={storeUrl} target="_blank" rel="noopener noreferrer">Открыть в магазине <ExternalLink size={13} /></a> : <span className="store-link unavailable-link">Ссылка продавца не предоставлена</span>}</div>
    </div>
  </article>;
}

function FilterDialog({ draft, setDraft, stores, onClose, onApply, onReset }: {
  draft: ResultFilters; setDraft: (value: ResultFilters) => void; stores: string[]; onClose: () => void; onApply: () => void; onReset: () => void;
}) {
  return <DialogShell title="Фильтры результатов" subtitle="Применяются только к данным текущей выдачи." onClose={onClose}>
    <div className="filter-content">
      <div className="filter-block"><h3>Наличие</h3><label className="check-row"><input type="checkbox" checked={draft.inStockOnly} onChange={(event) => setDraft({ ...draft, inStockOnly: event.target.checked })} /><span>Только с подтверждённым наличием</span></label></div>
      <div className="filter-block"><h3>Цена, ₽</h3><div className="price-range-fields"><label>От<input inputMode="numeric" type="number" min="0" value={draft.minPrice} onChange={(event) => setDraft({ ...draft, minPrice: event.target.value })} placeholder="Без минимума" /></label><label>До<input inputMode="numeric" type="number" min="0" value={draft.maxPrice} onChange={(event) => setDraft({ ...draft, maxPrice: event.target.value })} placeholder="Без максимума" /></label></div></div>
      <div className="filter-block"><h3>Сортировка</h3><div className="sort-options">{[['relevance', 'Как в ответе сервиса'], ['price-asc', 'Сначала дешевле'], ['price-desc', 'Сначала дороже']].map(([value, label]) => <label className="radio-row" key={value}><input type="radio" name="result-sort" checked={draft.sort === value} onChange={() => setDraft({ ...draft, sort: value as ResultFilters['sort'] })} />{label}</label>)}</div></div>
      <p className="settings-note">По умолчанию показываются релевантные карточки, даже если магазин не сообщил наличие или цену. Включите фильтр выше, чтобы оставить только товары с подтверждённым наличием. Явно отсутствующие товары не показываются.</p>
      {stores.length > 0 && <div className="filter-block"><h3>Магазины из этого ответа</h3><div className="store-checks">{stores.map((store) => <label className="check-row" key={store}><input type="checkbox" checked={draft.stores.includes(store)} onChange={() => setDraft({ ...draft, stores: draft.stores.includes(store) ? draft.stores.filter((item) => item !== store) : [...draft.stores, store] })} /><span>{store}</span></label>)}</div></div>}
      <div className="dialog-actions"><button className="text-action" onClick={onReset}>Сбросить</button><button className="primary-button" onClick={onApply}>Показать результаты</button></div>
    </div>
  </DialogShell>;
}

function OfferDialog({ offer, onClose, isFavorite, onFavorite, onAddCart, onSimilar }: { offer: Offer; onClose: () => void; isFavorite: boolean; onFavorite: () => void; onAddCart: () => void; onSimilar: () => void }) {
  const safe = safeUrl(offer.url);
  return <DialogShell title="Предложение" subtitle={offer.source} onClose={onClose} wide>
    <div className="product-detail"><ProductImage offer={offer} className="detail-image" gallery /><div className="detail-info"><span className="detail-source"><Store size={14} />{offer.source}</span><h3>{offer.title}</h3><strong className="detail-price">{rub(offer.priceRub)}</strong>{offer.matchKind === 'exact' ? <span className="detail-match"><BadgeCheck size={15} />Артикул совпал с идентификатором предложения</span> : offer.comparable ? <span className="detail-match muted">Сопоставимо для ценового ранжирования; точная модель не подтверждена</span> : <span className="detail-match muted">Совпадение не подтверждено</span>}
      <dl className="detail-list">{offer.seller && <><dt>Продавец</dt><dd>{offer.seller}</dd></>}<dt>Наличие</dt><dd>{offer.inStock === true ? 'Подтверждено' : offer.inStock === false ? 'Нет в наличии' : 'Не подтверждено'}</dd>{offer.priceRub === null && <><dt>Цена</dt><dd>Не подтверждена</dd></>}{offer.article && <><dt>Артикул</dt><dd>{offer.article}</dd></>}{offer.rating != null && <><dt>Рейтинг</dt><dd>{offer.rating.toFixed(1)}{offer.ratingCount != null ? ` · ${offer.ratingCount} отзывов` : ''}</dd></>}{offer.deliveryText && <><dt>Доставка</dt><dd>{offer.deliveryText}</dd></>}</dl>
      {offer.matchReason && <p className="detail-reason">{offer.matchReason}</p>}
      <div className="detail-actions"><button className="secondary-button" onClick={onFavorite}><Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} />{isFavorite ? 'В избранном' : 'В избранное'}</button><button className="primary-button" onClick={onAddCart}><Plus size={16} />В корзину</button><button className="secondary-button" onClick={onSimilar}><Search size={16} />Похожие товары</button>{safe ? <a className="text-action store-link" href={safe} target="_blank" rel="noopener noreferrer">Страница продавца <ExternalLink size={14} /></a> : <span className="no-link">Ссылка продавца не предоставлена</span>}</div>
    </div></div>
  </DialogShell>;
}

function FavoritesView({ items, filter, setFilter, sort, setSort, onDetail, onRemove, onAddCart, onSimilar, onImageAvailability, imageAvailability, cart, onSearch }: {
  items: Offer[]; filter: 'all' | 'available' | 'priced'; setFilter: (value: 'all' | 'available' | 'priced') => void; sort: 'recent' | 'price'; setSort: (value: 'recent' | 'price') => void;
  onDetail: (offer: Offer) => void; onRemove: (offer: Offer) => void; onAddCart: (offer: Offer) => void; onSimilar: (offer: Offer) => void;
  onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void; imageAvailability: ProductImageAvailabilityMap; cart: CartItem[]; onSearch: () => void;
}) {
  const visible = useMemo(() => {
    const filtered = items.filter((offer) => filter === 'all' || (filter === 'available' ? offer.inStock === true : offer.priceRub !== null));
    if (sort === 'price') return filtered.map((offer, index) => ({ offer, index })).sort((a, b) => {
      if (a.offer.priceRub === null) return b.offer.priceRub === null ? a.index - b.index : 1;
      if (b.offer.priceRub === null) return -1;
      return a.offer.priceRub - b.offer.priceRub || a.index - b.index;
    }).map(({ offer }) => offer);
    return sortOffersByPhotoAvailability(filtered, imageAvailability);
  }, [items, filter, sort, imageAvailability]);
  return <section className="section-page"><PageHeading eyebrow="СОХРАНЁННЫЕ ПРЕДЛОЖЕНИЯ" title="Избранное" description={`${items.length} предложений сохранено только в этом браузере.`} />
    {items.length > 0 ? <><div className="view-toolbar"><div className="segmented-control" aria-label="Фильтровать избранное">{[['all', 'Все'], ['available', 'В наличии'], ['priced', 'С ценой']].map(([value, label]) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value as typeof filter)}>{label}</button>)}</div><label className="sort-select">Сортировка<select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="recent">Недавно сохранённые</option><option value="price">По цене, если известна</option></select></label></div>
      {visible.length ? <div className="offer-grid favorites-grid">{visible.map((offer) => <OfferCard key={offerKey(offer)} offer={offer} favorite cartItem={cart.find((item) => offerKey(item.offer) === offerKey(offer))} onDetail={() => onDetail(offer)} onFavorite={() => onRemove(offer)} onAddCart={() => onAddCart(offer)} onSimilar={() => onSimilar(offer)} onImageAvailability={(state) => onImageAvailability(offer, state)} />)}</div> : <EmptyState icon={<Heart size={24} />} title="Нет предложений по этому фильтру" description="Снимите фильтр или сохраните предложение с подходящими данными." />}</> : <EmptyState icon={<Heart size={24} />} title="Пока ничего не сохранено" description="Добавляйте реальные предложения из результатов. Избранное хранится локально в этом браузере." action={<button className="primary-button" onClick={onSearch}>Перейти к поиску <ArrowRight size={16} /></button>} />}
  </section>;
}

function CartView({ items, total, subtotal, hasUnknown, notifications, priceChecking, checkProgress, checkMessage, notificationPermission, onCheckPrices, onEnableNotifications, onOpenNotification, basket, basketLoading, basketError, basketMode, setBasketMode, recommendedTotal, onCompare, onAddCart, onFavorite, favorites, onSimilar, onImageAvailability, onRemove, onClear, onDetail, onSearch }: {
  items: CartItem[]; total: number; subtotal: number; hasUnknown: boolean; notifications: PriceDropNotification[]; priceChecking: boolean;
  checkProgress: { completed: number; total: number } | null; checkMessage: string; notificationPermission: 'default' | 'granted' | 'denied' | 'unsupported';
  onCheckPrices: () => void; onEnableNotifications: () => void; onOpenNotification: (notification: PriceDropNotification) => void;
  basket: BasketResult | null; basketLoading: boolean; basketError: string;
  basketMode: 'save' | 'balanced' | 'easy'; setBasketMode: (value: 'save' | 'balanced' | 'easy') => void; recommendedTotal: number | null;
  onCompare: (items: CartItem[]) => void; onAddCart: (offer: Offer) => void; onFavorite: (offer: Offer) => void; favorites: Offer[];
  onSimilar: (offer: Offer) => void; onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void;
  onRemove: (key: string) => void; onClear: () => void; onDetail: (offer: Offer) => void; onSearch: () => void;
}) {
  const byStore = useMemo(() => items.reduce<Record<string, CartItem[]>>((groups, item) => { (groups[item.offer.source || 'Источник не указан'] ??= []).push(item); return groups; }, {}), [items]);
  const basketView = basket ? presentBasketResult(basket) : null;
  const itemKeys = useMemo(() => items.map((item) => offerKey(item.offer)), [items]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() => itemKeys);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [comparisonOffer, setComparisonOffer] = useState<Offer | null>(null);
  const comparisonOfferRef = useRef<Offer | null>(null);
  comparisonOfferRef.current = comparisonOffer;
  const [compareItems, setCompareItems] = useState<CartItem[]>([]);
  const [activeSource, setActiveSource] = useState<string | null>(null);
  const [sourceOffersData, setSourceOffersData] = useState<BasketSourceOffersResponse | null>(null);
  const [sourceOffersLoading, setSourceOffersLoading] = useState(false);
  const [sourceOffersError, setSourceOffersError] = useState('');
  const sourceOffersRequest = useRef<AbortController | null>(null);
  const sourceOffersRequestId = useRef(0);

  useEffect(() => {
    setSelectedKeys((current) => {
      const valid = new Set(itemKeys);
      const currentSet = new Set(current);
      return [
        ...current.filter((key) => valid.has(key)),
        ...itemKeys.filter((key) => !currentSet.has(key)),
      ];
    });
    const valid = new Set(itemKeys);
    if (compareItems.some((item) => !valid.has(offerKey(item.offer)))) {
      closeComparison();
    }
  }, [itemKeys, compareItems]);

  useEffect(() => {
    if (!comparisonOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { if (comparisonOfferRef.current) setComparisonOffer(null); else closeComparison(); } };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [comparisonOpen]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const selectedItems = useMemo(() => items.filter((item) => selectedSet.has(offerKey(item.offer))), [items, selectedSet]);
  const allSelected = items.length > 0 && selectedItems.length === items.length;
  const selectedSubtotal = selectedItems.reduce((sum, item) => sum + (cartSavedPrice(item) ?? 0), 0);
  const selectedHasUnknownPrice = selectedItems.some((item) => cartSavedPrice(item) === null);

  function toggleItem(key: string) {
    setSelectedKeys((current) => current.includes(key) ? current.filter((value) => value !== key) : [...current, key]);
  }

  function toggleAll() {
    setSelectedKeys(allSelected ? [] : itemKeys);
  }

  function startComparison() {
    if (selectedItems.length < 2) return;
    const snapshot = [...selectedItems];
    closeSourceOffers();
    setComparisonOffer(null);
    setCompareItems(snapshot);
    setComparisonOpen(true);
    onCompare(snapshot);
  }

  function retryComparison() {
    if (compareItems.length >= 2) onCompare(compareItems);
  }

  async function openSourceOffers(source: string) {
    const issue = getBasketCompareIssue(compareItems.map((item) => ({ title: item.offer.title, quantity: item.quantity })));
    setActiveSource(source);
    setSourceOffersData(null);
    setSourceOffersError('');
    if (issue) { setSourceOffersError(issue); return; }
    sourceOffersRequest.current?.abort();
    const controller = new AbortController();
    sourceOffersRequest.current = controller;
    const requestId = ++sourceOffersRequestId.current;
    setSourceOffersLoading(true);
    try {
      const response = await apiFetch('/api/basket/source-offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, items: compareItems.map((item) => item.offer.title) }),
        signal: controller.signal,
      });
      const data = await readApiJson<BasketSourceOffersResponse & { error?: string }>(
        response, 'Не удалось получить предложения выбранной площадки.',
      );
      if (!response.ok) throw new Error(data.error ?? 'Не удалось получить предложения выбранной площадки.');
      if (data.source !== source || !Array.isArray(data.items)
        || data.items.some((item) => !item || typeof item.query !== 'string' || !Array.isArray(item.offers))) {
        throw new Error('Сервис вернул некорректный ответ по предложениям площадки.');
      }
      if (data.items.some((item) => item.offers.some((offer) => offer.source !== source))) {
        throw new Error('Сервис вернул предложения другой площадки. Они не будут показаны.');
      }
      if (requestId === sourceOffersRequestId.current) setSourceOffersData(data);
    } catch (cause) {
      if (!controller.signal.aborted && requestId === sourceOffersRequestId.current) {
        setSourceOffersError(cause instanceof Error ? cause.message : 'Не удалось получить предложения выбранной площадки.');
      }
    } finally {
      if (requestId === sourceOffersRequestId.current) {
        sourceOffersRequest.current = null;
        setSourceOffersLoading(false);
      }
    }
  }

  function closeSourceOffers() {
    sourceOffersRequestId.current += 1;
    sourceOffersRequest.current?.abort();
    sourceOffersRequest.current = null;
    setSourceOffersLoading(false);
    setActiveSource(null);
    setSourceOffersData(null);
    setSourceOffersError('');
  }

  function closeComparison() {
    closeSourceOffers();
    setComparisonOffer(null);
    setComparisonOpen(false);
  }

  return <section className="section-page">
    <PageHeading eyebrow="ВАШ ЛОКАЛЬНЫЙ СПИСОК" title="Корзина" description={`${total} ${total === 1 ? 'позиция' : 'позиций'} · гостевой режим, хранение в этом браузере`} />
    {items.length === 0
      ? <EmptyState icon={<ShoppingBag size={24} />} title="Корзина пока пуста" description="Добавляйте товары только из ответов источников. Здесь не будет искусственных товаров или цен." action={<button className="primary-button" onClick={onSearch}>Найти товар <ArrowRight size={16} /></button>} />
      : <>
        <div className="cart-selection-bar glass-panel">
          <label className="cart-select-all">
            <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Выбрать все товары" />
            <span className="cart-check-visual"><Check size={14} /></span>
            <b>Все товары</b>
          </label>
          <div className="cart-selection-summary">
            <strong>Выбрано {selectedItems.length} из {total}</strong>
            <small>{rub(selectedSubtotal)} по сохранённым ценам{selectedHasUnknownPrice ? ' · есть товары без цены' : ''}{selectedItems.length < 2 ? ' · отметьте минимум 2 товара' : ''}</small>
          </div>
          <button type="button" className="primary-button compare-button cart-top-compare" onClick={startComparison} disabled={selectedItems.length < 2 || basketLoading}>
            {basketLoading ? <><LoaderCircle className="spin" size={16} />Сравниваем…</> : <>Сравнить выбранные <ArrowRight size={16} /></>}
          </button>
        </div>

        <div className="cart-layout">
          <div className="cart-lines">
            {Object.entries(byStore).map(([source, group]) => <section className="cart-store-group" key={source}>
              <div className="cart-store-heading"><span><Store size={16} />{source}</span><small>{group.length} {group.length === 1 ? 'товар' : 'товара'}</small></div>
              <div className="cart-items-grid">{group.map((item) => {
                const key = offerKey(item.offer);
                const isSelected = selectedSet.has(key);
                return <article className={`cart-line ${isSelected ? 'is-selected' : ''}`} key={key}>
                  <div className="cart-product-cell">
                    <div className="cart-thumb-wrap">
                      <ProductImage offer={item.offer} className="cart-thumbnail" interactive onClick={() => onDetail(item.offer)} />
                      <label className="cart-item-select" title={isSelected ? 'Убрать из сравнения' : 'Добавить к сравнению'}>
                        <input type="checkbox" checked={isSelected} onChange={() => toggleItem(key)} aria-label={`Выбрать ${item.offer.title}`} />
                        <span className="cart-check-visual"><Check size={14} /></span>
                      </label>
                    </div>
                    <div className="cart-product-copy">
                      <strong className="cart-line-price">{cartSavedPrice(item) === null ? 'Цена не указана' : rub(cartSavedPrice(item))}</strong>
                      <button className="cart-line-title" onClick={() => onDetail(item.offer)}>{item.offer.title}</button>
                      <span className="cart-line-source">{item.offer.source}</span>
                      {item.offer.seller && <small className="cart-line-seller">Продавец: {item.offer.seller}</small>}
                    </div>
                  </div>
                  <div className="cart-buy-action">
                    {safeUrl(item.offer.url) ? <a className="cart-buy-link" href={safeUrl(item.offer.url)!} target="_blank" rel="noopener noreferrer">Открыть в магазине <ExternalLink size={14} /></a> : <span className="cart-buy-link unavailable">Ссылка недоступна</span>}
                  </div>
                  <button className="icon-quiet remove-line" onClick={() => onRemove(key)} aria-label={`Удалить ${item.offer.title}`}><Trash2 size={17} /></button>
                </article>;
              })}</div>
            </section>)}
            <button className="text-action clear-all" onClick={onClear}>Очистить корзину</button>
          </div>

          <aside className="cart-summary surface-panel">
            <span className="eyebrow">ИТОГ ПО СОХРАНЁННЫМ ДАННЫМ</span>
            <h2>Известные цены</h2>
            <strong className="summary-total">{rub(subtotal)}</strong>
            <p>{hasUnknown ? 'Часть позиций без подтверждённой цены не включена в сумму.' : 'Сумма рассчитана по сохранённым ценам на момент последней проверки.'}</p>
            <div className="delivery-disclaimer"><CircleAlert size={16} /><span>Доставка, минимальный заказ и дополнительные сборы могут уточняться на стороне продавца. Они не включены.</span></div>
            <button className="secondary-button price-check-button" onClick={onCheckPrices} disabled={priceChecking}>
              {priceChecking ? <><LoaderCircle className="spin" size={16} />Проверяем цены{checkProgress ? ` · ${checkProgress.completed}/${checkProgress.total}` : '…'}</> : <>Проверить цены <RotateCcw size={15} /></>}
            </button>
            {checkMessage && <small className="price-check-message" role="status">{checkMessage}</small>}
          </aside>
        </div>
      </>}

    <PriceNotificationsPanel notifications={notifications} permission={notificationPermission} onEnable={onEnableNotifications} onOpen={onOpenNotification} />

    {items.length > 0 && <div className="cart-compare-dock glass-panel">
      <div className="cart-compare-dock-copy">
        <b>{selectedItems.length > 0 ? `Выбрано товаров: ${selectedItems.length}` : 'Выберите товары для сравнения'}</b>
        <small>{rub(selectedSubtotal)} по сохранённым ценам</small>
      </div>
      <button type="button" className="primary-button" onClick={startComparison} disabled={selectedItems.length < 2 || basketLoading}>
        {basketLoading ? <><LoaderCircle className="spin" size={17} />Сравниваем…</> : <>Сравнить на BUYWISE <ArrowRight size={17} /></>}
      </button>
    </div>}

    {comparisonOpen && <div className="basket-compare-screen" role="dialog" aria-modal="true" aria-labelledby="basket-compare-title">
      <div className="basket-compare-page">
        <header className="basket-compare-header">
          <button type="button" className="basket-compare-back glass-panel" onClick={closeComparison}><ArrowLeft size={17} />В корзину</button>
          <div className="basket-compare-heading">
            <span className="eyebrow">BUYWISE · СРАВНЕНИЕ</span>
            <h2 id="basket-compare-title">Сравнение товаров</h2>
            <p>{compareItems.length} выбранных позиций · результаты действующего сервиса</p>
          </div>
          <button type="button" className="icon-quiet basket-compare-close" onClick={closeComparison} aria-label="Закрыть сравнение"><X size={20} /></button>
        </header>

        <div className="basket-compare-content">
          <section className="basket-compare-selected">
            <div className="basket-compare-section-heading"><b>Вы сравниваете</b><span>{compareItems.length} товаров</span></div>
            <div className="basket-compare-selected-list">
              {compareItems.map((item) => <div className="basket-compare-selected-item" key={offerKey(item.offer)}>
                <ProductImage offer={item.offer} className="basket-compare-selected-image" />
                <span>{item.offer.title}</span>
              </div>)}
            </div>
          </section>

          {basketLoading && <div className="basket-compare-loading glass-panel" role="status"><LoaderCircle className="spin" size={22} /><div><b>Сравниваем выбранные товары</b><small>Запрашиваем предложения у доступных источников. Сохранённые цены не подменяют результаты поиска.</small></div></div>}
          {basketError && <div className="notice notice-error basket-compare-error" role="alert"><CircleAlert size={17} />{basketError}<button type="button" className="secondary-button" onClick={retryComparison} disabled={basketLoading}>Повторить</button></div>}

          {basket && basketView && <section className="basket-result-card basket-glass-card">
            <div className="basket-result-title"><BadgeCheck size={18} /><b>Ответ сервиса сравнения</b></div>
            <div className="segmented-control basket-mode">{[['save', 'По товарам'], ['balanced', 'Баланс'], ['easy', 'Площадка']].map(([value, label]) => <button key={value} className={basketMode === value ? 'active' : ''} onClick={() => setBasketMode(value as typeof basketMode)}>{label}</button>)}</div>
            <div className="basket-compare-total-block">
              <span className="basket-total-label">{basketMode === 'save' ? 'Разделённый вариант · известные цены' : basketMode === 'easy' ? 'Полная корзина на одной площадке' : 'Оптимальный вариант по известным ценам'}</span>
              <strong className="basket-total">{rub(recommendedTotal)}</strong>
              <p className="basket-cost-disclaimer">Это сумма известных цен предложений, а не подтверждённая сумма заказа. Доставка и дополнительные сборы неизвестны; окончательная стоимость заказа не подтверждена. Один маркетплейс не означает одного продавца или отправление.</p>
            </div>
            {basketView.splitKnownItemTotalRub !== null && !basketView.splitComplete && <p className="basket-warning">Известная сумма найденных позиций в разделённом варианте: {rub(basketView.splitKnownItemTotalRub)}. Это частичная корзина.</p>}
            {basketView.splitMissingItems.length > 0 && <div className="basket-warning"><b>Не найдены:</b> {basketView.splitMissingItems.join(', ')}</div>}
            {basketView.splitItems.length > 0 && <div className="basket-items"><b>Лучшие найденные предложения по выбранным позициям</b>{basketView.splitItems.map((item, index) => <div className="basket-item-row" key={`${item.query}-${index}`}>
              <span>{item.query}</span>
              <small>{item.title ? `${item.title} · ${item.source || 'площадка не указана'}${item.inStock === false ? ' · нет в наличии' : ''}` : 'Сопоставимое предложение не найдено'}</small>
              <b>{rub(item.priceRub)}</b>
            </div>)}</div>}
            {basketView.marketplaces.length > 0 && <div className="basket-store-totals"><b>Суммы по площадкам · нажмите, чтобы открыть предложения</b>{basketView.marketplaces.slice(0, 5).map((row, index) => {
              const count = basketView.splitItems.length || row.matchedItems.length + row.missingItems.length;
              return <button type="button" className="basket-store-open" key={row.source + '-' + index} onClick={() => void openSourceOffers(row.source)} aria-label={'Показать предложения ' + row.source}>
                <span>{row.source}<small>{row.completeCoverage ? 'Полное покрытие · ' + row.matchedItems.length + ' поз.' : 'Частичное покрытие · ' + row.matchedItems.length + ' из ' + count + ' поз.'}{row.missingItems.length ? ' · нет: ' + row.missingItems.join(', ') : ''}</small></span>
                <b>{rub(row.totalRub)}</b>
                <em>Предложения <ArrowRight size={13} /></em>
              </button>;
            })}</div>}
            {Array.isArray(basket.warnings) && basket.warnings.filter((warning): warning is string => typeof warning === 'string').map((warning, index) => <p className="basket-warning" key={`${index}-${warning}`}>{warning}</p>)}
          </section>}

          {activeSource && <section className="basket-source-offers glass-panel" aria-live="polite" aria-busy={sourceOffersLoading}>
            <div className="basket-source-heading">
              <div><span className="eyebrow">ПРЕДЛОЖЕНИЯ ПЛОЩАДКИ</span><h3>{activeSource}</h3><p>Результаты поиска по каждой выбранной позиции. Это не полный каталог площадки.</p></div>
              <button type="button" className="secondary-button basket-source-back" onClick={closeSourceOffers}><ArrowLeft size={15} />К сравнению</button>
            </div>
            {sourceOffersLoading && <div className="compact-loading"><LoaderCircle className="spin" size={18} /><span>Ищем предложения на {activeSource}…</span></div>}
            {sourceOffersError && <div className="notice notice-error" role="alert"><CircleAlert size={16} />{sourceOffersError}</div>}
            {sourceOffersData && sourceOffersData.items.map((item, index) => {
              const status = item.sourceOutcome?.status?.toLocaleLowerCase('en-US') ?? 'unknown';
              const statusText = SOURCE_STATUS_LABELS[status] ?? status;
              return <section className="basket-source-query" key={item.query + '-' + index}>
                <div className="basket-source-query-heading"><h4>{item.query}</h4><small>{statusText}{item.sourceOutcome?.offersReturned != null ? ' · ' + item.sourceOutcome.offersReturned + ' предложений в ответе' : ''}</small></div>
                {item.error && <p className="basket-warning">{item.error}</p>}
                {item.offers.length > 0
                  ? <div className="offer-grid basket-source-offers-grid">{item.offers.map((offer) => <OfferCard key={offerKey(offer)} offer={offer}
                      favorite={favorites.some((saved) => offerKey(saved) === offerKey(offer))}
                      cartItem={items.find((cartItem) => offerKey(cartItem.offer) === offerKey(offer))}
                      onDetail={() => onDetail(offer)} onFavorite={() => onFavorite(offer)}
                      onAddCart={() => onAddCart(offer)} onSimilar={() => onSimilar(offer)}
                      onImageAvailability={(state) => onImageAvailability(offer, state)} />)}</div>
                  : !item.error && <p className="settings-note">Источник ответил, но предложений по этой позиции не вернул.</p>}
              </section>;
            })}
          </section>}

          {comparisonOffer && <OfferDialog offer={comparisonOffer} onClose={() => setComparisonOffer(null)}
            isFavorite={favorites.some((saved) => offerKey(saved) === offerKey(comparisonOffer))}
            onFavorite={() => onFavorite(comparisonOffer)} onAddCart={() => onAddCart(comparisonOffer)}
            onSimilar={() => onSimilar(comparisonOffer)} />}
          {!basketLoading && !basket && !basketError && <div className="basket-compare-empty glass-panel">
            <ShoppingBag size={23} />
            <b>Сравнение ещё не запущено</b>
            <p>Отправьте выбранные названия в BUYWISE, чтобы получить актуальные предложения.</p>
            <button type="button" className="primary-button" onClick={retryComparison} disabled={compareItems.length < 2}>Сравнить товары <ArrowRight size={16} /></button>
          </div>}
          <p className="basket-compare-footnote">Демонстрационные данные не смешиваются с реальными результатами. Окончательная стоимость заказа зависит от продавца, доставки и дополнительных сборов.</p>
        </div>
      </div>
    </div>}
  </section>;
}

function PriceNotificationsPanel({ notifications, permission, onEnable, onOpen }: { notifications: PriceDropNotification[]; permission: 'default' | 'granted' | 'denied' | 'unsupported'; onEnable: () => void; onOpen: (notification: PriceDropNotification) => void }) {
  return <section className="price-notifications surface-panel" aria-label="Уведомления о снижении цены"><div className="section-heading"><div><div className="eyebrow">ЦЕНЫ В ВАШЕЙ КОРЗИНЕ</div><h2>Снижения цены</h2><p>Уведомления сохраняются только в этом браузере. Проверки работают, пока приложение открыто.</p></div>{permission === 'default' && <button className="secondary-button" onClick={onEnable}><Bell size={16} />Включить уведомления</button>}{permission === 'granted' && <span className="status-pill"><Bell size={14} />Системные уведомления включены</span>}</div>{permission === 'denied' && <p className="settings-note">Разрешение браузера отключено. Внутренний список уведомлений продолжает работать.</p>}{permission === 'unsupported' && <p className="settings-note">Системные уведомления недоступны в этом браузере; внутренний список остаётся доступен.</p>}{notifications.length ? <div className="price-notification-list">{notifications.map((notice) => <article className="price-notification" key={notice.id}><span className="price-notification-icon"><Bell size={17} /></span><div className="price-notification-copy"><b>Цена снизилась! {notice.offer.title} подешевел на {rub(notice.dropRub)}.</b><small>{notice.source} · Было {rub(notice.previousPriceRub)} → стало {rub(notice.newPriceRub)} · {dateText(notice.checkedAt)}</small></div><button className="text-action" onClick={() => onOpen(notice)}>Открыть товар <ArrowRight size={14} /></button></article>)}</div> : <p className="settings-note">Сохранённых уведомлений пока нет.</p>}</section>;
}

function ProfileView({ themeMode, setThemeMode, city, setCity, preferredSources, knownStores, onToggleSource, onAllSources, onHistory, favoritesCount, cartCount, viewedOffers, favorites, cart, onDetail, onFavorite, onAddCart, onSimilar, onImageAvailability }: {
  themeMode: ThemeMode; setThemeMode: (value: ThemeMode) => void; city: string; setCity: (value: string) => void;
  preferredSources: string[]; knownStores: string[]; onToggleSource: (source: string) => void; onAllSources: () => void; onHistory: () => void;
  favoritesCount: number; cartCount: number; viewedOffers: Offer[]; favorites: Offer[]; cart: CartItem[];
  onDetail: (offer: Offer) => void; onFavorite: (offer: Offer) => void; onAddCart: (offer: Offer) => void; onSimilar: (offer: Offer) => void;
  onImageAvailability: (offer: Offer, state: ProductImageAvailability) => void;
}) {
  return <section className="section-page"><PageHeading eyebrow="НАСТРОЙКИ НА ЭТОМ УСТРОЙСТВЕ" title="Профиль" description="Гостевой режим · аккаунт и синхронизация не подключены." />
    <div className="profile-grid"><div className="profile-main">
      <section className="profile-identity surface-panel"><span className="avatar"><UserRound size={27} /></span><div><span className="eyebrow">BUYWISE GUEST</span><h2>Гость</h2><p>Настройки и списки хранятся локально в этом браузере.</p></div></section>
      <section className="recently-viewed-profile">
        <SectionHeading eyebrow="ИСТОРИЯ ПРОСМОТРОВ" title="Вы смотрели" description={viewedOffers.length ? 'Последние ' + viewedOffers.length + ' товаров · максимум 64' : 'Открытые карточки товаров появятся здесь.'} />
        {viewedOffers.length ? <div className="viewed-rail">{viewedOffers.slice(0,64).map((offer) => <div className="viewed-rail-item" key={offerKey(offer)}>
          <OfferCard offer={offer} favorite={favorites.some((item) => offerKey(item) === offerKey(offer))} cartItem={cart.find((item) => offerKey(item.offer) === offerKey(offer))}
            onDetail={() => onDetail(offer)} onFavorite={() => onFavorite(offer)} onAddCart={() => onAddCart(offer)} onSimilar={() => onSimilar(offer)}
            onImageAvailability={(state) => onImageAvailability(offer, state)} />
        </div>)}</div> : null}
      </section>
      <section className="settings-card surface-panel"><SectionHeading eyebrow="ВИЗУАЛЬНАЯ СИСТЕМА" title="Тема оформления" description="Одна структура и типографика, адаптированные под Graphite Indigo." /><div className="theme-options">{[
        { id: 'light' as const, label: 'Светлая', icon: <Sun size={18} /> }, { id: 'dark' as const, label: 'Тёмная', icon: <Moon size={18} /> }, { id: 'system' as const, label: 'Системная', icon: <Monitor size={18} /> },
      ].map((option) => <button key={option.id} className={`theme-option ${themeMode === option.id ? 'active' : ''}`} aria-pressed={themeMode === option.id} onClick={() => setThemeMode(option.id)}>{option.icon}<span>{option.label}</span>{themeMode === option.id && <Check size={15} />}</button>)}</div><p className="settings-note">{themeMode === 'system' ? 'Тема следует системной настройке устройства.' : 'Выбранный режим сохраняется на этом устройстве.'}</p></section>
      <section className="settings-card surface-panel"><SectionHeading eyebrow="ЛОКАЛЬНЫЕ НАСТРОЙКИ" title="Город" description="Пока хранится только для вашего удобства. Региональная доставка в текущем web-UI не рассчитывается." /><label className="profile-input-label">Город<input value={city} maxLength={80} onChange={(event) => setCity(event.target.value)} placeholder="Москва" /></label><div className="settings-note"><MapPin size={14} />Изменение города не меняет API-поиск и не обещает доставку.</div></section>
      <section className="settings-card surface-panel"><SectionHeading eyebrow="НАСТРОЙКИ ПОИСКА" title="Предпочитаемые магазины" description="Выберите магазины, по которым хотите искать товары." />{knownStores.length ? <div className="store-preferences"><button type="button" className="text-action" onClick={onAllSources}>Все доступные источники</button>{knownStores.map((store) => <label key={store} className="check-row"><input type="checkbox" checked={preferredSources.includes(store)} onChange={() => onToggleSource(store)} /><span>{store}</span></label>)}<p className="settings-note">Без ограничений поиск проверяет все подключённые магазины. Выбор ограничивает поиск только отмеченными площадками.</p></div> : <div className="settings-empty"><Store size={18} /><span>Площадки для выбора пока недоступны.</span></div>}</section>
      <section className="premium-card glass-panel"><div className="premium-icon"><Camera size={21} /></div><div><span className="eyebrow">ПОДПИСКА</span><h3>Поиск по фото</h3><p>Подписочный доступ к поиску по изображению готовится. Оформление, тарифы и цена пока не подключены.</p></div></section>
    </div><aside className="profile-aside"><section className="quick-links surface-panel"><span className="eyebrow">ВАШ BUYWISE</span><button onClick={onHistory}><Clock3 size={17} /><span>История поиска</span><ArrowRight size={16} /></button><div className="quick-counts"><div><Heart size={16} /><b>{favoritesCount}</b><span>избранное</span></div><div><ShoppingBag size={16} /><b>{cartCount}</b><span>в корзине</span></div></div></section><section className="privacy-note"><ShieldCheck size={18} /><div><b>Без аккаунта</b><p>Списки, история и настройки не отправляются на сервер BUYWISE. Очистка данных браузера может их удалить.</p></div></section></aside></div>
  </section>;
}

function HistoryView({ history, onReplay, onClear, onBack }: { history: SearchHistoryItem[]; onReplay: (item: SearchHistoryItem) => void; onClear: () => void; onBack: () => void }) {
  return <section className="section-page"><button className="back-link" onClick={onBack}><ArrowLeft size={15} />Профиль</button><PageHeading eyebrow="СОХРАНЕНО ЛОКАЛЬНО" title="История поиска" description="Здесь отображаются только запросы, отправленные из этого браузера." />
    {history.length ? <><div className="history-list">{history.map((item) => <article className="history-row surface-panel" key={item.id}><span className="history-row-icon"><Search size={17} /></span><div><b>{item.label}</b><small>{item.mode === 'photo' ? 'По фотографии · изображение не сохраняется' : item.mode === 'link' ? 'По ссылке' : item.mode === 'sku' ? 'По артикулу' : 'Текстовый поиск'} · {dateText(item.checkedAt)}</small></div><button className="secondary-button" onClick={() => onReplay(item)}>{item.mode === 'photo' ? 'Повторить выбор фото' : 'Повторить поиск'}<RotateCcw size={14} /></button></article>)}</div><button className="text-action clear-history" onClick={onClear}>Очистить историю</button></> : <EmptyState icon={<Clock3 size={24} />} title="История пока пуста" description="После реального запроса его тип, текст и время проверки сохранятся локально." />}
  </section>;
}

function SearchIntroDialog({ onClose }: { onClose: () => void }) {
  return <DialogShell title="Поиск BUYWISE" subtitle="Товары ищутся по названию, фотографии, ссылке или артикулу. Автомобили будут отдельным режимом." onClose={onClose}>
    <div className="search-intro-content">
      <div><span className="search-intro-icon"><Search size={19} /></span><b>По названию</b><p>Опишите товар, бренд или модель.</p></div>
      <div><span className="search-intro-icon"><Camera size={19} /></span><b>По фотографии</b><p>Сделайте снимок или выберите изображение. Доступность зависит от API.</p></div>
      <div><span className="search-intro-icon"><Link2 size={19} /></span><b>По ссылке</b><p>Вставьте ссылку на карточку товара.</p></div>
      <div><span className="search-intro-icon"><Hash size={19} /></span><b>По артикулу</b><p>Введите артикул, SKU или код товара.</p></div>
      <p className="search-intro-footnote">Автомобильные объявления пока недоступны: для них нужны отдельные подключённые API площадок. История запросов и просмотренные товары хранятся локально в этом браузере.</p>
      <button className="primary-button" onClick={onClose}>Понятно, начать поиск <ArrowRight size={16} /></button>
    </div>
  </DialogShell>;
}

function PhotoSubscriptionDialog({ onClose }: { onClose: () => void }) {
  return <DialogShell title="Поиск по фото — по подписке" subtitle="Оформление подписки пока не подключено" onClose={onClose}>
    <div className="photo-access-content">
      <p>Загрузите изображение, чтобы найти точный или максимально похожий товар и сопоставить предложения разных магазинов.</p>
      <ul>
        <li><Camera size={17} /> Поиск товара по изображению</li>
        <li><BadgeCheck size={17} /> Сопоставление точной или похожей модели</li>
        <li><ArrowDownUp size={17} /> Сравнение доступных цен и характеристик</li>
      </ul>
      <p className="settings-note">Подписка, платежи и цена не настроены. Поэтому оформить покупку или активировать доступ сейчас нельзя.</p>
      <button className="secondary-button" onClick={onClose}>Закрыть</button>
    </div>
  </DialogShell>;
}

function DialogShell({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLButtonElement>('.close-dialog')?.focus();
    return () => previous?.focus();
  }, []);
  function trapFocus(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const targets = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled):not([type="file"]),select:not(:disabled),[tabindex]:not([tabindex="-1"])'))
      .filter((item) => item.getAttribute('aria-hidden') !== 'true');
    if (!targets.length) return;
    const first = targets[0]!;
    const last = targets[targets.length - 1]!;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section ref={dialogRef} onKeyDown={trapFocus} className={`dialog glass-panel ${wide ? 'dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}><div className="dialog-header"><div><span className="eyebrow">BUYWISE</span><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-quiet close-dialog" onClick={onClose} aria-label="Закрыть окно"><X size={19} /></button></div>{children}</section></div>;
}
function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-state-icon">{icon}</span><h3>{title}</h3><p>{description}</p>{action}</div>;
}
function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="page-heading"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>;
}
function SectionHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>;
}
function NavButton({ view, active, onClick, icon, children }: { view: ViewKey; active: boolean; onClick: (view: ViewKey) => void; icon: ReactNode; children: ReactNode }) {
  return <button className={`nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => onClick(view)}>{icon}<span>{children}</span></button>;
}
function MobileNavButton({ view, active, onClick, icon, badge, children }: { view: ViewKey; active: boolean; onClick: (view: ViewKey) => void; icon: ReactNode; badge?: number; children: ReactNode }) {
  return <button className={`mobile-nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => onClick(view)}><span className="mobile-nav-icon">{icon}{badge ? <i>{badge > 99 ? '99+' : badge}</i> : null}</span><small>{children}</small></button>;
}
function CountBadge({ children }: { children: ReactNode }) { return <span className="count-badge">{children}</span>; }

export default App;
