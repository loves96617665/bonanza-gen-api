/**
 * Fix "Invalid or missing API key" UX:
 * - prefill local default key (dev-secret) when empty
 * - clearer 401 messages in Chinese
 * - cookie-config GET open (status only), mutations still require key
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

// ─── handler: cookie-config GET without auth ───────────────
{
  let t = read('lib/handler.js');
  const old = `export async function handleCookieConfig({ req, url, body, method }) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) return { status: auth.status, body: auth.error };

  const cfg = getConfig();
  if (cfg.onVercel) {`;
  const neu = `export async function handleCookieConfig({ req, url, body, method }) {
  const cfg = getConfig();
  const m0 = String(method || req.method || 'GET').toUpperCase();
  // GET status is open (no secrets returned beyond cookie names/preview).
  // Mutations still require a valid gateway API key.
  if (m0 !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }

  if (cfg.onVercel) {`;
  if (t.includes(old)) {
    t = t.replace(old, neu);
    write('lib/handler.js', t);
  } else if (t.includes('// GET status is open')) {
    console.log('handler cookie GET already open');
  } else {
    console.warn('cookie-config auth block not exact — try flexible');
    t = t.replace(
      /export async function handleCookieConfig\(\{ req, url, body, method \}\) \{\r?\n  const auth = requireApiKey\(req, url\);\r?\n  if \(!auth\.ok\) return \{ status: auth\.status, body: auth\.error \};\r?\n\r?\n  const cfg = getConfig\(\);/,
      `export async function handleCookieConfig({ req, url, body, method }) {
  const cfg = getConfig();
  const m0 = String(method || req.method || 'GET').toUpperCase();
  // GET status is open (no secrets returned beyond cookie names/preview).
  // Mutations still require a valid gateway API key.
  if (m0 !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }`
    );
    write('lib/handler.js', t);
  }
}

// ─── app.js UX ─────────────────────────────────────────────
{
  let t = read('public/app.js');
  const nl = t.includes('\r\n') ? '\r\n' : '\n';

  // 1) replace headers + add helpers after KEY const if needed
  if (!t.includes('function authErrorMessage')) {
    const headersOld = `function headers() {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const key = $('apiKey').value.trim();
  if (key) {
    h.Authorization = \`Bearer \${key}\`;
    h['x-api-key'] = key;
  }
  return h;
}`;
    const headersNew = `/** Local default matches .env API_KEY=dev-secret */
const DEFAULT_LOCAL_KEY = 'dev-secret';

function currentApiKey() {
  const fromInput = ($('apiKey')?.value || '').trim();
  if (fromInput) return fromInput;
  const stored = (localStorage.getItem(KEY) || '').trim();
  if (stored) return stored;
  return '';
}

function ensureApiKeyFilled() {
  const el = $('apiKey');
  if (!el) return currentApiKey();
  let v = el.value.trim();
  if (!v) v = (localStorage.getItem(KEY) || '').trim();
  // Local DX: if still empty, prefill common default so console works out of the box
  if (!v) {
    v = DEFAULT_LOCAL_KEY;
    el.value = v;
    localStorage.setItem(KEY, v);
  } else if (!el.value.trim()) {
    el.value = v;
  }
  return v;
}

function headers() {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const key = ensureApiKeyFilled();
  if (key) {
    h.Authorization = 'Bearer ' + key;
    h['x-api-key'] = key;
  }
  return h;
}

function authErrorMessage(status, data) {
  const raw = data?.error?.message || data?.message || '';
  if (status === 401 || data?.error?.code === 'invalid_api_key') {
    return (
      'API Key 無效或未填。請在上方輸入與伺服器相同的 Key（本機預設 dev-secret），' +
      '按「僅瀏覽器」或「寫入伺服器 .env」，再按「驗證」。' +
      (raw ? '（' + raw + '）' : '')
    );
  }
  return raw || '請求失敗 (' + status + ')';
}`;
    if (!t.includes(headersOld) && !t.includes("h.Authorization = `Bearer ${key}`")) {
      // flexible CRLF
      t = t.replace(
        /function headers\(\) \{\r?\n  const h = \{ 'Content-Type': 'application\/json', Accept: 'application\/json' \};\r?\n  const key = \$\('apiKey'\)\.value\.trim\(\);\r?\n  if \(key\) \{\r?\n    h\.Authorization = `Bearer \$\{key\}`;\r?\n    h\['x-api-key'\] = key;\r?\n  \}\r?\n  return h;\r?\n\}/,
        headersNew
      );
    } else {
      t = t.replace(headersOld, headersNew);
    }
    if (!t.includes('function authErrorMessage')) {
      console.error('headers replace failed');
      process.exit(1);
    }
  }

  // 2) init apiKey field — use ensure
  t = t.replace(
    "$('apiKey').value = localStorage.getItem(KEY) || '';",
    `// Prefill from localStorage, else local default dev-secret
