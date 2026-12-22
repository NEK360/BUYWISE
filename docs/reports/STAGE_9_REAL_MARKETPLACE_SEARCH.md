# Stage 9 — реальный поиск, восстановление источников и браузерная инфраструктура

> **Обновление Stage 9.1 (2026-12-22):** независимая сверка опубликованного кода, CI, документации и `compare_verify_offer` проведена в [`STAGE_9_1_FINAL_VALIDATION.md`](STAGE_9_1_FINAL_VALIDATION.md). Исторические состояния HEAD/CI и таблицы локальных проверок ниже относятся к исходному Stage 9 снимку и не являются текущими показателями. Обновлённая безопасная инструкция — в Stage 9.1; прежний batch-скрипт ниже не запускайте целиком. Текущие метрики live остаются отдельными: Arena live-запросы к источникам не выполняла.

**Дата проверки:** 2026-12-22 UTC  
**Ветка:** `arena/463b9ee0-buywise`, base `ae248a25abf2765d2215cabfc41585315467fb2d`.  
**PR:** #3, OPEN, MERGEABLE; последнее опубликованное состояние head — `e8e0179`. CI и Gitleaks для этого опубликованного head — SUCCESS. Текущие локальные изменения ещё не опубликованы и не покрыты этими GitHub checks.  
**Upstream:** закреплённый `ru-marketplace-mcp` `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` (`v3.1.1`).

## Итоговый статус Stage 9

**Этап не завершён по критерию реальных production-предложений.** В этой среде нельзя отправить безопасные прямые запросы к магазинам или Render: разрешённый исходящий сетевой список среды ограничен GitHub/API GitHub, npm и PyPI. Дополнительно оба безвредных GET-перехода инструмента страницы к `https://buywise-api-w3cw.onrender.com/healthz` и `/api/status` завершились `Failed to fetch page` без HTTP-ответа. Production POST `/api/search` и запросы к магазинам не отправлялись. Никакие локальные тесты не выдаются за live-проверки.

В BUYWISE по-прежнему **0 источников с подтверждённым реальным корректно разобранным offer в production**. Последнее историческое наблюдение владельца в production датировано 2026-12-22 и описано в разделе ниже. Настоящий отчёт добавляет локальную защиту цен/условий и диагностику source outcomes в web/mobile, а не «восстановленные» магазины.

## Что сверено в текущем репозитории

- Состояние совпало с переданным в задаче: рабочая ветка `arena/463b9ee0-buywise`, незакоммиченные изменения аудита присутствовали, HEAD `e8e0179`, PR #3 открыт и не слит. Обновлённое состояние PR получено через `gh pr view 3`; коммиты, push, merge и деплой при первоначальной сверке не выполнялись.
- Прочитаны `docs/architecture/MARKETPLACE_STATUS.md`, `docs/reports/MARKETPLACE_INTEGRATION_AUDIT.md`, `apps/api/src/offers.ts`, `apps/api/test/core.test.ts`, Search Pipeline/`match.ts`/URL allowlist, job store, MCP client/concurrency gate, upstream source registry и все четыре compare adapter-модуля, source outcomes, mobile/web API mappers/types/results, `docker-compose.yml`, `Dockerfile.backend`, `render.yaml`, `.env.example`, а также отчёты Stage 4–8 (`LIVE_SEARCH_TEST_REPORT.md`, `PRODUCTION_SMOKE_TEST.md`, Stage 6 audit, Stage 7 visual report, Stage 8 APK report).
- `vendor/ru-marketplace-mcp` не запускался в этой сессии: в среде Python 3.11.2 (upstream требует Python ≥3.12); Docker и Chrome/Chromium не найдены. Upstream fixtures не перепроверялись against live pages.
- Stage 4–8 артефакты являются историческими отчётами. Stage 8 не содержит созданного/проверенного APK; на Stage 9 EAS Build не запускался.

## Что реально наблюдалось, а что нет

### Новые проверки Stage 9

