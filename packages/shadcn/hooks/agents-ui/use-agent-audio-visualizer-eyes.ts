import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type MotionValue, animate, useMotionValue, useSpring } from 'motion/react';
import { type LocalAudioTrack, type RemoteAudioTrack } from 'livekit-client';
import {
  type AgentMood,
  type AgentState,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import {
  type AgentMotion,
  CALM_STEP_FACTOR,
  CALM_VOICE_SHARE,
} from '@/hooks/agents-ui/use-agent-motion';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Normalized gaze target. `x` is -1 (left) … 1 (right), `y` is -1 (up) … 1 (down). */
export interface Gaze {
  x: number;
  y: number;
}

/** One eye's pose, in the 200-unit face. */
export interface EyePose {
  /** Eye width. */
  w: number;
  /** Eye height. */
  h: number;
  /** Corner radius. Half the width gives a capsule; small values give a rounded square. */
  r: number;
  /** Top-lid openness, 0 (closed) … 1 (fully open). Blinks multiply on top of this. */
  open: number;
  /** Bottom-lid rise, 0 … 1. Produces the curved "smiling" crescent. */
  lower: number;
  /** Brow slant in degrees. Positive slopes the lid down toward the nose (angry), negative away (sad). */
  brow: number;
  /** Vertical offset from the resting baseline. */
  dy: number;
  /** Rotation of the eye about its own center, in degrees. Mirrored for the right eye. */
  tilt: number;
}

/** The mouth's share of an expression. */
export interface MouthPose {
  /** Resting openness, 0 (closed) … 1 (wide open). Speech adds to this. */
  open: number;
  /** Corner curve, -1 (frown) … 1 (smile). */
  curve: number;
  /** Width multiplier relative to the resting mouth. */
  width: number;
}

/** Looping motion layered on top of the pose. */
export type Pulse = 'none' | 'breathe' | 'bounce' | 'speak' | 'scan';

/** The full resolved look for a state and mood. */
export interface Expression {
  left: EyePose;
  right: EyePose;
  mouth: MouthPose;
  /** Where the eyes rest when nothing else steers them. */
  gaze: Gaze;
  /** How strongly the resting gaze pulls versus wander and the pointer, 0 … 1. */
  gazeWeight: number;
  /** Multiplier on blink frequency. 0 disables blinking. */
  blinkRate: number;
  /** Amplitude multiplier for idle glances. */
  wander: number;
  /** Continuous micro-tremble amplitude (anxious). */
  jitter: number;
  /** Whole-face opacity. */
  opacity: number;
  /** Looping motion applied on top of the pose. */
  pulse: Pulse;
  /** Whole-face roll in degrees, like a head tilt. */
  roll: number;
}

// ---------------------------------------------------------------------------
// Expression tables: state → look, mood → look
// ---------------------------------------------------------------------------

type EyePatch = Partial<EyePose>;
type ExpressionPatch = Partial<Omit<Expression, 'left' | 'right' | 'mouth'>> & {
  /** Applied to both eyes. */
  eyes?: EyePatch;
  left?: EyePatch;
  right?: EyePatch;
  mouth?: Partial<MouthPose>;
};

/** The eye the expression tables are written against. */
export const BASE_EYE: EyePose = {
  w: 50,
  h: 92,
  r: 25,
  open: 1,
  lower: 0,
  brow: 0,
  dy: 0,
  tilt: 0,
};

const BASE_MOUTH: MouthPose = { open: 0, curve: 0.2, width: 1 };

const BASE_EXPRESSION: Expression = {
  left: { ...BASE_EYE },
  right: { ...BASE_EYE },
  mouth: { ...BASE_MOUTH },
  gaze: { x: 0, y: 0 },
  gazeWeight: 0,
  blinkRate: 1,
  wander: 1,
  jitter: 0,
  opacity: 1,
  pulse: 'none',
  roll: 0,
};

/**
 * Looks keyed by agent state. These describe the lifecycle of the agent (is it there, is it busy,
 * is it talking) rather than how it feels.
 */
export const STATE_EXPRESSIONS: Record<AgentState, ExpressionPatch> = {
  disconnected: {
    eyes: { w: 39, h: 39, r: 19.5 },
    mouth: { open: 0, curve: 0, width: 0.5 },
    opacity: 0.35,
    blinkRate: 0,
    wander: 0,
  },
  connecting: {
    eyes: { w: 42, h: 42, r: 21 },
    mouth: { curve: 0, width: 0.6 },
    opacity: 0.7,
    blinkRate: 0.3,
    wander: 0.3,
    pulse: 'breathe',
  },
  'pre-connect-buffering': {
    eyes: { w: 45, h: 63, r: 22.5 },
    mouth: { curve: 0.1, width: 0.7 },
    opacity: 0.8,
    blinkRate: 0.5,
    wander: 0.8,
    pulse: 'breathe',
  },
  initializing: {
    eyes: { h: 72, open: 0.85 },
    mouth: { curve: 0, width: 0.8 },
    opacity: 0.9,
    blinkRate: 0.5,
    wander: 0,
    pulse: 'scan',
  },
  failed: {
    eyes: { h: 63, open: 0.7, brow: -18, dy: 9 },
    mouth: { curve: -0.5, width: 0.7 },
    gaze: { x: 0, y: 0.5 },
    gazeWeight: 0.6,
    opacity: 0.6,
    blinkRate: 0.2,
    wander: 0.2,
  },
  idle: {
    eyes: { open: 0.92 },
  },
  listening: {
    eyes: { w: 54, h: 102, r: 27, open: 1, dy: -4.5 },
    mouth: { open: 0.1, curve: 0.3 },
    gaze: { x: 0, y: -0.1 },
    gazeWeight: 0.3,
    blinkRate: 0.6,
    wander: 0.5,
    pulse: 'breathe',
  },
  thinking: {
    left: { open: 0.85, h: 90 },
    right: { open: 0.72, h: 81 },
    mouth: { open: 0, curve: 0, width: 0.6 },
    gaze: { x: 0.55, y: -0.6 },
    gazeWeight: 0.85,
    blinkRate: 0.8,
    wander: 0.6,
  },
  speaking: {
    eyes: { open: 1 },
    mouth: { open: 0.12, curve: 0.3 },
    blinkRate: 0.7,
    wander: 0.6,
    pulse: 'speak',
  },
};

/**
 * Looks keyed by Expressive Mode mood, layered on top of the state look, so "speaking + happy"
 * keeps the speaking pulse but gets happy eyes.
 */
export const MOOD_EXPRESSIONS: Record<AgentMood, ExpressionPatch> = {
  excited: {
    eyes: { w: 57, h: 105, r: 28.5, dy: -6, lower: 0.15, open: 1 },
    mouth: { open: 0.4, curve: 0.9, width: 1.1 },
    blinkRate: 1.3,
    wander: 1.4,
    pulse: 'bounce',
  },
  happy: {
    eyes: { h: 87, lower: 0.62, open: 1 },
    mouth: { curve: 0.9 },
  },
  playful: {
    left: { open: 0.72, lower: 0.35, tilt: 4 },
    right: { open: 1, lower: 0.1, tilt: 4 },
    mouth: { curve: 0.7, width: 0.9 },
    roll: -4,
    gaze: { x: 0.3, y: 0.05 },
    gazeWeight: 0.4,
    wander: 1.2,
  },
  curious: {
    left: { h: 102, open: 1, dy: -6, brow: -6 },
    right: { h: 81, open: 0.9, dy: 3 },
    mouth: { open: 0.2, curve: 0.1, width: 0.6 },
    roll: 8,
    gaze: { x: 0.2, y: -0.2 },
    gazeWeight: 0.4,
  },
  surprised: {
    eyes: { w: 69, h: 99, r: 34.5, open: 1, dy: -9 },
    mouth: { open: 1, curve: 0, width: 0.62 },
    gaze: { x: 0, y: 0 },
    gazeWeight: 0.6,
    blinkRate: 0.3,
    wander: 0.2,
  },
  hopeful: {
    eyes: { open: 1, dy: -6, lower: 0.15, brow: -6 },
    mouth: { curve: 0.5, width: 0.9 },
    gaze: { x: 0, y: -0.55 },
    gazeWeight: 0.7,
    wander: 0.4,
  },
  empathetic: {
    eyes: { brow: -10, open: 0.85, lower: 0.3, dy: 3 },
    mouth: { curve: 0.3, width: 0.9 },
    roll: 6,
    gaze: { x: 0, y: 0.1 },
    gazeWeight: 0.3,
    blinkRate: 0.8,
  },
  sad: {
    eyes: { h: 84, brow: -28, open: 0.58, lower: 0.1, dy: 13.5 },
    mouth: { curve: -0.8, width: 0.8 },
    gaze: { x: 0, y: 0.5 },
    gazeWeight: 0.7,
    wander: 0.2,
    blinkRate: 0.6,
  },
  angry: {
    eyes: { w: 54, h: 84, brow: 30, open: 0.62, dy: 4.5 },
    mouth: { open: 0.1, curve: -0.6, width: 1.1 },
    gaze: { x: 0, y: 0.05 },
    gazeWeight: 0.5,
    wander: 0.3,
    blinkRate: 0.5,
  },
  anxious: {
    eyes: { w: 45, h: 81, open: 0.85, brow: -8, dy: 3 },
    mouth: { open: 0.05, curve: -0.3, width: 1.2 },
    jitter: 1,
    wander: 1.6,
    blinkRate: 2.2,
  },
  calm: {
    eyes: { open: 0.62, lower: 0.15, dy: 4.5 },
    mouth: { curve: 0.4, width: 0.9 },
    blinkRate: 0.5,
    wander: 0.3,
    pulse: 'breathe',
  },
};

/** States in which there is no agent to have a mood. */
const MOODLESS_STATES: ReadonlySet<AgentState> = new Set([
  'disconnected',
  'connecting',
  'pre-connect-buffering',
  'failed',
]);

/**
 * States in which the face has nothing better to look at, so it may follow the pointer. A face
 * that is listening, thinking or speaking keeps the gaze its expression gives it.
 */
const FOLLOW_STATES: ReadonlySet<AgentState> = new Set([
  'idle',
  'initializing',
  ...MOODLESS_STATES,
]);

/** Eye values that scale with a custom base eye; the rest (lower, brow, dy, tilt) offset from it. */
const SCALED_EYE_KEYS: ReadonlySet<keyof EyePose> = new Set(['w', 'h', 'r', 'open']);

/**
 * The expression tables are written against `BASE_EYE`. Re-express an eye patch against a custom
 * base so a round, small or large eye keeps its character through every state and mood.
 */
function relativeTo(base: EyePose, patch: EyePatch | undefined): EyePatch | undefined {
  if (!patch) return patch;
  const out: EyePatch = {};
  for (const key of Object.keys(patch) as Array<keyof EyePose>) {
    const value = patch[key] as number;
    out[key] = SCALED_EYE_KEYS.has(key)
      ? value * (base[key] / BASE_EYE[key])
      : value + (base[key] - BASE_EYE[key]);
  }
  // A patch that sets w === h means "a round dot" (disconnected, connecting). Scaling each axis on
  // its own would squash that into a slit on a base of other proportions, so keep it square.
  if (patch.w !== undefined && patch.w === patch.h) {
    const k = Math.sqrt((base.w * base.h) / (BASE_EYE.w * BASE_EYE.h));
    out.w = out.h = patch.w * k;
    if (patch.r !== undefined) out.r = Math.min(patch.r * (base.r / BASE_EYE.r), out.w / 2);
  }
  if (out.open !== undefined) out.open = clamp(out.open, 0, 1);
  if (out.lower !== undefined) out.lower = clamp(out.lower, 0, 1);
  return out;
}

function applyPatch(base: Expression, patch: ExpressionPatch, seed: EyePose): Expression {
  const { eyes: both, left, right, mouth, ...rest } = patch;
  const eyes = relativeTo(seed, both);
  return {
    ...base,
    ...rest,
    gaze: rest.gaze ? { ...rest.gaze } : base.gaze,
    left: { ...base.left, ...eyes, ...relativeTo(seed, left) },
    right: { ...base.right, ...eyes, ...relativeTo(seed, right) },
    mouth: { ...base.mouth, ...mouth },
  };
}

/**
 * Resolves the look for a state and mood: base → state → mood. The state's pulse wins while
 * speaking (the voice-driven motion says more than a mood's bounce), and moods are ignored while
 * there is no agent to have one. `baseEye` re-seeds the eye tables for a custom resting eye.
 */
export function resolveExpression(
  state: AgentState = 'idle',
  mood: AgentMood | null = null,
  baseEye: EyePose = BASE_EYE,
): Expression {
  const seeded: Expression = { ...BASE_EXPRESSION, left: { ...baseEye }, right: { ...baseEye } };
  let out = applyPatch(seeded, STATE_EXPRESSIONS[state] ?? {}, baseEye);
  if (mood && !MOODLESS_STATES.has(state)) {
    const statePulse = out.pulse;
    out = applyPatch(out, MOOD_EXPRESSIONS[mood] ?? {}, baseEye);
    if (state === 'speaking') out.pulse = statePulse;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gaze
// ---------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How long after the pointer stops that the eyes go back to wandering, in ms. */
const POINTER_IDLE_MS = 3500;

/**
 * Where the pointer was last seen, shared by every visualizer, so one that mounts while others are
 * already looking at the pointer starts out looking there too instead of straight ahead.
 */
let lastPointer: { x: number; y: number; at: number } | null = null;
let trackingPointer = false;
function trackPointer() {
  if (trackingPointer || typeof window === 'undefined') return;
  trackingPointer = true;
  window.addEventListener(
    'pointermove',
    (event) => {
      lastPointer = { x: event.clientX, y: event.clientY, at: performance.now() };
    },
    { passive: true },
  );
}

/** The gaze that puts the eyes on a point on the page. */
function gazeAt(el: HTMLElement, px: number, py: number, radius: number): Gaze {
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const r = Math.max(rect.width, 80) * Math.max(radius, 0.05);
  return { x: Math.tanh((px - cx) / r), y: Math.tanh((py - cy) / r) };
}

interface UseGazeOptions {
  containerRef: RefObject<HTMLElement | null>;
  follow: boolean;
  followRadius: number;
  lookAt?: Gaze | null;
  rest: Gaze;
  restWeight: number;
  wander: number;
  jitter: number;
  motion: AgentMotion;
}

export interface EyesGaze {
  /** Smoothed gaze, -1 … 1. */
  x: MotionValue<number>;
  y: MotionValue<number>;
  /** Unsmoothed tremble added on top. */
  jx: MotionValue<number>;
  jy: MotionValue<number>;
  /** Steers the gaze until released with `null`. */
  set: (gaze: Gaze | null) => void;
}

/**
 * Steers the gaze from, in priority order, an explicit `lookAt`, the pointer, and glances around
 * the expression's resting gaze. Calm glances less far and less often; still doesn't glance.
 */
function useGaze({
  containerRef,
  follow,
  followRadius,
  lookAt,
  rest,
  restWeight,
  wander,
  jitter,
  motion,
}: UseGazeOptions): EyesGaze {
  const tx = useMotionValue(0);
  const ty = useMotionValue(0);
  const x = useSpring(tx, { stiffness: 260, damping: 24, mass: 0.6 });
  const y = useSpring(ty, { stiffness: 260, damping: 24, mass: 0.6 });
  const jx = useMotionValue(0);
  const jy = useMotionValue(0);
  const pointer = useRef<{ gaze: Gaze; at: number } | null>(null);
  const manual = useRef<Gaze | null>(null);
  const latest = useRef({ rest, restWeight, wander, follow, lookAt, motion });
  useEffect(() => {
    latest.current = { rest, restWeight, wander, follow, lookAt, motion };
  });

  const push = useCallback(
    (gaze: Gaze) => {
      tx.set(clamp(gaze.x, -1, 1));
      ty.set(clamp(gaze.y, -1, 1));
    },
    [tx, ty],
  );
  const restingGaze = () => {
    const { rest, restWeight } = latest.current;
    return { x: rest.x * restWeight, y: rest.y * restWeight };
  };
  const towardPointer = (gaze: Gaze) => {
    const { rest, restWeight } = latest.current;
    const weight = restWeight * 0.35;
    return {
      x: gaze.x * (1 - weight) + rest.x * weight,
      y: gaze.y * (1 - weight) + rest.y * weight,
    };
  };
  const pointerFresh = () =>
    latest.current.follow &&
    pointer.current !== null &&
    performance.now() - pointer.current.at < POINTER_IDLE_MS;

  useEffect(() => {
    if (lookAt) {
      manual.current = null;
      push(lookAt);
    } else if (!manual.current) {
      // Released: go back to the pointer or the resting gaze rather than waiting for a glance
      push(pointerFresh() && pointer.current ? towardPointer(pointer.current.gaze) : restingGaze());
    }
    // Only the coordinates matter, so an inline `{ x, y }` object doesn't re-run this
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookAt?.x, lookAt?.y, push]);

  // Mounting with the pointer already on the page looks at it from the first frame, with no spring
  useLayoutEffect(() => {
    if (!follow) return;
    trackPointer();
    const el = containerRef.current;
    if (!el || !lastPointer || latest.current.lookAt || manual.current) return;
    const gaze = gazeAt(el, lastPointer.x, lastPointer.y, followRadius);
    pointer.current = { gaze, at: lastPointer.at };
    const target = towardPointer(gaze);
    tx.jump(clamp(target.x, -1, 1));
    ty.jump(clamp(target.y, -1, 1));
    x.jump(tx.get());
    y.jump(ty.get());
    // Runs once, on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!follow) {
      // Stop staring at wherever the pointer was last and settle back on the resting gaze
      const hadPointer = pointer.current !== null;
      pointer.current = null;
      if (hadPointer && !latest.current.lookAt && !manual.current) push(restingGaze());
      return;
    }
    trackPointer();
    const onMove = (event: PointerEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const gaze = gazeAt(el, event.clientX, event.clientY, followRadius);
      pointer.current = { gaze, at: performance.now() };
      if (latest.current.lookAt || manual.current) return;
      push(towardPointer(gaze));
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [follow, followRadius, containerRef, push]);

  // Glances: random saccades around the resting gaze
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const { restWeight, wander, lookAt, motion } = latest.current;
      if (!lookAt && !manual.current && !pointerFresh()) {
        const share = motion === 'still' ? 0 : motion === 'calm' ? CALM_VOICE_SHARE : 1;
        const amp = 0.35 * wander * share * (restWeight > 0.5 ? 0.5 : 1);
        const target = restingGaze();
        if (amp > 0 && Math.random() >= 0.25) {
          target.x += (Math.random() * 2 - 1) * amp;
          target.y += (Math.random() * 2 - 1) * amp * 0.7;
        }
        // Strongly biased gazes, like thinking's, sometimes switch sides
        if (amp > 0 && restWeight >= 0.8 && Math.random() < 0.3) target.x = -target.x;
        push(target);
      }
      const wait = (1200 + Math.random() * 2600) / Math.min(Math.max(0.15, wander), 2);
      timer = setTimeout(tick, motion === 'calm' ? wait * CALM_STEP_FACTOR : wait);
    };
    timer = setTimeout(tick, 600);
    return () => clearTimeout(timer);
  }, [push]);

  // Re-center on the resting gaze whenever the expression changes
  useEffect(() => {
    if (lookAt || manual.current) return;
    push(pointerFresh() && pointer.current ? towardPointer(pointer.current.gaze) : restingGaze());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rest.x, rest.y, restWeight]);

  // Tremble: cheap noise on a throttled frame loop, only at full motion
  useEffect(() => {
    if (!jitter || motion !== 'full') {
      jx.set(0);
      jy.set(0);
      return;
    }
    let frame = 0;
    let last = 0;
    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      if (time - last < 55) return;
      last = time;
      jx.set((Math.random() - 0.5) * 0.08 * jitter);
      jy.set((Math.random() - 0.5) * 0.06 * jitter);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [jitter, motion, jx, jy]);

  const set = useCallback(
    (gaze: Gaze | null) => {
      manual.current = gaze;
      push(gaze ?? restingGaze());
    },
    [push],
  );

  return useMemo(() => ({ x, y, jx, jy, set }), [x, y, jx, jy, set]);
}

// ---------------------------------------------------------------------------
// Blink
// ---------------------------------------------------------------------------

export interface EyesBlink {
  /** 1 when the eyes are open, 0 when shut. */
  value: MotionValue<number>;
  /** Blinks now. */
  trigger: () => void;
}

/**
 * Blinks at random 2.5–6.5 s intervals scaled by `rate`, sometimes twice. A `rate` of 0, or
 * `enabled` false, stops the automatic blinks; `trigger` still blinks on demand.
 */
function useBlink(rate: number, enabled: boolean): EyesBlink {
  const value = useMotionValue(1);
  const busy = useRef(false);

  const trigger = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    animate(value, [1, 0, 1], { duration: 0.24, times: [0, 0.42, 1], ease: 'easeInOut' }).then(
      () => {
        busy.current = false;
      },
    );
  }, [value]);

  useEffect(() => {
    if (!enabled || rate <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let double: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(
        () => {
          trigger();
          if (Math.random() < 0.15) double = setTimeout(trigger, 320);
          schedule();
        },
        (2500 + Math.random() * 4000) / rate,
      );
    };
    schedule();
    return () => {
      clearTimeout(timer);
      clearTimeout(double);
    };
  }, [rate, enabled, trigger]);

  return useMemo(() => ({ value, trigger }), [value, trigger]);
}

