import { ApiError } from '../../api/errors';
import type { SearchResult } from '../../types/offer';

const mockSearchText = jest.fn();
const mockSearchByPhoto = jest.fn();
const mockSearchByLink = jest.fn();
const mockSearchByCode = jest.fn();

jest.mock('../../services/SearchService', () => ({
  searchService: {
    searchText: (...args: unknown[]) => mockSearchText(...args),
    searchByPhoto: (...args: unknown[]) => mockSearchByPhoto(...args),
    searchByLink: (...args: unknown[]) => mockSearchByLink(...args),
    searchByCode: (...args: unknown[]) => mockSearchByCode(...args),
  },
}));

// eslint-disable-next-line import/first
import { useSearchStore } from '../useSearchStore';
// eslint-disable-next-line import/first
import { searchService } from '../../services/SearchService';

const result: SearchResult = {
  query: 'наушники',
  offers: [],
  cheapestComparable: null,
  sourceOutcomes: [],
  complete: true,
  warnings: [],
  checkedAt: '2026-12-22T10:00:00.000Z',
  maxPriceRub: null,
  preferredBrands: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  useSearchStore.setState({ request: null, status: 'idle', result: null, error: null });
  void searchService;
});

describe('useSearchStore', () => {
  it('runs a text search to success', async () => {
    mockSearchText.mockResolvedValueOnce(result);
    const store = useSearchStore.getState();
    store.start({ mode: 'text', query: 'наушники', sources: ['wb'], inStockOnly: true });
    expect(useSearchStore.getState().status).toBe('idle');
    await store.execute();
    expect(mockSearchText).toHaveBeenCalledWith(
      { query: 'наушники', sources: ['wb'], inStockOnly: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(useSearchStore.getState().status).toBe('success');
    expect(useSearchStore.getState().result).toBe(result);
  });

  it('surfaces API errors as typed errors with result cleared', async () => {
    mockSearchText.mockRejectedValueOnce(
      new ApiError('backend', 'Сервер недоступен', { code: 'marketplace_unavailable' }),
    );
    const store = useSearchStore.getState();
    store.start({ mode: 'text', query: 'наушники' });
    await store.execute();
    const s = useSearchStore.getState();
    expect(s.status).toBe('error');
    expect(s.result).toBeNull();
    expect(s.error).toMatchObject({ kind: 'backend', code: 'marketplace_unavailable' });
  });

  it('re-executes the retained request when retry is invoked', async () => {
    mockSearchText.mockRejectedValueOnce(new ApiError('network', 'offline'));
    mockSearchText.mockResolvedValueOnce(result);
    const store = useSearchStore.getState();
    store.start({ mode: 'text', query: 'retry me' });
    await store.execute();
    expect(useSearchStore.getState().status).toBe('error');
    await useSearchStore.getState().execute();
    expect(mockSearchText).toHaveBeenCalledTimes(2);
    expect(useSearchStore.getState().status).toBe('success');
  });

  it('does not let a late cancellation from an older search overwrite a newer success', async () => {
    const rejectAborted: Array<() => void> = [];
    mockSearchText.mockImplementationOnce(
      (_params: unknown, opts: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            rejectAborted.push(() => reject(new ApiError('aborted', 'Старый поиск отменён.')));
          }, { once: true });
        }),
    );
    mockSearchText.mockResolvedValueOnce(result);

    const store = useSearchStore.getState();
    store.start({ mode: 'text', query: 'старый запрос' });
    const oldRequest = store.execute();

    useSearchStore.getState().start({ mode: 'text', query: 'новый запрос' });
    await useSearchStore.getState().execute();
    expect(useSearchStore.getState().status).toBe('success');
    expect(useSearchStore.getState().result).toBe(result);

    expect(rejectAborted).toHaveLength(1);
    rejectAborted[0]?.();
    await oldRequest;

    expect(useSearchStore.getState().status).toBe('success');
    expect(useSearchStore.getState().result).toBe(result);
    expect(useSearchStore.getState().error).toBeNull();
  });

  it('returns to idle when cancelled mid-flight', async () => {
    mockSearchText.mockImplementationOnce(
      (_params: unknown, opts: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => reject(new ApiError('aborted', 'Поиск отменён.')));
        }),
    );
    const store = useSearchStore.getState();
    store.start({ mode: 'text', query: 'наушники' });
    const pending = store.execute();
    // execute() sets running synchronously before the first await resolves.
    expect(useSearchStore.getState().status).toBe('running');
    store.cancel();
    await pending;
    expect(useSearchStore.getState().status).toBe('idle');
    expect(useSearchStore.getState().error).toBeNull();
  });

  it('routes photo searches to the service with base64 payload and records typed errors', async () => {
    mockSearchByPhoto.mockRejectedValueOnce(
      new ApiError('backend', 'Поиск по фото не настроен на сервере.', {
        code: 'vision_not_configured',
        status: 503,
      }),
    );
    const store = useSearchStore.getState();
    store.start({
      mode: 'photo',
      photoUri: 'file:///tmp/photo.jpg',
      photoBase64: 'ZmFrZQ==',
      photoMimeType: 'image/jpeg',
      sources: ['wb'],
    });
    await store.execute();
    expect(mockSearchByPhoto).toHaveBeenCalledWith(
      {
        uri: 'file:///tmp/photo.jpg',
        base64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        sources: ['wb'],
        inStockOnly: true,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(useSearchStore.getState().status).toBe('error');
    expect(useSearchStore.getState().error?.code).toBe('vision_not_configured');
  });

  it('routes link and sku searches with their options', async () => {
    mockSearchByLink.mockResolvedValueOnce(result);
    mockSearchByCode.mockResolvedValueOnce(result);
    const store = useSearchStore.getState();
    store.start({ mode: 'link', url: 'https://www.ozon.ru/product/1/', sources: ['ozon'] });
    await store.execute();
    expect(mockSearchByLink).toHaveBeenCalledWith(
      { url: 'https://www.ozon.ru/product/1/', sources: ['ozon'], inStockOnly: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    store.start({ mode: 'sku', code: '12345', storeHint: 'wb' });
    await store.execute();
    expect(mockSearchByCode).toHaveBeenCalledWith(
      { code: '12345', storeHint: 'wb', sources: undefined, inStockOnly: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(useSearchStore.getState().status).toBe('success');
  });

  it('keeps filter updates isolated', () => {
    useSearchStore.getState().setFilters({ maxPriceRub: 5000, sort: 'priceAsc' });
    expect(useSearchStore.getState().filters.maxPriceRub).toBe(5000);
    expect(useSearchStore.getState().filters.sort).toBe('priceAsc');
  });
});
