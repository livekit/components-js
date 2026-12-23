---
'@livekit/agents-ui': minor
---

Add `AgentCallButton`, a button that starts a call, with a `useAgentCallButton` hook for its logic.

- It shows when the call is connecting, and says why the call or the microphone couldn't start. It
  renders nothing during a call.
- It takes the variants and sizes of the shadcn `Button`. The `icon` sizes fit beside the send button
  in `AgentComposer`, and use the text as the tooltip and the name for screen readers.
- It starts the session by default. `onStartCall` replaces that, such as to create a conversation
  first.
- `tracks` sets the devices a call starts with, such as to start muted. `onStartCall` gets them too.
- `showError={false}` turns off its error tooltip and badge, to show your own message with
  `onCallError` and `onDeviceError`.

`AgentControlBar` uses it as the start button of `chatMode="always"`.
