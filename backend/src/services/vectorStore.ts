import { config } from '../config';
import { prisma } from '../prisma';
import { articleVectorId } from '../utils/articleId';

// Cross-service call log for operations and the live demo. Tests are silenced so their output stays readable.
const log = (...args: unknown[]) => {
  if (process.env.NODE_ENV !== 'test') console.log(...args);
};

export interface AiSourceCitation {
  article_id: string;
  title: string;
  category: string;
  similarity_score: number;
}

export interface AiTroubleshootResult {
  resolved_by_ai: boolean;
  suggested_category: string | null;
  confidence: number;
  suggestion: string | null;
  sources: AiSourceCitation[];
  should_escalate: boolean;
  escalation_reason: string | null;
}

/**
 * Sincroniza los artículos publicados con el índice vectorial del microservicio FastAPI (AIR-06).
 * Nunca lanza excepciones no controladas para evitar bloquear la gestión de artículos si IA está offline.
 */
export async function syncArticleIndex(articleId: number, action: 'index' | 'remove'): Promise<void> {
  const vectorId = articleVectorId(articleId);

  try {
    if (action === 'remove') {
      log(`[ai] remove ${vectorId} -> ${config.aiServiceUrl}/api/v1/knowledge/${vectorId}`);
      const headers: Record<string, string> = {};
      if (config.aiServiceToken) headers.Authorization = `Bearer ${config.aiServiceToken}`;
      const response = await fetch(`${config.aiServiceUrl}/api/v1/knowledge/${vectorId}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      log(`[ai] remove ${vectorId} <- HTTP ${response.status}`);
      if (!response.ok) {
        console.warn(`[vectorStore] Falló eliminación de ${vectorId}: HTTP ${response.status}`);
      }
      return;
    }

    const article = await prisma.kbArticle.findUnique({ where: { id: articleId }, include: { category: true } });
    if (!article || article.status !== 'PUBLISHED') return;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.aiServiceToken) headers.Authorization = `Bearer ${config.aiServiceToken}`;

    log(`[ai] index ${vectorId} -> ${config.aiServiceUrl}/api/v1/knowledge/index`);
    const response = await fetch(`${config.aiServiceUrl}/api/v1/knowledge/index`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        article_id: vectorId,
        title: article.title,
        category: article.category?.name ?? 'General',
        content: article.content,
      }),
      signal: AbortSignal.timeout(8000),
    });

    log(`[ai] index ${vectorId} <- HTTP ${response.status}`);
    if (!response.ok) {
      console.warn(`[vectorStore] Falló indexación de ${vectorId}: HTTP ${response.status}`);
    }
  } catch (error) {
    console.warn(`[vectorStore] Microservicio IA no disponible durante '${action}' de ${vectorId}:`, error);
  }
}

/**
 * Orquesta la consulta de diagnóstico RAG con timeout estricto (< 10s, NFR-06)
 * y fallback seguro para permitir creación normal de tickets en caso de falla.
 */
export async function troubleshootWithAi(
  title: string,
  description: string,
  topK = 3,
  allowedArticleIds?: string[],
): Promise<AiTroubleshootResult> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.aiServiceToken) headers.Authorization = `Bearer ${config.aiServiceToken}`;
    log(`[ai] troubleshoot -> ${config.aiServiceUrl}/api/v1/rag/troubleshoot (top_k=${topK})`);
    const response = await fetch(`${config.aiServiceUrl}/api/v1/rag/troubleshoot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title,
        description,
        top_k: topK,
        // The backend owns the visibility rule: it sends the article IDs this user may see.
        ...(allowedArticleIds !== undefined ? { allowed_article_ids: allowedArticleIds } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`AI Service HTTP ${response.status}`);
    }

    const result = (await response.json()) as AiTroubleshootResult;
    log(`[ai] troubleshoot <- HTTP ${response.status} resolved=${result.resolved_by_ai} confidence=${result.confidence} escalate=${result.should_escalate}`);
    return result;
  } catch (error) {
    console.warn('[vectorStore] Fallback activado en troubleshootWithAi:', error);
    return {
      resolved_by_ai: false,
      suggested_category: null,
      confidence: 0,
      suggestion: null,
      sources: [],
      should_escalate: true,
      escalation_reason: 'El asistente de IA no está disponible en este momento; proceda a crear el ticket.',
    };
  }
}