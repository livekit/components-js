import {
  type TrackReferenceOrPlaceholder,
  setupTrackMutedIndicator,
} from '@livekit/components-core';
import * as React from 'react';
import { useEnsureTrackRef } from '../context';
import { useObservableState } from './internal';

interface TrackMutedIndicatorReturnType {
  isMuted: boolean;
  className: string;
}

/**
 * The `useTrackMutedIndicator` hook is used to implement the `TrackMutedIndicator` component
 * and returns the muted state of the given track.
 *
 * @example
 * ```tsx
 * const { isMuted } = useTrackMutedIndicator(trackRef);
 * ```
 * @public
 */
export function useTrackMutedIndicator(
  trackRef?: TrackReferenceOrPlaceholder,
): TrackMutedIndicatorReturnType {
  const trackReference = useEnsureTrackRef(trackRef);

  const { participant, publication, source } = trackReference;
  const { className, mediaMutedObserver } = React.useMemo(
    () => setupTrackMutedIndicator({ participant, publication, source }),
    [participant, publication, source],
  );

  const isMuted = useObservableState(
    mediaMutedObserver,
    !!(
      trackReference.publication?.isMuted ||
      trackReference.participant.getTrackPublication(trackReference.source)?.isMuted
    ),
  );

  return { isMuted, className };
}
