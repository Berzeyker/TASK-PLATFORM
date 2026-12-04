// Visibility of the AI answers: the backend decides which articles a role may read and sends only
// those IDs to the AI service, so an AGENT-only article can never be cited to an employee.
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { prisma } from '../src/prisma';
import { articleVectorId } from '../src/utils/articleId';
import { type Actors, auth, loadActors, uniq } from './support/factory';

let a: Actors;

beforeAll(async () => {
  a = await loadActors();
});

const AI_REPLY = {
  resolved_by_ai: true,
  suggested_category: 'Network',
  confidence: 0.91,
  suggestion: 'Reinicia el adaptador de red y vuelve a conectar el equipo.',
  sources: [],
  should_escalate: false,
  escalation_reason: null,
};

/** Replaces the global fetch and records every body the backend sends to the AI service. */
function stubAi(): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: unknown, init?: { body?: string }) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return { ok: true, status: 200, json: async () => AI_REPLY } as unknown as Response;
    }),
  );
  return bodies;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeArticle(o: { title: string; status?: 'PUBLISHED' | 'DRAFT'; visibilityRole?: 'EMPLOYEE' | 'AGENT' }) {
  return prisma.kbArticle.create({
    data: {
      title: o.title,
      content: 'Contenido de prueba suficientemente largo para un artículo.',
      authorId: a.agent.id,
      status: o.status ?? 'PUBLISHED',
      visibilityRole: o.visibilityRole ?? 'EMPLOYEE',
    },
  });
}

function ask(who: 'employee' | 'agent') {
  return request(app)
    .post('/api/v1/ai/query')
    .set('Authorization', auth(a[who]))
    .send({
      title: 'No puedo conectarme al Wi-Fi de la oficina',
      description: 'El portátil no se conecta a la red de la oficina desde esta mañana.',
    });
}

describe('AI query visibility', () => {
  it('an employee only sends published, employee-visible article IDs', async () => {
    const open = await makeArticle({ title: `Open ${uniq()}` });
    const internal = await makeArticle({ title: `Internal ${uniq()}`, visibilityRole: 'AGENT' });
    const draft = await makeArticle({ title: `Draft ${uniq()}`, status: 'DRAFT' });
    const bodies = stubAi();

    const res = await ask('employee');
    expect(res.status).toBe(200);

    const sent = bodies[0].allowed_article_ids as string[];
    expect(sent).toContain(articleVectorId(open.id));
    expect(sent).not.toContain(articleVectorId(internal.id));
    expect(sent).not.toContain(articleVectorId(draft.id));
  });

  it('an agent receives every published article, regardless of visibility', async () => {
    const open = await makeArticle({ title: `Open ${uniq()}` });
    const internal = await makeArticle({ title: `Internal ${uniq()}`, visibilityRole: 'AGENT' });
    const draft = await makeArticle({ title: `Draft ${uniq()}`, status: 'DRAFT' });
    const bodies = stubAi();

    const res = await ask('agent');
    expect(res.status).toBe(200);

    const sent = bodies[0].allowed_article_ids as string[];
    expect(sent).toContain(articleVectorId(open.id));
    expect(sent).toContain(articleVectorId(internal.id));
    expect(sent).not.toContain(articleVectorId(draft.id));
  });
});
