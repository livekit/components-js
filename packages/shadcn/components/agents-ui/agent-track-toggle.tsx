import { Fragment, type ComponentProps, useMemo, useState } from 'react';
import { type VariantProps, cva } from 'class-variance-authority';
import { Track } from 'livekit-client';
import { MicIcon, MicOffIcon, MonitorUpIcon, VideoIcon, VideoOffIcon } from 'lucide-react';
import { AgentIconToggle, describeMediaError } from '@/components/agents-ui/agent-icon-toggle';
import { cn } from '@/lib/utils';

export const agentTrackToggleVariants = cva(['size-9'], {
  variants: {
    size: {
      default: 'h-9 px-2 min-w-9',
      sm: 'h-8 px-1.5 min-w-8',
      lg: 'h-10 px-2.5 min-w-10',
    },
    variant: {
      default: [
        'bg-secondary hover:bg-[color-mix(in_oklab,var(--foreground)_10%,var(--secondary))]',
        'data-[state=on]:bg-secondary data-[state=on]:text-foreground',
        'data-[state=on]:hover:bg-[color-mix(in_oklab,var(--foreground)_10%,var(--secondary))]',
        'data-[state=off]:text-foreground data-[state=off]:hover:text-foreground',
      ],
      outline: [
        'border-input border bg-transparent shadow-xs hover:bg-foreground/10',
        'data-[state=on]:bg-transparent data-[state=on]:text-foreground',
        'data-[state=on]:hover:bg-foreground/10',
        'data-[state=off]:text-foreground data-[state=off]:hover:text-foreground',
      ],
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

/** Blue while on, for buttons that show or share something extra, such as screen share and chat. */
export const activeToggleStyles = [
  'data-[state=on]:bg-blue-500/20 data-[state=on]:hover:bg-blue-500/30',
  'data-[state=on]:border-blue-700/10 data-[state=on]:text-blue-700 data-[state=on]:ring-blue-700/30',
  'data-[state=on]:focus-visible:border-blue-700/50',
  'dark:data-[state=on]:bg-blue-500/20 dark:data-[state=on]:text-blue-300',
  'dark:data-[state=on]:hover:bg-blue-500/30',
];

// Pale red while off, so it's clear that the agent can't hear or see you
const DEVICE_STYLES = [
  'data-[state=off]:bg-destructive/10 data-[state=off]:hover:bg-destructive/15',
  'data-[state=off]:border-destructive/20',
  'data-[state=off]:text-destructive data-[state=off]:hover:text-destructive',
  'data-[state=off]:focus-visible:border-destructive data-[state=off]:focus-visible:ring-destructive/30',
];

function getSourceIcon(source: Track.Source, enabled: boolean) {
  switch (source) {
    case Track.Source.Microphone:
      return enabled ? MicIcon : MicOffIcon;
    case Track.Source.Camera:
      return enabled ? VideoIcon : VideoOffIcon;
    case Track.Source.ScreenShare:
      return MonitorUpIcon;
    default:
      return Fragment;
  }
}

const SOURCE_NAMES: Record<string, string> = {
  microphone: 'Microphone',
  camera: 'Camera',
  screen_share: 'Screen share',
};

/**
 * Props for the AgentTrackToggle component.
 */
export type AgentTrackToggleProps = VariantProps<typeof agentTrackToggleVariants> &
  ComponentProps<'button'> & {
    /**
     * The size of the toggle.
     */
    size?: 'sm' | 'default' | 'lg';
    /**
     * The variant of the toggle.
     * @defaultValue 'default'
     */
    variant?: 'default' | 'outline';
    /**
     * The track source to toggle (Microphone, Camera, or ScreenShare).
     */
    source: 'camera' | 'microphone' | 'screen_share';
    /**
     * Whether the toggle is in a pending/loading state.
     * When true, displays a loading spinner icon and ignores presses.
     * @defaultValue false
     */
    pending?: boolean;
    /**
     * Whether the toggle is currently pressed/enabled.
     * @defaultValue false
     */
    pressed?: boolean;
    /**
     * The default pressed state when uncontrolled.
     * @defaultValue false
     */
    defaultPressed?: boolean;
    /**
     * Callback fired when the pressed state changes.
     */
    onPressedChange?: (pressed: boolean) => void;
    /**
     * Why the track couldn't start, such as a `NotAllowedError`. Marked with a badge, shown in a
     * tooltip and announced to screen readers.
     */
    error?: unknown;
  };

/**
 * A toggle button for controlling track publishing state.
 * Displays appropriate icons based on the track source and state.
 * With `error`, it says what went wrong in a tooltip and announces it.
 *
 * @extends ComponentProps<'button'>
 *
 * @example
 * ```tsx
 * <AgentTrackToggle
 *   source={Track.Source.Microphone}
 *   pressed={isMicEnabled}
 *   onPressedChange={(pressed) => setMicEnabled(pressed)}
 * />
 * ```
 */
export function AgentTrackToggle({
  size = 'default',
  variant = 'default',
  source,
  pending = false,
  pressed,
  defaultPressed = false,
  className,
  onPressedChange,
  error,
  ...props
}: AgentTrackToggleProps) {
  const [uncontrolledPressed, setUncontrolledPressed] = useState(defaultPressed ?? false);
  const isControlled = pressed !== undefined;
  const resolvedPressed = useMemo(
    () => (isControlled ? pressed : uncontrolledPressed) ?? false,
    [isControlled, pressed, uncontrolledPressed],
  );
  const IconComponent = getSourceIcon(source as Track.Source, resolvedPressed);
  const handlePressedChange = (nextPressed: boolean) => {
    if (!isControlled) {
      setUncontrolledPressed(nextPressed);
    }
    onPressedChange?.(nextPressed);
  };

  return (
    <AgentIconToggle
      size={size}
      variant={variant}
      pressed={resolvedPressed}
      pending={pending}
      icon={<IconComponent />}
      error={describeMediaError(SOURCE_NAMES[source] ?? 'Device', error)}
      aria-label={`Toggle ${source}`}
      onPressedChange={handlePressedChange}
      className={cn(
        agentTrackToggleVariants({
          size,
          variant: variant ?? 'default',
        }),
        source === Track.Source.ScreenShare ? activeToggleStyles : DEVICE_STYLES,
        className,
      )}
      {...props}
    />
  );
}
