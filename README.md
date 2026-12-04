# T.A.S.K. — Plataforma de soporte (ITSM + Knowledge Base + IA)

Sistema de mesa de ayuda para la universidad: los empleados crean tickets, los agentes
los resuelven, la base de conocimiento alimenta un asistente RAG que intenta resolver
incidentes de Nivel 1 y, si no tiene una respuesta confiable, escala el caso a un humano.

## Componentes

| Carpeta           | Tecnología                          | Puerto por defecto |
| ----------------- | ----------------------------------- | ------------------ |
| `task-dashboard/` | React 19 + Vite + TypeScript        | `5173`             |
| `backend/`        | Node.js 20 + Express 4 + Prisma 5   | `3000`             |
| `ai-service/`     | Python + FastAPI + ChromaDB + Groq  | `8001`             |

Flujo de la IA: `Dashboard → Express (/api/v1/ai/query) → FastAPI (/api/v1/rag/troubleshoot) → ChromaDB + Groq`. Feedback: `Dashboard → Express (/api/v1/ai/feedback)`.
El frontend nunca llama al microservicio de IA directamente.

```mermaid
flowchart LR
  U[Usuario] -->|HTTPS :8888| G[Gateway Nginx]
  G -->|/| F[Frontend React]
  G -->|/api/*| B[Backend Express]
  B -->|Prisma| DB[(PostgreSQL)]
  B -->|HTTP + AI_SERVICE_TOKEN| AI[ai-service FastAPI]
  AI --> C[(ChromaDB)]
  AI -.->|opcional| LLM[Groq]
```

Con Docker, **solo el gateway publica el puerto `8888`**; `5173`, `3000` y `8001` son puertos internos de la red de Docker.

## Requisitos

- Docker 24 o superior con Docker Compose v2 (despliegue con contenedores).
- Node.js 22.12 o superior (`node --version`) para desarrollo sin Docker (probado con Node 24; Vitest 5 y Vite 8 lo requieren).
- Python 3.11 o superior (`py -3 --version` en Windows) para desarrollo sin Docker.
- Una base PostgreSQL (Neon en la nube o Postgres local) o el contenedor `db` del compose.
- Una API key gratuita de Groq: <https://console.groq.com/keys>.
  Sin ella el chat funciona, pero **siempre** responderá que debe escalar el caso.

## Despliegue con Docker (stack completo)

El `docker-compose.yml` de la raíz levanta todo el sistema. Solo el **gateway** (Nginx) publica un puerto; el backend, la IA, PostgreSQL y el frontend quedan en la red interna.

```text
Navegador
   │  http://localhost:8888
   ▼
gateway (Nginx)
   ├── /api/ ──▶ backend (Express :3000) ──HTTP──▶ ai-service (FastAPI :8001) ──▶ ChromaDB
   │                    │
   │                    └──▶ PostgreSQL
   └── / ─────▶ frontend (SPA en Nginx :80)
```

### 1. Variables de entorno

```bash
cp .env.example .env
```

Edita `.env`:

| Variable | Para qué |
|---|---|
| `GROQ_API_KEY` | Clave de Groq para el RAG |
| `JWT_SECRET` | Firma de los tokens de sesión |
| `ENCRYPTION_KEY` | 32 bytes en base64 para el cifrado AES-256 de campos sensibles |
| `AI_SERVICE_TOKEN` | **Obligatorio**: backend e IA comparten este token; la IA no arranca sin él |
| `CORS_ORIGIN` | Orígenes permitidos; con same-origin puede quedar vacío |
| `VITE_API_URL` | **Vacío**: el navegador llama a `/api` en el mismo origen |

Opcional: para usar un PostgreSQL externo (por ejemplo Neon) en vez del contenedor `db`, define `DATABASE_URL` y `DIRECT_URL` en `.env`. Sin esas variables se usa el Postgres local del compose.

Si necesitas generar secretos:

```bash
openssl rand -hex 32                                                          # AI_SERVICE_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # ENCRYPTION_KEY
```

### 2. Levantar el stack

```bash
docker compose up -d --build
docker compose ps
```

`docker compose ps` debe mostrar **solo `gateway`** con `0.0.0.0:8888->80`. Los demás servicios muestran su puerto `EXPOSE` (por ejemplo `3000/tcp`), pero no están publicados.

El gateway re-resuelve los nombres de los contenedores con el DNS interno de Docker, así que puedes recrear el backend o el frontend sin reiniciarlo.

