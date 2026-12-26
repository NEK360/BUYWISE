# Установка оригинального GIF котёнка и иконок BUYWISE

Архив `buywise-original-kitten-assets.zip` содержит оригинальный кадр из пользовательского GIF и саму анимацию. Кот, клубки и надписи не перерисованы.

## Ветка

Загружать файлы нужно в ветку `feature/photo-search-test-ad-slots-icons` репозитория `NEK360/BUYWISE`, PR #17:

https://github.com/NEK360/BUYWISE/pull/17

Не загружать непосредственно в `arena/494b0c05-buywise`.

## 1. GIF — обязателен для веба и мобильных загрузчиков

В GitHub открой:
`apps/web/public/` → **Add file** → **Upload files**.

Из ZIP добавь:
`apps/web/public/buywise-cat.gif`

После загрузки в списке файлов должен быть путь:
`apps/web/public/buywise-cat.gif`

Веб и Expo-приложение уже настроены использовать этот URL:
`https://buywise-web-774i.onrender.com/buywise-cat.gif`

В мобильный `apps/mobile/assets` повторно класть GIF не нужно: используется `expo-image` с autoplay и кешированием; при Reduce Motion показывается статичный кадр.

## 2. Иконки приложения

Открой `apps/mobile/assets/` и загрузи из ZIP:

- `icon-dark.png` — тёмный вариант 1024×1024;
- `icon-light.png` — светлый вариант 1024×1024;
- `icon.png` — светлый основной вариант 1024×1024;
- `favicon.png` — тёмный favicon для Expo web.

iOS настроен на light/dark варианты. Android использует тёмную adaptive icon с синим фоном; светлый PNG также присутствует в ресурсах, но Android launcher не предоставляет Expo отдельную схему двух полноцветных значков по теме, как iOS.

## 3. Иконки веба / PWA

Открой `apps/web/public/icons/` и загрузи:

- `buywise-dark.png`
- `buywise-light.png`
- `buywise-touch.png`
- `buywise-192.png`
- `buywise-512.png`
- `buywise-dark-192.png`
- `buywise-dark-512.png`
- `buywise-light-192.png`
- `buywise-light-512.png`

Файлы заменяют существующие имена, на которые ссылаются `index.html` и `manifest.webmanifest`.

## 4. Сохранить бинарные файлы в Git

На странице Upload files выбери **Commit directly to the feature/photo-search-test-ad-slots-icons branch** и сообщение:

`assets: add original kitten GIF and light/dark icons`

Затем проверь список Files changed в PR #17: GIF и все PNG должны быть видны в указанных каталогах.

## 5. Проверки и публикация

После commit автоматически запускаются CI, Gitleaks и Stage 10. Дождись зелёных результатов.

Render production site `buywise-web` автоматически публикует ветку `arena/494b0c05-buywise`; поэтому сначала нужно успешно пройти проверки PR #17 и только затем объединить его в целевую ветку. После deploy проверить:

- `https://buywise-web-774i.onrender.com/buywise-cat.gif`
- `https://buywise-web-774i.onrender.com/icons/buywise-dark.png`
- `https://buywise-web-774i.onrender.com/icons/buywise-light.png`

Публикация Android/iOS в Google Play и App Store — отдельный EAS production build и отправка в кабинеты разработчиков; preview Expo export сам по себе не публикует приложения в магазинах.

## Анимация

GIF сохранён в исходном разрешении 768×512. Для незаметного перехода исходные кадры проигрываются вперёд и обратно: 0→1→2→3→2→1, 180 мс на кадр, бесконечно. Это не подмена другим изображением и не перерисованная анимация.
