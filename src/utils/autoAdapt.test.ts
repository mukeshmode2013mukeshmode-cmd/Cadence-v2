import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoStyleDirective,
  buildSentenceDeliveryPlans,
  parseDialogueScript,
  splitIntoSentences,
  toAudioFilename,
} from './autoAdapt.ts';

test('splitIntoSentences strips pause/breath tags and splits cleanly', () => {
  const result = splitIntoSentences('Hello world! [pause 0.5s] Ready to build? <breath> Let us begin.');
  assert.deepEqual(result, ['Hello world!', 'Ready to build?', 'Let us begin.']);
});

test('buildSentenceDeliveryPlans adapts emotion, speed, and pause per sentence', () => {
  const plans = buildSentenceDeliveryPlans(
    'Imagine crossing a canyon. Can a single road survive? Finally, steel cables carry the weight!',
    { basePauseSec: 0.4, energy: 65, pitchExpressiveness: 75 }
  );
  assert.equal(plans.length, 3);
  assert.equal(plans[0].emotion, 'warm');
  assert.equal(plans[1].emotion, 'curious');
  assert.equal(plans[2].emotion, 'excited');
  assert.ok(plans[1].pauseAfterSec > plans[0].pauseAfterSec);
  const directive = buildAutoStyleDirective(plans, 190, 65, 75);
  assert.match(directive, /190 words per minute/);
  assert.match(directive, /Sentence 1 \(warm/);
});

test('parseDialogueScript creates distinct speakers and preserves turn order', () => {
  const parsed = parseDialogueScript(
    'Host: Welcome back to the show!\nGuest: Thanks for having me.\nHost: Let us jump right in.'
  );
  assert.equal(parsed.speakers.length, 2);
  assert.equal(parsed.speakers[0].name, 'Host');
  assert.equal(parsed.speakers[1].name, 'Guest');
  assert.equal(parsed.lines.length, 3);
  assert.equal(parsed.lines[0].speakerId, parsed.speakers[0].id);
  assert.equal(parsed.lines[1].speakerId, parsed.speakers[1].id);
  assert.equal(parsed.lines[2].speakerId, parsed.speakers[0].id);
});

test('toAudioFilename sanitizes titles cleanly for WAV and MP3 exports', () => {
  assert.equal(toAudioFilename('Suspension Bridge — Matched Take!', 'mp3'), 'suspension-bridge-matched-take.mp3');
  assert.equal(toAudioFilename('   ', 'wav'), 'cadence-take.wav');
});
