'use client';

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useChat, useSessionContext } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { MessageSquareTextIcon } from 'lucide-react';
import { motion, type MotionProps } from 'motion/react';

import { cn } from '@/lib/utils';
import {
  AgentCallButton,
  type AgentCallButtonProps,
} from '@/components/agents-ui/agent-call-button';
import {
  AgentComposer,
  AgentComposerField,
  AgentComposerInput,
  AgentComposerSubmit,
} from '@/components/agents-ui/agent-composer';
import { AgentDisconnectButton } from '@/components/agents-ui/agent-disconnect-button';
import { AgentTrackControl } from '@/components/agents-ui/agent-track-control';
import {
  AgentTrackToggle,
  activeToggleStyles,
  agentTrackToggleVariants,
} from '@/components/agents-ui/agent-track-toggle';
import { AgentIconToggle } from '@/components/agents-ui/agent-icon-toggle';
import {
  useInputControls,
  usePublishPermissions,
  type UseInputControlsProps,
  type UseInputControlsReturn,
} from '@/hooks/agents-ui/use-agent-control-bar';
import { type StartCallOptions } from '@/hooks/agents-ui/use-agent-call-button';

type Variant = 'default' | 'outline' | 'livekit';

// The same border as the `outline` device buttons
const OUTLINE_BUTTON =
  'border-input border border-solid shadow-xs hover:bg-foreground/10 dark:hover:bg-foreground/10';

/** The start and send buttons' styles with `chatMode="always"`, which match the device buttons. */
const ALWAYS_CHAT_STYLES: Record<Variant, { start?: string; send: string }> = {
  default: {
    send: 'disabled:bg-transparent',
  },
  outline: {
    start: OUTLINE_BUTTON,
    send: cn('disabled:bg-transparent', OUTLINE_BUTTON),
  },
  livekit: {
    start: 'bg-accent hover:bg-foreground/10 dark:hover:bg-foreground/10 rounded-full',
    send: 'rounded-full',
  },
};

const MOTION_PROPS: MotionProps = {
  variants: {
    hidden: {
      height: 0,
      opacity: 0,
      marginBottom: 0,
    },
    visible: {
      height: 'auto',
      opacity: 1,
      marginBottom: 12,
    },
  },
  initial: 'hidden',
  transition: {
    duration: 0.3,
    ease: 'easeOut',
  },
};

const CONTROLS_MOTION_PROPS: MotionProps = {
  variants: {
    hidden: { height: 0, opacity: 0 },
    visible: { height: 'auto', opacity: 1 },
  },
  transition: { duration: 0.25, ease: [0.23, 1, 0.32, 1] },
};

interface AgentChatInputProps {
  chatOpen: boolean;
  onSend?: (message: string) => void | Promise<void>;
  className?: string;
}

function AgentChatInput({ chatOpen, onSend, className }: AgentChatInputProps) {
  // Here rather than in the control bar, which would render again for every message
  const { send } = useChat();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!chatOpen) return;
    // the input is only enabled while chat is open, so focus it once it opens
    inputRef.current?.focus();
  }, [chatOpen]);

  return (
    <AgentComposer
      onSend={async (message) => {
        await (onSend ?? send)(message);
      }}
      disabled={!chatOpen}
      onError={console.error}
      className={cn('mb-3 grow rounded-md pl-1', className)}
    >
      <AgentComposerField>
        <AgentComposerInput ref={inputRef} placeholder="Type something..." />
        <AgentComposerSubmit />
      </AgentComposerField>
    </AgentComposer>
  );
}

interface DeviceControlsProps {
  variant: Variant;
  inputControls: UseInputControlsReturn;
  visible: Pick<AgentControlBarControls, 'microphone' | 'camera' | 'screenShare'>;
}

