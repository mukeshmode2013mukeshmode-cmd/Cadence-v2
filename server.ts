import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  ApiKeyPool,
  loadApiKeysFromEnv,
  loadFishAudioApiKeysFromEnv,
} from './serverKeyPool.ts';
import {
  buildAutoStyleDirective,
  buildSentenceDeliveryPlans,
} from './src/utils/autoAdapt.ts';
import {
  ALLOWED_VOICE_IDS,
  resolveVoiceConfig,
  VOICE_CATALOG,
} from './src/data/voices.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_VOICES = ALLOWED_VOICE_IDS;
const FISH_AUDIO_TTS_URL = 'https://api.fish.audio/v1/tts';

const keyPool = new ApiKeyPool(loadApiKeysFromEnv(process.env));
const fishKeyPool = new ApiKeyPool(loadFishAudioApiKeysFromEnv(process.env));
const clientCache = new Map<string, { ai: GoogleGenAI; audioAi: GoogleGenAI }>();

function getClientsForKey(apiKey: string): { ai: GoogleGenAI; audioAi: GoogleGenAI } {
  let cached = clientCache.get(apiKey);
  if (!cached) {
    cached = {
      ai: new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }),
      audioAi: new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }),
    };
    clientCache.set(apiKey, cached);
  }
  return cached;
}

type ScriptPart =
  | { type: 'text'; text: string }
  | { type: 'pause'; seconds: number };

function splitScriptWithPauses(script: string): ScriptPart[] {
  const parts: ScriptPart[] = [];
  const regex = /\[pause\s+(\d+(?:\.\d+)?)s?\]/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(script)) !== null) {
    const textChunk = script.slice(lastIndex, match.index).trim();
    if (textChunk) {
      parts.push({ type: 'text', text: textChunk });
    }
    const seconds = Math.max(0.1, Math.min(3.0, Number.parseFloat(match[1])));
    if (Number.isFinite(seconds)) {
      parts.push({ type: 'pause', seconds });
    }
    lastIndex = match.index + match[0].length;
  }

  const tail = script.slice(lastIndex).trim();
  if (tail) {
    parts.push({ type: 'text', text: tail });
  }
  return parts;
}

function sanitizeBase64(raw: string): string {
  if (typeof raw !== 'string') return '';
  let cleaned = raw.trim();
  const dataUrlMatch = cleaned.match(/^data:[^;,]+(?:;[^;,]+)*;base64,(.*)$/is);
  if (dataUrlMatch) {
    cleaned = dataUrlMatch[1];
  } else {
    const commaIdx = cleaned.indexOf(',');
    if (commaIdx >= 0 && cleaned.slice(0, commaIdx).includes('base64')) {
      cleaned = cleaned.slice(commaIdx + 1);
    }
  }
  cleaned = cleaned.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || /[^A-Za-z0-9+/=]/.test(cleaned)) {
    return '';
  }
  cleaned = cleaned.replace(/=+$/, '');
  const remainder = cleaned.length % 4;
  if (remainder === 1) {
    return '';
  }
  if (remainder > 0) {
    cleaned += '='.repeat(4 - remainder);
  }
  return cleaned;
}

function parseWavDataChunk(
  wavBuf: Buffer,
  mimeType = ''
): { pcm: Buffer; sampleRate: number; channels: number } {
  const rateMatch = typeof mimeType === 'string' ? mimeType.match(/rate\s*=\s*(\d+)/i) : null;
  const defaultSampleRate = rateMatch ? Math.max(8000, Number.parseInt(rateMatch[1], 10)) : 24000;

  const isRiffWav =
    wavBuf.length >= 44 &&
    wavBuf.toString('ascii', 0, 4) === 'RIFF' &&
    wavBuf.toString('ascii', 8, 12) === 'WAVE';

  if (!isRiffWav) {
    // Headerless raw linear PCM16 (e.g. audio/l16) — align strictly to 2-byte samples
    const aligned = wavBuf.length - (wavBuf.length % 2);
    return { pcm: wavBuf.subarray(0, aligned), sampleRate: defaultSampleRate, channels: 1 };
  }

  let offset = 12;
  let sampleRate = defaultSampleRate;
  let channels = 1;
  let bitsPerSample = 16;
  let audioFormat = 1;

  while (offset + 8 <= wavBuf.length) {
    const chunkId = wavBuf.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= wavBuf.length) {
      audioFormat = wavBuf.readUInt16LE(offset + 8);
      channels = Math.max(1, wavBuf.readUInt16LE(offset + 10) || 1);
      sampleRate = Math.max(8000, wavBuf.readUInt32LE(offset + 12) || defaultSampleRate);
      bitsPerSample = wavBuf.readUInt16LE(offset + 22) || 16;
    } else if (chunkId === 'data') {
      if (audioFormat !== 1 && audioFormat !== 0) {
        throw new Error(`Unsupported audio encoding format (${audioFormat}) returned by speech engine.`);
      }
      if (bitsPerSample !== 16) {
        throw new Error(`Unsupported bit depth (${bitsPerSample}-bit) returned by speech engine.`);
      }
      const start = offset + 8;
      const remaining = Math.max(0, wavBuf.length - start);
      const rawLength = chunkSize === 0 || chunkSize === 0xffffffff ? remaining : Math.min(chunkSize, remaining);
      const blockAlign = Math.max(2, channels * 2);
      const alignedLength = rawLength - (rawLength % blockAlign);
      return { pcm: wavBuf.subarray(start, start + alignedLength), sampleRate, channels };
    }
    if (chunkSize === 0xffffffff) break;
    const nextOffset = offset + 8 + chunkSize + (chunkSize % 2);
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  const fallbackBlockAlign = Math.max(2, channels * 2);
  const fallbackLen = Math.max(0, wavBuf.length - 44);
  const alignedFallback = fallbackLen - (fallbackLen % fallbackBlockAlign);
  return { pcm: wavBuf.subarray(44, 44 + alignedFallback), sampleRate, channels };
}

function wrapPcm16AsWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const safeChannels = Math.max(1, channels);
  const safeSampleRate = Math.max(8000, Math.round(sampleRate));
  const blockAlign = safeChannels * 2;
  const alignedLen = pcm.length - (pcm.length % blockAlign);
  const alignedPcm = pcm.subarray(0, alignedLen);
  const byteRate = safeSampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + alignedLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(safeChannels, 22);
  header.writeUInt32LE(safeSampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(alignedLen, 40);
  return Buffer.concat([header, alignedPcm]);
}

