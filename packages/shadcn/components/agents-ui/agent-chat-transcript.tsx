'use client';

import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AgentState,
  type ReceivedMessage,
  type ThreadHandoffMessage,
  type ThreadMessage,
  type ThreadTextMessage,
  type ThreadToolCallMessage,
  type ThreadToolOutputMessage,
} from '@livekit/components-react';
import { ArrowRightLeftIcon, CheckIcon, TriangleAlertIcon } from 'lucide-react';
import { Streamdown } from 'streamdown';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Message, MessageContent } from '@/components/ui/message';
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '@/components/ui/message-scroller';
import { AgentChatIndicator } from '@/components/agents-ui/agent-chat-indicator';

/**
 * Props for the AgentChatTranscript component.
 */
export interface AgentChatTranscriptProps
  extends
    ComponentProps<'div'>,
    ComponentProps<typeof MessageScrollerProvider>,
    ComponentProps<typeof MessageScrollerViewport>,
    ComponentProps<typeof MessageScrollerContent> {
  /**
   * Whether to automatically scroll to the bottom of the transcript when new messages are added.
   * Sending a message also jumps to the bottom, even if the reader had scrolled up, unless
   * `scrollAnchor` already anchors local messages.
   * @defaultValue true
   */
  autoScroll?: boolean;
  /**
   * Which messages to use as scroll anchors when auto-scrolling.
   * `true` and `'any'` anchor every message; `false` leaves messages unanchored.
   * `'user'` anchors local messages; `'other'` anchors non-local messages.
   * @defaultValue false
   */
  scrollAnchor?: boolean | 'user' | 'other' | 'any';
  /**
   * The scroll button render function
   */
  scrollButtonRender?: ComponentProps<typeof MessageScrollerButton>['render'];
  /**
   * The scroll button behavior
   */
  scrollButtonBehavior?: ComponentProps<typeof MessageScrollerButton>['behavior'];
  /**
   * The scroll button direction
   */
  scrollButtonDirection?: ComponentProps<typeof MessageScrollerButton>['direction'];
  /**
   * The current state of the agent. Shows a thinking indicator while it's `thinking`, or while a
   * thread's task is submitted or working and the reply hasn't started.
   */
  agentState?: AgentState;
  /**
   * The messages to draw: the room's (`useSessionMessages`), or a thread's (`useThreadMessages`),
   * with its tool calls and handoffs.
   * @defaultValue []
   */
  messages?: AgentChatTranscriptMessage[];
  /**
   * Draws a text message. Gets the message and the default bubble. Return something else to
   * replace the bubble, or `null` to hide the message.
   */
  renderText?: (message: AgentChatTranscriptTextMessage, defaultNode: ReactNode) => ReactNode;
  /**
   * Draws a thread's tool call, with its output once it returns. Gets the call and the default
   * marker. Return something else to replace the marker, or `null` to hide the call.
   */
  renderToolCall?: (toolCall: AgentChatTranscriptToolCall, defaultNode: ReactNode) => ReactNode;
  /**
   * Draws a thread's handoff from one agent to another. Gets the handoff and the default marker.
   * Return something else to replace the marker, or `null` to hide the handoff.
   */
  renderHandoff?: (message: ThreadHandoffMessage, defaultNode: ReactNode) => ReactNode;
  /** Drawn after the messages, such as messages still waiting to be sent. */
  children?: ReactNode;
  /** Text the transcript shows and announces. */
  labels?: Partial<AgentChatTranscriptLabels>;
  /**
   * Additional CSS class names to apply to the conversation container.
   */
  className?: string;
}

/**
 * Text the transcript shows and announces. Pass any of these to `AgentChatTranscript`'s `labels`
 * to translate or reword them.
 */
