'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, type MotionProps, motion } from 'motion/react';
import {
  type AgentState,
  useAgent,
  useSessionContext,
  useSessionMessages,
} from '@livekit/components-react';
import { AgentChatTranscript } from '@/components/agents-ui/agent-chat-transcript';
import {
  AgentControlBar,
  type AgentControlBarControls,
} from '@/components/agents-ui/agent-control-bar';
import { cn } from '@/lib/utils';
import { TileLayout } from './tile-view';

import { type AgentAudioVisualizerAuraProps } from '@/components/agents-ui/agent-audio-visualizer-aura';
import { type AgentAudioVisualizerBarProps } from '@/components/agents-ui/agent-audio-visualizer-bar';
import { type AgentAudioVisualizerGridProps } from '@/components/agents-ui/agent-audio-visualizer-grid';
import { type AgentAudioVisualizerRadialProps } from '@/components/agents-ui/agent-audio-visualizer-radial';
import { type AgentAudioVisualizerWaveProps } from '@/components/agents-ui/agent-audio-visualizer-wave';

/**
 * Configures the visualizer style rendered in the main tile area. `type` selects the
 * visualizer, and the remaining fields are exactly the props of the matching
 * `AgentAudioVisualizer*` component (e.g. `type: 'grid'` accepts `rowCount`/`columnCount`,
 * `type: 'wave'` accepts `lineWidth`, etc).
 */
export type AudioVisualizerConfig =
  | ({ type?: 'bar' } & AgentAudioVisualizerBarProps)
  | ({ type: 'wave' } & AgentAudioVisualizerWaveProps)
  | ({ type: 'grid' } & AgentAudioVisualizerGridProps)
  | ({ type: 'radial' } & AgentAudioVisualizerRadialProps)
  | ({ type: 'aura' } & AgentAudioVisualizerAuraProps);

const DEFAULT_CONTROLS: AgentControlBarControls = {
  leave: true,
  microphone: true,
  chat: false,
  camera: false,
  screenShare: false,
};

