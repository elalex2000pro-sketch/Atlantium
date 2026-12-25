# Checklist de pruebas de actualización de escritorio (`ATL-038`)

> Nota: esta validación requiere hardware/SO nativos (Windows x64 y macOS) y **no puede certificarse desde una VM Linux**. Los tests unitarios e integración simulada de `desktop/` y `frontend/tests/desktop-updater.test.cjs` sí pasan en CI (`80/80` en PR `#224`).

## 1. Requisitos previos (entorno aislado)

- [ ] No usar la instalación personal ni datos reales. Usar cuenta sintética y carpeta de pruebas aislada.
- [ ] Guardar copia de `%APPDATA%\academic-autopilot-desktop` antes de cada ensayo.
- [ ] Comprobar que `appId`, `nsis.guid`, `executableName`, `userData`, `sessionData` y `persist:academic-autopilot` coinciden entre origen y destino.

## 2. Matriz Windows x64 (NSIS)

| Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|
| **1.4.0 → 1.5.0 / actual** | Instalar versión base, iniciar sesión, crear 1 PDF local + 1 subrayado + 1 pizarra + 1 borrador de Office, ejecutar instalador superior. | Sesión, preferencias, PDF, subrayados, pizarra y borrador intactos tras reiniciar. | Pendiente Windows real |
| **Instalación limpia NSIS** | Instalar desde cero en Windows 10/11 (sin permisos de administrador, `perMachine: false`). | SmartScreen documentado (**Más información → Ejecutar de todas formas**), acceso directo **Atlantium**, arranque normal. | Pendiente Windows real |
| **Actualizador integrado (`#211`)** | Con versión inferior y release de prueba superior, comprobar modal Liquid Glass. | Muestra novedades reales; **no descarga** sin pulsar *«Actualizar ahora»*; botón *«Más tarde»* pospone 24 h. | Pendiente Windows real |
| **Corte de red** | Desconectar Wi-Fi a mitad de descarga y reconectar. | Muestra error recuperable, conserva versión/notas y *«Reintentar»* completa con verificación `SHA-512`. | Pendiente Windows real |
| **Bloqueo por cambios / LibreOffice** | Intentar *«Reiniciar y actualizar»* con borrador sin guardar o con LibreOffice abierto. | Bloquea el reinicio, explica el motivo y no pierde ni el documento ni la descarga. | Pendiente Windows real |
| **Igual / superior** | Abrir la misma versión o una superior al feed público. | No ofrece descarga ni reinicio pendiente. | Pendiente Windows real |
| **Bandeja y segundo plano (`ATL-081`)** | Activar opción (desactivada por defecto), ocultar ventana, recibir aviso, salir completamente. | Notificación nativa por cuenta y cierre limpio sin procesos colgados. | Pendiente Windows real |

## 3. Matriz macOS (x64)

- [ ] Descargar `.dmg` y arrastrar `Atlantium` a `/Applications`.
- [ ] Verificar aviso de Gatekeeper (app **sin firma ni notarización Apple Developer**).
- [ ] Verificar que el actualizador integrado **informa** de la limitación de `Squirrel.Mac` sin firma y enlaza al `.dmg` oficial en lugar de intentar un reemplazo silencioso fallido.
- [ ] Comprobar persistencia de sesión y PDFs locales al reinstalar una versión superior sobre la anterior.

## 4. Criterio de cierre

Solo marcar `ATL-038` como `Completado confirmado` cuando las filas de Windows x64 (y macOS si hay equipo disponible) tengan fecha, versión exacta origen/destino y resultado registrado por Alejandro.
