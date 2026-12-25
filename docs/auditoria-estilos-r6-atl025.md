# Auditoría de estilos extra R6 (`ATL-025`)

Fecha: 25/12/2026  
Referencia de código: `main` (`9162b05`, tras PR `#215` y `#219`)

## Estado actual comprobado

1. **Estilos de interfaz (`frontend/src/components/settings/interface-style-picker.tsx`):**
   - Ya existen 3 estilos completos: **`Cristal`**, **`Sólido`** y **`Fondo`** (con previsualización y sugerencia automática de `Sólido` cuando el sistema pide transparencia o movimiento reducidos).
2. **Colores de acento y tipografías (`frontend/src/components/settings/appearance-preferences.tsx`):**
   - 6 acentos integrados (`Azul`, `Índigo`, `Esmeralda`, `Ámbar`, `Rosa`, `Grafito`) más selector de color hexadecimal personalizado (`<input type="color">`).
   - 4 tipografías (`Predeterminada`, `Sistema`, `Georgia`, `FreeSans` alojada localmente).
3. **Alcance antiguo obsoleto:**
   - La parte original de `ATL-025` que mencionaba *«fondo configurable en IA Studio»* ya no aplica porque **IA Studio y Cookie fueron retirados** del producto activo.
4. **Dirección de producto reciente:**
   - El **PR `#215`** simplificó Ajustes (de 19 a 7 controles visibles en `General`).
   - El **PR `#219`** consolidó la paleta grafito y los tokens visuales (`--ws-border`).

## Recomendación

**Conservar `ATL-025` en Reserva / mover a Histórico** sin añadir nuevos estilos en Ajustes en este momento. La cobertura actual (`Cristal` / `Sólido` / `Fondo` + 6 acentos + color libre + 4 fuentes) cubre la personalización esencial sin recargar la interfaz ni degradar el rendimiento.
