/**
 * Multi-cookie Account Pool (local Node server).
 * least-busy acquire + cooldown + JSON persistence under data/accounts.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { normalizeCookieInput, cookieMeta } from './envfile.js';
import { getConfig } from './config.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ACCOUNTS_PATH = path.join(ROOT, 'data', 'accounts.json');

const COOLDOWN_QUEUE_FULL_MS = Number(process.env.ACCOUNT_COOLDOWN_QUEUE_FULL_MS || 45_000);
const COOLDOWN_QUEUE_FULL_STREAK_MS = Number(process.env.ACCOUNT_COOLDOWN_QUEUE_STREAK_MS || 180_000);
const COOLDOWN_AUTH_MS = Number(process.env.ACCOUNT_COOLDOWN_AUTH_MS || 900_000);
const DEFAULT_MAX_RETRIES = Number(process.env.ACCOUNT_MAX_RETRIES || 3);

/** @type {{ version: number, updatedAt: string, strategy: string, maxAccountRetries: number, accounts: object[] } | null} */
let cache = null;
/** @type {Map<string, { inflight: number, leases: Map<string, object> }>} */
const runtime = new Map();
/** @type {Map<string, object>} leaseId -> lease */
const leases = new Map();

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return 'acc_' + randomBytes(6).toString('hex');
}

function newLeaseId() {
  return 'lease_' + randomBytes(8).toString('hex');
}

function ensureRuntime(id) {
  if (!runtime.has(id)) runtime.set(id, { inflight: 0, leases: new Map() });
  return runtime.get(id);
}

function emptyStats() {
  return {
    success: 0,
    fail: 0,
    queueFull: 0,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorCode: null,
    queueFullStreak: 0,
  };
}

function defaultStore() {
  return {
    version: 1,
    updatedAt: nowIso(),
    strategy: 'least_busy',
    maxAccountRetries: DEFAULT_MAX_RETRIES,
    accounts: [],
  };
}

function ensureDataDir() {
  const dir = path.dirname(ACCOUNTS_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

export function loadPool({ force = false } = {}) {
  if (cache && !force) return cache;
  ensureDataDir();
  if (!fs.existsSync(ACCOUNTS_PATH)) {
    cache = defaultStore();
    return cache;
  }
  try {
    const raw = fs.readFileSync(ACCOUNTS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.accounts)) {
      cache = defaultStore();
      return cache;
    }
    parsed.version = parsed.version || 1;
    parsed.strategy = parsed.strategy || 'least_busy';
    parsed.maxAccountRetries =
      Number(parsed.maxAccountRetries) > 0 ? Number(parsed.maxAccountRetries) : DEFAULT_MAX_RETRIES;
    for (const a of parsed.accounts) {
      if (!a.stats) a.stats = emptyStats();
      if (a.enabled == null) a.enabled = true;
      if (a.weight == null) a.weight = 1;
      ensureRuntime(a.id);
    }
    cache = parsed;
    return cache;
  } catch (e) {
    console.warn('[account-pool] load failed, using empty:', e?.message || e);
    cache = defaultStore();
    return cache;
  }
}

export function savePool(store = cache) {
  if (!store) store = defaultStore();
  store.updatedAt = nowIso();
  ensureDataDir();
  const tmp = ACCOUNTS_PATH + '.tmp';
  const body = JSON.stringify(store, null, 2) + '\n';
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, ACCOUNTS_PATH);
  cache = store;
  return store;
}

/** Seed env BONANZA_COOKIE as env-default account when pool empty */
export function seedFromEnvIfEmpty() {
  const store = loadPool();
  if (store.accounts.length > 0) return store;
  const cfg = getConfig();
  const cookie = normalizeCookieInput(cfg.bonanzaCookie || process.env.BONANZA_COOKIE || '');
  if (!cookie) return store;
  const id = newId();
  const ts = nowIso();
  store.accounts.push({
    id,
    label: 'env-default',
    cookie,
    enabled: true,
    weight: 1,
    createdAt: ts,
    updatedAt: ts,
    stats: emptyStats(),
    cooldownUntil: null,
  });
  ensureRuntime(id);
  savePool(store);
  return store;
}