// ---------------------------------------------------------------------------
// Pulse
// ---------------------------------------------------------------------------

export interface EyesPulse {
  /** Multiplier on feature height: the eyes stretch with speech. */
  sy: MotionValue<number>;
  /** Vertical bob of the whole face, in face units (of 200). */
  bob: MotionValue<number>;
  /** Horizontal glance for scanning states, -1 … 1. */
  scan: MotionValue<number>;
}

/** Keyframes around `rest`, kept whole at full motion and shrunk to calm's share. */
const around = (keys: number[], rest: number, motion: AgentMotion) =>
  motion === 'calm' ? keys.map((key) => rest + (key - rest) * CALM_VOICE_SHARE) : keys;

/**
 * The looping motion layered on the pose. While speaking with an audio level, the level drives
 * the motion instead of the canned loop. Calm makes each loop slower and smaller; still holds the
 * resting pose.
 */
function usePulse(pulse: Pulse, level: number | undefined, motion: AgentMotion): EyesPulse {
  const sy = useMotionValue(1);
  const bob = useMotionValue(0);
  const scan = useMotionValue(0);
  const audioSy = useSpring(1, { stiffness: 500, damping: 30 });
  const hasAudio = typeof level === 'number';

  useEffect(() => {
    const settle = { duration: 0.35 };
    const controls = [animate(sy, 1, settle), animate(bob, 0, settle), animate(scan, 0, settle)];
    if (motion === 'still') return () => controls.forEach((c) => c.stop());

    const slow = motion === 'calm' ? CALM_STEP_FACTOR : 1;
    const loop = (duration: number, ease: 'easeInOut' | 'easeOut', repeatDelay = 0) => ({
      duration: duration * slow,
      repeatDelay: repeatDelay * slow,
      repeat: Infinity,
      ease,
      delay: 0.35,
    });
    switch (pulse) {
      case 'breathe':
        controls.push(animate(sy, around([1, 1.045, 1], 1, motion), loop(2.8, 'easeInOut')));
        break;
      case 'bounce':
        controls.push(
          animate(bob, around([0, -6, 0], 0, motion), loop(0.55, 'easeOut', 0.6)),
          animate(sy, around([1, 1.08, 0.95, 1], 1, motion), loop(0.55, 'easeOut', 0.6)),
        );
        break;
      case 'speak':
        if (!hasAudio) {
          controls.push(
            animate(
              sy,
              around([1, 1.16, 0.94, 1.1, 0.98, 1.18, 0.96, 1], 1, motion),
              loop(1.15, 'easeInOut'),
            ),
          );
        }
        break;
      case 'scan':
        controls.push(animate(scan, around([0, -0.7, 0.7, 0], 0, motion), loop(2.4, 'easeInOut')));
        break;
    }
    return () => controls.forEach((c) => c.stop());
  }, [pulse, hasAudio, motion, sy, bob, scan]);

  // While speaking, the level drives a fast spring on the height
  const voiced = pulse === 'speak' && hasAudio && motion !== 'still';
  useEffect(() => {
    audioSy.set(voiced ? 1 + clamp(level ?? 0, 0, 1) * 0.4 : 1);
  }, [voiced, level, audioSy]);
  useEffect(() => {
    if (!voiced) return;
    return audioSy.on('change', (value) => sy.set(value));
  }, [voiced, audioSy, sy]);

  return useMemo(() => ({ sy, bob, scan }), [sy, bob, scan]);
}

