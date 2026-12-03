"""Exporta el contrato OpenAPI del microservicio de IA a docs/openapi.json.

El archivo se versiona en el repositorio (criterio 3: contratos explícitos). FastAPI ya sirve
/openapi.json y /docs en tiempo de ejecución; este script deja una copia congelada y revisable.

Uso (desde ai-service/):

    py -3 scripts/export_openapi.py

No carga fastembed ni ChromaDB: el contrato solo necesita las rutas y los modelos Pydantic, así que
se sustituye app.rag_engine por un módulo vacío antes de importar la aplicación. Así la exportación
es rápida y no descarga modelos ni toca el índice.
"""

import json
import os
import pathlib
import sys
import types

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# La aplicación se niega a importarse sin token; para generar el contrato basta un valor ficticio.
os.environ.setdefault("AI_SERVICE_TOKEN", "contract-export-only")

_stub = types.ModuleType("app.rag_engine")
_stub.get_indexed_count = lambda: 0
_stub.index_article = lambda payload: None
_stub.delete_article = lambda article_id: 0
_stub.troubleshoot_problem = lambda payload: None
sys.modules["app.rag_engine"] = _stub

from app.main import app  # noqa: E402  (después del stub)

spec = app.openapi()
out = ROOT / "docs" / "openapi.json"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(spec, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"Contrato exportado: {out} ({len(spec.get('paths', {}))} rutas)")
