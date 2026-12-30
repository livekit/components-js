import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AgentAudioVisualizerAura } from '@/components/agents-ui/agent-audio-visualizer-aura';
import { useAgentAudioVisualizerAura } from '@/hooks/agents-ui/use-agent-audio-visualizer-aura';
import { act } from 'react';

const mockReactShaderToy = vi.fn();
const mockRadial = vi.fn();

vi.mock('@/components/agents-ui/agent-audio-visualizer-radial', () => ({
  AgentAudioVisualizerRadial: (props: Record<string, unknown>) => {
    mockRadial(props);
    return <div data-testid={props['data-testid'] as string} data-fallback="radial" />;
  },
}));

vi.mock('@/components/agents-ui/react-shader-toy', () => ({
  ReactShaderToy: (props: Record<string, unknown>) => {
    mockReactShaderToy(props);
    return <div data-testid="shader-toy" />;
  },
}));

function lastUniform(name: string) {
  const shaderProps = mockReactShaderToy.mock.calls.at(-1)?.[0] as {
    uniforms?: Record<string, { value: number | number[] }>;
  };
  return shaderProps.uniforms?.[name]?.value;
}

function lastUModeValue() {
  return lastUniform('uMode');
}

// jsdom doesn't compute `color-mix()`, so report the probe's color the way browsers do
let probeColor = '';
const realGetComputedStyle = window.getComputedStyle;
function mockProbeColor(color: string) {
  probeColor = color;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const computed = realGetComputedStyle(element, pseudo);
    return element.matches('span[aria-hidden]')
      ? Object.create(computed, { color: { get: () => probeColor } })
      : computed;
  });
}

vi.mock('@/hooks/agents-ui/use-agent-audio-visualizer-aura', () => ({
  useAgentAudioVisualizerAura: vi.fn(() => ({
    speed: 1,
    scale: 0.2,
    amplitude: 0.4,
    frequency: 0.6,
    brightness: 0.8,
  })),
}));