// ---------------------------------------------------------------------------
// The visualizer's motion
// ---------------------------------------------------------------------------

export interface UseAgentAudioVisualizerEyesOptions {
  state: AgentState;
  mood: AgentMood | null;
  /** The resting eye, which the expression tables are re-seeded with. */
  baseEye: EyePose;
  /** 0 … 1 audio level, already scaled for the motion preference. */
  level: number | undefined;
  followMouse: boolean;
  followRadius: number;
  lookAt?: Gaze | null;
  blink: boolean;
  motion: AgentMotion;
  /** Element the pointer is measured against. */
  containerRef: RefObject<HTMLElement | null>;
}

/**
 * Resolves the state and mood into an expression and runs the motion that animates it: gaze,
 * blinks and the looping pulse.
 */
export function useAgentAudioVisualizerEyes({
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
}: UseAgentAudioVisualizerEyesOptions) {
  const expression = useMemo(() => resolveExpression(state, mood, baseEye), [state, mood, baseEye]);
  const gaze = useGaze({
    containerRef,
    follow: followMouse && FOLLOW_STATES.has(state),
    followRadius,
    lookAt,
    rest: expression.gaze,
    restWeight: expression.gazeWeight,
    wander: expression.wander,
    jitter: expression.jitter,
    motion,
  });
  const blinks = useBlink(expression.blinkRate, blink && motion !== 'still');
  const pulse = usePulse(expression.pulse, level, motion);

  return { expression, gaze, blink: blinks, pulse };
}

