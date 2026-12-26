import type { MusicLeadInstrument, MusicScore } from '../types';
import {
  buildBarTimeline,
  clamp,
  computeWaveformPeaksFromStereo,
  createDeterministicRng,
  encodeStereoWavFromChannels,
  noteToFrequency,
} from './musicTheory';

const SAMPLE_RATE = 44100;

function createNoiseBuffer(ctx: OfflineAudioContext, durationSec: number, seed: number): AudioBuffer {
  const frameCount = Math.max(1, Math.floor(SAMPLE_RATE * durationSec));
  const buffer = ctx.createBuffer(2, frameCount, SAMPLE_RATE);
  const rng = createDeterministicRng(seed);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < frameCount; i++) {
      data[i] = rng() * 2 - 1;
    }
  }
  return buffer;
}

function createReverbImpulse(
  ctx: OfflineAudioContext,
  durationSec: number,
  decay: number
): AudioBuffer {
  const frameCount = Math.max(1, Math.floor(SAMPLE_RATE * durationSec));
  const impulse = ctx.createBuffer(2, frameCount, SAMPLE_RATE);
  const rng = createDeterministicRng(0x51a7c9);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let smooth = 0;
    for (let i = 0; i < frameCount; i++) {
      const t = i / frameCount;
      // Gentle 18ms pre-delay envelope for spacious stereo wash
      const preDelay = t < 0.008 ? t / 0.008 : 1;
      const white = rng() * 2 - 1;
      smooth = smooth * 0.55 + white * 0.45;
      data[i] = smooth * preDelay * Math.pow(1 - t, decay);
    }
  }
  return impulse;
}

function triggerPadChord(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  notes: string[],
  startSec: number,
  durationSec: number,
  level: number,
  cutoffHz: number,
  padType: MusicScore['padType']
) {
  if (level <= 0.01 || notes.length === 0) return;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = padType === 'glass' ? 2.2 : 0.85;
  filter.frequency.setValueAtTime(Math.max(220, cutoffHz * 0.55), startSec);
  filter.frequency.exponentialRampToValueAtTime(Math.max(300, cutoffHz), startSec + durationSec * 0.4);
  filter.frequency.exponentialRampToValueAtTime(Math.max(260, cutoffHz * 0.65), startSec + durationSec);

  const amp = ctx.createGain();
  const attack = Math.min(0.85, durationSec * 0.25);
  const release = Math.min(1.1, durationSec * 0.35);
  const perVoiceGain = (level * 0.16) / Math.sqrt(notes.length);
  amp.gain.setValueAtTime(0.0001, startSec);
  amp.gain.linearRampToValueAtTime(perVoiceGain, startSec + attack);
  amp.gain.setValueAtTime(perVoiceGain * 0.88, Math.max(startSec + attack, startSec + durationSec - release));
  amp.gain.exponentialRampToValueAtTime(0.0001, startSec + durationSec + 0.15);

  filter.connect(amp);
  amp.connect(dest);

  const wave: OscillatorType =
    padType === 'warm'
      ? 'sawtooth'
      : padType === 'dark'
        ? 'sawtooth'
        : padType === 'organ'
          ? 'triangle'
          : 'sine';

  notes.forEach((noteName, idx) => {
    const freq = noteToFrequency(noteName);
    if (!freq) return;
    const detunes = padType === 'organ' ? [0] : [-7, 7];
    for (const detune of detunes) {
      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, startSec);
      osc.detune.setValueAtTime(detune, startSec);

      const panner = ctx.createStereoPanner();
      const spread = notes.length > 1 ? (idx / (notes.length - 1)) * 1.1 - 0.55 : 0;
      panner.pan.setValueAtTime(clamp(spread + (detune < 0 ? -0.15 : 0.15), -0.85, 0.85), startSec);

      osc.connect(panner);
      panner.connect(filter);
      osc.start(startSec);
      osc.stop(startSec + durationSec + 0.2);
    }
  });
}

