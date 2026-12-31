# BUYWISE backend — Render Free

Dockerfile.backend собирает один контейнер. Публичный вход — только Nginx на
0.0.0.0:$PORT; внутренние компоненты слушают loopback:

- BUYWISE API (Node 22): 127.0.0.1:3001.
- upstream ru-marketplace-mcp (Python 3.12): 127.0.0.1:8000/mcp.
- Chromium CDP: 127.0.0.1:9222.
- VNC и websockify: 127.0.0.1:5900 и 127.0.0.1:6080.

CDP, VNC и MCP не публикуются наружу. Nginx проксирует API и, при включённом
браузере, отдаёт noVNC по /browser/ только после HTTP Basic Auth.

## Пользователи и экспериментальный режим Chromium

API и MCP запускаются от отдельного системного пользователя buywise.
Chromium, Xvfb, x11vnc и websockify запускаются от отдельного
buywise-browser. Браузеру передаётся очищенное окружение: в нём нет
MCP_HTTP_AUTH_TOKEN, MCP_HTTP_TENANT_ID или пароля доступа к noVNC.
Его профиль и X11 cookie находятся в закрытом домашнем каталоге
/home/buywise-browser; пользователь API не может читать этот каталог.
Xvfb использует cookie-аутентификацию, а не открытый режим -ac.

**Важное ограничение безопасности:** Render Free запрещает Chromium создавать
namespace, необходимые для штатного sandbox. В экспериментальном режиме
Chromium запускается с --no-sandbox. Это отключает встроенную изоляцию
рендереров Chromium и слабее обычного sandbox. Отдельный UID, отдельный
профиль, чистое окружение, закрытый X11, удалённый setuid-флаг у
неиспользуемого chrome-sandbox helper и no-new-privs для браузерного UID уменьшают
последствия, но не восстанавливают sandbox и не делают этот режим
эквивалентным штатной безопасной конфигурации браузера. Отдельные UID не
создают отдельный network namespace: браузер и API всё ещё делят сетевое
пространство контейнера. Поэтому браузерный процесс может обращаться к
loopback-портам API/MCP, которые нужны ему для подключения к CDP и не
достигают изоляции отдельного контейнера. Это остаточный риск эксперимента.

MCP не запускает Chrome от имени API: его launcher намеренно отказывает в
повторном запуске. Если внешний Chromium, Xvfb или VNC-процесс падает,
супервизор завершает контейнер — платформа должна поднять его заново.
Так мы не допускаем тихий fallback к менее изолированному контексту API.

Пользователь входит в noVNC вручную и сам выполняет входы и CAPTCHA/challenge
на сайтах. Нет автоматического входа, обхода CAPTCHA/WAF, подмены браузерного
отпечатка или использования seller-only API. Сессия браузера эфемерна и может
потеряться при рестарте/пересборке. Пароль Basic Auth генерируется Render в
BROWSER_ACCESS_PASSWORD; не публикуйте его и не вставляйте в исходный код.

## Поиск и лимиты

В Blueprint включены 49 upstream-источников, у которых есть текстовый поиск.
Это не обещание, что все они отдают товары с датацентрового IP Render:
магазин может потребовать ручную авторизацию, challenge, вернуть 403 или
ограничить запросы. BUYWISE не подменяет недоступные ответы выдуманными ценами.
Для Wildberries используется публичный shopper API; seller API не вызывается.
При включённом браузере допускается предусмотренный upstream DOM/CDP fallback.

Для гостя действует общий жёсткий лимит: **10 поисков на один клиентский IP за
скользящие 24 часа**, независимо от типа поиска (текст, ссылка, SKU или фото).
Одновременно допускается не более двух поисков с одного IP. IP в Redis-ключе
хранится только в виде HMAC-псевдонима. При недоступности Redis
поиск отклоняется, а не переводится в безлимитный режим. Render Free Key Value
используется для общего лимита, но не гарантирует сохранность ключей при
перезапуске самого хранилища.

Поиск по фото остаётся бесплатным до отдельного решения владельца о смене
тарифа. Бесплатность интерфейса не означает, что распознавание уже настроено:
без VISION_API_KEY backend возвращает vision_not_configured (503).
Ключ и провайдера распознавания нужно настроить отдельно; изображения будут
передаваться выбранному провайдеру.

## Переменные окружения

| Переменная | Назначение | Секрет |
|---|---|---|
| MCP_HTTP_AUTH_TOKEN | Аутентификация API → MCP | да |
| MCP_HTTP_TENANT_ID | Изоляция tenant MCP | приватное значение |
| WEB_ORIGINS | Origin фронтенда Hostiman | нет |
| TRUST_PROXY | Учёт IP за Render proxy | нет |
| REDIS_URL | Render Key Value для общего гостевого лимита | да |
| GUEST_QUOTA_HMAC_SECRET | Псевдонимизация IP в Redis | да |
| BROWSER_ENABLED | Включить изолированный браузерный runtime | нет |
| BROWSER_ACCESS_PASSWORD | Basic Auth для noVNC | да |
| VISION_API_KEY | Внешнее распознавание фото | да, пока не настроен |

