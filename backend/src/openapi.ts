// Contrato explícito de la API Express (criterio 3: contratos explícitos).
//
// Este objeto es la única fuente de verdad del contrato. Se sirve en:
//   GET /api/v1/openapi.json   (JSON)
//   GET /api/v1/docs           (página navegable, sin dependencias externas)
// y se exporta a backend/docs/openapi.json con `npm run openapi:export` para versionarlo.
//
// Al añadir o cambiar una ruta en src/routes/*.ts hay que actualizar este archivo: es la parte del
// contrato que el test de RBAC no puede detectar por sí solo.

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ref('Error') } },
});

const jsonBody = (schema: unknown) => ({
  required: true,
  content: { 'application/json': { schema } },
});

const ok = (schema: unknown, description = 'OK') => ({
  description,
  content: { 'application/json': { schema } },
});

const param = (name: string, where: 'path' | 'query', schema: object, description?: string) => ({
  name,
  in: where,
  required: where === 'path',
  ...(description ? { description } : {}),
  schema,
});

const ticketIdParam = param('id', 'path', { type: 'string' }, 'ID del ticket (TCK-YYYYMMDD-XXXXXX)');
const numericIdParam = (name = 'id') => param(name, 'path', { type: 'integer' });

const unauthorized = errorResponse('Falta el token o no es válido');
const forbidden = errorResponse('El rol autenticado no tiene permiso');
const notFound = errorResponse('El recurso no existe o no pertenece al usuario');
const conflict = errorResponse('La operación no es válida en el estado actual del recurso');
const validation = {
  description: 'Validación fallida (Zod)',
  content: {
    'application/json': {
      schema: {
        allOf: [ref('Error'), { type: 'object', properties: { issues: { type: 'array', items: { type: 'object' } } } }],
      },
    },
  },
};

