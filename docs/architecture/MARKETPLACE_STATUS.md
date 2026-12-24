# Статус маркетплейсов: что реально поддерживает upstream и что проверено

> Историческая сводка Stage 5.1: для текущего состояния ветки, Stage 9.1 CI и безопасного smoke test см. [`../reports/STAGE_9_1_FINAL_VALIDATION.md`](../reports/STAGE_9_1_FINAL_VALIDATION.md). Сохранённые production-наблюдения ниже не переинтерпретированы как новые ответы.

Последнее обновление исторической сводки: 2026-12-22 (Stage 5.1).

**Честное резюме проверки:** backend развёрнут на Render Free (Stage 4.2),
production-тест владельца 2026-12-22 дал **0 офферов** по запросу
«беспроводные наушники» — причины по источникам зафиксированы в журнале
ниже и в аудите Stage 5.1 (WB/Ozon блокируются на edge-уровне с
датацентрового IP, Yandex — parser_drift, M.Video — вероятно, порча
кириллицы PowerShell-клиентом, CDP-источники недоступны по дизайну деплоя).
**Ни один источник не подтверждён рабочим в production.** Локальные тесты
и фикстуры никогда не выдаются за живую проверку. Всё о возможностях
источников ниже — реестр upstream `ru-marketplace-mcp`
(`vendor/ru-marketplace-mcp`, пин `ad73bdf`, v3.1.1 — актуальный HEAD
upstream на 2026-12-22), подтверждённый чтением кода, плюс производственные
наблюдения владельца. Полные отчёты: `LIVE_SEARCH_TEST_REPORT.md`,
`PRODUCTION_SMOKE_TEST.md` (§ Stage 5.1).

## Источник правды об источниках

Upstream держит единый реестр `packages/mcp-core/src/mcp_core/sources.py`
(+ `sources_core.py`, `sources_verticals.py`, `sources_digital.py`): оттуда
берутся канонические имена, `access`, `text_search`, `hosts`/`page_hosts`,
CDP/login требования. BUYWISE использует только инструменты
`compare_prices`, `compare_from_url` (и существующий `compare_basket`);
имена источников в запросах — канонические реестровые.

## Поддерживаемые BUYWISE источники

Мобильный селектор содержит 14 предпочтительных площадок. Это не серверный
allowlist: если пользователь не выбрал подмножество, мобильный клиент не
передаёт `sources`, а upstream `compare_prices` выбирает все активные
поисковые площадки — до 49 searchable источников — кроме отключённых через
`MARKETPLACE_SOURCES`. В Render Blueprint эта переменная не задана (unset
означает все). Таким образом, пустой выбор не ограничивает запрос 14 пунктами.
CDP = нужен локальный Chrome с пройденными проверками сайтов — это требование
деплой-хоста, не мобильного приложения.

| Канонический id | Название в UI | Доступ upstream | Текстовый поиск | Хосты ссылок | Примечания |
|---|---|---|---|---|---|
| `wb` | Wildberries | anonymous_http (настраиваемый транспорт, опц. браузерный fallback) | да | `wildberries.ru`, `www.wildberries.ru` | Регион: `dest=-1257786` (Москва) по умолчанию; BUYWISE пока не маппит город профиля на dest |
| `ozon` | Ozon | http_or_cdp (tier 2 — Chrome) | да | `ozon.ru` + поддомены | — |
| `yandex_market` | Яндекс Маркет | anonymous_http | да | `market.yandex.ru` | Алиас `yandex`. Цена с подпиской Yandex Pay не участвует в ранжировании (upstream) |
| `megamarket` | Мегамаркет | cdp + логин (login wall) | да | `megamarket.ru` + поддомены | ServicePipe-стена; нужен человеческий вход в Chrome |
| `dns` | DNS | cdp | да | `dns-shop.ru` + поддомены | Qrator proof-of-work в Chrome |
| `citilink` | Ситилинк | cdp | да | `citilink.ru` + поддомены | Qrator в Chrome |
| `mvideo` | М.Видео | anonymous_http (BFF) | да | `mvideo.ru`, `www.mvideo.ru` | Регион по умолчанию — Москва |
| `lamoda` | Lamoda | graphql_or_cdp (поиск — Chrome) | да | `lamoda.ru` + поддомены | Карточки анонимны, поиск требует браузер |
| `aliexpress` | AliExpress | cdp | да | `aliexpress.ru` + поддомены | AliExpress Россия |
| `avito` | Авито | cdp | да | `avito.ru` + поддомены | IP-фаервол; состояние «новое/б.у.» видно только в карточке |
| `eldorado` | Эльдорадо | anonymous_http | да | `eldorado.ru`, `www.eldorado.ru` | В мобильном селекторе пока нет ( Stage 4+) |
| `nix` | Nix | anonymous_http | да | `nix.ru`, `www.nix.ru` | Москва, ПК-железо; карточки cp1251 |
| `regard` | Регард | anonymous_http | да | `regard.ru`, `www.regard.ru` | ПК-железо и электроника |
| `onlinetrade` | ОнлайнТрейд | cdp | да | `onlinetrade.ru`, `www.onlinetrade.ru` | ServicePipe |

