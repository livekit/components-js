'use client';

import { createContext, useContext, type ComponentProps } from 'react';
import { Slot } from 'radix-ui';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

/**
 * Why a conversation can't go on.
 *
 * - `ended`: the conversation closed, such as after a while without activity.
 * - `expired`: its history can't be loaded anymore.
 * - `unavailable`: it can't be opened, such as when the token was refused or the conversation
 *   belongs to someone else.
 */
export type AgentConversationEndedReason = 'ended' | 'expired' | 'unavailable';

/**
 * Text the notice shows for each reason. Pass any of these to `AgentConversationEnded`'s `labels`
 * to translate or reword them.
 */
export interface AgentConversationEndedLabels {
  /** The title when the reason is `ended`. */
  endedTitle: string;
  /** The description when the reason is `ended`. */
  endedDescription: string;
  /** The title when the reason is `expired`. */
  expiredTitle: string;
  /** The description when the reason is `expired`. */
  expiredDescription: string;
  /** The title when the reason is `unavailable`. */
  unavailableTitle: string;
  /** The description when the reason is `unavailable`. */
  unavailableDescription: string;
  /** The action's label when the reason is `ended` or `expired`. */
  startNew: string;
  /** The action's label when the reason is `unavailable`. */
  tryAgain: string;
}

export const defaultAgentConversationEndedLabels: AgentConversationEndedLabels = {
  endedTitle: 'This conversation ended',
  endedDescription: 'It closed after a while without activity.',
  expiredTitle: 'This conversation expired',
  expiredDescription: 'Its history can’t be loaded anymore.',
  unavailableTitle: 'Can’t open this conversation',
  unavailableDescription: 'You may not have access to it, or your sign-in may have run out.',
  startNew: 'Start a new one',
  tryAgain: 'Try again',
};

/** Fills in defaults for any label that's missing or `undefined`, such as an untranslated one. */
function withDefaultLabels(
  labels: Partial<AgentConversationEndedLabels> = {},
): AgentConversationEndedLabels {
  return {
    endedTitle: labels.endedTitle ?? defaultAgentConversationEndedLabels.endedTitle,
    endedDescription:
      labels.endedDescription ?? defaultAgentConversationEndedLabels.endedDescription,
    expiredTitle: labels.expiredTitle ?? defaultAgentConversationEndedLabels.expiredTitle,
    expiredDescription:
      labels.expiredDescription ?? defaultAgentConversationEndedLabels.expiredDescription,
    unavailableTitle:
      labels.unavailableTitle ?? defaultAgentConversationEndedLabels.unavailableTitle,
    unavailableDescription:
      labels.unavailableDescription ?? defaultAgentConversationEndedLabels.unavailableDescription,
    startNew: labels.startNew ?? defaultAgentConversationEndedLabels.startNew,
    tryAgain: labels.tryAgain ?? defaultAgentConversationEndedLabels.tryAgain,
  };
}

function copyFor(reason: AgentConversationEndedReason, labels: AgentConversationEndedLabels) {
  switch (reason) {
    case 'ended':
      return {
        title: labels.endedTitle,
        description: labels.endedDescription,
        action: labels.startNew,
      };
    case 'expired':
      return {
        title: labels.expiredTitle,
        description: labels.expiredDescription,
        action: labels.startNew,
      };
    case 'unavailable':
      return {
        title: labels.unavailableTitle,
        description: labels.unavailableDescription,
        action: labels.tryAgain,
      };
  }
}

interface AgentConversationEndedContextValue {
  reason: AgentConversationEndedReason;
  copy: ReturnType<typeof copyFor>;
}

const AgentConversationEndedContext = createContext<AgentConversationEndedContextValue | null>(
  null,
);

function useAgentConversationEndedContext(component: string) {
  const context = useContext(AgentConversationEndedContext);
  if (!context) {
    throw new Error(`${component} must be used inside AgentConversationEnded`);
  }
  return context;
}

/**
 * Props for the AgentConversationEnded component.
 */
