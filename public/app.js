const $ = (id) => document.getElementById(id);
const KEY = 'bonanza_gen_api_key';
let lastLocalMediaPath = null;
let lastUploadPath = null;
const _waitTimers = Object.create(null);

function formatElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return m + 'm ' + String(r).padStart(2, '0') + 's';
  const h = Math.floor(m / 60);
  return h + 'h ' + (m % 60) + 'm';
}

/** Live elapsed pill while long generate/video requests run */
function startWait(pillId, label) {
  const el = $(pillId);
  if (!el) return null;
  stopWait(pillId);
  const t0 = Date.now();
  el.hidden = false;
  el.classList.add('running');
  const tick = () => {
    el.textContent = (label || '等待') + ' ' + formatElapsed(Date.now() - t0);
  };
  tick();
  _waitTimers[pillId] = setInterval(tick, 250);
  return t0;
}

function stopWait(pillId) {
  if (_waitTimers[pillId]) {
    clearInterval(_waitTimers[pillId]);
    delete _waitTimers[pillId];
  }
  const el = $(pillId);
  if (el) {
    el.classList.remove('running');
    el.hidden = true;
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/** Browser console script — paste on https://www.bonanzagen.com after login */
const CONSOLE_EXPORT_SCRIPT = `/* BonanzaGen → session check + HttpOnly helper (paste on bonanzagen.com) */
(async function exportBonanzaCookie() {
  const API = "https://api.bonanzagen.com";
  const SITE = "https://www.bonanzagen.com";
  const PREFERRED = [
    "__Secure-better-auth.session_token",
    "__Secure-better-auth.session_data",
    "__Secure-better-auth.dont_remember",
    "better-auth.session_token",
    "better-auth.session_data",
  ];
  const all = Object.fromEntries(
    document.cookie.split(";").map((p) => p.trim()).filter(Boolean).map((s) => {
      const i = s.indexOf("=");
      return i < 0 ? [s, ""] : [s.slice(0, i).trim(), s.slice(i + 1)];
    })
  );
  const authKeys = Object.keys(all).filter((k) =>
    /better-auth|session_token|session_data/i.test(k)
  );
  const keys = [
    ...PREFERRED.filter((k) => all[k] != null),
    ...authKeys.filter((k) => !PREFERRED.includes(k)),
  ];
  const cookieHeader = [...new Set(keys)]
    .filter((k) => all[k] != null)
    .map((k) => k + "=" + all[k])
    .join("; ");
  let session = null;
  try {
    const res = await fetch(API + "/api/auth/get-session", {
      credentials: "include",
      headers: { Accept: "application/json", Origin: SITE, Referer: SITE + "/" },
    });
    session = await res.json();
  } catch (e) {
    session = { error: String(e) };
  }
  const envLine = cookieHeader ? "BONANZA_COOKIE=" + cookieHeader : null;
  const user = session && session.user;
  const loggedIn = !!(user && (user.id || user.email));
  console.log("[BonanzaGen] export", {
    names: keys,
    loggedIn,
    user: user ? { id: user.id, email: user.email } : null,
    hasReadableCookie: !!cookieHeader,
  });
  window.__buildBonanzaCookie = function (token, data) {
    const parts = [];
    const t = String(token || "").trim();
    const d = String(data || "").trim();
    if (t) parts.push("__Secure-better-auth.session_token=" + t);
    if (d) parts.push("__Secure-better-auth.session_data=" + d);
    const line = parts.length ? "BONANZA_COOKIE=" + parts.join("; ") : null;
    if (line) {
      console.log(line);
      try { navigator.clipboard.writeText(line); } catch (_) {}
    }
    return line;
  };
  if (envLine) {
    console.log(envLine);
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("已複製 → 貼到 gateway 控制台「從 Cookie 登入」");
    } catch (_) {}
  } else if (loggedIn) {
    console.warn(
      "%c[HttpOnly 正常] session 在 Cookie 裡但 JS 讀不到",
      "color:#ffc14d;font-weight:bold"
    );
    console.log(
      "步驟：\n" +
        "1) F12 → Application → Cookies → https://www.bonanzagen.com\n" +
        "2) 複製 __Secure-better-auth.session_token 的 Value\n" +
        "3) 複製 __Secure-better-auth.session_data 的 Value\n" +
        "4) 在本 Console 執行：\n" +
        "   __buildBonanzaCookie(\"貼token\", \"貼data\")\n" +
        "   或直接貼到 gateway http://127.0.0.1:8790/ 兩欄輸入框\n" +
        "5) 替代：Network → get-session → Request Headers → Cookie 整段"
    );
    console.log("輔助函式已掛上 window.__buildBonanzaCookie(token, data)");
  } else {
    console.warn("尚未登入 — 請先 Google / Magic Link 登入 bonanzagen.com");
  }
  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();`;

const ENV_HINT =
  'BONANZA_COOKIE=__Secure-better-auth.session_token=PASTE; __Secure-better-auth.session_data=PASTE';


/** Standalone — paste alone on bonanzagen.com Console (defines the function) */
const CONSOLE_BUILD_HELPER = `/* defines window.__buildBonanzaCookie — paste this FIRST */
window.__buildBonanzaCookie = function (token, data) {
  const parts = [];
  const t = String(token || "").trim();
  const d = String(data || "").trim();
  if (!t) {
    console.error("請傳入 session_token 的 Value（第一個參數）");
    return null;
  }
  parts.push("__Secure-better-auth.session_token=" + t);
  if (d) parts.push("__Secure-better-auth.session_data=" + d);
  const line = "BONANZA_COOKIE=" + parts.join("; ");
  console.log(line);
  try {
    navigator.clipboard.writeText(line);
    console.log("已複製 → 貼到 http://127.0.0.1:8790/ 大框或兩欄後按儲存");
  } catch (e) {
    console.log("請手動複製上一行");
  }
  return line;
};
console.log("OK: 已定義 __buildBonanzaCookie(token, data)");
console.log('下一步: __buildBonanzaCookie("你的token Value", "你的data Value")');
`;

/** Build cookie string from dual fields and/or freeform textarea */
function composeCookieFromFields() {
  const token = ($('cookieToken')?.value || '').trim();
  const data = ($('cookieData')?.value || '').trim();
  const free = ($('cookieInput')?.value || '').trim();
  if (free) return free;
  const parts = [];
  if (token) {
    if (/session_token\s*=/.test(token) || (/better-auth|session_/i.test(token) && token.includes('='))) {
      parts.push(token.replace(/^BONANZA_COOKIE\s*=\s*/i, '').trim());
    } else {
      parts.push('__Secure-better-auth.session_token=' + token);
    }
  }
  if (data) {
    if (/session_data\s*=/.test(data) || (/better-auth|session_/i.test(data) && data.includes('='))) {
      parts.push(data.replace(/^BONANZA_COOKIE\s*=\s*/i, '').trim());
    } else {
      parts.push('__Secure-better-auth.session_data=' + data);
    }
  }
  return parts.join('; ');
}

/** Local default matches .env API_KEY=dev-secret */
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


/** Safely parse JSON API responses (avoid DOCTYPE HTML → JSON.parse crash). */
async function readJson(res) {
  const ct = String(res.headers.get('content-type') || '');
  const text = await res.text();
  const trimmed = (text || '').trim();
  if (!trimmed) return {};
  if (
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    (ct.includes('text/html') && !trimmed.startsWith('{') && !trimmed.startsWith('['))
  ) {
    const err = new Error(
      '伺服器回傳了 HTML 而非 JSON。請用本機閘道開啟：http://127.0.0.1:8790/ （不要用 Live Server、file:// 或其他埠）。'
    );
    err.code = 'html_instead_of_json';
    err.status = res.status;
    err.bodyPreview = trimmed.slice(0, 180);
    throw err;
  }
  try {
    return JSON.parse(trimmed);
  } catch (e) {
    const err = new Error(
      '無法解析 JSON（HTTP ' + res.status + '）：' + String(e?.message || e).slice(0, 120)
    );
    err.code = 'invalid_json';
    err.status = res.status;
    err.bodyPreview = trimmed.slice(0, 180);
    throw err;
  }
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
}


/** Map gateway error codes to clearer Traditional Chinese tips */
function formatUpstreamError(status, data, kind) {
  const code = data?.error?.code || '';
  const raw = data?.error?.message || data?.bonanza?.note || data?.message || '';
  if (status === 401 || code === 'invalid_api_key') {
    return authErrorMessage(status, data);
  }
  if (code === 'queue_full' || /queue is full/i.test(raw)) {
    const base =
      '上游佇列已滿（Free 通常同時只能跑 1–2 個生成）。請到 bonanzagen.com 等目前任務完成後再試；勿連續連點，多段影片會佔多個名額。可新增多 Cookie 戶口分流。';
    const short = String(raw).split('Upstream Free')[0].trim();
    return base + (short ? ' — ' + short : '');
  }
  if (code === 'all_accounts_busy' || code === 'all_accounts_failed') {
    return (
      '所有戶口佇列皆滿或失敗。請新增 Cookie 戶口、等待 cooldown，或稍後再試。' +
      (raw ? ' — ' + raw : '')
    );
  }
  if (status === 504 || code === 'queued_timeout' || code === 'video_timeout') {
    const tip =
      kind === 'video'
        ? ' — 可加大 VIDEO_TIMEOUT_MS（Free 影片佇列常要 10–20 分鐘）'
        : ' — 可設 BONANZA_COOKIE 或加大 parallel / GENERATE_TIMEOUT_MS';
    return (raw || '閘道逾時') + tip;
  }
  return raw || 'HTTP ' + status;
}

function setText(id, text, className) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  if (className) el.className = className;
}

function showCookieMeta(meta) {
  const el = $('cookiePreview');
  if (!el) return;
  if (!meta || !meta.configured) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  const names = (meta.names || []).join(', ') || '—';
  const token = meta.hasSessionToken ? ' · 含 session_token' : ' · ⚠ 無 session_token';
  el.hidden = false;
  el.textContent = `已載入 ${meta.length} 字元 · ${names}${token}${meta.preview ? ' · ' + meta.preview : ''}`;
  el.className = 'hint mono-hint ' + (meta.hasSessionToken ? 'ok' : 'warn');
}

async function refreshCookieConfig() {
  try {
    const res = await fetch('/api/cookie-config', { headers: headers() });
    const data = await readJson(res);
    if (res.ok && data) {
      showCookieMeta(data);
      return data;
    }
  } catch {
    /* health still works without this */
  }
  return null;
}


async function refreshAccounts() {
  const list = $('accList');
  const stat = $('accPoolStat');
  const pill = $('accountsPill');
  try {
    const res = await fetch('/api/accounts', { headers: headers() });
    const data = await readJson(res).catch(() => ({}));
    if (!res.ok) {
      if (stat) stat.textContent = '無法讀取 pool';
      if (pill) {
        pill.textContent = 'acc ?';
        pill.className = 'pill warn';
      }
      if (list) list.innerHTML = '';
      return null;
    }
    const accounts = data.accounts || [];
    const enabled = data.enabled != null ? data.enabled : accounts.filter((a) => a.enabled).length;
    const count = data.count != null ? data.count : accounts.length;
    const inflight = data.inflightTotal || 0;
    if (stat) {
      stat.textContent = enabled + '/' + count + ' enabled · inflight ' + inflight + ' · ' + (data.strategy || 'least_busy');
      stat.className = 'stat-value ' + (enabled ? 'ok' : 'warn');
    }
    if (pill) {
      pill.textContent = 'acc ' + enabled + '/' + count;
      pill.className = 'pill ' + (enabled ? 'ok' : 'warn');
      pill.title = 'Account pool least_busy · inflight ' + inflight;
    }
    if (list) {
      if (!accounts.length) {
        list.innerHTML = '<p class="hint muted">尚無戶口。上方 Cookie 儲存會建立 env-default；或在此新增第二戶。</p>';
      } else {
        list.innerHTML = accounts
          .map((a) => {
            const st = a.stats || {};
            const cool = a.cooling
              ? '<span class="chip-mini warn">cooldown</span>'
              : '';
            const en = a.enabled
              ? '<span class="chip-mini ok">on</span>'
              : '<span class="chip-mini warn">off</span>';
            const tok = a.meta?.hasSessionToken || a.hasSessionToken
              ? '<span class="chip-mini ok">session</span>'
              : '<span class="chip-mini warn">no token</span>';
            const inf = '<span class="chip-mini">in ' + (a.inflight || 0) + '</span>';
            const qf = st.queueFull ? '<span class="chip-mini warn">qf ' + st.queueFull + '</span>' : '';
            const disClass = a.enabled ? '' : ' disabled';
            return (
              '<div class="acc-row' +
              disClass +
              '" data-id="' +
              a.id +
              '">' +
              '<span class="acc-label"></span>'.replace('></', '>' + escapeHtml(a.label || a.id) + '</') +
              '<span class="acc-id">' +
              escapeHtml(a.id) +
              '</span>' +
              '<span class="acc-badges">' +
              en +
              tok +
              inf +
              cool +
              qf +
              '</span>' +
              '<span class="acc-actions">' +
              '<button type="button" class="btn ghost btn-acc-toggle" data-id="' +
              a.id +
              '" data-en="' +
              (a.enabled ? '0' : '1') +
              '">' +
              (a.enabled ? '停用' : '啟用') +
              '</button>' +
              '<button type="button" class="btn ghost btn-acc-del" data-id="' +
              a.id +
              '">刪除</button>' +
              '</span></div>'
            );
          })
          .join('');
        list.querySelectorAll('.btn-acc-toggle').forEach((btn) => {
          btn.onclick = () => toggleAccount(btn.getAttribute('data-id'), btn.getAttribute('data-en') === '1');
        });
        list.querySelectorAll('.btn-acc-del').forEach((btn) => {
          btn.onclick = () => deleteAccount(btn.getAttribute('data-id'));
        });
      }
    }
    return data;
  } catch (e) {
    if (stat) stat.textContent = String(e.message || e);
    return null;
  }
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function accountNoteFromData(data) {
  const id = data?.bonanza?.accountId || data?.bonanza?.accountLabel;
  const fo = data?.bonanza?.accountFailover;
  let t = '';
  if (data?.bonanza?.accountLabel || data?.bonanza?.accountId) {
    t += ' · 戶口 ' + (data.bonanza.accountLabel || data.bonanza.accountId);
  }
  if (fo && fo.retries) {
    t += ' · failover×' + fo.retries;
  }
  return t;
}

async function toggleAccount(id, enable) {
  if (!id) return;
  const path = '/api/accounts/' + encodeURIComponent(id) + (enable ? '/enable' : '/disable');
  const res = await fetch(path, { method: 'POST', headers: headers(), body: '{}' });
  const data = await readJson(res).catch(() => ({}));
  if (!res.ok) {
    if ($('accMsg')) {
      $('accMsg').textContent = data?.error?.message || '操作失敗';
      $('accMsg').className = 'msg bad';
    }
    return;
  }
  if ($('accMsg')) {
    $('accMsg').textContent = (enable ? '已啟用 ' : '已停用 ') + id;
    $('accMsg').className = 'msg ok';
  }
  await refreshAccounts();
}

async function deleteAccount(id) {
  if (!id) return;
  if (!confirm('刪除戶口 ' + id + '？')) return;
  const res = await fetch('/api/accounts/' + encodeURIComponent(id), {
    method: 'DELETE',
    headers: headers(),
  });
  const data = await readJson(res).catch(() => ({}));
  if (!res.ok) {
    if ($('accMsg')) {
      $('accMsg').textContent = data?.error?.message || '刪除失敗';
      $('accMsg').className = 'msg bad';
    }
    return;
  }
  if ($('accMsg')) {
    $('accMsg').textContent = '已刪除 ' + id;
    $('accMsg').className = 'msg ok';
  }
  await refreshAccounts();
  await refreshHealth();
refreshAccounts().catch(() => {});

if ($('btnAccAdd')) {
  $('btnAccAdd').onclick = async () => {
    const label = ($('accLabel') && $('accLabel').value) || '';
    const cookie = ($('accCookie') && $('accCookie').value) || '';
    $('accMsg').textContent = '新增中…';
    $('accMsg').className = 'msg warn';
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ label: label || undefined, cookie }),
      });
      const data = await readJson(res).catch(() => ({}));
      if (!res.ok) {
        $('accMsg').textContent = data?.error?.message || authErrorMessage(res.status, data) || '新增失敗';
        $('accMsg').className = 'msg bad';
        return;
      }
      if ($('accCookie')) $('accCookie').value = '';
      $('accMsg').textContent = '已新增 ' + (data.account?.label || data.account?.id || '');
      $('accMsg').className = 'msg ok';
      await refreshAccounts();
      await refreshHealth();
    } catch (e) {
      $('accMsg').textContent = String(e.message || e);
      $('accMsg').className = 'msg bad';
    }
  };
}
if ($('btnAccRefresh')) {
  $('btnAccRefresh').onclick = () => refreshAccounts();
}

}

