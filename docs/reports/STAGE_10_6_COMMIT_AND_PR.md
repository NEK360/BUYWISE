# Stage 10.6 — фиксация Stage 10.5 и публикация в PR #3

## Итог

Stage 10.5 был проверен, подготовлен отдельным коммитом и отправлен обычным push в существующую ветку PR #3. Слияние и закрытие PR не выполнялись.

- **Исходный HEAD до Stage 10.6:** `6215e2586ec922ead9bcc4568f59bc913ddcbbe8`
- **Конечный HEAD функционального коммита Stage 10.5:** `8c53edf74cae48f715a868d031785726b7be68ce`
- **Ветка:** `arena/463b9ee0-buywise`
- **Коммит:** `feat(api): integrate currency provenance across clients`
- **PR:** [#3](https://github.com/NEK360/BUYWISE/pull/3), base `main`, состояние **OPEN**
- **Remote head после push функционального коммита:** `8c53edf74cae48f715a868d031785726b7be68ce`

Этот отчёт добавляется отдельным коммитом после функционального коммита, как предписано задачей; функциональный коммит не переписывался.

## Файлы функционального коммита

В `8c53edf74cae48f715a868d031785726b7be68ce` вошли только 19 файлов Stage 10.5:

- `apps/api/src/offers.ts`
- `apps/api/test/core.test.ts`
- `apps/api/test/search.test.ts`
- `apps/web/src/types.ts`
- `apps/web/src/storage.ts`
- `apps/mobile/src/api/types.ts`
- `apps/mobile/src/api/mappers.ts`
- `apps/mobile/src/types/offer.ts`
- `apps/mobile/src/api/__tests__/mappers.test.ts`
- `apps/mobile/src/components/__tests__/ui.test.tsx`
- `apps/mobile/src/dev-preview/seed.ts`
- `apps/mobile/src/features/product/__tests__/ProductDetailsScreen.test.tsx`
- `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`
- `apps/mobile/src/features/results/__tests__/grouping.test.ts`
- `apps/mobile/src/features/shop/__tests__/ShopScreens.test.tsx`
- `apps/mobile/src/navigation/__tests__/tabs.test.tsx`
- `apps/mobile/src/storage/__tests__/repositories.test.ts`
- `apps/mobile/src/stores/__tests__/shopStore.test.ts`
- `docs/reports/STAGE_10_5_CURRENCY_PROVENANCE_API.md`

## Изоляция ранее существовавшей работы

Перед подготовкой коммита были отдельно проверены staged, unstaged и untracked файлы. В staged diff не было Stage 9 файлов или других посторонних изменений. Ранее существовавшие изменения Stage 9 остались в рабочем дереве и не вошли в коммит, в том числе:

- изменённые `docs/reports/STAGE_9_1_FINAL_VALIDATION.md` и `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`;
- новые Stage 9 отчёты `STAGE_9_2_SMOKE_READINESS.md` и `STAGE_9_3_SMOKE_FINAL_AUDIT.md`;
- содержимое `scripts/` и `tests/`.

Эти файлы не удалялись, не форматировались, не откатывались и не добавлялись в индекс. Остальные незакоммиченные отчёты Stage 10 также не попали в коммит. Состояние их содержимого после коммита сохранено.

## Повторные проверки

Все перечисленные локальные проверки завершились успешно:

| Проверка | Результат |
|---|---|
| `npm test --workspace @buywise/api` | Успешно, 49 тестов |
| `npm test --workspace @buywise/web` | Успешно, 17 тестов |
| `npm test --workspace @buywise/mobile -- --runInBand` | Успешно, 16 suites / 85 тестов |
| `npx tsc --noEmit -p apps/web/tsconfig.json` | Успешно |
| `npm run typecheck:mobile` | Успешно |
| `npm run build --workspace @buywise/api` | Успешно |
| `npm run build --workspace @buywise/web` | Успешно, включая проверку статической сборки |
| `npm run export:ios --workspace @buywise/mobile` | Успешно |
| `npm run export:android --workspace @buywise/mobile` | Успешно |
| `python3 -m unittest discover -s tests` | Успешно, 11 тестов smoke suite |
| `git diff --check` | Успешно, ошибок форматирования нет |

Mobile UI-тесты вывели предупреждения React об overlapping `act()` вызовах; все suites и тесты завершились успешно. После проверок экспортированные mobile build-артефакты удалены, они не включались в Git.

## Submodule и Stage 10.4

- `vendor/ru-marketplace-mcp` остался на SHA `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- Gitlink не менялся; статус submodule чистый.
- `patches/upstream-currency-provenance.patch` не менялся, SHA-256: `7a12137ba5a93f72562da56faf044929965fd5e9dcf6118fa4b74585fa4e1dc8`.
- `patches/upstream-currency-provenance.base-sha` остался равен `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
- Файлы `.github/workflows/` не менялись. Изменения в upstream-репозиторий не отправлялись.

## GitHub Actions и PR

Для функционального коммита `8c53edf74cae48f715a868d031785726b7be68ce` GitHub Actions запустились для push и PR. Проверены результаты PR-run:

- **CI:** успешно — [run 51182451220](https://github.com/NEK360/BUYWISE/actions/runs/51182451220)
- **Gitleaks:** успешно — [run 51182451135](https://github.com/NEK360/BUYWISE/actions/runs/51182451135)
- **Stage 10 upstream patch validation:** успешно — [run 51182451060](https://github.com/NEK360/BUYWISE/actions/runs/51182451060)

Проверка `gh pr view 3` после push подтвердила, что PR #3 остаётся **OPEN**, base остаётся `main`, а PR head совпадает с опубликованным SHA функционального коммита. Push был обычным, без force push.

## Ограничения и границы доказательства

- Контракт BUYWISE сохраняет строгую семантику: upstream `true` → `currencyExplicit: true`, `false` → `false`; отсутствующее поле, `null` или значение неверного типа → `null`. Нет truthy/falsy преобразования и нет вывода provenance из `currency`.
- Submodule BUYWISE не содержит Stage 10.4 изменения. В checkout нет сохранённого реального MCP `structured_content` capture с новым `currency_explicit`; API regression покрывает офлайн payload ожидаемой формы, а не production capture.
- Поэтому факт наличия API-поля **не подтверждает**, что production MCP уже отправляет `currency_explicit`. До подтверждения использования upstream версии, которая выдаёт это поле, production payload может нормализоваться в `currencyExplicit: null`.
- Marketplace live-запросы, production, Render, DNS, secrets, proxy/browser infrastructure и upstream repository не затрагивались. Smoke-классификация не менялась.
