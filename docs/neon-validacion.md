# Validación de Neon Object Storage · fase 2C

El validador inicia el backend de la rama del PR #100 en bucle local. Usa PostgreSQL 16 desechable y el bucket privado `atlantium-testing-files` de `atlantium-testing` en `eu-central-1`. El endpoint identifica una rama de Neon, por lo que hay que copiar específicamente el de la rama de pruebas. Usa la pareja existente con alcance `storage:write`, que incluye lectura. [Documentación de Neon sobre endpoints y credenciales](https://neon.com/docs/storage/get-started)

## Ejecutar en Windows con PowerShell

Abre PowerShell 7 con `pwsh -NoProfile` en la raíz del worktree actualizado del PR #100. Inicia Docker Desktop en modo de contenedores Linux y comprueba que `py -3.11` esté disponible. Los comandos seleccionan explícitamente el contexto local `desktop-linux`. Estos comandos usan el puerto local `15432` y una base vacía. Si ese puerto está ocupado, cambia el puerto del host tanto en `-p` como en `--pg-port`.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$DockerContext = 'desktop-linux'
$RunId = [Guid]::NewGuid().ToString('N')
$PgContainer = "atlantium-neon-pg-$RunId"
$Report = Join-Path $env:TEMP "atlantium-neon-$RunId.json"
$Venv = Join-Path $env:TEMP 'Atlantium-Neon-venv'
py -3.11 -m venv $Venv
if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el entorno de Python' }
$Python = Join-Path $Venv 'Scripts\python.exe'
& $Python -m pip install -r backend/requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Falló la instalación de requisitos' }

docker --context $DockerContext run --rm -d --name $PgContainer -p '127.0.0.1:15432:5432' `
  -e POSTGRES_DB=atlantium_neon_validation -e POSTGRES_USER=atlantium_validation `
  -e POSTGRES_PASSWORD=validation-only-local postgres:16 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar PostgreSQL 16' }

try {
  $Ready = $false
  for ($i = 0; $i -lt 45; $i++) {
    docker --context $DockerContext exec $PgContainer pg_isready -h 127.0.0.1 -U atlantium_validation -d atlantium_neon_validation | Out-Null
    if ($LASTEXITCODE -eq 0) { $Ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $Ready) { throw 'PostgreSQL no está listo' }

  $env:NEON_TEST_S3_ENDPOINT = Read-Host 'Endpoint HTTPS de la rama de atlantium-testing'
  $env:NEON_TEST_S3_ACCESS_KEY_ID = [System.Net.NetworkCredential]::new('',
    (Read-Host 'Access Key ID de pruebas' -AsSecureString)).Password
  $env:NEON_TEST_S3_SECRET_ACCESS_KEY = [System.Net.NetworkCredential]::new('',
    (Read-Host 'Secret Access Key de pruebas' -AsSecureString)).Password

  & $Python backend/scripts/validate_neon_storage.py --pg-port 15432 --report $Report
  if ($LASTEXITCODE -ne 0) { throw "La validación falló. Informe local en $Report" }
  Write-Host "Informe local en $Report"
} finally {
  Remove-Item Env:NEON_TEST_S3_ENDPOINT, Env:NEON_TEST_S3_ACCESS_KEY_ID, Env:NEON_TEST_S3_SECRET_ACCESS_KEY -ErrorAction SilentlyContinue
  docker --context $DockerContext stop $PgContainer | Out-Null
}
```

Introduce los secretos solamente en los campos enmascarados de PowerShell. Se pasan en memoria al proceso hijo y se eliminan del entorno de la sesión en `finally`. El informe JSON contiene el prefijo, los resultados y las métricas. Mantén las claves fuera del chat, los argumentos, `.env`, Git y el informe.

## Qué mide y qué borra

- Prueba subida directa, descargas por streaming con SHA-256, rechazo de lectura anónima, permisos de un documento privado y de un aula, multipart visible en S3, reanudación tras reiniciar el proceso, finalización idempotente y cancelación. Arranca luego otro proceso en modo local con la misma base y verifica lecturas S3, escritura local y borrado en ambos backends.
- Lanza 1, 5 y 10 usuarios simultáneos sobre archivos de 512 KiB. Registra p50, p95 y máximo para subida, descarga y primer bloque visible de 64 KiB. `quota_lock_sql_ms_per_request` suma el tiempo de las llamadas `pg_advisory_xact_lock` y su ida y vuelta a PostgreSQL. Quedan fuera el tiempo de conseguir conexión y el bloqueo posterior de la fila del usuario. La memoria es RSS del proceso backend en MiB, antes de cada cohorte y durante la cohorte, con muestras cada 50 ms. Cada nivel es una sola cohorte y PostgreSQL se ejecuta en local.
- Usa 21 MiB nominales de subida y 26 MiB de descarga S3, con hasta 13 MiB de archivos y partes simultáneos. Los reintentos acotados del cliente pueden aumentar la transferencia. La cuota del proyecto se fija en 32 MiB para la base aislada.
- Antes de escribir verifica que `atlantium-validation/<id>/` está vacío. El script comprueba que las peticiones se limiten a ese prefijo y al bucket de pruebas. Al terminar o fallar, detiene su backend, cancela sus partes y elimina sus objetos. Exige inventario vacío para marcar `cleanup=verified`. Si se mata el proceso o falla la limpieza, conserva el prefijo mostrado al iniciar y revisa solo ese prefijo en el bucket de pruebas.

El parámetro `--emulator-port` permite un ensayo Linux o Windows contra S3 en `127.0.0.1`, con el mismo bucket previamente creado y las credenciales ficticias `atlantium-emulator` y `validation-only-local`. El informe identifica ese ensayo como `s3-emulator`. La aceptación de Neon requiere un informe con `target=neon-s3`, `result=passed` y `cleanup=verified`.
