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

  it('opens an autoOpen error without a press', () => {
    const error = { label: 'Call dropped', hint: 'Press to call again.' };
    const { rerender } = render(<AgentIconToggle aria-label="Start call" error={error} />);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    rerender(<AgentIconToggle aria-label="Start call" error={{ ...error, autoOpen: true }} />);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Call dropped');
  });

  it('marks an error with a badge, except while pending', () => {
    const badge = () => screen.getByRole('button').querySelector('.lucide-circle-alert');
    const { rerender } = render(<AgentIconToggle aria-label="Microphone" />);
    expect(badge()).not.toBeInTheDocument();

    rerender(<AgentIconToggle aria-label="Microphone" error={blocked} />);
    expect(badge()).toBeInTheDocument();

    rerender(<AgentIconToggle aria-label="Microphone" error={blocked} pending />);
    expect(badge()).not.toBeInTheDocument();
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

  it('shows and announces the error again when a retry fails the same way', async () => {
    const retry: { fail?: () => void } = {};
    function Toggle() {
      const [error, setError] = useState<unknown>(
        new DOMException('Permission denied', 'NotAllowedError'),
      );
      const [pending, setPending] = useState(false);
      retry.fail = () => {
        setPending(false);
        setError(new DOMException('Permission denied', 'NotAllowedError'));
      };
      return (
        <AgentIconToggle
          aria-label="Microphone"
          tooltip="Microphone"
          pending={pending}
          onPressedChange={() => setPending(true)}
          error={describeMediaError('Microphone', error)}
        />
      );
    }
    render(<Toggle />);
    expect(screen.getByRole('status')).toHaveTextContent('Microphone blocked');

    // While the retry runs, the error from before it stays hidden
    fireEvent.click(screen.getByRole('button'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('');

    act(() => retry.fail?.());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
    expect(screen.getByRole('status')).toHaveTextContent('Microphone blocked');
  });

  it("doesn't show the error from before a retry that succeeds", async () => {
    const { rerender } = render(
      <AgentIconToggle
        aria-label="Camera"
        tooltip="Camera"
        onPressedChange={vi.fn()}
        error={blocked}
      />,
    );

    fireEvent.click(screen.getByRole('button'));
    rerender(
      <AgentIconToggle
        aria-label="Camera"
        tooltip="Camera"
        onPressedChange={vi.fn()}
        error={blocked}
        pending
      />,
    );
    rerender(
      <AgentIconToggle aria-label="Camera" tooltip="Camera" onPressedChange={vi.fn()} pressed />,
    );

    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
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
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'true');
    expect(onPressedChange).not.toHaveBeenCalled();
  });

  it('keeps its error when nothing answers a press', async () => {
    render(<AgentIconToggle aria-label="Microphone" onPressedChange={vi.fn()} error={blocked} />);

    fireEvent.click(screen.getByRole('button'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.getByRole('status')).toHaveTextContent('Microphone blocked');
    expect(screen.getByRole('button').querySelector('.lucide-circle-alert')).toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('ignores presses but keeps focus and its error when aria-disabled', async () => {
    const user = userEvent.setup();
    const onPressedChange = vi.fn();
    render(
      <AgentIconToggle
        aria-label="Microphone"
        aria-disabled
        error={blocked}
        onPressedChange={onPressedChange}
      />,
    );

    await user.click(screen.getByRole('button'));

    expect(onPressedChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Microphone blocked');
    // A press closes a tooltip that's already open, so hover again to see it
    await user.unhover(screen.getByRole('button'));
    await user.hover(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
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
    expect(describeMediaError('Microphone', null)).toBeUndefined();
  });

  it('calls a NotAllowedError blocked', () => {
    expect(
      describeMediaError('Microphone', new DOMException('Permission denied', 'NotAllowedError')),
    ).toEqual(blocked);
  });

  it('says a NotFoundError found no device', () => {
    expect(describeMediaError('Camera', new DOMException('Not found', 'NotFoundError'))).toEqual({
      label: 'No camera found',
      hint: 'Connect one, then try again.',
    });
  });

  it('calls other errors unavailable', () => {
    expect(describeMediaError('Camera', new Error('NotReadableError'))).toEqual({
      label: 'Camera unavailable',
      hint: 'Press to try again.',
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
