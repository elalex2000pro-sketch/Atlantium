# Sistema Visual Reutilizable de Atlantium (Base Fase 3.1B)

Guía operativa breve para extender el lenguaje visual del Dashboard (inspirado en **Notion para macOS**, **NotePlan**, **Craft** e **iOS**) al resto de módulos de Atlantium sin crear tokens ni componentes paralelos.

## 1. Principio rector: espacio de trabajo abierto

- **Lienzo continuo primero:** las secciones principales viven directamente sobre el lienzo y se estructuran mediante tipografía, espacio en blanco y filetes finos (`1 px`), **nunca** encerrando cada bloque en una tarjeta independiente.
- **Superficies agrupadas (`.ws-surface`) solo con justificación funcional:** reservarlas a módulos que unen varias subpiezas interactivas (ej. Calendario + Agenda unificados o barra compacta de Pomodoro). Prohibido anidar tarjetas dentro de tarjetas.

## 2. Colores semánticos y paleta base (`design-tokens.css`)

- **Modo claro (neutro cálido editorial):**
  - Lienzo base: `#fbfbfa` (`--theme-base-root-background: 40 20% 98%`).
  - Barra lateral y superficies suaves: `#f7f6f3` (`--theme-base-root-sidebar: 40 15% 96%`).
  - Superficie agrupada (`.ws-surface`): `rgb(255 255 255 / 0.72)` en Cristal (`#ffffff` en modo Ahorro, `--interface-surface` en Sólido/Fondo).
  - Texto primario `#1f1f1d`, secundario `#5a5955`, apagado `#73726e` (contraste AA garantizado).
- **Modo oscuro (grafito neutro equilibrado, sin negro puro ni tintes violetas):**
  - Lienzo base: `#191919` (`--theme-base-dark-background: 0 0% 10%`).
  - Barra lateral y superficies agrupadas: `#202020` (`--theme-base-dark-card` / `--ws-surface-dark`).
  - Elevación / fila activa: `#262626`–`#292929`.
  - Texto primario `#eeeeec`, secundario `#b4b3af`, apagado `#9f9e9b`.
- **Acento y semánticos:**
  - Marca / selección puntual: `--primary` (`211 76% 48%` claro / `211 84% 56%` oscuro) e isotipo `--ws-brand-mark` (`#2383e2`). Respetar siempre `--primary` personalizado por el usuario.
  - Estados: éxito en esmeralda atenuado (`emerald-600/700` / `emerald-300`), aviso en ámbar (`amber-700` / `amber-300`), urgencia o error en rosa/rojo contenido (`rose-600/700` / `rose-300`).
  - Colores de asignaturas y prioridades reservados a puntos (`6 px`) o barras verticales (`3 px`), nunca como fondos chillones de tarjeta.

## 3. Tipografía

- **Familias:** `--font-body` para interfaz y lectura; `--font-mono` para horas, contadores, duraciones y calificaciones. Respetar `data-typography` (`default`, `system`, `serif`) y `--user-text-scale`.
- **Escala y pesos (400–600, sin 800/900 ni texto degradado):**
  - Título de página (`h1`): `26–30 px`, `font-semibold` (`600`), `leading-[1.15]`, `tracking-[-0.026em]`.
  - Encabezado de sección (`h2`): `15–16 px`, `font-semibold` (`600`), `tracking-[-0.018em]`.
  - Subsección / módulo (`h3`): `14–14.5 px`, `font-semibold` (`600`), `tracking-[-0.015em]`.
  - Cuerpo / fila principal: `13.5–14 px`, `font-medium` (`500`) o `font-normal` (`400`).
  - Metadatos y etiquetas secundarias: `11.5–12.5 px`, `text-muted-foreground`.
- **Reglas estrictas:** *sentence case* en toda la interfaz (prohibido `UPPERCASE` con `tracking` ancho en cabeceras o días de semana) y `tabular-nums` en todas las cifras, relojes, porcentajes y fechas.