| Проверка | Дата/среда | Результат | Что доказывает |
|---|---|---|---|
| GET `https://buywise-api-w3cw.onrender.com/healthz` через `fetch_page` | 2026-12-22, Arena | `Failed to fetch page`, HTTP status не получен | Ничего о состоянии Render; не считать отказом API и не считать проверкой health |
| GET `https://buywise-api-w3cw.onrender.com/api/status` через `fetch_page` | 2026-12-22, Arena | `Failed to fetch page`, HTTP status не получен | MCP/API статус не подтверждён этим запуском |
| POST production `/api/search` | 2026-12-22, Arena | Не отправлялся: недоступный в среде egress к Render | Production источники не тестировались |
| HTTP/API запросы напрямую к магазинам | 2026-12-22, Arena | Не отправлялись: магазины вне разрешённого сетевого egress | Нет новых данных по доступности, блокировкам, HTML/JSON, ценам или latency |

### Последние сохранённые production-наблюдения владельца (не Stage 9)

Это записи `docs/architecture/MARKETPLACE_STATUS.md` и `docs/architecture/PRODUCTION_SMOKE_TEST.md`, датированные 2026-12-22. Их не повторяли и не считали актуальным live-ответом Stage 9.

| Источник | Дата и среда прежнего наблюдения | Зафиксированный ответ | Строгая интерпретация |
|---|---|---|---|
| `wb` | 2026-12-22, BUYWISE production / Render, запрос «беспроводные наушники» | Edge HTTP 403; CDP fallback недоступен; 0 офферов в общем запросе | Заблокировано для того наблюдавшегося Render egress; не доказательство, что все товары/сети недоступны везде |
| `ozon` | 2026-12-22, BUYWISE production / Render | Tier-1 blocked, CDP unavailable | Не дал проверенного предложения |
| `yandex_market` | 2026-12-22, BUYWISE production / Render | `parser_drift`; сохранённое описание: HTML с Render не содержал товара или ожидаемого empty-result маркера | Нужен свежий scrubbed capture с того же egress для локализации; в Stage 9 не получен |
| `dns` | 2026-12-22, BUYWISE production / Render | CDP unavailable (Chrome в deployment image отсутствует) | Архитектурная недоступность текущего deployment, не проверка магазина через браузер |
| `mvideo` | 2026-12-22, BUYWISE production / Render | HTTP success, 0 результатов; в предыдущем отчёте PowerShell-кодировка была гипотезой | Не подтверждено ни парсингом реального offer, ни корректностью запроса; требуется свежий UTF-8 smoke |
| Остальные 46 источников | В сохранённой production-таблице результат не зафиксирован | Нет результата, подтверждённого в доступных отчётах | Не проверялись в Stage 9; локальный код или фикстуры не повышают статус |

Старый production `GET /api/status` (см. `PRODUCTION_SMOKE_TEST.md`) подтверждал HTTP 200/API+MCP handshake и девять MCP tools. Это только состояние процесса/транспорта; оно не подтверждало search, offers или работу магазина. Старый owner-run POST по «беспроводным наушникам» вернул 0 предложений суммарно.

## Карта источников и статус проверки по каждому

Источник транспорта — pinned upstream SourceSpec. `HTTP` означает технический anonymous HTTP путь, не подтверждённую доступность. Для 49 searchable источников базовые compare-операции — поиск и карточка; `detsky_mir` не поддерживает честный текстовый поиск (категории/карточка), `cian` — фильтры недвижимости/карточка и не входит в товарный поиск. Специальные инструменты описаны в предыдущем аудите `MARKETPLACE_INTEGRATION_AUDIT.md`.

Дата проверки для всех строк в столбце Stage 9 — **2026-12-22, Arena**: live-запрос к источнику не отправлялся. Где указана отдельная дата, это сохранённое прежнее production-наблюдение владельца.

