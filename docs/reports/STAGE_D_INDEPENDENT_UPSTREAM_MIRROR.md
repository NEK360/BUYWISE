# Stage D — переключение upstream submodule на независимое зеркало

**Дата:** 2026-12-22 UTC.
**Режим:** изменён только URL submodule; production, Render и marketplace endpoints не использовались.
**Ветка:** `arena/463b9ee0-buywise`.
**PR #3:** остаётся OPEN, не смержен.
**Gitlink до и после:** `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.

## Итог

URL submodule `vendor/ru-marketplace-mcp` переключён с
`https://github.com/Vladimir-Human/ru-marketplace-mcp.git` на
`https://github.com/NEK360/ru-marketplace-mcp.git`.

Зеркало доступно по Git, его `HEAD` и `refs/heads/main` указывали на закреплённый SHA. Реальный fetch `main` из зеркала завершился успешно; commit object существует, tree SHA зеркала совпал с tree текущего pinned submodule. Чистый clone BUYWISE текущей ветки с `--recurse-submodules` загрузил submodule именно с зеркала и проверил его на gitlink. Изменения файлов, gitlink SHA, upstream content, production, DNS и инфраструктуры не было.

## Предварительный аудит

Перед правкой проверены:

- branch `arena/463b9ee0-buywise`, HEAD `ce86fcd3994dc24983ac80ef9616bf8b2f17ace0`;
- PR #3 OPEN, base `main`;
- `.gitmodules`, локальный submodule URL и `git submodule status`;
- gitlink `160000 commit ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`;
- наличие отчётов `STAGE_17_CONTROLLED_SOURCE_CONNECTIVITY.md` (сохранённый untracked файл) и `STAGE_17_B0_TEST_ENVIRONMENT_READINESS.md` (уже отслеживаемый commit `ce86fcd`).

Исходная `.gitmodules` содержала единственную секцию `vendor/ru-marketplace-mcp`, путь совпадал с фактическим, URL был оригинальным upstream. Submodule был на точном ожидаемом SHA.

Все перечисленные ниже изменения существовали до Stage D и сохранены; ни один из этих файлов/каталогов не был staged или включён в commit Stage D.

Modified:
- `apps/api/src/search/pipeline.ts`
- `apps/api/test/mcp-currency-provenance.integration.ts`
- `apps/api/test/search.test.ts`
- `apps/mobile/src/features/results/ResultScreens.tsx`
- `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`
- `apps/web/src/App.tsx`
- `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`
- `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`

Untracked:
- `apps/api/test/search-pipeline-benchmark.test.ts`
- `apps/mobile/dist-export/`
- `docs/reports/STAGE_10_1_CURRENCY_PROVENANCE_IMPLEMENTATION.md`
- `docs/reports/STAGE_10_2_PYTHON_312_CI_AUDIT.md`
- `docs/reports/STAGE_10_3_REPRODUCIBLE_UPSTREAM_CI.md`
- `docs/reports/STAGE_10_CURRENCY_PROVENANCE.md`
- `docs/reports/STAGE_12_1_LIVE_SEARCH_VALIDATION.md`
- `docs/reports/STAGE_16_SEARCH_RELIABILITY_AND_BROWSER.md`
- `docs/reports/STAGE_17_CONTROLLED_SOURCE_CONNECTIVITY.md`
- `docs/reports/STAGE_9_2_SMOKE_READINESS.md`
- `docs/reports/STAGE_9_3_SMOKE_FINAL_AUDIT.md`
- `scripts/__pycache__/`
- `scripts/atomic_json_output.sh`
- `scripts/stage9_smoke.py`
- `scripts/stage9_smoke.sh`
- `tests/`

Рабочая копия и upstream checkout не очищались.

## Проверка зеркала

Оба `git ls-remote --symref` — для оригинального upstream и зеркала — показали на момент проверки:

