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

## Этапы

### Этап 1 — Портативный ocm.exe (браузер) [v1]

1. **Кросс-компиляция backend:**
   ```
   bun build backend/src/index.ts --compile --target=bun-windows-x64 --outfile=dist/ocm.exe
   ```
   - Цели: `windows-x64` + `windows-arm64` (паттерн OpenCode `build.ts`)
   - Проверить: bun:sqlite (встроен — ок), нативные зависимости (better-sqlite3 только в devDeps)

2. **Кросс-платформенные пути в backend:**
   - `workspace/`, `frontend/dist`, БД — через `path.join` и `process.cwd()`
   - Уже почти готово: `serveStatic({ root: './frontend/dist' })` и `process.cwd()` в `backend-app.ts`
   - Для портативного режима: пути относительно папки exe (не `process.cwd()`)

3. **Launcher (`launcher.ts` или встроенный режим):**
   - Поднять OpenCode server (5551) → backend (5003)
   - Открыть браузер: `start http://localhost:5003` (Windows `cmd /c start`)
   - Single-instance: lock-file или проверка порта

4. **Скрипт упаковки `scripts/package-windows.ts`:**
   - Собрать backend + frontend
   - Скопировать `opencode.exe` (скачать из npm `opencode-ai` или GitHub releases)
   - Собрать zip `OCM-windows-x64.zip`

### Этап 2 — Tauri WebView2 [v1.5]

1. **Инициализация Tauri** в каталоге `desktop/`:
   ```
   pnpm create tauri-app desktop --template vanilla
   ```
   Или вручную: `desktop/src-tauri/` (Rust) + `desktop/` (конфиг)

2. **tauri.conf.json:**
   ```json
   {
     "build": {
       "frontendDist": "../frontend/dist",
       "devUrl": "http://localhost:5173"
     },
   "bundle": {
       "externalBin": ["binaries/ocm"],
       "active": true,
       "targets": "all",
       "icon": ["icons/icon.ico"]
     },
     "app": {
       "windows": [{ "title": "OpenCode Manager", "width": 1280, "height": 800 }],
       "security": { "csp": null }
     }
   }
   ```

3. **Sidecar-запуск ocm.exe:**
   - Rust: `tauri::api::process::Command::new_sidecar("ocm")` в `setup`
   - Ожидание готовности: polling `http://localhost:5003/api/health`
   - Окно грузит `http://localhost:5003` после готовности

4. **Иконка и ресурсы:** `desktop/src-tauri/icons/icon.ico` (сгенерировать из `frontend/dist/icons/icon-192x192.png`)

5. **Сборка:** `pnpm tauri build` → `OCM-windows-x64-setup.exe` (NSIS) + portable exe

### Этап 3 — Полировка [v2]

- Трей-иконка (свернуть в фон)
- Автозапуск (опция)
- Single-instance (lock)
- Автообновление (плагин Tauri `updater` или手动 через GitHub releases)
- Подпись Authenticode (опционально, для WinGet)

## CI (GitHub Actions)

```yaml
name: windows-build
on: [push, workflow_dispatch]
jobs:
  build:
    runs-on: ubuntu-llatest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - run: bun build backend/src/index.ts --compile --target=bun-windows-x64 --outfile=dist/ocm.exe
      - run: |
          cd dist && zip -r OCM-windows-x64.zip ocm.exe opencode.exe web/ .env
      - uses: actions/upload-artifact@v4
        with:
          name: ocm-windows-x64
          path: dist/OCM-windows-x64.zip
```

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