| Источник | Транспорт upstream | Прежнее production свидетельство | Stage 9: дата / среда / результат |
|---|---|---|---|
| `wildberries` | HTTP + возможный DOM/CDP fallback | 22.12: 403, CDP unavailable, 0 offers | 22.12 / Arena / live-запрос не отправлялся; состояние прежнее |
| `ozon` | HTTP → CDP | 22.12: HTTP blocked, CDP unavailable | 22.12 / Arena / live-запрос не отправлялся; состояние прежнее |
| `yandex_market` | HTTP SSR | 22.12: `parser_drift` | 22.12 / Arena / live-запрос не отправлялся; состояние прежнее |
| `detsky_mir` | HTTP; категории/карточка, без text search | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался; text-search не существует по контракту |
| `avito` | CDP; необязательный API только собственного кабинета | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `taobao` | CDP + покупательский вход | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `megamarket` | CDP + покупательский вход | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `lamoda` | HTTP для части card-path; поиск CDP | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `dns` | CDP | 22.12: CDP unavailable на Render | 22.12 / Arena / live-запрос не отправлялся; состояние прежнее |
| `citilink` | CDP | Нет production-пробы; upstream recording 17.11 имел `rate_limited` | 22.12 / Arena / production не тестировался; фикстура не является live-свидетельством |
| `aliexpress` | CDP | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `cian` | CDP; недвижимость | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался; не товарный compare |
| `regard` | HTTP | Нет production offer в доступных записях | 22.12 / Arena / не тестировался |
| `compday` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `bit28` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `mvideo` | HTTP BFF | 22.12: ответ HTTP, 0 результатов, кодировка — лишь гипотеза | 22.12 / Arena / live-запрос не отправлялся; источник не подтверждён |
| `eldorado` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `priceru` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `youla` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `kns` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `nix` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `onlinetrade` | CDP | Нет зафиксированной production-пробы | 22.12 / Arena / не тестировался |
| `vkusvill` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `globus` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `magnit` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `lenta` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `auchan` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `metro` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `pyaterochka` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `perekrestok` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `av` | CDP (Азбука Вкуса) | Нет production-пробы | 22.12 / Arena / не тестировался |
| `dixy` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `lavka` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `yandex_eda` | HTTP → CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `uteka` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `zdravcity` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `eapteka` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `apteka` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `chitaigorod` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `petrovich` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `vseinstrumenti` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `goldapple` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `domlenta` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `baucenter` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `maxidom` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `lemanapro` | CDP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `plati` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `ggsel` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `wmcentre` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `funpay` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |
| `playerok` | HTTP | Нет production-пробы | 22.12 / Arena / не тестировался |

### Итоговые счётчики покрытия

Подсчёт по 51 upstream source ID; категории production-статуса взаимоисключающие, если отдельно не оговорено:

- **Подтверждённо работающие:** 0 (критерий — хотя бы один реальный корректно разобранный offer в BUYWISE production; такого свидетельства нет).
- **Подтверждённо частично работающие по offer-критерию:** 0. `mvideo` отвечал HTTP, но 0 results; это транспортный ответ, не предложение.
- **Production отрицательные/недоступные в прежней пробе:** 4 (`wildberries`, `ozon`, `yandex_market`, `dns`). Условия относятся к тому Render egress и запросу.
- **Production неопределённый ответ без offers:** 1 (`mvideo`).
- **Production не проверены в доступных записях:** 46 (включая те, у которых есть fixture/unit coverage).
- **Транспортные возможности upstream:** 30 HTTP-only; 3 hybrid HTTP/CDP; 16 CDP-required без login requirement; 2 CDP + пользовательский login. Итого 51. CDP задействован в некоторых маршрутах ещё у 3 hybrid источников; всего 21 source использует CDP в хотя бы одном пути.
- **Требуют покупательской авторизации:** 2 (`taobao`, `megamarket`). Четыре опциональных официальных seller/partner API (WB/Ozon/Yandex/Avito) читают преимущественно собственный аккаунт и не равны публичному поиску.

## Исправления в Stage 9

### Цены и условия

Проверка обнаружила, что после API-исправления предыдущего этапа mobile mapper всё ещё сам разбирал цену удалением произвольных символов и принимал ноль; это могло превратить `1.2K` в `12`, хотя upstream/API уже отдали бы её как недостоверную строку. Также клиентский mapper не проверял валюту.

- API и mobile теперь принимают только конечные положительные числа или однозначные строки с максимум двумя десятичными знаками; поддерживаются пробелы-разделители тысяч, запятая и известные RUB-маркеры.
- Ноль, неоднозначная строка, неизвестная валюта и явно не-RUB значение не ранжируются как рубли.
- Для `price_kind` со значением, отличным от `regular`, generic `price`/`current_price` не рассматривается как обычная цена; точные `price_rub`/`everyday_price_rub` по upstream-контракту остаются приоритетными. Так не теряется отдельно сообщённая обычная цена вместе с условной.
- Если цена отсутствует и upstream сообщает условный `priceKind`, карточки web/mobile показывают, что условная цена не входит в обычное рублёвое сравнение. Число условной цены не выдумывается и не извлекается из `price_native`.
- Добавлены регрессионные кейсы: CNY, ноль, `1.2K`, цена только по Wallet/card condition, одновременно обычная + условная цена, валидная `1 299,90 ₽`.

