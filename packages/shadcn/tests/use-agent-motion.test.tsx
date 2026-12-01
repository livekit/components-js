import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import {
  CALM_SPEED_SHARE,
  CALM_STEP_FACTOR,
  CALM_VOICE_SHARE,
  type AgentMotion,
  type AgentMotionPreference,
  bandsForMotion,
  pulseForMotion,
  speedForMotion,
  stepIntervalForMotion,
  useAgentMotion,
  voiceForMotion,
} from '@/hooks/agents-ui/use-agent-motion';
import { useAgentAudioVisualizerBarAnimator } from '@/hooks/agents-ui/use-agent-audio-visualizer-bar';
import { useAgentAudioVisualizerGridAnimator } from '@/hooks/agents-ui/use-agent-audio-visualizer-grid';

function mockReducedMotion(reduced: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduced && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

describe('useAgentMotion', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('is full when the user has not asked for reduced motion', () => {
    mockReducedMotion(false);
    const { result } = renderHook(() => useAgentMotion());
    expect(result.current).toBe('full');
  });

  it('is calm when the user prefers reduced motion', () => {
    mockReducedMotion(true);
    const { result } = renderHook(() => useAgentMotion('auto'));
    expect(result.current).toBe('calm');
  });

  it('lets an explicit preference win over the OS setting', () => {
    mockReducedMotion(true);
    expect(renderHook(() => useAgentMotion('full')).result.current).toBe('full');
    expect(renderHook(() => useAgentMotion('still')).result.current).toBe('still');
  });

  it('follows the OS setting when it changes', () => {
    let reduced = false;
    const listeners = new Set<() => void>();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return reduced;
      },
      media: query,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;

    const { result, unmount } = renderHook(() => useAgentMotion());
    expect(result.current).toBe('full');

    act(() => {
      reduced = true;
      listeners.forEach((listener) => listener());
    });
    expect(result.current).toBe('calm');

    unmount();
    expect(listeners.size).toBe(0);
  });

  // Resolves the motion mode inside <MotionConfig reducedMotion={reducedMotion}>
  const motionInConfig = (
    reducedMotion: 'always' | 'never' | 'user',
    preference?: AgentMotionPreference,
  ) => {
    let motion: AgentMotion | undefined;
    function Probe() {
      motion = useAgentMotion(preference);
      return null;
    }
    render(
      <MotionConfig reducedMotion={reducedMotion}>
        <Probe />
      </MotionConfig>,
    );
    return motion;
  };

  it('is calm inside <MotionConfig reducedMotion="always">', () => {
    mockReducedMotion(false);
    expect(motionInConfig('always')).toBe('calm');
  });

  it('follows the OS setting inside <MotionConfig reducedMotion="user">', () => {
    mockReducedMotion(true);
    expect(motionInConfig('user')).toBe('calm');
    mockReducedMotion(false);
    expect(motionInConfig('user')).toBe('full');
  });

  it('keeps following the OS setting with reducedMotion="never", which is also the default', () => {
    mockReducedMotion(true);
    expect(motionInConfig('never')).toBe('calm');
  });

  it('lets an explicit preference win over MotionConfig', () => {
    mockReducedMotion(false);
    expect(motionInConfig('always', 'full')).toBe('full');
  });

  it('is full when matchMedia is unavailable', () => {
    // @ts-expect-error simulating an environment without matchMedia
    window.matchMedia = undefined;
    const { result } = renderHook(() => useAgentMotion());
    expect(result.current).toBe('full');
  });
});

describe('motion helpers', () => {
  it('steps patterns more slowly in calm mode and not at all in still mode', () => {
    expect(stepIntervalForMotion(100, 'full')).toBe(100);
    expect(stepIntervalForMotion(100, 'calm')).toBe(100 * CALM_STEP_FACTOR);
    expect(stepIntervalForMotion(100, 'still')).toBeNull();
  });

  it('slows the ambient flow in calm mode and stops it in still mode', () => {
    expect(speedForMotion(20, 'full')).toBe(20);
    expect(speedForMotion(20, 'calm')).toBeCloseTo(20 * CALM_SPEED_SHARE);
    expect(speedForMotion(20, 'still')).toBe(0);
  });

  it('keeps a share of the voice-driven motion around the resting value', () => {
    expect(voiceForMotion(0.2, 1, 'full')).toBe(1);
    expect(voiceForMotion(0.2, 1, 'calm')).toBeCloseTo(0.2 + 0.8 * CALM_VOICE_SHARE);
    expect(voiceForMotion(0.2, 1, 'still')).toBe(0.2);
    expect(bandsForMotion([0, 0.6, 1], 'still')).toEqual([0.2, 0.2, 0.2]);
    expect(bandsForMotion([0, 0.6, 1], 'full')).toEqual([0, 0.6, 1]);
  });

  it('makes pulses slow and shallow in calm mode and holds the midpoint in still mode', () => {
    const transition = { duration: 0.4, repeat: Infinity, repeatType: 'mirror' as const };
    expect(pulseForMotion(0.5, 2.5, transition, 'full')).toEqual({
      target: [0.5, 2.5],
      transition,
    });

    const calm = pulseForMotion(0.5, 2.5, transition, 'calm');
    const [low, high] = calm.target as number[];
    expect(high - low).toBeCloseTo(2 * CALM_VOICE_SHARE);
    expect((low + high) / 2).toBeCloseTo(1.5);
    expect(calm.transition.duration).toBeCloseTo(1.6);

    expect(pulseForMotion(0.5, 2.5, transition, 'still').target).toBe(1.5);
  });
});

describe('state patterns by motion mode', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // The listening pattern alternates between the center bar and no bar
  const framesSeen = (motion: 'full' | 'calm' | 'still' | undefined, ms: number) => {
    const { result } = renderHook(() =>
      useAgentAudioVisualizerBarAnimator('listening', 5, 100, motion),
    );
    const seen = new Set<string>([JSON.stringify(result.current)]);
    for (let elapsed = 0; elapsed < ms; elapsed += 16) {
      act(() => {
        vi.advanceTimersByTime(16);
      });
      seen.add(JSON.stringify(result.current));
    }
    return seen;
  };

  it('blinks in full mode', () => {
    expect(framesSeen('full', 500).size).toBe(2);
  });

  it('holds the first frame in still mode', () => {
    expect([...framesSeen('still', 500)]).toEqual([JSON.stringify([2])]);
  });

  it('steps more slowly in calm mode', () => {
    // 200ms covers two full-mode steps but no calm step (300ms)
    expect(framesSeen('calm', 200).size).toBe(1);
    expect(framesSeen('calm', 400).size).toBe(2);
  });

  it('follows the OS setting when a hook is used on its own', () => {
    const originalMatchMedia = window.matchMedia;
    try {
      mockReducedMotion(true);
      // No motion argument: the hook defaults to auto, so it steps at the calm pace
      expect(framesSeen(undefined, 200).size).toBe(1);
      mockReducedMotion(false);
      expect(framesSeen(undefined, 200).size).toBe(2);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('holds the grid pattern in still mode', () => {
    const { result } = renderHook(() =>
      useAgentAudioVisualizerGridAnimator('thinking', 5, 5, 100, { motion: 'still' }),
    );
    const first = result.current;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toEqual(first);
  });
});
