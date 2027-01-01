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

RAM comparison состоит из **двух отдельных экспериментов**. Они не заменяют друг друга, и результат одного нельзя выдавать за результат другого.

**A. Explicit concurrency override comparison** (`browser-worker-memory-comparison.yml`, `BENCHMARK_MODE=explicit_override`, поведение без изменений). Base `f512b6e` и optimized `1e192ab`. Оба образа уже содержат патч `apply-browser-worker-optimizations.py`, поэтому их native default одинаковый — 4. Workflow закрепляет пару полными SHA (`EXPLICIT_BASELINE_SHA`, `EXPLICIT_OPTIMIZED_SHA`), проверяет их до benchmark и не имеет запасного moving-branch варианта; harness берётся из той же ревизии, что и workflow. Эксперимент принудительно задаёт `BUYWISE_MAX_CONCURRENT_SOURCES`: Base = 16, optimized = 4, а фактическое значение проверяется по событию `compare.source_concurrency_configured`. **Это не сравнение native defaults и не доказательство снижения памяти между штатными версиями.**

**B. Native-default comparison** (`browser-worker-native-default-ram.yml`, `BENCHMARK_MODE=native_default`). Baseline — `dc3e6646b77a09c3668f1af18a22c7c48c05d9e1`: исторический коммит с Chromium, Xvfb, CDP и worker-only режимом, в котором upstream `ea295dab` работает с native default 16 и без патча concurrency. Optimized — `1e192abda54d6b45874eebf3af4bb31240d14956`, native default 4. `BUYWISE_MAX_CONCURRENT_SOURCES` не передаётся ни одному контейнеру. Перед запуском проверяется `docker inspect` (только имена env) и окружение живого процесса `compare-mcp`. Фактическое значение получается probe-функцией `_configured_source_concurrency()` в окружении этого процесса: это то же значение, которое задаёт семафор источников. Для optimized дополнительно требуется событие `compare.source_concurrency_configured`. Нативный baseline это событие не пишет, поэтому его отсутствие у baseline ожидаемо, а не ошибка. Значение, отличающееся от 16 или 4, даёт FAIL.

**Ограничение интерпретации B.** Это историческое end-to-end сравнение двух версий, а не эксперимент на одном параметре. Коммиты различаются не только concurrency: optimized дополнительно применяет `apply-browser-worker-optimizations.py` (браузерный лимитер `_browser_source_limiter` и `source_slot`) и `upstream-browser-worker-http-auth.patch` (MCP Bearer/tenant 401/403). Baseline `dc3e664` этого MCP-патча не содержит, поэтому его MCP не проверяет Bearer/tenant. Кроме того, в коммитах есть и другие различия. Поэтому разницу RAM нельзя приписывать только concurrency.

**Исправление.** В предыдущей версии этого README ошибочно утверждалось, что в истории нет коммита с Chromium и native concurrency 16. Это было неверно: `dc3e664` такой коммит, см. эксперимент B.

**Триггеры RAM-бенчмарков.** Оба RAM-workflow используют общую группу concurrency `browser-worker-ram-benchmarks` с `cancel-in-progress: false`. Поэтому два RAM-запуска (preflight или full, любой из двух workflow) не выполняются одновременно. Полный запуск никогда не стартует из-за изменения файлов:

| Событие | Native-default B (`browser-worker-native-default-ram.yml`) | Explicit-override A (`browser-worker-memory-comparison.yml`) |
|---|---|---|
| PR меняет shared harness `scripts/browser-worker-memory-comparison.sh`, `scripts/browser_worker_benchmark_diagnostics.py`, их тесты, `scripts/ram-run-mode.sh` или сам native workflow | **preflight** (без 49-source workload и без повторов) | не запускается |
| PR меняет `scripts/browser_worker_benchmark_status.py`, тесты статусов, e2e и shell-тесты harness, `scripts/test_ram_workflow_triggers.py` или explicit workflow `browser-worker-memory-comparison.yml` | **preflight** (без 49-source workload и без повторов) | не запускается |
| PR меняет `Dockerfile.backend`, `deployment/backend/**` или README | не запускается | не запускается |
| push, schedule | не запускается | не запускается |
| `workflow_dispatch`, `mode=preflight` или `mode` не задан | preflight | не запускается |
| `workflow_dispatch`, `mode=full` | **full** 3+3 | не запускается |
| `workflow_dispatch`, недопустимый `mode` | ошибка, ничего не запускается | — |
| `workflow_dispatch`, `confirm` = `RUN-EXPLICIT-49-SOURCE-RAM` | — | **полный explicit-override run** |
| `workflow_dispatch`, `confirm` пустой или другой | — | падает на первом шаге, до checkout и benchmark |

Правила: explicit-override 49-source benchmark больше не запускается автоматически ни по каким PR-путям; запускается только вручную с точным подтверждением. Native workflow выбирает режим в `scripts/ram-run-mode.sh` до любого checkout benchmark-версий. Preflight не выполняет 49-source workload: он запускает оба закреплённых образа, проверяет процесс MCP, один одиночный вызов `compare_prices` для `dns` (чтобы optimized выпустил событие concurrency) и штатно останавливает контейнеры. Статические тесты триггеров (`scripts/test_ram_workflow_triggers.py`) выполняются в CI на каждом PR и не запускают бенчмарк.

**Общие условия обоих экспериментов.** 49 источников, одинаковый запрос `смартфоны`, source timeout 20 с, Docker 2 GiB / 1 CPU, одинаковый renderer limit. На каждом повторе выполняются два последовательных полных поиска, затем два независимых MCP-поиска одновременно (`смартфоны` и `ноутбуки`). Три повтора на версию. Сравниваются cgroup `memory.peak`, средний и пиковый `memory.current`, CPU, RSS Python/Chromium/renderer (примерно секундная выборка), время каждого поиска, OOM и RestartCount, фактическая concurrency, offers, статусы всех 49 source outcomes и источники с нулевым результатом. Сэмплер работает внутри контейнера. Его RSS исключается из Python, а его фиксированный overhead одинаков для обеих версий.

**Auth-stub baseline (оба эксперимента).** `dc3e664` требует `BROWSER_AUTH_URL` в worker-only режиме, но использует его только в `proxy_pass` маршрутов `/_browser_auth` и `/_browser_ticket_auth`. Benchmark передаёт заглушку `https://127.0.0.1:9` только baseline. Ни один запрос benchmark не обращается к `/browser/access`, `/_browser_auth` или `/_browser_ticket_auth`, поэтому это не проверка browser authentication. Нагрузка идёт напрямую на `127.0.0.1:8000/mcp` внутри контейнера и не проходит через nginx.

**Диагностика.** При неготовности контейнера скрипт сохраняет полный лог, inspect-состояние и классификацию (`missing_environment`, `configuration_error`, `chromium_cdp_startup_failure`, `mcp_startup_failure`, `other_startup_failure`, `healthcheck_timeout`, `oom_or_restart`). В Actions log выводится только маскированный фрагмент, эксперимент останавливается, а `startup-failure-summary.json` помечает результат как невалидный. Сводка выставляет `comparison_valid: true` только если все шесть повторов прошли все проверки; иначе публикуются `validation_failures`.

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
