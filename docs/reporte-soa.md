# Reporte de cumplimiento SOA: T.A.S.K. — Plataforma de soporte (ITSM + Knowledge Base + IA)

**Equipo:** Mario Alexis Ceceñas Garcia, Gabriel Enrique Manzanarez Aguirre, Ethan Anakhir Montaño Pedroza, Alan Sebastian Ro Kim
**Repositorio:** <https://github.com/Berzeyker/TASK-PLATFORM>
**Rama:** `main`
**Commit evaluado:** `5d24ea9`
**Fecha:** 2026-12-04

> El presente documento se incorpora en el commit inmediatamente posterior sobre `main`. Toda la evidencia citada existe en el commit `5d24ea9`.

## Arquitectura en una frase

El navegador entra por un único gateway Nginx; el backend Express atiende tickets, base de conocimiento, usuarios y métricas sobre su propia base PostgreSQL y llama por HTTP al microservicio FastAPI de IA, que responde con RAG sobre su propio índice ChromaDB y, si no tiene confianza o está caído, el backend degrada a escalamiento humano.

## Servicios del sistema

| Servicio | Responsabilidad | Tecnología | Base de datos propia | Puerto |
| --- | --- | --- | --- | --- |
| `gateway` | Punto de entrada único y enrutamiento | Nginx 1.27 | — | `8888` público |
| `backend` | Dominio de tickets, KB, usuarios, notificaciones, métricas y auditoría; fachada del dominio de IA | Node 20 + Express 4 + Prisma 5 + TypeScript | PostgreSQL (Neon en producción; contenedor `db` por defecto) | `3000` interno |
| `ai-service` | Dominio de IA: indexa artículos y responde consultas RAG con fuentes y confianza | Python 3.11 + FastAPI + ChromaDB + Groq | ChromaDB (`/app/chroma_db`) | `8001` interno |
| `frontend` | Cliente SPA para empleado, agente, manager y admin | React 19 + Vite 8 + TypeScript | — (no persiste datos) | `80` interno |

Los dos servicios de dominio son `backend` y `ai-service`; `frontend` es el cliente y `gateway` es infraestructura de entrada.

## Tabla de cumplimiento

