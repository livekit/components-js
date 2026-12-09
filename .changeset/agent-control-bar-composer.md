---
'@livekit/agents-ui': minor
---

`AgentControlBar` uses `AgentComposer` for its chat input:

- The input clears as soon as you send, and you can type the next message while it sends. It no
  longer locks or shows a spinner.
- On touch screens, Return adds a new line instead of sending.
- Enter doesn't send while an input method editor is composing.
- The send button's accessible name is "Send message", in place of its "Send" tooltip.
