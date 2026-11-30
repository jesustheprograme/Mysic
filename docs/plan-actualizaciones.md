# Plan: actualizar Mysic desde dentro de la app (escritorio y Android)

Fecha: 2026-11-29. Estado: **implementado en el código** (escritorio y Android); falta la primera publicación en
GitHub. Lo que se hizo de verdad está en «Cómo quedó»; el resto del documento es el análisis y la propuesta original
(que hablaba del servidor propio: al final se eligió GitHub Releases, como Limusic).

## Cómo quedó

**Dónde se publica:** GitHub Releases del repositorio público `jesustheprograme/Mysic`.

- Escritorio: etiqueta `v<versión>`, marcada como «latest». Adjuntos: `Mysic_<versión>_x64-setup.exe`, su `.sig` y
  `latest.json`. La app lee `https://github.com/jesustheprograme/Mysic/releases/latest/download/latest.json`.
- Android: etiqueta `android-v<versionCode>`, **no** marcada como «latest» (si lo fuera, el escritorio dejaría de
  encontrar su `latest.json`). Adjuntos: `Mysic-android-<versionCode>.apk` y su `.sha256`.

**Publicar una versión:**

```powershell
# Escritorio: subir la versión en tauri.conf.json y Cargo.toml, compilar y publicar
npm run tauri:build
node scripts/publicar-release.mjs escritorio --notas "Qué cambia"
# Android: compilar el APK universal con un versionCode mayor y publicar
node scripts/publicar-release.mjs android <ruta.apk> --codigo 4180 --nombre 0.11.3 --notas "Qué cambia"
```

El script (`Frontend/scripts/publicar-release.mjs`) crea la publicación como borrador, sube los archivos y solo
entonces la hace pública. Con `--simular` enseña lo que subiría sin tocar GitHub. Usa `GITHUB_TOKEN` o las
credenciales que git tenga guardadas.

**Claves (imprescindibles, guardar copia fuera de este equipo):**

- Escritorio: `%USERPROFILE%\.tauri\mysic-updater.key` (privada, sin contraseña; la pública está en
  `tauri.conf.json`). `scripts/run-tauri.mjs` la pasa a `tauri build`. Si se pierde, las apps instaladas no podrán
  actualizarse nunca más.
- Android: `%USERPROFILE%\.android\debug.keystore`. Comprobado el 2026-11-29: el APK instalado en el teléfono
  (versionCode 4175) está firmado con ella (SHA-256 `0c3681f1…a48786`). Si se pierde, habrá que desinstalar para
  instalar versiones nuevas.

**Escritorio:** `tauri-plugin-updater` y `tauri-plugin-process`; solo se genera el instalador NSIS (sin MSI). Código
en `Frontend/src/features/updates/`: búsqueda silenciosa a los 15 s de arrancar y cada 6 h; aviso flotante con
«Instalar y reiniciar» y «Ahora no» (recuerda la versión descartada); barra de progreso; en el menú de la cuenta,
«Buscar actualizaciones» con la versión instalada. Nunca se reinicia sola.

**Android:** ver `App_Mysic/mobile` (Ajustes > Acerca de > «Buscar actualizaciones»; comprobación al abrir y cada 6 h;
descarga con SHA-256 verificado e instalación con `PackageInstaller`).

**Importante:** las versiones instaladas antes de este cambio no saben actualizarse; la primera hay que instalarla
a mano una vez.

## Objetivo

Que quien usa Mysic pueda actualizarse sin ir a buscar un instalador: la app avisa de que hay una versión nueva y la
instala con un botón. En escritorio, igual que Limusic. En Android no hay referencia (Limusic no tiene app móvil), así
que se diseña aparte.

## Cómo lo hace Limusic (escritorio)

Analizado en `.codex-temp/limusic-reference`:

- **Mecanismo:** `tauri-plugin-updater` y `tauri-plugin-process` (`src-tauri/Cargo.toml:26-27`, registrados en
  `src-tauri/src/lib.rs:696-697`).
- **Manifiesto:** un `latest.json` en GitHub Releases (`tauri.conf.json:64-74`), con la versión, las notas y, por
  plataforma, la URL del instalador y su firma.
- **Firma:** minisign. La clave pública va en `tauri.conf.json`; la privada solo en el equipo que publica
  (`TAURI_SIGNING_PRIVATE_KEY`). `createUpdaterArtifacts: true` hace que `tauri build` genere el `.sig`.
- **Cuándo comprueba:** al arrancar y cada 6 horas, en silencio (`ui/src/routes/+layout.svelte:178-181`). Sin red o
  sin versión nueva no muestra nada.
- **Qué muestra:** un banner flotante con «Instalar y reiniciar» y una ✕. Es opcional. En Ajustes hay «Buscar
  actualizaciones», un interruptor para el banner y el registro de cambios.
