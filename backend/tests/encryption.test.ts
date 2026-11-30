// B-04: field-level encryption (NFR-01, LFPDPPP). The API works with plaintext; what is STORED is ciphertext.
// `rawPrisma` reads values exactly as they sit in the database, which is what querying Neon directly would show.
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { rawPrisma } from '../src/db/client';
import { ENCRYPTED_FIELDS } from '../src/db/fieldEncryption';
import { prisma } from '../src/prisma';
import { ENCRYPTED_PREFIX } from '../src/utils/fieldCrypto';
import { type Actors, auth, GOOD_NOTES, loadActors, makeTicket, uniq } from './support/factory';

let a: Actors;
beforeAll(async () => {
  a = await loadActors();
});

type Who = Parameters<typeof auth>[0];
const req = (method: 'get' | 'post' | 'put', path: string, who: Who, body?: object) => {
  const r = request(app)[method](`/api/v1${path}`).set('Authorization', auth(who));
  return body ? r.send(body) : r;
};
const stored = (id: string) => rawPrisma.ticket.findUniqueOrThrow({ where: { id } });
const isCipher = (v: unknown) => typeof v === 'string' && v.startsWith(ENCRYPTED_PREFIX);

async function createViaApi(extra: Record<string, unknown> = {}) {
  const secrets = { description: `desc-${uniq()} Mi contraseña de red no funciona`, device: `Laptop-${uniq()}`, location: `Piso ${uniq()}` };
  const res = await req('post', '/tickets', a.employee, {
    title: `Cifrado ${uniq()}`, description: secrets.description, categoryId: a.hardware.id, affectedDevice: secrets.device, location: secrets.location, ...extra,
  });
  expect(res.status).toBe(201);
  return { id: res.body.id as string, res, secrets };
}

describe('what is stored is ciphertext, what the API returns is plaintext', () => {
  it('a new ticket: description, device and location are encrypted at rest', async () => {
    const { id, res, secrets } = await createViaApi();
    expect(res.body).toMatchObject({ description: secrets.description, affectedDevice: secrets.device, location: secrets.location });

    const raw = await stored(id);
    for (const field of ['description', 'affectedDevice', 'location'] as const) {
      expect(isCipher(raw[field]), field).toBe(true);
    }
    const everythingStored = JSON.stringify(raw);
    for (const secret of Object.values(secrets)) expect(everythingStored).not.toContain(secret);
    expect(raw.title).toBe(res.body.title); // titles stay readable on purpose (lists, notifications)
    expect(raw.resolutionNotes).toBeNull(); // nothing to encrypt: null stays null
  });

  it('every read path returns plaintext: detail, list, as employee and as staff', async () => {
    const { id, secrets } = await createViaApi();
    for (const who of [a.employee, a.agent, a.manager, a.admin]) {
      const detail = await req('get', `/tickets/${id}`, who);
      expect(detail.body).toMatchObject({ description: secrets.description, affectedDevice: secrets.device, location: secrets.location });
    }
    const list = await req('get', '/tickets?pageSize=100', a.agent);
    const row = list.body.items.find((t: { id: string }) => t.id === id);
    expect(row.description).toBe(secrets.description);
    expect(JSON.stringify(list.body)).not.toContain(ENCRYPTED_PREFIX); // no ciphertext ever leaks to a client
  });

  it('resolution notes: encrypted at rest, and BR-02 still counts the DECRYPTED text', async () => {
    const t = await makeTicket(a, { status: 'ASSIGNED', assignedAgentId: a.agent.id });
    const notes = `notes-${uniq()} ${GOOD_NOTES}`;
    expect((await req('put', `/tickets/${t.id}`, a.agent, { resolutionNotes: notes })).status).toBe(200);
    expect(isCipher((await stored(t.id)).resolutionNotes)).toBe(true);
    expect(JSON.stringify(await stored(t.id))).not.toContain(notes);

    // the stored (encrypted) notes are what satisfies BR-02 here: no notes are sent with the status change
    expect((await req('put', `/tickets/${t.id}`, a.agent, { status: 'RESOLVED' })).status).toBe(200);
    expect((await req('get', `/tickets/${t.id}`, a.employee)).body.resolutionNotes).toBe(notes);

    // and short stored notes are still refused (the encrypted length is never what gets counted)
    const short = await makeTicket(a, { status: 'RESOLVED', assignedAgentId: a.agent.id, resolutionNotes: 'short' });
    expect(isCipher((await stored(short.id)).resolutionNotes)).toBe(true);
    expect((await req('put', `/tickets/${short.id}`, a.agent, { status: 'CLOSED' })).status).toBe(400);
  });

  it('convert-to-kb copies the DECRYPTED notes into the (unencrypted) knowledge base', async () => {
    const notes = `kb-${uniq()} Reiniciar el servicio de impresion y limpiar la cola de trabajos`;
    const t = await makeTicket(a, { status: 'RESOLVED', assignedAgentId: a.agent.id, resolutionNotes: notes });
    const res = await req('post', `/tickets/${t.id}/convert-to-kb`, a.agent);
    expect(res.status).toBe(201);
    const article = await rawPrisma.kbArticle.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(article.content).toContain(notes);
    expect(JSON.stringify(article)).not.toContain(ENCRYPTED_PREFIX);
  });

  it('text that merely looks like ciphertext is still encrypted on write and comes back unchanged', async () => {
    const lookalike = 'enc:v1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB==:CCCC';
    const { id, res } = await createViaApi({ description: lookalike });
    expect(res.body.description).toBe(lookalike);
    expect((await stored(id)).description).not.toBe(lookalike);
    expect((await req('get', `/tickets/${id}`, a.agent)).body.description).toBe(lookalike);
  });

  it('accents, emoji and long text survive the round trip', async () => {
    const text = `Contraseña ñ ¿qué? 🔥 日本語 ${'x'.repeat(1500)}`;
    const { id } = await createViaApi({ description: text });
    expect((await req('get', `/tickets/${id}`, a.agent)).body.description).toBe(text);
  });

  it('no other table ever receives the sensitive text: audit log and notifications hold none of it', async () => {
    const { id, secrets } = await createViaApi();
    await req('put', `/tickets/${id}`, a.agent, { agentId: a.agent.id, resolutionNotes: `private-${secrets.device}` });
    await req('put', `/tickets/${id}`, a.agent, { status: 'IN_PROGRESS' });
    const spill = JSON.stringify([await rawPrisma.auditLog.findMany({ where: { ticketId: id } }), await rawPrisma.notification.findMany({ where: { ticketId: id } })]);
    for (const secret of [secrets.description, secrets.device, secrets.location, `private-${secrets.device}`]) expect(spill).not.toContain(secret);
  });
});

