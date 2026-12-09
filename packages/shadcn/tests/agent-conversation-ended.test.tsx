import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentConversationEnded } from '@/components/agents-ui/agent-conversation-ended';

describe('AgentConversationEnded', () => {
  describe('Rendering', () => {
    it('renders as a status', () => {
      render(<AgentConversationEnded reason="ended" />);
      expect(screen.getByRole('status')).toHaveTextContent('This conversation ended');
    });

    it.each([
      ['ended', 'This conversation ended', 'Start a new one'],
      ['expired', 'This conversation expired', 'Start a new one'],
      ['unavailable', 'Can’t open this conversation', 'Try again'],
    ] as const)('shows the default copy for %s', (reason, title, actionLabel) => {
      render(<AgentConversationEnded reason={reason} onAction={() => {}} />);
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: actionLabel })).toBeInTheDocument();
    });

    it('replaces the default copy', () => {
      render(
        <AgentConversationEnded
          reason="unavailable"
          title="Sign in to keep going"
          description="Your sign-in ran out."
          actionLabel="Sign in again"
          onAction={() => {}}
        />,
      );
      expect(screen.getByText('Sign in to keep going')).toBeInTheDocument();
      expect(screen.getByText('Your sign-in ran out.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    });

    it('renders no button without onAction', () => {
      render(<AgentConversationEnded reason="expired" />);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('renders children in place of the button', () => {
      render(
        <AgentConversationEnded reason="ended" onAction={() => {}}>
          <a href="/new">New conversation</a>
        </AgentConversationEnded>,
      );
      expect(screen.getByRole('link', { name: 'New conversation' })).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('exposes the reason and passes through props', () => {
      render(<AgentConversationEnded reason="expired" className="custom" id="ended" />);
      const status = screen.getByRole('status');
      expect(status).toHaveAttribute('data-reason', 'expired');
      expect(status).toHaveAttribute('id', 'ended');
      expect(status).toHaveClass('custom');
    });
  });

  describe('Interaction', () => {
    it('calls onAction when the button is clicked', async () => {
      const onAction = vi.fn();
      render(<AgentConversationEnded reason="ended" onAction={onAction} />);
      await userEvent.click(screen.getByRole('button', { name: 'Start a new one' }));
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });
});