/** The microphone, camera, and screen share buttons. */
function DeviceControls({ variant, inputControls, visible }: DeviceControlsProps) {
  const {
    microphoneTrack,
    cameraToggle,
    microphoneToggle,
    screenShareToggle,
    handleAudioDeviceChange,
    handleVideoDeviceChange,
    handleMicrophoneDeviceSelectError,
    handleCameraDeviceSelectError,
    microphoneError,
    cameraError,
  } = inputControls;
  const toggleVariant = variant === 'outline' ? 'outline' : 'default';

  return (
    <>
      {/* Toggle Microphone */}
      {visible.microphone && (
        <AgentTrackControl
          variant={toggleVariant}
          kind="audioinput"
          aria-label="Toggle microphone"
          source={Track.Source.Microphone}
          pressed={microphoneToggle.enabled}
          pending={microphoneToggle.pending}
          audioTrack={microphoneTrack}
          onPressedChange={microphoneToggle.toggle}
          onActiveDeviceChange={handleAudioDeviceChange}
          onMediaDeviceError={handleMicrophoneDeviceSelectError}
          error={microphoneError}
          className={cn(
            variant === 'livekit' &&
              'rounded-full [&_button:first-of-type]:rounded-l-full [&_button:last-of-type]:rounded-r-full',
          )}
        />
      )}

      {/* Toggle Camera */}
      {visible.camera && (
        <AgentTrackControl
          variant={toggleVariant}
          kind="videoinput"
          aria-label="Toggle camera"
          source={Track.Source.Camera}
          pressed={cameraToggle.enabled}
          pending={cameraToggle.pending}
          onPressedChange={cameraToggle.toggle}
          onMediaDeviceError={handleCameraDeviceSelectError}
          error={cameraError}
          onActiveDeviceChange={handleVideoDeviceChange}
          className={cn(
            variant === 'livekit' &&
              'rounded-full [&_button:first-of-type]:rounded-l-full [&_button:last-of-type]:rounded-r-full',
          )}
        />
      )}

      {/* Toggle Screen Share */}
      {visible.screenShare && (
        <AgentTrackToggle
          variant={toggleVariant}
          aria-label="Toggle screen share"
          source={Track.Source.ScreenShare}
          pressed={screenShareToggle.enabled}
          pending={screenShareToggle.pending}
          onPressedChange={screenShareToggle.toggle}
          className={cn(variant === 'livekit' && 'rounded-full')}
        />
      )}
    </>
  );
}

/**
 * Keeps keyboard focus in the bar when a call starts or ends. The start and end buttons replace each
 * other, so a press would drop it.
 */
function useCallFocus(isConnected: boolean) {
  const startRef = useRef<HTMLButtonElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const wasConnected = useRef(isConnected);

  useEffect(() => {
    if (wasConnected.current === isConnected) return;
    wasConnected.current = isConnected;
    if (document.activeElement !== document.body) return;
    // The row rather than End call, so pressing Enter twice doesn't end the call
    (isConnected ? controlsRef : startRef).current?.focus({ preventScroll: true });
  }, [isConnected]);

  return { startRef, controlsRef };
}

interface AlwaysChatProps extends Pick<
  AgentCallButtonProps,
  'onStartCall' | 'onCallError' | 'onDeviceError'
> {
  variant: Variant;
  isConnected: boolean;
  canSend: boolean;
  canStart: boolean;
  onSend?: (message: string) => void | Promise<void>;
  showControls: boolean;
  /** The controls row. */
  children: ReactNode;
}

/** A text box that stays open, and a controls row under it that opens with `showControls`. */
function AlwaysChat({
  variant,
  isConnected,
  canSend,
  canStart,
  onSend,
  onStartCall,
  onCallError,
  onDeviceError,
  showControls,
  children,
}: AlwaysChatProps) {
  const styles = ALWAYS_CHAT_STYLES[variant];
  const { startRef, controlsRef } = useCallFocus(isConnected);

  return (
    <>
      <AgentComposer onSend={onSend} disabled={!canSend} onError={console.error}>
        <AgentComposerField className="gap-1">
          <AgentComposerInput placeholder="Type something..." className="min-w-0 pl-1" />
          {canStart && (
            <AgentCallButton
              ref={startRef}
              variant="ghost"
              size="icon"
              connectingLabel="Start call"
              isConnected={isConnected}
              onStartCall={onStartCall}
              onCallError={onCallError}
              onDeviceError={onDeviceError}
              className={cn(
                'text-foreground hover:text-foreground dark:hover:bg-accent',
                styles.start,
              )}
            />
          )}
          <AgentComposerSubmit
            className={cn('disabled:text-muted-foreground disabled:opacity-100', styles.send)}
          />
        </AgentComposerField>
      </AgentComposer>

      <motion.div
        {...CONTROLS_MOTION_PROPS}
        initial={false}
        animate={showControls ? 'visible' : 'hidden'}
        inert={!showControls}
        // Room for focus rings, which the closed row's `overflow-hidden` would clip
        className="-mx-1 -mb-1 overflow-hidden px-1 pb-1"
      >
        <div
          ref={controlsRef}
          role="group"
          aria-label="Call controls"
          tabIndex={-1}
          // Padding instead of a margin, so the closed row takes no space
          className="flex flex-wrap items-center gap-1 pt-2 outline-none"
        >
          {children}
        </div>
      </motion.div>
    </>
  );
}

/** Configuration for which controls to display in the AgentControlBar. */
export interface AgentControlBarControls {
  /**
   * Whether to show the leave/disconnect button.
   *
   * @defaultValue true
   */
  leave?: boolean;
  /**
   * Whether to show the camera toggle control.
   *
   * @defaultValue true (if camera publish permission is granted)
   */
  camera?: boolean;
  /**
   * Whether to show the microphone toggle control.
   *
   * @defaultValue true (if microphone publish permission is granted)
   */
  microphone?: boolean;
  /**
   * Whether to show the screen share toggle control.
   *
   * @defaultValue true (if screen share publish permission is granted)
   */
  screenShare?: boolean;
  /**
   * Whether to show the chat toggle control. `chatMode="always"` has no toggle, and always shows
   * its text box.
   *
   * @defaultValue true (if data publish permission is granted)
   */
  chat?: boolean;
}

