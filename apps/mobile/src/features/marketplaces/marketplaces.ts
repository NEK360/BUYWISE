/**
 * Marketplace preference options.
 * `key` is the locally stored preference id; `sourceId` is sent to the backend
 * `sources` parameter only when the user picks a subset. Source ids follow
 * upstream connector naming and MUST be verified against a live compare-mcp
 * registry at the source-verification stage (docs/architecture/DEVELOPMENT_PLAN.md).
 * Default (empty selection) sends no `sources` — the server queries all
 * sources it actually has available.
 */
export interface MarketplaceOption {
  key: string;
  title: string;
  sourceId: string;
}

export const MARKETPLACE_OPTIONS: MarketplaceOption[] = [
  { key: 'wb', title: 'Wildberries', sourceId: 'wb' },
  { key: 'ozon', title: 'Ozon', sourceId: 'ozon' },
  { key: 'yandex', title: 'Яндекс Маркет', sourceId: 'yandex' },
  { key: 'megamarket', title: 'Мегамаркет', sourceId: 'megamarket' },
  { key: 'dns', title: 'DNS', sourceId: 'dns' },
  { key: 'citilink', title: 'Ситилинк', sourceId: 'citilink' },
  { key: 'mvideo', title: 'М.Видео', sourceId: 'mvideo' },
  { key: 'lamoda', title: 'Lamoda', sourceId: 'lamoda' },
  { key: 'aliexpress', title: 'AliExpress', sourceId: 'aliexpress' },
  { key: 'avito', title: 'Авито', sourceId: 'avito' },
];

export function sourcesForKeys(keys: string[]): string[] | undefined {
  if (!keys.length || keys.length >= MARKETPLACE_OPTIONS.length) return undefined;
  const known = new Set(MARKETPLACE_OPTIONS.map((o) => o.key));
  const ids = keys
    .filter((k) => known.has(k))
    .map((k) => MARKETPLACE_OPTIONS.find((o) => o.key === k)?.sourceId)
    .filter((v): v is string => Boolean(v));
  return ids.length ? ids : undefined;
}

export function titleForKey(key: string): string {
  return MARKETPLACE_OPTIONS.find((o) => o.key === key)?.title ?? key;
}
