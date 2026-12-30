---
'@livekit/agents-ui': minor
---

`AgentControlBar` can keep its text box open before, during, and after a call.

- `chatMode="always"` shows the text box with an `AgentCallButton` that starts the call. During a call,
  a second row opens with the microphone, camera, screen share, and End call. The default, `toggle`,
  works as before.
- `onSend` sends messages your own way, such as to a thread. With it, people can type before a call.
- `actions` adds your own controls to the row with the call controls, such as a model selector.
- `onStartCall` replaces how a call starts, and `onCallError` reports when it can't.
  `controls.start` hides the start button.

In both modes, End call is an icon on a narrow bar and has its full label on a wider one. It no longer
shortens to "End", and a row that runs out of room wraps instead of overflowing.
