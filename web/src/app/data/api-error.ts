/**
 * Error thrown by the in-browser API. Shaped like Angular's HttpErrorResponse
 * (`status`, `error.message`) so screens handle it the same way.
 */
export class ApiError extends Error {
  readonly error: { message: string };
  constructor(readonly status: number, message: string) {
    super(message);
    this.error = { message };
  }
}

export function errorMessage(err: unknown): string {
  const e = err as { status?: number; error?: { message?: string }; message?: string };
  return e?.error?.message || e?.message || 'Something went wrong. Try again.';
}