export interface AgentChatTranscriptLabels {
  /** Beside the indicator while the agent is thinking. */
  thinking: string;
  /** What screen readers hear for someone else's new message. Gets the text and the message. */
  messageAnnouncement: (text: string, message: AgentChatTranscriptTextMessage) => string;
  /** A thread's tool call. Gets the tool's name and whether it's running, done or failed. */
  toolCall: (name: string, status: AgentChatTranscriptToolCallStatus) => string;
  /** A thread's handoff from one agent to another. */
  handoff: (message: ThreadHandoffMessage) => string;
}

export const defaultAgentChatTranscriptLabels: AgentChatTranscriptLabels = {
  thinking: 'Thinking...',
  messageAnnouncement: (text, message) => {
    const from = message.type === 'text' ? undefined : message.from;
    return `${(from && !from.isAgent && (from.name || from.identity)) || 'Agent'}: ${text}`;
  },
  toolCall: (name, status) => {
    switch (status) {
      case 'running':
        return `Using ${name}...`;
      case 'done':
        return `Used ${name}`;
      case 'error':
        return `${name} failed`;
    }
  },
  handoff: ({ toAgentId }) => `Now talking to ${toAgentId}`,
};

/** Fills in defaults for any label that's missing or `undefined`, such as an untranslated one. */
function withDefaultLabels(
  labels: Partial<AgentChatTranscriptLabels> = {},
): AgentChatTranscriptLabels {
  return {
    thinking: labels.thinking ?? defaultAgentChatTranscriptLabels.thinking,
    messageAnnouncement:
      labels.messageAnnouncement ?? defaultAgentChatTranscriptLabels.messageAnnouncement,
    toolCall: labels.toolCall ?? defaultAgentChatTranscriptLabels.toolCall,
    handoff: labels.handoff ?? defaultAgentChatTranscriptLabels.handoff,
  };
}

/** A message the transcript draws: one of the room's, or one of a thread's. */
export type AgentChatTranscriptMessage = ReceivedMessage | ThreadMessage;

/** A text message: a room's chat message or transcript, or a thread's text message. */
export type AgentChatTranscriptTextMessage = ReceivedMessage | ThreadTextMessage;

/** Whether a tool call is still running, has returned, or returned an error. */
export type AgentChatTranscriptToolCallStatus = 'running' | 'done' | 'error';

/** One row of the transcript, from `useAgentChatTranscriptItems`. */
export type AgentChatTranscriptItem =
  | {
      kind: 'text';
      id: string;
      timestamp: number;
      text: string;
      /** Sent by the person using this app. */
      isLocal: boolean;
      /** A transcript of speech, which the voice already said aloud. */
      isSpoken: boolean;
      message: AgentChatTranscriptTextMessage;
    }
  | {
      kind: 'toolCall';
      id: string;
      timestamp: number;
      call: ThreadToolCallMessage;
      /** The call's output, once it returns. */
      output?: ThreadToolOutputMessage;
      status: AgentChatTranscriptToolCallStatus;
    }
  | { kind: 'handoff'; id: string; timestamp: number; message: ThreadHandoffMessage };

/** A tool call and, once it returns, its output. */
export type AgentChatTranscriptToolCall = Extract<AgentChatTranscriptItem, { kind: 'toolCall' }>;

/** The default marker's icon. A running call pulses like the thinking indicator. */
const TOOL_CALL_ICONS = {
  running: <AgentChatIndicator size="sm" />,
  done: <CheckIcon />,
  error: <TriangleAlertIcon className="text-destructive" />,
} satisfies Record<AgentChatTranscriptToolCallStatus, ReactNode>;

type TextItem = Extract<AgentChatTranscriptItem, { kind: 'text' }>;

/**
 * Turns the room's or a thread's messages into the rows the transcript draws. Pairs each tool call
 * with its output, and leaves out instructions to the agent (`system` and `developer`) and config
 * updates, which aren't for people.
 */
