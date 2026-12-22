# BUYWISE — отчёт о глубоком исправлении интеграции `ru-marketplace-mcp`

> **Исторический срез аудита.** Данные Git/PR и CI ниже фиксируют момент первоначального аудита и superseded состоянием Stage 9.1; текущие HEAD/CI/тесты и границы безопасности указаны в [`STAGE_9_1_FINAL_VALIDATION.md`](STAGE_9_1_FINAL_VALIDATION.md). Результаты Stage 9.1 не превращают upstream fixtures или registry capabilities в live-доказательства.

**Вердикт.** Исправлены подтверждённые потери данных и ошибки семантики на границе BUYWISE↔MCP, добавлен безопасный доступ к upstream `compare_sources` и `compare_verify_offer`, исправлена ошибка выбора всех 14 mobile sources. Ни один upstream connector не был переписан и второй поиск не создан. **Из 51 источника реально в Arena не проверено ни одного; валидных production offers — 0.** Причина — egress Arena к Render и магазинам недоступен; production POST и запросы к магазинам не выполнялись. Локальные тесты не считаются live-доказательством. PR #3 остаётся OPEN и не смержен.

## Состояние ветки и upstream version

- BUYWISE branch: `arena/463b9ee0-buywise`; PR #3 → `main`, OPEN/MERGEABLE на момент сверки; опубликованный PR head `e8e0179ac6185e28e80ff094e9930fed3f0f4b60`. Новые изменения ниже локальны до commit/push.
- `vendor/ru-marketplace-mcp` — неизменённый Git submodule, `git submodule status` показывает pinned commit `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`, tag `v3.1.1` (2026-12-21), version в `pyproject.toml` — `3.1.1`, Python `>=3.12`.
- В спецификации пользователь указывает archive version `3.1.0` от 2026-12-15. Сам `ru-marketplace-mcp-extracted.tar.gz` в workspace отсутствует, поэтому содержимое конкретного архива отдельно не инспектировалось. Для воспроизводимого сравнения использован доступный upstream tag `v3.1.0`, commit `55438db0f61400313b75b22030ed6c1b76842bd0` (tag points to commit `release: v3.1.0 (#378)`).
- Между tag `v3.1.0` и pin `v3.1.1` upstream Git показывает 3 commits и diff 195 файлов (561 insertions / 385 deletions, в основном release/version/lock metadata, а также реальные fixes/tests). Из значимых изменений `v3.1.1`: Lavka теперь различает корректное пустое guest-поле (`auth_missing`, без запроса каталога) и структурный parser drift; уточнены наблюдения Ozon/VkusVill. Pin не менялся: BUYWISE уже использует более свежую версию, чем версия спецификации.
- Источники файлов, по которым проведён статический аудит: `packages/mcp-core/src/mcp_core/sources.py`, `source_spec.py`, `sources_*.py`, `resilience.py`, `errors.py`, `transport/http_tier.py`, `transport/chrome_cdp.py`; `packages/compare-connector/src/compare_connector/server.py`, `isolation.py`, `models_output.py`, `adapters.py`, `adapters_grocery.py`, `adapters_verticals.py`, `identity.py`, `url_compare.py`, `decide.py`, `source_meta.py`; `packages/marketplace-connector` profile wiring, README/REVIEW/SECURITY/ADDING_A_SOURCE/CDP docs. Python runtime upstream не запускался: доступный локальный Python — 3.11, upstream требует 3.12+. Submodule не изменялся.

## Таблица исправлений

