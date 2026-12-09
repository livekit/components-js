---
'@livekit/agents-ui': minor
---

Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`,
`AgentComposerInput`, `AgentComposerActions`, and `AgentComposerSubmit` parts and a headless
`useAgentComposer` hook.

- It sends through the session's chat by default and clears as soon as you send, so you can send
  the next message right away. Messages that fail to send go back in the input, one per line,
  unless something new has been typed, and `onError` reports each error, such as for a toast.
  While the session connects, it's disabled and says so.
- Screen readers announce a message that fails to send. `labels.sendFailed` rewords it, and `''`
  turns it off, such as when `onError` shows a toast that's already announced.
- Enter sends and Shift+Enter adds a new line; on touch screens, Return adds a new line. Enter
  doesn't send while an input method editor is composing.
- `labels` rewords or translates its text, and `icons` replaces the send icon.
- Calling `preventDefault` in `onSubmit` cancels the send.

`AgentControlBar` uses `AgentComposer` for its chat input:

- The input clears as soon as you send, and you can type the next message while it sends. It no
  longer locks or shows a spinner.
- On touch screens, Return adds a new line instead of sending.
- Enter doesn't send while an input method editor is composing.
- The send button's accessible name is "Send message", in place of its "Send" tooltip.
- Screen readers announce a message that fails to send.