/**
 * Keeps a mood only while the agent delivers it. `useAgentExpression()` lets a mood fade over the
 * agent's turns; this lets it fade over time: the mood shows as soon as it arrives, stays while
 * the agent is speaking, and returns to `null` `holdMs` after the agent stops.
 *
 * @example
 * ```tsx
 * const { mood } = useAgentExpression();
 * const shownMood = useTransientMood(mood, agent.state);
 * <AgentAudioVisualizerEyes state={agent.state} mood={shownMood} />
 * ```
 */
export function useTransientMood(
  mood: AgentMood | null | undefined,
  state: AgentState | undefined,
  holdMs = 1200,
): AgentMood | null {
  const speaking = state === 'speaking';
  const [shown, setShown] = useState<AgentMood | null>(mood ?? null);
  const [prev, setPrev] = useState({ mood, speaking });

  // A new mood shows at once, since it can land just before the audio starts, and a mood that
  // lasts across turns shows again each time the agent starts speaking
  if (mood !== prev.mood || speaking !== prev.speaking) {
    setPrev({ mood, speaking });
    if (mood && (mood !== prev.mood || speaking)) setShown(mood);
  }

  // Outside speech, hold briefly, then relax to neutral. Speech that resumes cancels the reset
  useEffect(() => {
    if (speaking || !shown) return;
    const timer = setTimeout(() => setShown(null), holdMs);
    return () => clearTimeout(timer);
  }, [speaking, shown, holdMs]);

  return shown;
}