| Проблема | Причина | Файл/функция | Исправление | Проверка | Статус |
|---|---|---|---|---|---|
| Поля `MarketOffer` терялись на upstream→API | BUYWISE `NormalizedOffer` оставлял только рублёвую цену и несколько UI-полей; терялись `price_native`, валюты, подписочные цены, customs/unit-price данные и identity/evidence | `apps/api/src/offers.ts` / `normalizeOffer` | Добавлены typed поля `currency`, `priceNative`, `priceWithSubscriptionRub`, `customsDutyRub`, `landedPriceRub`, `customsRegime`, unit price/quantity, product/variant IDs, `identity`, безопасная часть `evidence`. `evidence.untrusted_text` намеренно не выдаётся API | API regression: CNY остаётся native, duty `0` сохраняется, identity/variant сохраняются, untrusted text отсутствует | Исправлено |
| Неизвестная валюта могла ранжироваться как RUB | Отсутствующая currency принималась как рубль; upstream по модели сериализует `currency` явно, default — `rub` | `apps/api/src/offers.ts`, mobile mapper | RUB ranking только для явно распознанной RUB currency; unknown/CNY сохраняются, но `priceRub=null`. Клиенты дополнительно сохраняют/отображают native amount без FX-конверсии | API/mobile tests: unknown currency, CNY, zero, `1.2K`, valid `1 299,90 ₽` | Исправлено |
| Conditional price теряла свою семантику | API и mobile могли прочитать общий `price` даже при `price_kind=wallet/card`; клиент DTO не держали `price_with_subscription_rub` | API/mobile/web offer DTO и mappers | При non-regular price kind общая `price` не используется как ordinary RUB; explicit `price_rub`/`everyday_price_rub` остаются обычной ценой. Подписочная/native цена остаётся отдельным полем; UI маркирует её отдельно | Regression cases: условная-only, ordinary+wallet, CNY; web/mobile builds/tests | Исправлено |
| Offer lacked reliable observation time | В upstream `MarketOffer` нет собственного `observed_at`; timestamp находится в `SourceOutcome` | `apps/api/src/search/pipeline.ts` | Если offer timestamp отсутствует, BUYWISE берёт `observed_at` только из outcome того же canonical source; не подставляет общий `checkedAt` в offer. Ссылка-источник без своего outcome оставляет observedAt null | Pipeline test на source-specific timestamp; source card без времени остаётся null | Исправлено |
| Исчезали важные поля `SourceOutcome` | BUYWISE хранил status/count/duration/code/retryAfter, но терял warnings, detail, region, retryability, retry timing и human-action fields | `apps/api/src/search/pipeline.ts`, `apps/api/src/search/types.ts`, mobile mapper/types, web types | Сохранены `warnings`, `detail`, `region`, `retryable`, `retryableNow`, `retryWhen`, `userAction`, `requiresUserAction`, `challengeType`; интерфейс показывает безопасные generic hints, не stack trace и не сырой `userAction` текст | API/mobile tests на `challenge_required`, `retryable_now=false`, human-action metadata | Исправлено |
| Пустой/не-JSON MCP success мог выглядеть как успешный empty search | `MarketplaceClient.callTool` возвращает `{text}` для plain text; pipeline трактовал любой объект без `offers` как пустой список | `apps/api/src/search/pipeline.ts` / `requireCompareResponse` | Compare calls принимают только envelope с `offers`, `source_outcomes`, `warnings` и boolean `complete`; malformed response возвращает `502 invalid_mcp_response`, а не 200 empty | Regression test на `{text:'not json'}` | Исправлено |
| Терялись `CompareResponse` summary fields | Pipeline вычислял `totalOffers` как число нормализованных строк и не передавал `cheapest`, `price_spread_rub`, source lists и server version | `apps/api/src/search/pipeline.ts`, `search/types.ts`, mobile/web DTO | Передаются `cheapest`, `cheapestComparable`, `priceSpreadRub`, `totalOffers`, `sourcesQueried`, `sourcesOk`, `serverVersion`, warnings и complete. При `compare_from_url` summary читается из nested `comparison` | API pipeline tests на partial response и URL compare envelope; mobile mapper tests | Исправлено |
| Upstream `cheapest_comparable` ложно назывался точной идентичностью | BUYWISE превращал `comparable` в `matchKind=exact`, хотя upstream `cheapest_comparable` — фильтр ранжирования/вариантов, а не typed manufacturer identity proof | `apps/api/src/search/match.ts`, mobile/web grouping and copy, ProductDetails | `exact` теперь возможен только при точном совпадении code с typed product/variant/article/MPN/GTIN/model/native ID. `comparable` остаётся флагом для price ranking, но группируется как unknown/comparable, а интерфейс говорит, что модель/комплектность не подтверждены | API/web/mobile regressions на comparable-only offer; test code exact ID | Исправлено |
| Mobile отправлял alias вместо canonical WB ID | UI key `wb` использовался как source ID, хотя registry canonical ID — `wildberries` (alias поддерживается upstream, но не должен быть источником несогласованности) | `apps/mobile/src/features/marketplaces/marketplaces.ts`, API link allowlist | Preference key `wb` сохранён для UI/storage, outgoing source ID и URL resolution — `wildberries` | Mobile canonical ID test, API link test | Исправлено |
| Выбор всех 14 mobile площадок превращался в unrestricted fan-out | `sourcesForKeys` возвращал `undefined`, если выбраны все 14; backend трактует отсутствие `sources` как запрос всех searchable upstream sources | `apps/mobile/src/features/marketplaces/marketplaces.ts` | Empty selection по-прежнему значит upstream default; явный выбор всех 14 теперь отправляет canonical IDs этих 14, не расширяется до 49 | Mobile source-selection test | Исправлено |
| `compare_sources` / `compare_verify_offer` не были доступны через API | API обращался только к `compare_prices`, `compare_from_url`, `compare_basket`, хотя upstream compare profile экспортирует обе нужные функции | `apps/api/src/index.ts`, `apps/api/src/search/sourceTools.ts` | Добавлены `GET /api/marketplaces` (upstream installed/searchable inventory, явно `liveHealthChecked:false`) и rate-limited `POST /api/offers/verify`. Проверка предложения требует installed canonical source, валидирует ID, HTTPS URL host/source, expected price и типизированную identity. Никакого произвольного URL/browser session handoff | SourceTools tests на inventory, mismatch/private/local URL, price zero, identity whitelist | Backend API paths добавлены; UI кнопка для ручной повторной проверки пока не подключена |
| `/api/status` мог назвать MCP ready после handshake без нужных compare tools | Готовность отражала только connect/listTools, не наличие инструментов, вызываемых BUYWISE | `apps/api/src/index.ts` `/api/status` | Разделены `services.mcp` (transport/tool discovery) и `services.compare` (core tools `compare_prices`, `compare_from_url`, `compare_basket`); добавлены tool names/missing list и helper availability | API TypeScript build; endpoint требует owner-run smoke, который недоступен здесь | Исправлено статически |
| Ошибочный MCP session сбрасывался без закрытия transport | `resetConnection` отбрасывал ссылки, но не закрывал failed client/Streamable HTTP transport | `apps/api/src/mcp.ts` | Инвалидация теперь закрывает client и transport; не закрывает новый session при конкурентном reconnect. Фабрики инъецируются для тестирования жизненного цикла без сети | Test: failed mocked session закрыт; следующий call создаёт новый client | Исправлено; network reconnect production не проверен |

