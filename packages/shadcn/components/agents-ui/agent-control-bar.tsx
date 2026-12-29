'use client';

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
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

// Off is red in `livekit`, for a device button, its microphone bars, and its menu
const LK_CONTROL = [
  '[&_[data-state=off]]:bg-destructive/10 [&_[data-state=off]]:text-destructive',
  '[&_[data-state=off]:hover]:bg-destructive/15 [&_[data-state=off]:hover]:text-destructive',
  '[&_[data-state=off]:focus-visible]:ring-destructive/30',
  '[&_[data-state=off]_.audiovisualizer>*]:bg-destructive',
  '[&_[data-state=off]~button]:bg-destructive/10 [&_[data-state=off]~button:hover]:bg-destructive/15',
  'dark:[&_[data-state=off]~button]:bg-destructive/10 dark:[&_[data-state=off]~button:hover]:bg-destructive/15',
  '[&_[data-state=off]~button_svg]:text-destructive [&_[data-state=off]~button]:before:bg-destructive/20',
  '[&_[data-state=off]~button:focus-visible]:border-destructive [&_[data-state=off]~button:focus-visible]:ring-destructive/30',
];

// The same red, for a button without a menu
const LK_OFF_BUTTON = [
  'data-[state=off]:bg-destructive/10 data-[state=off]:hover:bg-destructive/15',
  'data-[state=off]:text-destructive data-[state=off]:hover:text-destructive',
  'data-[state=off]:focus-visible:ring-destructive/30',
];

const ACTIVE_BUTTON = [
  'data-[state=on]:bg-blue-500/20 data-[state=on]:hover:bg-blue-500/30',
  'data-[state=on]:border-blue-700/10 data-[state=on]:text-blue-700 data-[state=on]:ring-blue-700/30',
  'data-[state=on]:focus-visible:border-blue-700/50',
  'dark:data-[state=on]:bg-blue-500/20 dark:data-[state=on]:text-blue-300',
  'dark:data-[state=on]:hover:bg-blue-500/30',
];

// The same blue for a device button, its microphone bars, and its menu
const ACTIVE_CONTROL = [
  '[&_[data-state=on]]:bg-blue-500/20 [&_[data-state=on]:hover]:bg-blue-500/30',
  '[&_[data-state=on]]:border-blue-700/10 [&_[data-state=on]]:text-blue-700 [&_[data-state=on]:hover]:text-blue-700',
  '[&_[data-state=on]:focus-visible]:border-blue-700/50 [&_[data-state=on]:focus-visible]:ring-blue-700/30',
  'dark:[&_[data-state=on]]:text-blue-300 dark:[&_[data-state=on]:hover]:text-blue-300',
  '[&_[data-state=on]_.audiovisualizer>*]:bg-blue-700 dark:[&_[data-state=on]_.audiovisualizer>*]:bg-blue-300',
  '[&_[data-state=on]~button]:bg-blue-500/20 [&_[data-state=on]~button:hover]:bg-blue-500/30',
  'dark:[&_[data-state=on]~button]:bg-blue-500/20 dark:[&_[data-state=on]~button:hover]:bg-blue-500/30',
  '[&_[data-state=on]~button]:border-blue-700/10 [&_[data-state=on]~button]:before:bg-blue-700/20',
  '[&_[data-state=on]~button_svg]:text-blue-700 dark:[&_[data-state=on]~button_svg]:text-blue-300',
  '[&_[data-state=on]~button:focus-visible]:border-blue-700/50 [&_[data-state=on]~button:focus-visible]:ring-blue-700/30',
];

const LK_BUTTON = [
  'data-[state=off]:bg-accent data-[state=off]:hover:bg-foreground/10',
  'data-[state=off]:border-border data-[state=off]:hover:border-foreground/12',
  'data-[state=off]:focus-visible:border-ring data-[state=off]:focus-visible:ring-foreground/12',
  'data-[state=off]:text-foreground data-[state=off]:hover:text-foreground data-[state=off]:focus:text-foreground',
  ...ACTIVE_BUTTON,
];

// Gives the call and send buttons the same border as the `outline` device buttons
const OUTLINE_BUTTON =
  'border-input border border-solid shadow-xs hover:bg-foreground/10 dark:hover:bg-foreground/10';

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
  onSend: (message: string) => Promise<void>;
  className?: string;
}

