export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
  durationSec: number;
}

export function parseWavInfo(bytes: Uint8Array): WavInfo {
  if (bytes.byteLength < 44) {
    throw new Error('WAV buffer is too short');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Invalid WAV header');
  }

  let offset = 12;
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let byteRate = 48000;
  let dataOffset = 44;
  let dataLength = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);

    if (chunkId === 'fmt ' && offset + 24 <= bytes.byteLength) {
      channels = Math.max(1, view.getUint16(offset + 10, true) || 1);
      sampleRate = Math.max(8000, view.getUint32(offset + 12, true) || 24000);
      byteRate = view.getUint32(offset + 16, true);
      bitsPerSample = view.getUint16(offset + 22, true) || 16;
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      const remaining = Math.max(0, bytes.byteLength - dataOffset);
      const rawLength = chunkSize === 0 || chunkSize === 0xffffffff ? remaining : Math.min(chunkSize, remaining);
      const blockAlign = Math.max(1, channels * Math.max(1, Math.floor(bitsPerSample / 8)));
      dataLength = rawLength - (rawLength % blockAlign);
      break;
    }

    if (chunkSize === 0xffffffff) break;
    const nextOffset = offset + 8 + chunkSize + (chunkSize % 2);
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  const effectiveByteRate = byteRate || sampleRate * channels * (bitsPerSample / 8);
  const durationSec = effectiveByteRate > 0 ? dataLength / effectiveByteRate : 0;

  return {
    sampleRate,
    channels,
    bitsPerSample,
    dataOffset,
    dataLength,
    durationSec,
  };
}

export function extractPcm16FromWav(bytes: Uint8Array): { pcm: Uint8Array; sampleRate: number } {
  const info = parseWavInfo(bytes);
  return {
    pcm: bytes.slice(info.dataOffset, info.dataOffset + info.dataLength),
    sampleRate: info.sampleRate,
  };
}

export function encodeWavFromPcm16(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  channels = 1
): Uint8Array {
  const safeChannels = Math.max(1, channels);
  const safeSampleRate = Math.max(8000, Math.round(sampleRate));
  const bitsPerSample = 16;
  const blockAlign = safeChannels * (bitsPerSample / 8);
  const alignedLen = pcmBytes.byteLength - (pcmBytes.byteLength % blockAlign);
  const headerLength = 44;
  const output = new Uint8Array(headerLength + alignedLen);
  const view = new DataView(output.buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      output[offset + i] = str.charCodeAt(i);
    }
  };

  const byteRate = safeSampleRate * blockAlign;

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + alignedLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM format
  view.setUint16(22, safeChannels, true);
  view.setUint32(24, safeSampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, alignedLen, true);

  output.set(pcmBytes.subarray(0, alignedLen), headerLength);
  return output;
}

export function encodeWavFromFloat32(samples: Float32Array, sampleRate = 24000): Uint8Array {
  const pcmBytes = new Uint8Array(samples.length * 2);
  const view = new DataView(pcmBytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    const safe = Number.isFinite(raw) ? raw : 0;
    const clamped = Math.max(-1, Math.min(1, safe));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, int16, true);
  }
  return encodeWavFromPcm16(pcmBytes, sampleRate, 1);
}

export function createSilencePcm16(durationSec: number, sampleRate = 24000): Uint8Array {
  const sampleCount = Math.max(0, Math.round(durationSec * sampleRate));
  return new Uint8Array(sampleCount * 2);
}

export function stitchPcmSegments(
  segments: Array<{ pcm?: Uint8Array; silenceSec?: number }>,
  sampleRate = 24000
): Uint8Array {
  const parts: Uint8Array[] = [];
  let totalLength = 0;

  for (const seg of segments) {
    if (seg.pcm && seg.pcm.byteLength > 0) {
      parts.push(seg.pcm);
      totalLength += seg.pcm.byteLength;
    } else if (seg.silenceSec && seg.silenceSec > 0) {
      const silence = createSilencePcm16(seg.silenceSec, sampleRate);
      parts.push(silence);
      totalLength += silence.byteLength;
    }
  }

  const combined = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of parts) {
    combined.set(part, cursor);
    cursor += part.byteLength;
  }
  return combined;
}

export function normalizePeakFloat32(samples: Float32Array, targetPeakDbfs = -1.1): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isFinite(s)) continue;
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }
  if (peak < 1e-5) {
    return new Float32Array(samples.length);
  }
  const targetAmplitude = Math.pow(10, targetPeakDbfs / 20);
  const gain = Math.min(4.0, targetAmplitude / peak);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Number.isFinite(samples[i]) ? samples[i] : 0;
    out[i] = Math.max(-1, Math.min(1, s * gain));
  }
  return out;
}

/**
 * Strips data-URL prefixes, whitespace, and URL-safe variants so base64 decoding
 * never throws "The string did not match the expected pattern." in WebKit/Safari.
 */
export function sanitizeBase64(input: string): string {
  if (typeof input !== 'string') {
    throw new Error('Invalid audio data received from the server.');
  }
  let cleaned = input.trim();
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
    throw new Error('Invalid audio data received from the server.');
  }
  // Remove any misplaced trailing/internal padding and re-pad cleanly to a multiple of 4
  cleaned = cleaned.replace(/=+$/, '');
  const remainder = cleaned.length % 4;
  if (remainder === 1) {
    throw new Error('Invalid audio data received from the server.');
  }
  if (remainder > 0) {
    cleaned += '='.repeat(4 - remainder);
  }
  return cleaned;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const sanitized = sanitizeBase64(base64);
  try {
    const binary = atob(sanitized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new Error('Invalid audio data received from the server.');
  }
}

/**
 * Decodes base64 audio into a clean, canonical RIFF PCM16 WAV Blob.
 * Strips trailing metadata chunks (such as C2PA) and wraps headerless raw PCM
 * so browsers never play static noise or reject malformed headers.
 */
export function base64ToWavBlob(base64: string, mimeType = 'audio/wav', fallbackSampleRate = 24000): Blob {
  const bytes = base64ToUint8Array(base64);
  if (bytes.byteLength < 2) {
    throw new Error('Audio output was empty. Please try generating again.');
  }

  const isRiffWav =
    bytes.byteLength >= 44 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45; // E

  let canonicalWav: Uint8Array;
  if (isRiffWav) {
    const info = parseWavInfo(bytes);
    if (info.dataLength <= 0) {
      throw new Error('Audio output contained no playable samples.');
    }
    const pcm = bytes.subarray(info.dataOffset, info.dataOffset + info.dataLength);
    canonicalWav = encodeWavFromPcm16(pcm, info.sampleRate, info.channels);
  } else {
    const rateMatch = typeof mimeType === 'string' ? mimeType.match(/rate\s*=\s*(\d+)/i) : null;
    const sampleRate = rateMatch ? Math.max(8000, Number.parseInt(rateMatch[1], 10)) : fallbackSampleRate;
    canonicalWav = encodeWavFromPcm16(bytes, sampleRate, 1);
  }

  const copy = new Uint8Array(canonicalWav.byteLength);
  copy.set(canonicalWav);
  return new Blob([copy], { type: 'audio/wav' });
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
