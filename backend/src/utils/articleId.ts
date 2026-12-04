/**
 * Id used to index a KB article in the AI service's vector store.
 *
 * The AI service pre-indexes `ai-service/data/seed_manuals.json` at build time using the
 * article ids from that file (`KB-001`, `KB-002`, ...). The backend must derive the exact
 * same id, otherwise the visibility filter sends ids the index does not contain and every
 * question is escalated. Keep both sides in sync: this is the single place that formats it.
 */
export function articleVectorId(articleId: number): string {
  return `KB-${String(articleId).padStart(3, '0')}`;
}
