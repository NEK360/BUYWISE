# BUYWISE Stage 6 — визуальная реализация по референсам

Дата: 2026-12-22. Ветка сессии: `arena/463b9ee0-buywise` (PR #3 открыт).
Референсы для mobile приняты как композиционная цель; production-данные и
текущий API-контракт остаются источником истины для содержимого.

## Аудит перед правками

Проверены дерево и навигация `apps/mobile`, семь feature-экранов, компоненты,
theme tokens, animation presets, стеклянный контейнер, local-first Zustand/
AsyncStorage, marketplace picker, search API types/mappers и документация
`DESIGN_SYSTEM.md`, `TOKEN_PROPOSAL.md`, `SCREEN_SPEC.md`,
`MOBILE_ARCHITECTURE.md`, `BUYWISE_MASTER.md`.

Переиспользованы: `GlassContainer`, `GlassTabBar`, `SearchBar`,
`SearchMethodButton`, `FilterChip`, `ProductCard`/`ProductTile`,
`ProductGallery`, `PriceLabel`, `Rating`, `FavoriteButton`, `AddToCartButton`,
`ScreenHeader`, `EmptyState`/`ErrorState`, `ThemeProvider`, `useShopStore` и
`useSearchStore`. Новые UI-подсистемы с параллельными токенами не создавались.
API и backend не менялись. Никаких библиотек/платных сервисов не добавлено.

### Важное уточнение направления

Утверждённая палитра остаётся Graphite Indigo (A): тёмный `#101114` / акцент
`#8F93F8`, светлый `#F5F5F7` / акцент `#4338CA`, Onest, Lucide. Пользователь
в этом задании также прямо запретил Lagoon. Визуальные фиксы следуют этой
системе; поставленный ранее спор о B не влияет на этот этап. Для светлого
secondary text выбран `#6B6C75` вместо предложенного `#70717B`: это небольшая
контрастная коррекция для прохождения теста WCAG AA на фонах `#F5F5F7` и
`#FFFFFF`; геометрия и акцент не менялись.

## Выполненная реализация по семи экранам

| Референс | Реализация в приложении | Интерактивность / фактические данные | Остаток |
|---|---|---|---|
| 1. Главная | Wordmark BUYWISE; чип города; профиль; более крупная стеклянная строка; 4 горизонтальных glass-mode чипа; популярные поисковые запросы; недавние; горизонтальная живая лента карточек; горизонтальные плитки категорий; floating nav | Поисковые режимы ведут в существующие четыре реальных flow; популярные/категории запускают текстовый поиск; подборка показывает только ответы API, при ошибке — текстовые идеи запросов (цены/фото не фиктивны) | Подборки — текущие реальные запросы, а не персонализированный каталог; картинки зависят от upstream |
| 2. Результаты | Заголовок запроса, подсчёт уникальных магазинов, честный статус completeness, лучшие подтверждённые цены/разброс, секции по API `matchKind`/`comparable`; горизонтальные карточки офферов с фото/ценой/магазином/избранным/корзиной | Существующие сортировки и действия сохранены. «Похожие»/«Альтернативы» появляются только когда backend прислал эти классы; неизвестные остаются «Другие предложения» | Три категории из референса не генерируются на клиенте: текущий API чаще возвращает только exact/unknown |
| 3. Фильтры | Настоящий modal bottom sheet с затемнением, GlassContainer/BlurView (native Liquid Glass на поддерживаемом iOS), верхним grabber, прокруткой, Safe Area, клавиатурным поведением, закреплёнными действиями | Draft/apply/reset: нижняя и верхняя границы цены, источники, рейтинг, наличие, сортировка и match-category реально меняют набор только по присутствующим данным; результат-count пересчитывается при выборе | Нативную анимацию/blur и компоновку в симуляторе не проверяли; price-range — поля диапазона, не непрерывный slider |
| 4. Товар | Большая адаптивная галерея, кнопки назад/share/favorite, сведения источника, seller/артикул/stock/дата; закреплённая стеклянная нижняя цена + корзина + переход в магазин | Галерея листается, когда источник передал несколько изображений; Share вызывает системный share sheet; магазин открывается только по HTTPS; цена/наличие остаются upstream values | Сейчас upstream обычно отдаёт одно фото; delivery отсутствует в MarketOffer и UI его не придумывает |
| 5. Корзина | Группировка по продавцу/магазину; реальные thumbnails; steppers, удаление; подытоги отдельно по известным ценам; объяснение доставки; число магазинов в заголовке | Локальное хранилище сохраняется; quantity/remove действуют; checkout не имитируется, каждая покупка остаётся на сайте своего магазина | Покупка из нескольких магазинов не объединяется; доставка не входит в суммы |
| 6. Избранное | Заголовок с числом; единые карточки товара; glass-фильтры | «Все», «В наличии» (если upstream предоставил stock) и «С рейтингом» реально фильтруют локальный список; сердце и корзина используют текущие store actions | Снижение цены и категории не показаны, так как price history/product category не существуют в хранилище |
| 7. Профиль | Гостевая карточка с городом и пояснением local-only; Premium-info glass panel без тарифа/цены; магазины, история, личные данные, тема, adult setting, about | Тема светлая/тёмная/system реально переключает tokens; Premium прямо помечен как неподключённая платная функция; данные локальны | Регистрация/синхронизация/поддержка не имитируются: авторизации и backend-профиля нет |

## Система материалов и движения

- `GlassContainer` уже использует native `expo-glass-effect` на совместимой
  iOS, `expo-blur` fallback (усилен с 28 до 46 intensity; сильный материал
  72) и solid fallback при Reduce Transparency/недоступном blur.
- Применения: home search/mode/popular chips, selected FilterChip, floating tab
  bar, фильтрующая панель и закреплённое действие product details. Товарные
  фото/названия/цены не покрыты стеклом.
- Заливки glass token уточнены к требованиям: около 76% light / 72% dark.
  Сохранены тонкая граница, highlight и мягкая глубина из общего компонента.
- Чипы используют общие `radii.full`, accent outline/tint, touch height ≥44 dp
  и pressed scale/opacity. Tabbar стал 74 dp и отступает от нижней safe area;
  прокрутка основных screens имеет нижний резерв.
- Сохранены базовые screen/card animations, selected-chip feedback,
  `ProductGallery` image transition и системный slide для modal sheet;
  системный Reduce Motion уже учитывается hooks/presets. В этой работе не
  добавлены длинные/постоянные эффекты и новые animation dependencies.
- Новый install default theme — dark, как у основного референса; уже сохранённое
  пользовательское значение `system`/`light`/`dark` не перезаписывается.

## Изменённые файлы

- `apps/mobile/src/features/home/HomeScreen.tsx`
- `apps/mobile/src/features/results/ResultScreens.tsx`
- `apps/mobile/src/features/results/grouping.ts`
- `apps/mobile/src/features/results/__tests__/ResultsScreen.test.tsx`
- `apps/mobile/src/features/results/__tests__/grouping.test.ts`
- `apps/mobile/src/features/product/ProductDetailsScreen.tsx`
- `apps/mobile/src/features/shop/ShopScreens.tsx`
- `apps/mobile/src/features/shop/__tests__/ShopScreens.test.tsx`
- `apps/mobile/src/features/home/__tests__/HomeScreen.test.tsx`
- `apps/mobile/src/features/profile/ProfileScreens.tsx`
- `apps/mobile/src/components/{AddToCartButton,FilterChip,GlassContainer,GlassTabBar,Icon,Logo,ProductGallery,SearchBar,SearchMethodButton}.tsx`
- `apps/mobile/src/stores/useShopStore.ts`
- `apps/mobile/src/storage/repositories.ts`
- `apps/mobile/src/storage/__tests__/repositories.test.ts`
- `docs/architecture/MOBILE_ARCHITECTURE.md`

## Проверка и честные ограничения

Автоматические проверки мобильного приложения проходят (см. итоговый отчёт
PR). Исполняемые bundle-export для iOS/Android доступны, но это не визуальные
скриншоты.

**Запрошенная покадровая визуальная проверка и скриншоты семи экранов не могут
быть подтверждены этой sandbox-средой.** Проверено наличие инструментов:
`adb`, `emulator`, `xcrun`, Chromium/Chrome отсутствуют. У Expo Router нет
`react-native-web` в зависимостях; попытка Expo Web export завершилась ошибкой
разрешения `react-native-web/dist/index`. Вызов симулятора/устройства невозможен.
Поэтому здесь не приводятся синтетические картинки, скриншоты тестовых деревьев
или фальшивое сравнение пикселей. Для визуальной QA нужен запуск iOS Simulator /
Android Emulator или реальное устройство, затем 7 скриншотов на тех же
размерах/темах и корректировки по ним.

Expo Go / native preview на телефоне через этой песочницы также не открывался;
это не следует считать пройденным тестом интерфейса. Установочные app-store
сборки не выпускались. Web-приложение намеренно не переделывалось: вложенные
референсы — нативные mobile screens.

## Результаты проверок

- Mobile Jest: **14 suites / 73 tests — pass**.
- API: **36/36**; web: **7/7** (полный monorepo test run успешен).
- TypeScript mobile `tsc --noEmit`: **pass**.
- Production builds: API TypeScript build и web Vite/static build: **pass**.
- Expo JS bundle exports: **iOS pass, Android pass**. Это Metro/Expo exports,
  не signed/native install builds и не screenshots.
- `npm audit --audit-level=moderate`: **0 vulnerabilities**.
- `git diff --check`: **pass**.
- В UI suite остаются уже существующие нефатальные предупреждения React про
  overlapping `act()` calls в `components/__tests__/ui.test.tsx`; все assertions
  успешны.
- После commit Gitleaks проверяется workflow PR #3; локального `gitleaks`
  binary в sandbox нет.

## Итог

Это **реализация ключевого визуального прохода**, но не основание объявить
визуальный Stage 6 полностью завершённым: критерий обязательных device
screenshots / visual comparison остаётся blocked до запуска на симуляторе или
устройстве. Неизвестные данные, пустые состояния, внешние продавцы и
подтверждённые цены не маскируются демонстрационным каталогом.
