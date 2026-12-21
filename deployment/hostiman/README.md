# BUYWISE static frontend on Hostiman

This directory is **BUYWISE-only** deployment material. The generated files are for a dedicated BUYWISE site/document root. Do not upload into, edit, or replace the VB STORE document root.

Hostiman is used only for static frontend files. Node, Fastify, Python/MCP, PostgreSQL, Redis and workers must run elsewhere. Hostiman panel access and hosting configuration have not been verified in this task.

## API topology decision

**Preferred: separate HTTPS API origin (`https://api.buywise.ru`).** Hostiman only needs to serve the static SPA over HTTPS; it does not need to proxy API traffic. The API must be deployed on an independently managed server/reverse proxy with DNS and a valid TLS certificate. Browser calls are cross-origin, so configure all of the following:

- Build-time `VITE_API_BASE_URL=https://api.buywise.ru` (public URL only; never a token/password). The static build writes this origin into its generated CSP `connect-src` and frontend bundle.
- API `WEB_ORIGINS` set to the **exact frontend origin**, e.g. `https://<actual-buywise-host>` (scheme + host + optional port, no path). Do not guess the final frontend hostname. The API CORS response must allow that exact origin for `GET`, `POST`, and `OPTIONS`; credentials are not used.
- DNS for `api.buywise.ru` pointed to the API ingress and HTTPS/TLS enabled there. This is not verified or configured here; do not publish until the owner provisions it.

**Alternative: same-origin `/api/*`.** This avoids browser CORS because frontend and API share the same origin, and CSP can stay same-origin. But the web tier must route `/api/*` to the API service. This requires a reverse proxy such as Apache `mod_proxy`/`ProxyPass` or an Nginx proxy, connectivity from the web tier to the backend, path/host forwarding, and an HTTPS frontend origin. The `.htaccess` SPA fallback in this package does **not** proxy requests. Hostiman's support for reverse-proxy directives, required modules, and backend reachability is unconfirmed; verify it with Hostiman before choosing this design. Do not assume ordinary shared static hosting supports it.

| Concern | Separate API origin (preferred) | Same-origin reverse proxy |
|---|---|---|
| Hostiman requirement | Static files + HTTPS | Static files + HTTPS **and** configured proxy routing |
| API location | Public HTTPS host such as `api.buywise.ru` | Any reachable backend behind `/api/*` |
| Browser CORS | Exact frontend origin in API `WEB_ORIGINS` | Not needed for same-origin requests |
| Frontend CSP | Build allows API origin via `VITE_API_BASE_URL` | `'self'` only (or same-host `/api`) |
| Hostiman support | No proxy support required | Must be confirmed; not confirmed here |

## Build and package

Use Node 22+ and npm 10+ on a workstation or CI; Node is not required on Hostiman. The example production-intended build below uses the API hostname proposed for this project, but DNS, TLS, API health, and CORS are **not verified**. The output is not a claim that the endpoint is live.

```sh
npm ci
VITE_API_BASE_URL=https://api.buywise.ru npm run build --workspace @buywise/web
rm -f deployment/hostiman/buywise-frontend.zip
(cd apps/web/dist && zip -r ../../../deployment/hostiman/buywise-frontend.zip .)
sha256sum deployment/hostiman/buywise-frontend.zip
```

To build against a different real HTTPS API origin, set `VITE_API_BASE_URL` to that origin before the build. The build accepts HTTPS origin with optional exact `/api` suffix and rejects credentials, query, fragment, HTTP, and other paths. `VITE_API_BASE_URL` is compiled into public JavaScript; it must never contain secrets. The tracked `frontend.env.example` names the proposed API host, not a credential.

The generated package is `deployment/hostiman/buywise-frontend.zip`, also published as a downloadable GitHub Actions artifact named `buywise-hostiman-frontend-<commit-sha>` (14-day retention) after CI succeeds. The ZIP root contains `index.html`, hidden `.htaccess`, hashed JS/CSS, `manifest.webmanifest`, `sw.js`, and `icons/`. The archive is excluded from Git intentionally. Use the per-commit artifact or the separately supplied ZIP; regenerate it after changing API origin or frontend code.

## Upload, verify, and rollback

1. In ISPmanager create/select the dedicated BUYWISE website and its own document root. Confirm its hostname and root are not VB STORE's.
2. Configure the actual frontend domain and active HTTPS certificate. Separately configure and test API DNS/HTTPS and the exact CORS allowlist before expecting live search.
3. Before replacing anything, download a complete backup of the current BUYWISE document root (including hidden files) outside the live web root and record its date/release. If this is a new empty site, note that no previous release exists.
4. Upload `deployment/hostiman/buywise-frontend.zip` through ISPmanager's archive manager or SFTP. Extract the **contents** into the BUYWISE document root so `index.html` and `.htaccess` are directly at its root, not nested inside `dist/`. Preserve `assets/`, `icons/`, and hidden `.htaccess`. Never extract into VB STORE.
5. Confirm the hosting configuration permits the `.htaccess` overrides used here (`mod_rewrite`, `mod_headers`, `mod_expires`, `mod_mime`). If any directive causes HTTP 500, restore the backup first; then adjust only the BUYWISE site's configuration through ISPmanager/Hostiman support.
6. Verify `/`, `/manifest.webmanifest`, `/sw.js`, a deep app route such as `/search/example`, and an actual API request over HTTPS. Inspect browser Network and Console for the request to `https://api.buywise.ru`, CSP errors, CORS response headers, and valid API status. The deep route should return the SPA shell. DevTools → Application can verify PWA registration. The service worker caches static app-shell/assets only and bypasses `/api/*` and `/healthz`; it does not cache prices.
7. Roll back by removing the failed release from the BUYWISE document root and restoring the saved full backup, including hidden files and directory structure; alternatively switch back to the prior release if the panel supports release directories. Recheck `/` and API routing over HTTPS. Keep the backup until the replacement is accepted. Never restore files to or change the VB STORE root.

No Hostiman upload, DNS change, API deployment, domain/TLS validation, or public availability check was performed. Do not publish until those owner-controlled prerequisites are ready.
