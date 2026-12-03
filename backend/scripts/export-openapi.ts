// Exporta el contrato del backend a docs/openapi.json para versionarlo (criterio 3).
// Uso, desde backend/:  npm run openapi:export
import fs from 'fs';
import path from 'path';
import { openapiDocument } from '../src/openapi';

const out = path.resolve(process.cwd(), 'docs', 'openapi.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(openapiDocument, null, 2)}\n`, 'utf8');
console.log(`Contrato exportado: ${out} (${Object.keys(openapiDocument.paths).length} rutas)`);
