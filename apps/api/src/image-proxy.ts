import type { FastifyInstance } from 'fastify';

const IMAGE_HOST_SUFFIXES = [
  'avatars.mds.yandex.net',
  'avatars.mdst.yandex.net',
  'yastatic.net',
  'img-gorod.ru',
  'regard.ru',
  '28bit.ru',
  'img.mvideo.ru',
  'static.mvideo.ru',
  'mcdn.mvideo.ru',
  'static.eldorado.ru',
  'img.eldorado.ru',
  'price.ru',
  'youla.ru',
  'youla.io',
  'auchan.ru',
  'wbbasket.ru',
  'wbstatic.net',
  'wildberries.ru',
  'ozone.ru',
  'ozon.ru',
  'ozonusercontent.com',
  'compday.ru',
  'nix.ru',
  'vkusvill.ru',
  'kns.ru',
  'magnit.ru',
  'globus.ru',
  'metro-cc.ru',
  'uteka.ru',
  'eapteka.ru',
  'zdravcity.ru',
  'domlenta.ru',
  'baucenter.ru',
  'maxidom.ru',
  'ggsel.net',
  'wmcentre.net',
  'funpay.com',
  'playerok.com',
  'dns-shop.ru',
  'citilink.ru',
  'lamoda.ru',
  'lamoda.net',
  'avito.ru',
  'avito.st',
  'alicdn.com',
  'aliexpress.com',
  'aliexpress-media.com',
  'lemanapro.ru',
  'petrovich.ru',
  'detmir.ru',
  'goldapple.ru',
  'onlinetrade.ru',
] as const;

const IMAGE_REFERERS: ReadonlyArray<readonly [string, string]> = [
  ['avatars.mds.yandex.net', 'https://market.yandex.ru/'],
  ['avatars.mdst.yandex.net', 'https://market.yandex.ru/'],
  ['yastatic.net', 'https://lavka.yandex.ru/'],
  ['img-gorod.ru', 'https://www.chitai-gorod.ru/'],
  ['regard.ru', 'https://www.regard.ru/'],
  ['28bit.ru', 'https://28bit.ru/'],
  ['img.mvideo.ru', 'https://www.mvideo.ru/'],
  ['static.mvideo.ru', 'https://www.mvideo.ru/'],
  ['mcdn.mvideo.ru', 'https://www.mvideo.ru/'],
  ['static.eldorado.ru', 'https://www.eldorado.ru/'],
  ['img.eldorado.ru', 'https://www.eldorado.ru/'],
  ['wbbasket.ru', 'https://www.wildberries.ru/'],
  ['wbstatic.net', 'https://www.wildberries.ru/'],
  ['wildberries.ru', 'https://www.wildberries.ru/'],
  ['ozone.ru', 'https://www.ozon.ru/'],
  ['ozon.ru', 'https://www.ozon.ru/'],
  ['ozonusercontent.com', 'https://www.ozon.ru/'],
  ['price.ru', 'https://price.ru/'],
  ['youla.io', 'https://youla.ru/'],
  ['youla.ru', 'https://youla.ru/'],
  ['auchan.ru', 'https://www.auchan.ru/'],
  ['compday.ru', 'https://www.compday.ru/'],
  ['nix.ru', 'https://www.nix.ru/'],
  ['vkusvill.ru', 'https://vkusvill.ru/'],
  ['kns.ru', 'https://www.kns.ru/'],
  ['magnit.ru', 'https://magnit.ru/'],
  ['globus.ru', 'https://www.globus.ru/'],
  ['metro-cc.ru', 'https://online.metro-cc.ru/'],
  ['uteka.ru', 'https://uteka.ru/'],
  ['eapteka.ru', 'https://www.eapteka.ru/'],
  ['zdravcity.ru', 'https://zdravcity.ru/'],
  ['domlenta.ru', 'https://new.domlenta.ru/'],
  ['baucenter.ru', 'https://baucenter.ru/'],
  ['maxidom.ru', 'https://www.maxidom.ru/'],
  ['ggsel.net', 'https://ggsel.net/'],
  ['wmcentre.net', 'https://wmcentre.net/'],
  ['funpay.com', 'https://funpay.com/'],
  ['playerok.com', 'https://playerok.com/'],
  ['dns-shop.ru', 'https://www.dns-shop.ru/'],
  ['citilink.ru', 'https://www.citilink.ru/'],
  ['lamoda.ru', 'https://www.lamoda.ru/'],
  ['lamoda.net', 'https://www.lamoda.ru/'],
  ['avito.ru', 'https://www.avito.ru/'],
  ['avito.st', 'https://www.avito.ru/'],
  ['alicdn.com', 'https://www.aliexpress.com/'],
  ['aliexpress.com', 'https://www.aliexpress.com/'],
  ['aliexpress-media.com', 'https://www.aliexpress.com/'],
  ['lemanapro.ru', 'https://lemanapro.ru/'],
  ['petrovich.ru', 'https://petrovich.ru/'],
  ['detmir.ru', 'https://www.detmir.ru/'],
  ['goldapple.ru', 'https://goldapple.ru/'],
  ['onlinetrade.ru', 'https://www.onlinetrade.ru/'],
] as const;

const IMAGE_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/bmp',
  'image/x-ms-bmp',
]);

const MAX_URL_LENGTH = 2_048;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 2;
const FETCH_TIMEOUT_MS = 8_000;
const CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';

type ImageFetcher = typeof fetch;

export class ImageProxyError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'ImageProxyError';
  }
}