function summarizeProviderError(error: unknown): { status: number | null; detail: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const statusRaw =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;
  const status = Number.isFinite(statusRaw) && statusRaw >= 100 && statusRaw < 600 ? statusRaw : null;
  const sanitized = raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  return { status, detail: sanitized || (status ? `HTTP ${status}` : 'Unknown error') };
}

function formatGeminiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const statusMatch =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;
  const fishErrorInfo =
    typeof error === 'object' && error !== null && 'fishError' in error
      ? ((error as { fishError?: { status: number | null; detail: string } }).fishError ?? null)
      : null;
  const fishSummary = fishErrorInfo
    ? `Fish Audio${fishErrorInfo.status ? ` (HTTP ${fishErrorInfo.status})` : ''}: ${fishErrorInfo.detail}`
    : null;

  if (statusMatch === 401 || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || statusMatch === 403) {
    return {
      status: statusMatch === 401 ? 401 : 403,
      message: fishSummary
        ? `${fishSummary}. Backup Gemini key access was also denied.`
        : 'API access was denied. Please check your Gemini or Fish Audio API key in Settings > Secrets.',
    };
  }
  if (statusMatch === 402 || /insufficient credit|payment required/i.test(raw)) {
    return {
      status: 402,
      message:
        fishSummary ||
        'Fish Audio reported insufficient credits. Top up your Fish Audio balance or add another FISH_AUDIO_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusMatch === 429) {
    if (fishSummary) {
      const geminiDetail =
        keyPool.size > 0
          ? `Backup Gemini (${keyPool.size} keys): ${summarizeProviderError(error).detail}`
          : 'No backup Gemini API keys configured.';
      return {
        status: 429,
        message: `${fishSummary} | ${geminiDetail}`,
      };
    }
    if (fishKeyPool.size > 0) {
      return {
        status: 429,
        message:
          keyPool.size > 0
            ? `Fish Audio and all ${keyPool.size} backup Gemini API keys hit their rate limit or quota.`
            : 'All configured Fish Audio API keys hit their rate limit or quota.',
      };
    }
    return {
      status: 429,
      message:
        keyPool.size > 1
          ? `All ${keyPool.size} configured Gemini API keys hit their rate limit or quota. Add FISH_AUDIO_API_KEY in Settings > Secrets to use Fish Audio first.`
          : 'Rate limit or quota reached. Add FISH_AUDIO_API_KEY in Settings > Secrets to use Fish Audio first.',
    };
  }
  if (keyPool.size === 0 && fishKeyPool.size === 0) {
    return {
      status: 503,
      message: 'No GEMINI_API_KEY or FISH_AUDIO_API_KEY is configured on the server. Add one in Settings > Secrets.',
    };
  }
  if (
    /did not match the expected pattern|invalidcharactererror|invalid base64|invalid string|unexpected token/i.test(
      raw
    )
  ) {
    return {
      status: 502,
      message: 'Received malformed audio or response data from the AI service. Please try again.',
    };
  }
  const status = Number.isFinite(statusMatch) && statusMatch >= 400 && statusMatch < 600 ? statusMatch : 500;
  return {
    status,
    message: raw.length > 260 ? `${raw.slice(0, 260)}…` : raw,
  };
}

async function callTtsModel(params: {
  text: string;
  voice: string;
  model: string;
  styleDirective: string;
  language: string;
}): Promise<{ pcm: Buffer; sampleRate: number; channels: number }> {
  return keyPool.run(async (apiKey) => {
    const { audioAi } = getClientsForKey(apiKey);
    const interaction = await audioAi.interactions.create(
      {
        model: params.model,
        input: [
          {
            type: 'text',
            text: params.text,
            annotations: params.styleDirective
              ? [
                  {
                    type: 'speech_metadata',
                    style: params.styleDirective,
                  },
                ]
              : undefined,
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: params.language,
              voice: params.voice,
            },
          ],
        },
        store: false,
      },
      { maxRetries: 0, timeout: 35_000 }
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Speech generation returned no audio output.');
    }
    const cleanBase64 = sanitizeBase64(audio.data);
    if (!cleanBase64) {
      throw new Error('Speech generation returned invalid audio encoding.');
    }
    const rawBuffer = Buffer.from(cleanBase64, 'base64');
    const parsed = parseWavDataChunk(rawBuffer, audio.mime_type || '');
    if (parsed.pcm.length === 0) {
      throw new Error('Speech generation returned empty audio samples.');
    }
    return parsed;
  }, params.model);
}

function resolveFishAudioReferenceId(voice: string): string | undefined {
  const safeVoiceEnv = voice.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
  const voiceKey = `FISH_AUDIO_VOICE_${safeVoiceEnv}`;
  const candidate = (process.env[voiceKey] || process.env.FISH_AUDIO_REFERENCE_ID || '').trim();
  if (!candidate || !/^[A-Za-z0-9_-]{4,128}$/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

function resolveFishAudioModel(): string {
  const configured = (process.env.FISH_AUDIO_MODEL || 's3-pro').trim();
  if (/^[A-Za-z0-9._-]{2,40}$/.test(configured)) {
    return configured;
  }
  return 's3-pro';
}

function downmixAndResamplePcm16(
  pcm: Buffer,
  srcRate: number,
  srcChannels: number,
  dstRate: number
): Buffer {
  const safeSrcCh = Math.max(1, Math.round(srcChannels || 1));
  const frameCount = Math.floor(pcm.length / (safeSrcCh * 2));
  if (frameCount === 0) return Buffer.alloc(0);

  // Fast path when already mono at target sample rate
  if (safeSrcCh === 1 && srcRate === dstRate) {
    return pcm.subarray(0, frameCount * 2);
  }

  // Downmix to mono Float32 first
  const mono = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < safeSrcCh; ch++) {
      sum += pcm.readInt16LE((i * safeSrcCh + ch) * 2);
    }
    mono[i] = sum / (safeSrcCh * 32768);
  }

  if (srcRate === dstRate || srcRate <= 0 || dstRate <= 0) {
    const out = Buffer.alloc(frameCount * 2);
    for (let i = 0; i < frameCount; i++) {
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32767))), i * 2);
    }
    return out;
  }

  const ratio = srcRate / dstRate;
  const outCount = Math.max(1, Math.round(frameCount / ratio));
  const out = Buffer.alloc(outCount * 2);
  for (let i = 0; i < outCount; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = mono[Math.min(idx, frameCount - 1)];
    const s1 = mono[Math.min(idx + 1, frameCount - 1)];
    const val = s0 + (s1 - s0) * frac;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(val * 32767))), i * 2);
  }
  return out;
}

