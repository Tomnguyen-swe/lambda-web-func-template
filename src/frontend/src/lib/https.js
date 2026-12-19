// Match the backend tuple convention, including synchronous browser API errors.
export async function attempt(run) {
  try {
    return [await run(), null];
  } catch (cause) {
    return [null, cause instanceof Error ? cause : new Error('Operation failed', { cause })];
  }
}

export class HttpError extends Error {
  constructor(response) {
    super(`HTTP ${response.status} ${response.statusText}`.trim());
    this.name = 'HttpError';
    this.status = response.status;
  }
}

export function https(input, init, decode = response => response.json()) {
  return attempt(async () => {
    const response = await fetch(input, init);
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new HttpError(response);
    }
    return decode(response);
  });
}
