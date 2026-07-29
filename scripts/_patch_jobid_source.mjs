/**
 * Robust patch for bonanza.js jobId/source handling.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'lib', 'bonanza.js');
let s = fs.readFileSync(file, 'utf8');
// Normalize to LF for matching; write back LF (Node is fine)
const hadCRLF = s.includes('\r\n');
s = s.replace(/\r\n/g, '\n');
const log = [];

function replaceOnce(label, oldStr, newStr) {
  const i = s.indexOf(oldStr);
  if (i < 0) {
    if (s.includes(newStr.slice(0, Math.min(40, newStr.length))) || s.includes(label + '-done-marker')) {
      log.push(label + ':already');
      return false;
    }
    // try flexible whitespace
    const flexOld = oldStr.replace(/[ \t]+/g, '\\s+').replace(/\n/g, '\\s*\\n\\s*');
    const re = new RegExp(flexOld);
    if (!re.test(s)) {
      throw new Error(label + ': not found\n---\n' + oldStr.slice(0, 200));
    }
    s = s.replace(re, newStr);
    log.push(label + ':flex-ok');
    return true;
  }
  s = s.slice(0, i) + newStr + s.slice(i + oldStr.length);
  log.push(label + ':ok');
  return true;
}

// 1) materialize with jobId in generateOnce
replaceOnce(
  'mat-jobid',
  'materializeImages(rawImages, cfg, { includeB64: true })',
  `materializeImages(rawImages, cfg, {
          includeB64: true,
          jobId: lastJob?.id || null,
        })`
);

// 2) resolveImageDataUrl local media returns jobId
replaceOnce(
  'resolve-jobid',
  `    return {
      ok: true,
      imageDataUrl: bufferToDataUrl(media.buffer, ct),
      source: 'local-media',
      localId: mediaMatch[1],
      bytes: media.buffer.length,
    };
  }

  // bare base64 (no data: prefix)`,
  `    return {
      ok: true,
      imageDataUrl: bufferToDataUrl(media.buffer, ct),
      source: 'local-media',
      localId: mediaMatch[1],
      bytes: media.buffer.length,
      jobId: media.jobId || null,
      batchIndex: media.batchIndex ?? null,
      width: media.width ?? null,
      height: media.height ?? null,
    };
  }

  // bare base64 (no data: prefix)`
);

// 3) animateOnce onOpen source builder
{
  const start = s.indexOf("const onOpen = () => {\n        events.push({ kind: 'open', t: Date.now() - started });\n        const src = {\n          jobId: source.jobId || undefined,");
  if (start < 0) {
    if (s.includes('synthetic_source_jobId')) log.push('animate-src:already');
    else throw new Error('animate onOpen start not found');
  } else {
    const endMarker = "imageDataUrlLen: imageDataUrl.length,\n        });\n      };";
    const end = s.indexOf(endMarker, start);
    if (end < 0) throw new Error('animate onOpen end not found');
    const endPos = end + endMarker.length;
    const neu = `const onOpen = () => {
        events.push({ kind: 'open', t: Date.now() - started });
        // Upstream requires source.jobId. Prefer caller/media meta; else synthesize UUID.
        const resolvedJobId =
          source.jobId ||
          source.job_id ||
          opts.jobId ||
          opts.job_id ||
          null;
        const src = {
          jobId: resolvedJobId || uuid(),
          batchIndex:
            source.batchIndex != null
              ? Number(source.batchIndex)
              : source.batch_index != null
                ? Number(source.batch_index)
                : 0,
          isUploaded: source.isUploaded === true,
        };
        if (savedImageId) src.savedImageId = savedImageId;
        if (!resolvedJobId) {
          events.push({
            kind: 'info',
            t: Date.now() - started,
            name: 'synthetic_source_jobId',
            jobId: src.jobId,
          });
        }

        const width =
          Number(imageSize?.width) ||
          Number(opts.width) ||
          Number(source.width) ||
          640;
        const height =
          Number(imageSize?.height) ||
          Number(opts.height) ||
          Number(source.height) ||
          640;

        const payload = {
          type: 'animate',
          requestId,
          source: src,
          prompt: clipPrompt,
          imageDataUrl,
          aspectRatio,
          imageSize: { width, height },
        };
        if (negativePrompt) payload.negativePrompt = negativePrompt;

        ws.send(JSON.stringify(payload));
        events.push({
          kind: 'sent',
          t: Date.now() - started,
          type: 'animate',
          imageDataUrlLen: imageDataUrl.length,
          sourceJobId: src.jobId,
          syntheticSourceJobId: !resolvedJobId,
        });
      };`;
    s = s.slice(0, start) + neu + s.slice(endPos);
    log.push('animate-src:ok');
  }
}

// 4) generateThenAnimate path A
{
  const needle = `    const anim = await animateOnce({
      config: cfg,
      prompt: clipPrompt,
      negativePrompt: opts.negativePrompt,
      imageDataUrl: resolved.imageDataUrl,
      aspectRatio,
      imageSize: opts.imageSize,
      source: opts.source || {},
      timeoutMs: videoTimeout,
    });
    return {
      ...anim,
      phase: 'animate_only',
      imageSource: resolved.source,
      clipPrompt,
    };`;
  const neu = `    const mergedSource = {
      ...(opts.source || {}),
    };
    if (!mergedSource.jobId && resolved.jobId) mergedSource.jobId = resolved.jobId;
    if (mergedSource.batchIndex == null && resolved.batchIndex != null) {
      mergedSource.batchIndex = resolved.batchIndex;
    }
    const mergedImageSize =
      opts.imageSize ||
      (resolved.width && resolved.height
        ? { width: Number(resolved.width), height: Number(resolved.height) }
        : null);

    if (resolved.localId && mergedSource.jobId) {
      try {
        updateMediaMeta(resolved.localId, {
          jobId: mergedSource.jobId,
          batchIndex: mergedSource.batchIndex,
          width: mergedImageSize?.width,
          height: mergedImageSize?.height,
        });
      } catch {
        /* */
      }
    }

    const anim = await animateOnce({
      config: cfg,
      prompt: clipPrompt,
      negativePrompt: opts.negativePrompt,
      imageDataUrl: resolved.imageDataUrl,
      aspectRatio,
      imageSize: mergedImageSize,
      source: mergedSource,
      timeoutMs: videoTimeout,
    });
    return {
      ...anim,
      phase: 'animate_only',
      imageSource: resolved.source,
      sourceJobId: mergedSource.jobId || anim.sourceJobId || null,
      clipPrompt,
    };`;
  if (s.includes('mergedSource')) {
    log.push('gta-pathA:already');
  } else {
    replaceOnce('gta-pathA', needle, neu);
  }
}

// 5) expose job_id on OpenAI image items
{
  const old = `      if (i.localId) item.local_id = i.localId;
      if (i.upstreamUrl) item.upstream_url = i.upstreamUrl;
      if (i.materialized === true) item.materialized = true;`;
  const neu = `      if (i.localId) item.local_id = i.localId;
      if (i.jobId) item.job_id = i.jobId;
      if (i.batchIndex != null) item.batch_index = i.batchIndex;
      if (i.upstreamUrl) item.upstream_url = i.upstreamUrl;
      if (i.materialized === true) item.materialized = true;`;
  if (s.includes('item.job_id = i.jobId')) log.push('openai-jobid:already');
  else replaceOnce('openai-jobid', old, neu);
}

const out = hadCRLF ? s.replace(/\n/g, '\r\n') : s;
fs.writeFileSync(file, out);
console.log('OK', log.join(' | '));
