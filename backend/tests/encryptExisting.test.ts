// B-04: the one-off migration that encrypts rows stored as plaintext before field encryption existed.
import { randomBytes } from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { rawPrisma } from '../src/db/client';
import { encryptExistingRows, verifyEncryption } from '../src/db/encryptExisting';
import { prisma } from '../src/prisma';
import { ENCRYPTED_PREFIX } from '../src/utils/fieldCrypto';
import { type Actors, loadActors, uniq } from './support/factory';

const key = config.encryptionKey;
let a: Actors;
beforeAll(async () => {
  a = await loadActors();
});

const total = (s: Awaited<ReturnType<typeof encryptExistingRows>>) => Object.values(s).reduce((n, c) => n + c.plaintext, 0);
const legacyTicket = (extra: Record<string, unknown> = {}) =>
  rawPrisma.ticket.create({
    data: { id: `TCK-20190101-${uniq().slice(0, 6).toUpperCase()}`, title: `Legacy ${uniq()}`, description: `legacy description ${uniq()}`, categoryId: a.hardware.id, requesterId: a.employee.id, ...extra },
  });

describe('encryptExistingRows', () => {
  it('dry run reports what it would do and writes nothing', async () => {
    const t = await legacyTicket({ location: 'legacy place', resolutionNotes: 'legacy notes for the dry run' });
    const before = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    const summary = await encryptExistingRows(rawPrisma, key, { apply: false });
    expect(summary['ticket.description'].plaintext).toBeGreaterThanOrEqual(1);
    expect(summary['ticket.location'].plaintext).toBeGreaterThanOrEqual(1);
    expect(await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).toEqual(before); // untouched
  });

  it('encrypts every plaintext value, across batches, and the API still reads the same text', async () => {
    const tickets = [];
    for (let i = 0; i < 7; i++) tickets.push(await legacyTicket({ location: i % 2 ? `place ${i}` : null, resolutionNotes: i % 3 ? null : `notes ${i}` }));
    const q = await rawPrisma.aiInteraction.create({ data: { userId: a.employee.id, querySanitized: `legacy question ${uniq()}`, answer: null } });
    await rawPrisma.aiFeedback.create({ data: { interactionId: q.id, userId: a.employee.id, rating: 3, comment: `legacy comment ${uniq()}` } });
    const expected = await Promise.all(tickets.map((t) => rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } })));

    const pending = (await verifyEncryption(rawPrisma, key)).plaintext;
    const summary = await encryptExistingRows(rawPrisma, key, { apply: true, batchSize: 3 }); // batches of 3: exercises the paging
    expect(total(summary)).toBe(pending);

    for (const before of expected) {
      const raw = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: before.id } });
      expect(raw.description.startsWith(ENCRYPTED_PREFIX)).toBe(true);
      expect(raw.location === null ? null : raw.location.startsWith(ENCRYPTED_PREFIX)).toBe(before.location === null ? null : true);
      expect(raw.resolutionNotes === null).toBe(before.resolutionNotes === null); // NULLs stay NULL, never "encrypted empty"
      const viaApp = await prisma.ticket.findUniqueOrThrow({ where: { id: before.id } });
      expect(viaApp).toMatchObject({ description: before.description, location: before.location, resolutionNotes: before.resolutionNotes });
    }
    const rawQ = await rawPrisma.aiInteraction.findUniqueOrThrow({ where: { id: q.id } });
    expect(rawQ.querySanitized.startsWith(ENCRYPTED_PREFIX)).toBe(true);
    expect(rawQ.answer).toBeNull();
    expect((await prisma.aiInteraction.findUniqueOrThrow({ where: { id: q.id } })).querySanitized).toMatch(/^legacy question/);
  });

  it('is idempotent: a second run changes nothing, and existing ciphertext is not re-encrypted', async () => {
    const t = await legacyTicket();
    await encryptExistingRows(rawPrisma, key, { apply: true });
    const afterFirst = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    const second = await encryptExistingRows(rawPrisma, key, { apply: true });
    expect(total(second)).toBe(0);
    expect(await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).toEqual(afterFirst); // byte-identical, same IV
  });

  it('values written through the application are already encrypted and are left alone', async () => {
    const t = await prisma.ticket.create({ data: { id: `TCK-20190101-${uniq().slice(0, 6).toUpperCase()}`, title: 'Via app', description: 'written by the app', categoryId: a.hardware.id, requesterId: a.employee.id } });
    const before = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    await encryptExistingRows(rawPrisma, key, { apply: true });
    expect(await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).toEqual(before);
  });

  it('handles a row that is half encrypted: only the plaintext column changes', async () => {
    const t = await legacyTicket({ location: 'plain location' });
    await prisma.ticket.update({ where: { id: t.id }, data: { resolutionNotes: 'encrypted by the app' } }); // resolutionNotes encrypted, description + location plaintext
    const mid = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    await encryptExistingRows(rawPrisma, key, { apply: true });
    const after = await rawPrisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.resolutionNotes).toBe(mid.resolutionNotes);
    expect(after.description.startsWith(ENCRYPTED_PREFIX) && (after.location ?? '').startsWith(ENCRYPTED_PREFIX)).toBe(true);
  });

  it('an interrupted run can simply be repeated: nothing is lost or encrypted twice', async () => {
    const made = [await legacyTicket(), await legacyTicket(), await legacyTicket(), await legacyTicket()];
    const originals = made.map((t) => t.description);
    let updates = 0;
    const crashing = new Proxy(rawPrisma, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop !== 'ticket') return value;
        return new Proxy(value, {
          get(delegate, method) {
            const fn = Reflect.get(delegate, method, delegate);
            return method === 'update' ? async (args: unknown) => { if (++updates === 3) throw new Error('simulated crash'); return fn.call(delegate, args); } : fn;
          },
        });
      },
    });
    await expect(encryptExistingRows(crashing, key, { apply: true, batchSize: 2 })).rejects.toThrow('simulated crash');
    await encryptExistingRows(rawPrisma, key, { apply: true, batchSize: 2 });
    for (const [i, t] of made.entries()) expect((await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).description).toBe(originals[i]);
    expect((await verifyEncryption(rawPrisma, key)).plaintext).toBe(0);
  });

  it('refuses to run through the encrypting client (its filters on encrypted columns are not allowed)', async () => {
    await expect(encryptExistingRows(prisma, key, { apply: false })).rejects.toThrow(/stored encrypted/);
  });
});

describe('verifyEncryption', () => {
  it('reports plaintext still present, then a clean bill after migrating', async () => {
    await legacyTicket();
    expect((await verifyEncryption(rawPrisma, key)).plaintext).toBeGreaterThan(0);
    await encryptExistingRows(rawPrisma, key, { apply: true });
    const clean = await verifyEncryption(rawPrisma, key);
    expect(clean).toMatchObject({ plaintext: 0, undecryptable: [] });
    expect(clean.encrypted).toBeGreaterThan(0);
  });

  it('with the wrong key it names every value it cannot decrypt (a restore with the wrong ENCRYPTION_KEY is caught here)', async () => {
    await encryptExistingRows(rawPrisma, key, { apply: true });
    const wrong = await verifyEncryption(rawPrisma, randomBytes(32));
    expect(wrong.encrypted).toBe(0);
    expect(wrong.undecryptable.length).toBeGreaterThan(0);
    expect(wrong.undecryptable[0]).toMatch(/^(ticket|aiInteraction|aiFeedback)\.\w+ id=/);
  });
});
