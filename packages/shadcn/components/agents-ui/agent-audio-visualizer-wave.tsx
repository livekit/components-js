'use client';

import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { type VariantProps, cva } from 'class-variance-authority';
import { type AgentState, type TrackReferenceOrPlaceholder } from '@livekit/components-react';

import { ReactShaderToy } from '@/components/agents-ui/react-shader-toy';
import { useAgentAudioVisualizerWave } from '@/hooks/agents-ui/use-agent-audio-visualizer-wave';
import { type AgentMotionPreference, useAgentMotion } from '@/hooks/agents-ui/use-agent-motion';
import { cn } from '@/lib/utils';
import type { LocalAudioTrack, RemoteAudioTrack } from 'livekit-client';

// #1FD5F9, the default color, which the root's `text-[#1FD5F9]` class sets
const DEFAULT_RGB = [0x1f / 255, 0xd5 / 255, 0xf9 / 255];

const shaderSource = `
const float TAU = 6.28318530718;

// Noise for dithering
vec2 randFibo(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.xx + p.yx) * p.xy);
}

// Luma for alpha
float luma(vec3 color) {
  return dot(color, vec3(0.299, 0.587, 0.114));
}

// RGB to HSV
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

// HSV to RGB
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

// Bell curve function for attenuation from center with rounded top
float bellCurve(float distanceFromCenter, float maxDistance) {
  float normalizedDistance = distanceFromCenter / maxDistance;
  // Use cosine with high power for smooth rounded top
  return pow(cos(normalizedDistance * (3.14159265359 / 4.0)), 16.0);
}

// Calculate the sine wave
float oscilloscopeWave(float x, float centerX, float time) {
  float relativeX = x - centerX;
  float maxDistance = centerX;
  float distanceFromCenter = abs(relativeX);

  // Apply bell curve for amplitude attenuation
  float bell = bellCurve(distanceFromCenter, maxDistance);

  // Calculate wave with uniforms and bell curve attenuation
  float wave = sin(relativeX * uFrequency + time * uSpeed) * uAmplitude * bell;

  return wave;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 pos = uv - 0.5;

  // Calculate center and positions
  float centerX = 0.5;
  float centerY = 0.5;
  float x = uv.x;
  float y = uv.y;

  // Convert line width from pixels to UV space
  // Use the average of width and height to handle aspect ratio
  float pixelSize = 2.0 / (iResolution.x + iResolution.y);
  float lineWidthUV = uLineWidth * pixelSize;
  float smoothingUV = uSmoothing * pixelSize;

  // Find minimum distance to the wave by sampling nearby points
  // This gives us consistent line width without high-frequency artifacts
  const int NUM_SAMPLES = 50; // Must be const for GLSL loop
  float minDist = 1000.0;
  float sampleRange = 0.02; // Range to search for closest point

  for(int i = 0; i < NUM_SAMPLES; i++) {
    float offset = (float(i) / float(NUM_SAMPLES - 1) - 0.5) * sampleRange;
    float sampleX = x + offset;
    float waveY = centerY + oscilloscopeWave(sampleX, centerX, iTime);

    // Calculate distance from current pixel to this point on the wave
    vec2 wavePoint = vec2(sampleX, waveY);
    vec2 currentPoint = vec2(x, y);
    float dist = distance(currentPoint, wavePoint);

    minDist = min(minDist, dist);
  }

  // Solid line with smooth edges using minimum distance
  float line = smoothstep(lineWidthUV + smoothingUV, lineWidthUV - smoothingUV, minDist);

  vec3 color = uColor;
  if(abs(uColorShift) > 0.01) {
    // Keep the center 50% at base color, then ramp shift across outer 25% on each side.
    float centerBandHalfWidth = 0.2;
    float edgeBandWidth = 0.5;
    float distanceFromCenter = abs(x - centerX);
    float edgeFactor = clamp((distanceFromCenter - centerBandHalfWidth) / edgeBandWidth, 0.0, 1.0);
    vec3 hsv = rgb2hsv(color);
    // Hue shift is zero in the center band and strongest at far edges.
    hsv.x = fract(hsv.x + edgeFactor * uColorShift * 0.3);
    color = hsv2rgb(hsv);
  }

  // Apply line intensity
  color *= line;

  // Add dithering for smoother gradients
  // color += (randFibo(fragCoord).x - 0.5) / 255.0;

  // Calculate alpha based on line intensity
  float alpha = line * uMix;

  fragColor = vec4(color * uMix, alpha);
}`;