El arranque siembra también la base de conocimiento: `backend/prisma/seed-data/kb-articles.json` crea los 35 artículos publicados en Postgres y `ai-service/data/seed_manuals.json` indexa esos mismos manuales en ChromaDB durante el build de la imagen. Ambos ficheros deben permanecer sincronizados, porque los ids (`KB-001`, `KB-002`, ...) son el nexo entre la visibilidad por rol que aplica el backend y el índice vectorial que consulta la IA. Sin los artículos en Postgres la lista de ids permitidos queda vacía y el asistente escala todas las preguntas.

### 3. Verificar

```bash
curl -sS http://localhost:8888/health
curl -sS -X POST http://localhost:8888/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"employee@task.local","password":"ChangeMe123!"}'
```

Abre `http://localhost:8888`. Si hay un túnel o proxy TLS delante, apúntalo a `localhost:8888`.

La IA exige el token de servicio: una llamada sin `Authorization: Bearer $AI_SERVICE_TOKEN` devuelve `401`. El backend lo envía automáticamente y, si la IA no responde, el chat degrada a escalamiento sin bloquear la creación de tickets.

## Contratos de API (OpenAPI)

Cada servicio publica su contrato. Los archivos están **versionados en el repositorio** y además se sirven en ejecución:

| Servicio | Contrato versionado | Se sirve en | Documentación |
| --- | --- | --- | --- |
| Backend (Express) | `backend/docs/openapi.json` | `/api/v1/openapi.json` | `/api/v1/docs` |
| IA (FastAPI) | `ai-service/docs/openapi.json` | `/api/v1/ai/openapi.json` (proxy del backend) | `/api/v1/docs?spec=ai` |
| IA, acceso directo | — | `http://ai-service:8001/openapi.json` | `http://ai-service:8001/docs` (requiere `Authorization: Bearer $AI_SERVICE_TOKEN`) |

El gateway publica la documentación en `http://localhost:8888/api/v1/docs`. El backend no expone el microservicio de IA: pide su contrato con el token de servicio y lo devuelve por el gateway, así que la IA sigue sin ser accesible desde fuera.

Para regenerar los contratos después de cambiar una ruta:

```powershell
cd backend
npm run openapi:export          # actualiza backend/docs/openapi.json

cd ../ai-service
py -3 scripts/export_openapi.py # actualiza ai-service/docs/openapi.json
```

El contrato del backend se mantiene a mano en `backend/src/openapi.ts` (Express no lo genera solo); el de la IA se genera desde los modelos Pydantic y las rutas de FastAPI. Si añades una ruta, actualiza también la matriz de `backend/tests/security.rbac.test.ts`.

## Errores, versionado y pruebas

- **Versionado:** todas las rutas de negocio viven bajo `/api/v1`; `/health` es la única excepción. Un cambio incompatible implica `/api/v2`.
- **Errores:** un único `errorHandler` (`backend/src/utils/http.ts`) traduce Zod → `400` con `issues`, `HttpError` → su código, Prisma `P2002`/`P2034` → `409` y cualquier fallo inesperado → `500` sin filtrar stack traces.
- **Pruebas:** frontend 21 (Vitest + Testing Library); backend 481 sin base de datos (`npm run test:offline`) y la misma suite contra un Postgres separado (`npm test`).
- **CI:** `.github/workflows/ci.yml` ejecuta lint, tests y build del frontend, tipos y tests del backend, `py_compile` de la IA y comprueba que los contratos OpenAPI versionados coincidan con el código.

## Puesta en marcha en desarrollo (sin Docker)

### 1. Configurar el backend

```powershell
cd backend
Copy-Item .env.example .env
# Edita .env con tus credenciales de PostgreSQL y tu JWT_SECRET
npm install
npx prisma migrate dev
npm run seed
npm run dev
```

`npm run seed` crea las cuentas de demostración (contraseña `ChangeMe123!`) y los 35 artículos publicados de la base de conocimiento:

| Correo               | Rol      |
| -------------------- | -------- |
| `admin@task.local`    | ADMIN    |
| `agent@task.local`    | AGENT    |
| `manager@task.local`  | MANAGER  |
| `employee@task.local` | EMPLOYEE |

El backend expone `http://localhost:3000/api/v1`.

### 2. Configurar el microservicio de IA

```powershell
cd ai-service
Copy-Item .env.example .env
# Edita .env y coloca tu GROQ_API_KEY
py -3 -m pip install -r requirements.txt
py -3 scripts/seed_db.py
py -3 -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

- `seed_db.py` indexa los manuales de `data/seed_manuals.json` (35 artículos, 432 fragmentos)
  en ChromaDB. Sin este paso la colección está vacía y el asistente no responde.
- Cada artículo incluye una lista `symptoms` con las frases con las que los empleados
  describen el problema; se indexan por separado para que una pregunta corta compare
  contra una frase corta y no contra el artículo completo.
- La primera ejecución descarga el modelo de embeddings
  (`paraphrase-multilingual-MiniLM-L12-v2`, ~470 MB) desde Hugging Face.
- Verifica que esté arriba: `http://127.0.0.1:8001/health` debe devolver
  `"indexed_chunks": 432`.

