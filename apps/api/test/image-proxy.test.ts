import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { fetchAllowedImage, parseAllowedImageUrl, registerImageProxy } from '../src/image-proxy.js';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

function fixtureServer(fetcher: typeof fetch = fetch) {
  const app = Fastify();
  registerImageProxy(app, fetcher);
  return app;
}

test('allowlist accepts known marketplace image hosts and rejects arbitrary, unsafe and credentialed URLs', () => {
  assert.equal(parseAllowedImageUrl('https://avatars.mds.yandex.net/get-mpic/123/orig')?.hostname, 'avatars.mds.yandex.net');
  assert.equal(parseAllowedImageUrl('https://cdn.kns.ru/catalog/item.webp')?.hostname, 'cdn.kns.ru');
  assert.equal(parseAllowedImageUrl('https://content.img-gorod.ru/products/cover.jpg')?.hostname, 'content.img-gorod.ru');
  assert.equal(parseAllowedImageUrl('http://www.regard.ru/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://example.com/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://regard.ru.evil.example/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://user:pass@www.regard.ru/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://127.0.0.1/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://www.regard.ru:8443/image.jpg'), null);
  assert.equal(parseAllowedImageUrl('https://www.regard.ru./image.jpg'), null);
});

test('API returns verified image bytes with browser cache and cross-origin resource headers', async () => {
  let requested = '';
  const fetcher: typeof fetch = async (input) => {
    requested = String(input);
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const app = fixtureServer(fetcher);
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/image?url=${encodeURIComponent('https://www.regard.ru/cache/photo/123')}`,
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'image/png');
    assert.match(String(response.headers['cache-control']), /max-age=86400/u);
    assert.equal(response.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(response.rawPayload, PNG);
    assert.equal(requested, 'https://www.regard.ru/cache/photo/123');
  } finally {
    await app.close();
  }
});

test('a blocked CDN request retries once with only the CDN origin as Referer', async () => {
  const referers: Array<string | null> = [];
  const fetcher: typeof fetch = async (_input, init) => {
    referers.push(new Headers(init?.headers).get('referer'));
    if (referers.length === 1) return new Response(null, { status: 403 });
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const image = await fetchAllowedImage('https://avatars.mds.yandex.net/get-mpic/123/orig', fetcher);
  assert.deepEqual(referers, [null, 'https://market.yandex.ru/']);
  assert.deepEqual(image.bytes, PNG);
});

test('Chitai-gorod cover CDN retries blocked requests with the bookstore origin', async () => {
  const referers: Array<string | null> = [];
  const fetcher: typeof fetch = async (_input, init) => {
    referers.push(new Headers(init?.headers).get('referer'));
    if (referers.length === 1) return new Response(null, { status: 403 });
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const image = await fetchAllowedImage('https://content.img-gorod.ru/products/cover.jpg', fetcher);
  assert.deepEqual(referers, [null, 'https://www.chitai-gorod.ru/']);
  assert.deepEqual(image.bytes, PNG);
});

test('redirects are followed only when the destination remains on an approved HTTPS image host', async () => {
  const requested: string[] = [];
  const safeFetcher: typeof fetch = async (input) => {
    requested.push(String(input));
    if (requested.length === 1) return new Response(null, { status: 302, headers: { location: 'https://cdn.kns.ru/images/item.png' } });
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const image = await fetchAllowedImage('https://www.regard.ru/image/one', safeFetcher);
  assert.deepEqual(image.bytes, PNG);
  assert.deepEqual(requested, ['https://www.regard.ru/image/one', 'https://cdn.kns.ru/images/item.png']);

  const unsafeFetcher: typeof fetch = async () => new Response(null, {
    status: 302,
    headers: { location: 'https://example.com/steal' },
  });
  await assert.rejects(
    () => fetchAllowedImage('https://www.regard.ru/image/one', unsafeFetcher),
    /image_redirect_rejected/u,
  );
});

test('invalid media, SVG and oversized bodies are rejected', async () => {
  const htmlFetcher: typeof fetch = async () => new Response('<html>not an image</html>', {
    status: 200, headers: { 'content-type': 'text/html' },
  });
  await assert.rejects(() => fetchAllowedImage('https://www.regard.ru/image/one', htmlFetcher), /image_type_rejected/u);

  const svgFetcher: typeof fetch = async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
    status: 200, headers: { 'content-type': 'image/svg+xml' },
  });
  await assert.rejects(() => fetchAllowedImage('https://www.regard.ru/image/one', svgFetcher), /image_type_rejected/u);

  const largeFetcher: typeof fetch = async () => new Response(null, {
    status: 200, headers: { 'content-type': 'image/png', 'content-length': String(4 * 1024 * 1024 + 1) },
  });
  await assert.rejects(() => fetchAllowedImage('https://www.regard.ru/image/one', largeFetcher), /image_too_large/u);
});

test('the route refuses unapproved URLs without performing an outbound request', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const app = fixtureServer(fetcher);
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/image?url=${encodeURIComponent('https://attacker.example/file.png')}`,
    });
    assert.equal(response.statusCode, 400);
    assert.equal(calls, 0);
    assert.deepEqual(response.json(), { error: 'image_unavailable' });
  } finally {
    await app.close();
  }
});
