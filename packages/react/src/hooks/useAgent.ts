import { ParticipantAgentAttributes, TrackReference } from '@livekit/components-core';
import { EventEmitter } from 'events';
import {
  ConnectionState,
  LocalTrackPublication,
  Participant,
  ParticipantEvent,
  ParticipantKind,
  RemoteParticipant,
  RoomEvent,
  Track,
} from 'livekit-client';
import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';

import { useMaybeSessionContext } from '../context';
import { useMaybeThreadContext } from '../context/thread-context';
import { useParticipantInfo } from './useParticipantInfo';
import { useParticipantTracks } from './useParticipantTracks';
import { useRemoteParticipants } from './useRemoteParticipants';
import { UseSessionReturn } from './useSession';
import { isUseThreadReturn, type UseThreadReturn } from './useThread';

// FIXME: make this 10 seconds once room dispatch booting info is discoverable
export const DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS = 20_000;

/** @see https://github.com/livekit/agents/blob/65170238db197f62f479eb7aaef1c0e18bfad6e7/livekit-agents/livekit/agents/voice/events.py#L97 */
type AgentSdkStates = 'initializing' | 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * State representing the current status of the agent, whether it is ready for speach, etc
 *
 * For most agents (which have the preconnect audio buffer feature enabled), this is the lifecycle:
 *   connecting ➡️ pre-connect-buffering ➡️ initializing/listening/thinking/speaking
 *
 * For agents without the preconnect audio feature enabled:
 *   connecting ➡️ initializing ➡️ idle/listening/thinking/speaking
 *
 * If an agent fails to connect:
 *   connecting ➡️ pre-connect-buffering/initializing ➡️ failed
 *
 * For a call-less (text-only) thread, there is no room to connect, so agent state reflects the text
 * response lifecycle instead — the raw A2A task states, prefixed with `task-`:
 *   disconnected ➡️ task-submitted ➡️ task-working ➡️ disconnected
 * A turn can also pause awaiting more input (`task-input-required`), or fail (`failed`, surfaced via
 * `failureReasons`). Unlike a voice failure, a text failure is not terminal — the next send clears it.
 * (A2A's `auth-required` task state is not surfaced; `useThreadMessages().send()` only logs it.)
 *
 * Legacy useVoiceAssistant hook:
 *   disconnected ➡️ connecting ➡️ initializing ➡️ listening/thinking/speaking
 *
 * @beta
 * */
export type AgentState =
  // The `task-*` values are the text-mode (A2A task) states; the `task-` prefix namespaces them apart
  // from the voice states below.
  | 'disconnected'
  | 'connecting'
  | 'pre-connect-buffering'
  | 'failed'
  | 'task-submitted'
  | 'task-working'
  | 'task-input-required'
  | AgentSdkStates;

/** @beta */
export enum AgentEvent {
  CameraChanged = 'cameraChanged',
  MicrophoneChanged = 'microphoneChanged',
  StateChanged = 'stateChanged',
}

/** @beta */
export type AgentCallbacks = {
  [AgentEvent.CameraChanged]: (newTrack: TrackReference | undefined) => void;
  [AgentEvent.MicrophoneChanged]: (newTrack: TrackReference | undefined) => void;
  [AgentEvent.StateChanged]: (newAgentState: AgentState) => void;
};

type AgentStateCommon = {
  // FIXME: maybe add some sort of schema to this?
  attributes: Participant['attributes'];

  internal: {
    emitter: TypedEventEmitter<AgentCallbacks>;

    agentParticipant: RemoteParticipant | null;
    workerParticipant: RemoteParticipant | null;
  };
};

type AgentStateAvailable = AgentStateCommon & {
  state: 'listening' | 'thinking' | 'speaking';
  failureReasons: null;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The agent's assigned identity, coming from the JWT token. */
  identity: Participant['identity'];
  name: Participant['name'];
  metadata: Participant['metadata'];

  /** Is the agent connected to the client? */
  isConnected: true;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: true;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: false;

  /** Is the agent currently connecting or setting itself up? */
  isPending: false;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack?: TrackReference;
  microphoneTrack?: TrackReference;
};

type AgentStatePreConnectBuffering = AgentStateCommon & {
  state: 'pre-connect-buffering';
  failureReasons: null;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The client's assigned identity, coming from the JWT token. */
  identity: Participant['identity'];
  name: Participant['name'];
  metadata: Participant['metadata'];

  /** Is the agent connected to the client? */
  isConnected: false;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: true;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: false;

  /** Is the agent currently connecting or setting itself up? */
  isPending: false;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack?: TrackReference;
  microphoneTrack?: TrackReference;
};

type AgentStateUnAvailable = AgentStateCommon & {
  state: 'initializing' | 'idle';
  failureReasons: null;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The client's assigned identity, coming from the JWT token. */
  identity: Participant['identity'];
  name: Participant['name'];
  metadata: Participant['metadata'];

  /** Is the agent connected to the client? */
  isConnected: false;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: false;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: false;

  /** Is the agent currently connecting or setting itself up? */
  isPending: true;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack?: TrackReference;
  microphoneTrack?: TrackReference;
};

type AgentStateConnecting = AgentStateCommon & {
  state: 'connecting';
  failureReasons: null;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The client's assigned identity, coming from the JWT token. */
  identity: undefined;
  name: undefined;
  metadata: undefined;

  /** Is the agent connected to the client? */
  isConnected: false;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: false;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: false;

  /** Is the agent currently connecting or setting itself up? */
  isPending: true;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack: undefined;
  microphoneTrack: undefined;
};

type AgentStateDisconnected = AgentStateCommon & {
  state: 'disconnected';
  failureReasons: null;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The client's assigned identity, coming from the JWT token. */
  identity: undefined;
  name: undefined;
  metadata: undefined;

  /** Is the agent connected to the client? */
  isConnected: false;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: false;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: true;

  /** Is the agent currently connecting or setting itself up? */
  isPending: false;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack: undefined;
  microphoneTrack: undefined;
};

type AgentStateFailed = AgentStateCommon & {
  state: 'failed';
  failureReasons: Array<string>;
  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;

  /** The client's assigned identity, coming from the JWT token. */
  identity: undefined;
  name: undefined;
  metadata: undefined;

  /** Is the agent connected to the client? */
  isConnected: false;

  /**
   * Could the client be listening for user speech?
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  canListen: false;

  /** Has the client disconnected from the agent either for an expected or unexpected reason? */
  isFinished: true;

  /** Is the agent currently connecting or setting itself up? */
  isPending: false;
  isResponding: false;
  isAwaitingInput: false;

  cameraTrack: undefined;
  microphoneTrack: undefined;
};

/**
 * The agent state while a call-less (text-only) thread has a text turn in flight. There is no live
 * room, so there is no agent participant, no identity and no tracks, and none of the
 * connection-oriented flags are set. The `state` reflects the text response lifecycle (the `task-*`
 * A2A task states) driven by `useThreadMessages().send()`: task-submitted → task-working, pausing at
 * `task-input-required`. At rest the thread is {@link AgentStateDisconnected}, and a failed text turn
 * is reported as {@link AgentStateFailed} (via `failureReasons`).
 */
type AgentStateTextModeCommon = AgentStateCommon & {
  failureReasons: null;

  identity: undefined;
  name: undefined;
  metadata: undefined;

  isConnected: false;
  canListen: false;
  isFinished: false;
  isPending: false;

  cameraTrack: undefined;
  microphoneTrack: undefined;
};

/** The agent has accepted a text turn but hasn't started working on it yet. */
type AgentStateTextModeSubmitted = AgentStateTextModeCommon & {
  state: 'task-submitted';

  /**
   * Is the agent actively working on a text turn (the `task-submitted` / `task-working` states)?
   *
   * This is the "busy" selector for a text thread: gate the composer / show a spinner while it is
   * true. It is always `false` in voice mode (voice has its own `listening` / `thinking` / `speaking`
   * states) and while paused awaiting the user (see `isAwaitingInput`).
   * @internal
   */
  isResponding: true;
  /** Is the text turn paused waiting on the user (the `task-input-required` state)? @internal */
  isAwaitingInput: false;

  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;
};

/** The text turn is paused, waiting on the user. */
type AgentStateTextModeInputRequired = AgentStateTextModeCommon & {
  state: 'task-input-required';

  /** Is the agent actively working on a text turn (the `task-submitted` / `task-working` states)? @internal */
  isResponding: false;
  /**
   * Is the text turn paused waiting on the user (the `task-input-required` state)? Unlike
   * `isResponding`, the agent is not computing here — it is blocked until the user replies, so the
   * composer should be enabled. Always `false` in voice mode.
   * @internal
   */
  isAwaitingInput: true;

  /** Only set in the `task-working` state. @internal */
  taskStatus: undefined;
};

/** The agent is working on a text turn. */
type AgentStateTextModeWorking = AgentStateTextModeCommon & {
  state: 'task-working';

  /** Is the agent actively working on a text turn (the `task-submitted` / `task-working` states)? @internal */
  isResponding: true;
  /** Is the text turn paused waiting on the user (the `task-input-required` state)? @internal */
  isAwaitingInput: false;

  /**
   * What the agent last said it's doing, such as "Checking the calendar." (the text of an A2A
   * `working` status update), or null if it hasn't said. It is null again once the answer starts.
   *
   * It isn't part of the conversation: the thread doesn't keep it, so it never appears in messages.
   * @internal
   */
  taskStatus: string | null;
};

type AgentActions = {
  /** Returns a promise that resolves once the agent is connected and available for user input */
  waitUntilConnected: (signal?: AbortSignal) => Promise<void>;

  /**
   * Returns a promise that resolves once the client could be listening for user speech (`canListen` is true)
   *
   * Note that this may not mean that the agent is actually connected - the audio pre-connect
   * buffer could be active and recording user input before the agent actually connects.
   * */
  waitUntilCouldBeListening: (signal?: AbortSignal) => Promise<void>;

  /** Returns a promise that resolves once the client has disconnected from the agent either for an expected or unexpected reason. */
  waitUntilFinished: (signal?: AbortSignal) => Promise<void>;

  /** Returns a promise that resolves once the agent has published a camera track */
  waitUntilCamera: (signal?: AbortSignal) => Promise<TrackReference>;

  /** Returns a promise that resolves once the agent has published a microphone track */
  waitUntilMicrophone: (signal?: AbortSignal) => Promise<TrackReference>;
};

type AgentStateCases =
  | AgentStateConnecting
  | AgentStateDisconnected
  | AgentStateAvailable
  | AgentStatePreConnectBuffering
  | AgentStateUnAvailable
  | AgentStateFailed
  | AgentStateTextModeSubmitted
  | AgentStateTextModeInputRequired
  | AgentStateTextModeWorking;

/** @beta */
export type UseAgentReturn = AgentStateCases & AgentActions;

const generateDerivedStateValues = <State extends AgentState>(state: State) =>
  ({
    isConnected: state === 'listening' || state === 'thinking' || state === 'speaking',
    canListen:
      state === 'pre-connect-buffering' ||
      state === 'listening' ||
      state === 'thinking' ||
      state === 'speaking',
    isFinished: state === 'disconnected' || state === 'failed',
    isPending: state === 'connecting' || state === 'initializing' || state === 'idle',
    isResponding: state === 'task-submitted' || state === 'task-working',
    isAwaitingInput: state === 'task-input-required',
  }) as {
    isConnected: State extends 'listening' | 'thinking' | 'speaking' ? true : false;
    canListen: State extends 'pre-connect-buffering' | 'listening' | 'thinking' | 'speaking'
      ? true
      : false;
    isFinished: State extends 'disconnected' | 'failed' ? true : false;
    isPending: State extends 'connecting' | 'initializing' | 'idle' ? true : false;
    isResponding: State extends 'task-submitted' | 'task-working' ? true : false;
    isAwaitingInput: State extends 'task-input-required' ? true : false;
  };

/** Internal hook used by useSession to store global agent state */
export const useAgentTimeoutIdStore = (): {
  agentTimeoutFailureReason: string | null;
  startAgentTimeout: (agentConnectTimeoutMilliseconds?: number) => void;
  clearAgentTimeout: () => void;
  clearAgentTimeoutFailureReason: () => void;
  updateAgentTimeoutState: (agentState: AgentState) => void;
  updateAgentTimeoutParticipantExists: (agentParticipantExists: boolean) => void;
} => {
  const [agentTimeoutFailureReason, setAgentTimeoutFailureReason] = React.useState<string | null>(
    null,
  );
  // Stored in a ref (not state) so that start / clear always see the current timer, even when
  // called through a callback reference captured in an earlier render.
  const agentTimeoutIdRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const agentStateRef = React.useRef<AgentState>('connecting');
  const agentParticipantExistsRef = React.useRef(false);

  const startAgentConnectedTimeout = (agentConnectTimeoutMilliseconds?: number) => {
    return setTimeout(() => {
      if (!agentParticipantExistsRef.current) {
        setAgentTimeoutFailureReason('Agent did not join the room.');
        return;
      }

      const { isConnected } = generateDerivedStateValues(agentStateRef.current);
      if (!isConnected) {
        setAgentTimeoutFailureReason('Agent joined the room but did not complete initializing.');
        return;
      }
    }, agentConnectTimeoutMilliseconds ?? DEFAULT_AGENT_CONNECT_TIMEOUT_MILLISECONDS);
  };

  return {
    agentTimeoutFailureReason,
    startAgentTimeout: React.useCallback((agentConnectTimeoutMilliseconds?: number) => {
      if (agentTimeoutIdRef.current) {
        clearTimeout(agentTimeoutIdRef.current);
      }

      setAgentTimeoutFailureReason(null);
      agentTimeoutIdRef.current = startAgentConnectedTimeout(agentConnectTimeoutMilliseconds);
      agentStateRef.current = 'connecting';
      agentParticipantExistsRef.current = false;
    }, []),
    clearAgentTimeout: React.useCallback(() => {
      if (agentTimeoutIdRef.current) {
        clearTimeout(agentTimeoutIdRef.current);
        agentTimeoutIdRef.current = null;
      }

      setAgentTimeoutFailureReason(null);
      agentStateRef.current = 'connecting';
      agentParticipantExistsRef.current = false;
    }, []),
    clearAgentTimeoutFailureReason: React.useCallback(() => {
      setAgentTimeoutFailureReason(null);
    }, []),

    updateAgentTimeoutState: React.useCallback((agentState: AgentState) => {
      agentStateRef.current = agentState;
    }, []),
    updateAgentTimeoutParticipantExists: React.useCallback((agentParticipantExists: boolean) => {
      agentParticipantExistsRef.current = agentParticipantExists;
    }, []),
  };
};

type SessionStub = Pick<UseSessionReturn, 'connectionState' | 'room' | 'internal'>;

/** Internal hook used by useAgent which generates a function that when called, will return a
 * promise which resolves when agent.isAvailable is enabled. */
function useAgentWaitUntilDerivedStates(
  emitter: TypedEventEmitter<AgentCallbacks>,
  state: AgentState,
) {
  const stateRef = React.useRef(state);
  React.useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const waitUntilConnected = React.useCallback(
    async (signal?: AbortSignal) => {
      const { isConnected } = generateDerivedStateValues(stateRef.current);
      if (isConnected) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        const stateChangedHandler = (state: AgentState) => {
          const { isConnected } = generateDerivedStateValues(state);
          if (!isConnected) {
            return;
          }
          cleanup();
          resolve();
        };
        const abortHandler = () => {
          cleanup();
          reject(new Error('useAgent(/* ... */).waitUntilConnected - signal aborted'));
        };

        const cleanup = () => {
          emitter.off(AgentEvent.StateChanged, stateChangedHandler);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(AgentEvent.StateChanged, stateChangedHandler);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );

  const waitUntilCouldBeListening = React.useCallback(
    async (signal?: AbortSignal) => {
      const { canListen } = generateDerivedStateValues(stateRef.current);
      if (canListen) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        const stateChangedHandler = (state: AgentState) => {
          const { canListen } = generateDerivedStateValues(state);
          if (!canListen) {
            return;
          }
          cleanup();
          resolve();
        };
        const abortHandler = () => {
          cleanup();
          reject(new Error('useAgent(/* ... */).waitUntilCouldBeListening - signal aborted'));
        };

        const cleanup = () => {
          emitter.off(AgentEvent.StateChanged, stateChangedHandler);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(AgentEvent.StateChanged, stateChangedHandler);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );

  const waitUntilFinished = React.useCallback(
    async (signal?: AbortSignal) => {
      const { isFinished } = generateDerivedStateValues(stateRef.current);
      if (isFinished) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        const stateChangedHandler = (state: AgentState) => {
          const { isFinished } = generateDerivedStateValues(state);
          if (!isFinished) {
            return;
          }
          cleanup();
          resolve();
        };
        const abortHandler = () => {
          cleanup();
          reject(new Error('useAgent(/* ... */).waitUntilFinished - signal aborted'));
        };

        const cleanup = () => {
          emitter.off(AgentEvent.StateChanged, stateChangedHandler);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(AgentEvent.StateChanged, stateChangedHandler);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );

  return { waitUntilConnected, waitUntilCouldBeListening, waitUntilFinished };
}

/**
 * useAgent encapculates all agent state, normalizing some quirks around how LiveKit Agents work.
 * @beta
 */
export function useAgent(threadOrSession?: UseThreadReturn | SessionStub): UseAgentReturn {
  const sessionFromContext = useMaybeSessionContext();
  const threadFromContext = useMaybeThreadContext();

  // Resolve either a thread or a session:
  //  - an explicit thread is used directly. It has no call attached, so its agent state follows the
  //    thread's text turns;
  //  - an explicit session drives the voice lifecycle from its room and call;
  //  - otherwise fall back to the thread context, then the session context.
  let thread: UseThreadReturn | undefined;
  let session: SessionStub | undefined;
  if (threadOrSession && isUseThreadReturn(threadOrSession)) {
    thread = threadOrSession;
  } else if (threadOrSession) {
    session = threadOrSession;
  } else if (threadFromContext) {
    thread = threadFromContext;
  } else if (sessionFromContext) {
    session = sessionFromContext;
  }
  if (!thread && !session) {
    throw new Error(
      'No session provided, make sure you are inside a Session context or pass the session explicitly',
    );
  }

  // A session brings its own room. A call-less thread exposes a disconnected placeholder, so every
  // room-derived hook below runs against it unconditionally (a never-connected placeholder simply
  // yields no participants/tracks).
  const room = session ? session.room : thread!.internal.room;

  // The text-mode response lifecycle, used when no call is connected. A session has no text turns.
  const textAgentState = thread?.internal.textAgentState ?? 'idle';
  // A failed text turn, folded into `failureReasons` below so it surfaces as `state: 'failed'`.
  const textAgentFailureReason = thread?.internal.textAgentFailureReason ?? null;
  const textAgentTaskStatus = thread?.internal.textAgentTaskStatus ?? null;

  // The agent-timeout controls only exist when a call is attached; a text-only thread has no
  // connection to time out, so they are absent and the timeout wiring below no-ops.
  const callInternal = session?.internal;
  const agentConnectTimeoutMilliseconds = callInternal?.agentConnectTimeoutMilliseconds;
  const agentTimeoutFailureReason = callInternal?.agentTimeoutFailureReason ?? null;

  // Read the call's controls through a ref, so the timeout effects below stay keyed on the connection
  // state rather than on `callInternal`'s identity. (Once a call can be attached to a thread, that
  // identity churns: arming the timeout updates the store, whose new callbacks round-trip back here,
  // which would re-arm the timeout on every change.)
  const callInternalRef = React.useRef(callInternal);
  React.useEffect(() => {
    callInternalRef.current = callInternal;
  });

  const emitter = React.useMemo(() => new EventEmitter() as TypedEventEmitter<AgentCallbacks>, []);

  const roomRemoteParticipants = useRemoteParticipants({ room });

  const agentParticipant = React.useMemo(() => {
    return (
      roomRemoteParticipants.find(
        (p) =>
          p.kind === ParticipantKind.AGENT &&
          !(ParticipantAgentAttributes.PublishOnBehalf in p.attributes),
      ) ?? null
    );
  }, [roomRemoteParticipants]);
  const workerParticipant = React.useMemo(() => {
    if (!agentParticipant) {
      return null;
    }
    return (
      roomRemoteParticipants.find(
        (p) =>
          p.kind === ParticipantKind.AGENT &&
          p.attributes[ParticipantAgentAttributes.PublishOnBehalf] === agentParticipant.identity,
      ) ?? null
    );
  }, [agentParticipant, roomRemoteParticipants]);

  // 1. Derive attributes directly from the participant object
  // Reactivity is already provided by useRemoteParticipants via RoomEvent.ParticipantAttributesChanged.
  const agentParticipantAttributes = agentParticipant?.attributes ?? {};

  // 2. Listen for track updates
  const agentTracks = useParticipantTracks([Track.Source.Camera, Track.Source.Microphone], {
    room,
    participantIdentity: agentParticipant?.identity,
  });
  const workerTracks = useParticipantTracks([Track.Source.Camera, Track.Source.Microphone], {
    room,
    participantIdentity: workerParticipant?.identity,
  });

  const videoTrack = React.useMemo(
    () =>
      agentTracks.find((t) => t.source === Track.Source.Camera) ??
      workerTracks.find((t) => t.source === Track.Source.Camera),
    [agentTracks, workerTracks],
  );
  React.useEffect(() => {
    emitter.emit(AgentEvent.CameraChanged, videoTrack);
  }, [emitter, videoTrack]);

  const audioTrack = React.useMemo(
    () =>
      agentTracks.find((t) => t.source === Track.Source.Microphone) ??
      workerTracks.find((t) => t.source === Track.Source.Microphone),
    [agentTracks, workerTracks],
  );
  React.useEffect(() => {
    emitter.emit(AgentEvent.MicrophoneChanged, audioTrack);
  }, [emitter, audioTrack]);

  // Listen for room connection state updates
  const [roomConnectionState, setRoomConnectionState] = React.useState(room.state);
  React.useEffect(() => {
    const handleConnectionStateChanged = (connectionState: ConnectionState) => {
      setRoomConnectionState(connectionState);
    };

    room.on(RoomEvent.ConnectionStateChanged, handleConnectionStateChanged);
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, handleConnectionStateChanged);
    };
  }, [room]);

  // When the agent participant connects, reset the timeout failure state
  React.useEffect(() => {
    if (!agentParticipant) {
      return;
    }

    callInternalRef.current?.clearAgentTimeoutFailureReason();
  }, [agentParticipant]);

  // If the agent participant disconnects in the middle of a conversation unexpectedly, mark that as an explicit failure
  const [agentDisconnectedFailureReason, setAgentDisconnectedFailureReason] = React.useState<
    string | null
  >(null);
  React.useEffect(() => {
    if (!agentParticipant) {
      return;
    }

    const onParticipantDisconnect = (participant: RemoteParticipant) => {
      if (participant.identity !== agentParticipant?.identity) {
        return;
      }
      setAgentDisconnectedFailureReason('Agent left the room unexpectedly.');
    };

    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnect);

    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onParticipantDisconnect);
    };
  }, [agentParticipant, room]);

  React.useEffect(() => {
    if (roomConnectionState !== ConnectionState.Disconnected) {
      return;
    }
    // Clear the agent disconnect failure state when the room disconnects
    setAgentDisconnectedFailureReason(null);
  }, [roomConnectionState]);

  const [localMicTrack, setLocalMicTrack] = React.useState<LocalTrackPublication | null>(
    () => room.localParticipant.getTrackPublication(Track.Source.Microphone) ?? null,
  );
  React.useEffect(() => {
    const handleLocalParticipantTrackPublished = () => {
      setLocalMicTrack(room.localParticipant.getTrackPublication(Track.Source.Microphone) ?? null);
    };
    const handleLocalParticipantTrackUnPublished = () => {
      setLocalMicTrack(null);
    };

    room.localParticipant.on(
      ParticipantEvent.LocalTrackPublished,
      handleLocalParticipantTrackPublished,
    );
    room.localParticipant.on(
      ParticipantEvent.LocalTrackUnpublished,
      handleLocalParticipantTrackUnPublished,
    );
    return () => {
      room.localParticipant.off(
        ParticipantEvent.LocalTrackPublished,
        handleLocalParticipantTrackPublished,
      );
      room.localParticipant.off(
        ParticipantEvent.LocalTrackUnpublished,
        handleLocalParticipantTrackUnPublished,
      );
    };
  }, [room.localParticipant]);

  // A call "connected" (driving voice state) means there is one and it is not disconnected. A
  // session's call can be disconnected (e.g. before `start()` or after `end()`).
  const callConnected =
    typeof session !== 'undefined' && session.connectionState !== ConnectionState.Disconnected;

  const failureReasons = React.useMemo(() => {
    const reasons = [];
    if (agentTimeoutFailureReason) {
      reasons.push(agentTimeoutFailureReason);
    }
    if (agentDisconnectedFailureReason) {
      reasons.push(agentDisconnectedFailureReason);
    }
    // A failed text turn (no call connected) surfaces here too, so text and voice failures share the
    // same `state: 'failed'` path. It stays set until the next text send, so a call connected since
    // then ignores it: otherwise it would hide the call's own state.
    if (textAgentFailureReason && !callConnected) {
      reasons.push(textAgentFailureReason);
    }
    return reasons;
  }, [
    agentTimeoutFailureReason,
    agentDisconnectedFailureReason,
    textAgentFailureReason,
    callConnected,
  ]);

  const state = React.useMemo((): AgentState => {
    if (failureReasons.length > 0) {
      return 'failed';
    }

    // No connected call and a text turn in flight → reflect the thread's text response lifecycle (the
    // `task-*` A2A task states). A text turn at rest falls through to `disconnected` below.
    if (!callConnected && textAgentState !== 'idle') {
      return textAgentState;
    }

    let state: AgentState = 'disconnected';

    if (roomConnectionState !== ConnectionState.Disconnected) {
      state = 'connecting';
    }

    // If the microphone preconnect buffer is active, then a special 'pre-connect-buffering' state
    // is set
    if (localMicTrack) {
      state = 'pre-connect-buffering';
    }

    if (agentParticipant && agentParticipantAttributes[ParticipantAgentAttributes.AgentState]) {
      state = agentParticipantAttributes[ParticipantAgentAttributes.AgentState] as AgentSdkStates;
    }

    return state;
  }, [
    failureReasons,
    callConnected,
    textAgentState,
    roomConnectionState,
    localMicTrack,
    agentParticipant,
    agentParticipantAttributes,
  ]);

  React.useEffect(() => {
    emitter.emit(AgentEvent.StateChanged, state);
    callInternalRef.current?.updateAgentTimeoutState(state);
  }, [emitter, state]);
  React.useEffect(() => {
    callInternalRef.current?.updateAgentTimeoutParticipantExists(agentParticipant !== null);
  }, [agentParticipant]);

  // When the call's room begins connecting, start the agent timeout. Without a call there is nothing
  // to time out. Keyed on the connection state (via isHostDisconnected), NOT on callInternal's
  // identity — see the callInternalRef note above.
  const isHostDisconnected = !session || session.connectionState === ConnectionState.Disconnected;
  React.useEffect(() => {
    if (isHostDisconnected) {
      return;
    }
    const callInternalNow = callInternalRef.current;
    if (!callInternalNow) {
      return;
    }

    callInternalNow.startAgentTimeout(agentConnectTimeoutMilliseconds);
    return () => {
      callInternalNow.clearAgentTimeout();
    };
  }, [isHostDisconnected, agentConnectTimeoutMilliseconds]);

  const {
    identity: agentParticipantIdentity,
    name: agentParticipantName,
    metadata: agentParticipantMetadata,
  } = useParticipantInfo({ participant: agentParticipant ?? undefined });

  const agentState: AgentStateCases = React.useMemo(() => {
    const common: AgentStateCommon = {
      attributes: agentParticipantAttributes,

      internal: {
        agentParticipant,
        workerParticipant,
        emitter,
      },
    };

    switch (state) {
      // A text turn in flight on a call-less thread: there is no agent participant, no identity, no
      // tracks, and none of the connection flags are set.
      case 'task-submitted':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: undefined,
        };

      case 'task-input-required':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: undefined,
        };

      case 'task-working':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: textAgentTaskStatus,
        };

      case 'disconnected':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          // Clear inner values if no longer connected
          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: undefined,
        };

      case 'connecting':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          // Clear inner values if no longer connected
          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: undefined,
        };

      case 'initializing':
      case 'idle':
        return {
          ...common,
          identity: agentParticipantIdentity!,
          name: agentParticipantName,
          metadata: agentParticipantMetadata,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: videoTrack,
          microphoneTrack: audioTrack,

          taskStatus: undefined,
        };

      case 'pre-connect-buffering':
        return {
          ...common,
          identity: agentParticipantIdentity!,
          name: agentParticipantName,
          metadata: agentParticipantMetadata,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: videoTrack,
          microphoneTrack: audioTrack,

          taskStatus: undefined,
        };

      case 'listening':
      case 'thinking':
      case 'speaking':
        return {
          ...common,
          identity: agentParticipantIdentity!,
          name: agentParticipantName,
          metadata: agentParticipantMetadata,

          state,
          ...generateDerivedStateValues(state),
          failureReasons: null,

          cameraTrack: videoTrack,
          microphoneTrack: audioTrack,

          taskStatus: undefined,
        };

      case 'failed':
        return {
          ...common,
          identity: undefined,
          name: undefined,
          metadata: undefined,

          state: 'failed',
          ...generateDerivedStateValues('failed'),
          failureReasons,

          // Clear inner values if no longer connected
          cameraTrack: undefined,
          microphoneTrack: undefined,

          taskStatus: undefined,
        };
    }
  }, [
    agentParticipantIdentity,
    agentParticipantName,
    agentParticipantMetadata,
    agentParticipantAttributes,
    emitter,
    agentParticipant,
    workerParticipant,
    failureReasons,
    state,
    textAgentTaskStatus,
    videoTrack,
    audioTrack,
  ]);

  const { waitUntilConnected, waitUntilCouldBeListening, waitUntilFinished } =
    useAgentWaitUntilDerivedStates(emitter, state);

  const waitUntilCamera = React.useCallback(
    (signal?: AbortSignal) => {
      return new Promise<TrackReference>((resolve, reject) => {
        const stateChangedHandler = (camera: TrackReference | undefined) => {
          if (!camera) {
            return;
          }
          cleanup();
          resolve(camera);
        };
        const abortHandler = () => {
          cleanup();
          reject(new Error('useAgent(/* ... */).waitUntilCamera - signal aborted'));
        };

        const cleanup = () => {
          emitter.off(AgentEvent.CameraChanged, stateChangedHandler);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(AgentEvent.CameraChanged, stateChangedHandler);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );

  const waitUntilMicrophone = React.useCallback(
    (signal?: AbortSignal) => {
      return new Promise<TrackReference>((resolve, reject) => {
        const stateChangedHandler = (microphone: TrackReference | undefined) => {
          if (!microphone) {
            return;
          }
          cleanup();
          resolve(microphone);
        };
        const abortHandler = () => {
          cleanup();
          reject(new Error('useAgent(/* ... */).waitUntilMicrophone - signal aborted'));
        };

        const cleanup = () => {
          emitter.off(AgentEvent.MicrophoneChanged, stateChangedHandler);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(AgentEvent.MicrophoneChanged, stateChangedHandler);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );

  return React.useMemo(() => {
    return {
      ...agentState,
      waitUntilConnected,
      waitUntilCouldBeListening,
      waitUntilFinished,
      waitUntilCamera,
      waitUntilMicrophone,
    };
  }, [
    agentState,
    waitUntilConnected,
    waitUntilCouldBeListening,
    waitUntilFinished,
    waitUntilCamera,
    waitUntilMicrophone,
  ]);
}
