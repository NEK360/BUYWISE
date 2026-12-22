# Stage 10.4 — upstream currency provenance patch

- **Дата:** 2026-12-22 UTC
- **BUYWISE branch:** `arena/463b9ee0-buywise`
- **BUYWISE HEAD до Stage 10.4:** `07058b2b6eade2b744bab8c251ac8423df26bb68`
- **Upstream:** `https://github.com/Vladimir-Human/ru-marketplace-mcp.git`
- **Base SHA:** `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`
- **Patch:** `patches/upstream-currency-provenance.patch`
- **Успешный GitHub Actions run:** [51176914752](https://github.com/NEK360/BUYWISE/actions/runs/51176914752)
- **SHA успешного run:** `77a16110bc2a79bc0ede21d2f1f84939ff3ad82d`

## Итог

Stage 10.4 прошёл критерий готовности: dedicated Stage 10 workflow завершился **success** на Python 3.12, с настоящим patch, применённым к отдельной upstream-копии на точном Base SHA. Все шаги job зелёные: проверка pin, checkout upstream, `git apply --check` и применение patch, установка Python/`uv`, frozen dependency sync, focused Stage 10.4 regressions, полный upstream offline test suite и operational tests.

Исправление сделано локально в detached clone upstream. `vendor/ru-marketplace-mcp` в BUYWISE сохранил SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`; upstream commit не создан и код в чужой upstream не публиковался. В BUYWISE API, DTO и smoke-классификацию изменения не вносились. PR #3 остаётся открытым и не сливался.

## Изменённые upstream-файлы

1. `packages/compare-connector/src/compare_connector/models_output.py`
2. `packages/compare-connector/src/compare_connector/adapters.py`
3. `packages/compare-connector/src/compare_connector/adapters_grocery.py`
4. `packages/compare-connector/src/compare_connector/adapters_verticals.py`
5. `packages/compare-connector/tests/test_currency_provenance.py`

Добавлен явный `currency="rub"` только к 12 согласованным адаптерам: MVideo, Eldorado, NIX, VkusVill, Globus, Magnit, Uteka, Zdravcity, Eapteka, DomLenta, Baucenter и Maxidom. Валюта и остальные адаптеры не менялись. Существующие явные currency callsites Taobao, Plati, GGSel, WMCentre, FunPay и PlayerOK сохранены.

## Семантика контракта

`MarketOffer.currency_explicit` — Pydantic `computed_field`, тип `bool`, вычисляется строго как:

```python
return "currency" in self.model_fields_set
```

Без аргумента `currency` применяется model default и computed field равен `false`. Явно переданные `currency="rub"` и любая иная явно переданная валюта дают `true`. Значение, включая `"rub"`, само по себе provenance не устанавливает. Поле означает, что adapter/model constructor передал валюту; оно не доказывает, что marketplace дословно вернул ISO currency в сыром ответе.

При валидации legacy JSON присутствующий ключ `currency` попадёт в `model_fields_set` и даст `true`; при отсутствующем ключе будет `false`. Если старый сериализованный JSON содержит `"currency": "rub"`, невозможно по одному JSON восстановить, было ли это значение ранее получено из default. Это ограничение field-presence контракта покрыто regression test.

## Patch и применимость

`patches/upstream-currency-provenance.patch` — настоящий binary-capable unified diff относительно Base SHA; текущий размер — 12,759 байт. Его полученные пути: только четыре исходных upstream файла выше и новый test file. `git apply --check` и применение успешно проверены как локально на свежей чистой копии Base SHA, так и в GitHub Actions. После применения реально изменены четыре существующих файла и добавлен новый тестовый файл. В patch нет BUYWISE API/DTO/smoke изменений, секретов, локальных данных или посторонних upstream путей.

## Обязательные runtime-проверки

Focused тестовый файл содержит 24 тестовых случая и завершился успешно в run `51176914752` на Python 3.12:

| Требование | Проверка | Результат в успешном run |
|---|---|---|
| `MarketOffer` без `currency` | параметр `implicit/default` | passed |
| Явный RUB | параметр `currency="rub"` | passed |
| Явная иностранная валюта | параметр `currency="cny"` | passed |
| `model_dump(mode="json")` сохраняет поле | assertions в model test | passed |
| Поле сериализуется во вложенном `CompareResponse` | `offers` и `cheapest` nested assertions | passed |
| Реальный MCP `compare_prices` результат | `Client.call_tool`, проверка `structured_content` для offer и cheapest | passed |
| Все 12 согласованных adapters | реальные adapter-функции с offline source stubs | passed, 12/12 |
| Ранее явные currency adapters | Taobao + пять digital adapters | passed, 6/6 |
| `model_construct` и legacy payloads | assertions на field set / JSON validation | passed |
| Условные цены и остальные обязательные offline runtime tests | `uv run pytest -q -m "not live and not cdp"` | passed |
| Operational tests | `uv run pytest -q scripts` | passed |

Точный workflow setup/sync и команды тестов, выполнявшиеся на изменённой копии:

```bash
uv python install 3.12
uv sync --all-packages --frozen
uv run pytest -vv --tb=short packages/compare-connector/tests/test_currency_provenance.py
uv run pytest -q -m "not live and not cdp"
uv run pytest -q scripts
```

Первые две команды также завершились успешно в отдельном workflow step. Focused тест прошёл до запуска полных offline/operational suites; workflow не запускал эти тесты на baseline вместо patched tree.

### Исправление после первого runtime запуска

Первый запуск focused tests обнаружил только недостающий `shop_name` в тестовом fake item для Taobao: 23 passed, 1 failed. Это была ошибка нового test fixture, не upstream adapter logic. Fixture дополнен, patch пересоздан от того же Base SHA, затем workflow повторён. В успешном run все 24 focused tests прошли; после них успешно выполнились обе обязательные upstream test-команды. Неуспешная попытка: [51176748643](https://github.com/NEK360/BUYWISE/actions/runs/51176748643). Финальное подтверждение — только successful run [51176914752](https://github.com/NEK360/BUYWISE/actions/runs/51176914752).

Дополнительные локальные проверки изменённой копии: Python 3.11 syntax compilation, `ruff check`, `ruff format --check` и `git diff --check` на фактических upstream source changes прошли. Отдельный Python 3.11/Pydantic 2.14 model probe тоже прошёл, но не использовался вместо обязательного 3.12 run.

## GitHub Actions, разрешения и границы

Workflow `.github/workflows/stage10-upstream.yml` прошёл на BUYWISE commit `77a16110bc2a79bc0ede21d2f1f84939ff3ad82d`; URL: https://github.com/NEK360/BUYWISE/actions/runs/51176914752. В job checkout upstream был проверен по Base SHA, patch применён в `upstream/`, далее те же рабочая директория и modified tree использовались для установки и тестирования.

Workflow имеет только `contents: read`, оба checkout выполняются с `persist-credentials: false`; нет `pull_request_target`, secrets, upstream write/publish, deploy или production calls. Не выполнялись live marketplace запросы, изменения Render/DNS, proxy/browser infrastructure или secrets. Тесты используют offline stubs и штатные исключения live/CDP.

Изменения Stage 10.4 и patch опубликованы только в текущей BUYWISE ветке `arena/463b9ee0-buywise`, которая обновила PR #3; никаких merge действий не выполнялось. Upstream остался read-only, submodule gitlink не менялся. Ранее существовавшие незакоммиченные Stage 9–10 документы и `scripts/`/`tests/` сохранены отдельно и не включались в commits этого этапа.

## Остаточные ограничения

Зелёный run подтверждает контракт и сериализацию в upstream runtime на указанном pinned commit и lockfile. Он не доказывает буквальную валютную provenance магазина, не разрешает конвертацию валюты и не заменяет ручную проверку реальных предложений. Реальная marketplace/production проверка намеренно не проводилась; production readiness не заявляется.
