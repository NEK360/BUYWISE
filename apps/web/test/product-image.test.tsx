import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { ProductImage } from '../src/ProductImage';
import { productImageGalleryUrls, productImageUrls } from '../src/productImages';
import type { Offer } from '../src/types';

const base: Offer = { id: 'p1', source: 'fixture', title: 'Товар из теста', priceRub: 100, url: null, seller: null, inStock: true, observedAt: null, comparable: false, currencyExplicit: true };

function browser() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/' });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator }, HTMLElement: { configurable: true, value: dom.window.HTMLElement },
    Node: { configurable: true, value: dom.window.Node }, MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true, writable: true },
  });
  const restore = () => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  };
  return { dom, restore };
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount(dom: JSDOM, offer: Offer, props: Partial<React.ComponentProps<typeof ProductImage>> = {}) {
  const root: Root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => { root.render(<ProductImage offer={offer} {...props} />); await turn(); });
  return root;
}

test('normalizes all photo candidates, removes duplicates, empty strings, unsafe schemes, and URL credentials', () => {
  assert.deepEqual(productImageUrls({
    imageUrl: ' https://cdn.example/one.jpg ',
    images: ['https://cdn.example/one.jpg', '', 'http://cdn.example/no.jpg', 'javascript:alert(1)', 'https://user:pass@cdn.example/private.jpg', 'https://cdn.example/two.jpg'],
  }), ['https://cdn.example/one.jpg', 'https://cdn.example/two.jpg']);
});

test('does not expose Yandex optimize fallback as a duplicate gallery photo', () => {
  const original = 'https://avatars.mds.yandex.net/get-mpic/123/image-hash/orig';
  const next = 'https://avatars.mds.yandex.net/get-mpic/123/second-image/orig';
  assert.deepEqual(productImageGalleryUrls({ imageUrl: original, images: [next] }), [original, next]);
  assert.deepEqual(productImageGalleryUrls({
    imageUrl: 'https://avatars.mds.yandex.net/get-mpic/123/image-hash/optimize',
    images: [],
  }), ['https://avatars.mds.yandex.net/get-mpic/123/image-hash/optimize']);
});

test('adds Yandex optimize rendition after the original image as a fallback', () => {
  const original = 'https://avatars.mds.yandex.net/get-mpic/123/image-hash/orig';
  assert.deepEqual(productImageUrls({ imageUrl: original, images: [] }), [
    original,
    'https://avatars.mds.yandex.net/get-mpic/123/image-hash/optimize',
  ]);
  assert.deepEqual(productImageUrls({
    imageUrl: 'https://cdn.example/image/orig',
    images: [],
  }), ['https://cdn.example/image/orig']);
});

test('uses the first image, retries the next valid image on error, and reports loaded state with title alt', async () => {
  const { dom, restore } = browser();
  const states: string[] = [];
  try {
    const root = await mount(dom, { ...base, imageUrl: 'https://cdn.example/broken.jpg', images: ['https://cdn.example/working.jpg'] }, { onAvailabilityChange: (state) => states.push(state) });
    let image = dom.window.document.querySelector('img')!;
    assert.equal(image.getAttribute('src'), 'https://cdn.example/broken.jpg');
    assert.equal(image.getAttribute('alt'), base.title);
    assert.equal(image.getAttribute('loading'), 'lazy');
    assert.equal(image.getAttribute('decoding'), 'async');
    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
    image = dom.window.document.querySelector('img')!;
    assert.equal(image.getAttribute('src'), 'https://cdn.example/working.jpg');
    await act(async () => { image.dispatchEvent(new dom.window.Event('load')); await turn(); });
    assert.deepEqual(states, ['loaded']);
    assert.equal(dom.window.document.querySelector('[role="img"]'), null);
    await act(async () => root.unmount());
  } finally { restore(); }
});

