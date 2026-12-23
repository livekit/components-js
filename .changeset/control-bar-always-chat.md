---
'@livekit/agents-ui': minor
---

`AgentControlBar` can keep its text box open before, during, and after a call.

- `chatMode="always"` shows the text box with a button that starts the call. During a call, a second
  row opens with the microphone, camera, screen share, and End call. On a narrow bar, the start button
  moves to the second row, so the text keeps its width. The default, `toggle`, works as before.
- `onSend` sends messages your own way, such as to a thread. With it, people can type before a call.
- `inputActions` adds your own buttons before the text, in both chat modes, such as one that attaches
  files.
- `actions` adds your own controls to the row with the call controls, such as a model selector.
- `showControlsBeforeCall` shows the microphone, camera, and screen share buttons before a call too, so
  people can choose what's on when it starts, such as to start muted.
- `onStartCall` replaces how a call starts, and `onCallError` reports when it can't.
  `controls.start` hides the start button.
- `AgentTrackControl` and `AgentTrackToggle` have a `soft` variant, gray whether the device is on or
  off. `chatMode="always"` always uses it, and ignores `variant`.
- The button that opens the text box is a ghost button when closed, instead of red, with
  `variant="default"`.
- The End call button's text is in sentence case, except with `variant="livekit"`, where it stays
  uppercase.
