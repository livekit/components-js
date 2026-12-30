import { useEffect, useRef, useState } from 'react';
import { type ReceivedMessage } from '@livekit/components-react';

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

/**
 * Strips Markdown punctuation that would be read aloud. Leaves lone symbols like `5 * 3`. Link text
 * can't hold `[`, and bold text can't hold its own marker, so long runs of either stay fast. A
 * link's URL can hold one level of `()`.
 */
function toSpokenText(markdown: string) {
  return markdown
    .replace(/^[ \t]*```.*$/gm, '')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/(\*\*|__|~~)(?=\S)((?:(?!\1)[^\n])*\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keys transcripts by segment, since each update arrives with a new ID. */
function announcementKey(message: ReceivedMessage) {
  return message.attributes?.['lk.segment_id'] ?? message.id;
}

/** Whether Markdown stops partway through a link or code span. */
function hasUnfinishedMarkdown(markdown: string) {
  return (
    // An open `[` with no `]` after it. Index checks, not regexes, so long input stays fast.
    markdown.lastIndexOf('[') > markdown.lastIndexOf(']') ||
    // A `](` with no `)` after it
    markdown.lastIndexOf('](') > markdown.lastIndexOf(')') ||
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
 * Which messages are announced: not your own, and not transcripts of audio
 * (`lk.transcribed_track_id`), which the voice already said aloud. Text replies from an agent with
 * its audio off have no track, so they're announced. History is skipped separately, below.
 */
function shouldAnnounce(message: ReceivedMessage) {
  const isOwn = message.from?.isLocal;
  const isTranscribedAudio = Boolean(message.attributes?.['lk.transcribed_track_id']);
  return !isOwn && !isTranscribedAudio;
}

/** Tracks a message as already read, so it isn't announced. */
function asHistory(message: ReceivedMessage): TrackedMessage {
  return {
    seen: message.message,
    changedAt: 0,
    announced: toSpokenText(message.message),
    named: false,
  };
}

/** Says who sent the message, then its text: "Agent" for agents, or the participant's name. */
export function defaultMessageAnnouncement(text: string, { from }: ReceivedMessage) {
  return `${(from && !from.isAgent && (from.name || from.identity)) || 'Agent'}: ${text}`;
}

export interface UseMessageAnnouncementOptions {
  /**
   * What screen readers hear for someone else's new message. Gets the text and the message.
   * Defaults to who sent it, then the text.
   *
   * Not called when a message continues after a pause, since its sender was already named. To
   * change the text itself, such as to remove tags, do it before passing `messages`.
   */
  messageAnnouncement?: (text: string, message: ReceivedMessage) => string;
}

export interface MessageAnnouncement {
  /** Use it as the React `key`, so each announcement is its own node. */
  key: number;
  text: string;
}

/**
 * Announces others' messages once each stops changing. A continued message announces only what's
 * new; a rewritten one, all of it. Skips transcripts of audio and history: what's on screen at
 * mount, messages that arrive together, and messages placed before known ones.
 *
 * Pass `messages` oldest first. A new message placed before a known one counts as history.
 *
 * Returns the announcements to render in a visually hidden live region, one node each. Keep the
 * region mounted while it's empty, and set `aria-live="off"` on a visible `role="log"` list so
 * messages aren't read twice.
 *
 * How it fits together: https://github.com/livekit/components-js/blob/main/packages/shadcn/components/agents-ui/agent-chat-transcript.md
 *
 * @example
 * ```tsx
 * const announcements = useMessageAnnouncement(messages);
 *
 * <div role="log" aria-live="polite" aria-relevant="additions" className="sr-only">
 *   {announcements.map(({ key, text }) => (
 *     <div key={key}>{text}</div>
 *   ))}
 * </div>
 * ```
 */
export function useMessageAnnouncement(
  messages: ReceivedMessage[],
  { messageAnnouncement = defaultMessageAnnouncement }: UseMessageAnnouncementOptions = {},
): MessageAnnouncement[] {
  const remoteMessages = messages.filter(shouldAnnounce);
  const [tracked] = useState(
    () =>
      new Map<string, TrackedMessage>(
        remoteMessages.map((message) => [announcementKey(message), asHistory(message)]),
      ),
  );
  const [announcements, setAnnouncements] = useState<MessageAnnouncement[]>([]);
  const nextKeyRef = useRef(0);
  const removalTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const latestRef = useRef({ remoteMessages, messageAnnouncement });
  useEffect(() => {
    latestRef.current = { remoteMessages, messageAnnouncement };
  });
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Changes only when a message arrives or its text changes, not on every render
  const changeKey = remoteMessages
    .map((message) => `${announcementKey(message)}\u0000${message.message}`)
    .join('\u0001');

  useEffect(() => {
    const announceSettled = () => {
      const { remoteMessages, messageAnnouncement } = latestRef.current;
      const now = Date.now();
      const parts: string[] = [];
      let nextCheckAt = Infinity;

      for (const message of remoteMessages) {
        const entry = tracked.get(announcementKey(message));
        const spoken = toSpokenText(message.message);
        if (!entry || spoken === entry.announced) continue;

        const settlesAt = entry.changedAt + ANNOUNCE_SETTLE_MS;
        if (now < settlesAt) {
          nextCheckAt = Math.min(nextCheckAt, settlesAt);
          continue;
        }
        if (hasUnfinishedMarkdown(message.message)) {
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
          parts.push(continues && entry.named ? text : messageAnnouncement(text, message));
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
            : { seen: message.message, changedAt: now, announced: '', named: false },
        );
      } else if (entry.seen !== message.message) {
        entry.seen = message.message;
        entry.changedAt = now;
      }
    });

    // Wake when the first waiting message settles
    let firstSettlesAt = Infinity;
    for (const message of remoteMessages) {
      const entry = tracked.get(announcementKey(message));
      if (entry && toSpokenText(message.message) !== entry.announced) {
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