export function useAgentChatTranscriptItems(
  messages: AgentChatTranscriptMessage[],
): AgentChatTranscriptItem[] {
  return useMemo(() => {
    const outputs = new Map<string, ThreadToolOutputMessage>();
    for (const message of messages) {
      if (message.type === 'toolOutput') outputs.set(message.callId, message);
    }

    const items: AgentChatTranscriptItem[] = [];
    for (const message of messages) {
      switch (message.type) {
        case 'text':
          if (message.role === 'system' || message.role === 'developer') break;
          items.push({
            kind: 'text',
            id: message.id,
            timestamp: message.timestamp,
            text: message.text,
            isLocal: message.role === 'user',
            isSpoken: message.modality === 'voice',
            message,
          });
          break;
        case 'toolCall': {
          const output = outputs.get(message.callId);
          items.push({
            kind: 'toolCall',
            id: message.id,
            timestamp: message.timestamp,
            call: message,
            output,
            status: !output ? 'running' : output.isError ? 'error' : 'done',
          });
          break;
        }
        case 'handoff':
          items.push({ kind: 'handoff', id: message.id, timestamp: message.timestamp, message });
          break;
        case 'toolOutput':
        case 'configUpdate':
          // The output is drawn with its call, and config updates aren't for people
          break;
        default:
          // The room's chat messages and transcripts
          if (message.origin === 'system') break;
          items.push({
            kind: 'text',
            id: message.id,
            timestamp: message.timestamp,
            text: message.message,
            isLocal: Boolean(message.from?.isLocal),
            isSpoken: Boolean(message.attributes?.['lk.transcribed_track_id']),
            message,
          });
      }
    }
    return items;
  }, [messages]);
}

/** How long a message must stop changing before it's announced, so streams aren't read piecemeal. */
const ANNOUNCE_SETTLE_MS = 1000;

/** The longest an unfinished link or code span waits before it's announced anyway. */
const ANNOUNCE_MAX_HOLD_MS = 3000;

/** How long each announcement node stays, so repeated text is still a new addition. */
const ANNOUNCEMENT_LIFETIME_MS = 7000;

/**
 * A heuristic to tell loaded history, such as a restored conversation, from new messages: three or
 * more arriving in one update aren't announced.
 */
const HISTORY_BATCH_SIZE = 3;

/** Strips Markdown punctuation that would be read aloud. Leaves lone symbols like `5 * 3`. */
function toSpokenText(markdown: string) {
  return markdown
    .replace(/^\s*```.*$/gm, '')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keys the room's transcripts by segment, since each update arrives with a new ID. */
function announcementKey(item: TextItem) {
  return item.message.type === 'text'
    ? item.id
    : (item.message.attributes?.['lk.segment_id'] ?? item.id);
}

/** Whether Markdown stops partway through a link or code span. */
function hasUnfinishedMarkdown(markdown: string) {
  return (
    /\[[^\]]*$/.test(markdown) ||
    /\]\([^)]*$/.test(markdown) ||
    (markdown.match(/`/g)?.length ?? 0) % 2 === 1
  );
}

interface TrackedMessage {
  /** The message's text the last time it changed. */
  seen: string;
  /** When it last changed. */
  changedAt: number;
  /** The spoken text announced so far. */
  announced: string;
  /** Whether the sender has been named. */
  named: boolean;
  /** When it started waiting for unfinished Markdown. */
  heldSince?: number;
}

/**
 * Which messages are announced: text that isn't your own and isn't a transcript of speech
 * (`lk.transcribed_track_id`, or a thread's `modality: 'voice'`), which the voice already said
 * aloud. Text replies from an agent with its audio off are announced. Tool calls and handoffs
 * aren't. History is skipped separately, below.
 */
function toAnnounce(items: AgentChatTranscriptItem[]) {
  return items.flatMap((item) =>
    item.kind === 'text' && !item.isLocal && !item.isSpoken ? [item] : [],
  );
}

/**
 * Announces others' messages once each stops changing. A continued message announces only what's
 * new; a rewritten one, all of it. Skips transcripts of audio and history: what's on screen at
 * mount, messages that arrive together, and messages placed before known ones.
 *
 * How it fits together: https://github.com/livekit/components-js/blob/main/packages/shadcn/components/agents-ui/agent-chat-transcript.md
 */
