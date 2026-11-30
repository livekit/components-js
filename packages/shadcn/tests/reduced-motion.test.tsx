import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';
import type { AgentState } from '@livekit/components-react';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import { AgentAudioVisualizerGrid } from '@/components/agents-ui/agent-audio-visualizer-grid';
import { AgentAudioVisualizerRadial } from '@/components/agents-ui/agent-audio-visualizer-radial';
import { useAgentAudioVisualizerBarAnimator } from '@/hooks/agents-ui/use-agent-audio-visualizer-bar';
import { useAgentAudioVisualizerGridAnimator } from '@/hooks/agents-ui/use-agent-audio-visualizer-grid';
import { useAgentAudioVisualizerRadialAnimator } from '@/hooks/agents-ui/use-agent-audio-visualizer-radial';
import { usePrefersReducedMotion } from '@/hooks/agents-ui/use-prefers-reduced-motion';

// The components only need volume bands from props, so skip the Web Audio analysis.
vi.mock('@livekit/components-react', async () => {
  const actual = await vi.importActual('@livekit/components-react');
  return {
    ...actual,
    useMultibandTrackVolume: vi.fn(() => []),
  };
});

// Stubs `window.matchMedia` for `(prefers-reduced-motion: reduce)` and lets a test flip it.
function stubReducedMotion(initial: boolean) {
  let matches = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return query === '(prefers-reduced-motion: reduce)' && matches;
      },
      media: query,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    })),
  );
  return {
    set(value: boolean) {
      matches = value;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

// Renders a sequencer hook, then advances time well past several steps and collects every value
// it returned along the way.
function collectSteps<T>(useHook: () => T, durationMs = 5000) {
  const seen: string[] = [];
  const { result } = renderHook(() => {
    const value = useHook();
    seen.push(JSON.stringify(value));
    return value;
  });
  act(() => {
    vi.advanceTimersByTime(durationMs);
  });
  return { result, distinct: new Set(seen) };
}

describe('prefers-reduced-motion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('usePrefersReducedMotion', () => {
    it('is false when matchMedia is unavailable', () => {
      vi.stubGlobal('matchMedia', undefined);
      const { result } = renderHook(() => usePrefersReducedMotion());
      expect(result.current).toBe(false);
    });

    it('follows the media query and its changes', () => {
      const media = stubReducedMotion(true);
      const { result } = renderHook(() => usePrefersReducedMotion());
      expect(result.current).toBe(true);

      media.set(false);
      expect(result.current).toBe(false);
    });
  });

  describe.each([
    ['bar', (state: AgentState) => useAgentAudioVisualizerBarAnimator(state, 5, 100)],
    ['radial', (state: AgentState) => useAgentAudioVisualizerRadialAnimator(state, 12, 100)],
    ['grid', (state: AgentState) => useAgentAudioVisualizerGridAnimator(state, 5, 5, 100)],
  ] as const)('%s sequencer', (_, useSequencer) => {
    it('steps through the connecting pattern by default', () => {
      stubReducedMotion(false);
      const { distinct } = collectSteps(() => useSequencer('connecting'));
      expect(distinct.size).toBeGreaterThan(2);
    });

    it.each(['connecting', 'initializing', 'listening', 'thinking'] as const)(
      'holds one step while %s under reduced motion',
      (state) => {
        stubReducedMotion(true);
        const { distinct } = collectSteps(() => useSequencer(state));
        // The first render may come before the effect that sets the state's sequence.
        expect(distinct.size).toBeLessThanOrEqual(2);
      },
    );
  });

  describe('volume-driven components', () => {
    const loudBands = [1, 1, 1, 1, 1];

    it('bar keeps bars at rest height while speaking under reduced motion', () => {
      stubReducedMotion(true);
      const { container } = render(
        <AgentAudioVisualizerBar state="speaking" barCount={5} volumeBands={loudBands} />,
      );
      const bars = container.querySelectorAll<HTMLElement>('[data-lk-index]');
      expect(bars).toHaveLength(5);
      bars.forEach((bar) => {
        expect(bar.style.height).toBe('0%');
        expect(bar).toHaveAttribute('data-lk-highlighted', 'true');
      });
    });

    it('bar follows the volume while speaking by default', () => {
      stubReducedMotion(false);
      const { container } = render(
        <AgentAudioVisualizerBar state="speaking" barCount={5} volumeBands={loudBands} />,
      );
      const bars = container.querySelectorAll<HTMLElement>('[data-lk-index]');
      bars.forEach((bar) => expect(bar.style.height).toBe('100%'));
    });

    it('radial keeps bars at rest height while speaking under reduced motion', () => {
      stubReducedMotion(true);
      const { container } = render(
        <AgentAudioVisualizerRadial state="speaking" barCount={4} volumeBands={[1, 1, 1, 1]} />,
      );
      container.querySelectorAll<HTMLElement>('[data-lk-index]').forEach((bar) => {
        expect(bar.style.height).toBe('0px');
      });
    });

    it('radial only spins while thinking when motion is allowed', () => {
      const { container } = render(<AgentAudioVisualizerRadial state="thinking" barCount={4} />);
      expect(container.firstElementChild?.className).toContain(
        'has-data-[lk-state=thinking]:motion-safe:animate-spin',
      );
    });

    it('grid highlights only the middle row while speaking under reduced motion', () => {
      stubReducedMotion(true);
      const { container } = render(
        <AgentAudioVisualizerGrid
          state="speaking"
          rowCount={5}
          columnCount={5}
          volumeBands={loudBands}
        />,
      );
      const highlighted = Array.from(
        container.querySelectorAll('[data-lk-highlighted="true"]'),
        (cell) => Number(cell.getAttribute('data-lk-index')),
      );
      expect(highlighted).toEqual([10, 11, 12, 13, 14]);
    });
  });
});
