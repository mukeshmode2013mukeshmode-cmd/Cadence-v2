import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_VOICE_IDS,
  OFFICIAL_GEMINI_VOICES,
  VOICE_CATALOG,
  VOICE_CATEGORIES,
  resolveVoiceConfig,
} from './voices';

test('voice catalog contains exactly 55 unique voices (5 original + 50 added)', () => {
  assert.equal(VOICE_CATALOG.length, 55);
  assert.equal(ALLOWED_VOICE_IDS.size, 55);

  const ids = VOICE_CATALOG.map((v) => v.id);
  assert.equal(new Set(ids).size, 55);

  const core = VOICE_CATALOG.filter((v) => v.tier === 'core');
  const gemini = VOICE_CATALOG.filter((v) => v.tier === 'gemini');
  const persona = VOICE_CATALOG.filter((v) => v.tier === 'persona');
  assert.equal(core.length, 5);
  assert.equal(gemini.length, 25);
  assert.equal(persona.length, 25);
});

test('every voice maps to a valid official Gemini engine voice and category', () => {
  const validEngines = new Set<string>(OFFICIAL_GEMINI_VOICES);
  const validCategories = new Set<string>(VOICE_CATEGORIES.filter((c) => c !== 'All'));

  for (const voice of VOICE_CATALOG) {
    assert.ok(validEngines.has(voice.engineVoice), `Invalid engineVoice for ${voice.id}`);
    assert.ok(validCategories.has(voice.category), `Invalid category for ${voice.id}`);
    assert.ok(voice.register.length > 0, `Missing register for ${voice.id}`);
    assert.ok(voice.orbGradient.includes('from-'), `Missing orb gradient for ${voice.id}`);
    if (voice.tier === 'persona') {
      assert.ok(voice.styleHint && voice.styleHint.length > 10, `Missing styleHint for ${voice.id}`);
    }
  }
});

test('resolveVoiceConfig returns exact entry or falls back cleanly to Charon', () => {
  assert.equal(resolveVoiceConfig('Aoede').engineVoice, 'Aoede');
  assert.equal(resolveVoiceConfig('Atlas').engineVoice, 'Orus');
  assert.ok(resolveVoiceConfig('Atlas').styleHint?.includes('documentary'));
  assert.equal(resolveVoiceConfig('nonexistent-voice').id, 'Charon');
  assert.equal(resolveVoiceConfig(undefined).id, 'Charon');
});
