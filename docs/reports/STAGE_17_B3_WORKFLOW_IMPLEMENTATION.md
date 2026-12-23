# Stage 17-B3 — workflow implementation и изолированный smoke

**Дата:** 2026-12-22 UTC

**Статус:** **READY WITH BLOCKERS**

**Режим этого этапа:** только код, статический аудит и тесты на локальном mock. GitHub Actions, Docker/Compose, BUYWISE API, MCP и тестовая сеть **не запускались**. К marketplace, production и Render запросов не было.

## 1. Снимок проекта до реализации

- Ветка: `arena/463b9ee0-buywise`.
- HEAD на начало B3: `853289c7199e0ef82b6217986aeac18405b9e01e`.
- PR #3 оставался `OPEN`, не мержился.
- Зафиксированный upstream gitlink и checkout: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- На этом исходном HEAD последние известные проверки PR: CI `51396786639`, Gitleaks `51396786370`, Stage 10 upstream validation `51396786477` — все `success`. Они проверяли исходный HEAD, не артефакты B3.
- После подготовительного commit `b2aa794a99e0b4873cf77748d70b57bcffb639cb` на те же три PR checks получены `success`: CI `51403907130`, Gitleaks `51403907121`, Stage 10 upstream validation `51403907208`. Последний — существующая офлайн-проверка Stage 10; это не Stage 17-B3 workflow и не проверка Docker isolation. Сам B3 workflow остался незапущенным.
- В рабочем дереве до B3 были чужие modified/untracked файлы (API/mobile/docs/tests/scripts и mobile export); они оставлены без изменений. Изменение `.dockerignore` относится к B3 и включено только для защиты build context.

## 2. Реальный блокер первого ручного запуска

Проверены официальные GitHub Actions docs:

| Trigger | Фактическое правило | Решение B3 |
|---|---|---|
| `workflow_dispatch` | Для dispatch workflow должен присутствовать в default branch; до этого нет доступного первого ручного запуска для PR-only YAML. Выбор ref в UI/API не снимает требование первоначальной доступности workflow. | Выбран как единственный trigger подготовленного файла, но запуск сейчас заблокирован. |
| `repository_dispatch` | Обработчик должен находиться в default branch; нужен отдельный отправитель event. | Не используется: не решает PR-only блокер и увеличивает поверхность запуска. |
| `workflow_call` | Это reusable workflow, вызываемый другим workflow; он сам не предоставляет независимую кнопку ручного запуска. | Не используется: не решает безопасное первичное исполнение PR-only кода. |
| `push` | Может запускать workflow, определённый в pushed branch. | Не используется: это автоматический запуск PR-кода и не соответствует ручному, отдельно разрешаемому smoke. |
| `pull_request_target` / обходной trigger | Может запускать привилегированный workflow в контексте базовой ветки при работе с PR-кодом. | Не добавлялся; это не допустимый способ обхода блокера. |

**Следствие:** подготовленный workflow нельзя безопасно запустить сейчас, пока его нет в default branch. Merge PR #3 запрещён. Публикация в default branch, её изменение либо любое иное решение, позволяющее первичный запуск, остаётся за владельцем и требует отдельного согласования. Не следует считать, что YAML в PR-ветке уже доступен для `workflow_dispatch`.

Официальные источники (прочитаны 2026-12-22):

- [Manually run a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) — default-branch requirement для `workflow_dispatch` и UI.
- [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) — правила `push`, `repository_dispatch` и `workflow_dispatch`.
- [Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) — semantics `workflow_call`.

## 3. Подготовленные файлы

- `.github/workflows/stage17-b3-isolated-smoke.yml` — manual-only workflow с обязательным SHA для подтверждения оператором.
- `.dockerignore` — исключает Git metadata, `.env*`, registry/auth config, SSH/key/certificate/credential material, caches, локальные профили, exports и logs из Docker build context.
- `infra/stage17-b3/compose.yml` — ровно три сервиса: `api`, `mcp`, `smoke`; у всех ровно одна Compose-сеть `isolated` с `internal: true`.
- `infra/stage17-b3/Dockerfile.api` — API и smoke runner на основе API workspace и root `package-lock.json`; в image не копируются `.env`, web/mobile source либо рабочее дерево целиком.
- `infra/stage17-b3/Dockerfile.mcp` — Python 3.12, pinned `uv`, только upstream workspace и `uv.lock`; checkout submodule не менялся.
- `infra/stage17-b3/smoke.mjs` — ограниченный protocol/API client; никакого вызова MCP tools.
- `infra/stage17-b3/smoke-policy.mjs` — allowlists и fail-closed проверки адресов/маршрутов.
- `infra/stage17-b3/smoke-policy.test.mjs` — тесты allowlist, адресов, маршрутов, timeout и unavailable на локальном mock.
- `infra/stage17-b3/validate-compose.mjs` — статическая схема и runtime-инспекция Docker network/attachments/ports/mounts/routes.
- `infra/stage17-b3/validate-compose.test.mjs` — позитивные и отрицательные тесты Compose security policy.

