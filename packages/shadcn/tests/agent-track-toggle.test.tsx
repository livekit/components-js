import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentTrackToggle } from '@/components/agents-ui/agent-track-toggle';

describe('AgentTrackToggle', () => {
  describe('Rendering', () => {
    it('renders with required source prop', () => {
      render(<AgentTrackToggle source="microphone" />);
      const toggle = screen.getByRole('button');
      expect(toggle).toBeInTheDocument();
    });

    it('has aria-label with source name', () => {
      render(<AgentTrackToggle source="microphone" />);
      const toggle = screen.getByRole('button', { name: /toggle microphone/i });
      expect(toggle).toBeInTheDocument();
    });

    it('renders children content', () => {
      render(<AgentTrackToggle source="camera">Test</AgentTrackToggle>);
      expect(screen.getByText('Test')).toBeInTheDocument();
    });
  });

  describe('Source Icons', () => {
    it('shows microphone icon when source is microphone and pressed', () => {
      render(<AgentTrackToggle source="microphone" pressed={true} />);
      const button = screen.getByRole('button');
      expect(button.querySelector('svg')).toBeInTheDocument();
    });

    it('shows microphone-off icon when source is microphone and not pressed', () => {
      render(<AgentTrackToggle source="microphone" pressed={false} />);
      const button = screen.getByRole('button');
      expect(button.querySelector('svg')).toBeInTheDocument();
    });

    it('shows camera icon when source is camera and pressed', () => {
      render(<AgentTrackToggle source="camera" pressed={true} />);
      const button = screen.getByRole('button');
      expect(button.querySelector('svg')).toBeInTheDocument();
    });

    it('shows monitor icon when source is screen_share', () => {
      render(<AgentTrackToggle source="screen_share" pressed={true} />);
      const button = screen.getByRole('button');
      expect(button.querySelector('svg')).toBeInTheDocument();
    });
  });

  describe('Colors', () => {
    it.each(['microphone', 'camera'] as const)('makes the %s red while off', (source) => {
      render(<AgentTrackToggle source={source} />);
      const button = screen.getByRole('button');
      expect(button).toHaveClass('data-[state=off]:text-destructive');
      expect(button.className).not.toContain('blue');
    });

    it('makes screen share blue while on, and never red', () => {
      render(<AgentTrackToggle source="screen_share" />);
      const button = screen.getByRole('button');
      expect(button).toHaveClass('data-[state=on]:text-blue-700');
      expect(button.className).not.toContain('data-[state=off]:text-destructive');
    });

    it('keeps the same screen share icon on and off', () => {
      const { container, rerender } = render(
        <AgentTrackToggle source="screen_share" pressed={false} />,
      );
      const off = container.querySelector('svg')!.outerHTML;
      rerender(<AgentTrackToggle source="screen_share" pressed />);
      expect(container.querySelector('svg')!.outerHTML).toBe(off);
    });
  });

  describe('Pending State', () => {
    it('shows loading icon when pending is true', () => {
      render(<AgentTrackToggle source="microphone" pending={true} />);
      const button = screen.getByRole('button');
      const icon = button.querySelector('svg');
      expect(icon).toBeInTheDocument();
    });

    it('does not show loading animation when pending is false', () => {
      render(<AgentTrackToggle source="microphone" pending={false} />);
      const button = screen.getByRole('button');
      const icon = button.querySelector('svg');
      expect(icon).toBeInTheDocument();
    });
  });

  describe('Pressed State', () => {
    it('is not pressed by default', () => {
      render(<AgentTrackToggle source="microphone" />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });

    it('is pressed when pressed prop is true', () => {
      render(<AgentTrackToggle source="microphone" pressed={true} />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });

    it('respects defaultPressed prop', () => {
      render(<AgentTrackToggle source="microphone" defaultPressed={true} />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('HTML Attributes', () => {
    it('accepts and applies id prop', () => {
      render(<AgentTrackToggle source="microphone" id="toggle-id" />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('id', 'toggle-id');
    });

    it('accepts and applies className prop', () => {
      render(<AgentTrackToggle source="microphone" className="custom-class" />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveClass('custom-class');
    });

    it('accepts and applies style prop', () => {
      render(<AgentTrackToggle source="microphone" style={{ backgroundColor: 'red' }} />);
      const toggle = screen.getByRole('button');
      expect(toggle).toBeInTheDocument();
    });

    it('accepts and applies data attributes', () => {
      render(<AgentTrackToggle source="microphone" data-testid="custom-toggle" />);
      expect(screen.getByTestId('custom-toggle')).toBeInTheDocument();
    });

    it('accepts and applies aria attributes', () => {
      render(<AgentTrackToggle source="microphone" aria-describedby="toggle-help" />);
      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-describedby', 'toggle-help');
    });

    it('accepts and applies disabled attribute', () => {
      render(<AgentTrackToggle source="microphone" disabled />);
      const toggle = screen.getByRole('button');
      expect(toggle).toBeDisabled();
    });
  });

  describe('Event Handlers', () => {
    it('calls onPressedChange when toggled', async () => {
      const handlePressedChange = vi.fn();
      const user = userEvent.setup();

      render(<AgentTrackToggle source="microphone" onPressedChange={handlePressedChange} />);

      const toggle = screen.getByRole('button');
      await user.click(toggle);

      expect(handlePressedChange).toHaveBeenCalledWith(true);
    });

    it('calls onClick handler when clicked', async () => {
      const handleClick = vi.fn();
      const user = userEvent.setup();

      render(<AgentTrackToggle source="microphone" onClick={handleClick} />);

      const toggle = screen.getByRole('button');
      await user.click(toggle);

      expect(handleClick).toHaveBeenCalled();
    });

    it('does not call handlers when disabled', async () => {
      const handlePressedChange = vi.fn();
      const handleClick = vi.fn();
      const user = userEvent.setup();

      render(
        <AgentTrackToggle
          source="microphone"
          disabled
          onClick={handleClick}
          onPressedChange={handlePressedChange}
        />,
      );

      const toggle = screen.getByRole('button');
      await user.click(toggle);

      expect(handleClick).not.toHaveBeenCalled();
      expect(handlePressedChange).not.toHaveBeenCalled();
    });

    it('calls onFocus and onBlur handlers', async () => {
      const handleFocus = vi.fn();
      const handleBlur = vi.fn();
      const user = userEvent.setup();
      render(<AgentTrackToggle source="microphone" onFocus={handleFocus} onBlur={handleBlur} />);
      await user.tab();
      expect(handleFocus).toHaveBeenCalledTimes(1);
      await user.tab();
      expect(handleBlur).toHaveBeenCalledTimes(1);
    });
  });

  describe('Combined Props', () => {
    it('applies multiple props together', () => {
      render(
        <AgentTrackToggle
          size="lg"
          source="camera"
          variant="outline"
          pressed={true}
          className="custom-class"
        />,
      );

      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });

    it('works with pending and pressed states together', () => {
      const { container } = render(
        <AgentTrackToggle source="microphone" pressed={true} pending={true} />,
      );

      const toggle = screen.getByRole('button');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('Errors', () => {
    it('announces an error and shows its tooltip when a press fails', async () => {
      const { rerender } = render(
        <AgentTrackToggle source="microphone" pressed={false} onPressedChange={vi.fn()} />,
      );
      expect(screen.getByRole('status')).toHaveTextContent('');

      // A tap, with no hover or focus to open the tooltip
      fireEvent.click(screen.getByRole('button'));
      rerender(
        <AgentTrackToggle
          source="microphone"
          pressed={false}
          onPressedChange={vi.fn()}
          error={new DOMException('Permission denied', 'NotAllowedError')}
        />,
      );

      expect(screen.getByRole('status')).toHaveTextContent(
        "Microphone blocked. Allow it in your browser's site settings.",
      );
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Microphone blocked');
      expect(screen.getByRole('button')).toHaveAttribute('data-error');
    });

    it('says the camera is unavailable for other errors', () => {
      render(<AgentTrackToggle source="camera" error={new Error('NotReadableError')} />);

      expect(screen.getByRole('status')).toHaveTextContent(
        'Camera unavailable. Press to try again.',
      );
    });
  });
});
