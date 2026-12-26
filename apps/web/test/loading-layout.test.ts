import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('loading copy gets its own flexible column next to a fixed-size cat animation', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.loading-state\s*>\s*\.loading-icon\s*\{[^}]*flex:\s*0 0 88px !important/);
  assert.match(css, /\.loading-state\s*>\s*div\s*\{[^}]*flex:\s*1 1 0;[^}]*min-width:\s*0/);
  assert.match(css, /\.loading-state\s*>\s*div\s*>\s*span\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /@media\s*\(max-width:\s*480px\)[\s\S]*?\.loading-state\s*>\s*\.loading-icon\s*\{[^}]*flex-basis:\s*72px !important/);
});


test('mobile cart keeps the photo left and the buy action below the title in the right column', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.cart-line\s*>\s*\.cart-product-cell\s*>\s*\.cart-thumb-wrap\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*1\s*\/\s*span\s*2/);
  assert.match(css, /\.cart-line\s*>\s*\.cart-product-cell\s*>\s*\.cart-product-copy\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1/);
  assert.match(css, /\.cart-line\s*>\s*\.cart-buy-action\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*2/);
  assert.match(css, /\.cart-line\s*>\s*\.remove-line\s*\{[^}]*position:\s*absolute;[^}]*top:\s*7px;[^}]*right:\s*7px/);
});
