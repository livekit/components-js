'use client';

import { type ComponentProps, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Why a conversation can't go on.
 *
 * - `ended`: the conversation closed, for example after a while without activity.
 * - `expired`: its history can't be loaded anymore.
 * - `unavailable`: it can't be opened, for example because the token was refused or the
 *   conversation belongs to someone else.
 */
export type AgentConversationEndedReason = 'ended' | 'expired' | 'unavailable';

interface AgentConversationEndedCopy {
  title: string;
  description: string;
  actionLabel: string;
}

const DEFAULT_COPY: Record<AgentConversationEndedReason, AgentConversationEndedCopy> = {
  ended: {
    title: 'This conversation ended',
    description: 'It closed after a while without activity.',
    actionLabel: 'Start a new one',
  },
  expired: {
    title: 'This conversation expired',
    description: 'Its history can’t be loaded anymore.',
    actionLabel: 'Start a new one',
  },
  unavailable: {
    title: 'Can’t open this conversation',
    description: 'You may not have access to it, or your sign-in may have run out.',
    actionLabel: 'Try again',
  },
};

/**
 * Props for the AgentConversationEnded component.
 */
export interface AgentConversationEndedProps extends Omit<ComponentProps<'div'>, 'title'> {
  /**
   * Why the conversation can't go on. Picks the default title, description and action label.
   */
  reason: AgentConversationEndedReason;
  /**
   * Replaces the default title for the reason.
   */
  title?: ReactNode;
  /**
   * Replaces the default description for the reason.
   */
  description?: ReactNode;
  /**
   * Replaces the default label of the action button.
   */
  actionLabel?: ReactNode;
  /**
   * Called when the action button is clicked. Without it, and without children, no button renders.
   */
  onAction?: () => void;
  /**
   * Replaces the action button, for example with a link.
   */
  children?: ReactNode;
}

/**
 * Tells the user that a conversation can't go on, why, and what they can do next.
 * The app decides the reason; the component shows it.
 *
 * @extends ComponentProps<'div'>
 *
 * @example
 * ```tsx
 * <AgentConversationEnded reason="expired" onAction={startNewConversation} />
 * ```
 */
export function AgentConversationEnded({
  reason,
  title,
  description,
  actionLabel,
  onAction,
  children,
  className,
  ...props
}: AgentConversationEndedProps) {
  const copy = DEFAULT_COPY[reason];

  let action: ReactNode = children;
  if (action === undefined && onAction) {
    action = (
      <Button
        size="sm"
        variant={reason === 'unavailable' ? 'outline' : 'default'}
        onClick={onAction}
        className="self-start"
      >
        {actionLabel ?? copy.actionLabel}
      </Button>
    );
  }

  return (
    <div
      role="status"
      data-slot="agent-conversation-ended"
      data-reason={reason}
      className={cn(
        'border-border flex flex-col items-start gap-2 rounded-lg border border-dashed p-3',
        className,
      )}
      {...props}
    >
      <p className="text-sm font-semibold">{title ?? copy.title}</p>
      <p className="text-muted-foreground text-xs">{description ?? copy.description}</p>
      {action}
    </div>
  );
}
