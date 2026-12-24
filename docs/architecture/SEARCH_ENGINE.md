# Поисковый движок BUYWISE (Stage 3)

Статус: реализован в `apps/api/src/search/` (Stage 1–2: только текстовый поиск;
Stage 3: все четыре режима, унифицированный контракт, async-задачи).
Живые маркетплейсы в песочнице разработки не проверялись — см.
[MARKETPLACE_STATUS.md](./MARKETPLACE_STATUS.md) (инструкция серверной проверки).

## Режимы и эндпоинты

| Режим | Эндпоинт | Синхронность | Что делает |
|---|---|---|---|
| `text` | `POST /api/search` | синхронно (контракт Stage 1–2 без изменений + поле `mode`) | Intent-парсинг бюджета/брендов → `compare_prices` |
| `sku` | `POST /api/search/code` | синхронно | Нормализация артикула → `compare_prices(query=code)` + классификация по идентификаторам |
| `link` | `POST /api/search/link` | синхронно | Allowlist хоста → upstream `compare_from_url` (карточка + сравнение) |
| `photo` | `POST /api/search/jobs` (`mode:"photo"`) или `POST /api/search/photo` | async-задача (рекомендуется) или синхронно | Vision-описание → `compare_prices(query=...)` |
| любой | `GET /api/search/jobs/:id`, `DELETE /api/search/jobs/:id` | polling / отмена | Состояние и результат задачи |

`POST /api/basket/compare` (Stage 1) не изменён.

## Унифицированный ответ

Все режимы возвращают один конверт (`SearchResponse` в `apps/api/src/search/types.ts`):

```json
{
  "mode": "photo",
  "query": "iPhone 15 128GB",
  "offers": [ { "...NormalizedOffer": "...", "matchKind": "exact", "matchConfidence": "high", "matchReason": "..." } ],
  "cheapestComparable": null,
  "sourceOutcomes": [ "..." ],
  "complete": false,
  "totalOffers": 0,
  "warnings": [],
  "checkedAt": "2026-12-22T...+00:00"
}
```

Аддитивные поля по режимам:

- `text`: `intent: { maxPriceRub, preferredBrands }` (существовал с Stage 1).
- `photo`: `recognizedProduct: { title, brand, model, category, visibleText, confidence }` — гипотеза vision-модели как есть, без повышения уверенности.
- `link`: `sourceCard: { source, title, priceRub, url, inStock }`, `savingsRub`, `savingsPct` (экономия считается upstream, не на клиенте).

Поля предложения (`NormalizedOffer` в `apps/api/src/offers.ts`) — аддитивно
расширены в Stage 3 теми данными, что upstream реально отдаёт: `imageUrl`
(только https), `rating`, `ratingCount`, `brand`, `productId`, `variantId`,
`article` (= productId), `currency`, `priceKind`. Отсутствующее значение —
`null`, а не выдуманное. Доставка (`delivery`) upstream не отдаёт — поле
остаётся отсутствующим и UI его не показывает.

## Нормализация запросов

- **Текст**: как в Stage 1 — схлопывание пробелов, извлечение бюджета и
  брендов (`intent.ts`), передача `searchQuery` в `compare_prices`.
  Stage 3 обрезает запрос до 200 символов (лимит upstream `compare_prices`;
  раньше запросы длиннее 200 уходили в 502).
- **Артикул/код**: убираются все пробелы (включая NBSP), длина 3–64,
  допустимые символы — латиница/цифры/`-`/`_`. Контрольные цифры GTIN/EAN/ISBN
  не проверяем сами: единственный авторитет — upstream `code_lookup`.
- **Ссылка**: парсинг URL, только https без credentials и нестандартного
  порта, длина ≤ 2048. Хост сверяется с локальным allowlist
  (`src/search/link.ts`), повторная строгая проверка — в upstream
  (`resolve_product_url` по реестру `page_hosts`). API сам URL **не скачивает**.
  Неподдерживаемый магазин → `422 unsupported_marketplace_url` с перечнем.
- **Фото**: см. [IMAGE_SEARCH.md](./IMAGE_SEARCH.md).

## Классификация совпадений (`src/search/match.ts`)

Никаких выдуманных скоров похожести. `exact`/`high` ставится только при
доказуемом совпадении:

| Условие | `matchKind` | `matchConfidence` | `matchReason` |
|---|---|---|---|
| Upstream пометил предложение `comparable` (семантика `cheapest_comparable`) | `exact` | `high` | «Сервис сравнения подтвердил, что это тот же товар» |
| В режиме `sku`: нормализованный код совпал с `productId`/`variantId`/`article`/заголовком (для длинных цифровых кодов — по цифрам) | `exact` | `high` | «Артикул совпал с идентификатором в карточке предложения» |
| В режиме `sku`: доказательств нет | `unknown` | `low` | «Артикул в карточке не указан — совпадение не подтверждено» |
| Остальное | `unknown` | `unknown` | `null` |

`similar`/`alternative` зарезервированы: появятся, когда upstream даст для
них доказуемую семантику. Мобильная группировка («Тот же товар» / «Другие
предложения») использует эту классификацию; без неё поведение как раньше.

## Сортировка и фильтры

Сервер всегда запрашивает upstream-сортировку по цене (`sort_by: "price"` —
единственный разумный базис: everyday RUB цена). Дальше клиент:

- фильтры: макс. цена, магазины (selected sources), только в наличии;
- сортировки: релевантность (порядок сервера), цена ↑/↓ — всегда;
  рейтинг/отзывы — только если сервер их реально отдал (`visibleSortOptions`).

