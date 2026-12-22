# Stage 10.4 — upstream currency provenance patch

- **Дата:** 2026-12-22 UTC
- **BUYWISE branch:** `arena/463b9ee0-buywise`
- **BUYWISE HEAD до Stage 10.4:** `07058b2b6eade2b744bab8c251ac8423df26bb68`
- **Upstream:** `https://github.com/Vladimir-Human/ru-marketplace-mcp.git`
- **Base SHA:** `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`
- **Patch:** `patches/upstream-currency-provenance.patch`

## Статус

Подготовлен настоящий unified diff из локального detached checkout upstream на Base SHA. В BUYWISE submodule не вносились изменения, upstream commit не создан, в `Vladimir-Human/ru-marketplace-mcp` ничего не отправлялось. Patch включает только upstream-модель, три adapter-модуля и новый upstream regression-test файл. BUYWISE API, DTO и smoke-классификация не менялись.

**Stage 10.4 пока не считается завершённым:** обязательные тесты на Python 3.12+ и GitHub Actions на изменённой копии ещё не имеют успешного результата. Patch не подменялся синтетическим. Локальная попытка установить Python 3.12 через `uv python install 3.12` остановилась на TLS-соединении с GitHub release asset host (`objects.githubusercontent.com`); локально установлен только Python 3.11.2. Синтетический Pydantic runtime probe на Python 3.11 ниже отдельно обозначен как дополнительная проверка, не как прохождение обязательных runtime gates.

## Изменённые upstream-файлы

1. `packages/compare-connector/src/compare_connector/models_output.py`
2. `packages/compare-connector/src/compare_connector/adapters.py`
3. `packages/compare-connector/src/compare_connector/adapters_grocery.py`
4. `packages/compare-connector/src/compare_connector/adapters_verticals.py`
5. `packages/compare-connector/tests/test_currency_provenance.py`

В adapter-модулях добавлено `currency="rub"` только к 12 согласованным адаптерам: MVideo, Eldorado, NIX, VkusVill, Globus, Magnit, Uteka, Zdravcity, Eapteka, DomLenta, Baucenter и Maxidom. У остальных адаптеров код валюты не менялся. Существующие явные currency callsites (Taobao и Plati/GGsel/WMCentre/FunPay/PlayerOK) сохранены.

## Семантика

`MarketOffer.currency_explicit` — Pydantic `computed_field` типа `bool`:

```python
return "currency" in self.model_fields_set
```

Следствия: default currency без аргумента даёт `false`; явно переданные `currency="rub"` и любая явно переданная иная валюта дают `true`. Значение строки, включая `"rub"`, само по себе не определяет provenance. Поле описывает, что adapter/model constructor передал currency, а не доказывает буквальное наличие ISO-кода в сыром ответе магазина.

При валидации старого JSON наличие ключа `currency` включит его в `model_fields_set` и даст `true`; если старый payload ключ не содержит — будет `false`. JSON не хранит историю, было ли ранее сериализованное `"rub"` значением по умолчанию. Это ограничение field-presence контракта зафиксировано в тестах, а не скрыто.

## Patch и применимость

Patch сформирован как diff дерева на точном Base SHA; включает upstream implementation и tests. Размер текущей версии — 12,759 байт. Проверен на отдельном чистом checkout с тем же Base SHA:

```text
git -C /tmp/buywise-stage10-4-verify rev-parse HEAD
ad73bdf87c3ba368a47b9b3ae78bde807cfb955e

git -C /tmp/buywise-stage10-4-verify apply --check /home/user/BUYWISE/patches/upstream-currency-provenance.patch
# exit 0

git -C /tmp/buywise-stage10-4-verify apply /home/user/BUYWISE/patches/upstream-currency-provenance.patch
# exit 0
```

После применения изменились ровно пять файлов из списка выше: четыре `M` и новый untracked test до его добавления в индекс. В workflow предусмотрены те же проверки `git apply --check`, применение патча и проверка непустого upstream working tree. Содержимое diff просмотрено по именам файлов; BUYWISE API/smoke, секретов, локальных данных и посторонних upstream-файлов в нём нет.

