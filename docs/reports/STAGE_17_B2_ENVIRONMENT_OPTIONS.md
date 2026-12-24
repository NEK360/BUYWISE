# Stage 17-B2 — исследование вариантов изолированной среды

**Дата проверки источников и GitHub:** 2026-12-22 UTC
**Режим:** исследование и статический аудит. Ничего не арендовано, не куплено, не создано и не запущено. Workflow не добавлялся и не запускался. Не выполнялись обращения к production, Render, MCP или marketplace.
**Вывод:** **READY WITH BLOCKERS** — найден предпочтительный дизайн (одноразовый GitHub-hosted runner + Compose internal network), но необходимо отдельно одобрить B3 и в нём проверить изоляцию. Это не утверждение, что готовая runtime-среда уже существует.

## 1. Состояние проекта

Снимок на начало B2:

- ветка `arena/463b9ee0-buywise`;
- HEAD `13e8ace6d968a2478d597c0114ae3222517c5a7a`;
- PR #3 открыт, опубликованный head совпадает с HEAD; merge не выполнялся;
- upstream gitlink и checkout `vendor/ru-marketplace-mcp`: `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`; URL — `https://github.com/NEK360/ru-marketplace-mcp.git`;
- отчёты Stage 17-A, B0 и B1 доступны в `docs/reports/`;
- актуальные PR checks на HEAD: CI, Gitleaks и Stage 10 upstream validation — `pass` ([CI](https://github.com/NEK360/BUYWISE/actions/runs/51390852025), [Gitleaks](https://github.com/NEK360/BUYWISE/actions/runs/51390852056), [Stage 10 validation](https://github.com/NEK360/BUYWISE/actions/runs/51390852021)). Эти результаты не являются проверкой B2/B3 среды;
- рабочее дерево имело ранее созданные modified/untracked файлы. Они оставлены без изменения; в этом этапе добавляется только отчёт.

Репозиторий BUYWISE публичный (`isPrivate=false` при проверке GitHub API). Это важно для оценки стандартных GitHub Actions runner costs.

## 2. Блокеры Stage 17-B1

B1 остановился до запуска процессов:

1. В sandbox доступен только Python 3.11.2, тогда как upstream требует Python `>=3.12`.
2. `uv` отсутствовал. Его удалось временно получить из PyPI в отдельный каталог, но `uv python install 3.12` завершился на `invalid peer certificate: UnknownIssuer` при загрузке официального python-build-standalone с GitHub. TLS verification не отключалась, сертификат не принимался, временный каталог удалён.
3. Docker/Compose daemon/socket отсутствуют; `unshare -n` запрещён (`Operation not permitted`), эффективных Linux capabilities нет, `bwrap`/Firejail/Podman не найдены. Поэтому нельзя было проверить private network либо наложить egress deny rule.
4. Следовательно, не запускались API/MCP, не создавались test credentials и не проверялись MCP protocol/auth/tenant.
5. Chrome отсутствует, но это не блокирует уровень API↔MCP без браузера.

Причина ошибки TLS по одному сообщению **не установлена**. Возможны неполная цепочка сертификата, отсутствие нужного корневого CA в выбранном trust store или сетевой TLS посредник; ни одна гипотеза не подтверждена.

## 3. Варианты среды

### A. Локальный компьютер пользователя

**Преимущества:** файлы остаются у владельца; Docker Compose может поместить API, MCP и test client в одну Compose-сеть `internal: true`; без host port публикаций сервисы доступны только друг другу внутри среды. Исходящий runtime-трафик из этой сети изолирован от внешних сетей по семантике Docker Compose `internal`.

**Требуется:** хост с Docker Engine/Compose (либо Docker Desktop), Python 3.12 и uv для разработки/сборки, Node.js для API, свободные CPU/RAM/disk и корректный доверенный CA store. Характеристики компьютера пользователя, ОС, права администратора и сертификатная цепочка неизвестны. На Linux Engine может потребовать установки/администрирования; лицензия и условия Docker Desktop зависят от вида использования и здесь не проверялись.

**Схема:** собрать зависимости из pinned submodule/lockfiles; затем поднять только `api`, `mcp` и `smoke` на одном Compose internal network, без опубликованных портов; остановить только уникальный Compose project и удалить его project volumes. Chrome не нужен для protocol smoke test.

**Стоимость:** если подходящий компьютер и Docker уже есть — без отдельной аренды; электричество/амортизация не оценивались. Цена компьютера, Desktop licensing и установка не оценены.

**Оценка:** сильная изоляция при правильной проверке Compose network и отсутствии `ports`; самый простой вариант для владельца подходящего Linux-компьютера. Сейчас нельзя подтвердить из-за отсутствия данных о компьютере.

### B. Отдельный VPS

**Возможная архитектура:** одноразовая Linux VM с Docker Engine/Compose; pinned Python 3.12/Node runtime; отдельная Compose project/private internal network; volumes ограничены проектом; MCP/API без публичных портов; SSH закрыт allowlist’ом владельца; отдельный test tenant; firewall блокирует исходящий runtime traffic. После smoke test остановить проект и уничтожить VM и её диски/snapshots.

**Кандидаты для дальнейшего сравнения:** Selectel или Yandex Cloud (российские провайдеры); Hetzner Cloud или OVHcloud (международные/европейские). Текущие тарифы, регионы, оплату, налоги и доступность провайдерских панелей из этой среды проверить нельзя: разрешённый сетевой доступ ограничен GitHub и package registries, страницы провайдеров не загружались. Поэтому **цены не выдумываются и не приводятся**. Страницы для последующей самостоятельной проверки, не использованные как подтверждение цены: [Selectel](https://selectel.ru/prices/), [Yandex Cloud](https://yandex.cloud/ru/prices), [Hetzner Cloud](https://www.hetzner.com/cloud/), [OVHcloud Public Cloud](https://www.ovhcloud.com/en/public-cloud/prices/).

**Стоимость:** неизвестна до выбора региона, тарифа, объёма диска, трафика и времени хранения. Ожидается почасовая/помесячная оплата, возможны отдельные расходы за диски, snapshots, IP и сетевой трафик — это требует проверки у провайдера. Не создавать без отдельного решения владельца.

**Риски:** публичный SSH/ошибка firewall, счет за оставленную VM/volume, необходимость управления ОС и секретами, регион/юрисдикция. Не рекомендуется как первый выбор: платно и операционно сложнее, чем короткий одноразовый job.

### C. GitHub Actions — основной кандидат

**Возможности:** проект публичный; стандартные GitHub-hosted runners для public repositories бесплатны согласно текущей GitHub billing документации. Для ориентира, опубликованная ставка стандартного Linux x64 2-core runner для платного использования — `$0.006/min`; для этого публичного репозитория стандартный runner usage обозначен бесплатным. Более крупные runners не нужны для теста без CDP и могут тарифицироваться отдельно.

Официальный образ Ubuntu 24.04 runner содержит Python 3.12, Docker Engine/Compose и Node.js; версии образа обновляются, поэтому их нельзя считать постоянными. В существующем `.github/workflows/stage10-upstream.yml` уже есть успешный workflow с Python 3.12, uv, Node 22 и синхронизацией upstream lockfile. Это подтверждает практическую доступность этих инструментов в Actions, но не изоляцию API↔MCP и не auth/tenant проверки B1/B3.

**Критическое сетевое условие:** GitHub-hosted runners по умолчанию имеют доступ к публичному интернету. Нельзя объявить обычный hosted runner изолированным только потому, что job короткий. Рекомендованный контроль — все три процесса (API, MCP, smoke client) только в Docker Compose сети `internal: true`, без `ports`/host networking/external networks; тест-контейнер обращается к API и MCP по Compose DNS. Проверить в job конфигурацию `Internal=true` через `docker network inspect`, отсутствие внешнего default route в сервисных контейнерах и отсутствие опубликованных ports. В runtime не устанавливать зависимости и не подключать внешние сети. Сам GitHub runner host остаётся с публичным egress; поэтому тестовые службы не должны работать на host network.

Docker Compose документирует `internal: true` как externally isolated network. Это лучше соответствует требованиям, чем установка магазина-блокирующих правил на весь job runner, которая может нарушить связь самого GitHub runner agent с GitHub. Во время image build всё ещё нужен доступ к GitHub/PyPI/npm для загрузки зафиксированных зависимостей; build — до старта тестовых сервисов, без credentials, с review lockfile/source и с минимальным набором registry endpoints. Egress из runtime контейнеров должен отсутствовать.

**Безопасный будущий workflow-профиль:** только `workflow_dispatch` с доверенного branch/default workflow; не добавлять `pull_request` trigger для запуска исполняемого PR кода; `permissions: contents: read`; pin actions по полному commit SHA; не применять repository/organization secrets; не сохранять `GITHUB_TOKEN` в checkout; точный submodule gitlink; короткий timeout. Генерировать одноразовый случайный test token внутри job в `$RUNNER_TEMP`, не передавать его в outputs/artifacts/logs. Никаких marketplace запросов или live tools.

Для hosted job GitHub автоматически выделяет отдельную VM и decommission её по завершении job. Тестовые контейнеры/volumes нужно удалить адресно уникальным Compose project; не запускать глобальный `docker system prune`. Не загружать artifacts, содержащие env/logs. Workflow log всё равно остаётся в GitHub согласно retention policy; он должен содержать только статусы и безсекретные причины отказа.

**Ограничения GitHub networking:** GitHub-hosted runner по умолчанию имеет публичный egress. GitHub описывает private networking для доступа hosted runners к private resources, включая варианты для более высоких тарифов/организаций; это не следует трактовать как доступный здесь простой egress-deny firewall. В предлагаемой схеме публичную сеть отключают для именно service containers средствами Docker internal network, а не меняют сетевые правила всего runner host.

**Оценка:** лучший первый вариант при отдельном B3 approval: нет неизвестного пользовательского hardware, запускается изолированно на каждый run, публичный стандартный runner бесплатен для этого public repo, удаляется после job. Необходимо подтвердить работоспособность internal Compose networking и весь smoke suite в новом workflow. В B2 workflow не создавался и не запускался.

### D. Другие контролируемые среды

**Одноразовая локальная VM:** Linux VM на компьютере пользователя с собственными vNIC/host-only network, egress block и уничтожением snapshot после теста. Может быть столь же контролируемой, как VPS, без аренды, но требует локальных ресурсов, гипервизора и администрирования. Все характеристики компьютера неизвестны; дополнительная VM сложнее Compose.

**Self-hosted GitHub runner:** технически позволяет настроить собственный firewall, Python/Docker и disposable VM. Однако self-hosted runner машина не обязательно получает clean instance на каждый job и требует управления/обновлений; нельзя подключать постоянный runner к автоматическим PR событиям публичного проекта. Применять только как одноразовый runner в новой disposable VM, без секретов и после отдельного security review. Услуга GitHub runner бесплатна, но владелец оплачивает/обслуживает VM и сеть.

**Оценка:** для текущей задачи уступает GitHub-hosted runner и локальному Compose; не нужно внедрять новый runner service.

## 4. Сводное сравнение

| Критерий | Локальный ПК | VPS | GitHub Actions standard | Одноразовая VM/self-hosted |
|---|---|---|---|---|
| Python 3.12 | Установить доверенным способом; ОС неизвестна | Установить из официальных пакетов/actionless image; версия фиксируется | Preinstalled/toolcache или `setup-python`; pin exact patch | Установить внутри VM |
| Docker/Compose | Зависит от ОС и прав; unknown | Доступны после установки Engine | Доступны на Ubuntu runner image | Требуются внутри VM |
| Изоляция/e­gress | Docker internal network и host policy | Firewall + Compose internal | Docker Compose internal для service containers; host runner остаётся online | Внутренний switch/firewall |
| API/MCP | Отдельные контейнеры/processes | Отдельные контейнеры/processes | Отдельные ephemeral containers | Отдельные процессы/containers |
| Секреты | Локальный ephemeral file/secret mount | Secret manager или ephemeral file | Не нужны repository secrets; только краткоживущий тестовый token | Только ephemeral secret file |
| Логи | Локально, ограниченный retention | Нужно ограничить вручную | GitHub job logs сохраняются по policy; не выводить env | Локально/в runner logs |
| CDP | Возможен, отдельный контейнер/volume | Возможен, профиль volume и private network | Возможен как отдельный контейнер, но не нужен для B3 level 1 | Возможен |
| Стоимость | Нет отдельной аренды, энергозатраты неизвестны | Текущая сумма не проверена; регулярный расход | Стандартный runner: free для public repo | VM cost unknown; runner software free |
| Повторяемость | Хорошая при lockfiles/image pin | Хорошая при IaC/image pin | Высокая при pin runner/action/dependencies; VM image обновляется | Хорошая при VM image pin |
| Удаление | Compose project volumes/VM snapshot | Уничтожить VM, disk, snapshots, IP | Runner уничтожается после job; Compose project teardown | Удалить VM/runner registration |
| Главный риск | Неизвестное устройство/OS/host egress | Ошибка firewall и стоимость | Runner host имеет public egress; изолировать service containers | Persisted runner/cross-job contamination |

## 5. Разбор GitHub Actions по шагам

Требуемый уровень 1 (API↔MCP без CDP) технически укладывается в hosted Ubuntu runner:

1. Доверенный workflow на `ubuntu-24.04`, минимальные permissions, no secrets.
2. Checkout BUYWISE с submodules; сверить gitlink с `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e`.
3. Установить фиксированный Python 3.12 patch через официальную `actions/setup-python` и uv с полным SHA action pin. `uv sync --locked` по pinned upstream lockfile; Node API зависимости по `package-lock.json`.
4. Подготовить локальные образы/зависимости до запуска тестовых процессов. Создать уникальный Compose project и одну сеть `internal: true`; API, MCP и тестовый клиент — только в этой сети, без ports и external network.
5. Одноразовый случайный bearer token и tenant передать только в process/container env или secret mount из `$RUNNER_TEMP`; не печатать и не upload.
6. Smoke client внутри той же сети выполняет MCP initialize и `tools/list`/схемы, auth без токена, с неверным токеном, с правильным token и неправильным tenant. Не вызывать source tools, `compare_prices`, `compare_from_url`, `compare_basket`.
7. Вызвать только локальные API `/healthz` и `/api/status`. По статическому коду `/api/status` проверяет MCP tools list, не вызывает source adapter. Не запускать пользовательские search routes. `compare_sources` можно добавить только после повторного code review на точно проверяемом SHA; в B3 он не обязателен.
8. Проверить `docker network inspect` на internal flag, что контейнеры не имеют опубликованных ports и внешнего маршрута. Не отправлять пробные запросы к магазинам или случайным внешним хостам.
9. Прочитать только безопасные application logs и убедиться, что в них нет token; остановить процесс теста. В `always()`-cleanup выполнить адресный `docker compose -p <unique-project> down --volumes --remove-orphans`; job runner удалится автоматически.

**Ограничение:** standard runner host остаётся подключён к интернету и workflow dependency build имеет сетевой этап. Это не означает, что запущенные service containers должны иметь egress. При B3 проверяется именно runtime isolation и отсутствие host port mapping. Если Docker internal network или доступность её свойств проверить нельзя — job останавливается до protocol тестов, status не PASS.

**Секреты и code trust:** не использовать `pull_request_target`, repository secrets, PAT либо service credentials. Не запускать job автоматически для fork PR. Workflow с `workflow_dispatch` должен быть в доверенном branch и перед execution повторно проверять SHA/submodule. Никакие marketplace действия не нужны.

## 6. TLS UnknownIssuer: безопасный маршрут

`UnknownIssuer` означает, что TLS клиент не смог построить доверенную цепочку до принятого CA store для загружаемого GitHub release artifact. По имеющейся записи неизвестно, отсутствовал ли root/intermediate сертификат или трафик проходил через TLS proxy; сертификатную цепочку мы не анализировали.

Официальная документация uv указывает, что на Linux по умолчанию используется bundled Mozilla CA store; штатные варианты выбора — `--system-certs` / `UV_SYSTEM_CERTS=true` или `UV_TLS_CA_STORE=system`, если в системное хранилище уже установлен доверенный корпоративный/системный CA. Также поддерживается `SSL_CERT_FILE` для PEM trust bundle. Эти варианты допустимы **только** для CA, доверие к которому независимо установлено владельцем/администратором. Не скачивать неизвестный CA и не импортировать сертификат из ошибки без проверки.

Для B3 предпочтительнее не устанавливать Python в Arena sandbox: runner образ уже имеет Python 3.12, а `actions/setup-python` может взять версию из toolcache или официального GitHub release. Pin action SHA и точный patch version, зафиксировать `python --version` в логах. Если download опять не проходит стандартную TLS-проверку, fail closed и остановить job; не применять `trusted-host`, `--allow-insecure-host`, skip verification или сторонний бинарник.

## 7. CDP: отдельный уровень

**Уровень 1 — API↔MCP:** Python 3.12, upstream MCP, BUYWISE API, HTTP transport, MCP initialize/tools/list, auth/tenant, локальная network isolation. Chrome/CDP не требуется; это рекомендуемый объём для B3.

**Уровень 2 — CDP:** только если отдельная будущая задача потребует проверки browser transport: официальный Chrome/Chromium образ, отдельный пустой profile volume, отдельный Chrome sidecar, MCP и Chrome в той же private internal network, порт 9222 не публикуется, тестовый client вне этой сети подключиться не должен. Не открывать сайты, не копировать профили/cookies, не использовать личные аккаунты; ограничить CPU/RAM/PIDs/disk по runner/VPS политике. Эти лимиты и profile lifecycle в B2 не измерялись.

Отдельный Browser Worker не нужен для level 1 и не рекомендуется.

## 8. Рекомендация и план следующего этапа

### Основной вариант: GitHub-hosted Ubuntu runner + Compose internal network

Причины: публичный репозиторий; стандартные runner минуты бесплатны; Python 3.12/Node/Docker доступны; не зависит от неизвестных характеристик компьютера; автоматическая одноразовость; нет необходимости в repository secrets или CDP; Compose `internal: true` даёт документированный изолированный runtime network для API/MCP/client.

### Резерв: локальный Docker Compose на компьютере пользователя

Только если Docker Compose internal network уже доступна и пользователь подтверждает подходящую ОС/ресурсы. Нет стоимости аренды и пользователь контролирует файлы, но пригодность машины и её сеть пока неизвестны.

### VPS не выбран

Текущие тарифы и условия российских и международных VPS провайдеров не удалось проверить в разрешённой сети. Не следует выбирать провайдера или создавать платный ресурс до отдельной проверки актуальной цены/региона владельцем.

### Предлагаемые шаги для Stage 17-B3 (не выполнялись)

1. Получить отдельное разрешение на создание **manual offline-only** GitHub Actions workflow; никаких live запросов и repository secrets.
2. Зафиксировать exact Python 3.12 patch, pinned actions SHA, submodule SHA, lockfiles и Compose project naming.
3. Реализовать тестовый workflow с `workflow_dispatch`, минимальными permissions, коротким timeout, no artifacts/no secrets, только internal network и без host published ports.
4. Добавить protocol harness, ограниченный initialize/tools/list/auth/tenant и `/healthz` + `/api/status`; в тесте не должно быть доступных вызовов marketplace tools.
5. Проверить isolation статически и через Docker network metadata/routes, не отправляя внешние запросы; при невозможности доказать isolation — abort.
6. Удалить только созданный уникальный Compose project/volumes; сохранить безопасный лог без env/token.
7. Зафиксировать результат отдельным отчётом; после этого остановиться до отдельного разрешения на Stage 17-B.

## 9. Неизвестные параметры и риски

- ОС, CPU/RAM/storage, виртуализация и права пользователя на локальном компьютере неизвестны.
- Актуальные тарифы, дата-актуальность, налоги и платежная доступность VPS не проверены; ссылки провайдеров в разделе B — только для последующего просмотра.
- Ни новый workflow, ни Docker Compose проект, ни runner/container не создавались и не исполнялись; network isolation этого проекта ещё не подтверждена.
- `internal: true` следует проверить на выбранной Docker Engine/Compose версии в B3; не заменять её на обычную bridge network.
- Сетевая доступность GitHub Actions runner host для внешнего интернета сохраняется; изоляция относится к service containers. Build/checkout/dependency download идут до запуска тестовых служб; нужны pinned sources и отсутствие секретов.
- TLS root cause UnknownIssuer не доказан; установка Python в Arena не повторялась.
- Ротация ранее раскрытого MCP token неизвестна и не проверялась; production actions не требуются и не выполнялись.
- Доступность marketplace, состав live source inventory и корректность предложений не являются целью B2/B3.

## 10. Источники, проверенные через разрешённый GitHub

Проверены 2026-12-22 UTC. Для VPS страниц запросы не выполнялись, актуальные цены не заявляются.

- [GitHub Actions runner pricing](https://github.com/github/docs/blob/main/content/billing/reference/actions-runner-pricing.md) — ставки hosted runners; стандартный Linux x64 2-core `$0.006/min`.
- [GitHub Actions billing](https://github.com/github/docs/blob/main/data/reusables/actions/actions-billing.md) — стандартные hosted runners бесплатны для public repositories; private repositories используют включённый compute allowance/оплату.
- [GitHub-hosted runners lifecycle](https://github.com/github/docs/blob/main/content/actions/how-tos/manage-runners/github-hosted-runners/use-github-hosted-runners.md) — VM выделяется для job и автоматически decommission после её завершения.
- [GitHub-hosted runner networking](https://github.com/github/docs/blob/main/data/reusables/actions/about-private-networking-github-hosted-runners.md) — hosted runners по умолчанию имеют доступ к публичному интернету.
- [Private networking overview](https://github.com/github/docs/blob/main/content/actions/concepts/runners/private-networking.md) — варианты private-network connections и зависимости от плана/runner type.
- [Self-hosted runner model](https://github.com/github/docs/blob/main/content/actions/concepts/runners/self-hosted-runners.md) — обслуживание, стоимость машины и отсутствие гарантии clean instance per job.
- [actions/setup-python README](https://github.com/actions/setup-python/blob/main/README.md) — version selection/toolcache и загрузка официальных релизов при отсутствии версии в toolcache.
- [GitHub Actions Ubuntu 24.04 image inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md) — Python 3.12, Node.js, Docker Engine/Compose; образ обновляется, поэтому pin runtime/action versions.
- [Docker Compose networks](https://github.com/docker/docs/blob/main/content/reference/compose-file/networks.md) — `internal: true` создаёт externally isolated network.
- [Docker bridge networking](https://github.com/docker/docs/blob/main/content/manuals/engine/network/drivers/bridge.md) — bridge connectivity и публикация ports.
- [uv TLS certificate documentation](https://github.com/astral-sh/uv/blob/main/docs/concepts/authentication/certificates.md) — CA stores, Linux bundled roots, system trust store и custom trusted CA bundle.
- Внутренние данные проекта: `.github/workflows/stage10-upstream.yml`; upstream `vendor/ru-marketplace-mcp/pyproject.toml`, `uv.lock`, `packages/mcp-core/src/mcp_core/runtime.py` и `packages/compare-connector/src/compare_connector/server.py`.

**Финальный статус: READY WITH BLOCKERS.** Практичный вариант найден и обоснован, но в B2 не создавалась среда, не запускались процессы и не проверялся Docker egress. Для перехода к Stage 17-B3 требуется отдельное согласование и фактическая проверка Compose internal network. Live marketplace testing не разрешено.
