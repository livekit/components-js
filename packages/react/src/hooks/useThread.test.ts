import { describe, test, expect } from 'vitest';
import * as React from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { TokenSource, type TokenSourceConfigurable, type TokenSourceFixed } from 'livekit-client';
import {
  useThread,
  isUseThreadReturn,
  ThreadError,
  ThreadErrorReason,
  type UseThreadReturn,
} from './useThread';
import { TokenFetchTimeoutError } from './useThreadTokenSourceFetch';
import { A2ATransport, A2ATransportErrorReason } from '../a2a-transport/A2ATransport';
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
  test('with no threadId it settles to ready and exposes a transport', async () => {
    // A configurable source whose token names no thread: `useThread` decodes it and stays ready.
    const source = configurableSource();
    const { result } = renderHook(() => useThread(source, {}));

    // It settles to ready with no thread yet.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBeNull();
    // `ready` comes with a transport, and `getTransport` resolves to that same instance.
    expect(result.current.a2aTransport).toBeInstanceOf(A2ATransport);
    expect(result.current.internal.tokenSource).toBe(source);
    expect(typeof result.current.internal.getThreadActionSignal).toBe('function');
    expect(await result.current.internal.getTransport()).toBe(result.current.a2aTransport);
  });

  test('internal.getTransport resolves with the transport even when called before it is built', async () => {
    // Mount a thread on a fixed token.
    const source = fixedSource('AT_resume');
    const { result } = renderHook(() => useThread(source, {}));

    // Ask for the transport during the initial loading window, before the async build has published it.
    const pending = result.current.internal.getTransport();

    // Once the thread is ready, the early call resolves with the transport it exposes.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const transport = await pending;
    expect(transport).toBeInstanceOf(A2ATransport);
    expect(transport).toBe(result.current.a2aTransport);
  });

  test('resolves the thread id by decoding the issued token (loading → ready)', async () => {
    const source = fixedSource('AT_resume');
    const { result } = renderHook(() => useThread(source, {}));

    // Before the eager token fetch/decode resolves, the thread is loading with no id yet.
    expect(result.current.status).toBe('loading');
    expect(result.current.threadId).toBeNull();

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBe('AT_resume');
    // The transport is on the resumed thread too, so its sends and history reads carry it.
    expect(result.current.a2aTransport?.threadId).toBe('AT_resume');
  });

  test('a fixed token source that names no thread settles to status error (not a render throw)', async () => {
    const source = fixedSource(); // a fixed token with no thread baked in
    let caught: Error | undefined;
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(ErrorBoundary, { onError: (e) => (caught = e) }, children);

    const { result } = renderHook(() => useThread(source, {}), { wrapper });

    await waitFor(() => expect(result.current.status).toBe('error'));
    // The error says why, as a reason a caller can check rather than only a message.
    expect(result.current.error).toBeInstanceOf(ThreadError);
    expect((result.current.error as ThreadError).reason).toBe(
      ThreadErrorReason.NoThreadInFixedToken,
    );
    expect(result.current.error?.message).toMatch(/no thread id/);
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

    // The error says the credentials failed, and carries the token source's error as its cause.
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(ThreadError);
    expect(result.current.error?.reason).toBe(ThreadErrorReason.CredentialsFailed);
    expect(result.current.error?.cause).toMatchObject({
      reason: A2ATransportErrorReason.CredentialsFailed,
      cause: { message: 'thread refused' },
    });
    expect(caught).toBeUndefined();
    // There is no transport, but the hook still returns its stable surface (`internal`), so the app
    // can recover rather than crash.
    expect(result.current.a2aTransport).toBeNull();
    expect(typeof result.current.internal.getTransport).toBe('function');
  });

  test('a token source that times out settles to status error with reason TokenFetchTimedOut', async () => {
    // Stand in for a token fetch that ran out of time.
    const timeout = new TokenFetchTimeoutError(15_000);
    const source = TokenSource.custom(async () => {
      throw timeout;
    });
    const { result } = renderHook(() => useThread(source, {}));

    // The error says the fetch timed out, and carries the timeout as its cause.
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(ThreadError);
    expect(result.current.error?.reason).toBe(ThreadErrorReason.TokenFetchTimedOut);
    expect(result.current.error?.cause?.cause).toBe(timeout);
  });
});

describe('thread type guard', () => {
  test('isUseThreadReturn matches a thread and rejects a session-shaped value', () => {
    const threadish = { status: 'ready', a2aTransport: {}, internal: {} };
    const sessionish = { room: {}, connectionState: 'disconnected', internal: {} };
    expect(isUseThreadReturn(threadish)).toBe(true);
    expect(isUseThreadReturn(sessionish)).toBe(false); // has a room
    expect(isUseThreadReturn(undefined)).toBe(false);
    expect(isUseThreadReturn({})).toBe(false);
  });
});

