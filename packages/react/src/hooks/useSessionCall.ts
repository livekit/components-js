import * as React from 'react';
import type TypedEventEmitter from 'typed-emitter';
import {
  Room,
  RoomEvent,
  ConnectionState,
  TrackPublishOptions,
  Track,
  RoomConnectOptions,
  decodeTokenPayload,
  BaseKeyProvider,
  RoomOptions,
  ExternalE2EEKeyProvider,
  type BaseE2EEManager,
} from 'livekit-client';
import { EventEmitter } from 'events';
import {
  ParticipantAgentAttributes,
  TrackReference,
  TextStreamData,
  TextStreamStatus,
  log,
} from '@livekit/components-core';
import type { ThreadMessage, ThreadMessageRole } from '../thread-client/thread-message';

import { useMaybeRoomContext } from '../context';
import { useAgent, useAgentTimeoutIdStore, type AgentState } from './useAgent';
import { useLocalParticipant } from './useLocalParticipant';
import { useTranscriptions } from './useTranscriptions';
import { type ActiveCall, type UseThreadReturn } from './useThread';

/** @beta */
export enum SessionEvent {
  ConnectionStateChanged = 'connectionStateChanged',
  /**
   * Emits when an error is encountered while attempting to create a track.
   * Use MediaDeviceFailure.getFailure(error) to get the reason of failure.
   * args: (error: Error, kind: MediaDeviceKind)
   */
  MediaDevicesError = 'mediaDevicesError',
  /**
   * Emits when an error is received while decrypting frame received frame information.
   * args: (error: Error)
   */
  EncryptionError = 'encryptionError',
}

/** @beta */
export type SessionCallbacks = {
  [SessionEvent.ConnectionStateChanged]: (newConnectionState: ConnectionState) => void;
  [SessionEvent.MediaDevicesError]: (error: Error) => void;
  [SessionEvent.EncryptionError]: (error: Error) => void;
};

/** @beta */
export type SessionConnectOptions = {
  /** Optional abort signal which if triggered will terminate connecting even if it isn't complete */
  signal?: AbortSignal;

  tracks?: {
    microphone?: {
      enabled?: boolean;
      publishOptions?: TrackPublishOptions;
    };
    camera?: {
      enabled?: boolean;
      publishOptions?: TrackPublishOptions;
    };
    screenShare?: {
      enabled?: boolean;
      publishOptions?: TrackPublishOptions;
    };
  };

  /** Options for Room.connect(.., .., opts) */
  roomConnectOptions?: RoomConnectOptions;
};

/**
 * The common shape of the call layer (room + the call's `internal`). `useSession` builds its own state
 * types on top of these (adding the thread-level `internal` fields), so these are the single source of
 * truth for the call fields.
 * @internal
 */
export type SessionCallStateCommon = {
  room: Room;
  internal: {
    emitter: TypedEventEmitter<SessionCallbacks>;
    agentConnectTimeoutMilliseconds?: number;

    agentTimeoutFailureReason: string | null;
    startAgentTimeout: (agentConnectTimeoutMilliseconds?: number) => void;
    clearAgentTimeout: () => void;
    clearAgentTimeoutFailureReason: () => void;
    updateAgentTimeoutState: (agentState: AgentState) => void;
    updateAgentTimeoutParticipantExists: (agentParticipantExists: boolean) => void;
  };
};

/** @internal */
export type SessionCallStateConnecting = SessionCallStateCommon & {
  connectionState: ConnectionState.Connecting;
  isConnected: false;

  local: {
    cameraTrack: undefined;
    microphoneTrack: undefined;
    screenShareTrack: undefined;
  };
};

/** @internal */
export type SessionCallStateConnected = SessionCallStateCommon & {
  connectionState:
    ConnectionState.Connected | ConnectionState.Reconnecting | ConnectionState.SignalReconnecting;
  isConnected: true;

  local: {
    cameraTrack?: TrackReference;
    microphoneTrack?: TrackReference;
    screenShareTrack?: TrackReference;
  };
};