const BOTTOM_VIEW_MOTION_PROPS: MotionProps = {
  variants: {
    visible: {
      opacity: 1,
      translateY: '0%',
    },
    hidden: {
      opacity: 0,
      translateY: '100%',
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
  transition: {
    duration: 0.3,
    delay: 0.5,
    ease: 'easeOut',
  },
};

const CHAT_MOTION_PROPS: MotionProps = {
  variants: {
    hidden: {
      opacity: 0,
      transition: {
        ease: 'easeOut',
        duration: 0.3,
      },
    },
    visible: {
      opacity: 1,
      transition: {
        delay: 0.2,
        ease: 'easeOut',
        duration: 0.3,
      },
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
};

const SHIMMER_MOTION_PROPS: MotionProps = {
  variants: {
    visible: {
      opacity: 1,
      transition: {
        ease: 'easeIn',
        duration: 0.5,
        delay: 0.8,
      },
    },
    hidden: {
      opacity: 0,
      transition: {
        ease: 'easeIn',
        duration: 0.5,
        delay: 0,
      },
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
};

interface FadeProps {
  top?: boolean;
  bottom?: boolean;
  className?: string;
}

export function Fade({ top = false, bottom = false, className }: FadeProps) {
  return (
    <div
      className={cn(
        'from-background pointer-events-none h-4 bg-linear-to-b to-transparent',
        top && 'bg-linear-to-b',
        bottom && 'bg-linear-to-t',
        className,
      )}
    />
  );
}

/**
 * What screen readers hear when the agent's state changes. Pass any of these to
 * `AgentSessionView_01`'s `labels` to translate or reword them.
 */
export interface AgentSessionViewLabels {
  /** When the agent starts listening. */
  listening: string;
  /**
   * When the agent has been thinking for a second. The open transcript shows it at once instead,
   * and has its own default, "Thinking...".
   */
  thinking: string;
}

export const defaultAgentSessionViewLabels: AgentSessionViewLabels = {
  listening: 'Agent is listening',
  thinking: 'Agent is thinking',
};

/** How long the agent must think before it's announced, so a short pause before a reply isn't. */
const ANNOUNCE_THINKING_MS = 1000;

interface AgentStateStatusProps {
  state: AgentState;
  /** Whether the transcript is open, which announces "thinking" itself. */
  isChatOpen: boolean;
  labels?: Partial<AgentSessionViewLabels>;
}

/**
 * Tells screen readers what the visualizer shows. It's empty while the agent speaks: the voice says
 * that already, and emptying it lets the next "listening" be announced again.
 */
function AgentStateStatus({ state, isChatOpen, labels }: AgentStateStatusProps) {
  // Set after mount, so the empty region exists before its first text
  const [announcedState, setAnnouncedState] = useState<AgentState>();

  useEffect(() => {
    if (state !== 'thinking') {
      setAnnouncedState(state);
      return;
    }
    const timer = setTimeout(() => setAnnouncedState(state), ANNOUNCE_THINKING_MS);
    return () => clearTimeout(timer);
  }, [state]);

  let text = '';
  if (announcedState === 'listening') {
    text = labels?.listening ?? defaultAgentSessionViewLabels.listening;
  } else if (announcedState === 'thinking' && !isChatOpen) {
    text = labels?.thinking ?? defaultAgentSessionViewLabels.thinking;
  }

  return (
    <span role="status" className="sr-only">
      {text}
    </span>
  );
}

export interface AgentSessionView_01Props {
  /**
   * Theme mode forwarded to the aura visualizer (`audioVisualizer.type === 'aura'`) so
   * the shader's blend mode adapts to the theme mode.
   * Ignored by other visualizer types.
   */
  themeMode?: 'dark' | 'light';
  /**
   * Message shown above the controls before the first chat message is sent.
   *
   * @default 'Agent is listening, ask it a question'
   */
  preConnectMessage?: string;
  /**
   * An object with the following keys: leave, microphone, screenShare, camera, chat.
   * Each key maps to a boolean value that determines whether the control is displayed.
   *
   * @default {
   *   leave: true,
   *   microphone: true,
   *   chat: false,
   *   camera: false,
   *   screenShare: false,
   * }
   */
  controls?: AgentControlBarControls;
  /**
   * Shows a pre-connect buffer state with a shimmer message before messages appear.
   *
   * @default true
   */
  isPreConnectBufferEnabled?: boolean;
  /**
   * Configures the visualizer style rendered in the main tile area.
   *
   * @default { type: 'bar' }
   */
  audioVisualizer?: AudioVisualizerConfig;
  /** Text for when the agent listens or thinks, for screen readers and the open transcript. */
  labels?: Partial<AgentSessionViewLabels>;
  /** Optional class name merged onto the outer `<section>` container. */
  className?: string;
  /** Called when the user clicks the leave control, in addition to ending the session. */
  onDisconnect?: () => void;
}

export function AgentSessionView_01({
  preConnectMessage = 'Agent is listening, ask it a question',
  controls = DEFAULT_CONTROLS,
  isPreConnectBufferEnabled = true,
  audioVisualizer = { type: 'bar' },
  themeMode,
  labels,
  onDisconnect,
  ref,
  className,
  ...props
}: React.ComponentProps<'section'> & AgentSessionView_01Props) {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const { state: agentState } = useAgent();

  const finalControls = {
    ...DEFAULT_CONTROLS,
    ...controls,
  };

  return (
    <section
      ref={ref}
      className={cn(
        '@container/agent-session-block bg-background relative z-10 h-full w-full overflow-hidden',
        className,
      )}
      {...props}
    >
      <AgentStateStatus state={agentState} isChatOpen={isChatOpen} labels={labels} />
      <Fade top className="absolute inset-x-4 top-0 z-10 h-40" />
      {/* transcript */}
      <AnimatePresence>
        {isChatOpen && (
          <motion.div
            {...CHAT_MOTION_PROPS}
            className="absolute inset-x-0 top-0 bottom-[135px] overflow-hidden @md/agent-session-block:bottom-[170px]"
          >
            <AgentChatTranscript
              agentState={agentState}
              messages={messages}
              labels={{ thinking: labels?.thinking }}
              className="mx-auto max-w-2xl **:data-[slot=message-scroller-content]:p-4 **:data-[slot=message-scroller-content]:pt-40! @md/agent-session-block:**:data-[slot=message-scroller-content]:p-6"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tile layout */}
      <TileLayout isChatOpen={isChatOpen} themeMode={themeMode} audioVisualizer={audioVisualizer} />

      {/* Bottom */}
      <motion.div
        {...BOTTOM_VIEW_MOTION_PROPS}
        className="absolute inset-x-3 bottom-0 z-50 @md/agent-session-block:inset-x-12"
      >
        {/* Pre-connect message */}
        {isPreConnectBufferEnabled && (
          <AnimatePresence>
            {messages.length === 0 && (
              <motion.p
                key="pre-connect-message"
                aria-hidden={messages.length > 0}
                {...SHIMMER_MOTION_PROPS}
                className="shimmer shimmer-duration-2000 pointer-events-none mx-auto block w-full max-w-2xl pb-4 text-center text-sm text-muted-foreground"
              >
                {preConnectMessage}
              </motion.p>
            )}
          </AnimatePresence>
        )}
        <div className="bg-background relative mx-auto max-w-2xl pb-3 @md/agent-session-block:pb-12">
          <AgentControlBar
            variant="livekit"
            controls={finalControls}
            isChatOpen={isChatOpen}
            isConnected={session.isConnected}
            onDisconnect={onDisconnect ?? session.end}
            onIsChatOpenChange={setIsChatOpen}
          />
        </div>
      </motion.div>
    </section>
  );
}
