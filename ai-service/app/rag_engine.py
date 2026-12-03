import httpx
import chromadb
from fastembed import TextEmbedding
from groq import Groq

from app.config import settings
from app.sanitizer import sanitize_text
from app.chunker import chunk_text
from app.schemas import (
    IngestArticleRequest,
    IngestArticleResponse,
    TroubleshootRequest,
    TroubleshootResponse,
    SourceCitation,
)

# 1. Inicializar ChromaDB persistente con espacio métrico de coseno
chroma_client = chromadb.PersistentClient(path=settings.chroma_persist_dir)
collection = chroma_client.get_or_create_collection(
    name=settings.collection_name,
    metadata={"hnsw:space": "cosine"},
)

# 2. Embeddings locales ligeros con FastEmbed (ONNX, sin torch)
embedder = TextEmbedding(model_name=settings.embedding_model or "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")


def embed_text(text: str) -> list[float]:
    return [float(x) for x in next(embedder.embed([text]))]

# 3. Inicializar cliente de Groq
groq_client = Groq(api_key=settings.groq_api_key) if settings.groq_api_key else None


def get_indexed_count() -> int:
    return collection.count()


def index_article(payload: IngestArticleRequest) -> IngestArticleResponse:
    """
    Sanitiza, fragmenta, vectoriza e indexa un artículo aprobado de la Knowledge Base.
    Incluye un vector dedicado de título + síntomas iniciales para empatar consultas cortas.
    """
    clean_title = sanitize_text(payload.title)
    clean_content = sanitize_text(payload.content)

    # Eliminar fragmentos previos del mismo artículo para evitar duplicados
    existing = collection.get(where={"article_id": payload.article_id})
    if existing and existing["ids"]:
        collection.delete(ids=existing["ids"])

    chunks = chunk_text(clean_content)
    if not chunks:
        return IngestArticleResponse(status="empty", article_id=payload.article_id, chunks_indexed=0)

    ids = []
    embeddings = []
    documents = []
    metadatas = []

    # Vector 0: Encabezado de síntomas (título + primera oración antes de los pasos)
    symptom_intro = clean_content.split(":")[0].split(".")[0].strip()
    symptom_text = f"{clean_title}. {symptom_intro}"
    ids.append(f"{payload.article_id}_symptom")
    embeddings.append(embed_text(symptom_text))
    documents.append(symptom_text)
    metadatas.append(
        {
            "article_id": payload.article_id,
            "title": clean_title,
            "category": payload.category,
            "chunk_index": -1,
            "full_content": clean_content,
        }
    )

    # Vectores de sinónimos: cada frase típica del empleado se indexa por separado.
    # Comparar una consulta corta contra una frase corta da una similitud mucho más
    # fiable que compararla contra un artículo completo.
    for sym_index, symptom in enumerate(payload.symptoms or []):
        clean_symptom = sanitize_text(symptom).strip()
        if len(clean_symptom) < 4:
            continue
        ids.append(f"{payload.article_id}_symptom_{sym_index}")
        embeddings.append(embed_text(clean_symptom))
        documents.append(clean_symptom)
        metadatas.append(
            {
                "article_id": payload.article_id,
                "title": clean_title,
                "category": payload.category,
                "chunk_index": -2,
                "full_content": clean_content,
            }
        )

    # Vectores de contenido fragmentado
    for idx, chunk in enumerate(chunks):
        enriched_text = f"{clean_title}. {chunk}"
        vector = embed_text(enriched_text)

        ids.append(f"{payload.article_id}_chunk_{idx}")
        embeddings.append(vector)
        documents.append(enriched_text)
        metadatas.append(
            {
                "article_id": payload.article_id,
                "title": clean_title,
                "category": payload.category,
                "chunk_index": idx,
                "full_content": clean_content,
            }
        )

    collection.upsert(
        ids=ids,
        embeddings=embeddings,
        documents=documents,
        metadatas=metadatas,
    )

    return IngestArticleResponse(
        status="indexed",
        article_id=payload.article_id,
        chunks_indexed=len(ids),
    )

def delete_article(article_id: str) -> int:
    existing = collection.get(where={"article_id": article_id})
    if existing and existing["ids"]:
        collection.delete(ids=existing["ids"])
        return len(existing["ids"])
    return 0


def _call_llm(system_prompt: str, user_prompt: str) -> str:
    """
    Ejecuta inferencia en Groq Cloud o hace fallback a Ollama local según configuración.
    """
    if settings.llm_provider.lower() == "ollama":
        if not settings.ollama_base_url:
            raise RuntimeError("OLLAMA_BASE_URL es obligatoria cuando LLM_PROVIDER=ollama.")
        response = httpx.post(
            f"{settings.ollama_base_url}/api/chat",
            json={
                "model": settings.ollama_model,
                "stream": False,
                "options": {"temperature": 0.1},
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            },
            timeout=15.0,
        )
        response.raise_for_status()
        return response.json()["message"]["content"].strip()

    if not groq_client:
        raise RuntimeError("GROQ_API_KEY no está configurada en el entorno.")

    completion = groq_client.chat.completions.create(
        model=settings.groq_main_model,
        temperature=0.1,
        max_tokens=700,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    )
    return (completion.choices[0].message.content or "").strip()