test('shows an honest unavailable-photo placeholder after all URLs fail and when no image exists', async () => {
  const { dom, restore } = browser();
  const states: string[] = [];
  try {
    const root = await mount(dom, { ...base, imageUrl: 'https://cdn.example/a.jpg', images: ['https://cdn.example/b.jpg'] }, { onAvailabilityChange: (state) => states.push(state) });
    await act(async () => { dom.window.document.querySelector('img')!.dispatchEvent(new dom.window.Event('error')); await turn(); });
    await act(async () => { dom.window.document.querySelector('img')!.dispatchEvent(new dom.window.Event('error')); await turn(); });
    assert.equal(dom.window.document.querySelector('img'), null);
    assert.match(dom.window.document.body.textContent ?? '', /Извините, фото не загрузилось/);
    assert.deepEqual(states, ['unavailable']);
    await act(async () => root.unmount());

    const emptyRoot = await mount(dom, base);
    assert.equal(dom.window.document.querySelector('img'), null);
    assert.match(dom.window.document.body.textContent ?? '', /Извините, фото не загрузилось/);
    await act(async () => emptyRoot.unmount());
  } finally { restore(); }
});

test('Yandex Market CDN images retry with origin-only referrer and then the optimize rendition', async () => {
  const { dom, restore } = browser();
  try {
    const imageUrl = 'https://avatars.mds.yandex.net/get-mpic/16334235/2a0000019ef4d84383b977b567ce574dd4ff/orig';
    const optimizedUrl = 'https://avatars.mds.yandex.net/get-mpic/16334235/2a0000019ef4d84383b977b567ce574dd4ff/optimize';
    const root = await mount(dom, { ...base, source: 'yandex_market', imageUrl });
    let image = dom.window.document.querySelector('img')!;
    const firstAttempt = image;
    assert.equal(image.getAttribute('src'), imageUrl);
    assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');

    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
    image = dom.window.document.querySelector('img')!;
    assert.notEqual(image, firstAttempt, 'remount the image so the browser performs a new request with the fallback policy');
    assert.equal(image.getAttribute('src'), imageUrl, 'retry the original URL with only the site origin as Referer');
    assert.equal(image.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');

    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
    image = dom.window.document.querySelector('img')!;
    assert.equal(image.getAttribute('src'), optimizedUrl, 'try Yandex documented optimize rendition after original fails');
    assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');

    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
    image = dom.window.document.querySelector('img')!;
    assert.equal(image.getAttribute('src'), optimizedUrl);
    assert.equal(image.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');

    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
    assert.equal(dom.window.document.querySelector('img'), null, 'show the unavailable placeholder after both renditions fail safely');
    assert.match(dom.window.document.body.textContent ?? '', /Извините, фото не загрузилось/);
    await act(async () => root.unmount());
  } finally { restore(); }
});

test('an interactive image uses a keyboard-operable button and opens its own offer independently of adjacent controls', async () => {
  const { dom, restore } = browser();
  let opened = 0;
  try {
    const root = await mount(dom, { ...base, imageUrl: 'https://cdn.example/item.jpg' }, { interactive: true, onClick: () => opened += 1 });
    const button = dom.window.document.querySelector<HTMLButtonElement>('.product-image-trigger');
    assert.ok(button);
    assert.equal(button.getAttribute('aria-label'), `Открыть карточку товара: ${base.title}`);
    await act(async () => button.click());
    assert.equal(opened, 1);
    await act(async () => root.unmount());
  } finally { restore(); }
});

test('desktop, mobile, cart and detail photo frames remain square and use contain instead of crop', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.offer-media\{[^}]*aspect-ratio:1\/1/);
  assert.match(css, /@media\(max-width:760px\)\{[\s\S]*?\.offer-media\{[^}]*aspect-ratio:1\/1/);
  assert.match(css, /\.detail-image\{[^}]*aspect-ratio:1\/1/);
  assert.match(css, /\.cart-thumbnail\{[^}]*aspect-ratio:1\/1/);
  assert.match(css, /\.product-image-frame>img,\.product-image-trigger>img\{[^}]*object-fit:contain/);
});
