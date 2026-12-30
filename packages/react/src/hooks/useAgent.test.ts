import { act, cleanup, renderHook } from '@testing-library/react';
import { TrackInfo, TrackSource, TrackType } from '@livekit/protocol';
import {
  ConnectionState,
  LocalTrackPublication,
  ParticipantEvent,
  Room,
  RoomEvent,
  TokenSource,
  Track,
} from 'livekit-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  AgentEvent,
  type AgentState,
  DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS,
  useAgent,
  useAgentTimeoutIdStore,
} from './useAgent';
import { useSession } from './useSession';

const TIMEOUT_MS = DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useAgentTimeoutIdStore', () => {
  test('ending a session early clears its timeout so it cannot fail the next session', () => {
    const { result } = renderHook(() => useAgentTimeoutIdStore());

    // Like useAgent's effect, hold on to the callbacks from the first render rather than reading
    // the latest ones off result.current.
    const { startAgentTimeout, clearAgentTimeout } = result.current;

    // Start a session, end it after 5s, then start a new one at 6s.
    act(() => startAgentTimeout(TIMEOUT_MS));
    act(() => vi.advanceTimersByTime(5_000));
    act(() => clearAgentTimeout());
    act(() => vi.advanceTimersByTime(1_000));
    act(() => startAgentTimeout(TIMEOUT_MS));

    // When the first session's timer would have fired, nothing should have failed.
    act(() => vi.advanceTimersByTime(TIMEOUT_MS - 6_000 + 1));
    expect(result.current.agentTimeoutFailureReason).toBeNull();

    // The second session's own timer should fire 6s later.
    act(() => vi.advanceTimersByTime(6_000));
    expect(result.current.agentTimeoutFailureReason).toBe('Agent did not join the room.');
  });

  test('start and clear callbacks keep the same identity across renders', () => {
    const { result } = renderHook(() => useAgentTimeoutIdStore());
    const { startAgentTimeout, clearAgentTimeout } = result.current;

    act(() => result.current.startAgentTimeout(TIMEOUT_MS));

    expect(result.current.startAgentTimeout).toBe(startAgentTimeout);
    expect(result.current.clearAgentTimeout).toBe(clearAgentTimeout);
  });
});

/**
 * A session and its agent on a room that never connects to a server. No agent ever joins, so once
 * the room is connected the agent fails when the connect timeout fires.
 */
function renderAgent() {
  const room = new Room();
  vi.spyOn(room, 'prepareConnection').mockResolvedValue(undefined);
  vi.spyOn(room, 'disconnect').mockResolvedValue(undefined);
  const tokenSource = TokenSource.literal({
    serverUrl: 'wss://example.invalid',
    participantToken: 'test-token',
  });
  const rendered = renderHook(() => {
    const session = useSession(tokenSource, {
      room,
      agentConnectTimeoutMilliseconds: TIMEOUT_MS,
    });
    const agent = useAgent(session);
    return { session, agent };
  });
  const setRoomState = (state: ConnectionState) => {
    act(() => {
      room.state = state;
      room.emit(RoomEvent.ConnectionStateChanged, state);
    });
  };
  const connectRoom = () => setRoomState(ConnectionState.Connected);
  const disconnectRoom = () => setRoomState(ConnectionState.Disconnected);
  /** Publishes a local microphone track, which puts the agent in 'pre-connect-buffering'. */
  const publishMicrophone = () => {
    const publication = new LocalTrackPublication(
      Track.Kind.Audio,
      new TrackInfo({
        sid: 'microphone',
        name: 'microphone',
        type: TrackType.AUDIO,
        source: TrackSource.MICROPHONE,
      }),
    );
    act(() => {
      room.localParticipant.trackPublications.set(publication.trackSid, publication);
      room.localParticipant.emit(ParticipantEvent.LocalTrackPublished, publication);
    });
  };
  return { ...rendered, connectRoom, disconnectRoom, publishMicrophone };
}

/** Tracks whether a promise has settled, marking it handled so an early rejection isn't reported. */
function track(promise: Promise<void>) {
  const tracked = { settled: false as false | 'resolved' | 'rejected', promise };
  promise.then(
    () => {
      tracked.settled = 'resolved';
    },
    () => {
      tracked.settled = 'rejected';
    },
  );
  return tracked;
}

/** Lets pending promise callbacks run. */
async function flush() {
  await act(async () => {});
}

describe('useAgent when the agent fails', () => {
  test('waitUntilConnected rejects with the failure reasons', async () => {
    const { result, connectRoom } = renderAgent();
    connectRoom();

    let connected!: Promise<void>;
    act(() => {
      connected = result.current.agent.waitUntilConnected();
      // Mark it handled: it rejects before the assertion below attaches.
      connected.catch(() => {});
    });
    act(() => vi.advanceTimersByTime(TIMEOUT_MS));

    expect(result.current.agent.state).toBe('failed');
    await expect(connected).rejects.toThrow('Agent did not join the room.');
  });

  test('StateChanged passes failureReasons only when the new state is failed', () => {
    const { result, connectRoom } = renderAgent();
    const calls: Array<[AgentState, Array<string> | null]> = [];
    result.current.agent.internal.emitter.on(AgentEvent.StateChanged, (state, failureReasons) => {
      calls.push([state, failureReasons]);
    });

    connectRoom();
    act(() => vi.advanceTimersByTime(TIMEOUT_MS));

    expect(calls).toEqual([
      ['connecting', null],
      ['failed', ['Agent did not join the room.']],
    ]);
  });
});

describe('useAgent when the room disconnects', () => {
  test('waitUntilConnected rejects when the room disconnects while connecting', async () => {
    const { result, connectRoom, disconnectRoom } = renderAgent();
    connectRoom();
    expect(result.current.agent.state).toBe('connecting');

    let connected!: Promise<void>;
    act(() => {
      connected = result.current.agent.waitUntilConnected();
      connected.catch(() => {});
    });
    disconnectRoom();

    expect(result.current.agent.state).toBe('disconnected');
    await expect(connected).rejects.toThrow('The room disconnected before the agent connected.');
  });

  test('waitUntilCouldBeListening rejects when the room disconnects while connecting', async () => {
    const { result, connectRoom, disconnectRoom } = renderAgent();
    connectRoom();

    let couldBeListening!: Promise<void>;
    act(() => {
      couldBeListening = result.current.agent.waitUntilCouldBeListening();
      couldBeListening.catch(() => {});
    });
    disconnectRoom();

    await expect(couldBeListening).rejects.toThrow(
      'The room disconnected before the agent connected.',
    );
  });

  test('a wait started while disconnected keeps waiting for the next connection', async () => {
    const { result, connectRoom, publishMicrophone } = renderAgent();
    expect(result.current.agent.state).toBe('disconnected');

    const couldBeListening = track(result.current.agent.waitUntilCouldBeListening());
    const connected = track(result.current.agent.waitUntilConnected());
    await flush();
    expect(couldBeListening.settled).toBe(false);
    expect(connected.settled).toBe(false);

    // The room connects, and the mic's pre-connect buffer means the client could be listening.
    connectRoom();
    publishMicrophone();
    await flush();

    expect(result.current.agent.state).toBe('pre-connect-buffering');
    expect(couldBeListening.settled).toBe('resolved');
    // No agent has joined, so this one is still waiting.
    expect(connected.settled).toBe(false);
  });
});
