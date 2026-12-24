# Матрица возможностей upstream marketplace sources

> Актуализация Stage 9.1 (2026-12-22): GitHub/PR и CI snapshot, а также безопасная схема ограниченного owner smoke описаны в [`STAGE_9_1_FINAL_VALIDATION.md`](STAGE_9_1_FINAL_VALIDATION.md). Эта матрица остаётся инвентарём pinned `SourceSpec`, не live health; в текущем Arena run все 51 источника непроверены.

**Источник истины:** закреплённый submodule `vendor/ru-marketplace-mcp` @ `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` (`v3.1.1`), `SourceSpec` модули `packages/mcp-core/src/mcp_core/sources_{core,grocery,verticals,digital}.py`. Таблица автоматически сверена по AST с фактическим реестром; capabilities — кодовые декларации, не live health.

**Статус Stage 9 из Arena:** egress к магазинам/Render недоступен. Текущие метрики live-run: `N_selected=0`, `N_queried=0`, `N_answered=0`, `N_with_offers=0`, `N_valid_offers=0`, `N_unverified=51`. Исторические owner observations ниже не считались текущей пробой. У upstream fixture/CI coverage нет влияния на эти live-счётчики.

`HTTP only` = `anonymous_http` без CDP requirement; `HTTP/CDP hybrid` = `http_or_cdp` или `graphql_or_cdp`; `CDP` = `cdp`/`requires_cdp`; `login` = upstream `requires_login`. `карточка` и `текст` отражают `card_tool` и `text_search`. Ни `installed`, ни `searchable`, ни `card_tool` не означают, что магазин ответил или вернул предложение.

