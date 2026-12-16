# OCM Desktop (Tauri)

Нативное приложение OpenCode Manager для Windows/Linux/macOS на базе Tauri 2 + WebView2.

## Архитектура

```
┌─────────────────────────────────────────┐
│  Tauri window (WebView2 / WebKitGTK)    │
│  → http://localhost:5003                │
└───────────────┬─────────────────────────┘
                │ sidecar
┌───────────────▼─────────────────────────┐
│  ocm.exe (Bun --compile)                │
│  ├── OpenCode server (port 5551)        │
│  └── Backend API (port 5003)            │
└─────────────────────────────────────────┘
```

- **Тонкая обёртка**: весь UI — существующий React-фронтенд (`frontend/dist`)
- **Sidecar**: backend запускается как внешний процесс через `tauri-plugin-shell`
- **Готовность**: окно навигируется на `localhost:5003` после успешного health-чека

## Структура

```
desktop/
├── package.json          # tauri CLI
└── src-tauri/
    ├── Cargo.toml        # Rust-зависимости (tauri 2, shell plugin)
    ├── build.rs
    ├── tauri.conf.json   # конфигурация окна, sidecar, иконок
    ├── capabilities/     # разрешения плагина shell
    ├── icons/            # иконки приложения
    ├── binaries/         # sidecar-бинарники (не в git)
    └── src/main.rs       # запуск sidecar + навигация окна
```

## Команды

```bash
# Разработка (hot reload фронтенда)
cd desktop && pnpm tauri dev

# Сборка приложения
cd desktop && pnpm tauri build

# Артефакты: src-tauri/target/release/bundle/
```

## Предварительные требования

- **Rust** (cargo 1.100+)
- **Linux**: libwebkit2gtk-4.1-dev, libsoup-3.0-dev, libayatana-appindicator3-dev, librsvg2-dev
- **Windows**: WebView2 Runtime (входит в Windows 10/11)
- **Bun** (для сборки backend/frontend)

## Sidecar-бинарники

Перед сборкой положите скомпилированный backend в `src-tauri/binaries/`:

```bash
# Windows x64
bun build backend/src/index.ts --compile --target=bun-windows-x64 \
  --outfile=desktop/src-tauri/binaries/ocm-x86_64-pc-windows-msvc.exe

# Linux x64 (для локальной проверки)
bun build backend/src/index.ts --compile --target=bun-linux-x64 \
  --outfile=desktop/src-tauri/binaries/ocm-x86_64-unknown-linux-gnu
```

Имя файла должно соответствовать целевой платформе (Tauri суффиксует sidecar triple'ом).