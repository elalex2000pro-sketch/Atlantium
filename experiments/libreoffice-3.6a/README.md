# Atlantium 3.6A · LibreOffice nativo

**Viable en Linux/X11 para los flujos ensayados.** Electron 45 alojó Writer, Calc, Impress, Draw, Base (Firebird) y Math de LibreOffice oficial 26.8.3.1. UNO creó, editó, guardó y reabrió documentos sintéticos. Writer verificó menú, diálogo de apertura, teclado, ratón, foco, portapapeles, redimensionado, pantalla completa 2560×1440, navegación Office ↔ Documentos y cierre con cambios. Las ventanas hijas coexistieron con la barra lateral real de Atlantium.

**Windows 11.** La sonda pasa el HWND de Electron como `hyper` a `Toolkit.createSystemChild` con `SYSTEM_WIN32`. LibreOffice crea la ventana hija durante la llamada y el auxiliar comprueba su padre real con `GetAncestor`. UNO inicializa el `XFrame` y reutiliza las pruebas de documentos sintéticos. `SetWindowPos` coloca el HWND dentro del área de contenido y permite comparar su geometría y DPI con la ventana de Electron. Se evita `SetParent`, que entre procesos puede reiniciar el modo DPI. [Electron](https://www.electronjs.org/docs/latest/api/browser-window#wingetnativewindowhandle) · [XSystemChildFactory](https://api.libreoffice.org/docs/idl/ref/interfacecom_1_1sun_1_1star_1_1awt_1_1XSystemChildFactory.html) · [Implementación Win32](https://github.com/LibreOffice/core/blob/861effc5289d539f15c4c18d1ba8579ffd78728b/vcl/win/app/salinst.cxx#L687-L691) · [SetParent](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent)

**Fase 3.6A.3.** En Windows, al volver a Electron tras cerrar un diálogo del proceso de LibreOffice de la sonda, el puente devuelve el foco al editor visible. Un auxiliar elimina el perfil de Electron de esa ejecución tras la salida del proceso y verifica la identidad del directorio antes de borrarlo. Los documentos sintéticos se conservan en su carpeta de evidencias.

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

## Ejecutar en Windows 11 nativo

Desde la raíz del worktree experimental, en PowerShell con Node.js 22 y Python 3.12. Si faltan las dependencias del worktree, prepara las versiones que ya fija el repositorio.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix desktop ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

Comprueba LibreOffice antes de levantar servicios. La sonda consulta el registro de UNO en ambas vistas y comprueba las rutas de Program Files. Para una instalación oficial en otra ruta, configura `LO_PROGRAM` con su directorio `program`. Si falta LibreOffice, detén la prueba y solicita autorización para instalar el paquete oficial. El Python incluido en LibreOffice ejecuta el puente con la versión de PyUNO que le corresponde. [Detección UNO](https://docs.libreoffice.org/cppuhelper/html/findsofficepath_8c_source.html) · [Python en LibreOffice](https://help.libreoffice.org/latest/en-US/text/sbasic/python/running_scripts.html?System=WIN) · [Descarga oficial](https://www.libreoffice.org/download/)

```powershell
.\desktop\node_modules\.bin\electron.cmd .\experiments\libreoffice-3.6a\probe.cjs --detect
```

Inicia la API aislada y el frontend en dos terminales distintas, cada una abierta en la raíz del worktree.

```powershell
$env:AUTOPILOT_TEST_DIR = Join-Path ([System.IO.Path]::GetTempPath()) ('atlantium-lo-api-' + [guid]::NewGuid())
$env:AI_ENABLED = 'false'
Set-Location backend
..\.venv\Scripts\python.exe -m uvicorn chat_test_server:app --app-dir tests --host 127.0.0.1 --port 8106
```

```powershell
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:8106'
$env:NEXT_TELEMETRY_DISABLED = '1'
npm.cmd --prefix frontend run dev -- --hostname 127.0.0.1 --port 3106
```

En una tercera terminal, inicia Writer. La consola indica los PID, el DPI, los HWND y la carpeta temporal de los documentos. Cada ejecución usa perfiles nuevos. En Windows, UNO escucha solo en `127.0.0.1` en un puerto efímero. Los pipes de LibreOffice en Win32 carecen de un rechazo explícito a clientes SMB remotos. [Código de los pipes Win32](https://github.com/LibreOffice/core/blob/861effc5289d539f15c4c18d1ba8579ffd78728b/sal/osl/w32/pipe.cxx#L173-L181)

```powershell
.\desktop\node_modules\.bin\electron.cmd .\experiments\libreoffice-3.6a\probe.cjs writer
```

### Validación en Windows

1. Confirma la cadena `HWND` y el mensaje de guardado y reapertura de Writer. Guarda la versión de LibreOffice desde **Ayuda → Acerca de LibreOffice**.
2. Escribe, selecciona texto con el ratón, prueba `Ctrl+Z`, transfiere el foco entre Writer y la barra lateral, y comprueba que la rueda funciona en ambos. Abre un menú y un diálogo de apertura y cancelación. Usa solo archivos de la carpeta de evidencias.
3. Edita el documento sintético, guarda con el atajo que muestra Archivo → Guardar (por ejemplo, `Ctrl+G` en español) y reábrelo para confirmar el cambio. Prueba también el cierre con cambios pendientes y la opción de volver al editor.
4. Comprueba Office → Documentos → Office, minimizado, restauración y maximizado. Prueba `F11` desde la barra lateral. Repite con 100 %, 125 % y 150 % de escala, y mueve la ventana entre monitores si tienen escalas distintas. Contrasta los límites y DPI de la consola con lo que se ve.
5. Si Writer supera las pruebas, repite el lanzamiento con `calc`, `impress`, `draw`, `base` y `math`. Cierra la ventana anterior antes de iniciar el siguiente módulo.

Para comprobar la versión estable en paralelo a la instalada, verifica la firma del MSI oficial y usa la extracción administrativa de Windows Installer (`msiexec /a`) en una carpeta de pruebas. Apunta `LO_PROGRAM` al directorio `program` extraído y confirma la detección antes de lanzar Writer.

Para medir consumo y estabilidad, toma muestras cada cinco segundos durante 30 minutos. Sustituye los PID por los números de la consola. La muestra incluye Electron, LibreOffice y sus auxiliares. `CPU` son segundos acumulados. Calcula el incremento entre muestras y el máximo de `WorkingSet64` por proceso. Anota los intervalos de reposo y actividad, cierres, bloqueos y fallos de foco o dibujo durante la edición, navegación y cambios de tamaño.

```powershell
$probeRoots = @('PID_ELECTRON', 'PID_UNO', 'PID_LIBREOFFICE') | ForEach-Object { [int]$_ }
$clock = [System.Diagnostics.Stopwatch]::StartNew()
0..360 | ForEach-Object {
    $snapshot = Get-CimInstance Win32_Process
    $processIds = @($probeRoots)
    $parents = $processIds
    while ($parents.Count) {
        $parents = @($snapshot | Where-Object { $_.ParentProcessId -in $parents -and $_.ProcessId -notin $processIds } | Select-Object -ExpandProperty ProcessId)
        $processIds += $parents
    }
    Get-Process -Id $processIds -ErrorAction SilentlyContinue | Select-Object @{n='Hora';e={ Get-Date -Format o }}, Id, ProcessName, CPU, WorkingSet64, PrivateMemorySize64, Responding
    if ($_ -lt 360) {
        Start-Sleep -Milliseconds ([int][Math]::Max(0, ($_ + 1) * 5000 - $clock.ElapsedMilliseconds))
    }
} | Export-Csv -NoTypeInformation (Join-Path ([System.IO.Path]::GetTempPath()) ('atlantium-lo-' + [guid]::NewGuid() + '.csv'))
```
