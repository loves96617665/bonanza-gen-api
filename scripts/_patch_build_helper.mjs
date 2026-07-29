import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1) Standalone helper file (user can open & copy)
const helperJs = `/* Paste alone on https://www.bonanzagen.com Console — defines __buildBonanzaCookie */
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
    console.log("已複製 → 貼到 http://127.0.0.1:8790/ 後按「從 Cookie 登入」");
  } catch (e) {
    console.log("請手動複製上一行");
  }
  return line;
};
console.log("OK: 已定義 __buildBonanzaCookie(token, data)");
console.log('下一步: __buildBonanzaCookie("你的token Value", "你的data Value")');
`;
fs.writeFileSync(path.join(root, 'scripts', 'console_build_cookie_helper.js'), helperJs);
console.log('wrote console_build_cookie_helper.js');

// 2) app.js — add CONSOLE_BUILD_HELPER + wire button
{
  const p = path.join(root, 'public', 'app.js');
  let t = fs.readFileSync(p, 'utf8');

  if (!t.includes('CONSOLE_BUILD_HELPER')) {
    const anchor = "const ENV_HINT =\n  'BONANZA_COOKIE=__Secure-better-auth.session_token=PASTE; __Secure-better-auth.session_data=PASTE';";
    const alt = t.indexOf("const ENV_HINT =");
    if (alt < 0) {
      console.error('ENV_HINT not found');
      process.exit(1);
    }
    // find end of that statement (next blank line or next function)
    const after = t.indexOf('\n', t.indexOf(';', alt));
    const block = `

/** Standalone — paste alone on bonanzagen.com Console (defines the function) */
const CONSOLE_BUILD_HELPER = \`/* defines window.__buildBonanzaCookie — paste this FIRST */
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
\`;
`;
    t = t.slice(0, after + 1) + block + t.slice(after + 1);
    console.log('inserted CONSOLE_BUILD_HELPER');
  }

  if (!t.includes("btnCopyBuildHelper'))")) {
    const mark = "if ($('btnCopyConsole')) {";
    if (!t.includes(mark)) {
      console.error('btnCopyConsole handler missing');
    } else {
      t = t.replace(
        mark,
        `if ($('btnCopyBuildHelper')) {
  $('btnCopyBuildHelper').onclick = () =>
    copyText(
      CONSOLE_BUILD_HELPER,
      '組裝函式已複製 — 在 bonanzagen.com Console 先貼上 Enter，再呼叫 __buildBonanzaCookie(token, data)'
    );
}
if ($('btnCopyConsole')) {`
      );
      console.log('wired btnCopyBuildHelper');
    }
  }

  t = t.replace(
    /copyText\(CONSOLE_EXPORT_SCRIPT, '[^']*'\)/,
    "copyText(CONSOLE_EXPORT_SCRIPT, '完整腳本已複製 — 貼上後會定義 __buildBonanzaCookie；舊頁面需先跑完整腳本')"
  );

  fs.writeFileSync(p, t);
  console.log('app.js ok', t.includes('CONSOLE_BUILD_HELPER'), t.includes('btnCopyBuildHelper'));
}

// 3) index.html — clarify + add chip
{
  const p = path.join(root, 'public', 'index.html');
  let h = fs.readFileSync(p, 'utf8');

  if (!h.includes('btnCopyBuildHelper')) {
    // Replace the tip that mentions Console 腳本
    const re =
      /<p class="guide-tip">[\s\S]*?id="btnCopyConsole"[\s\S]*?<\/p>/;
    const neu = `        <p class="guide-tip">
          <strong>建議：</strong>直接把 Application 的 Value 貼到下方兩欄（不必用 Console 函式）。
          替代：Network → <code>get-session</code> → Request Headers → <code>Cookie:</code> 整段貼大框。
        </p>
        <p class="guide-tip">
          若用 Console：必須<strong>先</strong>貼上定義（
          <button type="button" id="btnCopyBuildHelper" class="chip">複製組裝函式</button>
          ），看到 <code>OK: 已定義</code> 後，再執行
          <code>__buildBonanzaCookie("token值", "data值")</code>。
          完整檢查：
          <button type="button" id="btnCopyConsole" class="chip">完整腳本</button>。
          只呼叫函式、沒先定義 → <code>ReferenceError</code>。
        </p>`;
    if (re.test(h)) {
      h = h.replace(re, neu);
      console.log('replaced guide tip');
    } else {
      // fallback: insert before row-2
      h = h.replace(
        '      <div class="row-2">',
        neu + '\n\n      <div class="row-2">'
      );
      console.log('inserted tip before row-2');
    }
  }

  fs.writeFileSync(p, h);
  console.log('index ok', h.includes('btnCopyBuildHelper'));
}

console.log('done');