describe('rows written before B-04 (plaintext) keep working', () => {
  it('are read as they are, and only the field you edit gets encrypted', async () => {
    const legacy = await rawPrisma.ticket.create({
      data: { id: `TCK-20200101-${uniq().slice(0, 6).toUpperCase()}`, title: 'Legacy ticket', description: 'legacy plaintext description', categoryId: a.hardware.id, requesterId: a.employee.id, status: 'ASSIGNED', assignedAgentId: a.agent.id, location: 'legacy place' },
    });
    expect((await req('get', `/tickets/${legacy.id}`, a.agent)).body).toMatchObject({ description: 'legacy plaintext description', location: 'legacy place' });
    await req('put', `/tickets/${legacy.id}`, a.agent, { resolutionNotes: GOOD_NOTES });
    const raw = await stored(legacy.id);
    expect(isCipher(raw.resolutionNotes)).toBe(true);
    expect(raw.description).toBe('legacy plaintext description'); // untouched until the migration runs
  });
});

describe('tampering is detected, never silently returned', () => {
  const flipLast = (value: string) => {
    const parts = value.split(':');
    const ct = Buffer.from(parts[4], 'base64');
    ct[0] ^= 0x01;
    parts[4] = ct.toString('base64');
    return parts.join(':');
  };

  it('a modified ciphertext fails the request (500), leaks nothing, and the ticket recovers when restored', async () => {
    const { id, secrets } = await createViaApi();
    const original = (await stored(id)).description;
    await rawPrisma.ticket.update({ where: { id }, data: { description: flipLast(original) } });
    const res = await req('get', `/tickets/${id}`, a.agent);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(JSON.stringify(res.body)).not.toContain(secrets.description);
    await rawPrisma.ticket.update({ where: { id }, data: { description: original } });
    expect((await req('get', `/tickets/${id}`, a.agent)).status).toBe(200);
  });

  it('ciphertext copied from one column to another is rejected (the field name is authenticated)', async () => {
    const t = await makeTicket(a, { status: 'ASSIGNED', assignedAgentId: a.agent.id, resolutionNotes: GOOD_NOTES });
    const raw = await stored(t.id);
    await rawPrisma.ticket.update({ where: { id: t.id }, data: { description: raw.resolutionNotes as string } });
    expect((await req('get', `/tickets/${t.id}`, a.agent)).status).toBe(500);
    await rawPrisma.ticket.update({ where: { id: t.id }, data: { description: raw.description } }); // leave no corrupt row on a shared database
  });
});