// ---------------------------------------------------------------------------
// Visemes: the handful of mouth shapes speech is made of
// ---------------------------------------------------------------------------

/**
 * A mouth shape while talking. `rest` is closed between words; the vowels open it (`ah` wide,
 * `ee` stretched, `oh` round, `oo` puckered); `mm` is the lips pressed for m, b and p; `ff` the
 * lower lip tucked for f and v.
 */
export type Viseme = 'rest' | 'ah' | 'ee' | 'oh' | 'oo' | 'mm' | 'ff';

export const VISEMES: readonly Viseme[] = ['rest', 'ah', 'ee', 'oh', 'oo', 'mm', 'ff'];

export interface VisemeShape {
  /** 0 … 1 openness. */
  open: number;
  /** Width relative to the resting mouth. */
  width: number;
  /** 0 … 1: how round the opening is, a pucker rather than a slit. */
  round: number;
}

/** How each viseme shapes the mouth: a line at rest that opens into a small shape on a vowel. */
export const VISEME_SHAPES: Record<Viseme, VisemeShape> = {
  rest: { open: 0, width: 1, round: 0 },
  ah: { open: 0.6, width: 1, round: 0.2 },
  ee: { open: 0.22, width: 1.15, round: 0 },
  oh: { open: 0.48, width: 0.8, round: 0.6 },
  oo: { open: 0.3, width: 0.65, round: 0.8 },
  mm: { open: 0, width: 1.03, round: 0 },
  ff: { open: 0.08, width: 1.05, round: 0 },
};