Рейтинг сортировки без данных не предлагается; «популярность» не выдумывается.

## Async-задачи (`src/search/jobs.ts`)

Сравнение по всем маркетплейсам занимает до ~2 минут, фото добавляет
vision-вызов. Поэтому мобильный клиент для фото создаёт задачу и поллит:

```
POST /api/search/jobs  { mode:"photo", imageBase64, imageMimeType, sources?, inStockOnly? }
→ 202 { jobId, mode, status:"queued", createdAt, pollPath }

GET /api/search/jobs/:id
→ { id, mode, status: queued|running|succeeded|failed|cancelled,
    stage: queued|identifying|comparing|done,
    createdAt, updatedAt, finishedAt, result: SearchResponse|null,
    error: { code, message }|null }

DELETE /api/search/jobs/:id → отмена (202), upstream-работа не продолжается
```

Semantics:

- **Progress**: стадия `identifying` (vision) → `comparing` → `done`. Это
  честные фазы, а не выдуманный процент.
- **Partial results**: upstream `compare_prices` атомарен — по источникам
  результат приходит только целиком. Частичность выражается как раньше:
  `complete: false` + `sourceOutcomes` по каждому магазину. Мы не
  фабрикуем «полу-результаты», которых upstream не вернул.
- **Cancel**: abort останавливает цепочку на стороне API (vision получает
  signal; MCP-вызовы не прерываются по ходу, но результат отменённой задачи
  выбрасывается).
- **Storage**: задачи живут в памяти процесса, TTL 10 минут, максимум 200;
  после рестарта задача теряется (клиент получает 404 `job_not_found` и
  может повторить). Переезд на Redis — деплойментное изменение, DTO не
  меняется.
- Создание задачи при недоступной capability падает сразу (503), а не
  «умирает» в фоне: нет vision-ключа для фото → `vision_not_configured`;
  нет MCP → `mcp_not_configured`.

Мобильный поллинг: интервал 2.5 c, дедлайн 180 c, при отмене пользователем
клиент сам шлёт DELETE.

## Коды ошибок

| HTTP | `code` | Когда |
|---|---|---|
| 400 | `invalid_query` / прежние сообщения `/api/search` | Текст не 2–300 символов |
| 400 | `invalid_sources`, `invalid_filter`, `invalid_store_hint` | Кривые `sources`/`inStockOnly`/`storeHint` |
| 400 | `invalid_code` | Артикул не проходит нормализацию |
| 400 | `invalid_url` | Нет строки URL |
| 400 | `invalid_image`, `image_too_large` | Фото не читается / > 1.5 MB decoded |
| 422 | `unsupported_marketplace_url` | Хост не в allowlist магазинов |
| 404 | `job_not_found` | Задача не существует или истекла |
| 502 | `marketplace_unavailable` | MCP настроен, но upstream не ответил |
| 502 | `vision_unavailable` | Провайдер фото не ответил/вернул не-JSON |
| 503 | `mcp_not_configured` | На сервере не задан MCP |
| 503 | `vision_not_configured` | На сервере не задан `VISION_API_KEY` |
| 429 | (rate limit) | Превышен лимит маршрута |

## Лимиты запросов

| Маршрут | Лимит |
|---|---|
| `POST /api/search` | 12/мин (как было) |
| `POST /api/search/code` | 12/мин |
| `POST /api/search/link` | 10/мин |
| `POST /api/search/photo` | 6/мин |
| `POST /api/search/jobs` | 10/мин |
| `GET /api/search/jobs/:id` | 120/мин |
| `DELETE /api/search/jobs/:id` | 60/мин |
| `GET /api/ads/eligibility` | 60/мин |

Тело фото-запроса: route-level `bodyLimit` 2.5 MB (глобальный лимит API
остаётся 32 KB); декодированное изображение жёстко ограничено 1.5 MB.

Каждый поиск = 1 вызов `compare_prices` (веерно по магазинам уже внутри
upstream). Фото добавляет 1 vision-вызов. Никаких повторных/фоновых
перезапросов движок не делает.

## Реклама и Premium: контракт (без интеграций)

`GET /api/ads/eligibility` (`src/search/ads.ts`) — только решение
«можно ли показать паузу», без рекламной сети и платежей:

```json
{
  "surface": "photo_search",
  "adsEnabled": false,
  "premium": false,
  "paymentsEnabled": false,
  "reason": "ads_not_enabled",
  "pausePolicy": { "maxPauseMs": 0, "blocksCompletedSearch": false, "onlyWhileSearching": true }
}
```

`adsEnabled=true` только при `ADS_ENABLED=true` **и**
`AD_NETWORK_CONFIGURED=true` **и** отсутствии заголовка
`x-buywise-premium: true`. Заголовок — плейсхолдер до появления аккаунтов,
не граница безопасности. Контракт паузы запрещает задерживать завершённый
поиск: мобильный UI показывает слот только пока фото-поиск ещё идёт.

## Дальнейшие шаги (не реализовано)

- Переезд job-store на Redis при мультиинстансном деплое.
- Стриминг частичных результатов, если upstream даст per-source события.
- Маппинг города профиля на регион WB (`dest`) — сейчас регион целиком на
  стороне upstream (по умолчанию Москва).
- Собственная классификация `similar` по доказательствам upstream
  (`identity`/`evidence` уже есть в upstream-ответах; движок их пока не
  использует как основание для вердикта).
