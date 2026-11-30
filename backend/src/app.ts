import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config';
import { errorHandler } from './utils/http';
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
app.get('/health', (_req, res) => res.json({ ok: true }));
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
