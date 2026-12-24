# Stage 17-B1 — локальная среда BUYWISE ↔ MCP

**Дата:** 2026-12-23 UTC
**Режим:** только проверка локальной готовности и статический аудит. Реальные marketplace, production, Render и внешние MCP endpoints не вызывались. MCP/API процессы не запускались; токены, `.env`, cookies и иные секреты не читались.
**Итог:** **NOT READY** — связка не создана, так как безопасную изоляцию и Python 3.12 в этой среде подтвердить не удалось.

## 1. Состояние на входе

Проверено до изменений:

- branch: `arena/463b9ee0-buywise`;
- HEAD: `46115cd98c9d8c84ea9b1b8d3315ffaad41f193b`;
- PR #3: открыт, опубликованный head совпадал с HEAD; merge не выполнялся;
- upstream submodule `vendor/ru-marketplace-mcp`: gitlink и checkout `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` (`v3.1.1`), URL — `https://github.com/NEK360/ru-marketplace-mcp.git`;
- Stage 17-B0 report существует и отслеживается Git: `docs/reports/STAGE_17_B0_TEST_ENVIRONMENT_READINESS.md`;
- текущие на тот момент PR checks — `verify`, `gitleaks` и upstream offline tests — `pass` на входном HEAD;
- рабочее дерево уже содержало modified/untracked файлы. Они не удалялись и не менялись в ходе этой проверки.

### Сохранённая исходная грязь рабочего дерева

До этого этапа присутствовали modified-файлы: `apps/api/src/search/pipeline.ts`, `apps/api/test/mcp-currency-provenance.integration.ts`, `apps/api/test/search.test.ts`, `apps/mobile/src/features/results/ResultScreens.tsx`, `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`, `apps/web/src/App.tsx`, `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`.

