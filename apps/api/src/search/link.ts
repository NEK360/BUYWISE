import { SearchPipelineError } from './types.js';

/**
 * Marketplace URL allowlist — the API's own SSRF gate for link search.
 * The API never fetches a user URL itself: the URL is only *identified* here
 * and handed to the upstream `compare_from_url` tool, which re-validates the
 * host against its registry before any card fetch. This local gate exists so
 * unsupported/look-alike hosts fail fast with an honest 422 instead of an
 * opaque upstream error, and so no future code path can accidentally fetch
 * arbitrary URLs. Hosts mirror the upstream source registry (page_hosts) for
 * the marketplaces BUYWISE exposes; a leading dot admits subdomains exactly
 * like upstream's policy.
 */
const HOST_RULES: Record<string, string[]> = {
  // Mirrors upstream page_hosts (verified Stage 3 against sources_core.py /
  // sources_verticals.py): bare entries are exact-host only, a leading dot
  // admits subdomains. Upstream re-validates regardless, so a mismatch here
  // can only make our 422 stricter, never unsafe.
  wildberries: ['wildberries.ru', 'www.wildberries.ru'],
  ozon: ['ozon.ru', '.ozon.ru'],
  yandex_market: ['market.yandex.ru'],
  megamarket: ['megamarket.ru', '.megamarket.ru'],
  dns: ['dns-shop.ru', '.dns-shop.ru'],
  citilink: ['citilink.ru', '.citilink.ru'],
  mvideo: ['mvideo.ru', 'www.mvideo.ru'],
  eldorado: ['eldorado.ru', 'www.eldorado.ru'],
  lamoda: ['lamoda.ru', '.lamoda.ru'],
  aliexpress: ['aliexpress.ru', '.aliexpress.ru'],
  avito: ['avito.ru', '.avito.ru'],
  nix: ['nix.ru', 'www.nix.ru'],
  regard: ['regard.ru', 'www.regard.ru'],
  onlinetrade: ['onlinetrade.ru', 'www.onlinetrade.ru'],
};

export const SUPPORTED_LINK_SOURCES = Object.keys(HOST_RULES);

export interface ResolvedProductUrl {
  /** Canonical upstream source name (e.g. `yandex_market`). */
  source: string;
  /** Normalized https URL safe to hand to the upstream tool. */
  url: string;
}

function hostMatches(host: string, rule: string): boolean {
  if (rule.startsWith('.')) return host.endsWith(rule) && host.length > rule.length;
  return host === rule;
}

/** Identify the marketplace behind a product URL without any network access. */
export function resolveMarketplaceUrl(raw: unknown): ResolvedProductUrl | null {
  if (typeof raw !== 'string' || raw.length < 10 || raw.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.includes('_')) return null;
  for (const [source, rules] of Object.entries(HOST_RULES)) {
    if (rules.some((rule) => hostMatches(host, rule))) {
      // Rebuild from the normalized hostname so a trailing-dot host can
      // never leak into the URL handed upstream (defence in depth: upstream
      // re-validates its own registry, but we canonicalize what we send).
      parsed.hostname = host;
      return { source, url: parsed.toString() };
    }
  }
  return null;
}

export function unsupportedUrlError(): SearchPipelineError {
  return new SearchPipelineError(
    422,
    'unsupported_marketplace_url',
    'Ссылка не относится к поддерживаемым магазинам (Wildberries, Ozon, Яндекс Маркет, Мегамаркет, DNS, Ситилинк, М.Видео, Эльдорадо, Lamoda, AliExpress, Авито, Nix, Регард, ОнлайнТрейд).',
  );
}
