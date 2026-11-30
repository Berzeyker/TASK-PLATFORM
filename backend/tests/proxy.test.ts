// B-04 / I-02: what changes when the API sits behind Nginx (TLS terminates there), plus startup validation of the key.
// The rate limiter lives in memory per app instance, so each test imports a fresh app with its own environment.
import { randomBytes } from 'crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uniq } from './support/factory';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function freshApp(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return (await import('../src/app')).app;
}
const attempt = (app: Awaited<ReturnType<typeof freshApp>>, xff?: string) => {
  const r = request(app).post('/api/v1/auth/login');
  return (xff ? r.set('X-Forwarded-For', xff) : r).send({ email: `nobody-${uniq()}@task.test`, password: 'x' });
};

describe('login rate limit behind a reverse proxy (TRUST_PROXY=1)', () => {
  it('limits each real client separately, and a spoofed X-Forwarded-For cannot dodge the limit', async () => {
    const app = await freshApp({ TRUST_PROXY: '1' });
    // Nginx appends the real address as the LAST entry; a client can only forge entries to its left
    for (let i = 1; i <= 30; i++) expect((await attempt(app, `10.0.0.${i}, 1.1.1.1`)).status, `request ${i}`).not.toBe(429);
    expect((await attempt(app, '10.9.9.9, 1.1.1.1')).status).toBe(429); // same client, however it labels itself
    expect((await attempt(app, '2.2.2.2')).status).not.toBe(429); // a different client has its own allowance
  });

  it('without TRUST_PROXY the header is ignored: a directly exposed API cannot be tricked into new buckets', async () => {
    const app = await freshApp({ TRUST_PROXY: '' });
    for (let i = 1; i <= 30; i++) expect((await attempt(app, `10.0.1.${i}`)).status, `request ${i}`).not.toBe(429);
    expect((await attempt(app, '10.9.9.9')).status).toBe(429); // every request came from the same socket
  });
});

describe('configuration is validated at startup', () => {
  it('CORS_ORIGIN may list several origins; each is authorized, anything else is not', async () => {
    const app = await freshApp({ CORS_ORIGIN: 'https://task.example.edu, http://localhost:5173' });
    for (const origin of ['https://task.example.edu', 'http://localhost:5173']) {
      expect((await request(app).get('/health').set('Origin', origin)).headers['access-control-allow-origin']).toBe(origin);
    }
    expect((await request(app).get('/health').set('Origin', 'https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
  });

  it.each([
    ['missing', ''],
    ['not base64', 'not-a-key'],
    ['too short', randomBytes(16).toString('base64')],
    ['hex', randomBytes(32).toString('hex')],
  ])('the app refuses to start with an ENCRYPTION_KEY that is %s', async (_name, value) => {
    vi.resetModules();
    vi.stubEnv('ENCRYPTION_KEY', value);
    await expect(import('../src/config')).rejects.toThrow(/ENCRYPTION_KEY/);
  });

  it('starts with a valid key', async () => {
    vi.resetModules();
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    expect((await import('../src/config')).config.encryptionKey).toHaveLength(32);
  });
});