Всего upstream поставляется 51 площадка: 49 имеют текстовый поиск и могут
попасть в `compare_prices`; `detsky_mir` доступен через категории/карточки,
`cian` — через фильтры недвижимости, а не товарный поиск. В отличие от UI-
селектора из 14 предпочтений, текущий серверный вызов без `sources` не
ограничивает веер до этих 14. Полная карта возможностей и статусов всех 51
источников: [аудит интеграции](../reports/MARKETPLACE_INTEGRATION_AUDIT.md).

## Регионы и город пользователя

Профиль BUYWISE хранит город (по умолчанию «Изобильный»), но сопоставления
«город → регион источника» в движке нет: WB использует свой `dest`
(по умолчанию Москва), M.VIDEO — московский регион BFF, остальные — как
настроит оператор upstream (Chrome-профиль и т.п.). Цены/наличие могут
отличаться для других регионов — UI честно пишет «уточняйте на странице
магазина». Маппинг города на `dest`/регион — задача Stage 4+, требует
верифицированной таблицы регионов WB.

## Спецификация деплой-хоста (Stage 4)

Хост: Debian 12+ / Ubuntu 24.04, старт с 2 CPU / 4 ГБ RAM / 10 ГБ диска
(CDP-профили Chrome — основная нагрузка; замерить RSS/timeout на месте).

- **Python ≥ 3.12** (`uv`/pyenv/пакеты ОС). Если egress через прокси с
  перехватом TLS, `uv python install` падает (`UnknownIssuer`) — ставить
  CPython пакетами ОС.
- **Chrome/Chromium** для CDP-источников (ozon tier 2, megamarket, dns,
  citilink, lamoda-поиск, aliexpress, avito, onlinetrade). Первый проход —
  `CHROME_HEADLESS=0`, проверки проходятся оператором
  (`marketplace-mcp unblock <source>`).
- **Прямой egress на хосты магазинов** с IP хоста: доступность и блокировки
  определяются IP/Chrome конкретной машины (upstream `docs/LIVE_STATUS.md`).
- Env upstream (статика Stage 4, код пина): `MCP_TRANSPORT=http`,
  `MCP_HTTP_HOST=127.0.0.1`, `MCP_HTTP_PORT=8000`, `MCP_HTTP_PATH=/mcp`,
  `MCP_HTTP_AUTH_TOKEN` и `MCP_HTTP_TENANT_ID` (новые секреты; токен из
  истории git не использовать — он скомпрометирован), `CHROME_CDP_PORT=9222`,
  `CHROME_NAV_TIMEOUT_MS=20000`. Запуск — консольная команда
  `marketplace-mcp` или Docker по upstream-докам.
- BUYWISE: `MCP_URL=http://127.0.0.1:8000/mcp` + те же токен/tenant;
  для фото — `VISION_API_KEY` владельца (без ключа режим честно отдаёт
  503 `vision_not_configured`; поддельные ключи не используются).

## Как проверить вживую на деплой-сервере (инструкция оператору)

Предусловия: хост с Python 3.12+ или Docker, Chrome для CDP-источников,
свежие секреты MCP (**не** скомпрометированный токен из истории git —
см. `.env.example`).

```bash
# 1) Поднять upstream (из корня репозитория BUYWISE)
cd vendor/ru-marketplace-mcp
docker compose up -d            # либо локально: pipx/uv, Python >= 3.12
# Для CDP-источников открыть Chrome этого хоста и пройти проверки:
marketplace-mcp unblock ozon    # и так далее по списку, который попросит doctor

# 2) Диагностика окружения и живая проверка источников
marketplace-mcp doctor --local
marketplace-mcp doctor wb ozon yandex_market megamarket dns citilink mvideo lamoda aliexpress avito eldorado nix regard onlinetrade

# 3) Настроить BUYWISE API (серверные секреты!) и перезапустить
#    MCP_URL, MCP_HTTP_AUTH_TOKEN, MCP_HTTP_TENANT_ID (+ VISION_* для фото)
curl -s http://localhost:3001/api/status   # ждать mcp:"ready", в mcpTools есть compare_prices и compare_from_url

# 4) Smoke-проверки BUYWISE API
curl -s -X POST localhost:3001/api/search -H 'content-type: application/json' \
  -d '{"query":"iPhone 15 128","sources":["wb","ozon","yandex_market"]}'
curl -s -X POST localhost:3001/api/search/link -H 'content-type: application/json' \
  -d '{"url":"https://www.ozon.ru/product/<id>/"}'
curl -s -X POST localhost:3001/api/search/link -H 'content-type: application/json' \
  -d '{"url":"https://example.com/item/1"}'   # ждать 422 unsupported_marketplace_url
curl -s -X POST localhost:3001/api/search/code -H 'content-type: application/json' \
  -d '{"code":"<артикул WB>","storeHint":"wb"}'
# Фото: создать job с маленьким JPEG (mode:"photo") и поллить GET /api/search/jobs/<id>

# 5) Записать дату и фактические исходы в таблицу ниже.
```