Также уже были untracked: `apps/api/test/search-pipeline-benchmark.test.ts`, `apps/mobile/dist-export/`, отчёты Stage 9/10/12/16 и `docs/reports/STAGE_17_CONTROLLED_SOURCE_CONNECTIVITY.md`, `scripts/__pycache__/`, `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `tests/`. Они сохранены как есть и в изменения Stage 17-B1 не включались.

## 2. Инструменты и безопасная попытка подготовки

| Инструмент | Обнаружено |
|---|---|
| Python | `python3` — 3.11.2; `python3.12` отсутствует. Upstream `pyproject.toml` требует Python `>=3.12`. |
| uv | Изначально отсутствовал. Для изолированной проверки был временно установлен uv 0.14.0 из официального PyPI в отдельный каталог под `/tmp`; установка Python 3.12 через него остановилась на ошибке TLS `UnknownIssuer` при загрузке официального python-build-standalone с GitHub. |
| Docker / Compose | `docker`, `docker-compose`, Compose plugin и Docker socket недоступны. |
| Network namespace | `unshare -n` завершился `Operation not permitted`; эффективные Linux capabilities отсутствуют. `bwrap`, Firejail и Podman не найдены. Пользовательский systemd bus недоступен. |
| Node/npm | Node `v22.22.3`, npm `10.9.8`; корневой `node_modules` уже существует. |
| Chrome/Chromium | Не найдены. Для перечисления MCP tools и локального API status CDP не нужен, поэтому Chrome не устанавливался. |

TLS-проверку не отключал, сертификаты не обходил, `trusted-host` не задавал. Не использовал неподтверждённые бинарные источники. Временный каталог с bootstrap-файлами, созданный только этой попыткой, удалён; установка не меняла Python, uv, submodule или зависимости проекта. `uv sync`, установка Python 3.12 и upstream dependencies не состоялись.

## 3. Архитектура и статические проверки

Предполагаемая non-production схема, если блокеры будут устранены:

1. BUYWISE API — отдельный Node process на loopback, с тестовым `MCP_URL`, отдельным временным test token и test tenant; без production `.env` или production URL.
2. Upstream `compare-mcp` — отдельный процесс из закреплённого submodule, Python 3.12 и зависимости строго по upstream lockfile; HTTP MCP на loopback `/mcp`, с тестовым bearer token и одним test tenant.
3. Изолированные временные HOME/cache/log directories; тестовый секрет генерируется вне Git и не печатается.
4. CDP не поднимать для initialize/tools/list и API `/healthz`/`/api/status`: эти проверки не требуют браузера. Если позднее появится отдельная разрешённая CDP-проверка, нужен dedicated пустой профиль и закрытый CDP endpoint.

Статический просмотр кода подтвердил:

- API берёт адрес/авторизацию/tenant из `MCP_URL`, `MCP_HTTP_AUTH_TOKEN`, `MCP_HTTP_TENANT_ID`; MCP клиент передаёт `Authorization: Bearer ...` и `X-MCP-Tenant`.
- `GET /healthz` отвечает только о состоянии процесса API. `GET /api/status` устанавливает MCP-соединение и запрашивает список tools; он не вызывает source tool. `GET /api/marketplaces` вызывает `compare_sources`.
- В pinned upstream `compare_sources` только читает локальные `SEARCHABLE`/registry/category metadata и формирует результат; в просмотренной реализации нет вызова source adapters. Поэтому этот конкретный tool статически выглядит пригодным для capability inventory, но runtime-вызов в этом этапе не делался.
- Upstream middleware сверяет bearer token и настроенный tenant ID для каждого HTTP запроса; mismatch отклоняется. Один process/profile соответствует одному tenant.
- Upstream по умолчанию слушает `127.0.0.1`; `MCP_HTTP_HOST` и port/path конфигурируемы. Bind на loopback ограничивает входящие подключения этой машины, но сам по себе не является egress firewall или сетевым namespace.

Это анализ реализации, не подтверждение поведения работающей связки: MCP не был установлен или запущен.

## 4. Runtime/protocol/auth/isolation результаты

Ниже перечислены проверки, которые **не выполнены**; статус нельзя трактовать как PASS:

| Проверка | Результат | Причина |
|---|---|---|
| Запуск pinned upstream MCP и доступность `/mcp` | Не выполнено | Нет Python 3.12; безопасная установка остановлена на TLS `UnknownIssuer`. |
| MCP `initialize`, `tools/list`, схемы | Не выполнено | Для protocol client/server нужны Python 3.12 и установленные upstream dependencies. |
| Нет auth / неверный bearer / верный bearer | Не выполнено | MCP process не запускался; тестовый credential не создавался. |
| Верный/неверный tenant | Не выполнено | Runtime middleware не проверялся. Tenant в upstream статически single-tenant. |
| Некорректный JSON-RPC и неизвестный tool | Не выполнено | Нет работающего MCP endpoint. |
| API `/healthz`, `/api/status`, API→MCP auth, timeout/unavailable | Не выполнено | API и MCP не запускались. `/api/status` изучен только статически. |
| Входящая сетевой bind-проверка и доступность порта извне | Не выполнено | Порт не открывался. Loopback bind можно настроить, но независимая сеть/namespace отсутствует. |
| Egress isolation от магазинов и production | **Не подтверждено** | Нельзя создать network namespace, Docker private network или локальный egress deny policy с доступными правами. Не проверялась доступность внешних адресов и не делались внешние запросы. |
| CDP/пустой browser profile | Не выполнялось | Для безопасного MCP protocol smoke test не требуется; Chrome отсутствует. |
| Проверка секретов в логах и HTTP-ответах | Не выполнялась | Секреты и процессы не создавались. В Git diff этого этапа нет credentials. |

Ни один marketplace adapter, `compare_prices`, `compare_from_url`, `compare_basket`, search endpoint или production/Render/MCP endpoint не вызывался. Ни CDP, ни браузерный профиль, ни тестовый порт, ни persistent процесс не создавались.

## 5. Почему связку нельзя признать безопасной

В этой среде отсутствует способ доказуемо запретить сетевой egress локальным процессам к production и магазинам: контейнерный runtime отсутствует, создание network namespace запрещено правами, а альтернативные sandbox tools не установлены. Loopback-only bind защищает от входящих подключений снаружи, но не блокирует исходящие подключения MCP/API. Одного обещания не вызывать search tools недостаточно, чтобы назвать созданную среду изолированной.

Отдельно отсутствует Python 3.12. Попытка получить его через официальный uv installer не прошла проверку TLS сертификата. Выполнять insecure retry запрещено и не предпринималось. Даже устранение Python-зависимости само по себе не решит блокер egress isolation.

## 6. Credentials, CDP и security gates

- Не читались файлы `.env`, значения переменных окружения, production secrets, cookies, browser profiles или персональные данные.
- Не использовались ранее раскрытый MCP token либо production credentials. Ротация ранее раскрытого токена остаётся неизвестной и не проверялась; никакие production действия не совершались.
- Тестовый bearer token/tenant не создавались, потому что runtime не поднимался.
- Нет изменений production-конфигурации, DNS, secrets, SEARCHABLE или upstream submodule.
- CDP sidecar не нужен для MCP `initialize`/`tools/list`; Chrome не установлен, сайт не открывался. Browser Worker не создавался.
- Секретных файлов, профилей, логов и временных test processes не оставлено. Временный bootstrap-каталог удалён.

## 7. Команды воспроизведения и остановки

На текущем HEAD воспроизводимая команда запуска отсутствует: зависимости MCP не установлены, API↔MCP smoke tests не создавались, процессов нет. Предлагать запуск `uv sync` или API без работающего Python 3.12 и egress isolation небезопасно для критерия этого этапа.

Для следующей попытки нужны одновременно:

1. Одобренный источник доверенного Python 3.12 и uv с корректной цепочкой TLS, либо предварительно предоставленный безопасный локальный toolchain.
2. Docker/Compose с рабочим daemon и private network **или** эквивалентный network namespace/egress firewall, который можно проверить и который блокирует внешний трафик, кроме необходимых dev package registries до запуска теста.
3. Временные отдельные test HOME/cache/log directories и только новые локальные test credentials; production `.env` не копировать и не открывать.
4. После изоляции — loopback MCP/API, только initialize/tools/list и безопасные status checks, тест неверной/верной auth и tenant, проверка логов, затем проверяемый teardown созданных процессов/каталогов.

В этом этапе безопасная команда teardown не нужна: ничего постоянного не создавалось. Повторять установку с отключённой TLS-проверкой нельзя.

## 8. Git и итог

Ветка, PR и pinned upstream на старте соответствовали актуальному состоянию; ожидаемые в задании старые HEAD/SHA сверены с фактическими. Для Stage 17-B1 подготовлен только этот отчёт. Все ранее существовавшие modified/untracked файлы оставлены вне индекса и не затронуты.

**Статус Stage 17-B1: NOT READY.** Локальная non-production связка API ↔ MCP не создана; auth, tenant, protocol и изоляция не проверены в runtime. Главные блокеры — отсутствующий Python 3.12 с недоступным TLS-валидным способом установки и отсутствие привилегий/инструментов для проверяемого egress/network isolation. Это не разрешение на Stage 17-B или live marketplace testing. Требуется остановиться до устранения блокеров и отдельного согласования следующего этапа.