MCP_HTTP_AUTH_TOKEN, MCP_HTTP_TENANT_ID, WEB_ORIGINS задаются владельцем
в Render Dashboard. Redis и HMAC-секрет генерируются/подключаются Blueprint.
Никогда не коммитьте реальные ключи и пароли.

## Локальная сборка и smoke

Пример запуска API-only режима:

    docker build -f Dockerfile.backend -t buywise-backend .
    docker run --rm -p 10000:10000 \
      -e PORT=10000 \
      -e MCP_HTTP_AUTH_TOKEN="$(openssl rand -hex 32)" \
      -e MCP_HTTP_TENANT_ID=buywise-local \
      -e WEB_ORIGINS=https://example-frontend-origin \
      buywise-backend

Проверки Browser Worker в CI используют production-профиль
`BROWSER_WORKER_ONLY=true` (Node API не входит в cgroup Worker). Лимит Free
512 MiB / 0.1 CPU проверялся отдельно и не выдержал headed Chromium: live
browser fallback приводил к OOM даже с одним renderer. Поэтому capacity smoke
и отдельная Worker-only матрица запускаются с 2 GiB / 1 vCPU. Capacity smoke
проверяет 49 источников в реестре, последовательные live-запросы к WB,
Яндекс Маркету и DNS, ticket-auth для noVNC (401 без cookie, 200 с валидным
ticket), loopback CDP, разные UID браузера/MCP, отсутствие Node API и
ticket-signing секрета в Worker, приватность профиля/X11 cookie, отсутствие
внешних портов CDP/VNC и корректное завершение контейнера.

Дополнительная Worker-only матрица сравнивает `BUYWISE_MAX_CONCURRENT_SOURCES`
на уровнях 4/6/8 в одинаковом контейнере 2 GiB / 1 vCPU, с теми же headed
Chromium, Xvfb, x11vnc и websockify. Она записывает live-исходы источников,
пиковую память cgroup, OOM-kill и выборки RAM/CPU. Текущий дефолт лимита
источников — 4; `BUYWISE_MAX_CONCURRENT_SOURCES` может его переопределить.

Очередь browser admission классифицирует каждую операцию с учётом
центрального `mcp_core.sources.source_route()` и транспорта конкретного пути,
а не по наличию Playwright импорта в модуле. Поэтому один connector может иметь
разную классификацию для поиска и карточки: Yandex Eda search использует
HTTPS POST и не занимает browser slot, а Yandex Eda card получает данные через
Chrome CDP и занимает его. DNS search и card — CDP-only. WB search/card учитывают
`WB_TRANSPORT` и `WB_DOM_FALLBACK`; WB review endpoint остаётся HTTP-only.
HTTP-only операции не занимают browser slot; CDP-only и hybrid/fallback пути
занимают admission slot до получения общего source semaphore.

Ёмкость admission равна минимуму из `NavigationBudget.max_concurrent`
(по умолчанию 3) и `BUYWISE_MAX_CONCURRENT_SOURCES - 1` (не ниже 1), чтобы
оставлять один глобальный слот для HTTP-only работы. Это admission limit, а не
лимит страниц: `open_page()` создаёт принадлежащую запросу вкладку,
`NavigationBudget` ограничивает CDP-навигации глобально и отдельно на каждый
host. Коннекторы дополнительно сериализуют собственные операции: DNS, например,
использует `dns_connector.server._cdp_lock` вокруг `render_json()`. Отмена и
исключение освобождают admission и общий source slots через async context
managers.
Отсутствие OOM не означает, что магазины не вернули 403, rate-limit,
тайм-аут или parser drift.

Мониторинг памяти Browser Worker:

- Entrypoint пишет JSON-событие `buywise.memory_snapshot` после запуска и затем раз в 60 секунд.
- `cgroup_current_bytes`, `cgroup_peak_bytes`, `cgroup_limit_bytes` и `cgroup_oom_kill_count` относятся ко всему контейнеру; это основные поля для проверки приближения к OOM.
- `process_rss` содержит число процессов и сумму RSS в KiB отдельно для Chromium, Python/MCP, Node, Xvfb/VNC/websockify, Nginx и остальных процессов. Сумма RSS не равна потреблению контейнера и может учитывать общие страницы памяти более одного раза.
- Для вывода о пике используйте cgroup high-water mark или метрики Render, а не только отдельный RSS одного процесса. Обычные startup/idle snapshots не являются нагрузочным тестом. 
- `CHROME_RENDERER_PROCESS_LIMIT` ограничен значениями 1–4; default остаётся `2`. Уменьшение лимита может сократить число renderer-процессов, но способно повлиять на совместимость сложных сайтов; проверяйте его на живых источниках отдельно.

При локальном запуске без BROWSER_ENABLED=true браузерный runtime отключён.
Включать экспериментальный no-sandbox runtime следует только на хосте, где
контейнерный supervisor может создавать пользователей и сбрасывать UID.