## Проверки

| Требование | Тест/проверка в patch | Фактический результат на момент отчёта |
|---|---|---|
| `MarketOffer` без currency → `false` | `test_currency_explicit_tracks_field_presence_not_value` | Дополнительный Python 3.11.2 + Pydantic 2.14.4 probe прошёл; обязательный Python 3.12 locked run ожидает CI |
| Явный RUB → `true` | тот же параметризованный тест | Дополнительный probe прошёл; обязательный Python 3.12 run ожидает CI |
| Явная иностранная валюта → `true` | тот же тест (`cny`) | Дополнительный probe прошёл; обязательный Python 3.12 run ожидает CI |
| `model_dump(mode="json")` | тот же тест | Дополнительный probe прошёл; обязательный Python 3.12 run ожидает CI |
| Вложенный `CompareResponse` | `test_nested_compare_response_and_legacy_payload_keep_the_field` | Дополнительный probe прошёл; обязательный Python 3.12 run ожидает CI |
| Реальный MCP tool result / FastMCP wire serialization | `test_mcp_compare_tool_serializes_currency_explicit_after_real_tool_pipeline` плюс отдельный workflow step | Тест добавлен, но ещё не выполнен; результат не заявляется |
| Все 12 согласованных адаптеров | `test_agreed_rub_adapters_mark_currency_explicit` (12 параметров, вызывает реальные adapter-функции с offline stub source) | Тесты добавлены, но ещё не выполнены на Python 3.12 |
| Ранее явные валютные адаптеры | `test_existing_explicit_currency_adapters_remain_explicit` (6 параметров: Taobao и пять digital adapters) | Тесты добавлены, но ещё не выполнены на Python 3.12 |
| `model_construct`, legacy payloads | проверки в model/legacy-тестах | Дополнительный probe прошёл для model_construct и field-presence; обязательный Python 3.12 run ожидает CI |
| Условные цены и существующие upstream тесты | штатный `uv run pytest -q -m "not live and not cdp"` | Ещё не выполнены; результаты отсутствуют |
| Operational tests | штатный `uv run pytest -q scripts` | Ещё не выполнены; результаты отсутствуют |

Дополнительно до CI успешно прошли синтаксическая компиляция изменённых Python-файлов Python 3.11, `ruff check` и `ruff format --check` на изменённой чистой копии. Эти проверки не заменяют Python 3.12 runtime tests.

## GitHub Actions

В `.github/workflows/stage10-upstream.yml` добавлен focused шаг:

```bash
uv run pytest -q packages/compare-connector/tests/test_currency_provenance.py
```

Затем workflow устанавливает Python 3.12, выполняет `uv sync --all-packages --frozen` и запускает обе обязательные upstream test-команды на каталоге `upstream/`, уже изменённом настоящим patch. Workflow использует read-only `contents` permission, `persist-credentials: false`, не использует `pull_request_target` и не имеет секретов или upstream write step.

**GitHub Actions run URL/SHA:** отсутствуют — успешный run пока не получен. Stage 10.4 будет считаться готовым только после зелёного run именно этого workflow на BUYWISE commit с настоящим patch. Если изменения будут оставаться только локальными, для запуска нужен push текущей ветки `arena/463b9ee0-buywise` в BUYWISE remote; push/публикация к upstream не требуются. После запуска нужно проверить focused regression step, оба штатных test шага и что checkout SHA в job равен Base SHA.

## Ограничения и оставшиеся gates

- Успешный `git apply --check`, линтер и Python 3.11 probe не подтверждают обязательное поведение на Python 3.12.
- Не подтверждена сериализация реального MCP result до успешного выполнения выделенного FastMCP regression test.
- Не подтверждены все 12 adapter runtime tests и полный offline/operational suite.
- Нет GitHub Actions run URL/SHA; до успешного run критерий готовности не выполнен.
- Никаких live marketplace запросов, production действий, Render/DNS/secrets/proxy/browser изменений или действий в upstream не выполнялось. PR #3 не сливался.
