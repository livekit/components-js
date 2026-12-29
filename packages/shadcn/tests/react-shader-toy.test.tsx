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

  it('draws once per frame when the IntersectionObserver reports the canvas as visible', () => {
    // Queue animation frames so each test frame runs every pending callback exactly once.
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

    // Capture the observer callback so the test decides when the canvas becomes visible.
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

    // Fake WebGL context: every method is a no-op that returns an object, except the overrides.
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

    render(
      <ReactShaderToy fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }" />,
    );

    // The first frame runs init(), which starts the draw loop.
    runFrame();
    // The observer's first callback reports the canvas as visible while the loop is running.
    intersectionCallback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );

    drawArrays.mockClear();
    const frameCount = 10;
    for (let i = 0; i < frameCount; i++) runFrame();

    expect(drawArrays).toHaveBeenCalledTimes(frameCount);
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

  it('calls onUnsupported and stops drawing when the WebGL context is lost', () => {
    let frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
      frameQueue.set(++nextFrameId, cb);
      return nextFrameId;
    };
    globalThis.cancelAnimationFrame = (id: number) => {
      frameQueue.delete(id);
    };
    const runFrame = () => {
      const callbacks = [...frameQueue.values()];
      frameQueue = new Map();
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

    let contextLost = false;
    const drawArrays = vi.fn();
    const overrides: Record<string, unknown> = {
      drawArrays,
      isContextLost: () => contextLost,
      getExtension: () => null,
    };
    const noops = new Map<PropertyKey, () => object>();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return new Proxy(
        {},
        {
          get: (_, prop) => {
            if (prop === 'canvas') return this;
            if (prop in overrides) return overrides[prop as string];
            if (!noops.has(prop)) noops.set(prop, () => ({}));
            return noops.get(prop);
          },
        },
      );
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const onUnsupported = vi.fn();
    const { container } = render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        onUnsupported={onUnsupported}
      />,
    );

    runFrame(); // init()
    runFrame(); // first draw
    expect(drawArrays).toHaveBeenCalledTimes(1);

    drawArrays.mockClear();
    contextLost = true;
    const canvas = container.querySelector('canvas')!;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));

    // Subsequent frames and intersection updates should not draw on the lost context
    intersectionCallback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    for (let i = 0; i < 5; i++) runFrame();

    expect(onUnsupported).toHaveBeenCalledTimes(1);
    expect(drawArrays).not.toHaveBeenCalled();
  });

  it('releases WebGL resources before losing the context on unmount without calling onUnsupported', () => {
    let frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
      frameQueue.set(++nextFrameId, cb);
      return nextFrameId;
    };
    globalThis.cancelAnimationFrame = (id: number) => {
      frameQueue.delete(id);
    };
    const runFrame = () => {
      const callbacks = [...frameQueue.values()];
      frameQueue = new Map();
      for (const cb of callbacks) cb(performance.now());
    };

    const callOrder: string[] = [];
    let canvasEl: HTMLCanvasElement | null = null;
    const loseContext = vi.fn(() => {
      callOrder.push('loseContext');
      // Browsers dispatch webglcontextlost when loseContext() is called
      canvasEl?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    const overrides: Record<string, unknown> = {
      isContextLost: () => false,
      useProgram: (program: unknown) => {
        if (program === null) callOrder.push('useProgram(null)');
      },
      deleteProgram: () => callOrder.push('deleteProgram'),
      deleteBuffer: () => callOrder.push('deleteBuffer'),
      getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null),
    };
    const noops = new Map<PropertyKey, () => object>();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return new Proxy(
        {},
        {
          get: (_, prop) => {
            if (prop === 'canvas') return this;
            if (prop in overrides) return overrides[prop as string];
            if (!noops.has(prop)) noops.set(prop, () => ({}));
            return noops.get(prop);
          },
        },
      );
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const onUnsupported = vi.fn();
    const { container, unmount } = render(
      <ReactShaderToy
        fs="void mainImage(out vec4 fragColor, in vec2 fragCoord){ fragColor = vec4(1.0); }"
        onUnsupported={onUnsupported}
      />,
    );
    canvasEl = container.querySelector('canvas');
    runFrame(); // init()

    callOrder.length = 0;
    unmount();

    expect(callOrder).toEqual(['useProgram(null)', 'deleteProgram', 'deleteBuffer', 'loseContext']);
    expect(onUnsupported).not.toHaveBeenCalled();
  });
});
