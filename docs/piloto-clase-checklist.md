# Checklist de preparación del piloto de clase (`ATL-056`)

Ver también la [auditoría del piloto](auditoria-piloto.md).

Fecha: 29/12/2026
Alcance: piloto controlado de **~20 compañeros** (registro libre, sin códigos ni correo institucional obligatorio).

## 1. Puertas técnicas obligatorias antes de invitar alumnos

### Privacidad, datos y recuperación (P0)
- [x] `ATL-051` — Aviso de privacidad y borrado definitivo de cuenta propia (`Completado confirmado`).
- [x] `ATL-131` — Neon Object Storage activo (`Completado confirmado`).
- [x] `ATL-141` / `ATL-142` / `ATL-143` — Aislamiento por cuenta, protección de subrayados y ciclo del lector (`Completado confirmado`).
- [ ] `ATL-044` — Validar descarga de PDF grandes (> 50–200 MB) y consumo de RAM en Render alojado.
- [ ] `ATL-049` — Completar checklist manual de copias cifradas/restauración (`#209`) y migraciones `0028`/`0029` en producción.
- [ ] `ATL-136` — Validar recuperación de borradores de Cuadernos en uso real.
- [x] `#201` — Verificados permisos, expulsión y reingreso en Aulas con **2 cuentas de prueba autorizadas** en entorno aislado.

### Producto y canal de feedback
- [x] `ATL-095` — Botón discreto de reporte de fallos (`POST /api/v1/feedback`, fusionado).
- [x] `ATL-096` — PR `#222` fusionado (preguntas emergentes opcionales con cooldown 7d/14d y opt-out).
- [x] Panel de administración integrado (`/admin`) — PR `#227` fusionado (cuentas, mantenimiento, encuestas emergentes al entrar, reportes/comunicados, analítica agregada sin contenido privado ni pulsaciones y 2FA TOTP activado en producción).
- [ ] `ATL-097` — Revisión visual final de primer uso y métricas mínimas agregadas (sin vigilancia individual ni pulsaciones).
- [x] `ATL-082` — PR `#223` fusionado (evita solicitud automática de notificaciones sin gesto explícito).
- [x] `ATL-004` — PR `#221` fusionado (compañeros trabajando en cada tarea).

### Calidad visual, móvil y escritorio
- [ ] Confirmar revisión visual tras PR `#219` (auditoría visual completa, tokens grafito y navegación), `#215`/`#216` (Ajustes) y `#236` (limpieza y refactorización bloques 1–4).
- [ ] Validar `#212` (Agenda/exportación móvil) y `#213` (Academic Office) en Safari y un móvil físico.
- [ ] `ATL-038` / `#211` — Validar actualización directa (`1.8.0 → 1.9.0`) y reinstalación NSIS en Windows real (ver `docs/checklist-actualizacion-escritorio.md`).

### Documentación y marca
- [x] PR `#220` fusionado (`ATL-057`, `ATL-059`).
- [x] PR `#224` fusionado (`ATL-037`, instalador `Atlantium-Setup.exe` + copia compatible).
- [x] PR `#225` fusionado (`ATL-140`, evaluación técnica y de licencia de PdfCraft) y PR `#226` (checklists).
- [x] PR `#231` (estilos/SW), `#232` (manifiesto `v1.9.0`), `#233` (icono F2.2 · Zafiro Glow y preparación `v1.9.1`), `#234` (web oficial en `website/`) y `#236` (optimización y limpieza integral) fusionados en `main`.
- [x] Release **`v1.9.0`** publicado como `Latest` en `Atlantium-Releases` (`2026-12-28T03:36:50Z`).
- [ ] Release **`v1.9.1`** (nuevo icono F2.2): preparado en `frontend/public/version.json` con `"enabled": false`; pendiente de compilar/publicar en `Atlantium-Releases` si se desea activar el aviso.

## 2. Operación durante las 2–4 semanas de piloto

- **Alta de prueba:** comprobar flujo de registro con 1 cuenta nueva antes de compartir enlace.
- **Límites Render/Neon:** vigilar arranque en frío de Render, uso de almacenamiento por cuenta (`STORAGE_MAX_USER_MB=500`, `STORAGE_MAX_PROJECT_MB=4096`) y logs sin 5xx ni secretos (`ATL-139`).
- **Métricas mínimas respetuosas con privacidad:** usuarios activos semanales, errores de consola/API, tiempos de carga y uso agregado por apartado (sin contenido privado ni pulsaciones).
- **Plan de rollback:** mantener tag/release anterior accesible, no reutilizar tags retirados y usar `docs/proceso-lanzamiento.md` para frenar descargas o revertir frontend en Vercel si aparece un bug P0.
