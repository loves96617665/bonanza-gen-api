import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = path.join(root, 'lib', 'bonanza.js');
let s = fs.readFileSync(p, 'utf8');

const start = s.indexOf('export function toOpenAIImagesResponse');
if (start < 0) {
  console.error('fn not found');
  process.exit(1);
}
const mapStart = s.indexOf('.map((i) => {', start);
const mapEnd = s.indexOf('});', mapStart);
if (mapStart < 0 || mapEnd < 0) {
  console.error('map block not found', mapStart, mapEnd);
  process.exit(1);
}
// include the closing `});`
const end = mapEnd + 3;

const newMap = `.map((i) => {
      // Prefer durable local /media path; avoid multi-MB b64 unless requested
      let url = i.localPath || null;
      if (!url && i.url && (i.url.startsWith('/media/') || i.url.startsWith('data:'))) url = i.url;
      if (!url && i.dataUrl && wantB64) url = i.dataUrl;
      if (!url && i.url) url = i.url;

      let b64 = null;
      if (wantB64) {
        b64 = i.b64_json || null;
        if (!b64 && typeof i.dataUrl === 'string' && i.dataUrl.startsWith('data:')) {
          b64 = i.dataUrl.replace(/^data:[^;]+;base64,/, '');
        }
        if (!b64 && typeof i.url === 'string' && i.url.startsWith('data:')) {
          b64 = i.url.replace(/^data:[^;]+;base64,/, '');
        }
      }

      const item = {
        url,
        revised_prompt: result.prompt,
      };
      if (b64) item.b64_json = b64;
      if (i.modelName) item.modelName = i.modelName;
      if (i.localId) item.local_id = i.localId;
      if (i.upstreamUrl) item.upstream_url = i.upstreamUrl;
      if (i.materialized === true) item.materialized = true;
      if (i.materialized === false && i.materializeError) {
        item.materialize_error = i.materializeError;
      }
      if (wantB64 && item.b64_json && !i.localPath && item.url?.startsWith('data:')) {
        delete item.url;
      }
      if (!item.url) delete item.url;
      if (!item.b64_json) delete item.b64_json;
      return item;
    })`;

s = s.slice(0, mapStart) + newMap + s.slice(end);
fs.writeFileSync(p, s);
console.log('patched toOpenAIImagesResponse map');

const gi = path.join(root, '.gitignore');
let g = fs.readFileSync(gi, 'utf8');
if (!/(^|\n)data\/(\n|$)/.test(g)) {
  g = g.trimEnd() + '\ndata/\n';
  fs.writeFileSync(gi, g);
  console.log('patched .gitignore');
} else {
  console.log('.gitignore already has data/');
}
