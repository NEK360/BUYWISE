# Stage 17-B0 — готовность изолированной среды

**Режим:** подготовительный аудит; live marketplace requests, запросы к Render/production API и production MCP не выполнялись. CDP против магазинов не запускался.
**Дата актуального снимка:** 2026-12-23 UTC.
**Вердикт для будущего Stage 17-B: NOT READY.** Stage 17-B0 завершён как документационный аудит и проект тестового протокола. Тестовая runtime-среда фактически не создана, MCP не проверялся, ротация ранее раскрытого токена не подтверждена, а необходимые Docker/uv/Chrome в текущей среде отсутствовали при аудите. Этот документ обновлён на текущем HEAD для точной фиксации состояния PR и CI; технический аудит остаётся статическим и офлайн.

## 1. Состояние репозитория и CI

Проверено 2026-12-23 UTC:

- ветка `arena/463b9ee0-buywise`;
- HEAD `15460922f884965bb59ee0ec1e364428ccc6c1b7`;
- PR #3 открыт, опубликованный head совпадает с HEAD, merge не выполнялся;
- upstream submodule `vendor/ru-marketplace-mcp` закреплён на `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` (`v3.1.1`); текущий `.gitmodules` указывает на `https://github.com/NEK360/ru-marketplace-mcp.git`. Содержимое submodule и gitlink не менялись;
- `gh pr checks 3` на момент проверки: `verify`, `gitleaks`, `Apply pinned patch and run upstream offline tests (Python 3.12)` — `pass`. Соответствующие push/PR CI и Gitleaks проверки также завершены успешно на HEAD. Эти проверки относятся к опубликованному HEAD, а не к незакоммиченным файлам;
- Stage 17-A: статическая инвентаризация завершена; 49 источников в `SEARCHABLE`, 51 source adapter/registry запись (разница — `cian` и `detsky_mir` вне text search); runtime MCP, live availability и фактические маршруты не проверялись. Подробности и транспортные оговорки — в `docs/reports/STAGE_17_CONTROLLED_SOURCE_CONNECTIVITY.md`;
- рабочее дерево содержит перечисленные ниже modified/untracked файлы; они сохранены. В Stage 17-B0 никаких live-запросов и изменений этих посторонних файлов не выполнялось.

### Изменения рабочей копии, уже существовавшие до этого отчёта

Сохранены без удаления, перезаписи или включения в Stage 17-B0 commit:

- modified: `apps/api/src/search/pipeline.ts`, `apps/api/test/mcp-currency-provenance.integration.ts`, `apps/api/test/search.test.ts`, `apps/mobile/src/features/results/ResultScreens.tsx`, `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`, `apps/web/src/App.tsx`, `docs/reports/STAGE_9_1_FINAL_VALIDATION.md`, `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`;
- untracked: `apps/api/test/search-pipeline-benchmark.test.ts`, `apps/mobile/dist-export/`, `docs/reports/STAGE_10_1_CURRENCY_PROVENANCE_IMPLEMENTATION.md`, `docs/reports/STAGE_10_2_PYTHON_312_CI_AUDIT.md`, `docs/reports/STAGE_10_3_REPRODUCIBLE_UPSTREAM_CI.md`, `docs/reports/STAGE_10_CURRENCY_PROVENANCE.md`, `docs/reports/STAGE_12_1_LIVE_SEARCH_VALIDATION.md`, `docs/reports/STAGE_16_SEARCH_RELIABILITY_AND_BROWSER.md`, `docs/reports/STAGE_17_CONTROLLED_SOURCE_CONNECTIVITY.md`, `docs/reports/STAGE_9_2_SMOKE_READINESS.md`, `docs/reports/STAGE_9_3_SMOKE_FINAL_AUDIT.md`, `scripts/__pycache__/`, `scripts/atomic_json_output.sh`, `scripts/stage9_smoke.py`, `scripts/stage9_smoke.sh`, `tests/`.

