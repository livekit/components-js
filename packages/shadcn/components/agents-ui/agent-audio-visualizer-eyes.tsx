'use client';

import {
  type ComponentProps,
  type CSSProperties,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { type VariantProps, cva } from 'class-variance-authority';
import { motion as m, useMotionValue, useSpring, useTransform } from 'motion/react';
import { type LocalAudioTrack, type RemoteAudioTrack } from 'livekit-client';
import {
  type AgentMood,
  type AgentState,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  useTrackVolume,
} from '@livekit/components-react';
import { cn } from '@/lib/utils';
import {
  type AgentMotion,
  type AgentMotionPreference,
  useAgentMotion,
  voiceForMotion,
} from '@/hooks/agents-ui/use-agent-motion';
import {
  type Expression,
  type EyePose,
  type EyesBlink,
  type EyesGaze,
  type EyesPulse,
  type Gaze,
  type MouthPose,
  type Viseme,
  VISEME_SHAPES,
  clamp,
  useAgentAudioVisualizerEyes,
  useTrackVisemes,
} from '@/hooks/agents-ui/use-agent-audio-visualizer-eyes';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/** The body's silhouette, or `none` for eyes with no body. */
export type AgentEyesBodyShape =
  | 'none'
  | 'circle'
  | 'squircle'
  | 'square'
  | 'pill'
  | 'hexagon'
  | 'triangle'
  | 'cloud'
  | 'blob'
  | 'drop'
  | 'ghost';
/** What fills the body: a `solid` color, or `none` for an outline alone. */
export type AgentEyesBodyFill = 'solid' | 'none';
/** The eye's silhouette: `tall`, a standing capsule, or `round`, a circle. */
export type AgentEyesEyeShape = 'tall' | 'round';
/** A feature's size: small, medium or large. */
export type AgentEyesFeatureSize = 's' | 'm' | 'l';
/** How far apart the eyes sit. */
export type AgentEyesEyeGap = 'close' | 'normal' | 'wide';
/** Corner rounding of the eyes. */
export type AgentEyesFriendliness = 'sharp' | 'medium' | 'rounded';
/** How the mouth is drawn, or `none` for no mouth. */
export type AgentEyesMouthShape = 'none' | 'line' | 'slot';

export interface AgentAudioVisualizerEyesControls {
  /** Blinks once. */
  blink: () => void;
  /** Steers the gaze, -1 … 1 on both axes, until released with `null`. */
  lookAt: (gaze: Gaze | null) => void;
}

// ---------------------------------------------------------------------------
// Body geometry. Every shape lives in a 100 × 100 box.
// ---------------------------------------------------------------------------

type Point = [number, number];

const f2 = (n: number) => n.toFixed(2);

function circlePath(cx: number, cy: number, r: number) {
  return `M${f2(cx - r)} ${f2(cy)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`;
}

function rectPath(x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  return `M${f2(x + r)} ${f2(y)}H${f2(x + w - r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + w)} ${f2(y + r)}V${f2(y + h - r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + w - r)} ${f2(y + h)}H${f2(x + r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x)} ${f2(y + h - r)}V${f2(y + r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + r)} ${f2(y)}Z`;
}

/** A closed polygon with every corner softened by a curve of up to `radius`. */
function roundPolygonPath(points: Point[], radius: number) {
  const toward = (from: Point, to: Point): Point => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const t = Math.min(radius, Math.hypot(dx, dy) / 2) / Math.hypot(dx, dy);
    return [from[0] + dx * t, from[1] + dy * t];
  };
  const d = points.map((p, i) => {
    const a = toward(p, points[(i - 1 + points.length) % points.length]);
    const b = toward(p, points[(i + 1) % points.length]);
    return `${i === 0 ? 'M' : 'L'}${f2(a[0])} ${f2(a[1])}Q${f2(p[0])} ${f2(p[1])} ${f2(b[0])} ${f2(b[1])}`;
  });
  return `${d.join('')}Z`;
}