Изменённые файлы по нормализации: `apps/api/src/offers.ts`, `apps/api/test/core.test.ts`, `apps/mobile/src/api/mappers.ts`, `apps/mobile/src/api/types.ts`, `apps/mobile/src/api/__tests__/mappers.test.ts`, `apps/mobile/src/types/offer.ts`, `apps/mobile/src/components/ProductCard.tsx`, `apps/web/src/types.ts`, `apps/web/src/App.tsx`.

### Источники и пустая выдача

- В предыдущем состоянии API сохранял `sourceOutcomes`, но mobile показывал лишь общий текст «частичные результаты»; при нуле офферов не раскрывал конкретный магазин. Web показывал число ответивших, но не список статусов.
- В web добавлено нативное раскрытие статусов всех outcomes (status, offersReturned, errorCode, elapsedMs, retryAfterS). В mobile добавлен сворачиваемый список с той же ключевой диагностикой. API публичные поля не менялись.
- Если outcomes есть и ни один не `ok/success`, UI отдельно сообщает, что ни один источник не подтвердил успешный ответ и пустая выдача не означает отсутствия товара. Фиктивные offers не вставляются.
- Типы mobile mapper дополнены полями outcome `offersReturned` и `errorMessage` (сообщение пока не отображается, чтобы не выводить необязательные upstream details пользователю).

## Search Orchestrator, лимиты, timeout и кэш

Подтверждено кодом, но не нагрузочным/live тестом:

- API `ConcurrencyGate`: по умолчанию max 4 активных MCP вызова и до 16 ожидающих; очередь ждёт не более 15 секунд, затем `503 search_busy`. Диапазон конфигурации: `MCP_MAX_CONCURRENT_CALLS` 1–16; `MCP_QUEUE_TIMEOUT_MS` 0–120000. Это лимит сравнений BUYWISE, не число магазинов внутри одного compare.
- Pipeline вызывает upstream `compare_prices` с timeout 100 с, `compare_from_url` — 120 с. MCP SDK передаёт эти timeout/AbortSignal дальше.
- Compare изолирует каждый source, default per-source ceiling — 45 с через `COMPARE_SOURCE_TIMEOUT`. `COMPARE_OVERALL_TIMEOUT` необязателен; при unset нет явно настроенного upstream общей границы кроме MCP client timeout.
- На 429 upstream не делает повтор; парсит `Retry-After`, формирует `retry_after_s` и cooldown для следующих вызовов. API передаёт поле через `sourceOutcomes`; mobile видит его. Автоматических бесконечных retry в BUYWISE нет.
- Параллельность source fan-out управляется upstream, а не BUYWISE gate. `compare_prices` сохраняет ответы остальных source при per-source ошибках.
- Upstream имеет bounded in-process TTL cache / single-flight для кэшируемых idempotent чтений. BUYWISE не имеет распределённого whole-search cache; повторные API запросы могут заново пройти compare, хоть отдельные connector fetches и могут дедуплицироваться upstream.
- Render `MCP_URL`, token, tenant и loopback layout не менялись. `MARKETPLACE_SOURCES` в `render.yaml` не указана; unset upstream означает все разрешённые источники. Мобильные 14 опций — не backend allowlist; пустой выбор не ограничивает веер 14 магазинами.

Не измерены в Stage 9: fan-out throughput, холодный/тёплый latency, RAM, CPU, burst limits, фактические cooldown в production, cache hit-rate и deduplication между конкурентными сравнениями.

## Product Matching, корзина и поверхность web/mobile

- `apps/api/src/search/match.ts` консервативен: exact выдаётся только по `comparable` upstream или code equality по доступным product/variant/article/title; остальное `unknown`. API не генерирует похожие/альтернативные оценки из текстового сходства. UI умеет разделять exact/similar/alternative/unknown, но отсутствие категории не подменяет догадкой.
- Upstream identity path статически учитывает manufacturer model/MPN/валидный GTIN/variant attributes и несовпадение характеристик; BUYWISE получает upstream `comparable`, но не сохраняет весь `identity`/`evidence` объект. Новый live dataset, достаточный для проверки бренда, модели, EAN, размера, цвета, комплекта, памяти и фото, недоступен; в этом этапе matcher не расширялся синтетическими «реальными» данными.
- Прежние upstream benchmark recordings от 2026-11-17 — исторические, частично падавшие, не подтверждают сегодня live matching. В Stage 9 они не использовались как production results.
- Basket endpoint и собственный Basket Engine не заменялись. Неизвестная доставка не превращается в 0; но отдельный свежий production basket search не выполнялся.
- API/web/mobile tests покрывают синхронные режимы, jobs, SSRF allowlist, source outcomes, grouping/filtering/sorting/cart/favorites, конфигурации тем/дизайн-токены и mapper. Фото провайдера без live ключа и реальный backend не проверялись. Визуальные screenshots в browser/device не снимались; theme tests не равны визуальной проверке light/dark.