function triggerLeadNote(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noteName: string,
  startSec: number,
  durationSec: number,
  velocity: number,
  instrument: MusicLeadInstrument,
  pan: number,
  brightness: number
) {
  const freq = noteToFrequency(noteName);
  if (!freq || velocity <= 0.02) return;

  const panner = ctx.createStereoPanner();
  panner.pan.setValueAtTime(clamp(pan, -0.75, 0.75), startSec);
  panner.connect(dest);

  const env = ctx.createGain();
  const peak = velocity * 0.2;
  const end = startSec + Math.max(0.18, durationSec);

  if (instrument === 'piano') {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startSec);
    osc2.frequency.setValueAtTime(freq * 2, startSec);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.28 * brightness, startSec);
    g2.gain.exponentialRampToValueAtTime(0.01, startSec + Math.min(0.45, durationSec));

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(1400 + brightness * 3600, startSec);
    lpf.frequency.exponentialRampToValueAtTime(750 + brightness * 1100, end);

    env.gain.setValueAtTime(0.0001, startSec);
    env.gain.linearRampToValueAtTime(peak, startSec + 0.012);
    env.gain.exponentialRampToValueAtTime(peak * 0.42, startSec + Math.min(0.32, durationSec * 0.5));
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.45);

    osc1.connect(lpf);
    osc2.connect(g2);
    g2.connect(lpf);
    lpf.connect(env);
    env.connect(panner);
    osc1.start(startSec);
    osc2.start(startSec);
    osc1.stop(end + 0.5);
    osc2.stop(end + 0.5);
  } else if (instrument === 'pluck') {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startSec);

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.Q.value = 1.6;
    lpf.frequency.setValueAtTime(2200 + brightness * 3500, startSec);
    lpf.frequency.exponentialRampToValueAtTime(360 + brightness * 550, startSec + 0.38);

    env.gain.setValueAtTime(0.0001, startSec);
    env.gain.linearRampToValueAtTime(peak * 0.85, startSec + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.28);

    osc.connect(lpf);
    lpf.connect(env);
    env.connect(panner);
    osc.start(startSec);
    osc.stop(end + 0.32);
  } else if (instrument === 'bell') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    carrier.type = 'sine';
    mod.type = 'sine';
    carrier.frequency.setValueAtTime(freq, startSec);
    mod.frequency.setValueAtTime(freq * 2.0, startSec);
    modGain.gain.setValueAtTime(freq * (0.45 + brightness * 0.6), startSec);
    modGain.gain.exponentialRampToValueAtTime(0.1, startSec + 0.7);

    env.gain.setValueAtTime(0.0001, startSec);
    env.gain.linearRampToValueAtTime(peak * 0.72, startSec + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.9);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(panner);
    carrier.start(startSec);
    mod.start(startSec);
    carrier.stop(end + 0.95);
    mod.stop(end + 0.95);
  } else if (instrument === 'strings') {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, startSec);
    osc2.frequency.setValueAtTime(freq, startSec);
    osc1.detune.value = -5;
    osc2.detune.value = 5;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(1000 + brightness * 2400, startSec);

    const attack = Math.min(0.28, durationSec * 0.35);
    env.gain.setValueAtTime(0.0001, startSec);
    env.gain.linearRampToValueAtTime(peak * 0.55, startSec + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.4);

    osc1.connect(lpf);
    osc2.connect(lpf);
    lpf.connect(env);
    env.connect(panner);
    osc1.start(startSec);
    osc2.start(startSec);
    osc1.stop(end + 0.45);
    osc2.stop(end + 0.45);
  } else {
    // Analog synth lead
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startSec);

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.Q.value = 2.0;
    lpf.frequency.setValueAtTime(900 + brightness * 2600, startSec);

    env.gain.setValueAtTime(0.0001, startSec);
    env.gain.linearRampToValueAtTime(peak * 0.78, startSec + 0.025);
    env.gain.exponentialRampToValueAtTime(peak * 0.52, startSec + 0.16);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.22);

    osc.connect(lpf);
    lpf.connect(env);
    env.connect(panner);
    osc.start(startSec);
    osc.stop(end + 0.26);
  }
}