/** Points of a regular polygon. Angles in degrees, 0 = right, clockwise. */
function ring(cx: number, cy: number, r: number, count: number, rotation = -90): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const a = ((rotation + (i * 360) / count) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

/** A soft blob: a closed Catmull-Rom curve through points at the given radii around (cx, cy). */
function blobPath(cx: number, cy: number, radii: number[], rotation = -90) {
  const n = radii.length;
  const pts: Point[] = radii.map((r, i) => {
    const a = ((rotation + (i * 360) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => pts[(i + k + n) % n]);
    d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)} ${f2(p1[1] + (p2[1] - p0[1]) / 6)} `;
    d += `${f2(p2[0] - (p3[0] - p1[0]) / 6)} ${f2(p2[1] - (p3[1] - p1[1]) / 6)} `;
    d += `${f2(p2[0])} ${f2(p2[1])}`;
  }
  return `${d}Z`;
}

/** A superellipse, |x|^n + |y|^n = 1: the iOS-style squircle. */
function superellipsePath(cx: number, cy: number, r: number, n: number, steps = 96) {
  const pts = Array.from({ length: steps }, (_, i) => {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    return `${f2(cx + r * Math.sign(c) * Math.abs(c) ** (2 / n))} ${f2(cy + r * Math.sign(s) * Math.abs(s) ** (2 / n))}`;
  });
  return `M${pts.join('L')}Z`;
}

interface BodyShapeDef {
  /** Filled paths, unioned. Separate paths, so overlaps never punch holes. */
  paths: string[];
  /** Where the face sits: its center in the 100-unit box, and its scale. */
  face: FacePlacement;
}

interface FacePlacement {
  x: number;
  y: number;
  s: number;
}

const BODY_SHAPES: Record<Exclude<AgentEyesBodyShape, 'none'>, BodyShapeDef> = {
  circle: { paths: [circlePath(50, 50, 50)], face: { x: 50, y: 50, s: 1 } },
  squircle: { paths: [superellipsePath(50, 50, 48, 4.5)], face: { x: 50, y: 50, s: 1 } },
  square: { paths: [rectPath(3, 3, 94, 94, 10)], face: { x: 50, y: 50, s: 0.95 } },
  pill: { paths: [rectPath(2, 22, 96, 56, 28)], face: { x: 50, y: 50, s: 0.8 } },
  hexagon: {
    paths: [roundPolygonPath(ring(50, 50, 49, 6, 0), 10)],
    face: { x: 50, y: 50, s: 0.9 },
  },
  triangle: {
    paths: [roundPolygonPath(ring(50, 60, 54, 3), 13)],
    face: { x: 50, y: 64, s: 0.72 },
  },
  cloud: {
    paths: [
      circlePath(30, 60, 19),
      circlePath(52, 44, 27),
      circlePath(75, 58, 19),
      rectPath(11, 58, 79, 24, 12),
    ],
    face: { x: 51, y: 58, s: 0.72 },
  },
  blob: {
    paths: [blobPath(51, 50, [44, 49, 38, 46, 41, 48, 36], -75)],
    face: { x: 50, y: 50, s: 0.86 },
  },
  drop: {
    paths: ['M50 3C50 3 86 42 86 63A36 36 0 0 1 14 63C14 42 50 3 50 3Z'],
    face: { x: 50, y: 63, s: 0.64 },
  },
  ghost: {
    paths: [
      'M12 50C12 28 29 8 50 8C71 8 88 28 88 50V90Q78.5 98 69 90Q59.5 82 50 90Q40.5 98 31 90Q21.5 82 12 90Z',
    ],
    face: { x: 50, y: 46, s: 0.76 },
  },
};

const NO_BODY_FACE: FacePlacement = { x: 50, y: 50, s: 1 };

/** The outline's width, in body units. */
const OUTLINE_WIDTH = 1.5;

const maskCache = new Map<string, string>();
/** The silhouette as a CSS mask image, so the face is clipped to the body. */
function bodyMask(shape: Exclude<AgentEyesBodyShape, 'none'>) {
  let url = maskCache.get(shape);
  if (!url) {
    const paths = BODY_SHAPES[shape].paths.map((d) => `<path d="${d}"/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="white">${paths}</svg>`;
    url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    maskCache.set(shape, url);
  }
  return url;
}

// ---------------------------------------------------------------------------
// Face geometry. The face is a 200-unit box on a sphere.
// ---------------------------------------------------------------------------

/** The eye's width at each size. */
const EYE_WIDTHS: Record<AgentEyesFeatureSize, number> = { s: 32, m: 50, l: 64 };
/** A tall eye's height as a multiple of its width. */
const TALL_RATIO = 1.84;
/**
 * Each gap as a line over the eye's width, `gap = slope × w + base`. The slope keeps a face's
 * proportions as the eyes scale; the base is the room the smallest eyes still get, so small eyes
 * set `wide` sit far out on the cheeks like a plush toy's.
 */
const EYE_GAP_LINES: Record<AgentEyesEyeGap, { slope: number; base: number }> = {
  close: { slope: 1.2, base: 6 },
  normal: { slope: 1.4, base: 18 },
  wide: { slope: 2.2, base: 48 },
};
/** The corner-rounding factor (0 … 1) behind each friendliness level. */
const FRIENDLINESS_AMOUNT: Record<AgentEyesFriendliness, number> = {
  sharp: 0,
  medium: 0.45,
  rounded: 1,
};
/** The mouth's resting width at each size. */
const MOUTH_WIDTHS: Record<AgentEyesFeatureSize, number> = { s: 34, m: 44, l: 62 };

/** The spring the face animates between expressions with. */
const SPRING = { stiffness: 220, damping: 22, mass: 0.8 };
const VISEME_SPRING = { stiffness: 1000, damping: 38 };
/** Fraction of the face the feature layer is inset by; the sphere fills the face. */
const FACE_INSET = 0.15;
/** The sphere's radius: the 200-unit face is its inner 70%. */
const SPHERE_R = 100 / (1 - 2 * FACE_INSET);
/** Head yaw and pitch at full gaze, in degrees. Past ~90° a feature would go behind the sphere. */
const MAX_YAW = 72;
const MAX_PITCH = 55;
const DEG = Math.PI / 180;
/** How much of the features' own turn gives way to the whole-face turn at `turn` = 1. */
const TURN_SOFTEN = 0.35;
/** Yaw and pitch of the whole visualizer at full gaze when `turn` is 1, in degrees. */
const TURN_YAW = 40;
const TURN_PITCH = 28;
/** How far the visualizer slides toward the gaze at full turn, in widths. */
const TURN_SHIFT = 0.03;
/** Perspective distance of the turn, in widths: far enough that the near side barely grows. */
const TURN_PERSPECTIVE = 4;

/** The mouth's resting center, below the eye line. */
const MOUTH_Y = 56;
/** Lip thickness as a fraction of the mouth's resting width. */
const LIP = 0.13;
/** Height of a fully open mouth as a fraction of its resting width. */
const OPEN_HEIGHT = 0.68;
/** How far the corners lift or drop at |curve| = 1, as a fraction of the half-width. */
const BEND = 0.5;
/** How much of the opening is the jaw dropping; the rest lifts the upper lip. */
const JAW = 0.65;

/** The eyeballs behind socketed eyes, and the pupil color that shows on them. */
const SOCKET_COLOR = '#ffffff';
const PUPIL_COLOR = '#0b0b0f';
/** The catchlight's color. */
const CATCHLIGHT_COLOR = '#ffffff';
/**
 * Half the side of each eye's mask, in face units. Covers the largest eyeball: a large tall eye in
 * its biggest mood, stretched by loud speech and padded out by its socket.
 */
const MASK_HALF = 200;

function restingEye(shape: AgentEyesEyeShape, size: AgentEyesFeatureSize): EyePose {
  const w = EYE_WIDTHS[size] ?? EYE_WIDTHS.m;
  const h = shape === 'round' ? w : Math.round(w * TALL_RATIO);
  return { w, h, r: w / 2, open: 1, lower: 0, brow: 0, dy: 0, tilt: 0 };
}

function eyeGap(w: number, gap: AgentEyesEyeGap) {
  const line = EYE_GAP_LINES[gap] ?? EYE_GAP_LINES.normal;
  return Math.round(w * line.slope + line.base);
}

/** An axis-aligned rounded rect centered on the origin; a capsule when r = w/2. */
function roundedRectPath(w: number, h: number, r: number) {
  const x = -w / 2;
  const y = -h / 2;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr === 0) return `M${f2(x)} ${f2(y)}h${f2(w)}v${f2(h)}h${f2(-w)}Z`;
  const a = `a${f2(rr)} ${f2(rr)} 0 0 1`;
  return (
    `M${f2(x + rr)} ${f2(y)}h${f2(w - 2 * rr)}${a} ${f2(rr)} ${f2(rr)}v${f2(h - 2 * rr)}${a} ${f2(-rr)} ${f2(rr)}` +
    `h${f2(-(w - 2 * rr))}${a} ${f2(-rr)} ${f2(-rr)}v${f2(-(h - 2 * rr))}${a} ${f2(rr)} ${f2(-rr)}Z`
  );
}

/**
 * A mouth centered on the origin: two lips that share their corners. The corners sit at
 * `-curve × bend`, up for a smile and down for a frown; opening pulls the lips apart about that
 * midline. Closed, the lips coincide and only the stroke shows.
 */
function mouthPath(hw: number, curve: number, openH: number, round = 0) {
  const yc = -hw * BEND * curve;
  // Rounder visemes push the control points toward the corners, filling the opening out to an oval
  const kx = hw * (0.55 + 0.4 * round);
  // A symmetric cubic's midpoint is (yc + 3 × control) / 4; solve for the control that puts it at m
  const control = (mid: number) => (4 * mid - yc) / 3;
  const cu = control(-openH * (1 - JAW));
  const cl = control(openH * JAW);
  return (
    `M${f2(-hw)} ${f2(yc)}C${f2(-kx)} ${f2(cu)} ${f2(kx)} ${f2(cu)} ${f2(hw)} ${f2(yc)}` +
    `C${f2(kx)} ${f2(cl)} ${f2(-kx)} ${f2(cl)} ${f2(-hw)} ${f2(yc)}Z`
  );
}

/**
 * Projects a patch of the sphere at longitude `lam` and latitude `phi` onto the face: its center,
 * and the tangent basis that foreshortens and shears it near the rim.
 */
function project(lam: number, phi: number) {
  const cl = Math.cos(lam);
  const sl = Math.sin(lam);
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const matrix = `matrix(${cl.toFixed(4)} 0 ${(-sp * sl).toFixed(4)} ${cp.toFixed(4)} ${f2(100 + SPHERE_R * cp * sl)} ${f2(100 + SPHERE_R * sp)})`;
  return { matrix, visible: cp * cl > 0.015 };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const AgentAudioVisualizerEyesVariants = cva(
  [
    'relative inline-block aspect-square shrink-0 select-none text-primary',
    // The turn's perspective is measured in container widths
    '[container-type:inline-size]',
  ],
  {
    variants: {
      size: {
        icon: 'size-[24px]',
        sm: 'size-[56px]',
        md: 'size-[112px]',
        lg: 'size-[224px]',
        xl: 'size-[448px]',
      },
    },
    defaultVariants: {
      size: 'lg',
    },
  },
);

/**
 * Props for the AgentAudioVisualizerEyes component.
 */
export interface AgentAudioVisualizerEyesProps {
  /**
   * The size of the visualizer.
   * @defaultValue 'lg'
   */
  size?: 'icon' | 'sm' | 'md' | 'lg' | 'xl';
  /**
   * The agent's state, from `useAgent()`. Sets the expression and the motion.
   * @defaultValue 'connecting'
   */
  state?: AgentState;
  /**
   * The agent's Expressive Mode mood, from `useAgentExpression()`, layered on top of the state's
   * look. `null` is neutral. States with no agent to have a mood, such as `connecting`, ignore it.
   * @defaultValue null
   */
  mood?: AgentMood | null;
  /**
   * The body's color. Any CSS color, including theme variables such as `var(--primary)`. Defaults
   * to `text-primary`; a text color class in `className` also sets it. With no body, it colors
   * the eyes and mouth instead.
   */
  color?: string;
  /**
   * The body's silhouette, or `none` for eyes with no body.
   * @defaultValue 'circle'
   */
  shape?: AgentEyesBodyShape;
  /**
   * What fills the body: a `solid` color, or `none` for an outline alone, with `outline`.
   * @defaultValue 'solid'
   */
  fill?: AgentEyesBodyFill;
  /**
   * A line in the body color just inside its edge.
   * @defaultValue false
   */
  outline?: boolean;
  /**
   * The eye's silhouette: `tall`, a standing capsule, or `round`, a circle.
   * @defaultValue 'tall'
   */
  eyeShape?: AgentEyesEyeShape;
  /**
   * The eye's size.
   * @defaultValue 'm'
   */
  eyeSize?: AgentEyesFeatureSize;
  /**
   * How far apart the eyes sit. The gap grows with the eye's width, so eyes never overlap.
   * @defaultValue 'normal'
   */
  eyeGap?: AgentEyesEyeGap;
  /**
   * The eyes' corner rounding: `sharp` (square corners), `medium` (a rounded square) or `rounded`
   * (a capsule or circle).
   * @defaultValue 'rounded'
   */
  friendliness?: AgentEyesFriendliness;
  /**
   * Sets each eye in a white eyeball as its pupil, drifting with the gaze.
   * @defaultValue false
   */
  sockets?: boolean;
  /**
   * A catchlight on each eye, upper left.
   * @defaultValue false
   */
  reflection?: boolean;
  /**
   * The eye color. Defaults to the page background on a solid body, so the eyes read as cut out of
   * it, to near-black in sockets, and to the body color otherwise.
   */
  eyeColor?: string;
  /**
   * The mouth: `line`, a lip that smiles and frowns with the mood, `slot`, a flat bar that stays
   * level and only opens, or `none`. While the agent speaks, it opens with the audio level.
   * @defaultValue 'none'
   */
  mouth?: AgentEyesMouthShape;
  /**
   * The mouth's width.
   * @defaultValue 'm'
   */
  mouthSize?: AgentEyesFeatureSize;
  /**
   * The mouth color. Defaults to the page background on a solid body, and to the body color
   * otherwise.
   */
  mouthColor?: string;
  /**
   * The audio track to visualize. Can be a local/remote audio track or a track reference.
   */
  audioTrack?: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder;
  /**
   * Volume value (0-1) to use instead of the value computed from the audioTrack. Without either,
   * a canned talking loop plays while speaking.
   */
  volume?: number;
  /**
   * Gain applied to the track's measured volume before it is clamped to 1.
   * @defaultValue 2.5
   */
  volumeGain?: number;
  /**
   * How much the visualizer grows with the audio level: its scale is 1 + level × volumeScale.
   * 0 turns it off.
   * @defaultValue 0.1
   */
  volumeScale?: number;
  /**
   * The mouth shape of the sound being made now, from your own TTS alignment: `ah`, `ee`, `oh`,
   * `oo`, `mm`, `ff` or `rest`. `null` closes the mouth between words. Takes precedence over
   * `lipSync`.
   */
  viseme?: Viseme | null;
  /**
   * Guesses visemes from the audio track's spectrum as it plays.
   * @defaultValue false
   */
  lipSync?: boolean;
  /**
   * Follows the pointer around the page while idle or with no conversation on. Listening,
   * thinking and speaking keep their own gaze, so a talking face looks at you, not the cursor.
   * @defaultValue false
   */
  followMouse?: boolean;
  /**
   * The distance at which the pointer gaze saturates, in visualizer widths.
   * @defaultValue 0.9
   */
  followRadius?: number;
  /**
   * An explicit gaze, -1 … 1 on both axes. Overrides the pointer and the glances.
   */
  lookAt?: Gaze | null;
  /**
   * How far the whole visualizer turns in perspective with the gaze, 0 … 1. The body foreshortens
   * like a card turning and the face parallaxes in front of it. 0 keeps it flat.
   * @defaultValue 0
   */
  turn?: number;
  /**
   * Blinks automatically.
   * @defaultValue true
   */
  blink?: boolean;
  /**
   * How much the visualizer may move. `auto` (the default) follows the user's
   * `prefers-reduced-motion` setting and uses `calm` when it is set. `calm` keeps showing
   * the agent state and voice with slow, small motion; `still` stops ongoing motion.
   */
  motion?: AgentMotionPreference;
  /**
   * Imperative controls: `blink()`, and `lookAt(gaze)` to steer the gaze.
   */
  controlRef?: Ref<AgentAudioVisualizerEyesControls>;
  /**
   * Additional CSS class names to apply to the container.
   */
  className?: string;
}

/**
 * An expressive face for an agent: a body with eyes, and an optional mouth, that react to every
 * agent state and Expressive Mode mood. The eyes glance around, blink and can follow the pointer;
 * while the agent speaks, the face moves with the audio level.
 *
 * Sets `data-lk-state` and `data-lk-mood` on the container, and the body's silhouette is in a
 * `[data-lk-silhouette]` layer, so a page can add a glow with a CSS `drop-shadow` filter.
 *
 * @extends ComponentProps<'div'>
 *
 * @example
 * ```tsx
 * const { mood } = useAgentExpression();
 * <AgentAudioVisualizerEyes
 *   state={agent.state}
 *   mood={mood}
 *   audioTrack={agent.microphoneTrack}
 *   shape="squircle"
 *   eyeShape="round"
 *   mouth="line"
 *   followMouse
 * />
 * ```
 */
export function AgentAudioVisualizerEyes({
  size = 'lg',
  state = 'connecting',
  mood = null,
  color,
  shape = 'circle',
  fill = 'solid',
  outline = false,
  eyeShape = 'tall',
  eyeSize = 'm',
  eyeGap = 'normal',
  friendliness = 'rounded',
  sockets = false,
  reflection = false,
  eyeColor,
  mouth = 'none',
  mouthSize = 'm',
  mouthColor,
  audioTrack,
  volume,
  volumeGain = 2.5,
  volumeScale = 0.1,
  viseme,
  lipSync = false,
  followMouse = false,
  followRadius = 0.9,
  lookAt,
  turn = 0,
  blink = true,
  motion: motionPreference = 'auto',
  controlRef,
  className,
  style,
  ...props
}: AgentAudioVisualizerEyesProps &
  ComponentProps<'div'> &
  VariantProps<typeof AgentAudioVisualizerEyesVariants>) {
  const motion = useAgentMotion(motionPreference);
  const containerRef = useRef<HTMLDivElement>(null);

  const measured = useTrackVolume(audioTrack as TrackReference);
  const rawLevel = volume ?? (audioTrack ? Math.min(1, measured * volumeGain) : undefined);
  const level = rawLevel === undefined ? undefined : voiceForMotion(0, rawLevel, motion);

  const baseEye = useMemo(() => restingEye(eyeShape, eyeSize), [eyeShape, eyeSize]);
  const {
    expression,
    gaze,
    blink: blinks,
    pulse,
  } = useAgentAudioVisualizerEyes({
    state,
    mood,
    baseEye,
    level,
    followMouse,
    followRadius,
    lookAt,
    blink,
    motion,
    containerRef,
  });

  useImperativeHandle(controlRef, () => ({ blink: blinks.trigger, lookAt: gaze.set }), [
    blinks.trigger,
    gaze.set,
  ]);

  // The whole face swells with the audio level
  const scale = useSpring(1, { stiffness: 420, damping: 28 });
  useEffect(() => {
    scale.set(1 + clamp(level ?? 0, 0, 1) * Math.max(0, volumeScale));
  }, [level, volumeScale, scale]);
  // The pulse's bob, in face units, moves the body too
  const y = useTransform(pulse.bob, (bob) => `${(bob * 0.35).toFixed(2)}%`);

  // The turn: the whole face yaws and pitches with the gaze, as a card in perspective
  const turnAmount = motion === 'still' ? 0 : clamp(turn, 0, 1);
  const turnSpring = useSpring(turnAmount, { stiffness: 200, damping: 30 });
  useEffect(() => {
    turnSpring.set(turnAmount);
  }, [turnAmount, turnSpring]);
  const rotateY = useTransform([gaze.x, turnSpring], ([x, t]: number[]) => x * TURN_YAW * t);
  const rotateX = useTransform([gaze.y, turnSpring], ([y, t]: number[]) => -y * TURN_PITCH * t);
  const shiftX = useTransform(
    [gaze.x, turnSpring],
    ([x, t]: number[]) => `${(x * TURN_SHIFT * 100 * t).toFixed(2)}%`,
  );
  const shiftY = useTransform(
    [gaze.y, turnSpring],
    ([y, t]: number[]) => `${(y * TURN_SHIFT * 100 * t).toFixed(2)}%`,
  );

  const body = shape === 'none' ? null : shape;
  const solidBody = body !== null && fill === 'solid';
  const shownEyeColor =
    eyeColor ?? (sockets ? PUPIL_COLOR : solidBody ? 'var(--background)' : 'currentColor');
  const shownMouthColor = mouthColor ?? (solidBody ? 'var(--background)' : 'currentColor');
  const rootStyle = color === undefined ? style : { ...style, color };

  return (
    <div
      role="img"
      aria-label={`Agent ${state}${mood ? `, ${mood}` : ''}`}
      data-lk-state={state}
      data-lk-mood={mood ?? undefined}
      className={cn(AgentAudioVisualizerEyesVariants({ size }), className)}
      style={rootStyle}
      {...props}
    >
      <m.div ref={containerRef} className="absolute inset-0" style={{ scale, y }}>
        <m.div
          className="absolute inset-0 transform-3d"
          style={{
            rotateX,
            rotateY,
            x: shiftX,
            y: shiftY,
            transformPerspective: `${TURN_PERSPECTIVE * 100}cqw`,
          }}
        >
          {body && <Body shape={body} fill={fill} outline={outline} />}
          <Face
            body={body}
            expression={expression}
            baseEye={baseEye}
            gaze={gaze}
            blink={blinks}
            pulse={pulse}
            turn={turnAmount}
            level={level}
            viseme={viseme}
            lipSyncTrack={lipSync ? audioTrack : undefined}
            motion={motion}
            eyeGap={eyeGap}
            friendliness={friendliness}
            sockets={sockets}
            reflection={reflection}
            eyeColor={shownEyeColor}
            mouth={mouth}
            mouthSize={mouthSize}
            mouthColor={shownMouthColor}
          />
        </m.div>
      </m.div>
    </div>
  );
}

/** A unique id that is safe inside `url(#…)`. */
function useSvgId() {
  return `lk-eyes-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

interface BodyProps {
  shape: Exclude<AgentEyesBodyShape, 'none'>;
  fill: AgentEyesBodyFill;
  outline: boolean;
}

function Body({ shape, fill, outline }: BodyProps) {
  const id = useSvgId();
  const silhouette = BODY_SHAPES[shape].paths.map((d) => <path key={d} d={d} />);

  return (
    <div
      data-lk-silhouette={shape}
      data-lk-fill={fill}
      data-lk-outline={outline ? '' : undefined}
      // A plain div rather than the svg, so a filter on it wraps the whole body: Chrome clips a
      // filter on an <svg> to the svg's box plus 10%
      className="absolute inset-0"
    >
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        className="absolute inset-0 size-full overflow-visible"
      >
        <defs>
          {/* The body is painted once through its unioned parts, so overlaps never double up */}
          <clipPath id={`${id}-clip`}>{silhouette}</clipPath>
          {outline && (
            <>
              {/* The silhouette minus itself eroded by the line width: one ring that hugs the
                  inside of the edge, even for a shape made of several parts */}
              <filter id={`${id}-erode`}>
                <feMorphology operator="erode" radius={OUTLINE_WIDTH} />
              </filter>
              <mask id={`${id}-ring`} maskUnits="userSpaceOnUse">
                <g fill="white">{silhouette}</g>
                <g fill="black" filter={`url(#${id}-erode)`}>
                  {silhouette}
                </g>
              </mask>
            </>
          )}
        </defs>
        {fill === 'solid' && (
          <rect width="100" height="100" fill="currentColor" clipPath={`url(#${id}-clip)`} />
        )}
        {outline && <rect width="100" height="100" fill="currentColor" mask={`url(#${id}-ring)`} />}
      </svg>
    </div>
  );
}

interface FaceProps {
  body: Exclude<AgentEyesBodyShape, 'none'> | null;
  expression: Expression;
  baseEye: EyePose;
  gaze: EyesGaze;
  blink: EyesBlink;
  pulse: EyesPulse;
  turn: number;
  level: number | undefined;
  viseme: Viseme | null | undefined;
  lipSyncTrack: AgentAudioVisualizerEyesProps['audioTrack'];
  motion: AgentMotion;
  eyeGap: AgentEyesEyeGap;
  friendliness: AgentEyesFriendliness;
  sockets: boolean;
  reflection: boolean;
  eyeColor: string;
  mouth: AgentEyesMouthShape;
  mouthSize: AgentEyesFeatureSize;
  mouthColor: string;
}

/** The eyes and mouth, placed on the body's face and clipped to its silhouette. */
function Face({
  body,
  expression,
  baseEye,
  gaze,
  blink,
  pulse,
  turn,
  level,
  viseme,
  lipSyncTrack,
  motion,
  eyeGap: gapName,
  friendliness,
  sockets,
  reflection,
  eyeColor,
  mouth,
  mouthSize,
  mouthColor,
}: FaceProps) {
  const id = useSvgId();
  const place = body ? BODY_SHAPES[body].face : NO_BODY_FACE;
  const mask = body ? bodyMask(body) : undefined;
  // While the whole face turns, the features slide less on their own so they don't move twice
  const gazeScale = 1 - turn * TURN_SOFTEN;
  const gap = eyeGap(baseEye.w, gapName);

  const opacity = useSpring(expression.opacity, SPRING);
  const roll = useSpring(expression.roll, SPRING);
  useEffect(() => {
    opacity.set(expression.opacity);
    roll.set(expression.roll);
  }, [expression.opacity, expression.roll, opacity, roll]);

  const rollRef = useRef<SVGGElement>(null);
  useEffect(() => {
    const apply = (r: number) =>
      rollRef.current?.setAttribute('transform', `rotate(${f2(r)} 100 100)`);
    apply(roll.get());
    return roll.on('change', apply);
  }, [roll]);

  const maskStyle: CSSProperties | undefined = mask
    ? {
        maskImage: mask,
        WebkitMaskImage: mask,
        maskSize: '100% 100%',
        WebkitMaskSize: '100% 100%',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
      }
    : undefined;

  return (
    <div className="pointer-events-none absolute inset-0" style={maskStyle}>
      <div
        className="absolute inset-0"
        style={{
          transform: `translate(${place.x - 50}%, ${place.y - 50}%) scale(${place.s})`,
        }}
      >
        <m.div className="absolute inset-0 p-[15%]" style={{ opacity }}>
          <svg aria-hidden viewBox="0 0 200 200" className="size-full overflow-visible">
            <g ref={rollRef}>
              {(['left', 'right'] as const).map((side) => (
                <Eye
                  key={side}
                  id={`${id}-${side}`}
                  side={side}
                  pose={expression[side]}
                  gap={gap}
                  gazeScale={gazeScale}
                  friendliness={friendliness}
                  sockets={sockets}
                  reflection={reflection}
                  color={eyeColor}
                  gaze={gaze}
                  blink={blink}
                  pulse={pulse}
                />
              ))}
              {mouth !== 'none' && (
                <Mouth
                  shape={mouth}
                  size={mouthSize}
                  color={mouthColor}
                  pose={expression.mouth}
                  speaking={expression.pulse === 'speak'}
                  gazeScale={gazeScale}
                  level={level}
                  viseme={viseme}
                  lipSyncTrack={lipSyncTrack}
                  motion={motion}
                  gaze={gaze}
                  pulse={pulse}
                />
              )}
            </g>
          </svg>
        </m.div>
      </div>
    </div>
  );
}

/** Springs that follow a value, re-targeted whenever it changes. */
function useSpringTo(value: number, options: typeof SPRING | typeof VISEME_SPRING = SPRING) {
  const spring = useSpring(value, options);
  useEffect(() => {
    spring.set(value);
  }, [value, spring]);
  return spring;
}

interface EyeProps {
  id: string;
  side: 'left' | 'right';
  pose: EyePose;
  gap: number;
  /** Multiplier on the gaze before projection, under 1 while the whole face turns. */
  gazeScale: number;
  friendliness: AgentEyesFriendliness;
  sockets: boolean;
  reflection: boolean;
  color: string;
  gaze: EyesGaze;
  blink: EyesBlink;
  pulse: EyesPulse;
}

interface EyeGeometry {
  /** The patch's projection onto the face, with the eye's own offset and rotation. */
  transform: string;
  visible: boolean;
  /** The eye's silhouette. */
  path: string;
  /** The top lid's edge and slant, and the rising lower lid. */
  lidY: number;
  lidRotation: number;
  lowerCy: number;
  lowerRx: number;
  lowerRy: number;
  /** The catchlight, upper left. */
  light: { x: number; y: number; r: number };
  /** The eyeball behind a socketed eye, and how far the pupil drifts in it. */
  ball: { path: string; h: number } | null;
  pupilX: number;
  pupilY: number;
}

/**
 * One eye: a rounded rect whose size, corners, lids, offset and tilt spring between expressions.
 * Two black shapes in a mask carve the expression: a slanting top lid and a rising lower lid. It
 * sits on a sphere, so it travels to the rim and narrows to a sliver there as the gaze turns.
 */
function Eye({
  id,
  side,
  pose,
  gap,
  gazeScale,
  friendliness,
  sockets,
  reflection,
  color,
  gaze,
  blink,
  pulse,
}: EyeProps) {
  const sign = side === 'left' ? -1 : 1;
  const w = useSpringTo(pose.w);
  const h = useSpringTo(pose.h);
  const r = useSpringTo(pose.r);
  const open = useSpringTo(pose.open);
  const lower = useSpringTo(pose.lower);
  const brow = useSpringTo(pose.brow);
  const dy = useSpringTo(pose.dy);
  const tilt = useSpringTo(pose.tilt);
  const gapSpring = useSpringTo(gap);
  const friendly = useSpringTo(FRIENDLINESS_AMOUNT[friendliness] ?? 1);
  const gazeMul = useSpringTo(gazeScale);
  const socketsOn = useMotionValue(sockets ? 1 : 0);
  useEffect(() => {
    socketsOn.set(sockets ? 1 : 0);
  }, [sockets, socketsOn]);

  const geometry = useTransform(
    [
      w,
      h,
      r,
      open,
      lower,
      brow,
      dy,
      tilt,
      gapSpring,
      friendly,
      gazeMul,
      socketsOn,
      gaze.x,
      gaze.y,
      gaze.jx,
      gaze.jy,
      blink.value,
      pulse.sy,
      pulse.scan,
    ],
    (values: number[]): EyeGeometry => {
      const [W, H, R, OPEN, LOWER, BROW, DY, TILT, GAP, FRIENDLY, GM, SOCKETS] = values;
      const [GX, GY, JX, JY, BLINK, SY, SCAN] = values.slice(12);
      const hh = Math.max(0, H * SY * (0.1 + 0.9 * BLINK));
      const gx = clamp(GX * GM + JX + SCAN * 0.8, -1, 1);
      const gy = clamp(GY * GM + JY, -1, 1);
      // Each eye is a patch on the sphere: longitude = head yaw ± eye separation, latitude = pitch
      const separation = Math.asin(clamp(GAP / 2 / SPHERE_R, 0, 0.95));
      const { matrix, visible } = project(
        gx * MAX_YAW * DEG + sign * separation,
        gy * MAX_PITCH * DEG,
      );
      const rr = Math.min(R * FRIENDLY, W / 2, hh / 2);
      // The eyeball: the eye's box padded out, wide enough to read as a ball but clear of its neighbor
      const padX = SOCKETS ? Math.min(Math.max(6, W * 0.3), Math.max(3, GAP / 2 - W / 2 - 1)) : 0;
      const padY = SOCKETS ? hh * 0.22 : 0;
      const ballW = W + 2 * padX;
      const ballH = hh + 2 * padY;
      // The lids close over the whole eyeball when there is one
      const lidY = -ballH / 2 + (1 - OPEN) * ballH * 0.8;
      // The pupil drifts inside the ball with the full gaze, even when the head does the looking
      const lookX = clamp(GX + JX, -1, 1);
      const lookY = clamp(GY + JY, -1, 1);
      return {
        transform: `${matrix} translate(0 ${f2(DY)}) rotate(${f2(sign * TILT)})`,
        visible,
        path: roundedRectPath(W, hh, rr),
        lidY,
        lidRotation: BROW * -sign,
        lowerCy: ballH / 2 + ballW * 0.7 - LOWER * ballH * 0.6,
        lowerRx: ballW * 0.95,
        lowerRy: ballW * 0.7,
        light: { x: -W * 0.2, y: -hh * 0.22, r: Math.min(W, hh) * 0.17 },
        ball: SOCKETS
          ? { path: roundedRectPath(ballW, ballH, Math.min(ballW, ballH) / 2), h: ballH }
          : null,
        pupilX: lookX * padX * 0.6,
        pupilY: lookY * padY * 0.6,
      };
    },
  );

  const groupRef = useRef<SVGGElement>(null);
  const eyeRef = useRef<SVGPathElement>(null);
  const eyeClipRef = useRef<SVGPathElement>(null);
  const lidRef = useRef<SVGRectElement>(null);
  const lowerRef = useRef<SVGEllipseElement>(null);
  const ballRef = useRef<SVGPathElement>(null);
  const ballClipRef = useRef<SVGPathElement>(null);
  const shadeRef = useRef<SVGPathElement>(null);
  const shadeCutRef = useRef<SVGPathElement>(null);
  const pupilRef = useRef<SVGGElement>(null);
  const lightRef = useRef<SVGCircleElement>(null);

  // Writes the geometry straight to the DOM on every frame, without re-rendering
  useEffect(() => {
    const apply = (g: EyeGeometry) => {
      groupRef.current?.setAttribute('transform', g.transform);
      groupRef.current?.setAttribute('opacity', g.visible ? '1' : '0');
      eyeRef.current?.setAttribute('d', g.path);
      eyeClipRef.current?.setAttribute('d', g.path);
      pupilRef.current?.setAttribute('transform', `translate(${f2(g.pupilX)} ${f2(g.pupilY)})`);
      if (g.ball) {
        ballRef.current?.setAttribute('d', g.ball.path);
        ballClipRef.current?.setAttribute('d', g.ball.path);
        shadeRef.current?.setAttribute('d', g.ball.path);
        // The shade is the sliver the ball leaves when shifted down: its top edge, under the rim
        shadeCutRef.current?.setAttribute('d', g.ball.path);
        shadeCutRef.current?.setAttribute(
          'transform',
          `translate(0 ${f2(Math.max(1.5, g.ball.h * 0.09))})`,
        );
      }
      lightRef.current?.setAttribute('cx', f2(g.light.x));
      lightRef.current?.setAttribute('cy', f2(g.light.y));
      lightRef.current?.setAttribute('r', f2(g.light.r));
      lidRef.current?.setAttribute('y', f2(g.lidY - 2 * MASK_HALF));
      lidRef.current?.setAttribute('transform', `rotate(${f2(g.lidRotation)} 0 ${f2(g.lidY)})`);
      lowerRef.current?.setAttribute('cy', f2(g.lowerCy));
      lowerRef.current?.setAttribute('rx', f2(g.lowerRx));
      lowerRef.current?.setAttribute('ry', f2(g.lowerRy));
    };
    apply(geometry.get());
    return geometry.on('change', apply);
    // The sockets and catchlight mount their own elements; write to them once they exist
  }, [geometry, sockets, reflection]);

  const placeholder = roundedRectPath(pose.w, pose.h, pose.r);

  return (
    <g ref={groupRef} data-lk-eye={side}>
      <mask
        id={id}
        maskUnits="userSpaceOnUse"
        x={-MASK_HALF}
        y={-MASK_HALF}
        width={2 * MASK_HALF}
        height={2 * MASK_HALF}
      >
        <rect
          x={-MASK_HALF}
          y={-MASK_HALF}
          width={2 * MASK_HALF}
          height={2 * MASK_HALF}
          fill="white"
        />
        <rect
          ref={lidRef}
          x={-2 * MASK_HALF}
          y={-3 * MASK_HALF}
          width={4 * MASK_HALF}
          height={2 * MASK_HALF}
          fill="black"
        />
        <ellipse ref={lowerRef} cx={0} cy={80} rx={32} ry={24} fill="black" />
      </mask>
      {reflection && (
        <clipPath id={`${id}-light`}>
          <path ref={eyeClipRef} d={placeholder} />
        </clipPath>
      )}
      {sockets && (
        <>
          <clipPath id={`${id}-ball`}>
            <path ref={ballClipRef} d={placeholder} />
          </clipPath>
          <mask
            id={`${id}-shade`}
            maskUnits="userSpaceOnUse"
            x={-MASK_HALF}
            y={-MASK_HALF}
            width={2 * MASK_HALF}
            height={2 * MASK_HALF}
          >
            <rect
              x={-MASK_HALF}
              y={-MASK_HALF}
              width={2 * MASK_HALF}
              height={2 * MASK_HALF}
              fill="white"
            />
            <path ref={shadeCutRef} d={placeholder} fill="black" />
          </mask>
          <filter id={`${id}-blur`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.1" />
          </filter>
          <path
            ref={ballRef}
            data-lk-socket=""
            d={placeholder}
            fill={SOCKET_COLOR}
            mask={`url(#${id})`}
          />
          {/* The socket's shade along its top edge */}
          <g clipPath={`url(#${id}-ball)`} mask={`url(#${id})`}>
            <path
              ref={shadeRef}
              d={placeholder}
              fill="black"
              opacity={0.38}
              filter={`url(#${id}-blur)`}
              mask={`url(#${id}-shade)`}
            />
          </g>
        </>
      )}
      <g mask={`url(#${id})`}>
        <g ref={pupilRef}>
          <path
            ref={eyeRef}
            d={placeholder}
            className="transition-[fill] duration-[600ms] ease-in-out"
            style={{ fill: color }}
          />
          {reflection && (
            <g data-lk-reflection="" clipPath={`url(#${id}-light)`} fill={CATCHLIGHT_COLOR}>
              <circle ref={lightRef} r={0} />
            </g>
          )}
        </g>
      </g>
    </g>
  );
}

interface MouthProps {
  shape: Exclude<AgentEyesMouthShape, 'none'>;
  size: AgentEyesFeatureSize;
  color: string;
  pose: MouthPose;
  speaking: boolean;
  gazeScale: number;
  level: number | undefined;
  /** An explicit viseme; `undefined` falls back to the one heard on `lipSyncTrack`. */
  viseme: Viseme | null | undefined;
  /** The track to guess visemes from, or `undefined` when lip sync is off. */
  lipSyncTrack: AgentAudioVisualizerEyesProps['audioTrack'];
  motion: AgentMotion;
  gaze: EyesGaze;
  pulse: EyesPulse;
}

/**
 * The mouth: one path of two lips whose corners lift or drop with the curve and which part as it
 * opens. While the agent speaks, the audio level, or the canned talking loop, opens it on top of
 * the expression, and a viseme gives it the shape of the sound.
 */
function Mouth({
  shape,
  size,
  color,
  pose,
  speaking,
  gazeScale,
  level,
  viseme,
  lipSyncTrack,
  motion,
  gaze,
  pulse,
}: MouthProps) {
  const width = MOUTH_WIDTHS[size] ?? MOUTH_WIDTHS.m;
  const hasAudio = typeof level === 'number';
  const talking = speaking && motion !== 'still';

  const curve = useSpringTo(pose.curve);
  const open = useSpringTo(pose.open);
  const widthMul = useSpringTo(pose.width);
  const restWidth = useSpringTo(width);
  const gazeMul = useSpringTo(gazeScale);
  const slot = useMotionValue(shape === 'slot' ? 1 : 0);
  useEffect(() => {
    slot.set(shape === 'slot' ? 1 : 0);
  }, [shape, slot]);

  // Speech: 0 … 1 openness on top of the expression, from the audio level or the canned loop
  const talk = useSpring(0, { stiffness: 500, damping: 30 });
  useEffect(() => {
    if (!talking) {
      talk.set(0);
      return;
    }
    if (hasAudio) {
      talk.set(clamp(level, 0, 1));
      return;
    }
    const fromLoop = (sy: number) => talk.set(clamp((sy - 1) / 0.18, 0, 1));
    fromLoop(pulse.sy.get());
    return pulse.sy.on('change', fromLoop);
  }, [talking, hasAudio, level, pulse.sy, talk]);

  // The shape of the sound being made, on quick springs: speech changes shape several times a second
  // Lip sync lives here, so its analyser runs only with a mouth and only the mouth re-renders
  const heard = useTrackVisemes(lipSyncTrack);
  const shown = viseme === undefined ? heard : viseme;
  const sound = talking && shown ? VISEME_SHAPES[shown] : null;
  const soundOn = useSpringTo(sound ? 1 : 0, VISEME_SPRING);
  const soundOpen = useSpringTo(sound?.open ?? 0, VISEME_SPRING);
  const soundWidth = useSpringTo(sound?.width ?? 1, VISEME_SPRING);
  const soundRound = useSpringTo(sound?.round ?? 0, VISEME_SPRING);

  const geometry = useTransform(
    [
      curve,
      open,
      widthMul,
      restWidth,
      talk,
      soundOn,
      soundOpen,
      soundWidth,
      soundRound,
      gazeMul,
      slot,
      gaze.x,
      gaze.y,
      gaze.jx,
      gaze.jy,
      pulse.scan,
    ],
    (values: number[]) => {
      const [CURVE, OPEN, WMUL, REST, TALK, VON, VOPEN, VWIDTH, VROUND, GM, SLOT] = values;
      const [GX, GY, JX, JY, SCAN] = values.slice(11);
      const gx = clamp(GX * GM + JX + SCAN * 0.8, -1, 1);
      const gy = clamp(GY * GM + JY, -1, 1);
      // A patch on the same sphere as the eyes, at a latitude just below them
      const { matrix, visible } = project(
        gx * MAX_YAW * DEG,
        gy * MAX_PITCH * DEG + Math.asin(clamp(MOUTH_Y / SPHERE_R, -0.95, 0.95)),
      );
      // Talking opens the mouth and narrows it a touch; a viseme's own shape takes over when known
      const openness = clamp(
        OPEN + (1 - VON) * TALK * 0.85 + VON * VOPEN * (0.6 + 0.4 * TALK),
        0,
        1,
      );
      const w = Math.max(4, REST * WMUL * ((1 - VON) * (1 - 0.15 * TALK) + VON * VWIDTH));
      const lip = Math.max(2, REST * LIP);
      const openH = openness * REST * OPEN_HEIGHT;
      return {
        transform: matrix,
        visible,
        // A slot is a flat bar, lip-thick when closed, that grows taller as it opens and ignores the curve
        path: SLOT
          ? roundedRectPath(w, Math.max(lip, openH + lip), lip * 0.35)
          : mouthPath(w / 2, CURVE, openH, VON * VROUND),
        lip: SLOT ? 0 : lip,
      };
    },
  );

  const groupRef = useRef<SVGGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  useEffect(() => {
    const apply = (g: { transform: string; visible: boolean; path: string; lip: number }) => {
      groupRef.current?.setAttribute('transform', g.transform);
      groupRef.current?.setAttribute('opacity', g.visible ? '1' : '0');
      pathRef.current?.setAttribute('d', g.path);
      pathRef.current?.setAttribute('stroke-width', f2(g.lip));
    };
    apply(geometry.get());
    return geometry.on('change', apply);
  }, [geometry]);

  return (
    <g ref={groupRef} data-lk-mouth={shape} transform={`matrix(1 0 0 1 100 ${100 + MOUTH_Y})`}>
      <path
        ref={pathRef}
        d={mouthPath(width / 2, pose.curve, 0)}
        strokeWidth={Math.max(2, width * LIP)}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="transition-[fill,stroke] duration-[600ms] ease-in-out"
        style={{ fill: color, stroke: color }}
      />
    </g>
  );
}

export {
  type Gaze,
  type Viseme,
  VISEMES,
  useTransientMood,
  wordVisemes,
  visemeInWord,
} from '@/hooks/agents-ui/use-agent-audio-visualizer-eyes';
