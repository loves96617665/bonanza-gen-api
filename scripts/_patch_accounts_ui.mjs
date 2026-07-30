/**
 * Minimal multi-account UI in index.html + app.js
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function apply(rel, mutator) {
  const p = path.join(root, rel);
  const raw = fs.readFileSync(p, 'utf8');
  const crlf = raw.includes('\r\n');
  let s = raw.replace(/\r\n/g, '\n');
  s = mutator(s);
  if (crlf) s = s.replace(/\n/g, '\r\n');
  fs.writeFileSync(p, s);
  console.log('patched', rel);
}
function rep(s, old, neu, label) {
  if (!s.includes(old)) throw new Error('missing ' + label);
  return s.replace(old, neu);
}

const accountsSection = `
    <section class="card span-2" id="accountsCard">
      <h2>多戶口 Account Pool</h2>
      <p class="hint">本機 least-busy 分流：多個 Cookie 各有獨立上游佇列；遇 queue_full 自動換戶。資料存 <code>data/accounts.json</code>（不進 Git）。</p>
      <div class="row-2">
        <label class="field">
          <span>標籤 label</span>
          <input id="accLabel" type="text" placeholder="free-2" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span>狀態</span>
          <span id="accPoolStat" class="stat-value muted" style="display:block;padding-top:8px">—</span>
        </label>
      </div>
      <label class="field">
        <span>Cookie（完整 header 或 session_token=…）</span>
        <textarea id="accCookie" rows="2" placeholder="貼上第二個（或更多）帳號的 Cookie" spellcheck="false" autocomplete="off"></textarea>
      </label>
      <div class="row row-tight">
        <button type="button" id="btnAccAdd" class="btn primary">新增戶口</button>
        <button type="button" id="btnAccRefresh" class="btn ghost">重新整理列表</button>
      </div>
      <p id="accMsg" class="msg"></p>
      <div id="accList" class="acc-list"></div>
      <p class="hint mono-hint">API：<code>GET|POST /api/accounts</code> · <code>PATCH|DELETE /api/accounts/:id</code> · 生成可選 <code>account_id</code></p>
    </section>
`;

apply('public/index.html', (s) => {
  if (s.includes('id="accountsCard"')) return s;
  s = rep(
    s,
    `      <p class="hint mono-hint">
        Cookie：<code>__Secure-better-auth.session_token</code> ·
        <code>__Secure-better-auth.session_data</code>
        · <code>docs/BONANZA_COOKIE.md</code>
        · <code>POST /api/cookie-config</code>
      </p>
    </section>

    <section class="card span-3">
      <h2>圖片生成</h2>
`,
    `      <p class="hint mono-hint">
        Cookie：<code>__Secure-better-auth.session_token</code> ·
        <code>__Secure-better-auth.session_data</code>
        · <code>docs/BONANZA_COOKIE.md</code>
        · <code>POST /api/cookie-config</code>
      </p>
    </section>
${accountsSection}
    <section class="card span-3">
      <h2>圖片生成</h2>
`,
    'accounts section after cookie'
  );

  // cookie pill title area — add accounts pill optional near cookie
  if (!s.includes('id="accountsPill"')) {
    s = rep(
      s,
      `<span id="cookiePill" class="pill" title="伺服器 .env 的 BONANZA_COOKIE">cookie …</span>`,
      `<span id="cookiePill" class="pill" title="伺服器 .env 的 BONANZA_COOKIE">cookie …</span>
      <span id="accountsPill" class="pill" title="Account pool">acc …</span>`,
      'accounts pill'
    );
  }
  return s;
});

apply('public/styles.css', (s) => {
  if (s.includes('.acc-list')) return s;
  s += `
/* Account pool list */
.acc-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.acc-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px;
  padding: 10px 12px; border-radius: 10px;
  background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
  font-size: 13px;
}
.acc-row .acc-id { opacity: 0.65; font-family: ui-monospace, monospace; font-size: 11px; }
.acc-row .acc-label { font-weight: 600; }
.acc-row.disabled { opacity: 0.55; }
.acc-row .acc-badges { display: flex; flex-wrap: wrap; gap: 6px; }
.acc-row .chip-mini {
  font-size: 11px; padding: 2px 8px; border-radius: 999px;
  background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1);
}
.acc-row .chip-mini.warn { border-color: rgba(255,180,80,0.45); color: #f0c674; }
.acc-row .chip-mini.ok { border-color: rgba(80,200,120,0.45); color: #7dcea0; }
.acc-row .acc-actions { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; }
`;
  return s;
});

apply('public/app.js', (s) => {
  if (s.includes('function refreshAccounts')) return s;

  const helpers = `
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
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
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
}

`;

  // insert helpers before refreshHealth
  s = rep(
    s,
    'async function refreshHealth() {',
    helpers + 'async function refreshHealth() {',
    'insert account helpers'
  );

  // refreshHealth: update accounts pill from health.accounts + call refreshAccounts
  s = rep(
    s,
    `    // detail meta (names / preview) — best-effort
    refreshCookieConfig().catch(() => {});
    refreshApiKeyConfig().catch(() => {});

    return data;`,
    `    // detail meta (names / preview) — best-effort
    refreshCookieConfig().catch(() => {});
    refreshApiKeyConfig().catch(() => {});
    refreshAccounts().catch(() => {});

    const acc = data.accounts;
    if (acc && $('accountsPill') && acc.count != null) {
      $('accountsPill').textContent = 'acc ' + (acc.enabled || 0) + '/' + acc.count;
      $('accountsPill').className = 'pill ' + (acc.enabled ? 'ok' : 'warn');
    }

    return data;`,
    'health refresh accounts'
  );

  // gen success message append account
  if (!s.includes('accountNoteFromData(data)')) {
    s = rep(
      s,
      `      $('genMsg').textContent =
        \`完成 \${res.status} · \${formatElapsed(ms)} (\${ms}ms)\${nNote}\` +
        (modelName ? ' · ' + modelName : '') +
        matNote;`,
      `      $('genMsg').textContent =
        \`完成 \${res.status} · \${formatElapsed(ms)} (\${ms}ms)\${nNote}\` +
        (modelName ? ' · ' + modelName : '') +
        matNote +
        accountNoteFromData(data);`,
      'genMsg account'
    );

    s = rep(
      s,
      `        $('videoMsg').textContent =
          \`完成 \${res.status} · \${formatElapsed(ms)} · \${items.length} clip\` +
          (modelName ? ' · ' + modelName : '') +
          (mat ? \` · media \${mat.ok || 0}/\${mat.attempted || 0}\` : '');`,
      `        $('videoMsg').textContent =
          \`完成 \${res.status} · \${formatElapsed(ms)} · \${items.length} clip\` +
          (modelName ? ' · ' + modelName : '') +
          (mat ? \` · media \${mat.ok || 0}/\${mat.attempted || 0}\` : '') +
          accountNoteFromData(data);`,
      'videoMsg account'
    );
  }

  // formatUpstreamError all_accounts
  if (!s.includes('all_accounts_busy')) {
    s = rep(
      s,
      `  if (code === 'queue_full' || /queue is full/i.test(raw)) {
    const base =
      '上游佇列已滿（Free 通常同時只能跑 1–2 個生成）。請到 bonanzagen.com 等目前任務完成後再試；勿連續連點，多段影片會佔多個名額。';
    const short = String(raw).split('Upstream Free')[0].trim();
    return base + (short ? ' — ' + short : '');
  }`,
      `  if (code === 'queue_full' || /queue is full/i.test(raw)) {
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
  }`,
      'all_accounts UI tip'
    );
  }

  // wire buttons at end before setInterval or after refreshHealth()
  if (!s.includes("btnAccAdd")) {
    s = rep(
      s,
      'refreshHealth();\n',
      `refreshHealth();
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

`,
      'acc button wire'
    );
  }

  return s;
});

console.log('OK accounts UI');
