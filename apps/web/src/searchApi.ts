import type { SearchCoverageStatus, SearchMode } from './types';

export interface SearchInput {
  mode: SearchMode;
  value: string;
  imageBase64?: string;
  imageMimeType?: string;
  sources?: string[];
}

export interface SearchApiRequest {
  endpoint: string;
  payload: Record<string, string | string[] | boolean>;
}

export interface CoverageView {
  label: string;
  status: SearchCoverageStatus;
  emptyState: 'no_offers_received' | 'no_relevant_offers' | null;
}

/** Consistent labels for full, truncated, failed, and empty-after-filter results. */
export function searchCoverageView(input: {
  coverageStatus?: SearchCoverageStatus;
  complete?: boolean;
  receivedOffers?: number;
  acceptedOffers?: number;
}): CoverageView {
  const status = input.coverageStatus ?? (input.complete === true ? 'complete' : 'errors');
  const label = status === 'complete' ? 'Полная выдача'
    : status === 'truncated' ? 'Ответ усечён'
      : status === 'truncated_and_errors' ? 'Усечение и ошибки источников' : 'Ошибки источников';
  const emptyState = input.receivedOffers === 0 ? 'no_offers_received'
    : input.receivedOffers !== undefined && input.receivedOffers > 0 && input.acceptedOffers === 0
      ? 'no_relevant_offers' : null;
  return { label, status, emptyState };
}

/** Map the four existing UI modes to the API's existing routes and request keys. */
export function buildSearchApiRequest(input: SearchInput): SearchApiRequest {
  const value = input.value.trim();
  let endpoint: string;
  let payload: SearchApiRequest['payload'];
  switch (input.mode) {
    case 'text':
      endpoint = '/api/search';
      payload = { query: value };
      break;
    case 'link':
      endpoint = '/api/search/link';
      payload = { url: value };
      break;
    case 'sku':
      endpoint = '/api/search/code';
      payload = { code: value };
      break;
    case 'photo':
      if (!input.imageBase64 || !input.imageMimeType) throw new Error('Выберите фотографию для поиска.');
      endpoint = '/api/search/photo';
      payload = { imageBase64: input.imageBase64, imageMimeType: input.imageMimeType };
      break;
  }
  if (input.sources?.length) payload.sources = input.sources;
  payload.inStockOnly = true;
  return { endpoint, payload };
}
