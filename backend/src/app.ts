import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config';
import { renderDocsHtml } from './docs';
import { openapiDocument } from './openapi';
import { asyncHandler, errorHandler, HttpError } from './utils/http';
import { authRouter } from './routes/auth';
import { ticketsRouter } from './routes/tickets';
import { adminRouter, categoriesRouter } from './routes/admin';
import { usersRouter } from './routes/users';
import { notificationsRouter } from './routes/notifications';
import { metricsRouter } from './routes/metrics';
import { attachmentsRouter } from './routes/attachments';
import { kbRouter } from './routes/kb';
import { aiRouter } from './routes/ai';

export const app = express();
// Behind Nginx every request arrives from the proxy: trust exactly that many hops, so req.ip (and the login rate limit)
// is the real client. Never `true`: that would let a client spoof X-Forwarded-For.
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(helmet());
app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: '1mb' }));

// Operational log for the live demo: method, path, status and latency. Never bodies, headers or tokens.
// Disabled during tests so their output stays readable.
if (process.env.NODE_ENV !== 'test') {
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      console.log(`[http] ${req.method} ${req.path} -> ${res.statusCode} (${Date.now() - startedAt}ms)`);
    });
    next();
  });
}

app.get('/health', (_req, res) => res.json({ ok: true }));

// ---- Explicit API contracts (criterion 3) ----
// The document is versioned in the repo (backend/docs/openapi.json) and served here. Both documentation
// routes are public on purpose: a contract is not data, and the repository is already public.
app.get('/api/v1/openapi.json', (_req, res) => res.json(openapiDocument));

app.get('/api/v1/docs', (req, res) => {
  const specUrl = req.query.spec === 'ai' ? '/api/v1/ai/openapi.json' : '/api/v1/openapi.json';
  // The page is static and only renders the contract with textContent; allow its inline script/style
  // without weakening the CSP for the rest of the API.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'self'; frame-ancestors 'none'",
  );
  res.type('html').send(renderDocsHtml(specUrl));
});

// Proxy the AI contract through the backend so it is reachable without exposing the AI service.
// The service token stays server-side; the AI microservice is never published.
let aiSpecCache: { body: string; at: number } | null = null;
app.get(
  '/api/v1/ai/openapi.json',
  asyncHandler(async (_req, res) => {
    if (!config.aiServiceUrl) throw new HttpError(503, 'The AI service is not configured.');
    if (!config.aiServiceToken) throw new HttpError(503, 'AI_SERVICE_TOKEN is not configured.');
    if (!aiSpecCache || Date.now() - aiSpecCache.at > 60_000) {
      let response: Response;
      try {
        response = await fetch(`${config.aiServiceUrl}/openapi.json`, {
          headers: { Authorization: `Bearer ${config.aiServiceToken}` },
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        throw new HttpError(502, 'The AI service contract is not available (it did not respond).');
      }
      if (!response.ok) throw new HttpError(502, `The AI service contract is not available (HTTP ${response.status}).`);
      aiSpecCache = { body: await response.text(), at: Date.now() };
    }
    res.type('application/json').send(aiSpecCache.body);
  }),
);

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/tickets', ticketsRouter);
app.use('/api/v1/categories', categoriesRouter);
app.use('/api/v1/admin', adminRouter);
app.use('/api/v1/users', usersRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1/metrics', metricsRouter);
app.use('/api/v1/attachments', attachmentsRouter);
app.use('/api/v1/kb', kbRouter);
app.use('/api/v1/ai', aiRouter);
app.use(errorHandler);
