# BUYWISE — загрузка исходного GIF котёнка и иконок

Архив `buywise-original-kitten-assets-exact.zip` содержит исходный GIF из сообщения пользователя **побайтно без изменений**: 768×512, 4 кадра, 180 мс/кадр, бесконечный цикл. SHA-256 исходного GIF и файла в архиве совпадает: `3e2a4ef03f3c7d59e903b2b773e772a2f926281170af22585ccd836a20076491`.

Иконки изготовлены из первого кадра этого GIF: светлая и тёмная версии 1024×1024, plus web/PWA размеры.

## Ветка

Репозиторий: `NEK360/BUYWISE`  
Ветка: `feature/photo-search-test-ad-slots-icons`  
PR: https://github.com/NEK360/BUYWISE/pull/17

Не отправлять этот коммит напрямую в `arena/494b0c05-buywise`.

## Автоматическая загрузка (рекомендуется)

1. Скачай `buywise-original-kitten-assets-exact.zip` и распакуй.
2. Установи Git и авторизуйся в GitHub через credential manager или `gh auth login`.
3. Из корня локального клона `NEK360/BUYWISE` выполни:
   `bash /путь/к/распакованному/UPLOAD_ASSETS.sh`
4. Скрипт проверит origin, точное имя ветки и чистоту рабочей копии. Он копирует только нужные каталоги, коммитит и отправляет файлы исключительно в `feature/photo-search-test-ad-slots-icons`.

Если локального клона ещё нет:
```bash
git clone https://github.com/NEK360/BUYWISE.git
cd BUYWISE
git switch feature/photo-search-test-ad-slots-icons
bash /путь/к/распакованному/UPLOAD_ASSETS.sh
```

## Ручная загрузка

В GitHub переключись на ветку `feature/photo-search-test-ad-slots-icons`. Загрузи файлы через **Add file → Upload files**:

- `apps/web/public/buywise-cat.gif`
- `apps/mobile/assets/icon-dark.png`, `icon-light.png`, `icon.png`, `favicon.png`
- девять PNG из `apps/web/public/icons/`

Подтверди **Commit directly to `feature/photo-search-test-ad-slots-icons`** с сообщением:
`assets: add original kitten GIF and light/dark icons`.

## Проверка после загрузки

В PR #17 должны появиться все 14 бинарных GIF/PNG. Затем дождись CI, Gitleaks и Stage 10. Только после этого можно объединять PR в production branch `arena/494b0c05-buywise`: Render frontend и API настроены на автодеплой именно этой ветки.

Web CatLoader ожидает `/buywise-cat.gif`; mobile CatLoader запрашивает `https://buywise-web-774i.onrender.com/buywise-cat.gif`. Обе платформы используют один и тот же оригинальный GIF. При включённом Reduce Motion мобильное приложение показывает статичную иконку.
