import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = path.join(root, 'public', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const start = s.indexOf('function escAttr(s)');
if (start < 0) {
  console.log('not found');
  process.exit(1);
}
const end = s.indexOf('\n}', start) + 2;
const old = s.slice(start, end);
console.log('OLD:', JSON.stringify(old));

const amp = '&' + 'amp;';
const quot = '&' + 'quot;';
const lt = '&' + 'lt;';
const gt = '&' + 'gt;';
const fixed = [
  'function escAttr(s) {',
  "  return String(s || '')",
  "    .replace(/&/g, '" + amp + "')",
  '    .replace(/"/g, \'' + quot + "')",
  "    .replace(/</g, '" + lt + "')",
  "    .replace(/>/g, '" + gt + "');",
  '}',
].join('\n');

if (old.includes(amp)) {
  console.log('already ok');
} else {
  s = s.slice(0, start) + fixed + s.slice(end);
  fs.writeFileSync(p, s);
  console.log('fixed');
}
