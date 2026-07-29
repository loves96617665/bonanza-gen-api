/**
 * Local .env helpers for BONANZA_COOKIE / API_KEY (permanent store).
 * Only used by the Node server (not Vercel serverless).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ENV_PATH = path.join(ROOT, '.env');

const COOKIE_KEY = 'BONANZA_COOKIE';

/** Strip BONANZA_COOKIE= prefix / quotes if user pasted full line */
export function normalizeCookieInput(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  // full env line
  const m = s.match(/^BONANZA_COOKIE\s*=\s*(.*)$/i);
  if (m) s = m[1].trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  // collapse newlines from multi-line paste
  s = s.replace(/\r?\n/g, ' ').replace(/\s*;\s*/g, '; ').replace(/\s+/g, ' ').trim();
  return s;
}

export function cookieMeta(cookie) {
  const c = String(cookie || '').trim();
  if (!c) {
    return { configured: false, length: 0, names: [], preview: null };
  }
  const names = c
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.split('=')[0].trim())
    .filter(Boolean);
  const preview = c
    .split(';')
    .map((part) => {
      const i = part.indexOf('=');
      if (i < 0) return part.trim();
      const name = part.slice(0, i).trim();
      const val = part.slice(i + 1).trim();
      const short = val.length <= 10 ? val : val.slice(0, 8) + '…';
      return `${name}=${short}`;
    })
    .join('; ');
  return {
    configured: true,
    length: c.length,
    names,
    preview,
    hasSessionToken: names.some((n) => /session_token/i.test(n)),
  };
}

/**
 * Apply cookie to process.env so getConfig() picks it up immediately.
 */
export function applyCookieEnv(cookie) {
  const v = normalizeCookieInput(cookie);
  if (v) process.env[COOKIE_KEY] = v;
  else delete process.env[COOKIE_KEY];
  return v;
}

/**
 * Upsert or remove BONANZA_COOKIE in .env file (create file if missing).
 */
export function persistCookieToEnvFile(cookie) {
  const value = normalizeCookieInput(cookie);
  let text = '';
  if (fs.existsSync(ENV_PATH)) {
    text = fs.readFileSync(ENV_PATH, 'utf8');
  }

  const lines = text.length ? text.split(/\r?\n/) : [];
  const out = [];
  let replaced = false;
  const comment =
    '# Permanent upstream session (set via console UI or docs/BONANZA_COOKIE.md)';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    // drop old standalone comment lines we own (optional cleanup of placeholder)
    if (
      trimmed.startsWith('# Permanent upstream session') ||
      trimmed.startsWith('# Permanent upstream session —')
    ) {
      continue;
    }
    if (/^#?\s*BONANZA_COOKIE\s*=/.test(trimmed)) {
      if (!replaced) {
        out.push(comment);
        if (value) out.push(`${COOKIE_KEY}=${value}`);
        // if clearing, omit the key entirely
        replaced = true;
      }
      continue;
    }
    out.push(line);
  }

  if (!replaced) {
    if (out.length && out[out.length - 1] !== '') out.push('');
    out.push(comment);
    if (value) out.push(`${COOKIE_KEY}=${value}`);
  }

  // trim trailing empty lines to single newline
  while (out.length && out[out.length - 1] === '') out.pop();
  const body = out.join('\n') + '\n';
  fs.writeFileSync(ENV_PATH, body, 'utf8');
  return { path: ENV_PATH, value, meta: cookieMeta(value) };
}

const API_KEY_NAME = 'API_KEY';
const API_KEYS_NAME = 'API_KEYS';

/** Normalize single or multi API key input */
export function normalizeApiKeyInput(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/^(?:API_KEY|API_KEYS)\s*=\s*(.*)$/i);
  if (m) s = m[1].trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  // allow comma/space/newline separated multi-keys → store as API_KEY (first) + API_KEYS full
  s = s.replace(/\r?\n/g, ',').replace(/[\s,]+/g, ',').replace(/^,|,$/g, '');
  return s;
}

export function apiKeyMetaFromEnv() {
  const raw = String(process.env.API_KEYS || process.env.API_KEY || '').trim();
  const keys = raw
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!keys.length) {
    return {
      configured: false,
      keyCount: 0,
      keySuffix: null,
      preview: null,
    };
  }
  const last = keys[0];
  return {
    configured: true,
    keyCount: keys.length,
    keySuffix: last.length <= 4 ? last : last.slice(-4),
    preview: last.length <= 4 ? '****' : '***…' + last.slice(-4),
  };
}

/** Apply to process.env immediately (single primary API_KEY; multi → API_KEYS) */
export function applyApiKeyEnv(raw) {
  const v = normalizeApiKeyInput(raw);
  if (!v) {
    delete process.env[API_KEY_NAME];
    delete process.env[API_KEYS_NAME];
    return '';
  }
  const parts = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 1) {
    process.env[API_KEY_NAME] = parts[0] || v;
    delete process.env[API_KEYS_NAME];
    return process.env[API_KEY_NAME];
  }
  process.env[API_KEYS_NAME] = parts.join(',');
  process.env[API_KEY_NAME] = parts[0];
  return process.env[API_KEYS_NAME];
}

/**
 * Upsert API_KEY / API_KEYS in .env
 */
export function persistApiKeyToEnvFile(raw) {
  const value = normalizeApiKeyInput(raw);
  const parts = value
    ? value.split(',').map((x) => x.trim()).filter(Boolean)
    : [];
  let text = '';
  if (fs.existsSync(ENV_PATH)) {
    text = fs.readFileSync(ENV_PATH, 'utf8');
  }
  const lines = text.length ? text.split(/\r?\n/) : [];
  const out = [];
  let replaced = false;
  const comment = '# Gateway API key (set via console UI — Authorization Bearer)';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (
      trimmed.startsWith('# Gateway API key') ||
      trimmed.startsWith('# Comma or space separated API keys')
    ) {
      // keep example comments only if not our runtime comment block — drop ours on rewrite
      if (trimmed.startsWith('# Gateway API key')) continue;
    }
    if (/^#?\s*API_KEYS?\s*=/.test(trimmed)) {
      if (!replaced) {
        out.push(comment);
        if (parts.length === 1) {
          out.push(`${API_KEY_NAME}=${parts[0]}`);
        } else if (parts.length > 1) {
          out.push(`${API_KEY_NAME}=${parts[0]}`);
          out.push(`${API_KEYS_NAME}=${parts.join(',')}`);
        }
        replaced = true;
      }
      continue;
    }
    out.push(line);
  }

  if (!replaced) {
    // insert near top after first non-empty or at start
    const block = [comment];
    if (parts.length === 1) block.push(`${API_KEY_NAME}=${parts[0]}`);
    else if (parts.length > 1) {
      block.push(`${API_KEY_NAME}=${parts[0]}`);
      block.push(`${API_KEYS_NAME}=${parts.join(',')}`);
    }
    // prepend after shebang-less file start
    if (out.length && out[0] !== '') block.push('');
    out.unshift(...block);
  }

  while (out.length && out[out.length - 1] === '') out.pop();
  fs.writeFileSync(ENV_PATH, out.join('\n') + '\n', 'utf8');
  return { path: ENV_PATH, value: parts.join(','), meta: apiKeyMetaFromEnv() };
}