- **Instalar:** `downloadAndInstall()` y luego `relaunch()` (`ui/src/lib/updater.svelte.ts:154-179`). No enseña progreso.
- **Publicar:** un script y workflows de CI suben el instalador con su `.sig` y completan el `latest.json`.

## Cómo lo hace Limusic (Android)

Analizado en `github.com/SimoHypers/limusic-android` (app aparte, en Kotlin):

- **De dónde saca la versión nueva:** de la lista de publicaciones de GitHub (`/releases/latest`). Cada publicación
  trae los APK adjuntos y la huella SHA-256 de cada uno (`updater/Updater.kt`).
- **Qué APK elige:** el de la arquitectura del teléfono y, si no existe, el universal.
- **Cuándo comprueba:** al abrir y cada 6 horas, en silencio. Muestra un aviso sobre el mini reproductor. En
  Ajustes > Acerca de hay «Buscar actualizaciones».
- **Descarga:** a la caché de la app, con progreso, y compara la huella SHA-256 antes de instalar. Sin huella, no instala.
- **Instalación:** con el instalador del sistema (`PackageInstaller`, permiso `REQUEST_INSTALL_PACKAGES`). La primera
  vez Android pide permiso y confirmación; desde Android 12, las siguientes se instalan sin preguntar
  (`expect/AppUpdate.android.kt`).
- **Sin vuelta atrás:** Android no deja instalar una versión anterior encima, así que solo ofrece versiones mayores.

## Qué hay hoy en Mysic

- **Escritorio:** Tauri 2, sin updater. Genera NSIS y MSI (`tauri.conf.json:31`, `"targets": "all"`). No hay CI.
- **Distribución:** el instalador se sube a mano a `https://myslc.duckdns.org/downloads/Mysic-Setup.exe`
  (Nginx, `location /downloads/`, con `Cache-Control: max-age=3600`). La última versión publicada es la 0.1.216; el
  código va por la 0.1.242.
- **Android:** Flutter, `com.mysic.mysic`, versión `0.11.2-rc.12+4029`. No comprueba versiones. El APK se reparte a
  mano. **La versión release se firma con la clave de depuración** (`android/app/build.gradle.kts:39-41`).
- **Precedente útil:** Rust ya descarga un JSON del servidor (`client-config.json`, `src-tauri/src/resolver.rs:666-696`).

## Diseño propuesto

### Escritorio

Mismo mecanismo que Limusic, pero con el manifiesto en el servidor propio en vez de en GitHub (Mysic no tiene CI ni
releases en GitHub, y ya hay un `/downloads/` público).

1. **Plugins:** añadir `tauri-plugin-updater` y `tauri-plugin-process` (Rust y JS), con los permisos
   `updater:default` y `process:allow-restart` en `capabilities/default.json`, solo para la ventana `main`.
2. **Firma:** generar un par minisign con `tauri signer generate`. La clave pública va en `tauri.conf.json`. La
   privada se guarda fuera del repositorio, con copia de seguridad: si se pierde, las versiones ya instaladas no
   podrán actualizarse nunca.
3. **Configuración:** `createUpdaterArtifacts: true`, `endpoints: ["https://myslc.duckdns.org/downloads/latest.json"]`
   y `windows.installMode: "passive"`. Empaquetar solo NSIS (el updater no actualiza instalaciones MSI).
4. **Manifiesto `latest.json`:**
   ```json
   { "version": "0.2.0", "notes": "Qué cambia", "pub_date": "2026-12-01T00:00:00Z",
     "platforms": { "windows-x86_64": { "signature": "<contenido del .sig>",
       "url": "https://myslc.duckdns.org/downloads/Mysic-Setup-0.2.0.exe" } } }
   ```
5. **Servidor:** una regla de Nginx para que `latest.json` no se cachee (`Cache-Control: no-cache`); el resto de
   `/downloads/` sigue igual.
6. **Interfaz:**
   - Comprobación silenciosa al arrancar y cada 6 horas. Sin red o con error, no se muestra nada.
   - Un aviso discreto «Mysic X.Y.Z está disponible» con «Instalar y reiniciar» y «Ahora no».
   - En el menú de la cuenta de la barra de título (`TitleBar.jsx`, `UserMenu`): «Buscar actualizaciones» y la
     versión instalada. Hoy no existe pantalla de ajustes.
   - Barra de progreso de la descarga (Limusic no la tiene; el plugin la permite).
   - Nunca se reinicia sola: la música se corta al reiniciar, así que siempre lo decide la persona.
7. **Publicación:** un script (`scripts/publicar-escritorio.ps1`) que sube la versión, compila, comprueba que existe
   el `.sig`, escribe el `latest.json` y sube los tres archivos. El `latest.json` se sube el último, para que nadie
   reciba un manifiesto que apunte a un instalador que aún no está.

