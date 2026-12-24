# BUYWISE — Stage 13.1: сквозная проверка корзины

**Статус: частично выполнен.** Воспроизводимые дефекты состояния и защиты от некорректного Basket-ответа исправлены и покрыты тестами. Выполнены изолированные API→MCP и React DOM-проверки. Полноценный запуск в настоящем браузере (Playwright/Cypress) недоступен: соответствующий раннер и браузерный бинарник в проекте/окружении не установлены. JSDOM-проверка не объявляется настоящим browser E2E. Live marketplace и production-запросы не выполнялись.

## 1. Git, PR и CI до Stage 13.1

- Ветка: `arena/463b9ee0-buywise`.
- HEAD до изменений: `8706b9491fa59723ce49fa58cc7fd2e353ee5a0e` (`8706b94`), origin указывал на тот же commit.
- Stage 13 feature-коммит `60303df` присутствует; последующие коммиты сохранения состояния также присутствуют: `a0d5e24`, `4f9918c`, `8706b94`.
- PR #3: **OPEN**, head `arena/463b9ee0-buywise`.
- До новых изменений checks для HEAD `8706b94` завершились успешно: `verify` — pass, `gitleaks` — pass, upstream offline validation (Python 3.12) — pass. Run upstream validation `51334661802` имел `headSha=8706b9491fa59723ce49fa58cc7fd2e353ee5a0e`, conclusion `success`; длительность — 20m24s.
- После последующего Stage 13.1 commit checks требуется проверить повторно. До их завершения успешные статусы SHA `8706b94` не считаются результатом новой ревизии.
- Существовавшие dirty/untracked Stage 9/10/12 файлы перечислены в конце отчёта и сохранены без изменений.

## 2. Аудит архитектуры и E2E-инфраструктуры

Путь реализации:

1. `apps/web/src/App.tsx` загружает локальную корзину `buywise-cart-v2`; добавление того же offerKey увеличивает `quantity` в одной строке, а не создаёт дополнительную строку.
2. Web передаёт в `/api/basket/compare` только различные названия позиций. При `quantity !== 1` или повторном нормализованном названии запрос блокируется до fetch.
3. `apps/api/src/index.ts` валидирует массив, длину, типы, ограничение 2–15 позиций и допустимость `sources`; обрезает внешние пробелы и отклоняет повторения без учёта регистра как `duplicate_items` до вызова MCP.
4. API вызывает `MarketplaceClient.callTool('compare_basket', ...)` через MCP-клиент и возвращает `result` как получен, с `checkedAt`.
5. `presentBasketResult` переводит доступные поля ответа в UI-модель; Web показывает найденные/отсутствующие позиции, покрытие, предупреждения и суммы известных цен товаров.
6. Локальная корзина сохраняется через `saveCart`; ошибки сравнения не очищают её.

Upstream-контракт в закреплённом `packages/compare-connector/src/compare_connector/basket.py` принимает 2–15 различных текстовых запросов, не количество. Он предоставляет per-item и per-store сопоставимые RUB-цены, признаки покрытия, пропуски, ошибки источников и split-агрегацию. В Basket response-контракте нет идентификаторов продавца/отправления, стоимости доставки, дополнительных сборов или подтверждённого конечного заказа. Поэтому эти суммы не рассчитываются в BUYWISE.

**Браузерная инфраструктура:** в Web workspace нет Playwright, Cypress или отдельного browser test runner; установленного Chromium/Chrome binary также не найдено. JSDOM уже установлен транзитивно через существующий mobile Jest/Expo toolchain; новая тяжёлая browser-зависимость не добавлялась. Использован настоящий React DOM с JSDOM и контролируемым fetch — это synthetic DOM integration, но не проверка Chromium/Firefox/WebKit, layout или реальной клавиатурной модели браузера.

## 3. Исправленные дефекты и regression tests

