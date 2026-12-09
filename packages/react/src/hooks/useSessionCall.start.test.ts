import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { ConnectionState, Room, RoomEvent } from 'livekit-client';

import { useThread } from './useThread';
import { useSession } from './useSession';
import { configurableSource } from './test-utils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A room whose connect() and disconnect() change state the way a real one does, without a server. */
function fakeRoom() {
  const room = new Room();
  const setState = (state: ConnectionState) => {
    room.state = state;
    room.emit(RoomEvent.ConnectionStateChanged, state);
  };
  vi.spyOn(room, 'prepareConnection').mockResolvedValue(undefined);
  vi.spyOn(room, 'connect').mockImplementation(async () => {
    setState(ConnectionState.Connecting);
    setState(ConnectionState.Connected);
  });
  const disconnect = vi.spyOn(room, 'disconnect').mockImplementation(async () => {
    if (room.state === ConnectionState.Disconnected) {
      return;
    }
    setState(ConnectionState.Disconnected);
    room.emit(RoomEvent.Disconnected);
  });
  return { room, disconnect };
}

/** A thread and a call on it. The token from `configurableSource` dispatches an agent. */
async function renderCall(room: Room, agentConnectTimeoutMilliseconds: number) {
  const source = configurableSource();
  const rendered = renderHook(() => {
    const thread = useThread(source, {});
    const session = useSession(thread, { room, agentConnectTimeoutMilliseconds });
    return { thread, session };
  });
  await act(async () => {}); // flush the thread's eager token decode
  return rendered;
}

/** Starts the call, marking its promise handled: it may reject before an assertion attaches. */
function start(session: ReturnType<typeof useSession>) {
  let started!: Promise<void>;
  act(() => {
    started = session.start({ tracks: {} });
    started.catch(() => {});
  });
  return started;
}

describe('useSessionCall start when the agent does not connect', () => {
  test('rejects with the failure reason and disconnects when the agent times out', async () => {
    const { room, disconnect } = fakeRoom();
    const { result } = await renderCall(room, 20);

    const started = start(result.current.session);

    await expect(started).rejects.toThrow('Agent did not join the room.');
    expect(disconnect).toHaveBeenCalled();
    expect(room.state).toBe(ConnectionState.Disconnected);
  });

  test('rejects with an AbortError when the call is ended before the agent joins', async () => {
    const { room } = fakeRoom();
    const { result } = await renderCall(room, 60_000);

    const started = start(result.current.session);
    await waitFor(() => expect(result.current.session.isConnected).toBe(true));
    await act(() => result.current.session.end());

    await expect(started).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('rejects when the room disconnects on its own before the agent joins', async () => {
    const { room } = fakeRoom();
    const { result } = await renderCall(room, 60_000);

    const started = start(result.current.session);
    await waitFor(() => expect(result.current.session.isConnected).toBe(true));
    await act(() => room.disconnect());

    await expect(started).rejects.toThrow('The room disconnected before the call connected.');
    await expect(started).rejects.not.toMatchObject({ name: 'AbortError' });
  });

  test("an earlier failed text turn doesn't fail the call or hide its state", async () => {
    const { room } = fakeRoom();
    const { result } = await renderCall(room, 20);
    act(() => result.current.thread.internal.setTextAgentFailureReason('The text turn failed.'));

    const started = start(result.current.session);

    // The call fails for its own reason (the agent never joins), not the text turn's.
    await expect(started).rejects.toThrow('Agent did not join the room.');
  });
});