export interface AgentConversationEndedProps extends ComponentProps<'div'> {
  /** Why the conversation can't go on. Picks the default text and the action's look. */
  reason: AgentConversationEndedReason;
  /**
   * Called when the default layout's action is clicked. Without it, the default layout has no
   * action.
   */
  onAction?: () => void;
  /** Text the notice shows. */
  labels?: Partial<AgentConversationEndedLabels>;
  /**
   * Render as the child element instead of a `<div>`.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * Tells the user that a conversation can't go on, why, and what they can do next. The app decides
 * the reason; the notice shows it. Screen readers announce it as a status.
 *
 * Without children, it shows the reason's title and description, and an action when `onAction` is
 * passed. Pass parts as children to change the layout: `AgentConversationEndedTitle`,
 * `AgentConversationEndedDescription` and `AgentConversationEndedAction`.
 *
 * Use `data-reason` to style each reason.
 *
 * @extends ComponentProps<'div'>
 *
 * @example
 * ```tsx
 * <AgentConversationEnded reason="expired" onAction={startNewConversation} />
 *
 * <AgentConversationEnded reason="unavailable">
 *   <AgentConversationEndedTitle>Sign in to keep going</AgentConversationEndedTitle>
 *   <AgentConversationEndedAction asChild>
 *     <a href="/sign-in">Sign in</a>
 *   </AgentConversationEndedAction>
 * </AgentConversationEnded>
 * ```
 */
export function AgentConversationEnded({
  reason,
  onAction,
  labels,
  asChild = false,
  className,
  children,
  ...props
}: AgentConversationEndedProps) {
  const Comp = asChild ? Slot.Root : 'div';
  const copy = copyFor(reason, withDefaultLabels(labels));

  return (
    <AgentConversationEndedContext.Provider value={{ reason, copy }}>
      <Comp
        role="status"
        data-slot="agent-conversation-ended"
        data-reason={reason}
        className={cn(
          'border-border flex flex-col items-start gap-2 rounded-lg border border-dashed p-3',
          className,
        )}
        {...props}
      >
        {children ?? (
          <>
            <AgentConversationEndedTitle />
            <AgentConversationEndedDescription />
            {onAction && <AgentConversationEndedAction onClick={onAction} />}
          </>
        )}
      </Comp>
    </AgentConversationEndedContext.Provider>
  );
}

/**
 * Props for the AgentConversationEndedTitle component.
 */
export interface AgentConversationEndedTitleProps extends ComponentProps<'p'> {
  /**
   * Render as the child element instead of a `<p>`, such as a heading.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * The notice's title. It shows the reason's title from `labels` unless you pass children.
 *
 * @extends ComponentProps<'p'>
 */
export function AgentConversationEndedTitle({
  asChild = false,
  className,
  children,
  ...props
}: AgentConversationEndedTitleProps) {
  const { copy } = useAgentConversationEndedContext('AgentConversationEndedTitle');
  const Comp = asChild ? Slot.Root : 'p';
  return (
    <Comp
      data-slot="agent-conversation-ended-title"
      className={cn('text-sm font-semibold', className)}
      {...props}
    >
      {children ?? copy.title}
    </Comp>
  );
}

/**
 * Props for the AgentConversationEndedDescription component.
 */
export interface AgentConversationEndedDescriptionProps extends ComponentProps<'p'> {
  /**
   * Render as the child element instead of a `<p>`.
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * The notice's description. It shows the reason's description from `labels` unless you pass
 * children.
 *
 * @extends ComponentProps<'p'>
 */
export function AgentConversationEndedDescription({
  asChild = false,
  className,
  children,
  ...props
}: AgentConversationEndedDescriptionProps) {
  const { copy } = useAgentConversationEndedContext('AgentConversationEndedDescription');
  const Comp = asChild ? Slot.Root : 'p';
  return (
    <Comp
      data-slot="agent-conversation-ended-description"
      className={cn('text-muted-foreground text-xs', className)}
      {...props}
    >
      {children ?? copy.description}
    </Comp>
  );
}

/**
 * Props for the AgentConversationEndedAction component.
 */
export type AgentConversationEndedActionProps = ComponentProps<typeof Button>;

/**
 * What the user can do next, such as start a new conversation. It shows "Start a new one", or "Try
 * again" when the reason is `unavailable`, unless you pass children. Pass `asChild` with a link to
 * navigate instead.
 *
 * @extends ComponentProps<typeof Button>
 */
export function AgentConversationEndedAction({
  variant,
  size = 'sm',
  className,
  children,
  asChild,
  ...props
}: AgentConversationEndedActionProps) {
  const { reason, copy } = useAgentConversationEndedContext('AgentConversationEndedAction');
  return (
    <Button
      data-slot="agent-conversation-ended-action"
      type={asChild ? undefined : 'button'}
      size={size}
      variant={variant ?? (reason === 'unavailable' ? 'outline' : 'default')}
      asChild={asChild}
      className={cn('self-start', className)}
      {...props}
    >
      {children ?? copy.action}
    </Button>
  );
}
