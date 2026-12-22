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
физического устройства укажите доступный сетевой адрес BUYWISE API.
EAS-профиль `preview` явно задаёт публичный production origin
`https://buywise-api-w3cw.onrender.com`; секреты в мобильный клиент не добавляются.

## Проверки

```bash
npm run test --workspace @buywise/mobile
npm run typecheck:mobile
npm run export:android --workspace @buywise/mobile
npx expo-doctor
```

## Внутренний Android APK через EAS

`eas.json` содержит профиль `preview` с `distribution: internal`, Android
`buildType: apk` и публичной переменной `EXPO_PUBLIC_BUYWISE_API_URL` для
production API. Идентификатор Android — `ru.buywise.app`, версия приложения —
`0.1.0` (versionCode `1`). Это предназначено для внутренней установки и не
является Play Store AAB или публикацией.

Для запуска сборки владелец проекта должен привязать приложение к EAS-проекту
(из `apps/mobile`: `npx eas-cli@latest init`, затем сохранить выданный `projectId`
в `expo.extra.eas.projectId` в `app.json`) и выполнить вход в EAS в своей
авторизованной среде. После привязки запустите из `apps/mobile`:

```bash
npx eas-cli@latest build --platform android --profile preview
```

Не добавляйте токены/credentials в Git или `.env` приложения.
`expo export --platform android` проверяет только JS-бандл и не создаёт APK.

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
- Настроен EAS preview APK-профиль, но настоящая облачная APK-сборка,
  установка и проверка на Android-устройстве ещё не выполнены; публикация в
  Google Play не входит в эту поставку.
