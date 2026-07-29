/**
 * Optional multi-clip MP4 concat via system ffmpeg.
 * Soft-depends on `ffmpeg` in PATH — never hard-fails the gateway.
 *
 * Note: this is a duration *workaround* (N × Free~4s / Plus~6s clips),
 * not true single-clip duration control (upstream has none).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getMedia, putMediaBuffer } from './media-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Free tier ~4s per clip; used only for seconds→segments mapping. */
export const CLIP_SECONDS_FREE = 4;
/** Plus ~6s; mapping still uses Free baseline unless caller overrides. */
export const CLIP_SECONDS_PLUS = 6;
export const MAX_SEGMENTS = 4;
export const MIN_SEGMENTS = 1;

/**
 * Map segments | clip_count | seconds/duration → clamped segment count.
 * @param {object} opts
 * @returns {number} 1..MAX_SEGMENTS
 */
export function resolveSegmentCount(opts = {}) {
  let n =
    opts.segments ??
    opts.clip_count ??
    opts.clipCount ??
    opts.n_clips ??
    opts.nClips ??
    opts.clips ??
    null;

  if (n == null || n === '') {
    const secRaw =
      opts.seconds ??
      opts.duration ??
      opts.target_seconds ??
      opts.targetSeconds ??
      opts.target_duration ??
      null;
    const sec = Number(secRaw);
    if (Number.isFinite(sec) && sec > 0) {
      const per = Number(opts.clipSeconds || opts.clip_seconds || CLIP_SECONDS_FREE) || CLIP_SECONDS_FREE;
      n = Math.ceil(sec / Math.max(1, per));
    }
  }

  const num = Math.round(Number(n));
  if (!Number.isFinite(num) || num < 1) return MIN_SEGMENTS;
  return Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, num));
}

function runCmd(bin, args, { timeoutMs = 120_000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* */
      }
      if (!settled) {
        settled = true;
        resolve({ ok: false, code: -1, error: 'ffmpeg timeout', stdout, stderr });
      }
    }, timeoutMs);

    child.stdout?.on('data', (d) => {
      stdout += String(d);
      if (stdout.length > 20_000) stdout = stdout.slice(-10_000);
    });
    child.stderr?.on('data', (d) => {
      stderr += String(d);
      if (stderr.length > 40_000) stderr = stderr.slice(-20_000);
    });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, error: String(e?.message || e), stdout, stderr });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code,
        error: code === 0 ? null : `exit ${code}`,
        stdout,
        stderr,
      });
    });
  });
}

let _ffmpegCache = undefined;

/**
 * Detect ffmpeg binary once per process.
 * @returns {Promise<string|null>}
 */
export async function findFfmpeg() {
  if (_ffmpegCache !== undefined) return _ffmpegCache;
  const candidates =
    process.platform === 'win32'
      ? ['ffmpeg.exe', 'ffmpeg']
      : ['ffmpeg'];
  for (const bin of candidates) {
    const probe = await runCmd(bin, ['-version'], { timeoutMs: 8_000 });
    if (probe.ok || /ffmpeg\s+version/i.test(probe.stdout + probe.stderr)) {
      _ffmpegCache = bin;
      return bin;
    }
  }
  _ffmpegCache = null;
  return null;
}

/**
 * Resolve a video entry to a local absolute file path (temp copy if needed).
 * @param {object} vid
 * @param {string} tmpDir
 * @param {number} index
 */
