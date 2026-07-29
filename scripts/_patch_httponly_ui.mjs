/**
 * One-shot patch: HttpOnly dual-field UI + console helper + CSS
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- index.html ----
{
  const p = path.join(root, 'public', 'index.html');
  let t = fs.readFileSync(p, 'utf8');
  const start = t.indexOf('      <div class="login-guide">');
  const end = t.indexOf('      <p id="cookiePreview"');
  if (start < 0 || end < 0) {
    console.error('index markers missing', { start, end });
    process.exit(1);
  }
  const neu = `      <div class="login-guide">
        <div class="guide-title">登入說明 / Login guide</div>
        <p>
          你已在官網登入時，Console 常顯示
          <code>loggedIn: true</code> 但 <code>hasReadableCookie: false</code>
          —— 因為 <code>session_token</code> 是 <strong>HttpOnly</strong>，JS 讀不到。請用下方
          <strong>Application</strong> 或 <strong>Network</strong> 複製。
        </p>
        <ol class="guide-steps">
          <li>
            開啟
            <a class="link" href="https://www.bonanzagen.com" target="_blank" rel="noopener">bonanzagen.com</a>
            （保持登入）
          </li>
          <li><kbd>F12</kbd> → <strong>Application</strong>（應用程式）→ 左側 <strong>Cookies</strong></li>
          <li>選 <code>https://www.bonanzagen.com</code>（必要時也看 <code>api.bonanzagen.com</code>）</li>
          <li>
            雙擊複製 Value：
            <code>__Secure-better-auth.session_token</code>（必要）與
            <code>__Secure-better-auth.session_data</code>（建議）
          </li>
          <li>貼到下方兩欄（或整段 Cookie 貼到大框）→ 按儲存</li>
        </ol>
        <p class="guide-tip">
          替代：Network → 點 <code>get-session</code> → Request Headers 的
          <code>Cookie:</code> 整段複製到大框。
          可選
          <button type="button" id="btnCopyConsole" class="chip">Console 腳本</button>
          僅用來確認 <code>loggedIn</code>。
        </p>
        <p class="guide-en">
          HttpOnly cookies cannot be read by document.cookie. Copy values from Application → Cookies or the Network Cookie header, then save here (writes local .env, no restart).
        </p>
      </div>

      <div class="row-2">
        <label class="field">
          <span>session_token（HttpOnly · 必要）</span>
          <input id="cookieToken" type="password" placeholder="從 Application 複製 Value" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span>session_data（建議）</span>
          <input id="cookieData" type="password" placeholder="可留空" autocomplete="off" spellcheck="false" />
        </label>
      </div>

      <label class="field">
        <span>或整段 Cookie / <code>BONANZA_COOKIE=...</code></span>
        <textarea id="cookieInput" rows="3" placeholder="__Secure-better-auth.session_token=...; __Secure-better-auth.session_data=...&#10;或 Network 的 Cookie: 整段 header 值" spellcheck="false" autocomplete="off"></textarea>
      </label>

      <button type="button" id="btnSaveCookie" class="btn primary btn-block">從 Cookie 登入 / Save to .env</button>
      <div class="row row-tight">
        <button type="button" id="btnClearCookie" class="btn ghost">清除 Cookie</button>
        <button type="button" id="btnComposeCookie" class="btn ghost">組裝兩欄 → 大框</button>
        <button type="button" id="btnRefreshHealth" class="btn ghost">重新整理狀態</button>
      </div>
`;
  t = t.slice(0, start) + neu + t.slice(end);
  fs.writeFileSync(p, t);
  console.log('index.html patched', t.includes('cookieToken'));
}

// ---- styles.css ----
{
  const p = path.join(root, 'public', 'styles.css');
  let t = fs.readFileSync(p, 'utf8');
  if (!t.includes('.row-2 {')) {
    t += `
.row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}
.row-2 .field { margin-bottom: 0.5rem; }
.guide-steps {
  margin: 0.5rem 0 0.65rem;
  padding-left: 1.25rem;
  color: var(--text);
  font-size: 0.86rem;
}
.guide-steps li { margin: 0.3rem 0; }
.guide-steps code {
  font-family: var(--mono);
  font-size: 0.75rem;
  color: var(--accent);
}
#cookieToken, #cookieData {
  font-family: var(--mono);
  font-size: 0.78rem;
}
@media (max-width: 860px) {
  .row-2 { grid-template-columns: 1fr; }
}
`;
    fs.writeFileSync(p, t);
    console.log('styles.css patched');
  } else {
    console.log('styles.css already has row-2');
  }
}

// ---- app.js: replace CONSOLE_EXPORT_SCRIPT + add compose + wire save ----
{
  const p = path.join(root, 'public', 'app.js');
  let t = fs.readFileSync(p, 'utf8');

  const newScript = `/** Browser console script — paste on https://www.bonanzagen.com after login */
