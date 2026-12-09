import { renderHook } from '@testing-library/react';
import { Participant, ParticipantEvent, Track, type TrackPublication } from 'livekit-client';
import { expect, test, vi } from 'vitest';
import { useIsMuted } from './useIsMuted';

test('observes a replacement participant with the same identity', () => {
  const first = new Participant('PA_first', 'speaker');
  const second = new Participant('PA_second', 'speaker');
  vi.spyOn(first, 'getTrackPublication').mockReturnValue({ isMuted: false } as TrackPublication);

  const { result, rerender, unmount } = renderHook(
    ({ participant }) => useIsMuted({ participant, source: Track.Source.Microphone }),
    { initialProps: { participant: first } },
  );

  expect(result.current).toBe(false);
  rerender({ participant: second });
  expect(result.current).toBe(true);
  expect(first.listenerCount(ParticipantEvent.TrackMuted)).toBe(0);
  expect(second.listenerCount(ParticipantEvent.TrackMuted)).toBe(1);

  unmount();
  expect(second.listenerCount(ParticipantEvent.TrackMuted)).toBe(0);
});
