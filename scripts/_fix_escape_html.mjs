/**
 * Fix escapeHtml entities (build entities via char codes so they are not stripped).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const p = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app.js');
const s = fs.readFileSync(p, 'utf8');

const start = s.indexOf('function escapeHtml(s)');
if (start < 0) {
  console.error('escapeHtml not found');
  process.exit(1);
}

let depth = 0;
let done = -1;
for (let i = start; i < s.length; i++) {
  if (s[i] === '{') depth++;
  else if (s[i] === '}') {
    depth--;
    if (depth === 0) {
      done = i;
      break;
    }
  }
}
if (done < 0) {
  console.error('brace fail');
  process.exit(1);
}

const amp = String.fromCharCode(38, 97, 109, 112, 59); // &
const lt = String.fromCharCode(38, 108, 116, 59); // <
const gt = String.fromCharCode(38, 103, 116, 59); // >
const quot = String.fromCharCode(38, 113, 117, 111, 116, 59); // "

const good =
  'function escapeHtml(s) {\n' +
  "  return String(s || '')\n" +
  "    .replace(/&/g, '" +
  amp +
  "')\n" +
  "    .replace(/</g, '" +
  lt +
  "')\n" +
  "    .replace(/>/g, '" +
  gt +
  "')\n" +
  '    .replace(/"/g, \'' +
  quot +
  "');\n" +
  '}';

const out = s.slice(0, start) + good + s.slice(done + 1);
fs.writeFileSync(p, out);

// verify raw bytes around amp
const j = out.indexOf('function escapeHtml');
const snippet = out.slice(j, j + 220);
const hasAmpEntity = snippet.includes(amp);
console.log('has_amp_entity', hasAmpEntity);
console.log('snippet_codes', [...snippet.match(/\.replace\(\/&\/g, '([^']+)'\)/)?.[1] || ''].map((c) => c.charCodeAt(0)));
