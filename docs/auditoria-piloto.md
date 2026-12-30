# Atlantium antes del piloto

**Decisión provisional.** Mantener el registro libre. Antes de invitar a la clase, comprobar en una copia autorizada la disponibilidad de los archivos históricos y observar a cinco estudiantes con la versión candidata. La auditoría local usa alumnado ficticio. Ninguna prueba envía invitaciones ni publica versiones.

## Resultados locales

Pasaron los 25 grupos de navegador, con 292 comprobaciones registradas y 27 rutas recorridas. El resultado combina las últimas ejecuciones de cada grupo tras repetir fallos. El inventario contiene 1.395 definiciones de controles. Se registraron 795 activaciones distintas (57,0 %), 342 controles visibles sin activación registrada, 7 deshabilitados y 251 sin observar.

Por resultado técnico hay 796 controles con una acción superada, 20 bloqueados y 579 pendientes. La diferencia de una unidad corresponde a un control de la paleta de comandos con una acción de Playwright completada sin evento de activación registrado. En auditoria.html se puede filtrar por resultado, estado, ruta o archivo para retomar la revisión. Priorizar las acciones que guardan o eliminan datos y las que cambian de cuenta.

Pasaron además 134 pruebas del frontend, 35 de escritorio y lanzamiento, 275 del backend y 20 con PostgreSQL. Se verificaron compilación, tipos, lint y migraciones. Los resultados son locales y no acreditan la disponibilidad para cien alumnos simultáneos.

## Qué se ha corregido

| Prioridad | Situación observada | Cambio y forma de comprobarlo |
|---|---|---|
| P1 | Inicio comprimía el saludo a 1024 px | Reorganización de la cabecera y el examen. La matriz comprueba altura, anchura, solapamientos y posición de la primera tarea. |
| P1 | Recientes y Ctrl+K podían cambiar de apunte al abrir Documentos | Selección por identificador, gestión del historial y protección del borrador. Abrir un apunte distinto del primero, editar y retroceder. |
| P1 | Crear cuaderno desde Inicio solo llevaba al listado | El selector de plantillas se abre una vez. Cancelar y recargar debe dejar la lista intacta. |
| P1 | El nombre nuevo del instalador daba un 404 en la versión publicada consultada | Resolver el archivo disponible mediante los metadatos de la publicación, mostrar su versión y ofrecer el enlace oficial si falla la consulta. |
| P1 | La etiqueta de copia completa prometía más que el JSON | Especificar qué datos se exportan y qué contenidos requieren una copia aparte, también antes de eliminar la cuenta. |
| P1 | Administración podía conservar un motivo y la confirmación de borrado al cambiar de alumno | Limpiar el formulario al seleccionar, ocultar los datos anteriores durante la carga e ignorar respuestas tardías. |
| P2 | Selectores, menú de herramientas y calculadora se salían en móvil | Controles adaptables y panel desplazable. Comprobar límites de pantalla en teléfonos pequeños. |
| P2 | Se podía salir con Tab del diálogo de reportes | Gestión compartida del foco, cierre con Escape, retorno al disparador y reintento sin perder texto. |
| P2 | La calculadora no reutilizaba exponentes y daba un resultado numérico para una tangente indefinida | Pruebas de notación científica, coma decimal, ángulos, teclado, historial y errores de copia. |

## Doce perspectivas de uso

Los perfiles simulan objetivos concretos. Los resultados del navegador están en el informe. La interpretación de claridad y calidad visual necesita contraste con usuarios reales.

| Perfil | Recorrido y evidencia | Qué observar con alumnos |
|---|---|---|
| Primer uso | Alta, privacidad y preferencias en first-session | Entiende el primer paso sin indicaciones |
| Desorganizado | Capturar una tarea desde Ctrl+K, editarla y verla en Planificador | Encuentra la tarea al volver |
| Exigente | Lectura, anotaciones, tarjetas, Office y versiones | Completa un ciclo de estudio sin perder material |
| Impaciente | Doble pulsación, búsqueda con datos antiguos y cambio rápido de cuenta | Percibe el guardado y evita repetir envíos |
| Con poca experiencia técnica | Exportación, recuperación, avisos y descarga de escritorio | Puede explicar qué se conserva |
| Solo móvil | Matriz de anchuras, horario, herramientas y menús | Alcanza acciones con teclado virtual abierto |
| Trabajo en grupo | Dos cuentas, mensajes, tareas, expulsión y reingreso | Distingue contenido privado y compartido |
| Accesibilidad | Teclado, foco, ampliación de texto y movimiento reducido | Pendiente validar lector de pantalla y contraste sobre fondos reales |
| Diseño | Comparar Inicio, Biblioteca y Documentos en ambas densidades y temas | Coherencia de jerarquía, espaciado y títulos largos |
| Ingeniería | Compilación, tipado, pruebas y carga HTTP local | Verificar picos y arranque en frío en el servicio alojado |
| Pruebas | Desconexión, 503, sesión cambiada, cuota, restauración y borradores | Reanuda el trabajo sin confundir cuentas |
| Producto | Registro → tarea → planificación y recuperación desde Inicio | Medir finalización sin ayuda y anotar desvíos |

## Reproducción

