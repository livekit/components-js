import { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import {
  AgentAudioVisualizerEyes,
  type AgentAudioVisualizerEyesControls,
} from '@/components/agents-ui/agent-audio-visualizer-eyes';
import {
  BASE_EYE,
  resolveExpression,
  useTransientMood,
  visemeInWord,
  wordVisemes,
} from '@/hooks/agents-ui/use-agent-audio-visualizer-eyes';

vi.mock('@livekit/components-react', async () => {
  const actual = await vi.importActual('@livekit/components-react');
  return {
    ...actual,
    useTrackVolume: vi.fn(() => 0),
    useMultibandTrackVolume: vi.fn(() => []),
  };
});

describe('AgentAudioVisualizerEyes', () => {
  it('renders by default', () => {
    render(<AgentAudioVisualizerEyes data-testid="eyes" />);
    expect(screen.getByTestId('eyes')).toBeInTheDocument();
  });

  it('applies html attributes (id, class, style, aria)', () => {
    render(
      <AgentAudioVisualizerEyes
        id="eyes"
        className="custom-class"
        style={{ opacity: 0.6 }}
        aria-label="Agent face"
      />,
    );
    const visualizer = screen.getByRole('img', { name: 'Agent face' });
    expect(visualizer).toHaveAttribute('id', 'eyes');
    expect(visualizer).toHaveClass('custom-class');
    expect(visualizer).toHaveStyle({ opacity: '0.6' });
  });

  it('applies click handler', () => {
    const onClick = vi.fn();
    render(<AgentAudioVisualizerEyes data-testid="eyes" onClick={onClick} />);
    fireEvent.click(screen.getByTestId('eyes'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('names the state and mood', () => {
    render(<AgentAudioVisualizerEyes state="speaking" mood="happy" />);
    const visualizer = screen.getByRole('img', { name: 'Agent speaking, happy' });
    expect(visualizer).toHaveAttribute('data-lk-state', 'speaking');
    expect(visualizer).toHaveAttribute('data-lk-mood', 'happy');
  });

  it('leaves out the mood when there is none', () => {
    render(<AgentAudioVisualizerEyes state="listening" />);
    const visualizer = screen.getByRole('img', { name: 'Agent listening' });
    expect(visualizer).not.toHaveAttribute('data-lk-mood');
  });

  it('keeps a color from style when no color prop is given', () => {
    render(<AgentAudioVisualizerEyes style={{ color: '#123456' }} data-testid="eyes" />);
    expect(screen.getByTestId('eyes')).toHaveStyle({ color: 'rgb(18, 52, 86)' });
  });

  it('applies color style from color prop', () => {
    render(<AgentAudioVisualizerEyes color="#123456" data-testid="eyes" />);
    expect(screen.getByTestId('eyes')).toHaveStyle({ color: 'rgb(18, 52, 86)' });
  });

  it('draws two eyes', () => {
    const { container } = render(<AgentAudioVisualizerEyes />);
    expect(container.querySelector('[data-lk-eye="left"]')).toBeInTheDocument();
    expect(container.querySelector('[data-lk-eye="right"]')).toBeInTheDocument();
  });

  it('draws the body in the chosen shape', () => {
    const { container } = render(<AgentAudioVisualizerEyes shape="ghost" fill="none" outline />);
    const body = container.querySelector('[data-lk-silhouette]');
    expect(body).toHaveAttribute('data-lk-silhouette', 'ghost');
    expect(body).toHaveAttribute('data-lk-fill', 'none');
    expect(body).toHaveAttribute('data-lk-outline');
  });

  it('draws no body when the shape is none', () => {
    const { container } = render(<AgentAudioVisualizerEyes shape="none" />);
    expect(container.querySelector('[data-lk-silhouette]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-lk-eye="left"]')).toBeInTheDocument();
  });

  it('draws a mouth only when asked', () => {
    const { container, rerender } = render(<AgentAudioVisualizerEyes />);
    expect(container.querySelector('[data-lk-mouth]')).not.toBeInTheDocument();
    rerender(<AgentAudioVisualizerEyes mouth="slot" />);
    expect(container.querySelector('[data-lk-mouth]')).toHaveAttribute('data-lk-mouth', 'slot');
  });

  it('draws sockets and catchlights when asked', () => {
    const { container, rerender } = render(<AgentAudioVisualizerEyes />);
    expect(container.querySelector('[data-lk-socket]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-lk-reflection]')).not.toBeInTheDocument();
    rerender(<AgentAudioVisualizerEyes sockets reflection />);
    expect(container.querySelectorAll('[data-lk-socket]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-lk-reflection]')).toHaveLength(2);
  });

  it('colors the eyes with eyeColor', () => {
    const { container } = render(<AgentAudioVisualizerEyes eyeColor="#ff0000" />);
    const eye = container.querySelector('[data-lk-eye="left"] path[style]');
    expect(eye).toHaveStyle({ fill: '#ff0000' });
  });

  it('exposes blink and lookAt through controlRef', () => {
    const controlRef = createRef<AgentAudioVisualizerEyesControls>();
    render(<AgentAudioVisualizerEyes controlRef={controlRef} />);
    expect(controlRef.current).not.toBeNull();
    act(() => {
      controlRef.current?.blink();
      controlRef.current?.lookAt({ x: 1, y: 0 });
      controlRef.current?.lookAt(null);
    });
  });
});

describe('resolveExpression', () => {
  it('layers the mood on top of the state', () => {
    const neutral = resolveExpression('listening', null);
    const sad = resolveExpression('listening', 'sad');
    expect(neutral.pulse).toBe('breathe');
    expect(sad.left.brow).toBeLessThan(neutral.left.brow);
    expect(sad.mouth.curve).toBeLessThan(0);
  });

  it('ignores the mood while there is no agent', () => {
    expect(resolveExpression('connecting', 'angry')).toEqual(resolveExpression('connecting', null));
  });

  it("keeps the speaking pulse over a mood's", () => {
    expect(resolveExpression('speaking', 'excited').pulse).toBe('speak');
    expect(resolveExpression('listening', 'excited').pulse).toBe('bounce');
  });

  it('scales the tables to a custom resting eye', () => {
    const round = { ...BASE_EYE, w: 50, h: 50, r: 25 };
    const expression = resolveExpression('listening', null, round);
    // Listening widens the default eye from 50 × 92 to 54 × 102; a round eye grows by the same share
    expect(expression.left.w).toBeCloseTo(54);
    expect(expression.left.h).toBeCloseTo(50 * (102 / 92));
  });
});

describe('useTransientMood', () => {
  it('shows a mood that lasts across turns on each turn', () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(
        ({ state }: { state: 'speaking' | 'listening' }) => useTransientMood('happy', state, 1000),
        { initialProps: { state: 'speaking' as 'speaking' | 'listening' } },
      );
      expect(result.current).toBe('happy');
      rerender({ state: 'listening' });
      act(() => vi.advanceTimersByTime(1000));
      expect(result.current).toBeNull();
      rerender({ state: 'speaking' });
      expect(result.current).toBe('happy');
    } finally {
      vi.useRealTimers();
    }
  });

  it('relaxes a mood that arrives outside speech', () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(
        ({ mood }: { mood: 'sad' | null }) => useTransientMood(mood, 'listening', 1000),
        { initialProps: { mood: null as 'sad' | null } },
      );
      rerender({ mood: 'sad' });
      expect(result.current).toBe('sad');
      act(() => vi.advanceTimersByTime(1000));
      expect(result.current).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('visemes', () => {
  it('reads the mouth shapes of a word', () => {
    expect(wordVisemes('hello')).toEqual(['ee', 'oh']);
    expect(wordVisemes('bomb')).toEqual(['mm', 'oh', 'mm']);
    expect(wordVisemes('shh')).toEqual(['ah']);
  });

  it('finds the viseme partway through a word', () => {
    expect(visemeInWord('hello', 0)).toBe('ee');
    expect(visemeInWord('hello', 0.9)).toBe('oh');
  });
});
