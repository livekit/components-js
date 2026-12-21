import * as React from 'react';

/**
 * Run `onUnmount` once the component has really unmounted.
 *
 * In development, StrictMode runs every effect's cleanup and then its setup again right away, which a
 * plain `useEffect(() => () => onUnmount(), [])` would treat as an unmount. This defers the callback to
 * a microtask and skips it if the effect was set up again in the meantime, so only a real unmount runs
 * it. `onUnmount` is read at unmount time, so it can close over the latest refs.
 *
 * @internal
 */
export function useUnmountEffect(onUnmount: () => void) {
  const onUnmountRef = React.useRef(onUnmount);
  onUnmountRef.current = onUnmount;
  const mountedRef = React.useRef(false);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) {
          onUnmountRef.current();
        }
      });
    };
  }, []);
}
