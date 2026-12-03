# Atlantium 3.6A · LibreOffice nativo

**Viable en Linux/X11 para los flujos ensayados.** Electron 45 alojó Writer, Calc, Impress, Draw, Base (Firebird) y Math de LibreOffice oficial 26.8.3.1. UNO creó, editó, guardó y reabrió documentos sintéticos. Writer verificó menú, diálogo de apertura, teclado, ratón, foco, portapapeles, redimensionado, pantalla completa 2560×1440, navegación Office ↔ Documentos y cierre con cambios. Las ventanas hijas coexistieron con la barra lateral real de Atlantium.

**Windows.** Electron proporciona HWND y LibreOffice implementa `SYSTEM_WIN32`. La vía candidata es `XSystemChildFactory` con `XFrame`. `SetParent` entre procesos puede reiniciar el modo DPI. La prueba nativa de Windows sigue pendiente. [Electron](https://www.electronjs.org/docs/latest/api/browser-window#wingetnativewindowhandle) · [LibreOffice](https://github.com/LibreOffice/core/blob/861effc5289d539f15c4c18d1ba8579ffd78728b/vcl/win/app/salinst.cxx#L687-L691) · [Win32](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent)

**macOS.** Aqua devuelve `nullptr` al crear la ventana hija. **Web.** El WASM documentado cubre Writer. LibreOfficeKit aporta edición por teselas. OfficeBean depende de Java/AWT. [Aqua](https://github.com/LibreOffice/core/blob/861effc5289d539f15c4c18d1ba8579ffd78728b/vcl/osx/salinst.cxx#L786-L789) · [WASM](https://github.com/LibreOffice/core/blob/master/static/README.wasm.md) · [LOKit](https://docs.libreoffice.org/libreofficekit.html) · [Ejemplos SDK](https://api.libreoffice.org/examples/DevelopersGuide/examples.html)

**Distribución.** Suite original y puente UNO compatibles por plataforma. Al redistribuir, conservar licencias y avisos y ofrecer el código fuente correspondiente conforme a MPL 2.0 y demás licencias aplicables. [SDK](https://api.libreoffice.org/docs/install.html) · [Licencias](https://www.libreoffice.org/licenses/)

## Ejecutar en Linux/X11

Requiere dependencias de Atlantium y LibreOffice oficial con `program/python`. Desde la raíz, en tres terminales.

```bash
cd backend
AUTOPILOT_TEST_DIR="$(mktemp -d)" AI_ENABLED=false python -m uvicorn chat_test_server:app --app-dir tests --host 127.0.0.1 --port 8106
```

```bash
NEXT_PUBLIC_API_URL=http://127.0.0.1:8106 NEXT_TELEMETRY_DISABLED=1 npm --prefix frontend run dev -- --hostname 127.0.0.1 --port 3106
```

```bash
LO_PROGRAM=/opt/libreoffice26.8/program desktop/node_modules/.bin/electron experiments/libreoffice-3.6a/probe.cjs writer
```

Módulos `writer`, `calc`, `impress`, `draw`, `base`, `math`. F11 con foco en Atlantium. Usa archivos sintéticos. La consola indica dónde quedan.

## Abrir desde Codex local en Windows 11

El lanzador requiere Linux/X11. En Windows 11 la vía es **WSL2 con WSLg**.
La sonda se verificó en Debian/X11. WSLg queda pendiente de prueba.
Si aún falta WSL2, ejecuta en PowerShell como administrador
`wsl --install -d Ubuntu-24.04`, reinicia e inicializa Ubuntu. Para una
instalación existente, usa `wsl --update` y verifica la versión 2 con
`wsl -l -v`. [Guía de WSLg](https://learn.microsoft.com/en-us/windows/wsl/tutorials/gui-apps)

En la terminal local de Codex, entra en Ubuntu mediante `wsl -d Ubuntu-24.04`
(usa el nombre indicado por `wsl -l -v`). Ejecuta estos comandos en Ubuntu con
Git, Node.js 22 con npm y Python 3 con soporte para entornos virtuales.

```bash
cd ~
git clone --branch experiment/libreoffice-3.6a --single-branch https://github.com/elalex2000pro-sketch/Atlantium.git Atlantium-libreoffice-3.6a
cd Atlantium-libreoffice-3.6a
test -n "$DISPLAY"
npm --prefix frontend ci
npm --prefix desktop ci
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
```

En Ubuntu x86-64, descarga el paquete oficial **Linux x86-64 (deb)**. Desde
la carpeta del archivo descargado, extráelo en una carpeta nueva de tu usuario.
[Paquetes oficiales de LibreOffice](https://www.libreoffice.org/download/)

```bash
lo_dir=$(mktemp -d "$HOME/atlantium-lo.XXXXXXXX")
tar -xzf LibreOffice_26.8.3_Linux_x86-64_deb.tar.gz -C "$lo_dir"
mkdir "$lo_dir/runtime"
for paquete in "$lo_dir"/LibreOffice_*/DEBS/*.deb; do
  case "$paquete" in *debian-menus*) continue ;; esac
  dpkg-deb -x "$paquete" "$lo_dir/runtime" || break
done
lo_program="$lo_dir/runtime/opt/libreoffice26.8/program"
"$lo_program/soffice" --version
```

Abre dos terminales de Ubuntu en `~/Atlantium-libreoffice-3.6a`.
Ejecuta los dos primeros bloques de «Ejecutar en Linux/X11» de arriba.
En el bloque de la API, usa `../.venv/bin/python` en lugar de `python`.
En la terminal donde extrajiste LibreOffice, lanza Writer:

```bash
cd ~/Atlantium-libreoffice-3.6a
LO_PROGRAM="$lo_program" desktop/node_modules/.bin/electron experiments/libreoffice-3.6a/probe.cjs writer
```