function triggerBassNote(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noteName: string,
  startSec: number,
  durationSec: number,
  level: number,
  style: MusicScore['bassStyle']
) {
  const freq = noteToFrequency(noteName);
  if (!freq || level <= 0.01) return;

  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(freq, startSec);

  const body = ctx.createOscillator();
  body.type = style === 'sub' ? 'sine' : 'triangle';
  body.frequency.setValueAtTime(freq, startSec);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(style === 'pulse' ? 460 : 280, startSec);

  const gain = ctx.createGain();
  const peak = level * 0.28;
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.linearRampToValueAtTime(peak, startSec + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + Math.max(0.15, durationSec));

  sub.connect(gain);
  body.connect(lpf);
  lpf.connect(gain);
  gain.connect(dest);

  sub.start(startSec);
  body.start(startSec);
  sub.stop(startSec + durationSec + 0.08);
  body.stop(startSec + durationSec + 0.08);
}

function triggerKick(ctx: OfflineAudioContext, dest: AudioNode, startSec: number, level: number) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(145, startSec);
  osc.frequency.exponentialRampToValueAtTime(44, startSec + 0.14);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.linearRampToValueAtTime(level * 0.56, startSec + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.32);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(startSec);
  osc.stop(startSec + 0.35);
}

function triggerSnare(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  startSec: number,
  level: number
) {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1650, startSec);
  filter.Q.value = 0.85;

  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(level * 0.24, startSec);
  nGain.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.16);

  noise.connect(filter);
  filter.connect(nGain);
  nGain.connect(dest);
  noise.start(startSec, (startSec * 3.1) % 0.7, 0.2);

  const tone = ctx.createOscillator();
  tone.type = 'triangle';
  tone.frequency.setValueAtTime(195, startSec);
  tone.frequency.exponentialRampToValueAtTime(110, startSec + 0.08);
  const tGain = ctx.createGain();
  tGain.gain.setValueAtTime(level * 0.16, startSec);
  tGain.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.1);
  tone.connect(tGain);
  tGain.connect(dest);
  tone.start(startSec);
  tone.stop(startSec + 0.12);
}

function triggerHat(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  startSec: number,
  level: number,
  isTick = false
) {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;

  const hpf = ctx.createBiquadFilter();
  hpf.type = isTick ? 'bandpass' : 'highpass';
  hpf.frequency.setValueAtTime(isTick ? 3400 : 7200, startSec);
  hpf.Q.value = isTick ? 4.5 : 0.7;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(level * (isTick ? 0.15 : 0.11), startSec);
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + (isTick ? 0.035 : 0.055));

  noise.connect(hpf);
  hpf.connect(gain);
  gain.connect(dest);
  noise.start(startSec, (startSec * 7.3) % 0.8, 0.08);
}

function addAmbienceBed(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  ambience: MusicScore['ambience'],
  durationSec: number
) {
  if (ambience === 'none') return;
  const noiseBuffer = createNoiseBuffer(ctx, Math.min(4, durationSec), 0x8f92ab);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;

  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  if (ambience === 'rain') {
    filter.type = 'bandpass';
    filter.frequency.value = 1150;
    filter.Q.value = 0.55;
    gain.gain.value = 0.055;
  } else if (ambience === 'vinyl') {
    filter.type = 'highpass';
    filter.frequency.value = 2400;
    gain.gain.value = 0.022;
  } else {
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 1.8;
    gain.gain.value = 0.06;
  }

  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(0);
  src.stop(durationSec);
}

export interface RenderedMusicResult {
  wavBlob: Blob;
  durationSec: number;
  waveformPeaks: number[];
}

/**
 * Renders a structured MusicScore into a stereo 44.1 kHz 16-bit WAV using OfflineAudioContext,
 * optionally mixing a sung/spoken vocal track on top with studio EQ, compression, reverb, and ducking.
 */
