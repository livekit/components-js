import { describe, test, expect } from 'vitest';
import * as React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useThread, isUseThreadReturn, type ActiveCall } from './useThread';
import { isUseSessionReturn } from './useSession';
import { configurableSource, fixedSource } from './test-utils';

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

  test('throws a hard error when a fixed token source names no thread', async () => {
    const source = fixedSource(); // a fixed token with no thread baked in
    let caught: Error | undefined;
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(ErrorBoundary, { onError: (e) => (caught = e) }, children);

    renderHook(() => useThread(source, {}), { wrapper });

    await waitFor(() => expect(caught).toBeDefined());
    expect(caught?.message).toMatch(/no thread id/);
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
