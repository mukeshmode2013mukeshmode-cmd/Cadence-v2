import type {
  MusicAmbience,
  MusicChordBar,
  MusicLeadInstrument,
  MusicPadType,
  MusicScore,
  MusicSection,
} from '../types';

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const VALID_LEADS = new Set<MusicLeadInstrument>(['piano', 'pluck', 'bell', 'synth', 'strings']);
const VALID_PADS = new Set<MusicPadType>(['warm', 'glass', 'dark', 'organ']);
const VALID_AMBIENCE = new Set<MusicAmbience>(['none', 'rain', 'vinyl', 'wind']);
const VALID_BASS = new Set<MusicScore['bassStyle']>(['sustained', 'pulse', 'syncopated', 'sub']);

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function noteToMidi(note: string): number | null {
  if (typeof note !== 'string') return null;
  const match = note.trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!match) return null;
  const base = NOTE_SEMITONES[match[1].toUpperCase()];
  if (base === undefined) return null;
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  const octave = Number.parseInt(match[3], 10);
  const midi = (octave + 1) * 12 + base + accidental;
  if (midi < 12 || midi > 108) return null;
  return midi;
}

export function noteToFrequency(note: string): number | null {
  const midi = noteToMidi(note);
  if (midi === null) return null;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function normalizeStepArray(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<number>();
  for (const item of input) {
    const n = Math.round(Number(item));
    if (Number.isFinite(n) && n >= 0 && n <= 15) {
      seen.add(n);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

function defaultBar(): MusicChordBar {
  return {
    name: 'Cmaj7',
    padNotes: ['C3', 'E3', 'G3', 'B3'],
    bassNote: 'C2',
    melodyNotes: [
      { note: 'E4', beat: 0, duration: 1.5, velocity: 0.65 },
      { note: 'G4', beat: 2, duration: 1.5, velocity: 0.58 },
    ],
  };
}

function normalizeBar(raw: unknown): MusicChordBar {
  if (!raw || typeof raw !== 'object') return defaultBar();
  const obj = raw as Record<string, unknown>;
  const padNotes = Array.isArray(obj.padNotes)
    ? obj.padNotes
        .filter((n): n is string => typeof n === 'string' && noteToMidi(n) !== null)
        .slice(0, 6)
    : [];
  const safePad = padNotes.length > 0 ? padNotes : ['C3', 'G3', 'B3'];
  let bassNote =
    typeof obj.bassNote === 'string' && noteToMidi(obj.bassNote) !== null
      ? obj.bassNote.trim()
      : 'C2';
  // Lift sub-octave-2 bass notes (e.g. C1/A1) up so laptop/phone speakers don't rumble or buzz
  const bassMatch = bassNote.match(/^([A-Ga-g][#b]?)(-?\d)$/);
  if (bassMatch) {
    const octave = Number.parseInt(bassMatch[2], 10);
    if (octave < 2) {
      bassNote = `${bassMatch[1]}2`;
    } else if (octave > 3) {
      bassNote = `${bassMatch[1]}3`;
    }
  }

  const melodyNotes: MusicChordBar['melodyNotes'] = [];
  if (Array.isArray(obj.melodyNotes)) {
    for (const item of obj.melodyNotes.slice(0, 12)) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      if (typeof m.note !== 'string' || noteToMidi(m.note) === null) continue;
      const rawVel = Number(m.velocity ?? 0.6);
      const scaledVel =
        Number.isFinite(rawVel) && rawVel > 10 && rawVel <= 127
          ? rawVel > 100
            ? rawVel / 127
            : rawVel / 100
          : rawVel;
      melodyNotes.push({
        note: m.note.trim(),
        beat: clamp(Number(m.beat ?? 0), 0, 3.75),
        duration: clamp(Number(m.duration ?? 0.75), 0.15, 4),
        velocity: clamp(scaledVel, 0.12, 1),
      });
    }
  }

  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 24) : 'Chord',
    padNotes: safePad,
    bassNote,
    melodyNotes,
  };
}

function normalizeSection(raw: unknown, idx: number): MusicSection {
  const fallbackNames = ['Intro', 'Verse', 'Chorus', 'Outro'];
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bars = Array.isArray(obj.bars)
    ? obj.bars.slice(0, 8).map((b) => normalizeBar(b))
    : [];

  return {
    name:
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim().slice(0, 32)
        : fallbackNames[idx % fallbackNames.length],
    bars: bars.length > 0 ? bars : [defaultBar()],
    padLevel: clamp(Number(obj.padLevel ?? 0.65), 0, 1),
    leadLevel: clamp(Number(obj.leadLevel ?? 0.55), 0, 1),
    bassLevel: clamp(Number(obj.bassLevel ?? 0.6), 0, 1),
    drumLevel: clamp(Number(obj.drumLevel ?? 0.45), 0, 1),
    filterCutoffHz: clamp(Number(obj.filterCutoffHz ?? 1800), 250, 6500),
    kickSteps: normalizeStepArray(obj.kickSteps),
    snareSteps: normalizeStepArray(obj.snareSteps),
    hatSteps: normalizeStepArray(obj.hatSteps),
    tickSteps: normalizeStepArray(obj.tickSteps),
  };
}

/**
 * Validates and clamps an LLM-generated musical score into a safe playable MusicScore,
 * ensuring the section arrangement fills the exact requested duration cleanly.
 */
export function normalizeMusicScore(
  raw: unknown,
  options: {
    durationSec: number;
    requestedBpm?: number | null;
    requestedLead?: MusicLeadInstrument | null;
    requestedAmbience?: MusicAmbience | null;
    fallbackMood?: string;
    fallbackGenre?: string;
    fallbackTitle?: string;
  }
): MusicScore {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const durationSec = clamp(Math.round(options.durationSec || 30), 10, 90);
  const bpm = clamp(
    Math.round(
      options.requestedBpm && Number.isFinite(options.requestedBpm)
        ? options.requestedBpm
        : Number(obj.bpm ?? 92)
    ),
    55,
    170
  );

  const leadCandidate = options.requestedLead || obj.leadInstrument;
  const leadInstrument: MusicLeadInstrument =
    typeof leadCandidate === 'string' && VALID_LEADS.has(leadCandidate as MusicLeadInstrument)
      ? (leadCandidate as MusicLeadInstrument)
      : 'piano';

  const padCandidate = obj.padType;
  const padType: MusicPadType =
    typeof padCandidate === 'string' && VALID_PADS.has(padCandidate as MusicPadType)
      ? (padCandidate as MusicPadType)
      : 'warm';

  const ambienceCandidate = options.requestedAmbience || obj.ambience;
  const ambience: MusicAmbience =
    typeof ambienceCandidate === 'string' && VALID_AMBIENCE.has(ambienceCandidate as MusicAmbience)
      ? (ambienceCandidate as MusicAmbience)
      : 'none';

  const bassCandidate = obj.bassStyle;
  const bassStyle: MusicScore['bassStyle'] =
    typeof bassCandidate === 'string' && VALID_BASS.has(bassCandidate as MusicScore['bassStyle'])
      ? (bassCandidate as MusicScore['bassStyle'])
      : 'sustained';

  const rawSections = Array.isArray(obj.sections)
    ? obj.sections.slice(0, 6).map((s, i) => normalizeSection(s, i))
    : [];
  const baseSections = rawSections.length > 0 ? rawSections : [normalizeSection(null, 0)];

  return {
    title:
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 64)
        : options.fallbackTitle || 'Untitled Composition',
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 260)
        : 'Original AI-composed instrumental arrangement rendered locally in stereo.',
    mood:
      typeof obj.mood === 'string' && obj.mood.trim()
        ? obj.mood.trim().slice(0, 48)
        : options.fallbackMood || 'Cinematic',
    genre:
      typeof obj.genre === 'string' && obj.genre.trim()
        ? obj.genre.trim().slice(0, 48)
        : options.fallbackGenre || 'Ambient',
    keySignature:
      typeof obj.keySignature === 'string' && obj.keySignature.trim()
        ? obj.keySignature.trim().slice(0, 24)
        : 'C Major',
    bpm,
    durationSec,
    leadInstrument,
    padType,
    ambience,
    reverbMix: clamp(Number(obj.reverbMix ?? 0.32), 0, 0.55),
    delayMix: clamp(Number(obj.delayMix ?? 0.18), 0, 0.45),
    brightness: clamp(Number(obj.brightness ?? 0.55), 0.15, 1),
    bassStyle,
    lyrics:
      typeof obj.lyrics === 'string' && obj.lyrics.trim()
        ? obj.lyrics.trim().slice(0, 1200)
        : undefined,
    vocalStyle:
      typeof obj.vocalStyle === 'string' && obj.vocalStyle.trim()
        ? obj.vocalStyle.trim().slice(0, 320)
        : undefined,
    sections: baseSections,
  };
}

/**
 * Expands a score's sections to produce the exact ordered list of bars needed to span durationSec.
 */
export function buildBarTimeline(score: MusicScore): Array<{
  barIndex: number;
  startSec: number;
  barDurationSec: number;
  section: MusicSection;
  bar: MusicChordBar;
  isLastBar: boolean;
}> {
  const barDurationSec = (60 / score.bpm) * 4;
  const totalBars = Math.max(2, Math.ceil(score.durationSec / barDurationSec));

  const flatBars: Array<{ section: MusicSection; bar: MusicChordBar }> = [];
  for (const section of score.sections) {
    for (const bar of section.bars) {
      flatBars.push({ section, bar });
    }
  }
  if (flatBars.length === 0) {
    const fallback = normalizeSection(null, 0);
    flatBars.push({ section: fallback, bar: fallback.bars[0] });
  }

  const timeline: Array<{
    barIndex: number;
    startSec: number;
    barDurationSec: number;
    section: MusicSection;
    bar: MusicChordBar;
    isLastBar: boolean;
  }> = [];

  for (let i = 0; i < totalBars; i++) {
    const startSec = i * barDurationSec;
    if (startSec >= score.durationSec) break;
    // Keep intro/outro anchored when stretching across longer durations
    const mapped =
      i === totalBars - 1 && flatBars.length > 1
        ? flatBars[flatBars.length - 1]
        : flatBars[i % flatBars.length];
    timeline.push({
      barIndex: i,
      startSec,
      barDurationSec,
      section: mapped.section,
      bar: mapped.bar,
      isLastBar: i === totalBars - 1,
    });
  }

  return timeline;
}

export function encodeStereoWavFromChannels(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 44100
): Uint8Array {
  const frameCount = Math.min(left.length, right.length);
  const channels = 2;
  const bytesPerSample = 2;
  const dataLength = frameCount * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const rawL = Number.isFinite(left[i]) ? left[i] : 0;
    const rawR = Number.isFinite(right[i]) ? right[i] : 0;
    // Soft-limit peaks smoothly so stacked stems + vocals never hard-clip into buzzing distortion
    const l = Math.max(-0.99, Math.min(0.99, Math.abs(rawL) > 0.85 ? Math.tanh(rawL) : rawL));
    const r = Math.max(-0.99, Math.min(0.99, Math.abs(rawR) > 0.85 ? Math.tanh(rawR) : rawR));
    view.setInt16(offset, l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), true);
    offset += 4;
  }

  return new Uint8Array(buffer);
}

export function computeWaveformPeaksFromStereo(
  left: Float32Array,
  right: Float32Array,
  bars = 96
): number[] {
  const len = Math.min(left.length, right.length);
  if (len === 0 || bars <= 0) return [];
  const step = Math.max(1, Math.floor(len / bars));
  const raw: number[] = [];
  let maxPeak = 0;

  for (let b = 0; b < bars; b++) {
    const start = b * step;
    const end = Math.min(len, start + step);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const m = (Math.abs(left[i]) + Math.abs(right[i])) * 0.5;
      if (m > peak) peak = m;
    }
    raw.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  const denom = maxPeak > 1e-4 ? maxPeak : 1;
  return raw.map((v) => Number((v / denom).toFixed(3)));
}

export function createDeterministicRng(seed: number): () => number {
  let state = (seed >>> 0) || 0x12345678;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