const LETTER_VISEMES: Record<string, Viseme> = {
  a: 'ah',
  e: 'ee',
  i: 'ee',
  y: 'ee',
  o: 'oh',
  u: 'oo',
  w: 'oo',
  m: 'mm',
  b: 'mm',
  p: 'mm',
  f: 'ff',
  v: 'ff',
};

/**
 * The visemes a written word passes through, in order: its vowels, with the lips closing for m,
 * b, p, f and v. Other consonants ride on the vowel around them. For speech you have the words
 * of, such as from your own TTS, spread them over the word's duration as it's spoken.
 */
export function wordVisemes(word: string): Viseme[] {
  const out: Viseme[] = [];
  for (const letter of word.toLowerCase()) {
    const viseme = LETTER_VISEMES[letter];
    if (viseme && out[out.length - 1] !== viseme) out.push(viseme);
  }
  return out.length ? out : ['ah'];
}

/** The viseme a word is on, `fraction` (0 … 1) of the way through saying it. */
export function visemeInWord(word: string, fraction: number): Viseme {
  const sequence = wordVisemes(word);
  return sequence[Math.floor(clamp(fraction, 0, 0.999) * sequence.length)];
}

interface SpectrumBands {
  /** 0 … 1 overall loudness. */
  level: number;
  /** Shares of the energy below 500 Hz, 500 Hz … 2 kHz, and above 2 kHz; they sum to 1. */
  low: number;
  mid: number;
  high: number;
}