## Браузерная архитектура и подтверждение человеком

### Что уже есть в pinned upstream

Важное уточнение относительно общего «worker отсутствует»: в pinned upstream существует `mcp_core.transport.browser_handoff` — ограниченная process-local retention точной CDP-вкладки для ручного прохождения challenge и продолжения той же операции. Это **не** многопользовательский production browser worker и не механизм переноса mobile cookies. Handoff по умолчанию выключен (`CHROME_CHALLENGE_HANDOFF_S=0`); при явном включении требует headed Chrome, client scope и ограничивает lifetime/idle/число leases. Код не сохраняет профиль/куки/page content для последующего durable restore. `compare_browser_snapshot` может передать snapshot удержанной вкладки vision-capable MCP клиенту. BUYWISE app не передаёт эти handoff IDs в свой интерфейс и в Render нет Chrome/CDP.

### Варианты реализации, без внедрения

1. **Нулевой риск/стоимость — внешняя официальная страница + пользовательский возврат.** `Linking.openURL` / системный браузер, показать инструкцию и кнопку «Я завершил проверку». Сессия остаётся в браузере, server-side автоматического возобновления нет; после возврата можно повторить безопасный обычный search, но cookies не копируются. Встроенный browser workaround не обещается.
2. **Device-local WebView handoff.** Android WebView (Chromium) и iOS WKWebView (WebKit) — разные движки и профили, не Chrome; их cookies не становятся server cookies. Только явный источник-доменный allowlist, запрет arbitrary URLs/redirect escapes, JS bridge минимален и получает только согласованные поля после пользовательского действия, сессионные данные не экспортируются. Потребуются отдельный review источников/ToS: автоматизация чтения после challenge может не разрешаться и WebView может блокироваться. Системный браузер может быть предпочтительнее там, где сайт не поддерживает in-app WebView; безопасный возврат — deep link/universal link с коротким одноразовым state, без auth/cookies в URL. Реализация не сделана.
3. **Remote browser worker.** Отдельный приватный сервис/worker pool, не публичный CDP endpoint; очередь с bounded concurrency, таски `queued → running → waiting_for_user → resumed → completed/failed/expired`, сервисная аутентификация backend↔worker, owner-bound opaque lease, allowlisted source/operation, URL/redirect/DNS/IP SSRF guard, отдельный Chromium context/profile на пользователя/сессию, cleanup и audit без URL credentials/cookies. Сессия по умолчанию эфемерная; durable encryption-at-rest с rotation/KMS — только при явном opt-in и после согласования. Повторное использование после restart невозможно без такого encrypted durable storage; безопасное default — закончить/удалить lease и попросить человека пройти вход снова.

**Рекомендуемая последовательность:** пока оставить текущий рабочий desktop CDP handoff в upstream, не подключая его к production API. Сначала сделать UI-only external browser confirmation, которое не обещает server session reuse. После проверки законности/ToS по конкретным источникам — отдельный device-local прототип без cookie export; только если он не подходит, отдельно рассматривать private worker. Никогда не решать CAPTCHA автоматически, не публиковать CDP, не передавать произвольный user URL в авторизованную сессию.

### Ресурсы/стоимость

