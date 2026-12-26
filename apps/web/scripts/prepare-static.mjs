import { access, copyFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '../../..');
const apiOriginInput = (process.env.VITE_API_BASE_URL ?? '').trim();
let apiOrigin = '';

if (apiOriginInput) {
  let parsed;
  try {
    parsed = new URL(apiOriginInput);
  } catch {
    throw new Error('VITE_API_BASE_URL must be a public HTTPS API URL, for example https://api.example.com or https://example.com/api.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !['/', '/api'].includes(parsed.pathname) || parsed.search || parsed.hash) {
    throw new Error('VITE_API_BASE_URL must be an HTTPS origin with an optional /api path (no credentials, query, or fragment).');
  }
  apiOrigin = parsed.origin;
}

const connectSource = apiOrigin ? `'self' ${apiOrigin}` : "'self'";
const template = await readFile(resolve(repositoryRoot, 'deployment/hostiman/.htaccess.template'), 'utf8');
const htaccess = template.replace('__BUYWISE_CONNECT_SRC__', connectSource);
if (htaccess.includes('__BUYWISE_CONNECT_SRC__')) throw new Error('Failed to render the Hostiman CSP template.');

const distDirectory = resolve(scriptDirectory, '../dist');
await writeFile(resolve(distDirectory, '.htaccess'), htaccess);
await copyFile(resolve(scriptDirectory, '../public/sw.js'), resolve(distDirectory, 'sw.js'));
for (const path of [
  'index.html', '.htaccess', 'manifest.webmanifest', 'site.webmanifest', 'sw.js',
  'favicon.svg', 'favicon-96x96.png', 'favicon.ico', 'apple-touch-icon.png',
  'web-app-manifest-192x192.png', 'web-app-manifest-512x512.png', 'buywise-cat.gif',
  'icons/buywise.svg', 'icons/buywise-192.png', 'icons/buywise-512.png',
]) {
  await access(resolve(distDirectory, path));
}
if (htaccess.includes('__BUYWISE_CONNECT_SRC__')) throw new Error('Hostiman CSP placeholder was not replaced.');
console.log(`Hostiman static output verified. API origin: ${apiOrigin || '(same-origin)'}`);