## Фактический MCP/upstream call graph

BUYWISE использует один официальный `@modelcontextprotocol/sdk` Streamable HTTP client из `apps/api/src/mcp.ts`. Runtime entrypoint `deployment/backend/entrypoint.sh` поднимает pinned upstream `compare-mcp` рядом с API на loopback/private container network; повторного HTTP запроса к магазинам из BUYWISE нет. API concurrency gate остаётся единственным лимитом внешних BUYWISE tool calls; per-source fan-out/timeouts/pacing/cooldowns/Retry-After остаются за upstream.

| Upstream MCP tool | Использование BUYWISE после исправления | Данные/границы |
|---|---|---|
| `compare_prices` | `/api/search`, code, photo; `SearchPipeline` | `CompareResponse` полностью сохраняет важные DTO/summary/outcomes. `detsky_mir` и `cian` не добавляются в mobile text-search выбор |
| `compare_from_url` | `/api/search` link mode | BUYWISE allowlist проверяет HTTPS marketplace domain; upstream `url_compare.resolve_product_url` заново валидирует `page_hosts` до network I/O. Nested `comparison` проходит тот же envelope validation |
| `compare_basket` | `/api/basket/compare` | Тонкий passthrough; own basket UI не считает неизвестную доставку нулевой |
| `compare_sources` | `/api/marketplaces`, `/api/offers/verify` preflight | Возвращает dynamic `installed/searchable/categories/presets`; это capability inventory, не last health/live proof |
| `compare_verify_offer` | rate-limited `/api/offers/verify` | Читает native card и optional expected price/variant/identity. Не выполняется автоматически при каждом поиске; UI-trigger отсутствует. MCP verify output ограничен по размеру/глубине и удаляет cookies/tokens/handoff IDs/`untrusted_text`; никакого CAPTCHA bypass или cookie export |
| `compare_browser_snapshot` | Не подключён к API | Требует upstream browser handoff и не должен переноситься в Render без отдельной browser worker/consent модели |

