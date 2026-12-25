import type { SearchResponse } from './types.js';

export class BasketSourceOffersInputError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BasketSourceOffersInputError';
    this.code = code;
  }
}
export interface BasketSourceOffersInput { source: string; items: string[]; }
export interface BasketSourceOfferItem {
  query: string;
  sourceOutcome: SearchResponse['sourceOutcomes'][number] | null;
  offers: SearchResponse['offers'];
  checkedAt: string;
  error: string | null;
}
export interface BasketSourceOffersResponse { source: string; checkedAt: string; items: BasketSourceOfferItem[]; }

export function parseBasketSourceOffersInput(body: unknown): BasketSourceOffersInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BasketSourceOffersInputError('invalid_body', 'Некорректный запрос предложений площадки.');
  }
  const record = body as Record<string, unknown>;
  if (typeof record.source !== 'string') {
    throw new BasketSourceOffersInputError('invalid_source', 'Укажите площадку для просмотра предложений.');
  }
  const source = record.source.trim().toLocaleLowerCase('en-US');
  if (!/^[a-z0-9][a-z0-9_]{1,79}$/.test(source)) {
    throw new BasketSourceOffersInputError('invalid_source', 'Некорректный идентификатор площадки.');
  }
  if (!Array.isArray(record.items) || record.items.length < 2 || record.items.length > 15) {
    throw new BasketSourceOffersInputError('invalid_items', 'Для просмотра предложений передайте от 2 до 15 позиций корзины.');
  }
  const items: string[] = [];
  const seen = new Set<string>();
  for (const raw of record.items) {
    if (typeof raw !== 'string') throw new BasketSourceOffersInputError('invalid_items', 'Название каждой позиции должно быть строкой.');
    const query = raw.trim().replace(/\s+/g, ' ');
    if (query.length < 2 || query.length > 200) {
      throw new BasketSourceOffersInputError('invalid_items', 'Название позиции должно содержать от 2 до 200 символов.');
    }
    const key = query.toLocaleLowerCase('ru-RU');
    if (seen.has(key)) throw new BasketSourceOffersInputError('duplicate_items', 'В списке есть повторяющиеся названия товаров.');
    seen.add(key);
    items.push(query);
  }
  return { source, items };
}

export async function collectBasketSourceOffers(
  input: BasketSourceOffersInput,
  search: (query: string, source: string, signal?: AbortSignal) => Promise<SearchResponse>,
  options: { concurrency?: number; signal?: AbortSignal } = {},
): Promise<BasketSourceOffersResponse> {
  const concurrency = Math.max(1, Math.min(3, Math.floor(options.concurrency ?? 3)));
  const items = new Array<BasketSourceOfferItem>(input.items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (true) {
      if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Request aborted', 'AbortError');
      const index = cursor++;
      if (index >= input.items.length) return;
      const query = input.items[index];
      if (query === undefined) return;
      try {
        const response = await search(query, input.source, options.signal);
        const sourceOutcome = response.sourceOutcomes.find(
          (outcome) => outcome.source.toLocaleLowerCase('en-US') === input.source,
        ) ?? null;
        const successful = sourceOutcome !== null && ['ok', 'success'].includes(sourceOutcome.status.toLocaleLowerCase('en-US'));
        const offers = successful
          ? response.offers.filter((offer) => offer.source.toLocaleLowerCase('en-US') === input.source)
          : [];
        const error = !sourceOutcome ? 'Источник не сообщил статус ответа.'
          : !successful ? sourceOutcome.errorMessage ?? sourceOutcome.detail ?? 'Источник не подтвердил успешный ответ.'
            : null;
        items[index] = { query, sourceOutcome, offers, checkedAt: response.checkedAt, error };
      } catch (error) {
        if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Request aborted', 'AbortError');
        items[index] = {
          query, sourceOutcome: null, offers: [], checkedAt: new Date().toISOString(),
          error: error instanceof Error ? error.message : 'Не удалось получить предложения по этой позиции.',
        };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, input.items.length) }, () => worker()));
  return { source: input.source, checkedAt: new Date().toISOString(), items };
}
