/**
 * Add safe readJson() and replace bare res.json() in public/app.js
 * (except inside CONSOLE_EXPORT_SCRIPT template which talks to bonanzagen.com)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'public', 'app.js');
let s = fs.readFileSync(file, 'utf8');

const HELPER = `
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

`;

if (!s.includes('async function readJson(res)')) {
  const anchor = 'function headers() {';
  const i = s.indexOf(anchor);
  if (i < 0) {
    console.error('headers() not found');
    process.exit(1);
  }
  s = s.slice(0, i) + HELPER + s.slice(i);
  console.log('inserted readJson before headers()');
} else {
  console.log('readJson already present');
}

// Protect CONSOLE_EXPORT_SCRIPT region: only replace outside the template literal
// Find CONSOLE_EXPORT_SCRIPT = ` ... `;
const exportStart = s.indexOf('const CONSOLE_EXPORT_SCRIPT = `');
const exportEnd = exportStart >= 0 ? s.indexOf('`;', exportStart) : -1;

function inExport(idx) {
  return exportStart >= 0 && exportEnd > exportStart && idx > exportStart && idx < exportEnd;
}

function replaceAllOutside(src, re, replacer) {
  let out = '';
  let last = 0;
  re.lastIndex = 0;
  let m;
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const g = new RegExp(re.source, flags);
  while ((m = g.exec(src))) {
    if (inExport(m.index)) continue;
    out += src.slice(last, m.index);
    out += typeof replacer === 'function' ? replacer(m[0], ...m.slice(1), m.index, src) : replacer;
    last = m.index + m[0].length;
  }
  out += src.slice(last);
  return out;
}

const before = (s.match(/await res\.json\(\)/g) || []).length;
s = replaceAllOutside(s, /await res\.json\(\)\.catch\(\(\) => \(\{\}\)\)/g, 'await readJson(res).catch(() => ({}))');
s = replaceAllOutside(s, /await res\.json\(\)/g, 'await readJson(res)');
const afterBare = (s.match(/await res\.json\(\)/g) || []).length;
const readCalls = (s.match(/readJson\(/g) || []).length;

// Improve catch blocks for gen/video to show clearer message
// gen catch often: } catch (e) { ... e.message
// Ensure html error surfaces — already via e.message if catch uses it.

// Soft-check: health/cookie still use readJson
if (!s.includes('const data = await readJson(res);') && !s.includes('await readJson(res)')) {
  console.error('replacement failed');
  process.exit(1);
}

fs.writeFileSync(file, s);
console.log({
  beforeResJson: before,
  remainingResJson: afterBare,
  readJsonCalls: readCalls,
  exportIntact: s.includes('session = await res.json()'),
  len: s.length,
});