/** @internal */
export type SessionCallStateDisconnected = SessionCallStateCommon & {
  connectionState: ConnectionState.Disconnected;
  isConnected: false;

  local: {
    cameraTrack: undefined;
    microphoneTrack: undefined;
    screenShareTrack: undefined;
  };
};

/** @internal */
export type SessionCallActions = {
  /** Returns a promise that resolves once the room connects. */
  waitUntilConnected: (signal?: AbortSignal) => Promise<void>;
  /** Returns a promise that resolves once the room disconnects */
  waitUntilDisconnected: (signal?: AbortSignal) => Promise<void>;

  prepareConnection: () => Promise<void>;

  /**
   * Connect to the underlying room and dispatch any agents. Resolves once the room is connected
   * and, if the token dispatches an agent, the agent is too.
   *
   * Rejects if any step fails, including the agent failing to connect, and leaves the room
   * disconnected. It also rejects if the room disconnects before then. When that's because
   * `end()` was called, the error is a `DOMException` named `AbortError`, so a deliberate hang-up
   * can be told apart from a failure.
   */
  start: (options?: SessionConnectOptions) => Promise<void>;

  /** Disconnect from the underlying room */
  end: () => Promise<void>;

  /** Enable or disable E2EE. */
  setEncryptionEnabled: (enabled: boolean) => Promise<void>;
};

/**
 * The call half of a session: a live `Room`, its connection state, local tracks, and the start/end
 * lifecycle. Assembled (together with the thread's durable surface) into {@link UseSessionReturn}.
 * @internal
 */
export type SessionCallReturn = (
  SessionCallStateConnecting | SessionCallStateConnected | SessionCallStateDisconnected
) &
  SessionCallActions;

type SessionCallWithRoomOptions = {
  room: Room;
  encryption?: never;
};

/** @beta */
export type SessionCallEncryptionOptions =
  | {
      /**
       * Accepts a passphrase that's used to create the crypto keys.
       * When passing in a string, PBKDF2 is used. (recommended for maximum compatibility across SDKs)
       * When passing in an ArrayBuffer of cryptographically random numbers, HKDF is used.
       *
       * Note: Not all client SDKs support HKDF.
       */
      key: string | ArrayBuffer | BaseKeyProvider;

      /** An instance of the E2EE webworker, which must be constructed using your js build tool's
       * webworker construction mechanism. */
      worker: Worker;

      e2eeManager?: undefined;
    }
  | {
      key?: undefined;
      worker?: undefined;
      /**
       * For React Native usage: Pass the e2eeManager obtained from the `useRNE2EEManager()` hook
       * in the `\@livekit/react-native` package.
       */
      e2eeManager: BaseE2EEManager;
    }
  | {
      key?: undefined;
      worker?: undefined;
      e2eeManager?: undefined;
    };

type SessionCallWithoutRoomOptions = {
  // NOTE: This must be here to make typescript go down this discriminated union branch when
  // "room" is omitted.
  room?: never;

  /** Configuration for room-level E2EE */
  encryption?: SessionCallEncryptionOptions;
};

type SessionCallCommonOptions = {
  /**
   * Amount of time in milliseonds the system will wait for an agent to join the room, before
   * transitioning to the "failure" state.
   */
  agentConnectTimeoutMilliseconds?: number;
};

/**
 * The call-layer options for {@link useSession} when it is attached to a thread (the room + encryption
 * + agent-timeout concerns). The durable options (token fetch, text base url, thread id) belong to the
 * `useThread` the session attaches to.
 * @beta
 */
export type SessionCallOptions = SessionCallCommonOptions &
  (SessionCallWithRoomOptions | SessionCallWithoutRoomOptions);

/**
 * The thread message id for a transcription. Speech is transcribed in segments, and every interim and
 * final result for a segment arrives as its own text stream sharing the segment's `lk.segment_id`
 * (`useTranscriptions` merges them into one entry, whose `streamInfo` is the latest stream's). Keying
 * by the segment makes each result replace the last in the thread's store, rather than add a message
 * per result. Streams without a segment (not transcriptions) keep their stream id.
 * @internal
 */