describe('AI records (used by B-06) are encrypted too', () => {
  it('query, answer and feedback comment are ciphertext at rest and plaintext through prisma, including nested includes', async () => {
    const t = await makeTicket(a);
    const q = `question-${uniq()} how do I reset my password`;
    const ans = `answer-${uniq()} open the portal and choose reset`;
    const created = await prisma.aiInteraction.create({ data: { userId: a.employee.id, ticketId: t.id, querySanitized: q, answer: ans, outcome: 'DEFLECTED' } });
    expect(created).toMatchObject({ querySanitized: q, answer: ans });
    const comment = `comment-${uniq()} it did not help`;
    await prisma.aiFeedback.create({ data: { interactionId: created.id, userId: a.employee.id, rating: 2, comment } });

    const raw = await rawPrisma.aiInteraction.findUniqueOrThrow({ where: { id: created.id } });
    expect(isCipher(raw.querySanitized) && isCipher(raw.answer)).toBe(true);
    expect(JSON.stringify(raw)).not.toContain(q);
    expect(isCipher((await rawPrisma.aiFeedback.findFirstOrThrow({ where: { interactionId: created.id } })).comment)).toBe(true);

    const viaTicket = await prisma.ticket.findUniqueOrThrow({ where: { id: t.id }, include: { interactions: { include: { feedback: true } } } });
    expect(viaTicket.interactions[0]).toMatchObject({ querySanitized: q, answer: ans });
    expect(viaTicket.interactions[0].feedback[0].comment).toBe(comment);
  });
});

describe('guard rails: things that would silently break or bypass encryption throw instead', () => {
  const t = () => makeTicket(a);
  const cases: [string, () => PromiseLike<unknown>][] = [
    ['filtering on an encrypted column', () => prisma.ticket.findMany({ where: { description: { contains: 'printer' } } })],
    ['filtering inside OR / AND / NOT', () => prisma.ticket.findMany({ where: { OR: [{ status: 'OPEN' }, { AND: [{ NOT: { location: 'x' } }] }] } })],
    ['filtering through a relation', () => prisma.attachment.findMany({ where: { ticket: { resolutionNotes: { contains: 'x' } } } })],
    ['sorting by an encrypted column', () => prisma.ticket.findMany({ orderBy: { location: 'asc' } })],
    ['filtering AI interactions by their text', () => prisma.aiInteraction.findMany({ where: { querySanitized: 'x' } })],
    ['a nested relation write of sensitive text', async () => prisma.ticket.update({ where: { id: (await t()).id }, data: { interactions: { create: { userId: a.employee.id, querySanitized: 'plaintext?' } } } })],
  ];
  it.each(cases)('%s', async (_name, run) => {
    await expect(Promise.resolve().then(run)).rejects.toThrow(/encrypted|nested relation/);
  });

  it('the array form of $transaction is refused (it would bypass the wrapper)', () => {
    expect(() => prisma.$transaction([] as never)).toThrow(/array form would bypass field encryption/);
  });

  it('everything else still works: filtering and sorting on plain columns, including the title', async () => {
    const ticket = await makeTicket(a, { title: `Findable title ${uniq()}`, priority: 'HIGH' });
    const byTitle = await prisma.ticket.findMany({ where: { title: ticket.title, status: 'OPEN' }, orderBy: { createdAt: 'desc' } });
    expect(byTitle.map((x) => x.id)).toEqual([ticket.id]);
  });

  it('updateMany, { set: ... } updates and createMany are encrypted as well', async () => {
    const ticket = await makeTicket(a);
    await prisma.ticket.updateMany({ where: { id: ticket.id }, data: { resolutionNotes: 'via updateMany' } });
    expect(isCipher((await stored(ticket.id)).resolutionNotes)).toBe(true);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { location: { set: 'via set syntax' } } });
    expect(isCipher((await stored(ticket.id)).location)).toBe(true);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).location).toBe('via set syntax');
  });

  it("the caller's arguments are not mutated", async () => {
    const data = { title: `Immutable ${uniq()}`, description: 'must stay plaintext in my object', categoryId: a.hardware.id, requesterId: a.employee.id, id: `TCK-20200101-${uniq().slice(0, 6).toUpperCase()}` };
    const args = { data };
    await prisma.ticket.create(args);
    expect(args.data).toBe(data); // the same object, not swapped for an encrypted copy
    expect(data.description).toBe('must stay plaintext in my object');
    expect(JSON.stringify(args)).not.toContain(ENCRYPTED_PREFIX);
  });

  it('createMany encrypts every row', async () => {
    const rows = [1, 2, 3].map((n) => ({ id: `TCK-20200101-${uniq().slice(0, 6).toUpperCase()}`, title: `Bulk ${n}`, description: `bulk description ${n} ${uniq()}`, location: `bulk place ${n}`, categoryId: a.hardware.id, requesterId: a.employee.id }));
    await prisma.ticket.createMany({ data: rows });
    for (const row of rows) {
      const raw = await stored(row.id);
      expect(isCipher(raw.description) && isCipher(raw.location)).toBe(true);
      expect(JSON.stringify(raw)).not.toContain(row.description);
      expect(await prisma.ticket.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ description: row.description, location: row.location });
    }
  });

  it('covers exactly the documented columns', () => {
    expect(ENCRYPTED_FIELDS).toEqual({
      ticket: ['description', 'resolutionNotes', 'affectedDevice', 'location'],
      aiInteraction: ['querySanitized', 'answer'],
      aiFeedback: ['comment'],
    });
  });
});
