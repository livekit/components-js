---
'@livekit/agents-ui': minor
---

Improve typing in `AgentComposer`, and so in `AgentControlBar`'s chat input:

- The input stays focused while a message sends, so you can type the next one as soon as it's
  sent. It's read-only while sending, rather than disabled.
- Enter doesn't send while an input method editor is composing.
- On touch screens, Return adds a new line instead of sending. `AgentComposerInput`'s
  `sendOnEnter` overrides this.
- The send button uses `aria-label` in place of `title`, with "Send message" by default and
  "Sending…" while a message sends.
