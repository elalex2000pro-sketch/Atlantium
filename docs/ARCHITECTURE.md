# Arquitectura

## 1. Visión general

Atlantium es un **monorepo** con tres partes principales:

- **`backend/`** — API REST y WebSocket en FastAPI (SQLAlchemy 2.0 asíncrono + PostgreSQL/Alembic). Incluye conectores base a Moodle/Classroom, motor de planificación, almacenamiento persistente (local o S3/Neon Object Storage) y un planificador interno.
- **`frontend/`** — Aplicación web/PWA en Next.js 14 (App Router, TypeScript, Tailwind CSS, Framer Motion) que consume la API mediante `NEXT_PUBLIC_API_URL`. El lector PDF actual y las pizarras funcionan de forma local en el navegador (IndexedDB/localforage).
- **`desktop/`** — Aplicación Electron que carga la web desplegada (`AUTOPILOT_APP_URL` configurable), gestiona sesión persistente (`persist:academic-autopilot`), actualizador integrado (`electron-updater` sobre `Atlantium-Releases`), integración opcional con LibreOffice en Windows y transferencia local LocalSend.

No hay acoplamiento de runtime entre `frontend/` y `backend/`: el cliente solo conoce `NEXT_PUBLIC_API_URL`.

```
┌──────────────────────────────────────────────────────────────────────┐
│           Usuario (navegador / PWA / escritorio Electron)            │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTPS / REST (JWT Bearer) + WS
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                     Next.js 14 (frontend)                            │
│  /  Dashboard · /planner · /academics · /classes · /chat · /review   │
│  /notebooks · /library (IndexedDB) · /documents · /office · /focus   │
│  /settings · /login                                                  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ fetch  (lib/api.ts)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                       FastAPI (backend)                              │
│                                                                      │
│  API v1 ── deps ── Auth (JWT)                                        │
│   ├── /auth            registro/login/recuperación/borrado propio    │
│   ├── /integrations    conectores Moodle/Google (base aplazada)      │
│   ├── /sync            sincronización y registro SyncLog             │
│   ├── /tasks           CRUD + /tasks/optimized + entregas            │
│   ├── /schedule        disponibilidad y planificación                │
│   ├── /courses         asignaturas                                   │
│   ├── /grades          notas y media ponderada                       │
│   ├── /important-dates exámenes y fechas importantes                 │
│   ├── /timetable       horario semanal e importación por reglas      │
│   ├── /files           documentos, cuotas y subida por trozos        │
│   ├── /exports         resumen y exportación de cuenta (ATL-016)     │
│   ├── /feedback        reportes de fallos y sugerencias (ATL-095)    │
│   ├── /classes         aulas, permisos, tareas, chat y biblioteca    │
│   ├── /chat            conversaciones y mensajes en tiempo real      │
│   ├── /notebooks       cuadernos y fuentes                           │
│   ├── /office          documentos de Academic Office                 │
│   ├── /flashcards /quizzes  repaso y minijuegos sin IA               │
│   ├── /focus           sesiones idempotentes de enfoque              │
│   ├── /assistant       historial y recuperación de solo lectura      │
│   ├── /studio          materiales históricos                         │
│   └── /ws              WebSocket de sincronización en tiempo real    │
│                                                                      │
│  SQLAlchemy 2.0 (async, asyncpg) + Alembic                           │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
                 ┌──────────────┴──────────────┐
                 ▼                             ▼
        ┌──────────────────┐         ┌──────────────────────┐
        │  PostgreSQL 16   │         │ Object Storage (S3 / │
        │  (Neon en prod)  │         │ Neon) o disco local  │
        └──────────────────┘         └──────────────────────┘
```

## 2. Decisiones de arquitectura

| Decisión | Alternativa descartada | Motivo |
|---|---|---|
| SQLAlchemy 2.0 + Alembic | Prisma ORM | Prisma en Python no es oficial y obliga a Node en el backend. SQLAlchemy es el estándar asíncrono idiomático. |
| APScheduler embebido | Celery + Redis | Para cargas modestas en plan gratuito no se justifica un broker adicional. |
| JWT stateless | Sesiones en servidor | Simplifica el despliegue y encaja con SPA/PWA y Electron. |
| Tokens de integración cifrados en BD | Variables de entorno globales | Cada cuenta conecta sus propias integraciones. Se cifran con `Fernet` (derivado de `SECRET_KEY`). |
| Conectores con interfaz común (`BaseConnector`) | Código ad-hoc por plataforma | Permite mantener desacoplado `sync_service`. |
| Almacenamiento local por cuenta (Biblioteca / Pizarras) | Subir todo al servidor | Mayor velocidad, uso sin conexión y menor coste de almacenamiento. Cada clave está aislada por `accountId`. |
| App útil sin IA ni Telegram | Dependencia de APIs externas | Se retiraron Cookie, IA Studio y Telegram; Repaso e importación de horarios operan mediante reglas y flujos manuales. |