function publicAccount(a, { includeCookie = false } = {}) {
  const rt = ensureRuntime(a.id);
  const meta = cookieMeta(a.cookie);
  const cool = a.cooldownUntil ? Date.parse(a.cooldownUntil) : 0;
  const cooling = cool > Date.now();
  const out = {
    id: a.id,
    label: a.label || a.id,
    enabled: Boolean(a.enabled),
    weight: a.weight ?? 1,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    inflight: rt.inflight,
    cooldownUntil: a.cooldownUntil || null,
    cooling,
    stats: { ...a.stats },
    meta: {
      configured: meta.configured,
      length: meta.length,
      names: meta.names,
      hasSessionToken: meta.hasSessionToken,
      preview: meta.preview,
    },
  };
  if (includeCookie) out.cookie = a.cookie;
  return out;
}

export function listAccounts({ includeCookie = false } = {}) {
  seedFromEnvIfEmpty();
  const store = loadPool();
  return store.accounts.map((a) => publicAccount(a, { includeCookie }));
}

export function getAccount(id, { includeCookie = false } = {}) {
  const store = loadPool();
  const a = store.accounts.find((x) => x.id === id);
  if (!a) return null;
  return publicAccount(a, { includeCookie });
}

export function findAccountRaw(id) {
  const store = loadPool();
  return store.accounts.find((x) => x.id === id) || null;
}

export function addAccount({ label, cookie, enabled = true, weight = 1 } = {}) {
  const value = normalizeCookieInput(cookie);
  if (!value) {
    return { ok: false, error: 'cookie is empty', code: 'empty_cookie' };
  }
  const store = loadPool();
  const id = newId();
  const ts = nowIso();
  const acc = {
    id,
    label: String(label || `account-${store.accounts.length + 1}`).trim() || id,
    cookie: value,
    enabled: Boolean(enabled),
    weight: Number(weight) > 0 ? Number(weight) : 1,
    createdAt: ts,
    updatedAt: ts,
    stats: emptyStats(),
    cooldownUntil: null,
  };
  store.accounts.push(acc);
  ensureRuntime(id);
  savePool(store);
  return { ok: true, account: publicAccount(acc) };
}

export function updateAccount(id, patch = {}) {
  const store = loadPool();
  const acc = store.accounts.find((x) => x.id === id);
  if (!acc) return { ok: false, error: 'account not found', code: 'not_found' };
  if (patch.label != null) acc.label = String(patch.label).trim() || acc.label;
  if (patch.enabled != null) acc.enabled = Boolean(patch.enabled);
  if (patch.weight != null && Number(patch.weight) > 0) acc.weight = Number(patch.weight);
  if (patch.cookie != null) {
    const value = normalizeCookieInput(patch.cookie);
    if (!value) return { ok: false, error: 'cookie is empty', code: 'empty_cookie' };
    acc.cookie = value;
  }
  if (patch.cooldownUntil !== undefined) acc.cooldownUntil = patch.cooldownUntil;
  acc.updatedAt = nowIso();
  savePool(store);
  return { ok: true, account: publicAccount(acc) };
}

export function removeAccount(id) {
  const store = loadPool();
  const idx = store.accounts.findIndex((x) => x.id === id);
  if (idx < 0) return { ok: false, error: 'account not found', code: 'not_found' };
  store.accounts.splice(idx, 1);
  runtime.delete(id);
  savePool(store);
  return { ok: true, removed: id };
}

/** Upsert primary / env-default from legacy cookie-config */
export function upsertPrimaryCookie(cookie, { label = 'env-default' } = {}) {
  const value = normalizeCookieInput(cookie);
  const store = loadPool();
  let acc = store.accounts.find((a) => a.label === label) || store.accounts[0];
  if (!value) {
    // clear primary cookie content but keep slot? prefer remove if only one env-default
    if (acc && acc.label === label) {
      return removeAccount(acc.id);
    }
    return { ok: true, cleared: true };
  }
  if (acc) {
    acc.cookie = value;
    acc.enabled = true;
    acc.updatedAt = nowIso();
    acc.cooldownUntil = null;
    savePool(store);
    return { ok: true, account: publicAccount(acc), updated: true };
  }
  return addAccount({ label, cookie: value });
}

function isCooling(acc) {
  if (!acc.cooldownUntil) return false;
  const t = Date.parse(acc.cooldownUntil);
  return Number.isFinite(t) && t > Date.now();
}

