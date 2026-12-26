import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBarTimeline,
  computeWaveformPeaksFromStereo,
  encodeStereoWavFromChannels,
  normalizeMusicScore,
  noteToFrequency,
  noteToMidi,
} from './musicTheory.ts';

test('noteToMidi and noteToFrequency convert pitch notation accurately', () => {
  assert.equal(noteToMidi('A4'), 69);
  assert.equal(noteToMidi('C4'), 60);
  assert.equal(noteToMidi('F#3'), 54);
  assert.equal(noteToMidi('Bb2'), 46);
  assert.equal(noteToMidi('invalid'), null);
  assert.ok(Math.abs((noteToFrequency('A4') ?? 0) - 440) < 0.001);
  assert.ok(Math.abs((noteToFrequency('A5') ?? 0) - 880) < 0.001);
});

test('normalizeMusicScore clamps unsafe values and respects user overrides', () => {
  const score = normalizeMusicScore(
    {
      title: 'Midnight Rain',
      bpm: 400,
      reverbMix: 5,
      leadInstrument: 'kazoo',
      ambience: 'invalid',
      sections: [
        {
          name: 'Intro',
          kickSteps: [-2, 0, 8, 8, 22],
          bars: [
            {
              name: 'Am7',
              padNotes: ['A3', 'nope', 'C4', 'E4'],
              bassNote: 'bad',
              melodyNotes: [{ note: 'G4', beat: 9, duration: 0.01, velocity: 4 }],
            },
          ],
        },
      ],
    },
    {
      durationSec: 30,
      requestedBpm: 88,
      requestedLead: 'bell',
      requestedAmbience: 'rain',
    }
  );

  assert.equal(score.bpm, 88);
  assert.equal(score.leadInstrument, 'bell');
  assert.equal(score.ambience, 'rain');
  assert.equal(score.reverbMix, 0.55);
  assert.deepEqual(score.sections[0].kickSteps, [0, 8]);
  assert.deepEqual(score.sections[0].bars[0].padNotes, ['A3', 'C4', 'E4']);
  assert.equal(score.sections[0].bars[0].bassNote, 'C2');
  assert.equal(score.sections[0].bars[0].melodyNotes[0].beat, 3.75);
  assert.equal(score.sections[0].bars[0].melodyNotes[0].velocity, 1);
});

test('normalizeMusicScore scales 0-100/MIDI velocities and lifts sub-octave bass notes', () => {
  const score = normalizeMusicScore(
    {
      sections: [
        {
          name: 'Verse',
          bars: [
            {
              name: 'C',
              padNotes: ['C3', 'E3', 'G3'],
              bassNote: 'C1',
              melodyNotes: [
                { note: 'E4', beat: 0, duration: 1, velocity: 65 },
                { note: 'G4', beat: 1, duration: 1, velocity: 120 },
              ],
            },
            {
              name: 'Am',
              padNotes: ['A3', 'C4', 'E4'],
              bassNote: 'A1',
              melodyNotes: [{ note: 'A4', beat: 0, duration: 1, velocity: 78 }],
            },
          ],
        },
      ],
    },
    { durationSec: 20 }
  );

  assert.equal(score.sections[0].bars[0].bassNote, 'C2');
  assert.equal(score.sections[0].bars[0].melodyNotes[0].velocity, 0.65);
  assert.ok(Math.abs(score.sections[0].bars[0].melodyNotes[1].velocity - 120 / 127) < 0.001);
  assert.equal(score.sections[0].bars[1].bassNote, 'A2');
  assert.equal(score.sections[0].bars[1].melodyNotes[0].velocity, 0.78);
});

test('buildBarTimeline fills requested duration and marks final bar', () => {
  const score = normalizeMusicScore({}, { durationSec: 20, requestedBpm: 120 });
  const timeline = buildBarTimeline(score);
  assert.equal(timeline.length, 10);
  assert.equal(timeline[0].startSec, 0);
  assert.equal(timeline[timeline.length - 1].isLastBar, true);
});

test('encodeStereoWavFromChannels writes a valid 44.1kHz stereo PCM header and waveform peaks', () => {
  const sampleRate = 44100;
  const left = new Float32Array(sampleRate / 10);
  const right = new Float32Array(sampleRate / 10);
  for (let i = 0; i < left.length; i++) {
    left[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
    right[i] = Math.cos((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
  }

  const wav = encodeStereoWavFromChannels(left, right, sampleRate);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  const view = new DataView(wav.buffer);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), sampleRate);
  assert.equal(wav.byteLength, 44 + left.length * 4);

  const peaks = computeWaveformPeaksFromStereo(left, right, 24);
  assert.equal(peaks.length, 24);
  assert.ok(peaks.every((p) => p >= 0 && p <= 1));
});
