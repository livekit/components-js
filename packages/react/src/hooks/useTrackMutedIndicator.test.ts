import { renderHook } from '@testing-library/react';
import { Participant, ParticipantEvent, Track, type TrackPublication } from 'livekit-client';
import { expect, test, vi } from 'vitest';
import { useTrackMutedIndicator } from './useTrackMutedIndicator';

test('observes a replacement participant with the same identity', () => {
  const first = new Participant('PA_first', 'speaker');
  const second = new Participant('PA_second', 'speaker');
  vi.spyOn(first, 'getTrackPublication').mockReturnValue({ isMuted: false } as TrackPublication);

  const { result, rerender, unmount } = renderHook(
    ({ participant }) => useTrackMutedIndicator({ participant, source: Track.Source.Microphone }),
    { initialProps: { participant: first } },
  );

  expect(result.current.isMuted).toBe(false);
  rerender({ participant: second });
  expect(result.current.isMuted).toBe(true);
  expect(first.listenerCount(ParticipantEvent.TrackMuted)).toBe(0);
  expect(second.listenerCount(ParticipantEvent.TrackMuted)).toBe(1);

  unmount();
  expect(second.listenerCount(ParticipantEvent.TrackMuted)).toBe(0);
});

test('does not resubscribe when only the track reference object changes', () => {
  const participant = new Participant('PA_first', 'speaker');
  const publication = { isMuted: false, source: Track.Source.Microphone } as TrackPublication;
  const on = vi.spyOn(participant, 'on');

  const { rerender, unmount } = renderHook(({ trackRef }) => useTrackMutedIndicator(trackRef), {
    initialProps: {
      trackRef: { participant, publication, source: Track.Source.Microphone },
    },
  });

  expect(participant.listenerCount(ParticipantEvent.TrackMuted)).toBe(1);
  const subscriptions = on.mock.calls.length;

  rerender({ trackRef: { participant, publication, source: Track.Source.Microphone } });

  expect(participant.listenerCount(ParticipantEvent.TrackMuted)).toBe(1);
  expect(on.mock.calls.length).toBe(subscriptions);

  unmount();
});