function useMessageAnnouncement(
  items: AgentChatTranscriptItem[],
  labels: AgentChatTranscriptLabels,
) {
  const remoteMessages = toAnnounce(items);
  const [tracked] = useState(
    () =>
      new Map<string, TrackedMessage>(
        remoteMessages.map((message) => [announcementKey(message), asHistory(message)]),
      ),
  );
  const [announcements, setAnnouncements] = useState<{ key: number; text: string }[]>([]);
  const nextKeyRef = useRef(0);
  const removalTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const latestRef = useRef({ remoteMessages, labels });
  useEffect(() => {
    latestRef.current = { remoteMessages, labels };
  });
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Changes only when a message arrives or its text changes, not on every render
  const changeKey = remoteMessages
    .map((message) => `${announcementKey(message)}\u0000${message.text}`)
    .join('\u0001');

  useEffect(() => {
    const announceSettled = () => {
      const { remoteMessages, labels } = latestRef.current;
      const now = Date.now();
      const parts: string[] = [];
      let nextCheckAt = Infinity;

      for (const message of remoteMessages) {
        const entry = tracked.get(announcementKey(message));
        const spoken = toSpokenText(message.text);
        if (!entry || spoken === entry.announced) continue;

        const settlesAt = entry.changedAt + ANNOUNCE_SETTLE_MS;
        if (now < settlesAt) {
          nextCheckAt = Math.min(nextCheckAt, settlesAt);
          continue;
        }
        if (hasUnfinishedMarkdown(message.text)) {
          entry.heldSince ??= now;
          const releasesAt = entry.heldSince + ANNOUNCE_MAX_HOLD_MS;
          if (now < releasesAt) {
            nextCheckAt = Math.min(nextCheckAt, releasesAt);
            continue;
          }
        }

        const continues = spoken.startsWith(entry.announced);
        const text = continues ? spoken.slice(entry.announced.length).trim() : spoken;
        if (text) {
          parts.push(
            continues && entry.named ? text : labels.messageAnnouncement(text, message.message),
          );
        }
        entry.announced = spoken;
        entry.named = true;
        entry.heldSince = undefined;
      }

      if (parts.length > 0) {
        const key = ++nextKeyRef.current;
        setAnnouncements((previous) => [...previous, { key, text: parts.join(' ') }]);
        const removalTimer = setTimeout(() => {
          removalTimersRef.current.delete(removalTimer);
          setAnnouncements((previous) => previous.filter((item) => item.key !== key));
        }, ANNOUNCEMENT_LIFETIME_MS);
        removalTimersRef.current.add(removalTimer);
      }
      if (nextCheckAt !== Infinity) {
        timerRef.current = setTimeout(announceSettled, nextCheckAt - now);
      }
    };

    const { remoteMessages } = latestRef.current;
    const now = Date.now();
    const unknown = remoteMessages.filter((message) => !tracked.has(announcementKey(message)));
    let lastKnownIndex = -1;
    remoteMessages.forEach((message, index) => {
      if (tracked.has(announcementKey(message))) lastKnownIndex = index;
    });

    remoteMessages.forEach((message, index) => {
      const key = announcementKey(message);
      const entry = tracked.get(key);
      if (!entry) {
        const isHistory = unknown.length >= HISTORY_BATCH_SIZE || index < lastKnownIndex;
        tracked.set(
          key,
          isHistory
            ? asHistory(message)
            : { seen: message.text, changedAt: now, announced: '', named: false },
        );
      } else if (entry.seen !== message.text) {
        entry.seen = message.text;
        entry.changedAt = now;
      }
    });

    // Wake when the first waiting message settles
    let firstSettlesAt = Infinity;
    for (const message of remoteMessages) {
      const entry = tracked.get(announcementKey(message));
      if (entry && toSpokenText(message.text) !== entry.announced) {
        firstSettlesAt = Math.min(firstSettlesAt, entry.changedAt + ANNOUNCE_SETTLE_MS);
      }
    }
    clearTimeout(timerRef.current);
    if (firstSettlesAt !== Infinity) {
      timerRef.current = setTimeout(announceSettled, Math.max(0, firstSettlesAt - now));
    }
  }, [changeKey, tracked]);

  useEffect(() => {
    const removalTimers = removalTimersRef.current;
    return () => {
      clearTimeout(timerRef.current);
      removalTimers.forEach(clearTimeout);
    };
  }, []);

  return announcements;
}

