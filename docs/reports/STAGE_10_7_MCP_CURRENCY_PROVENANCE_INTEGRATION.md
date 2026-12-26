# Stage 10.7 — интеграция provenance валюты через реальный MCP protocol

**Итог: PASS для Stage 10.7.1 capture → BUYWISE HTTP replay в GitHub Actions.** Baseline-versus-patched comparison не выполнялся и остаётся вне подтверждённых результатов. Сохранённые fixture и `Client.call_tool()` proof восстановлены из успешного run [51205037177](https://github.com/NEK360/BUYWISE/actions/runs/51205037177) annotation без изменения байтов. Финальная версия файлов и отчёта также прошла все capture/replay steps на commit `1124bd2b61bc4c0c206a364de8f91dbdb8a55765` в run [51208387120](https://github.com/NEK360/BUYWISE/actions/runs/51208387120).
Дата проверки: 2026-12-22 (UTC).

## Критерий завершения

Stage 10.7 считается успешным после получения ответа зарегистрированного upstream-инструмента `compare_prices` через реальный MCP Python `Client.call_tool()` и передачи захваченного `structuredContent` в BUYWISE API HTTP test harness с проверкой HTTP JSON. Оба условия прошли в Actions run [51205037177](https://github.com/NEK360/BUYWISE/actions/runs/51205037177). Capture fixture и proof сохранены в `apps/api/test/fixtures/`; тест дополнительно проверил captured provenance values и legacy/malformed compatibility cases. Baseline-versus-patched comparison не запускался.

## Идентичность исходного состояния

- BUYWISE ветка: `arena/463b9ee0-buywise`.
- BUYWISE HEAD: `91b176b78fbb5df5d7e1218069a499e343de5203`.
- PR #3: открыт, base `main`, head соответствует указанному HEAD.
- Upstream submodule: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- Pin patch-файла: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- SHA-256 неизменённого `patches/upstream-currency-provenance.patch`: `7a12137ba5a93f72562da56faf044929965fd5e9dcf6118fa4b74585fa4e1dc8`.

Текущий checkout перед работой проверен. Patch был применён только к временному изолированному извлечению исходного upstream commit в `/tmp`; проверка обратного применения подтвердила, что он накладывается без конфликтов. Submodule, gitlink, исходный patch и workflow не менялись.

## Первоначальная локальная блокировка (историческая)

Этот раздел описывает попытку до CI; ограничение было разрешено GitHub-hosted runner-ом, описанным ниже. Upstream `pyproject.toml` требует Python `>=3.12`; для проверки также требовались `uv` и зависимости из неизменённого upstream `uv.lock`. В локальном окружении доступен только системный Python `3.11.2`.

`uv` версии `0.14.0` был установлен в отдельное временное virtualenv без изменений проекта. Установка управляемого Python 3.12 через `uv python install 3.12` не удалась: первоначальная загрузка завершилась ошибкой TLS `UnknownIssuer`; повтор с системным хранилищем сертификатов завершился TLS `handshake eof`. Проверка GitHub release URL показала перенаправление с `github.com` на `objects.githubusercontent.com`, после которого TLS-соединение не устанавливается. Этот release asset host недоступен в разрешённом для данной среды списке сетевых хостов. Не применялись обходы проверки TLS и не использовались иные источники бинарных интерпретаторов.

Запуск проекта на Python 3.11, изменение `requires-python`, lock-файла или CI-конфигурации не является приемлемой заменой требуемой проверке Python 3.12 с зафиксированными зависимостями. Поэтому upstream environment не синхронизировался и upstream MCP server не запускался.

## Что проверено

### Upstream

- Точная upstream-ревизия извлечена во временный каталог без изменения submodule.
- Существующий patch успешно проверен и применён к этому изолированному дереву: 5 файлов, включая `tests/test_currency_provenance.py`.
- `uv sync --locked` по upstream `uv.lock`, pinned patch validation и upstream offline pytest выполнены в успешном GitHub Actions run на Python 3.12.
- Зарегистрированный `compare_prices` вызван через настоящий Python FastMCP `Client.call_tool()` поверх upstream stdio transport; proof сохранён в `apps/api/test/fixtures/mcp-currency-provenance-call-tool-proof.json`.
- Baseline-versus-patched runtime comparison не выполнялся; никаких выводов о baseline behavioral difference не делается.

### BUYWISE / web / mobile

Независимые локальные проверки с имеющимися Node.js зависимостями выполнены успешно:

| Проверка | Результат |
|---|---|
| `npm test` — API | PASS, 49 тестов |
| `npm test` — web | PASS, 17 тестов |
| `npm test` — mobile | PASS, 16 suites / 85 тестов |
| `npm run build` — API TypeScript | PASS |
| `npm run build` — web production bundle | PASS |
| `npm run typecheck --workspace @buywise/mobile` | PASS |
| `npm run export:ios --workspace @buywise/mobile` | PASS; временные export-файлы после проверки удалены |
| `npm run export:android --workspace @buywise/mobile` | PASS; временные export-файлы после проверки удалены |
| `python3 -m unittest tests/test_stage9_smoke.py` | PASS, 11 тестов |
| `git diff --check` | PASS |

На момент первоначальной локальной блокировки имевшийся API unit test проверял `currency_explicit` на тестовых данных, но не являлся MCP wire capture. Его результат был отдельно от CI integration, которая теперь задокументирована ниже.

### Не выполнено / не заявляется как PASS

- Baseline-versus-patched runtime comparison: **не выполнялся**; требуется отдельный baseline install/start цикл и это явно вне результата данного этапа.
- Live marketplace requests и Stage 9 smoke, обращающийся к реальным marketplace источникам: **не запускались** согласно запрету на реальные запросы. Все Stage 10.7.1 source data были контролируемыми offline fixtures на границе source-data.
- Локальная скачка Actions artifact через artifact blob host: завершилась EOF. Сами fixture/proof восстановлены без изменений через GitHub check annotations из фактически созданных runner-ом файлов.
- Первый run [51193300236](https://github.com/NEK360/BUYWISE/actions/runs/51193300236) прошёл end-to-end до добавления дополнительной runtime proof validation. Run [51198087725](https://github.com/NEK360/BUYWISE/actions/runs/51198087725) завершился ошибкой на BUYWISE replay; причина не установлена. Последующие успешные run-ы подтверждают уже финальные assertions.

## Итог и ограничения

Stage 10.7.1 capture/replay подтверждён на GitHub-hosted runner при Python 3.12; upstream submodule, Stage 10.4 patch и upstream lock-файл не менялись. Рабочий stdio capture использовал настоящий upstream MCP tool/client/serialization; fixture содержит исключительно `result.structured_content` из данного `Client.call_tool()` result. API replay проверил HTTP JSON для captured `currency_explicit` boolean values и отдельные derived compatibility variants. Это подтверждает только описанный integration path и не заменяет baseline-versus-patched comparison. Изменения Stage 9 сохранены отдельно, Stage 9 live smoke не запускался.

Artifact blob download из локального окружения завершился EOF; точные fixture/proof bytes были получены через gzip+base64 check annotations из run `51205037177`, декодированы и сверены с SHA-256 proof: fixture `c4330e4f784c0c4bf6f604a55fc0dd2076f674ec95b2a1ffe7f7b4b09ed74e54`. Файлы лежат рядом с integration test в `apps/api/test/fixtures/`.

## Stage 10.7.1 — CI integration

**Статус: PASS** в run [51205037177](https://github.com/NEK360/BUYWISE/actions/runs/51205037177) (первичный сохранённый capture) и run [51208387120](https://github.com/NEK360/BUYWISE/actions/runs/51208387120) на commit `1124bd2b61bc4c0c206a364de8f91dbdb8a55765` (все функциональные файлы, включая сохранённый fixture, присутствовали в checkout). В обоих runs успешны patch validation, Python/uv/Node setup, locked upstream sync, focused provenance/MCP regressions, upstream offline runtime suite, capture через FastMCP `Client.call_tool()` и upstream stdio, BUYWISE API HTTP replay и artifact upload.

Сохранённый proof подтверждает: upstream SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`; Python `3.12.16`; uv `0.14.0`; Node.js `v22.24.0`; `ubuntu-latest`, runner image `ubuntu26` / `20261214.36.1`; tool `compare_prices`; `is_error=false`; `structured_content_object=true`. Сохранённый fixture SHA-256: `c4330e4f784c0c4bf6f604a55fc0dd2076f674ec95b2a1ffe7f7b4b09ed74e54`. Proof: `apps/api/test/fixtures/mcp-currency-provenance-call-tool-proof.json`; payload: `apps/api/test/fixtures/mcp-currency-provenance-structured-content.json`. Оба файла byte-for-byte восстановлены из check annotation run `51205037177` и proof checksum проверен. В run `51208387120` источник времени в `source_outcomes.observed_at` сгенерировал новые timestamps; его новый capture имел SHA-256 `c13f9a4d0858f34f14959c603dd1ebec58482246f8694139d3909ee75a1c1b55`, поэтому он отличается от сохранённого captured file только в runtime-generated data. Оба capture получены от реального `Client.call_tool()` result; синтетический fixture не использовался.

API HTTP harness проверил исходные boolean provenance для всех трёх offers и cheapest-позиций, а затем missing, `null`, строку `"true"`, число `1` и пустую строку; все malformed/legacy значения дали `currencyExplicit: null`. Baseline-versus-patched comparison не запускался. Первые run-ы: [51193195027](https://github.com/NEK360/BUYWISE/actions/runs/51193195027) — setup ошибка (`cache: false`); [51193300236](https://github.com/NEK360/BUYWISE/actions/runs/51193300236) — полный первоначальный capture/replay pass; [51198087725](https://github.com/NEK360/BUYWISE/actions/runs/51198087725) — replay test failure при более строгих assertions, точная причина не определена; [51201202352](https://github.com/NEK360/BUYWISE/actions/runs/51201202352) — pass всех шагов, но его несжатая fixture annotation была обрезана на лимите GitHub. Run [51205037177](https://github.com/NEK360/BUYWISE/actions/runs/51205037177) использовал gzip+base64 annotations, что позволило сохранить точные bytes. Следующий run [51208387120](https://github.com/NEK360/BUYWISE/actions/runs/51208387120) повторно прошёл capture/replay на commit с сохранёнными fixture/proof. Артефакты обоих run-ов опубликованы в GitHub. `gh run download` локально продолжает завершаться EOF при обращении к blob host; обходы сетевых/TLS ограничений не применялись.

### Аудит до Stage 10.7.1

Проверено непосредственно перед изменениями:

- branch `arena/463b9ee0-buywise`, HEAD `91b176b78fbb5df5d7e1218069a499e343de5203`;
- PR #3 OPEN, head совпадал с этим HEAD, base `main`;
- upstream submodule и patch base pin оба `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`;
- рабочее дерево уже содержало нижеперечисленные посторонние изменения; они зафиксированы и сохраняются отдельно.

Предшествующие Stage 9 и прочие незакоммиченные файлы: изменённые `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`; неотслеживаемые `docs/reports/STAGE_9_2_SMOKE_READINESS.md`, `docs/reports/STAGE_9_3_SMOKE_FINAL_AUDIT.md`, `docs/reports/STAGE_10_1_CURRENCY_PROVENANCE_IMPLEMENTATION.md`, `docs/reports/STAGE_10_2_PYTHON_312_CI_AUDIT.md`, `docs/reports/STAGE_10_3_REPRODUCIBLE_UPSTREAM_CI.md`, `docs/reports/STAGE_10_CURRENCY_PROVENANCE.md`, этот отчёт; `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `scripts/__pycache__/stage9_smoke.cpython-311.pyc`, `tests/test_stage9_smoke.py`, `tests/__pycache__/test_stage9_smoke.cpython-311.pyc`. Файлы Stage 9 не редактировались и не удалялись.

### Реализация и CI acceptance coverage

- Существующий `.github/workflows/stage10-upstream.yml` расширен без изменения его основной изоляции: свежий checkout upstream идёт в `upstream/`, требует точный base SHA и Stage 10.4 patch checksum, проверяет список изменённых patch путей, устанавливает Python 3.12 и Node 22 на GitHub-hosted `ubuntu-latest`, устанавливает `uv`, выполняет `uv sync --all-packages --locked` и прежние focused/offline tests. Workflow остаётся read-only (`contents: read`), без production secrets; события `push` и `pull_request` включают Stage 10.7.1 файлы.
- `scripts/stage10_7_mcp_stdio_server.py` подменяет только `_SEARCH_IMPLS`/`SOURCES` для трёх детерминированных offline источников. Он импортирует upstream `compare_connector.server`, оставляет зарегистрированный tool, compare pipeline, модели и stdio runtime upstream и запускает upstream `compare_connector.__main__.main()`.
- `apps/api/test/capture_mcp_currency_provenance.py` вызывает `Client.call_tool("compare_prices")` через настоящий `StdioTransport`; проверяет `is_error`, `structured_content`, provenance и cheapest-позиции. Fixture сохраняется только из фактического `result.structured_content`; рядом создаётся SHA-256 proof.
- `apps/api/test/mcp-currency-provenance.integration.ts` передаёт fixture через BUYWISE `MarketplaceClient`, штатный Streamable HTTP MCP transport, search pipeline и реальный HTTP `/api/search`. Test adapter повторяет captured object; compatibility-варианты строятся только из копий fixture после проверки исходных captured значений. Stage 10.5 regressions не изменялись.
- Фактические CI capture и proof сохранены как `apps/api/test/fixtures/mcp-currency-provenance-structured-content.json` и `apps/api/test/fixtures/mcp-currency-provenance-call-tool-proof.json`.

### Stage 10.7.1 доказательства

| Требуемое доказательство | Состояние на run `51205037177` |
|---|---|
| Actions run, runner, Python/uv/Node versions | PASS: run URL выше; Python 3.12.16, uv 0.14.0, Node v22.24.0, ubuntu26 image 20261214.36.1 |
| Checkout и patch на точном upstream base | PASS: pin, patch checksum и manifest validation; upstream SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` |
| Зарегистрированный tool и MCP transport | PASS: upstream `compare_prices` через FastMCP Python `Client.call_tool()` и `stdio / StdioTransport` |
| `isError`, `structuredContent` и response object | PASS: `is_error=false`, `structured_content_object=true`; proof сохранён |
| Provenance booleans в offers/cheapest/cheapestComparable | PASS: fixture содержит реальные сериализованные boolean значения; HTTP assertions прошли |
| Fixture и происхождение от `Client.call_tool()` | PASS: fixture/proof сохранены; SHA-256 сверена с proof |
| BUYWISE HTTP JSON, strict legacy/malformed cases | PASS: captured response и missing/null/string/number/empty invalid variants дали ожидаемые результаты |
| Baseline vs patched comparison | НЕ ВЫПОЛНЯЛСЯ; не является частью данного pass |
| Production и live marketplace | Не использовались; нет production/deploy/Render/DNS операций или live marketplace requests |
| BUYWISE API/web/mobile tests и build/typecheck | Локальные PASS до CI, перечислены выше; этот run не был общим suite всего монорепозитория |
| Stage 9 offline suite | Локальный PASS, 11 тестов; Stage 9 smoke/live marketplace не запускался |
| `git diff --check` и workflow YAML | PASS при подготовке изменений |
| Локальный Python 3.12 MCP capture | Не запускался; capture выполнен на GitHub-hosted runner, затем fixture/proof bytes восстановлены из check annotation |
| Локальный replay recovered fixture через BUYWISE HTTP harness | PASS: `BUYWISE_MCP_CAPTURE_PROOF=... node --import tsx --test apps/api/test/mcp-currency-provenance.integration.ts` — 1/1 |

**Результат:** Stage 10.7.1 проходит свои capture→fixture→BUYWISE HTTP acceptance criteria в Actions run `51205037177`. Этот результат не утверждает baseline-versus-patched equivalence; такое сравнение остаётся невыполненным.

## Stage 10.7.1 — текущая проверка PR #3

Этот addendum сохраняет исторические SHA/run-и выше и фиксирует повторную проверку на актуальном checkout, а не переопределяет старые снимки состояния.

### Исходный аудит перед продолжением

- Текущая ветка: `arena/463b9ee0-buywise`; HEAD: `4c273a06b22a6c008625ffeac04c97f379986902` (`Implement Stage 11 access and UX updates`).
- PR #3: `OPEN`, base `main`, head SHA совпадал с HEAD; merge state `CLEAN`.
- Рабочее дерево до этой проверки уже содержало изменения: modified `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`; untracked `docs/reports/STAGE_9_2_SMOKE_READINESS.md`, `docs/reports/STAGE_9_3_SMOKE_FINAL_AUDIT.md`, `docs/reports/STAGE_10_1_CURRENCY_PROVENANCE_IMPLEMENTATION.md`, `docs/reports/STAGE_10_2_PYTHON_312_CI_AUDIT.md`, `docs/reports/STAGE_10_3_REPRODUCIBLE_UPSTREAM_CI.md`, `docs/reports/STAGE_10_CURRENCY_PROVENANCE.md`, `scripts/__pycache__/`, `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `tests/`. Эти Stage 9 и другие незакоммиченные файлы не редактировались, не удалялись и не включались в изменения Stage 10.7.1.
- Upstream submodule gitlink и checked-out SHA: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`; patch pin совпадает. Stage 10.4 patch SHA-256: `7a12137ba5a93f72562da56faf044929965fd5e9dcf6118fa4b74585fa4e1dc8`.
- Stage 10.7.1 capture script, stdio server wrapper, API replay harness, fixture, proof и workflow уже находились в tracked checkout из предшествующих Stage 10.7.1 commits. Изменять workflow или upstream/submodule для этого повторного прохода не потребовалось.

### Текущий GitHub Actions результат

- Актуальный PR-triggered run: [51218389651](https://github.com/NEK360/BUYWISE/actions/runs/51218389651), head `4c273a06b22a6c008625ffeac04c97f379986902`, conclusion `success`. Парный push run: [51218381873](https://github.com/NEK360/BUYWISE/actions/runs/51218381873), тот же head, `success`.
- GitHub check metadata показывает успешное завершение всех Stage 10 job steps: exact pin validation, checkout upstream, `git apply --check`/apply и patch manifest, Python 3.12 setup, uv setup, Node 22 setup, `npm ci`, `uv sync --all-packages --locked`, focused Stage 10.4 tests, upstream offline/operational suites, MCP capture, annotation publication, BUYWISE HTTP replay и artifact upload.
- Run-specific proof, полученный из check annotation актуального job `158202017290`, подтверждает Python `3.12.16`, uv `0.14.0 (x86_64-unknown-linux-gnu)`, Node `v22.24.0`, `ubuntu-latest` / `ubuntu26` image `20261214.36.1`, upstream SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`, tool `compare_prices`, transport `stdio / StdioTransport`, `call_tool_completed=true`, `is_error=false`, `structured_content_object=true`.
- Точная fixture annotation этого run извлечена из GitHub check API и сохранена без изменения JSON структуры в `apps/api/test/fixtures/mcp-currency-provenance-structured-content.json`; run-specific proof сохранён в `apps/api/test/fixtures/mcp-currency-provenance-call-tool-proof.json`. Fixture SHA-256: `187fc3b22e581fd25ac3afe33308b26bc4f7ab7345d62c53f9a52af8705cdcc7`; proof SHA-256: `9f8c5a4b5f2bb385379ee3691249adca4bbb06abcab557a9b8c6c1586f4bffce`. В proof digest совпадает с точными captured fixture bytes. Обновились только runtime-generated `source_outcomes.observed_at` timestamps относительно более раннего checked-in capture.
- `gh pr checks 3`: Stage 10 runner, `gitleaks` и `verify` — `pass`.
- GitHub Actions log ZIP endpoint (`gh run view --log`) из Arena вернул `EOF`; это ограничение получения полного текстового лога. Check-run metadata и gzip+base64 annotations доступны и подтверждают run-specific proof и fixture; не использовались TLS bypass или другой download host.

### MCP structuredContent и BUYWISE HTTP JSON

Фактический `result.structured_content` — объект `CompareResponse` со следующими top-level полями: `query`, `sources_queried`, `sources_ok`, `complete`, `total_offers`, `cheapest`, `cheapest_comparable`, `price_spread_rub`, `offers`, `source_outcomes`, `warnings`, `server_version`. В captured payload три offers и три `source_outcomes` со статусом `ok`:

| Source | currency | captured `currency_explicit` | цена/роль |
|---|---|---:|---|
| `mvideo` | `rub` | `true` | 50 RUB, `cheapest` |
| `nix` | `rub` (model default, аргумент не передавался) | `false` | 100 RUB, `cheapest_comparable` |
| `taobao` | `cny` | `true` | `price_native=20`, `price_rub=null` |

Все три позиции присутствуют внутри `offers`; `cheapest` и `cheapest_comparable` являются отдельными вложенными объектами с теми же captured provenance values. Отдельного upstream offer без `currency_explicit`, с `null` или неправильным типом в данном настоящем capture нет: поле вычисляется patched `MarketOffer` при сериализации. Такие compatibility варианты создаются только после assertion над неизменённым captured payload и прогоняются через HTTP harness; они не выдаются за upstream capture.

HTTP replay проходит fixture через BUYWISE `MarketplaceClient.callTool()` (MCP Streamable HTTP test bridge), search pipeline, `normalizeOffer()`/`normalizeProductCode` и `/api/search` JSON. Captured values сохраняются: offers `true`/`false`/`true`, `cheapest.currencyExplicit=true`, `cheapestComparable.currencyExplicit=false`. Отдельные copies проверены с отсутствующим полем, `null`, `"true"`, `1` и `""`; все дают `currencyExplicit: null` в offers и обеих cheapest позициях. Источник HTTP fixture bridge — capture JSON, а не заново сформированный test response; фактическая upstream MCP capture остаётся сохранённой отдельно.

Baseline upstream без patch и patched runtime comparison **не выполнялся**. Поэтому нет утверждения, что поле отсутствует в baseline по результату сравнения; наличие `currency_explicit` доказано только в patch-applied runner capture.

### Локальные проверки этого продолжения

Проверки выполнялись в Arena checkout. Они дополняют, но не заменяют GitHub Actions Python 3.12 integration:

| Check | Result |
|---|---|
| `npm test --workspace @buywise/api` | PASS — 52 tests |
| `npm test --workspace @buywise/web` | PASS — 17 tests |
| `npm test --workspace @buywise/mobile -- --runInBand` | PASS — 16 suites / 85 tests; UI suite emits existing overlapping `act()` console warnings |
| `npx tsc --noEmit -p apps/web/tsconfig.json` | PASS |
| `npm run typecheck --workspace @buywise/mobile` | PASS |
| `npm run build --workspace @buywise/api && npm run build --workspace @buywise/web` | PASS; static output validation passed |
| `npm run export:ios --workspace @buywise/mobile` | PASS; generated export directory removed after verification |
| `npm run export:android --workspace @buywise/mobile` | PASS; generated export directory removed after verification |
| `python3 -m unittest tests/test_stage9_smoke.py` | PASS — 11 offline tests; no live Stage 9 smoke or marketplace request |
| `BUYWISE_MCP_CAPTURE_PROOF=... node --import tsx --test apps/api/test/mcp-currency-provenance.integration.ts` | PASS — 1/1 HTTP replay against the current run-specific fixture/proof |
| `git diff --check` | PASS before report/fixture update; final staged diff check is recorded with this commit |
| Local Python 3.12 MCP capture | Not run; local TLS/Python limitation above remains. Current successful capture is GitHub Actions, not a local substitute. |

### Границы и результат

Текущий submodule gitlink остался `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`; `patches/upstream-currency-provenance.patch`, upstream `pyproject.toml`/`uv.lock`, pricing, UI, smoke classification и marketplace architecture не изменялись. Не было live marketplace calls, production API/Render/secrets/DNS изменений, upstream writes или PR merge/close. Stage 10.5 compatibility tests остаются сохранёнными.

**Совместимость: PASS** — на актуальном PR head настоящий upstream MCP `Client.call_tool()` capture получен и успешно прошёл через BUYWISE HTTP API replay в успешном GitHub Actions run `51218389651`. Stage 10.7.1 не означает baseline-versus-patched comparison; этот необязательный диагностический сценарий остаётся непроверенным.


## Addendum — точная проверка upstream pin d6d7c783 (2026-12-26)

### Итог

Основной PR #14 обновлён на upstream commit `d6d7c78310790b7e2c0f47f7404213f7edca7f58`. До переноса pin получены оба обязательных подтверждения:

- Upstream [PR #2](https://github.com/NEK360/ru-marketplace-mcp/pull/2): [CI run 51866417618](https://github.com/NEK360/ru-marketplace-mcp/actions/runs/51866417618) — **19/19 jobs SUCCESS**; все Linux, Windows и macOS matrix jobs завершились успешно, включая macOS Python 3.12/3.14 и macOS CDP simulator. [Image check 51866417626](https://github.com/NEK360/ru-marketplace-mcp/actions/runs/51866417626) — **PASS**.
- BUYWISE exact-pin Stage 10 [run 51866480525](https://github.com/NEK360/BUYWISE/actions/runs/51866480525) — **SUCCESS**, все 23 шага job выполнены. Guard, gitlink/base SHA, checkout exact upstream revision и применение неизменённого Stage 10.4 patch прошли.

### Результаты точного Stage 10

- Focused Stage 10.4 provenance/MCP-wire tests: **24 passed**.
- Upstream offline runtime suite: **13,210 passed, 2 skipped, 61 deselected** (19m23s).
- Upstream operational suite: **936 passed**.
- Реальный Python FastMCP `Client.call_tool("compare_prices")` по stdio: `call_tool_completed=true`, `is_error=false`, `structured_content_object=true`.
- Proof зафиксировал `upstream_sha=d6d7c78310790b7e2c0f47f7404213f7edca7f58`, Python 3.12.16, uv 0.14.0, Node v22.24.0; SHA-256 captured fixture: `00bda006863e20c034a5ac3246a37fbabeb151919bc8b88b1158cd6beb71e63f`.
- BUYWISE HTTP integration replay: **1 passed, 0 failed**.
- Artifacts: `stage10-offline-runtime-log-e9fdcc435d45ac267fec06e6dbeb9b2975dcb8f2` и `stage10-7-mcp-capture-e9fdcc435d45ac267fec06e6dbeb9b2975dcb8f2`.

### Перенос в PR #14

- `vendor/ru-marketplace-mcp` gitlink и `patches/upstream-currency-provenance.base-sha` установлены в `d6d7c78310790b7e2c0f47f7404213f7edca7f58`.
- `.github/workflows/stage10-upstream.yml` синхронизирован с проверенным bounded workflow: 45 минут на job, 20 минут на offline runtime suite, 5 минут на operational tests, MCP capture и API replay; offline log загружается даже при ошибке/timeout.
- Stage 10.4 patch не изменялся; его SHA-256 по-прежнему `7a12137ba5a93f72562da56faf044929965fd5e9dcf6118fa4b74585fa4e1dc8`.
- Это перенос проверенного submodule pin в Draft PR #14, а не слияние PR и не production deployment.
