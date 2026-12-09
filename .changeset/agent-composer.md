---
'@livekit/agents-ui': minor
---

Add `AgentComposer`, a text input for sending messages to an agent, with `AgentComposerField`,
`AgentComposerInput`, `AgentComposerActions`, and `AgentComposerSubmit` parts and a headless
`useAgentComposer` hook.

- It sends through the session's chat by default and clears as soon as you send, so you can send
  the next message right away. A message that fails to send goes back in the input, unless
  something new has been typed, and `onError` reports the error, such as for a toast. While the
  session connects, it's disabled and says so.
- Pass `responding` and `onStop` to turn the send button into a stop button while the agent
  replies.
- Enter sends and Shift+Enter adds a new line; on touch screens, Return adds a new line. Enter
  doesn't send while an input method editor is composing.
- `labels` rewords or translates its text, and `icons` replaces the send and stop icons.
- Calling `preventDefault` in `onSubmit` cancels the send.