/** Tracks a message as already read, so it isn't announced. */
function asHistory(message: TextItem): TrackedMessage {
  return {
    seen: message.text,
    changedAt: 0,
    announced: toSpokenText(message.text),
    named: false,
  };
}

function ScrollToEndOnLocalMessage({ items }: { items: AgentChatTranscriptItem[] }) {
  const { scrollToEnd } = useMessageScroller();
  const lastItem = items.at(-1);
  const lastLocalMessageId =
    lastItem?.kind === 'text' && lastItem.isLocal ? lastItem.id : undefined;
  // Seeded with the current message so mounting doesn't scroll; `defaultScrollPosition` covers that
  const handledMessageIdRef = useRef(lastLocalMessageId);

  useEffect(() => {
    if (!lastLocalMessageId || lastLocalMessageId === handledMessageIdRef.current) return;
    handledMessageIdRef.current = lastLocalMessageId;
    scrollToEnd();
  }, [lastLocalMessageId, scrollToEnd]);

  return null;
}

/**
 * A chat transcript component that displays a conversation between the user and agent.
 * Shows messages with timestamps and origin indicators, plus a thinking indicator
 * when the agent is processing.
 *
 * @extends ComponentProps<'div'>, ComponentProps<typeof MessageScrollerProvider>, ComponentProps<typeof MessageScrollerViewport>, ComponentProps<typeof MessageScrollerContent>
 *
 *
 * @example
 * ```tsx
 * <AgentChatTranscript
 *   agentState={agentState}
 *   messages={chatMessages}
 * />
 * ```
 */