const CONSOLE_EXPORT_SCRIPT = \`/* BonanzaGen → session check + HttpOnly helper (paste on bonanzagen.com) */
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
      "步驟：\\n" +
        "1) F12 → Application → Cookies → https://www.bonanzagen.com\\n" +
        "2) 複製 __Secure-better-auth.session_token 的 Value\\n" +
        "3) 複製 __Secure-better-auth.session_data 的 Value\\n" +
        "4) 在本 Console 執行：\\n" +
        "   __buildBonanzaCookie(\\"貼token\\", \\"貼data\\")\\n" +
        "   或直接貼到 gateway http://127.0.0.1:8790/ 兩欄輸入框\\n" +
        "5) 替代：Network → get-session → Request Headers → Cookie 整段"
    );
    console.log("輔助函式已掛上 window.__buildBonanzaCookie(token, data)");
  } else {
    console.warn("尚未登入 — 請先 Google / Magic Link 登入 bonanzagen.com");
  }
  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();\`;

const ENV_HINT =
  'BONANZA_COOKIE=__Secure-better-auth.session_token=PASTE; __Secure-better-auth.session_data=PASTE';

/** Build cookie string from dual fields and/or freeform textarea */
function composeCookieFromFields() {
  const token = ($('cookieToken')?.value || '').trim();
  const data = ($('cookieData')?.value || '').trim();
  const free = ($('cookieInput')?.value || '').trim();
  if (free) return free;
  const parts = [];
  if (token) {
    if (/session_token\\s*=/.test(token) || (/better-auth|session_/i.test(token) && token.includes('='))) {
      parts.push(token.replace(/^BONANZA_COOKIE\\s*=\\s*/i, '').trim());
    } else {
      parts.push('__Secure-better-auth.session_token=' + token);
    }
  }
  if (data) {
    if (/session_data\\s*=/.test(data) || (/better-auth|session_/i.test(data) && data.includes('='))) {
      parts.push(data.replace(/^BONANZA_COOKIE\\s*=\\s*/i, '').trim());
    } else {
      parts.push('__Secure-better-auth.session_data=' + data);
    }
  }
  return parts.join('; ');
}
`;

  // Replace from CONSOLE_EXPORT_SCRIPT through ENV_HINT line
  const s0 = t.indexOf('/** Browser console script');
  const s1 = t.indexOf('function headers()');
  if (s0 < 0 || s1 < 0) {
    console.error('app.js markers', s0, s1);
    process.exit(1);
  }
  t = t.slice(0, s0) + newScript + '\n' + t.slice(s1);

  // Fix btnSaveCookie to use composeCookieFromFields
  t = t.replace(
    `if ($('btnSaveCookie')) {
  $('btnSaveCookie').onclick = async () => {
    const raw = ($('cookieInput')?.value || '').trim();
    if (!raw) {
      $('cookieMsg').textContent = '請先貼上 cookie 或 BONANZA_COOKIE=... 行';
      $('cookieMsg').className = 'msg bad';
      return;
    }`,
    `if ($('btnComposeCookie')) {
  $('btnComposeCookie').onclick = () => {
    // force compose from dual fields into textarea
    const token = ($('cookieToken')?.value || '').trim();
    const data = ($('cookieData')?.value || '').trim();
    const parts = [];
    if (token) {
      parts.push(
        token.includes('=')
          ? token.replace(/^BONANZA_COOKIE\\s*=\\s*/i, '').trim()
          : '__Secure-better-auth.session_token=' + token
      );
    }
    if (data) {
      parts.push(
        data.includes('=') && /session_|better-auth/i.test(data)
          ? data.replace(/^BONANZA_COOKIE\\s*=\\s*/i, '').trim()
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
    }`
  );

  // Clear dual fields on successful save / clear
  t = t.replace(
    `showCookieMeta(data);
      if ($('cookieInput')) $('cookieInput').value = '';
      await refreshHealth();
      const warn = data.hasSessionToken`,
    `showCookieMeta(data);
      if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      const warn = data.hasSessionToken`
  );
  t = t.replace(
    `showCookieMeta(null);
      if ($('cookieInput')) $('cookieInput').value = '';
      await refreshHealth();
      $('cookieMsg').textContent = data.message || '已清除';`,
    `showCookieMeta(null);
      if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      $('cookieMsg').textContent = data.message || '已清除';`
  );

  // Update copy console message
  t = t.replace(
    "copyText(CONSOLE_EXPORT_SCRIPT, 'Console 腳本已複製 — 到 bonanzagen.com 貼上執行');",
    "copyText(CONSOLE_EXPORT_SCRIPT, 'Console 腳本已複製 — 到 bonanzagen.com 貼上（HttpOnly 時會顯示 Application 步驟）');"
  );

  fs.writeFileSync(p, t);
  console.log('app.js patched', t.includes('composeCookieFromFields'), t.includes('__buildBonanzaCookie'));
}

