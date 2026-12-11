import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AgentConversationEnded,
  AgentConversationEndedAction,
  AgentConversationEndedDescription,
  AgentConversationEndedTitle,
} from '@/components/agents-ui/agent-conversation-ended';

describe('AgentConversationEnded', () => {
  it('renders as a status', () => {
    render(<AgentConversationEnded reason="ended" />);
    expect(screen.getByRole('status')).toHaveTextContent('This conversation ended');
  });

  it.each([
    ['ended', 'This conversation ended', 'Start a new one'],
    ['expired', 'This conversation expired', 'Start a new one'],
    ['unavailable', 'Can’t open this conversation', 'Try again'],
  ] as const)('shows the default text for %s', (reason, title, action) => {
    render(<AgentConversationEnded reason={reason} onAction={() => {}} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: action })).toBeInTheDocument();
  });

  it('rewords the text with labels', () => {
    render(
      <AgentConversationEnded
        reason="expired"
        onAction={() => {}}
        labels={{ expiredTitle: 'Esta conversación caducó', startNew: 'Empezar otra' }}
      />,
    );
    expect(screen.getByText('Esta conversación caducó')).toBeInTheDocument();
    expect(screen.getByText('Its history can’t be loaded anymore.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Empezar otra' })).toBeInTheDocument();
  });

  it('has no action without onAction', () => {
    render(<AgentConversationEnded reason="expired" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('calls onAction when the action is clicked', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<AgentConversationEnded reason="ended" onAction={onAction} />);

    await user.click(screen.getByRole('button', { name: 'Start a new one' }));

    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('renders custom parts, with a link as the action', () => {
    render(
      <AgentConversationEnded reason="unavailable">
        <AgentConversationEndedTitle asChild>
          <h2>Sign in to keep going</h2>
        </AgentConversationEndedTitle>
        <AgentConversationEndedDescription />
        <AgentConversationEndedAction asChild>
          <a href="/sign-in">Sign in</a>
        </AgentConversationEndedAction>
      </AgentConversationEnded>,
    );

    expect(screen.getByRole('heading', { name: 'Sign in to keep going' })).toBeInTheDocument();
    expect(
      screen.getByText('You may not have access to it, or your sign-in may have run out.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  });

  it('exposes the reason and passes through props', () => {
    render(<AgentConversationEnded reason="expired" className="custom" id="ended" />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('data-reason', 'expired');
    expect(status).toHaveAttribute('id', 'ended');
    expect(status).toHaveClass('custom');
  });

  it('throws when a part is used outside AgentConversationEnded', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<AgentConversationEndedTitle />)).toThrow(
      'AgentConversationEndedTitle must be used inside AgentConversationEnded',
    );
  });
});