interface WaveShaderProps {
  /**
   * Draws only when a value changes instead of every frame, for when the visualizer is still.
   * @default false
   */
  paused?: boolean;
  /**
   * Class name
   * @default ''
   */
  className?: string;
  /**
   * Speed of the oscilloscope
   * @default 10
   */
  speed?: number;
  /**
   * Amplitude of the oscilloscope
   * @default 0.02
   */
  amplitude?: number;
  /**
   * Frequency of the oscilloscope
   * @default 20.0
   */
  frequency?: number;
  /**
   * Color of the oscilloscope. Any CSS color, including theme variables such as `var(--primary)`.
   * When omitted, uses the text color set on the component, such as a `text-primary` class.
   */
  color?: string;
  /**
   * Hue shift amount applied toward the outside of the wave. Center remains at the base color.
   * @default 0.05
   */
  colorShift?: number;
  /**
   * Mix of the oscilloscope
   * @default 1.0
   */
  mix?: number;
  /**
   * Line width of the oscilloscope in pixels
   * @default 2.0
   */
  lineWidth?: number;
  /**
   * Blur of the oscilloscope in pixels
   * @default 0.5
   */
  blur?: number;
}

const COLOR_PROBE_STYLE = {
  // Browsers report a color mixed in sRGB as `color(srgb r g b)`, with 0–1 channels, whatever
  // format the color itself is in
  color: 'color-mix(in srgb, currentColor 100%, transparent)',
};

/**
 * Reads the text color from a probe rendered inside the component, as the 0–1 RGB a shader uniform
 * needs, and reads it again when it changes. `settled` turns true a frame after mount, once a theme
 * that the app applies in an effect, such as next-themes without a server render, has taken hold.
 */
function useCurrentColorRgb() {
  const probeRef = useRef<HTMLSpanElement>(null);
  const [rgb, setRgb] = useState(DEFAULT_RGB);
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe) return;

    // Fires `transitionend` whenever the color changes, such as with the theme. Important, so it
    // outlasts the `transition: none !important` that theme switchers such as next-themes add
    const transitionOn = () => probe.style.setProperty('transition', 'color 1ms', 'important');
    transitionOn();

    const read = () => {
      const channels = getComputedStyle(probe)
        .color.match(/^color\(srgb ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)/)
        ?.slice(1)
        // Colors outside sRGB, such as a vivid `oklch()`, have channels outside 0–1
        .map((channel) => Math.min(Math.max(Number(channel), 0), 1));
      if (!channels) return;
      setRgb((prev) => (prev.every((channel, idx) => channel === channels[idx]) ? prev : channels));
    };

    // Keeps the probe's transition from reaching `onTransitionEnd` handlers around the component
    const onTransitionEnd = (event: TransitionEvent) => {
      event.stopPropagation();
      read();
    };

    read();
    probe.addEventListener('transitionend', onTransitionEnd);

    // Reads the color the theme has reached by the first frame, with the transition off so the
    // read gets the new color instead of the start of a transition to it
    const frame = requestAnimationFrame(() => {
      probe.style.setProperty('transition', 'none', 'important');
      read();
      transitionOn();
      setSettled(true);
    });

    return () => {
      cancelAnimationFrame(frame);
      probe.removeEventListener('transitionend', onTransitionEnd);
    };
  }, []);

  return { probeRef, rgb, settled };
}

function WaveShader({
  speed = 10,
  color,
  colorShift = 0.05,
  mix = 1.0,
  amplitude = 0.02,
  frequency = 20.0,
  lineWidth = 2.0,
  blur = 0.5,
  paused = false,
  ref,
  className,
  style,
  ...props
}: WaveShaderProps & ComponentProps<'div'>) {
  const { probeRef, rgb: rgbColor, settled } = useCurrentColorRgb();
  const [isUnsupported, setIsUnsupported] = useState(false);
  const rootClassName = cn('text-[#1FD5F9]', className);
  const rootStyle = color === undefined ? style : { ...style, color };

  if (isUnsupported) {
    return (
      <div
        ref={ref}
        className={cn('flex items-center', rootClassName)}
        style={rootStyle}
        {...props}
      >
        {/* Without WebGL, a flat line at the same width and opacity */}
        <div
          data-slot="wave-fallback"
          className="w-full bg-current"
          style={{ height: lineWidth, opacity: mix }}
        />
      </div>
    );
  }

  return (
    <div ref={ref} className={rootClassName} style={rootStyle} {...props}>
      <span ref={probeRef} aria-hidden="true" className="absolute" style={COLOR_PROBE_STYLE} />
      <ReactShaderToy
        onUnsupported={() => setIsUnsupported(true)}
        fs={shaderSource}
        paused={paused}
        devicePixelRatio={globalThis.devicePixelRatio ?? 1}
        uniforms={{
          uSpeed: { type: '1f', value: speed },
          uAmplitude: { type: '1f', value: amplitude },
          uFrequency: { type: '1f', value: frequency },
          uMix: { type: '1f', value: mix },
          uLineWidth: { type: '1f', value: lineWidth },
          uSmoothing: { type: '1f', value: blur },
          uColor: { type: '3fv', value: rgbColor },
          uColorShift: { type: '1f', value: colorShift },
        }}
        onError={(error) => {
          console.error('Shader error:', error);
        }}
        onWarning={(warning) => {
          console.warn('Shader warning:', warning);
        }}
        // Hidden until the color has settled, so it never shows the color from before the theme
        style={{ width: '100%', height: '100%', visibility: settled ? undefined : 'hidden' }}
      />
    </div>
  );
}