При первоначальном завершении Stage 17-B0 единственным новым файлом был этот отчёт, и в тот commit был добавлен только он. В этом обновлении также изменяется только данный отчёт; весь остальной перечисленный modified/untracked worktree остаётся вне индекса.

## 2. Что подтверждено, а что нет

### Подтверждено статическим кодом/документацией

- BUYWISE API MCP client использует `MCP_URL`, `MCP_HTTP_AUTH_TOKEN`, `MCP_HTTP_TENANT_ID`; concurrency gate настраивается через `MCP_MAX_CONCURRENT_CALLS`, `MCP_QUEUE_TIMEOUT_MS`.
- Для `GET /api/marketplaces` требуется MCP tool `compare_sources`; для текстового поиска используется `compare_prices`. Общий `/api/status` считает compare ready только при наличии `compare_prices`, `compare_from_url` и `compare_basket`.
- Upstream HTTP MCP слушает `/mcp`; вне loopback upstream требует bearer token и tenant ID. Docker Compose привязывает опубликованные MCP host-порты к `127.0.0.1`.
- Upstream поддерживает приватный Chrome CDP: конфигурируемые `CHROME_CDP_HOST`/`CHROME_CDP_PORT`, отдельный Chrome sidecar в Docker Compose, профиль-volume; комментарий Compose указывает, что CDP port не публикуется. CDP предоставляет полный контроль над профилем — это чувствительная граница безопасности.
- Tenant ID сам по себе не разделяет состояние браузера. Upstream deployment docs требуют отдельные process/container, credentials, profile volume и CDP endpoint на tenant.
- Для нескольких выбранных adapters есть внутренние bounded retries, pacing, caches, cooldowns и/или transport fallback. Один вызов MCP tool не гарантирует один низкоуровневый HTTP запрос.

### Не проверено и не должно предполагаться

- Наличие отдельного безопасного локального MCP endpoint и его tool inventory: не проверялось.
- Текущая локальная или production MCP-конфигурация: не проверялась; production/Render не использовались.
- Заменён ли ранее раскрытый `MCP_HTTP_AUTH_TOKEN` и перезапущен ли соответствующий сервис: **неизвестно**. Значение токена не читалось и не запрашивалось.
- Фактический transport, доступность и наличие товаров у выбранных источников: неизвестны; никакие marketplace requests не выполнялись.
- Изоляция будущего MCP/CDP по сети и tenant: пока не создана и не проверена.

### Инструменты текущего окружения

- Node `v22.22.3`, npm `10.9.8`, Python `3.11.2` доступны.
- `docker`, `uv` и Chrome/Chromium в PATH недоступны.
- Upstream runtime/CI ожидает Python 3.12; локальный upstream MCP нельзя воспроизводимо собрать/поднять в текущей среде подтверждённым путём. Установка инструментов или создание облачной инфраструктуры в рамках B0 не выполнялись.

## 3. Требования к отдельной тестовой среде

Для будущего B потребуются **два самостоятельных non-production процесса**:

1. BUYWISE API, запущенный отдельным процессом из текущего checkout, с отдельной тестовой конфигурацией; не использовать production URL и не подхватывать production `.env`.
2. Upstream MCP, запущенный из pinned submodule `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`, с выбранными source adapters и без production state.

Предлагаемая схема — локальный/выделенный одноразовый Compose project с отдельной private network. MCP не публиковать на публичный интерфейс; если host port технически нужен для локальной диагностики, он должен быть loopback-only. Между API и MCP использовать только тестовые credentials, созданные/хранимые владельцем среды вне Git и чата. Не передавать и не выводить значения этих credentials.

Технические настройки, которые нужно согласовать и проверить при отдельном разрешении:

| Компонент | Требования |
|---|---|
| API → MCP | `MCP_URL` указывает только на private/local test MCP `/mcp`; `MCP_HTTP_AUTH_TOKEN` и `MCP_HTTP_TENANT_ID` — отдельные тестовые значения. Никогда не использовать production endpoint/credentials. Для выборки необходимы `compare_sources` и `compare_prices`; полный health endpoint дополнительно ожидает `compare_from_url` и `compare_basket`. |
| Ограничение параллельности | Для тестового API установить `MCP_MAX_CONCURRENT_CALLS=1`, `MCP_QUEUE_TIMEOUT_MS=0`; клиент теста выполняет запросы последовательно и не ставит очередь. Это не отключает внутренние retries/fallback внутри adapter. |
| Upstream MCP | Отдельный process/container и одноразовый профиль конфигурации; только нужные источники, без production persistence. Вне loopback HTTP bind требует bearer+tenant auth; сетевой доступ разрешить только API из private network. |
| Секреты | Не добавлять секреты в отчёты, git, shell transcript, логи или тестовые fixtures. Использовать безопасно переданные runtime environment/secret mechanism владельца; записывать в отчёт только наличие/отсутствие обязательной настройки, без значения. |
| Зависимости | Совместимый Python 3.12 и способ запуска pinned upstream (Docker либо поддерживаемый uv workflow), плюс отдельный Chrome только если разрешён CDP-тест. В текущем sandbox Docker/uv/Chrome отсутствуют. |

Локальное наличие Node позволяет запустить изолированный API процесс после явной подготовки, но **не доказывает**, что MCP готов или безопасно изолирован. Никакая API/MCP конфигурация на этом этапе не менялась.

## 4. Предлагаемая ограниченная выборка для отдельного B

Это предложение, не разрешение на вызовы. Registry Stage 17-A показывает `requires_login=False` для перечисленных кандидатов; это не обещание, что реальный запрос не встретит challenge или иной access control.

| Категория | Источники | Запланированный запрос (не отправлялся) | Основание и что измерять |
|---|---|---|---|
| Anonymous HTTP | `yandex_market` | `смартфон Samsung Galaxy A55 128 ГБ` | Электроника; базовый anonymous HTTP по registry. Измерить ответ поиска и корректность найденных моделей/цен. Adapter по умолчанию допускает ограниченные повторы; перед B проверить `YANDEX_NET_RETRIES=0` и отключение кэша для изолированного процесса. |
| Anonymous HTTP | `eapteka` | `зубная паста 100 мл` | Аптечный ассортимент; HTTP/SSR по registry. Проверить нормализацию названия, цену/валюту и stock evidence. Adapter имеет retries на network/502/503/504; перед B проверить `EAPTEKA_NET_RETRIES=0` и cache policy. |
| HTTP → CDP / hybrid | `yandex_eda` | `кофе молотый 250 г` | Grocery; registry hybrid. Search заявлен через HTTP, product-card operation использует CDP. На первом минимальном тесте выполнить только одну поисковую операцию; карточку не запрашивать без отдельного разрешения. `YANDEX_EDA_NET_RETRIES=0` не отключает другие внутренние переходы. |
| HTTP → CDP / hybrid | `lamoda` | `футболка мужская` | Fashion; registry `graphql_or_cdp`. Документация разделяет операции: search через CDP; card пробует GraphQL/HTTP и CDP fallback. Записать фактический путь только если adapter явно возвращает его; иначе отметить `transport unknown`. Проверить retry/cache behavior до B. |
| CDP-only | `dns` | `смартфон Samsung Galaxy A55 128 ГБ` | Электроника; CDP-only и без обязательного login по registry/docs. У источника исторически документирован Qrator challenge; при обнаружении challenge немедленно остановиться, не пытаться проходить его. |
| CDP-only | `apteka` | `зубная паста 100 мл` | Аптечный ассортимент; CDP-only, без account login по registry/docs. Документированы HTTP 432/Qrator ограничения; если виден challenge, остановить тест до попытки его разрешить. |

`ozon` намеренно не включён в первичную выборку: upstream code автоматически переключается с HTTP на CDP при некоторых HTTP отказах/блокировках. При запрете обходить access control нельзя гарантировать, что обычный вызов не продолжит работу через fallback после challenge. Включение Ozon требует отдельной безопасной возможности не запускать такой fallback или дополнительного решения владельца.