| Canonical ID | Текст | Карточка | Access | CDP | Login | Категории | Последнее доступное live-свидетельство |
|---|---:|---:|---|---:|---:|---|---|
| `aliexpress` | да | `aliexpress_card` | `cdp` | да | нет | cross_border | Не проверен в Stage 9 из Arena. |
| `apteka` | да | `apteka_card` | `cdp` | да | нет | pharmacy | Не проверен в Stage 9 из Arena. |
| `auchan` | да | `auchan_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `av` | да | `av_card` | `cdp` | да | нет | grocery | Не проверен в Stage 9 из Arena. |
| `avito` | да | `avito_card` | `cdp` | да | нет | classifieds | Не проверен в Stage 9 из Arena. |
| `baucenter` | да | `baucenter_card` | `anonymous_http` | нет | нет | diy | Не проверен в Stage 9 из Arena. |
| `bit28` | да | `bit28_card` | `anonymous_http` | нет | нет | hardware | Не проверен в Stage 9 из Arena. |
| `chitaigorod` | да | `chitaigorod_card` | `anonymous_http` | нет | нет | books | Не проверен в Stage 9 из Arena. |
| `cian` | нет | `—` | `cdp` | да | нет | real_estate | Не проверен в Stage 9 из Arena. |
| `citilink` | да | `citilink_card` | `cdp` | да | нет | electronics, hardware | Не проверен в Stage 9 из Arena. |
| `compday` | да | `compday_card` | `anonymous_http` | нет | нет | hardware | Не проверен в Stage 9 из Arena. |
| `detsky_mir` | нет | `detmir_card` | `anonymous_http` | нет | нет | kids | Не проверен в Stage 9 из Arena. |
| `dixy` | да | `dixy_card` | `cdp` | да | нет | grocery | Не проверен в Stage 9 из Arena. |
| `dns` | да | `dns_card` | `cdp` | да | нет | electronics, hardware | Владелец 22.12: CDP unavailable в Render image (Chrome отсутствует). |
| `domlenta` | да | `domlenta_card` | `anonymous_http` | нет | нет | diy | Не проверен в Stage 9 из Arena. |
| `eapteka` | да | `eapteka_card` | `anonymous_http` | нет | нет | pharmacy | Не проверен в Stage 9 из Arena. |
| `eldorado` | да | `eldorado_card` | `anonymous_http` | нет | нет | electronics | Не проверен в Stage 9 из Arena. |
| `funpay` | да | `funpay_card` | `anonymous_http` | нет | нет | digital | Не проверен в Stage 9 из Arena. |
| `ggsel` | да | `ggsel_card` | `anonymous_http` | нет | нет | digital | Не проверен в Stage 9 из Arena. |
| `globus` | да | `globus_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `goldapple` | да | `goldapple_card` | `cdp` | да | нет | beauty | Не проверен в Stage 9 из Arena. |
| `kns` | да | `kns_card` | `anonymous_http` | нет | нет | hardware, electronics | Не проверен в Stage 9 из Arena. |
| `lamoda` | да | `lamoda_card` | `graphql_or_cdp` | нет | нет | fashion | Не проверен в Stage 9 из Arena. |
| `lavka` | да | `lavka_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `lemanapro` | да | `lemanapro_card` | `cdp` | да | нет | diy | Не проверен в Stage 9 из Arena. |
| `lenta` | да | `lenta_card` | `cdp` | да | нет | grocery | Не проверен в Stage 9 из Arena. |
| `magnit` | да | `magnit_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `maxidom` | да | `maxidom_card` | `anonymous_http` | нет | нет | diy | Не проверен в Stage 9 из Arena. |
| `megamarket` | да | `megamarket_card` | `cdp` | да | да | general | Не проверен в Stage 9 из Arena. |
| `metro` | да | `metro_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `mvideo` | да | `mvideo_card` | `anonymous_http` | нет | нет | electronics | Владелец 22.12: HTTP success, 0 results; UTF-8/region причина не подтверждена. |
| `nix` | да | `nix_card` | `anonymous_http` | нет | нет | hardware, electronics | Не проверен в Stage 9 из Arena. |
| `onlinetrade` | да | `onlinetrade_card` | `cdp` | да | нет | electronics, hardware | Не проверен в Stage 9 из Arena. |
| `ozon` | да | `ozon_card` | `http_or_cdp` | нет | нет | general | Владелец 22.12: HTTP tier blocked, CDP недоступен; валидных offers нет в записи. |
| `perekrestok` | да | `perekrestok_card` | `cdp` | да | нет | grocery | Не проверен в Stage 9 из Arena. |
| `petrovich` | да | `petrovich_card` | `cdp` | да | нет | diy | Не проверен в Stage 9 из Arena. |
| `plati` | да | `plati_card` | `anonymous_http` | нет | нет | digital | Не проверен в Stage 9 из Arena. |
| `playerok` | да | `playerok_card` | `anonymous_http` | нет | нет | digital | Не проверен в Stage 9 из Arena. |
| `priceru` | да | `priceru_card` | `anonymous_http` | нет | нет | aggregator | Не проверен в Stage 9 из Arena. |
| `pyaterochka` | да | `pyaterochka_card` | `cdp` | да | нет | grocery | Не проверен в Stage 9 из Arena. |
| `regard` | да | `regard_card` | `anonymous_http` | нет | нет | hardware, electronics | Не проверен в Stage 9 из Arena. |
| `taobao` | да | `taobao_card` | `cdp` | да | да | cross_border | Не проверен в Stage 9 из Arena. |
| `uteka` | да | `uteka_card` | `anonymous_http` | нет | нет | pharmacy | Не проверен в Stage 9 из Arena. |
| `vkusvill` | да | `vkusvill_card` | `anonymous_http` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `vseinstrumenti` | да | `vseinstrumenti_card` | `cdp` | да | нет | diy, hardware | Не проверен в Stage 9 из Arena. |
| `wildberries` | да | `wb_card` | `anonymous_http` | нет | нет | general | Владелец 22.12: edge 403, CDP отсутствовал, 0 offers в общем поиске; повторной Arena-пробы нет. |
| `wmcentre` | да | `wmcentre_card` | `anonymous_http` | нет | нет | digital | Не проверен в Stage 9 из Arena. |
| `yandex_eda` | да | `yandex_eda_card` | `http_or_cdp` | нет | нет | grocery | Не проверен в Stage 9 из Arena. |
| `yandex_market` | да | `yandex_card` | `anonymous_http` | нет | нет | general | Владелец 22.12: parser_drift; HTML без товара/empty marker по предыдущему описанию. |
| `youla` | да | `youla_card` | `anonymous_http` | нет | нет | classifieds | Не проверен в Stage 9 из Arena. |
| `zdravcity` | да | `zdravcity_card` | `anonymous_http` | нет | нет | pharmacy | Не проверен в Stage 9 из Arena. |

## Счётчики реестра

- N_registry: 51.
- N_text_search: 49; `detsky_mir` не имеет текстового поиска, `cian` — real-estate-фильтры, не обычный товарный compare.
- Реестр декларирует 30 `anonymous_http`, 3 hybrid HTTP/CDP и 18 CDP (16 без login + 2 login). Классификация доступа не гарантирует доступ с сети BUYWISE.
- `compare-mcp` предоставляет 9 инструментов: `compare_prices`, `compare_basket`, `compare_from_url`, `compare_price_history`, `compare_review_signals`, `compare_watchlist`, `compare_verify_offer`, `compare_sources`, `compare_browser_snapshot`. BUYWISE использует один MCP client/transport; теперь `compare_sources` и `compare_verify_offer` имеют ограниченные API операции.
- Источник matrix не содержит предположения о работающих магазинах. Нужен owner-run production smoke с сохранёнными `source_outcomes` и валидными offer полями для смены статуса.

Подробная диагностика, ограничения Arena, исправления и команды для владельца: [BUYWISE Stage 9 report](STAGE_9_REAL_MARKETPLACE_SEARCH.md) и [integration repair report](BUYWISE_RU_MARKETPLACE_REPAIR.md).