async function callFishAudioTtsWithModel(
  params: { text: string; voice: string; speed?: number },
  modelHeader: string,
  includeReferenceId = true
): Promise<{ pcm: Buffer; sampleRate: number; channels: number; provider: 'fish-audio' }> {
  const referenceId = includeReferenceId ? resolveFishAudioReferenceId(params.voice) : undefined;
  const clampedSpeed =
    typeof params.speed === 'number' && Number.isFinite(params.speed)
      ? Number(Math.max(0.65, Math.min(1.6, params.speed)).toFixed(2))
      : undefined;

  return fishKeyPool.run(async (apiKey) => {
    const payload: Record<string, unknown> = {
      text: params.text,
      format: 'wav',
      normalize: true,
    };
    if (referenceId) {
      payload.reference_id = referenceId;
    }
    if (
      modelHeader !== 's2.1-pro-free' &&
      clampedSpeed !== undefined &&
      Math.abs(clampedSpeed - 1) >= 0.03
    ) {
      payload.prosody = { speed: clampedSpeed, volume: 0 };
    }

    const response = await fetch(FISH_AUDIO_TTS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model: modelHeader,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(35_000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const cleanMsg =
        errText.trim().slice(0, 260) || `Fish Audio TTS request failed with HTTP ${response.status}.`;
      const err = new Error(cleanMsg);
      (err as { status?: number }).status = response.status;
      throw err;
    }

    const contentType = response.headers.get('content-type') || 'audio/wav';
    const audioBuffer = Buffer.from(await response.arrayBuffer());
    const parsed = parseWavDataChunk(audioBuffer, contentType);
    if (parsed.pcm.length === 0) {
      throw new Error('Fish Audio returned empty audio samples.');
    }
    return { ...parsed, provider: 'fish-audio' as const };
  }, `fish:${modelHeader}`);
}

// Track when the paid Fish Audio model lacks credits so subsequent requests skip straight to s2.1-pro-free for 10 min
let fishPaidCreditCooldownUntil = 0;

async function callFishAudioTts(params: {
  text: string;
  voice: string;
  speed?: number;
}): Promise<{ pcm: Buffer; sampleRate: number; channels: number; provider: 'fish-audio' }> {
  const configuredModel = resolveFishAudioModel();
  const candidates: string[] = [];

  if (Date.now() >= fishPaidCreditCooldownUntil) {
    candidates.push(configuredModel);
  }
  if (configuredModel !== 's2.1-pro-free') {
    candidates.push('s2.1-pro-free');
  }

  let lastErr: unknown;
  for (const modelHeader of candidates) {
    try {
      return await callFishAudioTtsWithModel(params, modelHeader, true);
    } catch (err) {
      lastErr = err;
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : NaN;
      const raw = err instanceof Error ? err.message : String(err);

      // If the paid model lacks credits or hits its credit pool cooldown, switch cleanly to s2.1-pro-free
      const isCreditOrPaidLimit =
        status === 402 ||
        /insufficient\s+(api\s+)?credit|payment required|s2\.1-pro-free/i.test(raw) ||
        (modelHeader !== 's2.1-pro-free' && status === 429);
      if (isCreditOrPaidLimit && modelHeader !== 's2.1-pro-free') {
        fishPaidCreditCooldownUntil = Date.now() + 10 * 60_000;
        continue;
      }

      // If a custom reference_id isn't accepted by this model, retry once using the model's default voice
      if ((status === 400 || status === 404 || status === 422) && /reference|voice|model id/i.test(raw)) {
        try {
          return await callFishAudioTtsWithModel(params, modelHeader, false);
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }

      // If model header itself is unsupported, continue to next candidate
      if ((status === 400 || status === 404 || status === 422) && /model|unsupported|invalid/i.test(raw)) {
        continue;
      }

      throw lastErr;
    }
  }

  throw lastErr;
}

function isFailoverEligibleError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error);
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;
  return (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 429 ||
    status >= 500 ||
    /RESOURCE_EXHAUSTED|rate limit|quota|insufficient credit|payment required|unauthorized/i.test(raw)
  );
}

async function callGeminiWithModelFallback(params: {
  text: string;
  voice: string;
  model: string;
  styleDirective: string;
  language: string;
}): Promise<{ pcm: Buffer; sampleRate: number; channels: number; provider: 'gemini' }> {
  try {
    const geminiResult = await callTtsModel(params);
    return { ...geminiResult, provider: 'gemini' };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? Number((error as { status?: unknown }).status)
        : NaN;
    const isQuota = status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(raw);
    if (!isQuota) throw error;

    const alternateModel =
      params.model === 'gemini-3.8-flash-tts'
        ? 'gemini-3.8-flash-lite-tts'
        : 'gemini-3.8-flash-tts';
    const altResult = await callTtsModel({ ...params, model: alternateModel });
    return { ...altResult, provider: 'gemini' };
  }
}

async function synthesizeSegment(params: {
  text: string;
  voice: string;
  model: string;
  styleDirective: string;
  language: string;
  fishSpeed?: number;
}): Promise<{ pcm: Buffer; sampleRate: number; channels: number; provider: 'gemini' | 'fish-audio' }> {
  const voiceCfg = resolveVoiceConfig(params.voice);
  const geminiParams = {
    ...params,
    voice: voiceCfg.engineVoice,
    styleDirective: voiceCfg.styleHint
      ? [voiceCfg.styleHint, params.styleDirective].filter(Boolean).join(' ')
      : params.styleDirective,
  };

  // Primary order: Fish Audio first whenever configured, with automatic Gemini backup
  if (fishKeyPool.size > 0) {
    try {
      return await callFishAudioTts({
        text: params.text,
        voice: voiceCfg.id,
        speed: params.fishSpeed,
      });
    } catch (fishErr) {
      if (keyPool.size > 0 && isFailoverEligibleError(fishErr)) {
        try {
          return await callGeminiWithModelFallback(geminiParams);
        } catch (geminiErr) {
          if (geminiErr && typeof geminiErr === 'object') {
            (geminiErr as { fishError?: { status: number | null; detail: string } }).fishError =
              summarizeProviderError(fishErr);
          }
          throw geminiErr;
        }
      }
      throw fishErr;
    }
  }

  return callGeminiWithModelFallback(geminiParams);
}

