# Shadow VPN — Android & Android TV (Capacitor)

Оболочка для сборки `.apk` под Android и Android TV без изменения корневых файлов интерфейса.

## Структура
- `dist/` — копия актуального интерфейса из корня (`npm run sync`).
- `android/` — нативный Gradle-проект Capacitor (адаптивные иконки `mipmap-*`, тёмный фон окна `#0a0a0c` без белой вспышки).

## Подключение нативных плагинов (Kotlin)
1. **VPN-ядро (`VpnService` + `xray-core` / `sing-box`):**
   - Создайте `YozhVpnPlugin.kt` (наследник `com.getcapacitor.Plugin`) и сервис `YozhVpnService.kt` (`android.net.VpnService`).
   - В `AndroidManifest.xml` добавьте разрешение `android.permission.BIND_VPN_SERVICE` и `FOREGROUND_SERVICE`.
   - Зарегистрируйте плагин в `MainActivity.java/kt`, чтобы вызывать `Capacitor.Plugins.YozhVpn.start({ config })` / `.stop()` из JS.
2. **QR-сканер:** подключите `@capacitor-mlkit/barcode-scanning` или нативный `CameraX` + `MLKit`.
3. **Список приложений (Per-App Proxy):** в Kotlin используйте `packageManager.getInstalledApplications(PackageManager.GET_META_DATA)` и передайте список в JS, чтобы заполнять экран «Прокси для приложений» и передавать `addAllowedApplication` / `addDisallowedApplication` в `VpnService.Builder`.

## Требования для сборки `.apk`
- **JDK 17** (или JDK 21)
- **Android Studio / Android SDK** (`ANDROID_HOME` + Build-Tools)

## Команды
```bash
npm install
npm run sync          # Скопировать интерфейс в Android/dist/ и обновить android/
cd android && .\gradlew assembleDebug
```
Готовый APK скопируйте из `android/app/build/outputs/apk/debug/Shadow-VPN.apk` в `Android/Shadow-VPN.apk`.
При ошибках Gradle из-за кириллицы в пути («Документы») или блокировки OneDrive перенесите папку сборки в `C:\dev\yozh-vpn-android` и скопируйте готовый `.apk` обратно в `Android/`.

## TODO / На будущее
- На будущее: использовать `assets/ic_qs_shadow.svg` для плитки быстрых настроек Android (Quick Settings Tile / `TileService`), сконвертировав её в Vector Drawable (`res/drawable/ic_qs_shadow.xml`).