describe('useThread thread-switch cancellation', () => {
  test('switching the threadId option aborts the action signal', async () => {
    // `echoThreadSource` mints a token naming the requested thread, so `threadId` follows the option.
    const source = echoThreadSource();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string }) => useThread(source, { threadId }),
      { initialProps: { threadId: 'AT_B' } },
    );
    await waitFor(() => expect(result.current.threadId).toBe('AT_B'));

    const signalB = result.current.internal.getThreadActionSignal();
    expect(signalB.aborted).toBe(false);

    // Navigate to C.
    rerender({ threadId: 'AT_C' });
    await waitFor(() => expect(result.current.threadId).toBe('AT_C'));

    // B's action signal is aborted as a cancellation, and a fresh one is handed out for C.
    expect(signalB.aborted).toBe(true);
    expect(signalB.reason).toBeInstanceOf(ThreadError);
    expect((signalB.reason as ThreadError).reason).toBe(ThreadErrorReason.Aborted);
    expect(result.current.internal.getThreadActionSignal().aborted).toBe(false);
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
  });

  test('changing another fetch option (participantIdentity) aborts the action signal', async () => {
    const source = configurableSource();
    const { result, rerender } = renderHook(
      ({ participantIdentity }: { participantIdentity: string }) =>
        useThread(source, { participantIdentity }),
      { initialProps: { participantIdentity: 'A' } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const signalA = result.current.internal.getThreadActionSignal();

    // A re-minted token can name another thread: this is a new conversation.
    rerender({ participantIdentity: 'B' });
    await waitFor(() => expect(signalA.aborted).toBe(true));
    expect(result.current.internal.getThreadActionSignal().aborted).toBe(false);
  });

  test('requesting the thread the first send just created (promotion) keeps the action signal', async () => {
    const source = echoThreadSource();
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId?: string }) => useThread(source, { threadId }),
      { initialProps: {} as { threadId?: string } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const signal = result.current.internal.getThreadActionSignal();

    // The first send creates AT_new; the app then asks for that same thread.
    act(() => {
      result.current.a2aTransport!.emit('threadStarted', 'AT_new');
    });
    expect(result.current.threadId).toBe('AT_new');
    rerender({ threadId: 'AT_new' });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(signal.aborted).toBe(false);
    expect(result.current.threadId).toBe('AT_new');
  });

  test('switching to a source for a new conversation forgets the old thread id', async () => {
    const { result, rerender } = renderHook(
      ({ source }: { source: TokenSourceFixed | TokenSourceConfigurable }) => useThread(source, {}),
      {
        initialProps: {
          source: fixedSource('AT_old') as TokenSourceFixed | TokenSourceConfigurable,
        },
      },
    );
    await waitFor(() => expect(result.current.threadId).toBe('AT_old'));

    // The new source's token names no thread: a new conversation, not a continuation of AT_old.
    rerender({ source: configurableSource() });
    expect(result.current.threadId).toBeNull();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.threadId).toBeNull();
    expect(result.current.a2aTransport?.threadId).toBeUndefined();
  });

  test("StrictMode's effect replay is not treated as a thread switch", async () => {
    // StrictMode runs every effect's cleanup and setup a second time on mount. A child that captures
    // the action signal in its (replayed) effect must not have it aborted by the parent's replay.
    const captured: AbortSignal[] = [];
    function Child({ thread }: { thread: UseThreadReturn }) {
      React.useEffect(() => {
        captured.push(thread.internal.getThreadActionSignal());
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    }
    const source = configurableSource();
    function Page() {
      const thread = useThread(source, {});
      return React.createElement(Child, { thread });
    }

    render(React.createElement(React.StrictMode, null, React.createElement(Page)));
    await waitFor(() => expect(captured.length).toBe(2));
    // Let any deferred cleanup run.
    await act(async () => {});
    expect(captured.at(-1)!.aborted).toBe(false);
  });

  test('unmounting aborts the action signal', async () => {
    const source = configurableSource();
    const { result, unmount } = renderHook(() => useThread(source, {}));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const signal = result.current.internal.getThreadActionSignal();

    unmount();
    await waitFor(() => expect(signal.aborted).toBe(true));
    // It is aborted as a cancellation, not a failure.
    expect(signal.reason).toBeInstanceOf(ThreadError);
    expect((signal.reason as ThreadError).reason).toBe(ThreadErrorReason.Aborted);
  });

  test("a child effect never sees the previous thread's transport after a switch", async () => {
    // React runs a child's effects before its parent's, so a child reacting to the new thread id runs
    // before useThread's own effect starts the new thread's transport build.
    const renders: Array<{ threadId: string | null; status: string; transportThread?: string }> =
      [];
    const effects: Array<{ threadId: string | null; transportThread?: string }> = [];
    function Child({ thread }: { thread: UseThreadReturn }) {
      renders.push({
        threadId: thread.threadId,
        status: thread.status,
        transportThread: thread.a2aTransport?.threadId,
      });
      React.useEffect(() => {
        void thread.internal
          .getTransport()
          .then((transport) =>
            effects.push({ threadId: thread.threadId, transportThread: transport.threadId }),
          );
      }, [thread.threadId]);
      return null;
    }
    const source = echoThreadSource();
    function Page({ threadId }: { threadId: string }) {
      const thread = useThread(source, { threadId, textEndpoint: 'chat' });
      return React.createElement(Child, { thread });
    }

    const { rerender } = render(React.createElement(Page, { threadId: 'AT_A' }));
    await waitFor(() => expect(renders.at(-1)?.status).toBe('ready'));
    await act(async () => rerender(React.createElement(Page, { threadId: 'AT_B' })));
    await waitFor(() => expect(effects.some((e) => e.threadId === 'AT_B')).toBe(true));
    await waitFor(() => expect(renders.at(-1)?.status).toBe('ready'));

    // Every ready render paired a thread with its own transport, and both threads got one...
    const readyPairs = new Set(
      renders
        .filter((r) => r.status === 'ready')
        .map((r) => `${r.threadId} -> ${r.transportThread}`),
    );
    expect(readyPairs).toStrictEqual(new Set(['AT_A -> AT_A', 'AT_B -> AT_B']));
    // ...and the child effect for thread B got thread B's transport.
    expect(effects).toStrictEqual([
      { threadId: 'AT_A', transportThread: 'AT_A' },
      { threadId: 'AT_B', transportThread: 'AT_B' },
    ]);
  });
});
