/**
 * Harden static UI serving on Windows + friendly HTML 404 + /ui alias.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'server.mjs');
let t = fs.readFileSync(serverPath, 'utf8');
const nl = t.includes('\r\n') ? '\r\n' : '\n';

const start = t.indexOf('function safePublicPath');
const end = t.indexOf('const server = http.createServer');
if (start < 0 || end < 0 || end <= start) {
  console.error('markers not found', { start, end });
  process.exit(1);
}

const neu = [
  'function safePublicPath(urlPath) {',
  "  let rel = decodeURIComponent(String(urlPath || '/').split('?')[0] || '/');",
  '  // strip leading slashes so path.join does not drop PUBLIC on Windows edge cases',
  "  rel = rel.replace(/^[/\\\\]+/, '');",
  "  if (!rel || rel === '.') rel = 'index.html';",
  '  const normalized = path.normalize(rel);',
  "  if (normalized.startsWith('..') || path.isAbsolute(normalized)) return null;",
  '  const full = path.resolve(PUBLIC, normalized);',
  '  const rootResolved = path.resolve(PUBLIC);',
  '  const rootWithSep = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;',
  '  if (full !== rootResolved && !full.toLowerCase().startsWith(rootWithSep.toLowerCase())) {',
  '    return null;',
  '  }',
  '  return full;',
  '}',
  '',
  'function wantsHtml(req) {',
  "  const accept = String(req.headers.accept || '');",
  "  return accept.includes('text/html') || accept === '' || accept === '*/*';",
  '}',
  '',
  'function serveIndex(res) {',
  "  const full = path.join(PUBLIC, 'index.html');",
  '  const data = fs.readFileSync(full);',
  '  send(res, 200, data, {',
  "    'Content-Type': 'text/html; charset=utf-8',",
  "    'Cache-Control': 'no-store',",
  '  });',
  '}',
  '',
  'function serveStatic(req, res, url) {',
  "  let p = url.pathname || '/';",
  '  // UI entry aliases',
  '  if (',
  "    p === '/' ||",
  "    p === '/index' ||",
  "    p === '/index.html' ||",
  "    p === '/ui' ||",
  "    p === '/console' ||",
  "    p === '/app'",
  '  ) {',
  '    return serveIndex(res);',
  '  }',
  "  if (p === '/favicon.ico') {",
  "    p = '/favicon.svg';",
  '  }',
  '',
  '  const full = safePublicPath(p);',
  '  if (!full || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {',
  '    // Browser navigation → friendly HTML (not bare JSON)',
  "    if (req.method === 'GET' && wantsHtml(req) && !p.startsWith('/api') && !p.startsWith('/v1')) {",
  '      const safePath = String(p).replace(/</g, \"<\");',
  '      const html =',
  "        '<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"UTF-8\"/>' +",
  "        '<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"/>' +",
  "        '<title>Not found · Bonanza Gen API</title>' +",
  "        '<link rel=\"stylesheet\" href=\"/styles.css\"/></head><body>' +",
  "        '<main class=\"grid\" style=\"padding:2rem\">' +",
  "        '<section class=\"card\"><h2>找不到頁面</h2>' +",
  "        '<p class=\"hint\">路徑 <code>' +",
  '        safePath +',
  "        '</code> 不存在。</p>' +",
  "        '<p><a class=\"link\" href=\"/\">← 回到控制台介面</a> · ' +",
  "        '<a class=\"link\" href=\"/ui\">/ui</a> · ' +",
  "        '<a class=\"link\" href=\"/docs.html\">API Docs</a></p>' +",
  "        '<p class=\"hint mono-hint\">正確入口：<code>http://127.0.0.1:8790/</code></p>' +",
  "        '</section></main></body></html>';",
  '      return send(res, 404, html, {',
  "        'Content-Type': 'text/html; charset=utf-8',",
  "        'Cache-Control': 'no-store',",
  '      });',
  '    }',
  '    sendJson(res, 404, {',
  '      error: {',
  "        message: 'Not found. UI is at / or /ui — API routes under /api/*',",
  "        code: 'not_found',",
  "        ui: '/',",
  '      },',
  '    });',
  '    return;',
  '  }',
  '  const ext = path.extname(full).toLowerCase();',
  '  const data = fs.readFileSync(full);',
  "  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };",
  "  if (ext === '.html' || ext === '.js' || ext === '.css') {",
  "    headers['Cache-Control'] = 'no-store';",
  '  }',
  '  send(res, 200, data, headers);',
  '}',
  '',
  '',
].join(nl);

t = t.slice(0, start) + neu + t.slice(end);

// also print UI URL on boot
if (!t.includes('Open UI:')) {
  t = t.replace(
    `console.log(\`[bonanza-gen-api] http://127.0.0.1:\${PORT}\`);`,
    `console.log(\`[bonanza-gen-api] http://127.0.0.1:\${PORT}\`);${nl}  console.log(\`  Open UI: http://127.0.0.1:\${PORT}/  (or /ui)\`);`
  );
}

fs.writeFileSync(serverPath, t);
console.log('updated server.mjs static serving');

// index footer + endpoints list
const indexPath = path.join(root, 'public', 'index.html');
let h = fs.readFileSync(indexPath, 'utf8');
h = h.replace(
  /bonanza-gen-api v1\.2 · OpenAI-compatible images API · cookie via UI \/ \.env/,
  'bonanza-gen-api v1.3 · OpenAI-compatible · API Key + Cookie via UI / .env'
);
if (!h.includes('/api/api-key-config')) {
  h = h.replace(
    '<code>GET|POST|DELETE /api/cookie-config</code>',
    '<code>GET|POST|DELETE /api/cookie-config</code>' +
      nl +
      '        <code>GET|POST|DELETE /api/api-key-config</code>'
  );
}
fs.writeFileSync(indexPath, h);
console.log('updated index.html');
console.log('fix static ui complete');