/**
 * least-busy select
 * @param {{ excludeIds?: string[], preferId?: string }} opts
 */
export function acquire(opts = {}) {
  seedFromEnvIfEmpty();
  const store = loadPool();
  const exclude = new Set((opts.excludeIds || []).map(String));
  const preferId = opts.preferId || opts.accountId || null;

  if (preferId) {
    const preferred = store.accounts.find((a) => a.id === preferId);
    if (
      preferred &&
      preferred.enabled &&
      !exclude.has(preferred.id) &&
      !isCooling(preferred) &&
      preferred.cookie
    ) {
      return takeLease(preferred);
    }
  }

  const candidates = store.accounts.filter(
    (a) => a.enabled && a.cookie && !exclude.has(a.id) && !isCooling(a)
  );
  if (!candidates.length) {
    // fallback: allow cooling accounts if nothing else (still exclude tried)
    const soft = store.accounts.filter((a) => a.enabled && a.cookie && !exclude.has(a.id));
    if (!soft.length) return null;
    soft.sort(compareLeastBusy);
    return takeLease(soft[0]);
  }

  candidates.sort(compareLeastBusy);
  return takeLease(candidates[0]);
}

function compareLeastBusy(a, b) {
  const ra = ensureRuntime(a.id);
  const rb = ensureRuntime(b.id);
  if (ra.inflight !== rb.inflight) return ra.inflight - rb.inflight;
  const wa = a.weight ?? 1;
  const wb = b.weight ?? 1;
  if (wa !== wb) return wb - wa;
  const la = a.stats?.lastUsedAt ? Date.parse(a.stats.lastUsedAt) : 0;
  const lb = b.stats?.lastUsedAt ? Date.parse(b.stats.lastUsedAt) : 0;
  if (la !== lb) return la - lb;
  return String(a.id).localeCompare(String(b.id));
}

function takeLease(acc) {
  const rt = ensureRuntime(acc.id);
  const leaseId = newLeaseId();
  rt.inflight += 1;
  const lease = {
    leaseId,
    accountId: acc.id,
    accountLabel: acc.label || acc.id,
    cookie: acc.cookie,
    acquiredAt: Date.now(),
  };
  rt.leases.set(leaseId, lease);
  leases.set(leaseId, lease);
  acc.stats = acc.stats || emptyStats();
  acc.stats.lastUsedAt = nowIso();
  // persist lastUsed lightly (debounce not needed for small N)
  try {
    const store = loadPool();
    savePool(store);
  } catch {
    /* */
  }
  return lease;
}

/**
 * @param {string} leaseId
 * @param {'success'|'fail'|'queue_full'|'error'|'auth'|string} outcome
 * @param {{ code?: string }} [extra]
 */
export function release(leaseId, outcome = 'success', extra = {}) {
  const lease = leases.get(leaseId);
  if (!lease) return false;
  leases.delete(leaseId);
  const rt = ensureRuntime(lease.accountId);
  rt.leases.delete(leaseId);
  rt.inflight = Math.max(0, rt.inflight - 1);

  const store = loadPool();
  const acc = store.accounts.find((a) => a.id === lease.accountId);
  if (!acc) return true;
  acc.stats = acc.stats || emptyStats();
  const code = extra.code || outcome;

  if (outcome === 'success') {
    acc.stats.success = (acc.stats.success || 0) + 1;
    acc.stats.lastSuccessAt = nowIso();
    acc.stats.queueFullStreak = 0;
    acc.cooldownUntil = null;
  } else if (outcome === 'queue_full') {
    acc.stats.queueFull = (acc.stats.queueFull || 0) + 1;
    acc.stats.fail = (acc.stats.fail || 0) + 1;
    acc.stats.lastErrorAt = nowIso();
    acc.stats.lastErrorCode = 'queue_full';
    acc.stats.queueFullStreak = (acc.stats.queueFullStreak || 0) + 1;
    const ms =
      acc.stats.queueFullStreak >= 3 ? COOLDOWN_QUEUE_FULL_STREAK_MS : COOLDOWN_QUEUE_FULL_MS;
    acc.cooldownUntil = new Date(Date.now() + ms).toISOString();
  } else if (outcome === 'auth') {
    acc.stats.fail = (acc.stats.fail || 0) + 1;
    acc.stats.lastErrorAt = nowIso();
    acc.stats.lastErrorCode = code || 'auth';
    acc.cooldownUntil = new Date(Date.now() + COOLDOWN_AUTH_MS).toISOString();
  } else {
    acc.stats.fail = (acc.stats.fail || 0) + 1;
    acc.stats.lastErrorAt = nowIso();
    acc.stats.lastErrorCode = code || outcome;
  }
  acc.updatedAt = nowIso();
  savePool(store);
  return true;
}

