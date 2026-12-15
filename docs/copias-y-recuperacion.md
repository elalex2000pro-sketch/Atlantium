# Copias de seguridad cifradas y prueba de recuperación (Fase 4)

Esta guía complementa `docs/storage-recuperacion.md` con el procedimiento operativo para copias externas cifradas de **MiiBoo**, política de retención, simulacro de recuperación aislado y checklist de validación real (`ATL-049`).

---

## 1. Política de retención recomendada

| Frecuencia | Retención | Alcance |
|---|---|---|
| Diaria | 7 días (`--keep-days 7`) | Volcado PostgreSQL (`pg_dump --format=custom`) + objetos sincronizados del bucket `atlantium-files` |
| Semanal (domingos) | 4 semanas (`--keep-days 28`) | Copia completa cifrada fuera de Neon/Render |
| Mensual (día 1) | 3 meses (`--keep-days 90`) | Copia de archivo cifrada en almacenamiento externo separado |

> **Regla de privacidad:** los volcados y archivos de respaldo **nunca** se suben al repositorio Git ni a logs. La clave de cifrado (`BACKUP_ENCRYPTION_PASSPHRASE`) se guarda solo en un gestor de contraseñas o secreto de entorno autorizado.

---

## 2. Cómo crear una copia cifrada (`AES-256-GCM`)

La utilidad `scripts/backup/encrypted_backup.py` empaqueta el volcado de BD y los archivos junto con un `manifest.json` de huellas `SHA-256` y los cifra con **AES-256-GCM** (`PBKDF2-HMAC-SHA256`, 310 000 iteraciones).

```bash
export BACKUP_ENCRYPTION_PASSPHRASE="<clave-larga-segura>"

python3 scripts/backup/encrypted_backup.py create \
  --database-url "$DATABASE_URL" \
  --files-dir /ruta/espejo-s3-atlantium-files \
  --output /ruta/respaldos/$(date -u +%Y-%m-%d).miiboo-backup.enc \
  --keep-days 7
```

Para sincronizar previamente los objetos del bucket S3 (`atlantium-files`) a un directorio espejo incremental local (sin borrar objetos de forma destructiva):

```bash
aws s3 sync "s3://${S3_BUCKET}" /ruta/espejo-s3-atlantium-files --endpoint-url "${S3_ENDPOINT_URL}"
```

---

## 3. Verificación y simulacro de recuperación aislado

### Verificación rápida sin tocar ningún entorno
```bash
python3 scripts/backup/encrypted_backup.py verify \
  --backup /ruta/respaldos/2026-12-15.miiboo-backup.enc
```

### Simulacro completo de restauración (entorno aislado, nunca contra producción)
```bash
python3 scripts/backup/encrypted_backup.py restore-drill \
  --backup /ruta/respaldos/2026-12-15.miiboo-backup.enc \
  --target-dir /tmp/miiboo-simulacro-restore
```

Pasos posteriores del simulacro con PostgreSQL aislado:
1. Restaurar `/tmp/miiboo-simulacro-restore/database.dump` en una base PostgreSQL de pruebas vacía con `pg_restore --no-owner --dbname "$TEST_DATABASE_URL"`.
2. Ejecutar `alembic upgrade head` en `backend/` contra `$TEST_DATABASE_URL`.
3. Verificar recuentos por tabla, acceso con cuenta de prueba y rechazo de lectura entre cuentas distintas.
4. Eliminar `/tmp/miiboo-simulacro-restore` al finalizar.

---

## 4. Checklist de validación manual en entorno real (`ATL-049`)

- [ ] **Centro de datos (`ATL-016`):** abrir `Ajustes → Cuenta → Centro de datos`, verificar contadores en la nube, barra de cuota y descarga de `miiboo-mis-datos.json` (confirmar que no incluye contraseñas ni claves).
- [ ] **Copia local `.zip` en Windows/Electron:** exportar Biblioteca PDF + anotaciones desde `Ajustes → Cuenta → Almacenamiento local` y restaurar en una cuenta sintética de prueba.
- [ ] **Borrado definitivo en Windows/Electron (`ATL-051`):** eliminar una cuenta sintética y comprobar que al reabrir Electron no reaparecen datos ni sugerencias de recuperación de esa cuenta.
- [ ] **Producción (Render + Neon):** comprobar revisión actual de Alembic (`alembic current`) y ejecutar la primera copia externa cifrada + `verify`.
