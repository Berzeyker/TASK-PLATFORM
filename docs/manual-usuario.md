# Manual de Usuario — T.A.S.K. Plataforma de Soporte (ITSM + Knowledge Base + IA)

**Proyecto:** T.A.S.K. — Plataforma de soporte (ITSM + Knowledge Base + RAG)
**Rama:** `main`
**Commit del manual:** se redacta sobre el código de `57031e5`

---

## 1. Introducción

T.A.S.K. es la plataforma de soporte del equipo: centraliza los **tickets de soporte (ITSM)**, la
**base de conocimiento (KB)** y el **asistente de IA con RAG**, todo bajo un **punto de entrada único**
(gateway). El usuario final (empleado) reporta un problema, la IA le puede resolver desde los
manuales publicados o escalarlo a un agente humano, y la resolución de los agentes puede convertirse
en nuevo conocimiento.

El manual cubre los cuatro roles del sistema: **Empleado**, **Agente**, **Manager** y **Admin**.

## 2. Cuentas de demostración

| Rol | Correo | Contraseña |
|---|---|---|
| Empleado | `employee@task.local` | `ChangeMe123!` |
| Agente | `agent@task.local` | `ChangeMe123!` |
| Manager | `manager@task.local` | `ChangeMe123!` |
| Admin | `admin@task.local` | `ChangeMe123!` |

> **Seguridad:** las contraseñas de demostración son conocidas por diseño y **deben rotarse antes de
> cualquier exposición real**. No se registran usuarios públicos: solo un ADMIN crea cuentas.

## 3. Acceso e inicio de sesión

1. Entrar a `https://<túnel>/` (punto de entrada único del stack) o a `http://localhost:8888` en local.
2. Introducir el correo y la contraseña.
3. El frontend llama a `/api/v1/auth/login` (JWT). Los datos sensibles viajan por defecto sin cifrar
   (la **cifratación por campo** aplica a lo que se **almacena**: descripción del ticket, notas de
   resolución, `querySanitized`, respuesta de IA, comentario de feedback).

### Tema visual

El tema oscuro es el valor por defecto; el usuario puede cambiarlo en la UI y queda guardado en
`localStorage` (`task-theme`).

## 4. Como Empleado

### 4.1 Crear un ticket (Portal)

1. Iniciar sesión como empleado.
2. Ir a **Mis solicitudes** (`/portal`).
3. Pulsar **Crear ticket** (`+`).
4. Completar el formulario: título, descripción (mín. 10 caracteres), categoría (obligatoria),
   dispositivo (opcional), ubicación (opcional).
5. Adjuntar archivos (PDF/PNG/TXT, máx. 10 MB).
6. Enviar.

Al enviar, el ticket puede pasar por el widget de IA (con resolución o con **«No resolvió / Crear
ticket»**) y llegar a la cola.

### 4.2 Seguimiento de tickets

- Ver el estado (Open → In Progress → Resolved → Closed, con transiciones por reglas).
- Calificar la satisfacción (`PUT /api/v1/tickets/:id/rating`).

### 4.3 Consultar al asistente IA

- Ir a **Asistente** (`/assistant`).
- Preguntar por el síntoma; la IA responde con **fuentes** (citas) y **confianza** si los encuentra.
- Si la confianza está por debajo del umbral (BR-04, por defecto `0.70`) o la base no tiene datos, la IA
  responde **«escalar a humano»**.
- Poder dar feedback (sí/no resolvió, estrellas) sobre la respuesta.

## 5. Como Agente

### 5.1 Cola de tickets

1. Iniciar sesión como agente → **Cola** (`/queue`).
2. Ver tickets asignados o de toda la cola.
3. Clasificar: categoría y prioridad → **Guardar clasificación**.
4. **Tomar ticket** (si está sin asignar) o **Asignar** a otro agente.
5. **Iniciar trabajo** al tener el ticket.
6. Escribir **notas de resolución** (mín. 20 caracteres/números, sin acentos).
7. **Resolver ticket** y, opcionalmente, **Cerrar**.

### 5.2 Convertir la resolución en conocimiento

- Con el ticket resuelto, usar **Convertir en artículo KB** (desde el detalle del ticket): crea un
  borrador en la KB con la resolución como contenido.

### 5.3 Ciclo de vida de un artículo

1. Borrador → **En revisión** (requiere revisor).
2. Revisor (Manager/Admin) → **Aprobado** → **Publicado** (o de vuelta a Borrador).
3. Publicar desde el panel **Base de conocimiento** (`/kb`).
4. Al publicar, el backend indexa el artículo en ChromaDB para la IA (`syncArticleIndex`).

### 5.4 Asignación y permisos

- Solo AGENT/MANAGER/ADMIN ven la gestión de artículos y clasificación.
- Un empleado solo ve artículos publicados con visibilidad `EMPLOYEE`; los agentes ven los publicados
  (incluidas visibilidades `AGENT`/`MANAGER`).

## 6. Como Manager / Admin

- Revisar, aprobar y publicar artículos en la KB (`/kb`).
- Ver tickets de toda la organización.
- Gestionar usuarios y categorías (solo ADMIN crea usuarios).

## 7. Flujo con la IA (resumen)

1. El empleado pregunta en el **Asistente**.
2. El backend calcula los artículos visibles según el rol y envía la lista al microservicio de IA.
3. El motor RAG busca en ChromaDB y filtra por visibilidad.
4. Si la similitud supera `SIMILARITY_THRESHOLD` (0.70), el modelo redacta la respuesta citando fuentes.
5. Si no hay contexto suficiente o baja confianza → escalamiento a humano (el ticket queda visible).

## 8. Seguridad (del usuario)

- El usuario solo accede por el gateway (`8888`); los servicios internos no están publicados.
- El backend → IA exige token compartido (`AI_SERVICE_TOKEN`).
- Los campos sensibles se cifran al almacenar (AES-256, rotación disponible).
- Emails normalizados y únicos en minúsculas.

## 9. Solución de problemas

| Síntoma | Acción |
|---|---|
| La IA no responde | Comprobar estado del contenedor `ai-service`; si está `healthy`, verificar `GROQ_API_KEY`. |
| La IA escala siempre | Base sin artículos publicados o similitud por debajo del umbral. |
| Ticket no se clasifica | Completar categoría y prioridad. |
| No se ve un artículo publicado | Verificar `status: PUBLISHED` y visibilidad; el índice de la IA se reindexa al publicar. |

---

**Fin del manual.** Las versiones vigentes de los contratos y la arquitectura están en `README.md` y `docs/reporte-soa.md`.