async function refreshHealth() {
  const pill = $('healthPill');
  const cookiePill = $('cookiePill');
  try {
    const res = await fetch('/health');
    const data = await readJson(res);
    const upRaw = data?.upstream?.health;
    const up =
      (typeof upRaw === 'object' && (upRaw.status || upRaw?.data?.status)) ||
      (upRaw?.error ? 'err' : '?');
    const ok = data.status === 'ok';
    const timeoutS = Math.round((data.timeoutMs || 0) / 1000);
    const videoTimeoutS = Math.round((data.videoTimeoutMs || 0) / 1000);
    const cookieOn = Boolean(data.cookieConfigured);
    const runtime = data.runtime || '?';

    pill.textContent = ok
      ? `OK · img ${timeoutS}s · vid ${videoTimeoutS || '—'}s · ${runtime}`
      : 'degraded';
    pill.className = 'pill ' + (ok ? 'ok' : 'bad');

    cookiePill.textContent = cookieOn ? 'cookie ON' : 'cookie OFF';
    cookiePill.className = 'pill ' + (cookieOn ? 'ok' : 'warn');
    cookiePill.title = cookieOn
      ? 'BONANZA_COOKIE 已在伺服器 .env 設定'
      : '未設定 BONANZA_COOKIE — 匿名佇列優先權較低';

    setText('statCookie', cookieOn ? '已設定（.env）' : '未設定（匿名）', cookieOn ? 'stat-value ok' : 'stat-value warn');
    setText('statTimeout', `img ${timeoutS}s / vid ${videoTimeoutS || '—'}s`, 'stat-value');
    setText('statRuntime', String(runtime), 'stat-value');
    setText('statUpstream', String(up), up === 'ok' || up === 'healthy' ? 'stat-value ok' : 'stat-value');

    // detail meta (names / preview) — best-effort
    refreshCookieConfig().catch(() => {});
    refreshApiKeyConfig().catch(() => {});
    refreshAccounts().catch(() => {});

    const acc = data.accounts;
    if (acc && $('accountsPill') && acc.count != null) {
      $('accountsPill').textContent = 'acc ' + (acc.enabled || 0) + '/' + acc.count;
      $('accountsPill').className = 'pill ' + (acc.enabled ? 'ok' : 'warn');
    }

    return data;
  } catch {
    pill.textContent = 'offline';
    pill.className = 'pill bad';
    if (cookiePill) {
      cookiePill.textContent = 'cookie ?';
      cookiePill.className = 'pill bad';
    }
    setText('statCookie', '無法連線', 'stat-value bad');
    return null;
  }
}


