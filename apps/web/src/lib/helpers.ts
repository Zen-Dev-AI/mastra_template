/**
 * Turns anything thrown or reported as an error (an Error, a string, or a
 * Standard Schema issue from TanStack Form) into a message for display.
 */
export function getErrorMessage(
  error: unknown,
  fallback = 'Something went wrong',
): string {
  if (typeof error === 'string') {
    return error;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return fallback;
}

/** True when an error carries an HTTP `status` (ky and the Mastra client both do). */
export function hasHttpStatus(error: unknown, status: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === status
  );
}

const BROWSER_USER_ID_KEY = 'zen-dev:user-id';

/**
 * A stable anonymous id for this browser, used as the Mastra memory resource
 * (the "user") until the app has real authentication.
 */
export function getBrowserUserId(): string {
  let id = localStorage.getItem(BROWSER_USER_ID_KEY);
  if (!id) {
    id = `browser-${crypto.randomUUID()}`;
    localStorage.setItem(BROWSER_USER_ID_KEY, id);
  }
  return id;
}
