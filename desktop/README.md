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

## Ventana transparente y marco nativo

La interfaz está pensada para un escritorio real, no para una página con fondo propio:

- Con «Modo Marco Transparente» activo (por defecto): `transparent: true`, `backgroundColor: "#00000000"` y `frame: false` dejan ver el escritorio y eliminan la barra nativa.
- La ventana se arrastra desde la franja superior de la barra lateral (`-webkit-app-region: drag`); los semáforos y controles usan `no-drag`.
- En macOS se usa `vibrancy: "under-window"`.
- En Windows 11 se usa `backgroundMaterial: "acrylic"`. En Windows 10 la transparencia sigue funcionando, pero sin desenfoque nativo.
- Los semáforos de la barra lateral son reales: `preload.js` expone minimizar, maximizar/restaurar y cerrar por IPC.

En **Ajustes → Apariencia** se puede desactivar «Modo Marco Transparente (Estilo macOS / Sin barra de Windows)»:

- Se guarda en `localStorage` (`useCustomTitlebar`) y en `%APPDATA%\academic-autopilot-desktop\window-preferences.json`.
- Al cambiarlo, Electron crea una ventana nueva con `frame: true` o `frame: false` y conserva tamaño, posición y estado maximizado. La ventana anterior se cierra cuando la nueva está lista.
- Con el marco nativo activo, los semáforos personalizados se ocultan y Windows dibuja su barra de título habitual.
- En el navegador el ajuste solo oculta o muestra los semáforos decorativos; no puede cambiar el marco del navegador.

El HTML no pinta ningún fondo. Si algún día se añade un fondo opaco en CSS, la transparencia del sistema dejará de verse.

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

## Actualizaciones desde la web

El frontend detecta el canal por el user agent `AcademicAutopilotDesktop/<version>`:

- **Escritorio:** consulta la última release de GitHub que tenga adjunto
  `Academic-Autopilot-Setup.exe`. Si la versión es mayor, muestra el modal y el botón abre la
  descarga del instalador en el navegador del sistema.
- **Web / PWA:** lee `frontend/public/version.json`. Para publicar una versión web, cambia
  `version` en `frontend/package.json`, actualiza `version.json` con la misma versión y las
  novedades, y despliega. Mantén ambos valores iguales: `version.json` solo debe anunciar una
  versión superior cuando exista una release web nueva.

El modal guarda un snooze de 24 h por canal y la versión instalada simulada en `localStorage`.
También se puede lanzar una comprobación manual desde **Ajustes → App de escritorio → Buscar
actualizaciones**.

## Datos y comportamiento

- La app usa la partición persistente `persist:academic-autopilot`; la sesión y el almacenamiento
  local quedan en `%APPDATA%\Academic Autopilot`.
- Los enlaces a otras webs se abren en el navegador del sistema. Las rutas internas se quedan en la
  app.
- Las descargas se guardan en la carpeta Descargas del usuario.
- Si la web no carga, se muestra una pantalla local con un botón para reintentar.
- Necesita internet para cargar y sincronizar. La copia local de la PWA sigue disponible para los
  datos que ya se hayan guardado.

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