async function refreshApiKeyConfig() {
  const el = $('keyServerStat');
  try {
    const res = await fetch('/api/api-key-config', { headers: headers() });
    const data = await readJson(res).catch(() => ({}));
    if (!res.ok && res.status !== 401) {
      if (el) el.textContent = '伺服器 Key：無法讀取';
      return null;
    }
    // GET is open; 401 shouldn't happen
    const configured = Boolean(data.configured);
    if (el) {
      el.textContent = configured
        ? `伺服器 Key：已設定 · ${data.keyCount || 1} 把 · 後綴 …${data.keySuffix || '?'}`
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

// Prefill from localStorage, else local default dev-secret
(function initApiKeyField() {
  const stored = (localStorage.getItem(KEY) || '').trim();
  const el = $('apiKey');
  if (!el) return;
  el.value = stored || DEFAULT_LOCAL_KEY;
  if (!stored) localStorage.setItem(KEY, DEFAULT_LOCAL_KEY);
})();

$('btnSaveKey').onclick = () => {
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
      const data = await readJson(res).catch(() => ({}));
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
        `已寫入伺服器 .env · 後綴 …${data.keySuffix || ''}（瀏覽器已同步）`;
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
      const data = await readJson(res).catch(() => ({}));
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
    const data = await readJson(res);
    if (res.ok) {
      $('keyMsg').textContent = `有效 · …${data.keySuffix || ''}`;
      $('keyMsg').className = 'msg ok';
    } else {
      $('keyMsg').textContent = authErrorMessage(res.status, data);
      $('keyMsg').className = 'msg bad';
    }
    await refreshApiKeyConfig();
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    $('cookieMsg').textContent = okMsg;
    $('cookieMsg').className = 'msg ok';
    return true;
  } catch {
    $('cookieMsg').textContent = '無法寫入剪貼簿 — 已展開文字供手動複製';
    $('cookieMsg').className = 'msg warn';
    const pre = $('consoleSnippet');
    pre.hidden = false;
    pre.textContent = text;
    return false;
  }
}

if ($('btnCopyBuildHelper')) {
  $('btnCopyBuildHelper').onclick = () =>
    copyText(
      CONSOLE_BUILD_HELPER,
      '組裝函式已複製 — 在 bonanzagen.com Console 先貼上 Enter，再呼叫 __buildBonanzaCookie(token, data)'
    );
}
if ($('btnCopyConsole')) {
  $('btnCopyConsole').onclick = () =>
    copyText(CONSOLE_EXPORT_SCRIPT, '完整腳本已複製 — 貼上後會定義 __buildBonanzaCookie；舊頁面需先跑完整腳本');
}
if ($('btnCopyEnvHint')) {
  $('btnCopyEnvHint').onclick = () =>
    copyText(ENV_HINT, '.env 範例行已複製 — 換成真實 token 後貼到上方文字框並儲存');
}
if ($('btnRefreshHealth')) {
  $('btnRefreshHealth').onclick = async () => {
    $('cookieMsg').textContent = '重新整理…';
    $('cookieMsg').className = 'msg';
    const d = await refreshHealth();
    $('cookieMsg').textContent = d
      ? d.cookieConfigured
        ? 'Cookie 已在伺服器生效'
        : '伺服器尚未設定 BONANZA_COOKIE — 請貼上並儲存'
      : 'health 失敗';
    $('cookieMsg').className = 'msg ' + (d?.cookieConfigured ? 'ok' : 'warn');
  };
}

if ($('btnComposeCookie')) {
  $('btnComposeCookie').onclick = () => {
    const token = ($('cookieToken')?.value || '').trim();
    const data = ($('cookieData')?.value || '').trim();
    const parts = [];
    if (token) {
      parts.push(
        token.includes('=')
          ? token.replace(/^BONANZA_COOKIE\s*=\s*/i, '').trim()
          : '__Secure-better-auth.session_token=' + token
      );
    }
    if (data) {
      parts.push(
        data.includes('=') && /session_|better-auth/i.test(data)
          ? data.replace(/^BONANZA_COOKIE\s*=\s*/i, '').trim()
          : '__Secure-better-auth.session_data=' + data
      );
    }
    if (!parts.length) {
      $('cookieMsg').textContent = '請先在兩欄貼上 token / data';
      $('cookieMsg').className = 'msg bad';
      return;
    }
    const line = 'BONANZA_COOKIE=' + parts.join('; ');
    if ($('cookieInput')) $('cookieInput').value = line;
    $('cookieMsg').textContent = '已組裝到大框 — 可再按「從 Cookie 登入」';
    $('cookieMsg').className = 'msg ok';
  };
}

if ($('btnSaveCookie')) {
  $('btnSaveCookie').onclick = async () => {
    const raw = composeCookieFromFields();
    if (!raw) {
      $('cookieMsg').textContent = '請貼上 session_token（兩欄）或整段 Cookie';
      $('cookieMsg').className = 'msg bad';
      return;
    }
    $('cookieMsg').textContent = '儲存中…';
    $('cookieMsg').className = 'msg';
    try {
      const res = await fetch('/api/cookie-config', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ cookie: raw }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        $('cookieMsg').textContent =
          res.status === 401 || data?.error?.code === 'invalid_api_key'
            ? authErrorMessage(res.status, data)
            : data?.error?.message || `HTTP ${res.status}`;
        $('cookieMsg').className = 'msg bad';
        return;
      }
      showCookieMeta(data);
      if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      const warn = data.hasSessionToken
        ? ''
        : '（⚠ 未偵測到 session_token，HttpOnly 時請從 Application 複製）';
      $('cookieMsg').textContent =
        (data.message || '已儲存') +
        (data.names?.length ? ` · ${data.names.join(', ')}` : '') +
        warn;
      $('cookieMsg').className = 'msg ' + (data.hasSessionToken ? 'ok' : 'warn');
    } catch (e) {
      $('cookieMsg').textContent = String(e.message || e);
      $('cookieMsg').className = 'msg bad';
    }
  };
}

if ($('btnClearCookie')) {
  $('btnClearCookie').onclick = async () => {
    if (!confirm('確定清除伺服器 BONANZA_COOKIE（.env + 記憶體）？')) return;
    $('cookieMsg').textContent = '清除中…';
    $('cookieMsg').className = 'msg';
    try {
      const res = await fetch('/api/cookie-config', {
        method: 'DELETE',
        headers: headers(),
      });
      const data = await readJson(res);
      if (!res.ok) {
        $('cookieMsg').textContent =
          res.status === 401 || data?.error?.code === 'invalid_api_key'
            ? authErrorMessage(res.status, data)
            : data?.error?.message || `HTTP ${res.status}`;
        $('cookieMsg').className = 'msg bad';
        return;
      }
      showCookieMeta(null);
      if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      $('cookieMsg').textContent = data.message || '已清除';
      $('cookieMsg').className = 'msg warn';
    } catch (e) {
      $('cookieMsg').textContent = String(e.message || e);
      $('cookieMsg').className = 'msg bad';
    }
  };
}

function buildBody() {
  return {
    prompt: $('prompt').value.trim(),
    model: $('model').value,
    aspectRatio: $('aspect').value,
    n: Number($('n')?.value) || 1,
    parallel: Number($('parallel')?.value) || 1,
  };
}

$('btnCurl').onclick = async () => {
  const body = buildBody();
  const key = $('apiKey').value.trim() || 'YOUR_API_KEY';
  const origin = location.origin;
  const curl = `curl -sS ${origin}/v1/images/generations \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
  try {
    await navigator.clipboard.writeText(curl);
    $('genMsg').textContent = 'cURL 已複製';
    $('genMsg').className = 'msg ok';
  } catch {
    $('genMsg').textContent = curl;
    $('genMsg').className = 'msg';
  }
};

function escAttr(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function collectPreviewItems(data) {
  const items = [];
  const seen = new Set();
  const push = (src, meta = {}) => {
    if (!src || typeof src !== 'string') return;
    // Prefer local /media or data: over raw CDN
    const key = src.startsWith('/media/')
      ? src
      : src.startsWith('data:')
        ? src.slice(0, 64)
        : src;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ src, ...meta });
  };

  for (const d of data?.data || []) {
    if (d?.url) {
      push(d.url, {
        modelName: d.modelName,
        local: d.url.startsWith('/media/') || d.url.startsWith('data:'),
        b64: d.b64_json,
      });
    } else if (d?.b64_json) {
      push(`data:image/png;base64,${d.b64_json}`, {
        modelName: d.modelName,
        local: true,
      });
    }
  }
  for (const img of data?.bonanza?.images || []) {
    if (img?.localPath) push(img.localPath, { modelName: img.modelName, local: true });
    else if (img?.dataUrl) push(img.dataUrl, { modelName: img.modelName, local: true });
    else if (img?.b64_json && !String(img.b64_json).startsWith('[')) {
      push(`data:image/png;base64,${img.b64_json}`, { modelName: img.modelName, local: true });
    } else if (img?.url) push(img.url, { modelName: img.modelName, local: false });
  }
  return items;
}

function renderPreviewGallery(items) {
  const el = $('preview');
  if (!items.length) {
    el.className = 'preview empty';
    el.textContent = '無圖片';
    return;
  }
  el.className = 'preview gallery';
  el.innerHTML = items
    .map((it, idx) => {
      const label = it.modelName
        ? `<figcaption class="cap">${escAttr(it.modelName)}${it.local ? ' · local' : ' · upstream'}</figcaption>`
        : it.local
          ? '<figcaption class="cap">local cache</figcaption>'
          : '<figcaption class="cap">upstream CDN（可能過期）</figcaption>';
      return `<figure class="shot" data-i="${idx}">
  <img alt="result ${idx + 1}" src="${escAttr(it.src)}" loading="lazy"
    onerror="this.classList.add('broken');this.alt='載入失敗（CDN 可能已過期）';var c=this.nextElementSibling;if(c)c.hidden=false;" />
  <div class="img-err" hidden>圖片載入失敗${it.local ? '' : ' — 上游 CDN 常快速 404；請重新 Generate 以寫入 /media 快取'}</div>
  ${label}
</figure>`;
    })
    .join('');
}

$('btnGen').onclick = async () => {
  const body = buildBody();
  if (!body.prompt) {
    $('genMsg').textContent = '請輸入 prompt';
    $('genMsg').className = 'msg bad';
    return;
  }
  $('btnGen').disabled = true;
  const cookieOn = ($('cookiePill')?.textContent || '').includes('ON');
  $('genMsg').textContent = cookieOn
    ? '生成中（已帶上游 cookie；完成後會立即下載到本機 /media）…'
    : '生成中（匿名佇列常 60–180s+；建議設定 BONANZA_COOKIE）…';
  $('genMsg').className = 'msg warn';
  $('preview').className = 'preview empty';
  $('preview').textContent = '等待上游…';
  $('rawOut').textContent = '';

  const t0 = startWait('genWait', '等待') || Date.now();
  try {
    const res = await fetch('/v1/images/generations', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    const data = await readJson(res);
    const ms = Date.now() - t0;
    // Avoid dumping multi-MB b64 into rawOut
    const rawView = JSON.parse(JSON.stringify(data, (k, v) => {
      if (typeof v === 'string' && v.length > 400 && (k === 'b64_json' || k === 'dataUrl' || v.startsWith('data:'))) {
        return `[omitted len=${v.length}]`;
      }
      return v;
    }));
    $('rawOut').textContent = JSON.stringify(rawView, null, 2);

    const items = collectPreviewItems(data);
    const localHit = items.find((it) => it.src && String(it.src).startsWith('/media/'));
    if (localHit) lastLocalMediaPath = localHit.src;
    if (items.length) {
      renderPreviewGallery(items);
      const mat = data?.bonanza?.materialize;
      const modelName =
        data?.bonanza?.images?.[0]?.modelName ||
        data?.data?.[0]?.modelName ||
        data?.model ||
        '';
      const matNote = mat
        ? ` · media ${mat.ok || 0}/${mat.attempted || 0}`
        : '';
      const up = data?.bonanza?.upstreamImageCount;
      const nNote =
        up != null && up > items.length
          ? ` · 回傳 ${items.length}/${up}（n 截取）`
          : ` · ${items.length} 圖`;
      $('genMsg').textContent =
        `完成 ${res.status} · ${formatElapsed(ms)} (${ms}ms)${nNote}` +
        (modelName ? ' · ' + modelName : '') +
        matNote;
      $('genMsg').className = 'msg ok';
    } else {
      $('preview').className = 'preview empty';
      $('preview').textContent = data?.error?.code || data?.bonanza?.status || '無圖片';
      const msg = formatUpstreamError(res.status, data, 'image');
      const soft = res.status === 504 || data?.error?.code === 'queue_full' || data?.error?.code === 'queued_timeout';
      $('genMsg').textContent = `${msg} · ${formatElapsed(ms)}`;
      $('genMsg').className = 'msg ' + (soft ? 'warn' : 'bad');
      if (data?.error?.code === 'queue_full') {
        $('preview').textContent = 'queue_full · 上游佇列已滿';
      }
    }
  } catch (e) {
    $('genMsg').textContent = String(e.message || e);
    $('genMsg').className = 'msg bad';
    $('preview').className = 'preview empty';
    $('preview').textContent = '錯誤';
  } finally {
    stopWait('genWait');
    $('btnGen').disabled = false;
  }
};

if (!$('prompt').value) {
  $('prompt').value =
    'a single red apple on a clean white table, soft studio lighting, photorealistic, no text';
}

refreshHealth();

// bootAuthHint: validate browser key; on 401 auto-fallback to DEFAULT_LOCAL_KEY
(async function bootAuthHint() {
  try {
    ensureApiKeyFilled();
    let res = await fetch('/api/auth-check', { headers: headers() });
    let data = await readJson(res).catch(() => ({}));
    const el = $('keyMsg');
    if (!el) return;

    // Stale localStorage key: try local default once
    if (
      !res.ok &&
      (res.status === 401 || data?.error?.code === 'invalid_api_key')
    ) {
      const cur = ensureApiKeyFilled();
      if (cur !== DEFAULT_LOCAL_KEY) {
        const input = $('apiKey');
        if (input) input.value = DEFAULT_LOCAL_KEY;
        localStorage.setItem(KEY, DEFAULT_LOCAL_KEY);
        res = await fetch('/api/auth-check', { headers: headers() });
        data = await readJson(res).catch(() => ({}));
        if (res.ok) {
          el.textContent =
            '已自動改用本機預設 Key（dev-secret）· …' + (data.keySuffix || '');
          el.className = 'msg ok';
          return;
        }
      }
    }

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



function buildVideoBody() {
  const image = ($('videoImage')?.value || '').trim();
  const imagePrompt =
    ($('videoImagePrompt')?.value || '').trim() || ($('prompt')?.value || '').trim();
  const clipPrompt = ($('videoClipPrompt')?.value || '').trim() || 'things are heating up';
  const negative = ($('videoNegative')?.value || '').trim();
  const w = Number($('videoWidth')?.value);
  const h = Number($('videoHeight')?.value);
  const timeoutMs = Number($('videoTimeoutMs')?.value);
  const jobId = ($('videoJobId')?.value || '').trim();
  const batchRaw = ($('videoBatchIndex')?.value || '').trim();
  const batchIndex = batchRaw === '' ? null : Number(batchRaw);
  const isUploaded = Boolean($('videoIsUploaded')?.checked);
  const segments = Number($('videoSegments')?.value || 1);
  const secondsRaw = ($('videoSeconds')?.value || '').trim();
  const seconds = secondsRaw === '' ? null : Number(secondsRaw);
  const stitch = $('videoStitch') ? Boolean($('videoStitch').checked) : true;

  const body = {
    model: $('videoModel')?.value || 'bonanza-video',
    aspectRatio: $('videoAspect')?.value || $('aspect')?.value || '1:1',
    qualityPreset: $('videoQuality')?.value || 'draft',
    clip_prompt: clipPrompt,
  };
  if (image) {
    body.image = image;
    body.prompt = clipPrompt;
  } else {
    body.prompt = imagePrompt;
    body.clip_prompt = clipPrompt;
  }
  if (negative) body.negative_prompt = negative;
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    body.imageSize = { width: Math.round(w), height: Math.round(h) };
    body.width = Math.round(w);
    body.height = Math.round(h);
  }
  if (Number.isFinite(timeoutMs) && timeoutMs >= 10000) {
    body.timeout_ms = Math.round(timeoutMs);
  }
  if (jobId) body.jobId = jobId;
  if (batchIndex != null && Number.isFinite(batchIndex) && batchIndex >= 0) {
    body.batchIndex = Math.round(batchIndex);
  }
  if (isUploaded) body.isUploaded = true;
  // Multi-segment duration workaround (not true upstream duration)
  if (Number.isFinite(seconds) && seconds > 0) {
    body.seconds = Math.round(seconds);
  } else if (Number.isFinite(segments) && segments >= 1) {
    body.segments = Math.min(4, Math.max(1, Math.round(segments)));
  }
  body.stitch = stitch;
  return body;
}

function collectVideoItems(data) {
  const items = [];
  const seen = new Set();
  const push = (src, meta = {}) => {
    if (!src || typeof src !== 'string') return;
    if (seen.has(src)) return;
    seen.add(src);
    items.push({ src, kind: 'video', ...meta });
  };
  for (const d of data?.data || []) {
    if (d?.url) push(d.url, { modelName: d.modelName, local: String(d.url).startsWith('/media/') });
  }
  for (const v of data?.bonanza?.videos || []) {
    if (v?.localPath) push(v.localPath, { modelName: v.modelName, local: true });
    else if (v?.url) push(v.url, { modelName: v.modelName, local: false });
  }
  return items;
}

function renderPreviewMixed(items) {
  const el = $('preview');
  if (!items.length) {
    el.className = 'preview empty';
    el.textContent = '無媒體';
    return;
  }
  el.className = 'preview gallery';
  el.innerHTML = items
    .map((it, idx) => {
      const isVid =
        it.kind === 'video' ||
        /\.mp4($|\?)|video\//i.test(it.src) ||
        (it.contentType && String(it.contentType).startsWith('video'));
      const label = it.modelName
        ? `<figcaption class="cap">${escAttr(it.modelName)}${it.local ? ' · local' : ''}</figcaption>`
        : it.local
          ? '<figcaption class="cap">local cache</figcaption>'
          : '<figcaption class="cap">upstream</figcaption>';
      if (isVid) {
        return `<figure class="shot" data-i="${idx}">
  <video controls playsinline src="${escAttr(it.src)}" style="max-width:100%;border-radius:8px"></video>
  ${label}
</figure>`;
      }
      return `<figure class="shot" data-i="${idx}">
  <img alt="result ${idx + 1}" src="${escAttr(it.src)}" loading="lazy"
    onerror="this.classList.add('broken');this.alt='載入失敗';" />
  ${label}
</figure>`;
    })
    .join('');
}

if ($('btnUseLastImage')) {
  $('btnUseLastImage').onclick = () => {
    if (!lastLocalMediaPath) {
      $('videoMsg').textContent = '尚無上次 /media 圖片，請先 Generate Image';
      $('videoMsg').className = 'msg warn';
      return;
    }
    if ($('videoImage')) $('videoImage').value = lastLocalMediaPath;
    $('videoMsg').textContent = '已填入 ' + lastLocalMediaPath;
    $('videoMsg').className = 'msg ok';
  };
}

if ($('btnVideoCurl')) {
  $('btnVideoCurl').onclick = async () => {
    const body = buildVideoBody();
    const key = $('apiKey').value.trim() || 'YOUR_API_KEY';
    const origin = location.origin;
    const curl = `curl -sS ${origin}/v1/videos \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
    try {
      await navigator.clipboard.writeText(curl);
      $('videoMsg').textContent = 'Video cURL 已複製';
      $('videoMsg').className = 'msg ok';
    } catch {
      $('videoMsg').textContent = curl;
      $('videoMsg').className = 'msg';
    }
  };
}

