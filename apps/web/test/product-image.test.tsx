import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { ProductImage } from '../src/ProductImage';
import { productImageGalleryUrls, productImageIdentity, productImageUrls } from '../src/productImages';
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

test('tries Yandex CDN renditions without adding duplicate gallery photos', () => {
  const original = 'https://avatars.mds.yandex.net/get-mpic/123/image-hash/orig';
  const base = 'https://avatars.mds.yandex.net/get-mpic/123/image-hash';
  const variants = ['/orig', '/optimize', '/x1200', '/x300', '/x160'].map((suffix) => base + suffix);
  const next = 'https://avatars.mds.yandex.net/get-mpic/123/second-image/orig';

  assert.deepEqual(productImageUrls({ imageUrl: original, images: [] }), variants);
  assert.deepEqual(productImageGalleryUrls({ imageUrl: original, images: [next] }), [original, next]);
  assert.deepEqual(variants.map(productImageIdentity), Array(5).fill(base));
  assert.deepEqual(productImageUrls({
    imageUrl: 'https://cdn.example/image/orig',
    images: [],
  }), ['https://cdn.example/image/orig']);
  assert.deepEqual(productImageUrls({
    imageUrl: 'https://avatars.mds.yandex.net/get-mpic/123/image-hash/custom-size',
    images: [],
  }), ['https://avatars.mds.yandex.net/get-mpic/123/image-hash/custom-size']);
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

test('Yandex Market CDN images try each rendition with both safe referrer policies', async () => {
  const { dom, restore } = browser();
  try {
    const baseUrl = 'https://avatars.mds.yandex.net/get-mpic/16334235/2a0000019ef4d84383b977b567ce574dd4ff';
    const renditions = ['/orig', '/optimize', '/x1200', '/x300', '/x160'].map((suffix) => baseUrl + suffix);
    const root = await mount(dom, { ...base, source: 'yandex_market', imageUrl: renditions[0] });

    let image = dom.window.document.querySelector('img')!;
    assert.equal(image.getAttribute('src'), renditions[0]);
    assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');

    for (const [index, rendition] of renditions.entries()) {
      if (index > 0) {
        image = dom.window.document.querySelector('img')!;
        assert.equal(image.getAttribute('src'), rendition, 'advance to the next Yandex rendition');
        assert.equal(image.getAttribute('referrerpolicy'), 'no-referrer');
      }
      const firstAttempt = image;
      await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
      image = dom.window.document.querySelector('img')!;
      assert.notEqual(image, firstAttempt, 'remount so the browser sends a new request');
      assert.equal(image.getAttribute('src'), rendition);
      assert.equal(image.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');

      await act(async () => { image.dispatchEvent(new dom.window.Event('error')); await turn(); });
      if (index < renditions.length - 1) {
        image = dom.window.document.querySelector('img')!;
        assert.equal(image.getAttribute('src'), renditions[index + 1]);
      } else {
        assert.equal(dom.window.document.querySelector('img'), null);
        assert.match(dom.window.document.body.textContent ?? '', /Извините, фото не загрузилось/);
      }
    }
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