function AgentChatInput({ chatOpen, onSend, className }: AgentChatInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!chatOpen) return;
    // the input is only enabled while chat is open, so focus it once it opens
    inputRef.current?.focus();
  }, [chatOpen]);

  return (
    <AgentComposer
      onSend={onSend}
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

type Variant = 'default' | 'outline' | 'livekit';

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
            variant !== 'livekit' && ACTIVE_CONTROL,
            variant === 'livekit' && [
              LK_CONTROL,
              'rounded-full [&_button:first-of-type]:rounded-l-full [&_button:last-of-type]:rounded-r-full',
            ],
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
            variant !== 'livekit' && ACTIVE_CONTROL,
            variant === 'livekit' && [
              LK_CONTROL,
              'rounded-full [&_button:first-of-type]:rounded-l-full [&_button:last-of-type]:rounded-r-full',
            ],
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
          className={cn(
            variant !== 'livekit' && ACTIVE_BUTTON,
            variant === 'livekit' && [LK_BUTTON, 'rounded-full'],
          )}
        />
      )}
    </>
  );
}

interface DeviceChoices {
  microphone: boolean;
  camera: boolean;
}

interface BeforeCallControlsProps {
  variant: Variant;
  visible: DeviceControlsProps['visible'];
  choices: DeviceChoices;
  onChoicesChange: (choices: DeviceChoices) => void;
}

/**
 * Chooses what's on when the call starts. These have no device menus: listing devices asks for
 * permission, which waits for the call.
 */
function BeforeCallControls({
  variant,
  visible,
  choices,
  onChoicesChange,
}: BeforeCallControlsProps) {
  const toggleVariant = variant === 'outline' ? 'outline' : 'default';
  const className = cn(variant === 'livekit' && [LK_OFF_BUTTON, 'rounded-full']);

  return (
    <>
      {visible.microphone && (
        <AgentTrackToggle
          variant={toggleVariant}
          className={className}
          aria-label="Toggle microphone"
          source={Track.Source.Microphone}
          pressed={choices.microphone}
          onPressedChange={(microphone) => onChoicesChange({ ...choices, microphone })}
        />
      )}
      {visible.camera && (
        <AgentTrackToggle
          variant={toggleVariant}
          className={className}
          aria-label="Toggle camera"
          source={Track.Source.Camera}
          pressed={choices.camera}
          onPressedChange={(camera) => onChoicesChange({ ...choices, camera })}
        />
      )}
      {visible.screenShare && (
        <AgentTrackToggle
          variant={toggleVariant}
          aria-label="Toggle screen share"
          title="Start the call to share your screen"
          source={Track.Source.ScreenShare}
          pressed={false}
          aria-disabled
          className={cn(
            variant === 'livekit' && [LK_BUTTON, 'rounded-full'],
            'cursor-not-allowed opacity-50',
          )}
        />
      )}
    </>
  );
}