- `docs/architecture/FREE_BACKEND_HOSTING.md` содержит исторические оценки Render Free: 0.1 CPU / 512 MB на весь API+MCP контейнер; Chrome до первой страницы порядка 150–300 MB RSS и страница добавляет десятки/сотни MB. Python MCP RSS на Render ранее не измерялся. Значит даже один browser context на том же Free instance не имеет безопасного memory/CPU запаса; multi-user worker там не размещать.
- Для планирования, **не как измерение BUYWISE**: резервировать примерно 0.3–0.8 GiB на один активный Chromium+страницу в зависимости от сайта/контента и порядка 0.25–1 vCPU на активную тяжёлую навигацию; concurrent sessions надо измерить на конкретной странице, каждый context добавляет RAM. Пять одновременных сессий могут требовать порядка 2–4 GiB только браузерным процессам, не считая API/worker и burst. Это оценочный диапазон, не обещание пропускной способности.
- Существующий документ приводит Render ориентиры `$25/мес` за 1 CPU/2 GiB и `$85/мес` за 2 CPU/4 GiB, а также платный диск; это не полученная в Stage 9 котировка/проверка текущего тарифа. Перед любым решением нужно перепроверить актуальный тариф и место хранения.
- Local worker на машине владельца мог бы не требовать server bill, но не решает мобильную multi-tenant модель и зависит от включённого компьютера. Render paid service или отдельная VM, private queue/cache/KMS/monitoring увеличат стоимость, сейчас не оценивались точными ценами.
- **Никаких** платных планов, прокси, внешнего browser service, дополнительного хоста, очереди, persistent session store или Render/DNS изменений не создавалось.

## Точный owner-run production smoke (после решения владельца)

Команды предназначены для машины/среды владельца с легальным egress. Не запускайте их из Arena с недоступным сетевым доступом. Python `json.dumps(..., ensure_ascii=False).encode('utf-8')` создаёт корректное UTF-8 тело; никакого PowerShell string→ASCII, полного 49-source fan-out или автоматических повторов. Один запрос на группу; перед повтором одного источника соблюдайте returned `retryAfterS` и правила сайта.

```bash
BUYWISE_API_URL='https://buywise-api-w3cw.onrender.com' python3 - <<'PY'
import json, os, time, urllib.request, urllib.error

base = os.environ['BUYWISE_API_URL'].rstrip('/')
probes = [
    ('беспроводные наушники', ['wb','ozon','yandex_market','dns','citilink','mvideo','eldorado','nix','regard','kns','onlinetrade']),
    ('молоко 3.2%', ['vkusvill','globus','magnit','auchan','metro','lavka','yandex_eda']),
    ('ибупрофен 200 мг таблетки', ['uteka','zdravcity','eapteka']),
    ('дрель аккумуляторная', ['domlenta','baucenter','maxidom']),
    ('учебник математика 5 класс', ['chitaigorod']),
    ('Minecraft Java Edition ключ', ['plati','ggsel','wmcentre','funpay','playerok']),
    ('процессор AMD Ryzen 5 7500F', ['compday','bit28','priceru']),
    ('смартфон Xiaomi Redmi Note 14', ['youla']),
]
for index, (query, sources) in enumerate(probes):
    payload = json.dumps({'query': query, 'sources': sources}, ensure_ascii=False).encode('utf-8')
    request = urllib.request.Request(
        base + '/api/search', data=payload, method='POST',
        headers={'Content-Type': 'application/json; charset=utf-8', 'Accept': 'application/json'},
    )
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            body = json.loads(response.read().decode('utf-8-sig'))
        print(json.dumps({
            'query': body.get('query'), 'complete': body.get('complete'),
            'offers': [{k: o.get(k) for k in ('source','title','priceRub','currency','priceKind','url','productId','observedAt')}
                       for o in body.get('offers', [])],
            'sourceOutcomes': [{k: s.get(k) for k in ('source','status','offersReturned','errorCode','retryAfterS','elapsedMs')}
                               for s in body.get('sourceOutcomes', [])],
        }, ensure_ascii=False))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(json.dumps({'query': query, 'requestError': type(exc).__name__, 'detail': str(exc)[:160}, ensure_ascii=False))
    if index + 1 < len(probes):
        time.sleep(3)
PY
```

Этот smoke проверяет текстовые HTTP/source operations по русским запросам из нескольких категорий; он **не** проверяет link/code/phone photo, все регионы, карточки каждой позиции или CDP ручной handoff. Для каждой «работает» записи нужно сохранить дату, среду, query, исход `sourceOutcomes` и хотя бы один реальный корректно разобранный offer с URL/положительной ценой/валютой. Не сохранять cookies, seller PII, полные HTML captures или секреты. Результат локальной машины маркировать локальным, Render — production; один не заменяет другой.

## Проверки кода и приложения

