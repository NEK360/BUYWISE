# Stage 14 — defaults поиска и стабильность Mobile

**Состояние:** выполнено и проверено на указанном ниже кодовом HEAD. PR не объединён.
**Ветка:** `arena/463b9ee0-buywise`
**Исходный HEAD Stage 13.1:** `561d36f5508e1a3b78b422b3f42a535888e9b213`
**Коммит реализации:** `6666c19840424e505d794a25c37ccc908cc97dd5` — `feat: improve search defaults and mobile stability`
**Коммит совместимости тестового стенда:** `c4eb5dbd8b93a378e37407505776aa54618c8031` — `test: align provenance harness with stock policy`
**Проверенный кодовый HEAD:** `c4eb5dbd8b93a378e37407505776aa54618c8031`
**PR:** [#3](https://github.com/NEK360/BUYWISE/pull/3), состояние `OPEN` на момент проверки.

SHA в этом отчёте обозначает HEAD с кодом и тестами, который прошёл проверки до добавления самого отчёта. Документ фиксируется отдельным потомком этого HEAD; идентификатор коммита, содержащего сам документ, нельзя записать внутрь этого же коммита без изменения его SHA.

## Что было обнаружено и почему

1. **Выбор источников не строился на текущем инвентаре API.** Mobile показывал статический перечень маркетплейсов. В Web список настроек мог собираться из предыдущих результатов и истории — это не гарантировало, что источник есть в текущем `searchable`-инвентаре API. При отсутствии ограничений API уже умеет искать без `sources`, то есть по доступному ему набору; клиенту нужно не подменять этот набор выдуманной константой.
2. **Фильтр наличия был необязательным и клиентским.** Общий разбор параметров API передавал `inStockOnly` только при клиентском `true`, а pipeline формировал `in_stock_only` из этого значения. В ответах могли оставаться предложения с `inStock=false` либо неизвестным `inStock=null`; наличие не было обязательной политикой всех маршрутов.
3. **Ошибка GlassTabBar соответствовала несовпадению контрактов.** Установленный Expo Router `58.1.1` передаёт пользовательскому `tabBar` свойства `state`, `descriptors`, `emitter`, `navigateToTab` и `insets`. Компонент принимал старый React Navigation-подобный объект `navigation`, которого в контракте Expo Router нет. Вызов `navigation.emit`/`navigation.navigate` поэтому мог обращаться к `undefined` на Web и Native.
4. **Native API URL незаметно подменялся адресом эмулятора/loopback.** При пустой конфигурации клиент выбирал `10.0.2.2` для Android или `localhost` для iOS. Такой адрес не является универсально доступным API для физического устройства и скрывал отсутствие настройки сборки.
5. **Город Web изначально был пустым,** хотя требовался московский default. В интерфейсе уже было явно указано, что город локальный и не участвует в расчёте доставки. Три карточки принципов находились в домашнем содержимом, а предупреждение о состоянии источников отображалось вне основного потока поиска.

## Реализованные изменения

- **Источники:** Mobile и Web получают список из `GET /api/marketplaces` (`searchable`). Пункты выбора не формируются из вымышленного каталога; для отображения используются полученные API идентификаторы. Пустое сохранённое предпочтение означает «не ограничивать запрос» и оставляет API возможность включить новые доступные источники. Явное предпочтение сохраняется и фильтруется по текущему инвентарю. Интерфейс не даёт снять выбор с последнего источника и предлагает вернуться к «всем доступным». Явно пустой `sources: []` сервер отклоняет понятной ошибкой, а не трактует как общий поиск. Инвентарь обозначает способность/доступность по контракту API, а не проверку live-здоровья каждого магазина.
- **Наличие:** все поддерживаемые маршруты поиска — текст, ссылка, артикул/SKU и фото/асинхронная задача — принудительно включают серверный `in_stock_only: true`, независимо от `false` или отсутствия флага у клиента. API дополнительно возвращает только нормализованные предложения, у которых `inStock === true`, и не назначает победителя из `false`/`null`. Неизвестный статус остаётся неизвестным в нормализации и не считается подтверждённым наличием. Переключатель, отключавший это правило в Web/Mobile, удалён; Mobile результатный фильтр также больше не позволяет его ослабить.
- **GlassTabBar:** компонент использует контракт Expo Router `emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })` и `navigateToTab(route.key)`, учитывает переданные Expo `insets`. Для совместимости оставлен резервный переход через React Navigation, а при отсутствии обоих вариантов — Expo Router. Тесты проверяют официальный SDK-путь, подавление перехода для активного таба, обработку `tabPress` и резервный путь без `navigation`.
- **Mobile API:** native больше не подставляет фиктивный URL; без `EXPO_PUBLIC_BUYWISE_API_URL` запрос завершается отдельной ошибкой конфигурации до сети. Web без отдельного URL использует same-origin маршрут. Ошибки конфигурации, сети, тайм-аута и HTTP различаются; адрес API в диагностике явно помечается как отсутствующий для native. Повторный запуск вызывает `execute()` для сохранённого запроса; добавлена регрессия, проверяющая повторный сетевой вызов.
- **Web:** город по умолчанию — «Москва», хранится локально, редактируется прямо рядом с поиском и остаётся доступным в настройках. Город не отправляется API; интерфейс явно не обещает региональную доставку. Три карточки преимуществ удалены. Сообщения о конфигурации/доступности источников перенесены в поисковый блок, глобальный статус в шапке показывает только состояние API.
- **Совместимость Stage 10.7:** первый CI-прогон после включения серверного правила обнаружил, что изолированный harness Stage 10.7 ожидал `in_stock_only: false` и создавал тестовые предложения с неизвестным наличием. Поэтому в тестовом offline-адаптере этим фиктивным тестовым предложениям явно задано `in_stock=True`, а ожидание MCP-вызова обновлено на обязательное `true`. Это узкая правка тестовой границы, необходимая для проверки Stage 14-контракта; upstream, Stage 10.4-патч и логика provenance не изменялись.

## Проверки и сборки

Локально на кодовом HEAD `c4eb5dbd8b93a378e37407505776aa54618c8031`:

| Область | Команда | Результат |
|---|---|---|
| API | `npm test --workspace @buywise/api` | PASS, 67 тестов |
| API | `npm run build --workspace @buywise/api` | PASS |
| Web | `npm test --workspace @buywise/web` | PASS, 24 теста |
| Web | `npm run build --workspace @buywise/web` | PASS; Vite production build и проверка статического пакета |
| Mobile | `npm test --workspace @buywise/mobile -- --runInBand` | PASS, 16 suites / 90 тестов |
| Mobile | `npm run typecheck:mobile` | PASS |
| Mobile Android | `npm run export:android --workspace @buywise/mobile` | PASS, Metro bundle собран |
| Mobile iOS | `npm run export:ios --workspace @buywise/mobile` | PASS, Metro bundle собран |
| Mobile Web | `npx expo export --platform web --output-dir dist-export/web` | PASS, Metro bundle собран; артефакты экспорта удалены из рабочего дерева |
| Diff | `git diff --check` | PASS |

Тестовая Web-среда содержит синтетическую DOM-проверку; это **не** реальный браузерный E2E. В Mobile test-выводе были только нефатальные предупреждения React о перекрывающихся `act()` в существующем UI-наборе; все тесты завершились успешно.

### GitHub Actions на проверенном HEAD

Все перечисленные прогоны относятся к `c4eb5dbd8b93a378e37407505776aa54618c8031`:

- `CI` — PASS, run `51352669076` (включая тесты, typecheck, сборки, аудит зависимостей и static package).
- `Gitleaks` — PASS, run `51352669131`.
- `Stage 10 upstream patch validation` — PASS, run `51352669245`; пройдены offline-тесты, MCP stdio capture и HTTP replay harness.

Предыдущий upstream run `51348733514` на первом коммите завершился ошибкой именно в replay harness из-за описанного выше старого ожидания `false`/неизвестного наличия. После узкой корректировки тестовой границы последующий upstream run на актуальном кодовом HEAD прошёл целиком.

## Файлы Stage 14

Изменено в двух кодовых коммитах; нижеперечисленные пути не включают сохранённые посторонние изменения Stage 9/10/12.

- `apps/api/src/index.ts`
- `apps/api/src/search/normalize.ts`
- `apps/api/src/search/pipeline.ts`
- `apps/api/test/mcp-currency-provenance.integration.ts`
- `apps/api/test/search.test.ts`
- `apps/mobile/.env.example`
- `apps/mobile/README.md`
- `apps/mobile/src/api/__tests__/client.test.ts`
- `apps/mobile/src/api/client.ts`
- `apps/mobile/src/api/errors.ts`
- `apps/mobile/src/components/GlassTabBar.tsx`
- `apps/mobile/src/features/marketplaces/__tests__/marketplaces.test.ts`
- `apps/mobile/src/features/marketplaces/marketplaces.ts`
- `apps/mobile/src/features/profile/ProfileScreens.tsx`
- `apps/mobile/src/features/results/ResultScreens.tsx`
- `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`
- `apps/mobile/src/features/results/__tests__/grouping.test.ts`
- `apps/mobile/src/features/results/grouping.ts`
- `apps/mobile/src/features/search/SearchScreens.tsx`
- `apps/mobile/src/navigation/__tests__/tabs.test.tsx`
- `apps/mobile/src/stores/__tests__/searchStore.test.ts`
- `apps/mobile/src/stores/useSearchStore.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/searchApi.ts`
- `apps/web/src/storage.ts`
- `apps/web/src/style.css`
- `apps/web/test/search-api.test.ts`
- `apps/web/test/storage.test.ts`
- `scripts/stage10_7_mcp_stdio_server.py`
- `docs/reports/STAGE_14_SEARCH_DEFAULTS_MOBILE_FIX.md`

## Оставшиеся ограничения / не проверялось

- Настоящий браузерный прогон и просмотр на реальном Android/iOS устройстве не выполнялись. Наличие рабочего Metro export не заменяет установку приложения на устройстве.
- Не выполнялись live-запросы к магазинам, production API, Render или внешним сервисам; не менялись production-конфигурация, DNS или секреты. В этой работе подтверждены контракты, offline-тесты и сборки, но не текущая фактическая работоспособность marketplace-источников.
- Для native-сборок, кроме уже имеющей явный URL EAS Preview-конфигурации, требуется задать `EXPO_PUBLIC_BUYWISE_API_URL`; произвольная local-сборка без него теперь корректно останавливается диагностикой. EAS-сборка и установка APK не запускались.
- Контракт API не предоставляет расчёт доставки по городу: город Web только локальный. Покрытие фото-поиска/подписки определяется существующей серверной конфигурацией и здесь не менялось.
- PR #3 оставлен открытым; merge, deployment и upstream-изменения не выполнялись.
