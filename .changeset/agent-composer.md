---
'@livekit/agents-ui': minor
---

Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`,
`AgentComposerInput`, `AgentComposerActions`, and `AgentComposerSubmit` parts and a headless
`useAgentComposer` hook.

- It sends through the session's chat by default. While a message sends, the input is read-only
  and keeps focus, and the send button shows a spinner. The input clears once the message is sent,
  and keeps it if sending fails, with `onError` reporting the error, such as for a toast. While the
  session connects, it's disabled and says so.
- Enter sends and Shift+Enter adds a new line.
- The default layout has a bordered field with a focus ring, and a "Message" placeholder.
- `AgentComposer` takes a `labels` prop, so you can reword or translate its built-in text.
- `icons.send` and `icons.sending` replace the send button's icons.
- Calling `preventDefault` in `onSubmit` cancels the send.

`AgentControlBar` uses `AgentComposer` for its chat input, which changes it in these ways:

- The input keeps focus while a message sends.
- Enter doesn't send while an input method editor is composing.
- The input's text is 16px on small screens, so iOS doesn't zoom in when you tap it.
- The send button has an `aria-label` as well as its `title`: "Send message", and "Sending…" while
  a message sends.
- The send button's tap target is 44px, with no change to its look.
- The send button's spinner turns more slowly when the system asks for reduced motion.
