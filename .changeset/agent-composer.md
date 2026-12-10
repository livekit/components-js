---
'@livekit/agents-ui': minor
---

Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`,
`AgentComposerInput`, `AgentComposerActions`, and `AgentComposerSubmit` parts and a headless
`useAgentComposer` hook.

- It sends through the session's chat by default. While a message sends, the input is read-only
  and the send button shows a spinner. The input clears once the message is sent, and keeps it if
  sending fails, with `onError` reporting the error, such as for a toast. While the session
  connects, it's disabled and says so.
- Enter sends and Shift+Enter adds a new line; on touch screens, Return adds a new line. Enter
  doesn't send while an input method editor is composing.
- `AgentComposer` takes a `labels` prop, so you can reword or translate its built-in text.
- `icons.send` and `icons.sending` replace the send button's icons.
- Calling `preventDefault` in `onSubmit` cancels the send.

`AgentControlBar` uses `AgentComposer` for its chat input:

- The input stays focused while a message sends, so you can type the next one as soon as it's
  sent. It still locks and shows a spinner while sending, and keeps a message that fails.
- On touch screens, Return adds a new line instead of sending.
- Enter doesn't send while an input method editor is composing.
- The send button's accessible name is "Send message", in place of its "Send" tooltip.
