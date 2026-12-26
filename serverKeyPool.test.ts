import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiKeyPool,
  classifyKeyRotationError,
  loadApiKeysFromEnv,
  loadFishAudioApiKeysFromEnv,
} from './serverKeyPool.ts';

test('loadApiKeysFromEnv collects primary, list, and numbered keys up to 20 uniquely and skips placeholders', () => {
  const env: Record<string, string | undefined> = {
    GEMINI_API_KEY: 'key-primary',
    GEMINI_API_KEYS: ' key-two , key-primary\nkey-three; ',
    GEMINI_API_KEY_2: 'key-two',
    GEMINI_API_KEY_3: 'MY_GEMINI_API_KEY',
    GEMINI_API_KEY_4: 'key-four',
    GEMINI_API_KEY_5: '   ',
  };
  for (let i = 11; i <= 20; i++) {
    env[`GEMINI_API_KEY_${i}`] = `key-${i}`;
  }
  env.GEMINI_API_KEY_21 = 'key-ignored';

  const keys = loadApiKeysFromEnv(env);
  assert.deepEqual(keys, [
    'key-primary',
    'key-two',
    'key-three',
    'key-four',
    'key-11',
    'key-12',
    'key-13',
    'key-14',
    'key-15',
    'key-16',
    'key-17',
    'key-18',
    'key-19',
    'key-20',
  ]);
});

test('loadFishAudioApiKeysFromEnv collects primary, list, and numbered keys uniquely and skips placeholders', () => {
  const keys = loadFishAudioApiKeysFromEnv({
    FISH_AUDIO_API_KEY: 'fish-1',
    FISH_AUDIO_API_KEYS: 'fish-2, fish-1\nMY_FISH_AUDIO_API_KEY;fish-3',
    FISH_AUDIO_API_KEY_2: 'fish-2',
    FISH_AUDIO_API_KEY_4: 'fish-4',
    FISH_AUDIO_API_KEY_10: 'fish-10',
    FISH_AUDIO_API_KEY_11: 'fish-ignored',
  });
  assert.deepEqual(keys, ['fish-1', 'fish-2', 'fish-3', 'fish-4', 'fish-10']);
});

test('classifyKeyRotationError detects rate-limit and auth errors but ignores 400 validation errors', () => {
  assert.equal(classifyKeyRotationError(Object.assign(new Error('Too Many Requests'), { status: 429 })), 'rate_limit');
  assert.equal(classifyKeyRotationError(Object.assign(new Error('Payment Required'), { status: 402 })), 'rate_limit');
  assert.equal(classifyKeyRotationError(new Error('RESOURCE_EXHAUSTED: quota exceeded')), 'rate_limit');
  assert.equal(classifyKeyRotationError(Object.assign(new Error('Unauthorized'), { status: 401 })), 'auth');
  assert.equal(classifyKeyRotationError(Object.assign(new Error('Forbidden'), { status: 403 })), 'auth');
  assert.equal(classifyKeyRotationError(new Error('API_KEY_INVALID')), 'auth');
  assert.equal(classifyKeyRotationError(Object.assign(new Error('Invalid argument'), { status: 400 })), null);
});

test('ApiKeyPool switches immediately to backup key on 429 and keeps using it during cooldown', async () => {
  let clock = 1000;
  const seen: string[] = [];
  const pool = new ApiKeyPool(['k1', 'k2', 'k3'], {
    rateLimitCooldownMs: 60_000,
    now: () => clock,
  });

  const first = await pool.run(async (key) => {
    seen.push(key);
    if (key === 'k1') {
      const err = new Error('RESOURCE_EXHAUSTED');
      (err as { status?: number }).status = 429;
      throw err;
    }
    return `ok:${key}`;
  });
  assert.equal(first, 'ok:k2');
  assert.deepEqual(seen, ['k1', 'k2']);
  assert.equal(pool.getActiveSlot(), 2);

  // Next call starts straight on k2 without wasting a call on cooling k1
  seen.length = 0;
  const second = await pool.run(async (key) => {
    seen.push(key);
    return `ok:${key}`;
  });
  assert.equal(second, 'ok:k2');
  assert.deepEqual(seen, ['k2']);

  // Once cooldown expires, k1 becomes eligible again when k2 hits limit
  clock += 61_000;
  seen.length = 0;
  const third = await pool.run(async (key) => {
    seen.push(key);
    if (key === 'k2' || key === 'k3') {
      throw Object.assign(new Error('quota reached'), { status: 429 });
    }
    return `ok:${key}`;
  });
  assert.equal(third, 'ok:k1');
  assert.deepEqual(seen, ['k2', 'k3', 'k1']);
});

test('ApiKeyPool does not rotate or retry on non-quota errors', async () => {
  const seen: string[] = [];
  const pool = new ApiKeyPool(['k1', 'k2']);
  await assert.rejects(
    pool.run(async (key) => {
      seen.push(key);
      throw Object.assign(new Error('Bad script input'), { status: 400 });
    }),
    /Bad script input/
  );
  assert.deepEqual(seen, ['k1']);
});

test('ApiKeyPool fails cleanly when all keys hit their limit', async () => {
  const pool = new ApiKeyPool(['k1', 'k2'], { rateLimitCooldownMs: 60_000 });
  await assert.rejects(
    pool.run(async () => {
      throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
    }),
    /RESOURCE_EXHAUSTED/
  );
  // Immediately calling again while both keys cool down skips doomed requests and returns 429
  let invoked = false;
  await assert.rejects(
    pool.run(async () => {
      invoked = true;
      return 'nope';
    }),
    /All 2 configured API keys/
  );
  assert.equal(invoked, false);
});

test('ApiKeyPool isolates 429 cooldowns per model bucket', async () => {
  const pool = new ApiKeyPool(['k1'], { rateLimitCooldownMs: 60_000 });
  await assert.rejects(
    pool.run(async () => {
      throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
    }, 'gemini-3.8-flash-tts'),
    /RESOURCE_EXHAUSTED/
  );
  // Different model bucket on the same key must still execute cleanly
  const otherModel = await pool.run(async (key) => `ok:${key}`, 'gemini-3.5-flash-lite');
  assert.equal(otherModel, 'ok:k1');
});
