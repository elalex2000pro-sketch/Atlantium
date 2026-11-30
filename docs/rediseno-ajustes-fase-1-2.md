# Ajustes de Atlantium · Matriz de aceptación v1.2

Registro Maestro v1.2 §12A–D, Anexo v1.2 y fichas locales UI y Animaciones. La revisión v1.2 prevalece sobre las páginas 40–41 del PDF original y las etiquetas ilustrativas de las referencias 12-01 a 12-04. Las 39 opciones se enumeran abajo.

## Base y correcciones visuales

| Requisito | Implementación | Prueba y estado |
|---|---|---|
| Cuatro categorías, búsqueda con teclado, foco, filas, opciones avanzadas cerradas al entrar | Se mantiene el PR #66 y el índice incorpora los controles nuevos. | `settings-e2e.cjs` · verificado. |
| Notificaciones, Motor de IA Studio y Telegram con material y bordes coherentes | Tarjetas independientes con el mismo material que sus vecinas. Los plegables dentro de una superficie avanzan sin otra capa de cristal. | `settings-e2e.cjs` · compara el fondo y el borde calculados en 8 combinaciones de tema y material, plegadas y desplegadas. |
| Cristal, Pure Glass, Sólido y Fondo, tema claro/oscuro/sistema | Se mantienen los selectores, sus reservas de contraste y el fondo que eligió el usuario. La miniatura enseña material, acento y degradado. | `settings-e2e.cjs`, `interface-style-e2e.cjs`. |
| Preferencias y datos anteriores | Una sola clave `academic-autopilot-preferences`. Se conservan `fluid → ultra`, los perfiles manuales y las propiedades desconocidas. | `interface-style-e2e.cjs` · configuración anterior, inválida y parcial. |
| Barra existente, nombres y lado, historial atenuado, marco transparente | Controles existentes. Retirados los accesos que volvían a activar la edición libre o restablecían el horario SMR; se conserva la salida si ya estaba activo el modo edición. | Ajustes y smoke de navegación. Sin migración ni borrado de las preferencias de distribución. |

## 12A · General y apariencia

| Nº | Requisito | Implementación, prueba y estado |
|---|---|---|
| 1 | Color de acento personalizable | Selector y restablecimiento, tokens primario y de contraste, miniatura. Persistencia cubierta en Ajustes. |
| 2 | Fondos propios | Carga de imagen local bajo Cristal y fondos propios del estilo Fondo. El fondo real se mantiene al cambiar degradados. Ver estilos y base del PR. |
| 3 | Tipografía personalizable | Predeterminada, sistema o Georgia mediante el token tipográfico. Persistencia cubierta en Ajustes. |
| 4 | Tamaño y densidad | Escala de texto mediante unidades tipográficas, y Esencial/Detallada en el onboarding y Ajustes. Ajustes y preferencias guardadas cubiertos; densidad por apartado pendiente de aplicar en cada rediseño. |
| 5 | Orden de apartados | Pendiente. Cambia la navegación principal, que se conserva en esta fase; queda por fijar cómo compartir orden entre desktop y móvil. |
| 6 | Personalizar Cookie | Accesorios existentes, desbloqueo y almacenamiento del usuario preservados. Lista accesible desde Ajustes; el smoke de Cookie prueba accesorios. María figura pendiente de diseño en el Registro. |
| 7 | Idioma | Pendiente. La app presenta cadenas en español y carece de catálogo multilingüe y de los idiomas de destino aprobados. |
| 8 | Preferencias por apartado | Parcial. Se preserva el ajuste de estudio existente; cada apartado requiere definir qué controles adicionales se aplican allí. |
| 9 | Notificaciones con la app cerrada | Parcial. Permiso y prueba nativa existentes. Cerrada requiere entrega push o servicio residente según plataforma y una decisión de consentimiento y revocación. |
| 10 de revisión v1.2 | Degradados desactivados por defecto, independientes del material | Interruptor para efectos decorativos del fondo, sin cambiar el fondo propio ni los materiales. CSS estático y miniatura; persistencia y fondo calculado cubiertos en Ajustes. |

## 12B · Rendimiento y animaciones

