'use client';

import { Children, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useChat, useSessionContext } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { MessageSquareTextIcon } from 'lucide-react';
import { motion, type MotionProps } from 'motion/react';

import { cn } from '@/lib/utils';
import { AgentCallButton } from '@/components/agents-ui/agent-call-button';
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

interface VariantStyles {
  /** The variant that the device and chat buttons use. */
  toggle: 'default' | 'outline';
  bar: string;
  button?: string;
  deviceButton?: string;
  chatInput?: string;
  startCall?: string;
  send: string;
  endCall?: string;
  endCallText?: string;
}

// The same border as the `outline` device buttons
const OUTLINE_BUTTON =
  'border-input border border-solid shadow-xs hover:bg-foreground/10 dark:hover:bg-foreground/10';

const VARIANT_STYLES: Record<Variant, VariantStyles> = {
  default: {
    toggle: 'default',
    bar: 'rounded-lg',
    send: 'disabled:bg-transparent',
  },
  outline: {
    toggle: 'outline',
    bar: 'rounded-lg',
    startCall: OUTLINE_BUTTON,
    send: cn('disabled:bg-transparent', OUTLINE_BUTTON),
  },
  livekit: {
    toggle: 'default',
    bar: 'rounded-[31px]',
    button: 'rounded-full',
    deviceButton:
      'rounded-full [&_button:first-of-type]:rounded-l-full [&_button:last-of-type]:rounded-r-full',
    chatInput: '[&_button]:rounded-full',
    startCall: 'bg-accent hover:bg-foreground/10 dark:hover:bg-foreground/10 rounded-full',
    send: 'rounded-full',
    endCall: 'rounded-full font-mono text-xs font-bold tracking-wider',
    endCallText: 'uppercase',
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
        <AgentComposerSubmit className="disabled:text-secondary-foreground disabled:opacity-50" />
      </AgentComposerField>
    </AgentComposer>
  );
}

interface DeviceControlsProps {
  variant: Variant;
  inputControls: UseInputControlsReturn;
  visible: Pick<AgentControlBarControls, 'microphone' | 'camera' | 'screenShare'>;
}

/** The microphone, camera, and screen share buttons, shared by both layouts. */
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
  const styles = VARIANT_STYLES[variant];

  return (
    <>
      {/* Toggle Microphone */}
      {visible.microphone && (
        <AgentTrackControl
          variant={styles.toggle}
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
          className={styles.deviceButton}
        />
      )}

      {/* Toggle Camera */}
      {visible.camera && (
        <AgentTrackControl
          variant={styles.toggle}
          kind="videoinput"
          aria-label="Toggle camera"
          source={Track.Source.Camera}
          pressed={cameraToggle.enabled}
          pending={cameraToggle.pending}
          onPressedChange={cameraToggle.toggle}
          onMediaDeviceError={handleCameraDeviceSelectError}
          error={cameraError}
          onActiveDeviceChange={handleVideoDeviceChange}
          className={styles.deviceButton}
        />
      )}

      {/* Toggle Screen Share */}
      {visible.screenShare && (
        <AgentTrackToggle
          variant={styles.toggle}
          aria-label="Toggle screen share"
          source={Track.Source.ScreenShare}
          pressed={screenShareToggle.enabled}
          pending={screenShareToggle.pending}
          onPressedChange={screenShareToggle.toggle}
          className={styles.button}
        />
      )}
    </>
  );
}

interface EndCallProps {
  variant: Variant;
  disabled: boolean;
  /** Hides the text on wider bars too, since your own controls need the room for longer. */
  hasActions: boolean;
  onClick?: () => void;
  className?: string;
}

/** End call, with as much of its text as the bar has room for. */
function EndCall({ variant, disabled, hasActions, onClick, className }: EndCallProps) {
  const styles = VARIANT_STYLES[variant];

  return (
    <AgentDisconnectButton
      onClick={onClick}
      disabled={disabled}
      className={cn(className, styles.endCall)}
    >
      <span
        className={cn(
          'sr-only',
          styles.endCallText,
          hasActions ? '@md/agent-control-bar:not-sr-only' : '@sm/agent-control-bar:not-sr-only',
        )}
      >
        End{' '}
        <span
          className={cn(
            'sr-only',
            hasActions ? '@lg/agent-control-bar:not-sr-only' : '@md/agent-control-bar:not-sr-only',
          )}
        >
          call
        </span>
      </span>
    </AgentDisconnectButton>
  );
}