/** Accept only known public marketplace/CDN hosts; never proxy arbitrary URLs or IP literals. */
export function parseAllowedImageUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL_LENGTH) return null;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
    if (hostname.endsWith('.') || /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(hostname) || hostname.includes(':')) return null;
    const allowed = IMAGE_HOST_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
    return allowed ? url : null;
  } catch {
    return null;
  }
}

function normalizedContentType(value: string | null): string | null {
  if (!value) return null;
  const mime = value.split(';', 1)[0]?.trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg') return 'image/jpeg';
  if (!mime || !IMAGE_CONTENT_TYPES.has(mime)) return null;
  return mime;
}

function hasImageSignature(type: string, bytes: Buffer): boolean {
  if (type === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === 'image/webp') return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (type === 'image/gif') return bytes.length >= 6 && (bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a');
  if (type === 'image/bmp' || type === 'image/x-ms-bmp') return bytes.length >= 2 && bytes.toString('ascii', 0, 2) === 'BM';
  if (type === 'image/avif') return bytes.length >= 16 && bytes.toString('ascii', 4, 8) === 'ftyp'
    && /avif|avis/u.test(bytes.toString('ascii', 8, Math.min(bytes.length, 32)));
  return false;
}

async function cancelBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* The connection may already be closed. */ }
}

async function fetchWithReferrerFallback(url: URL, fetcher: ImageFetcher, signal: AbortSignal): Promise<Response> {
  const headers = {
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/bmp,*/*;q=0.5',
    'User-Agent': 'Mozilla/5.0 (compatible; BUYWISE-ImageProxy/1.0)',
  };
  const hostname = url.hostname.toLowerCase();
  const knownReferer = IMAGE_REFERERS.find(([suffix]) => hostname === suffix || hostname.endsWith(`.${suffix}`))?.[1];
  const isYandexImageCdn = hostname === 'avatars.mds.yandex.net' || hostname.endsWith('.avatars.mds.yandex.net')
    || hostname === 'avatars.mdst.yandex.net' || hostname.endsWith('.avatars.mdst.yandex.net');
  // Yandex's public image CDN can return an empty/denied response without a
  // Referer, even when a browser request from the marketplace succeeds. Send
  // the actual marketplace origin from the first request, not only after 403.
  const firstHeaders = isYandexImageCdn && knownReferer ? { ...headers, Referer: knownReferer } : headers;
  const response = await fetcher(url.toString(), { method: 'GET', headers: firstHeaders, redirect: 'manual', signal });
  if (response.status !== 401 && response.status !== 403) return response;
  await cancelBody(response);
  // A second request with the identical Yandex Referer cannot improve the
  // result; preserve the one-retry fallback for other approved CDNs.
  if (isYandexImageCdn && knownReferer) return response;
  const referer = knownReferer ?? `${url.origin}/`;
  return fetcher(url.toString(), {
    method: 'GET',
    headers: { ...headers, Referer: referer },
    redirect: 'manual',
    signal,
  });
}

async function readLimitedBody(response: Response): Promise<Buffer> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    await cancelBody(response);
    throw new ImageProxyError(413, 'image_too_large');
  }
  if (!response.body) throw new ImageProxyError(502, 'image_body_missing');

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel();
        throw new ImageProxyError(413, 'image_too_large');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

/** Fetch an image while enforcing host, redirect, size, timeout and media-type limits. */
export async function fetchAllowedImage(
  rawUrl: unknown,
  fetcher: ImageFetcher = fetch,
): Promise<{ bytes: Buffer; contentType: string }> {
  let current = parseAllowedImageUrl(rawUrl);
  if (!current) throw new ImageProxyError(400, 'invalid_image_source');

  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetchWithReferrerFallback(current, fetcher, signal);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await cancelBody(response);
      if (!location || redirects === MAX_REDIRECTS) throw new ImageProxyError(502, 'image_redirect_rejected');
      const next = parseAllowedImageUrl(new URL(location, current).toString());
      if (!next) throw new ImageProxyError(502, 'image_redirect_rejected');
      current = next;
      continue;
    }

    if (!response.ok) {
      await cancelBody(response);
      throw new ImageProxyError(502, 'image_upstream_unavailable');
    }
    const contentType = normalizedContentType(response.headers.get('content-type'));
    if (!contentType) {
      await cancelBody(response);
      throw new ImageProxyError(415, 'image_type_rejected');
    }
    const bytes = await readLimitedBody(response);
    if (!hasImageSignature(contentType, bytes)) throw new ImageProxyError(415, 'image_signature_rejected');
    return { bytes, contentType };
  }
  throw new ImageProxyError(502, 'image_redirect_rejected');
}

/** Public image bytes are cached by the client; cross-origin loads are needed by the hosted web app. */
export function registerImageProxy(app: FastifyInstance, fetcher: ImageFetcher = fetch): void {
  app.get<{ Querystring: { url?: string } }>('/api/image', {
    config: { rateLimit: { max: 180, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    try {
      const image = await fetchAllowedImage(request.query.url, fetcher);
      return reply
        .header('Cache-Control', CACHE_CONTROL)
        .header('Cross-Origin-Resource-Policy', 'cross-origin')
        .header('X-Content-Type-Options', 'nosniff')
        .type(image.contentType)
        .send(image.bytes);
    } catch (error) {
      const status = error instanceof ImageProxyError ? error.statusCode
        : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 504 : 502;
      return reply.code(status)
        .header('Cache-Control', 'no-store')
        .header('Cross-Origin-Resource-Policy', 'cross-origin')
        .send({ error: 'image_unavailable' });
    }
  });
}
