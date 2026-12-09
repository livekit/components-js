import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  AgentAudioVisualizerBar,
  normalizeVolumeBands,
} from '@/components/agents-ui/agent-audio-visualizer-bar';
import * as LiveKitComponents from '@livekit/components-react';

// Mock the @livekit/components-react hooks
vi.mock('@livekit/components-react', async () => {
  const actual = await vi.importActual('@livekit/components-react');
  return {
    ...actual,
    useMultibandTrackVolume: vi.fn(() => [0, 0, 0, 0, 0]),
  };
});

// Mock the custom hook
vi.mock('@/hooks/agents-ui/use-agent-audio-visualizer-bar', () => ({
  useAgentAudioVisualizerBarAnimator: vi.fn(() => [0]),
}));

describe('AgentAudioVisualizerBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders by default', () => {
    render(<AgentAudioVisualizerBar data-testid="bar-viz" />);
    expect(screen.getByTestId('bar-viz')).toBeInTheDocument();
  });

  it('applies html attributes (id, class, style, aria)', () => {
    render(
      <AgentAudioVisualizerBar
        id="bar-viz"
        className="custom-class"
        style={{ opacity: 0.5 }}
        aria-label="Bar visualizer"
      />,
    );
    const visualizer = screen.getByLabelText('Bar visualizer');
    expect(visualizer).toHaveAttribute('id', 'bar-viz');
    expect(visualizer).toHaveClass('custom-class');
    expect(visualizer).toHaveStyle({ opacity: '0.5' });
  });

  it('applies click handler', () => {
    const onClick = vi.fn();
    render(<AgentAudioVisualizerBar data-testid="bar-viz" onClick={onClick} />);
    const visualizer = screen.getByTestId('bar-viz');
    fireEvent.click(visualizer);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('passes state to root data attribute', () => {
    render(<AgentAudioVisualizerBar state="thinking" data-testid="bar-viz" />);
    expect(screen.getByTestId('bar-viz')).toHaveAttribute('data-lk-state', 'thinking');
  });

  it('applies color style from color prop', () => {
    render(<AgentAudioVisualizerBar color="#123456" data-testid="bar-viz" />);
    expect(screen.getByTestId('bar-viz')).toHaveStyle({ color: 'rgb(18, 52, 86)' });
  });

  it('renders bars with index/highlight attributes', () => {
    const { container } = render(<AgentAudioVisualizerBar barCount={3} />);
    const bars = container.querySelectorAll('[data-lk-index]');
    expect(bars).toHaveLength(3);
    expect(bars[0]).toHaveAttribute('data-lk-index', '0');
    expect(bars[1]).toHaveAttribute('data-lk-index', '1');
    expect(bars[2]).toHaveAttribute('data-lk-index', '2');
    expect(bars[0]).toHaveAttribute('data-lk-highlighted', 'true');
  });

  it('uses multiband volume for speaking state with audio track', () => {
    const mockTrack = {} as any;
    vi.mocked(LiveKitComponents.useMultibandTrackVolume).mockReturnValue([0.5, 0.7, 0.3, 0.6, 0.4]);
    render(<AgentAudioVisualizerBar state="speaking" audioTrack={mockTrack} />);
    expect(LiveKitComponents.useMultibandTrackVolume).toHaveBeenCalledWith(
      mockTrack,
      expect.objectContaining({ bands: 5, loPass: 100, hiPass: 200 }),
    );
  });

  it('accepts a single custom div child and clones it per bar', () => {
    const { container } = render(
      <AgentAudioVisualizerBar barCount={3}>
        <div data-testid="custom-bar" className="custom-bar" />
      </AgentAudioVisualizerBar>,
    );
    const bars = container.querySelectorAll('[data-testid="custom-bar"]');

    expect(bars).toHaveLength(3);
    bars.forEach((bar, idx) => {
      expect(bar).toHaveClass('custom-bar');
      expect(bar).toHaveAttribute('data-lk-index', String(idx));
    });
  });

  it('uses volumeBands prop instead of the hook value when speaking', () => {
    vi.mocked(LiveKitComponents.useMultibandTrackVolume).mockReturnValue([0.1, 0.1, 0.1]);
    const { container } = render(
      <AgentAudioVisualizerBar state="speaking" barCount={3} volumeBands={[1, 0.5, 0]} />,
    );
    const bars = container.querySelectorAll('[data-lk-index]');
    expect(bars[0]).toHaveStyle({ height: '100%' });
    expect(bars[1]).toHaveStyle({ height: '50%' });
    expect(bars[2]).toHaveStyle({ height: '0%' });
  });

  it('still zeroes bars when not speaking even if volumeBands is supplied', () => {
    const { container } = render(
      <AgentAudioVisualizerBar state="connecting" barCount={3} volumeBands={[1, 1, 1]} />,
    );
    const bars = container.querySelectorAll('[data-lk-index]');
    bars.forEach((bar) => {
      expect(bar).toHaveStyle({ height: '0%' });
    });
  });

  it('trims excess volumeBands values to match barCount', () => {
    const { container } = render(
      <AgentAudioVisualizerBar state="speaking" barCount={2} volumeBands={[1, 0.5, 0]} />,
    );
    const bars = container.querySelectorAll('[data-lk-index]');
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveStyle({ height: '100%' });
    expect(bars[1]).toHaveStyle({ height: '50%' });
  });

  it('pads volumeBands by duplicating the last value to match barCount', () => {
    const { container } = render(
      <AgentAudioVisualizerBar state="speaking" barCount={4} volumeBands={[1, 0.5]} />,
    );
    const bars = container.querySelectorAll('[data-lk-index]');
    expect(bars).toHaveLength(4);
    expect(bars[0]).toHaveStyle({ height: '100%' });
    expect(bars[1]).toHaveStyle({ height: '50%' });
    expect(bars[2]).toHaveStyle({ height: '50%' });
    expect(bars[3]).toHaveStyle({ height: '50%' });
  });

  it('throws when children is not a single element', () => {
    expect(() =>
      render(
        <AgentAudioVisualizerBar barCount={3}>
          <div />
          <div />
        </AgentAudioVisualizerBar>,
      ),
    ).toThrow('AgentAudioVisualizerBar children must be a single element.');
  });
});

