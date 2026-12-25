type Result<T> = [T, null] | [null, Error];

// Pass a callback so synchronous throws and rejected SDK calls behave alike.
export async function attempt<T>(run: () => T | PromiseLike<T>): Promise<Result<T>> {
  try {
    return [await run(), null];
  } catch (cause) {
    return [null, cause instanceof Error ? cause : new Error("Operation failed", { cause })];
  }
}

export class HttpError extends Error {
  readonly status: number;

  constructor(response: Response) {
    super(`HTTP ${response.status} ${response.statusText}`.trim());
    this.name = "HttpError";
    this.status = response.status;
  }
}

// Decode JSON by default. Pass a decoder for text, binary, or empty responses.
export function https<T = unknown>(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
  decode: (response: Response) => Promise<T> = response => response.json(),
): Promise<Result<T>> {
  return attempt(async () => {
    const response = await fetch(input, init);
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new HttpError(response);
    }
    return decode(response);
  });
}
