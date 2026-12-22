# BUYWISE Mobile (`apps/mobile`)

Нативное приложение BUYWISE: React Native + Expo (SDK 58) + TypeScript +
Expo Router. Это не WebView-обёртка: UI на React Native, сеть — только
существующий BUYWISE API (`apps/api`), секретов в клиенте нет.

Полная архитектура, статус подключённого/неподключённого и ограничения:
[`docs/architecture/MOBILE_ARCHITECTURE.md`](../../docs/architecture/MOBILE_ARCHITECTURE.md).

## Быстрый старт

Из корня монорепы (workspaces ставят и мобильные зависимости):

```bash
npm install
cp apps/mobile/.env.example apps/mobile/.env   # опционально: EXPO_PUBLIC_BUYWISE_API_URL
npm run dev:mobile                              # Expo dev server
```

Без переменной окружения клиент обращается к `http://10.0.2.2:3001`
(Android-эмулятор) или `http://localhost:3001` (iOS-симулятор). Для
физического устройства укажите сетевой адрес запущенного BUYWISE API.

## Проверки

```bash
npm run test:mobile        # тесты (jest-expo): 66 тестов сторов, API, тем, экранов
npm run typecheck:mobile   # tsc --noEmit
npm run export:ios         # Metro-бандл iOS в dist-export/ios (проверка сборки JS)
npm run export:android     # Metro-бандл Android в dist-export/android
```

## Что умеет foundation-сборка

- Тёмная (главный ориентир) и светлая темы одной системы + системная;
  Onest; Liquid Glass с fallback-цепочкой; анимации по токенам с Reduce Motion.
- Текстовый поиск через реальный `POST /api/search`; группы результатов,
  фильтры и сортировки — только по данным backend.
- Локальные избранное, корзина (по магазинам, суммы по известным ценам),
  история, тема и профиль — без регистрации и без имитации синхронизации.
- Поиск по фото/ссылке/артикулу (Stage 3): подключены к серверным эндпоинтам
  BUYWISE API; если на деплое не настроены MCP/vision, приложение честно
  показывает серверную ошибку и не выдумывает результаты. Контракты:
  `docs/architecture/SEARCH_ENGINE.md`.
- Нативные сборки (`ios/`/`android/`, EAS), симуляторы/устройства и публикация
  в сторах в эту поставку не входят и здесь не заявляются как выполненные.