### 3. Configurar el dashboard

```powershell
cd task-dashboard
Copy-Item .env.example .env
npm install
npm run dev
```

Abre `http://localhost:5173`, inicia sesión como `employee@task.local` y entra a
**Asistente IA**.

## Cómo funciona la decisión de la IA

1. La consulta se limpia (se tachan IPs, correos y valores de contraseñas/tokens).
2. El backend calcula qué artículos puede ver el usuario según su rol (un empleado solo ve
   artículos publicados con visibilidad `EMPLOYEE`) y envía esa lista al microservicio de IA.
3. Se vectoriza y se buscan los fragmentos más parecidos en ChromaDB (similitud coseno),
   descartando los artículos que el rol no puede ver.
4. Si la mejor similitud es **menor al umbral** (`SIMILARITY_THRESHOLD`, por defecto
   `0.70`), no se llama al modelo: se responde `resolved_by_ai: false` y se recomienda
   escalar (BR-04).
5. Si supera el umbral, Groq redacta los pasos **usando solo los artículos recuperados**
   y cita la fuente. Si el contexto no alcanza, responde `INSUFFICIENT_CONTEXT` y también
   se escala.

Consecuencia importante: **el asistente solo puede responder sobre los temas que existen
en la base de conocimiento**. Preguntas fuera de esos temas se escalan a propósito.

## Cómo "entrenar" (agregar conocimiento a) la IA

La IA no se entrena en el sentido tradicional: es un sistema **RAG** que responde
usando los artículos publicados en la base de conocimiento. Para que responda sobre
más temas, agrega más artículos. Hay dos formas:

### Opción A — Editar el seed (desarrollo)

1. Abre `ai-service/data/seed_manuals.json`.
2. Agrega un objeto con `article_id`, `title`, `category`, `content` y `symptoms`
   (frases con las que los empleados describen el problema).
3. Ejecuta `py -3 scripts/seed_db.py` (reemplaza todo) o indexa uno solo con
   `POST /api/v1/knowledge/index`.

### Opción B — Desde la aplicación (producción)

1. Un agente o administrador crea un artículo en `DRAFT` desde el panel de KB.
2. Lo envía a revisión y un Manager/Admin lo aprueba y publica.
3. El backend llama automáticamente a `syncArticleIndex`, que indexa el artículo en
   ChromaDB. A partir de ese momento la IA ya puede responder sobre ese tema.

### Consejos para que la IA responda bien

- **Título con vocabulario del empleado**, no técnico.
- **Lista `symptoms`** con las frases reales que usaría un empleado.
- **Contenido con pasos numerados y claros**.
- **No incluyas datos sensibles** (IPs, contraseñas reales).
- **Reindexa** tras cambiar un artículo.

## Rutas y roles

| Ruta | Roles | Descripción |
|---|---|---|
| `/login` | Todos | Inicio de sesión |
| `/portal` | EMPLOYEE | Mis tickets, crear ticket con adjuntos, calificar |
| `/assistant` | Todos | Chat con el asistente de IA (RAG) |
| `/queue` | AGENT, ADMIN | Cola de tickets, tomar, clasificar, resolver, cerrar |
| `/tickets/:id` | AGENT, ADMIN | Detalle de ticket con acciones |
| `/kb` | AGENT, MANAGER, ADMIN | Gestión de base de conocimiento |
| `/dashboard` | MANAGER, ADMIN | Métricas y gráficos |
| `/admin` | ADMIN | Cola de tickets (vista admin) |
| `/admin/users` | ADMIN | Gestión de usuarios y categorías |

## Comandos útiles

```powershell
# Frontend
cd task-dashboard
npm run dev          # desarrollo (http://localhost:5173)
npm run build        # build de producción
npm run lint         # ESLint
npm run test         # Vitest (21 tests)
npm run test:watch   # Vitest en modo watch

# Backend
cd backend
npm run dev          # desarrollo (http://localhost:3000)
npm run build        # compilar TypeScript
npm run migrate      # migraciones Prisma
npm run seed         # seed de usuarios y categorías
npm run test:offline # 481 tests sin base de datos
npm run openapi:export

# IA
cd ai-service
py -3 -m uvicorn app.main:app --host 127.0.0.1 --port 8001
py -3 scripts/seed_db.py          # indexar artículos en ChromaDB
py -3 scripts/export_openapi.py   # exportar el contrato OpenAPI
```