describe('AgentAudioVisualizerAura', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders by default', () => {
    render(<AgentAudioVisualizerAura data-testid="aura-viz" />);
    expect(screen.getByTestId('aura-viz')).toBeInTheDocument();
  });

  it('applies html attributes (id, class, style, aria)', () => {
    render(
      <AgentAudioVisualizerAura
        id="aura-viz"
        className="custom-class"
        style={{ opacity: 0.7 }}
        aria-label="Aura visualizer"
      />,
    );
    const visualizer = screen.getByLabelText('Aura visualizer');
    expect(visualizer).toHaveAttribute('id', 'aura-viz');
    expect(visualizer).toHaveClass('custom-class');
    expect(visualizer).toHaveStyle({ opacity: '0.7' });
  });

  it('applies click handler', () => {
    const onClick = vi.fn();
    render(<AgentAudioVisualizerAura data-testid="aura-viz" onClick={onClick} />);
    const visualizer = screen.getByTestId('aura-viz');
    fireEvent.click(visualizer);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('passes state to root data attribute', () => {
    render(<AgentAudioVisualizerAura state="listening" data-testid="aura-viz" />);
    expect(screen.getByTestId('aura-viz')).toHaveAttribute('data-lk-state', 'listening');
  });

  it('draws the shader only on change when motion is still', () => {
    const { rerender } = render(<AgentAudioVisualizerAura motion="still" />);
    expect(mockReactShaderToy.mock.calls.at(-1)?.[0].paused).toBe(true);

    rerender(<AgentAudioVisualizerAura motion="full" />);
    expect(mockReactShaderToy.mock.calls.at(-1)?.[0].paused).toBe(false);
  });

  it('forwards volume to the underlying hook', () => {
    render(<AgentAudioVisualizerAura state="speaking" volume={0.6} />);

    expect(useAgentAudioVisualizerAura).toHaveBeenCalledWith('speaking', undefined, 0.6, 'auto');
  });

  it('forwards the motion setting to the underlying hook', () => {
    render(<AgentAudioVisualizerAura state="speaking" volume={0.6} motion="calm" />);

    expect(useAgentAudioVisualizerAura).toHaveBeenCalledWith('speaking', undefined, 0.6, 'calm');
  });

  describe('color', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('uses text-primary when no color is set', () => {
      render(<AgentAudioVisualizerAura data-testid="aura-viz" />);
      const root = screen.getByTestId('aura-viz');
      expect(root).toHaveClass('text-primary');
      expect(root.style.color).toBe('');
    });

    it('lets a text color class replace text-primary', () => {
      render(<AgentAudioVisualizerAura className="text-muted-foreground" data-testid="aura-viz" />);
      const root = screen.getByTestId('aura-viz');
      expect(root).toHaveClass('text-muted-foreground');
      expect(root).not.toHaveClass('text-primary');
    });

    it('sets the color prop as the text color', () => {
      render(<AgentAudioVisualizerAura color="var(--primary)" data-testid="aura-viz" />);
      expect(screen.getByTestId('aura-viz').style.color).toBe('var(--primary)');
    });

    it('keeps a text color set through style', () => {
      render(<AgentAudioVisualizerAura style={{ color: 'var(--brand)' }} data-testid="aura-viz" />);
      expect(screen.getByTestId('aura-viz').style.color).toBe('var(--brand)');
    });

    it('passes the text color to the shader', () => {
      mockProbeColor('color(srgb 0.1 0.2 0.3)');
      render(<AgentAudioVisualizerAura />);
      expect(lastUniform('uColor')).toEqual([0.1, 0.2, 0.3]);
    });

    it('shows the shader a frame after mount, in the color the theme has reached by then', async () => {
      mockProbeColor('color(srgb 0.1 0.2 0.3)');
      render(<AgentAudioVisualizerAura />);
      expect(mockReactShaderToy.mock.calls.at(-1)?.[0].style.visibility).toBe('hidden');

      probeColor = 'color(srgb 0.4 0.5 0.6)';
      await waitFor(() =>
        expect(mockReactShaderToy.mock.calls.at(-1)?.[0].style.visibility).toBeUndefined(),
      );
      expect(lastUniform('uColor')).toEqual([0.4, 0.5, 0.6]);
    });
  });

  describe('theme mode', () => {
    afterEach(() => {
      document.documentElement.classList.remove('dark');
    });

    it('uses light mode when <html> has no dark class', () => {
      render(<AgentAudioVisualizerAura />);
      expect(lastUModeValue()).toBe(1.0);
    });

    it('uses dark mode when <html> has the dark class', () => {
      document.documentElement.classList.add('dark');
      render(<AgentAudioVisualizerAura />);
      expect(lastUModeValue()).toBe(0.0);
    });

    it('follows the dark class when the page theme changes', async () => {
      render(<AgentAudioVisualizerAura />);
      expect(lastUModeValue()).toBe(1.0);

      document.documentElement.classList.add('dark');
      await waitFor(() => expect(lastUModeValue()).toBe(0.0));

      document.documentElement.classList.remove('dark');
      await waitFor(() => expect(lastUModeValue()).toBe(1.0));
    });

    it('prefers the themeMode prop over the page theme', () => {
      document.documentElement.classList.add('dark');
      render(<AgentAudioVisualizerAura themeMode="light" />);
      expect(lastUModeValue()).toBe(1.0);
    });
  });

  describe('without WebGL', () => {
    function reportUnsupported() {
      const { onUnsupported } = mockReactShaderToy.mock.calls.at(-1)?.[0] as {
        onUnsupported: () => void;
      };
      act(() => onUnsupported());
    }

    it('falls back to AgentAudioVisualizerRadial with the same props', () => {
      render(
        <AgentAudioVisualizerAura
          size="sm"
          state="listening"
          color="#123456"
          volume={0.4}
          motion="calm"
          className="custom-class"
          data-testid="aura-viz"
        />,
      );
      reportUnsupported();

      expect(screen.queryByTestId('shader-toy')).not.toBeInTheDocument();
      expect(screen.getByTestId('aura-viz')).toHaveAttribute('data-fallback', 'radial');
      expect(mockRadial.mock.calls.at(-1)?.[0]).toMatchObject({
        size: 'sm',
        state: 'listening',
        color: '#123456',
        volumeBands: [0.4],
        motion: 'calm',
        className: 'aspect-square custom-class',
      });
    });

    it('shows a custom fallback, or nothing for null', () => {
      const { rerender } = render(<AgentAudioVisualizerAura fallback={<p>Listening</p>} />);
      reportUnsupported();
      expect(screen.getByText('Listening')).toBeInTheDocument();
      expect(mockRadial).not.toHaveBeenCalled();

      rerender(<AgentAudioVisualizerAura fallback={null} data-testid="aura-viz" />);
      expect(screen.queryByTestId('aura-viz')).not.toBeInTheDocument();
      expect(mockRadial).not.toHaveBeenCalled();
    });
  });
});