Для перечисленных CDP-only источников наличие browser transport не означает разрешение решать/проходить challenge. Если их доступность требует challenge clearance, CAPTCHA, ручного входа, обхода антибота или спорного доступа — соответствующий тест остановить и оставить outcome blocked/unknown.

**Плановый лимит будущего теста:** максимум шесть `compare_prices` вызовов — по одному запросу на каждый источник, один за другим. Без карточных/offer verification вызовов, basket, повторов, прогона общих source presets или selfchecks. Это лимит инструментальных вызовов; upstream adapter может выполнить несколько внутренних HTTP/DOM операций, поэтому фактический network-call count может быть выше. Если его нельзя наблюдать безопасно, в отчёте Stage 17-B это ограничение явно сохраняется.

## 5. Протокол будущих измерений

Для каждого source-specific вызова сохранить одну обезличенную строку/JSON record с такими полями:

- версия BUYWISE, pinned upstream SHA, test run ID (случайный неперсональный идентификатор), источник и операция;
- фиксированный query; время начала/окончания и elapsed wall time;
- итоговый tool/API status и source outcome/error code/error class;
- `offersReturned`, upstream `complete`, warnings и retry/cooldown metadata, если присутствуют;
- для каждого результата: нормализованное title, исходный HTTPS URL (если он безопасен и не содержит credentials/query PII), price fields, currency и provenance, stock (`true/false/unknown`), observed timestamp;
- если поле не получено или доказательство неоднозначно — `unknown`, а не значение по умолчанию.

Не сохранять raw HTML/JSON страницы, cookies, auth headers, пользовательские идентификаторы, screenshot, профиль браузера, секреты или неограниченные error traces. Не записывать исключения целиком, если они могут содержать request URL, credentials либо содержимое страницы; использовать код ошибки и короткий безопасный класс сообщения.

Разделять пять уровней результата:

1. **Транспорт:** endpoint/tool ответил или завершился сетевой/протокольной ошибкой.
2. **Парсинг/результаты:** извлечено ли хотя бы одно предложение; HTTP 200 без валидной выдачи не считается успешным поиском.
3. **Идентичность:** соответствует ли title и модель запросу; похожее название не доказывает точное совпадение.
4. **Цена/остаток:** валюта explicit, число валидно, stock подтверждён `true`; unknown не становится наличием.
5. **Полнота:** неполная/пустая выдача не доказывает отсутствие товара или полноту каталога.

### Ограничения повторов и остановки

- Один вызов на источник; не повторять автоматически и не повторять вручную в пределах того же прогона.
- В upstream выбранных HTTP adapters есть собственные bounded retries. Там, где управление подтверждено, будущая test-конфигурация должна выставить adapter retry count в `0` (например, префиксы `YANDEX_`, `EAPTEKA_`, `YANDEX_EDA_`) и проверить это по loaded settings без вывода секретов. Это не отключает все внутренние fallback/многошаговые операции; до B нужна сверка каждого выбранного adapter.
- Для `Retry-After` сохранить только числовой cooldown/status, остановить запросы к этому источнику и не повторять в текущем запуске. Продолжение — только в новом отдельно разрешённом запуске после срока ограничения.
- Немедленно остановить работу по источнику (а при глобальном лимите — весь прогон) при CAPTCHA, anti-bot challenge, login wall, геоблокировке, 401/403/429/432, неожиданном redirect/access-control response или правовой неопределённости. Не включать fallback на CDP, чтобы преодолеть такой отказ.
- Если transport tier не возвращён явно, не выводить его из факта наличия товара; отметить `unknown`.

## 6. Приватный CDP: архитектура и ограничения

Подтверждено pinned upstream документацией и кодом:

- MCP connector умеет обращаться к Chrome по `CHROME_CDP_HOST` / `CHROME_CDP_PORT` (обычный порт 9222); для локального host default — loopback.
- Upstream Compose содержит пример Chrome sidecar с отдельным `/profile` volume, доступом из того же Compose network и **без опубликованного CDP порта**. Для container-to-container связи задаётся имя сервиса как CDP host.
- `marketplace-mcp` и `compare-mcp` исполняют adapters внутри своего процесса; для теста нужен private network route между MCP и browser, а не браузерный endpoint в Web/Mobile.
- `compare_sources`/`marketplace_sources` capability metadata и transport readiness — разные вещи. Регистрация tool не проверяет live source health.

