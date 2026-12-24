# BUYWISE — Stage 9.1: финальная проверка исправлений и подготовка production smoke test

**Дата проверки:** 2026-12-22 UTC  
**Важно о snapshot:** GitHub CI в §3 относится к проверенному implementation SHA. Сам этот отчёт сохраняется последующим documentation-only commit в той же ветке; он не меняет app code и не переинтерпретирует тесты.  
**Репозиторий:** `NEK360/BUYWISE` · **PR:** [#3](https://github.com/NEK360/BUYWISE/pull/3) · **ветка:** `arena/463b9ee0-buywise`  
**Проверенный кодовый commit:** `3964e6d1203e248980f33a6562c82443157a006e` (`redact verification credential fields`).  
**Вердикт:** кодовая проверка и GitHub CI успешны; PR открыт, не смержен. Production-запросы не отправлялись. BUYWISE **не объявляется готовым к production**: число подтверждённых в этом прогоне live offers равно нулю. Найдена и закрыта локальным изменением недостаточная суммарная граница размера ответа `compare_verify_offer`; остаточный риск DNS rebinding в отдельном HTTP transport нельзя считать закрытым только API host allowlist-ом.

## 1. Итоговый статус этапа

Stage 9.1 проверил опубликованный commit, CI конкретного SHA, ключевые изменения, документацию и безопасный путь offer verification. Проведены локальные API/web/mobile tests, builds, mobile typecheck и `npm audit`; все команды прошли. Для ответа `/api/offers/verify` дополнены общие границы размера/глубины, удаление чувствительных ключей и тесты loopback/private/link-local/lookalike URLs. Ошибки нового маршрута логируются только с типом исключения, не с текстом upstream-ошибки.

**Live production smoke не запускался:** Arena не делала POST к Render или прямых запросов к магазинам. Последние безопасные GET к Render, выполненные ранее, не вернули HTTP status/payload (`Failed to fetch page`). Это ограничение среды, а не доказательство неисправности production. Подготовленный ниже smoke — только инструкция владельцу с легальным доступом и отдельным решением на запуск.

## 2. Git / PR

Проверялось фактическими `git`, `git ls-remote`, `gh pr view 3` и `gh run list`, а не прошлым отчётом.

| Проверка | Фактический результат |
|---|---|
| Текущая ветка | `arena/463b9ee0-buywise` |
| Commit исходного целевого SHA из задания | `6e3be5061f60ae5858114c28ad6a7779d3c980d8` опубликован; после независимой проверки добавлены два небольших security/documentation commits |
| Проверенный implementation HEAD | `3964e6d1203e248980f33a6562c82443157a006e` |
| HEAD origin branch | Совпадает с `3964e6d1203e248980f33a6562c82443157a006e` на момент сверки |
| PR #3 | `OPEN`, head `arena/463b9ee0-buywise`, base `main`; не смержен |
| Mergeability | `MERGEABLE` после завершения CI |
| Рабочее дерево при сверке кода | Чистое; репозиторий не содержал незакоммиченных или неотслеживаемых артефактов |
| Upstream submodule | Не менялся; чистый `ad73bdf87c3ba368a47b9b3ae78bde807cfb955e` (`v3.1.1`) |
| Конфигурация/артефакты | Из файлов окружения отслеживаются только `.env.example` и `apps/mobile/.env.example`; секретные значения не выводились. Build output исключён ignore-правилами |

Коммиты Stage 9.1 в этой же ветке: `f5f351b` (ограничение суммарного verification response), `3964e6d` (расширенная очистка credential keys). Не создавались другие ветки. Не выполнялись reset/force-push, merge или deployment.

## 3. GitHub CI для проверенного HEAD

GitHub сообщил завершённые успешные checks именно для `3964e6d1203e248980f33a6562c82443157a006e`. Отдельно завершились push и pull_request события; ниже перечислены актуальные результаты PR и соответствующий push run.

| Workflow / job | Результат | Run |
|---|---|---|
| `CI` → `verify` (push) | **SUCCESS**, завершён | [51162412234](https://github.com/NEK360/BUYWISE/actions/runs/51162412234) |
| `CI` → `verify` (PR #3) | **SUCCESS**, завершён | [51162430050](https://github.com/NEK360/BUYWISE/actions/runs/51162430050) |
| `Gitleaks` → `gitleaks` (push) | **SUCCESS**, завершён | [51162412243](https://github.com/NEK360/BUYWISE/actions/runs/51162412243) |
| `Gitleaks` → `gitleaks` (PR #3) | **SUCCESS**, завершён | [51162430054](https://github.com/NEK360/BUYWISE/actions/runs/51162430054) |

Успешный `verify` запускал `npm ci`, `npm test`, mobile typecheck, `npm run build`, два web build с альтернативными API origins, `npm audit --audit-level=moderate` и сборку Hostiman static package. Все перечисленные шаги в job завершились успешно. Gitleaks не сообщил новых срабатываний на коммитах Stage 9.1.

**Важная граница secret scan:** `.github/workflows/gitleaks.yml` прямо документирует allowlist одного исторического коммита `d3615e41d67c3ce746e4f938188fd63520ffe112`, где ранее был опубликован скомпрометированный MCP credential. Поэтому `Gitleaks SUCCESS` на текущем PR diff **не означает, что Git-история никогда не содержала секретов**. Известное значение необходимо считать скомпрометированным. Полный history scan workflow предусмотрен отдельно по расписанию/manual; этот прогон не отменяет обязательную ротацию.

GitHub также показал не блокирующее предупреждение о deprecation Node.js 20 для `actions/upload-artifact@v4`, принудительно выполнявшегося на runner с Node.js 24. Ошибок workflow из-за него не было.

## 4. Независимая проверка ключевых исправлений

| Пункт | Реальный путь в коде | Проверка и вывод |
|---|---|---|
| Денежные поля и валюта | MCP `MarketOffer` → `apps/api/src/offers.ts` → API response types → `apps/web/src/types.ts`/web UI и `apps/mobile/src/api/mappers.ts`, `api/types.ts`, mobile offer type/UI | API и mobile regression покрывают RUB/CNY/unknown currency, native amount, conditional price, customs duty `0`, unit price, identity/evidence. Неизвестная валюта не считается RUB; условная цена не подменяет everyday price. Web/mobile представляют поля additive, без ложной FX-конверсии |
| `SourceOutcome` | `apps/api/src/search/pipeline.ts`/`types.ts` → web DTO и mobile mapper/status UI | Сохраняются status, source, offer count, error/detail/warnings, region, retry timing, human-action/challenge metadata. Тесты проверяют partial responses и `complete` |
| Exact identity | `apps/api/src/search/match.ts`, web/mobile grouping/UI | `comparable` — upstream price-ranking label, не доказательство идентичности. Regression тесты требуют typed product/variant/article code для exact; title similarity не promoted до exact |
| Malformed MCP response | `SearchPipeline.requireCompareResponse` | Нет валидного compare envelope → `502 invalid_mcp_response`, а не успешная выдача без offers. Есть regression test с malformed plain text |
| MCP reconnect | `apps/api/src/mcp.ts` | При transport/tool-list failure закрываются failed client и transport; reconnect не сносит конкурентное новое соединение. Mock regression test подтверждает close и новый client. Это unit-level proof, не сетевой production reconnect |
| Выбор всех 14 mobile sources | `apps/mobile/src/features/marketplaces/marketplaces.ts` | Явный полный выбор передаёт конкретные canonical IDs вместо `undefined`; regression test. Пустой выбор по-прежнему намеренно оставляет upstream default |
| `/api/marketplaces` | `apps/api/src/index.ts`, `search/sourceTools.ts` | Rate limit 30/min; использует upstream `compare_sources`; проверяет структуру `installed`/`searchable`, maps категорий/presets и помечает `liveHealthChecked:false`. Это capability inventory, не здоровье/доступность магазина. Есть unit test на форму и некорректный payload |
| `compare_verify_offer` | `/api/offers/verify` в `apps/api/src/index.ts`; валидатор/normalizer — `search/sourceTools.ts` | Rate limit 6/min; preflight запрашивает upstream inventory; source должен быть canonical и installed. Только ожидаемый источник и HTTPS host allowlist передаются upstream. MCP timeout задан 90 s; malformed response → 502, недоступность → 502, congestion → 503. Проверка не выполнялась к реальному upstream |

Сравниваемые response fields не приравнивают `sourcesOk`, transport success или `complete` к «есть валидный offer». Для подтверждения магазина в live smoke ниже требуются offer и source outcome отдельно.

## 5. Безопасность `/api/offers/verify`

### Что проверено и закрыто в API

- `source` обязан совпасть с элементом `installed` из upstream `compare_sources`. URL пропускается через существующий `resolveMarketplaceUrl`: HTTPS, без username/password, неразрешённый порт не допускается, hostname только из source allowlist, а определённый по host source обязан точно совпасть с указанным `source`. ID-only форма ограничена ASCII identifier и длиной.
- Тестами отвергаются `localhost`, IPv4 loopback/private/link-local, IPv6 loopback/link-local/ULA, lookalike hostnames, URL другого marketplace, HTTP и credential-bearing URL. Никакой произвольный URL не принимается; локальный API перед вызовом MCP сам сеть не запрашивает.
- Verification response ограничен по глубине, числу узлов и суммарным строковым данным (32 Ki UTF-16 code units / 2 000 nodes; тест проверяет JSON менее 128 KiB для перегруженного fixture). При усечении добавляется `responseTruncated:true`. Удаляются case/separator-normalized ключи session/cookie/auth/token/secret/password, `handoff_id`, `untrusted_text` и аналоги. Свободные identity поля фильтруются до заранее разрешённых scalar/variant keys и длин.
- Ошибка в этих новых routes логируется только типом exception; сырое upstream error message не добавляется в лог. API возвращает ограниченное generic сообщение. API не выдаёт cookies, handoff id или `untrusted_text`.
- Unit tests покрывают неподдерживаемый JSON response, загрязнённый текст/credential keys, размер/truncation, URL mismatch/private hosts и валидатор identity. Rate/time limits закреплены в коде.

### Остаточные границы — не объявляются закрытыми

- `/api/offers/verify` не делает DNS resolve/IP pinning. Он отвергает **IP literals** и hostnames вне фиксированной allowlist, но это само по себе не доказывает защиту от DNS rebinding разрешённого marketplace hostname. API не перехватывает DNS внутри upstream и не может гарантировать, что вся chain из каждого connector жёстко закрепляет публичный IP. Не выдаю это за завершённый network-level SSRF audit.
- API не следует redirect сам: это MCP tool call. В pinned upstream общий `mcp_core.transport.http_tier.build_client` по умолчанию создаёт `httpx.AsyncClient(follow_redirects=False)`; для CDP есть host/navigation guard и upstream redirect tests. Однако полный Python 3.12 test suite и end-to-end проверка всех карточных connector paths из этого окружения не запускались. Следовательно, корректность redirect policy следует считать подтверждённой статическим чтением общего transport и upstream test presence, а не runtime proof для каждого источника.
- Timeout/malformed/source-down поведение подтверждено контрактом/локальным валидатором и MCP timeout configuration, но не вызывалось через production route. Отдельного injected Fastify-route test для всех сетевых ошибок здесь нет.
- `compare_verify_offer` возвращает данные source card, но UI-кнопка повторной проверки пока не подключена. Endpoint не запускается автоматически при каждой выдаче.

**Итог security:** ID/source/URL gates и выдача данных укреплены, нет подтверждённого обхода через внутренний URL literal. Но независимая защита DNS rebinding/IP egress и полный upstream per-source redirect proof не установлены. До полноценной production-проверки угрозы следует ограничивать сетевым egress policy и upstream allowlists; не считать API allowlist единственной SSRF-защитой.

## 6. Локальные тесты и сборки

Точные команды, выполненные на текущем code tree до формирования этого отчёта:

| Команда | Результат | Граница доказательства |
|---|---|---|
| `npm test` | **PASS:** API 47/47, web 17/17, mobile 84/84 (16 suites) | Unit/component tests и fixtures, не live-магазины |
| `npm run build` | **PASS:** API TypeScript + web Vite/static output | Не Docker/Render deployment |
| `npm run typecheck:mobile` | **PASS** | TypeScript only |
| `npm audit --audit-level=moderate` | **PASS:** `found 0 vulnerabilities` | npm dependency audit, не проверка Python/upstream |
| `git diff --check` | **PASS** | whitespace/conflict markers only |
| GitHub Gitleaks current PR/push runs | **PASS** для изменений Stage 9.1 | Не отменяет явно allowlisted historic secret commit, см. §3 |
| Upstream Python tests/Ruff/mypy | **НЕ запускались** | Доступен Python 3.11.2, upstream требует Python ≥3.12; `docker` отсутствует. Нет утверждения о PASS |
| Chrome/CDP tests | **НЕ запускались** | Chrome/Chromium в среде не установлен; Render Free не затрагивался |
| Live production API / магазины | **НЕ запускались** | Arena egress unavailable; production POST запрещён в рамках этого этапа |

В мобильных тестах два не блокирующих React предупреждения о пересекающихся `act()` calls в `src/components/__tests__/ui.test.tsx`; тестовые suite и процесс завершились кодом 0.

## 7. Актуальность и расположение документов

- `docs/reports/STAGE_9_REAL_MARKETPLACE_SEARCH.md`: исходные факты Stage 9 сохранены как история. Верхний note теперь отправляет к Stage 9.1 и предупреждает, что прежний много-групповой batch script ниже не является текущей рекомендацией.
- `docs/reports/BUYWISE_RU_MARKETPLACE_REPAIR.md`: исторический snapshot, размечен и ссылается на Stage 9.1; таблица API test count обновлена до 47/47.
- `docs/reports/UPSTREAM_SOURCE_MATRIX.md`: **фактический путь** матрицы. В `docs/architecture/UPSTREAM_SOURCE_MATRIX.md` файла нет. Матрица описывает 51 upstream registry entry, 49 text-search capabilities, 50 card capabilities; не сообщает live health.
- `docs/reports/MARKETPLACE_INTEGRATION_AUDIT.md`: сохранён как исторический аудит до Stage 9.1, добавлена ссылка на свежую проверку.
- `docs/architecture/MARKETPLACE_STATUS.md`: оставлен журнал Stage 5.1 с историческими observations; в начале добавлена ссылка на актуальный Stage 9.1, факты не переписаны задним числом.

Число тестов 47/17/84 — локальное и относится к Stage 9.1 code tree. CI дал отдельный GitHub proof для SHA, указанный в §2–3. Upstream fixtures, source registry, исторический HTTP 200 и CI не превращены в утверждение «магазин работает».

## 8. Безопасный owner production smoke test

### Ограниченный сценарий

Сценарий ниже выполняет **ровно один** `POST /api/search` на одну небольшую группу из трёх источников, выбранную явно через `BUYWISE_SMOKE_GROUP`. Он не делает full fan-out и не выполняет retry. Группы соответствуют `anonymous_http` в текущей pinned matrix:

- `electronics`: `mvideo`, `eldorado`, `nix`;
- `grocery`: `vkusvill`, `globus`, `magnit`;
- `pharmacy`: `uteka`, `zdravcity`, `eapteka`;
- `diy`: `domlenta`, `baucenter`, `maxidom`.

Перед запуском владелец должен сверить, какой код реально развёрнут: этот audit не деплоил `3964e6d`. Не передавать cookies/авторизацию в CLI. Если API выдаёт `429`, `blocked`, `challenge_required` или `retryAfterS`, скрипт **не повторяет** запрос. Остановиться и соблюдать `retryAfterS`/инструкции магазина; CAPTCHA проходит человек. Запуск следующей группы — отдельное решение владельца после изучения предыдущего результата, а не автоматическая серия.

```bash
BUYWISE_API_URL='https://buywise-api-w3cw.onrender.com' \
BUYWISE_SMOKE_GROUP='electronics' python3 - <<'PY'
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit, urlunsplit

BASE = os.environ['BUYWISE_API_URL'].rstrip('/')
GROUPS = {
    'electronics': ('смартфон Xiaomi Redmi Note 14', ['mvideo', 'eldorado', 'nix']),
    'grocery': ('молоко 3.2%', ['vkusvill', 'globus', 'magnit']),
    'pharmacy': ('ибупрофен 200 мг таблетки', ['uteka', 'zdravcity', 'eapteka']),
    'diy': ('дрель аккумуляторная', ['domlenta', 'baucenter', 'maxidom']),
}
HOST_ROOTS = {
    'mvideo': 'mvideo.ru', 'eldorado': 'eldorado.ru', 'nix': 'nix.ru',
    'vkusvill': 'vkusvill.ru', 'globus': 'globus.ru', 'magnit': 'magnit.ru',
    'uteka': 'uteka.ru', 'zdravcity': 'zdravcity.ru', 'eapteka': 'eapteka.ru',
    'domlenta': 'domlenta.ru', 'baucenter': 'baucenter.ru', 'maxidom': 'maxidom.ru',
}
name = os.environ.get('BUYWISE_SMOKE_GROUP', '')
if name not in GROUPS:
    raise SystemExit('BUYWISE_SMOKE_GROUP must be one of: ' + ', '.join(GROUPS))
query, sources = GROUPS[name]
data = json.dumps({'query': query, 'sources': sources}, ensure_ascii=False).encode('utf-8')
request = urllib.request.Request(
    BASE + '/api/search', data=data, method='POST',
    headers={'Content-Type': 'application/json; charset=utf-8', 'Accept': 'application/json'},
)
try:
    with urllib.request.urlopen(request, timeout=150) as response:
        raw = response.read(1_000_001)
        if len(raw) > 1_000_000:
            raise SystemExit('Response exceeded local 1 MB read cap; no body saved.')
        status = response.status
except urllib.error.HTTPError as exc:
    # Do not print the body (it may contain upstream diagnostics or URLs).
    print(json.dumps({'httpStatus': exc.code, 'group': name, 'requestSent': True}))
    raise SystemExit(0)
except (urllib.error.URLError, TimeoutError, OSError) as exc:
    # No exception message or URL is printed.
    print(json.dumps({'transportErrorType': type(exc).__name__, 'group': name, 'requestSent': True}))
    raise SystemExit(0)

try:
    body = json.loads(raw.decode('utf-8-sig'))
except (UnicodeDecodeError, json.JSONDecodeError):
    print(json.dumps({'httpStatus': status, 'responseJson': False, 'group': name}))
    raise SystemExit(0)

outcomes = body.get('sourceOutcomes') if isinstance(body.get('sourceOutcomes'), list) else []
outcome_by_source = {o.get('source'): o for o in outcomes if isinstance(o, dict) and isinstance(o.get('source'), str)}
offers = body.get('offers') if isinstance(body.get('offers'), list) else []
candidates = []
for offer in offers:
    if not isinstance(offer, dict):
        continue
    source = offer.get('source')
    outcome = outcome_by_source.get(source, {})
    currency = offer.get('currency')
    price_rub = offer.get('priceRub')
    price_native = offer.get('priceNative')
    regular_rub = isinstance(price_rub, (int, float)) and not isinstance(price_rub, bool) and price_rub > 0 and isinstance(currency, str) and currency.lower() == 'rub'
    native_valid = isinstance(price_native, (int, float)) and not isinstance(price_native, bool) and price_native > 0 and isinstance(currency, str) and re.fullmatch(r'[A-Za-z]{3}', currency) is not None
    url = offer.get('url')
    valid_url = False
    safe_url = None
    if isinstance(url, str):
        parsed = urlsplit(url)
        host = (parsed.hostname or '').lower().rstrip('.')
        root = HOST_ROOTS.get(source) if isinstance(source, str) else None
        allowed_host = bool(root and (host == root or host.endswith('.' + root)))
        try:
            safe_port = parsed.port in (None, 443)
        except ValueError:
            safe_port = False
        valid_url = parsed.scheme == 'https' and allowed_host and safe_port and not parsed.username and not parsed.password
        if valid_url:
            # Remove query/fragment values from saved evidence (tracking/signed parameters).
            safe_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, '', ''))
    observed_at = offer.get('observedAt')
    valid_time = False
    if isinstance(observed_at, str):
        try:
            observed = dt.datetime.fromisoformat(observed_at.replace('Z', '+00:00'))
            valid_time = observed.tzinfo is not None
        except ValueError:
            pass
    fields_ok = (
        source in sources and outcome.get('status') == 'ok' and (regular_rub or native_valid)
        and valid_url and valid_time
    )
    if fields_ok:
        candidates.append({
            'source': source, 'url': safe_url,
            'priceRub': price_rub if regular_rub else None,
            'priceNative': price_native if native_valid else None,
            'currency': currency, 'observedAt': observed_at,
            'candidateFieldsValid': True,
        })

print(json.dumps({
    'httpStatus': status,
    'group': name,
    'requestedSources': sources,
    'apiCheckedAt': body.get('checkedAt'),
    'complete': body.get('complete'),
    'candidateOffers': candidates,
    'sourceOutcomes': [{k: o.get(k) for k in ('source', 'status', 'offersReturned', 'errorCode', 'retryAfterS', 'retryableNow', 'requiresUserAction')}
                       for o in outcomes if isinstance(o, dict)],
    'note': 'candidateFieldsValid is structural only; owner must inspect the HTTPS product page and compare product/price. No retry is performed.',
}, ensure_ascii=False))
PY
```

Скрипт строит JSON через UTF-8 `encode`, делает максимум один POST, ограничивает чтение ответа 1 MB и печатает только allowlisted evidence fields. Он не пишет файл, не выводит error body, title/seller PII, cookies, access headers, HTML, query string и fragment URLs. `apiCheckedAt` — время ответа API, **не** замена `offer.observedAt`.

### Как классифицировать результат

1. В `sourceOutcomes` `status='ok'` и `offersReturned>0` подтверждают только корректный source response с результатом, но не сами по себе достоверность цены.
2. Кандидат считается структурно пригодным, только если source совпал с выбранной canonical площадкой; ссылка HTTPS; есть положительная числовая цена с валютой (для RUB — `priceRub`, для native — `priceNative`); есть фактический `observedAt` с timezone; outcome того же источника `ok`.
3. Владелец вручную открывает безопасную product URL и сравнивает товар/цену/условие/валюту и доступность. Не подтверждать offer по одному HTTP 200, числу offers, `sourcesOk`, registry membership или локальным fixture.
4. Сохранить только дату UTC, label среды (`Render production` или `owner-local`), canonical source, `status`, `errorCode`, `retryAfterS`, наличие/число offers и минимальный scrubbed candidate (`source`, URL без query/fragment, price fields, currency, `observedAt`). Не сохранять cookie/session/token, персональные данные продавца/покупателя, полный HTML, auth headers или MCP payload.
5. Если `retryAfterS` присутствует, не повторять запрос до его истечения и решения владельца; при CAPTCHA/login прекратить автоматизацию и передать действие человеку. Ограничение этого smoke — только группы из трёх anonymous HTTP источников. CDP/login источники не тестируются.

## 9. Live offers и source counters

Счётчики этого Stage 9.1 прогона остаются разделёнными и равны:

| Счётчик | Значение | Значение счётчика |
|---|---:|---|
| `N_registry` | 51 | В upstream `SourceSpec`; capability inventory |
| `N_text_search` | 49 | Кодовая возможность, не сетевой health |
| `N_selected` | 0 | Нет live-запроса из Arena |
| `N_queried` | 0 | Ни один marketplace не опрошен в этом прогоне |
| `N_answered` | 0 | Нет нового сетевого ответа от магазина |
| `N_with_offers` | 0 | Нет нового ответа, содержащего offers |
| `N_valid_offers` | 0 | Нет нового offer, прошедшего критерий Stage 9.1 |
| `N_unverified` | 51 | Все источники не проверены в этом Arena run |

Сохранённое историческое owner observation `M.Video: HTTP success, 0 offers` остаётся историческим; это не число для Stage 9.1 и не подтверждение работающего магазина. Ни один upstream fixture, local mocked MCP response, registry entry или GitHub CI результат не повышает эти live counters.

## 10. Секреты и обязательное действие владельца

Файлы репозитория Stage 9.1 не содержат новых credentials по Gitleaks. Текущие PR/push Gitleaks проверки успешны. Но проектный workflow сам документирует исторический скомпрометированный credential-коммит, исключённый allowlist-ом. Кроме того, прежний MCP HTTP auth token уже был раскрыт вне текущих файлов. **До любого следующего production smoke владелец должен заменить старый MCP HTTP auth token в Render Environment и перезапустить сервис.** Новое значение не сообщать в чат и не заносить в отчёт. Я не открывал и не менял Render Environment и не могу подтвердить ротацию.

## 11. Блокеры и следующий этап

1. Владелец подтверждает ротацию старого MCP credential в Render и restart сервиса.
2. Владелец устанавливает, какой код реально deployed. Commit `3964e6d` в PR не был развернут этим этапом; нельзя предполагать, что production уже содержит `/api/marketplaces`, `/api/offers/verify` или текущие safeguards.
3. Только после пунктов 1–2 и согласия владельца запустить **одну** выбранную группу smoke test выше. При ограничении/429/challenge — остановить запуск, не расширять группы.
4. Отдельно решить residual DNS rebinding/effective egress policy: подтвердить через owner-controlled network policy, что upstream egress destinations не могут маршрутизировать к loopback/private/link-local/internal services. Не полагаться только на app hostname allowlist. Не запускать такой тест на production путём агрессивных проб.
5. Для upstream runtime suite нужен Python ≥3.12 и изолированный environment; для CDP нужен разрешённый локальный Chrome с участием пользователя. В этом этапе их нет.
6. После получения scrubbed owner results обновить по каждому source отдельные `selected/queried/answered/with offers/valid offers/unverified` и timestamp. Исторические наблюдения не переписывать.

### Короткий честный вывод

- **Доказано:** branch/PR/remote HEAD; CI и Gitleaks для проверенного SHA; локальные тесты и builds; исходный контракт normalizer и API source verification guards; полевой тип `comparable` не делает exact; malformed compare responses не маскируются под empty success.
- **Не доказано:** доступность магазина/Render сейчас; хотя бы один новый реальный offer; DNS rebinding на уровне upstream transport; end-to-end timeout/redirect поведение каждого Python connector; ротация Render credential; deployment текущего SHA.
- **Требуется от владельца:** заменить старый секрет в Render, restart, подтвердить deployed SHA и легальный egress; затем принять решение о запуске одной ограниченной UTF-8 группы и проверить candidate links вручную.
- **Можно ли перейти к smoke:** подготовка завершена, ограниченный owner-run smoke технически описан; его запуск допустим только после ротации секрета и проверки deployed code/consent. Автоматического запуска в Arena не было. До подтверждённых реальных предложений BUYWISE не считается production-ready.
