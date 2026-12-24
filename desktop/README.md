# Atlantium para Windows y macOS

> Los nombres técnicos antiguos se conservan por compatibilidad. Consulta
> [Identificadores que no se renombran y por qué](../README.md#identificadores-que-no-se-renombran-y-por-qué).

App de escritorio que abre Atlantium en una ventana propia, con sesión persistente y sin
depender del navegador. Carga la web de producción y conserva la copia local de datos que ya usa la
PWA.

## Desarrollo

```powershell
cd desktop
npm install
npm start
```

Para probar que la ventana carga la web y se cierra sola:

```powershell
$env:AUTOPILOT_SMOKE = "1"
$env:AUTOPILOT_SMOKE_FILE = "$env:TEMP\autopilot-smoke.json"
npm start
Get-Content $env:AUTOPILOT_SMOKE_FILE
```

También se puede apuntar a otro despliegue con `AUTOPILOT_APP_URL`.

## Ventana y pantalla dividida

En **Ajustes → Aplicación → Ventana**, «Barra de título personalizada» guarda la preferencia para la próxima apertura. Los documentos abiertos siguen en la misma ventana. En Windows, la preferencia se guarda en `%APPDATA%\academic-autopilot-desktop\window-preferences.json`. En el navegador, el marco depende del propio navegador.

- **Barra personalizada**. Se activa por defecto. Atlantium usa una ventana transparente sin marco del sistema, con `vibrancy` en macOS y `acrylic` en Windows cuando está disponible. Los botones de cerrar, minimizar y maximizar o restaurar aparecen en la barra lateral. Por debajo de 768 px pasan a la cabecera. Para mover la ventana, arrastra desde el espacio libre junto a los controles. El lector PDF conserva su propia cabecera.
- **Marco nativo**. El sistema dibuja la barra de título, los bordes y los controles. En Windows puedes usar Win + Izquierda o Derecha para ajustar la ventana. Si LibreOffice requiere el marco nativo, Atlantium mantiene tu preferencia para la próxima apertura sin esa integración.

La ventana principal solicita un mínimo de **480 × 440** en unidades lógicas en los dos modos. El ajuste a los bordes y los efectos disponibles dependen del sistema y del gestor de ventanas.

## Generar el instalador

```powershell
cd desktop
npm run dist
```

El resultado es `desktop/dist/Academic-Autopilot-Setup.exe` (NSIS, Windows x64). El nombre del
archivo es fijo para que funcione la URL estable de descarga:

```text
https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/latest/download/Academic-Autopilot-Setup.exe
```

En macOS (x64):

```bash
cd desktop
npm run dist:mac
```

El resultado es `desktop/dist/Academic-Autopilot-<versión>-mac.dmg` y el `.zip` que usa el
actualizador.

`desktop/dist/` no se sube al repositorio. El instalador se adjunta a una release en el
repositorio público `elalex2000pro-sketch/Atlantium-Releases`.

## Publicar una versión

1. Asegúrate de tener configurado el secreto `ATLANTIUM_RELEASES_TOKEN` en el repositorio
   principal (ver [`docs/proceso-lanzamiento.md`](../docs/proceso-lanzamiento.md)).
2. Actualiza `version` en `frontend/package.json`, `frontend/package-lock.json`,
   `desktop/package.json`, `desktop/package-lock.json` y `frontend/public/version.json` con la
   misma versión, y prepara `docs/releases/X.Y.Z.md`.
3. Tras fusionar a `main` con CI y Vercel en verde, crea y sube el tag `vX.Y.Z` en `Atlantium`.
   El workflow `.github/workflows/release-desktop.yml` compila Windows y macOS en GitHub Actions y
   crea un **borrador** en `elalex2000pro-sketch/Atlantium-Releases` únicamente con los
   instaladores, blockmaps, `latest.yml`, `latest-mac.yml` y `version.json`, sin etiquetar código
   privado en el repositorio público. Mientras el repositorio principal siga público, también crea
   un borrador temporal en `Atlantium` para distribuir la versión puente a instalaciones previas.
4. Revisa el borrador y pruébalo antes de publicarlo manualmente; después comprueba
   `https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/latest/download/Academic-Autopilot-Setup.exe`.

El instalador no está firmado digitalmente. Windows puede mostrar SmartScreen con "Editor
desconocido"; es necesario indicar al usuario que pulse **Más información → Ejecutar de todas
formas**. Para eliminar ese aviso habría que comprar un certificado de firma de código.

## Actualizaciones integradas de escritorio

En Electron, Atlantium gestiona las actualizaciones con `electron-updater` sobre el canal oficial `elalex2000pro-sketch/Atlantium-Releases`:

1. **Detección y novedades reales:** comprueba versiones estables al iniciar y periódicamente (o desde **Ajustes → Buscar actualizaciones**), recuperando las notas reales del `version.json` adjunto a la release (con respaldo en la API de GitHub Releases) y validando orígenes HTTPS.
2. **Descarga solo con autorización:** `autoDownload` y `autoInstallOnAppQuit` están desactivados. La transferencia solo empieza cuando el usuario pulsa **«Actualizar ahora»** (o puede posponerla 24 h con **«Más tarde»**, reactivándose automáticamente si sale una versión superior).
3. **Progreso real y recuperación:** muestra porcentaje, bytes transferidos y velocidad reales verificados con `SHA-512` (`.blockmap` diferencial con respaldo al instalador completo). Si se corta la red, conserva la versión detectada y permite pulsar **«Reintentar»**.
4. **Reinicio seguro sin pérdida de datos:** al pulsar **«Reiniciar y actualizar»**, Atlantium vuelca y verifica los guardados pendientes en **Cuadernos, Lector PDF, Pizarras y Academic Office** en todas las ventanas abiertas, comprueba **LibreOffice** mediante múltiples señales (instalador/diálogos activos, escrituras atómicas en curso, PIDs de recuperación, procesos hijos lanzados, procesos `soffice.bin`/`soffice.exe` en ejecución y archivos `.~lock.*`) y fuerza `flushStorageData()` + `cookies.flushStore()` antes de ejecutar `quitAndInstall`. Si algún documento no puede guardarse o LibreOffice sigue abierto, bloquea el reinicio y explica qué hacer sin perder el paquete ya descargado.

En **Web / PWA**, el frontend sigue leyendo `frontend/public/version.json`.

### Limitaciones conocidas (macOS, Windows sin firma y versiones antiguas)

- **macOS (sin certificado Apple Developer):** los paquetes `.dmg` y `.zip` se compilan actualmente sin firma digital ni notarización (`CSC_IDENTITY_AUTO_DISCOVERY="false"`). Por seguridad del sistema operativo, `Squirrel.Mac` rechaza sustituir automáticamente aplicaciones sin firma válida; Atlantium no desactiva esa validación, informa claramente al usuario en macOS y enlaza al `.dmg` oficial en GitHub Releases hasta que se incorpore firma de Apple.
- **Windows (SmartScreen y elevación UAC):** el instalador NSIS no tiene certificado Authenticode, por lo que la primera instalación manual puede mostrar SmartScreen (**Más información → Ejecutar de todas formas**). Las instalaciones por usuario (`perMachine: false`, por defecto) se actualizan en segundo plano sin asistente ni desinstalación manual; si una instalación antigua se ubicó en una carpeta protegida (`Program Files`), Windows solicitará confirmación UAC al reiniciar.
- **Compatibilidad con versiones `<= 1.6.0` (puente pendiente de publicación):** las instalaciones `<= 1.6.0` consultaban el repositorio original (`academic-autopilot2.0` / `Atlantium`) y usaban la descarga automática previa; a partir de `1.7.1` el feed apunta a `Atlantium-Releases`. Actualmente en `Atlantium` la última release publicada es `v1.7.1` (`v1.8.0` permanece en borrador). Antes de privatizar `Atlantium` deberá mantenerse publicada una release puente en ese repositorio para que los clientes `<= 1.6.0` migren de canal sin recibir `404` ni requerir reinstalación manual.

## Datos y continuidad del perfil

- La app conserva intactos `appId` (`com.academicautopilot.desktop.iconfix1`), `nsis.guid`, la ruta `%APPDATA%\academic-autopilot-desktop` (`userData` y `sessionData`) y la partición persistente `persist:academic-autopilot` (`deleteAppDataOnUninstall: false`), preservando sesiones válidas, preferencias, borradores, pizarras y PDFs locales en IndexedDB entre versiones.
- Los enlaces a otras webs se abren en el navegador del sistema. Las rutas internas se quedan en la app.
- Las descargas se guardan en la carpeta Descargas del usuario.
- Si la web no carga, se muestra una pantalla local con un botón para reintentar.
- Necesita internet para cargar y sincronizar. La copia local sigue disponible para los datos ya guardados en el dispositivo.

## LibreOffice en Documentos (Windows)

En Atlantium para Windows, abre **Ajustes → General → Gestionar LibreOffice**.
El panel detecta automáticamente una instalación existente. Si lo necesitas,
puedes buscar una carpeta o usar el instalador opcional. Marca **Usar
LibreOffice en Documentos** y reinicia Atlantium. Desmarcar la preferencia
también se aplica al reiniciar. Este cambio conserva el perfil, la sesión,
el inicio automático y el actualizador de Atlantium. Con LibreOffice activo,
Electron usa un marco opaco y desactiva DirectComposition para mostrar el HWND.
El editor web sigue disponible en Documentos, navegador y PWA.
Para reiniciar desde el actualizador, cierra primero el documento nativo.

El panel de controles normal es una vista local empaquetada con sandbox,
sesión en memoria y acceso bloqueado a red, permisos y navegación externa.
El proceso principal valida la vista, el frame, la página y la operación.
La página remota solo puede mostrar u ocultar el panel donde corresponde.
Los borradores del modo normal permanecen en
`%LOCALAPPDATA%\Atlantium-LibreOffice`. El modo experimental usa su perfil
desechable y su propia carpeta de recuperación.

### Modo experimental para desarrollo

Inicia los servicios aislados de pruebas y ejecuta Electron con el frontend local.
Ejemplo desde la raíz, con el frontend de pruebas escuchando en el puerto 3106:

```powershell
$env:AUTOPILOT_APP_URL = 'http://127.0.0.1:3106'
$env:AUTOPILOT_LIBREOFFICE_EXPERIMENT = '1'
npm.cmd --prefix desktop start
```

En Documentos, pulsa **Probar LibreOffice**. El proceso principal comprueba el
registro y Program Files. También puedes elegir la carpeta de una instalación
oficial de The Document Foundation (versión 24 o posterior, con PyUNO).
**Crear documento** usa el módulo seleccionado. **Abrir archivo** detecta el
módulo por extensión y carga una copia local. Se admiten ODT, ODS, ODP, ODG,
ODB (Firebird incrustado, LibreOffice 26 o posterior) y ODF (fórmulas), además
de DOCX, XLSX y PPTX. Al salir de Documentos el editor se oculta y al volver
reaparece. El editor web sigue disponible desde el panel experimental.

**Guardar** sugiere una copia nueva con el formato actual y **Guardar como**
permite elegir otro formato compatible. Si el original cambió, el diálogo
avisa. Atlantium publica únicamente en un nombre libre y conserva cualquier
archivo que aparezca en el destino mientras se prepara la exportación.
El guardado requiere un volumen que admita enlaces duros. La conversión de
formatos de Office puede cambiar el diseño o perder funciones y pide confirmación.

Las copias de recuperación ODF se actualizan periódicamente en
`%LOCALAPPDATA%\Atlantium-LibreOffice-Recovery`. Desde el panel puedes
recuperar o descartar un borrador de una sesión anterior. Un fallo abrupto
puede perder las ediciones posteriores a la última copia válida. Los
borradores se conservan localmente fuera de los perfiles desechables y
se retiran al guardar o descartar explícitamente. Ningún archivo de este
flujo se sincroniza con Atlantium. Windows agrupa el auxiliar y sus
descendientes para que el cierre del auxiliar también libere su instancia
de LibreOffice.

Esta ejecución usa marco opaco y desactiva DirectComposition para que Chromium
no tape el HWND nativo. El cambio de marco y compositor solo se aplica al
activar la prueba local. Las actualizaciones automáticas quedan inactivas
durante esa ejecución experimental.

La activación exige Windows, la variable de entorno y un frontend HTTP en
`127.0.0.1`. El IPC exige el frame principal de Documentos en la ventana
actual. El renderer solicita operaciones fijas y selecciona módulos de la lista
o identificadores de borradores. La elección de archivos y destinos pertenece
al diálogo del proceso principal. Solo se ejecuta PyUNO de la instalación
seleccionada después de comprobar binarios firmados. Los archivos auxiliares de
esa instalación se consideran de confianza. UNO escucha en un puerto efímero
de loopback y otros procesos locales pueden alcanzarlo.

El perfil desechable deshabilita comandos nativos comunes de apertura,
importación y guardado fuera del flujo experimental. Las cargas deshabilitan
las macros y la actualización de enlaces. Las restricciones del perfil solo se
aplican al perfil experimental y pueden retirarse en una fase posterior. La
lista de comandos no garantiza bloquear todas las vías de acceso a archivos.
LibreOffice se ejecuta con los permisos del usuario de Windows. Su perfil
separado y el sandbox del renderer de Electron no aíslan el sistema de archivos
del proceso nativo. Usa únicamente documentos sintéticos durante las pruebas. El empaquetado
incluye el puente Python fuera del ASAR, sin redistribuir LibreOffice.

### Instalación opcional

Abre el panel de LibreOffice en Ajustes.
Puedes volver a detectar o seleccionar la carpeta de una instalación oficial.
Si se detecta una instalación existente, incluso si es incompatible con PyUNO,
Atlantium bloquea la instalación. Una copia portátil en una ruta personalizada
se comprueba cuando seleccionas su carpeta.

Si no hay una instalación detectada, Atlantium puede descargar el MSI oficial
estable de Windows x64. Esta rama fija LibreOffice 26.8.3 y el
[SHA-256 publicado por The Document Foundation](https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi.sha256).
La versión y su checksum se revisan juntos al actualizar el paquete ofrecido.
Windows también valida la firma Authenticode de The Document Foundation.
Tras una confirmación explícita, se abre el asistente original de Windows
Installer. La descarga se puede cancelar en Ajustes y el asistente dispone de
su propio botón para cancelar. Al terminar, Atlantium vuelve a detectar la
instalación.

Si el MSI fijado deja de estar disponible, **Sitio oficial de descarga** abre
la página de LibreOffice en el navegador del sistema.

El flujo requiere Windows 10 2004 o posterior, o Windows 11 x64, y un procesador compatible con
[los requisitos de LibreOffice](https://www.libreoffice.org/system-requirements/).
El asistente puede solicitar permisos de administrador. LibreOffice es software
libre distribuido por The Document Foundation, con código bajo MPL 2.0 y
componentes sujetos a [sus licencias respectivas](https://www.libreoffice.org/about-us/licenses/).
El instalador de Atlantium solo incluye la integración.
