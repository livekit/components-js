import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, screen, fireEvent } from '@testing-library/react';
import { ReactShaderToy } from '@/components/agents-ui/react-shader-toy';

describe('ReactShaderToy', () => {
  const getContextMock = vi.fn(() => null);
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(getContextMock as any);
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };
    (globalThis as any).cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    getContextMock.mockClear();
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders a canvas element', () => {
    const { container } = render(
      <ReactShaderToy fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }" />,
    );
    expect(container.querySelector('canvas')).toBeInTheDocument();
  });

  it('applies html attributes (id, class, style, aria)', () => {
    render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        id="shader-canvas"
        className="custom-class"
        style={{ opacity: 0.7 }}
        aria-label="Shader canvas"
      />,
    );
    const canvas = screen.getByLabelText('Shader canvas');
    expect(canvas).toHaveAttribute('id', 'shader-canvas');
    expect(canvas).toHaveClass('custom-class');
    expect(canvas).toHaveStyle({ opacity: '0.7' });
  });

  it('applies click handler', () => {
    const onClick = vi.fn();
    render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        data-testid="shader-canvas"
        onClick={onClick}
      />,
    );
    const canvas = screen.getByTestId('shader-canvas');
    fireEvent.click(canvas);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('requests a WebGL context on mount', async () => {
    render(
      <ReactShaderToy fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }" />,
    );

    await waitFor(() => {
      expect(getContextMock).toHaveBeenCalledWith('webgl', expect.any(Object));
    });
  });

  // Queues animation frames so each test frame runs every pending callback exactly once, captures
  // the IntersectionObserver callback so the test decides when the canvas becomes visible, and
  // fakes a WebGL context that counts draws.
  function setupFakeWebGL() {
    let frameQueue: FrameRequestCallback[] = [];
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      frameQueue.push(cb);
      return frameQueue.length;
    };
    const runFrame = () => {
      const callbacks = frameQueue;
      frameQueue = [];
      for (const cb of callbacks) cb(performance.now());
    };

    let intersectionCallback: IntersectionObserverCallback | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersectionCallback = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    const reportVisible = () =>
      intersectionCallback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );

    // Every method is a no-op that returns an object, except the overrides.
    const drawArrays = vi.fn();
    const uniform1f = vi.fn();
    const overrides: Record<string, unknown> = {
      drawArrays,
      uniform1f,
      getExtension: () => null,
    };
    const noops = new Map<PropertyKey, () => object>();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return new Proxy(
        {},
        {
          // An arrow function keeps `this` bound to the canvas that requested the context.
          get: (_, prop) => {
            if (prop === 'canvas') return this;
            if (prop in overrides) return overrides[prop as string];
            if (!noops.has(prop)) noops.set(prop, () => ({}));
            return noops.get(prop);
          },
        },
      );
    } as any);

    return { runFrame, reportVisible, drawArrays, uniform1f };
  }

  const timeShader =
    'uniform float uValue; void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(sin(iTime) * uValue); }';

  it('draws once per frame when the IntersectionObserver reports the canvas as visible', () => {
    const { runFrame, reportVisible, drawArrays } = setupFakeWebGL();

    render(
      <ReactShaderToy fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }" />,
    );

    // The first frame runs init(), which starts the draw loop.
    runFrame();
    // The observer's first callback reports the canvas as visible while the loop is running.
    reportVisible();

    drawArrays.mockClear();
    const frameCount = 10;
    for (let i = 0; i < frameCount; i++) runFrame();

    expect(drawArrays).toHaveBeenCalledTimes(frameCount);
  });

  describe('paused', () => {
    it('draws one still frame and stops the loop', () => {
      const { runFrame, reportVisible, drawArrays } = setupFakeWebGL();

      render(<ReactShaderToy fs={timeShader} paused />);
      runFrame(); // init()
      reportVisible();
      for (let i = 0; i < 10; i++) runFrame();

      expect(drawArrays).toHaveBeenCalledTimes(1);
    });

    it('does not advance iTime', () => {
      const { runFrame, reportVisible, uniform1f } = setupFakeWebGL();
      vi.spyOn(performance, 'now').mockReturnValueOnce(1000).mockReturnValue(5000);

      const { rerender } = render(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 1 } }} paused />,
      );
      runFrame(); // init()
      runFrame(); // first draw
      reportVisible();
      // A uniform change redraws the still frame a few seconds later.
      rerender(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 2 } }} paused />,
      );
      runFrame();

      // uValue and iTime both go through uniform1f; every iTime value must be 0.
      const values = uniform1f.mock.calls.map(([, value]) => value);
      expect(values).toContain(2);
      expect(values.filter((value) => value !== 1 && value !== 2).every((v) => v === 0)).toBe(true);
    });

    it('redraws once when uniforms change', () => {
      const { runFrame, drawArrays } = setupFakeWebGL();

      const { rerender } = render(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 1 } }} paused />,
      );
      runFrame(); // init()
      runFrame(); // first draw
      drawArrays.mockClear();

      rerender(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 2 } }} paused />,
      );
      for (let i = 0; i < 10; i++) runFrame();

      expect(drawArrays).toHaveBeenCalledTimes(1);
    });

    it('does not redraw when a re-render passes the same uniform values', () => {
      const { runFrame, drawArrays } = setupFakeWebGL();

      const { rerender } = render(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 1 } }} paused />,
      );
      runFrame(); // init()
      runFrame(); // first draw
      drawArrays.mockClear();

      rerender(
        <ReactShaderToy fs={timeShader} uniforms={{ uValue: { type: '1f', value: 1 } }} paused />,
      );
      for (let i = 0; i < 10; i++) runFrame();

      expect(drawArrays).not.toHaveBeenCalled();
    });

    it('resumes the loop when unpaused', () => {
      const { runFrame, drawArrays } = setupFakeWebGL();

      const { rerender } = render(<ReactShaderToy fs={timeShader} paused />);
      runFrame(); // init()
      runFrame(); // first draw
      drawArrays.mockClear();

      rerender(<ReactShaderToy fs={timeShader} paused={false} />);
      for (let i = 0; i < 10; i++) runFrame();

      expect(drawArrays).toHaveBeenCalledTimes(10);
    });
  });

  it('applies custom inline styles', () => {
    const { container } = render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        style={{ backgroundColor: 'red' }}
      />,
    );
    const canvas = container.querySelector('canvas');
    expect(canvas).toBeInTheDocument();
    expect(canvas?.getAttribute('style')).toContain('background-color');
  });
});
