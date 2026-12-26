/**
 * Reads an HTTP fetch response as JSON without throwing cryptic SyntaxError /
 * "pattern" exceptions when a proxy returns HTML or an empty error body.
 */
export async function readJsonSafely<T extends Record<string, unknown> = Record<string, unknown>>(
  response: Response,
  fallbackError: string
): Promise<T> {
  const rawText = await response.text();
  let data: T = {} as T;
  if (rawText) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      throw new Error(
        response.ok
          ? 'The server returned an unexpected response format. Please try again.'
          : `${fallbackError} (HTTP ${response.status})`
      );
    }
  }
  if (!response.ok) {
    const serverErr =
      typeof data.error === 'string' && data.error.trim() ? data.error.trim() : fallbackError;
    throw new Error(serverErr);
  }
  return data;
}

/**
 * Translates cryptic browser exceptions (especially WebKit/Safari's
 * "The string did not match the expected pattern.") into clear, actionable copy.
 */
export function friendlyErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;
  if (/did not match the expected pattern|invalidcharactererror/i.test(raw)) {
    return 'Audio data could not be decoded by this browser. Please try generating again.';
  }
  if (/unexpected token|json parse error/i.test(raw)) {
    return 'The server returned an unexpected response. Please try again.';
  }
  return raw;
}
