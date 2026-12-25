# Evaluación técnica de PdfCraft (`ATL-140`)

Fecha: 25/12/2026  
Repositorio evaluado: [`storytold/pdfcraft`](https://github.com/storytold/pdfcraft)  
Referencia consultada: API pública de GitHub (`pushed_at: 2026-12-25T02:34:39Z`, ~24 393 estrellas, ~170 MB de repositorio).

## 1. Licenciamiento y restricciones legales

- **Código fuente:** licencia dual **Apache-2.0 / MIT** (`LICENSE-APACHE`, `LICENSE-MIT`, `LICENSES.toml`, `NOTICE`). Compatible con redistribución comercial/educativa manteniendo atribución.
- **Marca y logotipos (`docs/brand/`, `LICENSE-brand.txt`):** **no son open source**. El proyecto exige eliminar el nombre y logotipos de ArtCraft/PdfCraft en forks o integraciones modificadas.
- **Tipografías y terceros:** cada recurso está inventariado en `ATTRIBUTION.md` / `LICENSES.toml` (por ejemplo, licencias de `ICU4X`). Una integración real exige revisar e incorporar los avisos en `docs/LICENSES.md`.

## 2. Arquitectura y viabilidad web (`apps/pdfcraft-web`)

- PdfCraft está escrito en **Rust puro** con interfaz `egui` / `eframe` (`apps/pdfcraft`, `apps/pdfcraft-cli`, `apps/pdfcraft-ocr-worker`, `apps/pdfcraft-web`).
- Existe un objetivo **WebAssembly (`wasm32`)** en `apps/pdfcraft-web`:
  - Compila mediante `trunk build --release` (requiere **Rust 1.95+** y `trunk`).
  - Renderiza sobre canvas con `eframe` + **`glow` (WebGL)** y `accesskit`.
  - Expone mensajes al host mediante `craft-web-api` / `craft-web-host` (fijados por `git rev` en `storytold/craft-libs`) y `window.pdfcraft`.
- **Artefactos de release:** la release nightly consultada (`v0.23.2-nightly.20261224`) solo publica binarios nativos (106–178 MB por plataforma); **no publica un bundle web WASM listo para descargar**.

## 3. Riesgos de integración en Atlantium

| Dimensión | Evaluación | Riesgo |
|---|---|---|
| **Coherencia visual** | UI propia `egui` en canvas WebGL, distinta a Liquid Glass / Tailwind y tema grafito (`#219`). | Alto |
| **Compilación y CI/CD** | Exige toolchain Rust 1.95 + `trunk` y dependencias git externas (`craft-libs`) fuera de npm/Next.js. | Alto |
| **Rendimiento en equipos modestos** | WebGL + binario WASM pesado + carga de PDF en memoria del runtime Rust; potencial regresión frente al lector actual virtualizado (`AUD-08`). | Medio-Alto |
| **Datos locales (IndexedDB)** | Requeriría un puente JS ↔ `window.pdfcraft` para leer y guardar blobs en IndexedDB sin duplicar copias ni perder anotaciones (`AUD-07`). | Alto |
| **Móvil y accesibilidad táctil** | `egui` en WebGL suele ofrecer peor ergonomía móvil, zoom táctil y selección nativa de texto que HTML/PDF.js. | Medio-Alto |
| **Cobertura del lector actual** | El lector local actual ya es rápido, virtualizado, funciona offline y conserva subrayados/notas protegidos por cuenta (`AUD-04`, `AUD-07`, `AUD-08`). | Bajo riesgo mantenerlo |

## 4. Recomendación

**Aplazar la integración y no modificar el lector PDF protegido antes del piloto.**

Si en una fase posterior al piloto se necesitan funciones reales de edición estructural de PDF (combinar, dividir, reordenar páginas, editar metadatos):
1. Valorar primero librerías JS ligeras (p. ej., `pdf-lib` para manipular páginas/metadatos en local manteniendo la UI Liquid Glass actual).
2. Solo considerar un prototipo aislado de `pdfcraft-web` en una ruta diferida (`/documents/pdf-editor`) si se acepta mantener el build Rust/WASM separado y se mide el peso comprimido real, RAM en equipos modestos y puente seguro con IndexedDB.
