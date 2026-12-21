import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentIconToggle, describeMediaError } from '@/components/agents-ui/agent-icon-toggle';

const blocked = { label: 'Microphone blocked', hint: "Allow it in your browser's site settings." };

describe('AgentIconToggle', () => {
  it('keeps its on and off states inside the tooltip trigger', () => {
    const { rerender } = render(<AgentIconToggle aria-label="Microphone" tooltip="Microphone" />);
    expect(screen.getByRole('button')).toHaveAttribute('data-state', 'off');

    rerender(<AgentIconToggle aria-label="Microphone" tooltip="Microphone" pressed />);
    expect(screen.getByRole('button')).toHaveAttribute('data-state', 'on');
  });

  it('shows its tooltip on hover', async () => {
    const user = userEvent.setup();
    render(<AgentIconToggle aria-label="Microphone" tooltip="Talk to agent" />);

    await user.hover(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Talk to agent');
  });

  it('has no tooltip without an error or a tooltip', async () => {
    const user = userEvent.setup();
    render(<AgentIconToggle aria-label="Microphone" />);

    await user.hover(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows the error in place of the tooltip', async () => {
    const user = userEvent.setup();
    render(<AgentIconToggle aria-label="Microphone" tooltip="Talk to agent" error={blocked} />);

    await user.hover(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "Microphone blockedAllow it in your browser's site settings.",
    );
    expect(screen.getByRole('button')).toHaveAttribute('data-error');
  });

  it('announces an error and shows its tooltip when a press fails', async () => {
    const { rerender } = render(
      <AgentIconToggle aria-label="Microphone" onPressedChange={vi.fn()} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('');

    // A tap, with no hover or focus to open the tooltip
    fireEvent.click(screen.getByRole('button'));
    rerender(<AgentIconToggle aria-label="Microphone" onPressedChange={vi.fn()} error={blocked} />);

    expect(screen.getByRole('status')).toHaveTextContent(
      "Microphone blocked. Allow it in your browser's site settings.",
    );
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
  });

  it('shows the error again when a retry fails the same way', async () => {
    function Toggle() {
      const [error, setError] = useState<unknown>();
      return (
        <AgentIconToggle
          aria-label="Microphone"
          onPressedChange={() => setError(new DOMException('Permission denied', 'NotAllowedError'))}
          error={describeMediaError('Microphone', error)}
        />
      );
    }
    render(<Toggle />);

    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
  });

  it("doesn't show a later error when the press that came before it succeeded", async () => {
    const { rerender } = render(
      <AgentIconToggle aria-label="Camera" pressed onPressedChange={vi.fn()} />,
    );

    // Turning it off settles the press
    fireEvent.click(screen.getByRole('button'));
    rerender(<AgentIconToggle aria-label="Camera" pressed={false} onPressedChange={vi.fn()} />);
    rerender(
      <AgentIconToggle
        aria-label="Camera"
        pressed={false}
        onPressedChange={vi.fn()}
        error={describeMediaError('Camera', new Error('Device lost'))}
      />,
    );

    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Camera unavailable');
  });

  it('keeps focus and ignores presses while pending', async () => {
    const user = userEvent.setup();
    const onPressedChange = vi.fn();
    render(<AgentIconToggle aria-label="Microphone" pending onPressedChange={onPressedChange} />);

    await user.click(screen.getByRole('button'));

    expect(screen.getByRole('button')).toHaveFocus();
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
    expect(onPressedChange).not.toHaveBeenCalled();
  });

  it('shows a spinner in place of the icon while pending', () => {
    const { rerender } = render(
      <AgentIconToggle aria-label="Microphone" icon={<svg data-testid="icon" />}>
        Label
      </AgentIconToggle>,
    );
    expect(screen.getByTestId('icon')).toBeInTheDocument();

    rerender(
      <AgentIconToggle aria-label="Microphone" icon={<svg data-testid="icon" />} pending>
        Label
      </AgentIconToggle>,
    );
    expect(screen.queryByTestId('icon')).not.toBeInTheDocument();
    expect(screen.getByRole('button').querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveTextContent('Label');
  });
});

describe('describeMediaError', () => {
  it('returns nothing without an error', () => {
    expect(describeMediaError('Microphone', undefined)).toBeUndefined();
  });

  it('calls a NotAllowedError blocked', () => {
    expect(
      describeMediaError('Microphone', new DOMException('Permission denied', 'NotAllowedError')),
    ).toEqual(blocked);
  });

  it('calls other errors unavailable', () => {
    expect(describeMediaError('Camera', new Error('NotReadableError'))).toEqual({
      label: 'Camera unavailable',
      hint: 'Click to try again.',
    });
  });

  it('uses the labels it is given', () => {
    expect(
      describeMediaError('Microphone', new Error('No device'), {
        unavailable: 'Micro indisponible',
        unavailableHint: 'Cliquez pour réessayer.',
      }),
    ).toEqual({ label: 'Micro indisponible', hint: 'Cliquez pour réessayer.' });
  });
});
