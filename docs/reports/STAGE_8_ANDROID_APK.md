# BUYWISE — Stage 8: Android APK readiness

**Дата аудита:** 2026-12-22  
**Ветка:** `arena/463b9ee0-buywise` (PR #3 открыт; не слит)  
**Итог:** конфигурация внутренней EAS APK-сборки и production API подготовлена. **Настоящий APK не собран, ссылка на скачивание отсутствует, установка и Android device QA не выполнены.** Для облачной сборки не хватает авторизации/привязки проекта к EAS.

## 1. Объём и сохранённые решения

Этап ограничен подготовкой нативного Expo/React Native-приложения к внутреннему Android APK. Существующие native screens и навигация, четыре вкладки, Graphite Indigo (палитра A), Onest, Lucide, Liquid Glass, API-контракты, состояние частичных результатов и пустой выдачи сохранены. Web UI вместо native-компонентов не вводился. Backend, DNS, инфраструктура и публикация в Google Play не менялись; платные сервисы не добавлялись.

Проверены мобильное приложение и конфигурации репозитория, API client/types/mappers/errors, product/design/screen docs, Stage 6/6.1 и Stage 7 отчёты. Stage 6/6.1 уже документировали ограничения подключения и неподтверждённое устройство; Stage 7 завершён отдельно, его браузерная визуальная QA оставалась заблокирована. Производственные POST-поиски и покрытие реальными источниками этой подготовкой не подтверждаются.

## 2. Готовность конфигурации

| Требование | Результат |
|---|---|
| Expo app version | `0.1.0` (сохранена) |
| Android application ID | `ru.buywise.app` (сохранён) |
| Android `versionCode` | `1` (добавлен как явный стабильный стартовый код) |
| EAS profile | `preview` в `apps/mobile/eas.json` |
| Внутреннее распространение | `distribution: internal` |
| Формат Android артефакта | `android.buildType: apk` — не AAB |
| API origin профиля | `https://buywise-api-w3cw.onrender.com` через build-time `EXPO_PUBLIC_BUYWISE_API_URL` |
| Секреты | В APK-конфигурацию и приложение не добавлялись; задан только публичный URL |
| EAS project ID | Не задан: приложение ещё не привязано к EAS project |

Локальные fallback-адреса `10.0.2.2`/`localhost` для разработки не удалены. EAS preview профиль задаёт отдельный production origin. API-контракты и обработка ошибок не менялись.

## 3. Тесты и проверки

| Проверка | Результат |
|---|---|
| Mobile TypeScript typecheck | **PASS** — `npm run typecheck:mobile` |
| Mobile Jest | **PASS** — 15 suites, 79 tests. В логах есть существующие предупреждения React о перекрывающихся `act()` в UI tests; ошибок и падений нет. |
| API URL / недоступность API tests | **PASS** — проверены production URL, dev emulator fallback и честная `network_error` без успешной/демо-выдачи. |
| Результаты и source failure UI test | **PASS** — пустая выдача остаётся пустой, source-specific warning и incomplete state отображаются без подмены предложениями. |
| Expo Android JS export | **PASS** — Metro export завершился. Это **только JS bundle/metadata**, не APK и не native build. Повторный export выполнялся с production URL в окружении процесса. |
| Expo public config | **PASS** — `npx expo config --type public --json`; показывает версию, Android package и `versionCode`. |
| EAS профиль / config статическая проверка | **PASS** — JSON-проверка подтвердила internal APK, package/version, точный API origin и отсутствие переменных, похожих на секреты. |
| Expo Doctor | **BLOCKED частично** — 18/20 checks прошли; 2 сетевых проверки Expo config schema и React Native Directory не смогли обратиться к внешнему API из sandbox. |
| `expo install --check` | **BLOCKED** — проверка зависимостей не смогла установить HTTPS-соединение с Expo API. |
| `npm audit --audit-level=moderate` | **PASS** — 0 vulnerabilities. |
| EAS authenticated config / build | **BLOCKED** — `eas whoami` вернул `Not logged in`; EAS config также требует Expo user account. Облачный build не запускался. |
| Android SDK / Java / emulator / adb | **NOT AVAILABLE** — локальная native build/install и device QA невозможны в этой среде. |
| Production API live checks | **NOT RUN** — sandbox egress не позволяет подтвердить текущие POST-поиски/источники. |
| GitHub CI / Gitleaks | Ранее на исходном Stage 7 HEAD оба PR check прошли. После Stage 8 изменений результаты ожидаются по обновлённому HEAD после push; они не считаются пройденными заранее. |

Expo export нельзя использовать как доказательство наличия APK. На данный момент APK отсутствует и download URL не получен. Установка приложения на Android не проверена.

## 4. Честность источников и результатов

Stage 8 не добавляет и не меняет marketplace данные. API-клиент продолжает показывать сетевые/backend ошибки, а выдача отображает пустое состояние, source warning и неполноту там, где это пришло от существующего API. Тесты используют только тестовые фикстуры и проверяют, что предупреждение о недоступном Wildberries не заменяется фальшивыми товарами. Это не является проверкой живого Wildberries/Ozon или доступности текущего production API.

## 5. Что осталось владельцу для получения APK

1. В своей авторизованной среде перейти в `apps/mobile` и выполнить `npx eas-cli@latest init`, выбрать/создать правильный EAS project и сохранить выданный `projectId` в `expo.extra.eas.projectId` приложения (инициализатор обычно предлагает применить эту привязку). Не публиковать токены или credentials в Git/чате.
2. После привязки и входа в EAS запустить:
   ```bash
   cd apps/mobile
   npx eas-cli@latest build --platform android --profile preview
   ```
   Профиль собирает внутренний installable APK и встраивает production API origin. Проверить сборку в EAS dashboard/CLI; делиться download URL только после успешного завершения.
3. Установить полученный APK на Android device/emulator и проверить запуск, четыре вкладки, API unavailable, пустые результаты и частичные/source-specific ошибки. До такого запуска install/device QA остаётся **непроверенной**.

Не требуется передавать учётные данные агенту. Сборка может потребовать владельческого EAS доступа и соответствующих тарифных/квотных условий; в этом проходе платные операции не запускались.

## 6. Изменённые файлы

- `apps/mobile/eas.json` — internal APK preview profile и production API origin.
- `apps/mobile/app.json` — явный Android `versionCode: 1`; package/version сохранены.
- `apps/mobile/.env.example`, `apps/mobile/README.md` — объяснение dev vs preview API конфигурации и безопасных EAS owner steps.
- `apps/mobile/src/api/__tests__/client.test.ts` — production URL и API unavailable coverage.
- `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx` — пустая выдача и source-specific failure coverage.
