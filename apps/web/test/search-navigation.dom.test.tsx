import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}

function installBrowserGlobals(dom: JSDOM) {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Node', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator },
    localStorage: { configurable: true, value: dom.window.localStorage },
    HTMLElement: { configurable: true, value: dom.window.HTMLElement },
    Node: { configurable: true, value: dom.window.Node },
    MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true, writable: true },
  });
  dom.window.matchMedia = ((query: string) => ({
    matches: query === '(prefers-color-scheme: dark)',
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  })) as typeof dom.window.matchMedia;
  dom.window.scrollTo = () => {};
  // JSDOM has no native camera/file picker. The test emits the browser's
  // file-input cancel event after the picker is "opened".
  const nativeClick = dom.window.HTMLInputElement.prototype.click;
  dom.window.HTMLInputElement.prototype.click = function () {
    if (this.type === 'file') return;
    nativeClick.call(this);
  };
  return () => {
    dom.window.HTMLInputElement.prototype.click = nativeClick;
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mountApp(document: Document): Promise<Root> {
  // Import React DOM and App only after installing JSDOM globals.
  const { createRoot } = await import('react-dom/client');
  const { default: App } = await import('../src/App');
  const root = createRoot(document.getElementById('root')!);
  await act(async () => { root.render(<App />); await turn(); await turn(); });
  return root;
}

test('photo picker cancellation keeps text search editable and results can return to recommendations', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/#home' });
  const restoreGlobals = installBrowserGlobals(dom);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/features')) throw new Error('feature status temporarily unavailable');
    if (url.endsWith('/api/marketplaces')) return jsonResponse({ searchable: [] });
    if (url.endsWith('/api/search/jobs')) return new Response(JSON.stringify({ error: 'Job API not available in this fixture' }), { status: 404, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/search')) {
      return jsonResponse({
        mode: 'text',
        query: 'Кофемашина',
        offers: [{
          id: 'coffee-1', source: 'fixture-store', title: 'Кофемашина для дома',
          priceRub: 12990, url: 'https://shop.example/coffee', seller: null,
          inStock: true, observedAt: null, comparable: true, currencyExplicit: true,
        }],
        sourceOutcomes: [],
        complete: true,
        totalOffers: 1,
        warnings: [],
        checkedAt: '2026-12-26T17:00:00.000Z',
      });
    }
    throw new Error(`Unexpected test-only UI request: ${url}`);
  }) as typeof fetch;

  try {
    dom.window.localStorage.setItem('buywise-search-intro-v1', 'seen');
    const root = await mountApp(dom.window.document);
    await act(async () => { await turn(); await turn(); });

    const cameraButton = dom.window.document.querySelector<HTMLButtonElement>('.photo-search-button');
    assert.ok(cameraButton, 'photo search button should be visible');
    await act(async () => { cameraButton.click(); await turn(); });
    assert.ok(dom.window.document.querySelector('.photo-upload-dialog'), 'photo picker dialog should open');

    const makePhotoButton = [...dom.window.document.querySelectorAll<HTMLButtonElement>('.photo-upload-dialog button')]
      .find((button) => button.textContent?.includes('Сделать фото'));
    assert.ok(makePhotoButton, 'make photo action should be available');
    await act(async () => { makePhotoButton.click(); await turn(); });
    const cameraInput = [...dom.window.document.querySelectorAll<HTMLInputElement>('input[type="file"]')]
      .find((input) => input.hasAttribute('capture'));
    assert.ok(cameraInput, 'camera input should exist');
    await act(async () => { cameraInput.dispatchEvent(new dom.window.Event('cancel')); await turn(); });

    assert.equal(dom.window.document.querySelector('.photo-upload-dialog'), null, 'cancelling the camera picker should close the photo dialog');
    const searchInput = dom.window.document.querySelector<HTMLInputElement>('#product-search');
    assert.ok(searchInput, 'text search input should remain visible after returning from the camera');
    assert.equal(searchInput.disabled, false);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Кофемашина');
      searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await turn();
    });
    assert.equal(dom.window.document.querySelector<HTMLInputElement>('#product-search')?.value, 'Кофемашина');
    const submit = dom.window.document.querySelector<HTMLButtonElement>('.search-submit');
    assert.ok(submit, 'search submit button should be available');
    assert.equal(submit.disabled, false, 'typing after picker cancellation should enable text search');

    await act(async () => {
      submit.click();
      for (let attempt = 0; attempt < 20 && !dom.window.document.querySelector('#results'); attempt += 1) await turn();
    });
    assert.ok(dom.window.document.querySelector('#results'), `search results should render; alert: ${dom.window.document.querySelector('.inline-error')?.textContent ?? 'none'}`);

    const recommendationsButton = [...dom.window.document.querySelectorAll<HTMLButtonElement>('.results-heading-actions button')]
      .find((button) => button.textContent?.includes('К рекомендациям'));
    assert.ok(recommendationsButton, 'results should provide a direct return to recommendations');
    await act(async () => { recommendationsButton.click(); await turn(); await turn(); });
    assert.equal(dom.window.document.querySelector('#results'), null, 'returning to recommendations should hide search results');
    assert.ok(dom.window.document.querySelector('.discovery-feed'), 'the recommendations feed should be visible again');
  } finally {
    globalThis.fetch = originalFetch;
    restoreGlobals();
    dom.window.close();
  }
});
