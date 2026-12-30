# Mi espacio y estudio en Atlantium

La carpeta de la barra superior abre **Mi espacio**. El botón **+** abre la creación rápida. Desde Inicio, **Recientes → Ver todo** permite retomar material. En la biblioteca, abre un PDF y pulsa **Estudiar con cuaderno**.

## Qué probar

| Nº | Función | Comprobación |
|---|---|---|
| 1 | Deshacer | Mueve dos elementos y pulsa Deshacer en los diez segundos siguientes. Deben volver a sus carpetas originales. Se ofrece la última acción compatible. |
| 2 | Continuar | Abre un cuaderno, un documento, una pizarra o un PDF y vuelve a entrar desde Recientes. |
| 3 | Creación rápida | Usa + para crear una tarea o abrir el flujo de creación del tipo elegido. |
| 4 | Guardado | Revisa el estado del editor en Mi espacio. Distingue el almacenamiento en el dispositivo de la sincronización. Prueba Ctrl+S. |
| 5 | Preferencias | Cambia los filtros de Biblioteca, el orden de cuadernos o la carpeta de Office. Vuelve y restablece las vistas desde Historial. |
| 6 | Selección múltiple | Selecciona varios materiales, muévelos y comprueba los resultados por elemento. Los lotes de la API admiten hasta 50 operaciones por petición. |
| 7 | Papelera | Retira y restaura un elemento personal. Comprueba el contenido y las versiones de Office. El borrado definitivo requiere confirmación. |
| 8 | Opciones contextuales | Usa el clic derecho en una fila compatible o el menú de tres puntos en Mi espacio. |
| 9 | Favoritos | Marca un cuaderno de Aula. Al perder acceso, deja de aparecer al volver a cargar el catálogo. |
| 10 | Arrastrar | Arrastra la selección al destino compatible. También puedes usar los controles para mover, cambiar de sección o asignar fecha o asignatura. |
| 11 | Aplazar | Elige el próximo sábado o una fecha concreta y comprueba que sigue intacto el vencimiento. |
| 12 | Duplicar | Comprueba que la copia es independiente. Una tarea se copia como tarea manual y un cuaderno copia texto y color, sin heredar permisos. |
| 13 | Historial | Vuelve a una sección visitada y borra la lista local de secciones. Se conservan hasta 20 entradas distintas. |
| 14 | Teclado | Consulta Atajos. Ctrl+Alt+N abre Crear y Ctrl+Z respeta la edición de texto. |
| 15 | Vista previa | Lee un apunte sin abrir el editor. En las pizarras se muestra un resumen de elementos y conexiones. |
| 16 | Búsqueda y acciones | Abre Ctrl+K, localiza un material por título o inicia una sesión de estudio. |
| 17 | PDF y cuaderno | Selecciona el cuaderno, vincula una página y guarda. En escritorio puedes ajustar e intercambiar paneles. Por debajo de 900 px alterna entre PDF y apuntes. |

La propuesta 18 queda fuera de esta entrega.

## Datos, garantías y límites

- Antes, los módulos exponían sus propias operaciones de retirada. Ahora los materiales personales usan una marca de papelera. Las tareas conservan los estados que hay que restaurar. Deshacer una entrega no debe sacar una tarea de la papelera. Las tareas importadas purgadas siguen archivadas para evitar reimportaciones.
- La API comprueba la cuenta, los módulos habilitados y el acceso vigente a Aulas. Marcar un favorito compartido no concede derechos para moverlo o eliminarlo. El catálogo devuelve metadatos. La vista previa obtiene el contenido bajo demanda.
- El periodo de recuperación previsto es de 30 días. La limpieza se solicita al usar la app y después diariamente mientras permanece abierta. El borrado físico puede demorarse en cuentas inactivas. Los archivos retenidos siguen ocupando espacio.
- Los PDF locales y las pizarras se mantienen en el navegador. Sus marcas de papelera y favoritos, los enlaces locales de las citas, el historial y las preferencias dependen del dispositivo y la cuenta. El texto de la cita sí viaja con el cuaderno. Borrar datos del navegador puede eliminar el material local o sus referencias.
- Los lotes permiten éxitos parciales. Revisar los fallidos antes de reintentar. Deshacer no recupera una purga definitiva.

## Integración y reversión

Para una futura instalación autorizada, respaldar los datos, aplicar Alembic hasta 0042_workspace, actualizar la API y después la web. El modelo añade workspace_entries sin mover el contenido de los materiales. Validar con dos cuentas de prueba, una clase y una versión anterior de Office. Verificar que la descarga de un archivo retirado falla y vuelve a servir los mismos bytes al restaurarlo.

Para revertir, detener las escrituras y la limpieza, respaldar la tabla nueva y resolver los elementos retirados con la API compatible antes de volver al código anterior. Mantener la tabla mientras pueda necesitarse para recuperar estados. El downgrade a 0041_admin_panel elimina sus metadatos. Un cliente antiguo puede volver a mostrar material oculto. Las purgas ya efectuadas requieren una copia de seguridad.

## Pruebas reproducibles

En backend, ejecutar `python -m pytest tests -q`. El archivo `tests/test_workspace.py` cubre acceso cruzado, versiones, descarga, lotes mixtos y revocación en Aulas. Para PostgreSQL usar una base temporal migrada.

En frontend, ejecutar `npm run test:unit`, `npm run lint`, `npm run build` y, con el backend de pruebas local, `npm run test:workspace`, `npm run test:pilot` y `npm run test:smoke`. El recorrido de Mi espacio usa Chromium a 1280 y 390 píxeles. Nunca dirigir estas pruebas a producción.

## Resultado de la verificación local

- Backend completo con SQLite, 280 pruebas superadas y 10 avisos de dependencias. Se corrigieron los casos de entregas sobre tareas archivadas que fallaron en la primera ejecución.
- PostgreSQL 16 temporal, cuatro pruebas de Mi espacio superadas. Se comprobó el ciclo de migración, reversión y nueva migración en una base de pruebas.
- Frontend, 142 pruebas unitarias, comprobación de tipos, lint y compilación correctos.
- Chromium, 187 comprobaciones del piloto superadas. El recorrido general completó 58 combinaciones de ruta y tamaño. Después del ajuste de los mensajes de resultados se repitieron la compilación, Mi espacio a 390 y 1280 px y las pruebas de aislamiento de PDF y pizarras. Estas últimas distinguen el envío a la papelera de la eliminación definitiva y comprueban fallos de escritura.
- Pendientes para una futura publicación, prueba sobre dispositivos físicos, revisión de la retención con datos reales autorizados y validación de carga con usuarios concurrentes. El piloto automatizado no mide esa capacidad. La versión y los servicios desplegados quedan sin cambios.