### Android

Sin Play Store, la app tiene que descargar el APK e instalarlo ella misma.

1. **Firma (ver «Decisiones»):** Android solo instala una actualización encima si está firmada con la misma clave
   que la versión instalada. Se conserva la clave actual.
2. **Manifiesto `downloads/android/latest.json`** (el archivo que dice cuál es la última versión):
   ```json
   { "versionCode": 4030, "versionName": "0.11.3", "url": "https://myslc.duckdns.org/downloads/android/mysic-4030.apk",
     "sha256": "<hash>", "notes": "Qué cambia" }
   ```
3. **App:**
   - `package_info_plus` para leer la versión instalada.
   - Comprobación al abrir (como mucho una vez cada 12 horas) y botón «Buscar actualizaciones» en un grupo nuevo
     «Acerca de» de Ajustes (`settings_screen.dart`), que hoy no muestra la versión.
   - Descarga con `dio` (ya está) a la caché, con progreso, y comprobación del SHA-256 antes de instalar.
   - Instalación como Limusic: sesión de `PackageInstaller` con el permiso `REQUEST_INSTALL_PACKAGES`, en un canal
     nativo pequeño (Kotlin). La primera vez Android pide permiso y confirmación; desde Android 12, las siguientes
     pueden instalarse sin preguntar.
4. **APK:** publicar un APK universal (uno para todos los teléfonos). Pesa más que los APK por arquitectura, pero
   evita elegir el archivo según el dispositivo.

## Fases

| Fase | Qué se hace | Cómo se comprueba |
|---|---|---|
| 0 | Decisiones de abajo; claves generadas y guardadas con copia | Existe la clave pública en la configuración; la privada no está en el repositorio |
| 1 | Escritorio: plugins, configuración, script de publicación | `tauri build` genera el `.exe` y su `.sig` |
| 2 | Servidor: `latest.json` sin caché; publicar una versión de prueba | `curl -I` del manifiesto devuelve `no-cache`; el SHA-256 del instalador coincide |
| 3 | Escritorio: aviso, botón, progreso | Instalar la versión N, publicar la N+1 y actualizar desde dentro; probar sin red y con el manifiesto roto |
| 4 | Android: firma estable, manifiesto, comprobación, descarga e instalación | Instalar el APK N, publicar el N+1 y actualizar desde la app en un teléfono real |
| 5 | Documentar el procedimiento de publicación | Otra persona puede publicar siguiendo el documento |

## Decisiones

Tomadas el 2026-11-29:

- **Clave de Android: se conserva la actual.** Así los APK futuros se instalan encima del que ya está y no se pierde
  nada. Consecuencias: la clave (`~/.android/debug.keystore` del equipo que compila) pasa a ser imprescindible y
  hay que guardar una copia fuera de ese equipo; el proyecto debe firmar con ella de forma explícita, no «con la de
  depuración que haya». **Pendiente de comprobar antes de implementar:** que el APK instalado hoy en los teléfonos
  está firmado con esa misma clave (el archivo tiene fecha del 20/11/2026).
- **Microsoft Store: descartada.** No se tiene en cuenta.
- **Nada de actualizaciones obligatorias.** Siempre opcionales; se quita `minVersionCode` del diseño.

Pendientes:

- **MSI.** El actualizador de escritorio solo sirve para instalaciones NSIS. Propuesta: dejar de generar el MSI.
- **Dónde se publica.** Propuesta: el servidor propio (`/downloads/`), que ya existe. La alternativa es GitHub
  Releases, como Limusic.

## Riesgos

- **La primera versión con updater hay que instalarla a mano.** Las instaladas hoy no saben actualizarse.
- **Perder la clave privada** deja sin actualizaciones a todas las instalaciones existentes. Hace falta copia.
- **Publicar a medias.** Un manifiesto que apunte a un archivo que no existe rompe la actualización para todos;
  por eso el manifiesto se sube el último y el script valida antes.
- **Versiones.** Hoy se recompila muchas veces la misma versión (0.1.242). Con updater, cada publicación necesita
  un número mayor. Subir la versión tiene una trampa conocida de codificación en `Cargo.toml`; el script debe
  usar lectura y escritura UTF-8 sin BOM.
- **Caché.** `/downloads/` tiene una hora de caché; sin la regla para `latest.json`, una versión nueva tardaría en verse.
- **Antivirus y SmartScreen.** El instalador no está firmado con certificado de código; Windows puede avisar al
  instalar. El updater no lo evita.
- **Cada publicación en el servidor requiere autorización explícita**, como hasta ahora.

## Lo que no entra

- iOS (no existe la app).
- Publicar en Play Store.
- Canal beta y vuelta a versiones anteriores (Limusic los tiene; se pueden añadir después).