export async function renderMusicScoreToWav(
  score: MusicScore,
  vocalBuffer?: AudioBuffer | null
): Promise<RenderedMusicResult> {
  const hasVocals = Boolean(vocalBuffer && vocalBuffer.duration > 0.2);
  const introSec = hasVocals ? (score.durationSec <= 18 ? 1.1 : 1.8) : 0;
  const durationSec = score.durationSec;
  const totalFrames = Math.ceil(durationSec * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, totalFrames, SAMPLE_RATE);

  // Master bus: soft compressor -> fade envelope -> destination
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, 0);
  masterGain.gain.linearRampToValueAtTime(0.86, Math.min(0.45, durationSec * 0.1));
  const fadeOutStart = Math.max(0.5, durationSec - Math.min(2.0, durationSec * 0.16));
  masterGain.gain.setValueAtTime(0.86, fadeOutStart);
  masterGain.gain.linearRampToValueAtTime(0.0001, durationSec);

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 18;
  compressor.ratio.value = 3.2;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.18;

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Instrumental bus (slightly ducked while singing vocals are active so lyrics stay crisp)
  const musicBus = ctx.createGain();
  musicBus.gain.setValueAtTime(0.9, 0);
  if (hasVocals && vocalBuffer) {
    const availVocalSec = Math.max(2, durationSec - introSec - 1.2);
    const playbackRate =
      vocalBuffer.duration > availVocalSec
        ? clamp(vocalBuffer.duration / availVocalSec, 1.0, 1.22)
        : 1.0;
    const vocalEndSec = Math.min(durationSec - 0.6, introSec + vocalBuffer.duration / playbackRate);
    musicBus.gain.setValueAtTime(0.9, Math.max(0, introSec - 0.35));
    musicBus.gain.linearRampToValueAtTime(0.52, introSec + 0.15);
    musicBus.gain.setValueAtTime(0.52, Math.max(introSec + 0.2, vocalEndSec - 0.15));
    musicBus.gain.linearRampToValueAtTime(0.9, Math.min(durationSec, vocalEndSec + 0.7));
  }
  musicBus.connect(compressor);

  // Dry bus (music only)
  const dryBus = ctx.createGain();
  dryBus.gain.value = 0.88;
  dryBus.connect(musicBus);

  // Stereo reverb bus
  const reverbSend = ctx.createGain();
  reverbSend.gain.value = clamp(score.reverbMix, 0, 0.55);
  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulse(ctx, 2.4, 2.5);
  const reverbTone = ctx.createBiquadFilter();
  reverbTone.type = 'lowpass';
  reverbTone.frequency.value = 3200;
  reverbSend.connect(convolver);
  convolver.connect(reverbTone);
  reverbTone.connect(compressor);

  // Subtle stereo dotted-eighth delay bus for melody & vocal sheen
  const beatSec = 60 / score.bpm;
  const delaySend = ctx.createGain();
  delaySend.gain.value = clamp(score.delayMix, 0, 0.45);
  const delayNode = ctx.createDelay(2.0);
  delayNode.delayTime.value = clamp(beatSec * 0.75, 0.18, 0.85);
  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.28;
  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'lowpass';
  delayFilter.frequency.value = 2600;
  delaySend.connect(delayNode);
  delayNode.connect(delayFilter);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayFilter.connect(reverbSend);
  delayFilter.connect(compressor);

  // Mix singing/vocal stem when provided
  if (hasVocals && vocalBuffer) {
    const availVocalSec = Math.max(2, durationSec - introSec - 1.0);
    const playbackRate =
      vocalBuffer.duration > availVocalSec
        ? clamp(vocalBuffer.duration / availVocalSec, 1.0, 1.22)
        : 1.0;

    const vSrc = ctx.createBufferSource();
    vSrc.buffer = vocalBuffer;
    vSrc.playbackRate.setValueAtTime(playbackRate, introSec);

    const vHpf = ctx.createBiquadFilter();
    vHpf.type = 'highpass';
    vHpf.frequency.value = 95;

    const vPresence = ctx.createBiquadFilter();
    vPresence.type = 'peaking';
    vPresence.frequency.value = 3100;
    vPresence.Q.value = 1.0;
    vPresence.gain.value = 2.4;

    const vComp = ctx.createDynamicsCompressor();
    vComp.threshold.value = -22;
    vComp.knee.value = 12;
    vComp.ratio.value = 3.5;
    vComp.attack.value = 0.005;
    vComp.release.value = 0.12;

    const vGain = ctx.createGain();
    vGain.gain.setValueAtTime(0.98, introSec);

    const vReverb = ctx.createGain();
    vReverb.gain.value = 0.26;

    const vDelay = ctx.createGain();
    vDelay.gain.value = 0.12;

    vSrc.connect(vHpf);
    vHpf.connect(vPresence);
    vPresence.connect(vComp);
    vComp.connect(vGain);
    vGain.connect(compressor);
    vGain.connect(vReverb);
    vReverb.connect(reverbSend);
    vGain.connect(vDelay);
    vDelay.connect(delaySend);

    vSrc.start(introSec);
  }

  // Music stem mixers
  const padBus = ctx.createGain();
  padBus.connect(dryBus);
  padBus.connect(reverbSend);

  const leadBus = ctx.createGain();
  leadBus.connect(dryBus);
  leadBus.connect(reverbSend);
  leadBus.connect(delaySend);

  const drumBus = ctx.createGain();
  drumBus.connect(dryBus);

  const bassBus = ctx.createGain();
  bassBus.connect(dryBus);

  addAmbienceBed(ctx, dryBus, score.ambience, durationSec);

  const shortNoise = createNoiseBuffer(ctx, 1.0, 0x22719d);
  const timeline = buildBarTimeline(score);

  for (const item of timeline) {
    const { startSec, barDurationSec, section, bar } = item;
    const stepSec = barDurationSec / 16;

    triggerPadChord(
      ctx,
      padBus,
      bar.padNotes,
      startSec,
      Math.min(barDurationSec + 0.35, durationSec - startSec + 0.2),
      section.padLevel,
      section.filterCutoffHz,
      score.padType
    );

    // Bass pattern
    if (section.bassLevel > 0.02) {
      if (score.bassStyle === 'pulse') {
        for (let b = 0; b < 8; b++) {
          const t = startSec + b * (beatSec * 0.5);
          if (t >= durationSec) break;
          triggerBassNote(ctx, bassBus, bar.bassNote, t, beatSec * 0.42, section.bassLevel * 0.82, 'pulse');
        }
      } else if (score.bassStyle === 'syncopated') {
        for (const offsetBeat of [0, 1.5, 2.5, 3.5]) {
          const t = startSec + offsetBeat * beatSec;
          if (t >= durationSec) break;
          triggerBassNote(ctx, bassBus, bar.bassNote, t, beatSec * 0.72, section.bassLevel, 'syncopated');
        }
      } else {
        triggerBassNote(
          ctx,
          bassBus,
          bar.bassNote,
          startSec,
          Math.min(barDurationSec * 0.96, durationSec - startSec),
          section.bassLevel,
          score.bassStyle
        );
      }
    }

    // Melody / lead notes
    if (section.leadLevel > 0.02) {
      bar.melodyNotes.forEach((m, idx) => {
        const noteStart = startSec + m.beat * beatSec;
        if (noteStart >= durationSec) return;
        const pan = ((idx % 3) - 1) * 0.22;
        triggerLeadNote(
          ctx,
          leadBus,
          m.note,
          noteStart,
          m.duration * beatSec,
          m.velocity * section.leadLevel,
          score.leadInstrument,
          pan,
          score.brightness
        );
      });
    }

    // Drum & rhythmic pulse grid
    if (section.drumLevel > 0.02) {
      for (const s of section.kickSteps) {
        const t = startSec + s * stepSec;
        if (t < durationSec) triggerKick(ctx, drumBus, t, section.drumLevel);
      }
      for (const s of section.snareSteps) {
        const t = startSec + s * stepSec;
        if (t < durationSec) triggerSnare(ctx, drumBus, shortNoise, t, section.drumLevel);
      }
      for (const s of section.hatSteps) {
        const t = startSec + s * stepSec;
        if (t < durationSec) {
          const accent = s % 4 === 0 ? 1.0 : 0.65;
          triggerHat(ctx, drumBus, shortNoise, t, section.drumLevel * accent, false);
        }
      }
      for (const s of section.tickSteps) {
        const t = startSec + s * stepSec;
        if (t < durationSec) triggerHat(ctx, drumBus, shortNoise, t, section.drumLevel, true);
      }
    }
  }

  const rendered = await ctx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;

  const wavBytes = encodeStereoWavFromChannels(left, right, rendered.sampleRate);
  const wavCopy = new Uint8Array(wavBytes.byteLength);
  wavCopy.set(wavBytes);
  const wavBlob = new Blob([wavCopy], { type: 'audio/wav' });
  const waveformPeaks = computeWaveformPeaksFromStereo(left, right, 96);

  return {
    wavBlob,
    durationSec: rendered.duration,
    waveformPeaks,
  };
}
