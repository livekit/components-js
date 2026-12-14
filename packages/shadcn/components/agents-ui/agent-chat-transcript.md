# AgentChatTranscript: screen reader announcements

For maintainers and coding agents. This file isn't part of the registry item, so it isn't
installed into users' projects.

`AgentChatTranscript` reads new messages from the agent and other participants aloud to screen
readers. All of it lives in `useMessageAnnouncement` in `agent-chat-transcript.tsx`.

## Room and thread messages

`messages` takes the room's messages (`useSessionMessages`) or a thread's (`useThreadMessages`).
`useAgentChatTranscriptItems` turns either into rows: text, a tool call paired with its output by
`callId`, or a handoff. Tool calls are drawn with `AgentToolCall`. It leaves out the agent's instructions (`system` and `developer`) and config
updates. Everything below, including announcements, reads those rows, so it treats both kinds the
same.

A thread's state stays `task-submitted` while the reply streams, so the thinking indicator also
stops once the agent's reply starts. Remove that once the state moves to `task-working`. It also
steps aside while a tool call is running, since `AgentToolCall` shows its own spinner.

## How it works

1. **Filter.** `toAnnounce` keeps text that isn't your own and isn't a transcript of speech.
   Tool calls and handoffs aren't announced.
2. **Track.** Each message is tracked by its key: the transcript segment (`lk.segment_id`), or its
   ID. Each transcript update arrives with a new ID, so the segment is what ties them together.
3. **Wait.** A message is announced once its text has stopped changing for `ANNOUNCE_SETTLE_MS`.
   Each message waits on its own, so a long reply doesn't hold back others.
4. **Announce.** The text is added to a hidden live region as a new node, prefixed with
   `labels.messageAnnouncement` ("Agent: …" by default).
5. **Remove.** Each node is removed after `ANNOUNCEMENT_LIFETIME_MS`.

## What's announced

| Case                                                                                           | Result                                     |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| A new message from the agent or another participant                                            | Announced                                  |
| A reply that continues after a pause                                                           | Only the new text, with no prefix          |
| A message that's rewritten                                                                     | All of it again                            |
| A text reply from an agent with its audio off                                                  | Announced                                  |
| Your own messages                                                                              | Skipped                                    |
| Transcripts of speech (`lk.transcribed_track_id`, or a thread's `modality: 'voice'`)           | Skipped, since the voice already said them |
| History: messages on screen at mount, three or more in one update, or placed before known ones | Skipped                                    |

Markdown is read as plain text (`toSpokenText`). An unfinished link or code span waits up to
`ANNOUNCE_MAX_HOLD_MS` to finish, so it isn't read in pieces.

## Constants

| Constant                   | Value | Why                                                                                                                                                                                                |
| -------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANNOUNCE_SETTLE_MS`       | 1000  | Streaming replies change many times a second. Waiting for a pause reads them in sentences, not word by word.                                                                                       |
| `ANNOUNCE_MAX_HOLD_MS`     | 3000  | Caps the wait for unfinished Markdown, so a stray backtick doesn't block a message.                                                                                                                |
| `ANNOUNCEMENT_LIFETIME_MS` | 7000  | Keeps old nodes from piling up. Long enough that a screen reader has read the node before it's removed.                                                                                            |
| `HISTORY_BATCH_SIZE`       | 3     | A heuristic for loaded history, such as a restored conversation. Two messages can arrive together live, for example replies from two participants. Three or more at once is almost always history. |

History isn't detected from timestamps, since remote clocks can be off.

## Browser findings

These were tested with VoiceOver in Safari and Chrome. Recheck both after changing the live region.

- **The message list doesn't announce.** `MessageScrollerContent` has `role="log"`, which screen
  readers treat as a live region that reads each new bubble right away, including your own. It's
  set to `aria-live="off"` so only the announcement region speaks. It keeps `role="log"` for
  navigation.
- **Each announcement is a new node.** Replacing the region's text with the same text, such as
  "Got it." twice, isn't read the second time. Adding a new node is.
- **The region sits inside `MessageScroller`.** Rendered beside it, the region made the transcript
  two elements, which broke parent layouts such as `space-y-*`.

## Tests

`tests/agent-chat-transcript.test.tsx`, under "new message announcements", covers each case above
with fake timers. Tests can't check what a screen reader says, so after changing the live region,
open the `AgentChatTranscript` → `InjectMessages` story with VoiceOver on and add several messages
in Safari and Chrome. Each agent message should be read about a second after it appears, and your
own messages should be silent.