function spectrumBands(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>): SpectrumBands {
  analyser.getByteFrequencyData(data);
  const hz = analyser.context.sampleRate / analyser.fftSize;
  let low = 0;
  let mid = 0;
  let high = 0;
  const top = Math.min(data.length, Math.ceil(6000 / hz));
  for (let i = 1; i < top; i++) {
    const energy = (data[i] / 255) ** 2;
    const frequency = i * hz;
    if (frequency < 500) low += energy;
    else if (frequency < 2000) mid += energy;
    else high += energy;
  }
  const total = low + mid + high;
  if (total === 0) return { level: 0, low: 0, mid: 0, high: 0 };
  const level = Math.min(1, Math.sqrt(total / top) * 3.2);
  return { level, low: low / total, mid: mid / total, high: high / total };
}

/**
 * The viseme a spectrum most resembles: bright energy reads as a stretched `ee`, bass-heavy as a
 * rounded `oo` or `oh`, the rest as an open `ah`; near silence closes the mouth.
 */
function visemeFromSpectrum(bands: SpectrumBands): Viseme {
  if (bands.level < 0.06) return 'rest';
  if (bands.level < 0.14) return 'mm';
  if (bands.high > 0.3) return 'ee';
  if (bands.low > 0.72) return 'oo';
  if (bands.low > 0.5) return 'oh';
  return 'ah';
}

