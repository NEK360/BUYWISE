import { apiClient, type BuywiseApiClient } from '../api/client';
import { ApiError } from '../api/errors';
import type { SearchResult } from '../types/offer';

export interface TextSearchParams {
  query: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface LinkSearchParams {
  url: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface CodeSearchParams {
  code: string;
  storeHint?: string | null;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface PhotoSearchParams {
  /** Local file uri (preview only; never uploaded as-is). */
  uri?: string;
  /** Base64 of the downscaled JPEG produced by the picker/manipulator. */
  base64?: string;
  mimeType?: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface SearchCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Search facade used by screens/stores. All four modes are wired to real
 * backend endpoints (Stage 3):
 *  - text  -> POST /api/search (unchanged contract)
 *  - link  -> POST /api/search/link
 *  - sku   -> POST /api/search/code
 *  - photo -> POST /api/search/jobs (async: vision identification + compare),
 *             polled until completion.
 * When the deployed server lacks the capability (no MCP / no vision key) the
 * backend answers a typed error which propagates unchanged — the app never
 * fabricates results locally.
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

  searchByPhoto(photo: PhotoSearchParams, opts: SearchCallOptions = {}): Promise<SearchResult> {
    if (!photo.base64) {
      return Promise.reject(
        new ApiError('validation', 'Не удалось прочитать выбранное фото. Попробуйте выбрать снимок ещё раз.', {
          code: 'photo_unreadable',
        }),
      );
    }
    return this.client
      .createSearchJob(
        {
          mode: 'photo',
          imageBase64: photo.base64,
          imageMimeType: photo.mimeType ?? 'image/jpeg',
          sources: photo.sources,
          inStockOnly: photo.inStockOnly,
        },
        opts,
      )
      .then(({ jobId }) => this.client.pollSearchJob(jobId, opts));
  }

  searchByLink(params: LinkSearchParams, opts: SearchCallOptions = {}): Promise<SearchResult> {
    return this.client.searchByLink(
      { url: params.url, sources: params.sources, inStockOnly: params.inStockOnly },
      opts,
    );
  }

  searchByCode(params: CodeSearchParams, opts: SearchCallOptions = {}): Promise<SearchResult> {
    return this.client.searchByCode(
      {
        code: params.code,
        storeHint: params.storeHint ?? undefined,
        sources: params.sources,
        inStockOnly: params.inStockOnly,
      },
      opts,
    );
  }
}

export const searchService = new SearchService();