interface LayoutProps extends DeviceControlsProps {
  onSend?: (message: string) => void | Promise<void>;
  actions?: ReactNode;
  endCall: ReactNode;
}

interface ToggleChatLayoutProps extends LayoutProps {
  showChatToggle: boolean;
  chatOpen: boolean;
  onChatOpenChange: (open: boolean) => void;
}

/** The controls row, with a text box above it that a button opens and closes. */
function ToggleChatLayout({
  variant,
  inputControls,
  visible,
  showChatToggle,
  chatOpen,
  onChatOpenChange,
  onSend,
  actions,
  endCall,
}: ToggleChatLayoutProps) {
  const styles = VARIANT_STYLES[variant];

  return (
    <>
      <motion.div
        {...MOTION_PROPS}
        inert={!chatOpen}
        animate={chatOpen ? 'visible' : 'hidden'}
        className="border-input/50 flex w-full items-start overflow-hidden border-b"
      >
        <AgentChatInput chatOpen={chatOpen} onSend={onSend} className={styles.chatInput} />
      </motion.div>

      <div className={cn('flex gap-1', actions && 'flex-wrap')}>
        <div className="flex grow gap-1">
          <DeviceControls variant={variant} inputControls={inputControls} visible={visible} />

          {showChatToggle && (
            <AgentIconToggle
              pressed={chatOpen}
              icon={<MessageSquareTextIcon />}
              aria-label="Toggle transcript"
              onPressedChange={onChatOpenChange}
              className={agentTrackToggleVariants({
                variant: styles.toggle,
                className: cn(activeToggleStyles, styles.button),
              })}
            />
          )}
        </div>

        {actions ? (
          // Moves to a new line as one on a narrow bar
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {actions}
            {endCall}
          </div>
        ) : (
          endCall
        )}
      </div>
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

interface AlwaysChatLayoutProps extends LayoutProps {
  isConnected: boolean;
  canSend: boolean;
  canStart: boolean;
  onStartCall?: (options: StartCallOptions) => void | Promise<void>;
  onCallError?: (error: unknown) => void;
}

/**
 * The text row, and a controls row under it that opens during a call or for `actions`. On a narrow
 * bar the call button moves down to the controls row, so the text keeps its width.
 */
function AlwaysChatLayout({
  variant,
  inputControls,
  visible,
  isConnected,
  canSend,
  canStart,
  onSend,
  onStartCall,
  onCallError,
  actions,
  endCall,
}: AlwaysChatLayoutProps) {
  const styles = VARIANT_STYLES[variant];
  const { startRef, controlsRef } = useCallFocus(isConnected);
  const showStart = canStart && !isConnected;
  const hasControls = isConnected || !!actions;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-x-1">
      {/* `contents` puts the form's parts on this grid, with the controls outside the form */}
      <AgentComposer
        // Switching between the session's chat and `onSend` would remount it, so pick once
        onSend={onSend}
        disabled={!canSend}
        onError={console.error}
        className="contents"
      >
        <AgentComposerInput
          placeholder="Type something..."
          className={cn(
            'col-start-1 row-start-1 pl-1',
            // Without a call button beside it, the text takes its place
            showStart ? 'col-span-2 @2xs/agent-control-bar:col-span-1' : 'col-span-2',
          )}
        />
        {canStart && (
          <AgentCallButton
            ref={startRef}
            variant="ghost"
            size="icon"
            connectingLabel="Start call"
            isConnected={isConnected}
            onStartCall={onStartCall}
            onCallError={onCallError}
            // A call can go on without the microphone, whose button then says why it didn't start
            onDeviceError={({ error }) => inputControls.handleMicrophoneDeviceSelectError(error)}
            className={cn(
              'text-foreground hover:text-foreground dark:hover:bg-accent',
              styles.startCall,
              'col-start-3 row-start-2 mt-2',
              '@2xs/agent-control-bar:col-start-2 @2xs/agent-control-bar:row-start-1 @2xs/agent-control-bar:mt-0',
            )}
          />
        )}
        <AgentComposerSubmit className={cn('col-start-3 row-start-1', styles.send)} />
      </AgentComposer>

      <motion.div
        {...CONTROLS_MOTION_PROPS}
        initial={false}
        animate={hasControls ? 'visible' : 'hidden'}
        inert={!hasControls}
        className={cn(
          // Room for focus rings, which the closed row's `overflow-hidden` would clip
          'row-start-2 -mx-1 -mb-1 overflow-hidden px-1 pb-1',
          showStart
            ? // The call button is on this row while the bar is narrow
              'col-span-2 @2xs/agent-control-bar:col-span-3'
            : 'col-span-3',
        )}
      >
        <div
          ref={controlsRef}
          role="group"
          aria-label="Call controls"
          tabIndex={-1}
          // Padding instead of a grid gap, so the closed row takes no space
          className="flex flex-wrap items-center gap-1 pt-2 outline-none"
        >
          {isConnected && (
            <DeviceControls variant={variant} inputControls={inputControls} visible={visible} />
          )}
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {actions}
            {isConnected && endCall}
          </div>
        </div>
      </motion.div>
    </div>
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
  /**
   * Whether to show the start call button. Only used with `chatMode="always"`.
   *
   * @defaultValue true
   */
  start?: boolean;
}

export interface AgentControlBarProps extends UseInputControlsProps {
  /**
   * The visual style of the control bar.
   *
   * @default 'default'
   */
  variant?: Variant;
  /**
   * `toggle` has a button that opens and closes the text box, and expects a session that's already
   * connected. `always` keeps the text box open, before, during, and after a call, and adds a
   * button that starts the call.
   *
   * @default 'toggle'
   */
  chatMode?: 'toggle' | 'always';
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
  /**
   * Whether the chat input interface is open.
   *
   * @default false
   */
  isChatOpen?: boolean;
  /** The callback for when the user presses End call. */
  onDisconnect?: () => void;
  /** The callback for when the chat is opened or closed. */
  onIsChatOpenChange?: (open: boolean) => void;
  /** The callback for when a device error occurs. */
  onDeviceError?: (error: { source: Track.Source; error: Error }) => void;
}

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
  actions: actionsProp,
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

  // `condition && <Control />` can leave `false` or an empty value, which shows nothing
  const hasActions = Children.toArray(actionsProp).some((child) => child !== '');
  const isAlwaysChat = chatMode === 'always';
  const isEmpty = Object.values(visibleControls).every((value) => !value);

  if (isEmpty && !isAlwaysChat && !hasActions) {
    console.warn('AgentControlBar: `visibleControls` contains only false values.');
    return null;
  }

  const layoutProps = {
    variant,
    inputControls,
    visible: visibleControls,
    onSend,
    actions: hasActions ? actionsProp : undefined,
    endCall: visibleControls.leave && (
      <EndCall
        variant={variant}
        disabled={!isConnected}
        hasActions={hasActions}
        onClick={onDisconnect}
        // As wide as the send button while its text is hidden
        className={cn(isAlwaysChat && 'has-[>svg]:px-2.5')}
      />
    ),
  };

  return (
    <div
      aria-label="Voice assistant controls"
      className={cn(
        '@container/agent-control-bar bg-background border-input/50 dark:border-muted flex flex-col border p-3 drop-shadow-md/3',
        VARIANT_STYLES[variant].bar,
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
        <AlwaysChatLayout
          {...layoutProps}
          isConnected={isConnected}
          canSend={!!onSend || publishPermissions.data}
          canStart={controls?.start ?? true}
          onStartCall={onStartCall}
          onCallError={onCallError}
        />
      ) : (
        <ToggleChatLayout
          {...layoutProps}
          showChatToggle={visibleControls.chat}
          chatOpen={isChatOpen || isChatOpenUncontrolled}
          onChatOpenChange={onIsChatOpenChange ?? setIsChatOpenUncontrolled}
        />
      )}
    </div>
  );
}
