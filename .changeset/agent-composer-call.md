---
'@livekit/agents-ui': minor
---

Add `AgentComposerCall`, so `AgentComposer` can stay on screen for a whole call.

- Pass `call` to `AgentComposer` inside `SessionProvider` to add a button that starts and ends the
  session. It shows a waveform before a call, and bars that move with your voice during one. When a call can't
  start, its tooltip says why, and `onCallError` reports it.
- To start and end calls yourself, pass `onCallChange` instead, with `isInCall`, `isCallPending`, and
  `callError`.
- During a call, `AgentComposerMicrophone` mutes without hanging up, and has the control bar's menu
  to pick a microphone. It's hidden before a call, unless you set `showBeforeCall`, which lets
  people start a call muted. `onCallChange` gets that choice as `options.microphone`.
- Without `call` or `onCallChange`, `AgentComposer` works as before.
- `AgentComposerField` takes `variant="outline"` for the default layout's border and focus ring.
- `AgentTrackControl` and `AgentTrackToggle` have a `subtle` variant, which isn't red while off. Use
  it for a camera or screen share in the composer.
- `AgentTrackControl` takes `aria-label`, `deviceSelectLabel`, `tooltip`, `errorLabels`, and
  `requestPermissionsWhenPressed`, and
  `AgentTrackToggle` takes `tooltip` and `errorLabels`.
