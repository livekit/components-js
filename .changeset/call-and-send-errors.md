---
'@livekit/agents-ui': minor
---

`AgentControlBar`, `AgentCallButton`, and `AgentComposer` say when a call or a message fails.

- `AgentControlBar` shows a message during a call when the agent doesn't answer or leaves. An agent that
  hangs up on purpose doesn't count.
- When a call drops, `AgentCallButton` and the start button of `AgentControlBar` say so, and pressing the
  button calls again. Keep `AgentCallButton` mounted during the call. `useAgentCallButton` returns
  `isDropped`.
- When a message doesn't send, the send button of `AgentComposer` and `AgentControlBar` says so with a
  tooltip and a badge. The text stays, and pressing the button sends it again. `useAgentComposer` returns
  `sendError`, and `labels.sendFailed` and `labels.sendFailedHint` change the text.
- `showError={false}` on `AgentComposer` or `AgentControlBar` turns these off, to show your own.
- `AgentControlBar` has an `onSendError` callback, which logs to the console by default.
- An `AgentIconToggle` error can set `autoOpen` to open its tooltip without a press.
