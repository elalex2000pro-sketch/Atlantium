# Recuperación de archivos anteriores a la fase 2B

Ensayar el procedimiento con PostgreSQL 16, un directorio temporal y archivos ficticios. Preparar el inventario y los respaldos reales en una intervención autorizada antes del despliegue. Mantener `STORAGE_BACKEND=local` durante la recuperación.

## Capturar una copia coherente

1. Registrar el SHA desplegado, la revisión de Alembic y el valor efectivo de `FILES_DIR` en cada instancia de la API. Incluir volúmenes persistentes, copias históricas y hosts que puedan conservar archivos en un disco efímero. Localizar los directorios raíz originales y conservar la estructura de subdirectorios.
2. Durante una ventana de mantenimiento, pausar escrituras y trabajadores antes de capturar un respaldo de PostgreSQL y un snapshot o archivo de cada directorio. Etiquetar las copias con fecha UTC y origen. Guardarlas cifradas y comprobar que pueden leerse. Mantener los nombres, las rutas y el contenido de alumnos fuera de los logs y del repositorio.
3. En una copia restaurada de la base, inventariar claves, tamaños y estados. Consultar `storage_backend`, `storage_bucket` y `storage_key` cuando existan. Las filas anteriores a esos campos corresponden a disco local.

| Tabla | Ruta heredada | Tamaño | Alcance |
| --- | --- | --- | --- |
| `documents` | `storage_path` | `size_bytes` | Documentos privados y compartidos, libros y salidas de Studio |
| `chat_messages` | `attachment_path` | `attachment_size` | Adjuntos de mensajes, omitir rutas nulas |
| `class_work_files` | `storage_path` | `size` | Archivos de entregas |
| `upload_sessions` | `storage_path` | `received_bytes` | Sesiones locales pendientes, fichero temporal con sufijo `.part` |

## Reconstruir y comprobar

1. Montar las copias en solo lectura. En un volumen de destino vacío, copiar únicamente rutas relativas válidas. Convertir separadores heredados de Windows a `/` y resolverlos dentro de la raíz. Rechazar rutas absolutas, segmentos `..` y enlaces simbólicos en el origen o destino.
2. Comparar el tamaño y SHA-256 de cada candidato. Si varias copias discrepan, conservarlas por separado y comprobar su origen y su fecha frente al respaldo de la base. Registrar faltantes, tamaños distintos y conflictos para revisión. Si un disco efímero ya se perdió, se necesita otra copia o una nueva subida del propietario.
3. Restaurar los archivos verificados bajo las rutas originales, con acceso limitado a la cuenta de ejecución. Conservar `.part` solo si la sesión sigue pendiente y la longitud coincide con su progreso confirmado. Restaurar el objeto completo desde una copia verificada cuando exista evidencia de que se finalizó y la sesión lo identifica.
4. En la copia aislada, ejecutar `alembic upgrade head` desde `0033_gemini_timestamp_defaults`. Confirmar lecturas de documentos antiguos, adjuntos, entregas, libros, cuadernos y salidas de Studio con cuentas ficticias equivalentes. Validar acceso autorizado, rechazo de terceros y respuesta de archivo ausente. Comparar los recuentos y conservar el inventario de recuperación junto al respaldo.

## Activación y reversión

- Antes de intervenir el destino, resolver faltantes críticos, revisar el inventario y confirmar que el volumen recuperado será persistente para cada réplica. Conservar los respaldos originales intactos. Conservar los permisos de la base durante la restauración.
- Si se ensaya S3 con una cuenta autorizada de pruebas, usar un bucket dedicado. Comprobar SigV4, multipart, lectura tras cambiar a local y la cola `storage_cleanup` durante cortes de red. Verificar límites de latencia, reintentos, concurrencia, espacio temporal y disponibilidad de archivos antiguos.
- Si se necesita volver a escribir en disco después de incorporar objetos S3, usar `STORAGE_BACKEND=local` con las credenciales, el endpoint y los buckets de lectura todavía disponibles. Los registros anteriores determinan dónde se leen los objetos. Conservar `0035_storage_consumers` y una versión de la API compatible mientras existan objetos S3 o trabajos pendientes en la cola.
- La cola conserva trabajos tras fallos transitorios y se reintenta cada cinco minutos con el scheduler activo. Revisar la antigüedad de los trabajos y la capacidad del volumen. Para un inventario de objetos no referenciados, conservar evidencias de la copia y comprobar trabajos pendientes y sesiones activas antes de autorizar una eliminación.