Upstream compare profile имеет 9 инструментов: перечисленные выше пять плюс `compare_price_history`, `compare_review_signals`, `compare_watchlist`, `compare_browser_snapshot`. BUYWISE не подключает full marketplace profile (123 tools) и не вызывает внутренние Python функции напрямую.

### Реальный контракт upstream

- `SourceSpec` единожды задаёт canonical ID, access, card/listing tool, categories, requires_cdp/login, currency и `text_search`; registry формирует `COMPARE_SOURCES`/`SEARCHABLE`. В registry 51 площадка, 50 card-capable compare sources и 49 text-search; Детский мир — card/category, Cian — property filters, не product text search.
- `compare_connector.server._compare_prices_core` → `_resolve_compare_sources` → `isolation.gather_sources`/`_run_source` → adapters → `build_response`. `run_isolated_source` преобразует отдельные timeout/transport/challenge/parser ошибки в `SourceOutcome`, ограничивает каждый source, распространяет host cooldown. `Retry-After` не запускает автоматическую повторную попытку; клиент должен уважать cooldown/action.
- `MarketOffer` в pinned v3.1.1 содержит money/currency/price_kind, native/subscription/landed/unit-price, identity/evidence, stock, direct URL/image/rating. `SourceOutcome` содержит detail/warnings/offers_returned/elapsed/observed/region/error/retry/human-action/challenge fields. `CompareResponse` содержит source sets, complete, counts, cheapest and cheapest_comparable, spread, offers, outcomes, warnings/server version.
- `price_rub=None` для missing/conditional-only/foreign currency; native prices не переводятся в RUB без explicit rate. BUYWISE соблюдает это; customs duty 0 допустим, потому что это законное upstream значение для duty-free threshold, в отличие от обычной цены товара (zero не price).
- `HTTP` transport upstream использует общий `http_tier`/`RateLimiter`/`PoliteGate`/body cap/retry policy/cooldowns. BUYWISE не делает прямые store requests.
- `Chrome CDP` в `mcp_core.transport.chrome_cdp` — локальный/operator browser, not cloud worker; использует allowlist, loopback, redirect/navigation guards. Render Free не запускается и Chrome не добавлялся. `CHALLENGE_HANDOFF` process-local upstream сохраняет вкладку только кратко и отдельно; BUYWISE не экспортирует cookies/handoff id.
- Upstream source selfcheck/parser drift из своего runtime не вызывался здесь. BUYWISE не переопределяет source error class. `GET /api/marketplaces` намеренно не называется health check.

## Сквозная сохранность данных

`MCP result → API normalization → wire JSON → web/mobile`:

