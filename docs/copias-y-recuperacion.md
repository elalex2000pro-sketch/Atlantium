# Copias cifradas y simulacro de recuperación

Esta guía cubre el respaldo de base de datos y archivos del servidor. Para recuperar archivos heredados de un volumen anterior, consulta [Recuperación de archivos](storage-recuperacion.md).

## Preparar una copia coherente

1. Pausa escrituras, subidas y tareas de limpieza mientras preparas los orígenes y creas la copia. Usa volúmenes o espejos de solo lectura y un directorio de salida separado. PostgreSQL comparte una instantánea entre el inventario y `pg_dump`. La base y el almacenamiento siguen siendo sistemas independientes.
2. Prepara el origen local con la estructura de `FILES_DIR`. Para cada bucket S3 referenciado, prepara un espejo bajo `<raíz>/<bucket>/<clave>`. Un cambio en el backend de escritura puede dejar objetos repartidos entre disco y S3.
3. Los archivos declarados por la base deben existir y tener el tamaño registrado. El respaldo omite archivos sin referencia. Una base con el esquema de Atlantium y sin archivos declarados permite una copia sin directorios. Una ruta indicada en la configuración debe ser accesible aunque el inventario esté vacío.
4. Si necesitas detectar corrupción previa a la copia, proporciona huellas SHA-256 de origen tomadas de un inventario confiable. No regeneres las huellas a partir del mismo espejo que pretendes comprobar. Sin esas huellas, la base permite validar existencia y tamaño y la copia protege los bytes archivados. Una alteración previa que conserve el tamaño puede pasar inadvertida. Los ETag de S3 no ofrecen una huella SHA-256 uniforme.

Para preparar un espejo en una intervención autorizada, repite el paso para cada bucket referenciado sin borrar objetos:

```bash
aws s3 sync "s3://${S3_BUCKET}" "/ruta/espejo/${S3_BUCKET}" --endpoint-url "${S3_ENDPOINT_URL}"
```

| Origen | Qué incluye y qué requiere |
| --- | --- |
| PostgreSQL y SQLite | PostgreSQL genera un volcado lógico en formato custom. SQLite usa su copia en línea y comprueba la integridad del fichero. El inventario requiere las tablas de documentos, adjuntos de Chat, archivos de entregas y sesiones de subida. Los cuadernos, las versiones de Office del servidor y otras filas se conservan en el volcado. |
| Disco local y rutas heredadas | Incluye documentos, adjuntos de Chat y entregas referenciados. Si hay una subida local activa con bytes recibidos, exige el `.part` del tamaño confirmado. Finaliza o reconcilia subidas interrumpidas si su fichero temporal ya no está. |
| S3 privado | Usa el espejo por bucket y conserva los objetos bajo `s3/<bucket>/<clave>` en la extracción. Finaliza o cancela subidas multipart con bytes pendientes antes de copiar. La utilidad no se conecta a S3 ni restaura configuración, credenciales, versiones históricas o partes sin publicar. |
| Navegador y Electron | Biblioteca PDF en IndexedDB, anotaciones, borradores y archivos solo locales requieren sus propias exportaciones o copias del perfil. Usa la copia ZIP de Biblioteca donde corresponda. |

## Crear y verificar

Ejecuta la utilidad con el entorno Python del backend. Para PostgreSQL se requiere un `pg_dump` compatible con el servidor. Guarda `BACKUP_ENCRYPTION_PASSPHRASE` en un gestor de secretos autorizado. Mantén fuera de Git y de los logs los volcados, directorios de archivos, manifiestos y claves.

```bash
python3 scripts/backup/encrypted_backup.py create \
  --database-url "$DATABASE_URL" \
  --files-dir /ruta/archivos-locales \
  --s3-mirror-dir /ruta/espejo \
  --output "/ruta/respaldos/$(date -u +%Y-%m-%d).atlantium-backup.enc" \
  --keep-days 7
```

Omite el directorio de un backend si el inventario no tiene archivos de ese backend. Para SQLite usa `--sqlite-path` en lugar de `--database-url`. `--source-checksums` acepta un JSON de huellas SHA-256 hexadecimales en minúsculas, una por cada ruta del inventario (`files/<ruta>` o `s3/<bucket>/<clave>`).

El formato 2 cifra la base, el inventario y los archivos con AES-256-GCM y PBKDF2-HMAC-SHA256. Relee la copia temporal y comprueba los tamaños, las huellas y la cobertura antes de publicarla con un reemplazo atómico. La retención se aplica únicamente después de publicar correctamente (incluye también copias heredadas `*.miiboo-backup.enc`). Usa directorios de salida distintos para la retención diaria (7 días), semanal (28 días) y mensual (90 días).

```bash
python3 scripts/backup/encrypted_backup.py verify --backup /ruta/respaldos/copia.atlantium-backup.enc
```

Para automatizar la aceptación de una copia completa, exige salida 0 y `document_coverage: "verified"`. Revisa `source_unverified_files` para saber cuántos archivos carecían de huella previa. Las copias del formato 1 pueden verificarse y extraerse. Informan `document_coverage: "legacy_unverified"`, porque solo se pueden comprobar los elementos declarados en su manifiesto.

El archivo comprimido y el cifrado se procesan en memoria. Dimensiona la RAM y el espacio temporal antes de copiar volúmenes grandes. Los fallos devuelven un código distinto de cero y las causas se informan sin rutas de estudiantes ni credenciales.

## Ensayar una recuperación aislada

Usa solo una base y archivos sintéticos en un entorno desechable. El destino debe estar vacío o no existir:

```bash
python3 scripts/backup/encrypted_backup.py restore-drill \
  --backup /ruta/respaldos/copia.atlantium-backup.enc \
  --target-dir /ruta/temporal/atlantium-simulacro
```

1. Restaura `database.dump` con `pg_restore --exit-on-error --no-owner --dbname "$TEST_DATABASE_URL"` en una base PostgreSQL vacía de pruebas. Ejecuta `alembic upgrade head` contra esa base. Para SQLite usa el fichero `database.sqlite` extraído.
2. Usa `files/` como raíz local de pruebas. Si el respaldo incluye S3, restaura cada árbol de `s3/` en su bucket de pruebas correspondiente y ajusta la configuración y las referencias únicamente en la copia aislada si cambian los nombres de los buckets.
3. Comprueba los recuentos, el inicio de sesión, acceso autorizado y rechazo entre cuentas, la lectura de archivos y sus SHA-256. El código de salida del simulacro de extracción acredita el archivo cifrado. Verifica además la lectura de los datos en una instancia restaurada.
4. Elimina la instancia desechable y los artefactos de prueba. En ATL-049 sigue pendiente el simulacro con almacenamiento privado alojado autorizado y la verificación de la copia local de Biblioteca en Windows/Electron.

## Comprobaciones manuales de ATL-049

- Centro de datos (ATL-016). Verificar contadores, cuota y exportación de cuenta, sin claves ni contraseñas en el JSON.
- Biblioteca en Windows/Electron. Exportar y restaurar el ZIP con PDF y anotaciones en un perfil de prueba.
- Borrado de cuenta (ATL-051). En Windows/Electron, comprobar con una cuenta ficticia que el perfil anterior deja de ofrecer datos y sugerencias de recuperación.
- Operación real. La verificación de la revisión de Alembic y de una copia externa real requiere una intervención aparte y autorizada.
