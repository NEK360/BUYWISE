# Stage 10.7 — интеграция provenance валюты через реальный MCP protocol

**Итог: BLOCKED — сквозная совместимость не доказана.**
Дата проверки: 2026-12-22 (UTC).

## Критерий завершения

Stage 10.7 считается успешным только после получения ответа зарегистрированного upstream-инструмента `compare_prices` через реальный MCP Python `Client.call_tool()` и передачи захваченного `structuredContent` в BUYWISE API test harness с проверкой HTTP JSON ответа. Этого результата нет. Поэтому данный отчёт фиксирует блокировку, а не успешную интеграцию; fixture из MCP ответа и stage-specific e2e-тесты не добавлены.

## Идентичность исходного состояния

- BUYWISE ветка: `arena/463b9ee0-buywise`.
- BUYWISE HEAD: `91b176b78fbb5df5d7e1218069a499e343de5203`.
- PR #3: открыт, base `main`, head соответствует указанному HEAD.
- Upstream submodule: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- Pin patch-файла: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- SHA-256 неизменённого `patches/upstream-currency-provenance.patch`: `7a12137ba5a93f72562da56faf044929965fd5e9dcf6118fa4b74585fa4e1dc8`.

Текущий checkout перед работой проверен. Patch был применён только к временному изолированному извлечению исходного upstream commit в `/tmp`; проверка обратного применения подтвердила, что он накладывается без конфликтов. Submodule, gitlink, исходный patch и workflow не менялись.

## Причина блокировки

Upstream `pyproject.toml` требует Python `>=3.12`; для проверки также требовались `uv` и зависимости из неизменённого upstream `uv.lock`. В окружении доступен только системный Python `3.11.2`.

`uv` версии `0.14.0` был установлен в отдельное временное virtualenv без изменений проекта. Установка управляемого Python 3.12 через `uv python install 3.12` не удалась: первоначальная загрузка завершилась ошибкой TLS `UnknownIssuer`; повтор с системным хранилищем сертификатов завершился TLS `handshake eof`. Проверка GitHub release URL показала перенаправление с `github.com` на `objects.githubusercontent.com`, после которого TLS-соединение не устанавливается. Этот release asset host недоступен в разрешённом для данной среды списке сетевых хостов. Не применялись обходы проверки TLS и не использовались иные источники бинарных интерпретаторов.

Запуск проекта на Python 3.11, изменение `requires-python`, lock-файла или CI-конфигурации не является приемлемой заменой требуемой проверке Python 3.12 с зафиксированными зависимостями. Поэтому upstream environment не синхронизировался и upstream MCP server не запускался.

## Что проверено

### Upstream

- Точная upstream-ревизия извлечена во временный каталог без изменения submodule.
- Существующий patch успешно проверен и применён к этому изолированному дереву: 5 файлов, включая `tests/test_currency_provenance.py`.
- **BLOCKED:** `uv sync --locked` по upstream `uv.lock`, upstream pytest и baseline-vs-patched запуск требуют Python 3.12 и не выполнялись.
- **BLOCKED:** зарегистрированный `compare_prices` не вызывался через отдельный MCP server/transport и настоящий Python `Client.call_tool()`.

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

Имеющийся API unit test проверяет строгую обработку `currency_explicit` и прохождение значений по ответным позициям. Он работает на тестовых данных и **не является** обработкой fixture, полученного из реального MCP wire flow; его результат не закрывает критерий Stage 10.7.

### Не выполнено / не заявляется как PASS

- MCP wire capture fixture из фактического `Client.call_tool()` ответа: **BLOCKED** отсутствием Python 3.12 и запуска upstream сервера.
- Передача захваченного payload в API HTTP harness и проверка фактического HTTP JSON: **BLOCKED**, так как fixture не получен.
- Stage 10.7 integration/regression test, включая проверку наличия `currencyExplicit` у всех присутствующих offers и cheapest-позиций и дополнительные legacy/malformed случаи: **BLOCKED**. Не добавлялись искусственные поля или синтетический fixture.
- Upstream тесты на Python 3.12, upstream lock-based install и baseline/patched runtime comparison: **BLOCKED** той же причиной.
- Stage 9 smoke, который обращается к реальным marketplace источникам: **не запускался** согласно запрету на реальные marketplace-запросы. Offline unit suite Stage 9 выполнен отдельно.
- CI Actions: новые проверки не запускались, так как коммит и push не выполнялись.