1. **Устаревший ответ мог перезаписать состояние после изменения корзины.** До исправления add/remove/quantity очищали показанный результат, но уже отправленный запрос мог позже вернуть результат для прежнего состава. Теперь изменение корзины увеличивает request generation, abort-ит fetch и игнорирует завершение старого запроса.
2. **Повторный быстрый клик мог запустить параллельные сравнения.** Проверка одного React state `basketLoading` могла видеть устаревшее значение в пределах одного event turn. Синхронный `AbortController` ref не допускает второй активный вызов.
3. **Некорректный успешный JSON мог уронить представление.** Web теперь проверяет, что `result` — объект, а presentation normalizer игнорирует malformed optional arrays/rows вместо вызова `.map` по строке/null. `warnings` отображаются только из строкового массива.
4. **Timeout мог показать техническое англоязычное сообщение.** Timeout теперь получает отдельное русское сообщение о том, что запрос не завершился, с подтверждением сохранения корзины.
5. Добавление, изменение количества, удаление и очистка корзины централизованно инвалидируют активное сравнение и удаляют его результат/ошибку; добавление работает от функционального актуального state.

Все дефекты воспроизводятся тестами в контролируемом DOM; новые проверки находятся в `apps/web/test/basket.dom.integration.test.tsx`, `apps/web/test/basketPresentation.test.ts`, `apps/api/test/basket.integration.test.ts`.

## 4. Проверенные пользовательские сценарии

| Сценарий | Проверка и результат |
|---|---|
| 1. Обычная корзина | В React DOM из локально сохранённых тестовых favorites добавлены два разных offers; кнопка сравнения отправила один POST с двумя различными названиями; контролируемый ответ отобразился. |
| 2. Повторный товар | Один и тот же offer повторно добавлен через UI в корзину; сохранилась одна строка с quantity 2, не отдельные позиции. |
| 3. Количество > 1 | Compare остановлен до fetch, показана русская причина; число в корзине и localStorage сохранены. API отдельно отклоняет повторные названия. |
| 4. Не найдены все позиции | Частичный ответ сохранил найденное предложение, показал пропуск и неполное покрытие. |
| 5. Частичный ответ источников | Тестовый MCP-ответ содержит item-level `sources_failed` и basket warning; API pass-through и UI сохраняют/показывают частичный результат. |
| 6–7. Доставка и сборы неизвестны | В UI отображается, что доставка/сборы неизвестны и окончательная стоимость не подтверждена. `deliveryRub`, `additionalFeesRub`, `finalOrderTotalRub` остаются `null`; ноль не подставляется. |
| 8. API error/timeout/offline | Проверены HTTP 502, TypeError (недоступность) и TimeoutError на Web fetch boundary; сообщения понятны, корзина остаётся в localStorage, повторный запрос после ошибки успешно отображает legacy-ответ. |
| 9. Повторный запуск и состав меняется во время запроса | Двойной быстрый click создал ровно один вызов. Во время следующего ожидающего ответа удалена позиция; пришедший позже stale result не отобразился. Перемонтирование компонента восстановило оставшуюся корзину из localStorage. |
| 10. Legacy API response | Ответ с `items`/`split_basket_total_rub` без новых optional-полей отображается без ошибки. Пустой объект и некорректные optional-массивы безопасно деградируют. |

Критерии пустой корзины и одной позиции проверены в API integration (HTTP 400 без MCP-вызова); DOM-тест начинает с пустой корзины перед добавлением тестовых позиций, но не прогоняет все empty-state/one-item действия в реальном браузере.

## 5. API integration tests и граница MCP

Новый `apps/api/test/basket.integration.test.ts` запускает отдельный BUYWISE API процесс и локальный MCP Streamable HTTP server через установленный MCP SDK. Это проходит настоящую цепочку `Fastify route → MarketplaceClient → MCP protocol transport → tool handler → HTTP JSON`. MCP handler специально контролируемый и synthetic; он не импортирует upstream connector и не ходит к marketplace.

Проверено:

