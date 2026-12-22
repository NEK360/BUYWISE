# Статус маркетплейсов: что реально поддерживает upstream и что проверено

Последнее обновление: 2026-12-22 (Stage 3).

**Честное резюме проверки:** в песочнице Stage 3 живые магазины **не
проверялись** — там нет Python ≥ 3.12 (upstream требует `>=3.12`), нет egress
на хосты маркетплейсов и нет Chrome для CDP-источников. Всё ниже о возможностях
источников взято из реестра upstream `ru-marketplace-mcp` (подписка
`vendor/ru-marketplace-mcp`, пин `ad73bdf`, v3.1.1) — это декларация upstream,
а не измерение BUYWISE. Живая проверка выполняется на деплой-сервере по
инструкции в этом документе, результаты заносятся в таблицу в конце.

## Источник правды об источниках

Upstream держит единый реестр `packages/mcp-core/src/mcp_core/sources.py`
(+ `sources_core.py`, `sources_verticals.py`, `sources_digital.py`): оттуда
берутся канонические имена, `access`, `text_search`, `hosts`/`page_hosts`,
CDP/login требования. BUYWISE использует только инструменты
`compare_prices`, `compare_from_url` (и существующий `compare_basket`);
имена источников в запросах — канонические реестровые.

## Поддерживаемые BUYWISE источники

Мобильный селектор (10) + ещё 4 доступны через «все магазины» и поиск по
ссылке. CDP = нужен локальный Chrome с пройденными проверками сайтов —
это требование деплой-хоста, не мобильного приложения.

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

Всего upstream поставляется 51 площадка; реестр BUYWISE сознательно уже
(только `compare` веер по этим 14; остальные источники upstream не
запрашиваются, пока не появится продуктовая причина).

## Регионы и город пользователя

Профиль BUYWISE хранит город (по умолчанию «Изобильный»), но сопоставления
«город → регион источника» в движке нет: WB использует свой `dest`
(по умолчанию Москва), M.VIDEO — московский регион BFF, остальные — как
настроит оператор upstream (Chrome-профиль и т.п.). Цены/наличие могут
отличаться для других регионов — UI честно пишет «уточняйте на странице
магазина». Маппинг города на `dest`/регион — задача Stage 4+, требует
верифицированной таблицы регионов WB.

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
| wb | — | — | — | — | — | не проверялось в песочнице Stage 3 |
| ozon | — | — | — | — | — | не проверялось |
| yandex_market | — | — | — | — | — | не проверялось |
| megamarket | — | — | — | — | — | не проверялось |
| dns | — | — | — | — | — | не проверялось |
| citilink | — | — | — | — | — | не проверялось |
| mvideo | — | — | — | — | — | не проверялось |
| lamoda | — | — | — | — | — | не проверялось |
| aliexpress | — | — | — | — | — | не проверялось |
| avito | — | — | — | — | — | не проверялось |
| eldorado | — | — | — | — | — | не проверялось |
| nix | — | — | — | — | — | не проверялось |
| regard | — | — | — | — | — | не проверялось |
| onlinetrade | — | — | — | — | — | не проверялось |
| photo (vision) | — | — | — | — | — | нужен VISION_API_KEY на сервере |

## Расхождения, найденные аудитом Stage 3

- Мобильный `sourceId` для Яндекс Маркета был `yandex` (алиас upstream —
  работал, но хрупко). Исправлен на канонический `yandex_market`.
- Allowlist ссылок (`src/search/link.ts`) приведён к upstream `page_hosts`
  (точные хосты WB/mvideo/eldorado/nix/regard/onlinetrade; поддомены только
  где разрешено upstream).
- Ограничение upstream `compare_prices.query ≤ 200`: раньше запросы
  201–300 символов уходили в 502; движок теперь обрезает запрос.
