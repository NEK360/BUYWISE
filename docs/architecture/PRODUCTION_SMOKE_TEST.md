# Stage 5: Production Smoke Test — отчёт по развёрнутому backend

Дата: 2026-12-22. Production URL: https://buywise-api-w3cw.onrender.com
(Render Free, образ `Dockerfile.backend` из Stage 4.2). Frontend — Hostiman,
backend — Render; этот отчёт проверяет именно развёрнутый backend.

## Метод и ограничение среды проверки

Проверки выполнялись из агентской песочницы, чей прямой egress разрешён
только к github/pypi/npm: `curl` к onrender.com возвращается `000`
(прокси отклоняет соединение мгновенно). GET-пробы выполнены через
fetch-инструмент платформы (независимо от ручной проверки владельца);
**POST-запросы из песочницы выполнить невозможно** — для них ниже даны
точные команды владельца (§4). Ничего в production-конфигурации не
менялось, деплой не выполнялся.

## 1. Что независимо подтверждено на production (GET)

| Проверка | Результат | Что доказывает |
|---|---|---|
| `GET /healthz` | 200 `{"status":"ok","service":"buywise-api"}` | Контейнер жив, API отвечает |
| `GET /api/status` (×2, `checkedAt` 13:04:03Z и 13:04:23Z) | 200 `ready`, `mcp: ready`, `mcpTools: 9`, postgres/redis `not_configured` | **API реально выполнил MCP handshake (initialize + listTools) против upstream Python внутри того же контейнера** — образ собран корректно, оба процесса подняты entrypoint'ом, новый токен/tenant принимаются. По коду вендора у compare-сервера 9 инструментов, включая нужные BUYWISE `compare_prices`/`compare_from_url`/`compare_basket` |
| `GET /api/ads/eligibility` | `adsEnabled:false`, `reason:"ads_not_enabled"`, `paymentsEnabled:false`, `pausePolicy.maxPauseMs=0` | Ads выключены по умолчанию, платежей нет — как задумано |
| `GET /` | 404 (fetch-инструмент видит ошибку) | Веб-dist в образе нет — API-only контейнер, фронт на Hostiman (по дизайну Stage 4.2) |

`postgres/redis: not_configure`d — не деградация: API так и спроектирован
(in-memory jobs), Render Postgres/Redis не подключались сознательно.

## 2. Что НЕ удалось проверить из песочницы (POST)

Текстовый/ссылка/артикул/фото-поиск и создание/отмена jobs — все POST.
Поэтому **реальность выдачи магазинов из песочницы не подтверждена и не
отрицается**; команды для владельца — §4. Ожидания по дизайну деплоя
(Stage 4.2: Chrome в образ не входит):

- CDP-источники (dns, citilink, megamarket, lamoda-поиск, aliexpress,
  avito, onlinetrade, ozon tier-2) upstream честно пометит недоступными —
  это частичный результат (`complete:false` + `sourceOutcomes`), не ошибка.
- Ozon tier-1 с IP датацентра Frankfurt upstream прямо описывает как
  обычно заблокированный (§5.1 `FREE_BACKEND_HOSTING.md`).
- Реальный вопрос smoke — отвечают ли anonymous-HTTP источники
  (wb, yandex_market, mvideo, eldorado, nix, regard) с IP Render.

## 3. RAM / риск OOM на Render Free (512 MB)

Снаружи потребление production-контейнера не измерить (метрик у API нет,
Render Metrics доступен только владельцу в dashboard).

- Измерено локально в Stage 4.2: API (Node) ~91 MB RSS; entrypoint ~1 MB.
- **RSS настоящего upstream MCP (Python 3.12) не измерен нигде** — в
  песочнице его запустить негде. Это главный непроверенный риск.
- Оценка риска: **средне-высокий при параллельных поисках**. Смягчения уже
  в коде: rate limit 12 поиск/мин, `per_source_limit=5`, один инстанс.