// ---- console_export_cookie.js ----
{
  const p = path.join(root, 'scripts', 'console_export_cookie.js');
  const body = `/**
 * BonanzaGen gateway — 瀏覽器 Console 匯出 BONANZA_COOKIE
 * HttpOnly 時 document.cookie 為空屬正常；用 Application / __buildBonanzaCookie。
 *
 * 步驟：登入 https://www.bonanzagen.com → F12 Console → 貼上本檔
 */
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
    document.cookie
      .split(";")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((s) => {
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
    .map((k) => \`\${k}=\${all[k]}\`)
    .join("; ");

  let session = null;
  try {
    const res = await fetch(\`\${API}/api/auth/get-session\`, {
      credentials: "include",
      headers: { Accept: "application/json", Origin: SITE, Referer: \`\${SITE}/\` },
    });
    session = await res.json();
  } catch (e) {
    session = { error: String(e) };
  }

  const envLine = cookieHeader ? \`BONANZA_COOKIE=\${cookieHeader}\` : null;
  const user = session?.user || null;
  const loggedIn = Boolean(user?.id || user?.email);

  console.log("[bonanza-gen-api] cookie export", {
    names: keys,
    loggedIn,
    user: user ? { id: user.id, email: user.email } : null,
    hasReadableCookie: Boolean(cookieHeader),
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
      try {
        navigator.clipboard.writeText(line);
        console.log("已複製 → 貼到 http://127.0.0.1:8790/ 儲存");
      } catch {
        /* */
      }
    }
    return line;
  };

  if (envLine) {
    console.log(envLine);
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("已複製到剪貼簿 → gateway 控制台「從 Cookie 登入」");
    } catch {
      /* */
    }
  } else if (loggedIn) {
    console.warn(
      "%c[HttpOnly 正常] session 存在但 document.cookie 讀不到",
      "color:#ffc14d;font-weight:bold"
    );
    console.log(\`步驟：
1) F12 → Application → Cookies → https://www.bonanzagen.com
2) 複製 __Secure-better-auth.session_token 的 Value
3) 複製 __Secure-better-auth.session_data 的 Value
4) 本 Console：__buildBonanzaCookie("貼token", "貼data")
   或貼到 gateway http://127.0.0.1:8790/ 兩欄
5) 替代：Network → get-session → Request Headers → Cookie 整段\`);
  } else {
    console.warn("尚未登入 — 請先 Google / Magic Link 登入");
  }

  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();
`;
  fs.writeFileSync(p, body);
  console.log('console_export_cookie.js rewritten');
}

console.log('done');
