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

`frontend/tests/office-e2e.cjs:53` falla antes y después de esta fase al esperar «Sin conexión». La inspección inicial mostró «Conflicto de versión» (409) tras su secuencia de restauración/recarga/importación, antes de bloquear peticiones. Ni el test ni `use-office-storage.ts` se modifican para ocultarlo. Requiere una tarea funcional de diagnóstico de concurrencia independiente; no se cambia el comportamiento en esta limpieza.

## Integración musical retirada

Se conserva el respaldo local `respaldo/spotify-antes-retirada` y las antiguas claves de conexión en localStorage; no se borran datos del usuario. No se han encontrado tablas, migraciones, endpoints, variables de entorno de ejemplo ni dependencias de paquete exclusivas de esa integración. Enfoque, audio ambiental, archivos nativos y los puentes compartidos se conservan.