- валидный запрос, trim пробелов, точные tool name и аргументы (`items`, `per_source_limit`, `sources`, `in_stock_only`, `sort_by`), ровно один tool call;
- отсутствие `items`, пустой массив, одна позиция, неверный элемент, >15 позиций и неверный тип `sources` — 400, ноль вызовов MCP;
- пробелы и case-insensitive duplicate — код `duplicate_items`, ноль MCP-вызовов;
- partial response и extra upstream field проходят без потери данных;
- legacy response без новых полей и пустой `{}` проходят как успешные ответы;
- MCP `isError` становится стабильным 502 `marketplace_unavailable`; после него retry успешен;
- точное суммарное число вызовов соответствует только валидным запросам.

Тестовые ответы прямо обозначены synthetic. Они подтверждают границу протокола и интеграцию BUYWISE, но не являются доказательством вызова зарегистрированного upstream `compare_basket`. Реальные upstream Basket вызовы в этом этапе запрещены/не запускались.

### Ограничение timeout на серверной MCP-границе

Web timeout проверен имитацией timeout-ошибки на fetch boundary. Реальный истёкший MCP deadline не ожидался: Basket route задаёт `MarketplaceClient.callTool(..., 150_000)` (150 секунд), а тестовый серверный MCP transport для такого прогона не имеет короткой настройки. Проверен ответ MCP `isError`, но не фактический 150-секундный истёкший вызов. Это остаётся непроверенным.

## 6. Денежные значения и provenance

- Normalizer принимает только конечные положительные числа для отображаемых `*_rub` сумм; `null`, отсутствующее, `0`, `NaN` и неверная форма не становятся известной ценой.
- Поля Basket API названы `price_rub`/`total_rub`; только их рублёвые суммы отображаются с подписью «известные цены товаров». Ответ не сообщает подтверждённые shipping/fee/final-order значения.
- Обычная и synthetic partial корзина показывают найденные суммы независимо от доставки; UI ясно сообщает, что они не являются полной стоимостью заказа.
- Валютная provenance существующего API (`currencyExplicit`) проверяется regression-тестом и Stage 10.7.1 capture/replay отдельно. Basket aggregate не несёт такой provenance на каждую цену. В этом этапе не добавлялись FX, конвертация или смешение неподтверждённых валют.
- Отдельный Stage 10.7.1 replay через сохранённый capture не является live marketplace тестом и не превращается в подтверждение Basket source data.

## 7. UX, доступность и адаптивность

Проверено в DOM-тесте: текст duplicate-quantity ошибки, `role="alert"` на ней, loading disables compare button, native quantity button получает фокус, частичное покрытие/пропуски и сообщения о неизвестных расходах читаемы из DOM. Визуальная система и геометрия не менялись.

Не проверено в настоящем браузере: фактическая Tab-последовательность, скринридер, viewport breakpoints/layout, visual regression и производительность рендеринга в браузерном движке. JSDOM не рассчитывает layout; эти пункты требуют будущего browser runner или ручного браузерного smoke в разрешённой non-production среде.

## 8. Производительность и стабильность

- DOM сценарий повторного клика подтвердил один POST вместо двух.
- Смена корзины во время pending fetch инвалидирует ответ и отправляет abort signal; тестовый fetch специально игнорировал abort, чтобы проверить дополнительную защиту request-generation.
- 5 000 вызовов чистого `presentBasketResult` на синтетическом payload (15 item rows, 49 marketplace rows) заняли **46,88 ms** в текущем sandbox. Это локальное микроизмерение нормализатора, не browser benchmark, API load-test или marketplace latency.
- Массовых запросов и реальных источников не было.

## 9. Фактически выполненные проверки

### Unit tests

- `npm test` — завершилась с кодом 0: API **65/65**, Web **23/23** (включая JSDOM integration), Mobile Jest **16 suites / 85 tests**. Mobile suite вывела известные console warnings о пересекающихся `act()` вызовах; Jest завершился успешно.
- API build и Web production build/статическая проверка — успешно (`npm run build`).
- Mobile TypeScript — успешно (`npm run typecheck --workspace @buywise/mobile`).

### API integration tests

- `node --import tsx --test apps/api/test/basket.integration.test.ts` — **5/5** тестов прошли на отдельном синтетическом MCP boundary, включая нижнюю/верхнюю границу длины названия.