Ожидаемые нормальные исходы: часть CDP-источников может отвечать
`blocked/timeout` — это **частичный** результат (`complete:false` +
`source_outcomes`), а не отсутствие товара. Фиксируйте, какие именно
источники живы на вашем IP/Chrome, — upstream прямо предупреждает, что
результат одной машины не предсказывает другую (см. `docs/LIVE_STATUS.md`
в подписке).

## Журнал живых проверок BUYWISE

Заполняется оператором после шагов выше. Пустые ячейки = не проверялось.

| Источник | Дата | doctor | text | link | code | Примечание |
|---|---|---|---|---|---|---|
| wb | 2026-12-22 | — | ✗ | — | — | Production (Render, запрос владельца): HTTP 403 на edge → fallback CDP unavailable. Всего офферов по запросу: 0, complete:false |
| ozon | 2026-12-22 | — | ✗ | — | — | Production: tier-1 blocked (датацентровый IP), tier-2 CDP unavailable |
| yandex_market | 2026-12-22 | — | ✗ | — | — | Production: parser_drift — страница с IP Render не содержит ни товаров, ни баннера пустой выдачи |
| megamarket | — | — | — | — | — | не проверялся; CDP+логин, в деплое без Chrome недоступен по дизайну |
| dns | 2026-12-22 | — | ✗ | — | — | Production: CDP unavailable (Chrome в образе нет) |
| citilink | — | — | — | — | — | не проверялся; CDP-only, недоступен по дизайну деплоя |
| mvideo | 2026-12-22 | — | ? | — | — | Production: запрос успешен, 0 результатов. Гипотеза Stage 5.1: запрос повреждён PowerShell-кодировкой («????») — нужен перепровер с корректным UTF-8 телом |
| lamoda | — | — | — | — | — | не проверялся; поиск — CDP (graphql_or_cdp) |
| aliexpress | — | — | — | — | — | не проверялся; CDP-only |
| avito | — | — | — | — | — | не проверялся; CDP-only |
| eldorado | — | — | — | — | — | anonymous HTTP, кандидат Stage 5.1; в production-подмножестве не было |
| nix | — | — | — | — | — | anonymous HTTP, кандидат Stage 5.1; не проверялся |
| regard | — | — | — | — | — | anonymous HTTP, кандидат Stage 5.1; не проверялся |
| onlinetrade | — | — | — | — | — | не проверялся; CDP-only |
| photo (vision) | — | — | — | — | — | нужен VISION_API_KEY на сервере |

Stage 4 (песочница): протокольная интеграция BUYWISE↔MCP/vision проверена на
локальных заглушках (handshake SDK, все 4 режима, SSRF-матрица, jobs/отмена,
ads-контракт) — см. `LIVE_SEARCH_TEST_REPORT.md` §5. Эти проверки **не**
заполняют таблицу выше: ни один источник не помечен живым. Дополнительно
Stage 4 статически подтвердил env/контракты запуска upstream (§3 отчёта)
и нашёл в записанных фикстурах upstream, что citilink падал с `rate_limited`
даже в захвате самого upstream (2026-11-17).

## Аудит транспорта источников (Stage 5.1)

Проверено чтением кода адаптеров пина `ad73bdf` (актуальный HEAD upstream
на 2026-12-22 — новее фиксить нечего) и production-тестом владельца.
Официальные API WB и Яндекс Маркета (Partner/Seller) читают только
**собственные** каталоги продавца — для публичного поиска не применимы.