## 3. Flujo de sincronización

```
 Trigger (scheduler cada N min  o  POST /sync)
        │
        ▼
 sync_service.run_sync(user)
        │
        ├─ 1. Cargar integraciones activas del usuario (Moodle / Google)
        ├─ 2. Por cada integración -> connector.fetch_courses() / fetch_tasks()
        ├─ 3. Normalizar cada ítem a un DTO común (NormalizedTask)
        ├─ 4. Upsert por clave (source, external_id)
        ├─ 5. Detectar tareas huérfanas -> status=archived
        ├─ 6. Ejecutar planner.optimize(user) para recolocar bloques
        └─ 7. Registrar resultado en SyncLog (métricas + errores)
```

**Manejo de errores:** cada conector está envuelto en `try/except`; un fallo en un proveedor no impide sincronizar otro.

## 4. Motor de planificación

Entrada: tareas pendientes + bloques de disponibilidad semanales (`ScheduleBlock`).

1. **Priorización** — cada tarea recibe una prioridad efectiva (`URGENT` si `due_at - now <= 72h`, `LONG_PROJECT` si `estimated_minutes >= 240`, `SHORT_TASK` en el resto).
2. **Deadline efectivo** — `effective_due = due_at - SAFETY_MARGIN (24h)`.
3. **Troceado** — toda tarea mayor a `MAX_SESSION_MINUTES` (90 min) se divide en subtareas de 45–90 min con `parent_task_id`.
4. **Empaquetado** — las subtareas se ordenan por (`effective_due`, prioridad) y se colocan en el primer hueco libre respetando el progreso ya completado.
5. **Persistencia** — cada sesión recibe `target_start_at` / `target_end_at`.

## 5. Seguridad

- Contraseñas con `bcrypt` (passlib).
- JWT firmados con HS256 (`SECRET_KEY`).
- Tokens de integraciones cifrados con `Fernet`.
- CORS restringido a `CORS_ORIGINS` + `CORS_ORIGIN_REGEX`.
- Rate limiting por IP con `slowapi` (auth y `/feedback`).
- WebSocket autenticado por primer mensaje (con compatibilidad temporal `?token=` y redacción de secretos en logs).
- Aislamiento estricto por cuenta en API y almacenes locales del navegador (`localStorage`/IndexedDB).

## 6. Materiales históricos y recuperación

Archivos conserva acceso a materiales históricos de solo lectura. Las rutas de `/assistant` recuperan operaciones registradas y exigen confirmación explícita, propietario, vigencia e idempotencia.

## 7. Sincronización en tiempo real

`services/realtime.py` mantiene un `ConnectionManager` con las conexiones de cada cuenta. Los endpoints de mutación notifican tras el commit para que los clientes conectados a `/api/v1/ws` refresquen sus datos sin recargar. La presencia y las consultas periódicas están agrupadas para reducir escrituras en base de datos.

## 8. Red de seguridad y despliegue

- **CI (`.github/workflows/ci.yml`):** cuatro trabajos (`backend`, `atl108-postgres`, `storage-postgres`, `frontend` con `typecheck`, `lint`, unitarias, `build` y `test:smoke` en Chromium).
- **Producción:** frontend web en Vercel (`atlantium.vercel.app` / `academicautopilot.vercel.app`), backend API en Render (`academic-autopilot-api`), base de datos y almacenamiento de objetos en Neon.
- **Escritorio:** releases en `elalex2000pro-sketch/Atlantium-Releases` mediante `.github/workflows/release-desktop.yml`.

## 9. Escalabilidad futura

- Sustituir APScheduler por Celery + Redis si el número de usuarios crece.
- Caché de respuestas de conector en Redis (TTL corto) para evitar rate limits.
- Extraer el planner a un servicio aparte (función pura, sin I/O).
