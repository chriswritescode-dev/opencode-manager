# OCM Windows — Tauri-обёртка (вариант 1: браузер-first, окно позже)

План сборки OpenCode Manager в приложение для Windows на базе Tauri.
Ветка: `windows-tauri` (отпочкована от `v.1.2.0-dev-files`).

## Целевая модель

```
ocm.exe (Bun --compile, портативный)
  ├── поднимает OpenCode server (порт 5551) + backend (порт 5003)
  ├── v1: автооткрывает браузер на http://localhost:5003
  └── v1.5+: Tauri WebView2 — нативное окно, иконка, заголовок
```

Backend и frontend **не меняются** — меняется только обёртка запуска.

## Структура дистрибутива (портативный zip)

```
OCM-windows-x64/
├── ocm.exe           # backend + launcher (Bun --compile)
├── opencode.exe      # OpenCode server (скачать/встроить)
├── web/              # frontend/dist (статика)
├── workspace/        # данные, БД, сессии (создаётся при первом запуске)
└── .env              # конфигурация (порт, auth, HOST)
```

## Статус реализации

### Этап 1 — Портативный ocm.exe ✅ ГОТОВ (коммит 79f6f4f7)

- ✅ Кросс-компиляция: `bun build --compile --target=bun-windows-x64` → `ocm.exe` (PE32+, 115 МБ)
- ✅ Исправлена Windows-поддержка OpenCode installer:
  - `win32` добавлен в `OPENCODE_PLATFORM_ARCHIVES` (zip)
  - `resolveOpenCodeBinaryPath` возвращает `opencode.exe` на Windows
  - URL релиза использует `windows` вместо `win32`
- ✅ `scripts/windows-launcher.ts`: запуск OpenCode server + backend, ожидание health, открытие браузера
- ✅ `scripts/package-windows.ts`: сборка портативного дистрибутива
- ✅ Тесты: 47/47 (installer + contract)
- ✅ Линт: 0 ошибок

### Этап 2 — Tauri WebView2 ✅ ГОТОВ (коммит 6124fc64)

- ✅ Создана структура `desktop/` (src-tauri: Cargo.toml, main.rs, tauri.conf.json, capabilities, icons)
- ✅ Rust-часть компилируется (`cargo check` — Finished)
- ✅ Sidecar-бинарники: `ocm-x86_64-pc-windows-msvc.exe` (Windows) + `ocm-x86_64-unknown-linux-gnu` (Linux)
- ✅ Иконки сгенерированы (32x32, 128x128, 128@2x, icon.ico, icon.icns)
- ✅ **Сборка `tauri build` успешна**: deb (57 МБ), rpm (57 МБ), AppImage (132 МБ), pacman
- ✅ Sidecar `ocm` (114 МБ) включён в пакеты рядом с `ocm-desktop`
- ✅ CI workflow: `.github/workflows/windows-build.yml`
- ✅ README: `desktop/README.md`

### Этап 3 — Полировка ⏳_planned_

- Трей-иконка, автозапуск, single-instance, updater

## Критерии приёмки v1

1. `ocm.exe` запускается на Windows 10/11 без установки зависимостей
2. Поднимает OpenCode server + backend, Browser открывается автоматически
3. UI полностью функционален (сессии, файлы, терминал, настройки)
4. Данные хранятся в `workspace/` рядом с exe (портативно)
5. Повторный запуск не поднимает второй экземпляр (single-instance)

## Критерии приёмки v1.5

1. Нативное окно Windows с иконкой и заголовком «OpenCode Manager»
2. WebView2 (без отдельной установки Chromium)
3. Окно ждёт готовности backend (splash/загрузка)
4. Размер установщика < 15 МБ (Tauri лёгкий)
5. RAM < 100 МБ на приложение (без учёта OpenCode server)