interface AlwaysChatLayoutProps extends DeviceControlsProps {
  isConnected: boolean;
  canStart: boolean;
  onSend?: (message: string) => void | Promise<void>;
  onStartCall?: (options: StartCallOptions) => void | Promise<void>;
  onCallError?: (error: unknown) => void;
  onDeviceError?: UseInputControlsProps['onDeviceError'];
  actions?: ReactNode;
  showControlsBeforeCall: boolean;
  endCall: ReactNode;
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
  canStart,
  onSend,
  onStartCall,
  onCallError,
  onDeviceError,
  actions,
  showControlsBeforeCall,
  endCall,
}: AlwaysChatLayoutProps) {
  const [choices, setChoices] = useState<DeviceChoices>({ microphone: true, camera: false });
  // The camera waits until the call is on, so an error is clearly the camera's, not the
  // microphone's. The microphone only needs a change made while the call was connecting.
  const startedWithMicrophone = useRef(true);
  const applyChoices = useRef<Partial<DeviceChoices>>({});
  useEffect(() => {
    if (!isConnected) {
      applyChoices.current = showControlsBeforeCall ? choices : {};
      return;
    }
    const { microphone, camera } = applyChoices.current;
    if (visible.microphone && microphone !== undefined) {
      applyChoices.current = { ...applyChoices.current, microphone: undefined };
      if (microphone !== startedWithMicrophone.current) {
        void inputControls.microphoneToggle.toggle(microphone);
      }
      startedWithMicrophone.current = true;
    }
    if (visible.camera && camera) {
      applyChoices.current = { ...applyChoices.current, camera: undefined };
      void inputControls.cameraToggle.toggle(true);
    }
  });

  // A call can go on without the microphone, whose button then shows why it didn't start
  const [startMicrophoneError, setStartMicrophoneError] = useState<Error>();
  const microphoneEnabled = inputControls.microphoneToggle.enabled;
  useEffect(() => {
    if (microphoneEnabled) setStartMicrophoneError(undefined);
  }, [microphoneEnabled]);
  useEffect(() => {
    if (!isConnected) return;
    return () => setStartMicrophoneError(undefined);
  }, [isConnected]);

  const startRef = useRef<HTMLButtonElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const wasConnected = useRef(isConnected);
  // The start and end buttons replace each other, so a press would drop keyboard focus
  useEffect(() => {
    if (wasConnected.current === isConnected) return;
    wasConnected.current = isConnected;
    if (document.activeElement !== document.body) return;
    // The row rather than End call, so pressing Enter twice doesn't end the call
    (isConnected ? controlsRef : startRef).current?.focus({ preventScroll: true });
  }, [isConnected]);

  const showStart = canStart && !isConnected;
  const hasControls = isConnected || showControlsBeforeCall || actions != null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-x-1">
      {/* `contents` puts the form's parts on this grid, with the controls outside the form */}
      <AgentComposer
        // Switching between the session's chat and `onSend` would remount it, so pick once
        onSend={onSend}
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
            tracks={
              showControlsBeforeCall
                ? {
                    microphone: {
                      enabled: choices.microphone,
                      publishOptions: { preConnectBuffer: true },
                    },
                  }
                : undefined
            }
            onClick={() => {
              startedWithMicrophone.current = !showControlsBeforeCall || choices.microphone;
              setStartMicrophoneError(undefined);
            }}
            onStartCall={onStartCall}
            onCallError={onCallError}
            onDeviceError={(deviceError) => {
              setStartMicrophoneError(deviceError.error);
              onDeviceError?.(deviceError);
            }}
            className={cn(
              'text-foreground hover:text-foreground dark:hover:bg-accent',
              variant === 'outline' && OUTLINE_BUTTON,
              variant === 'livekit' &&
                'bg-accent hover:bg-foreground/10 dark:hover:bg-foreground/10 rounded-full',
              'col-start-3 row-start-2 mt-2',
              '@2xs/agent-control-bar:col-start-2 @2xs/agent-control-bar:row-start-1 @2xs/agent-control-bar:mt-0',
            )}
          />
        )}
        <AgentComposerSubmit
          className={cn(
            'col-start-3 row-start-1',
            variant !== 'livekit' && 'disabled:bg-transparent',
            variant === 'outline' && OUTLINE_BUTTON,
            variant === 'livekit' && 'rounded-full',
          )}
        />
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
          {!isConnected && showControlsBeforeCall && (
            <BeforeCallControls
              variant={variant}
              visible={visible}
              choices={choices}
              onChoicesChange={setChoices}
            />
          )}
          {isConnected && (
            <DeviceControls
              variant={variant}
              inputControls={{
                ...inputControls,
                microphoneError: inputControls.microphoneError ?? startMicrophoneError,
              }}
              visible={visible}
            />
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
   * Whether to show the chat toggle control.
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
   */
  onSend?: (message: string) => void | Promise<void>;
  /**
   * Your own controls, such as a model selector, shown in the controls row before End call. With
   * `chatMode="always"`, the row is there before a call too.
   */
  actions?: ReactNode;
  /**
   * Shows the microphone, camera, and screen share buttons before a call too, so people can choose
   * what's on when it starts, such as to start muted. Nothing asks for permission until the call
   * starts. Before a call, all three show unless `controls` hides them, since permissions aren't
   * known yet. Only used with `chatMode="always"`.
   *
   * @default false
   */
  showControlsBeforeCall?: boolean;
  /**
   * Starts the call, instead of the session's `start`, such as to create a conversation first. Pass
   * `options` on to the session's `start`, so a call can start muted.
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
  actions,
  showControlsBeforeCall = false,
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
  const { send } = useChat();
  const session = useSessionContext();
  const isConnected = isConnectedProp ?? session.isConnected;
  const publishPermissions = usePublishPermissions();
  const [isChatOpenUncontrolled, setIsChatOpenUncontrolled] = useState(isChatOpen);
  const inputControls = useInputControls({ onDeviceError, saveUserChoices });

  const handleSendMessage = async (message: string) => {
    await (onSend ?? send)(message);
  };

  // Permissions come with the connection, so before a call assume there are some
  const isBeforeCall = chatMode === 'always' && showControlsBeforeCall && !isConnected;
  const visibleControls = {
    leave: controls?.leave ?? true,
    microphone: controls?.microphone ?? (isBeforeCall || publishPermissions.microphone),
    screenShare: controls?.screenShare ?? (isBeforeCall || publishPermissions.screenShare),
    camera: controls?.camera ?? (isBeforeCall || publishPermissions.camera),
    chat: controls?.chat ?? publishPermissions.data,
  };

  const isAlwaysChat = chatMode === 'always';
  const isLivekit = variant === 'livekit';
  const isEmpty = Object.values(visibleControls).every((value) => !value);

  if (isEmpty && !isAlwaysChat && !actions) {
    console.warn('AgentControlBar: `visibleControls` contains only false values.');
    return null;
  }

  const endCall = visibleControls.leave && (
    <AgentDisconnectButton
      onClick={onDisconnect}
      disabled={!isConnected}
      className={cn(
        (isAlwaysChat || isLivekit) &&
          'bg-destructive/10 dark:bg-destructive/10 text-destructive hover:bg-destructive/20 dark:hover:bg-destructive/20 focus:bg-destructive/20',
        // As wide as the send button while its text is hidden
        isAlwaysChat && 'has-[>svg]:px-2.5',
        isLivekit &&
          'focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/4 rounded-full font-mono text-xs font-bold tracking-wider',
      )}
    >
      <span
        className={cn(
          'sr-only',
          isLivekit && 'uppercase',
          // Your own controls need the room for longer
          actions ? '@md/agent-control-bar:not-sr-only' : '@sm/agent-control-bar:not-sr-only',
        )}
      >
        End{' '}
        <span
          className={cn(
            'sr-only',
            actions ? '@lg/agent-control-bar:not-sr-only' : '@md/agent-control-bar:not-sr-only',
          )}
        >
          call
        </span>
      </span>
    </AgentDisconnectButton>
  );

  return (
    <div
      aria-label="Voice assistant controls"
      className={cn(
        '@container/agent-control-bar bg-background border-input/50 dark:border-muted flex flex-col border p-3 drop-shadow-md/3',
        isLivekit ? 'rounded-[31px]' : 'rounded-lg',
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
          variant={variant}
          inputControls={inputControls}
          visible={visibleControls}
          isConnected={isConnected}
          canStart={controls?.start ?? true}
          onSend={onSend}
          onStartCall={onStartCall}
          onCallError={onCallError}
          onDeviceError={onDeviceError}
          actions={actions}
          showControlsBeforeCall={showControlsBeforeCall}
          endCall={endCall}
        />
      ) : (
        <>
          <motion.div
            {...MOTION_PROPS}
            inert={!(isChatOpen || isChatOpenUncontrolled)}
            animate={isChatOpen || isChatOpenUncontrolled ? 'visible' : 'hidden'}
            className="border-input/50 flex w-full items-start overflow-hidden border-b"
          >
            <AgentChatInput
              chatOpen={isChatOpen || isChatOpenUncontrolled}
              onSend={handleSendMessage}
              className={cn(variant === 'livekit' && '[&_button]:rounded-full')}
            />
          </motion.div>

          <div className="flex gap-1">
            <div className="flex grow gap-1">
              <DeviceControls
                variant={variant}
                inputControls={inputControls}
                visible={visibleControls}
              />

              {/* Toggle Transcript */}
              {visibleControls.chat && (
                <AgentIconToggle
                  pressed={isChatOpen || isChatOpenUncontrolled}
                  icon={<MessageSquareTextIcon />}
                  aria-label="Toggle transcript"
                  onPressedChange={(state) => {
                    if (!onIsChatOpenChange) setIsChatOpenUncontrolled(state);
                    else onIsChatOpenChange(state);
                  }}
                  className={agentTrackToggleVariants({
                    variant: variant === 'outline' ? 'outline' : 'default',
                    className: cn(
                      // Its icon doesn't change, so blue shows that chat is open
                      variant !== 'livekit' && ACTIVE_BUTTON,
                      variant === 'livekit' && [LK_BUTTON, 'rounded-full'],
                    ),
                  })}
                />
              )}
            </div>

            {actions}

            {/* Disconnect */}
            {endCall}
          </div>
        </>
      )}
    </div>
  );
}
