/**
 * Fix remaining api-key-config route + UI (CRLF-safe).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
function read(p) {
  return fs.readFileSync(path.join(root, p), 'utf8');
}
function write(p, t) {
  fs.writeFileSync(path.join(root, p), t);
  console.log('wrote', p, 'bytes', Buffer.byteLength(t));
}

// ─── server.mjs route ──────────────────────────────────────
{
  let t = read('server.mjs');
  const nl = t.includes('\r\n') ? '\r\n' : '\n';

  if (!t.includes("url.pathname === '/api/api-key-config'")) {
    const marker = "url.pathname === '/api/bonanza-cookie'";
    const mi = t.indexOf(marker);
    if (mi < 0) {
      console.error('bonanza-cookie marker missing');
      process.exit(1);
    }
    // find end of cookie-config block: first "return sendJson" after marker, then closing brace
    const after = t.slice(mi);
    const retIdx = after.indexOf('return sendJson(res, r.status, r.body);');
    if (retIdx < 0) {
      console.error('return sendJson after cookie not found');
      process.exit(1);
    }
    // find the closing `    }` of the if block after return
    const closeRel = after.indexOf('}', retIdx);
    // include through end of line after }
    let insertAt = mi + closeRel + 1;
    if (t[insertAt] === '\r') insertAt++;
    if (t[insertAt] === '\n') insertAt++;

    const block =
      nl +
      `    if (` +
      nl +
      `      url.pathname === '/api/api-key-config' ||` +
      nl +
      `      url.pathname === '/api-key-config' ||` +
      nl +
      `      url.pathname === '/api/gateway-key'` +
      nl +
      `    ) {` +
      nl +
      `      const body =` +
      nl +
      `        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'` +
      nl +
      `          ? await readBody(req)` +
      nl +
      `          : {};` +
      nl +
      `      const r = await handleApiKeyConfig({ req, url, body, method: req.method });` +
      nl +
      `      return sendJson(res, r.status, r.body);` +
      nl +
      `    }` +
      nl;

    t = t.slice(0, insertAt) + block + t.slice(insertAt);
    write('server.mjs', t);
  } else {
    console.log('server route already present');
  }

  t = read('server.mjs');
  if (!t.includes('handleApiKeyConfig,')) {
    t = t.replace(
      `  handleCookieConfig,${nl}} from './lib/handler.js';`,
      `  handleCookieConfig,${nl}  handleApiKeyConfig,${nl}} from './lib/handler.js';`
    );
    // fallback without exact nl
    if (!t.includes('handleApiKeyConfig,')) {
      t = t.replace(
        /handleCookieConfig,\r?\n\} from '\.\/lib\/handler\.js';/,
        `handleCookieConfig,${nl}  handleApiKeyConfig,${nl}} from './lib/handler.js';`
      );
    }
    write('server.mjs', t);
  } else {
    console.log('server import ok');
  }
}

// ─── index.html UI ─────────────────────────────────────────
{
  let h = read('public/index.html');
  const nl = h.includes('\r\n') ? '\r\n' : '\n';
  if (!h.includes('btnSaveKeyServer')) {
    // flexible: replace from <h2>API Key</h2> through keyMsg paragraph end before </section>
    const start = h.indexOf('<h2>API Key</h2>');
    if (start < 0) {
      console.error('API Key h2 not found');
      process.exit(1);
    }
    const sectionEnd = h.indexOf('</section>', start);
    if (sectionEnd < 0) {
      console.error('section end not found');
      process.exit(1);
    }
    const neu =
      `<h2>API Key</h2>` +
      nl +
      `      <label class="field">` +
      nl +
      `        <span>Gateway Key（Authorization Bearer / x-api-key）</span>` +
      nl +
      `        <input id="apiKey" type="password" placeholder="輸入或產生金鑰，例如 dev-secret" autocomplete="off" spellcheck="false" />` +
      nl +
      `      </label>` +
      nl +
      `      <div class="row row-tight">` +
      nl +
      `        <button type="button" id="btnSaveKeyServer" class="btn primary">寫入伺服器 .env</button>` +
      nl +
      `        <button type="button" id="btnSaveKey" class="btn ghost">僅瀏覽器</button>` +
      nl +
      `        <button type="button" id="btnCheckKey" class="btn ghost">驗證</button>` +
      nl +
      `        <button type="button" id="btnGenKey" class="btn ghost">產生隨機</button>` +
      nl +
      `        <button type="button" id="btnClearKeyServer" class="btn ghost">清除伺服器 Key</button>` +
      nl +
      `      </div>` +
      nl +
      `      <p id="keyServerStat" class="hint mono-hint muted">伺服器 Key：檢查中…</p>` +
      nl +
      `      <p id="keyMsg" class="msg"></p>` +
      nl +
      `      <p class="hint">「寫入伺服器」→ 永久 <code>API_KEY</code>（.env，免重啟）。「僅瀏覽器」→ localStorage，供本頁呼叫 API。已有伺服器 Key 時，變更需先用舊 Key 通過驗證。</p>` +
      nl +
      `    `;
    h = h.slice(0, start) + neu + h.slice(sectionEnd);
    write('public/index.html', h);
  } else {
    console.log('index already has btnSaveKeyServer');
  }
}

// ─── handler import ────────────────────────────────────────
{
  let t = read('lib/handler.js');
  if (!t.includes('persistApiKeyToEnvFile')) {
    const nl = t.includes('\r\n') ? '\r\n' : '\n';
    t = t.replace(
      /import \{\r?\n  cookieMeta,\r?\n  applyCookieEnv,\r?\n  persistCookieToEnvFile,\r?\n\} from '\.\/envfile\.js';/,
      `import {${nl}  cookieMeta,${nl}  applyCookieEnv,${nl}  persistCookieToEnvFile,${nl}  apiKeyMetaFromEnv,${nl}  applyApiKeyEnv,${nl}  persistApiKeyToEnvFile,${nl}  normalizeApiKeyInput,${nl}} from './envfile.js';`
    );
    write('lib/handler.js', t);
  } else {
    console.log('handler imports ok');
  }
}

console.log('fix complete');
