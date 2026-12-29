'use client';

import { type ComponentProps, type ReactNode } from 'react';
import { type VariantProps } from 'class-variance-authority';
import { AudioLinesIcon } from 'lucide-react';
import { AgentIconToggle, describeMediaError } from '@/components/agents-ui/agent-icon-toggle';
import { buttonVariants } from '@/components/ui/button';
import {
  useAgentCallButton,
  type UseAgentCallButtonProps,
} from '@/hooks/agents-ui/use-agent-call-button';
import { cn } from '@/lib/utils';

const START_CALL_FAILED = { label: "Couldn't start the call", hint: 'Press to try again.' };
// It opens by itself, since no press came before it
const CALL_DROPPED = { label: 'Call dropped', hint: 'Press to call again.', autoOpen: true };

// `AgentIconToggle` has a toggle's hover colors, which not every button variant replaces
const HOVER_CLASS_NAMES: Partial<
  Record<NonNullable<VariantProps<typeof buttonVariants>['variant']>, string>
> = {
  default: 'hover:text-primary-foreground',
  destructive: 'hover:text-white',
  // The same gray as the composer's other buttons
  secondary: 'hover:bg-foreground/10 hover:text-secondary-foreground',
  link: 'hover:bg-transparent hover:text-primary',
};

/**
 * Props for the AgentCallButton component.
 */
export interface AgentCallButtonProps
  extends
    Omit<ComponentProps<'button'>, 'value'>,
    VariantProps<typeof buttonVariants>,
    UseAgentCallButtonProps {
  /**
   * The size of the button. The `icon` sizes hide the text, and use it as the tooltip and the name
   * for screen readers.
   * @defaultValue 'sm'
   */
  size?: VariantProps<typeof buttonVariants>['size'];
  /**
   * The variant of the button.
   * @defaultValue 'secondary'
   */
  variant?: VariantProps<typeof buttonVariants>['variant'];
  /**
   * The icon, which a spinner replaces while the call connects. Defaults to AudioLinesIcon.
   */
  icon?: ReactNode;
  /**
   * The text of the button.
   * @defaultValue 'Start call'
   */
  children?: ReactNode;
  /**
   * The text while the call connects.
   * @defaultValue 'Connecting'
   */
  connectingLabel?: ReactNode;
  /**
   * Whether the button says what went wrong, with a tooltip and a badge. Turn it off to show your own
   * message with `onCallError` and `onDeviceError`.
   * @defaultValue true
   */
  showError?: boolean;
}

/**
 * A button that starts a call, and renders nothing during one. If the call or the microphone can't
 * start, a tooltip says so, and pressing the button tries again. It says so too when a call drops, so
 * keep it mounted during the call.
 *
 * Use an `icon` size to put it beside the send button in `AgentComposer`. Call `preventDefault` in
 * `onClick` to keep a press from starting the call.
 *
 * @extends ComponentProps<'button'>
 *
 * @example
 * ```tsx
 * <AgentComposer>
 *   <AgentComposerField>
 *     <AgentComposerInput />
 *     <AgentCallButton size="icon" />
 *     <AgentComposerSubmit />
 *   </AgentComposerField>
 * </AgentComposer>
 * ```
 */
export function AgentCallButton({
  size = 'sm',
  variant = 'secondary',
  icon = <AudioLinesIcon />,
  children = 'Start call',
  connectingLabel = 'Connecting',
  showError = true,
  isConnected,
  onStartCall,
  tracks,
  onCallError,
  onDeviceError,
  onClick,
  className,
  ...props
}: AgentCallButtonProps) {
  const { startCall, isInCall, isConnecting, callError, isDropped, microphoneError } =
    useAgentCallButton({
      isConnected,
      onStartCall,
      tracks,
      onCallError,
      onDeviceError,
    });

  if (isInCall) return null;

  const isIconOnly = size?.startsWith('icon');
  const label = isConnecting ? connectingLabel : children;
  const callFailed = callError != null ? START_CALL_FAILED : undefined;
  const callDropped = isDropped ? CALL_DROPPED : undefined;
  const error = describeMediaError('Microphone', microphoneError) ?? callFailed ?? callDropped;

  return (
    <AgentIconToggle
      data-slot="agent-call-button"
      icon={icon}
      tooltip={isIconOnly ? label : undefined}
      pending={isConnecting}
      error={showError ? error : undefined}
      // Its name says what a press does, so it's a plain button to screen readers
      aria-pressed={undefined}
      onClick={isConnecting ? undefined : onClick}
      onPressedChange={startCall}
      className={cn(
        // Drops the toggle's own size
        'min-w-0 px-0',
        buttonVariants({ variant, size }),
        variant && HOVER_CLASS_NAMES[variant],
        className,
      )}
      {...props}
    >
      <span className={cn(isIconOnly && 'sr-only')}>{label}</span>
    </AgentIconToggle>
  );
}
