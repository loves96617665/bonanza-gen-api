import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const parseVideoBodySrc = `export function parseVideoBody(body = {}) {
  const image =
    body.image ||
    body.imageDataUrl ||
    body.image_data_url ||
    body.image_url ||
    body.imageUrl ||
    body.source_image ||
    null;
  const hasImage = Boolean(image);

  const clipExplicit =
    body.clipPrompt ||
    body.clip_prompt ||
    body.motion_prompt ||
    body.motionPrompt ||
    body.video_prompt ||
    body.videoPrompt ||
    '';

  let imagePrompt =
    body.image_prompt || body.imagePrompt || body.generate_prompt || body.generatePrompt || '';
  let clipPrompt = String(clipExplicit || '').trim();

  if (hasImage) {
    // With source image: prompt means motion/clip prompt
    clipPrompt = clipPrompt || String(body.prompt || body.text || '').trim() || DEFAULT_CLIP_PROMPT;
  } else {
    // No image: prompt means T2I source prompt; clip defaults unless clip_* set
    imagePrompt = String(imagePrompt || body.prompt || body.text || '').trim();
    clipPrompt = clipPrompt || DEFAULT_CLIP_PROMPT;
  }

  const modelInfo = resolveModel(body.model || body.model_id || 'bonanza-video');
  const aspectRatio = normalizeAspect(
    body.aspectRatio || body.aspect_ratio || body.size || body.ratio || '1:1'
  );

  let qualityPreset = String(body.qualityPreset || body.quality || 'draft').toLowerCase();
  if (!QUALITY_PRESETS.includes(qualityPreset)) qualityPreset = 'draft';

  const imageSize =
    body.imageSize ||
    body.image_size ||
    (body.width && body.height ? { width: Number(body.width), height: Number(body.height) } : null);

  const source = body.source && typeof body.source === 'object' ? { ...body.source } : {};
  if (body.jobId || body.job_id) source.jobId = body.jobId || body.job_id;
  if (body.batchIndex != null || body.batch_index != null) {
    source.batchIndex = Number(body.batchIndex ?? body.batch_index);
  }

  const timeoutMs = body.timeout_ms || body.timeoutMs || body.video_timeout_ms || undefined;
  const generateTimeoutMs = body.generate_timeout_ms || body.generateTimeoutMs || undefined;
  const negativePrompt = body.negativePrompt || body.negative_prompt || undefined;
  const mode = body.mode || (hasImage ? 'animate' : 'generate_then_animate');

  return {
    /** Motion / clip prompt sent to type:animate */
    prompt: clipPrompt || DEFAULT_CLIP_PROMPT,
    /** T2I prompt when generating source image first */
    imagePrompt,
    model: modelInfo.id,
    qualityPreset,
    aspectRatio,
    image,
    imageSize,
    source,
    timeoutMs,
    generateTimeoutMs,
    negativePrompt,
    mode,
    hasImage,
    raw: body,
  };
}

`;

const handlerBlock = `  const parsed = parseVideoBody(body || {});
  const hasImage = Boolean(parsed.image || parsed.hasImage);
  const imagePrompt = String(parsed.imagePrompt || '').trim();
  const clipPrompt = String(parsed.prompt || DEFAULT_CLIP_PROMPT).trim() || DEFAULT_CLIP_PROMPT;

  if (!hasImage && !imagePrompt) {
    return {
      status: 400,
      body: {
        error: {
          message:
            'Provide image (data URL, /media/id, or https) for I2V, or prompt to generate a source image then animate. Clip/motion prompt defaults to "things are heating up" (override with clip_prompt).',
          type: 'invalid_request_error',
          code: 'missing_image_or_prompt',
          params: {
            image: 'data:image/…;base64,… | /media/:id | https://…',
            prompt:
              'without image → T2I source prompt; with image → clip motion prompt',
            clip_prompt: 'motion prompt (default: things are heating up)',
            image_prompt: 'explicit T2I prompt when also sending clip_prompt',
            aspectRatio: ASPECT_RATIOS,
            model: 'bonanza-video | bonanza-clip',
            qualityPreset: 'draft | normal (source image only)',
            timeout_ms: 'default VIDEO_TIMEOUT_MS (~25min local)',
          },
        },
      },
    };
  }

  const videoTimeoutMs = parsed.timeoutMs
    ? Math.min(
        Number(parsed.timeoutMs),
        cfg.onVercel ? cfg.videoTimeoutMs : Math.max(cfg.videoTimeoutMs, Number(parsed.timeoutMs))
      )
    : cfg.videoTimeoutMs;

  const genTimeoutMs = parsed.generateTimeoutMs
    ? Number(parsed.generateTimeoutMs)
    : cfg.timeoutMs;

  const result = await generateThenAnimate({
    config: cfg,
    // T2I source prompt (ignored when image provided)
    prompt: hasImage ? undefined : imagePrompt,
    clipPrompt,
    image: parsed.image || undefined,
    imageDataUrl: parsed.image || undefined,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    imageSize: parsed.imageSize,
    source: parsed.source,
    negativePrompt: parsed.negativePrompt,
    timeoutMs: videoTimeoutMs,
    generateTimeoutMs: genTimeoutMs,
    videoTimeoutMs,
  });

`;

{
  const p = path.join(root, 'lib', 'bonanza.js');
  let t = fs.readFileSync(p, 'utf8');
  const start = t.indexOf('export function parseVideoBody(body = {}) {');
  const end = t.indexOf(
    'export { QUALITY_PRESETS, ASPECT_RATIOS, resolveModel, normalizeAspect, DEFAULT_CLIP_PROMPT };'
  );
  if (start < 0 || end < 0) {
    console.error('bonanza markers missing', { start, end });
    process.exit(1);
  }
  t = t.slice(0, start) + parseVideoBodySrc + t.slice(end);
  fs.writeFileSync(p, t);
  console.log('patched', p);
}

{
  const p = path.join(root, 'lib', 'handler.js');
  let t = fs.readFileSync(p, 'utf8');
  const startMark = '  const parsed = parseVideoBody(body || {});';
  const endMark = '  const openai = toOpenAIVideosResponse(result, { model: parsed.model });';
  const start = t.indexOf(startMark);
  const end = t.indexOf(endMark);
  if (start < 0 || end < 0) {
    console.error('handler markers missing', { start, end });
    process.exit(1);
  }
  t = t.slice(0, start) + handlerBlock + t.slice(end);
  fs.writeFileSync(p, t);
  console.log('patched', p);
}

console.log('ok');
