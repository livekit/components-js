import { useRef, useState, useEffect, useCallback } from 'react';
import {
  type AnimationPlaybackControlsWithThen,
  type ValueAnimationTransition,
  animate,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
} from 'motion/react';
import {
  type AgentState,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  useTrackVolume,
} from '@livekit/components-react';
import { LocalAudioTrack, RemoteAudioTrack } from 'livekit-client';

const DEFAULT_SPEED = 5;
const DEFAULT_AMPLITUDE = 0.025;
const DEFAULT_FREQUENCY = 10;
const DEFAULT_TRANSITION: ValueAnimationTransition = { duration: 0.2, ease: 'easeOut' };
// Under reduced motion, shape changes jump to their target and only opacity fades.
const INSTANT_TRANSITION: ValueAnimationTransition = { duration: 0 };
// Under reduced motion, listening and thinking hold the midpoint of their opacity pulse.
const REDUCED_MOTION_DIMMED_OPACITY = 0.65;

function useAnimatedValue<T>(initialValue: T) {
  const [value, setValue] = useState(initialValue);
  const motionValue = useMotionValue(initialValue);
  const controlsRef = useRef<AnimationPlaybackControlsWithThen | null>(null);
  useMotionValueEvent(motionValue, 'change', (value) => setValue(value as T));

  const animateFn = useCallback(
    (targetValue: T | T[], transition: ValueAnimationTransition) => {
      controlsRef.current = animate(motionValue, targetValue, transition);
    },
    [motionValue],
  );

  return { value, controls: controlsRef, animate: animateFn };
}

interface UseAgentAudioVisualizerWaveAnimatorArgs {
  state?: AgentState;
  audioTrack?: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder;
  volume?: number;
}

export function useAgentAudioVisualizerWave({
  state,
  audioTrack,
  volume: volumeProp,
}: UseAgentAudioVisualizerWaveAnimatorArgs) {
  const [speed, setSpeed] = useState(DEFAULT_SPEED);
  const { value: amplitude, animate: animateAmplitude } = useAnimatedValue(DEFAULT_AMPLITUDE);
  const { value: frequency, animate: animateFrequency } = useAnimatedValue(DEFAULT_FREQUENCY);
  const { value: opacity, animate: animateOpacity } = useAnimatedValue(1.0);

  const trackVolume = useTrackVolume(audioTrack as TrackReference, {
    fftSize: 512,
    smoothingTimeConstant: 0.55,
  });
  const volume = volumeProp ?? trackVolume;
  const prefersReducedMotion = useReducedMotion() ?? false;

  useEffect(() => {
    if (prefersReducedMotion) {
      // Hold one still frame per state: no opacity pulse and no volume-driven wave.
      switch (state) {
        case 'disconnected':
          animateAmplitude(0, INSTANT_TRANSITION);
          animateFrequency(0, INSTANT_TRANSITION);
          animateOpacity(1.0, DEFAULT_TRANSITION);
          return;
        case 'listening':
          animateAmplitude(DEFAULT_AMPLITUDE, INSTANT_TRANSITION);
          animateFrequency(DEFAULT_FREQUENCY, INSTANT_TRANSITION);
          animateOpacity(REDUCED_MOTION_DIMMED_OPACITY, DEFAULT_TRANSITION);
          return;
        case 'thinking':
        case 'connecting':
        case 'initializing':
          animateAmplitude(DEFAULT_AMPLITUDE / 4, INSTANT_TRANSITION);
          animateFrequency(DEFAULT_FREQUENCY * 4, INSTANT_TRANSITION);
          animateOpacity(REDUCED_MOTION_DIMMED_OPACITY, DEFAULT_TRANSITION);
          return;
        case 'speaking':
        default:
          animateAmplitude(DEFAULT_AMPLITUDE, INSTANT_TRANSITION);
          animateFrequency(DEFAULT_FREQUENCY, INSTANT_TRANSITION);
          animateOpacity(1.0, DEFAULT_TRANSITION);
          return;
      }
    }

    switch (state) {
      case 'disconnected':
        setSpeed(DEFAULT_SPEED);
        animateAmplitude(0, DEFAULT_TRANSITION);
        animateFrequency(0, DEFAULT_TRANSITION);
        animateOpacity(1.0, DEFAULT_TRANSITION);
        return;
      case 'listening':
        setSpeed(DEFAULT_SPEED);
        animateAmplitude(DEFAULT_AMPLITUDE, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY, DEFAULT_TRANSITION);
        animateOpacity([1.0, 0.3], {
          duration: 0.75,
          repeat: Infinity,
          repeatType: 'mirror',
        });
        return;
      case 'thinking':
      case 'connecting':
      case 'initializing':
        setSpeed(DEFAULT_SPEED * 4);
        animateAmplitude(DEFAULT_AMPLITUDE / 4, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY * 4, DEFAULT_TRANSITION);
        animateOpacity([1.0, 0.3], {
          duration: 0.4,
          repeat: Infinity,
          repeatType: 'mirror',
        });
        return;
      case 'speaking':
      default:
        setSpeed(DEFAULT_SPEED * 2);
        animateAmplitude(DEFAULT_AMPLITUDE, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY, DEFAULT_TRANSITION);
        animateOpacity(1.0, DEFAULT_TRANSITION);
        return;
    }
  }, [state, prefersReducedMotion, setSpeed, animateAmplitude, animateFrequency, animateOpacity]);

  useEffect(() => {
    if (state === 'speaking' && !prefersReducedMotion) {
      animateAmplitude(0.015 + 0.4 * volume, { duration: 0 });
      animateFrequency(20 + 60 * volume, { duration: 0 });
    }
  }, [state, volume, prefersReducedMotion, animateAmplitude, animateFrequency]);

  return {
    prefersReducedMotion,
    speed,
    amplitude,
    frequency,
    opacity,
  };
}