- Offers: canonical source, source title/IDs/article, seller, URL, availability `boolean|null`, image/rating, RUB/native currency, price kind, subscription/landed/customs/unit-price, identity/evidence (typed + bounded), observedAt. `evidence.untrusted_text`, opaque handoff IDs/expiry намеренно не выдаются внешнему клиенту; BUYWISE не принимает их как инструкции и не делает durable session state.
- Currency rule: только явное распознанное RUB currency позволяет `priceRub`; unknown/non-RUB keeps `priceNative`/`currency` and is rendered in its own currency, not converted. Strict decimal parser rejects zero/negative/NaN/Infinity/ambiguous forms.
- `SourceOutcome`: source/status/offersReturned/elapsed/observedAt/errorCode/errorMessage/detail/warnings/region/retryable/retryableNow/retryAfterS/retryWhen/userAction/requiresUserAction/challengeType. `handoff_id` не выдаётся намеренно. Web receives additive server DTO directly; mobile mapper now copies each field and native money/identity fields explicitly.
- `CompareResponse`: complete/warnings/cheapest/cheapestComparable/spread/counts/source sets/serverVersion retained. malformed MCP response returns `invalid_mcp_response`, not a false 200 empty result. Search generated local `checkedAt` is distinguished from per-source `observedAt`.
- Exact-match policy: `cheapest_comparable` remains the upstream ranking winner and may include a different color/bundle not proven identical. UI no longer calls it “тот же товар”. Only an explicit product/variant/article/typed identity code match is `exact`; otherwise it remains unknown. Text similarity does not generate `similar` or `alternative` labels.
- Source selection: mobile's 14 displayed preferences are curated UI options, not all registry entries. Empty selection still intentionally omits `sources` and upstream uses every installed active searchable source; an explicit selection (even all 14) now sends only those canonical IDs. `N_selected` is what caller asks; `N_queried`, `N_answered`, `N_with_offers`, `N_valid_offers` are separate outcome facts.

## Source matrix и live evidence

Полная source/capability матрица 51 source IDs, transport/access, text/card support, CDP/login, category and historical observations: [`UPSTREAM_SOURCE_MATRIX.md`](UPSTREAM_SOURCE_MATRIX.md). Она автоматически сверена AST с текущими pinned `SourceSpec` модулями.

### Live и production — отдельный реестр доказательств

| Зона | Проверено в этом исправлении | Ответившие | Валидные предложения |
|---|---:|---:|---:|
| Production API health/status/search | 0 новых HTTP-ответов; GET health/status через Arena `fetch_page` ранее завершались `Failed to fetch page` | не установлено | 0 подтверждённых |
| Upstream marketplace live endpoints | 0 запросов из Arena | 0 установлено | 0 |
| Upstream fixtures/offline tests | Не перепускались в этой работе; прошлые BUYWISE tests указаны ниже | fixture ≠ live | 0 live evidence |
| Owner historical observations (22.12) | 5 отдельных описаний в предыдущих отчётах: WB, Ozon, Yandex, DNS, M.Video | не считаются повторно проверенными | 0 валидных offer в сохранённых наблюдениях |

Arena egress ограничен разрешёнными хостами GitHub/API GitHub/npm/PyPI; production Render host и домены магазинов не входят. В этой сессии не делались POST к `/api/search` или direct store requests. Arena не получила HTTP status/payload при предыдущих safe GET к Render. Не объявляю API неисправным или источники доступными на основании отсутствующего ответа.

Live source classification на момент настоящей проверки:

- **Источники с валидными предложениями:** нет подтверждённых.
- **Источники с корректной пустой выдачей:** нет проверенных в этом проходе.
- **rate-limited:** новых live наблюдений нет; upstream fixture `citilink: rate_limited` — historical fixture, не Stage 9 live.
- **transport down / blocked / challenge / auth / parser_drift:** новых live ответов нет. Owner historical notes см. source matrix; их нельзя переносить в текущую health без новой пробы.
- **not supported for product text search:** `detsky_mir` (category/card only) и `cian` (real estate; вне normal goods search) — это кодовая capability, не live failure.
- **not verified:** все 51 sources в текущем Arena run; `N_unverified=51`.

Production команды для владельца и ограничения повторов остаются в [Stage 9 report](STAGE_9_REAL_MARKETPLACE_SEARCH.md). Не повторять 429/blocked источники агрессивно; CAPTCHA/login выполняет только сам пользователь.

## Security, runtime and non-goals

