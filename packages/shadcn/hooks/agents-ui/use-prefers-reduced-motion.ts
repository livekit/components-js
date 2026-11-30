import { useSyncExternalStore } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function getMediaQueryList(): MediaQueryList | undefined {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

function subscribe(onChange: () => void) {
  const mediaQueryList = getMediaQueryList();
  mediaQueryList?.addEventListener('change', onChange);
  return () => mediaQueryList?.removeEventListener('change', onChange);
}

function getSnapshot() {
  return getMediaQueryList()?.matches ?? false;
}

// The server can't know the user's preference. Hydration renders with `false` too, so the server
// markup and the first client render match; React then re-renders with the real value.
function getServerSnapshot() {
  return false;
}

/**
 * Returns `true` when the user asks for less motion with `prefers-reduced-motion: reduce`.
 * Updates when the preference changes.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
