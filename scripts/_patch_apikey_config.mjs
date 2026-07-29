/**
 * Add local API key config (UI → process.env + .env), like cookie-config.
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
  console.log('wrote', p);
}

// ─── 1) envfile.js ─────────────────────────────────────────
{
  let t = read('lib/envfile.js');
  if (!t.includes('persistApiKeyToEnvFile')) {
    t = t.replace(
      ' * Local .env helpers for BONANZA_COOKIE (permanent store).',
      ' * Local .env helpers for BONANZA_COOKIE / API_KEY (permanent store).'
    );
    t += `
const API_KEY_NAME = 'API_KEY';
const API_KEYS_NAME = 'API_KEYS';

/** Normalize single or multi API key input */
export function normalizeApiKeyInput(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/^(?:API_KEY|API_KEYS)\\s*=\\s*(.*)$/i);
  if (m) s = m[1].trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  // allow comma/space/newline separated multi-keys → store as API_KEY (first) + API_KEYS full
  s = s.replace(/\\r?\\n/g, ',').replace(/[\\s,]+/g, ',').replace(/^,|,$/g, '');
  return s;
}

export function apiKeyMetaFromEnv() {
  const raw = String(process.env.API_KEYS || process.env.API_KEY || '').trim();
  const keys = raw
    .split(/[\\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!keys.length) {
    return {
      configured: false,
      keyCount: 0,
      keySuffix: null,
      preview: null,
    };
  }
  const last = keys[0];
  return {
    configured: true,
    keyCount: keys.length,
    keySuffix: last.length <= 4 ? last : last.slice(-4),
    preview: last.length <= 4 ? '****' : '***…' + last.slice(-4),
  };
}

/** Apply to process.env immediately (single primary API_KEY; multi → API_KEYS) */
export function applyApiKeyEnv(raw) {
  const v = normalizeApiKeyInput(raw);
  if (!v) {
    delete process.env[API_KEY_NAME];
    delete process.env[API_KEYS_NAME];
    return '';
  }
  const parts = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 1) {
    process.env[API_KEY_NAME] = parts[0] || v;
    delete process.env[API_KEYS_NAME];
    return process.env[API_KEY_NAME];
  }
  process.env[API_KEYS_NAME] = parts.join(',');
  process.env[API_KEY_NAME] = parts[0];
  return process.env[API_KEYS_NAME];
}

/**
 * Upsert API_KEY / API_KEYS in .env
 */
