import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const manifest = readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8');

test('header and footer use the previous light/dark BUYWISE app icons instead of the old symbol', () => {
  assert.equal((app.match(/src="\/icons\/buywise-light\.png"/g) ?? []).length, 2);
  assert.equal((app.match(/src="\/icons\/buywise-dark\.png"/g) ?? []).length, 2);
  assert.doesNotMatch(app, /brand-symbol/);
  assert.match(css, /\.brand-icon\{[^}]*border-radius:10px/);
  assert.match(css, /\.footer-brand \.brand-icon\{[^}]*border-radius:8px/);
  assert.match(css, /:root\[data-theme='light'\] \.brand-icon-light\{display:block\}/);
  assert.match(css, /:root\[data-theme='light'\] \.brand-icon-dark\{display:none\}/);
});

test('browser and installed-web shortcuts reference the repository favicon assets', () => {
  assert.match(index, /rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"/);
  assert.match(index, /rel="icon" type="image\/png" sizes="96x96" href="\/favicon-96x96\.png"/);
  assert.match(index, /rel="shortcut icon" href="\/favicon\.ico"/);
  assert.match(index, /rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png"/);
  assert.match(manifest, /"src": "\/icons\/buywise-light\.png"/);
  assert.match(manifest, /"src": "\/icons\/buywise-dark\.png"/);
});