## 4. Espaciado y radios (rejilla de 4 px)

- **Márgenes horizontales de página:** `32–48 px` en escritorio (`lg:px-10 xl:px-12`), `16–20 px` en móvil (`px-4 sm:px-5`).
- **Separación entre secciones:** `24–28 px` (`space-y-6 sm:space-y-7`); entre columnas en escritorio: `32–40 px` (`lg:gap-8 xl:gap-10`).
- **Radios anidados coherentes:**
  - Superficies agrupadas (`.ws-surface`, avisos): `10 px` (`--ws-radius-surface`).
  - Controles, filas interactivas y botones (`.ws-row`, `Input`, `Button`): `6–8 px` (`--ws-radius-control: 7px`).
  - Etiquetas compactas y casillas de verificación: `5 px` (`--ws-radius-tag`).

## 5. Separadores, iconografía, controles y listas

- **Separadores:** líneas de `1 px` a baja opacidad (`border-black/[0.06] dark:border-white/[0.07]`), empleadas únicamente para dividir bloques abiertos o filas de lista (`divide-y`).
- **Iconografía:** `lucide-react`, tamaño uniforme `16–16.5 px` (`h-4 w-4`), trazo `1.65–1.85`, heredando `text-muted-foreground` o `text-foreground` sin colores arbitrarios por icono.
- **Botones y campos:**
  - Primario de acción directa: tinta neutra de alto contraste (`bg-[#1f1f1d] text-white dark:bg-[#eeeeec] dark:text-[#191919]`), `h-8`, `rounded-[7px]`, `px-3`.
  - Secundario: borde sutil (`border-black/[0.08] bg-white/60 dark:border-white/[0.09] dark:bg-white/[0.03]`), `h-8`, `rounded-[7px]`.
  - Terciario / icono: sin borde en reposo, `hover:bg-black/[0.045] dark:hover:bg-white/[0.06]`, `rounded-[6px]`.
  - Campos (`Input`): `h-8` o `h-9`, `rounded-[7px]`, anillo `focus-visible:ring-2 focus-visible:ring-ring`.
- **Listas y estados vacíos:** filas abiertas con hover sutil (`.ws-row`), casillas `18×18 px` (`rounded-[5px]`), fechas alineadas a la derecha en `font-mono tabular-nums` sin píldoras grises innecesarias, y estados vacíos breves en una sola línea útil con acción opcional discreta.

## 6. Estados interactivos, animaciones y adaptación móvil

- **Estados obligatorios:** todo control define `hover` neutro de superficie, `focus-visible` con anillo visible para teclado, `active:scale-[0.98]` (o `0.97` en iconos) y `disabled:opacity-50`.
- **Animaciones:**
  - Curva única estándar: `cubic-bezier(0.22, 1, 0.36, 1)` (`--ws-ease-standard`); nivel Ultra usa `--ease-ultra` y `--duration-ultra`.
  - Animar únicamente `opacity`, `transform`, `background-color` y `border-color` (salvo acordeones puntuales con `AnimatePresence` + `exit` definido). Usar `layoutId` en selectores segmentados y días activos.
  - Respetar siempre `motionAllowed(...)`, `data-animations="reduced"`, `prefers-reduced-motion` y `data-performance="efficiency"`, además de los estilos **Cristal**, **Sólido** y **Fondo**.
- **Adaptación móvil (iOS 390 px y 430 px):**
  - Una sola columna en orden de lectura natural, sin comprimir texto por debajo de `11 px` ni provocar scroll horizontal.
  - Objetivos táctiles principales de al menos `44 px` en el contenido (`main`), respetando `safe-area-inset-*`.
  - Cookie flotante en escritorio (`bottom-5 right-5` con holgura inferior en `main`) e integrada como píldora compacta en la cabecera móvil, sin solapar controles ni contenido.