- Что сделать владельцу во время smoke (§4): открыть Render → сервис →
  **Metrics** (график Memory) и **Logs**; выполнить 2–3 поиска подряд и
  посмотреть пик. Ориентиры: пик < 400 MB — живём; 450–512 MB — на грани,
  смотреть OOM/рестарты в логах; рестарты при поиске — OOM подтверждён,
  тогда решение по тарифу ($25/мес 1c-2g, см. `FREE_BACKEND_HOSTING.md` §10),
  а не маскировка отключением функций.

## 4. Команды владельца для POST-smoke (выполнить со своей машины)

```bash
B=https://buywise-api-w3cw.onrender.com

# 0) (опционально) разбудить сервис и проверить статус
curl -s $B/api/status

# 1) РЕАЛЬНЫЙ текстовый поиск по подмножеству источников (диагностика по магазинам)
curl -s -m 300 -X POST $B/api/search -H 'content-type: application/json' \
  -d '{"query":"беспроводные наушники","sources":["wb","yandex_market","mvideo","ozon","dns"]}' \
  | python3 -m json.tool | head -100

# 2) Тот же поиск без ограничения источников (пользовательский сценарий)
curl -s -m 300 -X POST $B/api/search -H 'content-type: application/json' \
  -d '{"query":"беспроводные наушники"}' | python3 -c "
import json,sys; d=json.load(sys.stdin)
print('complete:', d.get('complete'), '| offers:', len(d.get('offers') or []))
for o in d.get('offers') or []: print(o.get('source'), o.get('priceRub'), o.get('title','')[:50], o.get('url'))
print('outcomes:', [(s.get('source'), s.get('status')) for s in d.get('sourceOutcomes') or []])"

# 3) Jobs + отмена (мобильная форма: Content-Type json, без тела)
JID=$(curl -s -X POST $B/api/search/jobs -H 'content-type: application/json' \
  -d '{"mode":"text","query":"iPhone 16 128GB"}' | python3 -c "import json,sys; print(json.load(sys.stdin)['jobId'])")
curl -s $B/api/search/jobs/$JID | python3 -m json.tool | head -20

# 4) Фото-проба БЕЗ стоимости провайдера: валидный для нашего валидатора JPEG.
#    Ожидается 503 vision_not_configured, если ключ не задан (по render.yaml его нет).
python3 -c "import base64,json; print(json.dumps({'imageBase64': base64.b64encode(bytes([0xff,0xd8,0xff,0xe0])+b'\x00'*2048).decode(), 'imageMimeType':'image/jpeg'}))" > /tmp/photo.json
curl -s -X POST $B/api/search/photo -H 'content-type: application/json' -d @/tmp/photo.json
```

Как читать ответ поиска:

- `offers[]` с `url` на магазины + `sourceOutcomes[].status == "ok"` —
  источник реально ответил с IP Render (единственное честное
  подтверждение; цены/ссылки в ответе безопасно присылать сюда для разбора).
- `blocked`/`rate_limited` — антибот/лимит источника с этого IP (норма для
  части источников; см. §2 ожиданий).
- `error`/`unavailable` у CDP-источников без Chrome — по дизайну деплоя.
- HTTP 502 `marketplace_unavailable` на весь поиск — MCP не ответил
  (смотреть логи Render: жив ли процесс `compare-mcp`).
- Первый запрос после >15 мин простоя может занять ~60 с на пробуждение
  Render; при таймауте повторить — сервис уже тёплый.

## 5. Секреты в ответах и логах

- Наблюдённые ответы (`/healthz`, `/api/status`, `/api/ads/eligibility`)
  не содержат секретов: только статусы и счётчик инструментов.
- Ошибки API — плоская форма `{error, code}` без стеков и env (код).
- Логгер Fastify редактирует `authorization`/`cookie` заголовки (код,
  Stage 3). Токен MCP существует только в env контейнера и в запросах
  API→MCP внутри loopback.
- Фотографии не сохраняются и не пишутся на диск (код `vision.ts`); ключ
  провайдера — только серверный env, в репозиторий не попадает.