## Split deployment: Render API + MWS Browser Worker (ticket contract)

Scope: this section documents the **source** contract only. It does not change
any Render service, environment variable, DNS record, firewall rule or MWS host.

### Why `BROWSER_AUTH_URL` is no longer used

The previous contract had the Worker call `BROWSER_AUTH_URL`
(`/api/internal/browser-auth` on the API). That route is intentionally private:
the public combined Nginx answers `/api/internal/*` with 404, and the MWS VM is
not on Render's private network. Pointing the Worker at the public Render URL
therefore fails, and publishing the route would expose an internal verifier.
The verifier also depends on the API's in-memory `JobStore`, so it cannot run on
the Worker without a different ticket design.

### Chosen design: Ed25519 tickets verified locally on the Worker

```text
Render API (signs)                         MWS Worker (verifies)
GET /api/search/jobs/:id/browser-access
  -> 302 https://<worker>/browser/access?ticket=v2.<payload>.<sig>
                                           Nginx /browser/access
                                             auth_request -> 127.0.0.1:3002/ticket
                                               (verify sig, aud, exp; consume jti once)
                                           Set-Cookie buywise_browser_access (HttpOnly)
                                           302 /browser/vnc.html
                                           /browser/* auth_request -> 127.0.0.1:3002/session
                                               (verify sig, aud, exp; no consume)
```

* Ticket = `v2.` + base64url(JSON claims) + `.` + base64url(Ed25519 signature).
  Claims: `iss=buywise-api`, `aud` = Worker origin, `kid` = key fingerprint,
  `sub` = job id, `iat`, `exp` (ms), `jti` (random, single use at exchange).
* Lifetime ≤ 5 minutes and never beyond the earliest live upstream handoff expiry.
* Only the **public** key is on the Worker. The private key lives only on Render
  as `BROWSER_TICKET_PRIVATE_KEY_B64`. `BROWSER_HANDOFF_TOKEN_SECRET` is not used
  and is not sent to the Worker.
* The verifier listens on `127.0.0.1:3002` only. Nothing is published, and the
  Worker exposes no new public route.
* Combined mode is unchanged: without `BROWSER_PUBLIC_URL` the API still issues
  the HMAC cookie and `/api/internal/browser-auth` stays protected (404 publicly).

### Trade-offs (accepted)

* Job cancellation or a restart of the API does not revoke an already issued
  ticket before its ≤5-minute expiry. The upstream retained page on the Worker
  still expires on its own handoff timer.
* The `jti` registry is a SQLite database on the Worker persistent state volume
  (`BROWSER_TICKET_REPLAY_DB=/var/lib/buywise-ticket/replay.sqlite`). A Worker
  restart does not clear it, so a replayed exchange ticket stays refused after
  container recreation. The retained browser state is still lost in the same
  restart, so no usable page survives.
* Cookie `Max-Age` is fixed at 300 seconds in Nginx; a shorter ticket simply fails
  verification after its own expiry.
* Nginx `limit_req` on `/browser/access` is keyed by the Caddy proxy address, so
  it is a global burst cap for the single operator page, not per-user.

### Environment variables

| Service | Variable | Value | Secret |
|---|---|---|---|
| Render API | `BROWSER_PUBLIC_URL` | `https://browser-worker.buy-wise.ru` (no path) | no |
| Render API | `BROWSER_TICKET_PRIVATE_KEY_B64` | base64 PKCS#8 DER of the Ed25519 private key, one line | **yes** |
| MWS Worker | `BROWSER_TICKET_PUBLIC_KEY_B64` | base64 SPKI DER of the matching public key, one line | no |
| MWS Worker | `BROWSER_TICKET_AUDIENCE` | `https://browser-worker.buy-wise.ru` (must equal the API's `BROWSER_PUBLIC_URL` origin) | no |
| MWS Worker | `BROWSER_WORKER_ONLY` | `true` | no |
| MWS Worker | `BROWSER_ENABLED` | `true` | no |

Generate a key pair once (store the private value only in the Render secret store):

```bash
openssl genpkey -algorithm ed25519 -outform DER | base64 -w0 > ticket-private.b64   # Render
openssl pkey -pubout -inform DER -outform DER < <(base64 -d ticket-private.b64) | base64 -w0   # MWS
```

Delete local `ticket-private.b64` after the Render secret is saved. Do not commit it.
Rotation: generate a new pair, deploy the new public key to the Worker first, then
switch the Render private key. Tickets signed by the old key fail with `key_id`
after the switch; they expire within 5 minutes anyway.

### Verification

`apps/api/test/browser-ticket.test.ts` covers valid, wrong-key, tampered, wrong
audience, expired, future-issued, over-long lifetime, malformed, wrong-issuer,
replayed exchange, registry capacity, and the verifier HTTP surface (405/404,
exchange path and duplicate-parameter rejection). `apps/api/test/browser-worker-split.test.ts`
checks the Nginx, supervisor, Compose and CI contract. These are offline tests;
they are not a substitute for a controlled MWS check.