| # | Criterio | Estado | Evidencia (ruta, línea o enlace) | Brecha detectada | Acción correctiva y responsable |
| --- | --- | --- | --- | --- | --- |
| 1 | Servicios independientes | **Cumple** | `backend/package.json:1-6` (build y dependencias), `ai-service/requirements.txt:1` + `ai-service/Dockerfile:1` (Python 3.11), `task-dashboard/package.json:1-6`; un Dockerfile por servicio: `backend/Dockerfile:1`, `ai-service/Dockerfile:1`, `task-dashboard/Dockerfile:1`. Responsabilidades: `backend` = tickets/KB; `ai-service` = RAG | Ninguna | — |
| 2 | Persistencia propia | **Cumple** | `backend/prisma/schema.prisma:5` (datasource PostgreSQL) y `backend/prisma/migrations/20261015012326_init/migration.sql:1`; cliente en `backend/src/prisma.ts:1-5`; Chroma propio en `ai-service/app/rag_engine.py:18-21` y `ai-service/app/config.py:23`; indexación en `ai-service/scripts/seed_db.py:1` y siembra idempotente de los mismos 35 artículos en Postgres al arrancar (`backend/prisma/seed.ts:1`, `backend/prisma/seed-data/kb-articles.json:1`). Verificación: `git grep -n -i -E "prisma\|postgres\|DATABASE_URL" -- ai-service` → sin coincidencias; `git grep -n -i chroma -- backend/src` → sin coincidencias. El backend solo envía artículos por HTTP (`backend/src/services/vectorStore.ts:50-59`) | El índice Chroma se reconstruye al recrear el contenedor porque no tiene volumen. Los 35 artículos del seed se recuperan solos (el backend los vuelve a sembrar en Postgres y el build de la IA reindexa los mismos ids), pero un artículo creado en vivo desaparece del índice hasta republicarlo | Añadir volumen nombrado para Chroma con reindexación al arrancar (post-entrega). Responsable: equipo |
| 3 | Contratos explícitos | **Cumple** | `backend/docs/openapi.json:1` y `ai-service/docs/openapi.json:1`; servidos en `backend/src/app.ts:43` (`/api/v1/openapi.json`), `backend/src/app.ts:45` (`/api/v1/docs`) y `backend/src/app.ts:60` (`/api/v1/ai/openapi.json`); generación en `backend/scripts/export-openapi.ts:1` y `ai-service/scripts/export_openapi.py:1`; contrato del backend en `backend/src/openapi.ts:1`; seguridad documentada en `ai-service/app/main.py:98` | Ninguna | — |
| 4 | Comunicación por red | **Cumple** | `backend/src/services/vectorStore.ts:83-118`: `fetch` al microservicio, `AbortSignal.timeout(8000)` y `catch` que devuelve `should_escalate: true` con `escalation_reason`; timeouts de 5 s (`:42`) y 8 s (`:67`, `:103`); dirección por entorno en `backend/src/config.ts:25`. No hay código de dominio compartido: `backend` y `ai-service` son proyectos separados | Ninguna | — |
| 5 | Punto de entrada común | **Cumple** | `docker-compose.yml:73-76`: servicio `gateway` con el único `ports: "8888:80"`; rutas en `deploy/nginx/compose.conf:25-47` (`/api/` → backend, `/` → frontend). En el servidor, `docker compose ps` muestra solo `gateway` con `0.0.0.0:8888->80`; backend, IA y PostgreSQL aparecen como `3000/tcp`, `8001/tcp` y `5432/tcp`, sin publicar | Ninguna | — |
| 6 | Despliegue independiente | **Cumple** | `backend/Dockerfile:1`, `ai-service/Dockerfile:1`, `task-dashboard/Dockerfile:1`; `docker-compose.yml:1` levanta `db`, `ai-service`, `backend`, `frontend` y `gateway`; pasos en `README.md:40` («Despliegue con Docker») | Ninguna | — |
| 7 | Descubrimiento de servicios | **Cumple** | `backend/src/config.ts:10,25-26` (CORS, `AI_SERVICE_URL` y `AI_SERVICE_TOKEN` desde entorno); `task-dashboard/src/config/env.ts:3` (`VITE_API_URL`, sin URL fija); `ai-service/app/config.py:23,28,31`; ejemplos en `backend/.env.example:24-26`, `ai-service/.env.example:7-12` y `task-dashboard/.env.example:1`. Verificación: `git grep -n -E "http://localhost:[0-9]+\|http://127\.0\.0\.1:[0-9]+" -- task-dashboard/src backend/src ai-service/app ':!**/*.test.*' ':!**/tests/**'` → sin coincidencias | Ninguna en código de producción; los tests y el harness de desarrollo fijan valores por entorno | — |
| 8 | Errores, versionado, pruebas y documentación | **Cumple** | `backend/src/utils/http.ts:17-31`: Zod → `400` con `issues`, `HttpError` → su código, Prisma `P2002`/`P2034` → `409`, fallo inesperado → `500` sin stack; rutas bajo `/api/v1` en `backend/src/app.ts:81-90`; CI en `.github/workflows/ci.yml:1` (frontend `:32`, backend `:51`, IA `:70`); README raíz `README.md:1` con diagrama de servicios (Mermaid); 491 tests de backend y 21 de frontend; workflow `CI` en verde sobre `d791c48` | El manual de usuario (D-02) quedó redactado en `docs/manual-usuario.md`; no es uno de los 4 elementos del criterio | Manual entregado (`docs/manual-usuario.md`). Responsable: equipo |
| 9 | Seguridad entre servicios | **Cumple** | `ai-service/app/main.py:29-61`: el servicio no arranca sin `AI_SERVICE_TOKEN`, exige token en todas las rutas salvo `/health` y compara con `secrets.compare_digest`; CORS restringido en `ai-service/app/main.py:36-42` y `backend/src/config.ts:10`; `${AI_SERVICE_TOKEN:?...}` en `docker-compose.yml:30,52`; `.gitignore:3` excluye `.env` y `git ls-files` solo versiona los cuatro `.env.example`; solo el gateway publica puerto (`docker-compose.yml:76`); los correos se recortan y pasan a minúsculas (`backend/src/utils/email.ts:1-16`) y PostgreSQL impone unicidad sobre `lower(email)` (migración `20261203000000_user_email_case_insensitive/migration.sql:1`), de modo que `Ana@x.com` y `ana@x.com` no pueden ser dos cuentas; solo un ADMIN crea usuarios (`backend/src/routes/admin.ts:62`). Verificado en el servidor: sin token → `401`; con token y cuerpo vacío → `422`; ACAO solo para el origen del túnel. La visibilidad de la IA también es una regla del backend: calcula los artículos que el rol puede leer (`backend/src/routes/ai.ts:23-35`) y el microservicio descarta cualquier otro antes de responder (`ai-service/app/rag_engine.py:191-224`), de modo que un artículo `AGENT` no puede citarse a un empleado. Los ids del índice se formatean en un único lugar (`backend/src/utils/articleId.ts:1-11`), de modo que coinciden con el seed (`KB-001`, ...) y con los 35 artículos que el backend siembra en Postgres (`backend/prisma/seed.ts:1`); sin esa alineación la lista de ids permitidos no encontraría nada y toda pregunta se escalaría | Las cuentas demo usan una contraseña documentada en el README (`ChangeMe123!`). No es un secreto real ni está en `.env`, pero debe rotarse antes de exponer la demo | Rotar las contraseñas de las cuentas demo antes de la demostración. Responsable: equipo. Fecha: 2026-12-04 |

