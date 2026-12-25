# Proceso de lanzamiento de Atlantium

> Estado vigente de referencia: **v1.8.0** (`frontend/package.json`, `desktop/package.json` y `frontend/public/version.json`). El canal público es `elalex2000pro-sketch/Atlantium-Releases`.

1. Tras autorización explícita, preparar un PR con las cinco versiones iguales:
   `frontend/package.json`, `frontend/package-lock.json`, `desktop/package.json`,
   `desktop/package-lock.json` (incluidas las raíces `packages[""]`) y
   `frontend/public/version.json`. No sobrescribir `NEXT_PUBLIC_APP_VERSION` con
   otra versión. En el candidato poner `"enabled": false` en `version.json`: la web
   no debe anunciarlo antes de la aprobación final. La puerta del tag también lo exige.
   Copiar `docs/releases/PLANTILLA.md` a `docs/releases/X.Y.Z.md`:
   de 1 a 8 viñetas en español sencillo, sin nombres de archivos ni detalles
   internos. Conservar los tres apartados (`Novedades`, `Correcciones`, `Avisos`).
2. Ejecutar validación de versiones (`node scripts/release/check.cjs`), tests de
   lanzamiento/actualizador, `typecheck`, `lint`, `build`, `pytest`, `smoke` y
   recorridos afectados. Fusionar solo con CI (4/4) y los dos contextos de Vercel
   verdes (`Vercel – atlantium` y `Vercel – academic-autopilot2-0`). No etiquetar
   un commit de una rama de trabajo.
3. Con autorización para preparar el borrador, crear el tag `vX.Y.Z` sobre `main`
   actual en el repositorio principal `Atlantium`. Solo las etiquetas activan
   `.github/workflows/release-desktop.yml`. El workflow vuelve a comprobar
   versiones/etiqueta, último CI `push` de ese SHA en `main` y ambos contextos
   de Vercel. Un estado ausente, pendiente o fallido detiene el proceso.
4. Actions construye Windows x64 y macOS x64, valida la lista estricta de
   artefactos (`scripts/release/check.cjs --assets`) y crea exclusivamente un
   **BORRADOR** en `elalex2000pro-sketch/Atlantium-Releases` mediante
   `ATLANTIUM_RELEASES_TOKEN`, apuntando a la rama por defecto sin `--verify-tag`.
   Mientras el repositorio principal siga público, también prepara un borrador
   temporal puente para instalaciones antiguas (`<= 1.6.0`). No sustituir assets
   de una release ya publicada.
5. Revisar el borrador y probar la instalación sobre una copia anterior (sesión,
   preferencias, borradores de Office/Cuadernos/Pizarras y PDF locales en IndexedDB).
   Desde **PR #211 (`ATL-099`)**, la app de escritorio usa un actualizador integrado
   con confirmación explícita («Actualizar ahora» / «Más tarde»), progreso real con
   `SHA-512` y verificación de guardados pendientes antes de reiniciar.
   No cambiar `appId`, `nsis.guid`, `userData` ni `persist:academic-autopilot`.
6. Solo después de aprobación final explícita del propietario, publicar el borrador
   como `Latest` en `Atlantium-Releases`. Comprobar de nuevo CI/Vercel/SHA.
7. El workflow genera `version.json` adjunto con las mismas viñetas y el `sizeBytes`
   real del EXE publicado (sin inventar fecha). Tras publicar, actualizar
   `frontend/public/version.json` mediante PR autorizado con `sizeBytes` del asset
   publicado, `publishedAt` real de GitHub y `"enabled": true`. Verificar en la URL
   pública de Vercel (`atlantium.vercel.app` / `academicautopilot.vercel.app`).

## Secreto mínimo para GitHub Actions (`ATLANTIUM_RELEASES_TOKEN`)

1. En GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**,
   crear un token con expiración acotada:
   - **Resource owner**: `elalex2000pro-sketch`
   - **Repository access**: **Only select repositories** → únicamente
     `elalex2000pro-sketch/Atlantium-Releases`.
   - **Repository permissions**: `Contents: Read and write` (`Metadata: Read` automático).
2. En `elalex2000pro-sketch/Atlantium` → **Settings → Secrets and variables → Actions**,
   guardar el token en `ATLANTIUM_RELEASES_TOKEN` (nunca en código, chats ni commits).
3. Tras completar la transición puente y privatizar `Atlantium`, retirar el paso
   temporal del canal antiguo en `.github/workflows/release-desktop.yml` y reducir
   `permissions.contents` del job `publish` a `read`.

## Reversión

Restaurar el despliegue web anterior y el manifiesto correspondiente; retirar la
release defectuosa de las publicaciones públicas para frenar descargas. No mover
ni reutilizar la etiqueta retirada, no borrar datos locales ni desinstalar como
solución. Publicar un parche superior con la corrección tras repetir las
comprobaciones.

## Alcance, firma y limitaciones

- Sin servicios ni dependencias nuevas: usa GitHub Actions existente.
- Firma Authenticode de Windows y firma/notarización Apple Developer de macOS siguen
  sin configurar: validar avisos de SmartScreen/Gatekeeper antes de distribuir.
- En macOS sin firma, `Squirrel.Mac` rechaza el reemplazo automático; la app informa
  y enlaza al `.dmg` oficial.
- Las pruebas físicas nativas de NSIS (Windows) y macOS quedan documentadas en
  `docs/checklist-actualizacion-escritorio.md` (`ATL-038`).