WaveShader.displayName = 'WaveShader';

export const AgentAudioVisualizerWaveVariants = cva(['aspect-square'], {
  variants: {
    size: {
      icon: 'h-[24px]',
      sm: 'h-[56px]',
      md: 'h-[112px]',
      lg: 'h-[224px]',
      xl: 'h-[448px]',
    },
  },
  defaultVariants: {
    size: 'lg',
  },
});

export interface AgentAudioVisualizerWaveProps {
  /**
   * The size of the visualizer.
   * @defaultValue 'lg'
   */
  size?: 'icon' | 'sm' | 'md' | 'lg' | 'xl';
  /**
   * The agent state.
   * @defaultValue 'speaking'
   */
  state?: AgentState;
  /**
   * The color of the wave. Any CSS color, including theme variables such as `var(--primary)`,
   * which follow the page's light and dark mode. You can also set it with a text color class, such
   * as `text-primary`. Alpha is ignored; set `opacity` on the visualizer instead.
   * @defaultValue '#1FD5F9'
   */
  color?: string;
  /**
   * The color shift of the wave. Higher values increase hue variation toward the edges.
   * @defaultValue 0.05
   */
  colorShift?: number;
  /**
   * The line width of the wave in pixels.
   * @defaultValue 2.0
   */
  lineWidth?: number;
  /**
   * The blur of the wave in pixels.
   * @defaultValue 0.5
   */
  blur?: number;
  /**
   * The audio track to visualize. Can be a local/remote audio track or a track reference.
   */
  audioTrack?: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder;
  /**
   * Volume value (0-1) to use instead of the value computed from the audioTrack.
   */
  volume?: number;
  /**
   * How much the visualizer may move. `auto` (the default) follows the user's
   * `prefers-reduced-motion` setting and uses `calm` when it is set. `calm` keeps showing
   * the agent state and voice with slow, small motion; `still` stops ongoing motion.
   */
  motion?: AgentMotionPreference;
  /**
   * Additional CSS class names to apply to the container.
   */
  className?: string;
}

/**
 * A wave-style audio visualizer that responds to agent state and audio levels.
 * Displays an animated wave that reacts to the current agent state (connecting, thinking, speaking, etc.)
 * and audio volume when speaking.
 *
 * @extends ComponentProps<'div'>
 *
 * @example ```tsx
 * <AgentAudioVisualizerWave
 *   size="lg"
 *   state="speaking"
 *   color="#1FD5F9"
 *   colorShift={0.3}
 *   lineWidth={2}
 *   blur={0.5}
 *   audioTrack={audioTrack}
 * />
 * ```
 */
export function AgentAudioVisualizerWave({
  size = 'lg',
  state = 'speaking',
  color,
  colorShift = 0.05,
  lineWidth,
  blur,
  audioTrack,
  volume,
  motion = 'auto',
  className,
  ref,
  ...props
}: AgentAudioVisualizerWaveProps &
  ComponentProps<'div'> &
  VariantProps<typeof AgentAudioVisualizerWaveVariants>) {
  const _lineWidth = useMemo(() => {
    if (lineWidth !== undefined) {
      return lineWidth;
    }
    switch (size) {
      case 'icon':
      case 'sm':
        return 2;
      default:
        return 1;
    }
  }, [lineWidth, size]);

  const { speed, amplitude, frequency, opacity } = useAgentAudioVisualizerWave({
    state,
    audioTrack,
    volume,
    motion,
  });
  // Still frames don't change, so the shader only draws when a value does
  const paused = useAgentMotion(motion) === 'still';

  return (
    <WaveShader
      ref={ref}
      paused={paused}
      data-lk-state={state}
      speed={speed}
      color={color}
      colorShift={colorShift}
      mix={opacity}
      amplitude={amplitude}
      frequency={frequency}
      lineWidth={_lineWidth}
      blur={blur}
      className={cn(
        AgentAudioVisualizerWaveVariants({ size }),
        'mask-[linear-gradient(90deg,transparent_0%,black_20%,black_80%,transparent_100%)]',
        className,
      )}
      {...props}
    />
  );
}
