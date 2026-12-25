# Checklist de preparación del piloto de clase (`ATL-056`)

Fecha: 25/12/2026  
Alcance: piloto controlado de **~20 compañeros** (registro libre, sin códigos ni correo institucional obligatorio).

## 1. Puertas técnicas obligatorias antes de invitar alumnos

### Privacidad, datos y recuperación (P0)
- [x] `ATL-051` — Aviso de privacidad y borrado definitivo de cuenta propia (`Completado confirmado`).
- [x] `ATL-131` — Neon Object Storage activo (`Completado confirmado`).
- [x] `ATL-141` / `ATL-142` / `ATL-143` — Aislamiento por cuenta, protección de subrayados y ciclo del lector (`Completado confirmado`).
- [ ] `ATL-044` — Validar descarga de PDF grandes (> 50–200 MB) y consumo de RAM en Render alojado.
- [ ] `ATL-049` — Completar checklist manual de copias cifradas/restauración (`#209`) y migraciones `0028`/`0029` en producción.
- [ ] `ATL-136` — Validar recuperación de borradores de Cuadernos en uso real.
- [ ] `#201` — Probar permisos, expulsión y reingreso en Aulas con **2 cuentas de prueba autorizadas** en entorno aislado.

### Producto y canal de feedback
- [x] `ATL-095` — Botón discreto de reporte de fallos (`POST /api/v1/feedback`, fusionado).
- [ ] `ATL-096` — Revisar y fusionar PR `#222` (preguntas emergentes opcionales con cooldown 7d/14d y opt-out).
- [ ] `ATL-097` — Revisión visual final de primer uso y métricas mínimas agregadas (sin vigilancia individual ni pulsaciones).
- [ ] `ATL-082` — Revisar y fusionar PR `#223` (evita solicitud automática de notificaciones sin gesto explícito).
- [ ] `ATL-004` — Revisar y fusionar PR `#221` (compañeros trabajando en cada tarea).

### Calidad visual, móvil y escritorio
- [ ] Confirmar revisión visual tras PR `#219` (auditoría visual completa, tokens grafito y navegación) y `#215`/`#216` (Ajustes).
- [ ] Validar `#212` (Agenda/exportación móvil) y `#213` (Academic Office) en Safari y un móvil físico.
- [ ] `ATL-038` / `#211` — Validar actualización y reinstalación NSIS en Windows real (ver `docs/checklist-actualizacion-escritorio.md`).

### Documentación y marca
- [ ] Revisar y fusionar PR `#220` (`ATL-057`, `ATL-059`).
- [ ] Decidir y fusionar PR `#224` (`ATL-037`, instalador `Atlantium-Setup.exe` + copia compatible).
- [ ] Preparar release `1.8.1` / `1.9.0` si se desea que los alumnos instalen directamente la build con nombre **Atlantium** y `#211`–`#219`.

## 2. Operación durante las 2–4 semanas de piloto

- **Alta de prueba:** comprobar flujo de registro con 1 cuenta nueva antes de compartir enlace.
- **Límites Render/Neon:** vigilar arranque en frío de Render, uso de almacenamiento por cuenta (`STORAGE_MAX_USER_MB=500`, `STORAGE_MAX_PROJECT_MB=4096`) y logs sin 5xx ni secretos (`ATL-139`).
- **Métricas mínimas respetuosas con privacidad:** usuarios activos semanales, errores de consola/API, tiempos de carga y uso agregado por apartado (sin contenido privado ni pulsaciones).
- **Plan de rollback:** mantener tag/release anterior accesible, no reutilizar tags retirados y usar `docs/proceso-lanzamiento.md` para frenar descargas o revertir frontend en Vercel si aparece un bug P0.