## Изменения и дальнейший шаг

Добавлен только этот диагностический отчёт. Предшествующие незакоммиченные изменения Stage 9 сохранены; patch, workflow и submodule не изменялись. Из-за отсутствия обязательного wire capture не создавались fixture и интеграционные тесты, не выполнялись commit/push и не заявляется совместимость upstream Stage 10.4 с BUYWISE Stage 10.5.

Для продолжения Stage 10.7 нужно обеспечить в разрешённой среде Python 3.12 и `uv` (либо предоставить окружение, где upstream lock-файл можно синхронизировать без изменения), затем выполнить реальный MCP server/client flow и использовать только захваченный ответ для API harness. До этого статус этапа остаётся **BLOCKED**.

## Stage 10.7.1 — CI integration (выполнение ожидает GitHub Actions)

**Текущий статус: BLOCKED — CI проверка прошла, но fixture ещё не восстановлен в workspace.** Первый pass [51193300236](https://github.com/NEK360/BUYWISE/actions/runs/51193300236) прошёл upstream suites, MCP stdio capture и BUYWISE HTTP replay; создан artifact `stage10-7-mcp-capture-0cbda2048be0094e3a07a7a59458db53f1f065b1`. Скачать artifact локально нельзя: `gh run download` получил EOF от `productionresultssa5.blob.core.windows.net`, недоступного в Arena; сетевые/TLS ограничения не обходились. Второй run [51198087725](https://github.com/NEK360/BUYWISE/actions/runs/51198087725) прошёл upstream и MCP capture, но HTTP test завершился exit code 1 после добавления runtime assertions; логовые байты недоступны через artifact/log host, поэтому причина зафиксирована как диагностически неразрешённая. Третий pass [51201202352](https://github.com/NEK360/BUYWISE/actions/runs/51201202352) прошёл все шаги, включая HTTP replay; capture proof зафиксировал Python `3.12.16`, uv `0.14.0`, Node.js `v22.24.0`, runner `ubuntu-latest` / image `ubuntu26` (`20261214.36.1`) и точный upstream SHA. Его check annotation fixture была обрезана на 4096 символах, поэтому fixture ещё нельзя восстановить из неё. Следующая попытка использует gzip+base64 в annotation; до извлечения и проверки полного JSON fixture, его сохранения в `apps/api/test/fixtures/` и актуального pass для текущего HEAD этап остаётся BLOCKED. Workflow публикует capture до HTTP replay и диагностические сведения при ошибке. Первая попытка [51193195027](https://github.com/NEK360/BUYWISE/actions/runs/51193195027) завершилась до установки Python, потому что `actions/setup-python` отверг `cache: false`; параметр удалён. Первоначальная локальная Python 3.12/TLS блокировка Stage 10.7 выше сохранена без изменений.

### Аудит до Stage 10.7.1

Проверено непосредственно перед изменениями:

- branch `arena/463b9ee0-buywise`, HEAD `91b176b78fbb5df5d7e1218069a499e343de5203`;
- PR #3 OPEN, head совпадал с этим HEAD, base `main`;
- upstream submodule и patch base pin оба `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`;
- рабочее дерево уже содержало нижеперечисленные посторонние изменения; они зафиксированы и сохраняются отдельно.

Предшествующие Stage 9 и прочие незакоммиченные файлы: изменённые `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`; неотслеживаемые `docs/reports/STAGE_9_2_SMOKE_READINESS.md`, `docs/reports/STAGE_9_3_SMOKE_FINAL_AUDIT.md`, `docs/reports/STAGE_10_1_CURRENCY_PROVENANCE_IMPLEMENTATION.md`, `docs/reports/STAGE_10_2_PYTHON_312_CI_AUDIT.md`, `docs/reports/STAGE_10_3_REPRODUCIBLE_UPSTREAM_CI.md`, `docs/reports/STAGE_10_CURRENCY_PROVENANCE.md`, этот отчёт; `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `scripts/__pycache__/stage9_smoke.cpython-311.pyc`, `tests/test_stage9_smoke.py`, `tests/__pycache__/test_stage9_smoke.cpython-311.pyc`. Файлы Stage 9 не редактировались и не удалялись.

### Реализация, ожидающая CI

- Существующий `.github/workflows/stage10-upstream.yml` расширен без изменения его основной изоляции: свежий checkout upstream идёт в `upstream/`, требует точный base SHA и Stage 10.4 patch checksum, проверяет список изменённых patch путей, устанавливает Python 3.12 и Node 22 на GitHub-hosted `ubuntu-latest`, устанавливает `uv`, выполняет `uv sync --all-packages --locked` и прежние focused/offline tests. Workflow остаётся read-only (`contents: read`), без production secrets; события `push` и `pull_request` включают Stage 10.7.1 файлы.
- `scripts/stage10_7_mcp_stdio_server.py` подменяет только `_SEARCH_IMPLS`/`SOURCES` для трёх детерминированных offline источников. Он импортирует upstream `compare_connector.server`, оставляет зарегистрированный tool, compare pipeline, модели и stdio runtime upstream и запускает upstream `compare_connector.__main__.main()`.
- `apps/api/test/capture_mcp_currency_provenance.py` предназначен для вызова `Client.call_tool("compare_prices")` через настоящий `StdioTransport`; он завершится ошибкой при `is_error`, отсутствии `structured_content`, неверной provenance или отсутствии `cheapest`/`cheapest_comparable`. Fixture сохраняется из фактического `result.structured_content`, а рядом создаётся SHA-256 proof с названием tool и transport.
- `apps/api/test/mcp-currency-provenance.integration.ts` предназначен для передачи этого fixture через BUYWISE `MarketplaceClient` по штатному Streamable HTTP MCP transport, затем через search pipeline и реальный HTTP `/api/search`. HTTP test adapter повторяет захваченный объект; набор compatibility-вариантов создаётся только из копий fixture после отдельной проверки исходных captured значений. Статические Stage 10.5 regression tests остаются без изменений.
- Путь будущего captured fixture: `apps/api/test/fixtures/mcp-currency-provenance-structured-content.json`. До workflow run такого capture в рабочем дереве нет; синтетический JSON туда не записывался.

### Stage 10.7.1 доказательства

| Требуемое доказательство | Состояние до CI run |
|---|---|
| Actions run URL, runner, точные Python/uv версии | Ожидается; фактические значения будут взяты из run logs |
| Checkout и patch на точном upstream base | Workflow проверяет pin, patch SHA-256 и точный manifest; фактическое выполнение ожидается |
| Зарегистрированный tool и MCP transport | Код capture запускает `compare_prices` через FastMCP `Client` + upstream stdio; фактический вызов ожидается |
| `isError`, `structuredContent`, nested `CompareResponse` | Проверяется capture script; результат пока не получен |
| Boolean values в offers/cheapest/cheapestComparable | Контролируемые offers сконструированы с явным RUB, явным CNY и omitted currency; фактическая сериализация ожидается |
| Fixture и происхождение от `Client.call_tool()` | Путь и checksum proof заданы; реального файла пока нет |
| BUYWISE HTTP JSON, strict legacy/malformed cases | Проверяется отдельным HTTP integration test; результат пока не получен |
| Baseline vs patched comparison | Не включён в основной job: он требует второго полного isolated install/start для baseline; отложен до прохождения главного integration теста |
| Submodule и production | В workflow нет операций над gitlink/upstream write, deploy, Render, DNS, production или marketplace endpoint; состояние после публикации будет проверено повторно |
| BUYWISE API/web/mobile tests | PASS: API 49, web 17, mobile 16 suites / 85 tests |
| Web typecheck (`npx tsc --noEmit -p apps/web/tsconfig.json`) | PASS |
| Mobile typecheck (`npm run typecheck --workspace @buywise/mobile`) | PASS |
| API+web builds (`npm run build`) | PASS |
| Mobile iOS и Android exports | PASS; generated exports removed after validation |
| Stage 9 offline unit suite | PASS, 11 tests |
| `git diff --check` и workflow YAML parse | PASS |
| Python 3.12 MCP capture + HTTP fixture replay локально | Не запускались; локальное ограничение Python 3.12/TLS, GitHub Actions — целевое окружение |

Пока не будет фактического GitHub Actions run с capture и зелёной HTTP проверкой, совместимость остаётся **BLOCKED** согласно критериям пользователя. Коммит с утверждением об успешной интеграции и переход к следующему этапу не допускаются.