## Estado del proyecto

### Implementado

- **F-01** Router, role guards, AuthProvider, apiRequest
- **F-02** Portal de empleado (detalle, adjuntos, polling, calificación, privacidad)
- **F-03** Cola de agentes (acciones, detalle, timeline, reglas de transición)
- **F-04** Campana de notificaciones (polling 30s, dropdown, marcar leído)
- **F-05** Widget de deflexión IA en el formulario de ticket
- **F-06** Quality pass (Vitest, 21 tests, loading/empty/error states)
- **F-07** Gestión de KB (lista, editor Markdown, preview, ciclo de vida)
- **F-08** Dashboard de manager (métricas, gráficos)
- **F-09** Panel de admin (cola, usuarios, categorías)
- **B-04** Cifrado AES-256-GCM de campos sensibles
- **B-05** Gestión de usuarios y categorías (admin)
- **B-06** Rutas AI gateway en backend (`/ai/query`, `/ai/feedback`)
- **B-07** Sincronización automática de artículos publicados con ChromaDB
- **I-01** Docker Compose del stack completo con gateway y servicios internos
- **Contratos OpenAPI** versionados (`backend/docs/openapi.json`, `ai-service/docs/openapi.json`) y servidos en `/api/v1/docs`
- **CI** GitHub Actions con lint, tests, build, tipos y verificación de contratos
- **AI RAG** 35 artículos, 432 fragmentos, sanitizador y escalamiento por baja confianza
- **Seguridad IA** token de servicio obligatorio, comparación en tiempo constante y CORS restringido

### Pendiente

- **A-06** Evaluación con Ragas y benchmark de latencia
- **D-02** Manual de usuario y documentación final

## Problemas frecuentes

### El chat dice "El asistente de IA no está disponible"

El microservicio de IA no está corriendo, el backend no lo encuentra o el token no coincide.
En desarrollo revisa `http://127.0.0.1:8001/health` y que `AI_SERVICE_URL` en `backend/.env`
apunte al puerto correcto. Con Docker usa `docker compose ps` y
`docker compose logs ai-service`, y comprueba que `AI_SERVICE_TOKEN` sea el mismo para backend e IA.

### El chat responde siempre "confianza 0%" o "similitud 0.0"

La caché del modelo de embeddings está corrupta o la colección está vacía.

```powershell
cd ai-service
Remove-Item -Recurse -Force "$env:USERPROFILE\.cache\huggingface\hub\models--sentence-transformers--paraphrase-multilingual-MiniLM-L12-v2"
py -3 scripts/seed_db.py
py -3 -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

### El chat responde "similitud (0.xx) inferior al umbral"

Es el comportamiento esperado cuando no hay un artículo suficientemente relacionado:
crea el ticket para que un agente lo revise. Si el tema sí está en la base, revisa que el
artículo esté `PUBLISHED` y que se haya reindexado.

## Seguridad

- Los archivos `.env` y `chroma_db/` están en `.gitignore` (no se suben a GitHub).
- Se eliminaron los archivos `__pycache__/*.pyc` del índice de git.
- `backend/.env.example` y `ai-service/.env.example` contienen solo valores placeholder.
- Las cuentas demo (`ChangeMe123!`) son solo para desarrollo. Cámbialas antes de producción.
- El sanador (sanitizer) tacha IPs, correos y valores de contraseñas/tokens antes de que el texto llegue al modelo de IA.
- El backend valida roles en cada endpoint (401/403). El frontend solo es una guardia de UX.
- Los correos se guardan normalizados (sin espacios y en minúsculas) y PostgreSQL impone unicidad sobre `lower(email)`: `Ana@X.com` y `ana@x.com` son la misma cuenta. No hay registro público; solo un ADMIN crea usuarios.
- La IA no publica su puerto y exige `AI_SERVICE_TOKEN` en todas las rutas salvo `/health`; el navegador nunca la llama directamente.
- Solo el gateway publica un puerto (`8888`); PostgreSQL, backend, IA y frontend quedan en la red interna de Docker.
- Rotación de claves: `npm run db:rotate-key -- --apply` (con `OLD_ENCRYPTION_KEY` y `NEW_ENCRYPTION_KEY`) re-cifra las columnas sensibles con la nueva clave; `npm run db:encrypt -- --verify` comprueba que todo se descifra con la vigente. El script es idempotente y hace una comprobación de redondeo antes de escribir.