function materialPathForVideo(vid, tmpDir, index) {
  const id =
    vid.localId ||
    (typeof vid.localPath === 'string' && vid.localPath.startsWith('/media/')
      ? vid.localPath.slice('/media/'.length).split(/[/?#]/)[0]
      : typeof vid.url === 'string' && vid.url.startsWith('/media/')
        ? vid.url.slice('/media/'.length).split(/[/?#]/)[0]
        : null);

  if (id) {
    const media = getMedia(id);
    if (media?.buffer?.length) {
      const ext = /webm/i.test(media.contentType || '') ? 'webm' : 'mp4';
      const dest = path.join(tmpDir, `seg-${String(index).padStart(2, '0')}.${ext}`);
      fs.writeFileSync(dest, media.buffer);
      return { ok: true, path: dest, bytes: media.buffer.length, contentType: media.contentType };
    }
  }

  if (vid.buffer && Buffer.isBuffer(vid.buffer) && vid.buffer.length) {
    const dest = path.join(tmpDir, `seg-${String(index).padStart(2, '0')}.mp4`);
    fs.writeFileSync(dest, vid.buffer);
    return { ok: true, path: dest, bytes: vid.buffer.length, contentType: 'video/mp4' };
  }

  return { ok: false, error: 'no local media buffer for segment' };
}

/**
 * Concatenate segment videos into one mp4 via ffmpeg concat demuxer.
 * Prefers stream copy; falls back to re-encode if copy fails.
 *
 * @param {object[]} videos - materialized video objects (localPath / localId)
 * @param {object} [opts]
 * @returns {Promise<object>}
 */
export async function stitchVideos(videos = [], opts = {}) {
  const list = (videos || []).filter((v) => v && (v.localId || v.localPath || v.url || v.buffer));
  if (list.length < 2) {
    return {
      ok: false,
      code: 'need_two_clips',
      error: 'stitch needs ≥2 materialized clips',
      ffmpeg: null,
    };
  }

  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) {
    return {
      ok: false,
      code: 'ffmpeg_missing',
      error:
        'ffmpeg not found in PATH. Install ffmpeg and restart server to auto-stitch multi-segment clips; otherwise data[] returns each segment.',
      ffmpeg: null,
      segments: list.length,
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bonanza-stitch-'));
  const cleanup = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* */
    }
  };

  try {
    const paths = [];
    for (let i = 0; i < list.length; i++) {
      const resolved = materialPathForVideo(list[i], tmpDir, i);
      if (!resolved.ok) {
        cleanup();
        return {
          ok: false,
          code: 'segment_file_missing',
          error: resolved.error || `segment ${i} not local`,
          ffmpeg,
          index: i,
        };
      }
      paths.push(resolved.path);
    }

    const listFile = path.join(tmpDir, 'concat.txt');
    // ffmpeg concat demuxer: path must be escaped for quotes/backslashes
    const listBody = paths
      .map((p) => {
        const norm = p.replace(/\\/g, '/');
        const escaped = norm.replace(/'/g, `'\\''`);
        return `file '${escaped}'`;
      })
      .join('\n');
    fs.writeFileSync(listFile, listBody, 'utf8');

    const outCopy = path.join(tmpDir, 'out-copy.mp4');
    const copyArgs = [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      outCopy,
    ];
    let run = await runCmd(ffmpeg, copyArgs, { timeoutMs: opts.timeoutMs || 180_000 });
    let outFile = outCopy;
    let mode = 'copy';

    if (!run.ok || !fs.existsSync(outCopy) || fs.statSync(outCopy).size < 32) {
      const outEnc = path.join(tmpDir, 'out-enc.mp4');
      const encArgs = [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listFile,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        outEnc,
      ];
      run = await runCmd(ffmpeg, encArgs, { timeoutMs: opts.timeoutMs || 300_000 });
      outFile = outEnc;
      mode = 'reencode';
    }

    if (!run.ok || !fs.existsSync(outFile)) {
      cleanup();
      return {
        ok: false,
        code: 'ffmpeg_failed',
        error: run.error || 'ffmpeg concat failed',
        ffmpeg,
        mode,
        stderr: (run.stderr || '').slice(-2000),
      };
    }

    const buf = fs.readFileSync(outFile);
    if (!buf.length) {
      cleanup();
      return { ok: false, code: 'empty_output', error: 'stitched file empty', ffmpeg, mode };
    }

    const stored = putMediaBuffer(buf, {
      contentType: 'video/mp4',
      sourceUrl: `stitch:${list.length}-segments`,
      extra: {
        stitch: true,
        segments: list.length,
        mode,
        segmentLocalIds: list.map((v) => v.localId || null),
      },
    });

    cleanup();

    if (!stored) {
      return { ok: false, code: 'store_failed', error: 'putMediaBuffer failed', ffmpeg, mode };
    }

    return {
      ok: true,
      ffmpeg,
      mode,
      segments: list.length,
      bytes: buf.length,
      video: {
        url: stored.path,
        localPath: stored.path,
        localId: stored.id,
        contentType: 'video/mp4',
        bytes: buf.length,
        materialized: true,
        stitched: true,
        segmentCount: list.length,
        modelName: 'bonanza-stitch',
      },
    };
  } catch (e) {
    cleanup();
    return {
      ok: false,
      code: 'stitch_exception',
      error: String(e?.message || e),
      ffmpeg,
    };
  }
}

/**
 * Approx total seconds label for UI/docs (not measured).
 */
export function estimateSeconds(segments, perClip = CLIP_SECONDS_FREE) {
  const n = resolveSegmentCount({ segments });
  return n * (Number(perClip) || CLIP_SECONDS_FREE);
}