| Nº | Requisito | Implementación, prueba y estado |
|---|---|---|
| 1 | Perfil Equilibrado | Usa el perfil efectivo compatible Calidad con menor desenfoque en materiales. Prueba de estilo calculado. |
| 2 | Automático por defecto | Memoria/núcleos cuando disponibles y preferencia del sistema; el modo batería puede aplicar Ahorro. Sin sondeos. Los perfiles manuales previos se conservan. |
| 3 | Límite de FPS y máxima frecuencia compatible | Bloqueado para el compositor visible. [Electron reserva setFrameRate para offscreen](https://www.electronjs.org/docs/latest/api/web-contents/#contentssetframeratefps). El navegador gestiona presentación y cadencia. Una futura frecuencia objetivo de efectos propios sería un ajuste distinto. |
| 4 | Intensidad del cristal | 0–100 en pasos de 5; ajusta los desenfoques de materiales existentes, y Ahorro los desactiva. Prueba de estilo calculado y persistencia. |
| 5 | Velocidad visual | 50–150 % en pasos de 25. Duración base dividida por velocidad en las transiciones de Ajustes y el contenedor de ruta. Sin alterar temporizadores ni física de resortes. |
| 6 | Animaciones por categoría | Parcial. A, navegación del contenedor y pestañas; C, paneles de Ajustes; H22–H24, miniatura y cambios de apariencia en Ajustes. Los consumidores B, D–G y otras animaciones de A, C y H quedan por integrar en sus apartados. Prevalecen reducido del sistema, reducido de Atlantium y Ahorro. |
| 7 | Ahorro de batería | Interruptor cuando el navegador ofrece estado de carga. Evento al cambiar de alimentación, sin sondeo. |
| 8 | Diagnóstico | Muestra acotada de callbacks de animación únicamente mientras el panel está a la vista. FPS de compositor y GPU física requieren instrumentación nativa o DevTools. |
| 9 | Reducir efectos en segundo plano | Pausa las animaciones decorativas de Ajustes y evita trabajo del puntero con el documento oculto. Los temporizadores funcionales quedan independientes. |

## 12C · Integraciones y herramientas

| Nº | Requisito | Implementación, prueba y estado |
|---|---|---|
| 1 | Varias claves Gemini | 0031 agrega credenciales cifradas y conserva la principal anterior. Altas, edición, selección y borrado aislados por cuenta. Backend, migración PostgreSQL y Ajustes. |
| 2 | Indicador de límites de IA | Parcial. Gemini devuelve límites reales de tokens del modelo por petición. El consumo y la cuota del proyecto requieren acceso de facturación o telemetría de proveedor. |
| 3 | Probar conexión | Parcial. Gemini consulta el modelo guardado con la clave activa, sin enviar un prompt. Otros proveedores requieren sus endpoints de comprobación y tratamiento de errores. |
| 4 | Permisos de acciones de Cookie | Pendiente. Deben filtrarse herramientas al ofrecerlas y al confirmar una operación, incluidas propuestas persistentes de ATL-108. |
| 5 | Modelos Flash-Lite | Catálogo existente de modelos Gemini y elección independiente del gestor. Compatibilidad y estado se consultan para el modelo activo. |
| 6 | Importar horarios personalizados | Acceso al importador real de Planificador. Ajustes comprueba el enlace; las rutas de horario se recorren en el smoke. |
| 7 | Calendarios externos | Pendiente. Hace falta definir proveedores, permisos de escritura, conflictos y desconexión. |
| 8 | Correo institucional como integración | Pendiente. La verificación de cuenta existente no conecta un buzón; hace falta definir servicios y permisos del correo. |
| 9 | Estado de integraciones | Parcial. Estado real de Moodle, Classroom y Telegram; las dos plataformas académicas muestran fecha y resultado de su último intento cuando hay historial. Ajustes verifica la presentación de un error de sincronización. |

## 12D · Sincronización y cuenta

| Nº | Requisito | Implementación, prueba y estado |
|---|---|---|
| 1 | Perfil y avatar | Nombre y zona horaria editables, con validación en servidor. Avatar pendiente de un contrato de subida, visibilidad y eliminación. |
| 2 | Cambiar contraseña | Reautenticación, rotación de versión JWT y nuevo token para el navegador actual. Backend verifica que un token HTTP anterior ya no es válido. |
| 3 | Recuperación segura | Parcial. Pregunta existente preservada. Recuperación por otra vía requiere definir y verificar un canal alternativo y su revocación. |
| 4 | Verificación institucional | Se mantiene el flujo previo y se traslada a Cuenta. Verificación por enlace entregado al buzón requiere un servicio de correo. |
| 5 | Dispositivos y sesiones | Pendiente. El esquema actual versiona JWT por usuario; para listar o revocar una sesión individual falta identidad de sesión y desconexión de sockets ya abiertos. |
| 6 | Privacidad del perfil y Chat | Pendiente. Se requieren reglas aplicadas a búsqueda, invitaciones, miembros y presencia, y decidir los valores iniciales. |
| 7 | Usuarios bloqueados | Pendiente. Hace falta una relación de bloqueo y reglas simétricas para mensajes, grupos y presencia. |
| 8 | Centro de datos y almacenamiento | Parcial. Panel local con recuentos, estimación de uso del sitio y fecha de copia, a partir del almacén real. Conserva exportaciones XLSX. Falta inventario remoto integral. |
| 9 | Copia de seguridad y restauración | Pendiente. Los almacenes local y nube tienen formatos diferentes; restaurar exige un esquema versionado y una política de conflictos. |
| 10 | Exportar todos mis datos | Parcial. Se conservan tareas y cuadernos XLSX. Falta inventario y decisión de qué incluir en datos compartidos y archivos. |
| 11 | Eliminar cuenta y datos | Pendiente. Requiere definir retención, propiedad de contenido compartido y borrado de archivos y sesiones. |
| 12 | Versión, instalador y actualizaciones | Controles existentes en Cuenta; permanecen integrados con los canales web y Electron. |

## Contratos / integración

- `GET/POST /api/v1/assistant/profile/gemini-keys`, `PUT …/active`, `PATCH/DELETE …/{id}`. Los metadatos devueltos son ID, nombre y estado activo. La clave principal conserva su fila en `user_ai_keys`; se selecciona con ID nulo. Los clientes anteriores modifican o borran una sola credencial efectiva. Si se elimina una credencial adicional activa, se usa la principal cuando existe.
- `POST /api/v1/assistant/profile/gemini-check` consulta el [endpoint de modelos de Gemini](https://ai.google.dev/api/models), con un plazo acotado. Los errores que devuelve al cliente son sanitizados.
- `PATCH /api/v1/auth/me` guarda nombre y zona horaria. `PUT /api/v1/auth/password` valida la contraseña anterior, rota la versión y entrega un token nuevo.
- Aplicar la migración 0031 al backend antes de activar este frontend en un entorno compartido. La comprobación histórica 0029 → 0030 se conserva y el servicio aislado alcanza el head para ATL-108.
