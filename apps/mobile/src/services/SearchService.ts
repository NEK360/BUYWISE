import { apiClient, type BuywiseApiClient } from '../api/client';
import { notConnectedError } from '../api/errors';
import type { SearchResult } from '../types/offer';

export interface TextSearchParams {
  query: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface SearchCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Search facade used by screens/stores.
 * Text search is wired to the existing POST /api/search contract.
 * Photo/link/SKU endpoints do not exist on the backend yet: those methods
 * fail explicitly with `not_connected` instead of returning fake results
 * (master document sections 6.2-6.4, honesty rule section 24).
 */
export class SearchService {
  constructor(private readonly client: BuywiseApiClient = apiClient) {}

  searchText(params: TextSearchParams, opts: SearchCallOptions = {}): Promise<SearchResult> {
    return this.client.searchText(
      { query: params.query, sources: params.sources, inStockOnly: params.inStockOnly },
      opts,
    );
  }

  /** Short-timeout search for home collections; failures degrade to query ideas in UI. */
  searchCollection(query: string, signal?: AbortSignal): Promise<SearchResult> {
    return this.searchText({ query }, { signal, timeoutMs: 25_000 });
  }

  searchByPhoto(_photoUri: string, _opts: SearchCallOptions = {}): Promise<SearchResult> {
    return Promise.reject(notConnectedError('Поиск по фотографии'));
  }

  searchByLink(_url: string, _opts: SearchCallOptions = {}): Promise<SearchResult> {
    return Promise.reject(notConnectedError('Поиск по ссылке'));
  }

  searchByCode(_code: string, _storeHint?: string | null, _opts: SearchCallOptions = {}): Promise<SearchResult> {
    return Promise.reject(notConnectedError('Поиск по артикулу'));
  }
}

export const searchService = new SearchService();
