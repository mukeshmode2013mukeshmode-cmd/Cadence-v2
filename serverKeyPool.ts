export interface KeyPoolOptions {
  rateLimitCooldownMs?: number;
  authErrorCooldownMs?: number;
  now?: () => number;
}

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const DEFAULT_AUTH_ERROR_COOLDOWN_MS = 5 * 60_000;

function isUsableKey(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === 'MY_GEMINI_API_KEY') return false;
  return true;
}

/**
 * Collects unique Gemini API keys strictly from server-side environment variables:
 * GEMINI_API_KEY, comma/newline-separated GEMINI_API_KEYS, and GEMINI_API_KEY_2..20.
 */
export function loadApiKeysFromEnv(env: Record<string, string | undefined>): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];

  const add = (candidate: string | undefined) => {
    if (!isUsableKey(candidate)) return;
    const cleaned = candidate.trim();
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      keys.push(cleaned);
    }
  };

  add(env.GEMINI_API_KEY);

  if (env.GEMINI_API_KEYS) {
    for (const part of env.GEMINI_API_KEYS.split(/[,\n;]+/)) {
      add(part);
    }
  }

  for (let i = 2; i <= 20; i++) {
    add(env[`GEMINI_API_KEY_${i}`]);
  }

  return keys;
}

/**
 * Collects unique Fish Audio API keys strictly from server-side environment variables:
 * FISH_AUDIO_API_KEY, comma/newline-separated FISH_AUDIO_API_KEYS, and FISH_AUDIO_API_KEY_2..10.
 */
export function loadFishAudioApiKeysFromEnv(env: Record<string, string | undefined>): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];

  const add = (candidate: string | undefined) => {
    if (!isUsableKey(candidate)) return;
    const cleaned = candidate.trim();
    if (cleaned === 'MY_FISH_AUDIO_API_KEY') return;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      keys.push(cleaned);
    }
  };

  add(env.FISH_AUDIO_API_KEY);

  if (env.FISH_AUDIO_API_KEYS) {
    for (const part of env.FISH_AUDIO_API_KEYS.split(/[,\n;]+/)) {
      add(part);
    }
  }

  for (let i = 2; i <= 10; i++) {
    add(env[`FISH_AUDIO_API_KEY_${i}`]);
  }

  return keys;
}

export function classifyKeyRotationError(error: unknown): 'rate_limit' | 'auth' | null {
  const raw = error instanceof Error ? error.message : String(error);
  const upper = raw.toUpperCase();
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;

  if (
    status === 429 ||
    status === 402 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('RATE_LIMIT') ||
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA') ||
    upper.includes('INSUFFICIENT CREDIT') ||
    upper.includes('PAYMENT REQUIRED')
  ) {
    return 'rate_limit';
  }

  if (
    status === 401 ||
    status === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('INVALID API KEY') ||
    upper.includes('UNAUTHORIZED') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('API KEY EXPIRED')
  ) {
    return 'auth';
  }

  return null;
}

export class ApiKeyPool {
  private readonly keys: string[];
  private readonly cooldowns = new Map<string, number[]>();
  private readonly rateLimitCooldownMs: number;
  private readonly authErrorCooldownMs: number;
  private readonly now: () => number;
  private activeIndex = 0;

  constructor(keys: string[], options: KeyPoolOptions = {}) {
    this.keys = [...keys];
    this.rateLimitCooldownMs = options.rateLimitCooldownMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
    this.authErrorCooldownMs = options.authErrorCooldownMs ?? DEFAULT_AUTH_ERROR_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.keys.length;
  }

  getActiveSlot(): number {
    return this.keys.length > 0 ? this.activeIndex + 1 : 0;
  }

  private getBucketCooldowns(bucket: string): number[] {
    let arr = this.cooldowns.get(bucket);
    if (!arr) {
      arr = this.keys.map(() => 0);
      this.cooldowns.set(bucket, arr);
    }
    return arr;
  }

  private getAttemptOrder(timestamp: number, bucket: string): number[] {
    const bucketCooldowns = this.getBucketCooldowns(bucket);
    const order: number[] = [];
    for (let offset = 0; offset < this.keys.length; offset++) {
      const idx = (this.activeIndex + offset) % this.keys.length;
      if (bucketCooldowns[idx] <= timestamp) {
        order.push(idx);
      }
    }
    return order;
  }

  /**
   * Executes an async Gemini API call, immediately rotating to the next healthy key
   * whenever a rate-limit, quota, or key-auth error occurs.
   * Cooldowns are tracked per model bucket so a 429 on one model does not block others.
   */
  async run<T>(
    operation: (apiKey: string, slot: number) => Promise<T>,
    bucket = 'default'
  ): Promise<T> {
    if (this.keys.length === 0) {
      throw new Error('No GEMINI_API_KEY is configured on the server. Add one in Settings > Secrets.');
    }

    const timestamp = this.now();
    const attemptOrder = this.getAttemptOrder(timestamp, bucket);

    if (attemptOrder.length === 0) {
      const err = new Error(
        this.keys.length === 1
          ? 'RESOURCE_EXHAUSTED: Rate limit or quota reached on the configured key.'
          : `RESOURCE_EXHAUSTED: All ${this.keys.length} configured API keys have temporarily hit their rate limit or quota.`
      );
      (err as { status?: number }).status = 429;
      throw err;
    }

    const bucketCooldowns = this.getBucketCooldowns(bucket);
    let lastError: unknown;
    for (const idx of attemptOrder) {
      try {
        const result = await operation(this.keys[idx], idx + 1);
        this.activeIndex = idx;
        return result;
      } catch (error) {
        lastError = error;
        const kind = classifyKeyRotationError(error);
        if (!kind) {
          throw error;
        }
        const cooldown = kind === 'auth' ? this.authErrorCooldownMs : this.rateLimitCooldownMs;
        if (kind === 'auth') {
          // Auth errors affect the key across every model bucket
          for (let i = 0; i < this.keys.length; i++) {
            if (i === idx) {
              bucketCooldowns[i] = this.now() + cooldown;
            }
          }
          for (const [, arr] of this.cooldowns) {
            arr[idx] = this.now() + cooldown;
          }
        } else {
          bucketCooldowns[idx] = this.now() + cooldown;
        }
        this.activeIndex = (idx + 1) % this.keys.length;
      }
    }

    throw lastError;
  }
}
