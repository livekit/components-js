---
'@livekit/agents-ui': minor
---

Add `AgentComposerCall`, so `AgentComposer` can stay on screen for a whole call.

- Pass `call` to `AgentComposer` inside `SessionProvider` to add a button that starts and ends the
  session. It shows a waveform before a call, and a stop icon during one. When a call can't start,
  its tooltip says why, and `onCallError` reports it.
- To start and end calls yourself, pass `onCallChange` instead, with `isInCall`, `isCallPending`, and
  `callError`.
- During a call, `AgentComposerMicrophone` mutes without hanging up, shows bars that move with
  your voice, and has the control bar's menu to pick a microphone. It's hidden before a call.
- `callControls` adds more controls, such as a camera and screen share. The composer is one row until
  the call is on, then opens a second row for them. `AgentComposerCallField` is the same layout for
  custom composers.
- `showControlsBeforeCall` shows the call's controls before a call too, so people can start it muted.
  `onCallChange` gets that choice as `options.microphone`.
- Without `call` or `onCallChange`, `AgentComposer` works as before.
- `AgentComposerField` takes `variant="outline"` for the default layout's border and focus ring.
- `AgentTrackControl` and `AgentTrackToggle` have a `subtle` variant, which isn't red while off. Use
  it for a camera or screen share in the composer.
- `AgentTrackControl` takes `aria-label`, `deviceSelectLabel`, `tooltip`, `errorLabels`, and
  `requestPermissionsWhenPressed`. `AgentTrackToggle` takes `tooltip` and `errorLabels`.