export function persistApiKeyToEnvFile(raw) {
  const value = normalizeApiKeyInput(raw);
  const parts = value
    ? value.split(',').map((x) => x.trim()).filter(Boolean)
    : [];
  let text = '';
  if (fs.existsSync(ENV_PATH)) {
    text = fs.readFileSync(ENV_PATH, 'utf8');
  }
  const lines = text.length ? text.split(/\\r?\\n/) : [];
  const out = [];
  let replaced = false;
  const comment = '# Gateway API key (set via console UI — Authorization Bearer)';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (
      trimmed.startsWith('# Gateway API key') ||
      trimmed.startsWith('# Comma or space separated API keys')
    ) {
      // keep example comments only if not our runtime comment block — drop ours on rewrite
      if (trimmed.startsWith('# Gateway API key')) continue;
    }
    if (/^#?\\s*API_KEYS?\\s*=/.test(trimmed)) {
      if (!replaced) {
        out.push(comment);
        if (parts.length === 1) {
          out.push(\`\${API_KEY_NAME}=\${parts[0]}\`);
        } else if (parts.length > 1) {
          out.push(\`\${API_KEY_NAME}=\${parts[0]}\`);
          out.push(\`\${API_KEYS_NAME}=\${parts.join(',')}\`);
        }
        replaced = true;
      }
      continue;
    }
    out.push(line);
  }

  if (!replaced) {
    // insert near top after first non-empty or at start
    const block = [comment];
    if (parts.length === 1) block.push(\`\${API_KEY_NAME}=\${parts[0]}\`);
    else if (parts.length > 1) {
      block.push(\`\${API_KEY_NAME}=\${parts[0]}\`);
      block.push(\`\${API_KEYS_NAME}=\${parts.join(',')}\`);
    }
    // prepend after shebang-less file start
    if (out.length && out[0] !== '') block.push('');
    out.unshift(...block);
  }

  while (out.length && out[out.length - 1] === '') out.pop();
  fs.writeFileSync(ENV_PATH, out.join('\\n') + '\\n', 'utf8');
  return { path: ENV_PATH, value: parts.join(','), meta: apiKeyMetaFromEnv() };
}
`;
    write('lib/envfile.js', t);
  } else {
    console.log('envfile already has api key helpers');
  }
}

// ─── 2) handler.js ─────────────────────────────────────────
{
  let t = read('lib/handler.js');
  t = t.replace(
    `import {
  cookieMeta,
  applyCookieEnv,
  persistCookieToEnvFile,
} from './envfile.js';`,
    `import {
  cookieMeta,
  applyCookieEnv,
  persistCookieToEnvFile,
  apiKeyMetaFromEnv,
  applyApiKeyEnv,
  persistApiKeyToEnvFile,
  normalizeApiKeyInput,
} from './envfile.js';`
  );

  if (!t.includes('apiKeyConfigured')) {
    t = t.replace(
      'cookieConfigured: Boolean(cfg.bonanzaCookie),',
      `cookieConfigured: Boolean(cfg.bonanzaCookie),
      apiKeyConfigured: cfg.apiKeys.length > 0,
      apiKeyCount: cfg.apiKeys.length,`
    );
  }

  if (!t.includes('version: \'1.3.0\'') && t.includes("version: '1.2.0'")) {
    t = t.replace("version: '1.2.0'", "version: '1.3.0'");
  }

  if (!t.includes('handleApiKeyConfig')) {
    t += `
/**
 * Local-only gateway API_KEY config (GET status / POST set / DELETE clear).
 * - No keys yet: POST allowed without auth (bootstrap on local).
 * - Keys exist: require valid current API key to change/clear.
 */
export async function handleApiKeyConfig({ req, url, body, method }) {
  const cfg = getConfig();
  if (cfg.onVercel) {
    return {
      status: 403,
      body: {
        error: {
          message:
            'API key config is only available on the local Node server (not Vercel). Set API_KEY in the deployment env instead.',
          type: 'invalid_request_error',
          code: 'local_only',
        },
      },
    };
  }

  const m = String(method || req.method || 'GET').toUpperCase();
  const hasKeys = getConfig().apiKeys.length > 0;

  // Protect mutations (and detailed GET) when keys already configured
  if (hasKeys && m !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }

  if (m === 'GET') {
    const meta = apiKeyMetaFromEnv();
    return {
      status: 200,
      body: {
        ok: true,
        ...meta,
        envFile: '.env',
        localOnly: true,
        note: meta.configured
          ? 'Gateway API_KEY is active (use Authorization: Bearer)'
          : 'No API_KEY yet — enter a key in the console and save to server',
      },
    };
  }

  if (m === 'POST') {
    const raw =
      body?.apiKey ??
      body?.API_KEY ??
      body?.api_key ??
      body?.key ??
      body?.value ??
      body?.apiKeys ??
      body?.API_KEYS ??
      '';
    const normalized = normalizeApiKeyInput(raw);
    if (!normalized) {
      return {
        status: 400,
        body: {
          error: {
            message: 'apiKey is empty',
            type: 'invalid_request_error',
            code: 'empty_api_key',
          },
        },
      };
    }
    applyApiKeyEnv(normalized);
    const persisted = persistApiKeyToEnvFile(normalized);
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        persisted: true,
        ...persisted.meta,
        message:
          'API_KEY applied to process.env and written to .env (no restart needed). Also save the same key in the browser field for console calls.',
      },
    };
  }

  if (m === 'DELETE') {
    applyApiKeyEnv('');
    persistApiKeyToEnvFile('');
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        cleared: true,
        configured: false,
        keyCount: 0,
        keySuffix: null,
        preview: null,
        message: 'API_KEY cleared from process.env and .env (local open mode until you set a new key)',
      },
    };
  }

  return {
    status: 405,
    body: {
      error: {
        message: 'Use GET, POST, or DELETE',
        type: 'invalid_request_error',
        code: 'method_not_allowed',
      },
    },
  };
}
`;
  }

  write('lib/handler.js', t);
}

// ─── 3) server.mjs ─────────────────────────────────────────
{
  let t = read('server.mjs');
  if (!t.includes('handleApiKeyConfig')) {
    t = t.replace(
      `  handleCookieConfig,
} from './lib/handler.js';`,
      `  handleCookieConfig,
  handleApiKeyConfig,
} from './lib/handler.js';`
    );
    t = t.replace(
      `    if (
      url.pathname === '/api/cookie-config' ||
      url.pathname === '/cookie-config' ||
      url.pathname === '/api/bonanza-cookie'
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleCookieConfig({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }`,
      `    if (
      url.pathname === '/api/cookie-config' ||
      url.pathname === '/cookie-config' ||
      url.pathname === '/api/bonanza-cookie'
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleCookieConfig({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/api-key-config' ||
      url.pathname === '/api-key-config' ||
      url.pathname === '/api/gateway-key'
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleApiKeyConfig({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }`
    );
    t = t.replace(
      `  console.log(\`  GET|POST|DELETE /api/cookie-config  (local BONANZA_COOKIE)\`);`,
      `  console.log(\`  GET|POST|DELETE /api/cookie-config  (local BONANZA_COOKIE)\`);
  console.log(\`  GET|POST|DELETE /api/api-key-config  (local API_KEY)\`);`
    );
    write('server.mjs', t);
  } else {
    console.log('server already wired');
  }
}

// ─── 4) index.html ─────────────────────────────────────────
{
  let h = read('public/index.html');
  if (!h.includes('btnSaveKeyServer')) {
    h = h.replace(
      `      <h2>API Key</h2>
      <label class="field">
        <span>Key（Authorization Bearer / x-api-key）</span>
        <input id="apiKey" type="password" placeholder="dev-secret" autocomplete="off" />
      </label>
      <div class="row">
        <button type="button" id="btnSaveKey" class="btn ghost">儲存到瀏覽器</button>
        <button type="button" id="btnCheckKey" class="btn ghost">驗證 Key</button>
      </div>
      <p id="keyMsg" class="msg"></p>
    </section>`,
      `      <h2>API Key</h2>
      <label class="field">
        <span>Gateway Key（Authorization Bearer / x-api-key）</span>
        <input id="apiKey" type="password" placeholder="輸入或產生金鑰，例如 dev-secret" autocomplete="off" spellcheck="false" />
      </label>
      <div class="row row-tight">
        <button type="button" id="btnSaveKeyServer" class="btn primary">寫入伺服器 .env</button>
        <button type="button" id="btnSaveKey" class="btn ghost">僅瀏覽器</button>
        <button type="button" id="btnCheckKey" class="btn ghost">驗證</button>
        <button type="button" id="btnGenKey" class="btn ghost">產生隨機</button>
        <button type="button" id="btnClearKeyServer" class="btn ghost">清除伺服器 Key</button>
      </div>
      <p id="keyServerStat" class="hint mono-hint muted">伺服器 Key：檢查中…</p>
      <p id="keyMsg" class="msg"></p>
      <p class="hint">「寫入伺服器」→ 永久 <code>API_KEY</code>（.env，免重啟）。「僅瀏覽器」→ localStorage，供本頁呼叫 API。已有伺服器 Key 時，變更需先用舊 Key 通過驗證。</p>
    </section>`
    );
    write('public/index.html', h);
  } else {
    console.log('index already patched');
  }
}

// ─── 5) app.js ─────────────────────────────────────────────
{
  let t = read('public/app.js');

  if (!t.includes('refreshApiKeyConfig')) {
    // insert helpers before apiKey localStorage init
    const anchor = "$('apiKey').value = localStorage.getItem(KEY) || '';";
    if (!t.includes(anchor)) {
      console.error('apiKey init anchor missing');
      process.exit(1);
    }
    const block = `
async function refreshApiKeyConfig() {
  const el = $('keyServerStat');
  try {
    const res = await fetch('/api/api-key-config', { headers: headers() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 401) {
      if (el) el.textContent = '伺服器 Key：無法讀取';
      return null;
    }
    // GET is open; 401 shouldn't happen
    const configured = Boolean(data.configured);
    if (el) {
      el.textContent = configured
        ? \`伺服器 Key：已設定 · \${data.keyCount || 1} 把 · 後綴 …\${data.keySuffix || '?'}\`
        : '伺服器 Key：未設定（本機可開放或請寫入 .env）';
      el.className = 'hint mono-hint ' + (configured ? 'ok' : 'muted');
    }
    return data;
  } catch {
    if (el) el.textContent = '伺服器 Key：離線';
    return null;
  }
}

function randomApiKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

`;
    t = t.replace(anchor, block + anchor);

    // replace simple save handlers
    t = t.replace(
      `$('btnSaveKey').onclick = () => {
  localStorage.setItem(KEY, $('apiKey').value.trim());
  $('keyMsg').textContent = '已儲存';
  $('keyMsg').className = 'msg ok';
};

$('btnCheckKey').onclick = async () => {
  $('keyMsg').textContent = '檢查中…';
  $('keyMsg').className = 'msg';
  try {
    const res = await fetch('/api/auth-check', { headers: headers() });
    const data = await res.json();
    if (res.ok) {
      $('keyMsg').textContent = \`有效 · …\${data.keySuffix || ''}\`;
      $('keyMsg').className = 'msg ok';
    } else {
      $('keyMsg').textContent = data?.error?.message || '無效';
      $('keyMsg').className = 'msg bad';
    }
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};`,
      `$('btnSaveKey').onclick = () => {
  const v = $('apiKey').value.trim();
  localStorage.setItem(KEY, v);
  $('keyMsg').textContent = v ? '已儲存到瀏覽器 localStorage' : '已清除瀏覽器 Key';
  $('keyMsg').className = 'msg ok';
};

if ($('btnGenKey')) {
  $('btnGenKey').onclick = () => {
    const k = randomApiKey();
    $('apiKey').value = k;
    $('keyMsg').textContent = '已產生隨機 Key — 請按「寫入伺服器 .env」永久生效';
    $('keyMsg').className = 'msg warn';
  };
}

if ($('btnSaveKeyServer')) {
  $('btnSaveKeyServer').onclick = async () => {
    const v = $('apiKey').value.trim();
    if (!v) {
      $('keyMsg').textContent = '請先輸入 API Key';
      $('keyMsg').className = 'msg bad';
      return;
    }
    $('keyMsg').textContent = '寫入伺服器…';
    $('keyMsg').className = 'msg';
    try {
      // Prefer current field as Bearer so rotating key works: send OLD key in header if server already has keys.
      // If user is setting the same new key and old is in localStorage, use localStorage first when field is new.
      const stored = (localStorage.getItem(KEY) || '').trim();
      const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
      // Try stored (old) key first for auth when rotating; fall back to field value (bootstrap / same key)
      const authKey = stored || v;
      if (authKey) {
        h.Authorization = 'Bearer ' + authKey;
        h['x-api-key'] = authKey;
      }
      let res = await fetch('/api/api-key-config', {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ apiKey: v }),
      });
      // If 401 and field differs from stored, retry with field (bootstrap edge)
      if (res.status === 401 && stored && stored !== v) {
        const h2 = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: 'Bearer ' + v,
          'x-api-key': v,
        };
        res = await fetch('/api/api-key-config', {
          method: 'POST',
          headers: h2,
          body: JSON.stringify({ apiKey: v }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        $('keyMsg').textContent =
          data?.error?.message ||
          (res.status === 401
            ? '需要目前有效的 API Key 才能變更（瀏覽器已存的舊 Key，或先手動改 .env）'
            : '寫入失敗');
        $('keyMsg').className = 'msg bad';
        return;
      }
      localStorage.setItem(KEY, v);
      $('keyMsg').textContent =
        data.message ||
        \`已寫入伺服器 .env · 後綴 …\${data.keySuffix || ''}（瀏覽器已同步）\`;
      $('keyMsg').className = 'msg ok';
      await refreshApiKeyConfig();
      await refreshHealth();
    } catch (e) {
      $('keyMsg').textContent = String(e.message || e);
      $('keyMsg').className = 'msg bad';
    }
  };
}

if ($('btnClearKeyServer')) {
  $('btnClearKeyServer').onclick = async () => {
    if (!confirm('清除伺服器 .env 的 API_KEY？本機在無 Key 時可能開放呼叫。')) return;
    $('keyMsg').textContent = '清除中…';
    $('keyMsg').className = 'msg';
    try {
      const res = await fetch('/api/api-key-config', {
        method: 'DELETE',
        headers: headers(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        $('keyMsg').textContent = data?.error?.message || '清除失敗';
        $('keyMsg').className = 'msg bad';
        return;
      }
      $('keyMsg').textContent = data.message || '伺服器 API_KEY 已清除';
      $('keyMsg').className = 'msg ok';
      await refreshApiKeyConfig();
      await refreshHealth();
    } catch (e) {
      $('keyMsg').textContent = String(e.message || e);
      $('keyMsg').className = 'msg bad';
    }
  };
}

$('btnCheckKey').onclick = async () => {
  const v = $('apiKey').value.trim();
  if (v) localStorage.setItem(KEY, v);
  $('keyMsg').textContent = '檢查中…';
  $('keyMsg').className = 'msg';
  try {
    const res = await fetch('/api/auth-check', { headers: headers() });
    const data = await res.json();
    if (res.ok) {
      $('keyMsg').textContent = \`有效 · …\${data.keySuffix || ''}\`;
      $('keyMsg').className = 'msg ok';
    } else {
      $('keyMsg').textContent = data?.error?.message || '無效';
      $('keyMsg').className = 'msg bad';
    }
    await refreshApiKeyConfig();
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};`
    );

    // call refreshApiKeyConfig from refreshHealth
    if (t.includes('refreshCookieConfig().catch(() => {});')) {
      t = t.replace(
        'refreshCookieConfig().catch(() => {});',
        `refreshCookieConfig().catch(() => {});
    refreshApiKeyConfig().catch(() => {});`
      );
    }

    write('public/app.js', t);
  } else {
    console.log('app.js already has refreshApiKeyConfig');
  }
}

console.log('patch complete');