def troubleshoot_problem(payload: TroubleshootRequest) -> TroubleshootResponse:
    """
    Ejecuta el flujo completo RAG: sanitización -> búsqueda semántica -> filtro de umbral -> generación.
    """
    if collection.count() == 0:
        return TroubleshootResponse(
            resolved_by_ai=False,
            confidence=0.0,
            should_escalate=True,
            escalation_reason="La base de conocimiento vectorial está vacía.",
        )

    raw_query = f"{payload.title}. {payload.description}"
    clean_query = sanitize_text(raw_query)
    print(f"[BR-05 SANITIZER] Consulta enviada al motor: {clean_query}")
    query_vector = embed_text(clean_query)

    n_results = min(payload.top_k, collection.count())
    if payload.allowed_article_ids is not None:
        # Consultamos una ventana más amplia y luego descartamos lo que el rol no puede ver,
        # para que el filtro de visibilidad no reduzca la calidad de la respuesta.
        n_results = min(max(payload.top_k * 5, payload.top_k), collection.count())
    results = collection.query(
        query_embeddings=[query_vector],
        n_results=n_results,
    )

    docs = results["documents"][0] if results["documents"] else []
    metas = results["metadatas"][0] if results["metadatas"] else []
    distances = results["distances"][0] if results["distances"] else []

    if payload.allowed_article_ids is not None:
        allowed = set(payload.allowed_article_ids)
        visible = [
            (doc, meta, distance)
            for doc, meta, distance in zip(docs, metas, distances)
            if str(meta.get("article_id")) in allowed
        ]
        if not visible:
            return TroubleshootResponse(
                resolved_by_ai=False,
                confidence=0.0,
                should_escalate=True,
                escalation_reason=(
                    "No hay artículos de la base de conocimiento visibles para su rol "
                    "que coincidan con el problema."
                ),
            )
        docs = [item[0] for item in visible][: payload.top_k]
        metas = [item[1] for item in visible][: payload.top_k]
        distances = [item[2] for item in visible][: payload.top_k]

    if not docs:
        return TroubleshootResponse(
            resolved_by_ai=False,
            confidence=0.0,
            should_escalate=True,
            escalation_reason="No se encontraron documentos coincidentes.",
        )

    # En distancia coseno de ChromaDB: similitud = 1 - distancia
    similarities = [round(max(0.0, min(1.0, 1.0 - d)), 2) for d in distances]
    best_score = similarities[0]
    inferred_category = metas[0].get("category")

    # Regla BR-04: Escalamiento automático si la confianza es inferior al umbral (0.70)
    if best_score < settings.similarity_threshold:
        return TroubleshootResponse(
            resolved_by_ai=False,
            suggested_category=inferred_category,
            confidence=best_score,
            should_escalate=True,
            escalation_reason=f"Similitud semántica ({best_score}) inferior al umbral permitido ({settings.similarity_threshold}).",
        )

    # Construir contexto completo y deduplicar citas por article_id
    context_blocks = []
    unique_sources: dict[str, SourceCitation] = {}

    for i, doc in enumerate(docs):
        score = similarities[i]
        if score >= 0.55:
            art_id = str(metas[i]["article_id"])
            title = str(metas[i]["title"])
            category = str(metas[i]["category"])
            full_text = str(metas[i].get("full_content", doc))

            if art_id not in unique_sources:
                context_blocks.append(f"[Source Title: {title}]\n{full_text}")
                unique_sources[art_id] = SourceCitation(
                    article_id=art_id,
                    title=title,
                    category=category,
                    similarity_score=score,
                )
            elif score > unique_sources[art_id].similarity_score:
                unique_sources[art_id].similarity_score = score

    context_str = "\n\n---\n\n".join(context_blocks)

    system_prompt = (
        "You are an enterprise IT Support Assistant for the T.A.S.K. Platform.\n"
        "STRICT SAFETY & GROUNDING RULES:\n"
        "1. Answer ONLY using the provided [Source Title] context below.\n"
        "2. Respond in the same language as the user's problem description.\n"
        "3. Present clear, numbered troubleshooting steps.\n"
        "4. Cite the exact Source Title(s) at the end of your response.\n"
        "5. NEVER invent commands, URLs, passwords, or procedures outside the context.\n"
        "6. NEVER suggest destructive actions (formatting drives, deleting system directories).\n"
        "7. If the context does not directly solve the problem, reply ONLY with: INSUFFICIENT_CONTEXT"
    )

    user_prompt = f"Authorized Knowledge Base Context:\n{context_str}\n\nEmployee Issue:\n{clean_query}"

    try:
        ai_reply = _call_llm(system_prompt, user_prompt)
    except Exception as exc:  # sin API key, sin red o proveedor caído
        print(f"[LLM NO DISPONIBLE] {exc}")
        return TroubleshootResponse(
            resolved_by_ai=False,
            suggested_category=inferred_category,
            confidence=best_score,
            should_escalate=True,
            escalation_reason=(
                "El modelo de lenguaje no está disponible en este momento "
                f"({exc}). Se recomienda escalar el caso a un agente."
            ),
        )

    if "INSUFFICIENT_CONTEXT" in ai_reply:
        return TroubleshootResponse(
            resolved_by_ai=False,
            suggested_category=inferred_category,
            confidence=best_score,
            should_escalate=True,
            escalation_reason="El modelo determinó que los artículos recuperados no resuelven exactamente la falla.",
        )

    return TroubleshootResponse(
        resolved_by_ai=True,
        suggested_category=inferred_category,
        confidence=best_score,
        suggestion=ai_reply,
        sources=list(unique_sources.values()),
        should_escalate=False,
    )