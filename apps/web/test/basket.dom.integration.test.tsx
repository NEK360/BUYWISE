import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import App from '../src/App';
import type { Offer } from '../src/types';

const itemA: Offer = { id: 'a', source: 'fixture-shop-a', title: 'Тестовая кофемашина', priceRub: 12000, url: 'https://fixture.invalid/a', seller: null, inStock: true, observedAt: null, comparable: true, currencyExplicit: true };
const itemB: Offer = { id: 'b', source: 'fixture-shop-b', title: 'Тестовый кофе', priceRub: 600, url: 'https://fixture.invalid/b', seller: null, inStock: null, observedAt: null, comparable: true, currencyExplicit: true };
const basketResponse = {
  result: {
    items: [
      { query: itemA.title, best_offer: { source: 'fixture-shop-a', title: itemA.title, price_rub: 12000, in_stock: true } },
      { query: itemB.title, best_offer: null, sources_failed: ['fixture-shop-b'] },
    ],
    split_basket_total_rub: 12000,
    split_complete: false,
    split_missing_items: [itemB.title],
    single_store_totals: [{ source: 'fixture-shop-a', complete_coverage: false, total_rub: 12000, matched_items: [itemA.title], missing_items: [itemB.title] }],
    warnings: ['partial:fixture-shop-b'],
  },
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function cartItem(offer: Offer, quantity = 1) {
  return { offer, quantity, addedAt: '2026-12-22T00:00:00.000Z' };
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
  dom.window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as typeof dom.window.matchMedia;
  dom.window.scrollTo = () => {};
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
function compareButton(document: Document): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('button.compare-button');
  assert.ok(button instanceof document.defaultView!.HTMLButtonElement, 'compare button should be available');
  return button;
}

async function mountApp(document: Document): Promise<Root> {
  const root = createRoot(document.getElementById('root')!);
  await act(async () => { root.render(<App />); await turn(); });
  return root;
}

test('synthetic DOM end-to-end: compare, duplicate quantity guard, error recovery, stale-response rejection and cart persistence', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/#cart' });
  const restoreGlobals = installBrowserGlobals(dom);
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; body?: Record<string, unknown>; signal?: AbortSignal }> = [];
  let compareResponse: (request: { url: string; body?: Record<string, unknown>; signal?: AbortSignal }) => Promise<Response> = async () => jsonResponse(basketResponse);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/status')) return jsonResponse({ status: 'ok', services: { api: 'ready', compare: 'ready' } });
    if (url.endsWith('/api/features')) return jsonResponse({ features: { photo_search: { available: false } } });
    if (url.endsWith('/api/basket/compare')) {
      const request = { url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>, signal: init?.signal as AbortSignal | undefined };
      requests.push(request);
      return compareResponse(request);
    }
    throw new Error(`Unexpected test-only UI request: ${url}`);
  }) as typeof fetch;

  try {
    dom.window.localStorage.setItem('buywise-cart-v2', JSON.stringify([]));
    dom.window.localStorage.setItem('buywise-favorites-v1', JSON.stringify([itemA, itemB]));
    const root = await mountApp(dom.window.document);

    // Add two fixture offers through the real browser UI before comparing.
    await act(async () => {
      const favoritesNav = [...dom.window.document.querySelectorAll('.header-nav-actions button')].find((button) => button.textContent?.trim().startsWith('Избранное'));
      assert.ok(favoritesNav);
      favoritesNav.click();
      await turn();
      for (const offer of [itemA, itemB]) {
        const card = [...dom.window.document.querySelectorAll('article.offer-card')].find((node) => node.textContent?.includes(offer.title));
        assert.ok(card);
        card.querySelector<HTMLButtonElement>('.card-cart-fab')!.click();
        await turn();
      }
      const cartNav = [...dom.window.document.querySelectorAll('.header-nav-actions button')].find((button) => button.textContent?.trim().startsWith('Корзина'));
      assert.ok(cartNav);
      cartNav.click();
      await turn();
    });
    assert.equal(JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]').length, 2);

    // Scenario 1 + 4 + 5 + 6 + 7 + 10: real React UI sends two distinct names,
    // renders the controlled partial response, and does not invent delivery/fees/final total.
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.equal(requests.length, 1, 'one UI action should create one HTTP request');
    assert.deepEqual(requests[0]?.body?.items, [itemA.title, itemB.title]);
    assert.match(dom.window.document.body.textContent ?? '', /Не найдены: Тестовый кофе/);
    assert.match(dom.window.document.body.textContent ?? '', /Частичное покрытие/);
    assert.match(dom.window.document.body.textContent ?? '', /partial:fixture-shop-b/);
    assert.match(dom.window.document.body.textContent ?? '', /Доставка и дополнительные сборы неизвестны/);
    assert.match(dom.window.document.body.textContent ?? '', /не подтверждена/);
    assert.equal(dom.window.localStorage.getItem('buywise-cart-v2') !== null, true);

    // Scenario 2: add the same saved real-offer object again through the Add-to-cart UI.
    await act(async () => {
      const favoritesNav = [...dom.window.document.querySelectorAll('.header-nav-actions button')].find((button) => button.textContent?.trim().startsWith('Избранное'));
      assert.ok(favoritesNav);
      favoritesNav.click();
      await turn();
      const addAgain = dom.window.document.querySelector<HTMLButtonElement>('.card-cart-fab');
      assert.ok(addAgain);
      addAgain.click();
      await turn();
      const cartNav = [...dom.window.document.querySelectorAll('.header-nav-actions button')].find((button) => button.textContent?.trim().startsWith('Корзина'));
      assert.ok(cartNav);
      cartNav.click();
      await turn();
    });
    const repeatedLine = [...dom.window.document.querySelectorAll('article.cart-line')].find((line) => line.textContent?.includes(itemA.title));
    assert.ok(repeatedLine, 'the original saved listing remains in the cart');
    assert.equal(JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]').find((entry: { offer: Offer }) => entry.offer.id === itemA.id)?.quantity, 1);
    assert.ok(repeatedLine.querySelector('.quantity-control'), 'cart rows expose a local quantity control');
    assert.ok(repeatedLine.querySelector('.line-total'), 'cart row displays the quantity-dependent line total');
    assert.ok(repeatedLine.querySelector('.cart-buy-action .cart-buy-link'), 'the buy action stays available');

    // Quantity is local; compare_basket itself remains one unit per distinct title.
    const increase = repeatedLine.querySelector<HTMLButtonElement>('button[aria-label^="Увеличить количество"]');
    assert.ok(increase);
    await act(async () => { increase.click(); await turn(); });
    assert.equal(JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]').find((entry: { offer: Offer }) => entry.offer.id === itemA.id)?.quantity, 2);
    assert.equal(compareButton(dom.window.document).disabled, true, 'comparison must not pretend to compare two units as one');
    assert.match(dom.window.document.body.textContent ?? '', /не поддерживает количество больше одной единицы/i);
    const decrease = repeatedLine.querySelector<HTMLButtonElement>('button[aria-label^="Уменьшить количество"]');
    assert.ok(decrease);
    await act(async () => { decrease.click(); await turn(); });
    assert.equal(JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]').find((entry: { offer: Offer }) => entry.offer.id === itemA.id)?.quantity, 1);
    assert.equal(compareButton(dom.window.document).disabled, false);

    // A duplicate Add-to-cart action is idempotent and a one-unit-per-title basket remains comparable.
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.equal(requests.length, 2, 'the duplicate listing remains a single cart item and comparison proceeds');
    assert.match(dom.window.document.body.textContent ?? '', /Частичное покрытие/);

    // Scenario 8: API failure is visible and does not remove the saved items.
    compareResponse = async () => jsonResponse({ error: 'fixture API failure', code: 'marketplace_unavailable' }, 502);
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /fixture API failure/);
    assert.match(dom.window.localStorage.getItem('buywise-cart-v2') ?? '', /Тестовый кофе/);
    compareResponse = async () => jsonResponse({ error: 'Too many requests', code: 'rate_limit_exceeded' }, 429);
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /Слишком много запросов на сравнение корзины/i);
    assert.match(dom.window.localStorage.getItem('buywise-cart-v2') ?? '', /Тестовый кофе/);
    compareResponse = async () => { throw new DOMException('Request timed out', 'TimeoutError'); };
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /не ответил вовремя/i);
    assert.match(dom.window.localStorage.getItem('buywise-cart-v2') ?? '', /Тестовый кофе/);
    compareResponse = async () => { throw new TypeError('fetch failed'); };
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /Нет связи с сервисом сравнения/);
    compareResponse = async () => jsonResponse({ result: 'not-an-object' });
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /некорректный ответ сравнения/i);
    compareResponse = async () => jsonResponse({ result: { items: [{ query: itemA.title, best_offer: { title: itemA.title, price_rub: 12000 } }], split_basket_total_rub: 12000 } });
    await act(async () => { compareButton(dom.window.document).click(); await turn(); await turn(); });
    assert.match(dom.window.document.body.textContent ?? '', /Ответ сервиса сравнения/);

    // Scenario 9: changing the cart aborts and invalidates an in-flight response;
    // stale results must never be shown for the changed cart.
    let resolveDelayed!: (response: Response) => void;
    compareResponse = () => new Promise<Response>((resolve) => { resolveDelayed = resolve; });
    await act(async () => { compareButton(dom.window.document).click(); compareButton(dom.window.document).click(); await turn(); });
    assert.equal(requests.length, 9, 'rapid repeated clicks must not create concurrent duplicate requests');
    assert.equal(compareButton(dom.window.document).disabled, true, 'loading state disables the compare control');
    const buyAction = dom.window.document.querySelector<HTMLAnchorElement>(`article.cart-line .cart-buy-action a.cart-buy-link`);
    assert.ok(buyAction);
    buyAction.focus();
    assert.equal(dom.window.document.activeElement, buyAction, 'buy action remains keyboard-focusable');
    await act(async () => {
      const remove = dom.window.document.querySelector<HTMLButtonElement>(`button[aria-label="Удалить ${itemB.title}"]`);
      assert.ok(remove);
      remove.click();
      await turn();
    });
    resolveDelayed(jsonResponse({ result: { items: [{ query: 'STALE RESULT', best_offer: { title: 'STALE RESULT', price_rub: 1 } }], split_basket_total_rub: 1, split_complete: true } }));
    await act(async () => { await turn(); await turn(); });
    assert.doesNotMatch(dom.window.document.body.textContent ?? '', /STALE RESULT/);
    assert.doesNotMatch(dom.window.document.body.textContent ?? '', /Тестовый кофе/);
    assert.match(dom.window.localStorage.getItem('buywise-cart-v2') ?? '', /Тестовая кофемашина/);

    await act(async () => { root.unmount(); });
    const reloadedRoot = await mountApp(dom.window.document);
    assert.match(dom.window.document.body.textContent ?? '', /Тестовая кофемашина/);
    assert.doesNotMatch(dom.window.document.body.textContent ?? '', /Тестовый кофе/);
    await act(async () => { reloadedRoot.unmount(); });
  } finally {
    globalThis.fetch = originalFetch;
    restoreGlobals();
    dom.window.close();
  }
});
