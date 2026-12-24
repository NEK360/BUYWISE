import type { SearchMode } from './types';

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

/** Map the four existing UI modes to the API's existing routes and request keys. */
export function buildSearchApiRequest(input: SearchInput): SearchApiRequest {
  const value = input.value.trim();
  let endpoint: string;
  let payload: Record<string, string | string[]>;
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
