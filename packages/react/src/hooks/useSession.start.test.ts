import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { ConnectionState, Room, RoomEvent, TokenSource } from 'livekit-client';

import { useSession } from './useSession';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Base64url-encode a JSON value with no padding (browser- and node-safe). */
function base64urlJson(value: unknown): string {
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(value))));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A token source whose token dispatches one agent. The token is a minimal, unsigned JWT:
 * `decodeTokenPayload` doesn't verify the signature, so a dummy one is enough.
 */
function agentDispatchingSource() {
  const header = base64urlJson({ alg: 'none', typ: 'JWT' });
  const payload = base64urlJson({
    roomConfig: { agents: [{ agentName: 'my-agent' }] },
  });
  return TokenSource.custom(async () => ({
    serverUrl: 'wss://my-app.livekit.cloud',
    participantToken: `${header}.${payload}.sig`,
  }));
}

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

/** A session whose token dispatches an agent that never joins. */
async function renderSession(room: Room, agentConnectTimeoutMilliseconds: number) {
  const tokenSource = agentDispatchingSource();
  const rendered = renderHook(() =>
    useSession(tokenSource, { room, agentConnectTimeoutMilliseconds }),
  );
  await act(async () => {}); // flush the token fetch from the mount-time prepareConnection
  return rendered;
}

/** Starts the session, marking its promise handled: it may reject before an assertion attaches. */
function start(session: ReturnType<typeof useSession>) {
  let started!: Promise<void>;
  act(() => {
    started = session.start({ tracks: {} });
    started.catch(() => {});
  });
  return started;
}

describe('useSession start when the agent does not connect', () => {
  test('rejects with the failure reason and disconnects when the agent times out', async () => {
    const { room, disconnect } = fakeRoom();
    const { result } = await renderSession(room, 20);

    const started = start(result.current);

    await expect(started).rejects.toThrow('Agent did not join the room.');
    expect(disconnect).toHaveBeenCalled();
    expect(room.state).toBe(ConnectionState.Disconnected);
  });

  test('rejects with an AbortError when the session is ended before the agent joins', async () => {
    const { room } = fakeRoom();
    const { result } = await renderSession(room, 60_000);

    const started = start(result.current);
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    await act(() => result.current.end());

    await expect(started).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('rejects when the room disconnects on its own before the agent joins', async () => {
    const { room } = fakeRoom();
    const { result } = await renderSession(room, 60_000);

    const started = start(result.current);
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    await act(() => room.disconnect());

    // The room had connected, so it's the agent's wait that rejects.
    await expect(started).rejects.toThrow('The room disconnected before the agent connected.');
    await expect(started).rejects.not.toMatchObject({ name: 'AbortError' });
  });
});

describe('useSession start when the room drops', () => {
  test('rejects when the room drops before a render shows it connected', async () => {
    const { room } = fakeRoom();
    // Connect, then drop in the same tick: React batches both state changes, so the session never
    // renders as connected.
    vi.mocked(room.connect).mockImplementation(async () => {
      room.state = ConnectionState.Connected;
      room.emit(RoomEvent.ConnectionStateChanged, ConnectionState.Connected);
      room.state = ConnectionState.Disconnected;
      room.emit(RoomEvent.ConnectionStateChanged, ConnectionState.Disconnected);
      room.emit(RoomEvent.Disconnected);
    });
    const { result } = await renderSession(room, 60_000);

    const started = start(result.current);

    await expect(started).rejects.toThrow('The room disconnected before the call connected.');
  });
});

describe('useSession start when a track fails to publish', () => {
  test('rejects and disconnects the room when the microphone cannot be enabled', async () => {
    const { room, disconnect } = fakeRoom();
    vi.spyOn(room.localParticipant, 'setMicrophoneEnabled').mockRejectedValue(
      new Error('Permission denied'),
    );
    const { result } = await renderSession(room, 60_000);

    let started!: Promise<void>;
    act(() => {
      started = result.current.start({ tracks: { microphone: { enabled: true } } });
      started.catch(() => {});
    });

    await expect(started).rejects.toThrow('Permission denied');
    expect(disconnect).toHaveBeenCalled();
    expect(room.state).toBe(ConnectionState.Disconnected);
  });
});
