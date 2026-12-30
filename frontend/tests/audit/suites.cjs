// Cada recorrido recibe su propia API local y su propia base temporal.
const companions = {
  'new-task-notifications': 'Avisos de tareas nuevas',
  'chat': 'Conversaciones y grupos',
  'chat-realtime': 'Chat, reconexión y dos cuentas',
  'chat-search': 'Búsqueda de mensajes',
  'class-tabs': 'Pestañas de Aulas',
  'classwork': 'Tareas compartidas',
  'class-pdf': 'PDF del aula',
  'office': 'Office, versiones y borradores',
  'office-home': 'Office, carpetas e historial',
  'office-docx': 'Intercambio con LibreOffice',
  'planner': 'Planificador, altas y filtros',
  'timetable-mobile': 'Horario en móvil',
  'timetable-sync': 'Sincronización del horario',
  'review-notes': 'Repaso de apuntes',
  'legacy-recovery': 'Recuperación de datos antiguos',
};

const suites = {
  smoke: ['smoke.cjs', '--audit-navigation-only'],
  workflows: ['smoke.cjs', '--audit-workflows'],
  tools: ['smoke.cjs', '--tools-only'],
  study: ['smoke.cjs', '--audit-review-only'],
  pilot: ['smoke.cjs', '--pilot-only'],
  explore: ['smoke.cjs', '--explore-only'],
  admin: ['admin-e2e.cjs'],
  storage: ['storage-usage-e2e.cjs'],
  recovery: ['studio-recovery-e2e.cjs'],
  desktop: ['desktop-update-modal-e2e.cjs'],
  ...Object.fromEntries(Object.keys(companions).map(key => [key, ['smoke.cjs', '--companion', key]])),
};

const labels = {
  smoke: 'Navegación y primer uso',
  workflows: 'Datos, preferencias y privacidad',
  tools: 'Lector, documentos y herramientas de estudio',
  study: 'Repaso, colaboración y aplicación instalable',
  pilot: 'Regresiones y diseño adaptable',
  explore: 'Exploración de controles',
  admin: 'Administración, solicitudes y encuestas',
  storage: 'Almacenamiento y límites',
  recovery: 'Recuperación de materiales históricos',
  desktop: 'Actualización de escritorio simulada',
  ...companions,
};

module.exports = { companions, suites, labels };
