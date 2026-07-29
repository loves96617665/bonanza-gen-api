import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const p = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app.js');
let t = fs.readFileSync(p, 'utf8');

const composeBlock = `if ($('btnComposeCookie')) {
  $('btnComposeCookie').onclick = () => {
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

`;

if (!t.includes("btnComposeCookie')) {")) {
  const marker = "if ($('btnSaveCookie')) {";
  if (!t.includes(marker)) {
    console.error('save marker missing');
    process.exit(1);
  }
  t = t.replace(marker, composeBlock + marker);
  console.log('inserted compose handler');
} else {
  console.log('compose handler already present');
}

// Use composeCookieFromFields in save
const oldRaw = `const raw = ($('cookieInput')?.value || '').trim();
    if (!raw) {
      $('cookieMsg').textContent = '請先貼上 cookie 或 BONANZA_COOKIE=... 行';`;
const newRaw = `const raw = composeCookieFromFields();
    if (!raw) {
      $('cookieMsg').textContent = '請貼上 session_token（兩欄）或整段 Cookie';`;
if (t.includes(oldRaw)) {
  t = t.replace(oldRaw, newRaw);
  console.log('save uses composeCookieFromFields');
} else if (t.includes('composeCookieFromFields()')) {
  console.log('save already uses compose');
} else {
  console.warn('could not find old raw block');
}

// Clear dual fields after save
const oldSaveClear = `if ($('cookieInput')) $('cookieInput').value = '';
      await refreshHealth();
      const warn = data.hasSessionToken`;
const newSaveClear = `if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      const warn = data.hasSessionToken`;
if (t.includes(oldSaveClear)) {
  t = t.replace(oldSaveClear, newSaveClear);
  console.log('save clears dual fields');
}

const oldDelClear = `if ($('cookieInput')) $('cookieInput').value = '';
      await refreshHealth();
      $('cookieMsg').textContent = data.message || '已清除';`;
const newDelClear = `if ($('cookieInput')) $('cookieInput').value = '';
      if ($('cookieToken')) $('cookieToken').value = '';
      if ($('cookieData')) $('cookieData').value = '';
      await refreshHealth();
      $('cookieMsg').textContent = data.message || '已清除';`;
if (t.includes(oldDelClear)) {
  t = t.replace(oldDelClear, newDelClear);
  console.log('delete clears dual fields');
}

fs.writeFileSync(p, t);
console.log({
  compose: t.includes('btnComposeCookie'),
  useCompose: t.includes('const raw = composeCookieFromFields()'),
  clearToken: t.includes("cookieToken')) $('cookieToken"),
});
