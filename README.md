# BUYWISE

Независимый shopping agent для российского рынка: обычный поисковый запрос → извлечение простых ограничений → реальный MCP `compare_prices` → цены, продавцы, ссылки и статусы источников. Много-магазинная корзина использует `compare_basket` исходного проекта и показывает варианты покупки в одном магазине или с разделением на несколько. BUYWISE не подставляет демонстрационные предложения и не считает неизвестную доставку бесплатной.

## Структура и интеграция

- `apps/web` — адаптивное React/Vite-приложение, статический SPA/PWA build для отдельного сайта; `VITE_API_BASE_URL` задаёт публичный HTTPS API-origin или same-host путь `/api` на этапе сборки (без секрета); пустое значение оставляет same-origin маршруты.
- `apps/api` — Fastify API, ограничение частоты запросов, CSP/security headers, валидация ввода, соединение с MCP, PostgreSQL и Redis.
- `apps/mobile` — нативное React Native/Expo-приложение (iOS/Android, без WebView): дизайн-система Palette A в светлой и тёмной темах, Liquid Glass с fallback, все четыре режима поиска через BUYWISE API (текст/фото/ссылка/артикул; доступность решает серверная конфигурация — без MCP/vision-ключа приложение честно показывает ошибку, а не фиктивные результаты), локальные избранное/корзина/история. Архитектура и ограничения: [`docs/architecture/MOBILE_ARCHITECTURE.md`](docs/architecture/MOBILE_ARCHITECTURE.md).
- `vendor/ru-marketplace-mcp` — закреплённый git submodule исходного MIT-проекта [ru-marketplace-mcp](https://github.com/Vladimir-Human/ru-marketplace-mcp); лицензия и все интеграции/источники остаются в upstream, файлы не копируются и не модифицируются.
- `docker-compose.yml` — API + MCP + PostgreSQL + Redis; MCP/DB/Redis не публикуют порты на хост, API доступен только через loopback для TLS reverse proxy.

Upstream README и `docs/TOOLS.ru.md` описывают 51 площадку, 123 инструмента и разные классы источников: анонимный HTTP, гибридные и Chrome CDP. Наличие интеграции в исходном проекте **не означает**, что она доступна на конкретном сервере. HTTP/CDP могут блокироваться площадкой; Chrome CDP требует отдельно поднятого защищённого браузерного worker и здесь не включён. MCP `compare_prices` возвращает `source_outcomes`, частичные результаты не скрываются. Используются инструменты `compare_prices`, `compare_basket` профиля upstream `compare-mcp`.

## Быстрый локальный запуск

Требования: Node.js 22+, npm 10+, Docker Engine и Docker Compose v2. Для live marketplace-поиска и production Compose нужны Docker-образы; без MCP API честно сообщит, что источники не настроены. Склонируйте с upstream submodule:

```bash
git clone --recurse-submodules https://github.com/NEK360/BUYWISE.git
cd BUYWISE
# Для уже скачанного checkout: git submodule update --init --recursive
```

```bash
cp .env.example .env
# Сгенерируйте три независимых секрета, например: openssl rand -hex 32
# Заполните MCP_HTTP_AUTH_TOKEN, POSTGRES_PASSWORD и REDIS_PASSWORD.
# Токен MCP нужно установить одинаковым у API и MCP; Compose передаёт его обоим сервисам.
docker compose up --build -d
```

Веб-интерфейс и API отдаются одним production-сервисом на `http://127.0.0.1:3001`. Для локальной разработки:

```bash
npm install
npm run dev
```

Vite будет доступен на `http://localhost:5173`, API — на `http://localhost:3001`. Настройте секреты MCP в окружении API и поднимите отдельный upstream MCP endpoint для поиска.

Проверки:

```bash
curl -sS http://127.0.0.1:3001/healthz
curl -sS http://127.0.0.1:3001/api/status
npm test
npm run build
npm run typecheck:mobile # TypeScript мобильного приложения
```

`/healthz` — liveness API, `/api/status` — проверка соединений (не проверка доступности каждого магазина). API ограничивает частоту `/api/search` и `/api/basket/compare`. Не публикуйте MCP-порт; используйте TLS reverse proxy перед API, firewall, секреты хостинга и резервное копирование volumes. Если TLS-proxy работает не на loopback, укажите узкий `TRUST_PROXY` (IP/CIDR proxy), не `*`. Список `WEB_ORIGINS` нужен только при cross-origin запросах; не указывайте произвольные сайты.

## Production / развёртывание

Стек готов к самостоятельному развёртыванию на Docker-хосте или платформе, поддерживающей Docker Compose: PostgreSQL 17, Redis 7 с паролем и AOF, upstream MCP-контейнер, Node API/собранный frontend. Compose публикует только API на `127.0.0.1`; подключите существующий reverse proxy к порту (по умолчанию 3001) с HTTPS и публичным доменом. Данные базы и Redis находятся в именованных volumes.

В репозитории не обнаружено настроенного публичного хостинга, DNS, TLS-сертификата или сервера. Публикация публичного домена требует от владельца Docker-хоста/облачного ресурса, DNS и TLS/reverse-proxy; без этих доступов запуск контейнеров локально не создаёт публичный сайт. CI проверяет сборку и тесты, но автоматический production deploy не привязан к неподтверждённой инфраструктуре или секретам.

## Backend на Render Free (подготовка, Stage 4.2)

`Dockerfile.backend` собирает один контейнер «BUYWISE API + upstream MCP»
(MCP только на loopback, без Chrome/Postgres/Redis), `render.yaml` —
Blueprint бесплатного сервиса Render в Frankfurt без платёжной карты.
Деплой не выполнялся: инструкция ручного деплоя владельцем, локальный
запуск и честные ограничения — в [`deployment/backend/README.md`](deployment/backend/README.md)
и [`docs/architecture/FREE_BACKEND_HOSTING.md`](docs/architecture/FREE_BACKEND_HOSTING.md).

## Статический frontend на Hostiman

`apps/web` собирается в самостоятельные статические файлы; Hostiman нужен только для готового `apps/web/dist`, Node/Python/БД там не запускаются. Инструкция публикации, `.htaccess` для SPA/CSP и пример публичной API-origin переменной: [`deployment/hostiman/README.md`](deployment/hostiman/README.md). Build добавляет PWA manifest, иконки, offline shell и generated `.htaccess`; service worker никогда не кэширует `/api/*` или цены. Загружать нужно в отдельный BUYWISE document root, не в VB STORE. Hostiman credentials, BUYWISE domain/DNS и API origin не предоставлены — публикация не выполнялась.

Важно: сейчас PostgreSQL и Redis проверяются health/status API и разворачиваются с персистентными volumes; профиль пользователя, история запросов и корзины намеренно не сохраняются в БД — корзина живёт в localStorage браузера. Очередей/воркеров пока нет.

## Асинхронные задания поиска

`POST /api/search/jobs` создаёт задание в process-local `JobStore` API (`Map`, TTL 10 минут, максимум 200 записей). Отключение вкладки или временный обрыв polling не отменяют уже запущенное серверное задание: клиент может продолжить опрос того же `job_id`, пока работает тот же процесс API.

Ограничение: `JobStore` не является постоянным хранилищем. Перезапуск или замена процесса API удаляет незавершённые задания и сохранённые результаты; повторный polling после этого вернёт `job_not_found`, и поиск придётся отправить заново. Это относится и к Preview deployment. Отдельная PostgreSQL-backed реализация требует доступной БД и настройки подключения; она не включена и не provisioned в текущем Render Preview. Не считать устойчивость после перезапуска API подтверждённой.

## Публичные ошибки API

Для ошибок вызова upstream MCP поле `code` сохраняет стабильное публичное значение `marketplace_unavailable`; уточнённая причина передаётся отдельно в необязательном `reasonCode` (в `sourceOutcomes` upstream-причина `reason_code` нормализуется в `reasonCode`). Это правило действует для синхронного HTTP-поиска, ошибок асинхронных job и сравнения корзины. Старые клиенты, которые читают только `code`, остаются совместимы.

HTTP-статус отражает тип сбоя: `503` — транспортное соединение с MCP недоступно/оборвалось; `504` — внутренний вызов MCP превысил timeout; `502` — DNS-ошибка или удалённый MCP вернул ошибку вызова. Перегрузка очереди (`search_busy`) и ненастроенный MCP (`mcp_not_configured`) остаются отдельными публичными кодами. Ранее общий MCP-сбой поиска возвращался как `502`; разделение 503/504 уточняет причину, при этом публичный `code` не меняется. Web polling повторяет временные HTTP 5xx; mobile сохраняет HTTP status, стабильный `code` и необязательный `reasonCode`.

## Browser Worker: ресурсные лимиты и CI

Для изменений Browser Worker CI запускает два отдельных профиля:

- **2 GiB / 1 vCPU** — обязательный блокирующий Capacity smoke. Проверяются headed Chromium, Xvfb, x11vnc, websockify/noVNC, CDP, UID/environment isolation, защищённый доступ, два независимых параллельных MCP-поиска, контролируемый Chromium crash, остановка старого Worker, повторный запуск того же контейнера и два последовательных реальных 49-source поиска после восстановления.
- **512 MiB / 1 vCPU** — диагностический, неблокирующий smoke. Он продолжает запускаться и сохраняет полный артефакт; неудача не блокирует PR, но отображается в step summary и GitHub warning с `oom_kill`. Это не PASS и не рекомендация использовать 512 MiB для полноценного headed Browser Worker.

Контрольное измерение на HEAD `5050ae970d8596b820775125fd7e0c36661bac38` (29 декабря 2026):

- 2 GiB: Capacity smoke завершился PASS; после Chromium recovery и двух полных поисков cgroup `memory.peak = 948170752 B`, `oom_kill = 0`, Docker restart count `0`; контейнер завершился штатно с exit code `0`.
- 512 MiB: диагностический smoke завершился FAIL; peak достиг `536870912 B`, `oom_kill = 3`; Chromium исчез ещё до контролируемого crash при двух параллельных поисках.

Успешные Capacity проверки подтверждают работоспособность Worker и recovery на тестовом профиле 2 GiB, но не гарантируют доступность каждого магазина: в post-recovery запросах было `49/49` вызовов и `49/49` outcome-записей при `complete = false` из-за блокировок, таймаутов и parser errors. Registered/searchable не равнозначно фактически работающему источнику. Render/Production этим CI не изменяется.

RAM comparison выполняется на Base SHA и точном optimized SHA в трёх независимых контейнерных повторах каждой версии. В обеих сборках одинаковые Docker limits (2 GiB / 1 CPU), Python/Chromium runtime, renderer limit, source timeout, набор из 49 источников и все явно заданные env vars. **Это explicit concurrency override comparison, а не сравнение native defaults.** Оба образа (Base `f512b6e` и optimized) применяют один и тот же патч `apply-browser-worker-optimizations.py` в `Dockerfile.backend`, поэтому их native default одинаковый — 4 (читается из каждого image и записывается в `source-concurrency-defaults.txt`). Upstream `ru-marketplace-mcp` `ea295dab` сам по себе определяет 16, но эта сборка в эксперименте не используется. Поэтому эксперимент задаёт явный `BUYWISE_MAX_CONCURRENT_SOURCES`: Base = 16, optimized = 4. Фактически применённое значение читается из runtime-события `compare.source_concurrency_configured` каждого контейнера (`observed_runtime_source_concurrency`) и сверяется с override; native default, explicit override и observed значение записываются в JSON раздельно. Исторического baseline-коммита, который одновременно имеет native default 16 и браузерный runtime (Chromium), в истории нет: Режим `BROWSER_WORKER_ONLY` появляется в `4ae55aa`, но Chromium в образ `Dockerfile.backend` впервые добавлен только в `f512b6e`, который уже содержит патч; в более ранних коммитах браузерный runtime не запускается. Поэтому результат нельзя использовать как доказательство снижения памяти между штатными версиями. `BROWSER_AUTH_URL` передаётся только Base-контейнеру: `f512b6e` требует его в browser-worker режиме, но читает только в `proxy_pass` маршрутов `/_browser_auth` и `/_browser_ticket_auth`. Значение benchmark-only (`https://127.0.0.1:9`, закрытый loopback-порт), ни один запрос benchmark эти маршруты не вызывает. Optimized Worker этот параметр не читает. Benchmark не проверяет browser authentication. При неготовности контейнера скрипт сохраняет полный лог (с маскировкой секретов), inspect-состояние и классификацию (`missing_environment`, `configuration_error`, `chromium_cdp_startup_failure`, `mcp_startup_failure`, `other_startup_failure`, `healthcheck_timeout`, `oom_or_restart`), выводит в Actions log только безопасный фрагмент и останавливает эксперимент; `startup-failure-summary.json` помечает результат как невалидный. Разница внутреннего source fan-out является самой оптимизацией, которую измеряет paired-сценарий; количество внешних независимых MCP-запросов одинаково. На каждом повторе последовательно выполняются два полных 49-source поиска, затем два независимых MCP sessions запускают ещё два полных поиска одновременно (`смартфоны` и `ноутбуки`). Сравниваются cgroup `memory.peak`, средний `memory.current` во время фаз, OOM, CPU, время ответов, offers/source outcomes и примерно секундные максимумы RSS Python/Chromium/renderer. Сэмплер сам находится в контейнере и исключается из RSS Python; его одинаковый фиксированный overhead остаётся внутри cgroup на обеих версиях.

Crash/recovery проверяется отдельным обязательным Capacity smoke для целевого optimized Worker. Base SHA содержит старый supervisor: он проверяет доступность CDP и завершает Worker при потере браузера, но не содержит in-place Chromium restart. Поэтому recovery не притворяется парной метрикой Base-vs-optimized RAM: функциональный recovery proof относится к optimized, а RAM сравнение использует одинаковую нагрузку до аварии.
## Как трактуются данные

- Парсер извлекает бюджет и словарь поддерживаемых брендов — это локальные правила, не подключённая LLM.
- Каталог/сравнение всегда идут через upstream MCP. Если MCP недоступен, интерфейс показывает ошибку, а не фиктивные цены.
- Применяется сравнение `cheapest_comparable` upstream; текстовое сопоставление BUYWISE дополнительно не выдаёт похожие названия за подтверждённую одинаковую модель.
- Корзина считает только суммы, сообщённые MCP. Неизвестные доставка, минимальный заказ и сборы исключены и явно помечены как неизвестные.
- Источник может не передать время проверки или наличие; поля остаются неизвестными, не синтезируются.
- По умолчанию не используются CDP-сессии: подключайте их только отдельно, изолированно и после аудита безопасности браузера.

## Тесты и лицензии

`npm test` — unit-тесты парсинга ограничений и нормализации предложений (api+web), а также 66 тестов мобильного приложения (токены/контраст, группировка, мапперы, хранилище, сторы, экраны); `npm run build` — TypeScript API + frontend. Аудит CI скоуплен на поддеревья api+web; транзитивные рекомендации build-time зависимостей Expo/Jest — см. `MOBILE_ARCHITECTURE.md`. Полный тест live-магазинов требует работающего MCP, сетевого выхода с хоста и отдельной проверки каждого источника. Лицензия upstream MIT доступна в `vendor/ru-marketplace-mcp/LICENSE`; см. также `LICENSE-NOTICE.md` и условия магазинов.