export function transcriptionMessageId(transcription: TextStreamData): string {
  return (
    transcription.streamInfo.attributes?.[ParticipantAgentAttributes.TranscriptionSegmentId] ??
    transcription.streamInfo.id
  );
}

/**
 * The call machinery behind {@link useSession}: it owns the `Room`, the connection state, local tracks,
 * and the start/end lifecycle, and registers itself on the given thread (so `useAgent(thread)` can
 * resolve it). The durable conversation (text transport, message store, thread id) lives on the
 * `thread` passed in. `useSession` resolves the thread (creating one in the legacy form, or taking an
 * existing one when attached) and calls this.
 * @internal
 */
export function useSessionCall(
  thread: UseThreadReturn,
  options: SessionCallOptions = {},
): SessionCallReturn {
  const { tokenSourceFetch, registerCall, messageStore } = thread.internal;
  const threadId = thread.threadId;

  const {
    room: optionsRoom,
    agentConnectTimeoutMilliseconds,
    encryption: unstableEncryption,
  } = options;

  const encryptionE2eeManager =
    unstableEncryption && 'e2eeManager' in unstableEncryption
      ? unstableEncryption.e2eeManager
      : null;
  const encryptionKey =
    unstableEncryption && !('e2eeManager' in unstableEncryption)
      ? (unstableEncryption.key ?? null)
      : null;
  const encryptionWorker =
    unstableEncryption && !('e2eeManager' in unstableEncryption)
      ? (unstableEncryption.worker ?? null)
      : null;

  const roomFromContext = useMaybeRoomContext();

  const externalKeyProviderRef = React.useRef<ExternalE2EEKeyProvider | null>(null);

  const keyProvider = React.useMemo(() => {
    if (typeof encryptionKey === 'string' || encryptionKey instanceof ArrayBuffer) {
      if (externalKeyProviderRef.current === null) {
        externalKeyProviderRef.current = new ExternalE2EEKeyProvider();
      }
      externalKeyProviderRef.current.setKey(encryptionKey).catch((e) => log.error(e));
      return externalKeyProviderRef.current;
    } else {
      return encryptionKey;
    }
  }, [encryptionKey]);

  const room = React.useMemo(() => {
    const preGeneratedRoom = roomFromContext ?? optionsRoom;
    if (preGeneratedRoom) {
      return preGeneratedRoom;
    }

    const encryptionViaWorker = !!(keyProvider && encryptionWorker);
    const encryptionViaManager = !!encryptionE2eeManager;
    const encryptionEnabled = encryptionViaWorker || encryptionViaManager;

    const roomOptions: RoomOptions = {};
    if (encryptionViaWorker) {
      roomOptions.encryption = {
        keyProvider,
        worker: encryptionWorker,
      };
    } else if (encryptionViaManager) {
      roomOptions.encryption = {
        e2eeManager: encryptionE2eeManager,
      };
    } else if (unstableEncryption !== undefined) {
      log.warn(
        'useSession options encryption was set, but neither encryption.key with encryption.worker nor encryption.e2eeManager was provided.',
      );
    }
    const room = new Room(roomOptions);
    if (encryptionEnabled) {
      room.setE2EEEnabled(true);
    }
    return room;
  }, [roomFromContext, optionsRoom, keyProvider, encryptionWorker, encryptionE2eeManager]);

  React.useEffect(() => {
    return () => {
      room.disconnect();
    };
  }, [room]);

  const emitter = React.useMemo(
    () => new EventEmitter() as TypedEventEmitter<SessionCallbacks>,
    [],
  );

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

  React.useEffect(() => {
    emitter.emit(SessionEvent.ConnectionStateChanged, roomConnectionState);
  }, [emitter, roomConnectionState]);

  React.useEffect(() => {
    const handleMediaDevicesError = async (error: Error) => {
      emitter.emit(SessionEvent.MediaDevicesError, error);
    };

    room.on(RoomEvent.MediaDevicesError, handleMediaDevicesError);
    return () => {
      room.off(RoomEvent.MediaDevicesError, handleMediaDevicesError);
    };
  }, [room, emitter]);

  React.useEffect(() => {
    const handleEncryptionError = async (error: Error) => {
      emitter.emit(SessionEvent.EncryptionError, error);
    };

    room.on(RoomEvent.EncryptionError, handleEncryptionError);
    return () => {
      room.off(RoomEvent.EncryptionError, handleEncryptionError);
    };
  }, [room, emitter]);

  const { localParticipant } = useLocalParticipant({ room });
  const cameraPublication = localParticipant.getTrackPublication(Track.Source.Camera);
  const localCamera = React.useMemo(() => {
    if (!cameraPublication) {
      return undefined;
    }
    return {
      source: Track.Source.Camera,
      participant: localParticipant,
      publication: cameraPublication,
    };
  }, [localParticipant, cameraPublication]);
  const microphonePublication = localParticipant.getTrackPublication(Track.Source.Microphone);
  const localMicrophone = React.useMemo(() => {
    if (!microphonePublication) {
      return undefined;
    }
    return {
      source: Track.Source.Microphone,
      participant: localParticipant,
      publication: microphonePublication,
    };
  }, [localParticipant, microphonePublication]);
  const screenSharePublication = localParticipant.getTrackPublication(Track.Source.ScreenShare);
  const localScreenShare = React.useMemo(() => {
    if (!screenSharePublication) {
      return undefined;
    }
    return {
      source: Track.Source.ScreenShare,
      participant: localParticipant,
      publication: screenSharePublication,
    };
  }, [localParticipant, screenSharePublication]);

  const {
    agentTimeoutFailureReason,
    startAgentTimeout,
    clearAgentTimeout,
    clearAgentTimeoutFailureReason,
    updateAgentTimeoutState,
    updateAgentTimeoutParticipantExists,
  } = useAgentTimeoutIdStore();

  const callInternal = React.useMemo(
    () => ({
      emitter,
      agentConnectTimeoutMilliseconds,

      agentTimeoutFailureReason,
      startAgentTimeout,
      clearAgentTimeout,
      clearAgentTimeoutFailureReason,
      updateAgentTimeoutState,
      updateAgentTimeoutParticipantExists,
    }),
    [
      emitter,
      agentConnectTimeoutMilliseconds,
      agentTimeoutFailureReason,
      startAgentTimeout,
      clearAgentTimeout,
      clearAgentTimeoutFailureReason,
      updateAgentTimeoutState,
      updateAgentTimeoutParticipantExists,
    ],
  );

  // `useAgent` derives its voice state from: the thread's canonical room (which we register below) +
  // this call's connection state + the agent-timeout controls. Expose the latter two so the attached
  // thread (and thus `useAgent(thread)`) can resolve this call.
  const activeCall: ActiveCall = React.useMemo(
    () => ({ connectionState: roomConnectionState, internal: callInternal }),
    [roomConnectionState, callInternal],
  );

  // Register this call on the thread, making the thread's canonical `internal.room` be this call's
  // room while attached (and restoring the thread's placeholder room on unmount).
  React.useEffect(() => {
    registerCall(activeCall, room);
    return () => {
      registerCall(null, null);
    };
  }, [registerCall, activeCall, room]);

  const waitUntilConnectionState = useSessionCallWaitUntilConnectionState(
    emitter,
    roomConnectionState,
  );

  const waitUntilConnected = React.useCallback(
    async (signal?: AbortSignal) => {
      return waitUntilConnectionState(
        ConnectionState.Connected /* FIXME: should I check for other states too? */,
        signal,
      );
    },
    [waitUntilConnectionState],
  );

  const waitUntilDisconnected = React.useCallback(
    async (signal?: AbortSignal) => {
      return waitUntilConnectionState(ConnectionState.Disconnected, signal);
    },
    [waitUntilConnectionState],
  );

  const setEncryptionEnabled = React.useCallback(
    async (enabled: boolean) => room.setE2EEEnabled(enabled),
    [room],
  );

  const agent = useAgent(thread);

  // Mirror voice transcriptions (data channel) into the thread's shared store, so the thread's
  // transcript holds both chat and call transcripts. This is the call's write side; `useThreadMessages`
  // only reads the store.
  //
  // NOTE: these transcriptions are only in the shared store for the life of this call — the thread's
  // history fetch (A2A `tasks/list`) does not include them, so leaving and reloading the thread drops
  // them. Re-enabled for now to match the Rust `forward_call` behavior (one combined feed per session).
  //
  // Each message is keyed by its transcription segment (see `transcriptionMessageId`), not its text
  // stream: a segment's interim and final results arrive as separate streams, and the store keeps
  // every id it has seen, so keying by stream would leave one message per update.
  const transcriptions: Array<TextStreamData> = useTranscriptions({ room });
  // A voice transcript is a `text` ThreadMessage with `modality: 'voice'` (the fold-in): the local
  // participant's speech is a user message, anyone else's is the agent's. The text-stream lifecycle
  // (streaming → complete, or failed) maps onto the message status.
  const transcriptionMessages: Array<ThreadMessage> = React.useMemo(() => {
    return transcriptions.map((transcription): ThreadMessage => {
      const isLocal = transcription.participantInfo.identity === room.localParticipant.identity;
      const common = {
        type: 'text' as const,
        id: transcriptionMessageId(transcription),
        timestamp: transcription.streamInfo.timestamp,
        text: transcription.text,
        modality: 'voice' as const,
        role: (isLocal ? 'user' : 'assistant') as ThreadMessageRole,
        ...(transcription.streamInfo.attributes
          ? { metadata: transcription.streamInfo.attributes }
          : {}),
      };
      if (transcription.status === TextStreamStatus.Failed) {
        return { ...common, status: 'failed', error: transcription.error };
      }
      if (transcription.status === TextStreamStatus.Streaming) {
        return { ...common, status: 'streaming' };
      }
      return { ...common, status: 'complete' };
    });
  }, [transcriptions, room]);

  // Loop-safe: deps are the memoized transcription array (stable until it changes), and the store
  // upsert short-circuits when nothing changed.
  React.useEffect(() => {
    messageStore.upsertMessages(transcriptionMessages);
  }, [transcriptionMessages, messageStore.upsertMessages]);

  const wasCallEndCalledRef = React.useRef(false);

  const start = React.useCallback(
    async (connectOptions: SessionConnectOptions = {}) => {
      const {
        signal,
        tracks = { microphone: { enabled: true, publishOptions: { preConnectBuffer: true } } },
        roomConnectOptions,
      } = connectOptions;

      await waitUntilDisconnected(signal);
      wasCallEndCalledRef.current = false;

      const onSignalAbort = () => {
        room.disconnect();
      };
      signal?.addEventListener('abort', onSignalAbort);

      const onDisconnected = () => {
        // on disconnection force a new token to be fetched in order to avoid reusing the same room right after
        // this works around the fact that agents won't rejoin a room that existed previously
        // and depends on the assumption that the endpoint will return a token for a different room
        if (!wasCallEndCalledRef.current) {
          tokenSourceFetch(true);
        }
      };
      room.once(RoomEvent.Disconnected, onDisconnected);

      const waitController = new AbortController();
      const onWaitSignalAbort = () => waitController.abort();
      signal?.addEventListener('abort', onWaitSignalAbort);
      let disconnectedWhileWaiting = false;
      const onDisconnectedWhileWaiting = () => {
        disconnectedWhileWaiting = true;
        waitController.abort();
      };

      // `start()` is atomic: it either fully connects, or leaves nothing behind. If any step below
      // fails (notably a denied microphone permission, which used to reject while the room stayed
      // joined — a half-connected session with no agent), disconnect the room before rethrowing.
      try {
        let tokenDispatchesAgent = false;

        const connect = tokenSourceFetch().then(({ serverUrl, participantToken }) => {
          const participantTokenPayload = decodeTokenPayload(participantToken);
          const participantTokenAgentDispatchCount =
            participantTokenPayload.roomConfig?.agents?.length ?? 0;
          tokenDispatchesAgent = participantTokenAgentDispatchCount > 0;

          return room.connect(serverUrl, participantToken, roomConnectOptions);
        });

        await Promise.all([
          connect,
          // Start microphone (with preconnect buffer) by default. This runs concurrently with connect;
          // if it fails (e.g. permission denied), the catch below tears the room back down.
          tracks.microphone?.enabled
            ? room.localParticipant.setMicrophoneEnabled(
                true,
                undefined,
                tracks.microphone?.publishOptions ?? {},
              )
            : Promise.resolve(),
          tracks.camera?.enabled
            ? room.localParticipant.setCameraEnabled(
                true,
                undefined,
                tracks.camera?.publishOptions ?? {},
              )
            : Promise.resolve(),
          tracks.screenShare?.enabled
            ? room.localParticipant.setScreenShareEnabled(
                true,
                undefined,
                tracks.screenShare?.publishOptions ?? {},
              )
            : Promise.resolve(),
        ]);

        // These waits settle only once the room and the agent connect. If the room disconnects
        // first (the call was ended, or the connection dropped), stop waiting so start() rejects
        // rather than never settling.
        room.once(RoomEvent.Disconnected, onDisconnectedWhileWaiting);
        await waitUntilConnected(waitController.signal);
        if (tokenDispatchesAgent) {
          await agent.waitUntilConnected(waitController.signal);
        }
      } catch (error) {
        if (disconnectedWhileWaiting && !signal?.aborted) {
          throw wasCallEndCalledRef.current
            ? new DOMException('The call was ended before it connected.', 'AbortError')
            : new Error('The room disconnected before the call connected.');
        }
        // Tear down a partial connection so a failed start never strands a joined room. The caller's
        // own abort is already handled by `onSignalAbort`; this covers every other failure path.
        await room.disconnect().catch(() => {});
        throw error;
      } finally {
        room.off(RoomEvent.Disconnected, onDisconnectedWhileWaiting);
        signal?.removeEventListener('abort', onWaitSignalAbort);
        signal?.removeEventListener('abort', onSignalAbort);
      }
    },
    [room, waitUntilDisconnected, tokenSourceFetch, waitUntilConnected, agent.waitUntilConnected],
  );

  const end = React.useCallback(async () => {
    wasCallEndCalledRef.current = true;
    tokenSourceFetch(true);
    await room.disconnect();
  }, [room, tokenSourceFetch]);

  const prepareConnection = React.useCallback(async () => {
    const credentials = await tokenSourceFetch();
    await room.prepareConnection(credentials.serverUrl, credentials.participantToken);
  }, [tokenSourceFetch, room]);
  React.useEffect(
    () => {
      prepareConnection().catch((err) => {
        // FIXME: figure out a better logging solution?
        console.warn('WARNING: Room.prepareConnection failed:', err);
      });
    },
    [/* note: no prepareConnection here, this effect should only ever run once! */],
  );

  // When the thread id changes on an active call, cycle the room so its agent is re-dispatched against
  // the new thread: disconnect and mint a fresh token (with the new thread id in the dispatch metadata)
  // in parallel, then reconnect. A disconnected call needs nothing — its next start() already uses the
  // new thread id.
  const previousThreadIdRef = React.useRef(threadId);
  React.useEffect(() => {
    if (previousThreadIdRef.current === threadId) {
      return;
    }
    previousThreadIdRef.current = threadId;

    if (room.state === ConnectionState.Disconnected) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const [credentials] = await Promise.all([tokenSourceFetch(true), room.disconnect()]);
        if (cancelled) {
          return;
        }
        await room.connect(credentials.serverUrl, credentials.participantToken);
      } catch (err) {
        // FIXME: figure out a better logging solution?
        console.warn('WARNING: useSessionCall failed to reconnect after a thread id change:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [threadId, room, tokenSourceFetch]);

  const generateDerivedConnectionStateValues = React.useCallback(
    <State extends SessionCallReturn['connectionState']>(connectionState: State) =>
      ({
        isConnected:
          connectionState === ConnectionState.Connected ||
          connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.SignalReconnecting,
      }) as {
        isConnected: State extends
          | ConnectionState.Connected
          | ConnectionState.Reconnecting
          | ConnectionState.SignalReconnecting
          ? true
          : false;
      },
    [],
  );

  const callState = React.useMemo(():
    SessionCallStateConnecting | SessionCallStateConnected | SessionCallStateDisconnected => {
    const common: SessionCallStateCommon = {
      room,
      internal: callInternal,
    };

    switch (roomConnectionState) {
      case ConnectionState.Connecting:
        return {
          ...common,

          connectionState: ConnectionState.Connecting,
          ...generateDerivedConnectionStateValues(ConnectionState.Connecting),

          local: {
            cameraTrack: undefined,
            microphoneTrack: undefined,
            screenShareTrack: undefined,
          },
        };

      case ConnectionState.Connected:
      case ConnectionState.Reconnecting:
      case ConnectionState.SignalReconnecting:
        return {
          ...common,

          connectionState: roomConnectionState,
          ...generateDerivedConnectionStateValues(roomConnectionState),

          local: {
            cameraTrack: localCamera,
            microphoneTrack: localMicrophone,
            screenShareTrack: localScreenShare,
          },
        };

      case ConnectionState.Disconnected:
        return {
          ...common,

          connectionState: ConnectionState.Disconnected,
          ...generateDerivedConnectionStateValues(ConnectionState.Disconnected),

          local: {
            cameraTrack: undefined,
            microphoneTrack: undefined,
            screenShareTrack: undefined,
          },
        };
    }
  }, [
    callInternal,
    room,
    roomConnectionState,
    localCamera,
    localMicrophone,
    localScreenShare,
    generateDerivedConnectionStateValues,
  ]);

  return React.useMemo(
    () => ({
      ...callState,

      waitUntilConnected,
      waitUntilDisconnected,

      prepareConnection,
      start,
      end,

      setEncryptionEnabled,
    }),
    [
      callState,
      waitUntilConnected,
      waitUntilDisconnected,
      prepareConnection,
      start,
      end,
      setEncryptionEnabled,
    ],
  );
}

/** Internal hook used by useSessionCall to create a function which can be used to wait until the call
 * is in a given connection state before resolving. */
function useSessionCallWaitUntilConnectionState(
  emitter: TypedEventEmitter<SessionCallbacks>,
  connectionState: SessionCallReturn['connectionState'],
) {
  const connectionStateRef = React.useRef(connectionState);
  React.useEffect(() => {
    connectionStateRef.current = connectionState;
  }, [connectionState]);

  return React.useCallback(
    async (state: SessionCallReturn['connectionState'], signal?: AbortSignal) => {
      if (connectionStateRef.current === state) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        const onceEventOccurred = (newState: SessionCallReturn['connectionState']) => {
          if (newState !== state) {
            return;
          }
          cleanup();
          resolve();
        };
        const abortHandler = () => {
          cleanup();
          reject(
            new Error(
              `useSession(/* ... */).waitUntilConnectionState(${state}, /* signal */) - signal aborted`,
            ),
          );
        };

        const cleanup = () => {
          emitter.off(SessionEvent.ConnectionStateChanged, onceEventOccurred);
          signal?.removeEventListener('abort', abortHandler);
        };

        emitter.on(SessionEvent.ConnectionStateChanged, onceEventOccurred);
        signal?.addEventListener('abort', abortHandler);
      });
    },
    [emitter],
  );
}
