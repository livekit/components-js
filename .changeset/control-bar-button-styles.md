---
'@livekit/agents-ui': minor
---

In `AgentControlBar`, blue now means on, and red only means End call or an error, with every
`variant`.

- The microphone, camera, screen share, and chat buttons are blue while they're on. When off, they're
  gray, or bordered with `variant="outline"`, instead of red.
- Icons are at full strength whether a button is on or off, and only fade when it's disabled.
- The End call button's text is in sentence case, except with `livekit`, where it stays uppercase.
- `AgentTrackControl` and `AgentTrackToggle` have the same gray and bordered styles on their own, so
  they're no longer red when off either.
