---
'@livekit/agents-ui': minor
---

Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`,
`AgentComposerInput`, `AgentComposerActions`, and `AgentComposerSubmit` parts and a headless
`useAgentComposer` hook.

- It sends through the session's chat by default. While a message sends, the input is disabled
  and the send button shows a spinner. The input clears once the message is sent, and keeps it if
  sending fails, with `onError` reporting the error, such as for a toast. While the session
  connects, it's disabled and says so.
- Enter sends and Shift+Enter adds a new line.
- `AgentComposer` takes a `labels` prop, so you can reword or translate its built-in text.
- `icons.send` and `icons.sending` replace the send button's icons.
- Calling `preventDefault` in `onSubmit` cancels the send.

`AgentControlBar` uses `AgentComposer` for its chat input. It looks and works the same.
