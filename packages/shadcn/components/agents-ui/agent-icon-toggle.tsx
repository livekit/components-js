'use client';

import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import { LoaderIcon } from 'lucide-react';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

/** What went wrong, and how to fix it. */
export interface AgentIconToggleError {
  label: string;
  hint: string;
}

/**
 * Describes why a device couldn't start: "blocked" when the browser denied it (a
 * `NotAllowedError`), "unavailable" otherwise. Returns `undefined` without an error.
 *
 * @example
 * ```ts
 * describeMediaError('Microphone', error); // { label: 'Microphone blocked', hint: '…' }
 * ```
 */
export function describeMediaError(
  name: string,
  error: unknown,
  labels: {
    blocked?: string;
    blockedHint?: string;
    unavailable?: string;
    unavailableHint?: string;
  } = {},
): AgentIconToggleError | undefined {
  if (error === undefined) return undefined;
  // Browsers reject with a DOMException, which isn't always an `Error`
  const blocked =
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'NotAllowedError';
  return blocked
    ? {
        label: labels.blocked ?? `${name} blocked`,
        hint: labels.blockedHint ?? "Allow it in your browser's site settings.",
      }
    : {
        label: labels.unavailable ?? `${name} unavailable`,
        hint: labels.unavailableHint ?? 'Click to try again.',
      };
}

/**
 * Props for the AgentIconToggle component.
 */
export type AgentIconToggleProps = Omit<ComponentProps<typeof Toggle>, 'defaultPressed'> & {
  /**
   * The icon, which a spinner replaces while pending. Children follow it.
   */
  icon?: ReactNode;
  /**
   * What went wrong, shown in a tooltip and announced to screen readers.
   */
  error?: AgentIconToggleError;
  /**
   * The tooltip to show when there's no error, such as the button's name.
   */
  tooltip?: ReactNode;
  /**
   * Shows a spinner in place of the icon and ignores presses, without disabling the button.
   * @defaultValue false
   */
  pending?: boolean;
};

/**
 * An icon toggle with a tooltip that says what went wrong. The tooltip opens when an error follows
 * a press, so it shows on touch screens too, and screen readers announce the error.
 * It has no styles or LiveKit state of its own: `AgentTrackToggle` and `AgentComposerMicrophone`
 * build on it.
 *
 * @extends ComponentProps<typeof Toggle>
 *
 * @example
 * ```tsx
 * <AgentIconToggle
 *   pressed={enabled}
 *   onPressedChange={setEnabled}
 *   error={describeMediaError('Microphone', error)}
 *   icon={<MicIcon />}
 *   aria-label="Microphone"
 * />
 * ```
 */
export function AgentIconToggle({
  icon,
  error,
  tooltip,
  pending = false,
  pressed = false,
  onPressedChange,
  children,
  ...props
}: AgentIconToggleProps) {
  const [tooltipOpen, setTooltipOpen] = useState(false);
  // Tooltips don't open on touch, so show an error that follows a press. A press settles once an
  // error shows or `pressed` changes. Holds `pressed` from the time of the press until then.
  const pressedFromRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (pressedFromRef.current === undefined) return;
    if (error) setTooltipOpen(true);
    if (error || pressed !== pressedFromRef.current) pressedFromRef.current = undefined;
  });

  const content = error ? (
    <>
      <span className="font-medium">{error.label}</span>
      <span>{error.hint}</span>
    </>
  ) : (
    tooltip
  );

  // The tooltip stays mounted so the button keeps focus when an error comes or goes
  return (
    <TooltipProvider>
      <Tooltip open={content != null && tooltipOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Toggle
            pressed={pressed}
            // The tooltip trigger would otherwise replace `data-state`, which styles use
            data-state={pressed ? 'on' : 'off'}
            data-error={error ? '' : undefined}
            aria-busy={pending || undefined}
            // Ignore presses while pending; disabling would drop keyboard focus
            onPressedChange={
              pending
                ? undefined
                : (next) => {
                    pressedFromRef.current = pressed;
                    onPressedChange?.(next);
                  }
            }
            {...props}
          >
            {pending ? <LoaderIcon className="animate-spin" /> : icon}
            {children}
          </Toggle>
        </TooltipTrigger>
        {content != null && (
          <TooltipContent className="flex flex-col gap-0.5">{content}</TooltipContent>
        )}
      </Tooltip>
      {/* Changing a focused button's name is rarely announced, so announce errors here */}
      <span role="status" className="sr-only">
        {error ? `${error.label}. ${error.hint}` : ''}
      </span>
    </TooltipProvider>
  );
}