/** The least time a viseme guessed from sound stays, so the mouth doesn't flicker, in ms. */
const VISEME_HOLD_MS = 70;

function mediaTrackOf(
  track: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder | undefined,
): MediaStreamTrack | undefined {
  if (!track) return undefined;
  if ('mediaStreamTrack' in track) return track.mediaStreamTrack;
  return (track as TrackReference).publication?.track?.mediaStreamTrack;
}

/**
 * Guesses visemes from an audio track's spectrum as it plays, for mouth shapes when all you have
 * is the sound. Returns `null` while there is no track.
 */
export function useTrackVisemes(
  track: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder | undefined,
): Viseme | null {
  const [viseme, setViseme] = useState<Viseme | null>(null);
  const media = mediaTrackOf(track);

  useEffect(() => {
    if (!media || typeof AudioContext === 'undefined') return;
    const context = new AudioContext();
    // A context made before any user gesture starts suspended and hears nothing; resume it now, and
    // again on the next gesture if the browser refuses
    const resume = () => {
      if (context.state === 'suspended') context.resume().catch(() => {});
    };
    resume();
    window.addEventListener('pointerdown', resume);
    window.addEventListener('keydown', resume);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.5;
    const source = context.createMediaStreamSource(new MediaStream([media]));
    source.connect(analyser);
    const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    let frame = 0;
    let heldSince = 0;
    let current: Viseme | null = null;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - heldSince < VISEME_HOLD_MS) return;
      const next = visemeFromSpectrum(spectrumBands(analyser, data));
      if (next !== current) {
        current = next;
        heldSince = now;
        setViseme(next);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
      source.disconnect();
      void context.close();
      setViseme(null);
    };
  }, [media]);

  return media ? viseme : null;
}
