import { type Ref, type ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { motion, type MotionProps } from 'motion/react';

import { cn } from '@/lib/utils';
import {
  type AgentMotion,
  type AgentMotionPreference,
  pulseForMotion,
  useAgentMotion,
} from '@/hooks/agents-ui/use-agent-motion';

const pulseTransition = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.5,
  repeat: Infinity,
  repeatType: 'mirror' as const,
};

const motionAnimationProps = {
  variants: {
    hidden: {
      opacity: 0,
      scale: 0.1,
      transition: {
        duration: 0.1,
        ease: 'linear' as const,
      },
    },
    visible: {
      opacity: [0.5, 1],
      scale: [0.9, 1],
      transition: pulseTransition,
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
};

function animationPropsForMotion(motion: AgentMotion) {
  if (motion === 'full') return motionAnimationProps;
  const pulse = pulseForMotion(0.5, 1, pulseTransition, motion);
  return {
    ...motionAnimationProps,
    variants: {
      hidden: {
        opacity: 0,
        transition: {
          duration: 0.1,
          ease: 'linear' as const,
        },
      },
      visible: {
        opacity: pulse.target,
        transition: pulse.transition,
      },
    },
  };
}

const agentChatIndicatorVariants = cva('bg-muted-foreground inline-block size-2.5 rounded-full', {
  variants: {
    size: {
      sm: 'size-3',
      md: 'size-4',
      lg: 'size-6',
    },
  },
  defaultVariants: {
    size: 'md',
  },
});

/**
 * Props for the AgentChatIndicator component.
 */
export interface AgentChatIndicatorProps extends MotionProps {
  /**
   * The size of the indicator dot.
   * @defaultValue 'md'
   */
  size?: 'sm' | 'md' | 'lg';
  /**
   * How much the indicator may move. `auto` (the default) follows the user's
   * `prefers-reduced-motion` setting and uses `calm` when it is set. `calm` drops the scale
   * pulse and keeps a slow, shallow fade; `still` holds a steady dot.
   */
  motion?: AgentMotionPreference;
  /**
   * Additional CSS class names to apply to the indicator.
   */
  className?: string;
  /**
   * Allows getting a ref to the component instance.\nOnce the component unmounts, React will set `ref.current` to `null`\n(or call the ref with `null` if you passed a callback ref).\n@see {@link https://react.dev/learn/referencing-values-with-refs#refs-and-the-dom React Docs}
   */
  ref?: Ref<HTMLSpanElement>;
}

/**
 * An animated indicator that shows the agent is processing or thinking.
 * Displays as a pulsing dot, typically used in chat interfaces.
 *
 * @extends ComponentProps<'span'>
 *
 * @example
 * ```tsx
 * {agentState === 'thinking' && <AgentChatIndicator size="md" />}
 * ```
 */
export function AgentChatIndicator({
  size = 'md',
  motion: motionPreference = 'auto',
  className,
  ...props
}: AgentChatIndicatorProps &
  ComponentProps<'span'> &
  VariantProps<typeof agentChatIndicatorVariants>) {
  const agentMotion = useAgentMotion(motionPreference);

  return (
    <motion.span
      {...animationPropsForMotion(agentMotion)}
      transition={{ duration: 0.1, ease: 'linear' as const }}
      className={cn(agentChatIndicatorVariants({ size }), className)}
      {...props}
    />
  );
}
