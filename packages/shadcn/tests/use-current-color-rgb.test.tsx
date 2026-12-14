import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useCurrentColorRgb } from '@/hooks/agents-ui/use-current-color-rgb';

const FALLBACK = [0.5, 0.5, 0.5];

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

function ColorReader() {
  const { probeProps, rgb, settled } = useCurrentColorRgb(FALLBACK);
  return (
    <div>
      <span {...probeProps} />
      <output data-testid="rgb">{rgb.join(' ')}</output>
      <output data-testid="settled">{String(settled)}</output>
    </div>
  );
}

function probe(container: HTMLElement) {
  return container.querySelector<HTMLElement>('span[aria-hidden]')!;
}

describe('useCurrentColorRgb', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the text color as 0–1 RGB', () => {
    mockProbeColor('color(srgb 0.1 0.2 0.3)');
    render(<ColorReader />);
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.1 0.2 0.3');
  });

  it('clamps colors outside sRGB', () => {
    mockProbeColor('color(srgb -0.2 0.5 1.1)');
    render(<ColorReader />);
    expect(screen.getByTestId('rgb')).toHaveTextContent('0 0.5 1');
  });

  it('reads rgb() from browsers without color-mix()', () => {
    mockProbeColor('rgb(51, 102, 255)');
    render(<ColorReader />);
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.2 0.4 1');
  });

  it('ignores the alpha of rgba()', () => {
    mockProbeColor('rgba(51, 102, 255, 0.5)');
    render(<ColorReader />);
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.2 0.4 1');
  });

  it('keeps the fallback when it cannot parse the color', () => {
    mockProbeColor('oklch(0.6 0.2 40)');
    render(<ColorReader />);
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.5 0.5 0.5');
  });

  it('reads the color again when it changes', () => {
    mockProbeColor('color(srgb 0.1 0.2 0.3)');
    const { container } = render(<ColorReader />);

    probeColor = 'color(srgb 0.4 0.5 0.6)';
    fireEvent(probe(container), new Event('transitionend'));
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.4 0.5 0.6');
  });

  it('keeps its color transition when the page turns transitions off', () => {
    const { container } = render(<ColorReader />);
    expect(probe(container).style.getPropertyPriority('transition')).toBe('important');
  });

  it("keeps the probe's transitionend from reaching handlers around it", () => {
    const onTransitionEnd = vi.fn();
    const { container } = render(
      <div onTransitionEnd={onTransitionEnd}>
        <ColorReader />
      </div>,
    );
    fireEvent(probe(container), new Event('transitionend', { bubbles: true }));
    expect(onTransitionEnd).not.toHaveBeenCalled();
  });

  it('settles a frame after mount, with the color the theme has reached by then', async () => {
    mockProbeColor('color(srgb 0.1 0.2 0.3)');
    render(<ColorReader />);
    expect(screen.getByTestId('settled')).toHaveTextContent('false');

    probeColor = 'color(srgb 0.4 0.5 0.6)';
    await waitFor(() => expect(screen.getByTestId('settled')).toHaveTextContent('true'));
    expect(screen.getByTestId('rgb')).toHaveTextContent('0.4 0.5 0.6');
  });
});