export function enabledCount() {
  seedFromEnvIfEmpty();
  return loadPool().accounts.filter((a) => a.enabled && a.cookie).length;
}

export function maxRetries() {
  const store = loadPool();
  const n = Number(store.maxAccountRetries) || DEFAULT_MAX_RETRIES;
  return Math.max(1, Math.min(n, Math.max(1, enabledCount())));
}

/** Effective cookie: prefer pool primary / least empty, else env */
export function getEffectiveCookie() {
  seedFromEnvIfEmpty();
  const store = loadPool();
  const enabled = store.accounts.filter((a) => a.enabled && a.cookie);
  if (enabled.length) {
    const primary = enabled.find((a) => a.label === 'env-default') || enabled[0];
    return primary.cookie;
  }
  return normalizeCookieInput(getConfig().bonanzaCookie || '');
}

export function hasAnyCookie() {
  return Boolean(getEffectiveCookie());
}

export function getPublicStatus() {
  seedFromEnvIfEmpty();
  const store = loadPool();
  const accounts = store.accounts.map((a) => publicAccount(a));
  const inflightTotal = accounts.reduce((s, a) => s + (a.inflight || 0), 0);
  return {
    localOnly: true,
    strategy: store.strategy || 'least_busy',
    maxAccountRetries: store.maxAccountRetries || DEFAULT_MAX_RETRIES,
    count: accounts.length,
    enabled: accounts.filter((a) => a.enabled).length,
    inflightTotal,
    path: 'data/accounts.json',
    accounts: accounts.map((a) => ({
      id: a.id,
      label: a.label,
      enabled: a.enabled,
      inflight: a.inflight,
      cooling: a.cooling,
      cooldownUntil: a.cooldownUntil,
      hasSessionToken: a.meta?.hasSessionToken,
      stats: {
        success: a.stats?.success || 0,
        fail: a.stats?.fail || 0,
        queueFull: a.stats?.queueFull || 0,
        lastErrorCode: a.stats?.lastErrorCode || null,
      },
    })),
  };
}

/**
 * Build config override for bonanza clients
 * @param {object} baseCfg
 * @param {{ cookie: string, accountId?: string, accountLabel?: string }} lease
 */
export function configWithLease(baseCfg, lease) {
  return {
    ...baseCfg,
    bonanzaCookie: lease.cookie || '',
    accountId: lease.accountId || null,
    accountLabel: lease.accountLabel || null,
  };
}

export function detectQueueFullFromResult(result) {
  const parts = [];
  if (result?.error) parts.push(String(result.error));
  if (result?.note) parts.push(String(result.note));
  if (Array.isArray(result?.errorMessages)) {
    for (const m of result.errorMessages) parts.push(String(m));
  }
  if (Array.isArray(result?.generate?.errorMessages)) {
    for (const m of result.generate.errorMessages) parts.push(String(m));
  }
  const t = parts.join(' | ');
  return /queue is full/i.test(t) || /wait until a current generation finishes/i.test(t);
}

/**
 * Run task with least-busy account + queue_full failover.
 * @param {(cfg: object, lease: object) => Promise<object>} taskFn
 * @param {{ baseConfig: object, preferId?: string, maxRetries?: number }} opts
 */