## 4. Workflow и последовательность выполнения (только план; workflow не запускался)

- Единственный trigger — `workflow_dispatch`; нет `push`, `pull_request`, `pull_request_target`, `repository_dispatch` или скрытого auto-trigger.
- Standard GitHub-hosted `ubuntu-24.04`, `timeout-minutes: 20`, `permissions: {}` на workflow/job. В YAML не используется ни один `uses:` action: публичный BUYWISE source и submodule получает обычный `git fetch`; репозиторий и upstream URL сверяются с фиксированными GitHub URL до загрузки submodule. Git credential/token не создаётся и не сохраняется.
- Обязательный `reviewed_commit` сравнивается с event SHA и фактическим `HEAD`. Upstream submodule проверяется на точный SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- Build и все зависимости загружаются до создания/старта контейнеров. На runner host для этого остаётся интернет; workflow **не утверждает**, что сам host изолирован от egress.
- Для будущего разрешённого запуска ephemeral bearer token и tenant генерируются Python `secrets` только в директории конкретного job под `RUNNER_TEMP`, с umask `077`. Значения записываются только в файл с ограниченными правами; не попадают в GitHub outputs, logs или artifacts. В этом B3 credentials не создавались.
- До старта protocol smoke workflow валидирует Compose JSON, создаёт только три контейнера своего уникального project и проверяет `Internal=true`, единственную network attachment, отсутствие host port bindings/volumes и отсутствие IPv4/IPv6 default route в работающих API/MCP контейнерах. Любая ошибка проверки останавливает smoke. Smoke-контейнер повторяет route guard первым действием до HTTP/MCP запроса.
- В конце предусмотрен `if: always()` cleanup только своего идентификатора: адресный `docker compose ... down --volumes --remove-orphans` и удаление только собственного каталога в `RUNNER_TEMP`. Глобальный prune отсутствует.

## 5. Allowlist протокола

Smoke разрешает только:

- MCP `initialize`, ожидаемое `notifications/initialized`, `tools/list` и чтение схем;
- отрицательные проверки без bearer token, с неправильным token и с неправильным tenant; затем одну успешную аутентификацию;
- BUYWISE `GET /healthz` и `GET /api/status` по Compose DNS `api`; API обращается к MCP по `http://mcp:8000/mcp`;
- ограниченные локальные unit mocks для unavailable/timeout.

Код не реализует и не вызывает `tools/call`; наличие compare-tools в `tools/list` означает только проверку выдачи списка/схем. В частности запрещены `compare_prices`, `compare_from_url`, `compare_basket`, `compare_sources`, marketplace adapters/search и любые неизвестные MCP methods/API routes. `/api/status` статически проверен: он выполняет MCP list-tools только при настроенных тестовых credentials; он не вызывает source adapter. `/api/marketplaces` и search endpoints не вызываются.

## 6. Проверки и непроверенные пункты

### Выполнено в sandbox

- `node --test infra/stage17-b3/smoke-policy.test.mjs infra/stage17-b3/validate-compose.test.mjs` — **6 tests passed**; timeout/unavailable проверки используют только локальный loopback mock.
- `node --check` для всех пяти `.mjs` файлов — успешно.
- YAML parsing workflow и Compose через доступный `js-yaml`; workflow static check подтвердил единственный trigger `workflow_dispatch`, пустые permissions и отсутствие Actions `uses:`; встроенные bash-блоки проверены через `bash -n`.
- Compose security validator на разобранной схеме и отрицательных вариантах — успешно.
- `git diff --check` — успешно; секреты/credentials в B3 не записывались.

### Не запускалось и не является PASS

- `docker compose config`: **NOT RUN** — Docker/Compose в sandbox отсутствует.
- Docker build/create/start, workflow, API, MCP, protocol smoke, runtime network/route checks — **NOT RUN**.
- Ни одного сетевого запроса в тестовую среду, production, Render или marketplace не было.

## 7. Ограничения и решения владельца

1. Нельзя сделать безопасный первый dispatch при текущем PR-only расположении файла. Для продолжения нужен отдельный выбор владельца относительно default-branch availability; PR #3 не мержить без такого решения.
2. Compose `internal: true` и route проверки пока статически подготовлены, но реальная реализация Docker Engine на GitHub runner не проверялась. Если будущая проверка недоступна или неоднозначна, smoke должен завершиться до protocol traffic.
3. Runner host использует интернет для checkout/build/dependency downloads до старта служб; эта схема обеспечивает проверку изоляции контейнеров, а не egress-isolation самого runner host.
4. Тегированные базовые образы указаны точными Node/Python release tags; Docker image digest и фактическую доступность тегов в данной среде не проверяли.

## 8. Итог

Артефакты B3 подготовлены для review, статические и локальные mock-проверки прошли. Это **не разрешение на запуск** и не подтверждение Compose isolation. Из-за default-branch requirement для первого `workflow_dispatch` и невозможности проверить Docker/Compose в sandbox итоговый статус: **READY WITH BLOCKERS**. Остановиться здесь и ждать отдельного решения владельца; workflow, PR merge и runtime не выполнять.