### Synthetic DOM UI integration (не настоящий browser E2E)

- `node --import tsx --test apps/web/test/basketPresentation.test.ts apps/web/test/basket.dom.integration.test.tsx` — **6/6** тестов прошли; React App смонтирован в JSDOM, API ответы контролируемые и synthetic.
- Полный Web suite в `npm test` — **23/23**; workspace test script включает `.test.tsx` synthetic DOM suite.

### Offline fixtures / related regression checks

- `python3 -m unittest tests/test_stage9_smoke.py` — **11** offline тестов, успешно.
- Stage 10.7.1 saved fixture replay: `BUYWISE_MCP_CAPTURE_PROOF=apps/api/test/fixtures/mcp-currency-provenance-call-tool-proof.json node --import tsx --test apps/api/test/mcp-currency-provenance.integration.ts` — **1/1**; synthetic replay bridge над сохранённым capture, не live request.
- Stage 12.2 corpus-тест выполнен внутри API suite; вывод: 149 queries (productTypes 149/149, brands 149/149, models 109/149, бюджет 149/149, attributes 146/149, multiProduct 147/149, intent 19/25).
- Stage 12.3 audit: `node --import tsx apps/api/test/query-understanding-stage-12-3-audit.ts /tmp/stage13-1-stage12-3.json` — завершился; v1 149 запросов, v2 120 запросов и 8 групп. Это query-understanding audit, не Basket benchmark.
- Отдельного Stage 12 benchmark, измеряющего Basket, в репозитории не обнаружено/не запускалось.
- `git diff --cached --check` по точному списку Stage 13.1 файлов — успешно перед коммитом.

### Live tests

Ни одного live marketplace, production, Render или checkout запроса не выполнялось.

## 10. Непроверенное / блокеры

- Настоящий browser E2E в Chromium/WebKit/Firefox и pixel/layout responsiveness — **не выполнен**: в checkout нет Playwright/Cypress, браузерный бинарник не установлен. Выполнена лишь JSDOM React DOM integration; она не эквивалентна настоящему browser E2E.
- Upstream basket tool с реальными marketplace sources — **не запускался**. API integration заканчивается на контролируемом MCP tool handler.
- Реальный серверный 150s timeout — **не ожидался**; проверены MCP error и Web-side timeout handling.
- Переход из пустой корзины/одной позиции протестирован на API boundary, но полный пустой/одна позиция UX в настоящем браузере не проверен.
- Скринридер и клавиатурная последовательность, реальный мобильный viewport и браузерная accessibility audit — не запускались.
- Поведение доставки, сборов и финальной стоимости не подтверждено upstream-контрактом, поэтому эти величины остаются неизвестными.
- Новые Stage 13.1 tests должны получить собственные GitHub checks после отправки коммита; CI с предыдущего HEAD не считается проверкой этого изменения.

## 11. Изменённые пути и Git

Предполагаемые Stage 13.1 файлы коммита: `apps/web/src/App.tsx`, `apps/web/src/basketPresentation.ts`, `apps/web/test/basketPresentation.test.ts`, `apps/web/test/basket.dom.integration.test.tsx`, `apps/api/test/basket.integration.test.ts`, этот отчёт. Только эти пути должны попасть в Stage 13.1 commit.

Сохранены, не редактировались и не стадировались ранее dirty/untracked файлы: `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`, отчёты Stage 9.2/9.3, Stage 10.1/10.2/10.3/Currency Provenance, Stage 12.1, `scripts/__pycache__/`, `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `tests/`.

## 12. Следующий шаг

После публикации Stage 13.1 commit проверить GitHub Actions/Gitleaks именно на новом HEAD. Для полного критерия Stage 13.1 отдельно нужен browser runner в разрешённой тестовой среде (или ручной браузерный smoke без production/live sources), включая layout/keyboard/a11y; затем повторить корзинные сценарии в реальном браузерном движке. До этого этап нельзя считать полностью подтверждённым. Checkout allocation, live marketplace и Stage 13.2 не входят в этот отчёт.
