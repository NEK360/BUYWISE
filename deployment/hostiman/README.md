# BUYWISE static frontend on Hostiman

This directory is **BUYWISE-only** deployment material. Build output comes from `apps/web/dist`; it must go into the document root of a separate BUYWISE site in ISPmanager. Do not upload into, edit, or replace the VB STORE document root.

Hostiman serves only the generated static files. Node, Fastify, Python/MCP, PostgreSQL, Redis and workers stay off Hostiman.

## Build for the public API

The frontend is a Vite static SPA. Build it on a workstation or CI with Node 22+ and npm 10+; Node is not required on Hostiman.

```sh
cp deployment/hostiman/frontend.env.example .env.hostiman
# Edit .env.hostiman and set VITE_API_BASE_URL to the public HTTPS API ORIGIN.
# Example form: https://api.your-domain.example (no path, credentials or secrets).
set -a
. ./.env.hostiman
set +a
npm ci
npm run build --workspace @buywise/web
```

The distributable is `apps/web/dist/`. It contains the generated HTML, hashed JS/CSS, PWA manifest/icons, service worker and a generated `.htaccess`. The build rejects a non-HTTPS API URL. `VITE_API_BASE_URL` is public configuration embedded in client JavaScript; never put tokens/passwords in it.

If the API is exposed under a separate origin, set its server-side `WEB_ORIGINS` to the exact HTTPS origin of the BUYWISE Hostiman website (scheme + host + optional port, no path). The generated `.htaccess` `connect-src` policy includes only the configured API origin. The API CORS allowlist and static CSP must both match. If the API is instead reverse-proxied under the frontend's own origin, leave `VITE_API_BASE_URL` empty and route `/api/*` to Fastify; the CSP will permit same-origin requests only.

## Upload and verify

1. In ISPmanager create/select the dedicated BUYWISE website and its own document root. Confirm this is not VB STORE's root.
2. Configure a domain and an active HTTPS certificate in the hosting panel before advertising the site.
3. Upload the **contents** of `apps/web/dist/` (including the hidden `.htaccess`) to the BUYWISE document root. Preserve the directory tree, including `assets/` and `icons/`.
4. Confirm Apache permits `.htaccess` overrides for `mod_rewrite`, `mod_headers`, `mod_expires` and `mod_mime`. If the host rejects a directive with HTTP 500, remove/adjust only that directive through ISPmanager or Hostiman support; do not edit VB STORE.
5. Open `/`, `/manifest.webmanifest`, `/sw.js`, an app route such as `/search/example`, and browser DevTools → Application → Manifest/Service Worker. `/search/example` should fall back to `index.html`. The service worker caches only the static app shell/assets; it explicitly bypasses `/api/*` and `/healthz`, so offline mode never displays cached/stale prices.
6. Check browser Network for API requests going to the configured API origin, and confirm the API's CORS response includes the exact frontend origin. A missing/invalid API appears as a real connection error, not sample offers.

Hostiman panel access, the BUYWISE domain/DNS, SSL activation, and a real API origin have not been provided, so no files have been uploaded and no public URL is claimed here.
