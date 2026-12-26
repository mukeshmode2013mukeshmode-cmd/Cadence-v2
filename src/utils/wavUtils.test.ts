import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToUint8Array,
  createSilencePcm16,
  encodeWavFromFloat32,
  encodeWavFromPcm16,
  extractPcm16FromWav,
  normalizePeakFloat32,
  parseWavInfo,
  sanitizeBase64,
  stitchPcmSegments,
} from './wavUtils.ts';

test('encodeWavFromPcm16 and parseWavInfo round-trip metadata', () => {
  const pcm = createSilencePcm16(0.5, 24000);
  const wav = encodeWavFromPcm16(pcm, 24000, 1);
  const info = parseWavInfo(wav);
  assert.equal(info.sampleRate, 24000);
  assert.equal(info.channels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.equal(info.dataLength, 24000);
  assert.equal(Number(info.durationSec.toFixed(2)), 0.5);
});

test('encodeWavFromPcm16 aligns odd PCM lengths to prevent byte-shift static noise', () => {
  const oddPcm = new Uint8Array(101).fill(7);
  const wav = encodeWavFromPcm16(oddPcm, 24000, 1);
  const info = parseWavInfo(wav);
  assert.equal(info.dataLength, 100);
  assert.equal(wav.byteLength, 144);
});

test('stitchPcmSegments combines audio and exact silence gaps', () => {
  const tone = new Uint8Array(4800).fill(1);
  const stitched = stitchPcmSegments([{ pcm: tone }, { silenceSec: 0.25 }, { pcm: tone }], 24000);
  // 4800 + (0.25 * 24000 * 2) + 4800 = 21600 bytes
  assert.equal(stitched.byteLength, 21600);
  assert.equal(stitched[4800], 0);
  assert.equal(stitched[16799], 0);
  assert.equal(stitched[16800], 1);
});

test('normalizePeakFloat32 hits target ceiling and guards NaN', () => {
  const input = new Float32Array([0.1, Number.NaN, -0.25, 0.2]);
  const out = normalizePeakFloat32(input, -1.1);
  assert.ok(Array.from(out).every(Number.isFinite));
  const maxAbs = Math.max(...Array.from(out).map(Math.abs));
  const expected = Math.pow(10, -1.1 / 20);
  assert.ok(Math.abs(maxAbs - expected) < 0.002);
});

test('encodeWavFromFloat32 + extractPcm16FromWav preserves length', () => {
  const samples = new Float32Array(2400).fill(0.25);
  const wav = encodeWavFromFloat32(samples, 24000);
  const extracted = extractPcm16FromWav(wav);
  assert.equal(extracted.sampleRate, 24000);
  assert.equal(extracted.pcm.byteLength, 4800);
});

test('sanitizeBase64 and base64ToUint8Array handle data URLs, whitespace, URL-safe chars, and missing padding', () => {
  const payload = new Uint8Array([0xfb, 0xff, 0xfe, 0x01, 0x2a]);
  const standard = Buffer.from(payload).toString('base64'); // "+//+ASo="
  const messy = `  data:audio/wav;base64,${standard.slice(0, 4)}\n  ${standard.slice(4).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')} `;
  assert.equal(sanitizeBase64(messy), standard);
  assert.deepEqual(Array.from(base64ToUint8Array(messy)), Array.from(payload));
  assert.throws(() => base64ToUint8Array('not-valid!!!'), /Invalid audio data/);
  assert.throws(() => base64ToUint8Array(''), /Invalid audio data/);
});