- `POST /api/offers/verify` `max 6/min`, installed source проверяется через upstream `compare_sources`. URL допустим только HTTPS host в BUYWISE/upstream allowlist и только для того же `source`; arbitrary/localhost/private HTTP URL отклоняются до MCP. ID ограничен 200 ASCII token chars. Identity forwards only typed allow-listed scalar/variant fields (bound lengths), free text is not forwarded.
- `GET /api/marketplaces` `max 30/min`; отвечает capability inventory, `liveHealthChecked:false`.
- API `/api/status` различает MCP transport/tool discovery и необходимые compare tool names; наличие tools не считается доказательством поиска.
- MCP calls remain private HTTP inside configured backend; no new public listener, no browser, no credentials/cookies. Existing API redacts Authorization/Cookie logs. No official API keys, proxy, paid API/worker, DB/cache, DNS/production env or Render plan modified.
- Upstream uses Python 3.12; Arena local runtime 3.11, no Docker/Chrome; no EAS/APK, no production deploy, no merge.
- `compare_verify_offer` route now exists but no user-facing recheck button or product identity form was added. A UI action needs UX/security review and explicit user initiation due rate/anti-bot policies.

## Offline verification

Results of this run (unit tests/fixtures only; not store health):

| Check | Result | Proof boundary |
|---|---|---|
| `npm test --workspace @buywise/api` | PASS, 47/47 after Stage 9.1 verification hardening and reconnect regression | local API contract/unit tests |
| `npm run build --workspace @buywise/api` | PASS after source tools routes/status | TypeScript compile, not Docker/Render |
| `npm test --workspace @buywise/web` | 17 passed | web contract/result utilities, not browser visual QA |
| `npm run build --workspace @buywise/web` | PASS Vite + static output validation | not real backend/shop search |
| `npm test --workspace @buywise/mobile -- --runInBand` | PASS, 16 suites / 84 tests | local Jest render; non-blocking React `act()` warnings remain in one UI test suite |
| `npm run typecheck --workspace @buywise/mobile` | PASS | TS only |
| `git diff --check` | PASS after final API and report edits | whitespace only |
| Gitleaks/security scanner | not run locally after new changes | no claim; current API uses existing secret redaction and no new secrets |
| Render/source live tests | not run | explicit Arena egress limitation |
| Upstream pytest/Ruff/mypy | not run | Python 3.11 vs upstream >=3.12; pinned submodule remains clean |
| EAS/APK | not run | excluded by user constraint |

**Примечание:** это финальные локальные результаты перед сохранением изменений; CI на опубликованном старом PR head не покрывает новые локальные правки.

## Файлы с исправлениями

- API contract/normalization: `apps/api/src/offers.ts`, `apps/api/src/search/pipeline.ts`, `apps/api/src/search/types.ts`, `apps/api/src/search/match.ts`, `apps/api/src/search/link.ts`, `apps/api/src/search/sourceTools.ts`, `apps/api/src/mcp.ts`, `apps/api/src/index.ts`.
- API regression: `apps/api/test/core.test.ts`, `apps/api/test/search.test.ts`, `apps/api/test/source-tools.test.ts`.
- Mobile: `apps/mobile/src/api/mappers.ts`, `api/types.ts`, `types/offer.ts`, `features/marketplaces/marketplaces.ts`, `ProductCard.tsx`, result grouping/status, product details, related tests.
- Web: `apps/web/src/types.ts`, `App.tsx`, result grouping and test; existing source outcome styles preserved.
- Docs: Stage 9 addendum, this report, `UPSTREAM_SOURCE_MATRIX.md`.

## Remaining blockers

1. Owner-run UTF-8 source smoke through configured production or owner local environment; save sanitized offers/outcomes for source-by-source verdict. Current `N_valid_offers=0` in Arena, not a claim that store endpoints are all down.
2. Install/run Python 3.12 upstream offline pytest/static checks if available to owner; Arena did not run upstream runtime. New BUYWISE code depends only on pinned public MCP schemas.
3. Live exercise new `/api/marketplaces` and `/api/offers/verify` against owner staging/production only after consent; no production deployment is allowed in this task.
4. UI manual re-verification affordance, persisted capability list, rate-limit display and verified source freshness need product/security review before implementation.
5. Current unconfigured mobile source preference intentionally defaults to all active upstream search sources; owner should decide whether the UX label clearly describes this (do not silently narrow it to 14 without product approval).

PR #3 remains open; no merge, deployment, DNS change, paid service, Chrome worker, CAPTCHA bypass or credential access performed.