Con las dependencias del repositorio instaladas, Python del backend y Chromium de Playwright o Chrome, ejecutar en frontend. Reservar los puertos locales 3000 y 8000. La prueba DOCX requiere LibreOffice.

```bash
export NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
export SMOKE_WEB_MODE=start SMOKE_BROWSER_CHANNEL=chromium
npm run test:unit
npm run lint
npm run typecheck
npm run build
npm run test:pilot
npm run test:smoke
npm run test:audit
```

Se puede indicar el ejecutable de Chromium con SMOKE_BROWSER_EXECUTABLE_PATH y el intérprete con SMOKE_PYTHON. La auditoría compila una copia temporal de la web. Solo esa copia incluye las marcas de controles. El directorio anunciado contiene auditoria.html y coverage.json. Mantener privados los perfiles, bases temporales y registros brutos.

Cada fila representa una definición JSX. Una lista puede repetir la misma definición y una sola acción puede activar un botón y un formulario. La exploración tiene límites por pantalla, vuelve a descubrir menús y evita enlaces externos y operaciones delicadas. Las pruebas específicas comprueban consecuencias como persistencia y acceso entre cuentas. El registro de un clic aislado no demuestra que se haya cumplido el objetivo del alumno. Los controles internos de terceros, gestos y diálogos del sistema requieren revisión adicional.

La matriz cruza 320, 390, 768, 1024, 1100, 1280, 1366 y 1440 px, dos temas y dos densidades en Inicio, Académico, Biblioteca, Enfoque y Documentos. Son 160 mediciones de diseño. Se deben revisar también las capturas, especialmente en horizontal.

## Capacidad y recuperación

El 28 de diciembre de 2026 la consulta agregada de la base principal registró 628 965 713 bytes comprometidos y cero reservados. De ellos, 628 776 249 bytes correspondían a 14 referencias locales y 189 464 a una referencia S3. El nombre del depósito coincide con uno privado del proyecto. **Queda por demostrar que los objetos existen y se pueden recuperar.** No se leyeron los archivos de los alumnos. Seguir [recuperación del almacenamiento](storage-recuperacion.md) y [copias cifradas](copias-y-recuperacion.md) en una intervención autorizada.

Los valores efectivos de las variables de Render no se pudieron consultar. Si se aplica el límite previsto de 4096 MiB, quedarían 3496,17 MiB, unos 34,96 MiB de media por cada 100 cuentas adicionales. Un máximo individual de 500 MiB no reserva ese espacio. Render indicó unos 512 MiB de memoria y 0,15 de CPU. Solo se obtuvieron 28 muestras de memoria en seis días y ninguna de latencia HTTP.

En backend, ejecutar `python tests/pilot_capacity.py` para SQLite temporal. Para PostgreSQL definir ATLANTIUM_PILOT_TEST_POSTGRES con una URL postgresql+asyncpg dirigida a 127.0.0.1, base atlantium_pilot_test vacía y migrada. El ensayo usa 20 cuentas, respeta la pausa de registro y deja datos sintéticos en esa base desechable. Para `python tests/pilot_restore.py` usar un origen nuevo vacío y migrado, otra base atlantium_restore_test sin tablas en el mismo servidor y clientes pg_dump y pg_restore compatibles. Descartar las instancias de prueba al terminar.

| Clientes simultáneos | Peticiones | Percentil 95 local |
|---|---:|---:|
| 5 | 90 | 261,0 ms |
| 10 | 180 | 496,3 ms |
| 20 | 360 | 977,6 ms |

PostgreSQL 16 local, API y cliente en procesos separados, con otras pruebas en marcha. Cada sesión crea y borra tareas y consulta cursos, cuadernos, tareas y cuota. Las 630 peticiones se completaron. Los PDF sintéticos de 50 y 200 MiB se descargaron íntegros y la cuota volvió al valor inicial. El segundo se subió en ocho partes con consulta de progreso y repetición del cierre. La API alcanzó 187,9 MiB de memoria residente. El ensayo mide transporte en almacenamiento local. No mide la carga de lectura de un libro complejo ni el rendimiento de Render y Neon.

El simulacro de copia cifrada en PostgreSQL restauró dos cuentas, dos tareas y dos archivos. Se comprobaron las dos descargas por huella y se rechazaron ambos accesos cruzados. Falta repetir con una copia real autorizada y almacenamiento remoto.

## Decisión de ampliación

1. Resolver incidencias graves y verificar archivos históricos, copias, sesiones y dispositivos físicos. Probar Safari, teléfono y actualización de escritorio en Windows. Confirmar que el candidato de escritorio está disponible antes de anunciarlo.
2. Pedir a cinco estudiantes que se registren, creen una tarea y la planifiquen sin pistas. Recoger solo finalización, tiempo y obstáculo, sin contraseñas ni contenido privado. Exigir cuatro de cinco recorridos completos.
3. Pasar a 20 durante dos a cuatro semanas si las comprobaciones anteriores son satisfactorias. Revisar errores, latencias, consumo de cuota y peticiones de ayuda antes de subir a 50 y luego a 100.
4. Si hay pérdida de datos, exposición entre cuentas o un fallo grave de acceso, detener nuevas invitaciones. Conservar evidencia mínima y preparar la reversión de la versión afectada según el [proceso de lanzamiento](proceso-lanzamiento.md). Cualquier despliegue o publicación requiere autorización.
