// Key rotation: values encrypted with the old key are re-encrypted with the new one, plaintext rows
// are encrypted too, and the operation is idempotent (an interrupted run can be repeated).
import { randomBytes } from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { rawPrisma } from '../src/db/client';
import { rotateEncryptionKey, verifyRotation } from '../src/db/rotateKey';
import { decryptField, encryptField } from '../src/utils/fieldCrypto';
import { type Actors, loadActors, uniq } from './support/factory';

const oldKey = randomBytes(32);
const newKey = config.encryptionKey;
let a: Actors;

beforeAll(async () => {
  a = await loadActors();
});

const legacyTicket = (extra: Record<string, unknown> = {}) =>
  rawPrisma.ticket.create({
    data: {
      id: `TCK-20190101-${uniq().slice(0, 6).toUpperCase()}`,
      title: `Rotate ${uniq()}`,
      description: encryptField(`secret ${uniq()}`, 'description', oldKey),
      categoryId: a.hardware.id,
      requesterId: a.employee.id,
      ...extra,
    },
  });

const written = (s: Awaited<ReturnType<typeof rotateEncryptionKey>>) =>
  Object.values(s).reduce((n, c) => n + c.reEncrypted + c.encrypted, 0);

describe('rotateEncryptionKey', () => {
  it('dry run reports the work and writes nothing', async () => {
    const t = await legacyTicket({ location: `plain place ${uniq()}` });
    const before = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });

    const summary = await rotateEncryptionKey(rawPrisma, oldKey, newKey, { apply: false });

    expect(summary['ticket.description'].reEncrypted).toBeGreaterThanOrEqual(1);
    expect(summary['ticket.location'].encrypted).toBeGreaterThanOrEqual(1);
    expect(await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).toEqual(before);
  });

  it('re-encrypts old ciphertext and encrypts plaintext with the new key', async () => {
    const secret = `secret ${uniq()}`;
    const plain = `plain place ${uniq()}`;
    const t = await rawPrisma.ticket.create({
      data: {
        id: `TCK-20190101-${uniq().slice(0, 6).toUpperCase()}`,
        title: `Rotate ${uniq()}`,
        description: encryptField(secret, 'description', oldKey),
        location: plain,
        categoryId: a.hardware.id,
        requesterId: a.employee.id,
      },
    });

    await rotateEncryptionKey(rawPrisma, oldKey, newKey, { apply: true, batchSize: 2 });

    const raw = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(decryptField(raw.description, 'description', newKey)).toBe(secret);
    expect(decryptField(raw.location as string, 'location', newKey)).toBe(plain);
    expect(() => decryptField(raw.description, 'description', oldKey)).toThrow(/wrong ENCRYPTION_KEY/);
  });

  it('is idempotent: a second run writes nothing', async () => {
    const second = await rotateEncryptionKey(rawPrisma, oldKey, newKey, { apply: true });
    expect(written(second)).toBe(0);
  });

  it('verify reports every value under the new key', async () => {
    const result = await verifyRotation(rawPrisma, oldKey, newKey);
    expect(result.undecryptable).toEqual([]);
    expect(result.withOldKey).toBe(0);
    expect(result.plaintext).toBe(0);
    expect(result.withNewKey).toBeGreaterThan(0);
  });
});
