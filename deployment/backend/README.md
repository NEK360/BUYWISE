# Backend в одном контейнере (Render Free, Stage 4.2)

`Dockerfile.backend` собирает **один** контейнер:

- BUYWISE API (Node 22) — единственный публичный процесс, слушает
  `0.0.0.0:$API_PORT`;
- upstream `ru-marketplace-mcp` (Python 3.12, команда `compare-mcp`) —
  MCP HTTP **только на loopback** `127.0.0.1:8000`, наружу не публикуется;
- `deployment/backend/entrypoint.sh` под `dumb-init` — супервизор:
  маппит платформенный `$PORT` → `API_PORT`, ждёт готовности MCP,
  форвардит SIGTERM/SIGINT обоим процессам, при смерти любого процесса
  останавливает второй и завершает контейнер с ненулевым кодом.

В образ намеренно **не входят**: Chrome/CDP, PostgreSQL, Redis, веб-фронт
(фронт остаётся на Hostiman). API работает в in-memory режиме: async jobs
живут в памяти процесса и теряются при рестарте/засыпании инстанса — это
осознанный компромисс бесплатного тарифа, а не баг.

## Режим 0 ₽: только anonymous HTTP

По умолчанию `MARKETPLACE_SOURCES` ограничивает сравнение 29 источниками,
которые upstream помечает как anonymous HTTP. Это кандидаты для опроса, а не
обещание доступности: Render использует датацентровый IP, поэтому отдельные
магазины всё равно могут вернуть HTTP 403, timeout или challenge. BUYWISE
показывает эти статусы и не подменяет их фиктивными ценами.

В allowlist входят: Wildberries, Яндекс Маркет, Regard, CompDay, 28bit,
М.Видео, Эльдорадо, Price.ru, Youla, KNS, NIX, ВкусВилл, Globus, Магнит,
Ашан, METRO, Лавка, Ютека, Здравсити, Еаптека, Читай-город, Дом Лента,
Бауцентр, Максидом, Plati, GGSel, WMCentre, FunPay и Playerok.

Источники с обязательным Chrome/CDP или гибридным HTTP→CDP fallback
(Ozon, Lamoda, Яндекс Еда, DNS, Citilink, Avito, Taobao, Мегамаркет и другие)
временно отключены. Для Wildberries принудительно используется публичный
HTTP API (`WB_DOM_FALLBACK=0`): текущий 403 не обходится, а возвращается как
ошибка источника. Платный браузерный сервис не создаётся.

## Локальный запуск (нужен Docker)

```bash
# новый секрет для локального запуска (не настоящий продакшн-токен):
export MCP_HTTP_AUTH_TOKEN=$(openssl rand -hex 32)
export MCP_HTTP_TENANT_ID=buywise-local

docker build -f Dockerfile.backend -t buywise-backend .
docker run --rm -p 3001:3001 \
  -e PORT=3001 \
  -e MCP_HTTP_AUTH_TOKEN="$MCP_HTTP_AUTH_TOKEN" \
  -e MCP_HTTP_TENANT_ID="$MCP_HTTP_TENANT_ID" \
  -e WEB_ORIGINS=https://example-frontend-origin \
  buywise-backend

curl -s localhost:3001/healthz     # {"status":"ok",...}
curl -s localhost:3001/api/status  # services.mcp == "ready", mcpTools включает compare_prices
```

Остановка: `docker stop` шлёт SIGTERM — entrypoint пробросит его API и MCP;
все процессы завершаются нативно и сирот не остаётся.

## Переменные окружения

| Переменная | Кто ставит | Секрет |
|---|---|---|
| `PORT` | платформа (Render) | нет |
| `API_PORT` | entrypoint из `$PORT` | нет |
| `MCP_URL` | entrypoint: `http://127.0.0.1:8000/mcp` | нет |
| `MCP_HTTP_AUTH_TOKEN` | владелец (dashboard) | **да** |
| `MCP_HTTP_TENANT_ID` | владелец (dashboard) | нет (уникальный id деплоя) |
| `WEB_ORIGINS` | владелец: origin фронта на Hostiman | нет |
| `TRUST_PROXY` | `render.yaml`: `true` | нет |
| `VISION_API_KEY` | не задаётся на бюджете 0 ₽ (фото-режим честно 503) | да |
| `DATABASE_URL`, `REDIS_URL` | не задаются (in-memory режим) | — |

Без `MCP_HTTP_AUTH_TOKEN`/`MCP_HTTP_TENANT_ID` entrypoint **не стартует**
(fail-fast с понятной ошибкой в логе) — MCP не может оказаться запущенным
случайно и без аутентификации. Старый токен из истории git использовать
запрещено: выпустить свежий `openssl rand -hex 32` один раз на деплой.

## Деплой на Render Free (вручную, владельцем)

Полная инструкция и обоснование выбора — в
[`docs/architecture/FREE_BACKEND_HOSTING.md`](../../docs/architecture/FREE_BACKEND_HOSTING.md).
Коротко:

1. Render Dashboard → **New → Blueprint** → подключить этот репозиторий
   (подхватится `render.yaml`: web service, Docker, Frankfurt, план Free).
2. Ввести значения `sync: false` переменных (токен, tenant, `WEB_ORIGINS`)
   в dashboard. Карту не привязывать — без неё лимиты превращаются в паузу
   сервиса, а не в счета.
3. Дождаться билда. Если в логе сборки `vendor/ru-marketplace-mcp` пуст —
   сборка не подтянула submodule: проверить поддержку submodules у
   Render для этого репозитория (fallback — отдельное решение, не молча).
4. Smoke: `GET /api/status` → `mcp: ready`; текстовый поиск; jobs;
   отмена. Первый запрос после ~15 минут простоя может занять ~60 с
   (пробуждение) и первый синхронный поиск после сна может отвалиться по
   таймауту — повтор работает. Дальше — чеклист из
   `docs/architecture/MARKETPLACE_STATUS.md`: зафиксировать, какие
   источники живы с IP Render. **Не заявлять, что источники работают,
   пока smoke не выполнен.**

## Честные оговорки по 검증ке

- Образ в авторской песочнице Stage 4.2 **не собирался**: там нет Docker
  и нет доступа к реестрам образов. `Dockerfile.backend` собран из
  существующих паттернов `Dockerfile.api` и вендорного `Dockerfile`
  (те же пины digest'ов), entrypoint проверен на уровне процессов
  (старт/fail-fast/health/поиск/отмена/SIGTERM/смерть MCP) с настоящим
  собранным API и MCP-стабом. Первая реальная сборка — на машине
  владельца или в Render.
- Потребление памяти в песочнице измерено только для API (~91 MB RSS idle
  с трафиком стаба). RSS настоящего Python MCP на 3.12 измерить было
  негде ( upstream требует Python ≥3.12, в песочнице его нет) — влезание
  в 512 MB free-инстанса остаётся главным непроверенным риском деплоя.
- CDP-источники в этой конфигурации не работают по дизайну (нет Chrome);
  доступность оставшихся HTTP-источников с датацентрового IP Render
  upstream не гарантирует — см. `FREE_BACKEND_HOSTING.md` §5.