if ($('btnVideo')) {
  $('btnVideo').onclick = async () => {
    const body = buildVideoBody();
    if (!body.image && !body.prompt) {
      $('videoMsg').textContent = '請填 image prompt 或來源圖';
      $('videoMsg').className = 'msg bad';
      return;
    }
    const cookieOn = ($('cookiePill')?.textContent || '').includes('ON');
    if (!cookieOn) {
      $('videoMsg').textContent = '影片需要 BONANZA_COOKIE（cookie ON）';
      $('videoMsg').className = 'msg bad';
      return;
    }
    $('btnVideo').disabled = true;
    $('videoMsg').textContent =
      (() => { const seg = Number(body.segments || (body.seconds ? Math.ceil(body.seconds/4) : 1)) || 1; return seg > 1 ? `多段影片生成中（${seg}× Free 佇列，可能 ${seg * 10}–${seg * 20}+ 分鐘）…` : '影片生成中（Free 佇列常 10–20+ 分鐘，請勿關閉頁面）…'; })();
    $('videoMsg').className = 'msg warn';
    $('preview').className = 'preview empty';
    $('preview').textContent = '等待 animate…';
    $('rawOut').textContent = '';
    const t0 = startWait('videoWait', '等待') || Date.now();
    try {
      const res = await fetch('/v1/videos', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      });
      const data = await readJson(res);
      const ms = Date.now() - t0;
      const rawView = JSON.parse(
        JSON.stringify(data, (k, v) => {
          if (
            typeof v === 'string' &&
            v.length > 400 &&
            (k === 'b64_json' || k === 'dataUrl' || k === 'imageDataUrl' || v.startsWith('data:'))
          ) {
            return `[omitted len=${v.length}]`;
          }
          return v;
        })
      );
      $('rawOut').textContent = JSON.stringify(rawView, null, 2);
      const items = collectVideoItems(data);
      if (items.length) {
        renderPreviewMixed(items);
        const mat = data?.bonanza?.materialize;
        const modelName =
          data?.bonanza?.videos?.[0]?.modelName || data?.data?.[0]?.modelName || data?.model || '';
        $('videoMsg').textContent =
          `完成 ${res.status} · ${formatElapsed(ms)} · ${items.length} clip` +
          (modelName ? ' · ' + modelName : '') +
          (mat ? ` · media ${mat.ok || 0}/${mat.attempted || 0}` : '');
        $('videoMsg').className = 'msg ok';
      } else {
        $('preview').className = 'preview empty';
        $('preview').textContent = data?.error?.code || data?.bonanza?.status || '無影片';
        const msg = formatUpstreamError(res.status, data, 'video');
        const soft =
          res.status === 504 ||
          data?.error?.code === 'queue_full' ||
          data?.error?.code === 'video_timeout';
        $('videoMsg').textContent = `${msg} · ${formatElapsed(ms)}`;
        $('videoMsg').className = 'msg ' + (soft ? 'warn' : 'bad');
        if (data?.error?.code === 'queue_full') {
          $('preview').textContent = 'queue_full · 上游佇列已滿';
        }
      }
    } catch (e) {
      $('videoMsg').textContent = String(e.message || e);
      $('videoMsg').className = 'msg bad';
      $('preview').className = 'preview empty';
      $('preview').textContent = '錯誤';
    } finally {
      stopWait('videoWait');
      $('btnVideo').disabled = false;
    }
  };
}

