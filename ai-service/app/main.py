import secrets

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi

from app.config import settings
from app.schemas import (
    HealthResponse,
    IngestArticleRequest,
    IngestArticleResponse,
    TroubleshootRequest,
    TroubleshootResponse,
)
from app.rag_engine import (
    get_indexed_count,
    index_article,
    delete_article,
    troubleshoot_problem,
)

app = FastAPI(
    title=settings.app_name,
    description="Microservicio autónomo orientado a SOA para búsqueda semántica RAG y soporte técnico asistido por IA.",
    version=settings.app_version,
)

# Refuse to start an unauthenticated service: every endpoint except /health requires the shared token.
if not settings.ai_service_token:
    raise RuntimeError(
        "AI_SERVICE_TOKEN is required. Set it in ai-service/.env (local dev) or in the stack .env (Docker)."
    )

# CORS is restricted: the browser never calls this service directly, only the backend does (server-to-server).
# Empty list = no cross-origin browser access at all; set AI_CORS_ORIGINS to allow a specific origin.
_cors_origins = [origin.strip() for origin in settings.ai_cors_origins.split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Service-Token"],
)


@app.middleware("http")
async def service_token_guard(request, call_next):
    from fastapi.responses import JSONResponse

    # /health stays open for the container health check; OPTIONS is left to the CORS middleware
    # because browsers never send the Authorization header on a preflight request.
    if request.method != "OPTIONS" and request.url.path != "/health":
        provided = request.headers.get("authorization", "")
        if provided.lower().startswith("bearer "):
            provided = provided[7:].strip()
        else:
            provided = request.headers.get("x-service-token", "").strip()
        # Constant-time comparison so the token cannot be guessed by timing the response.
        expected = settings.ai_service_token
        if not secrets.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
            return JSONResponse(status_code=401, content={"detail": "Invalid or missing service token"})
    return await call_next(request)


@app.get("/health", response_model=HealthResponse, tags=["System"])
def health_check():
    return HealthResponse(
        status="online",
        service=settings.app_name,
        version=settings.app_version,
        llm_provider=settings.llm_provider,
        indexed_chunks=get_indexed_count(),
    )


@app.post("/api/v1/knowledge/index", response_model=IngestArticleResponse, tags=["Knowledge Base"])
def ingest_knowledge_article(payload: IngestArticleRequest):
    try:
        return index_article(payload)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error al indexar artículo: {str(exc)}")


@app.delete("/api/v1/knowledge/{article_id}", tags=["Knowledge Base"])
def remove_knowledge_article(article_id: str):
    deleted = delete_article(article_id)
    return {"status": "deleted", "article_id": article_id, "chunks_removed": deleted}


@app.post("/api/v1/rag/troubleshoot", response_model=TroubleshootResponse, tags=["RAG Assistant"])
def troubleshoot_support_request(payload: TroubleshootRequest):
    try:
        return troubleshoot_problem(payload)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error en el motor RAG: {str(exc)}")


def _contract() -> dict:
    """OpenAPI document that reflects the real guard: every route except /health needs the service token.

    FastAPI would otherwise document the routes as open. The generated document is exported to
    docs/openapi.json (scripts/export_openapi.py) and stays versioned in the repository.
    """
    if app.openapi_schema:
        return app.openapi_schema

    schema = get_openapi(
        title=app.title,
        version=app.version,
        description=app.description,
        routes=app.routes,
    )
    schema.setdefault("components", {})["securitySchemes"] = {
        "ServiceToken": {
            "type": "http",
            "scheme": "bearer",
            "description": (
                "Token compartido AI_SERVICE_TOKEN. El backend lo envía como "
                "'Authorization: Bearer <token>'; /health es la única ruta pública."
            ),
        }
    }
    for path, operations in schema.get("paths", {}).items():
        for operation in operations.values():
            if path != "/health":
                operation.setdefault("security", [{"ServiceToken": []}])
    schema["servers"] = [
        {"url": "/", "description": "Mismo host. En Docker solo es accesible desde la red interna."}
    ]
    app.openapi_schema = schema
    return schema


app.openapi = _contract