Для отдельной test-среды, если позже будет разрешена, потребуется:

1. новый одноразовый non-production MCP process с собственными тестовыми credentials/tenant;
2. отдельный dedicated empty scraping profile/volume, не профиль разработчика и не личный аккаунт;
3. CDP доступен только MCP контейнеру внутри private network; не публиковать port 9222, не делать port-forward, не проксировать его публично;
4. отдельные network, process, filesystem volume и short-lived logs для test run;
5. ограничить контейнер Chrome и filesystem/credentials; upstream пример использует `--no-sandbox`, поэтому одной private network недостаточно — нужны контейнерная изоляция и оценка прав запуска;
6. удалить тестовый профиль после завершённого эксперимента без копирования его содержимого в Git/артефакты.

Tenant header не является namespace для Chrome profile; несколько tenant нельзя помещать в общий browser state. Dedicated browser sidecar не был создан. В текущей среде невозможно проверить его изоляцию, так как Docker и Chrome/Chromium недоступны. Неизвестно также, какой конкретный operation-level transport появится в runtime, пока tool не вызывается; этот этап не делал такие вызовы. Лимиты CPU, памяти и диска для будущего Chrome/MCP контейнера не измерялись и здесь не назначаются: их нужно ограничить по возможностям выбранного отдельного host, не ослабляя изоляцию. По имеющимся статическим данным отдельный Browser Worker не требуется — pinned upstream уже описывает приватный CDP sidecar; необходимость дополнительного сервиса можно оценивать только при наличии конкретного изолированного тестового требования.

## 7. Блокеры и статус токена

1. **Критический security gate:** пользователь должен до любого будущего B самостоятельно подтвердить, что ранее раскрытый `MCP_HTTP_AUTH_TOKEN` заменён и соответствующий сервис перезапущен. Значение нового токена Arena/чату не передавать. Пока подтверждения нет — никаких production/MCP действий.
2. Нет подтверждённого отдельного local/non-production MCP endpoint. Production endpoint не проверялся и не использовался.
3. Docker, uv и Chrome/Chromium отсутствуют; Python 3.11.2, тогда как upstream workflow использует Python 3.12. Полноценный isolated upstream + CDP запуск сейчас не воспроизводим.
4. Retry/cache/fallback controls различаются по adapter. Один `compare_prices` call не равен одному сетевому запросу; для будущего эксперимента нужен per-adapter аудит настроек и подтверждение, что тестовый invocation не перепройдёт challenge через автоматический fallback.
5. Выборка — техническое предложение на основании registry/docs, не одобрение доступа, не юридическая оценка и не live availability claim.
6. Нужны отдельное разрешение пользователя на конкретный Stage 17-B window, список, запросы, request budget и допустимые операции. Это задание не даёт такое разрешение.

## 8. Условия перехода к Stage 17-B

Перед отдельным запросом на тест пользователь должен:

- подтвердить ротацию ранее раскрытого токена и перезапуск сервиса без передачи секретов;
- выбрать и разрешить конкретную non-production test-среду;
- подтвердить, что тестовый MCP не указывает на production, защищён и доступен только тестовому API;
- отдельно одобрить источники, один запрос на источник, тексты запросов, окно теста и CDP scope;
- подтвердить dedicated empty BUYWISE browser profile и private-only CDP, если CDP вообще разрешается;
- согласовать стоп-условия и подтвердить, что challenge/anti-bot/login wall приводит к немедленной остановке без fallback/обхода.

**Финальный вердикт: NOT READY для Stage 17-B.** Stage 17-B0 подготовил архитектурные требования, тестовую выборку и протокол, но не создал среду и не устранил блокеры. Никаких live marketplace requests не было. После этого отчёта работа должна остановиться до отдельного явного разрешения пользователя на конкретный эксперимент.