export async function runWithAccountFailover(taskFn, opts = {}) {
  const baseConfig = opts.baseConfig || getConfig();
  const tried = [];
  const attempts = [];
  const limit = Math.max(1, Number(opts.maxRetries) || maxRetries());
  let lastResult = null;

  // No accounts and no env cookie: still run once with base config (anonymous image ok)
  if (!hasAnyCookie() && !opts.requireCookie) {
    const fakeLease = {
      leaseId: null,
      accountId: null,
      accountLabel: null,
      cookie: baseConfig.bonanzaCookie || '',
    };
    const cfg = configWithLease(baseConfig, fakeLease);
    const result = await taskFn(cfg, fakeLease);
    return {
      ...result,
      accountId: null,
      accountLabel: null,
      accountsTried: [],
      accountFailover: null,
    };
  }

  if (!hasAnyCookie() && opts.requireCookie) {
    return {
      ok: false,
      status: 'error',
      error: 'No BONANZA_COOKIE / account pool entries. Add accounts via POST /api/accounts or cookie-config.',
      code: 'cookie_required',
      accountsTried: [],
    };
  }

  for (let i = 0; i < limit; i++) {
    const lease = acquire({
      excludeIds: tried,
      preferId: i === 0 ? opts.preferId : null,
    });
    if (!lease) break;
    tried.push(lease.accountId);
    const cfg = configWithLease(baseConfig, lease);
    try {
      const result = await taskFn(cfg, lease);
      lastResult = result;
      const qf = detectQueueFullFromResult(result) || result?.code === 'queue_full';
      if (qf) {
        release(lease.leaseId, 'queue_full', { code: 'queue_full' });
        attempts.push({
          accountId: lease.accountId,
          label: lease.accountLabel,
          outcome: 'queue_full',
        });
        continue;
      }
      if (result?.code === 'cookie_required' || /sign in/i.test(String(result?.error || ''))) {
        release(lease.leaseId, 'auth', { code: result.code || 'cookie_required' });
        attempts.push({
          accountId: lease.accountId,
          label: lease.accountLabel,
          outcome: 'auth',
        });
        continue;
      }
      release(lease.leaseId, result?.ok ? 'success' : 'fail', {
        code: result?.code || result?.reason || null,
      });
      attempts.push({
        accountId: lease.accountId,
        label: lease.accountLabel,
        outcome: result?.ok ? 'success' : 'fail',
      });
      return {
        ...result,
        accountId: lease.accountId,
        accountLabel: lease.accountLabel,
        accountsTried: tried.slice(),
        accountFailover:
          tried.length > 1
            ? { tried: tried.slice(), retries: tried.length - 1, attempts }
            : null,
      };
    } catch (e) {
      release(lease.leaseId, 'error', { code: 'exception' });
      attempts.push({
        accountId: lease.accountId,
        label: lease.accountLabel,
        outcome: 'error',
        error: String(e?.message || e),
      });
      lastResult = {
        ok: false,
        status: 'error',
        error: String(e?.message || e),
        code: 'internal_error',
      };
    }
  }

  const allBusy = attempts.length > 0 && attempts.every((a) => a.outcome === 'queue_full');
  return {
    ...(lastResult || {
      ok: false,
      status: 'error',
      error: 'No available accounts in pool',
    }),
    ok: false,
    code: allBusy ? 'all_accounts_busy' : lastResult?.code || 'all_accounts_failed',
    accountId: tried[tried.length - 1] || null,
    accountsTried: tried,
    accountFailover: { tried, retries: Math.max(0, tried.length - 1), attempts },
    error:
      lastResult?.error ||
      (allBusy
        ? 'All account queues are full. Wait and retry, or add more cookies.'
        : 'All accounts failed'),
    errorMessages: lastResult?.errorMessages,
  };
}

/** One-shot acquire for parallel worker (caller must release) */
export async function runOnAcquiredAccount(taskFn, opts = {}) {
  const baseConfig = opts.baseConfig || getConfig();
  if (!hasAnyCookie()) {
    const fake = { leaseId: null, accountId: null, accountLabel: null, cookie: '' };
    return taskFn(configWithLease(baseConfig, fake), fake);
  }
  const lease = acquire({
    excludeIds: opts.excludeIds || [],
    preferId: opts.preferId,
  });
  if (!lease) {
    return {
      ok: false,
      status: 'error',
      error: 'No available account for parallel worker',
      code: 'all_accounts_busy',
    };
  }
  try {
    const cfg = configWithLease(baseConfig, lease);
    const result = await taskFn(cfg, lease);
    const qf = detectQueueFullFromResult(result);
    release(lease.leaseId, qf ? 'queue_full' : result?.ok ? 'success' : 'fail', {
      code: qf ? 'queue_full' : result?.code,
    });
    return {
      ...result,
      accountId: lease.accountId,
      accountLabel: lease.accountLabel,
    };
  } catch (e) {
    release(lease.leaseId, 'error');
    throw e;
  }
}