| Источник | Фактический транспорт | Production 2026-12-22 | Фикс Stage 5.1 | Готовность |
|---|---|---|---|---|
| `wb` | anonymous HTTP (httpx/curl_cffi, `WB_TRANSPORT=api|dom`) + DOM/CDP fallback; `WB_PROXY` — платный путь, не наш | Edge 403 обоими транспортами с IP Render → CDP unavailable | Легального фикса нет: блокировка на уровне IP (upstream измерял тот же паттерн); прокси вне бюджета | Не работает с IP Render |
| `ozon` | http_or_cdp: tier-1 anonymous HTTP (обычно требует RU-friendly IP — док upstream), tier-2 CDP+логин | Tier-1 blocked, CDP unavailable | Нет (резидентный RU-прокси — платно) | Не работает с IP Render |
| `yandex_market` | anonymous HTTP SSR: коллекции → zone-snippets → LD+JSON; `YANDEX_PROXY` опционален | parser_drift (нет ни товаров, ни баннера, ни zone/LDJSON) | Подтверждаемого фикса нет: парсер уже имеет 3 fallback'а и сбрасывает кэш при drift (следующий запрос повторяет fetch); точный фикс требует сырого HTML именно с IP Render | Не работает сейчас; причина локализована до «страница с этого IP не содержит структур» |
| `megamarket` | CDP + логин (ServicePipe) | не проверялся | Нет (Chrome вне деплоя) | Недоступен по дизайну |
| `dns` | CDP (Qrator PoW) | CDP unavailable | Нет | Недоступен по дизайну |
| `citilink` | CDP (Qrator) | не проверялся | Нет | Недоступен по дизайну |
| `mvideo` | anonymous HTTP BFF `/bff/products/v2/search` + 7 регион/гость-кук (`MVIDEO_REGION_ID/SHOP`, дефолт Москва) | HTTP 200, 0 результатов | Код корректен (UTF-8 quote); гипотеза — повреждённый запрос («????» из PowerShell 5.1). BUYWISE: BOM-толерантность + корректные команды перетеста | Под вопросом до перетеста с верным UTF-8 |
| `lamoda` | graphql_or_cdp (поиск — CDP) | не проверялся | Нет | Недоступен по дизайну |
| `aliexpress` | CDP (x5sec) | не проверялся | Нет | Недоступен по дизайну |
| `avito` | CDP (IP-фаервол) | не проверялся | Нет | Недоступен по дизайну |
| `eldorado` | anonymous HTTP | не проверялся | Кандидат: нужен production-перетест с верной кодировкой | Неизвестно |
| `nix` | anonymous HTTP | не проверялся | Кандидат на перетест | Неизвестно |
| `regard` | anonymous HTTP | не проверялся | Кандидат на перетест | Неизвестно |
| `onlinetrade` | CDP (ServicePipe) | не проверялся | Нет | Недоступен по дизайну |

Сторона BUYWISE (Stage 5.1): `sourceOutcomes` нормализуются в стабильный
контракт (статус upstream сохраняется дословно), `complete=true` только
когда upstream так сказал **и** все исходы `ok`; частичная выдача при
упавших источниках сохраняется (тесты). Кодировка: серверная цепочка
UTF-8 проверена тестами; «?» в production-тесте — клиентская сторона
PowerShell (см. `PRODUCTION_SMOKE_TEST.md` § Stage 5.1), плюс BOM-толерантность парсера.

## Расхождения, найденные аудитом Stage 3

- Мобильный `sourceId` для Яндекс Маркета был `yandex` (алиас upstream —
  работал, но хрупко). Исправлен на канонический `yandex_market`.
- Allowlist ссылок (`src/search/link.ts`) приведён к upstream `page_hosts`
  (точные хосты WB/mvideo/eldorado/nix/regard/onlinetrade; поддомены только
  где разрешено upstream).
- Ограничение upstream `compare_prices.query ≤ 200`: раньше запросы
  201–300 символов уходили в 502; движок теперь обрезает запрос.
- Stage 4: отмена job из мобильного приложения всегда падала с 400
  (пустое тело с `Content-Type: application/json` отклонял парсер Fastify
  до хендлера) — исправлено кастомным парсером + HTTP-регрессия в тестах.
- Stage 4: trailing-dot хост в ссылке уходил в upstream в исходной форме —
  URL теперь пересобирается от нормализованного hostname.
- Stage 4: текст причины в code-режиме («артикул не указан») врал, когда
  карточка несла другой артикул, — заменён на честную формулировку.
- Stage 5.1: `sourceOutcomes` раньше пробрасывались сырыми; теперь
  нормализуются (статус upstream дословно, поля snake/camel сводятся),
  а `complete` — только при полном согласии upstream и всех исходов.
- Stage 5.1: JSON-парсер терпит UTF-8 BOM (PowerShell 5.1 пишет BOM в
  файлы; раньше такой запрос умирал в парсере).
- Stage 5.1: production-тест владельца (Render, «беспроводные наушники») —
  0 офферов; WB 403/CDP, Yandex parser_drift, M.Video 0 (гипотеза:
  кириллица потеряна клиентом PowerShell), Ozon blocked, DNS CDP.
