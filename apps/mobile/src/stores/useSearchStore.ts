import { create } from 'zustand';
import { ApiError } from '../api/errors';
import { searchService } from '../services/SearchService';
import type { SearchMode, SearchResult } from '../types/offer';
import { DEFAULT_FILTERS, type ResultFilters } from '../features/results/grouping';

export interface SearchRequest {
  mode: SearchMode;
  query?: string;
  url?: string;
  code?: string;
  storeHint?: string | null;
  photoUri?: string;
  photoBase64?: string;
  photoMimeType?: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export type SearchStatus = 'idle' | 'running' | 'success' | 'error';

interface SearchState {
  request: SearchRequest | null;
  status: SearchStatus;
  result: SearchResult | null;
  error: ApiError | null;
  filters: ResultFilters;
  start(request: SearchRequest): void;
  execute(): Promise<void>;
  cancel(): void;
  setFilters(partial: Partial<ResultFilters>): void;
}

let activeController: AbortController | null = null;

export const useSearchStore = create<SearchState>((set, get) => ({
  request: null,
  status: 'idle',
  result: null,
  error: null,
  filters: DEFAULT_FILTERS,

  start(request) {
    const previous = activeController;
    activeController = null;
    previous?.abort();
    set({ request: { ...request, inStockOnly: true }, status: 'idle', result: null, error: null, filters: { ...DEFAULT_FILTERS, inStockOnly: true } });
  },

  async execute() {
    const request = get().request;
    if (!request) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    set({ status: 'running', error: null });
    try {
      let result: SearchResult;
      switch (request.mode) {
        case 'text':
          result = await searchService.searchText(
            {
              query: (request.query ?? '').trim(),
              sources: request.sources,
              inStockOnly: request.inStockOnly,
            },
            { signal: controller.signal },
          );
          break;
        case 'photo':
          result = await searchService.searchByPhoto(
            {
              uri: request.photoUri,
              base64: request.photoBase64,
              mimeType: request.photoMimeType,
              sources: request.sources,
              inStockOnly: request.inStockOnly,
            },
            { signal: controller.signal },
          );
          break;
        case 'link':
          result = await searchService.searchByLink(
            { url: request.url ?? '', sources: request.sources, inStockOnly: request.inStockOnly },
            { signal: controller.signal },
          );
          break;
        case 'sku':
          result = await searchService.searchByCode(
            {
              code: request.code ?? '',
              storeHint: request.storeHint,
              sources: request.sources,
              inStockOnly: request.inStockOnly,
            },
            { signal: controller.signal },
          );
          break;
      }
      if (controller.signal.aborted) return;
      set({ status: 'success', result, error: null });
    } catch (error) {
      // A stale request must never overwrite the state of a newer search.
      if (activeController !== controller) return;
      if (controller.signal.aborted) {
        set({ status: 'idle', error: null });
        return;
      }
      const apiError =
        error instanceof ApiError
          ? error
          : new ApiError('network', 'Не удалось выполнить поиск. Проверьте соединение и попробуйте ещё раз.', {
              code: 'unknown_error',
            });
      set({ status: 'error', error: apiError, result: null });
    } finally {
      if (activeController === controller) activeController = null;
    }
  },

  cancel() {
    const previous = activeController;
    activeController = null;
    previous?.abort();
    set({ status: 'idle', error: null });
  },

  setFilters(partial) {
    set((s) => ({ filters: { ...s.filters, ...partial } }));
  },
}));