function normalizeAudioMimeType(rawMime: unknown, fileName = ''): string {
  const base = typeof rawMime === 'string' ? rawMime.split(';')[0].trim().toLowerCase() : '';
  if (base === 'audio/mp3' || base === 'audio/mpeg3') return 'audio/mpeg';
  if (base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-flac') return 'audio/flac';
  if (base === 'audio/ogg' || base === 'audio/webm' || base === 'audio/wav' || base === 'audio/mpeg' || base === 'audio/mp4' || base === 'audio/flac' || base === 'audio/aac') {
    return base;
  }

  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'webm') return 'audio/webm';
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'aac') return 'audio/aac';
  return 'audio/wav';
}

function parseJsonSafely<T>(raw: string | undefined): T {
  const cleaned = (raw || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as T;
}

function normalizePercentScore(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const scaled = value >= 0 && value <= 1 ? value * 100 : value;
  return Math.max(0, Math.min(100, Math.round(scaled)));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use((err: { type?: string; status?: number }, _req: Request, res: Response, next: express.NextFunction) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      res.status(413).json({
        error: 'Audio clip is too large to upload. Try a shorter clip (under 60 seconds) or compressed MP3/M4A.',
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const voice = typeof body.voice === 'string' && ALLOWED_VOICES.has(body.voice) ? body.voice : 'Charon';
      const engine = body.engine === 'fast' ? 'fast' : 'expressive';
      const model = engine === 'fast' ? 'gemini-3.8-flash-lite-tts' : 'gemini-3.8-flash-tts';
      const targetWpm =
        typeof body.targetWpm === 'number' && Number.isFinite(body.targetWpm)
          ? Math.max(120, Math.min(240, body.targetWpm))
          : 185;
      const pauseScale =
        typeof body.pauseScale === 'number' && Number.isFinite(body.pauseScale)
          ? Math.max(0.18, Math.min(0.85, body.pauseScale))
          : 0.36;
      const energy =
        typeof body.energy === 'number' && Number.isFinite(body.energy)
          ? Math.max(0, Math.min(100, body.energy))
          : 55;
      const pitchExpressiveness =
        typeof body.pitchExpressiveness === 'number' && Number.isFinite(body.pitchExpressiveness)
          ? Math.max(0, Math.min(100, body.pitchExpressiveness))
          : 55;
      const sentencePlans = buildSentenceDeliveryPlans(text, {
        basePauseSec: pauseScale,
        energy,
        pitchExpressiveness,
      });
      const autoDirective = buildAutoStyleDirective(
        sentencePlans,
        targetWpm,
        energy,
        pitchExpressiveness
      );
      const customDirective =
        typeof body.styleDirective === 'string' ? body.styleDirective.trim().slice(0, 1200) : '';
      const styleDirective = customDirective || autoDirective;
      const fishSpeed = targetWpm / 175;
      const language = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : 'en-US';

      if (!text) {
        res.status(400).json({ error: 'Please enter a narration script before generating audio.' });
        return;
      }
      if (text.length > 6000) {
        res.status(400).json({ error: 'Script is too long (maximum 6,000 characters per take).' });
        return;
      }

      const parts = splitScriptWithPauses(text);
      const textParts = parts.filter((p): p is { type: 'text'; text: string } => p.type === 'text');
      const pauseCount = parts.filter((p) => p.type === 'pause').length;

      if (textParts.length === 0) {
        res.status(400).json({ error: 'Script must include spoken text in addition to pause cues.' });
        return;
      }

      // Fast unary path when no explicit pause cues need exact silence insertion
      if (pauseCount === 0 && textParts.length === 1) {
        const seg = await synthesizeSegment({
          text: textParts[0].text,
          voice,
          model,
          styleDirective,
          language,
          fishSpeed,
        });
        const cleanWav = wrapPcm16AsWav(seg.pcm, seg.sampleRate, seg.channels);
        res.json({
          audioBase64: cleanWav.toString('base64'),
          mimeType: 'audio/wav',
          sampleRate: seg.sampleRate,
          byteLength: cleanWav.length,
          voice,
          engine,
          provider: seg.provider,
          segmentCount: 1,
          pauseCount: 0,
          adaptedSentences: sentencePlans.length,
        });
        return;
      }

      // Multi-segment stitch path for sample-accurate [pause Xs] timing
      const pcmBuffers: Buffer[] = [];
      let sampleRate = 24000;
      let sampleRateLocked = false;
      let lastProvider: 'gemini' | 'fish-audio' = 'gemini';

      for (const part of parts) {
        if (part.type === 'pause') {
          const silenceSamples = Math.round(part.seconds * sampleRate);
          pcmBuffers.push(Buffer.alloc(silenceSamples * 2));
        } else {
          const parsed = await synthesizeSegment({
            text: part.text,
            voice,
            model,
            styleDirective,
            language,
            fishSpeed,
          });
          if (!sampleRateLocked) {
            sampleRate = parsed.sampleRate || 24000;
            sampleRateLocked = true;
          }
          lastProvider = parsed.provider;
          pcmBuffers.push(
            downmixAndResamplePcm16(parsed.pcm, parsed.sampleRate || sampleRate, parsed.channels || 1, sampleRate)
          );
        }
      }

      const stitchedWav = wrapPcm16AsWav(Buffer.concat(pcmBuffers), sampleRate, 1);
      res.json({
        audioBase64: stitchedWav.toString('base64'),
        mimeType: 'audio/wav',
        sampleRate,
        byteLength: stitchedWav.length,
        voice,
        engine,
        provider: lastProvider,
        segmentCount: textParts.length,
        pauseCount,
        adaptedSentences: sentencePlans.length,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/tts/dialogue', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      const engine = body.engine === 'fast' ? 'fast' : 'expressive';
      const model = engine === 'fast' ? 'gemini-3.8-flash-lite-tts' : 'gemini-3.8-flash-tts';
      const targetWpm =
        typeof body.targetWpm === 'number' && Number.isFinite(body.targetWpm)
          ? Math.max(120, Math.min(240, body.targetWpm))
          : 185;
      const pauseScale =
        typeof body.pauseScale === 'number' && Number.isFinite(body.pauseScale)
          ? Math.max(0.18, Math.min(0.85, body.pauseScale))
          : 0.36;
      const energy =
        typeof body.energy === 'number' && Number.isFinite(body.energy)
          ? Math.max(0, Math.min(100, body.energy))
          : 55;
      const pitchExpressiveness =
        typeof body.pitchExpressiveness === 'number' && Number.isFinite(body.pitchExpressiveness)
          ? Math.max(0, Math.min(100, body.pitchExpressiveness))
          : 55;
      const turnGapSec =
        typeof body.turnGapSec === 'number' && Number.isFinite(body.turnGapSec)
          ? Math.max(0.15, Math.min(1.5, body.turnGapSec))
          : Math.max(0.28, Math.min(0.75, pauseScale + 0.08));
      const language =
        typeof body.language === 'string' && body.language.trim() ? body.language.trim() : 'en-US';

      const cleanLines = rawLines
        .slice(0, 16)
        .map((item: unknown) => {
          const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
          const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 1200) : '';
          const voice =
            typeof obj.voice === 'string' && ALLOWED_VOICES.has(obj.voice) ? obj.voice : 'Charon';
          const speakerName =
            typeof obj.speakerName === 'string' && obj.speakerName.trim()
              ? obj.speakerName.trim().slice(0, 32)
              : voice;
          return { text, voice, speakerName };
        })
        .filter((l: { text: string; voice: string; speakerName: string }) => l.text.length > 0);

      if (cleanLines.length === 0) {
        res.status(400).json({ error: 'Add at least one spoken line before generating dialogue.' });
        return;
      }

      const pcmBuffers: Buffer[] = [];
      let sampleRate = 24000;
      let sampleRateLocked = false;
      const providersUsed = new Set<'gemini' | 'fish-audio'>();
      const fishSpeed = targetWpm / 175;

      for (let i = 0; i < cleanLines.length; i++) {
        const line = cleanLines[i];
        const plans = buildSentenceDeliveryPlans(line.text, {
          basePauseSec: pauseScale,
          energy,
          pitchExpressiveness,
        });
        const directive = buildAutoStyleDirective(
          plans,
          targetWpm,
          energy,
          pitchExpressiveness
        );
        const parsed = await synthesizeSegment({
          text: line.text,
          voice: line.voice,
          model,
          styleDirective: directive,
          language,
          fishSpeed,
        });

        if (!sampleRateLocked) {
          sampleRate = parsed.sampleRate || 24000;
          sampleRateLocked = true;
        }
        providersUsed.add(parsed.provider);
        pcmBuffers.push(
          downmixAndResamplePcm16(
            parsed.pcm,
            parsed.sampleRate || sampleRate,
            parsed.channels || 1,
            sampleRate
          )
        );

        if (i < cleanLines.length - 1) {
          const gapSamples = Math.round(turnGapSec * sampleRate);
          pcmBuffers.push(Buffer.alloc(gapSamples * 2));
        }
      }

      const stitchedWav = wrapPcm16AsWav(Buffer.concat(pcmBuffers), sampleRate, 1);
      res.json({
        audioBase64: stitchedWav.toString('base64'),
        mimeType: 'audio/wav',
        sampleRate,
        byteLength: stitchedWav.length,
        turnCount: cleanLines.length,
        provider: providersUsed.has('fish-audio') ? 'fish-audio' : 'gemini',
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/transcribe', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const audioBase64 = typeof body.audioBase64 === 'string' ? sanitizeBase64(body.audioBase64) : '';
      const mimeType = normalizeAudioMimeType(body.mimeType, typeof body.fileName === 'string' ? body.fileName : '');

      if (!audioBase64) {
        res.status(400).json({ error: 'Please upload or record a valid audio clip to transcribe.' });
        return;
      }

      const transcribeRes = await keyPool.run(async (apiKey) => {
        const { audioAi } = getClientsForKey(apiKey);
        return audioAi.interactions.create(
          {
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audioBase64,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: 'Transcribe this audio accurately with natural punctuation and paragraph breaks.',
              },
            ],
            store: false,
          },
          { maxRetries: 0, timeout: 25_000 }
        );
      }, 'gemini-3.5-transcribe');

      res.json({
        transcript: (transcribeRes.output_text || '').trim(),
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/voice/analyze', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const audioBase64 = typeof body.audioBase64 === 'string' ? sanitizeBase64(body.audioBase64) : '';
      const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : 'Reference clip';
      const mimeType = normalizeAudioMimeType(body.mimeType, fileName);
      const clientAcoustics =
        body.acoustics && typeof body.acoustics === 'object' ? (body.acoustics as Record<string, unknown>) : null;

      if (!audioBase64) {
        res.status(400).json({ error: 'Valid audio data is required for voice analysis.' });
        return;
      }

      // Step 1: Fast dedicated transcription (~1.5s) instead of passing raw audio into a heavy LLM.
      const transcribeRes = await keyPool.run(async (apiKey) => {
        const { audioAi } = getClientsForKey(apiKey);
        return audioAi.interactions.create(
          {
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audioBase64,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: 'Transcribe this audio accurately with natural punctuation.',
              },
            ],
            store: false,
          },
          { maxRetries: 0, timeout: 25_000 }
        );
      }, 'gemini-3.5-transcribe');

      const transcript = (transcribeRes.output_text || '').trim();
      const wordCount = transcript ? transcript.split(/\s+/).filter(Boolean).length : 0;
      const durationSec = Number(clientAcoustics?.durationSec) || 0;
      const wpmTotal =
        durationSec > 0 && wordCount > 0 ? Math.round(wordCount / (durationSec / 60)) : 165;
      const activeRatio = Number(clientAcoustics?.activeSpeechRatio) || 0.8;
      const wpmActive =
        activeRatio > 0 && durationSec > 0 && wordCount > 0
          ? Math.round(wordCount / ((durationSec * activeRatio) / 60))
          : wpmTotal;
      const avgPauseSec = Number(clientAcoustics?.avgPauseSec) || 0.35;
      const f0Median = Number(clientAcoustics?.f0Median) || 0;
      const f0MinP10 = Number(clientAcoustics?.f0MinP10) || 0;
      const f0MaxP90 = Number(clientAcoustics?.f0MaxP90) || 0;
      const rangeSemitones = Number(clientAcoustics?.rangeSemitones) || 0;
      const activeRmsDbfs = Number(clientAcoustics?.activeRmsDbfs) || -16;

      // Step 2: Fast text+acoustics voice-director profiling (~1-2s with gemini-3.5-flash-lite).
      const styleRes = await keyPool.run(async (apiKey) => {
        const { ai } = getClientsForKey(apiKey);
        return ai.interactions.create(
          {
            model: 'gemini-3.5-flash-lite',
            generation_config: { thinking_level: 'minimal' },
            input: [
              'Analyze this narrator voice profile as a veteran broadcast voice director using the exact transcript and measured acoustic metrics.',
              `Transcript: ${JSON.stringify(transcript || '(short or unclear speech)')}`,
              `Measured acoustics: durationSec=${durationSec.toFixed(1)}, wpmTotal=${wpmTotal}, wpmActive=${wpmActive}, avgPauseSec=${avgPauseSec.toFixed(2)}, f0Median=${f0Median}Hz, f0Range=${f0MinP10}-${f0MaxP90}Hz (${rangeSemitones.toFixed(1)} semitones), activeRms=${activeRmsDbfs.toFixed(1)}dBFS.`,
              'Choose the closest matching base voice using pitch and delivery: Charon (warm steady baritone, ~100-145Hz), Fenrir (punchy low-mid, ~85-130Hz), Puck (bright lively tenor, ~140-185Hz), Kore (clear balanced alto, ~180-245Hz), Zephyr (smooth warm mezzo, ~165-225Hz).',
              'Return energy, warmth, and pitchExpressiveness as integers from 0 to 100 (NOT 0-1 decimals).',
              'Write a crisp 3-4 sentence style directive ready for speech_metadata.style.',
            ].join('\n'),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  suggestedName: { type: 'string' },
                  personaSummary: { type: 'string' },
                  toneTags: { type: 'array', items: { type: 'string' } },
                  pacingNote: { type: 'string' },
                  recommendedVoice: {
                    type: 'string',
                    enum: VOICE_CATALOG.map((v) => v.id),
                  },
                  defaultStyleDirective: { type: 'string' },
                  energy: { type: 'integer' },
                  warmth: { type: 'integer' },
                  pitchExpressiveness: { type: 'integer' },
                },
                required: [
                  'suggestedName',
                  'personaSummary',
                  'toneTags',
                  'pacingNote',
                  'recommendedVoice',
                  'defaultStyleDirective',
                ],
              },
            },
            store: false,
          },
          { maxRetries: 0, timeout: 25_000 }
        );
      }, 'gemini-3.5-flash-lite');

      const parsed = parseJsonSafely<{
        suggestedName?: string;
        personaSummary?: string;
        toneTags?: string[];
        pacingNote?: string;
        recommendedVoice?: string;
        defaultStyleDirective?: string;
        energy?: number;
        warmth?: number;
        pitchExpressiveness?: number;
      }>(styleRes.output_text);

      const fallbackVoice =
        f0Median >= 185 ? 'Kore' : f0Median >= 158 ? 'Zephyr' : f0Median >= 138 ? 'Puck' : f0Median > 0 && f0Median < 105 ? 'Fenrir' : 'Charon';
      const recommendedVoice =
        parsed.recommendedVoice && ALLOWED_VOICES.has(parsed.recommendedVoice)
          ? parsed.recommendedVoice
          : fallbackVoice;

      res.json({
        suggestedName: parsed.suggestedName || fileName.replace(/\.[^.]+$/, '') || 'Custom Voice',
        transcript,
        personaSummary: parsed.personaSummary || 'Clear studio narration profile extracted from uploaded audio.',
        toneTags: Array.isArray(parsed.toneTags) && parsed.toneTags.length > 0 ? parsed.toneTags.slice(0, 4) : ['Custom', 'Clear diction'],
        pacingNote: parsed.pacingNote || `${wpmTotal} WPM overall with ~${avgPauseSec.toFixed(2)}s pauses.`,
        recommendedVoice,
        defaultStyleDirective:
          parsed.defaultStyleDirective ||
          'Speak with clear broadcast diction, balanced pacing, and natural rhythmic pauses.',
        energy: normalizePercentScore(parsed.energy, 52),
        warmth: normalizePercentScore(parsed.warmth, 55),
        pitchExpressiveness: normalizePercentScore(parsed.pitchExpressiveness, 52),
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/script/adapt', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
      const targetWpm = typeof body.targetWpm === 'number' ? Math.max(110, Math.min(250, body.targetWpm)) : 208;
      const avgPauseSec =
        typeof body.avgPauseSec === 'number' ? Math.max(0.18, Math.min(0.85, body.avgPauseSec)) : 0.39;
      const personaSummary =
        typeof body.personaSummary === 'string' && body.personaSummary.trim()
          ? body.personaSummary.trim()
          : 'Crisp, conversational engineering explainer with forward momentum.';
      const referenceTranscript =
        typeof body.referenceTranscript === 'string' ? body.referenceTranscript.trim().slice(0, 1500) : '';
      const goalDurationSec =
        typeof body.goalDurationSec === 'number' && body.goalDurationSec >= 10
          ? Math.round(body.goalDurationSec)
          : null;

      if (!rawText) {
        res.status(400).json({ error: 'Paste a draft script or topic notes to adapt.' });
        return;
      }

      const targetWordsHint = goalDurationSec
        ? `Aim for roughly ${Math.round((goalDurationSec / 60) * targetWpm)} words so the read lands near ${goalDurationSec} seconds at ${targetWpm} WPM.`
        : `Keep the script concise and natural for a ${targetWpm} WPM explainer read.`;

      const interaction = await keyPool.run(async (apiKey) => {
        const { ai } = getClientsForKey(apiKey);
        return ai.interactions.create(
          {
            model: 'gemini-3.5-flash-lite',
            generation_config: { thinking_level: 'minimal' },
            system_instruction: [
              'You are an expert narration script editor who rewrites rough prose to match a specific speaker cadence and storytelling rhythm.',
              'Preserve every factual detail from the source while reshaping sentence lengths, transitions, and breath beats.',
              'Include 1 to 2 explicit [pause 0.4s] (or similar 0.3s-0.5s) markers only at key structural pivots — never overuse them.',
              'Avoid filler phrases, emojis, markdown headers, or bullet lists in adaptedScript.',
            ].join(' '),
            input: [
              `Target voice style: ${personaSummary}`,
              `Reference cadence example (match its exact sentence rhythm, clarity, and build-up flow — do NOT copy its topic):\n"${referenceTranscript}"`,
              `Target pace: ${targetWpm} WPM with ~${avgPauseSec.toFixed(2)}s natural pauses. ${targetWordsHint}`,
              `Source text to rewrite:\n"""\n${rawText}\n"""`,
            ].join('\n\n'),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  adaptedScript: { type: 'string' },
                  rationale: { type: 'string' },
                  changesSummary: { type: 'array', items: { type: 'string' } },
                },
                required: ['adaptedScript', 'rationale', 'changesSummary'],
              },
            },
            store: false,
          },
          { maxRetries: 0, timeout: 25_000 }
        );
      }, 'gemini-3.5-flash-lite');

      const parsed = parseJsonSafely<{
        adaptedScript?: string;
        rationale?: string;
        changesSummary?: string[];
      }>(interaction.output_text);

      res.json({
        adaptedScript: (parsed.adaptedScript || '').trim(),
        rationale: (parsed.rationale || '').trim(),
        changesSummary: Array.isArray(parsed.changesSummary) ? parsed.changesSummary.slice(0, 4) : [],
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/music/compose', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1500) : '';
      const includeVocals = body.includeVocals !== false;
      const customLyrics = typeof body.customLyrics === 'string' ? body.customLyrics.trim().slice(0, 1200) : '';
      const moods = Array.isArray(body.moods)
        ? body.moods.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0).slice(0, 4)
        : [];
      const genre = typeof body.genre === 'string' ? body.genre.trim().slice(0, 48) : 'Auto';
      const leadInstrument =
        typeof body.leadInstrument === 'string' && ['piano', 'pluck', 'bell', 'synth', 'strings'].includes(body.leadInstrument)
          ? body.leadInstrument
          : 'auto';
      const ambience =
        typeof body.ambience === 'string' && ['none', 'rain', 'vinyl', 'wind'].includes(body.ambience)
          ? body.ambience
          : 'auto';
      const durationSec = [15, 30, 60].includes(Number(body.durationSec)) ? Number(body.durationSec) : 30;
      const energy = typeof body.energy === 'number' ? Math.max(0, Math.min(100, Math.round(body.energy))) : 52;
      const bpmOverride =
        typeof body.bpmOverride === 'number' && Number.isFinite(body.bpmOverride)
          ? Math.max(55, Math.min(170, Math.round(body.bpmOverride)))
          : null;

      if (!prompt) {
        res.status(400).json({ error: 'Describe the music, mood, or scene you want to create.' });
        return;
      }

      const lyricWordTarget = durationSec <= 15 ? '18-24' : durationSec <= 30 ? '36-48' : '68-88';

      const interaction = await keyPool.run(async (apiKey) => {
        const { ai } = getClientsForKey(apiKey);
        return ai.interactions.create(
          {
            model: 'gemini-3.5-flash-lite',
            generation_config: { thinking_level: 'minimal' },
            system_instruction: [
              'You are a world-class film composer and songwriter.',
              'Compose a genuinely musical, emotionally faithful multi-section score returned ONLY as valid JSON matching the requested schema.',
              'Use accurate pitch notation with octave numbers (e.g., "C3", "Eb3", "G3", "Bb3", "F#4", "A2").',
              'Ensure padNotes are in octave 3–4 (3 to 4 rich chord tones), bassNote is strictly in octave 2 or 3 (e.g., "C2", "G2", "A2" — never octave 1), and melodyNotes are in octave 4–5 with natural phrasing.',
              'Every melody note velocity MUST be a decimal between 0.25 and 0.90 (never 0–100 integers). Keep reverbMix between 0.15 and 0.50.',
              'Provide 3 cohesive sections (Intro, Verse/Build, Peak/Outro), each with 2 to 4 bars (4/4 time). Step grids use integers 0–15.',
              includeVocals
                ? `Also write memorable, poetic, rhyming song lyrics directly about the user's description (${lyricWordTarget} words total so they fit naturally inside ${durationSec} seconds with brief musical breathing room between lines). Write vocalStyle describing the melodic singing emotion, rhythm, and phrasing. Do NOT include stage headings like "[Chorus]" or "(verse)" in lyrics — only singable lines with short poetic pauses.`
                : 'Leave lyrics and vocalStyle as empty strings because this track is instrumental.',
            ].join(' '),
            input: [
              `Music description: """${prompt}"""`,
              `Mood / emotions: ${moods.length > 0 ? moods.join(', ') : 'infer from description'}`,
              `Genre / style: ${genre}`,
              `Energy level: ${energy}/100`,
              `Target duration: ${durationSec} seconds`,
              `Vocals requested: ${includeVocals ? 'YES (sing about the description)' : 'NO (instrumental only)'}`,
              customLyrics ? `User supplied lyrics to sing:\n"""${customLyrics}"""` : '',
              bpmOverride ? `Tempo (BPM): ${bpmOverride}` : 'Tempo (BPM): choose what fits the emotion best (64–140)',
              leadInstrument !== 'auto'
                ? `Lead instrument: ${leadInstrument}`
                : 'Lead instrument: pick best from piano, pluck, bell, synth, strings',
              ambience !== 'auto'
                ? `Ambient texture: ${ambience}`
                : 'Ambient texture: pick best from none, rain, vinyl, wind',
            ]
              .filter(Boolean)
              .join('\n'),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  summary: { type: 'string' },
                  mood: { type: 'string' },
                  genre: { type: 'string' },
                  keySignature: { type: 'string' },
                  bpm: { type: 'number' },
                  leadInstrument: {
                    type: 'string',
                    enum: ['piano', 'pluck', 'bell', 'synth', 'strings'],
                  },
                  padType: {
                    type: 'string',
                    enum: ['warm', 'glass', 'dark', 'organ'],
                  },
                  ambience: {
                    type: 'string',
                    enum: ['none', 'rain', 'vinyl', 'wind'],
                  },
                  reverbMix: { type: 'number' },
                  delayMix: { type: 'number' },
                  brightness: { type: 'number' },
                  bassStyle: {
                    type: 'string',
                    enum: ['sustained', 'pulse', 'syncopated', 'sub'],
                  },
                  lyrics: { type: 'string' },
                  vocalStyle: { type: 'string' },
                  sections: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        padLevel: { type: 'number' },
                        leadLevel: { type: 'number' },
                        bassLevel: { type: 'number' },
                        drumLevel: { type: 'number' },
                        filterCutoffHz: { type: 'number' },
                        kickSteps: { type: 'array', items: { type: 'integer' } },
                        snareSteps: { type: 'array', items: { type: 'integer' } },
                        hatSteps: { type: 'array', items: { type: 'integer' } },
                        tickSteps: { type: 'array', items: { type: 'integer' } },
                        bars: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string' },
                              padNotes: { type: 'array', items: { type: 'string' } },
                              bassNote: { type: 'string' },
                              melodyNotes: {
                                type: 'array',
                                items: {
                                  type: 'object',
                                  properties: {
                                    note: { type: 'string' },
                                    beat: { type: 'number' },
                                    duration: { type: 'number' },
                                    velocity: { type: 'number' },
                                  },
                                  required: ['note', 'beat', 'duration', 'velocity'],
                                },
                              },
                            },
                            required: ['name', 'padNotes', 'bassNote', 'melodyNotes'],
                          },
                        },
                      },
                      required: [
                        'name',
                        'padLevel',
                        'leadLevel',
                        'bassLevel',
                        'drumLevel',
                        'filterCutoffHz',
                        'kickSteps',
                        'snareSteps',
                        'hatSteps',
                        'tickSteps',
                        'bars',
                      ],
                    },
                  },
                },
                required: [
                  'title',
                  'summary',
                  'mood',
                  'genre',
                  'keySignature',
                  'bpm',
                  'leadInstrument',
                  'padType',
                  'ambience',
                  'reverbMix',
                  'delayMix',
                  'brightness',
                  'bassStyle',
                  'lyrics',
                  'vocalStyle',
                  'sections',
                ],
              },
            },
            store: false,
          },
          { maxRetries: 0, timeout: 25_000 }
        );
      }, 'gemini-3.5-flash-lite');

      const score = parseJsonSafely<Record<string, unknown>>(interaction.output_text);
      if (customLyrics && includeVocals) {
        score.lyrics = customLyrics;
      }
      if (!includeVocals) {
        score.lyrics = '';
        score.vocalStyle = '';
      }
      res.json({ score });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agents/chat', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const agent = body.agent && typeof body.agent === 'object' ? (body.agent as Record<string, unknown>) : null;
      const messages = Array.isArray(body.messages) ? body.messages : [];

      if (!agent || messages.length === 0) {
        res.status(400).json({ error: 'Agent configuration and at least one user message are required.' });
        return;
      }

      const agentName = typeof agent.name === 'string' && agent.name.trim() ? agent.name.trim().slice(0, 60) : 'Assistant';
      const agentRole = typeof agent.role === 'string' ? agent.role.trim().slice(0, 100) : '';
      const systemPrompt = typeof agent.systemPrompt === 'string' ? agent.systemPrompt.trim().slice(0, 2000) : '';
      const knowledgeBase = typeof agent.knowledgeBase === 'string' ? agent.knowledgeBase.trim().slice(0, 3000) : '';
      const toneStyle = typeof agent.toneStyle === 'string' ? agent.toneStyle.trim().slice(0, 400) : '';

      const historyLines = messages
        .slice(-14)
        .filter((m: unknown): m is { role: string; text: string } => Boolean(m && typeof m === 'object' && typeof (m as { text?: unknown }).text === 'string'))
        .map((m: { role: string; text: string }) => `${m.role === 'model' ? agentName : 'Caller'}: ${m.text.trim().slice(0, 1000)}`);

      if (historyLines.length === 0) {
        res.status(400).json({ error: 'Please say or type a message to the agent.' });
        return;
      }

      const startedAt = Date.now();
      const interaction = await keyPool.run(async (apiKey) => {
        const { ai } = getClientsForKey(apiKey);
        return ai.interactions.create(
          {
            model: 'gemini-3.5-flash-lite',
            generation_config: { thinking_level: 'minimal' },
            system_instruction: [
              `You are ${agentName}${agentRole ? `, ${agentRole}` : ''}, speaking live on a voice call.`,
              systemPrompt || 'Be helpful, natural, and conversational.',
              toneStyle ? `Speaking demeanor: ${toneStyle}` : '',
              knowledgeBase ? `Knowledge & facts you must rely on:\n${knowledgeBase}` : '',
              'CRITICAL VOICE CALL RULES: Respond directly as the speaker in 1 to 3 short, natural spoken sentences. Never use markdown, asterisks, bullet lists, emojis, or speaker-name prefixes like "Maya:".',
            ]
              .filter(Boolean)
              .join('\n\n'),
            input: `${historyLines.join('\n')}\n${agentName}:`,
            store: false,
          },
          { maxRetries: 0, timeout: 20_000 }
        );
      }, 'gemini-3.5-flash-lite');

      const reply = (interaction.output_text || '')
        .trim()
        .replace(new RegExp(`^${agentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`, 'i'), '')
        .replace(/[*_`#]+/g, '')
        .trim();

      if (!reply) {
        throw new Error('Voice agent returned an empty reply.');
      }

      res.json({
        reply,
        latencyMs: Date.now() - startedAt,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const httpServer = createHttpServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      plugins: [
        {
          name: 'silence-disabled-hmr-client-ws',
          transform(code, id) {
            // In Express middleware mode with HMR disabled, Vite 8 still injects @vite/client
            // which attempts a WebSocket connection to port 24678 and throws an unhandled rejection.
            if (id.includes('vite/dist/client/client.mjs')) {
              return code
                .replace('await wsTransport.connect(handlers);', 'return;')
                .replace('throw e;', 'return;');
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });

    // Prevent browsers/proxies from reusing a previously truncated dev module via 304 cache revalidation.
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        (req.path === '/' || req.path.startsWith('/src/') || req.path.startsWith('/@'))
      ) {
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = (name: string, value: number | string | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return origSetHeader(name, 'no-store, no-cache, must-revalidate');
          }
          if (name.toLowerCase() === 'etag') {
            return res;
          }
          return origSetHeader(name, value);
        };
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  // Match reverse-proxy idle windows so pooled connections are not closed mid-response.
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cadence studio listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
