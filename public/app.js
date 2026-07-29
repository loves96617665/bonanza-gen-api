const $ = (id) => document.getElementById(id);
const KEY = 'bonanza_gen_api_key';

/** Browser console script — paste on https://www.bonanzagen.com after login */
const CONSOLE_EXPORT_SCRIPT = `/* BonanzaGen → BONANZA_COOKIE export (paste on bonanzagen.com) */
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
  console.log("[BonanzaGen] export", {
    names: keys,
    loggedIn: !!(user && (user.id || user.email)),
    user: user ? { id: user.id, email: user.email } : null,
    hasReadableCookie: !!cookieHeader,
  });
  if (envLine) {
    console.log(envLine);
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("已複製 → 貼到 bonanza-gen-api/.env 後重啟 npm start");
    } catch (_) {}
  } else {
    console.warn(
      "HttpOnly：F12 → Application → Cookies 複製\\n" +
        "__Secure-better-auth.session_token 與 session_data\\n" +
        "寫成 BONANZA_COOKIE=name=val; name2=val2 永久存 .env"
    );
  }
  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();`;

const ENV_HINT =
  'BONANZA_COOKIE=__Secure-better-auth.session_token=PASTE; __Secure-better-auth.session_data=PASTE';

function headers() {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const key = $('apiKey').value.trim();
  if (key) {
    h.Authorization = `Bearer ${key}`;
    h['x-api-key'] = key;
  }
  return h;
}

function setText(id, text, className) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  if (className) el.className = className;
}

async function refreshHealth() {
  const pill = $('healthPill');
  const cookiePill = $('cookiePill');
  try {
    const res = await fetch('/health');
    const data = await res.json();
    const upRaw = data?.upstream?.health;
    const up =
      (typeof upRaw === 'object' && (upRaw.status || upRaw?.data?.status)) ||
      (upRaw?.error ? 'err' : '?');
    const ok = data.status === 'ok';
    const timeoutS = Math.round((data.timeoutMs || 0) / 1000);
    const cookieOn = Boolean(data.cookieConfigured);
    const runtime = data.runtime || '?';

    pill.textContent = ok
      ? `OK · ${timeoutS}s · ${runtime}`
      : 'degraded';
    pill.className = 'pill ' + (ok ? 'ok' : 'bad');

    cookiePill.textContent = cookieOn ? 'cookie ON' : 'cookie OFF';
    cookiePill.className = 'pill ' + (cookieOn ? 'ok' : 'warn');
    cookiePill.title = cookieOn
      ? 'BONANZA_COOKIE 已在伺服器 .env 設定'
      : '未設定 BONANZA_COOKIE — 匿名佇列優先權較低';

    setText('statCookie', cookieOn ? '已設定（.env）' : '未設定（匿名）', cookieOn ? 'stat-value ok' : 'stat-value warn');
    setText('statTimeout', `${timeoutS}s (${data.timeoutMs || 0} ms)`, 'stat-value');
    setText('statRuntime', String(runtime), 'stat-value');
    setText('statUpstream', String(up), up === 'ok' || up === 'healthy' ? 'stat-value ok' : 'stat-value');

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

$('apiKey').value = localStorage.getItem(KEY) || '';

$('btnSaveKey').onclick = () => {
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
      $('keyMsg').textContent = `有效 · …${data.keySuffix || ''}`;
      $('keyMsg').className = 'msg ok';
    } else {
      $('keyMsg').textContent = data?.error?.message || '無效';
      $('keyMsg').className = 'msg bad';
    }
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

if ($('btnCopyConsole')) {
  $('btnCopyConsole').onclick = () =>
    copyText(CONSOLE_EXPORT_SCRIPT, 'Console 腳本已複製 — 到 bonanzagen.com 貼上執行');
}
if ($('btnCopyEnvHint')) {
  $('btnCopyEnvHint').onclick = () =>
    copyText(ENV_HINT, '.env 範例行已複製 — 換成真實 token 後寫入 .env 並重啟');
}
if ($('btnRefreshHealth')) {
  $('btnRefreshHealth').onclick = async () => {
    $('cookieMsg').textContent = '重新整理…';
    $('cookieMsg').className = 'msg';
    const d = await refreshHealth();
    $('cookieMsg').textContent = d
      ? d.cookieConfigured
        ? 'Cookie 已在伺服器生效'
        : '伺服器尚未設定 BONANZA_COOKIE'
      : 'health 失敗';
    $('cookieMsg').className = 'msg ' + (d?.cookieConfigured ? 'ok' : 'warn');
  };
}

function buildBody() {
  return {
    prompt: $('prompt').value.trim(),
    model: $('model').value,
    aspectRatio: $('aspect').value,
    parallel: Number($('parallel').value) || 1,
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
    ? '生成中（已帶上游 cookie；draft 約 1–3 分鐘）…'
    : '生成中（匿名佇列常 60–180s+；建議設定 BONANZA_COOKIE）…';
  $('genMsg').className = 'msg warn';
  $('preview').className = 'preview empty';
  $('preview').textContent = '等待上游…';
  $('rawOut').textContent = '';

  const t0 = Date.now();
  try {
    const res = await fetch('/v1/images/generations', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    const data = await res.json();
    const ms = Date.now() - t0;
    $('rawOut').textContent = JSON.stringify(data, null, 2);

    const url = data?.data?.[0]?.url || data?.bonanza?.images?.[0]?.url;
    if (url) {
      $('preview').className = 'preview';
      $('preview').innerHTML = `<img alt="result" src="${url.replace(/"/g, '')}" />`;
      const modelName = data?.bonanza?.images?.[0]?.modelName || data?.model || '';
      $('genMsg').textContent = `完成 ${res.status} · ${ms}ms${modelName ? ' · ' + modelName : ''}`;
      $('genMsg').className = 'msg ok';
    } else {
      $('preview').className = 'preview empty';
      $('preview').textContent = data?.error?.code || data?.bonanza?.status || '無圖片';
      let msg = data?.error?.message || data?.bonanza?.note || `HTTP ${res.status}`;
      if (res.status === 504 || data?.error?.code === 'queued_timeout') {
        msg += ' — 可設 BONANZA_COOKIE 或加大 parallel / GENERATE_TIMEOUT_MS';
      }
      $('genMsg').textContent = `${msg} · ${ms}ms`;
      $('genMsg').className = 'msg ' + (res.status === 504 ? 'warn' : 'bad');
    }
  } catch (e) {
    $('genMsg').textContent = String(e.message || e);
    $('genMsg').className = 'msg bad';
    $('preview').textContent = '錯誤';
  } finally {
    $('btnGen').disabled = false;
  }
};

if (!$('prompt').value) {
  $('prompt').value =
    'a single red apple on a clean white table, soft studio lighting, photorealistic, no text';
}

refreshHealth();
setInterval(refreshHealth, 60000);
