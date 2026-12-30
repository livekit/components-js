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

  // Queues animation frames so each test frame runs every pending callback exactly once
  function useFrameQueue() {
    let frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      frameQueue.set(++nextFrameId, cb);
      return nextFrameId;
    };
    (globalThis as any).cancelAnimationFrame = (id: number) => {
      frameQueue.delete(id);
    };
    return () => {
      const callbacks = [...frameQueue.values()];
      frameQueue = new Map();
      for (const cb of callbacks) cb(performance.now());
    };
  }

  // Captures the observer callback so the test decides when the canvas becomes visible
  function useIntersectionObserver() {
    const observer: { callback?: IntersectionObserverCallback } = {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          observer.callback = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    return observer;
  }

  // Fake WebGL context: every method is a no-op that returns an object, except `drawArrays`
  function useFakeWebGL() {
    const drawArrays = vi.fn();
    const overrides: Record<string, unknown> = { drawArrays, getExtension: () => null };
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
    return drawArrays;
  }

  const FS = 'void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }';

  it('draws once per frame when the IntersectionObserver reports the canvas as visible', () => {
    const runFrame = useFrameQueue();
    const observer = useIntersectionObserver();
    const drawArrays = useFakeWebGL();

    render(<ReactShaderToy fs={FS} />);

    // The first frame runs init(), which starts the draw loop.
    runFrame();
    // The observer's first callback reports the canvas as visible while the loop is running.
    observer.callback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );

    drawArrays.mockClear();
    const frameCount = 10;
    for (let i = 0; i < frameCount; i++) runFrame();

    expect(drawArrays).toHaveBeenCalledTimes(frameCount);
  });

  it('draws only when its uniforms change while paused', () => {
    const runFrame = useFrameQueue();
    useIntersectionObserver();
    const drawArrays = useFakeWebGL();
    const uniforms = (value: number) => ({ uValue: { type: '1f', value } });

    const { rerender } = render(<ReactShaderToy fs={FS} paused uniforms={uniforms(1)} />);
    // The first frame runs init(), and the next draws the first picture
    runFrame();
    runFrame();
    drawArrays.mockClear();

    for (let i = 0; i < 5; i++) runFrame();
    expect(drawArrays).not.toHaveBeenCalled();

    rerender(<ReactShaderToy fs={FS} paused uniforms={uniforms(1)} />);
    runFrame();
    expect(drawArrays).not.toHaveBeenCalled();

    rerender(<ReactShaderToy fs={FS} paused uniforms={uniforms(2)} />);
    for (let i = 0; i < 5; i++) runFrame();
    expect(drawArrays).toHaveBeenCalledTimes(1);
  });

  it('draws every frame again when it resumes', () => {
    const runFrame = useFrameQueue();
    useIntersectionObserver();
    const drawArrays = useFakeWebGL();

    const { rerender } = render(<ReactShaderToy fs={FS} paused />);
    runFrame();
    runFrame();

    rerender(<ReactShaderToy fs={FS} />);
    drawArrays.mockClear();
    for (let i = 0; i < 5; i++) runFrame();
    expect(drawArrays).toHaveBeenCalledTimes(5);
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

  it('calls onUnsupported when the browser has no WebGL', async () => {
    const onUnsupported = vi.fn();
    render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        onUnsupported={onUnsupported}
      />,
    );

    await waitFor(() => expect(onUnsupported).toHaveBeenCalledTimes(1));
  });
});