## 6. Проблемы по приоритету

| # | Приоритет | Проблема | Статус/действие |
|---|---|---|---|
| 1 | P1 | POST-smoke не выполнен (песочница без egress) — живые источники не подтверждены | Команды §4 владельцу; после результатов — разбор `sourceOutcomes` |
| 2 | P1 | RAM-headroom под реальным веером не измерен (Python MCP RSS неизвестен) | Metrics во время smoke (§3) |
| 3 | P2 | Холодный старт ~60 с против мобильных таймаутов (sync 130 с): первый поиск после сна может упасть по таймауту | Jobs-путь терпимее; статус-поллинг фронта будит сервис; повтор работает |
| 4 | P2 | `WEB_ORIGINS` должен содержать origin Hostiman-фронта, иначе браузерный CORS запретит вызовы | Проверить в dashboard + devtools при подключении фронта |
| 5 | P3 | CDP-источники недоступны по дизайну (нет Chrome); ozon tier-1 с датацентра, скорее всего, заблокирован | Честный partial результат; полный флот — отдельное платное решение |
| 6 | P3 | Bandwidth Render (5 GB/мес включено) при веерном скрапинге | Следить в Billing → Monthly Included Usage |

## 7. Готов ли backend к подключению фронта с Hostiman?

**Условно да.** GET-уровень production зелёный полностью (API+MCP handshake
внутри контейнера доказан живым `/api/status`). Перед публичным
подключением фронта нужны два быстрых шага владельца: (1) POST-smoke §4 —
хотя бы один HTTP-источник возвращает офферы; (2) `WEB_ORIGINS` с origin'ом
Hostiman. До этого момента подключать фронт для тестов можно (статус,
пустые/частичные выдачи будут честными), но утверждать «магазины работают»
нельзя. DNS и домены этим этапом не менялись.


## Stage 5.1 (2026-12-22): кодировка «????» и повторный production-тест

Диагноз по коду и тестам: серверная цепочка UTF-8 корректна (Fastify +
наш JSON-парсер декодируют UTF-8;pipeline передаёт кириллицу в MCP без
изменений — тесты `passes Cyrillic queries...`/`truncates overlong...`).
«?» в выводе production-теста — клиентская сторона: **Windows PowerShell
5.1** отправляет строковое тело запроса в ASCII (кириллица → «?») и
печатает UTF-8-ответ в OEM-консоли. Если в ответе поле `query` тоже
содержит «?» — тело было повреждено **до** сервера; M.Video при этом
честно возвращал 200 с нулём результатов на запрос «????».
Дополнительно Stage 5.1 добавил BOM-толерантность JSON-парсера
(PowerShell 5.1 `Out-File -Encoding utf8` пишет BOM — раньше такой
запрос умирал с 400 в парсере).

Корректный перетест из PowerShell (тело — байты UTF-8):

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$B = 'https://buywise-api-w3cw.onrender.com'
$json = '{"query":"беспроводные наушники","sources":["wb","yandex_market","mvideo","eldorado","nix","regard","ozon","dns"]}'
$bytes = [Text.Encoding]::UTF8.GetBytes($json)
$r = Invoke-RestMethod -Method Post -Uri "$B/api/search" -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 300
$r.query                      # «?» здесь = тело повреждено до сервера
$r.sourceOutcomes | Format-Table source, status, offersReturned, errorCode, errorMessage
$r.offers | Select-Object source, priceRub, title, url
$r.complete
```

Или `curl.exe` (не алиас PowerShell!) с `--data-binary @file.json`,
где файл сохранён в UTF-8 без BOM. В перетест обязательно включить
`eldorado`/`nix`/`regard` (anonymous HTTP кандидаты, в первом тесте их
не было) — именно они вместе с `mvideo` определяют, что реально работает
на бесплатном тарифе. CDP-источники и заблокированные на edge WB/Ozon
не заработают независимо от кодировки — это ожидаемый честный partial.
