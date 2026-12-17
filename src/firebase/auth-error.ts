'use client';

export const AUTH_ERROR_EVENT = 'quimoquiz:auth-error';

export function reportAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(AUTH_ERROR_EVENT, { detail: message }));
  }
}

export function onAuthError(handler: (message: string) => void) {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => handler((event as CustomEvent<string>).detail);
  window.addEventListener(AUTH_ERROR_EVENT, listener);
  return () => window.removeEventListener(AUTH_ERROR_EVENT, listener);
}