describe('normalizeVolumeBands', () => {
  it('returns the array unchanged when the length already matches', () => {
    expect(normalizeVolumeBands([0.1, 0.2, 0.3], 3)).toEqual([0.1, 0.2, 0.3]);
  });

  it('trims excess trailing values', () => {
    expect(normalizeVolumeBands([0.1, 0.2, 0.3, 0.4], 2)).toEqual([0.1, 0.2]);
  });

  it('pads by duplicating the last value', () => {
    expect(normalizeVolumeBands([0.1, 0.2], 4)).toEqual([0.1, 0.2, 0.2, 0.2]);
  });

  it('pads a single-element array by duplicating it', () => {
    expect(normalizeVolumeBands([0.5], 3)).toEqual([0.5, 0.5, 0.5]);
  });

  it('pads an empty array with 0s', () => {
    expect(normalizeVolumeBands([], 3)).toEqual([0, 0, 0]);
  });

  describe('motion', () => {
    const heights = (container: HTMLElement) =>
      [...container.querySelectorAll<HTMLElement>('[data-lk-index]')].map((el) => el.style.height);

    it('passes the resolved motion mode to the animator', async () => {
      const { useAgentAudioVisualizerBarAnimator } =
        await import('@/hooks/agents-ui/use-agent-audio-visualizer-bar');
      render(<AgentAudioVisualizerBar state="listening" motion="still" />);
      expect(useAgentAudioVisualizerBarAnimator).toHaveBeenLastCalledWith(
        'listening',
        expect.any(Number),
        expect.any(Number),
        'still',
      );
    });

    it('scales voice-driven bar heights by motion mode', () => {
      const loud = [1, 1, 1, 1, 1];
      const full = render(
        <AgentAudioVisualizerBar state="speaking" volumeBands={loud} motion="full" />,
      );
      expect(heights(full.container)).toEqual(Array(5).fill('100%'));
      full.unmount();

      const calm = render(
        <AgentAudioVisualizerBar state="speaking" volumeBands={loud} motion="calm" />,
      );
      expect(heights(calm.container)).toEqual(Array(5).fill('44%'));
      calm.unmount();

      const still = render(
        <AgentAudioVisualizerBar state="speaking" volumeBands={loud} motion="still" />,
      );
      expect(heights(still.container)).toEqual(Array(5).fill('20%'));
    });

    it('does not pass the motion prop to the DOM', () => {
      render(<AgentAudioVisualizerBar data-testid="bar-viz" motion="calm" />);
      expect(screen.getByTestId('bar-viz')).not.toHaveAttribute('motion');
    });
  });
});
