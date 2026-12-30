import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { TileLayout } from '@/components/agents-ui/blocks/agent-session-view-01/components/tile-view';

vi.mock('@livekit/components-react', async () => {
  const actual = await vi.importActual('@livekit/components-react');
  return {
    ...actual,
    useVoiceAssistant: () => ({ state: 'listening' }),
    useTracks: () => [],
    useLocalParticipant: () => ({ localParticipant: { getTrackPublication: () => undefined } }),
    useMultibandTrackVolume: () => [0, 0, 0, 0, 0],
    useTrackVolume: () => 0,
  };
});

// jsdom has no WebGL
vi.mock('@/components/agents-ui/react-shader-toy', () => ({
  ReactShaderToy: () => <canvas />,
}));

describe('TileLayout', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it.each(['bar', 'wave', 'grid', 'radial', 'aura'] as const)(
    'renders the %s visualizer without unknown DOM props',
    (type) => {
      render(<TileLayout isChatOpen={false} audioVisualizer={{ type }} />);
      expect(consoleError).not.toHaveBeenCalled();
    },
  );
});
