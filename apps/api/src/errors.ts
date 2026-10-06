/** Expected, client-safe failure. The message is intentionally written for API consumers. */
export class HttpError extends Error {
  constructor(public readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 503, message: string, public readonly code?: string, public readonly headers?: Record<string, string>) {
    super(message);
    this.name = 'HttpError';
  }
}
