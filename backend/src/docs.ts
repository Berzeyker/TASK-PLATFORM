// Página de documentación autocontenida: sin CDN ni dependencias, funciona también sin internet.
// Renderiza cualquier documento OpenAPI (el del backend o el del microservicio de IA) agrupado por tags.

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderDocsHtml(specUrl: string): string {
  const url = escapeHtml(specUrl);
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>T.A.S.K. — Contratos de API</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f6f7f9; color: #16181d; }
  header { position: sticky; top: 0; z-index: 2; background: #111827; color: #f9fafb; padding: 14px 22px; box-shadow: 0 1px 8px rgba(0,0,0,.25); }
  header h1 { margin: 0 0 6px; font-size: 18px; }
  header a { color: #bfdbfe; margin-right: 18px; text-decoration: none; font-size: 14px; }
  header a:hover { text-decoration: underline; }
  main { max-width: 1040px; margin: 0 auto; padding: 22px; }
  .meta { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px 18px; margin-bottom: 20px; }
  .meta p { margin: 6px 0; white-space: pre-line; }
  .tag { margin: 26px 0 10px; font-size: 15px; text-transform: uppercase; letter-spacing: .06em; color: #4b5563; }
  .op { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; margin-bottom: 8px; overflow: hidden; }
  .op summary { display: flex; align-items: baseline; gap: 10px; padding: 10px 12px; cursor: pointer; list-style: none; }
  .op summary::-webkit-details-marker { display: none; }
  .op summary:hover { background: #f9fafb; }
  .method { display: inline-block; min-width: 62px; text-align: center; font: 700 11px/22px ui-monospace, monospace; border-radius: 5px; color: #fff; }
  .GET { background: #0f766e; } .POST { background: #1d4ed8; } .PUT { background: #b45309; } .PATCH { background: #7c3aed; } .DELETE { background: #b91c1c; }
  .path { font: 600 13.5px ui-monospace, SFMono-Regular, Consolas, monospace; word-break: break-all; }
  .summary { color: #374151; font-size: 14px; }
  .badge { margin-left: auto; font-size: 11px; color: #6b7280; border: 1px solid #d1d5db; border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
  .op-body { border-top: 1px solid #e5e7eb; padding: 12px 14px; }
  .op-body p { margin: 4px 0 10px; color: #374151; }
  h4 { margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  td, th { text-align: left; padding: 5px 8px; border-bottom: 1px solid #eef0f3; vertical-align: top; }
  th { color: #6b7280; font-weight: 600; }
  code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow: auto; font-size: 12px; }
  .error { color: #b91c1c; font-weight: 600; }
  @media (prefers-color-scheme: dark) {
    body { background: #0b1220; color: #e5e7eb; }
    .meta, .op { background: #111a2c; border-color: #24304a; }
    .op summary:hover { background: #16213a; }
    .summary, .op-body p { color: #c7d2e5; }
    .tag, h4, .badge { color: #93a4bf; }
    .badge { border-color: #334155; }
    td, th { border-color: #24304a; }
  }
</style>
</head>
<body>
<header>
  <h1>T.A.S.K. — Contratos de API</h1>
  <nav>
    <a href="/api/v1/docs">Backend</a>
    <a href="/api/v1/docs?spec=ai">Microservicio de IA</a>
    <a id="raw" href="${url}">openapi.json</a>
  </nav>
</header>
<main id="app"><p>Cargando contrato…</p></main>
<script>
(function () {
  var SPEC_URL = "${url}";
  var app = document.getElementById('app');

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function firstContent(schema) { return schema || {}; }
  function schemaOf(body) {
    if (!body || !body.content) return null;
    var types = Object.keys(body.content);
    return types.length ? body.content[types[0]].schema : null;
  }
  function show(label, value) {
    var wrap = el('div');
    wrap.appendChild(el('h4', null, label));
    wrap.appendChild(el('pre', null, JSON.stringify(value, null, 2)));
    return wrap;
  }

  fetch(SPEC_URL)
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (spec) {
      app.textContent = '';
      var info = spec.info || {};
      var meta = el('section', 'meta');
      meta.appendChild(el('p', null, (info.title || 'API') + '  ·  versión ' + (info.version || '?')));
      if (info.description) meta.appendChild(el('p', null, info.description));
      if (spec.servers && spec.servers.length) {
        meta.appendChild(el('p', null, 'Servidores: ' + spec.servers.map(function (s) { return s.url; }).join(', ')));
      }
      meta.appendChild(el('p', null, (spec.paths ? Object.keys(spec.paths).length : 0) + ' rutas documentadas'));
      app.appendChild(meta);

      var groups = {};
      Object.keys(spec.paths || {}).forEach(function (path) {
        Object.keys(spec.paths[path]).forEach(function (method) {
          if (['get', 'post', 'put', 'patch', 'delete'].indexOf(method) === -1) return;
          var op = spec.paths[path][method];
          var tag = (op.tags && op.tags[0]) || 'Otros';
          (groups[tag] = groups[tag] || []).push({ path: path, method: method, op: op });
        });
      });

      Object.keys(groups).sort().forEach(function (tag) {
        app.appendChild(el('h2', 'tag', tag));
        groups[tag].forEach(function (entry) {
          var details = el('details', 'op');
          var summary = el('summary');
          summary.appendChild(el('span', 'method ' + entry.method.toUpperCase(), entry.method.toUpperCase()));
          summary.appendChild(el('span', 'path', entry.path));
          summary.appendChild(el('span', 'summary', entry.op.summary || ''));
          var isPublic = entry.op.security && entry.op.security.length === 0;
          summary.appendChild(el('span', 'badge', isPublic ? 'público' : 'JWT'));
          details.appendChild(summary);

          var body = el('div', 'op-body');
          if (entry.op.description) body.appendChild(el('p', null, entry.op.description));

          var params = entry.op.parameters || [];
          if (params.length) {
            body.appendChild(el('h4', null, 'Parámetros'));
            var table = el('table');
            var head = el('tr');
            ['Nombre', 'En', 'Tipo', 'Descripción'].forEach(function (h) { head.appendChild(el('th', null, h)); });
            table.appendChild(head);
            params.forEach(function (p) {
              var row = el('tr');
              row.appendChild(el('td', null, p.name));
              row.appendChild(el('td', null, p.in));
              row.appendChild(el('td', null, (p.schema && (p.schema.type || p.schema.$ref)) || '—'));
              row.appendChild(el('td', null, p.description || ''));
              table.appendChild(row);
            });
            body.appendChild(table);
          }

          var requestSchema = schemaOf(entry.op.requestBody);
          if (requestSchema) body.appendChild(show('Cuerpo de la petición', requestSchema));

          var responses = entry.op.responses || {};
          body.appendChild(el('h4', null, 'Respuestas'));
          var rtable = el('table');
          Object.keys(responses).sort().forEach(function (code) {
            var row = el('tr');
            row.appendChild(el('td', null, code));
            row.appendChild(el('td', null, responses[code].description || ''));
            var schema = schemaOf(firstContent(responses[code]));
            row.appendChild(el('td', null, schema ? JSON.stringify(schema.$ref || schema.type || schema) : ''));
            rtable.appendChild(row);
          });
          body.appendChild(rtable);

          details.appendChild(body);
          app.appendChild(details);
        });
      });

      if (spec.components && spec.components.schemas) {
        var schemas = el('details', 'op');
        var s = el('summary');
        s.appendChild(el('span', 'summary', 'Esquemas (' + Object.keys(spec.components.schemas).length + ')'));
        schemas.appendChild(s);
        var sb = el('div', 'op-body');
        sb.appendChild(el('pre', null, JSON.stringify(spec.components.schemas, null, 2)));
        schemas.appendChild(sb);
        app.appendChild(el('h2', 'tag', 'Esquemas'));
        app.appendChild(schemas);
      }
    })
    .catch(function (err) {
      app.textContent = '';
      app.appendChild(el('p', 'error', 'No se pudo cargar el contrato (' + SPEC_URL + '): ' + err.message));
    });
})();
</script>
</body>
</html>`;
}
