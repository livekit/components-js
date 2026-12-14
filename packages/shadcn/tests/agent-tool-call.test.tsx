import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AgentToolCall } from '@/components/agents-ui/agent-tool-call';

afterEach(() => {
  cleanup();
});

describe('AgentToolCall', () => {
  it.each([
    ['running', 'Using find_order...'],
    ['done', 'Used find_order'],
    ['error', 'find_order failed'],
  ] as const)('says when the call is %s', (status, text) => {
    render(<AgentToolCall name="find_order" status={status} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows a label in place of the name', () => {
    render(<AgentToolCall name="find_order" label="your order" status="done" />);
    expect(screen.getByText('Used your order')).toBeInTheDocument();
    expect(screen.queryByText(/find_order/)).not.toBeInTheDocument();
  });

  it('rewords the text with labels', () => {
    render(
      <AgentToolCall
        name="find_order"
        status="running"
        labels={{ status: (label, status) => `${label} (${status})` }}
      />,
    );
    expect(screen.getByText('find_order (running)')).toBeInTheDocument();
  });

  it('hides the details unless showDetails is on', () => {
    render(<AgentToolCall name="find_order" status="done" args="{}" output="{}" />);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.queryByText('Arguments')).not.toBeInTheDocument();
  });

  it('expands to show the arguments and output, with JSON indented', () => {
    const { container } = render(
      <AgentToolCall
        name="find_order"
        status="done"
        args='{"day":"Saturday"}'
        output="not JSON"
        showDetails
      />,
    );
    const details = container.querySelector('details');
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(screen.getByText('Used find_order'));
    expect(details).toHaveAttribute('open');
    expect(screen.getByText('Arguments')).toBeInTheDocument();
    expect(container.querySelector('pre')?.textContent).toBe('{\n  "day": "Saturday"\n}');
    expect(screen.getByText('not JSON')).toBeInTheDocument();
  });

  it("doesn't expand when there's nothing to show", () => {
    const { container } = render(<AgentToolCall name="find_order" status="running" showDetails />);
    expect(container.querySelector('details')).not.toBeInTheDocument();
  });

  it('sets data attributes and passes props through', () => {
    render(
      <AgentToolCall name="find_order" status="error" data-testid="call" className="custom" />,
    );
    const call = screen.getByTestId('call');
    expect(call).toHaveAttribute('data-slot', 'agent-tool-call');
    expect(call).toHaveAttribute('data-status', 'error');
    expect(call).toHaveAttribute('data-tool', 'find_order');
    expect(call).toHaveClass('custom');
  });
});
