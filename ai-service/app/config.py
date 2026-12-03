from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "T.A.S.K. AI & RAG Microservice"
    app_version: str = "1.0.0"
    port: int = 8001

    # Configuración de LLM (Groq + Fallback Ollama)
    llm_provider: str = "groq"
    groq_api_key: str = ""
    groq_main_model: str = "openai/gpt-oss-120b"
    groq_fast_model: str = "openai/gpt-oss-20b"
    # Ollama es solo un proveedor alternativo de desarrollo: sin URL configurada no se usa.
    ollama_base_url: str = ""
    ollama_model: str = "llama3.2:3b"

    # Configuración RAG & ChromaDB
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    # Modelo de embeddings vía Hugging Face Inference API (sin torch local)
    hf_embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    hf_api_token: str = ""
    chroma_persist_dir: str = "./chroma_db"
    collection_name: str = "it_knowledge_base"
    similarity_threshold: float = 0.70

    # Token de servicio compartido con el backend. Es obligatorio: el servicio no arranca sin él.
    ai_service_token: str = ""
    # CORS: el navegador nunca llama a este servicio (solo el backend, servidor a servidor).
    # Lista de orígenes separada por comas; vacío = sin acceso cross-origin desde navegador.
    ai_cors_origins: str = ""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()