/** The controls to display with `chatMode="always"`. */
export interface AgentControlBarAlwaysControls extends AgentControlBarControls {
  /**
   * Whether to show the start call button. Only used with `chatMode="always"`.
   *
   * @defaultValue true
   */
  start?: boolean;
}

interface AgentControlBarSharedProps extends UseInputControlsProps {
  /**
   * The visual style of the control bar.
   *
   * @default 'default'
   */
  variant?: Variant;
  /**
   * Sends a typed message, instead of the session's chat. Without it, the text box in
   * `chatMode="always"` is disabled until the session connects. Pass it or leave it out for the
   * control bar's lifetime.
   * With it, people can type even when the session's token can't send data.
   */
  onSend?: (message: string) => void | Promise<void>;
  /**
   * Your own controls, such as a model selector, shown in the controls row before End call. With
   * `chatMode="always"`, the row is there before a call too.
   */
  actions?: ReactNode;
  /**
   * Whether to save user choices.
   *
   * @default true
   */
  saveUserChoices?: boolean;
  /**
   * Whether the session is connected. End call is disabled while it isn't.
   * Defaults to the connection state of the session from `SessionProvider`.
   */
  isConnected?: boolean;
  /** The callback for when the user presses End call. */
  onDisconnect?: () => void;
  /** The callback for when a device error occurs. */
  onDeviceError?: (error: { source: Track.Source; error: Error }) => void;
}

/** The props for the default `chatMode="toggle"`. */
export interface AgentControlBarToggleProps extends AgentControlBarSharedProps {
  /**
   * `toggle` has a button that opens and closes the text box, and expects a session that's already
   * connected. `always` keeps the text box open, before, during, and after a call, and adds a
   * button that starts the call. It takes `AgentControlBarAlwaysProps`.
   *
   * @default 'toggle'
   */
  chatMode?: 'toggle';
  /**
   * This takes an object with the following keys: `leave`, `microphone`, `screenShare`, `camera`,
   * `chat`. Each key maps to a boolean value that determines whether the control is displayed.
   *
   * @default
   * {
   *   leave: true,
   *   microphone: true,
   *   screenShare: true,
   *   camera: true,
   *   chat: true,
   * }
   */
  controls?: AgentControlBarControls;
  /**
   * Whether the chat input interface is open. Only used with `chatMode="toggle"`.
   *
   * @default false
   */
  isChatOpen?: boolean;
  /** The callback for when the chat is opened or closed. Only used with `chatMode="toggle"`. */
  onIsChatOpenChange?: (open: boolean) => void;
}

/** The props for `chatMode="always"`. */
export interface AgentControlBarAlwaysProps extends AgentControlBarSharedProps {
  /** Keeps the text box open, before, during, and after a call. */
  chatMode: 'always';
  /**
   * Starts the call, instead of the session's `start`, such as to create a conversation first. Pass
   * `options` on to the session's `start`.
   * Return a promise to show the button as busy until it settles, and reject to show an error.
   * Only used with `chatMode="always"`.
   */
  onStartCall?: (options: StartCallOptions) => void | Promise<void>;
  /**
   * The callback for when a call can't start. A blocked or missing microphone goes to
   * `onDeviceError` instead. Only used with `chatMode="always"`.
   */
  onCallError?: (error: unknown) => void;
  /** Which controls to display, including the start call button. */
  controls?: AgentControlBarAlwaysControls;
}

/** The props for either `chatMode`. Passing one that only works in the other mode is a type error. */
export type AgentControlBarProps =
  | (AgentControlBarToggleProps & {
      onStartCall?: never;
      onCallError?: never;
      controls?: { start?: never };
    })
  | (AgentControlBarAlwaysProps & { isChatOpen?: never; onIsChatOpenChange?: never });

/**
 * A control bar specifically designed for voice assistant interfaces. Provides controls for
 * microphone, camera, screen share, chat, and disconnect. Includes an expandable chat input for
 * text-based interaction with the agent, or with `chatMode="always"`, one that stays open and has a
 * button to start the call.
 *
 * @example
 *
 * ```tsx
 * <AgentControlBar
 *   variant="livekit"
 *   onDisconnect={() => handleDisconnect()}
 *   controls={{
 *     microphone: true,
 *     camera: true,
 *     screenShare: false,
 *     chat: true,
 *     leave: true,
 *   }}
 * />;
 * ```
 *
 * @extends ComponentProps<'div'>
 */