export const openapiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'T.A.S.K. Backend API',
    version: '1.0.0',
    description:
      'API REST del backend Express: autenticación, tickets, base de conocimiento (KB), notificaciones, ' +
      'métricas, administración y puerta de entrada a la IA. El frontend nunca llama al microservicio ' +
      'de IA directamente: todas las peticiones pasan por esta API.\n\n' +
      'Autenticación: `Authorization: Bearer <JWT>` en todas las rutas salvo las marcadas como públicas. ' +
      'Los roles son EMPLOYEE, AGENT, MANAGER y ADMIN; el backend valida el rol en cada endpoint.',
  },
  servers: [
    { url: '/', description: 'Mismo host; en Docker el gateway publica solo el puerto 8888.' },
  ],
  tags: [
    { name: 'Sistema', description: 'Salud del servicio' },
    { name: 'Autenticación', description: 'Login y perfil' },
    { name: 'Tickets', description: 'Ciclo de vida de tickets y adjuntos' },
    { name: 'Knowledge Base', description: 'Artículos, búsqueda y ciclo de aprobación' },
    { name: 'IA', description: 'RAG, feedback y contrato del microservicio de IA' },
    { name: 'Notificaciones', description: 'Bandeja del usuario autenticado' },
    { name: 'Métricas', description: 'Indicadores para manager/admin' },
    { name: 'Administración', description: 'Usuarios, categorías y auditoría' },
    { name: 'Documentación', description: 'Contratos OpenAPI' },
  ],
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['Sistema'],
        summary: 'Salud del backend',
        security: [],
        responses: { '200': ok({ type: 'object', properties: { ok: { type: 'boolean', example: true } } }) },
      },
    },

    // ---------- Autenticación ----------
    '/api/v1/auth/login': {
      post: {
        tags: ['Autenticación'],
        summary: 'Iniciar sesión',
        description: 'Devuelve un JWT de 15 minutos. Tiene rate limit y bloqueo temporal tras varios intentos fallidos.',
        security: [],
        requestBody: jsonBody({
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: {
              type: 'string', format: 'email', maxLength: 254,
              description: 'Se recorta y se pasa a minúsculas antes de buscar la cuenta.',
            },
            password: { type: 'string', minLength: 1 },
          },
        }),
        responses: {
          '200': ok({
            type: 'object',
            required: ['accessToken', 'role'],
            properties: {
              accessToken: { type: 'string' },
              role: ref('Role'),
            },
          }),
          '401': errorResponse('Credenciales inválidas, cuenta inactiva o bloqueada'),
          '429': errorResponse('Demasiados intentos de login'),
        },
      },
    },
    '/api/v1/auth/me': {
      get: {
        tags: ['Autenticación'],
        summary: 'Perfil del usuario autenticado',
        responses: { '200': ok(ref('User')), '401': unauthorized },
      },
    },

    // ---------- Tickets ----------
    '/api/v1/tickets': {
      get: {
        tags: ['Tickets'],
        summary: 'Listar tickets',
        description: 'Un empleado solo ve los suyos; el personal ve todos. Paginado.',
        parameters: [
          param('status', 'query', ref('TicketStatus')),
          param('priority', 'query', ref('Priority')),
          param('page', 'query', { type: 'integer', minimum: 1, default: 1 }),
          param('pageSize', 'query', { type: 'integer', minimum: 1, maximum: 100, default: 20 }),
        ],
        responses: { '200': ok(ref('TicketPage')), '401': unauthorized },
      },
      post: {
        tags: ['Tickets'],
        summary: 'Crear ticket (EMPLOYEE)',
        requestBody: jsonBody(ref('TicketCreate')),
        responses: {
          '201': ok(ref('Ticket'), 'Ticket creado'),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
        },
      },
    },
    '/api/v1/tickets/{id}': {
      get: {
        tags: ['Tickets'],
        summary: 'Detalle de un ticket',
        description: 'El empleado solo puede leer sus propios tickets.',
        parameters: [ticketIdParam],
        responses: { '200': ok(ref('Ticket')), '401': unauthorized, '403': forbidden, '404': notFound },
      },
      put: {
        tags: ['Tickets'],
        summary: 'Actualizar ticket (AGENT, ADMIN)',
        description: 'Aplica las transiciones de estado permitidas; CLOSED es terminal.',
        parameters: [ticketIdParam],
        requestBody: jsonBody(ref('TicketUpdate')),
        responses: {
          '200': ok(ref('Ticket')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },
    '/api/v1/tickets/{id}/rating': {
      put: {
        tags: ['Tickets'],
        summary: 'Calificar un ticket cerrado (EMPLOYEE)',
        parameters: [ticketIdParam],
        requestBody: jsonBody({
          type: 'object',
          required: ['rating'],
          properties: { rating: { type: 'integer', minimum: 1, maximum: 5 } },
        }),
        responses: {
          '200': ok(ref('Ticket')),
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },
    '/api/v1/tickets/{id}/attachments': {
      post: {
        tags: ['Tickets'],
        summary: 'Subir adjuntos',
        description: 'Multipart con el campo files (máximo 5 archivos, 10 MB cada uno). Verifica el contenido real del archivo, no solo el MIME declarado.',
        parameters: [ticketIdParam],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['files'],
                properties: {
                  files: { type: 'array', maxItems: 5, items: { type: 'string', format: 'binary' } },
                },
              },
            },
          },
        },
        responses: {
          '201': ok({ type: 'array', items: ref('Attachment') }, 'Adjuntos creados'),
          '400': errorResponse('Sin archivos o formato/tamaño inválido'),
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },
    '/api/v1/tickets/{id}/convert-to-kb': {
      post: {
        tags: ['Tickets'],
        summary: 'Convertir la resolución en borrador de artículo (AGENT, ADMIN)',
        parameters: [ticketIdParam],
        responses: {
          '201': ok(ref('KbArticle'), 'Artículo borrador creado'),
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },

    // ---------- Categorías ----------
    '/api/v1/categories': {
      get: {
        tags: ['Administración'],
        summary: 'Listar categorías',
        parameters: [
          param('includeInactive', 'query', { type: 'string', enum: ['true', 'false'] }, 'Solo un ADMIN puede incluir inactivas'),
        ],
        responses: { '200': ok({ type: 'array', items: ref('Category') }), '401': unauthorized, '403': forbidden },
      },
      post: {
        tags: ['Administración'],
        summary: 'Crear categoría (ADMIN)',
        requestBody: jsonBody({ type: 'object', required: ['name'], properties: { name: { type: 'string', minLength: 2 } } }),
        responses: {
          '201': ok(ref('Category')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '409': conflict,
        },
      },
    },
    '/api/v1/categories/{id}': {
      put: {
        tags: ['Administración'],
        summary: 'Renombrar o (des)activar categoría (ADMIN)',
        parameters: [numericIdParam()],
        requestBody: jsonBody({
          type: 'object',
          minProperties: 1,
          properties: { name: { type: 'string', minLength: 2 }, isActive: { type: 'boolean' } },
        }),
        responses: {
          '200': ok(ref('Category')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },

    // ---------- Administración ----------
    '/api/v1/admin/users': {
      get: {
        tags: ['Administración'],
        summary: 'Listar usuarios (ADMIN)',
        responses: { '200': ok({ type: 'array', items: ref('User') }), '401': unauthorized, '403': forbidden },
      },
      post: {
        tags: ['Administración'],
        summary: 'Crear usuario (ADMIN)',
        requestBody: jsonBody({
          type: 'object',
          required: ['email', 'fullName', 'role', 'password'],
          properties: {
            email: {
              type: 'string', format: 'email', maxLength: 254,
              description: 'Se guarda recortado y en minúsculas; dos correos que solo difieren en mayúsculas son la misma cuenta.',
            },
            fullName: { type: 'string', minLength: 2 },
            role: ref('Role'),
            password: { type: 'string', minLength: 10 },
          },
        }),
        responses: {
          '201': ok(ref('User')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '409': conflict,
        },
      },
    },
    '/api/v1/admin/users/{id}': {
      put: {
        tags: ['Administración'],
        summary: 'Editar usuario (ADMIN)',
        description: 'Nombre, rol, activación y reseteo de contraseña. Un admin no puede desactivarse a sí mismo.',
        parameters: [numericIdParam()],
        requestBody: jsonBody({
          type: 'object',
          minProperties: 1,
          properties: {
            fullName: { type: 'string', minLength: 2 },
            role: ref('Role'),
            isActive: { type: 'boolean' },
            password: { type: 'string', minLength: 10 },
          },
        }),
        responses: {
          '200': ok(ref('User')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },
    '/api/v1/admin/audit': {
      get: {
        tags: ['Administración'],
        summary: 'Consultar la auditoría (ADMIN)',
        parameters: [
          param('action', 'query', { type: 'string' }),
          param('actorId', 'query', { type: 'integer' }),
          param('ticketId', 'query', { type: 'string' }),
          param('from', 'query', { type: 'string', format: 'date-time' }),
          param('to', 'query', { type: 'string', format: 'date-time' }),
          param('page', 'query', { type: 'integer', minimum: 1, default: 1 }),
          param('pageSize', 'query', { type: 'integer', minimum: 1, maximum: 100, default: 50 }),
        ],
        responses: {
          '200': ok({
            type: 'object',
            properties: {
              items: { type: 'array', items: ref('AuditLog') },
              total: { type: 'integer' },
              page: { type: 'integer' },
              pageSize: { type: 'integer' },
            },
          }),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
        },
      },
    },
    '/api/v1/users': {
      get: {
        tags: ['Administración'],
        summary: 'Listar agentes (AGENT, MANAGER, ADMIN)',
        description: 'Solo un ADMIN puede pedir roles distintos de AGENT.',
        parameters: [param('role', 'query', ref('Role'), 'Por defecto AGENT')],
        responses: { '200': ok({ type: 'array', items: ref('User') }), '401': unauthorized, '403': forbidden },
      },
    },

    // ---------- Notificaciones ----------
    '/api/v1/notifications': {
      get: {
        tags: ['Notificaciones'],
        summary: 'Notificaciones del usuario autenticado',
        parameters: [param('unread', 'query', { type: 'string', enum: ['true', 'false'] })],
        responses: {
          '200': ok({
            type: 'object',
            properties: {
              items: { type: 'array', items: ref('Notification') },
              unreadCount: { type: 'integer' },
            },
          }),
          '401': unauthorized,
        },
      },
    },
    '/api/v1/notifications/read-all': {
      put: {
        tags: ['Notificaciones'],
        summary: 'Marcar todas como leídas',
        responses: {
          '200': ok({ type: 'object', properties: { updated: { type: 'integer' } } }),
          '401': unauthorized,
        },
      },
    },
    '/api/v1/notifications/{id}/read': {
      put: {
        tags: ['Notificaciones'],
        summary: 'Marcar una notificación como leída',
        parameters: [numericIdParam()],
        responses: { '200': ok(ref('Notification')), '401': unauthorized, '404': notFound },
      },
    },

    // ---------- Métricas ----------
    '/api/v1/metrics': {
      get: {
        tags: ['Métricas'],
        summary: 'Indicadores del periodo (MANAGER, ADMIN)',
        parameters: [
          param('from', 'query', { type: 'string', format: 'date-time' }),
          param('to', 'query', { type: 'string', format: 'date-time' }),
          param('categoryId', 'query', { type: 'integer' }),
        ],
        responses: {
          '200': ok(ref('Metrics')),
          '400': errorResponse('Rango de fechas inválido'),
          '401': unauthorized,
          '403': forbidden,
        },
      },
    },
    '/api/v1/attachments/{id}': {
      get: {
        tags: ['Tickets'],
        summary: 'Descargar un adjunto',
        description: 'Comprueba que el usuario pueda ver el ticket antes de servir el archivo.',
        parameters: [numericIdParam()],
        responses: {
          '200': { description: 'Contenido binario del archivo', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
        },
      },
    },

    // ---------- Knowledge Base ----------
    '/api/v1/kb/search': {
      get: {
        tags: ['Knowledge Base'],
        summary: 'Búsqueda por palabras clave',
        description: 'Los empleados solo ven artículos publicados con visibilidad EMPLOYEE.',
        parameters: [param('q', 'query', { type: 'string', minLength: 2, maxLength: 100 }, 'Texto a buscar')],
        responses: {
          '200': ok({ type: 'array', items: ref('KbArticleSummary') }),
          '400': validation,
          '401': unauthorized,
        },
      },
    },
    '/api/v1/kb/articles': {
      get: {
        tags: ['Knowledge Base'],
        summary: 'Listar artículos (AGENT, MANAGER, ADMIN)',
        parameters: [param('status', 'query', ref('ArticleStatus'))],
        responses: {
          '200': ok({ type: 'array', items: ref('KbArticleSummary') }),
          '401': unauthorized,
          '403': forbidden,
        },
      },
      post: {
        tags: ['Knowledge Base'],
        summary: 'Crear borrador (AGENT, ADMIN)',
        requestBody: jsonBody(ref('KbArticleWrite')),
        responses: {
          '201': ok(ref('KbArticle')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
        },
      },
    },
    '/api/v1/kb/articles/{id}': {
      get: {
        tags: ['Knowledge Base'],
        summary: 'Detalle de un artículo',
        parameters: [numericIdParam()],
        responses: {
          '200': ok(ref('KbArticle')),
          '401': unauthorized,
          '404': notFound,
        },
      },
      put: {
        tags: ['Knowledge Base'],
        summary: 'Editar un borrador (AGENT, ADMIN)',
        description: 'Solo el autor o un ADMIN, y solo si el artículo está en DRAFT.',
        parameters: [numericIdParam()],
        requestBody: jsonBody(ref('KbArticleWritePatch')),
        responses: {
          '200': ok(ref('KbArticle')),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },
    '/api/v1/kb/articles/{id}/status': {
      put: {
        tags: ['Knowledge Base'],
        summary: 'Cambiar el estado del artículo',
        description:
          'Ciclo: DRAFT → UNDER_REVIEW → APPROVED → PUBLISHED → ARCHIVED. ' +
          'La aprobación y publicación requieren MANAGER/ADMIN y que no sea el propio autor.',
        parameters: [numericIdParam()],
        requestBody: jsonBody({
          type: 'object',
          required: ['status'],
          properties: { status: ref('ArticleStatus') },
        }),
        responses: {
          '200': ok({
            type: 'object',
            properties: { updated: ref('KbArticle'), previous: ref('ArticleStatus') },
          }),
          '400': validation,
          '401': unauthorized,
          '403': forbidden,
          '404': notFound,
          '409': conflict,
        },
      },
    },

    // ---------- IA ----------
    '/api/v1/ai/query': {
      post: {
        tags: ['IA'],
        summary: 'Consultar el asistente RAG',
        description:
          'El backend llama al microservicio de IA con el token de servicio, guarda la interacción y ' +
          'devuelve la respuesta con fuentes y confianza. Si la IA no está disponible, responde con ' +
          'should_escalate=true en vez de fallar.',
        requestBody: jsonBody({
          type: 'object',
          required: ['title', 'description'],
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200 },
            description: { type: 'string', minLength: 1, maxLength: 4000 },
            top_k: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
            ticketId: { type: 'string' },
          },
        }),
        responses: {
          '200': ok(ref('AiQueryResult')),
          '400': validation,
          '401': unauthorized,
        },
      },
    },
    '/api/v1/ai/feedback': {
      post: {
        tags: ['IA'],
        summary: 'Calificar una respuesta de la IA',
        description: 'Solo el usuario dueño de la interacción puede calificarla.',
        requestBody: jsonBody({
          type: 'object',
          required: ['interactionId', 'rating'],
          properties: {
            interactionId: { type: 'integer', minimum: 1 },
            rating: { type: 'integer', minimum: 1, maximum: 5 },
            comment: { type: 'string', maxLength: 2000 },
          },
        }),
        responses: {
          '201': ok({ type: 'object', properties: { id: { type: 'integer' } } }, 'Feedback guardado'),
          '400': validation,
          '401': unauthorized,
          '404': notFound,
        },
      },
    },
    '/api/v1/ai/openapi.json': {
      get: {
        tags: ['IA', 'Documentación'],
        summary: 'Contrato OpenAPI del microservicio de IA',
        description:
          'El backend lo pide al microservicio con el token de servicio y lo devuelve por el gateway. ' +
          'Así el contrato es visible sin exponer el servicio de IA.',
        security: [],
        responses: {
          '200': ok({ type: 'object' }, 'Documento OpenAPI 3.1 del microservicio'),
          '502': errorResponse('El microservicio de IA no respondió'),
        },
      },
    },

    // ---------- Documentación ----------
    '/api/v1/openapi.json': {
      get: {
        tags: ['Documentación'],
        summary: 'Contrato OpenAPI de este backend',
        security: [],
        responses: { '200': ok({ type: 'object' }, 'Documento OpenAPI 3.0.3') },
      },
    },
    '/api/v1/docs': {
      get: {
        tags: ['Documentación'],
        summary: 'Documentación navegable',
        description: 'Página HTML autocontenida que renderiza el contrato. `?spec=ai` muestra el contrato del microservicio de IA.',
        security: [],
        parameters: [param('spec', 'query', { type: 'string', enum: ['backend', 'ai'], default: 'backend' })],
        responses: { '200': { description: 'Página HTML', content: { 'text/html': { schema: { type: 'string' } } } } },
      },
    },
  },

  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT de sesión emitido por POST /api/v1/auth/login (15 minutos).',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: { error: { type: 'string' } },
      },
      Role: { type: 'string', enum: ['EMPLOYEE', 'AGENT', 'MANAGER', 'ADMIN'] },
      TicketStatus: { type: 'string', enum: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'] },
      Priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
      ArticleStatus: { type: 'string', enum: ['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED'] },
      User: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          email: { type: 'string', format: 'email', maxLength: 254 },
          fullName: { type: 'string' },
          role: ref('Role'),
          isActive: { type: 'boolean' },
        },
      },
      Category: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          isActive: { type: 'boolean' },
        },
      },
      Ticket: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'TCK-20261203-ABC123' },
          title: { type: 'string' },
          description: { type: 'string' },
          status: ref('TicketStatus'),
          priority: ref('Priority'),
          origin: { type: 'string', enum: ['MANUAL', 'AI_ESCALATION'] },
          categoryId: { type: 'integer', nullable: true },
          requesterId: { type: 'integer' },
          assignedAgentId: { type: 'integer', nullable: true },
          affectedDevice: { type: 'string', nullable: true },
          location: { type: 'string', nullable: true },
          resolutionNotes: { type: 'string', nullable: true },
          satisfactionRating: { type: 'integer', nullable: true, minimum: 1, maximum: 5 },
          createdAt: { type: 'string', format: 'date-time' },
          assignedAt: { type: 'string', format: 'date-time', nullable: true },
          resolvedAt: { type: 'string', format: 'date-time', nullable: true },
          closedAt: { type: 'string', format: 'date-time', nullable: true },
          category: { ...ref('Category'), nullable: true },
          requester: ref('User'),
          assignedAgent: { ...ref('User'), nullable: true },
          attachments: { type: 'array', items: ref('Attachment') },
        },
      },
      TicketCreate: {
        type: 'object',
        required: ['title', 'description', 'categoryId'],
        properties: {
          title: { type: 'string', minLength: 5, maxLength: 150 },
          description: { type: 'string', minLength: 10 },
          categoryId: { type: 'integer' },
          affectedDevice: { type: 'string' },
          location: { type: 'string' },
        },
      },
      TicketUpdate: {
        type: 'object',
        properties: {
          status: ref('TicketStatus'),
          agentId: { type: 'integer' },
          priority: ref('Priority'),
          categoryId: { type: 'integer' },
          resolutionNotes: { type: 'string' },
        },
      },
      TicketPage: {
        type: 'object',
        properties: {
          items: { type: 'array', items: ref('Ticket') },
          total: { type: 'integer' },
          page: { type: 'integer' },
          pageSize: { type: 'integer' },
        },
      },
      Attachment: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          fileName: { type: 'string' },
          mimeType: { type: 'string' },
          sizeBytes: { type: 'integer' },
        },
      },
      KbArticleSummary: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          title: { type: 'string' },
          status: ref('ArticleStatus'),
          tags: { type: 'array', items: { type: 'string' } },
          categoryId: { type: 'integer', nullable: true },
          authorId: { type: 'integer' },
          version: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
          publishedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      KbArticle: {
        allOf: [
          ref('KbArticleSummary'),
          {
            type: 'object',
            properties: {
              content: { type: 'string' },
              visibilityRole: ref('Role'),
              sourceTicketId: { type: 'string', nullable: true },
            },
          },
        ],
      },
      KbArticleWrite: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string', minLength: 5, maxLength: 200 },
          content: { type: 'string', minLength: 10 },
          categoryId: { type: 'integer' },
          tags: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 30 } },
          visibilityRole: ref('Role'),
        },
      },
      KbArticleWritePatch: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 5, maxLength: 200 },
          content: { type: 'string', minLength: 10 },
          categoryId: { type: 'integer' },
          tags: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 30 } },
          visibilityRole: ref('Role'),
        },
      },
      Notification: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          userId: { type: 'integer' },
          ticketId: { type: 'string', nullable: true },
          message: { type: 'string' },
          isRead: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Metrics: {
        type: 'object',
        properties: {
          range: {
            type: 'object',
            properties: { from: { type: 'string', format: 'date-time' }, to: { type: 'string', format: 'date-time' } },
          },
          totalTickets: { type: 'integer' },
          byStatus: { type: 'object', additionalProperties: { type: 'integer' } },
          byPriority: { type: 'object', additionalProperties: { type: 'integer' } },
          ticketsPerDay: {
            type: 'array',
            items: {
              type: 'object',
              properties: { date: { type: 'string', format: 'date' }, count: { type: 'integer' } },
            },
          },
          resolvedCount: { type: 'integer' },
          mttrHours: { type: 'number', nullable: true },
          deflectedCount: { type: 'integer' },
          deflectionRate: { type: 'number', nullable: true },
        },
      },
      AiSource: {
        type: 'object',
        properties: {
          article_id: { type: 'string' },
          title: { type: 'string' },
          category: { type: 'string' },
          similarity_score: { type: 'number' },
        },
      },
      AiQueryResult: {
        type: 'object',
        properties: {
          resolved_by_ai: { type: 'boolean' },
          suggested_category: { type: 'string', nullable: true },
          confidence: { type: 'number' },
          suggestion: { type: 'string', nullable: true },
          sources: { type: 'array', items: ref('AiSource') },
          should_escalate: { type: 'boolean' },
          escalation_reason: { type: 'string', nullable: true },
          interactionId: { type: 'integer', description: 'ID guardado en PostgreSQL para enviar feedback' },
        },
      },
      AuditLog: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          ticketId: { type: 'string', nullable: true },
          actorId: { type: 'integer', nullable: true },
          actorType: { type: 'string', enum: ['HUMAN', 'AI', 'SYSTEM'] },
          action: { type: 'string' },
          oldValue: { type: 'object', nullable: true },
          newValue: { type: 'object', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          actor: { ...ref('User'), nullable: true },
        },
      },
    },
  },
} as const;