| Проверка | Результат | Граница доказательства |
|---|---|---|
| `npm test --workspace @buywise/api` | PASS, 37/37 | API unit/route tests и test fixtures, не marketplace live |
| `npm run build --workspace @buywise/api` | PASS | TypeScript build, не Docker/Render deployment |
| `npm test --workspace @buywise/web` | PASS, 17/17 | Web API client/results/storage tests, не браузерный visual QA |
| `npm run build --workspace @buywise/web` | PASS; Vite bundle + `prepare-static.mjs` | Production bundle, не проверка товара и не реальный браузерный рендер |
| `npm test --workspace @buywise/mobile -- --runInBand` | PASS, 15 suites / 80 tests | Jest/native test renderer; не Android/iOS устройство |
| `npm run typecheck --workspace @buywise/mobile` | PASS | TypeScript only; не EAS/Expo build |
| `git diff --check` | PASS | Patch whitespace only |
| Production health/status/search | Не пройдены/не получили HTTP response из-за egress ограничения | см. таблицу live попыток, не считать live success/failure |
| Upstream pytest/ruff/mypy | Не запускались; Python 3.11.2 при upstream requirement ≥3.12 | Нужен пользовательский Python 3.12 environment |
| Browser UI/device screenshot, light/dark visual comparison | Не выполнялись | нужен браузерный renderer или Android/iOS simulator/device |
| EAS/APK | Не запускались | исключено по условиям задачи |

У mobile Jest есть существующее `console.error`-предупреждение о пересечении `act()` в `src/components/__tests__/ui.test.tsx`; тесты проходят, предупреждение не возникло в новых result tests и не подавлялось.

## Изменённые файлы

- `apps/api/src/offers.ts`, `apps/api/test/core.test.ts` — строгие RUB/priceKind правила.
- `apps/mobile/src/api/mappers.ts`, `apps/mobile/src/api/types.ts`, `apps/mobile/src/types/offer.ts`, `apps/mobile/src/api/__tests__/mappers.test.ts` — defense-in-depth нормализация и source outcome поля.
- `apps/mobile/src/components/ProductCard.tsx`, `apps/mobile/src/features/results/ResultScreens.tsx`, `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx` — честная метка условной цены и source-status disclosure/empty-source warning.
- `apps/web/src/types.ts`, `apps/web/src/App.tsx`, `apps/web/src/style.css` — source-status disclosure/empty-source warning и условная цена.
- `docs/architecture/MARKETPLACE_STATUS.md` — исправлена неверная фраза, что пустой mobile selection ограничивает сервер до 14 источников.
- `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md` — этот отчёт.

В Stage 9 код и отчёт пока локальные на текущей ветке; PR не мержился, Render/Blueprint/DNS/тарифы не менялись. Коммит и push — только после финальной проверки локального diff.

## Остаточные блокеры и следующие действия

1. **P0 — владелец запускает UTF-8 POST smoke выше** либо даёт безопасный результат со `sourceOutcomes`; Arena не может проверить Render POST или store egress. Не передавать credentials/cookies в чат.
2. **P1 — разобрать по факту каждый HTTP source:** реальные статус, парсер, price kind, url, latency. Для `yandex_market` нужен scrubbed sanitized HTML с Render egress только при согласии владельца; `mvideo` перепроверить bytes UTF-8. Никаких fixes, основанных только на HTTP 200/предположении.
3. **P1 — измерить Render нагрузку:** 2–3 owner-run ограниченных запросов с dashboard memory/CPU, особенно без `sources` (fan-out up to 49); решить явно, нужен ли default source policy change. Не менять глобальную `MARKETPLACE_SOURCES` на mobile 14 без UX-продуктового решения.
4. **P2 — Product Matching:** после появления новых реальных offers сохранить identity evidence (GTIN/MPN/model/variant attributes) и проверить против title/size/color/storage. Пока exact только на upstream evidence/code match; similar/alternative по тексту не синтезировать.
5. **P2 — CDP UX:** выбрать внешний browser vs device WebView только после source-specific ToS/security review; затем design review короткоживущего user handoff. Remote worker — отдельная согласуемая инфраструктура и budget decision.
6. **P3 — визуальная проверка на device:** проверить результаты/ошибки, фильтры, сортировку, избранное, корзину и светлую/тёмную темы в браузере и симуляторах; bundle/tests не закрывают этот acceptance criterion.