export function AgentControlBar({
  variant = 'default',
  chatMode = 'toggle',
  onSend,
  actions,
  onStartCall,
  onCallError,
  controls,
  isChatOpen = false,
  isConnected: isConnectedProp,
  saveUserChoices = true,
  onDisconnect,
  onDeviceError,
  onIsChatOpenChange,
  className,
  ...props
}: AgentControlBarProps & ComponentProps<'div'>) {
  const session = useSessionContext();
  const isConnected = isConnectedProp ?? session.isConnected;
  const publishPermissions = usePublishPermissions();
  const [isChatOpenUncontrolled, setIsChatOpenUncontrolled] = useState(isChatOpen);
  const inputControls = useInputControls({ onDeviceError, saveUserChoices });

  const visibleControls = {
    leave: controls?.leave ?? true,
    microphone: controls?.microphone ?? publishPermissions.microphone,
    screenShare: controls?.screenShare ?? publishPermissions.screenShare,
    camera: controls?.camera ?? publishPermissions.camera,
    chat: controls?.chat ?? publishPermissions.data,
  };

  const isAlwaysChat = chatMode === 'always';
  const isEmpty = Object.values(visibleControls).every((value) => !value);

  if (isEmpty && !isAlwaysChat && !actions) {
    console.warn('AgentControlBar: `visibleControls` contains only false values.');
    return null;
  }

  const chatOpen = isChatOpen || isChatOpenUncontrolled;

  // With `chatMode="always"`, only `actions` show before a call
  const showCallControls = !isAlwaysChat || isConnected;

  const controlsRow = (
    <>
      {showCallControls && (
        <DeviceControls variant={variant} inputControls={inputControls} visible={visibleControls} />
      )}

      {/* Toggle Transcript */}
      {!isAlwaysChat && visibleControls.chat && (
        <AgentIconToggle
          pressed={chatOpen}
          icon={<MessageSquareTextIcon />}
          aria-label="Toggle transcript"
          onPressedChange={onIsChatOpenChange ?? setIsChatOpenUncontrolled}
          className={agentTrackToggleVariants({
            variant: variant === 'outline' ? 'outline' : 'default',
            className: cn(activeToggleStyles, variant === 'livekit' && 'rounded-full'),
          })}
        />
      )}

      {/* Moves to a new line as one on a narrow bar */}
      <div className="ml-auto flex min-w-0 items-center gap-1">
        {actions}
        {showCallControls && visibleControls.leave && (
          <AgentDisconnectButton
            onClick={onDisconnect}
            disabled={!isConnected}
            className={cn(
              // A square icon button until the bar has room for the label
              '@max-sm/agent-control-bar:has-[>svg]:px-2.5',
              variant === 'livekit' &&
                'rounded-full font-mono text-xs font-bold tracking-wider uppercase',
            )}
          >
            <span className="sr-only @sm/agent-control-bar:not-sr-only">End call</span>
          </AgentDisconnectButton>
        )}
      </div>
    </>
  );

  return (
    <div
      aria-label="Voice assistant controls"
      className={cn(
        '@container/agent-control-bar bg-background border-input/50 dark:border-muted flex flex-col border p-3 drop-shadow-md/3',
        variant === 'livekit' ? 'rounded-[31px]' : 'rounded-lg',
        isAlwaysChat && [
          'transition-[color,box-shadow]',
          'has-[[data-slot=agent-composer-input]:focus-visible]:border-ring',
          'has-[[data-slot=agent-composer-input]:focus-visible]:ring-ring/50',
          'has-[[data-slot=agent-composer-input]:focus-visible]:ring-[3px]',
        ],
        className,
      )}
      {...props}
    >
      {isAlwaysChat ? (
        <AlwaysChat
          variant={variant}
          isConnected={isConnected}
          canSend={!!onSend || publishPermissions.data}
          canStart={controls?.start ?? true}
          onSend={onSend}
          onStartCall={onStartCall}
          onCallError={onCallError}
          // A call can go on without the microphone, whose button then says why it didn't start
          onDeviceError={({ error }) => inputControls.handleMicrophoneDeviceSelectError(error)}
          showControls={isConnected || !!actions}
        >
          {controlsRow}
        </AlwaysChat>
      ) : (
        <>
          <motion.div
            {...MOTION_PROPS}
            inert={!chatOpen}
            animate={chatOpen ? 'visible' : 'hidden'}
            className="border-input/50 flex w-full items-start overflow-hidden border-b"
          >
            <AgentChatInput
              chatOpen={chatOpen}
              onSend={onSend}
              className={cn(variant === 'livekit' && '[&_button]:rounded-full')}
            />
          </motion.div>

          <div className="flex flex-wrap gap-1">{controlsRow}</div>
        </>
      )}
    </div>
  );
}
