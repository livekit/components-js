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
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useSession } from './useSession';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useSession local screen share', () => {
  test.each([false, true])(
    'updates the track when screen sharing changes from %s',
    async (initiallySharing) => {
      const room = new Room();
      room.state = ConnectionState.Connected;
      vi.spyOn(room, 'prepareConnection').mockResolvedValue(undefined);
      vi.spyOn(room, 'disconnect').mockResolvedValue(undefined);

      const participant = room.localParticipant;
      const publication = new LocalTrackPublication(
        Track.Kind.Video,
        new TrackInfo({
          sid: 'screen-share',
          name: 'screen-share',
          type: TrackType.VIDEO,
          source: TrackSource.SCREEN_SHARE,
        }),
      );
      if (initiallySharing) {
        participant.trackPublications.set(publication.trackSid, publication);
      }

      const tokenSource = TokenSource.literal({
        serverUrl: 'wss://example.invalid',
        participantToken: 'test-token',
      });
      const { result } = renderHook(() => useSession(tokenSource, { room }));
      const initialCamera = result.current.local.cameraTrack;
      const initialMicrophone = result.current.local.microphoneTrack;
      expect(result.current.local.screenShareTrack?.publication).toBe(
        initiallySharing ? publication : undefined,
      );

      await act(async () => {
        if (initiallySharing) {
          participant.trackPublications.delete(publication.trackSid);
          participant.emit(ParticipantEvent.LocalTrackUnpublished, publication);
        } else {
          participant.trackPublications.set(publication.trackSid, publication);
          participant.emit(ParticipantEvent.LocalTrackPublished, publication);
        }
      });

      expect(result.current.local.screenShareTrack?.publication).toBe(
        initiallySharing ? undefined : publication,
      );
      expect(result.current.local.cameraTrack).toBe(initialCamera);
      expect(result.current.local.microphoneTrack).toBe(initialMicrophone);
      expect(result.current.connectionState).toBe(ConnectionState.Connected);
    },
  );
});

describe('useSession waitUntilConnected', () => {
  function renderSession() {
    const room = new Room();
    vi.spyOn(room, 'prepareConnection').mockResolvedValue(undefined);
    vi.spyOn(room, 'disconnect').mockResolvedValue(undefined);
    const tokenSource = TokenSource.literal({
      serverUrl: 'wss://example.invalid',
      participantToken: 'test-token',
    });
    const rendered = renderHook(() => useSession(tokenSource, { room }));
    /** Changes the room's state the way a real room does, which the session then renders. */
    const setRoomState = (state: ConnectionState) => {
      act(() => {
        room.state = state;
        room.emit(RoomEvent.ConnectionStateChanged, state);
      });
    };
    return { ...rendered, room, setRoomState };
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

  test('keeps waiting through an already disconnected room by default', async () => {
    const { result, setRoomState } = renderSession();

    const connected = track(result.current.waitUntilConnected());
    await act(async () => {});
    expect(connected.settled).toBe(false);

    setRoomState(ConnectionState.Connecting);
    setRoomState(ConnectionState.Connected);
    await act(async () => {});
    expect(connected.settled).toBe('resolved');
  });

  test('rejects when the room disconnects while waiting', async () => {
    const { result, setRoomState } = renderSession();

    const connected = track(result.current.waitUntilConnected());
    setRoomState(ConnectionState.Connecting);
    await act(async () => {});
    expect(connected.settled).toBe(false);

    setRoomState(ConnectionState.Disconnected);
    await expect(connected.promise).rejects.toThrow(
      'The room disconnected before the call connected.',
    );
  });

  test('with rejectIfAlreadyDisconnected, rejects straight away when the room is disconnected', async () => {
    const { result } = renderSession();

    await expect(
      result.current.waitUntilConnected(undefined, { rejectIfAlreadyDisconnected: true }),
    ).rejects.toThrow('The room disconnected before the call connected.');
  });

  test('with rejectIfAlreadyDisconnected, waits for a connected room to render as connected', async () => {
    const { result, room } = renderSession();
    // The room has connected, but the session hasn't rendered it yet (as just after connect()).
    room.state = ConnectionState.Connected;
    expect(result.current.connectionState).toBe(ConnectionState.Disconnected);

    const connected = track(
      result.current.waitUntilConnected(undefined, { rejectIfAlreadyDisconnected: true }),
    );
    await act(async () => {});
    expect(connected.settled).toBe(false);

    act(() => {
      room.emit(RoomEvent.ConnectionStateChanged, ConnectionState.Connected);
    });
    await act(async () => {});
    expect(connected.settled).toBe('resolved');
  });
});