export function AgentChatTranscript({
  scrollAnchor,
  autoScroll = true,
  scrollMargin,
  scrollEdgeThreshold,
  preserveScrollOnPrepend,
  scrollPreviousItemPeek,
  defaultScrollPosition = 'last-anchor',
  scrollButtonRender,
  scrollButtonBehavior,
  scrollButtonDirection,
  spacerClassName,
  agentState,
  messages = [],
  renderText,
  renderToolCall,
  renderHandoff,
  children,
  labels: labelsProp,
  className,
  ...props
}: AgentChatTranscriptProps) {
  const labels = withDefaultLabels(labelsProp);
  const anchorsLocalMessages =
    scrollAnchor === true || scrollAnchor === 'any' || scrollAnchor === 'user';
  const items = useAgentChatTranscriptItems(messages);
  const announcements = useMessageAnnouncement(items, labels);

  // A thread's state stays `task-submitted` while the reply streams (gap 35), so the indicator
  // also stops once the agent starts replying
  const lastItem = items.at(-1);
  const replyStarted = lastItem?.kind === 'text' && !lastItem.isLocal;
  const isWorking =
    agentState === 'thinking' ||
    ((agentState === 'task-submitted' || agentState === 'task-working') && !replyStarted);
  // The default marker for a running tool call has its own indicator. A custom one might not.
  // Only counts calls since your last message, as an interrupted one never gets its output.
  const turnStart = items.findLastIndex((item) => item.kind === 'text' && item.isLocal) + 1;
  const isToolCallPulsing =
    !renderToolCall &&
    items.slice(turnStart).some((item) => item.kind === 'toolCall' && item.status === 'running');
  const isThinking = isWorking && !isToolCallPulsing;

  return (
    <MessageScrollerProvider
      autoScroll={autoScroll}
      scrollMargin={scrollMargin}
      defaultScrollPosition={defaultScrollPosition}
      scrollEdgeThreshold={scrollEdgeThreshold}
      scrollPreviousItemPeek={scrollPreviousItemPeek}
    >
      {autoScroll && !anchorsLocalMessages && <ScrollToEndOnLocalMessage items={items} />}
      <MessageScroller className={className} {...props}>
        <MessageScrollerViewport preserveScrollOnPrepend={preserveScrollOnPrepend}>
          <MessageScrollerContent
            spacerClassName={spacerClassName}
            aria-busy={isWorking}
            // The list is a log, which announces as it grows; the region below does instead
            aria-live="off"
          >
            {items.map((item) => {
              const isUser = item.kind === 'text' && item.isLocal;
              let content: ReactNode;

              if (item.kind === 'text') {
                const locale = typeof navigator !== 'undefined' ? navigator.language : 'en-US';
                const title = new Date(item.timestamp).toLocaleTimeString(locale, {
                  timeStyle: 'full',
                });
                const bubble = (
                  <Message align={isUser ? 'end' : 'start'} title={title}>
                    <MessageContent>
                      <Bubble
                        align={isUser ? 'end' : 'start'}
                        variant={isUser ? 'secondary' : 'ghost'}
                      >
                        <BubbleContent>
                          {/* Typed text, not Markdown, so its line breaks stay as written */}
                          {isUser ? (
                            <div className="whitespace-pre-wrap">{item.text}</div>
                          ) : (
                            <Streamdown>{item.text}</Streamdown>
                          )}
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>
                );
                content = renderText ? renderText(item.message, bubble) : bubble;
              } else if (item.kind === 'toolCall') {
                const marker = (
                  <Marker>
                    <MarkerIcon>{TOOL_CALL_ICONS[item.status]}</MarkerIcon>
                    <MarkerContent className={item.status === 'running' ? 'shimmer' : undefined}>
                      {labels.toolCall(item.call.name, item.status)}
                    </MarkerContent>
                  </Marker>
                );
                content = renderToolCall ? renderToolCall(item, marker) : marker;
              } else {
                const marker = (
                  <Marker variant="separator">
                    <MarkerIcon>
                      <ArrowRightLeftIcon />
                    </MarkerIcon>
                    <MarkerContent>{labels.handoff(item.message)}</MarkerContent>
                  </Marker>
                );
                content = renderHandoff ? renderHandoff(item.message, marker) : marker;
              }

              if (content == null) return null;

              const isAnchor =
                scrollAnchor === true ||
                scrollAnchor === 'any' ||
                (scrollAnchor === 'user' && isUser) ||
                (scrollAnchor === 'other' && !isUser);

              return (
                <MessageScrollerItem key={item.id} messageId={item.id} scrollAnchor={isAnchor}>
                  {content}
                </MessageScrollerItem>
              );
            })}

            {/* Agent is thinking indicator */}
            {isThinking && (
              <MessageScrollerItem>
                <Marker role="status">
                  <MarkerIcon>
                    <AgentChatIndicator size="sm" />
                  </MarkerIcon>
                  <MarkerContent className="shimmer">{labels.thinking}</MarkerContent>
                </Marker>
              </MessageScrollerItem>
            )}

            {children != null && <MessageScrollerItem>{children}</MessageScrollerItem>}
          </MessageScrollerContent>
        </MessageScrollerViewport>

        {/* Scroll to bottom button */}
        <MessageScrollerButton
          variant="outline"
          className="rounded-full"
          render={scrollButtonRender}
          behavior={scrollButtonBehavior}
          direction={scrollButtonDirection}
        />

        {/* Inside the scroller, so it doesn't affect the parent's layout */}
        <div role="log" aria-live="polite" aria-relevant="additions" className="sr-only">
          {announcements.map(({ key, text }) => (
            <div key={key}>{text}</div>
          ))}
        </div>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
