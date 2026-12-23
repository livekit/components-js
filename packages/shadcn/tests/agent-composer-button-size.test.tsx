import { type ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { cva } from 'class-variance-authority';
import { AgentComposer } from '@/components/agents-ui/agent-composer';

// Stands in for a project whose shadcn style has smaller buttons than this repo's 36px. The odd
// size is one that nothing else sets.
vi.mock('@/components/ui/button', () => {
  const buttonVariants = cva('', {
    variants: { variant: { default: '', secondary: '' }, size: { default: 'h-7', icon: 'size-7' } },
    defaultVariants: { variant: 'default', size: 'default' },
  });
  type ButtonProps = ComponentProps<'button'> & {
    variant?: 'default' | 'secondary';
    size?: 'default' | 'icon';
  };
  return {
    buttonVariants,
    Button: ({ variant, size, className, ...props }: ButtonProps) => (
      <button className={buttonVariants({ variant, size, className })} {...props} />
    ),
  };
});

/** Classes that set a size, without variants such as `after:` or `[&_svg]:`. */
const sizeClasses = (element: HTMLElement) =>
  [...element.classList].filter((name) => /^(size|h|w|min-h|min-w|p|px)-/.test(name));

describe('AgentComposer button sizes', () => {
  it.each([false, true])(
    "sizes the microphone like the project's icon button (listening: %s)",
    (isListening) => {
      render(
        <AgentComposer onSend={vi.fn()} isListening={isListening} onListeningChange={vi.fn()} />,
      );

      expect(sizeClasses(screen.getByRole('button', { name: 'Send message' }))).toEqual(['size-7']);
      // `min-w-fit` and `px-0` undo the toggle's own minimum width and padding
      expect(sizeClasses(screen.getByRole('button', { name: 'Microphone' })).sort()).toEqual([
        'min-w-fit',
        'px-0',
        'size-7',
      ]);
    },
  );
});
