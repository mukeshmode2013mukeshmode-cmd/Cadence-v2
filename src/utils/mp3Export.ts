import * as lamejs from '@breezystack/lamejs';
import { decodeAudioBlob } from './audioMastering';

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const sample = Number.isFinite(input[i]) ? Math.max(-1, Math.min(1, input[i])) : 0;
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return out;
}

/**
 * Encodes a Web Audio AudioBuffer into a clean 128 kbps MP3 Blob in the browser.
 */
export function encodeAudioBufferToMp3(audioBuffer: AudioBuffer, kbps = 128): Blob {
  const channels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const sampleRate = Math.max(8000, Math.round(audioBuffer.sampleRate || 24000));
  const Mp3EncoderCtor = (lamejs as unknown as {
    Mp3Encoder: new (ch: number, sr: number, br: number) => {
      encodeBuffer: (left: Int16Array, right?: Int16Array) => Uint8Array | Int8Array;
      flush: () => Uint8Array | Int8Array;
    };
  }).Mp3Encoder;

  const encoder = new Mp3EncoderCtor(channels, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  const blockSize = 1152;

  if (channels === 2) {
    const left = floatToInt16(audioBuffer.getChannelData(0));
    const right = floatToInt16(audioBuffer.getChannelData(1));
    for (let i = 0; i < left.length; i += blockSize) {
      const encoded = encoder.encodeBuffer(
        left.subarray(i, i + blockSize),
        right.subarray(i, i + blockSize)
      );
      if (encoded.length > 0) {
        chunks.push(new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength).slice());
      }
    }
  } else {
    const mono = floatToInt16(audioBuffer.getChannelData(0));
    for (let i = 0; i < mono.length; i += blockSize) {
      const encoded = encoder.encodeBuffer(mono.subarray(i, i + blockSize));
      if (encoded.length > 0) {
        chunks.push(new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength).slice());
      }
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    chunks.push(new Uint8Array(tail.buffer, tail.byteOffset, tail.byteLength).slice());
  }

  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

export async function convertAudioUrlToMp3Blob(audioUrl: string, kbps = 128): Promise<Blob> {
  const response = await fetch(audioUrl);
  if (!response.ok) {
    throw new Error('Could not load audio for MP3 export.');
  }
  const sourceBlob = await response.blob();
  const decoded = await decodeAudioBlob(sourceBlob);
  return encodeAudioBufferToMp3(decoded, kbps);
}