function showUploadPreview(dataUrl, file) {
  const box = $('uploadPreview');
  if (!box) return;
  box.className = 'upload-preview';
  const name = file?.name || 'image';
  const size = file?.size != null ? Math.round(file.size / 1024) + ' KB' : '';
  box.innerHTML =
    `<img alt="upload preview" src="${escAttr(dataUrl)}" />` +
    `<div class="meta">${escAttr(name)}${size ? ' · ' + size : ''}</div>`;
}

async function uploadSelectedFile() {
  const input = $('uploadFile');
  const file = input?.files?.[0];
  if (!file) {
    $('uploadMsg').textContent = '請先選擇圖片檔';
    $('uploadMsg').className = 'msg bad';
    return null;
  }
  if (!/^image\//i.test(file.type || '') && !/\.(png|jpe?g|webp|gif)$/i.test(file.name || '')) {
    $('uploadMsg').textContent = '僅支援 PNG / JPEG / WebP / GIF';
    $('uploadMsg').className = 'msg bad';
    return null;
  }
  $('uploadMsg').textContent = '讀取並上傳中…';
  $('uploadMsg').className = 'msg warn';
  const dataUrl = await fileToDataUrl(file);
  showUploadPreview(dataUrl, file);
  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      image: dataUrl,
      filename: file.name || undefined,
      content_type: file.type || undefined,
    }),
  });
  const data = await readJson(res).catch(() => ({}));
  if (!res.ok) {
    const msg =
      res.status === 401 || data?.error?.code === 'invalid_api_key'
        ? authErrorMessage(res.status, data)
        : data?.error?.message || `HTTP ${res.status}`;
    $('uploadMsg').textContent = msg;
    $('uploadMsg').className = 'msg bad';
    return null;
  }
  lastUploadPath = data.path || data.url || (data.id ? '/media/' + data.id : null);
  lastLocalMediaPath = lastUploadPath || lastLocalMediaPath;
  if ($('uploadPath')) {
    $('uploadPath').textContent = lastUploadPath
      ? `${lastUploadPath} · ${data.bytes || 0} bytes · ${data.contentType || ''}`
      : '';
  }
  $('uploadMsg').textContent = '上傳成功 ' + (lastUploadPath || '');
  $('uploadMsg').className = 'msg ok';
  return data;
}

