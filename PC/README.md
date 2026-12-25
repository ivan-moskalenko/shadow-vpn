# Shadow VPN — Windows Desktop (Tauri)

Оболочка для сборки нативного Windows-приложения `.exe` без изменения корневых файлов интерфейса.

## Структура
- `dist/` — копия актуального интерфейса из корня (`npm run sync`).
- `src-tauri/` — Rust-бэкенд с заготовками команд `vpn_start`, `vpn_stop`, `vpn_status`, `vpn_ping`, `clipboard_read_stub` (подключение с фронтенда через `window.__TAURI__.core.invoke(...)`).

## Куда положить бинарник ядра (`xray.exe` / `sing-box.exe`)
1. Создайте папку `PC/src-tauri/binaries/`.
2. Положите бинарник с суффиксом target-triple Windows:
   - `PC/src-tauri/binaries/xray-x86_64-pc-windows-msvc.exe` (или `sing-box-x86_64-pc-windows-msvc.exe`).
3. В `src-tauri/tauri.conf.json` добавьте `"externalBin": ["binaries/xray"]` в секцию `"bundle"`, а в `src-tauri/src/lib.rs` запускайте процесс через `tauri-plugin-shell` (`Sidecar`).

## Требования для сборки `.exe`
- **Rust** (`rustup` / `rustc` / `cargo`) — https://rustup.rs
- **Microsoft C++ Build Tools** (Visual Studio Installer → *Разработка классических приложений на C++*)
- **WebView2 Runtime** (уже установлен в Windows 10/11)

## Команды
```bash
npm install
npm run sync          # Скопировать актуальный интерфейс из корня в PC/dist/
npm run build         # Собрать .exe (при ошибках из-за OneDrive/кириллицы соберите в C:\dev\yozh-vpn-build)
```
Готовый `.exe` после сборки скопируйте из `src-tauri/target/release/bundle/nsis/` (или `yozh-vpn.exe` из `src-tauri/target/release/`) в папку `PC/`.