(function initApiKeyField() {
  const stored = (localStorage.getItem(KEY) || '').trim();
  const el = $('apiKey');
  if (!el) return;
  el.value = stored || DEFAULT_LOCAL_KEY;
  if (!stored) localStorage.setItem(KEY, DEFAULT_LOCAL_KEY);
})();`
  );

  // 3) improve btnCheckKey message already ok; improve gen error
  // Find generate handler 401 path
  if (t.includes("$('genMsg')") && !t.includes('authErrorMessage(res.status')) {
    // patch common pattern for gen
    t = t.replace(
      /\$\('genMsg'\)\.textContent = data\?\.error\?\.message \|\| ['"]生成失敗['"];/g,
      `$('genMsg').textContent = authErrorMessage(res.status, data) || data?.error?.message || '生成失敗';`
    );
  }

  // broader: after generate fetch json, if we have simple assignment
  // Also patch cookie save 401
  t = t.replace(
    /\$\('cookieMsg'\)\.textContent =\s*data\?\.error\?\.message \|\| ['"]儲存失敗['"];/g,
    `$('cookieMsg').textContent = authErrorMessage(res.status, data);`
  );

  // btnCheckKey already sets message from data — improve
  t = t.replace(
    `$('keyMsg').textContent = data?.error?.message || '無效';
      $('keyMsg').className = 'msg bad';
    }
    await refreshApiKeyConfig();
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};`,
    `$('keyMsg').textContent = authErrorMessage(res.status, data);
      $('keyMsg').className = 'msg bad';
    }
    await refreshApiKeyConfig();
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};`
  );

  // On boot: auto-verify quietly and show tip if 401
  if (!t.includes('bootAuthHint')) {
    const boot = `
// bootAuthHint: tell user if browser key mismatches server
(async function bootAuthHint() {
  try {
    ensureApiKeyFilled();
    const res = await fetch('/api/auth-check', { headers: headers() });
    const data = await res.json().catch(() => ({}));
    const el = $('keyMsg');
    if (!el) return;
    if (res.ok) {
      el.textContent = '瀏覽器 Key 有效 · …' + (data.keySuffix || '');
      el.className = 'msg ok';
    } else {
      el.textContent = authErrorMessage(res.status, data);
      el.className = 'msg bad';
    }
  } catch {
    /* offline */
  }
})();
`;
    // append before last refreshHealth call or at end of key handlers
    if (t.includes('refreshHealth();')) {
      // add after first refreshHealth(); at bottom
      const idx = t.lastIndexOf('refreshHealth();');
      if (idx >= 0) {
        t = t.slice(0, idx) + 'refreshHealth();\n' + boot + t.slice(idx + 'refreshHealth();'.length);
      }
    } else {
      t += boot;
    }
  }

  // index hint update
  write('public/app.js', t);
}

{
  let h = read('public/index.html');
  if (!h.includes('本機預設')) {
    h = h.replace(
      '「寫入伺服器」→ 永久 <code>API_KEY</code>（.env，免重啟）。「僅瀏覽器」→ localStorage，供本頁呼叫 API。已有伺服器 Key 時，變更需先用舊 Key 通過驗證。',
      '本機預設 Key 為 <code>dev-secret</code>（與 .env 一致）。若出現 <em>Invalid or missing API key</em>：在欄位填 <code>dev-secret</code> →「僅瀏覽器」→「驗證」。「寫入伺服器」可永久改 .env。'
    );
    write('public/index.html', h);
  } else {
    console.log('index hint already updated');
  }
}

console.log('apikey ux fix complete');