if ($('uploadFile')) {
  $('uploadFile').addEventListener('change', async () => {
    const file = $('uploadFile').files?.[0];
    if (!file) {
      if ($('uploadPreview')) {
        $('uploadPreview').className = 'upload-preview empty';
        $('uploadPreview').textContent = '尚未選擇';
      }
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      showUploadPreview(dataUrl, file);
      $('uploadMsg').textContent = '已選擇 ' + file.name + '（按「上傳到 /media」）';
      $('uploadMsg').className = 'msg';
    } catch (e) {
      $('uploadMsg').textContent = String(e.message || e);
      $('uploadMsg').className = 'msg bad';
    }
  });
}

if ($('btnUpload')) {
  $('btnUpload').onclick = async () => {
    $('btnUpload').disabled = true;
    try {
      await uploadSelectedFile();
    } catch (e) {
      $('uploadMsg').textContent = String(e.message || e);
      $('uploadMsg').className = 'msg bad';
    } finally {
      $('btnUpload').disabled = false;
    }
  };
}

if ($('btnUploadToVideo')) {
  $('btnUploadToVideo').onclick = async () => {
    try {
      let path = lastUploadPath;
      if (!path) {
        const data = await uploadSelectedFile();
        path = data?.path || data?.url || lastUploadPath;
      }
      if (!path) {
        $('uploadMsg').textContent = '尚無上載路徑，請先選擇並上傳';
        $('uploadMsg').className = 'msg warn';
        return;
      }
      if ($('videoImage')) $('videoImage').value = path;
      if ($('videoIsUploaded')) $('videoIsUploaded').checked = true;
      $('uploadMsg').textContent = '已填入影片來源 ' + path + '（isUploaded）';
      $('uploadMsg').className = 'msg ok';
      if ($('videoMsg')) {
        $('videoMsg').textContent = '來源圖已設為上載 ' + path;
        $('videoMsg').className = 'msg ok';
      }
    } catch (e) {
      $('uploadMsg').textContent = String(e.message || e);
      $('uploadMsg').className = 'msg bad';
    }
  };
}

setInterval(refreshHealth, 60000);
