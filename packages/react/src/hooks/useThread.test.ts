import { describe, test, expect } from 'vitest';
import * as React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { TokenSource } from 'livekit-client';
import { useThread, isUseThreadReturn, type ActiveCall } from './useThread';
import { isUseSessionReturn } from './useSession';
import { configurableSource, fixedSource, echoThreadSource } from './test-utils';

/** Records the first error a child render throws, so an async render-throw can be asserted. */
class ErrorBoundary extends React.Component<
  { onError: (error: Error) => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error) {
    this.props.onError(error);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

describe('useThread', () => {
  test('with no threadId it settles to ready and exposes a store + transport', async () => {
    // A configurable source whose token names no thread: `useThread` decodes it and stays ready.
    const source = configurableSource();
    const { result } = renderHook(() => useThread(source, {}));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBeNull();
    expect(result.current.textTransport).toBeDefined();
    expect(result.current.internal.messageStore).toBeDefined();
    // The thread always exposes a canonical (placeholder) room and an idle text-agent state.
    expect(result.current.internal.room).toBeDefined();
    expect(result.current.internal.textAgentState).toBe('idle');
    expect(typeof result.current.internal.setTextAgentState).toBe('function');
    expect(result.current.internal.activeCall).toBeNull();
    expect(typeof result.current.internal.registerCall).toBe('function');
  });

  test('registerCall updates the active call exposed on internal', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => useThread(source, {}));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const fakeCall = {
      connectionState: 'disconnected',
      internal: {},
    } as unknown as ActiveCall;

    act(() => result.current.internal.registerCall(fakeCall));
    expect(result.current.internal.activeCall).toBe(fakeCall);

    act(() => result.current.internal.registerCall(null));
    expect(result.current.internal.activeCall).toBeNull();
  });

  test('setTextAgentState updates the shared text-agent state on internal', async () => {
    const source = configurableSource();
    const { result } = renderHook(() => useThread(source, {}));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.internal.textAgentState).toBe('idle');
    act(() => result.current.internal.setTextAgentState('task-submitted'));
    expect(result.current.internal.textAgentState).toBe('task-submitted');
    act(() => result.current.internal.setTextAgentState('task-working'));
    expect(result.current.internal.textAgentState).toBe('task-working');
    act(() => result.current.internal.setTextAgentState('idle'));
    expect(result.current.internal.textAgentState).toBe('idle');
  });

  test('resolves the thread id by decoding the issued token (loading → ready)', async () => {
    const source = fixedSource('AT_resume');
    const { result } = renderHook(() => useThread(source, {}));

    // Before the eager token fetch/decode resolves, the thread is loading with no id yet.
    expect(result.current.status).toBe('loading');
    expect(result.current.threadId).toBeNull();

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBe('AT_resume');
  });

  test('a fixed token source that names no thread settles to status error (not a render throw)', async () => {
    const source = fixedSource(); // a fixed token with no thread baked in
    let caught: Error | undefined;
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(ErrorBoundary, { onError: (e) => (caught = e) }, children);

    const { result } = renderHook(() => useThread(source, {}), { wrapper });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.status === 'error' && result.current.error?.message).toMatch(
      /no thread id/,
    );
    // It did not blank the page via a render throw.
    expect(caught).toBeUndefined();
  });

  test('a rejected token source settles to status error instead of throwing during render', async () => {
    // e.g. the page server refusing a saved thread that isn't this browser's (or is gone).
    const source = TokenSource.custom(async () => {
      throw new Error('thread refused');
    });
    let caught: Error | undefined;
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(ErrorBoundary, { onError: (e) => (caught = e) }, children);

    const { result } = renderHook(() => useThread(source, {}), { wrapper });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.status === 'error' && result.current.error?.message).toBe(
      'thread refused',
    );
    expect(caught).toBeUndefined();
    // The hook still returns its stable surface, so the app can recover rather than crash.
    expect(result.current.textTransport).toBeDefined();
    expect(result.current.internal.messageStore).toBeDefined();
  });
});

describe('thread/session type guards', () => {
  const threadish = { status: 'ready', textTransport: {}, internal: {} };
  const sessionish = { room: {}, connectionState: 'disconnected', internal: {} };

  test('isUseThreadReturn matches a thread and rejects a session', () => {
    expect(isUseThreadReturn(threadish)).toBe(true);
    expect(isUseThreadReturn(sessionish)).toBe(false); // has a room
    expect(isUseThreadReturn(undefined)).toBe(false);
    expect(isUseThreadReturn({})).toBe(false);
  });

  test('isUseSessionReturn matches a session and rejects a thread', () => {
    expect(isUseSessionReturn(sessionish)).toBe(true);
    expect(isUseSessionReturn(threadish)).toBe(false); // no room/connectionState
    expect(isUseSessionReturn(undefined)).toBe(false);
  });
});

describe('useThread thread-switch cancellation', () => {
  test('switching the threadId option aborts the action signal and clears the queued sends', async () => {
    // `echoThreadSource` mints a token naming the requested thread, so `threadId` follows the option.
    const source = echoThreadSource();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string }) => useThread(source, { threadId }),
      { initialProps: { threadId: 'AT_B' } },
    );
    await waitFor(() => expect(result.current.threadId).toBe('AT_B'));

    const signalB = result.current.internal.getThreadActionSignal();
    // Put a pending send in the shared queue (attach the rejection handler up front).
    let queued!: Promise<unknown>;
    act(() => {
      queued =
        result.current.internal.messageStore.enqueueSend('pending on B').internal.completionFuture
          .promise;
    });
    const rejection = expect(queued).rejects.toMatchObject({
      name: 'ThreadMessageSendError',
      reason: 'thread-switched',
    });
    expect(result.current.internal.messageStore.queuedSends).toHaveLength(1);
    expect(signalB.aborted).toBe(false);

    // Navigate to C.
    rerender({ threadId: 'AT_C' });
    await waitFor(() => expect(result.current.threadId).toBe('AT_C'));

    // B's action signal is aborted and the queue is cleared (the pending send rejected).
    expect(signalB.aborted).toBe(true);
    expect(result.current.internal.messageStore.queuedSends).toEqual([]);
    await rejection;
  });

  test('a stable thread (no option change) keeps its action signal — the create flow is not canceled', async () => {
    // No `threadId` option: a new thread whose id resolves/creates without a navigation. The reset is
    // keyed on the token inputs, not on `threadId` state, so it must not fire here.
    const source = configurableSource();
    const { result, rerender } = renderHook(() => useThread(source, {}));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const signal = result.current.internal.getThreadActionSignal();
    rerender();
    rerender();
    expect(signal.aborted).toBe(false);
    expect(result.current.internal.messageStore.queuedSends).toEqual([]);
  });
});
