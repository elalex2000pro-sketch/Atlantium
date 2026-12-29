# Pendientes de limpieza

Se conservan los siguientes candidatos y sus dependencias; esta fase no decide su eliminación (salvo los elementos retirados explícitamente en la limpieza del Bloque 1):

| Candidato | Estado / evidencia |
|---|---|
| `pdf-canvas-viewer.tsx` | **Retirado (Bloque 1):** sin imports entrantes ni dinámicos. El lector activo es `book-reader-view.tsx`. |
| `schedule-planner.tsx` | **Retirado (Bloque 1):** sin imports entrantes ni dinámicos. Las rutas actuales usan `planner-view.tsx`. |
| `office/document-editor.tsx` | **Retirado (Bloque 1):** Tiptap sin entradas activas; CKEditor es el motor actual. |
| `ui/checkbox.tsx` | **Retirado (Bloque 1):** sin consumidores en el repositorio. |
| `@tiptap/*` (5 paquetes) y `@radix-ui/react-tabs` | **Retirados (Bloque 1):** sin uso directo ni dinámico tras eliminar `office/document-editor.tsx`. |
| `date-fns` en `next.config.mjs` | **Retirado (Bloque 1):** figuraba en `optimizePackageImports` sin estar instalado. |
| `.office-find-input` y `.office-find-button` en `writer-editor.css` | **Conservado:** solo aparecen en CSS en la búsqueda estática actual; se mantienen por posible uso en HTML persistido o generación de clases. |
| Parámetro `title` de `exportDocx` | **Conservado:** no se lee actualmente, pero se mantiene la firma pública y sus llamadas. |

El inventario amplio previo continúa en `docs/cleanup-plan.md`.

## Incidencia inicial fuera del refactor

La incidencia histórica de `frontend/tests/office-e2e.cjs:53` («Conflicto de versión» 409 al esperar «Sin conexión» tras restauración/recarga/importación) ya fue diagnosticada y corregida anteriormente: ver `docs/office-409-verificacion.md` y la revisión de guardado/reapertura del PR `#213` (`0b20eca`). Se mantiene únicamente como referencia histórica; en `main` `office-e2e.cjs` exige 0 respuestas 409 no deliberadas.

## Integración musical retirada

Se conserva el respaldo local `respaldo/spotify-antes-retirada` y las antiguas claves de conexión en localStorage; no se borran datos del usuario. No se han encontrado tablas, migraciones, endpoints, variables de entorno de ejemplo ni dependencias de paquete exclusivas de esa integración. Enfoque, audio ambiental, archivos nativos y los puentes compartidos se conservan.