## Plan de corrección

Máximo 5 acciones, ordenadas por impacto:

| # | Acción | Responsable | Fecha |
| --- | --- | --- | --- |
| 1 | Rotar las contraseñas de las cuentas demo y, si se compartieron, `JWT_SECRET` y `AI_SERVICE_TOKEN` (no rotar `ENCRYPTION_KEY` sin re-cifrar) | Equipo | 2026-12-04, antes de la demo |
| 2 | Añadir volumen nombrado para ChromaDB y un seed idempotente al arrancar, para conservar artículos creados en vivo | Equipo | Posterior a la entrega |
| 3 | Añadir rate limit a `/api/v1/docs` y `/api/v1/ai/openapi.json` | Equipo | Posterior a la entrega |
| 4 | Programar backup de Neon y probar la restauración | Equipo | Posterior a la entrega |
| 5 | Redactar el manual de usuario (D-02) y el guion de la demo | Equipo | Posterior a la entrega |

## Verificación en ejecución (servidor de la demo)

| Comprobación | Comando | Resultado |
| --- | --- | --- |
| Servicios arriba y solo el gateway publicado | `docker compose ps` | `gateway` con `0.0.0.0:8888->80`; `backend`, `ai-service`, `db` y `frontend` sin puerto público |
| Salud del backend | `curl -sS http://localhost:8888/health` | `{"ok":true}` |
| Migraciones aplicadas | `docker compose exec -T backend npx prisma migrate status` | `2 migrations found` · `Database schema is up to date!` |
| Frontend | `curl -sS -o /dev/null -w '%{http_code}' http://localhost:8888/` | `200` |
| Contrato del backend | `curl -sS http://localhost:8888/api/v1/openapi.json` | `200`, OpenAPI `3.0.3`, 28 rutas |
| Documentación navegable | `curl -sS -o /dev/null -w '%{http_code}' http://localhost:8888/api/v1/docs` | `200` |
| Contrato de la IA vía proxy | `curl -sS http://localhost:8888/api/v1/ai/openapi.json` | `200`, OpenAPI `3.1.0` (el backend usa el token de servicio) |
| IA sin token | `fetch` interno a `/api/v1/rag/troubleshoot` sin `Authorization` | `401` |
| CORS restringido | petición con `Origin: https://evil.example` | sin cabecera `Access-Control-Allow-Origin` |

## Guion de la demostración (sección 5)

1. Iniciar sesión como `employee@task.local`.
2. Crear un ticket con un adjunto y comprobar que aparece en «Mis tickets».
3. Consultar al asistente de IA y mostrar la respuesta con fuentes y porcentaje de confianza.
4. Hacer una pregunta fuera de la base de conocimiento y mostrar el escalamiento a humano.
5. Entrar como `agent@task.local`, asignar, resolver y cerrar el ticket.
6. Convertir la resolución en artículo de KB y publicarlo.
7. Volver a preguntar a la IA sobre el tema nuevo y comprobar que responde con el artículo recién publicado.
8. Llamar al microservicio de IA sin token y mostrar el `401`; abrir `/api/v1/docs` y `/api/v1/docs?spec=ai`.

## Declaración de honestidad

Confirmamos que la evidencia citada existe en la rama `main` y en el commit `5d24ea9`. Las brechas declaradas son reales, no afectan el estado «Cumple» de los criterios y se acompañan de su acción correctiva. El presente reporte se incorpora en el commit inmediatamente posterior sobre `main`.
