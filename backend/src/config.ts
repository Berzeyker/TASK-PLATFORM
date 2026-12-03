import 'dotenv/config';
import path from 'path';
import { parseEncryptionKey } from './utils/fieldCrypto';
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('JWT_SECRET is required');
// B-04: fail at startup, not on the first ticket, if the key is missing or malformed
const encryptionKey = parseEncryptionKey(process.env.ENCRYPTION_KEY);
// CORS_ORIGIN may list several origins, comma separated (for example the dev server and the deployed URL).
// No fixed fallback: empty means "no cross-origin browser access", which is correct when the app is served same-origin.
const corsOrigins = (process.env.CORS_ORIGIN ?? '').split(',').map((o) => o.trim()).filter(Boolean);
// TRUST_PROXY = number of reverse proxies in front of Express (1 behind Nginx). Unset when Express is reached directly.
const trustProxyRaw = process.env.TRUST_PROXY?.trim();
const trustProxy = trustProxyRaw && /^\d+$/.test(trustProxyRaw) ? Number(trustProxyRaw) : 0;
export const config = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret,
  jwtExpiresInSeconds: 15 * 60, // short-lived tokens: JWT revocation strategy (decision 5)
  encryptionKey,
  corsOrigins,
  corsOrigin: corsOrigins[0], // the primary origin
  trustProxy,
  uploadDir: path.resolve(process.env.UPLOAD_DIR ?? 'uploads'),
  maxUploadBytes: 10 * 1024 * 1024, // 10 MB (section 11.4)
  // No fixed fallback: the AI address is deployment configuration and server.ts refuses to start without it.
  aiServiceUrl: (process.env.AI_SERVICE_URL ?? '').replace(/\/$/, ''),
  aiServiceToken: (process.env.AI_SERVICE_TOKEN ?? '').trim(),
};