- `HEAD -> refs/heads/main`;
- `HEAD` и `refs/heads/main` = `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.

Дополнительно выполнено отдельное временное bare-fetch из зеркала, без изменения текущего submodule object database:

- fetched `refs/heads/main` из `NEK360/ru-marketplace-mcp`;
- `rev-parse refs/remotes/mirror/main` = ожидаемый SHA;
- `cat-file -e <SHA>^{commit}` прошёл;
- tree SHA зеркального `main` и локального закреплённого upstream совпал: `64fbddd67860973fa0f9b035291fac629bb5b978`.

Это подтверждает доступность объекта и его содержимого на момент проверки. Совпадение `main` — snapshot факта на дату проверки, а не гарантия, что зеркало не разойдётся в будущем.

## Чистое клонирование BUYWISE

После публикации URL-коммита создана отдельная временная копия через `git clone --recurse-submodules --branch arena/463b9ee0-buywise --single-branch` из GitHub BUYWISE. Проверки дали:

| Проверка | Результат |
|---|---|
| Clone superproject с текущей Arena-ветки | прошёл; HEAD `061fa030ae8d0727e15498d13c3caf0f2c904fb4` |
| `.gitmodules` URL в чистой копии | `https://github.com/NEK360/ru-marketplace-mcp.git` |
| URL submodule в локальном config клона и `origin` submodule | новый mirror URL |
| Gitlink superproject | `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` |
| `vendor/ru-marketplace-mcp` `rev-parse HEAD` | `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` |
| `git submodule status --recursive` | точный SHA, без префиксов `-`, `+` или `U` |
| Submodule tree | `64fbddd67860973fa0f9b035291fac629bb5b978`, как у закреплённого upstream |
| Чистота superproject и submodule в временном клоне | clean |
| Удаление временной копии после проверок | выполнено; удалён только созданный каталог `/tmp/buywise-stage-d-clone.*` |

Состояние собственной рабочей копии и текущего submodule не очищалось. После правки синхронизирован только локальный git config submodule URL командой `git submodule sync`; tracked URL — только `.gitmodules`.

## Изменения и публикация

Сначала был проверен staged diff и добавлен **только** `.gitmodules`; gitlink оставался прежним. Отдельный URL-коммит:

- `061fa030ae8d0727e15498d13c3caf0f2c904fb4` — `build: switch marketplace submodule to NEK360 mirror`.

Он отправлен обычным push в `arena/463b9ee0-buywise`, без force push. PR #3 оставлен открытым.

Данный отчёт создаётся отдельным файлом; остальные существовавшие modified/untracked файлы не входят в коммит.

## GitHub Actions

До Stage D на HEAD `ce86fcd3994dc24983ac80ef9616bf8b2f17ace0` PR checks `verify` и `gitleaks` были `pass`; Stage 10 upstream validation ещё выполнялась и была отменена после нового push.

После URL-коммита проверки нового опубликованного HEAD `061fa030ae8d0727e15498d13c3caf0f2c904fb4` показали:

| PR check | Snapshot результата |
|---|---|
| `verify` / CI | `pass` — run `51377457276` |
| `gitleaks` | `pass` — run `51377456789` |
| Stage 10 upstream patch validation | `in_progress` — run `51377456756`; PASS пока не подтверждён |

Push-event CI ещё выполнялся на момент этого snapshot. Эти результаты относятся к URL-коммиту, до добавления данного отчёта; после report commit Actions необходимо перепроверить через `gh pr checks 3`.

Ожидается, что корневой CI выполняет тесты/build без production-секретов и live marketplace запросов. Stage 10 workflow отдельно checkout-ит upstream по pinned SHA и не является проверкой текущего зеркала; зеркало проверено выше прямым Git fetch и чистым clone.

## Ограничения

- Проверены только GitHub Git transport, refs, pinned commit/tree и чистая инициализация submodule; никаких runtime marketplace checks не выполнялось.
- URL указывает на независимое GitHub зеркало, но долгосрочное поддержание его refs и синхронизацию с upstream нужно отслеживать отдельно.
- Итоговый статус CI после публикации этого отчёта следует зафиксировать после завершения Actions.

**Результат проверки submodule URL и чистого клонирования: PASS.** Gitlink и upstream-содержимое сохранены; никаких production, Render, DNS или marketplace действий не выполнялось.
